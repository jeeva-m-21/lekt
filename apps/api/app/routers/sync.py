import asyncio
import json
from collections.abc import AsyncIterator
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user_id
from app.config import settings
from app.database import get_db
from app.models import Collection, CollectionItem, FeedQuery, UserInteraction
from app.routers.collections import get_memory_collections_delta
from app.routers.interactions import get_memory_paper_states
from app.routers.queries import get_memory_queries_delta
from app.schemas import (
    FeedQueryFilters,
    FeedQueryOut,
    SyncCollectionItemOut,
    SyncCollectionOut,
    SyncDeltaResponse,
    SyncPaperStateOut,
)
from app.services.sync_bus import sync_bus

router = APIRouter(prefix="/v1", tags=["sync"])


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_ts(ts: datetime) -> datetime:
    if ts.tzinfo is None:
        return ts.replace(tzinfo=timezone.utc)
    return ts


def _delta_in_memory(
    user_id: UUID,
    since: datetime | None,
    server_ts: datetime,
) -> SyncDeltaResponse:
    cols, items = get_memory_collections_delta(user_id, since=since)
    queries = get_memory_queries_delta(user_id, since=since)
    paper_states = get_memory_paper_states(user_id, since=since)
    return SyncDeltaResponse(
        server_ts=server_ts,
        collections=cols,
        collection_items=items,
        feed_queries=queries,
        paper_states=paper_states,
    )


def _compute_lww_paper_states(
    interactions: list[UserInteraction],
    since: datetime | None,
) -> list[SyncPaperStateOut]:
    state_map: dict[UUID, dict] = {}
    for row in sorted(interactions, key=lambda r: _normalize_ts(r.client_ts)):
        ev_ts = _normalize_ts(row.client_ts)
        srv_ts = _normalize_ts(row.server_ts)
        if row.interaction_type in ("like", "unlike"):
            entry = state_map.setdefault(
                row.paper_id,
                {
                    "liked": False,
                    "bookmarked": False,
                    "like_ts": None,
                    "bookmark_ts": None,
                    "updated_at": srv_ts,
                },
            )
            if entry["like_ts"] is None or ev_ts >= entry["like_ts"]:
                entry["liked"] = row.interaction_type == "like"
                entry["like_ts"] = ev_ts
                if srv_ts > entry["updated_at"]:
                    entry["updated_at"] = srv_ts
        elif row.interaction_type in ("bookmark", "unbookmark", "save", "unsave"):
            entry = state_map.setdefault(
                row.paper_id,
                {
                    "liked": False,
                    "bookmarked": False,
                    "like_ts": None,
                    "bookmark_ts": None,
                    "updated_at": srv_ts,
                },
            )
            if entry["bookmark_ts"] is None or ev_ts >= entry["bookmark_ts"]:
                entry["bookmarked"] = row.interaction_type in ("bookmark", "save")
                entry["bookmark_ts"] = ev_ts
                if srv_ts > entry["updated_at"]:
                    entry["updated_at"] = srv_ts

    results: list[SyncPaperStateOut] = []
    for paper_id, entry in state_map.items():
        if since is not None and entry["updated_at"] < since:
            continue
        results.append(
            SyncPaperStateOut(
                paper_id=paper_id,
                liked=entry["liked"],
                bookmarked=entry["bookmarked"],
                updated_at=entry["updated_at"],
            )
        )
    results.sort(key=lambda item: item.updated_at)
    return results


@router.get("/sync/delta", response_model=SyncDeltaResponse)
async def get_sync_delta(
    since: datetime | None = Query(default=None),
    device_id: str | None = Query(default=None),
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession | None = Depends(get_db),
) -> SyncDeltaResponse:
    """Return LWW state changes since the given timestamp for cross-device sync."""
    _ = device_id
    server_ts = _utcnow()
    norm_since = _normalize_ts(since) if since is not None else None

    if db is None:
        return _delta_in_memory(user_id=user_id, since=norm_since, server_ts=server_ts)

    try:
        col_stmt = select(Collection).where(Collection.user_id == user_id)
        if norm_since is not None:
            col_stmt = col_stmt.where(Collection.updated_at >= norm_since)
        col_rows = (await db.execute(col_stmt)).scalars().all()

        item_stmt = (
            select(CollectionItem)
            .join(Collection, Collection.id == CollectionItem.collection_id)
            .where(Collection.user_id == user_id)
        )
        if norm_since is not None:
            item_stmt = item_stmt.where(CollectionItem.updated_at >= norm_since)
        item_rows = (await db.execute(item_stmt)).scalars().all()

        query_stmt = select(FeedQuery).where(FeedQuery.user_id == user_id)
        if norm_since is not None:
            query_stmt = query_stmt.where(FeedQuery.updated_at >= norm_since)
        query_rows = (await db.execute(query_stmt)).scalars().all()

        interaction_stmt = (
            select(UserInteraction)
            .where(UserInteraction.user_id == user_id)
            .order_by(UserInteraction.client_ts.asc())
        )
        interaction_rows = (await db.execute(interaction_stmt)).scalars().all()
    except (SQLAlchemyError, OSError):
        if settings.db_fallback_to_mock:
            return _delta_in_memory(
                user_id=user_id, since=norm_since, server_ts=server_ts
            )
        raise

    collections = [
        SyncCollectionOut(
            id=row.id,
            name=row.name,
            description=row.description,
            is_deleted=row.is_deleted,
            updated_at=row.updated_at,
        )
        for row in col_rows
    ]
    collection_items = [
        SyncCollectionItemOut(
            collection_id=row.collection_id,
            paper_id=row.paper_id,
            note_markdown=row.note_markdown,
            tags=list(row.tags),
            added_at=row.added_at,
            is_deleted=row.is_deleted,
            updated_at=row.updated_at,
        )
        for row in item_rows
    ]
    feed_queries = [
        FeedQueryOut(
            id=row.id,
            title=row.title,
            query_text=row.query_text,
            filters=FeedQueryFilters.model_validate(row.filters or {}),
            is_active=row.is_active,
            created_at=row.created_at,
            updated_at=row.updated_at,
        )
        for row in query_rows
    ]
    paper_states = _compute_lww_paper_states(list(interaction_rows), since=norm_since)

    return SyncDeltaResponse(
        server_ts=server_ts,
        collections=collections,
        collection_items=collection_items,
        feed_queries=feed_queries,
        paper_states=paper_states,
    )


@router.get("/sync/stream")
async def stream_sync_events(
    request: Request,
    device_id: str | None = Query(default=None),
    keepalive_seconds: float = Query(default=15.0, ge=0.05, le=120.0),
    max_events: int | None = Query(default=None, ge=1),
    user_id: UUID = Depends(get_current_user_id),
) -> StreamingResponse:
    """Stream real-time sync delta notifications via Server-Sent Events (SSE)."""
    _ = device_id

    async def _event_stream() -> AsyncIterator[str]:
        emitted = 0
        async with sync_bus.subscription(user_id) as queue:
            try:
                while max_events is None or emitted < max_events:
                    if await request.is_disconnected():
                        break
                    try:
                        event = await asyncio.wait_for(
                            queue.get(), timeout=keepalive_seconds
                        )
                        yield f"event: delta_available\ndata: {json.dumps(event)}\n\n"
                        emitted += 1
                    except asyncio.TimeoutError:
                        yield ": keepalive\n\n"
                        emitted += 1
            except asyncio.CancelledError:
                return

    return StreamingResponse(
        _event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
