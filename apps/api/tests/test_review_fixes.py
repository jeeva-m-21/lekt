"""Regression tests for the code-review fixes (collection ownership, request size limits)."""

from datetime import datetime, timezone
from unittest.mock import AsyncMock
from uuid import uuid4

from httpx import ASGITransport, AsyncClient
from sqlalchemy.exc import OperationalError

from app.database import get_db
from app.main import app


async def test_collection_id_cannot_be_taken_over_by_another_user(client: AsyncClient) -> None:
    owner = {"X-User-Id": str(uuid4())}
    attacker = {"X-User-Id": str(uuid4())}
    col_id = str(uuid4())

    created = await client.post(
        "/v1/collections", json={"id": col_id, "name": "Mine"}, headers=owner
    )
    assert created.status_code == 201

    hijack = await client.post(
        "/v1/collections", json={"id": col_id, "name": "Pwned"}, headers=attacker
    )
    assert hijack.status_code == 409

    owner_view = (await client.get("/v1/collections", headers=owner)).json()
    assert [c["name"] for c in owner_view["collections"]] == ["Mine"]
    attacker_view = (await client.get("/v1/collections", headers=attacker)).json()
    assert attacker_view["collections"] == []


async def test_owner_can_still_rename_own_collection(client: AsyncClient) -> None:
    owner = {"X-User-Id": str(uuid4())}
    col_id = str(uuid4())
    await client.post("/v1/collections", json={"id": col_id, "name": "Draft"}, headers=owner)
    renamed = await client.post(
        "/v1/collections", json={"id": col_id, "name": "Final"}, headers=owner
    )
    assert renamed.status_code == 201
    assert renamed.json()["name"] == "Final"


async def test_create_collection_rejects_duplicate_name(client: AsyncClient) -> None:
    owner = {"X-User-Id": str(uuid4())}
    first = await client.post("/v1/collections", json={"name": "Speculative Decoding"}, headers=owner)
    assert first.status_code == 201

    dup = await client.post("/v1/collections", json={"name": "  speculative decoding  "}, headers=owner)
    assert dup.status_code == 409

    # Different user may still use the same name
    other = {"X-User-Id": str(uuid4())}
    other_col = await client.post("/v1/collections", json={"name": "Speculative Decoding"}, headers=other)
    assert other_col.status_code == 201


async def test_interaction_batch_is_bounded(client: AsyncClient) -> None:
    event = {
        "paper_id": str(uuid4()),
        "interaction_type": "like",
        "client_ts": datetime.now(timezone.utc).isoformat(),
    }
    events = [{**event, "id": str(uuid4())} for _ in range(1001)]
    resp = await client.post("/v1/interactions/batch", json={"device_id": "d", "events": events})
    assert resp.status_code == 422


async def test_collection_item_note_and_tags_are_bounded(client: AsyncClient) -> None:
    owner = {"X-User-Id": str(uuid4())}
    col = (await client.post("/v1/collections", json={"name": "Notes"}, headers=owner)).json()
    too_long = await client.post(
        f"/v1/collections/{col['id']}/items",
        json={"paper_id": str(uuid4()), "note_markdown": "x" * 20_001},
        headers=owner,
    )
    assert too_long.status_code == 422
    too_many_tags = await client.post(
        f"/v1/collections/{col['id']}/items",
        json={"paper_id": str(uuid4()), "tags": [f"t{i}" for i in range(51)]},
        headers=owner,
    )
    assert too_many_tags.status_code == 422


async def _client_with_broken_db() -> AsyncClient:
    broken = AsyncMock()
    broken.execute.side_effect = OperationalError("SELECT 1", {}, Exception("db down"))
    broken.scalar.side_effect = OperationalError("SELECT 1", {}, Exception("db down"))

    async def _override():
        yield broken

    app.dependency_overrides[get_db] = _override
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


async def test_failed_write_answers_503_instead_of_a_success_kept_in_memory() -> None:
    async with await _client_with_broken_db() as ac:
        resp = await ac.post("/v1/collections", json={"name": "Lost?"})
        assert resp.status_code == 503
        assert resp.headers["retry-after"]
        batch = await ac.post(
            "/v1/interactions/batch",
            json={
                "device_id": "d",
                "events": [{
                    "id": str(uuid4()),
                    "paper_id": str(uuid4()),
                    "interaction_type": "like",
                    "client_ts": datetime.now(timezone.utc).isoformat(),
                }],
            },
        )
        assert batch.status_code == 503  # the mobile outbox keeps the events and retries


async def test_feed_read_answers_503_not_mock_cards_when_db_is_down() -> None:
    async with await _client_with_broken_db() as ac:
        resp = await ac.get("/v1/streams/all/papers")
        assert resp.status_code == 503
        paper = await ac.get(f"/v1/papers/{uuid4()}")
        assert paper.status_code == 503


async def test_paper_and_audio_work_without_a_database(client: AsyncClient) -> None:
    feed = (await client.get("/v1/feed")).json()
    pid = feed["items"][0]["paper"]["id"]
    assert (await client.get(f"/v1/papers/{pid}")).status_code == 200
    assert (await client.get(f"/v1/papers/{uuid4()}")).status_code == 404
    assert (await client.get(f"/v1/audio/{uuid4()}.mp3")).status_code == 404


async def test_collections_and_items_can_be_deleted(client: AsyncClient) -> None:
    owner = {"X-User-Id": str(uuid4())}
    other = {"X-User-Id": str(uuid4())}
    col = (await client.post("/v1/collections", json={"name": "Read later"}, headers=owner)).json()
    paper = str(uuid4())
    await client.post(f"/v1/collections/{col['id']}/items", json={"paper_id": paper}, headers=owner)

    assert (await client.delete(f"/v1/collections/{col['id']}/items/{paper}", headers=other)).status_code == 404
    assert (await client.delete(f"/v1/collections/{col['id']}/items/{paper}", headers=owner)).status_code == 204
    listed = (await client.get("/v1/collections", headers=owner)).json()
    assert listed["collections"][0]["items"] == []
    assert listed["paper_collections"] == {}

    assert (await client.delete(f"/v1/collections/{col['id']}", headers=other)).status_code == 404
    assert (await client.delete(f"/v1/collections/{col['id']}", headers=owner)).status_code == 204
    assert (await client.get("/v1/collections", headers=owner)).json()["collections"] == []


async def test_sync_keeps_saved_and_queue_apart(client: AsyncClient) -> None:
    user = {"X-User-Id": str(uuid4())}
    paper = str(uuid4())
    now = datetime.now(timezone.utc).isoformat()
    await client.post(
        "/v1/interactions/batch",
        json={"device_id": "a", "events": [
            {"id": str(uuid4()), "paper_id": paper, "interaction_type": "save", "client_ts": now},
        ]},
        headers=user,
    )
    states = (await client.get("/v1/sync/delta", headers=user)).json()["paper_states"]
    assert len(states) == 1
    assert states[0]["saved"] is True
    assert states[0]["bookmarked"] is False  # a save is not a Queue item
