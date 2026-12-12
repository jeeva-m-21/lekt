"""Which basic cards get an LLM upgrade each run (Postgres; skipped without LEKT_TEST_DATABASE_URL)."""

import os
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest

pytestmark = pytest.mark.skipif(
    not os.environ.get("LEKT_TEST_DATABASE_URL"), reason="LEKT_TEST_DATABASE_URL not set"
)


async def test_upgrades_take_newest_and_oldest_waiting_and_skip_recent_failures() -> None:
    from sqlalchemy import delete, update
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models import Paper, PaperCard
    from app.services.ingest_runner import select_cards_for_llm_upgrade

    engine = create_async_engine(os.environ["LEKT_TEST_DATABASE_URL"])
    factory = async_sessionmaker(engine, expire_on_commit=False)
    now = datetime(2027, 3, 20, 12, tzinfo=timezone.utc)  # after every real paper in a dev DB
    layer = {"bullets": [], "citations": []}
    ids = {}
    try:
        async with factory() as s:
            # Hide every other pending card from this test (restored by rollback below).
            for name, days_old in [("new", 0), ("mid", 3), ("old", 9), ("ancient", 60), ("failed", 1)]:
                pid = uuid.uuid4()
                ids[name] = pid
                s.add(Paper(id=pid, arxiv_id=f"9916.{pid.int % 100000:05d}", title=name, abstract="A",
                            authors=[], categories=["cs.LG"], sources=["arxiv"],
                            published_at=(now - timedelta(days=days_old)).date()))
            await s.flush()
            for name, pid in ids.items():
                s.add(PaperCard(paper_id=pid, hook={"text": name, "citations": []}, problem=layer,
                                method=layer, results={**layer, "metrics": []}, limitations=layer,
                                audio_script="x", verification_status="summary",
                                model_version="deterministic-v1",
                                llm_attempted_at=now - timedelta(hours=2) if name == "failed" else None))
            await s.flush()
            await s.execute(
                update(PaperCard)
                .where(PaperCard.paper_id.not_in(list(ids.values())), PaperCard.full_document.is_(None))
                .values(llm_attempted_at=now)
            )
            picked = await select_cards_for_llm_upgrade(s, 2, now=now)
            assert [p.title for p, _ in picked] == ["new", "old"]  # not new + mid, never "failed"
            picked4 = await select_cards_for_llm_upgrade(s, 4, now=now)
            # 2 newest, then the oldest waiting inside 30 days; the 60-day-old one only as filler
            assert [p.title for p, _ in picked4] == ["new", "mid", "old", "ancient"]
            await s.rollback()
    finally:
        async with factory() as s:
            await s.execute(delete(Paper).where(Paper.id.in_(list(ids.values()))))
            await s.commit()
        await engine.dispose()
