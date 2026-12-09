"""arXiv Atom API helpers (metadata/category lookup for papers discovered via other sources)."""
import asyncio
import logging
import re
import xml.etree.ElementTree as ET
from datetime import date
from typing import Any

import httpx

from app.services.arxiv_harvester import normalize_arxiv_id

ARXIV_API_URL = "https://export.arxiv.org/api/query"
RETRY_DELAYS = (3.0, 10.0)  # arXiv asks for >= 3 s between calls; 429 "Rate exceeded" under load

logger = logging.getLogger(__name__)


async def _get_with_retry(client: httpx.AsyncClient, params: dict[str, str]) -> httpx.Response:
    """GET the Atom API, retrying 429/5xx with backoff. Raises httpx.HTTPError when out of retries."""
    for delay in (*RETRY_DELAYS, None):
        resp = await client.get(ARXIV_API_URL, params=params)
        if resp.status_code != 429 and resp.status_code < 500:
            break
        if delay is None:
            logger.warning("arXiv API still %s after %d retries", resp.status_code, len(RETRY_DELAYS))
            break
        await asyncio.sleep(delay)
    resp.raise_for_status()
    return resp
_ATOM = "{http://www.w3.org/2005/Atom}"
_ARXIV = "{http://arxiv.org/schemas/atom}"


def parse_arxiv_atom_categories(xml_text: str) -> dict[str, list[str]]:
    """Map canonical arXiv ID -> categories, primary category first."""
    root = ET.fromstring(xml_text)
    out: dict[str, list[str]] = {}
    for entry in root.findall(f"{_ATOM}entry"):
        raw_id = (entry.findtext(f"{_ATOM}id") or "").strip()
        if "/abs/" not in raw_id:
            continue
        aid = normalize_arxiv_id(raw_id.split("/abs/", 1)[1])
        cats = [c.attrib.get("term", "") for c in entry.findall(f"{_ATOM}category")]
        cats = [c for c in cats if c]
        primary_el = entry.find(f"{_ARXIV}primary_category")
        primary = primary_el.attrib.get("term") if primary_el is not None else None
        if primary:
            cats = [primary] + [c for c in cats if c != primary]
        out[aid] = cats
    return out


async def fetch_arxiv_categories(
    arxiv_ids: list[str], client: httpx.AsyncClient, batch: int = 100
) -> dict[str, list[str]]:
    """Look up categories for up to ``batch`` IDs per request. Failures yield an empty map."""
    result: dict[str, list[str]] = {}
    for i in range(0, len(arxiv_ids), batch):
        ids = arxiv_ids[i : i + batch]
        try:
            resp = await _get_with_retry(client, {"id_list": ",".join(ids), "max_results": str(len(ids))})
            result.update(parse_arxiv_atom_categories(resp.text))
        except (httpx.HTTPError, ET.ParseError):
            continue
    return result


def _ws(text: str | None) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def parse_arxiv_atom_entries(xml_text: str) -> dict[str, dict[str, Any]]:
    """Map canonical arXiv ID -> title, abstract, authors, categories (primary first), published_at."""
    root = ET.fromstring(xml_text)
    categories = parse_arxiv_atom_categories(xml_text)
    out: dict[str, dict[str, Any]] = {}
    for entry in root.findall(f"{_ATOM}entry"):
        raw_id = (entry.findtext(f"{_ATOM}id") or "").strip()
        if "/abs/" not in raw_id:
            continue
        aid = normalize_arxiv_id(raw_id.split("/abs/", 1)[1])
        published = (entry.findtext(f"{_ATOM}published") or "").strip()[:10]
        try:
            published_at = date.fromisoformat(published)
        except ValueError:
            published_at = None
        out[aid] = {
            "title": _ws(entry.findtext(f"{_ATOM}title")),
            "abstract": _ws(entry.findtext(f"{_ATOM}summary")),
            "authors": [
                {"name": _ws(a.findtext(f"{_ATOM}name"))}
                for a in entry.findall(f"{_ATOM}author")
                if _ws(a.findtext(f"{_ATOM}name"))
            ],
            "categories": categories.get(aid, []),
            "published_at": published_at,
        }
    return out


async def fetch_arxiv_metadata(
    arxiv_ids: list[str], client: httpx.AsyncClient, batch: int = 100
) -> dict[str, dict[str, Any]]:
    """Full metadata for up to ``batch`` IDs per request. Failed batches are skipped."""
    result: dict[str, dict[str, Any]] = {}
    for i in range(0, len(arxiv_ids), batch):
        ids = arxiv_ids[i : i + batch]
        try:
            resp = await _get_with_retry(client, {"id_list": ",".join(ids), "max_results": str(len(ids))})
            result.update(parse_arxiv_atom_entries(resp.text))
        except (httpx.HTTPError, ET.ParseError):
            continue
    return result
