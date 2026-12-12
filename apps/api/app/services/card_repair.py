"""Rebuild or remove stored cards that fail the quality gate (card_quality.py).

Cards WITHOUT a full_document (never passed the grounded LLM pipeline) that fail are rebuilt as an
extractive summary from the abstract (no LLM, free) and stay queued for the grounded LLM card. If the
rebuilt card still fails, the card is DELETED. With include_llm, LLM cards (full_document set) that
fail are deleted too. Deleting keeps the paper: it returns to the uncarded backlog and the next
ingest makes a new card through the gate.

    python -m app.services.card_repair                  # dry run: prints what would change
    python -m app.services.card_repair --apply          # rebuild / delete
    python -m app.services.card_repair --apply --all    # also delete LLM cards that fail the gate
"""
from __future__ import annotations

import asyncio
import sys
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Paper, PaperCard
from app.services.card_generator import generate_paper_card
from app.services.card_quality import card_quality_issues

_FIELDS = ("hook", "problem", "method", "results", "limitations")


def stored_card(card: PaperCard) -> dict[str, Any]:
    return {f: getattr(card, f) for f in _FIELDS}


async def repair_unfit_cards(
    session: AsyncSession,
    *,
    paper_ids: list[uuid.UUID] | None = None,
    dry_run: bool = False,
    include_llm: bool = False,
    report: list[dict[str, Any]] | None = None,
) -> dict[str, int]:
    stmt = select(Paper, PaperCard).join(PaperCard, PaperCard.paper_id == Paper.id)
    if not include_llm:
        stmt = stmt.where(PaperCard.full_document.is_(None))
    if paper_ids is not None:
        stmt = stmt.where(Paper.id.in_(paper_ids))
    rows = (await session.execute(stmt)).all()

    stats = {"checked": len(rows), "unfit": 0, "rebuilt": 0, "still_unfit": 0, "deleted": 0}
    for paper, card in rows:
        issues = card_quality_issues(
            stored_card(card), require_all_layers=card.full_document is not None
        )
        if not issues:
            continue
        stats["unfit"] += 1
        if card.full_document is not None:  # an LLM card that isn't fit: remove, re-queue the paper
            if report is not None:
                report.append({"arxiv_id": paper.arxiv_id, "title": paper.title, "issues": issues,
                               "before": (card.hook or {}).get("text", ""), "after": "(deleted: LLM card)",
                               "remaining": []})
            if not dry_run:
                await session.delete(card)
            stats["deleted"] += 1
            continue
        new = await generate_paper_card(
            {"id": str(paper.id), "title": paper.title, "abstract": paper.abstract}, [], [], None
        )
        remaining = card_quality_issues(new.model_dump(mode="json"))
        if report is not None:
            report.append({
                "arxiv_id": paper.arxiv_id, "title": paper.title, "issues": issues,
                "before": (card.hook or {}).get("text", ""), "after": new.hook.text, "remaining": remaining,
            })
        if remaining:
            stats["still_unfit"] += 1
            if not dry_run:
                await session.delete(card)
            stats["deleted"] += 1
            continue
        if dry_run:
            continue
        dumped = new.model_dump(mode="json")
        for f in _FIELDS:
            setattr(card, f, dumped[f])
        card.audio_script = new.audio_script
        card.verification_status = new.verification_status  # "summary"
        card.model_version = "deterministic-v1"
        stats["rebuilt"] += 1
    if not dry_run and (stats["rebuilt"] or stats["deleted"]):
        await session.commit()
    return stats


async def _main(apply: bool, include_llm: bool) -> None:
    from app.database import async_session_factory

    report: list[dict[str, Any]] = []
    async with async_session_factory() as session:
        stats = await repair_unfit_cards(session, dry_run=not apply, include_llm=include_llm, report=report)
    for r in report:
        print(f"\n[{r['arxiv_id']}] {r['title'][:80]}")
        print(f"  issues: {'; '.join(r['issues'][:3])}")
        print(f"  before: {r['before'][:140]}")
        print(f"  after:  {r['after'][:140]}" + (f"   (still: {r['remaining']})" if r["remaining"] else ""))
    print(f"\n{'Applied' if apply else 'Dry run'}: {stats}")


if __name__ == "__main__":
    asyncio.run(_main(apply="--apply" in sys.argv, include_llm="--all" in sys.argv))
