"""Hugging Face Daily Papers source: community-curated arXiv papers with upvotes."""
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx

from app.services.arxiv_harvester import HarvestedPaper, normalize_arxiv_id, plausible_published_at
from app.services.sources.arxiv_api import fetch_arxiv_categories

HF_DAILY_URL = "https://huggingface.co/api/daily_papers"


def _ws(text: Any) -> str:
    return " ".join(str(text or "").split())


def _date(raw: Any) -> date:
    try:
        return datetime.fromisoformat(str(raw).replace("Z", "+00:00")).date()
    except ValueError:
        return datetime.now(timezone.utc).date()


def parse_hf_daily_papers(payload: Any) -> list[HarvestedPaper]:
    records: list[HarvestedPaper] = []
    if not isinstance(payload, list):
        return records
    for entry in payload:
        paper = entry.get("paper") if isinstance(entry, dict) else None
        if not isinstance(paper, dict):
            continue
        raw_id = str(paper.get("id") or "").strip()
        title = _ws(paper.get("title"))
        abstract = _ws(paper.get("summary"))
        if not raw_id or not title or not abstract:
            continue
        aid = normalize_arxiv_id(raw_id)
        authors = [
            {"name": _ws(a.get("name"))}
            for a in paper.get("authors") or []
            if isinstance(a, dict) and _ws(a.get("name")) and not a.get("hidden")
        ]
        records.append(
            HarvestedPaper(
                arxiv_id=aid,
                title=title,
                abstract=abstract,
                authors=authors,
                categories=[],
                published_at=plausible_published_at(aid, _date(paper.get("publishedAt"))),
                oa_pdf_url=f"https://arxiv.org/pdf/{aid}",
                ar5iv_url=f"https://ar5iv.labs.arxiv.org/html/{aid}",
                source="huggingface",
                upvotes=int(paper.get("upvotes") or 0),
                code_url=paper.get("githubRepo") or None,
            )
        )
    return records


class HuggingFaceDailySource:
    name = "huggingface"

    def __init__(self, client: httpx.AsyncClient | None = None, per_day_limit: int = 50) -> None:
        self._client = client
        self.per_day_limit = per_day_limit

    async def fetch(self, days_back: int = 3, today: date | None = None) -> list[HarvestedPaper]:
        ref = today or date.today()
        owns = self._client is None
        client = self._client or httpx.AsyncClient(timeout=30.0, follow_redirects=True)
        merged: dict[str, HarvestedPaper] = {}
        try:
            for offset in range(max(1, days_back)):
                day = ref - timedelta(days=offset)
                try:
                    resp = await client.get(
                        HF_DAILY_URL,
                        params={"date": day.isoformat(), "limit": str(self.per_day_limit)},
                    )
                    resp.raise_for_status()
                    batch = parse_hf_daily_papers(resp.json())
                except (httpx.HTTPError, ValueError):
                    continue
                for rec in batch:
                    prev = merged.get(rec.arxiv_id)
                    if prev is None or rec.upvotes > prev.upvotes:
                        merged[rec.arxiv_id] = rec

            if merged:
                cats = await fetch_arxiv_categories(list(merged), client)
                for aid, rec in merged.items():
                    rec.categories = cats.get(aid, [])
        finally:
            if owns:
                await client.aclose()
        return list(merged.values())
