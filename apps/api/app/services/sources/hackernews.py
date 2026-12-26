"""Hacker News: arXiv papers engineers are discussing, ranked by HN points.

Uses the public Algolia HN Search API (no key). HN gives only a URL + points, so title,
abstract, authors and categories come from the arXiv Atom API.
"""
from __future__ import annotations

import re
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import httpx

from app.services.arxiv_harvester import HarvestedPaper, normalize_arxiv_id, plausible_published_at
from app.services.sources.arxiv_api import fetch_arxiv_metadata

HN_SEARCH_URL = "https://hn.algolia.com/api/v1/search_by_date"
_ARXIV_HOSTS = {"arxiv.org", "www.arxiv.org", "export.arxiv.org"}
_ARXIV_PATH_RE = re.compile(
    r"^/(?:abs|pdf|html)/(\d{4}\.\d{4,5}|[a-z\-]+(?:\.[A-Z]{2})?/\d{7})(?:v\d+)?(?:\.pdf)?/?$",
    re.IGNORECASE,
)


def extract_arxiv_id(url: str | None) -> str | None:
    """Canonical arXiv ID from an arxiv.org abs/pdf/html link, else None."""
    if not url:
        return None
    parsed = urlparse(url)
    if (parsed.hostname or "").lower() not in _ARXIV_HOSTS:
        return None
    m = _ARXIV_PATH_RE.match(parsed.path)
    return normalize_arxiv_id(m.group(1)) if m else None


def parse_hn_hits(payload: dict[str, Any], min_points: int = 10) -> dict[str, int]:
    """arXiv ID -> highest HN points among stories linking it (stories below min_points dropped)."""
    out: dict[str, int] = {}
    for hit in payload.get("hits") or []:
        aid = extract_arxiv_id(hit.get("url"))
        points = int(hit.get("points") or 0)
        if aid and points >= min_points:
            out[aid] = max(points, out.get(aid, 0))
    return out


class HackerNewsSource:
    def __init__(
        self,
        client: httpx.AsyncClient | None = None,
        min_points: int = 10,
        max_age_days: int = 365,
    ) -> None:
        self._client = client
        self.min_points = min_points
        self.max_age_days = max_age_days

    async def fetch(self, days_back: int = 3, today: date | None = None) -> list[HarvestedPaper]:
        if self._client is not None:
            return await self._fetch(self._client, days_back, today)
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            return await self._fetch(client, days_back, today)

    async def _fetch(
        self, client: httpx.AsyncClient, days_back: int, today: date | None
    ) -> list[HarvestedPaper]:
        today = today or datetime.now(timezone.utc).date()
        # HN discussion lags submission; look back at least a week so points have accrued.
        since = today - timedelta(days=max(days_back, 7))
        since_ts = int(datetime(since.year, since.month, since.day, tzinfo=timezone.utc).timestamp())
        try:
            resp = await client.get(
                HN_SEARCH_URL,
                params={
                    "query": "arxiv.org",
                    "restrictSearchableAttributes": "url",
                    "tags": "story",
                    "numericFilters": f"created_at_i>{since_ts},points>={self.min_points}",
                    "hitsPerPage": "100",
                },
            )
            resp.raise_for_status()
            points = parse_hn_hits(resp.json(), min_points=self.min_points)
        except (httpx.HTTPError, ValueError) as exc:
            print(f"[hackernews] search failed: {type(exc).__name__}: {exc}", flush=True)
            return []
        if not points:
            return []

        meta = await fetch_arxiv_metadata(sorted(points), client)
        oldest = today - timedelta(days=self.max_age_days)
        records: list[HarvestedPaper] = []
        for aid, pts in sorted(points.items(), key=lambda kv: -kv[1]):
            m = meta.get(aid)
            if not m or not m["title"]:
                continue
            published = plausible_published_at(aid, m["published_at"] or today)
            if published < oldest:
                continue
            records.append(
                HarvestedPaper(
                    arxiv_id=aid,
                    title=m["title"],
                    abstract=m["abstract"],
                    authors=m["authors"],
                    categories=m["categories"],
                    published_at=published,
                    oa_pdf_url=f"https://arxiv.org/pdf/{aid}",
                    ar5iv_url=f"https://ar5iv.labs.arxiv.org/html/{aid}",
                    source="hackernews",
                    upvotes=pts,
                )
            )
        return records
