"""Multi-source ingest: Hugging Face Daily Papers, multi-set arXiv, merging upsert, citations."""
import os
import uuid
from datetime import date
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from app.services.arxiv_harvester import ArxivHarvester, HarvestedPaper
from app.services.ranking import score_paper
from app.services.sources.arxiv_api import parse_arxiv_atom_categories
from app.services.sources.citations import apply_s2_counts
from app.services.sources.huggingface import (
    HuggingFaceDailySource,
    parse_hf_daily_papers,
)
from app.services.sources.selection import select_for_cards

HF_PAYLOAD = [
    {
        "paper": {
            "id": "2611.41659",
            "title": "Time to Ground:  Can GUI Grounding\nMatch Human Efficiency?",
            "summary": "GUI tasks require repeated visual grounding.",
            "authors": [{"name": "Chenhao Dang"}, {"name": "Jiahe Song", "hidden": False}],
            "publishedAt": "2026-11-30T00:00:00.000Z",
            "upvotes": 279,
            "githubRepo": "https://github.com/DANG-ai/ScreenSpot-Efficiency-Code",
        }
    },
    {"paper": {"id": "2611.00002", "title": "", "summary": "no title -> skipped"}},
    {"paper": {"id": "2611.00003v2", "title": "Second", "summary": "Abs.", "authors": [], "upvotes": 4}},
]

ATOM = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2611.41659v2</id>
    <category term="cs.CV" scheme="http://arxiv.org/schemas/atom"/>
    <category term="cs.AI" scheme="http://arxiv.org/schemas/atom"/>
    <arxiv:primary_category term="cs.CV"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2611.00003v1</id>
    <category term="cs.CL" scheme="http://arxiv.org/schemas/atom"/>
  </entry>
</feed>"""


def test_parse_hf_daily_papers() -> None:
    records = parse_hf_daily_papers(HF_PAYLOAD)
    assert [r.arxiv_id for r in records] == ["2611.41659", "2611.00003"]
    top = records[0]
    assert top.title == "Time to Ground: Can GUI Grounding Match Human Efficiency?"
    assert top.source == "huggingface"
    assert top.upvotes == 279
    assert top.code_url == "https://github.com/DANG-ai/ScreenSpot-Efficiency-Code"
    assert top.authors == [{"name": "Chenhao Dang"}, {"name": "Jiahe Song"}]
    assert top.published_at == date(2026, 11, 30)
    assert top.ar5iv_url == "https://ar5iv.labs.arxiv.org/html/2611.41659"


def test_parse_arxiv_atom_categories_primary_first() -> None:
    cats = parse_arxiv_atom_categories(ATOM)
    assert cats == {"2611.41659": ["cs.CV", "cs.AI"], "2611.00003": ["cs.CL"]}


async def test_hf_source_fetches_days_dedupes_and_fills_categories() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        seen.append(url)
        if "huggingface.co" in url:
            return httpx.Response(200, json=HF_PAYLOAD)
        if "export.arxiv.org" in url:
            return httpx.Response(200, text=ATOM)
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        source = HuggingFaceDailySource(client=client)
        records = await source.fetch(days_back=2, today=date(2026, 12, 4))

    hf_calls = [u for u in seen if "huggingface.co" in u]
    assert any("date=2026-12-04" in u for u in hf_calls)
    assert any("date=2026-12-03" in u for u in hf_calls)
    assert len(records) == 2  # same papers both days -> deduped
    by_id = {r.arxiv_id: r for r in records}
    assert by_id["2611.41659"].categories == ["cs.CV", "cs.AI"]
    assert by_id["2611.00003"].categories == ["cs.CL"]


async def test_hf_source_survives_http_errors() -> None:
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda r: httpx.Response(503))
    ) as client:
        records = await HuggingFaceDailySource(client=client).fetch(days_back=1)
    assert records == []


def test_arxiv_harvester_derives_oai_sets_from_categories() -> None:
    h = ArxivHarvester(categories=["cs.LG", "cs.CV", "stat.ML"])
    assert h.set_specs == ["cs", "stat"]


async def test_arxiv_harvester_queries_every_set() -> None:
    sets: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sets.append(request.url.params.get("set", ""))
        return httpx.Response(
            200,
            text='<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/">'
            '<error code="noRecordsMatch">none</error></OAI-PMH>',
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        h = ArxivHarvester(categories=["cs.LG", "stat.ML"], client=client)
        with patch("app.services.arxiv_harvester.asyncio.sleep", new_callable=AsyncMock):
            await h.fetch_records(from_date=date(2026, 12, 1))
    assert sets == ["cs", "stat"]


def _rec(aid: str, cat: str, day: int, upvotes: int = 0, source: str = "arxiv") -> HarvestedPaper:
    return HarvestedPaper(
        arxiv_id=aid,
        title=aid,
        abstract="a",
        authors=[],
        categories=[cat],
        published_at=date(2026, 12, day),
        source=source,
        upvotes=upvotes,
    )


def test_select_for_cards_prioritises_upvotes_then_balances_categories() -> None:
    records = [
        _rec("a1", "cs.LG", 5),
        _rec("a2", "cs.LG", 4),
        _rec("a3", "cs.LG", 3),
        _rec("b1", "cs.CV", 2),
        _rec("c1", "cs.CL", 1),
        _rec("h1", "cs.RO", 1, upvotes=150, source="huggingface"),
    ]
    picked = select_for_cards(records, limit=4)
    ids = [r.arxiv_id for r in picked]
    assert ids[0] == "h1"  # community-trending first
    assert set(ids[1:]) == {"a1", "b1", "c1"}  # round-robin across categories, newest first


def test_apply_s2_counts_maps_by_arxiv_id() -> None:
    payload = [
        {"externalIds": {"ArXiv": "1706.03762"}, "citationCount": 10, "influentialCitationCount": 2},
        None,
    ]
    assert apply_s2_counts(["1706.03762", "9999.99999"], payload) == {"1706.03762": (10, 2)}


def test_upvotes_lift_trending_score_without_changing_zero_case() -> None:
    base = score_paper(0.5, 0.5, citation_count=0, influential_count=0, age_days=3, mode="trending")
    same = score_paper(0.5, 0.5, 0, 0, 3, mode="trending", community_upvotes=0)
    hot = score_paper(0.5, 0.5, 0, 0, 3, mode="trending", community_upvotes=200)
    assert base == same
    assert hot > base


# ---- real Postgres: merging upsert -------------------------------------------------------

def _pg_url() -> str | None:
    url = os.environ.get("LEKT_TEST_DATABASE_URL")
    return url or None


@pytest.mark.skipif(_pg_url() is None, reason="LEKT_TEST_DATABASE_URL not set")
async def test_upsert_merges_sources_and_keeps_max_upvotes() -> None:
    from sqlalchemy import delete, select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models import Paper
    from app.services.sources.store import upsert_records

    engine = create_async_engine(_pg_url())
    factory = async_sessionmaker(engine, expire_on_commit=False)
    aid = f"9912.{uuid.uuid4().int % 100000:05d}"
    try:
        async with factory() as s:
            hf = _rec(aid, "", 1, upvotes=80, source="huggingface")
            hf.categories = []
            hf.code_url = "https://github.com/x/y"
            await upsert_records(s, [hf])
            ax = _rec(aid, "cs.LG", 1, upvotes=0, source="arxiv")
            await upsert_records(s, [ax])
            row = await s.scalar(select(Paper).where(Paper.arxiv_id == aid))
            assert sorted(row.sources) == ["arxiv", "huggingface"]
            assert row.community_upvotes == 80
            assert row.categories == ["cs.LG"]
            assert row.code_url == "https://github.com/x/y"
            await s.execute(delete(Paper).where(Paper.arxiv_id == aid))
            await s.commit()
    finally:
        await engine.dispose()


@pytest.mark.skipif(_pg_url() is None, reason="LEKT_TEST_DATABASE_URL not set")
async def test_upsert_keeps_the_earliest_plausible_date() -> None:
    from sqlalchemy import delete, select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models import Paper
    from app.services.sources.store import upsert_records

    engine = create_async_engine(_pg_url())
    factory = async_sessionmaker(engine, expire_on_commit=False)
    aid = f"2611.{uuid.uuid4().int % 100000:05d}"
    try:
        async with factory() as s:
            first = _rec(aid, "cs.LG", 1, source="arxiv")
            first.published_at = date(2026, 11, 12)
            await upsert_records(s, [first])
            later = _rec(aid, "cs.LG", 1, source="hackernews")
            later.published_at = date(2026, 12, 9)  # "today" fallback from a later source
            await upsert_records(s, [later])
            row = await s.scalar(select(Paper).where(Paper.arxiv_id == aid))
            assert row.published_at == date(2026, 11, 12)
            await s.execute(delete(Paper).where(Paper.arxiv_id == aid))
            await s.commit()
    finally:
        await engine.dispose()
