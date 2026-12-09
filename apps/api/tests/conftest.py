import os

# apps/api/.env may hold a real SENTRY_DSN; an empty env var wins over .env, so tests never report.
os.environ["SENTRY_DSN"] = ""

from collections.abc import AsyncGenerator

import pytest
from httpx import ASGITransport, AsyncClient

from app.database import get_db
from app.main import app
from app.routers.collections import reset_memory_collections_store
from app.routers.interactions import reset_memory_interaction_store
from app.routers.queries import reset_memory_queries_store
from app.services.sync_bus import sync_bus


@pytest.fixture(autouse=True)
def _no_real_redis(monkeypatch: pytest.MonkeyPatch) -> None:
    # apps/api/.env may hold real Upstash credentials; tests use FakeUpstash or no Redis at all.
    from app.services import upstash

    monkeypatch.setattr(upstash, "_redis", None)
    monkeypatch.setattr(upstash, "_configured", True)


@pytest.fixture(autouse=True)
def _reset_state() -> None:
    reset_memory_interaction_store()
    reset_memory_collections_store()
    reset_memory_queries_store()
    sync_bus.reset()
    app.dependency_overrides.clear()


@pytest.fixture
async def client() -> AsyncGenerator[AsyncClient, None]:
    async def _override_get_db() -> AsyncGenerator[None, None]:
        yield None

    app.dependency_overrides[get_db] = _override_get_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()
