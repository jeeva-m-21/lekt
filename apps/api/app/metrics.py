"""Lightweight, dependency-free Prometheus metrics exporter for Grafana Cloud / Prometheus.

Avoids adding OpenTelemetry SDK overhead (~40 MB RAM on Render's 512 MB free tier) while still
giving real RPS, error rate, p50/p95/p99 latency histograms, Redis cache hit/miss ratios, DB
error counts, and scraper/rate-limit block counts at GET /metrics (guarded by METRICS_TOKEN).
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import threading
import time
from collections import defaultdict
from typing import Any
from urllib.parse import unquote

import httpx

logger = logging.getLogger("lekt.metrics")

DURATION_BUCKETS_MS: tuple[int, ...] = (10, 25, 50, 100, 250, 500, 1000, 2500, 5000)

_STREAM_RE = re.compile(r"^(/v1/streams/)[^/]+(/papers)$")
_PAPER_RE = re.compile(r"^(/v1/papers/)[^/]+$")
_AUDIO_RE = re.compile(r"^(/v1/audio/)[^/]+(\.mp3)$")
_COLLECTION_ITEMS_RE = re.compile(r"^(/v1/collections/)[^/]+(/items/)[^/]+$")
_COLLECTION_RE = re.compile(r"^(/v1/collections/)[^/]+$")
_QUERY_RE = re.compile(r"^(/v1/queries/)[^/]+$")
_STATIC_ROUTES = frozenset({
    "/",
    "/health",
    "/health/ready",
    "/metrics",
    "/robots.txt",
    "/v1/feed",
    "/v1/stats",
    "/v1/queries",
    "/v1/collections",
    "/v1/interactions/batch",
    "/v1/sync/delta",
    "/v1/sync/stream",
    "/v1/auth/me",
    "/v1/auth/guest",
    "/v1/auth/merge-guest",
    "/v1/auth/app/exchange",
    "/v1/auth/google/start",
    "/v1/auth/google/callback",
})


def normalize_route(path: str) -> str:
    """Collapse dynamic path segments and bucket unknown paths to bound label cardinality."""
    clean = path.rstrip("/") or "/"
    if clean in _STATIC_ROUTES:
        return clean
    for pattern, repl in (
        (_STREAM_RE, r"\1:id\2"),
        (_PAPER_RE, r"\1:id"),
        (_AUDIO_RE, r"\1:id\2"),
        (_COLLECTION_ITEMS_RE, r"\1:id\2:id"),
        (_COLLECTION_RE, r"\1:id"),
        (_QUERY_RE, r"\1:id"),
    ):
        updated = pattern.sub(repl, clean)
        if updated != clean:
            return updated
    return "__unmatched__"


def _escape_label(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


class MetricsStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._started_at = time.time()
        self.reset()

    def reset(self) -> None:
        with self._lock:
            self._requests: dict[tuple[str, str, str], int] = defaultdict(int)
            self._duration_buckets: dict[tuple[str, str], list[int]] = {}
            self._duration_sum: dict[tuple[str, str], float] = defaultdict(float)
            self._duration_count: dict[tuple[str, str], int] = defaultdict(int)
            self._cache: dict[str, int] = defaultdict(int)
            self._blocked: dict[str, int] = defaultdict(int)
            self._response_bytes: dict[tuple[str, str], int] = defaultdict(int)
            self._llm_tokens: dict[tuple[str, str], int] = defaultdict(int)
            self._db_errors = 0

    def record_request(self, method: str, path: str, status_code: int, duration_ms: float) -> None:
        route = normalize_route(path)
        if route == "/metrics":
            return
        m = method.upper()
        s = str(status_code)
        with self._lock:
            self._requests[(m, route, s)] += 1
            key = (m, route)
            buckets = self._duration_buckets.get(key)
            if buckets is None:
                buckets = [0] * len(DURATION_BUCKETS_MS)
                self._duration_buckets[key] = buckets
            for idx, le in enumerate(DURATION_BUCKETS_MS):
                if duration_ms <= le:
                    buckets[idx] += 1
            self._duration_sum[key] += max(0.0, duration_ms)
            self._duration_count[key] += 1

    def record_cache(self, x_cache_header: str) -> None:
        outcome = x_cache_header.strip().lower()
        if outcome not in ("hit", "miss"):
            return
        with self._lock:
            self._cache[outcome] += 1

    def record_block(self, reason: str) -> None:
        with self._lock:
            self._blocked[reason] += 1

    def record_db_error(self) -> None:
        with self._lock:
            self._db_errors += 1

    def record_response_bytes(self, path: str, num_bytes: int, cache_outcome: str = "none") -> None:
        route = normalize_route(path)
        if route == "/metrics" or num_bytes <= 0:
            return
        outcome = cache_outcome.strip().lower()
        if outcome not in ("hit", "miss"):
            outcome = "none"
        with self._lock:
            self._response_bytes[(route, outcome)] += int(num_bytes)

    def record_llm_tokens(self, model: str, prompt_tokens: int, completion_tokens: int) -> None:
        if prompt_tokens <= 0 and completion_tokens <= 0:
            return
        with self._lock:
            if prompt_tokens > 0:
                self._llm_tokens[(model, "prompt")] += int(prompt_tokens)
            if completion_tokens > 0:
                self._llm_tokens[(model, "completion")] += int(completion_tokens)

    def render_prometheus(self) -> str:
        lines: list[str] = []
        with self._lock:
            uptime = max(0.0, time.time() - self._started_at)
            lines.append("# HELP lekt_process_uptime_seconds Process uptime in seconds.")
            lines.append("# TYPE lekt_process_uptime_seconds gauge")
            lines.append(f"lekt_process_uptime_seconds {uptime:.1f}")

            lines.append("# HELP lekt_http_requests_total Total HTTP requests handled.")
            lines.append("# TYPE lekt_http_requests_total counter")
            for (method, route, status), count in sorted(self._requests.items()):
                lines.append(
                    f'lekt_http_requests_total{{method="{_escape_label(method)}",'
                    f'route="{_escape_label(route)}",status="{_escape_label(status)}"}} {count}'
                )

            lines.append("# HELP lekt_http_request_duration_ms HTTP request duration in milliseconds.")
            lines.append("# TYPE lekt_http_request_duration_ms histogram")
            for (method, route), buckets in sorted(self._duration_buckets.items()):
                labels = f'method="{_escape_label(method)}",route="{_escape_label(route)}"'
                for le, count in zip(DURATION_BUCKETS_MS, buckets):
                    lines.append(f'lekt_http_request_duration_ms_bucket{{{labels},le="{le}"}} {count}')
                total_count = self._duration_count[(method, route)]
                total_sum = self._duration_sum[(method, route)]
                lines.append(f'lekt_http_request_duration_ms_bucket{{{labels},le="+Inf"}} {total_count}')
                lines.append(f"lekt_http_request_duration_ms_sum{{{labels}}} {total_sum:.2f}")
                lines.append(f"lekt_http_request_duration_ms_count{{{labels}}} {total_count}")

            lines.append("# HELP lekt_cache_requests_total Redis cache lookups by outcome.")
            lines.append("# TYPE lekt_cache_requests_total counter")
            for outcome, count in sorted(self._cache.items()):
                lines.append(f'lekt_cache_requests_total{{outcome="{_escape_label(outcome)}"}} {count}')

            lines.append("# HELP lekt_blocked_requests_total Requests blocked by anti-scraping or rate limits.")
            lines.append("# TYPE lekt_blocked_requests_total counter")
            for reason, count in sorted(self._blocked.items()):
                lines.append(f'lekt_blocked_requests_total{{reason="{_escape_label(reason)}"}} {count}')

            lines.append("# HELP lekt_db_errors_total Database errors handled by the API.")
            lines.append("# TYPE lekt_db_errors_total counter")
            lines.append(f"lekt_db_errors_total {self._db_errors}")

            lines.append("# HELP lekt_response_bytes_total HTTP response payload bytes (API egress).")
            lines.append("# TYPE lekt_response_bytes_total counter")
            for (route, outcome), total_b in sorted(self._response_bytes.items()):
                lines.append(
                    f'lekt_response_bytes_total{{route="{_escape_label(route)}",'
                    f'cache="{_escape_label(outcome)}"}} {total_b}'
                )

            lines.append("# HELP lekt_llm_tokens_total LLM tokens consumed by model and type.")
            lines.append("# TYPE lekt_llm_tokens_total counter")
            for (model, tok_type), total_t in sorted(self._llm_tokens.items()):
                lines.append(
                    f'lekt_llm_tokens_total{{model="{_escape_label(model)}",'
                    f'type="{_escape_label(tok_type)}"}} {total_t}'
                )

        return "\n".join(lines) + "\n"


    def build_otlp_payload(self, service_name: str = "lekt-api") -> dict[str, Any]:
        """Build an OTLP/HTTP JSON ExportMetricsServiceRequest payload (zero extra SDKs)."""
        now_ns = str(int(time.time() * 1_000_000_000))
        start_ns = str(int(self._started_at * 1_000_000_000))

        def _attr(k: str, v: str) -> dict[str, Any]:
            return {"key": k, "value": {"stringValue": v}}

        def _sum_metric(name: str, desc: str, points: list[dict[str, Any]]) -> dict[str, Any]:
            return {
                "name": name,
                "description": desc,
                "sum": {
                    "aggregationTemporality": 2,  # CUMULATIVE
                    "isMonotonic": True,
                    "dataPoints": points,
                },
            }

        metrics: list[dict[str, Any]] = []
        with self._lock:
            uptime = max(0.0, time.time() - self._started_at)
            metrics.append(
                {
                    "name": "lekt_process_uptime_seconds",
                    "description": "Process uptime in seconds.",
                    "gauge": {"dataPoints": [{"timeUnixNano": now_ns, "asDouble": round(uptime, 1)}]},
                }
            )
            if self._requests:
                metrics.append(
                    _sum_metric(
                        "lekt_http_requests_total",
                        "Total HTTP requests handled.",
                        [
                            {
                                "startTimeUnixNano": start_ns,
                                "timeUnixNano": now_ns,
                                "asInt": str(count),
                                "attributes": [_attr("method", m), _attr("route", r), _attr("status", s)],
                            }
                            for (m, r, s), count in sorted(self._requests.items())
                        ],
                    )
                )
            if self._duration_buckets:
                h_points: list[dict[str, Any]] = []
                for (m, r), cumulative in sorted(self._duration_buckets.items()):
                    # OTLP bucketCounts are per-bucket deltas (non-cumulative), plus overflow bucket.
                    per_bucket: list[str] = []
                    prev = 0
                    for c in cumulative:
                        per_bucket.append(str(max(0, c - prev)))
                        prev = c
                    total_count = self._duration_count[(m, r)]
                    per_bucket.append(str(max(0, total_count - prev)))
                    h_points.append(
                        {
                            "startTimeUnixNano": start_ns,
                            "timeUnixNano": now_ns,
                            "count": str(total_count),
                            "sum": round(self._duration_sum[(m, r)], 2),
                            "bucketCounts": per_bucket,
                            "explicitBounds": [float(b) for b in DURATION_BUCKETS_MS],
                            "attributes": [_attr("method", m), _attr("route", r)],
                        }
                    )
                metrics.append(
                    {
                        "name": "lekt_http_request_duration_ms",
                        "description": "HTTP request duration in milliseconds.",
                        "histogram": {
                            "aggregationTemporality": 2,  # CUMULATIVE
                            "dataPoints": h_points,
                        },
                    }
                )
            if self._cache:
                metrics.append(
                    _sum_metric(
                        "lekt_cache_requests_total",
                        "Redis cache lookups by outcome.",
                        [
                            {
                                "startTimeUnixNano": start_ns,
                                "timeUnixNano": now_ns,
                                "asInt": str(count),
                                "attributes": [_attr("outcome", outcome)],
                            }
                            for outcome, count in sorted(self._cache.items())
                        ],
                    )
                )
            if self._blocked:
                metrics.append(
                    _sum_metric(
                        "lekt_blocked_requests_total",
                        "Requests blocked by anti-scraping or rate limits.",
                        [
                            {
                                "startTimeUnixNano": start_ns,
                                "timeUnixNano": now_ns,
                                "asInt": str(count),
                                "attributes": [_attr("reason", reason)],
                            }
                            for reason, count in sorted(self._blocked.items())
                        ],
                    )
                )
            metrics.append(
                _sum_metric(
                    "lekt_db_errors_total",
                    "Database errors handled by the API.",
                    [{"startTimeUnixNano": start_ns, "timeUnixNano": now_ns, "asInt": str(self._db_errors)}],
                )
            )
            if self._response_bytes:
                metrics.append(
                    _sum_metric(
                        "lekt_response_bytes_total",
                        "HTTP response payload bytes (API egress).",
                        [
                            {
                                "startTimeUnixNano": start_ns,
                                "timeUnixNano": now_ns,
                                "asInt": str(total_b),
                                "attributes": [_attr("route", route), _attr("cache", outcome)],
                            }
                            for (route, outcome), total_b in sorted(self._response_bytes.items())
                        ],
                    )
                )
            if self._llm_tokens:
                metrics.append(
                    _sum_metric(
                        "lekt_llm_tokens_total",
                        "LLM tokens consumed by model and type.",
                        [
                            {
                                "startTimeUnixNano": start_ns,
                                "timeUnixNano": now_ns,
                                "asInt": str(total_t),
                                "attributes": [_attr("model", model), _attr("type", tok_type)],
                            }
                            for (model, tok_type), total_t in sorted(self._llm_tokens.items())
                        ],
                    )
                )

        resource_attrs = [_attr("service.name", service_name)]
        env = "production" if os.environ.get("RENDER") else "development"
        resource_attrs.append(_attr("deployment.environment", env))
        if commit := os.environ.get("RENDER_GIT_COMMIT"):
            resource_attrs.append(_attr("service.version", commit[:7]))

        return {
            "resourceMetrics": [
                {
                    "resource": {"attributes": resource_attrs},
                    "scopeMetrics": [{"scope": {"name": "lekt-api"}, "metrics": metrics}],
                }
            ]
        }


def parse_otlp_headers(raw: str | None) -> dict[str, str]:
    """Parse W3C/OTel comma-separated key=value header string."""
    headers: dict[str, str] = {}
    if not raw:
        return headers
    for part in raw.split(","):
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        k = unquote(k.strip())
        v = unquote(v.strip())
        if k and v:
            headers[k] = v
    return headers


async def push_otlp_once(
    *,
    endpoint: str,
    headers_raw: str | None,
    service_name: str = "lekt-api",
    store: MetricsStore | None = None,
    client: httpx.AsyncClient | None = None,
) -> bool:
    """Push one OTLP/HTTP JSON metrics batch. Fails soft (logs warning, never raises)."""
    target = f"{endpoint.rstrip('/')}/v1/metrics"
    headers = {"Content-Type": "application/json", **parse_otlp_headers(headers_raw)}
    payload = (store or metrics_store).build_otlp_payload(service_name=service_name)
    try:
        if client is not None:
            resp = await client.post(target, json=payload, headers=headers, timeout=10.0)
        else:
            async with httpx.AsyncClient(timeout=10.0) as tmp:
                resp = await tmp.post(target, json=payload, headers=headers)
        if resp.status_code >= 400:
            logger.warning("OTLP metrics push returned HTTP %s: %s", resp.status_code, resp.text[:200])
            return False
        return True
    except Exception as exc:  # noqa: BLE001 — observability must never crash the API
        logger.warning("OTLP metrics push failed: %s", exc)
        return False


async def run_otlp_pusher(
    *,
    endpoint: str,
    headers_raw: str | None,
    service_name: str,
    interval_seconds: int = 60,
    stop_event: asyncio.Event | None = None,
) -> None:
    """Background loop pushing OTLP metrics periodically until cancelled or stop_event is set."""
    interval = max(15, interval_seconds)
    async with httpx.AsyncClient(timeout=10.0) as client:
        while stop_event is None or not stop_event.is_set():
            await push_otlp_once(
                endpoint=endpoint,
                headers_raw=headers_raw,
                service_name=service_name,
                client=client,
            )
            if stop_event is None:
                await asyncio.sleep(interval)
            else:
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=interval)
                except asyncio.TimeoutError:
                    pass


metrics_store = MetricsStore()
