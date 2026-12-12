"""Redis layer (Upstash REST): shared response cache with generation-based invalidation, rate
limiting, and graceful degradation — the API must behave exactly as before when Redis is absent
or down."""
import json
from typing import Any

import httpx
import pytest
from httpx import AsyncClient

from app.config import settings
from app.services import cache, upstash
from app.services.upstash import UpstashRedis


class FakeUpstash:
    """Tiny in-memory Upstash REST server: POST / (one command) and POST /pipeline."""

    def __init__(self) -> None:
        self.store: dict[str, str] = {}
        self.expiry: dict[str, int] = {}
        self.calls: list[list[Any]] = []
        self.down = False

    def _run(self, cmd: list[Any]) -> Any:
        self.calls.append(cmd)
        op, *args = cmd
        op = op.upper()
        if op == "GET":
            return self.store.get(args[0])
        if op == "SET":
            self.store[args[0]] = args[1]
            if len(args) >= 4 and str(args[2]).upper() == "EX":
                self.expiry[args[0]] = int(args[3])
            return "OK"
        if op == "INCR":
            self.store[args[0]] = str(int(self.store.get(args[0], "0")) + 1)
            return int(self.store[args[0]])
        if op == "EXPIRE":
            self.expiry.setdefault(args[0], int(args[1]))
            return 1
        if op == "PING":
            return "PONG"
        raise AssertionError(f"unexpected command {cmd}")

    def handler(self, request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == "Bearer tok"
        if self.down:
            return httpx.Response(503, json={"error": "down"})
        body = json.loads(request.content)
        if request.url.path == "/pipeline":
            return httpx.Response(200, json=[{"result": self._run(c)} for c in body])
        return httpx.Response(200, json={"result": self._run(body)})


@pytest.fixture
def fake_redis(monkeypatch: pytest.MonkeyPatch) -> FakeUpstash:
    fake = FakeUpstash()
    client = UpstashRedis("https://redis.test", "tok", client=httpx.AsyncClient(transport=httpx.MockTransport(fake.handler)))
    monkeypatch.setattr(upstash, "_redis", client)
    monkeypatch.setattr(upstash, "_configured", True)
    cache.reset_local_state()
    return fake


# --- client ---------------------------------------------------------------------------------------

async def test_client_pipeline_and_fail_open(fake_redis: FakeUpstash) -> None:
    r = upstash.get_redis()
    assert r is not None
    assert await r.pipeline([["SET", "a", "1"], ["GET", "a"]]) == ["OK", "1"]
    fake_redis.down = True
    assert await r.command("GET", "a") is None  # errors never raise
    fake_redis.down = False
    # circuit breaker: right after a failure Redis is skipped instead of adding latency
    calls = len(fake_redis.calls)
    assert await r.command("GET", "a") is None
    assert len(fake_redis.calls) == calls


async def test_get_redis_is_none_when_not_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(upstash, "_redis", None)
    monkeypatch.setattr(upstash, "_configured", False)
    monkeypatch.setattr(settings, "upstash_redis_rest_url", None)
    assert upstash.get_redis() is None


# --- cache ----------------------------------------------------------------------------------------

async def test_cached_json_hits_after_first_miss(fake_redis: FakeUpstash) -> None:
    produced = 0

    async def producer() -> dict[str, Any]:
        nonlocal produced
        produced += 1
        return {"total_papers": 72}

    v1, hit1 = await cache.cached_json("stats", ["all"], ttl=600, producer=producer)
    v2, hit2 = await cache.cached_json("stats", ["all"], ttl=600, producer=producer)
    assert (v1, hit1, v2, hit2) == ({"total_papers": 72}, False, {"total_papers": 72}, True)
    assert produced == 1
    stored = [k for k in fake_redis.store if ":stats:" in k]
    assert stored and fake_redis.expiry[stored[0]] == 600


async def test_bumping_generation_invalidates_everything(fake_redis: FakeUpstash) -> None:
    values = iter([{"n": 1}, {"n": 2}])

    async def producer() -> dict[str, Any]:
        return next(values)

    assert (await cache.cached_json("stats", ["all"], ttl=600, producer=producer))[0] == {"n": 1}
    await cache.bump_generation()  # what the daily ingest calls after storing new papers
    assert (await cache.cached_json("stats", ["all"], ttl=600, producer=producer)) == ({"n": 2}, False)


async def test_cache_is_bypassed_without_redis(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(upstash, "_redis", None)
    monkeypatch.setattr(upstash, "_configured", True)

    async def producer() -> dict[str, Any]:
        return {"ok": True}

    assert await cache.cached_json("stats", ["all"], ttl=60, producer=producer) == ({"ok": True}, False)


async def test_oversized_values_are_not_stored(fake_redis: FakeUpstash, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cache, "MAX_VALUE_BYTES", 10)

    async def producer() -> dict[str, Any]:
        return {"big": "x" * 100}

    await cache.cached_json("paper", ["p"], ttl=60, producer=producer)
    assert not [k for k in fake_redis.store if ":paper:" in k]


# --- endpoints ------------------------------------------------------------------------------------

async def test_stats_endpoint_reports_cache_status(fake_redis: FakeUpstash, client: AsyncClient) -> None:
    first = await client.get("/v1/stats")
    second = await client.get("/v1/stats")
    assert first.status_code == second.status_code == 200
    assert first.headers["x-cache"] == "MISS" and second.headers["x-cache"] == "HIT"
    assert first.json() == second.json()


async def test_server_timing_header(client: AsyncClient) -> None:
    resp = await client.get("/health")
    assert resp.headers["server-timing"].startswith("app;dur=")


# --- rate limiting --------------------------------------------------------------------------------

async def test_rate_limit_returns_429_with_retry_after(
    fake_redis: FakeUpstash, client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "rate_limit_per_minute", 3)
    codes = [(await client.get("/v1/stats")).status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]
    blocked = await client.get("/v1/stats")
    assert 1 <= int(blocked.headers["retry-after"]) <= 60
    assert blocked.headers["x-ratelimit-limit"] == "3"
    assert blocked.json()["detail"] == "rate limit exceeded"


async def test_rate_limit_keys_by_forwarded_client_ip(
    fake_redis: FakeUpstash, client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "rate_limit_per_minute", 1)
    # The proxy appends the real peer last; earlier hops are client-controlled.
    a = await client.get("/v1/stats", headers={"X-Forwarded-For": "6.6.6.6, 1.1.1.1"})
    b = await client.get("/v1/stats", headers={"X-Forwarded-For": "2.2.2.2"})
    assert a.status_code == b.status_code == 200
    spoofed_first_hop = await client.get("/v1/stats", headers={"X-Forwarded-For": "7.7.7.7, 1.1.1.1"})
    assert spoofed_first_hop.status_code == 429


async def test_rate_limit_ignores_client_set_true_client_ip(
    fake_redis: FakeUpstash, client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Production probe: a rotating True-Client-IP walked past the auth limit.
    monkeypatch.setattr(settings, "rate_limit_per_minute", 1)
    h = {"X-Forwarded-For": "1.1.1.1"}
    assert (await client.get("/v1/stats", headers={**h, "True-Client-IP": "9.9.9.1"})).status_code == 200
    again = await client.get("/v1/stats", headers={**h, "True-Client-IP": "9.9.9.2"})
    assert again.status_code == 429


async def test_audio_has_a_stricter_limit(
    fake_redis: FakeUpstash, client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "rate_limit_audio_per_minute", 1)
    url = "/v1/audio/00000000-0000-4000-8000-0000000000aa.mp3"
    first = await client.get(url)
    second = await client.get(url)
    assert first.status_code != 429 and second.status_code == 429


async def test_auth_start_has_a_stricter_limit(
    fake_redis: FakeUpstash, client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "rate_limit_auth_per_minute", 1)
    monkeypatch.setattr(settings, "google_client_id", None)  # 503 is fine; we only count requests
    uri = "https://lekt.jeeva.website/auth/callback"
    first = await client.get("/v1/auth/google/start", params={"redirect_uri": uri})
    second = await client.get("/v1/auth/google/start", params={"redirect_uri": uri})
    assert first.status_code != 429 and second.status_code == 429


async def test_rate_limit_fails_open_when_redis_is_down(
    fake_redis: FakeUpstash, client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "rate_limit_per_minute", 1)
    fake_redis.down = True
    codes = [(await client.get("/v1/stats")).status_code for _ in range(3)]
    assert codes == [200, 200, 200]


async def test_health_is_never_rate_limited(
    fake_redis: FakeUpstash, client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "rate_limit_per_minute", 1)
    codes = [(await client.get("/health")).status_code for _ in range(3)]
    assert codes == [200, 200, 200]
