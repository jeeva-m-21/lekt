import os
import time

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db

router = APIRouter(tags=["health"])


def _version() -> str:
    # Render injects the deployed commit; the post-deploy smoke test compares it with the pushed SHA.
    return os.environ.get("RENDER_GIT_COMMIT") or "dev"


@router.get("/health")
async def health_check() -> dict[str, str]:
    """Liveness probe: the process is up. Cheap, never touches the database."""
    return {"status": "ok", "service": "lekt-api", "version": _version()}


@router.get("/health/ready")
async def readiness_check(db: AsyncSession | None = Depends(get_db)) -> JSONResponse:
    """Readiness probe: the database answers a trivial query."""
    body: dict[str, object] = {"service": "lekt-api", "version": _version()}
    if db is None:
        return JSONResponse({**body, "status": "not_ready", "database": "unavailable"}, status_code=503)
    started = time.perf_counter()
    try:
        await db.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001 — any driver/network failure means not ready
        return JSONResponse({**body, "status": "not_ready", "database": "error"}, status_code=503)
    ms = round((time.perf_counter() - started) * 1000, 1)
    return JSONResponse({**body, "status": "ready", "database": "ok", "database_ms": ms})
