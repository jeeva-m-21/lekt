import hashlib
import logging
import math
import re
from collections.abc import Sequence
from typing import Any

import httpx

from app.config import settings

logger = logging.getLogger(__name__)

OPENALEX_WORKS_URL = "https://api.openalex.org/works"
S2_BATCH_URL = "https://api.semanticscholar.org/graph/v1/paper/batch"
S2_DEFAULT_FIELDS = (
    "paperId,externalIds,title,citationCount,influentialCitationCount,"
    "embedding.specter_v2,openAccessPdf"
)

_TOKEN_RE = re.compile(r"[a-z0-9]+")


def normalize_vector(vec: Sequence[float]) -> list[float]:
    """L2-normalize a vector; returns unit vector (or first-axis unit if zero)."""
    if not vec:
        return []
    norm = math.sqrt(sum(float(x) * float(x) for x in vec))
    if norm <= 1e-12:
        out = [0.0] * len(vec)
        out[0] = 1.0
        return out
    return [float(x) / norm for x in vec]


def compute_fallback_embedding(text: str, dim: int = 768) -> list[float]:
    """Compute a deterministic L2-normalized unit embedding for offline/missing S2 cases."""
    if dim <= 0:
        raise ValueError("dim must be positive")

    vec = [0.0] * dim
    tokens = _TOKEN_RE.findall((text or "").lower())

    features: list[str] = list(tokens)
    # Add character 3-grams for partial/morphological overlap
    for tok in tokens:
        if len(tok) >= 3:
            for i in range(len(tok) - 2):
                features.append(f"3g:{tok[i:i + 3]}")
    # Add word bigrams for phrase sensitivity
    for i in range(len(tokens) - 1):
        features.append(f"2w:{tokens[i]}_{tokens[i + 1]}")

    if not features:
        digest = hashlib.sha256(b"__empty__").digest()
        idx = int.from_bytes(digest[:4], "little") % dim
        vec[idx] = 1.0
        return vec

    for feat in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        idx = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        weight = 1.5 if not feat.startswith(("3g:", "2w:")) else 0.75
        vec[idx] += sign * weight

    return normalize_vector(vec)


async def embed_text(
    text: str,
    *,
    prompt_template: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> list[float]:
    """Embed text via Fireworks AI (qwen3-embedding-8b, 768-d) with deterministic hash fallback."""
    vec, _real = await embed_text_checked(text, prompt_template=prompt_template, client=client)
    return vec


async def embed_text_checked(
    text: str,
    *,
    prompt_template: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> tuple[list[float], bool]:
    """Like ``embed_text``, plus whether the vector is real (False = the hash fallback, which lives
    in a different space: callers that store it should mark it for re-embedding)."""
    api_key = settings.fireworks_api_key
    cleaned = (text or "").strip()
    if not api_key or not cleaned:
        return compute_fallback_embedding(cleaned), False

    formatted = (
        prompt_template.format(text=cleaned)
        if prompt_template and "{text}" in prompt_template
        else cleaned
    )

    url = f"{settings.fireworks_base_url.rstrip('/')}/embeddings"
    payload = {
        "model": settings.fireworks_embed_model,
        "input": formatted[:16000],
        "dimensions": 768,
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    owns_client = client is None
    http_client = client or httpx.AsyncClient(timeout=20.0)
    try:
        resp = await http_client.post(url, json=payload, headers=headers)
        resp.raise_for_status()
        data = resp.json().get("data") or []
        if data and isinstance(data[0], dict) and data[0].get("embedding"):
            return normalize_vector(data[0]["embedding"]), True
        logger.warning("embed_text returned empty embedding payload; using fallback")
    except Exception as exc:
        logger.warning("embed_text failed (%s); falling back to hash embedding", type(exc).__name__)
    finally:
        if owns_client:
            await http_client.aclose()

    return compute_fallback_embedding(cleaned), False


def _strip_doi_prefix(val: str) -> str:
    lower = val.lower()
    for prefix in ("https://doi.org/", "http://doi.org/", "doi:"):
        if lower.startswith(prefix):
            return val[len(prefix) :]
    return val


def _strip_openalex_prefix(val: str) -> str:
    lower = val.lower()
    for prefix in ("https://openalex.org/", "http://openalex.org/"):
        if lower.startswith(prefix):
            return val[len(prefix) :]
    return val


def _parse_openalex_work(work: dict[str, Any]) -> dict[str, Any]:
    open_access = work.get("open_access") or {}
    primary_loc = work.get("primary_location") or {}
    oa_pdf_url = open_access.get("oa_url") or primary_loc.get("pdf_url")
    concepts = [
        {"name": c.get("display_name"), "score": c.get("score")}
        for c in (work.get("concepts") or [])
        if isinstance(c, dict) and c.get("display_name")
    ]
    return {
        "openalex_id": work.get("id"),
        "doi": work.get("doi"),
        "title": work.get("title") or work.get("display_name"),
        "publication_date": work.get("publication_date"),
        "cited_by_count": int(work.get("cited_by_count") or 0),
        "oa_pdf_url": oa_pdf_url,
        "concepts": concepts,
    }


async def fetch_openalex_works(
    identifiers_or_query: str | Sequence[str],
    mailto: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> list[dict[str, Any]]:
    """Fetch and normalize works from OpenAlex by query string or list of DOIs/IDs."""
    params: dict[str, str] = {}
    if mailto:
        params["mailto"] = mailto

    if isinstance(identifiers_or_query, str):
        query = identifiers_or_query.strip()
        if not query:
            return []
        params["search"] = query
    else:
        items = [str(x).strip() for x in identifiers_or_query if str(x).strip()]
        if not items:
            return []
        if all(
            x.lower().startswith(("10.", "doi:", "https://doi.org/", "http://doi.org/"))
            for x in items
        ):
            cleaned = [_strip_doi_prefix(x) for x in items]
            params["filter"] = "doi:" + "|".join(cleaned)
        elif all(
            _strip_openalex_prefix(x).upper().startswith("W")
            for x in items
        ):
            cleaned = [_strip_openalex_prefix(x) for x in items]
            params["filter"] = "openalex:" + "|".join(cleaned)
        else:
            params["search"] = " ".join(items)

    headers = {"User-Agent": f"Lekt/0.1 (mailto:{mailto})" if mailto else "Lekt/0.1"}

    owns_client = client is None
    http_client = client or httpx.AsyncClient(timeout=20.0)
    try:
        resp = await http_client.get(OPENALEX_WORKS_URL, params=params, headers=headers)
        resp.raise_for_status()
        payload = resp.json()
    finally:
        if owns_client:
            await http_client.aclose()

    if isinstance(payload, dict) and "results" in payload:
        works = payload.get("results") or []
    elif isinstance(payload, dict) and "id" in payload:
        works = [payload]
    elif isinstance(payload, list):
        works = payload
    else:
        works = []

    return [_parse_openalex_work(w) for w in works if isinstance(w, dict)]


async def fetch_s2_batch(
    paper_ids: Sequence[str],
    api_key: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> list[dict[str, Any]]:
    """Fetch citation counts, SPECTERv2 embeddings, and OA PDF URLs from Semantic Scholar."""
    ids = [str(pid).strip() for pid in paper_ids if str(pid).strip()]
    if not ids:
        return []

    headers: dict[str, str] = {}
    if api_key:
        headers["x-api-key"] = api_key

    owns_client = client is None
    http_client = client or httpx.AsyncClient(timeout=20.0)
    try:
        resp = await http_client.post(
            S2_BATCH_URL,
            params={"fields": S2_DEFAULT_FIELDS},
            json={"ids": ids},
            headers=headers,
        )
        resp.raise_for_status()
        payload = resp.json()
    finally:
        if owns_client:
            await http_client.aclose()

    if not isinstance(payload, list):
        return []

    results: list[dict[str, Any]] = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        emb_obj = item.get("embedding") or {}
        vector = emb_obj.get("vector") if isinstance(emb_obj, dict) else None
        oa_obj = item.get("openAccessPdf") or {}
        oa_url = oa_obj.get("url") if isinstance(oa_obj, dict) else None
        results.append(
            {
                "s2_paper_id": item.get("paperId"),
                "external_ids": item.get("externalIds") or {},
                "title": item.get("title"),
                "citation_count": int(item.get("citationCount") or 0),
                "influential_citation_count": int(item.get("influentialCitationCount") or 0),
                "embedding": list(vector) if isinstance(vector, list) else None,
                "oa_pdf_url": oa_url,
            }
        )
    return results
