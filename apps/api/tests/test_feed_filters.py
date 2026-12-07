"""/v1/feed server-side category filter and search (mobile paginates, so filtering must be server-side)."""
from httpx import AsyncClient

from app.schemas import FeedResponse


async def test_feed_filters_by_categories(client: AsyncClient) -> None:
    resp = await client.get("/v1/feed", params={"categories": "cs.CL"})
    assert resp.status_code == 200
    items = FeedResponse.model_validate(resp.json()).items
    assert items, "expected cs.CL fixture papers"
    assert all("cs.CL" in i.paper.categories for i in items)


async def test_feed_categories_accepts_several(client: AsyncClient) -> None:
    resp = await client.get("/v1/feed", params={"categories": "cs.AR,cs.CL"})
    items = FeedResponse.model_validate(resp.json()).items
    assert items
    assert all({"cs.AR", "cs.CL"} & set(i.paper.categories) for i in items)


async def test_feed_search_matches_title_terms(client: AsyncClient) -> None:
    resp = await client.get("/v1/feed", params={"q": "medusa decoding"})
    items = FeedResponse.model_validate(resp.json()).items
    assert items[0].paper.title.startswith("Medusa")


async def test_feed_search_no_match_is_empty(client: AsyncClient) -> None:
    resp = await client.get("/v1/feed", params={"q": "zzzunmatchedterm"})
    assert FeedResponse.model_validate(resp.json()).items == []
