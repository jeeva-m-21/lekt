"""Health probes: liveness reports the deployed commit; readiness proves the database answers."""
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import AsyncClient

from app.database import get_db
from app.main import app


async def test_liveness_reports_deployed_commit(client: AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RENDER_GIT_COMMIT", "abc1234def")
    resp = await client.get("/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "service": "lekt-api", "version": "abc1234def"}


async def test_liveness_version_defaults_to_dev(client: AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("RENDER_GIT_COMMIT", raising=False)
    assert (await client.get("/health")).json()["version"] == "dev"


async def test_readiness_ok_when_database_answers(client: AsyncClient) -> None:
    session = MagicMock()
    session.execute = AsyncMock(return_value=None)

    async def _db():
        yield session

    app.dependency_overrides[get_db] = _db
    resp = await client.get("/health/ready")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ready" and body["database"] == "ok"
    assert isinstance(body["database_ms"], float)
    session.execute.assert_awaited_once()


async def test_readiness_503_when_database_fails(client: AsyncClient) -> None:
    session = MagicMock()
    session.execute = AsyncMock(side_effect=OSError("connection refused"))

    async def _db():
        yield session

    app.dependency_overrides[get_db] = _db
    resp = await client.get("/health/ready")
    assert resp.status_code == 503
    assert resp.json()["database"] == "error"


async def test_readiness_503_without_database(client: AsyncClient) -> None:
    # conftest's client yields no session (standalone/mock mode)
    resp = await client.get("/health/ready")
    assert resp.status_code == 503
    assert resp.json()["database"] == "unavailable"
