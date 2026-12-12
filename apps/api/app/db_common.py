"""Small helpers shared by the user-data routers (collections, queries, interactions, sync)."""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import DEFAULT_DEV_USER_ID
from app.models import User


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def normalize_ts(ts: datetime) -> datetime:
    if ts.tzinfo is None:
        return ts.replace(tzinfo=timezone.utc)
    return ts


async def ensure_user(db: AsyncSession, user_id: UUID) -> None:
    """Create the users row for a token's subject on first write (guest and dev users have none)."""
    email = "dev@lekt.local" if user_id == DEFAULT_DEV_USER_ID else f"{user_id}@lekt.local"
    display_name = "Lekt Dev User" if user_id == DEFAULT_DEV_USER_ID else "Lekt User"
    stmt = (
        pg_insert(User)
        .values(id=user_id, email=email, display_name=display_name)
        .on_conflict_do_nothing(index_elements=[User.id])
    )
    await db.execute(stmt)
