"""Semantic Scholar citation enrichment (fills citation_count / influential_citation_count)."""
import asyncio
from typing import Any

import httpx
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Paper

S2_BATCH_URL = "https://api.semanticscholar.org/graph/v1/paper/batch"


def apply_s2_counts(arxiv_ids: list[str], payload: Any) -> dict[str, tuple[int, int]]:
    """S2 batch returns results positionally (null for unknown IDs)."""
    out: dict[str, tuple[int, int]] = {}
    if not isinstance(payload, list):
        return out
    for aid, item in zip(arxiv_ids, payload):
        if not isinstance(item, dict):
            continue
        out[aid] = (
            int(item.get("citationCount") or 0),
            int(item.get("influentialCitationCount") or 0),
        )
    return out


async def enrich_citations(
    session: AsyncSession,
    limit: int = 400,
    api_key: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> int:
    """Refresh citation counts for the most recent ``limit`` arXiv papers. Never raises."""
    ids = list(
        (
            await session.scalars(
                select(Paper.arxiv_id)
                .where(Paper.arxiv_id.is_not(None))
                .order_by(Paper.published_at.desc())
                .limit(limit)
            )
        ).all()
    )
    if not ids:
        return 0

    owns = client is None
    http = client or httpx.AsyncClient(timeout=30.0)
    headers = {"x-api-key": api_key} if api_key else {}
    updated = 0
    try:
        for i in range(0, len(ids), 500):
            chunk = ids[i : i + 500]
            payload = None
            for attempt in range(3):
                try:
                    resp = await http.post(
                        S2_BATCH_URL,
                        params={"fields": "citationCount,influentialCitationCount"},
                        json={"ids": [f"ARXIV:{a}" for a in chunk]},
                        headers=headers,
                    )
                    if resp.status_code == 429:
                        await asyncio.sleep(5 * (attempt + 1))
                        continue
                    resp.raise_for_status()
                    payload = resp.json()
                    break
                except (httpx.HTTPError, ValueError) as exc:
                    print(f"[citations] S2 batch failed: {exc}", flush=True)
                    break
            for aid, (cites, infl) in apply_s2_counts(chunk, payload).items():
                await session.execute(
                    update(Paper)
                    .where(Paper.arxiv_id == aid)
                    .values(citation_count=cites, influential_citation_count=infl)
                )
                updated += 1
        await session.commit()
    finally:
        if owns:
            await http.aclose()
    return updated
