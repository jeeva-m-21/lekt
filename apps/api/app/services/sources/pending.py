"""Holding area for papers the admission gate deferred (interesting, significance not yet known).

OpenAlex indexes new arXiv papers 4-8 days late, longer than the harvest window, so deferred
papers are kept here and re-scored on every run until they are admitted, rejected, or expire.
"""
from __future__ import annotations

from dataclasses import asdict
from datetime import date, datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import PendingPaper
from app.services.arxiv_harvester import HarvestedPaper

MAX_PENDING_DAYS = 14


def record_to_json(record: HarvestedPaper) -> dict[str, Any]:
    data = asdict(record)
    data["published_at"] = record.published_at.isoformat()
    return data


def record_from_json(data: dict[str, Any]) -> HarvestedPaper:
    return HarvestedPaper(**{**data, "published_at": date.fromisoformat(data["published_at"])})


async def load_pending(session: AsyncSession, max_age_days: int = MAX_PENDING_DAYS) -> tuple[list[HarvestedPaper], int]:
    """Live pending records; expired ones are deleted (returns how many expired)."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=max_age_days)
    expired = (
        await session.execute(delete(PendingPaper).where(PendingPaper.first_seen_at < cutoff))
    ).rowcount or 0
    rows = (await session.scalars(select(PendingPaper))).all()
    return [record_from_json(r.record) for r in rows], expired


async def sync_pending(session: AsyncSession, deferred: list[HarvestedPaper], decided_ids: set[str]) -> None:
    """Drop decided papers from the queue; insert/refresh deferred ones (first_seen_at kept)."""
    if decided_ids:
        await session.execute(delete(PendingPaper).where(PendingPaper.arxiv_id.in_(decided_ids)))
    now = datetime.now(timezone.utc)
    for rec in deferred:
        stmt = pg_insert(PendingPaper).values(
            arxiv_id=rec.arxiv_id, record=record_to_json(rec), last_checked_at=now, checks=1
        )
        stmt = stmt.on_conflict_do_update(
            index_elements=[PendingPaper.arxiv_id],
            set_={"record": stmt.excluded.record, "last_checked_at": now, "checks": PendingPaper.checks + 1},
        )
        await session.execute(stmt)
