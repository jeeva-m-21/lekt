"""Fireworks reranker (qwen3-reranker-8b): query-vs-document relevance in [0, 1].

The admission gate uses it as a *semantic interest* signal: category codes can't tell an LLM-serving
paper from a crop-yield regression paper (both cs.LG), the reranker can. Fails soft: any error → None
and the gate falls back to category/term interest.
"""
from __future__ import annotations

import logging

import httpx

from app.config import settings

logger = logging.getLogger(__name__)

DEFAULT_MODEL = "fireworks/qwen3-reranker-8b"


async def rerank_scores(
    query: str,
    docs: list[str],
    *,
    api_key: str | None,
    client: httpx.AsyncClient | None = None,
    batch: int = 64,
    base_url: str | None = None,
    model: str = DEFAULT_MODEL,
    timeout: float = 60.0,
) -> list[float] | None:
    """Relevance score per doc, in input order. None if unconfigured or any batch fails."""
    if not api_key or not docs:
        return None if not api_key else []
    url = f"{(base_url or settings.fireworks_base_url).rstrip('/')}/rerank"
    own = client is None
    http = client or httpx.AsyncClient(timeout=timeout)
    scores = [0.0] * len(docs)
    try:
        for start in range(0, len(docs), batch):
            chunk = docs[start : start + batch]
            resp = await http.post(
                url,
                headers={"Authorization": f"Bearer {api_key}"},
                json={"model": model, "query": query, "documents": chunk, "top_n": len(chunk)},
            )
            resp.raise_for_status()
            body = resp.json()
            for item in body.get("data") or body.get("results") or []:
                idx = start + int(item["index"])
                if 0 <= idx < len(scores):
                    scores[idx] = float(item["relevance_score"])
        return scores
    except (httpx.HTTPError, KeyError, IndexError, ValueError, TypeError) as exc:
        logger.warning("reranker unavailable (%s); falling back to category interest", type(exc).__name__)
        return None
    finally:
        if own:
            await http.aclose()
