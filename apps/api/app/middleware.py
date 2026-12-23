"""Cross-cutting HTTP concerns: per-client rate limiting and Server-Timing."""

from __future__ import annotations

import time

from fastapi import HTTPException, Request
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import settings
from app.metrics import metrics_store
from app.services.upstash import get_redis

WINDOW_SECONDS = 60
_BLOCKED_BOT_TOKENS: tuple[str, ...] = (
    "gptbot",
    "claudebot",
    "anthropic-ai",
    "ccbot",
    "bytespider",
    "amazonbot",
    "petalbot",
    "ahrefsbot",
    "semrushbot",
    "mj12bot",
    "dataforseobot",
    "scrapy",
    "omgili",
)


def is_blocked_scraper(request: Request) -> bool:
    ua = (request.headers.get("user-agent") or "").lower()
    return any(tok in ua for tok in _BLOCKED_BOT_TOKENS)


def client_ip(request: Request) -> str:
    """Client address behind Render's Cloudflare edge.

    Only headers the edge sets can key a rate limit. Measured against production (2026-12-12):
    Cloudflare answers 403 to a request that brings its own ``cf-connecting-ip``, so that header is
    trustworthy; ``true-client-ip`` passed straight through and let one client rotate past the auth
    limit, so it is never read. Without Cloudflare, the last X-Forwarded-For hop is the one the
    proxy appended (earlier hops are whatever the client sent)."""
    if value := request.headers.get("cf-connecting-ip"):
        return value.strip()
    if forwarded := request.headers.get("x-forwarded-for"):
        return forwarded.split(",")[-1].strip()
    return request.client.host if request.client else "unknown"


async def rate_limit(request: Request) -> None:
    """Block known bulk scrapers and enforce fixed-window rate limits in Redis. Fails open."""
    if is_blocked_scraper(request):
        metrics_store.record_block("scraper_ua")
        raise HTTPException(status_code=403, detail="automated scraping is not permitted")

    redis = get_redis()
    if redis is None:
        return
    if request.url.path.startswith("/v1/auth/"):
        scope, limit = "auth", settings.rate_limit_auth_per_minute
    elif request.url.path.startswith("/v1/audio/"):
        # A cache miss runs text-to-speech for the whole brief: far costlier than a read.
        scope, limit = "audio", settings.rate_limit_audio_per_minute
    elif request.url.path.startswith("/v1/papers/") or bool((request.query_params.get("q") or "").strip()):
        # Full-document reads and full-text search carry the heaviest DB/Redis payloads.
        scope, limit = "heavy", settings.rate_limit_heavy_per_minute
    else:
        scope, limit = "api", settings.rate_limit_per_minute

    now = int(time.time())
    key = f"lekt:rl:{scope}:{client_ip(request)}:{now // WINDOW_SECONDS}"
    result = await redis.pipeline([["INCR", key], ["EXPIRE", key, WINDOW_SECONDS + 5]])
    if not result:
        return
    if int(result[0] or 0) > limit:
        metrics_store.record_block("rate_limit")
        raise HTTPException(
            status_code=429,
            detail="rate limit exceeded",
            headers={
                "Retry-After": str(max(1, WINDOW_SECONDS - now % WINDOW_SECONDS)),
                "X-RateLimit-Limit": str(limit),
                "X-RateLimit-Remaining": "0",
            },
        )


class ServerTimingMiddleware:
    """Adds ``Server-Timing: app;dur=<ms>`` (time until the response starts) to every response, so
    clients and the post-deploy smoke test can separate server time from network time."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = time.perf_counter()
        method = str(scope.get("method") or "GET")
        path = str(scope.get("path") or "/")
        cache_outcome = "none"
        body_bytes = 0

        async def send_with_timing(message: Message) -> None:
            nonlocal cache_outcome, body_bytes
            if message["type"] == "http.response.start":
                ms = (time.perf_counter() - started) * 1000
                status = int(message.get("status") or 0)
                raw_headers = list(message.get("headers", []))
                metrics_store.record_request(method, path, status, ms)
                for k, v in raw_headers:
                    if k.lower() == b"x-cache":
                        cache_outcome = v.decode("latin-1", errors="ignore")
                        metrics_store.record_cache(cache_outcome)
                        break
                headers = [*raw_headers, (b"server-timing", f"app;dur={ms:.1f}".encode())]
                message = {**message, "headers": headers}
            elif message["type"] == "http.response.body":
                body_bytes += len(message.get("body") or b"")
                if not message.get("more_body", False):
                    metrics_store.record_response_bytes(path, body_bytes, cache_outcome)
            await send(message)

        await self.app(scope, receive, send_with_timing)
