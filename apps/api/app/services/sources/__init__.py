"""Pluggable paper sources. Each source returns ``HarvestedPaper`` records keyed by arXiv ID.

Registered sources (enable/disable via ``settings.ingest_sources``):
- ``arxiv``        — arXiv OAI-PMH, every set implied by ``settings.arxiv_categories``
- ``huggingface``  — Hugging Face Daily Papers (community-curated, carries upvotes + code links)
- ``hackernews``   — arXiv papers linked from Hacker News stories, ranked by HN points
"""
from datetime import date, timedelta

from app.config import settings
from app.services.arxiv_harvester import ArxivHarvester, HarvestedPaper
from app.services.sources.hackernews import HackerNewsSource
from app.services.sources.huggingface import HuggingFaceDailySource


async def fetch_from_sources(
    names: list[str] | None = None,
    days_back: int = 3,
    max_pages: int = 1,
) -> dict[str, list[HarvestedPaper]]:
    """Run each enabled source; a failing source is logged and skipped, never fatal."""
    enabled = names or list(settings.ingest_sources)
    out: dict[str, list[HarvestedPaper]] = {}
    for name in enabled:
        try:
            if name == "arxiv":
                harvester = ArxivHarvester()
                out[name] = await harvester.fetch_records(
                    from_date=date.today() - timedelta(days=days_back),
                    max_pages=max_pages,
                )
            elif name == "huggingface":
                out[name] = await HuggingFaceDailySource().fetch(days_back=days_back)
            elif name == "hackernews":
                out[name] = await HackerNewsSource().fetch(days_back=days_back)
            else:
                print(f"[ingest] unknown source '{name}', skipping", flush=True)
        except Exception as exc:  # noqa: BLE001 - one bad source must not kill the run
            print(f"[ingest] source '{name}' failed: {type(exc).__name__}: {exc}", flush=True)
            out[name] = []
    return out
