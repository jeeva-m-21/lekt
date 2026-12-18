"""Tests for Postgres egress reduction (deferrals, stream caching, cursor caps) and bot protection."""
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.dialects import postgresql

from app.config import settings
from app.database import get_db
from app.main import app, create_app
from tests.test_redis_layer import FakeUpstash, fake_redis  # noqa: F401


def _compile_sql(stmt) -> str:
    return str(stmt.compile(dialect=postgresql.dialect()))


def test_card_repair_query_defers_heavy_columns() -> None:
    from app.services.card_repair import _repair_scan_stmt

    sql = _compile_sql(_repair_scan_stmt(paper_ids=None, include_llm=True))
    assert "paper_cards.full_document IS NOT NULL" in sql
    assert "paper_cards.full_document AS" not in sql
    assert "paper_cards.full_document," not in sql
    assert "papers.embedding" not in sql
    assert "papers.search_tsv" not in sql
    assert "papers.concepts" not in sql
    assert "paper_cards.audio_script" not in sql


def test_grounding_eval_query_skips_audio_and_supports_since_hours() -> None:
    from app.services.grounding_eval import _eval_select_stmt

    full_sql = _compile_sql(_eval_select_stmt())
    assert "paper_cards.audio_script" not in full_sql
    assert "paper_cards.key_figure_url" not in full_sql

    recent_sql = _compile_sql(_eval_select_stmt(since_hours=24))
    assert "paper_cards.generated_at >=" in recent_sql


def test_feed_queries_defer_unused_paper_columns() -> None:
    from app.routers.feed import _paper_detail_stmt, _stream_rows_stmt

    detail_sql = _compile_sql(_paper_detail_stmt(uuid4()))
    for col in ("papers.embedding", "papers.abstract", "papers.search_tsv", "papers.concepts"):
        assert col not in detail_sql

    stream_sql = _compile_sql(_stream_rows_stmt([], sort="relevance", offset=0, limit=15))
    for col in ("papers.embedding", "papers.abstract", "papers.search_tsv", "papers.concepts"):
        assert col not in stream_sql


async def test_stream_all_uses_redis_cache_and_cache_control(
    fake_redis: FakeUpstash, client: AsyncClient  # noqa: F811
) -> None:
    first = await client.get("/v1/streams/all/papers", params={"limit": 2})
    second = await client.get("/v1/streams/all/papers", params={"limit": 2})
    assert first.status_code == second.status_code == 200
    assert first.headers["x-cache"] == "MISS"
    assert second.headers["x-cache"] == "HIT"
    assert "public" in first.headers["cache-control"]
    assert "s-maxage=" in first.headers["cache-control"]
    assert first.json() == second.json()


async def test_public_read_endpoints_emit_cache_control(
    fake_redis: FakeUpstash, client: AsyncClient  # noqa: F811
) -> None:
    stats = await client.get("/v1/stats")
    assert stats.status_code == 200
    assert "public" in stats.headers["cache-control"]

    feed = await client.get("/v1/streams/all/papers", params={"limit": 1})
    pid = feed.json()["items"][0]["paper"]["id"]
    paper = await client.get(f"/v1/papers/{pid}")
    assert paper.status_code == 200
    assert "public" in paper.headers["cache-control"]


async def test_anonymous_deep_cursor_is_capped_without_touching_db(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "jwt_secret", "test-secret")
    monkeypatch.setattr(settings, "max_anonymous_feed_offset", 300)

    class BrokenSession:
        async def execute(self, *args, **kwargs):  # pragma: no cover
            raise AssertionError("DB should not be queried past anonymous cursor cap")

        async def scalar(self, *args, **kwargs):  # pragma: no cover
            raise AssertionError("DB should not be queried past anonymous cursor cap")

    async def _broken():
        yield BrokenSession()

    app.dependency_overrides[get_db] = _broken
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        stream_resp = await ac.get("/v1/streams/all/papers", params={"cursor": "300"})
        assert stream_resp.status_code == 200
        assert stream_resp.json()["items"] == []
        assert stream_resp.json()["next_cursor"] is None

        feed_resp = await ac.get("/v1/feed", params={"cursor": "300"})
        assert feed_resp.status_code == 200
        assert feed_resp.json()["items"] == []
        assert feed_resp.json()["next_cursor"] is None


async def test_robots_txt_and_scraper_ua_blocking(client: AsyncClient) -> None:
    robots = await client.get("/robots.txt")
    assert robots.status_code == 200
    assert "Disallow: /" in robots.text

    for ua in ("GPTBot/1.0", "ClaudeBot/1.0", "CCBot/2.0", "Bytespider", "AhrefsBot/7.0"):
        blocked = await client.get("/v1/streams/all/papers", headers={"User-Agent": ua})
        assert blocked.status_code == 403

    # Legit clients and deploy smoke test (curl) continue working
    for ua in ("Mozilla/5.0", "okhttp/4.12.0", "curl/8.5.0"):
        ok = await client.get("/v1/streams/all/papers", headers={"User-Agent": ua})
        assert ok.status_code == 200


async def test_openapi_docs_hidden_when_disabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "standalone_dev_mode", False)
    monkeypatch.setattr(settings, "expose_openapi_docs", False)
    prod_app = create_app()
    async with AsyncClient(transport=ASGITransport(app=prod_app), base_url="http://test") as ac:
        assert (await ac.get("/docs")).status_code == 404
        assert (await ac.get("/openapi.json")).status_code == 404


async def test_heavy_endpoints_have_stricter_rate_limit(
    fake_redis: FakeUpstash, client: AsyncClient, monkeypatch: pytest.MonkeyPatch  # noqa: F811
) -> None:
    monkeypatch.setattr(settings, "rate_limit_per_minute", 60)
    monkeypatch.setattr(settings, "rate_limit_heavy_per_minute", 2)
    pid = str(uuid4())
    codes = [(await client.get(f"/v1/papers/{pid}")).status_code for _ in range(3)]
    assert codes[0] != 429 and codes[1] != 429 and codes[2] == 429

    # Search queries also share the heavy bucket
    monkeypatch.setattr(settings, "rate_limit_heavy_per_minute", 1)
    first_q = await client.get("/v1/streams/all/papers", params={"q": "attention"}, headers={"X-Forwarded-For": "5.5.5.5"})
    second_q = await client.get("/v1/streams/all/papers", params={"q": "attention"}, headers={"X-Forwarded-For": "5.5.5.5"})
    assert first_q.status_code == 200 and second_q.status_code == 429
