import asyncio
import json
from datetime import date, timedelta
from pathlib import Path
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import async_session_factory
from app.models import Paper, PaperCard
from app.schemas import FeedItem
from app.services.arxiv_harvester import ArxivHarvester
from app.services.card_generator import FireworksCardLLMClient, generate_paper_card
from app.services.enrichment import embed_text
from app.services.section_extractor import extract_from_arxiv_id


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


async def harvest_and_generate_cards(
    session: AsyncSession,
    days_back: int = 7,
    max_pages: int = 1,
    max_cards: int = 15,
) -> dict[str, int]:
    """Harvest recent arXiv papers and generate grounded PaperCards for uncarded papers."""
    harvester = ArxivHarvester(
        categories=settings.arxiv_categories,
        crawl_delay_seconds=settings.arxiv_crawl_delay_seconds,
    )
    from_date = date.today() - timedelta(days=days_back)
    records = await harvester.fetch_records(from_date=from_date, max_pages=max_pages)
    if records:
        records = records[:max_cards]
        await harvester.upsert_papers(session, records)

    # Find papers without cards or embeddings
    uncarded_stmt = (
        select(Paper)
        .outerjoin(PaperCard, PaperCard.paper_id == Paper.id)
        .where(PaperCard.id.is_(None))
        .order_by(Paper.published_at.desc())
        .limit(max_cards)
    )
    uncarded = (await session.scalars(uncarded_stmt)).all()

    llm_client = FireworksCardLLMClient() if settings.fireworks_api_key else None
    model_tag = settings.fireworks_llm_model if llm_client else "deterministic-v1"

    cards_created = 0
    for paper in uncarded:
        if paper.embedding is None:
            paper.embedding = await embed_text(f"{paper.title}\n{paper.abstract}")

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
            except Exception:
                pass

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
            model_version=model_tag,
        ).on_conflict_do_nothing(index_elements=[PaperCard.paper_id])
        await session.execute(stmt)
        cards_created += 1

    await session.commit()
    return {
        "harvested": len(records),
        "cards_created": cards_created,
    }


async def upgrade_with_fireworks(session: AsyncSession, limit: int = 25) -> dict[str, int]:
    """Re-embed papers with qwen3-embedding-8b and upgrade deterministic-v1 cards via minimax-m3p1-flash."""
    if not settings.fireworks_api_key:
        return {"reembedded": 0, "upgraded_cards": 0}

    llm_client = FireworksCardLLMClient()
    papers = (
        await session.scalars(
            select(Paper).order_by(Paper.published_at.desc()).limit(limit)
        )
    ).all()

    sem = asyncio.Semaphore(5)

    # Fetch existing card flags sequentially before concurrent HTTP calls
    needs_card_ids: set = set()
    for p in papers:
        c = await session.scalar(select(PaperCard).where(PaperCard.paper_id == p.id))
        if c and c.model_version == "deterministic-v1":
            needs_card_ids.add(p.id)

    async def _fetch_remote(paper: Paper):
        async with sem:
            emb = await embed_text(f"{paper.title}\n{paper.abstract}")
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
            return paper, emb, card_content

    results = await asyncio.gather(*[_fetch_remote(p) for p in papers])
    reembedded = 0
    upgraded_cards = 0
    for paper, emb, card_content in results:
        paper.embedding = emb
        reembedded += 1
        if card_content is not None:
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
                existing_card.model_version = settings.fireworks_llm_model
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
        upgraded = await upgrade_with_fireworks(session, limit=25)
        return {"seeded": seeded, **result, **upgraded}


if __name__ == "__main__":
    import sys
    skip = "--upgrade-only" in sys.argv
    stats = asyncio.run(run_ingest(skip_harvest=skip))
    print(f"Ingestion complete: {stats}", flush=True)
