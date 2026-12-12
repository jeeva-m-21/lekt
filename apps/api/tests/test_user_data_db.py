"""User data against a real Postgres (skipped without LEKT_TEST_DATABASE_URL): guest identities,
interactions with an unknown paper, Saved vs Queue in sync, incremental sync, collection deletes and
merging a guest into an account on sign-in."""

import os
import time
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_hs256_jwt
from app.config import settings
from app.database import get_db
from app.main import app

SECRET = "db-test-secret"


def _pg_url() -> str | None:
    return os.environ.get("LEKT_TEST_DATABASE_URL") or None


pytestmark = pytest.mark.skipif(_pg_url() is None, reason="LEKT_TEST_DATABASE_URL not set")


def _ev(paper_id: str, kind: str, ts: datetime) -> dict:
    return {"id": str(uuid.uuid4()), "paper_id": paper_id, "interaction_type": kind,
            "client_ts": ts.isoformat()}


async def test_user_data_flow_against_postgres(monkeypatch: pytest.MonkeyPatch) -> None:
    from sqlalchemy import delete
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models import Collection, FeedQuery, Paper, User, UserInteraction

    monkeypatch.setattr(settings, "jwt_secret", SECRET)
    engine = create_async_engine(_pg_url())
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async def _db():
        async with factory() as s:
            yield s

    app.dependency_overrides[get_db] = _db
    pid = uuid.uuid4()
    account = uuid.uuid4()
    guest_id = None
    try:
        async with factory() as s:
            s.add(Paper(id=pid, arxiv_id=f"9915.{pid.int % 100000:05d}", title="T", abstract="A",
                        authors=[], categories=["cs.LG"], published_at=date(2026, 12, 4), sources=["arxiv"]))
            await s.commit()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            guest = (await c.post("/v1/auth/guest")).json()["token"]
            hg = {"Authorization": f"Bearer {guest}"}
            from app.auth import decode_hs256_jwt
            guest_id = uuid.UUID(decode_hs256_jwt(guest, SECRET)["sub"])
            t0 = datetime.now(timezone.utc) - timedelta(minutes=5)

            # One unknown paper must not sink the batch.
            batch = await c.post("/v1/interactions/batch", headers=hg, json={"device_id": "g", "events": [
                _ev(str(pid), "save", t0), _ev(str(pid), "like", t0), _ev(str(uuid.uuid4()), "like", t0),
                {**_ev(str(pid), "section_view", t0), "detail": "results"},
            ]})
            assert batch.status_code == 200, batch.text
            assert batch.json()["accepted"] == 3

            full = (await c.get("/v1/sync/delta", headers=hg)).json()
            [state] = full["paper_states"]
            assert (state["saved"], state["bookmarked"], state["liked"]) == (True, False, True)

            # Incremental: nothing new since the last server_ts.
            later = (await c.get("/v1/sync/delta", headers=hg, params={"since": full["server_ts"]})).json()
            assert later["paper_states"] == []

            col = (await c.post("/v1/collections", headers=hg, json={"name": "G"})).json()
            item = await c.post(f"/v1/collections/{col['id']}/items", headers=hg, json={"paper_id": str(pid)})
            assert item.status_code == 200
            missing = await c.post(f"/v1/collections/{col['id']}/items", headers=hg,
                                   json={"paper_id": str(uuid.uuid4())})
            assert missing.status_code == 404
            assert (await c.delete(f"/v1/collections/{col['id']}/items/{pid}", headers=hg)).status_code == 204
            delta = (await c.get("/v1/sync/delta", headers=hg, params={"since": full["server_ts"]})).json()
            assert any(i["is_deleted"] for i in delta["collection_items"])

            q = await c.post("/v1/queries", headers=hg, json={"title": "KV", "query_text": "kv cache"})
            assert q.status_code == 201

            # Sign in: the guest's data moves into the account.
            session = create_hs256_jwt(account, SECRET, exp=int(time.time()) + 600,
                                       extra_claims={"typ": "session", "email": "x@y.z"})
            hs = {"Authorization": f"Bearer {session}"}
            merged = await c.post("/v1/auth/merge-guest", headers=hs, json={"guest_token": guest})
            assert merged.status_code == 200 and merged.json()["moved"] >= 5
            assert [x["title"] for x in (await c.get("/v1/queries", headers=hs)).json()] == ["KV"]
            assert (await c.get("/v1/queries", headers=hg)).json() == []
            [mstate] = (await c.get("/v1/sync/delta", headers=hs)).json()["paper_states"]
            assert mstate["saved"] is True
    finally:
        app.dependency_overrides.clear()
        async with factory() as s:
            for uid in filter(None, (guest_id, account)):
                await s.execute(delete(UserInteraction).where(UserInteraction.user_id == uid))
                await s.execute(delete(Collection).where(Collection.user_id == uid))
                await s.execute(delete(FeedQuery).where(FeedQuery.user_id == uid))
                await s.execute(delete(User).where(User.id == uid))
            await s.execute(delete(Paper).where(Paper.id == pid))
            await s.commit()
        await engine.dispose()
