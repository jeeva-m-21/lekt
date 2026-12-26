"""Merging upsert for papers coming from several sources."""
from sqlalchemy import literal_column
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Paper
from app.services.arxiv_harvester import HarvestedPaper, plausible_published_at

_CHUNK = 500


def _merge_batch(records: list[HarvestedPaper]) -> dict[str, dict]:
    """Collapse duplicates inside one batch (ON CONFLICT cannot touch a row twice)."""
    rows: dict[str, dict] = {}
    for r in records:
        row = rows.get(r.arxiv_id)
        if row is None:
            rows[r.arxiv_id] = {
                "arxiv_id": r.arxiv_id,
                "doi": r.doi,
                "title": r.title,
                "abstract": r.abstract,
                "authors": r.authors,
                "categories": list(r.categories),
                "published_at": plausible_published_at(r.arxiv_id, r.published_at),
                "oa_pdf_url": r.oa_pdf_url,
                "ar5iv_url": r.ar5iv_url,
                "sources": [r.source],
                "community_upvotes": int(r.upvotes or 0),
                "code_url": r.code_url,
            }
            continue
        if r.source not in row["sources"]:
            row["sources"].append(r.source)
        row["community_upvotes"] = max(row["community_upvotes"], int(r.upvotes or 0))
        row["code_url"] = row["code_url"] or r.code_url
        row["doi"] = row["doi"] or r.doi
        # The earliest plausible date is the first version's.
        row["published_at"] = min(row["published_at"], plausible_published_at(r.arxiv_id, r.published_at))
        if not row["categories"] and r.categories:
            row["categories"] = list(r.categories)
        if not row["authors"] and r.authors:
            row["authors"] = r.authors
    return rows


async def upsert_records(session: AsyncSession, records: list[HarvestedPaper]) -> int:
    """Insert or merge papers by arXiv ID.

    On conflict: sources are unioned, upvotes keep the max, code links / DOIs / categories /
    authors are only overwritten by non-empty values — so a sparse Hugging Face record never
    erases the richer arXiv metadata, and vice versa.
    """
    if not records:
        return 0
    rows = list(_merge_batch(records).values())

    for i in range(0, len(rows), _CHUNK):
        chunk = rows[i : i + _CHUNK]
        stmt = pg_insert(Paper).values(chunk)
        ex = stmt.excluded
        stmt = stmt.on_conflict_do_update(
            index_elements=[Paper.arxiv_id],
            set_={
                "title": literal_column(
                    "CASE WHEN length(btrim(excluded.title)) > length(btrim(papers.title)) "
                    "THEN excluded.title ELSE papers.title END"
                ),
                "abstract": literal_column(
                    "CASE WHEN length(btrim(excluded.abstract)) > length(btrim(papers.abstract)) "
                    "THEN excluded.abstract ELSE papers.abstract END"
                ),
                # Keep the earliest date seen: a later source never makes a paper look newer.
                "published_at": literal_column("LEAST(papers.published_at, excluded.published_at)"),
                "oa_pdf_url": ex.oa_pdf_url,
                "ar5iv_url": ex.ar5iv_url,
                "authors": literal_column(
                    "CASE WHEN jsonb_array_length(excluded.authors) = 0 "
                    "THEN papers.authors ELSE excluded.authors END"
                ),
                "categories": literal_column(
                    "CASE WHEN cardinality(excluded.categories) = 0 "
                    "THEN papers.categories ELSE excluded.categories END"
                ),
                "doi": literal_column("COALESCE(papers.doi, excluded.doi)"),
                "sources": literal_column(
                    "ARRAY(SELECT DISTINCT s FROM unnest(papers.sources || excluded.sources) AS s ORDER BY s)"
                ),
                "community_upvotes": literal_column(
                    "GREATEST(papers.community_upvotes, excluded.community_upvotes)"
                ),
                "code_url": literal_column("COALESCE(excluded.code_url, papers.code_url)"),
            },
        )
        await session.execute(stmt)
    await session.commit()
    return len(rows)
