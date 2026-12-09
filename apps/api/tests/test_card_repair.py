"""Repair stored cards that fail the quality gate (raw PDF text from the old deterministic path)."""
import os
import uuid
from datetime import date

import pytest

from tests.test_card_quality import AUTHOR_BLOCK

ABSTRACT = (
    "Sparse attention bounds the number of tokens each query attends to, yet fewer FLOPs do not "
    "automatically give end-to-end speedups. We present MSA2, a hardware-aware sparse attention "
    "kernel that co-designs block selection with the GPU memory layout. On 128K-token contexts MSA2 "
    "runs 3.1x faster than FlashAttention-3 while matching dense accuracy."
)


def _pg_url() -> str | None:
    return os.environ.get("LEKT_TEST_DATABASE_URL") or None


@pytest.mark.skipif(_pg_url() is None, reason="LEKT_TEST_DATABASE_URL not set")
async def test_repair_rebuilds_unfit_cards_and_leaves_good_ones() -> None:
    from sqlalchemy import delete, select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models import Paper, PaperCard
    from app.services.card_quality import card_quality_issues
    from app.services.card_repair import repair_unfit_cards

    engine = create_async_engine(_pg_url())
    factory = async_sessionmaker(engine, expire_on_commit=False)
    bad_id, good_id = uuid.uuid4(), uuid.uuid4()
    junk_layer = {"bullets": [{"lead": "x", "text": AUTHOR_BLOCK}], "citations": []}
    good_hook = "Rephrased benchmark data in finetuning lifts scores up to 15% while detectors drop to chance"
    good_texts = {
        "problem": "Benchmarks leak into finetuning data and inflate reported scores.",
        "method": "The authors paraphrase benchmark items and mix them into finetuning sets.",
        "results": "Scores rise by up to 15% while contamination detectors fall to chance.",
        "limitations": "Only English multiple-choice benchmarks are studied here.",
    }

    def paper(pid: uuid.UUID) -> Paper:
        return Paper(id=pid, arxiv_id=f"9913.{pid.int % 100000:05d}", title="MSA2", abstract=ABSTRACT,
                     authors=[], categories=["cs.LG"], published_at=date(2026, 12, 4), sources=["arxiv"])

    def card(pid: uuid.UUID, hook: str, texts: dict[str, str] | None) -> PaperCard:
        def lay(name: str) -> dict:
            if texts is None:
                return junk_layer
            return {"bullets": [{"lead": "x", "text": texts[name]}], "citations": []}
        return PaperCard(paper_id=pid, hook={"text": hook, "citations": []}, problem=lay("problem"),
                         method=lay("method"), results={**lay("results"), "metrics": []},
                         limitations=lay("limitations"), audio_script="x",
                         verification_status="verified", model_version="accounts/fireworks/models/x")

    try:
        async with factory() as s:
            s.add_all([paper(bad_id), paper(good_id)])
            await s.flush()
            s.add_all([card(bad_id, AUTHOR_BLOCK, None), card(good_id, good_hook, good_texts)])
            await s.commit()

            dry = await repair_unfit_cards(s, paper_ids=[bad_id, good_id], dry_run=True)
            assert dry["unfit"] == 1 and dry["rebuilt"] == 0
            still = await s.scalar(select(PaperCard).where(PaperCard.paper_id == bad_id))
            assert still.hook["text"] == AUTHOR_BLOCK  # dry run writes nothing

            stats = await repair_unfit_cards(s, paper_ids=[bad_id, good_id])
            assert stats == {"checked": 2, "unfit": 1, "rebuilt": 1, "still_unfit": 0, "deleted": 0}
            fixed = await s.scalar(select(PaperCard).where(PaperCard.paper_id == bad_id))
            kept = await s.scalar(select(PaperCard).where(PaperCard.paper_id == good_id))
            assert card_quality_issues({"hook": fixed.hook, "problem": fixed.problem, "method": fixed.method,
                                        "results": fixed.results, "limitations": fixed.limitations}) == []
            assert fixed.verification_status == "summary" and fixed.model_version == "deterministic-v1"
            assert fixed.full_document is None  # still queued for the grounded LLM card
            assert kept.hook["text"] == good_hook and kept.verification_status == "verified"
    finally:
        async with factory() as s:
            await s.execute(delete(PaperCard).where(PaperCard.paper_id.in_([bad_id, good_id])))
            await s.execute(delete(Paper).where(Paper.id.in_([bad_id, good_id])))
            await s.commit()
        await engine.dispose()


@pytest.mark.skipif(_pg_url() is None, reason="LEKT_TEST_DATABASE_URL not set")
async def test_repair_deletes_cards_that_cannot_be_fixed() -> None:
    """Owner: "remove all the misformatted ones". A card that is still unfit after rebuilding, or an
    LLM card (full_document set) that fails the gate, is deleted. The paper stays and goes back to
    the uncarded backlog, so the next ingest makes a new card through the gate."""
    from sqlalchemy import delete, select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models import Paper, PaperCard
    from app.services.card_repair import repair_unfit_cards

    engine = create_async_engine(_pg_url())
    factory = async_sessionmaker(engine, expire_on_commit=False)
    no_abstract, long_llm = uuid.uuid4(), uuid.uuid4()
    junk = {"bullets": [{"lead": "x", "text": AUTHOR_BLOCK}], "citations": []}
    long_hook = "A " + "very " * 80 + "long hook that no reader wants."
    try:
        async with factory() as s:
            for pid, abstract in ((no_abstract, "Too short."), (long_llm, ABSTRACT)):
                s.add(Paper(id=pid, arxiv_id=f"9914.{pid.int % 100000:05d}", title="T", abstract=abstract,
                            authors=[], categories=["cs.LG"], published_at=date(2026, 12, 4), sources=["arxiv"]))
            await s.flush()
            s.add(PaperCard(paper_id=no_abstract, hook={"text": AUTHOR_BLOCK, "citations": []}, problem=junk,
                            method=junk, results={**junk, "metrics": []}, limitations=junk, audio_script="x",
                            verification_status="verified", model_version="deterministic-v1"))
            s.add(PaperCard(paper_id=long_llm, hook={"text": long_hook, "citations": []}, problem=junk,
                            method=junk, results={**junk, "metrics": []}, limitations=junk, audio_script="x",
                            verification_status="verified", model_version="llm", full_document={"sections": []}))
            await s.commit()

            only_unverified = await repair_unfit_cards(s, paper_ids=[no_abstract, long_llm])
            assert only_unverified["deleted"] == 1  # unfixable no-abstract card; LLM card untouched by default
            stats = await repair_unfit_cards(s, paper_ids=[no_abstract, long_llm], include_llm=True)
            assert stats["deleted"] == 1
            left = (await s.scalars(select(PaperCard).where(PaperCard.paper_id.in_([no_abstract, long_llm])))).all()
            assert left == []
            assert len((await s.scalars(select(Paper).where(Paper.id.in_([no_abstract, long_llm])))).all()) == 2
    finally:
        async with factory() as s:
            await s.execute(delete(PaperCard).where(PaperCard.paper_id.in_([no_abstract, long_llm])))
            await s.execute(delete(Paper).where(Paper.id.in_([no_abstract, long_llm])))
            await s.commit()
        await engine.dispose()
