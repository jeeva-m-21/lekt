"""OpenAlex significance signals for arXiv papers: citations, topic and the authors' track record.

arXiv papers are registered in OpenAlex under the DataCite DOI ``10.48550/arxiv.<id>``. New papers
appear with a lag of a few days, so callers must treat "not indexed" as unknown, not as weak.
Budget: without a key OpenAlex allows ~1000 list calls/day per IP; set OPENALEX_API_KEY for more.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx

from app.services.arxiv_harvester import normalize_arxiv_id
from app.services.sources.hackernews import extract_arxiv_id

OPENALEX_BASE = "https://api.openalex.org"
_ARXIV_DOI_PREFIX = "10.48550/arxiv."
_DOI_URL_PREFIX = "https://doi.org/"


@dataclass(frozen=True)
class OpenAlexSignal:
    cited_by_count: int = 0
    max_author_h: int | None = None  # None = author stats unavailable
    topic: str | None = None
    field: str | None = None


def _short_id(openalex_id: str | None) -> str | None:
    if not openalex_id:
        return None
    return openalex_id.rsplit("/", 1)[-1]


def _arxiv_id_of(work: dict[str, Any]) -> str | None:
    """A work's arXiv ID: from its DOI when that is the arXiv DataCite DOI, else from the arXiv
    location (papers published at a venue are merged under the venue DOI)."""
    doi = str(work.get("doi") or "").lower()
    if doi.startswith(_DOI_URL_PREFIX):
        doi = doi[len(_DOI_URL_PREFIX) :]
    if doi.startswith(_ARXIV_DOI_PREFIX):
        return normalize_arxiv_id(doi[len(_ARXIV_DOI_PREFIX) :])
    for loc in work.get("locations") or []:
        for url in (loc.get("landing_page_url"), loc.get("pdf_url")):
            aid = extract_arxiv_id(url)
            if aid:
                return aid
    return None


def parse_openalex_works(payload: dict[str, Any], wanted: set[str]) -> dict[str, dict[str, Any]]:
    """arXiv ID -> work facts, keeping only results whose DOI is one we asked for."""
    out: dict[str, dict[str, Any]] = {}
    for work in payload.get("results") or []:
        aid = _arxiv_id_of(work)
        if aid is None or aid not in wanted:
            continue
        topic = work.get("primary_topic") or {}
        out[aid] = {
            "cited_by_count": int(work.get("cited_by_count") or 0),
            "author_ids": [
                a
                for a in (_short_id((w.get("author") or {}).get("id")) for w in work.get("authorships") or [])
                if a
            ],
            "topic": topic.get("display_name"),
            "field": (topic.get("field") or {}).get("display_name"),
        }
    return out


def parse_openalex_authors(payload: dict[str, Any]) -> dict[str, int]:
    out: dict[str, int] = {}
    for author in payload.get("results") or []:
        aid = _short_id(author.get("id"))
        if aid:
            out[aid] = int((author.get("summary_stats") or {}).get("h_index") or 0)
    return out


async def _get(client: httpx.AsyncClient, path: str, params: dict[str, str]) -> dict[str, Any] | None:
    try:
        resp = await client.get(f"{OPENALEX_BASE}{path}", params=params)
        resp.raise_for_status()
        return resp.json()
    except (httpx.HTTPError, ValueError) as exc:
        print(f"[openalex] {path} failed: {type(exc).__name__}: {exc}", flush=True)
        return None


async def fetch_openalex_signals(
    arxiv_ids: list[str],
    client: httpx.AsyncClient | None = None,
    api_key: str | None = None,
    batch: int = 50,
) -> dict[str, OpenAlexSignal]:
    """Signals for the papers OpenAlex has indexed. Never raises; failed batches are skipped."""
    if client is None:
        async with httpx.AsyncClient(timeout=30.0) as own:
            return await fetch_openalex_signals(arxiv_ids, own, api_key, batch)

    auth = {"api_key": api_key} if api_key else {}
    ids = list(dict.fromkeys(arxiv_ids))
    works: dict[str, dict[str, Any]] = {}
    for i in range(0, len(ids), batch):
        chunk = ids[i : i + batch]
        payload = await _get(
            client,
            "/works",
            {
                "filter": "doi:" + "|".join(f"{_ARXIV_DOI_PREFIX}{a}" for a in chunk),
                "select": "doi,cited_by_count,primary_topic,authorships,locations",
                "per-page": str(batch),
                **auth,
            },
        )
        if payload:
            works.update(parse_openalex_works(payload, set(chunk)))

    author_ids = list(dict.fromkeys(a for w in works.values() for a in w["author_ids"]))
    h_index: dict[str, int] = {}
    authors_ok = True
    for i in range(0, len(author_ids), batch):
        chunk = author_ids[i : i + batch]
        payload = await _get(
            client,
            "/authors",
            {"filter": "id:" + "|".join(chunk), "select": "id,summary_stats", "per-page": str(batch), **auth},
        )
        if payload is None:
            authors_ok = False
            continue
        h_index.update(parse_openalex_authors(payload))

    out: dict[str, OpenAlexSignal] = {}
    for aid, w in works.items():
        hs = [h_index[a] for a in w["author_ids"] if a in h_index]
        max_h = max(hs) if hs else (0 if authors_ok and w["author_ids"] else None)
        out[aid] = OpenAlexSignal(
            cited_by_count=w["cited_by_count"], max_author_h=max_h, topic=w["topic"], field=w["field"]
        )
    return out
