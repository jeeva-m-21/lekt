from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, status
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import DEFAULT_DEV_USER_ID, get_current_user_id
from app.config import settings
from app.database import get_db
from app.models import FeedQuery, User
from app.schemas import FeedQueryCreate, FeedQueryFilters, FeedQueryOut
from app.services.enrichment import compute_fallback_embedding, embed_text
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


def get_memory_query(query_id: UUID) -> tuple[FeedQueryOut, list[float]] | None:
    """Return (FeedQueryOut, query_embedding) from the in-memory store if present."""
    rec = _memory_queries.get(query_id)
    if rec is None:
        return None
    return rec.query, rec.embedding


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_ts(ts: datetime) -> datetime:
    if ts.tzinfo is None:
        return ts.replace(tzinfo=timezone.utc)
    return ts


def get_memory_queries_delta(
    user_id: UUID,
    since: datetime | None = None,
) -> list[FeedQueryOut]:
    """Return feed queries updated at >= since for a user."""
    norm_since = _normalize_ts(since) if since is not None else None
    queries = [
        rec.query
        for rec in _memory_queries.values()
        if rec.user_id == user_id
        and (norm_since is None or _normalize_ts(rec.query.updated_at) >= norm_since)
    ]
    return sorted(queries, key=lambda q: q.updated_at, reverse=True)


def _list_in_memory(user_id: UUID = DEFAULT_DEV_USER_ID) -> list[FeedQueryOut]:
    return sorted(
        [rec.query for rec in _memory_queries.values() if rec.user_id == user_id],
        key=lambda q: q.updated_at,
        reverse=True,
    )


def _create_in_memory(
    payload: FeedQueryCreate,
    user_id: UUID = DEFAULT_DEV_USER_ID,
) -> FeedQueryOut:
    now = _utcnow()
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


@router.get("/queries", response_model=list[FeedQueryOut])
async def list_queries(
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession | None = Depends(get_db),
) -> list[FeedQueryOut]:
    """List saved feed queries for the current user."""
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
    user_id: UUID = Depends(get_current_user_id),
    x_device_id: str | None = Header(default=None, alias="X-Device-Id"),
    db: AsyncSession | None = Depends(get_db),
) -> FeedQueryOut:
    """Create a new persistent feed query."""
    if db is None:
        out = _create_in_memory(payload, user_id=user_id)
        await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
        return out

    query_id = uuid4()
    now = _utcnow()
    emb = await embed_text(
        f"{payload.title} {payload.query_text}",
        prompt_template="search_query: {text}",
    )
    try:
        await _ensure_user(db, user_id)
        row = FeedQuery(
            id=query_id,
            user_id=user_id,
            title=payload.title,
            query_text=payload.query_text,
            filters=payload.filters.model_dump(),
            query_embedding=emb,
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
