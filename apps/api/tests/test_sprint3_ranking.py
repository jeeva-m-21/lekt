import math
from uuid import UUID, uuid4

import httpx
import pytest

from app.routers.interactions import DEFAULT_DEV_USER_ID
from app.schemas import FeedQueryOut, FeedResponse
from app.services.enrichment import (
    compute_fallback_embedding,
    fetch_openalex_works,
    fetch_s2_batch,
)
from app.services.ranking import (
    apply_mmr_and_exploration,
    cosine_similarity,
    reciprocal_rank_fusion,
    score_paper,
)
from app.services.taste_updater import (
    compute_interaction_weight,
    get_memory_query_taste,
    get_memory_user_taste,
    update_taste_vector,
)


async def test_openalex_and_s2_enrichment_parsing() -> None:
    def _openalex_handler(request: httpx.Request) -> httpx.Response:
        assert "api.openalex.org/works" in str(request.url)
        assert request.url.params.get("mailto") == "team@lekt.ai"
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "id": "https://openalex.org/W12345",
                        "doi": "https://doi.org/10.1234/flash3",
                        "title": "FlashAttention-3",
                        "publication_date": "2024-07-11",
                        "cited_by_count": 312,
                        "open_access": {"oa_url": "https://arxiv.org/pdf/2407.08608"},
                        "concepts": [{"display_name": "Deep learning", "score": 0.91}],
                    }
                ]
            },
        )

    def _s2_handler(request: httpx.Request) -> httpx.Response:
        assert "api.semanticscholar.org/graph/v1/paper/batch" in str(request.url)
        assert request.headers.get("x-api-key") == "test-key"
        fields = request.url.params.get("fields", "")
        for expected in (
            "citationCount",
            "influentialCitationCount",
            "embedding.specter_v2",
            "openAccessPdf",
        ):
            assert expected in fields
        return httpx.Response(
            200,
            json=[
                {
                    "paperId": "s2-abc",
                    "externalIds": {"ArXiv": "2407.08608"},
                    "title": "FlashAttention-3",
                    "citationCount": 315,
                    "influentialCitationCount": 49,
                    "embedding": {"model": "specter_v2", "vector": [0.1, 0.2, 0.3]},
                    "openAccessPdf": {"url": "https://arxiv.org/pdf/2407.08608"},
                },
                None,
            ],
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(_openalex_handler)) as oa_client:
        oa_works = await fetch_openalex_works(
            ["10.1234/flash3"], mailto="team@lekt.ai", client=oa_client
        )
    assert len(oa_works) == 1
    assert oa_works[0]["openalex_id"] == "https://openalex.org/W12345"
    assert oa_works[0]["cited_by_count"] == 312
    assert oa_works[0]["oa_pdf_url"] == "https://arxiv.org/pdf/2407.08608"

    async with httpx.AsyncClient(transport=httpx.MockTransport(_s2_handler)) as s2_client:
        s2_papers = await fetch_s2_batch(
            ["arXiv:2407.08608", "missing-id"], api_key="test-key", client=s2_client
        )
    assert len(s2_papers) == 1
    assert s2_papers[0]["s2_paper_id"] == "s2-abc"
    assert s2_papers[0]["citation_count"] == 315
    assert s2_papers[0]["influential_citation_count"] == 49
    assert s2_papers[0]["embedding"] == [0.1, 0.2, 0.3]


def test_fallback_embedding_is_deterministic_unit_vector() -> None:
    v1 = compute_fallback_embedding("FlashAttention-3 Hopper CUDA kernel")
    v2 = compute_fallback_embedding("FlashAttention-3 Hopper CUDA kernel")
    v3 = compute_fallback_embedding("State space duality Mamba-2")

    assert len(v1) == 768
    assert v1 == v2
    norm = math.sqrt(sum(x * x for x in v1))
    assert norm == pytest.approx(1.0, rel=1e-6)
    assert cosine_similarity(v1, v2) == pytest.approx(1.0, rel=1e-6)
    assert cosine_similarity(v1, v3) < 0.8


def test_rrf_and_score_paper_trending_vs_deep() -> None:
    rrf = reciprocal_rank_fusion(
        lexical_ids=["p1", "p2", "p3"],
        vector_ids=["p2", "p1", "p4"],
        k=60,
    )
    assert list(rrf.keys())[:2] == ["p1", "p2"] or list(rrf.keys())[:2] == ["p2", "p1"]
    assert rrf["p1"] == pytest.approx(1.0 / 61 + 1.0 / 62)
    assert rrf["p3"] == pytest.approx(1.0 / 63)

    # Recent paper vs older high-citation seminal paper
    recent_trending = score_paper(0.8, 0.8, citation_count=10, influential_count=2, age_days=2, mode="trending")
    old_trending = score_paper(0.8, 0.8, citation_count=900, influential_count=140, age_days=120, mode="trending")
    assert recent_trending > old_trending

    recent_deep = score_paper(0.8, 0.8, citation_count=10, influential_count=2, age_days=2, mode="deep")
    old_deep = score_paper(0.8, 0.8, citation_count=900, influential_count=140, age_days=120, mode="deep")
    assert old_deep > recent_deep


def test_mmr_diversity_and_exploration_slots() -> None:
    emb_cluster_a = [1.0, 0.0, 0.0, 0.0]
    emb_cluster_a_dup = [0.99, 0.14, 0.0, 0.0]
    emb_cluster_b = [0.0, 1.0, 0.0, 0.0]
    emb_cluster_c = [0.0, 0.0, 1.0, 0.0]
    emb_cluster_d = [0.0, 0.0, 0.0, 1.0]
    emb_cluster_e = [0.0, 0.0, 0.7, 0.7]

    items = [
        {"id": "a1", "score": 0.95, "embedding": emb_cluster_a},
        {"id": "a2", "score": 0.94, "embedding": emb_cluster_a_dup},
        {"id": "b1", "score": 0.88, "embedding": emb_cluster_b},
        {"id": "c1", "score": 0.75, "embedding": emb_cluster_c},
        {"id": "d1", "score": 0.70, "embedding": emb_cluster_d},
        {"id": "e1", "score": 0.65, "embedding": emb_cluster_e},
        {"id": "f1", "score": 0.60, "embedding": emb_cluster_e},
    ]

    result = apply_mmr_and_exploration(items, lambda_mmr=0.80, exploration_rate=0.15)
    assert len(result) == len(items)
    # Top item is a1, second item should NOT be near-duplicate a2
    assert result[0]["id"] == "a1"
    assert result[1]["id"] != "a2"
    # At least one exploration slot injected (~15% of 7 -> 1)
    exploration_items = [r for r in result if r["is_exploration"]]
    assert len(exploration_items) == 1
    assert result[0]["is_exploration"] is False


def test_update_taste_vector_weights_and_direction() -> None:
    assert compute_interaction_weight("save") == pytest.approx(1.0)
    assert compute_interaction_weight("bookmark") == pytest.approx(0.80)
    assert compute_interaction_weight("like") == pytest.approx(0.60)
    assert compute_interaction_weight("expand") == pytest.approx(0.35)
    assert compute_interaction_weight("skip") == pytest.approx(-0.30)
    assert compute_interaction_weight("dwell", dwell_ms=3999) == pytest.approx(0.0)
    assert compute_interaction_weight("dwell", dwell_ms=4000) == pytest.approx(0.0)
    assert compute_interaction_weight("dwell", dwell_ms=17000) == pytest.approx(0.125)
    assert compute_interaction_weight("dwell", dwell_ms=40000) == pytest.approx(0.25)

    taste = [1.0, 0.0, 0.0]
    paper = [0.0, 1.0, 0.0]

    liked = update_taste_vector(taste, paper, "like", eta=0.08)
    assert liked is not None
    assert math.sqrt(sum(x * x for x in liked)) == pytest.approx(1.0)
    assert liked[1] > 0.0

    skipped = update_taste_vector(taste, paper, "skip", eta=0.08)
    assert skipped is not None
    assert skipped[1] < 0.0


async def test_queries_api_feed_ranking_and_taste_loop(client: httpx.AsyncClient) -> None:
    # Create a query focused on Mixture-of-Experts / DeepSeek in cs.CL
    create_resp = await client.post(
        "/v1/queries",
        json={
            "title": "MoE Language Models",
            "query_text": "DeepSeek Mixture-of-Experts language model",
            "filters": {"categories": ["cs.CL"], "oa_only": True},
        },
    )
    assert create_resp.status_code == 201
    created = FeedQueryOut.model_validate(create_resp.json())
    assert created.title == "MoE Language Models"

    list_resp = await client.get("/v1/queries")
    assert list_resp.status_code == 200
    queries = [FeedQueryOut.model_validate(q) for q in list_resp.json()]
    assert len(queries) == 1
    assert queries[0].id == created.id

    # Feed filtered and ranked for this query in trending vs deep mode
    feed_trending = await client.get(
        "/v1/feed", params={"query_id": str(created.id), "mode": "trending"}
    )
    assert feed_trending.status_code == 200
    parsed_trending = FeedResponse.model_validate(feed_trending.json())
    assert len(parsed_trending.items) >= 1
    for item in parsed_trending.items:
        assert "cs.CL" in item.paper.categories
        assert "MoE Language Models" in item.ranking_meta.reason

    feed_deep = await client.get(
        "/v1/feed", params={"query_id": str(created.id), "mode": "deep"}
    )
    assert feed_deep.status_code == 200
    parsed_deep = FeedResponse.model_validate(feed_deep.json())
    assert len(parsed_deep.items) >= 1
    assert "deep" in parsed_deep.items[0].ranking_meta.reason

    # Behavioral taste loop via POST /v1/interactions/batch
    flash_id = UUID("11111111-1111-4111-8111-111111111101")
    batch_resp = await client.post(
        "/v1/interactions/batch",
        json={
            "device_id": "test-device",
            "events": [
                {
                    "id": str(uuid4()),
                    "paper_id": str(flash_id),
                    "feed_query_id": str(created.id),
                    "interaction_type": "save",
                    "client_ts": "2026-11-27T04:00:00Z",
                }
            ],
        },
    )
    assert batch_resp.status_code == 200
    assert batch_resp.json()["accepted"] == 1
    assert get_memory_user_taste(DEFAULT_DEV_USER_ID) is not None
    assert get_memory_query_taste(created.id) is not None
