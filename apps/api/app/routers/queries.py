from dataclasses import dataclass
from datetime import datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import DEFAULT_DEV_USER_ID, get_current_user_id, get_writer_user_id, is_shared_anonymous
from app.config import settings
from app.database import get_db
from app.db_common import ensure_user, normalize_ts, utcnow
from app.models import FeedQuery
from app.schemas import FeedQueryCreate, FeedQueryFilters, FeedQueryOut, FeedQueryUpdate
from app.services.enrichment import compute_fallback_embedding, embed_text_checked
from app.services.sync_bus import sync_bus

router = APIRouter(prefix="/v1", tags=["queries"])


@dataclass
class _MemoryQueryRecord:
    user_id: UUID
    query: FeedQueryOut
    embedding: list[float]


_memory_queries: dict[UUID, _MemoryQueryRecord] = {}


def reset_memory_queries_store() -> None:
    """Clear the in-memory feed queries store (primarily for tests)."""
    _memory_queries.clear()


def get_memory_query(
    query_id: UUID,
    user_id: UUID | None = None,
) -> tuple[FeedQueryOut, list[float]] | None:
    """Return (FeedQueryOut, query_embedding) from the in-memory store if active/owned."""
    rec = _memory_queries.get(query_id)
    if rec is None or not rec.query.is_active:
        return None
    if user_id is not None and rec.user_id != user_id:
        return None
    return rec.query, rec.embedding


def get_memory_queries_delta(
    user_id: UUID,
    since: datetime | None = None,
) -> list[FeedQueryOut]:
    """Return feed queries updated at >= since for a user."""
    norm_since = normalize_ts(since) if since is not None else None
    queries = [
        rec.query
        for rec in _memory_queries.values()
        if rec.user_id == user_id
        and (norm_since is None or normalize_ts(rec.query.updated_at) >= norm_since)
    ]
    return sorted(queries, key=lambda q: q.updated_at, reverse=True)


def _list_in_memory(user_id: UUID = DEFAULT_DEV_USER_ID) -> list[FeedQueryOut]:
    return sorted(
        [
            rec.query
            for rec in _memory_queries.values()
            if rec.user_id == user_id and rec.query.is_active
        ],
        key=lambda q: q.updated_at,
        reverse=True,
    )


def _update_in_memory(
    query_id: UUID,
    payload: FeedQueryUpdate,
    user_id: UUID,
) -> FeedQueryOut:
    rec = _memory_queries.get(query_id)
    if rec is None or rec.user_id != user_id or not rec.query.is_active:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stream not found")
    title = payload.title if payload.title is not None else rec.query.title
    query_text = payload.query_text if payload.query_text is not None else rec.query.query_text
    filters = payload.filters if payload.filters is not None else rec.query.filters
    updated = rec.query.model_copy(
        update={
            "title": title,
            "query_text": query_text,
            "filters": filters,
            "updated_at": utcnow(),
        }
    )
    emb = (
        compute_fallback_embedding(f"{title} {query_text}")
        if (payload.title is not None or payload.query_text is not None)
        else rec.embedding
    )
    _memory_queries[query_id] = _MemoryQueryRecord(
        user_id=user_id, query=updated, embedding=emb
    )
    return updated


def _delete_in_memory(query_id: UUID, user_id: UUID) -> None:
    rec = _memory_queries.get(query_id)
    if rec is None or rec.user_id != user_id or not rec.query.is_active:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stream not found")
    updated = rec.query.model_copy(update={"is_active": False, "updated_at": utcnow()})
    _memory_queries[query_id] = _MemoryQueryRecord(
        user_id=user_id, query=updated, embedding=rec.embedding
    )


def _create_in_memory(
    payload: FeedQueryCreate,
    user_id: UUID = DEFAULT_DEV_USER_ID,
) -> FeedQueryOut:
    now = utcnow()
    query_id = uuid4()
    emb = compute_fallback_embedding(f"{payload.title} {payload.query_text}")
    out = FeedQueryOut(
        id=query_id,
        title=payload.title,
        query_text=payload.query_text,
        filters=payload.filters,
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    _memory_queries[query_id] = _MemoryQueryRecord(
        user_id=user_id, query=out, embedding=emb
    )
    return out


@router.get("/queries", response_model=list[FeedQueryOut])
async def list_queries(
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession | None = Depends(get_db),
) -> list[FeedQueryOut]:
    """List saved feed queries for the current user."""
    if is_shared_anonymous(user_id):
        return []  # the tokenless identity owns nothing
    if db is None:
        return _list_in_memory(user_id=user_id)

    try:
        stmt = (
            select(FeedQuery)
            .where(
                FeedQuery.user_id == user_id,
                FeedQuery.is_active.is_(True),
            )
            .order_by(FeedQuery.updated_at.desc())
        )
        result = await db.execute(stmt)
        rows = result.scalars().all()
    except (SQLAlchemyError, OSError):
        if settings.db_fallback_to_mock:
            return _list_in_memory(user_id=user_id)
        raise

    return [
        FeedQueryOut(
            id=row.id,
            title=row.title,
            query_text=row.query_text,
            filters=FeedQueryFilters.model_validate(row.filters or {}),
            is_active=row.is_active,
            created_at=row.created_at,
            updated_at=row.updated_at,
        )
        for row in rows
    ]


@router.post(
    "/queries",
    response_model=FeedQueryOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_query(
    payload: FeedQueryCreate,
    user_id: UUID = Depends(get_writer_user_id),
    x_device_id: str | None = Header(default=None, alias="X-Device-Id"),
    db: AsyncSession | None = Depends(get_db),
) -> FeedQueryOut:
    """Create a new persistent feed query."""
    if db is None:
        out = _create_in_memory(payload, user_id=user_id)
        await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
        return out

    query_id = uuid4()
    now = utcnow()
    emb, emb_real = await embed_text_checked(f"{payload.title} {payload.query_text}")
    try:
        await ensure_user(db, user_id)
        row = FeedQuery(
            id=query_id,
            user_id=user_id,
            title=payload.title,
            query_text=payload.query_text,
            filters=payload.filters.model_dump(),
            query_embedding=emb,
            embedding_is_fallback=not emb_real,
            is_active=True,
            created_at=now,
            updated_at=now,
        )
        db.add(row)
        await db.commit()
        await db.refresh(row)
    except (SQLAlchemyError, OSError):
        await db.rollback()
        if settings.db_fallback_to_mock:
            out = _create_in_memory(payload, user_id=user_id)
            await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
            return out
        raise

    await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
    return FeedQueryOut(
        id=row.id,
        title=row.title,
        query_text=row.query_text,
        filters=FeedQueryFilters.model_validate(row.filters or {}),
        is_active=row.is_active,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _row_to_query_out(row: FeedQuery) -> FeedQueryOut:
    return FeedQueryOut(
        id=row.id,
        title=row.title,
        query_text=row.query_text,
        filters=FeedQueryFilters.model_validate(row.filters or {}),
        is_active=row.is_active,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


@router.patch("/queries/{query_id}", response_model=FeedQueryOut)
async def update_query(
    query_id: UUID,
    payload: FeedQueryUpdate,
    user_id: UUID = Depends(get_writer_user_id),
    x_device_id: str | None = Header(default=None, alias="X-Device-Id"),
    db: AsyncSession | None = Depends(get_db),
) -> FeedQueryOut:
    """Update a stream's title, description, or filters (re-embedding when text changes)."""
    if db is None:
        out = _update_in_memory(query_id, payload, user_id=user_id)
        await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
        return out

    try:
        row = await db.scalar(
            select(FeedQuery).where(
                FeedQuery.id == query_id,
                FeedQuery.user_id == user_id,
                FeedQuery.is_active.is_(True),
            )
        )
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stream not found")

        new_title = payload.title if payload.title is not None else row.title
        new_query_text = payload.query_text if payload.query_text is not None else row.query_text
        text_changed = (new_title != row.title) or (new_query_text != row.query_text)
        new_filters = payload.filters.model_dump() if payload.filters is not None else row.filters
        # Release the read transaction before calling the external embedding service.
        await db.rollback()

        emb: list[float] | None = None
        emb_real = False
        if text_changed:
            emb, emb_real = await embed_text_checked(f"{new_title} {new_query_text}")

        row = await db.scalar(
            select(FeedQuery).where(
                FeedQuery.id == query_id,
                FeedQuery.user_id == user_id,
                FeedQuery.is_active.is_(True),
            )
        )
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stream not found")

        row.title = new_title
        row.query_text = new_query_text
        row.filters = new_filters
        if text_changed and emb is not None:
            row.query_embedding = emb
            row.embedding_is_fallback = not emb_real
        row.updated_at = utcnow()
        await db.commit()
        await db.refresh(row)
    except HTTPException:
        raise
    except (SQLAlchemyError, OSError):
        await db.rollback()
        if settings.db_fallback_to_mock:
            out = _update_in_memory(query_id, payload, user_id=user_id)
            await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
            return out
        raise

    await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
    return _row_to_query_out(row)


@router.delete("/queries/{query_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_query(
    query_id: UUID,
    user_id: UUID = Depends(get_writer_user_id),
    x_device_id: str | None = Header(default=None, alias="X-Device-Id"),
    db: AsyncSession | None = Depends(get_db),
) -> Response:
    """Soft-delete a user stream."""
    if db is None:
        _delete_in_memory(query_id, user_id=user_id)
        await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    try:
        row = await db.scalar(
            select(FeedQuery).where(
                FeedQuery.id == query_id,
                FeedQuery.user_id == user_id,
                FeedQuery.is_active.is_(True),
            )
        )
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stream not found")
        row.is_active = False
        row.updated_at = utcnow()
        await db.commit()
    except HTTPException:
        raise
    except (SQLAlchemyError, OSError):
        await db.rollback()
        if settings.db_fallback_to_mock:
            _delete_in_memory(query_id, user_id=user_id)
            await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
            return Response(status_code=status.HTTP_204_NO_CONTENT)
        raise

    await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
