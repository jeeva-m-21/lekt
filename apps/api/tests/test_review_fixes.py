"""Regression tests for the code-review fixes (collection ownership, request size limits)."""

from datetime import datetime, timezone
from uuid import uuid4

from httpx import AsyncClient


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
