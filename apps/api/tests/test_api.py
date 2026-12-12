from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

from httpx import ASGITransport, AsyncClient

from app.database import get_db
from app.main import app
from app.schemas import FeedResponse


async def test_health_ok(client: AsyncClient) -> None:
    resp = await client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


async def test_cors_allows_localhost_3000(client: AsyncClient) -> None:
    resp = await client.options(
        "/v1/feed",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == "http://localhost:3000"


async def test_feed_returns_mock_cards_in_standalone_mode(client: AsyncClient) -> None:
    resp = await client.get("/v1/feed")
    assert resp.status_code == 200

    parsed = FeedResponse.model_validate(resp.json())
    assert len(parsed.items) >= 3
    first = parsed.items[0]
    assert first.paper.title.startswith("FlashAttention-3")
    assert first.card.paper_id == first.paper.id
    assert first.card.verification_status == "verified"


async def test_feed_pagination(client: AsyncClient) -> None:
    page1 = await client.get("/v1/feed", params={"limit": 1})
    assert page1.status_code == 200
    data1 = FeedResponse.model_validate(page1.json())
    assert len(data1.items) == 1
    assert data1.next_cursor == "1"

    page2 = await client.get("/v1/feed", params={"limit": 1, "cursor": data1.next_cursor})
    assert page2.status_code == 200
    data2 = FeedResponse.model_validate(page2.json())
    assert len(data2.items) == 1
    assert data2.items[0].paper.id != data1.items[0].paper.id


async def test_interactions_batch_idempotency(client: AsyncClient) -> None:
    id1 = str(uuid4())
    id2 = str(uuid4())
    paper_id = "11111111-1111-4111-8111-111111111101"

    payload = {
        "device_id": "web-device-1",
        "events": [
            {
                "id": id1,
                "paper_id": paper_id,
                "interaction_type": "like",
                "client_ts": "2026-11-25T08:00:00Z",
            },
            {
                "id": id2,
                "paper_id": paper_id,
                "interaction_type": "dwell",
                "dwell_ms": 4200,
                "client_ts": "2026-11-25T08:00:05Z",
            },
        ],
    }

    first = await client.post("/v1/interactions/batch", json=payload)
    assert first.status_code == 200
    assert first.json() == {"accepted": 2, "duplicates": 0, "total": 2}

    # Replay exact same batch -> 0 accepted, 2 duplicates
    replay = await client.post("/v1/interactions/batch", json=payload)
    assert replay.status_code == 200
    assert replay.json() == {"accepted": 0, "duplicates": 2, "total": 2}

    # Partial overlap: id1 (duplicate) + id3 (new)
    id3 = str(uuid4())
    partial = {
        "device_id": "web-device-1",
        "events": [
            payload["events"][0],
            {
                "id": id3,
                "paper_id": paper_id,
                "interaction_type": "bookmark",
                "client_ts": "2026-11-25T08:01:00Z",
            },
        ],
    }
    third = await client.post("/v1/interactions/batch", json=partial)
    assert third.status_code == 200
    assert third.json() == {"accepted": 1, "duplicates": 1, "total": 2}


async def test_interactions_batch_dedupes_within_same_request(
    client: AsyncClient,
) -> None:
    dup_id = str(uuid4())
    paper_id = "11111111-1111-4111-8111-111111111101"
    payload = {
        "device_id": "ios-device-1",
        "events": [
            {
                "id": dup_id,
                "paper_id": paper_id,
                "interaction_type": "like",
                "client_ts": "2026-11-25T08:00:00Z",
            },
            {
                "id": dup_id,
                "paper_id": paper_id,
                "interaction_type": "like",
                "client_ts": "2026-11-25T08:00:00Z",
            },
        ],
    }

    resp = await client.post("/v1/interactions/batch", json=payload)
    assert resp.status_code == 200
    assert resp.json() == {"accepted": 1, "duplicates": 1, "total": 2}


async def test_interactions_batch_validates_payload(client: AsyncClient) -> None:
    resp = await client.post(
        "/v1/interactions/batch",
        json={"device_id": "web-1", "events": []},
    )
    assert resp.status_code == 422


async def test_interactions_batch_db_path_uses_on_conflict_do_nothing() -> None:
    event_id_1 = uuid4()
    event_id_2 = uuid4()
    paper_id_1 = uuid4()
    paper_id_2 = uuid4()

    # 1st execute: which paper ids exist (both do)
    known_scalars = MagicMock()
    known_scalars.all.return_value = [paper_id_1, paper_id_2]
    known_result = MagicMock()
    known_result.scalars.return_value = known_scalars

    scalars_mock = MagicMock()
    scalars_mock.all.return_value = [event_id_1]
    exec_result = MagicMock()
    exec_result.scalars.return_value = scalars_mock

    fake_db = AsyncMock()
    fake_db.execute.side_effect = [known_result, MagicMock(), exec_result]

    async def _override_db():
        yield fake_db

    app.dependency_overrides[get_db] = _override_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        resp = await ac.post(
            "/v1/interactions/batch",
            json={
                "device_id": "web-1",
                "events": [
                    {
                        "id": str(event_id_1),
                        "paper_id": str(paper_id_1),
                        "interaction_type": "like",
                        "client_ts": "2026-11-25T08:00:00Z",
                    },
                    {
                        "id": str(event_id_2),
                        "paper_id": str(paper_id_2),
                        "interaction_type": "skip",
                        "client_ts": "2026-11-25T08:00:02Z",
                    },
                ],
            },
        )

    assert resp.status_code == 200
    assert resp.json() == {"accepted": 1, "duplicates": 1, "total": 2}
    assert fake_db.execute.await_count == 3
    fake_db.commit.assert_awaited_once()


async def test_interactions_batch_db_path_drops_unknown_papers_instead_of_whole_batch() -> None:
    known_paper = uuid4()
    known_scalars = MagicMock()
    known_scalars.all.return_value = [known_paper]
    known_result = MagicMock()
    known_result.scalars.return_value = known_scalars

    event_ok = uuid4()
    inserted_scalars = MagicMock()
    inserted_scalars.all.return_value = [event_ok]
    inserted_result = MagicMock()
    inserted_result.scalars.return_value = inserted_scalars

    fake_db = AsyncMock()
    fake_db.execute.side_effect = [known_result, MagicMock(), inserted_result]

    async def _override_db():
        yield fake_db

    app.dependency_overrides[get_db] = _override_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        resp = await ac.post(
            "/v1/interactions/batch",
            json={
                "device_id": "web-1",
                "events": [
                    {
                        "id": str(event_ok),
                        "paper_id": str(known_paper),
                        "interaction_type": "like",
                        "client_ts": "2026-11-25T08:00:00Z",
                    },
                    {
                        "id": str(uuid4()),
                        "paper_id": str(uuid4()),  # not in the papers table
                        "interaction_type": "like",
                        "client_ts": "2026-11-25T08:00:01Z",
                    },
                ],
            },
        )

    assert resp.status_code == 200
    assert resp.json() == {"accepted": 1, "duplicates": 1, "total": 2}
    fake_db.rollback.assert_not_awaited()
