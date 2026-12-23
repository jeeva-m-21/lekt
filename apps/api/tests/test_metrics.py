from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import settings
from app.main import app


def test_metrics_disabled_when_token_unset(monkeypatch) -> None:
    monkeypatch.setattr(settings, "metrics_token", None)
    client = TestClient(app)
    res = client.get("/metrics")
    assert res.status_code == 404


def test_metrics_requires_matching_bearer_token(monkeypatch) -> None:
    monkeypatch.setattr(settings, "metrics_token", "test-metrics-secret")
    client = TestClient(app)

    assert client.get("/metrics").status_code == 401
    assert client.get("/metrics", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.get("/health").status_code == 200

    ok = client.get("/metrics", headers={"Authorization": "Bearer test-metrics-secret"})
    assert ok.status_code == 200
    assert "text/plain" in ok.headers["content-type"]
    assert "lekt_http_requests_total" in ok.text
    assert "lekt_http_request_duration_ms_bucket" in ok.text


def test_metrics_normalizes_routes_and_tracks_blocks_and_cache(monkeypatch) -> None:
    from app.metrics import metrics_store, normalize_route

    metrics_store.reset()
    assert normalize_route("/v1/papers/b95c19f7-a706-4245-9cd3-e9aeb01f46dd") == "/v1/papers/:id"
    assert normalize_route("/v1/audio/b95c19f7-a706-4245-9cd3-e9aeb01f46dd.mp3") == "/v1/audio/:id.mp3"
    assert normalize_route("/v1/streams/all/papers") == "/v1/streams/:id/papers"
    assert normalize_route("/v1/streams/b95c19f7-a706-4245-9cd3-e9aeb01f46dd/papers") == "/v1/streams/:id/papers"
    assert normalize_route("/v1/collections/abc-123/items/def-456") == "/v1/collections/:id/items/:id"
    assert normalize_route("/v1/stats") == "/v1/stats"

    monkeypatch.setattr(settings, "metrics_token", "test-metrics-secret")
    client = TestClient(app)

    # Trigger a scraper block on /v1/stats
    blocked = client.get("/v1/stats", headers={"User-Agent": "GPTBot/1.0"})
    assert blocked.status_code == 403

    # Trigger a normal /health probe
    assert client.get("/health").status_code == 200

    # Record a synthetic cache hit + miss + db error
    metrics_store.record_cache("HIT")
    metrics_store.record_cache("MISS")
    metrics_store.record_db_error()

    text = client.get("/metrics", headers={"Authorization": "Bearer test-metrics-secret"}).text
    assert 'lekt_blocked_requests_total{reason="scraper_ua"} 1' in text
    assert 'lekt_cache_requests_total{outcome="hit"} 1' in text
    assert 'lekt_cache_requests_total{outcome="miss"} 1' in text
    assert "lekt_db_errors_total 1" in text
    assert 'lekt_http_requests_total{method="GET",route="/v1/stats",status="403"} 1' in text
    assert "lekt_process_uptime_seconds " in text


async def test_otlp_push_builds_valid_payload_and_fails_soft() -> None:
    import json

    import httpx

    from app.metrics import MetricsStore, parse_otlp_headers, push_otlp_once

    assert parse_otlp_headers("Authorization=Basic abc123,X-Scope=lekt") == {
        "Authorization": "Basic abc123",
        "X-Scope": "lekt",
    }

    store = MetricsStore()
    store.record_request("GET", "/v1/papers/1234", 200, 12.0)
    store.record_request("GET", "/v1/papers/5678", 200, 120.0)
    store.record_cache("HIT")
    store.record_block("scraper_ua")
    store.record_db_error()
    store.record_response_bytes("/v1/papers/1234", 4096, "MISS")
    store.record_llm_tokens("muse-ember-1.1", 1200, 450)

    captured: dict = {}

    def _handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["auth"] = request.headers.get("authorization")
        captured["body"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(200, text="{}")

    async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as client:
        ok = await push_otlp_once(
            endpoint="https://example.grafana.net/otlp",
            headers_raw="Authorization=Basic fake-token",
            service_name="lekt-api",
            store=store,
            client=client,
        )

    assert ok is True
    assert captured["url"] == "https://example.grafana.net/otlp/v1/metrics"
    assert captured["auth"] == "Basic fake-token"
    metric_names = {m["name"] for m in captured["body"]["resourceMetrics"][0]["scopeMetrics"][0]["metrics"]}
    assert {
        "lekt_process_uptime_seconds",
        "lekt_http_requests_total",
        "lekt_http_request_duration_ms",
        "lekt_cache_requests_total",
        "lekt_blocked_requests_total",
        "lekt_db_errors_total",
        "lekt_response_bytes_total",
        "lekt_llm_tokens_total",
    } <= metric_names

    prom = store.render_prometheus()
    assert 'lekt_response_bytes_total{route="/v1/papers/:id",cache="miss"} 4096' in prom
    assert 'lekt_llm_tokens_total{model="muse-ember-1.1",type="prompt"} 1200' in prom
    assert 'lekt_llm_tokens_total{model="muse-ember-1.1",type="completion"} 450' in prom

    # Non-cumulative delta buckets: 12ms in (10,25], 120ms in (100,250]
    hist = next(
        m["histogram"]["dataPoints"][0]
        for m in captured["body"]["resourceMetrics"][0]["scopeMetrics"][0]["metrics"]
        if m["name"] == "lekt_http_request_duration_ms"
    )
    assert hist["count"] == "2"
    assert hist["bucketCounts"][1] == "1"  # <= 25ms
    assert hist["bucketCounts"][4] == "1"  # <= 250ms

    def _fail_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="boom")

    async with httpx.AsyncClient(transport=httpx.MockTransport(_fail_handler)) as client:
        failed = await push_otlp_once(
            endpoint="https://example.grafana.net/otlp",
            headers_raw="Authorization=Basic fake-token",
            store=store,
            client=client,
        )
    assert failed is False
