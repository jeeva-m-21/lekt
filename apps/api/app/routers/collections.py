from dataclasses import dataclass
from datetime import datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Response, status
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import DEFAULT_DEV_USER_ID, get_current_user_id, get_writer_user_id, is_shared_anonymous
from app.config import settings
from app.database import get_db
from app.db_common import ensure_user, normalize_ts, utcnow
from app.models import Collection, CollectionItem
from app.schemas import (
    CollectionCreate,
    CollectionItemOut,
    CollectionItemUpsert,
    CollectionOut,
    CollectionsListResponse,
    SyncCollectionItemOut,
    SyncCollectionOut,
)
from app.services.sync_bus import sync_bus

router = APIRouter(prefix="/v1", tags=["collections"])


@dataclass
class _MemoryCollectionRecord:
    user_id: UUID
    collection: CollectionOut


_memory_collections: dict[UUID, _MemoryCollectionRecord] = {}


def reset_memory_collections_store() -> None:
    """Clear the in-memory collections store (primarily for tests)."""
    _memory_collections.clear()


def get_memory_collections_delta(
    user_id: UUID,
    since: datetime | None = None,
) -> tuple[list[SyncCollectionOut], list[SyncCollectionItemOut]]:
    """Return collections and collection items updated at >= since for a user."""
    norm_since = normalize_ts(since) if since is not None else None
    cols: list[SyncCollectionOut] = []
    items: list[SyncCollectionItemOut] = []
    for rec in _memory_collections.values():
        if rec.user_id != user_id:
            continue
        col = rec.collection
        if norm_since is None or normalize_ts(col.updated_at) >= norm_since:
            cols.append(
                SyncCollectionOut(
                    id=col.id,
                    name=col.name,
                    description=col.description,
                    is_deleted=False,
                    updated_at=col.updated_at,
                )
            )
        for item in col.items:
            if norm_since is None or normalize_ts(item.updated_at) >= norm_since:
                items.append(
                    SyncCollectionItemOut(
                        collection_id=item.collection_id,
                        paper_id=item.paper_id,
                        note_markdown=item.note_markdown,
                        tags=list(item.tags),
                        added_at=item.added_at,
                        is_deleted=False,
                        updated_at=item.updated_at,
                    )
                )
    return cols, items


def _build_paper_mappings(
    collections: list[CollectionOut],
) -> dict[UUID, list[UUID]]:
    mappings: dict[UUID, list[UUID]] = {}
    for col in collections:
        for item in col.items:
            mappings.setdefault(item.paper_id, []).append(col.id)
    return mappings


def _list_in_memory(user_id: UUID = DEFAULT_DEV_USER_ID) -> CollectionsListResponse:
    cols = [rec.collection for rec in _memory_collections.values() if rec.user_id == user_id]
    return CollectionsListResponse(
        collections=cols,
        paper_collections=_build_paper_mappings(cols),
    )


def _create_in_memory(
    payload: CollectionCreate,
    user_id: UUID = DEFAULT_DEV_USER_ID,
) -> CollectionOut:
    col_id = payload.id or uuid4()
    norm_name = payload.name.strip().lower()
    if col_id in _memory_collections and _memory_collections[col_id].user_id != user_id:
        # The id belongs to another user: never overwrite (or reveal) their collection.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Collection id is already in use",
        )
    for existing_id, rec in _memory_collections.items():
        if rec.user_id == user_id and existing_id != col_id and rec.collection.name.strip().lower() == norm_name:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A collection with this name already exists",
            )
    if col_id in _memory_collections:
        existing = _memory_collections[col_id].collection
        updated = existing.model_copy(
            update={
                "name": payload.name,
                "description": payload.description,
                "updated_at": utcnow(),
            }
        )
        _memory_collections[col_id] = _MemoryCollectionRecord(
            user_id=user_id, collection=updated
        )
        return updated

    created = CollectionOut(
        id=col_id,
        name=payload.name,
        description=payload.description,
        updated_at=utcnow(),
        items=[],
    )
    _memory_collections[col_id] = _MemoryCollectionRecord(
        user_id=user_id, collection=created
    )
    return created


def _upsert_item_in_memory(
    collection_id: UUID,
    payload: CollectionItemUpsert,
    user_id: UUID = DEFAULT_DEV_USER_ID,
) -> CollectionItemOut:
    rec = _memory_collections.get(collection_id)
    if rec is None or rec.user_id != user_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Collection {collection_id} not found",
        )
    col = rec.collection

    now = utcnow()
    for idx, existing in enumerate(col.items):
        if existing.paper_id == payload.paper_id:
            updated = CollectionItemOut(
                collection_id=collection_id,
                paper_id=payload.paper_id,
                note_markdown=payload.note_markdown,
                tags=list(payload.tags),
                added_at=existing.added_at,
                updated_at=now,
            )
            col.items[idx] = updated
            col.updated_at = now
            return updated

    created = CollectionItemOut(
        collection_id=collection_id,
        paper_id=payload.paper_id,
        note_markdown=payload.note_markdown,
        tags=list(payload.tags),
        added_at=now,
        updated_at=now,
    )
    col.items.append(created)
    col.updated_at = now
    return created


@router.get("/collections", response_model=CollectionsListResponse)
async def list_collections(
    user_id: UUID = Depends(get_current_user_id),
    db: AsyncSession | None = Depends(get_db),
) -> CollectionsListResponse:
    """List user collections along with saved paper-to-collection mappings."""
    if is_shared_anonymous(user_id):
        return CollectionsListResponse(collections=[], paper_collections={})
    if db is None:
        return _list_in_memory(user_id=user_id)

    try:
        stmt = (
            select(Collection)
            .where(
                Collection.user_id == user_id,
                Collection.is_deleted.is_(False),
            )
            .options(selectinload(Collection.items))
            .order_by(Collection.updated_at.desc())
        )
        result = await db.execute(stmt)
        rows = result.scalars().all()
    except (SQLAlchemyError, OSError):
        if settings.db_fallback_to_mock:
            return _list_in_memory(user_id=user_id)
        raise

    collections = [
        CollectionOut(
            id=row.id,
            name=row.name,
            description=row.description,
            updated_at=row.updated_at,
            items=[
                CollectionItemOut(
                    collection_id=item.collection_id,
                    paper_id=item.paper_id,
                    note_markdown=item.note_markdown,
                    tags=list(item.tags),
                    added_at=item.added_at,
                    updated_at=item.updated_at,
                )
                for item in row.items
                if not item.is_deleted
            ],
        )
        for row in rows
    ]
    return CollectionsListResponse(
        collections=collections,
        paper_collections=_build_paper_mappings(collections),
    )


@router.post(
    "/collections",
    response_model=CollectionOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_collection(
    payload: CollectionCreate,
    user_id: UUID = Depends(get_writer_user_id),
    x_device_id: str | None = Header(default=None, alias="X-Device-Id"),
    db: AsyncSession | None = Depends(get_db),
) -> CollectionOut:
    """Create a new paper collection."""
    if db is None:
        out = _create_in_memory(payload, user_id=user_id)
        await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
        return out

    col_id = payload.id or uuid4()
    now = utcnow()
    try:
        await ensure_user(db, user_id)
        norm_name = payload.name.strip().lower()
        dup_id = (
            await db.execute(
                select(Collection.id)
                .where(
                    Collection.user_id == user_id,
                    Collection.is_deleted.is_(False),
                    Collection.id != col_id,
                    func.lower(func.trim(Collection.name)) == norm_name,
                )
                .limit(1)
            )
        ).scalars().first()
        if dup_id is not None:
            await db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A collection with this name already exists",
            )
        stmt = (
            pg_insert(Collection)
            .values(
                id=col_id,
                user_id=user_id,
                name=payload.name,
                description=payload.description,
                is_deleted=False,
                updated_at=now,
            )
            .on_conflict_do_update(
                index_elements=[Collection.id],
                set_={
                    "name": payload.name,
                    "description": payload.description,
                    "is_deleted": False,
                    "updated_at": now,
                },
                # Only the owner may update an existing id; another user's row is left untouched.
                where=Collection.user_id == user_id,
            )
            .returning(Collection)
        )
        result = await db.execute(stmt)
        row = result.scalar_one_or_none()
        if row is None:
            await db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Collection id is already in use",
            )
        await db.commit()
    except HTTPException:
        raise
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A collection with this name already exists",
        ) from exc
    except (SQLAlchemyError, OSError):
        await db.rollback()
        if settings.db_fallback_to_mock:
            out = _create_in_memory(payload, user_id=user_id)
            await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
            return out
        raise

    await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
    return CollectionOut(
        id=row.id,
        name=row.name,
        description=row.description,
        updated_at=row.updated_at,
        items=[],
    )


@router.post(
    "/collections/{collection_id}/items",
    response_model=CollectionItemOut,
)
async def upsert_collection_item(
    collection_id: UUID,
    payload: CollectionItemUpsert,
    user_id: UUID = Depends(get_writer_user_id),
    x_device_id: str | None = Header(default=None, alias="X-Device-Id"),
    db: AsyncSession | None = Depends(get_db),
) -> CollectionItemOut:
    """Save or update a paper inside a collection with markdown notes and tags."""
    if db is None:
        out = _upsert_item_in_memory(collection_id, payload, user_id=user_id)
        await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
        return out

    now = utcnow()
    try:
        col_check = await db.execute(
            select(Collection.id)
            .where(
                Collection.id == collection_id,
                Collection.user_id == user_id,
                Collection.is_deleted.is_(False),
            )
            .with_for_update()
        )
        if col_check.scalar_one_or_none() is None:
            await db.rollback()
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Collection {collection_id} not found",
            )

        stmt = (
            pg_insert(CollectionItem)
            .values(
                collection_id=collection_id,
                paper_id=payload.paper_id,
                note_markdown=payload.note_markdown,
                tags=list(payload.tags),
                added_at=now,
                is_deleted=False,
                updated_at=now,
            )
            .on_conflict_do_update(
                index_elements=[CollectionItem.collection_id, CollectionItem.paper_id],
                set_={
                    "note_markdown": payload.note_markdown,
                    "tags": list(payload.tags),
                    "is_deleted": False,
                    "updated_at": now,
                },
            )
            .returning(CollectionItem)
        )
        result = await db.execute(stmt)
        row = result.scalar_one()
        await db.commit()
    except HTTPException:
        raise
    except IntegrityError as exc:  # papers FK: the paper isn't stored (deleted, or a mock card)
        await db.rollback()
        raise HTTPException(status_code=404, detail="Paper not found") from exc
    except (SQLAlchemyError, OSError):
        await db.rollback()
        if settings.db_fallback_to_mock:
            out = _upsert_item_in_memory(collection_id, payload, user_id=user_id)
            await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
            return out
        raise

    await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
    return CollectionItemOut(
        collection_id=row.collection_id,
        paper_id=row.paper_id,
        note_markdown=row.note_markdown,
        tags=list(row.tags),
        added_at=row.added_at,
        updated_at=row.updated_at,
    )


def _delete_in_memory(collection_id: UUID, user_id: UUID, paper_id: UUID | None = None) -> None:
    rec = _memory_collections.get(collection_id)
    if rec is None or rec.user_id != user_id:
        raise HTTPException(status_code=404, detail=f"Collection {collection_id} not found")
    if paper_id is None:
        del _memory_collections[collection_id]
        return
    col = rec.collection
    col.items = [i for i in col.items if i.paper_id != paper_id]
    col.updated_at = utcnow()


async def _owned_collection(db: AsyncSession, collection_id: UUID, user_id: UUID) -> None:
    owned = await db.scalar(
        select(Collection.id).where(
            Collection.id == collection_id,
            Collection.user_id == user_id,
            Collection.is_deleted.is_(False),
        )
    )
    if owned is None:
        raise HTTPException(status_code=404, detail=f"Collection {collection_id} not found")


@router.delete("/collections/{collection_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_collection(
    collection_id: UUID,
    user_id: UUID = Depends(get_writer_user_id),
    x_device_id: str | None = Header(default=None, alias="X-Device-Id"),
    db: AsyncSession | None = Depends(get_db),
) -> Response:
    """Soft-delete a collection and its items (other devices see is_deleted in the sync delta)."""
    if db is None:
        _delete_in_memory(collection_id, user_id)
    else:
        try:
            await _owned_collection(db, collection_id, user_id)
            now = utcnow()
            await db.execute(
                update(Collection)
                .where(Collection.id == collection_id)
                .values(is_deleted=True, updated_at=now)
            )
            await db.execute(
                update(CollectionItem)
                .where(CollectionItem.collection_id == collection_id, CollectionItem.is_deleted.is_(False))
                .values(is_deleted=True, updated_at=now)
            )
            await db.commit()
        except HTTPException:
            await db.rollback()
            raise
        except (SQLAlchemyError, OSError):
            await db.rollback()
            if settings.db_fallback_to_mock:
                _delete_in_memory(collection_id, user_id)
            else:
                raise
    await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/collections/{collection_id}/items/{paper_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_collection_item(
    collection_id: UUID,
    paper_id: UUID,
    user_id: UUID = Depends(get_writer_user_id),
    x_device_id: str | None = Header(default=None, alias="X-Device-Id"),
    db: AsyncSession | None = Depends(get_db),
) -> Response:
    """Remove a paper from a collection (soft delete; idempotent)."""
    if db is None:
        _delete_in_memory(collection_id, user_id, paper_id)
    else:
        try:
            await _owned_collection(db, collection_id, user_id)
            await db.execute(
                update(CollectionItem)
                .where(
                    CollectionItem.collection_id == collection_id,
                    CollectionItem.paper_id == paper_id,
                    CollectionItem.is_deleted.is_(False),
                )
                .values(is_deleted=True, updated_at=utcnow())
            )
            await db.commit()
        except HTTPException:
            await db.rollback()
            raise
        except (SQLAlchemyError, OSError):
            await db.rollback()
            if settings.db_fallback_to_mock:
                _delete_in_memory(collection_id, user_id, paper_id)
            else:
                raise
    await sync_bus.publish(user_id=user_id, source_device_id=x_device_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
