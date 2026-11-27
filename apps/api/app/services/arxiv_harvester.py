import asyncio
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import date, datetime
from typing import Iterable

import httpx
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import Paper

OAI_NS = "http://www.openarchives.org/OAI/2.0/"
ARXIV_NS = "http://arxiv.org/OAI/arXiv/"
NS = {"oai": OAI_NS, "arxiv": ARXIV_NS}

_VERSION_SUFFIX_RE = re.compile(r"v\d+$", re.IGNORECASE)


def normalize_arxiv_id(raw_id: str) -> str:
    """Return canonical arXiv ID without 'arXiv:' prefix or version suffix (e.g. 'v1')."""
    cleaned = raw_id.strip()
    if cleaned.lower().startswith("arxiv:"):
        cleaned = cleaned[6:]
    return _VERSION_SUFFIX_RE.sub("", cleaned)


def _collapse_ws(text: str | None) -> str:
    if not text:
        return ""
    return " ".join(text.split())


def _parse_date(raw: str | None) -> date:
    if not raw:
        return date.today()
    cleaned = raw.strip()[:10]
    try:
        return datetime.strptime(cleaned, "%Y-%m-%d").date()
    except ValueError:
        return date.today()


@dataclass(slots=True)
class HarvestedPaper:
    arxiv_id: str
    title: str
    abstract: str
    authors: list[dict[str, str]]
    categories: list[str]
    published_at: date
    doi: str | None = None
    oa_pdf_url: str | None = None
    ar5iv_url: str | None = None


@dataclass(slots=True)
class OAIParseResult:
    records: list[HarvestedPaper]
    resumption_token: str | None = None


def parse_oai_pmh_xml(
    xml_text: str,
    target_categories: Iterable[str] | None = None,
) -> OAIParseResult:
    """Parse an arXiv OAI-PMH ListRecords XML response into HarvestedPaper objects."""
    root = ET.fromstring(xml_text)

    error_el = root.find("oai:error", NS)
    if error_el is not None:
        code = error_el.attrib.get("code", "unknown")
        if code == "noRecordsMatch":
            return OAIParseResult(records=[], resumption_token=None)
        raise ValueError(f"OAI-PMH error ({code}): {error_el.text or ''}")

    list_records = root.find("oai:ListRecords", NS)
    if list_records is None:
        return OAIParseResult(records=[], resumption_token=None)

    allowed = set(target_categories) if target_categories else None
    seen_ids: dict[str, HarvestedPaper] = {}

    for record_el in list_records.findall("oai:record", NS):
        header_el = record_el.find("oai:header", NS)
        if header_el is not None and header_el.attrib.get("status") == "deleted":
            continue

        arxiv_el = record_el.find("oai:metadata/arxiv:arXiv", NS)
        if arxiv_el is None:
            continue

        raw_id_el = arxiv_el.find("arxiv:id", NS)
        if raw_id_el is None or not raw_id_el.text:
            continue

        canonical_id = normalize_arxiv_id(raw_id_el.text)
        cats_text = _collapse_ws(arxiv_el.findtext("arxiv:categories", default="", namespaces=NS))
        categories = cats_text.split() if cats_text else []

        if allowed is not None and not (allowed & set(categories)):
            continue

        title = _collapse_ws(arxiv_el.findtext("arxiv:title", default="", namespaces=NS))
        abstract = _collapse_ws(
            arxiv_el.findtext("arxiv:abstract", default="", namespaces=NS)
        )
        if not title or not abstract:
            continue

        authors: list[dict[str, str]] = []
        authors_el = arxiv_el.find("arxiv:authors", NS)
        if authors_el is not None:
            for author_el in authors_el.findall("arxiv:author", NS):
                keyname = _collapse_ws(
                    author_el.findtext("arxiv:keyname", default="", namespaces=NS)
                )
                forenames = _collapse_ws(
                    author_el.findtext("arxiv:forenames", default="", namespaces=NS)
                )
                full_name = f"{forenames} {keyname}".strip() if forenames else keyname
                if full_name:
                    author_dict: dict[str, str] = {"name": full_name}
                    affiliation = _collapse_ws(
                        author_el.findtext("arxiv:affiliation", default="", namespaces=NS)
                    )
                    if affiliation:
                        author_dict["affiliation"] = affiliation
                    authors.append(author_dict)

        created_raw = arxiv_el.findtext("arxiv:created", default=None, namespaces=NS)
        if not created_raw and header_el is not None:
            created_raw = header_el.findtext("oai:datestamp", default=None, namespaces=NS)
        published_at = _parse_date(created_raw)

        doi_raw = _collapse_ws(arxiv_el.findtext("arxiv:doi", default="", namespaces=NS))
        doi = doi_raw or None

        seen_ids[canonical_id] = HarvestedPaper(
            arxiv_id=canonical_id,
            title=title,
            abstract=abstract,
            authors=authors,
            categories=categories,
            published_at=published_at,
            doi=doi,
            oa_pdf_url=f"https://arxiv.org/pdf/{canonical_id}",
            ar5iv_url=f"https://ar5iv.labs.arxiv.org/html/{canonical_id}",
        )

    token_el = list_records.find("oai:resumptionToken", NS)
    resumption_token = (
        token_el.text.strip()
        if token_el is not None and token_el.text and token_el.text.strip()
        else None
    )

    return OAIParseResult(
        records=list(seen_ids.values()),
        resumption_token=resumption_token,
    )


class ArxivHarvester:
    """Async arXiv OAI-PMH harvester with crawl-delay and idempotent upsert."""

    def __init__(
        self,
        base_url: str = settings.arxiv_oai_url,
        categories: list[str] | None = None,
        crawl_delay_seconds: float = settings.arxiv_crawl_delay_seconds,
        set_spec: str = "cs",
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.base_url = base_url
        self.categories = categories or list(settings.arxiv_categories)
        self.crawl_delay_seconds = crawl_delay_seconds
        self.set_spec = set_spec
        self._external_client = client

    async def fetch_records(
        self,
        from_date: date | str | None = None,
        max_pages: int = 10,
    ) -> list[HarvestedPaper]:
        """Poll arXiv OAI-PMH ListRecords with 3s crawl delay between paginated calls."""
        params: dict[str, str] = {
            "verb": "ListRecords",
            "metadataPrefix": "arXiv",
            "set": self.set_spec,
        }
        if from_date is not None:
            params["from"] = (
                from_date.isoformat() if isinstance(from_date, date) else from_date
            )

        deduped: dict[str, HarvestedPaper] = {}
        close_client = self._external_client is None
        client = self._external_client or httpx.AsyncClient(
            timeout=30.0, follow_redirects=True
        )

        try:
            resumption_token: str | None = None
            for page in range(max_pages):
                if page > 0:
                    await asyncio.sleep(self.crawl_delay_seconds)

                query_params = (
                    {"verb": "ListRecords", "resumptionToken": resumption_token}
                    if resumption_token
                    else params
                )
                response = await client.get(self.base_url, params=query_params)
                response.raise_for_status()

                parsed = parse_oai_pmh_xml(
                    response.text, target_categories=self.categories
                )
                for paper in parsed.records:
                    deduped[paper.arxiv_id] = paper

                if not parsed.resumption_token:
                    break
                resumption_token = parsed.resumption_token
        finally:
            if close_client:
                await client.aclose()

        return list(deduped.values())

    async def upsert_papers(
        self, session: AsyncSession, records: list[HarvestedPaper]
    ) -> int:
        """Upsert harvested papers into PostgreSQL deduplicated by canonical arxiv_id."""
        if not records:
            return 0

        rows = [
            {
                "arxiv_id": r.arxiv_id,
                "doi": r.doi,
                "title": r.title,
                "abstract": r.abstract,
                "authors": r.authors,
                "categories": r.categories,
                "published_at": r.published_at,
                "oa_pdf_url": r.oa_pdf_url,
                "ar5iv_url": r.ar5iv_url,
            }
            for r in records
        ]

        stmt = pg_insert(Paper).values(rows)
        stmt = stmt.on_conflict_do_update(
            index_elements=[Paper.arxiv_id],
            set_={
                "title": stmt.excluded.title,
                "abstract": stmt.excluded.abstract,
                "authors": stmt.excluded.authors,
                "categories": stmt.excluded.categories,
                "doi": stmt.excluded.doi,
                "published_at": stmt.excluded.published_at,
                "oa_pdf_url": stmt.excluded.oa_pdf_url,
                "ar5iv_url": stmt.excluded.ar5iv_url,
            },
        )
        await session.execute(stmt)
        await session.commit()
        return len(rows)

    async def harvest(
        self,
        session: AsyncSession,
        from_date: date | str | None = None,
        max_pages: int = 10,
    ) -> int:
        """Fetch records from arXiv OAI-PMH and upsert them into the database."""
        records = await self.fetch_records(from_date=from_date, max_pages=max_pages)
        return await self.upsert_papers(session, records)
