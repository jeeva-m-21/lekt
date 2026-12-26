import asyncio
import json
import logging
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import async_session_factory
from app.models import Paper, PaperCard
from app.schemas import FeedItem
from app.services.sources import fetch_from_sources
from app.services.sources.admission import admit_records, load_interest_profile
from app.services.sources.citations import enrich_citations
from app.services.sources.pending import load_pending, sync_pending
from app.services.sources.selection import select_for_cards
from app.services.sources.store import upsert_records
from app.services.card_quality import card_quality_issues
from app.services.card_generator import CardLLMClient, generate_paper_card
from app.services.llm_client import llm_configured
from app.services.enrichment import embed_text_checked
from app.services.section_extractor import extract_from_arxiv_id

logger = logging.getLogger(__name__)


async def seed_fixture_cards(session: AsyncSession, fixtures_path: Path | None = None) -> int:
    """Seed fixture papers & cards from mock_cards.json into Postgres (idempotent)."""
    path = fixtures_path or settings.mock_cards_path
    if not path.exists():
        return 0

    payload = json.loads(path.read_text(encoding="utf-8"))
    raw_items = payload.get("items", []) if isinstance(payload, dict) else payload
    inserted = 0

    for raw in raw_items:
        item = FeedItem.model_validate(raw)
        paper = item.paper
        card = item.card

        existing = await session.scalar(
            select(Paper).where(Paper.id == paper.id)
        )
        if existing is None and paper.arxiv_id:
            existing = await session.scalar(
                select(Paper).where(Paper.arxiv_id == paper.arxiv_id)
            )
        if existing is not None:
            continue

        paper_abstract = getattr(paper, "abstract", None) or card.hook.text
        emb = await embed_text(f"{paper.title}\n{paper_abstract}")
        pub_date = date.fromisoformat(paper.published_at[:10])

        db_paper = Paper(
            id=paper.id,
            arxiv_id=paper.arxiv_id,
            doi=paper.doi,
            title=paper.title,
            abstract=paper_abstract,
            authors=[a.model_dump() for a in paper.authors],
            categories=paper.categories,
            concepts=[c.model_dump() for c in getattr(paper, "concepts", [])],
            venue=paper.venue,
            published_at=pub_date,
            oa_pdf_url=str(paper.oa_pdf_url) if paper.oa_pdf_url else None,
            ar5iv_url=str(paper.ar5iv_url) if paper.ar5iv_url else None,
            citation_count=paper.citation_count,
            influential_citation_count=paper.influential_citation_count,
            embedding=emb,
        )
        session.add(db_paper)
        await session.flush()

        db_card = PaperCard(
            id=card.id,
            paper_id=db_paper.id,
            hook=card.hook.model_dump(),
            problem=card.problem.model_dump(),
            method=card.method.model_dump(),
            results=card.results.model_dump(),
            limitations=card.limitations.model_dump(),
            key_figure_url=str(card.key_figure_url) if card.key_figure_url else None,
            key_figure_caption=card.key_figure_caption,
            audio_script=card.audio_script,
            audio_url=str(card.audio_url) if card.audio_url else None,
            verification_status=card.verification_status,
            model_version="fixture-seed-v1",
        )
        session.add(db_card)
        inserted += 1

    if inserted:
        await session.commit()
    return inserted


def _log_decisions(decisions: list, show: int = 8) -> None:
    by = {o: [d for d in decisions if d.outcome == o] for o in ("admit", "defer", "reject")}
    print(
        f"[admission] {len(by['admit'])} admitted / {len(by['defer'])} deferred / "
        f"{len(by['reject'])} rejected of {len(decisions)} unique papers",
        flush=True,
    )
    for sign, outcome in (("+", "admit"), ("~", "defer"), ("-", "reject")):
        for d in sorted(by[outcome], key=lambda d: -d.score)[:show]:
            print(f"[admission]  {sign} {d.arxiv_id}  {d.reason}", flush=True)


async def harvest_and_generate_cards(
    session: AsyncSession,
    days_back: int = 3,
    max_pages: int = 1,
    max_cards: int = 15,
    harvest: bool = True,
    use_llm: bool = True,
) -> dict[str, int]:
    """Harvest every enabled source, then generate grounded PaperCards for the best uncarded papers.

    Card generation is the costly (LLM) step, so ``max_cards`` caps it; metadata for every
    harvested paper is stored regardless so later runs (and search) can use it.
    ``harvest=False`` is a card-only run (the ingest runs 6x a day, only one harvests): no sources,
    no admission/reranker (paid), no citation lookups — just cards for already-admitted papers.
    """
    per_source = await fetch_from_sources(days_back=days_back, max_pages=max_pages) if harvest else {}
    records = [r for recs in per_source.values() for r in recs]

    # Admission gate: only papers that are significant AND match reader interest get stored.
    # Deferred papers (significance unknown yet) wait in pending_papers and are re-scored here.
    scores: dict[str, float] = {}
    decisions = []
    expired = 0
    if settings.admission_enabled and records:
        pending, expired = await load_pending(session)
        profile = await load_interest_profile(session, scope=list(settings.arxiv_categories))
        result = await admit_records(
            records + pending,
            profile,
            threshold=settings.admission_threshold,
            lookup_cap=settings.admission_lookup_cap,
            api_key=settings.openalex_api_key,
            reranker_api_key=settings.fireworks_api_key if settings.admission_reranker_enabled else None,
        )
        decisions = result.decisions
        records = result.admitted
        scores = {d.arxiv_id: d.score for d in decisions if d.admitted}
        await sync_pending(
            session, result.deferred, decided_ids={d.arxiv_id for d in decisions if d.outcome != "defer"}
        )
        _log_decisions(decisions)
    if records:
        await upsert_records(session, records[:5000])

    wanted_ids = [r.arxiv_id for r in select_for_cards(records, limit=max_cards * 3, scores=scores)]
    uncarded: list[Paper] = []
    if wanted_ids:
        rows = (
            await session.scalars(
                select(Paper)
                .outerjoin(PaperCard, PaperCard.paper_id == Paper.id)
                .where(PaperCard.id.is_(None), Paper.arxiv_id.in_(wanted_ids))
            )
        ).all()
        order = {aid: i for i, aid in enumerate(wanted_ids)}
        uncarded = sorted(rows, key=lambda p: order.get(p.arxiv_id or "", 1 << 30))[:max_cards]
    if len(uncarded) < max_cards:
        # Back-fill from older uncarded papers: community-trending first, then newest
        taken = {p.id for p in uncarded}
        backlog = (
            await session.scalars(
                select(Paper)
                .outerjoin(PaperCard, PaperCard.paper_id == Paper.id)
                .where(PaperCard.id.is_(None))
                .order_by(Paper.community_upvotes.desc(), Paper.published_at.desc())
                .limit(max_cards * 2)
            )
        ).all()
        uncarded += [p for p in backlog if p.id not in taken][: max_cards - len(uncarded)]

    llm_client = CardLLMClient() if (use_llm and llm_configured()) else None
    model_tag = settings.llm_model if llm_client else "deterministic-v1"

    cards_created = 0
    skipped_unfit = 0
    for paper in uncarded:
        if paper.embedding is None:
            emb, emb_real = await embed_text_checked(f"{paper.title}\n{paper.abstract}")
            if emb_real:
                paper.embedding = emb

        sections = [{"id": "abstract", "heading": "Abstract", "text": paper.abstract}]
        figures: list[dict] = []
        if paper.arxiv_id:
            try:
                extracted = await extract_from_arxiv_id(
                    paper.arxiv_id, abstract=paper.abstract
                )
                if extracted.get("sections"):
                    sections = extracted["sections"]
                if extracted.get("figures"):
                    figures = extracted["figures"]
            except Exception as exc:
                logger.warning("section extraction failed for %s: %s", paper.arxiv_id, exc)

        card_content = await generate_paper_card(
            paper_meta={
                "id": str(paper.id),
                "title": paper.title,
                "abstract": paper.abstract,
            },
            sections=sections,
            figures=figures,
            llm_client=llm_client,
        )
        if card_quality_issues(card_content.model_dump(mode="json")):
            # Nothing clean could be built (no usable abstract): keep the paper uncarded rather
            # than put a misformatted card in the feed.
            skipped_unfit += 1
            continue

        stmt = pg_insert(PaperCard).values(
            paper_id=paper.id,
            hook=card_content.hook.model_dump(),
            problem=card_content.problem.model_dump(),
            method=card_content.method.model_dump(),
            results=card_content.results.model_dump(),
            limitations=card_content.limitations.model_dump(),
            key_figure_url=str(card_content.key_figure_url) if card_content.key_figure_url else None,
            key_figure_caption=card_content.key_figure_caption,
            audio_script=card_content.audio_script,
            audio_url=str(card_content.audio_url) if card_content.audio_url else None,
            verification_status=card_content.verification_status,
            model_version=model_tag if card_content.verification_status != "summary" else "deterministic-v1",
        ).on_conflict_do_nothing(index_elements=[PaperCard.paper_id])
        await session.execute(stmt)
        cards_created += 1

    await session.commit()

    citations_updated = (
        await enrich_citations(session, limit=400, api_key=settings.semantic_scholar_api_key) if harvest else 0
    )
    stats = {f"harvested_{name}": len(recs) for name, recs in per_source.items()}
    return {
        "harvested": sum(len(recs) for recs in per_source.values()),
        **stats,
        "admitted": sum(d.outcome == "admit" for d in decisions) if decisions else len({r.arxiv_id for r in records}),
        "deferred": sum(d.outcome == "defer" for d in decisions),
        "rejected": sum(d.outcome == "reject" for d in decisions),
        "pending_expired": expired,
        "cards_created": cards_created,
        "cards_skipped_unfit": skipped_unfit,
        "citations_updated": citations_updated,
    }


UPGRADE_RETRY_AFTER = timedelta(hours=20)
UPGRADE_WINDOW_DAYS = 30


async def select_cards_for_llm_upgrade(
    session: AsyncSession, max_cards: int, *, now: datetime | None = None
) -> list[tuple[Paper, PaperCard]]:
    """Basic cards to upgrade this run: half the newest, half the oldest still waiting.

    Newest-only picked the 2 cards the same run had just created, so a week of abstract-only cards
    never got an LLM card. Cards whose last attempt stored nothing (no full text yet, LLM failure)
    wait ``UPGRADE_RETRY_AFTER`` instead of taking a slot every run.
    """
    if max_cards <= 0:
        return []
    now = now or datetime.now(timezone.utc)
    base = (
        select(Paper, PaperCard)
        .join(PaperCard, PaperCard.paper_id == Paper.id)
        .where(
            PaperCard.full_document.is_(None),
            Paper.arxiv_id.is_not(None),
            or_(
                PaperCard.llm_attempted_at.is_(None),
                PaperCard.llm_attempted_at < now - UPGRADE_RETRY_AFTER,
            ),
        )
    )
    def excluding(stmt, ids: set):
        return stmt.where(Paper.id.not_in(ids)) if ids else stmt

    newest_first = (Paper.published_at.desc(), Paper.ingested_at.desc())
    rows = (await session.execute(base.order_by(*newest_first).limit((max_cards + 1) // 2))).all()
    oldest = excluding(
        base.where(Paper.published_at >= (now - timedelta(days=UPGRADE_WINDOW_DAYS)).date()),
        {p.id for p, _ in rows},
    ).order_by(Paper.published_at.asc(), Paper.ingested_at.asc())
    rows += (await session.execute(oldest.limit(max_cards - len(rows)))).all()
    if len(rows) < max_cards:  # nothing waiting inside the window: fill with the next newest
        more = excluding(base, {p.id for p, _ in rows}).order_by(*newest_first)
        rows += (await session.execute(more.limit(max_cards - len(rows)))).all()
    return [(p, c) for p, c in rows]


async def upgrade_with_llm(session: AsyncSession, limit: int = 25) -> dict[str, int]:
    """Re-embed papers (Fireworks embeddings) and upgrade deterministic-v1 cards via the configured LLM."""
    if not llm_configured():
        return {"reembedded": 0, "upgraded_cards": 0}

    llm_client = CardLLMClient()
    # The papers whose CARD still needs the LLM (newest first) — not simply the newest papers:
    # most papers have no card at all, so "newest 25 papers" skipped every older bad card forever.
    papers = (
        await session.scalars(
            select(Paper)
            .join(PaperCard, PaperCard.paper_id == Paper.id)
            .where(PaperCard.model_version == "deterministic-v1")
            .order_by(Paper.published_at.desc())
            .limit(limit)
        )
    ).all()

    sem = asyncio.Semaphore(5)
    needs_card_ids: set = {p.id for p in papers}

    async def _fetch_remote(paper: Paper):
        async with sem:
            emb, emb_real = await embed_text_checked(f"{paper.title}\n{paper.abstract}")
            card_content = None
            if paper.id in needs_card_ids:
                sections = [{"id": "abstract", "heading": "Abstract", "text": paper.abstract}]
                card_content = await generate_paper_card(
                    paper_meta={
                        "id": str(paper.id),
                        "title": paper.title,
                        "abstract": paper.abstract,
                    },
                    sections=sections,
                    figures=[],
                    llm_client=llm_client,
                )
            return paper, emb, emb_real, card_content

    results = await asyncio.gather(*[_fetch_remote(p) for p in papers])
    reembedded = 0
    upgraded_cards = 0
    for paper, emb, emb_real, card_content in results:
        if emb_real:
            paper.embedding = emb
            reembedded += 1
        if card_content is not None and card_content.verification_status != "summary":
            if card_quality_issues(card_content.model_dump(mode="json")):
                logger.warning("skipping unfit LLM upgrade for %s", paper.arxiv_id)
                continue
            existing_card = await session.scalar(
                select(PaperCard).where(PaperCard.paper_id == paper.id)
            )
            if existing_card:
                existing_card.hook = card_content.hook.model_dump()
                existing_card.problem = card_content.problem.model_dump()
                existing_card.method = card_content.method.model_dump()
                existing_card.results = card_content.results.model_dump()
                existing_card.limitations = card_content.limitations.model_dump()
                existing_card.audio_script = card_content.audio_script
                existing_card.verification_status = card_content.verification_status
                existing_card.model_version = settings.llm_model
                upgraded_cards += 1

    await session.commit()
    return {"reembedded": reembedded, "upgraded_cards": upgraded_cards}


async def run_ingest(days_back: int = 7, max_cards: int = 15, skip_harvest: bool = False) -> dict[str, int]:
    async with async_session_factory() as session:
        seeded = await seed_fixture_cards(session)
        result = {"harvested": 0, "cards_created": 0}
        if not skip_harvest:
            result = await harvest_and_generate_cards(
                session, days_back=days_back, max_pages=1, max_cards=max_cards
            )
        upgraded = await upgrade_with_llm(session, limit=25)
        return {"seeded": seeded, **result, **upgraded}


if __name__ == "__main__":
    import sys
    skip = "--upgrade-only" in sys.argv
    stats = asyncio.run(run_ingest(skip_harvest=skip))
    print(f"Ingestion complete: {stats}", flush=True)
