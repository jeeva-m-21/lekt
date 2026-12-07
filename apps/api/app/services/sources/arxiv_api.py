"""arXiv Atom API helpers (category lookup for papers discovered via other sources)."""
import xml.etree.ElementTree as ET

import httpx

from app.services.arxiv_harvester import normalize_arxiv_id

ARXIV_API_URL = "https://export.arxiv.org/api/query"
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
            resp = await client.get(
                ARXIV_API_URL,
                params={"id_list": ",".join(ids), "max_results": str(len(ids))},
            )
            resp.raise_for_status()
            result.update(parse_arxiv_atom_categories(resp.text))
        except (httpx.HTTPError, ET.ParseError):
            continue
    return result
