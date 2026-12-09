"""Shared response cache in Redis with generation-based invalidation.

Every cached value is stored with the cache *generation* it was computed under. A lookup reads the
current generation and the value in ONE pipelined round trip and only accepts a value from the
current generation. Invalidating everything (the daily ingest, after storing new papers) is a
single ``INCR`` — no key scans, no per-key deletes, consistent across every API instance at once.
Old entries simply age out through their TTL.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Awaitable, Callable
from typing import Any

from app.services.upstash import get_redis

GEN_KEY = "lekt:cache:gen"
KEY_PREFIX = "lekt:cache"
MAX_VALUE_BYTES = 900_000  # stay under Upstash's request-size limit; bigger values aren't cached


def reset_local_state() -> None:
    """Kept for tests; the cache holds no per-process state."""


def _key(namespace: str, parts: list[Any]) -> str:
    digest = hashlib.sha1(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()[:24]
    return f"{KEY_PREFIX}:{namespace}:{digest}"


async def cached_json(
    namespace: str,
    parts: list[Any],
    *,
    ttl: int,
    producer: Callable[[], Awaitable[Any]],
) -> tuple[Any, bool]:
    """Return ``(value, hit)``. ``producer`` must return JSON-serialisable data; if it raises,
    nothing is cached and the exception propagates."""
    redis = get_redis()
    if redis is None:
        return await producer(), False

    key = _key(namespace, parts)
    found = await redis.pipeline([["GET", GEN_KEY], ["GET", key]])
    generation: str | None = None
    if found is not None:
        generation = str(found[0] or "0")
        if found[1]:
            try:
                entry = json.loads(found[1])
                if entry.get("g") == generation:
                    return entry["v"], True
            except (ValueError, TypeError, KeyError):
                pass

    value = await producer()
    if generation is not None:
        payload = json.dumps({"g": generation, "v": value}, separators=(",", ":"), default=str)
        if len(payload.encode()) <= MAX_VALUE_BYTES:
            await redis.command("SET", key, payload, "EX", ttl)
    return value, False


async def bump_generation() -> int | None:
    """Invalidate every cached response (called after the ingest stores or upgrades papers)."""
    redis = get_redis()
    if redis is None:
        return None
    return await redis.command("INCR", GEN_KEY)
