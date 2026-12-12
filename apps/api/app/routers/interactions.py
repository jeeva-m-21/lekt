from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import DEFAULT_DEV_USER_ID, get_current_user_id
from app.config import settings
from app.database import get_db
from app.models import FeedQuery, Paper, User, UserInteraction
from app.schemas import (
    InteractionBatchRequest,
    InteractionBatchResponse,
    InteractionEvent,
    SyncPaperStateOut,
)
from app.services.enrichment import compute_fallback_embedding
from app.services.mock_feed import load_mock_feed
from app.services.sync_bus import sync_bus
from app.services.taste_updater import (
    apply_interaction_to_memory_taste,
    reset_memory_taste_store,
    update_taste_vector,
)

router = APIRouter(prefix="/v1", tags=["interactions"])

# In-memory idempotency store used when running in standalone dev mode without Postgres.
_memory_seen_ids: set[UUID] = set()


@dataclass
class _MemoryPaperState:
    liked: bool = False
    bookmarked: bool = False
    like_client_ts: datetime | None = None
    bookmark_client_ts: datetime | None = None
    updated_at: datetime = datetime.min.replace(tzinfo=timezone.utc)


_memory_paper_states: dict[tuple[UUID, UUID], _MemoryPaperState] = {}


def reset_memory_interaction_store() -> None:
    """Clear the in-memory interaction store (primarily for tests)."""
    _memory_seen_ids.clear()
    _memory_paper_states.clear()
    reset_memory_taste_store()


def _normalize_ts(ts: datetime) -> datetime:
    if ts.tzinfo is None:
        return ts.replace(tzinfo=timezone.utc)
    return ts


def _apply_memory_paper_states(
    user_id: UUID,
    events: list[InteractionEvent],
    server_ts: datetime | None = None,
) -> None:
    now = server_ts or datetime.now(timezone.utc)
    for ev in sorted(events, key=lambda item: _normalize_ts(item.client_ts)):
        ev_ts = _normalize_ts(ev.client_ts)
        key = (user_id, ev.paper_id)
        if ev.interaction_type in ("like", "unlike"):
            state = _memory_paper_states.setdefault(key, _MemoryPaperState())
            if state.like_client_ts is None or ev_ts >= state.like_client_ts:
                state.liked = ev.interaction_type == "like"
                state.like_client_ts = ev_ts
                state.updated_at = now
        elif ev.interaction_type in ("bookmark", "unbookmark", "save", "unsave"):
            state = _memory_paper_states.setdefault(key, _MemoryPaperState())
            if state.bookmark_client_ts is None or ev_ts >= state.bookmark_client_ts:
                state.bookmarked = ev.interaction_type in ("bookmark", "save")
                state.bookmark_client_ts = ev_ts
                state.updated_at = now


def get_memory_paper_states(
    user_id: UUID,
    since: datetime | None = None,
) -> list[SyncPaperStateOut]:
    """Return LWW paper states from memory for a user, optionally filtered by updated_at >= since."""
    norm_since = _normalize_ts(since) if since is not None else None
    results: list[SyncPaperStateOut] = []
    for (uid, paper_id), state in _memory_paper_states.items():
        if uid != user_id:
            continue
        if norm_since is not None and state.updated_at < norm_since:
            continue
        results.append(
            SyncPaperStateOut(
                paper_id=paper_id,
                liked=state.liked,
                bookmarked=state.bookmarked,
                updated_at=state.updated_at,
            )
        )
    results.sort(key=lambda item: item.updated_at)
    return results


def _mock_paper_embedding(paper_id: UUID) -> list[float] | None:
    try:
        feed = load_mock_feed()
    except OSError:
        return None
    for item in feed.items:
        if item.paper.id == paper_id:
            return compute_fallback_embedding(f"{item.paper.title} {item.card.hook.text}")
    return None


def _update_memory_taste_for_events(
    events: list[InteractionEvent], user_id: UUID = DEFAULT_DEV_USER_ID
) -> None:
    for ev in events:
        paper_vec = _mock_paper_embedding(ev.paper_id)
        if paper_vec is not None:
            apply_interaction_to_memory_taste(
                user_id=user_id,
                paper_vec=paper_vec,
                interaction_type=ev.interaction_type,
                dwell_ms=ev.dwell_ms,
                query_id=ev.feed_query_id,
            )


def _dedupe_batch(events: list[InteractionEvent]) -> list[InteractionEvent]:
    unique: dict[UUID, InteractionEvent] = {}
    for event in events:
        if event.id not in unique:
            unique[event.id] = event
    return list(unique.values())


def _accept_in_memory(
    events: list[InteractionEvent],
    user_id: UUID = DEFAULT_DEV_USER_ID,
) -> InteractionBatchResponse:
    total = len(events)
    accepted_events: list[InteractionEvent] = []
    for event in _dedupe_batch(events):
        if event.id not in _memory_seen_ids:
            _memory_seen_ids.add(event.id)
            accepted_events.append(event)
    if accepted_events:
        _apply_memory_paper_states(user_id, accepted_events)
        _update_memory_taste_for_events(accepted_events, user_id=user_id)
    accepted = len(accepted_events)
    return InteractionBatchResponse(
        accepted=accepted,
        duplicates=total - accepted,
        total=total,
    )


async def _ensure_user(db: AsyncSession, user_id: UUID) -> None:
    email = "dev@lekt.local" if user_id == DEFAULT_DEV_USER_ID else f"{user_id}@lekt.local"
    display_name = "Lekt Dev User" if user_id == DEFAULT_DEV_USER_ID else "Lekt User"
    stmt = (
        pg_insert(User)
        .values(
            id=user_id,
            email=email,
            display_name=display_name,
        )
        .on_conflict_do_nothing(index_elements=[User.id])
    )
    await db.execute(stmt)


@router.post("/interactions/batch", response_model=InteractionBatchResponse)
async def ingest_interactions_batch(
    payload: InteractionBatchRequest,
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession | None = Depends(get_db),
) -> InteractionBatchResponse:
    """Idempotently ingest a batch of user interaction events keyed by client UUID."""
    total = len(payload.events)

    if db is None:
        resp = _accept_in_memory(payload.events, user_id=user_id)
        if resp.accepted > 0:
            await sync_bus.publish(user_id=user_id, source_device_id=payload.device_id)
        return resp

    unique_events = _dedupe_batch(payload.events)

    try:
        # One unknown paper id (a mock-feed card, a deleted paper) would make the whole INSERT
        # fail on the papers FK, and the batch would silently land only in process memory.
        # Keep the events whose paper exists; the rest count as not accepted.
        wanted_ids = list({ev.paper_id for ev in unique_events})
        known = await db.execute(select(Paper.id).where(Paper.id.in_(wanted_ids)))
        known_ids = set(known.scalars().all())
        # A feed query may only be attributed (and its taste vector updated) by its owner.
        query_ids = list({ev.feed_query_id for ev in unique_events if ev.feed_query_id})
        owned_query_ids: set[UUID] = set()
        if query_ids:
            owned = await db.execute(
                select(FeedQuery.id).where(
                    FeedQuery.id.in_(query_ids), FeedQuery.user_id == user_id
                )
            )
            owned_query_ids = set(owned.scalars().all())
    except (SQLAlchemyError, OSError):
        await db.rollback()
        if settings.db_fallback_to_mock:
            resp = _accept_in_memory(payload.events, user_id=user_id)
            if resp.accepted > 0:
                await sync_bus.publish(user_id=user_id, source_device_id=payload.device_id)
            return resp
        raise

    unique_events = [
        ev.model_copy(
            update={
                "feed_query_id": ev.feed_query_id
                if ev.feed_query_id in owned_query_ids
                else None
            }
        )
        for ev in unique_events
        if ev.paper_id in known_ids
    ]
    if not unique_events:
        return InteractionBatchResponse(accepted=0, duplicates=total, total=total)

    rows = [
        {
            "id": ev.id,
            "user_id": user_id,
            "paper_id": ev.paper_id,
            "feed_query_id": ev.feed_query_id,
            "interaction_type": ev.interaction_type,
            "dwell_ms": ev.dwell_ms,
            "client_ts": ev.client_ts,
        }
        for ev in unique_events
    ]

    try:
        await _ensure_user(db, user_id)
        stmt = (
            pg_insert(UserInteraction)
            .values(rows)
            .on_conflict_do_nothing(index_elements=[UserInteraction.id])
            .returning(UserInteraction.id)
        )
        result = await db.execute(stmt)
        inserted_ids = result.scalars().all()
        await db.commit()
    except (SQLAlchemyError, OSError):
        await db.rollback()
        if settings.db_fallback_to_mock:
            resp = _accept_in_memory(payload.events, user_id=user_id)
            if resp.accepted > 0:
                await sync_bus.publish(user_id=user_id, source_device_id=payload.device_id)
            return resp
        raise

    inserted_set = set(inserted_ids)
    accepted_events = [ev for ev in unique_events if ev.id in inserted_set]
    if accepted_events:
        _apply_memory_paper_states(user_id, accepted_events)
        _update_memory_taste_for_events(accepted_events, user_id=user_id)

    if accepted_events and isinstance(db, AsyncSession):
        try:
            user = await db.get(User, user_id)
            paper_ids = list({ev.paper_id for ev in accepted_events})
            papers_res = await db.execute(select(Paper).where(Paper.id.in_(paper_ids)))
            papers_by_id = {p.id: p for p in papers_res.scalars().all()}
            user_vec = list(user.global_taste_vector) if user and user.global_taste_vector else None

            for ev in accepted_events:
                paper = papers_by_id.get(ev.paper_id)
                if paper is None:
                    continue
                p_vec = (
                    list(paper.embedding)
                    if paper.embedding is not None
                    else compute_fallback_embedding(f"{paper.title} {paper.abstract}")
                )
                user_vec = update_taste_vector(
                    user_vec,
                    p_vec,
                    interaction_type=ev.interaction_type,
                    dwell_ms=ev.dwell_ms,
                )
                if ev.feed_query_id is not None:
                    fq = await db.get(FeedQuery, ev.feed_query_id)
                    if fq is not None and fq.user_id == user_id:
                        q_vec = list(fq.taste_vector) if fq.taste_vector else None
                        fq.taste_vector = update_taste_vector(
                            q_vec,
                            p_vec,
                            interaction_type=ev.interaction_type,
                            dwell_ms=ev.dwell_ms,
                        )
            if user is not None and user_vec is not None:
                user.global_taste_vector = user_vec
            await db.commit()
        except (SQLAlchemyError, OSError):
            await db.rollback()

    accepted = len(inserted_ids)
    if accepted > 0:
        await sync_bus.publish(user_id=user_id, source_device_id=payload.device_id)
    return InteractionBatchResponse(
        accepted=accepted,
        duplicates=total - accepted,
        total=total,
    )
