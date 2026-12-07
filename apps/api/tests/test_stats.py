"""/v1/stats: real per-category paper counts for the web sidebar (was always 0)."""
from httpx import AsyncClient

from app.services.mock_feed import load_mock_feed


async def test_stats_counts_papers_per_category(client: AsyncClient) -> None:
    resp = await client.get("/v1/stats")
    assert resp.status_code == 200
    body = resp.json()

    papers = [i.paper for i in load_mock_feed().items]
    assert body["total_papers"] == len(papers) > 0
    expected_cl = sum(1 for p in papers if "cs.CL" in p.categories)
    assert body["categories"]["cs.CL"] == expected_cl > 0
    assert all(isinstance(v, int) and v > 0 for v in body["categories"].values())
