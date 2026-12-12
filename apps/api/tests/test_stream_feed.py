"""Tests for stream feed filtering/sorting/paging, /v1/streams/{id}/papers, and /v1/queries CRUD."""
from __future__ import annotations

from uuid import uuid4

import pytest
from httpx import AsyncClient

from app.schemas import FeedItem, FeedResponse, StreamFeedResponse
from app.services.mock_feed import load_mock_feed
from app.services.stream_feed import (
    filter_stream_items,
    paginate_stream_items,
    parse_sources_param,
    sort_stream_items,
)


def _fixture_items() -> list[FeedItem]:
    """Clone mock_cards.json items with distinct sources, upvotes, citations, and dates."""
    base = load_mock_feed().items
    configs = [
        {"sources": ["arxiv", "huggingface"], "upvotes": 42, "citation_count": 120, "published_at": "2026-12-01"},
        {"sources": ["hackernews"], "upvotes": 185, "citation_count": 15, "published_at": "2026-12-05"},
        {"sources": ["arxiv"], "upvotes": 3, "citation_count": 480, "published_at": "2026-11-20"},
        {"sources": ["huggingface"], "upvotes": 90, "citation_count": 60, "published_at": "2026-12-03"},
    ]
    out: list[FeedItem] = []
    for idx, item in enumerate(base[:4]):
        cfg = configs[idx % len(configs)]
        paper = item.paper.model_copy(update=cfg)
        out.append(item.model_copy(update={"paper": paper}))
    return out


def test_parse_sources_param_normalizes_and_filters() -> None:
    assert parse_sources_param(None) == []
    assert parse_sources_param("") == []
    assert parse_sources_param("huggingface, arxiv , unknown, HACKERNEWS") == [
        "huggingface",
        "arxiv",
        "hackernews",
    ]


def test_filter_stream_items_by_sources_and_query() -> None:
    items = _fixture_items()
    hf = filter_stream_items(items, sources=["huggingface"])
    assert len(hf) == 2
    assert all("huggingface" in i.paper.sources for i in hf)

    hf_or_hn = filter_stream_items(items, sources=["huggingface", "hackernews"])
    assert len(hf_or_hn) == 3

    matched = filter_stream_items(items, sources=[], q="medusa")
    assert matched
    assert all("medusa" in i.paper.title.lower() or "medusa" in i.card.hook.text.lower() for i in matched)


def test_sort_stream_items_modes() -> None:
    items = _fixture_items()
    newest = sort_stream_items(items, sort="newest")
    assert [i.paper.published_at for i in newest] == [
        "2026-12-05",
        "2026-12-03",
        "2026-12-01",
        "2026-11-20",
    ]

    trending = sort_stream_items(items, sort="trending")
    assert [i.paper.upvotes for i in trending] == [185, 90, 42, 3]

    cited = sort_stream_items(items, sort="cited")
    assert [i.paper.citation_count for i in cited] == [480, 120, 60, 15]


def test_paginate_stream_items_preserves_total() -> None:
    items = _fixture_items()
    p1, c1, t1 = paginate_stream_items(items, cursor=None, limit=2)
    assert len(p1) == 2
    assert c1 == "2"
    assert t1 == 4

    p2, c2, t2 = paginate_stream_items(items, cursor=c1, limit=2)
    assert len(p2) == 2
    assert c2 is None
    assert t2 == 4
    assert {i.paper.id for i in p1}.isdisjoint({i.paper.id for i in p2})


async def test_stream_endpoint_all_sources_sort_and_pagination(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    items = _fixture_items()
    monkeypatch.setattr(
        "app.routers.feed.load_mock_feed",
        lambda path=None: FeedResponse(items=items, next_cursor=None),
    )

    resp = await client.get("/v1/streams/all/papers", params={"sort": "trending", "limit": 2})
    assert resp.status_code == 200
    body = StreamFeedResponse.model_validate(resp.json())
    assert body.total == 4
    assert len(body.items) == 2
    assert body.next_cursor == "2"
    assert [i.paper.upvotes for i in body.items] == [185, 90]

    page2 = await client.get(
        "/v1/streams/all/papers",
        params={"sort": "trending", "limit": 2, "cursor": body.next_cursor},
    )
    body2 = StreamFeedResponse.model_validate(page2.json())
    assert body2.total == 4
    assert [i.paper.upvotes for i in body2.items] == [42, 3]
    assert body2.next_cursor is None

    hf_resp = await client.get(
        "/v1/streams/all/papers", params={"sources": "huggingface", "sort": "newest"}
    )
    hf_body = StreamFeedResponse.model_validate(hf_resp.json())
    assert hf_body.total == 2
    assert [i.paper.published_at for i in hf_body.items] == ["2026-12-03", "2026-12-01"]


async def test_stream_endpoint_custom_stream_and_crud(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    items = _fixture_items()
    monkeypatch.setattr(
        "app.routers.feed.load_mock_feed",
        lambda path=None: FeedResponse(items=items, next_cursor=None),
    )

    created = await client.post(
        "/v1/queries",
        json={
            "title": "Fast Attention",
            "query_text": "FlashAttention IO-aware CUDA kernel",
        },
    )
    assert created.status_code == 201
    stream_id = created.json()["id"]

    stream_resp = await client.get(f"/v1/streams/{stream_id}/papers")
    assert stream_resp.status_code == 200
    stream_body = StreamFeedResponse.model_validate(stream_resp.json())
    assert stream_body.total == 4
    assert "Fast Attention" in stream_body.items[0].ranking_meta.reason

    # Other user cannot read, update, or delete this stream
    other_headers = {"X-User-Id": str(uuid4())}
    assert (await client.get(f"/v1/streams/{stream_id}/papers", headers=other_headers)).status_code == 404
    assert (
        await client.patch(
            f"/v1/queries/{stream_id}",
            json={"title": "Hijacked"},
            headers=other_headers,
        )
    ).status_code == 404
    assert (await client.delete(f"/v1/queries/{stream_id}", headers=other_headers)).status_code == 404

    # Owner can update
    patched = await client.patch(
        f"/v1/queries/{stream_id}",
        json={"title": "Speculative Decoding", "query_text": "Medusa parallel decoding heads"},
    )
    assert patched.status_code == 200
    assert patched.json()["title"] == "Speculative Decoding"
    assert patched.json()["query_text"] == "Medusa parallel decoding heads"

    # Owner can delete -> removed from list & 404 on stream fetch
    deleted = await client.delete(f"/v1/queries/{stream_id}")
    assert deleted.status_code == 204
    assert all(q["id"] != stream_id for q in (await client.get("/v1/queries")).json())
    assert (await client.get(f"/v1/streams/{stream_id}/papers")).status_code == 404


async def test_stream_endpoint_missing_stream_returns_404(client: AsyncClient) -> None:
    assert (await client.get(f"/v1/streams/{uuid4()}/papers")).status_code == 404
    assert (await client.get("/v1/streams/not-a-uuid/papers")).status_code == 404


def test_hot_score_puts_fresh_papers_first() -> None:
    """Owner: "I'm seeing only old ones". Relevance for All Papers was upvotes-first with recency
    worth 0.01/day, so 5-day-old trending papers buried yesterday's and 2021 fixtures stayed visible."""
    from app.services.stream_feed import hot_score

    yesterday_40 = hot_score(upvotes=40, citations=0, age_days=1)
    five_days_190 = hot_score(upvotes=190, citations=0, age_days=5)
    assert yesterday_40 > five_days_190
    old_classic = hot_score(upvotes=0, citations=500, age_days=1800)
    assert hot_score(upvotes=5, citations=0, age_days=3) > old_classic
    # same day: community signal still decides
    assert hot_score(upvotes=50, citations=0, age_days=2) > hot_score(upvotes=2, citations=0, age_days=2)


def test_hot_score_ranks_abstract_only_cards_behind_full_cards() -> None:
    """Feed review 2026-12-12: all 16 failed (summary) cards from 2-4 Dec sat in the first 50."""
    from app.services.stream_feed import hot_score

    full_week_old = hot_score(upvotes=0, citations=0, age_days=7, status="verified")
    summary_today = hot_score(upvotes=0, citations=0, age_days=0, status="summary")
    assert full_week_old > summary_today
    # a repair costs about a day, no more
    assert hot_score(upvotes=0, citations=0, age_days=0, status="repaired") > hot_score(
        upvotes=0, citations=0, age_days=2, status="verified"
    )
