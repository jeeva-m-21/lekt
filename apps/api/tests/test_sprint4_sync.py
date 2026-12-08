import asyncio
import json
import time
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient

from app.auth import DEFAULT_DEV_USER_ID, create_hs256_jwt
from app.config import settings
from app.schemas import SyncDeltaResponse
from app.services.sync_bus import SyncBus, sync_bus


async def test_auth_dev_mode_headers_and_fallback(client: AsyncClient) -> None:
    # Default fallback to DEFAULT_DEV_USER_ID
    col_resp = await client.post("/v1/collections", json={"name": "Dev Default"})
    assert col_resp.status_code == 201

    delta_default = await client.get("/v1/sync/delta")
    assert delta_default.status_code == 200
    assert len(delta_default.json()["collections"]) == 1

    # X-User-Id isolates into another user
    other_user = str(uuid4())
    delta_other = await client.get(
        "/v1/sync/delta", headers={"X-User-Id": other_user}
    )
    assert delta_other.status_code == 200
    assert delta_other.json()["collections"] == []

    # Invalid X-User-Id returns 401
    bad_resp = await client.get(
        "/v1/sync/delta", headers={"X-User-Id": "not-a-uuid"}
    )
    assert bad_resp.status_code == 401

    # Bearer UUID in dev mode works
    bearer_user = str(uuid4())
    await client.post(
        "/v1/collections",
        json={"name": "Bearer User Col"},
        headers={"Authorization": f"Bearer {bearer_user}"},
    )
    delta_bearer = await client.get(
        "/v1/sync/delta",
        headers={"Authorization": f"Bearer {bearer_user}"},
    )
    assert delta_bearer.status_code == 200
    assert [c["name"] for c in delta_bearer.json()["collections"]] == ["Bearer User Col"]


async def test_auth_strict_jwt_mode(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    secret = "super-secret-test-key"
    monkeypatch.setattr(settings, "jwt_secret", secret)
    monkeypatch.setattr(settings, "allow_anonymous", False)

    # Missing token -> 401
    no_auth = await client.get("/v1/sync/delta")
    assert no_auth.status_code == 401

    # Invalid signature -> 401
    user_id = uuid4()
    bad_sig_token = create_hs256_jwt(user_id, "wrong-secret")
    bad_sig = await client.get(
        "/v1/sync/delta", headers={"Authorization": f"Bearer {bad_sig_token}"}
    )
    assert bad_sig.status_code == 401

    # Expired token -> 401
    expired_token = create_hs256_jwt(user_id, secret, exp=int(time.time()) - 60)
    expired = await client.get(
        "/v1/sync/delta", headers={"Authorization": f"Bearer {expired_token}"}
    )
    assert expired.status_code == 401

    # Malformed token -> 401
    malformed = await client.get(
        "/v1/sync/delta", headers={"Authorization": "Bearer not.a.jwt"}
    )
    assert malformed.status_code == 401

    # Valid HS256 JWT -> 200 and scoped to sub UUID
    valid_token = create_hs256_jwt(user_id, secret, exp=int(time.time()) + 300)
    create_resp = await client.post(
        "/v1/queries",
        json={"title": "JWT Query", "query_text": "speculative decoding"},
        headers={"Authorization": f"Bearer {valid_token}"},
    )
    assert create_resp.status_code == 201

    delta_resp = await client.get(
        "/v1/sync/delta",
        headers={"Authorization": f"Bearer {valid_token}"},
    )
    assert delta_resp.status_code == 200
    parsed = SyncDeltaResponse.model_validate(delta_resp.json())
    assert len(parsed.feed_queries) == 1
    assert parsed.feed_queries[0].title == "JWT Query"


async def test_sync_delta_after_mutations_and_since_filter(
    client: AsyncClient,
) -> None:
    paper_id = UUID("11111111-1111-4111-8111-111111111101")

    # 1. Interactions batch with LWW: older 'unlike' should NOT override newer 'like'
    t_old = "2026-11-26T10:00:00Z"
    t_new = "2026-11-26T10:05:00Z"
    inter_resp = await client.post(
        "/v1/interactions/batch",
        json={
            "device_id": "ios-phone-1",
            "events": [
                {
                    "id": str(uuid4()),
                    "paper_id": str(paper_id),
                    "interaction_type": "like",
                    "client_ts": t_new,
                },
                {
                    "id": str(uuid4()),
                    "paper_id": str(paper_id),
                    "interaction_type": "unlike",
                    "client_ts": t_old,
                },
                {
                    "id": str(uuid4()),
                    "paper_id": str(paper_id),
                    "interaction_type": "bookmark",
                    "client_ts": t_new,
                },
            ],
        },
    )
    assert inter_resp.status_code == 200
    assert inter_resp.json()["accepted"] == 3

    # 2. Create collection & upsert item
    col_resp = await client.post(
        "/v1/collections",
        json={"name": "Sync Reading List", "description": "Cross-device"},
        headers={"X-Device-Id": "web-1"},
    )
    assert col_resp.status_code == 201
    col_id = col_resp.json()["id"]

    item_resp = await client.post(
        f"/v1/collections/{col_id}/items",
        json={"paper_id": str(paper_id), "note_markdown": "Great paper", "tags": ["llm"]},
        headers={"X-Device-Id": "web-1"},
    )
    assert item_resp.status_code == 200

    # Checkpoint timestamp before creating query
    checkpoint = datetime.now(timezone.utc)
    await asyncio.sleep(0.01)

    # 3. Create feed query after checkpoint
    query_resp = await client.post(
        "/v1/queries",
        json={"title": "Post-checkpoint Query", "query_text": "flash attention"},
        headers={"X-Device-Id": "android-1"},
    )
    assert query_resp.status_code == 201

    # Full delta (no since)
    full_delta_resp = await client.get("/v1/sync/delta", params={"device_id": "web-1"})
    assert full_delta_resp.status_code == 200
    full_delta = SyncDeltaResponse.model_validate(full_delta_resp.json())
    assert len(full_delta.collections) == 1
    assert full_delta.collections[0].name == "Sync Reading List"
    assert len(full_delta.collection_items) == 1
    assert full_delta.collection_items[0].note_markdown == "Great paper"
    assert len(full_delta.feed_queries) == 1
    assert full_delta.feed_queries[0].title == "Post-checkpoint Query"
    assert len(full_delta.paper_states) == 1
    assert full_delta.paper_states[0].paper_id == paper_id
    assert full_delta.paper_states[0].liked is True
    assert full_delta.paper_states[0].bookmarked is True

    # Incremental delta (since=checkpoint) -> only the query created after checkpoint
    inc_resp = await client.get(
        "/v1/sync/delta",
        params={"since": checkpoint.isoformat(), "device_id": "web-1"},
    )
    assert inc_resp.status_code == 200
    inc_delta = SyncDeltaResponse.model_validate(inc_resp.json())
    assert inc_delta.collections == []
    assert inc_delta.collection_items == []
    assert inc_delta.paper_states == []
    assert len(inc_delta.feed_queries) == 1
    assert inc_delta.feed_queries[0].title == "Post-checkpoint Query"

    # Future since -> everything empty
    future_ts = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()
    future_resp = await client.get("/v1/sync/delta", params={"since": future_ts})
    assert future_resp.status_code == 200
    future_delta = SyncDeltaResponse.model_validate(future_resp.json())
    assert future_delta.collections == []
    assert future_delta.collection_items == []
    assert future_delta.feed_queries == []
    assert future_delta.paper_states == []


async def test_sync_bus_pubsub_and_mutation_events(client: AsyncClient) -> None:
    bus = SyncBus()
    u1 = uuid4()
    u2 = uuid4()

    async with bus.subscription(u1) as q1, bus.subscription(u2) as q2:
        assert bus.subscriber_count(u1) == 1
        assert bus.subscriber_count() == 2

        await bus.publish(u1, source_device_id="dev-a")
        ev1 = await asyncio.wait_for(q1.get(), timeout=1.0)
        assert ev1["type"] == "delta_available"
        assert ev1["source_device_id"] == "dev-a"
        assert "server_ts" in ev1
        assert q2.empty()

    assert bus.subscriber_count() == 0

    # Verify API mutations publish to global sync_bus
    async with sync_bus.subscription(DEFAULT_DEV_USER_ID) as global_q:
        await client.post(
            "/v1/interactions/batch",
            json={
                "device_id": "mobile-9",
                "events": [
                    {
                        "id": str(uuid4()),
                        "paper_id": "11111111-1111-4111-8111-111111111101",
                        "interaction_type": "like",
                        "client_ts": "2026-11-26T12:00:00Z",
                    }
                ],
            },
        )
        ev_inter = await asyncio.wait_for(global_q.get(), timeout=1.0)
        assert ev_inter["type"] == "delta_available"
        assert ev_inter["source_device_id"] == "mobile-9"

        col_resp = await client.post(
            "/v1/collections",
            json={"name": "Bus Col"},
            headers={"X-Device-Id": "web-2"},
        )
        ev_col = await asyncio.wait_for(global_q.get(), timeout=1.0)
        assert ev_col["source_device_id"] == "web-2"

        col_id = col_resp.json()["id"]
        await client.post(
            f"/v1/collections/{col_id}/items",
            json={"paper_id": "11111111-1111-4111-8111-111111111101"},
            headers={"X-Device-Id": "web-2"},
        )
        ev_item = await asyncio.wait_for(global_q.get(), timeout=1.0)
        assert ev_item["source_device_id"] == "web-2"

        await client.post(
            "/v1/queries",
            json={"title": "Bus Query", "query_text": "kv cache"},
            headers={"X-Device-Id": "ios-3"},
        )
        ev_query = await asyncio.wait_for(global_q.get(), timeout=1.0)
        assert ev_query["source_device_id"] == "ios-3"


async def test_sync_sse_stream_delivers_events_and_keepalive(
    client: AsyncClient,
) -> None:
    async def _publish_soon() -> None:
        await asyncio.sleep(0.05)
        await sync_bus.publish(DEFAULT_DEV_USER_ID, source_device_id="sse-src")

    publisher = asyncio.create_task(_publish_soon())
    received_lines: list[str] = []

    async with client.stream(
        "GET",
        "/v1/sync/stream",
        params={"device_id": "web-sse", "keepalive_seconds": 0.08, "max_events": 2},
    ) as resp:
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        async for line in resp.aiter_lines():
            if line:
                received_lines.append(line)
            if any(l.startswith("data: ") for l in received_lines) and ": keepalive" in received_lines:
                break

    await publisher
    assert "event: delta_available" in received_lines
    assert ": keepalive" in received_lines
    data_line = next(l for l in received_lines if l.startswith("data: "))
    payload = json.loads(data_line.removeprefix("data: "))
    assert payload["type"] == "delta_available"
    assert payload["source_device_id"] == "sse-src"
    assert sync_bus.subscriber_count(DEFAULT_DEV_USER_ID) == 0
