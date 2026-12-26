"""Minimal Upstash Redis client over the REST API (HTTPS + JSON), built on httpx.

Why REST instead of a TCP Redis driver: no extra dependency, no connection pool to babysit on a
sleeping free-tier instance, and one HTTP round trip per pipeline.

Redis is an optimisation, never a dependency: every call fails open (returns ``None``), and after
an error a short circuit breaker skips Redis entirely so a Redis outage adds no latency.
"""

from __future__ import annotations

import logging
import time
from typing import Any

import httpx

from app.config import settings

log = logging.getLogger(__name__)

BREAKER_SECONDS = 30.0


class UpstashRedis:
    def __init__(self, url: str, token: str, *, timeout: float = 1.5, client: httpx.AsyncClient | None = None) -> None:
        self._url = url.rstrip("/")
        self._headers = {"Authorization": f"Bearer {token}"}
        self._client = client or httpx.AsyncClient(timeout=timeout)
        self._down_until = 0.0

    @property
    def available(self) -> bool:
        return time.monotonic() >= self._down_until

    async def _post(self, path: str, body: list[Any]) -> Any:
        if not self.available:
            return None
        try:
            resp = await self._client.post(f"{self._url}{path}", json=body, headers=self._headers)
            resp.raise_for_status()
            return resp.json()
        except (httpx.HTTPError, ValueError) as exc:
            self._down_until = time.monotonic() + BREAKER_SECONDS
            log.warning("redis unavailable (%s); bypassing for %.0fs", type(exc).__name__, BREAKER_SECONDS)
            return None

    async def command(self, *args: Any) -> Any:
        data = await self._post("", list(args))
        return None if data is None else data.get("result")

    async def pipeline(self, commands: list[list[Any]]) -> list[Any] | None:
        """Run several commands in one round trip. ``None`` if Redis is unavailable."""
        data = await self._post("/pipeline", commands)
        if data is None or not isinstance(data, list):
            return None
        if any(isinstance(item, dict) and "error" in item for item in data):
            self._down_until = time.monotonic() + BREAKER_SECONDS
            log.warning("redis pipeline error; bypassing for %.0fs", BREAKER_SECONDS)
            return None
        return [item.get("result") for item in data]

    async def aclose(self) -> None:
        await self._client.aclose()


_redis: UpstashRedis | None = None
_configured = False


def get_redis() -> UpstashRedis | None:
    """The shared client, or ``None`` when Redis isn't configured (local dev, tests, CI)."""
    global _redis, _configured
    if not _configured:
        _configured = True
        if settings.upstash_redis_rest_url and settings.upstash_redis_rest_token:
            _redis = UpstashRedis(settings.upstash_redis_rest_url, settings.upstash_redis_rest_token)
    return _redis


async def reset_redis() -> None:
    """Close and clear the shared client (for shutdown or event-loop resets)."""
    global _redis, _configured
    client = _redis
    _redis = None
    _configured = False
    if client is not None:
        await client.aclose()
