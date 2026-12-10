"""Semantic interest for the admission gate via the Fireworks reranker (qwen3-reranker-8b).

Category codes can't tell an LLM-serving paper from a crop-yield regression paper (both cs.LG);
the reranker scores each paper against what readers actually saved plus the app's scope."""
import json
from datetime import date

import httpx
import pytest

from app.services.arxiv_harvester import HarvestedPaper
from app.services.sources import admission
from app.services.sources.admission import InterestProfile, decide, interest_queries
from app.services.sources.openalex import OpenAlexSignal
from app.services.sources.reranker import rerank_scores


def _paper(aid: str, title: str, cats: list[str]) -> HarvestedPaper:
    return HarvestedPaper(arxiv_id=aid, title=title, abstract="", authors=[{"name": "X"}],
                          categories=cats, published_at=date.today(), source="arxiv")


def _reranker(scores_by_doc: dict[str, float], seen: list[dict]) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        seen.append(body)
        assert request.url.path == "/inference/v1/rerank"
        data = [
            {"index": i, "relevance_score": next((v for k, v in scores_by_doc.items() if k in d), 0.01)}
            for i, d in enumerate(body["documents"])
        ]
        return httpx.Response(200, json={"object": "list", "data": list(reversed(data))})  # any order

    return httpx.MockTransport(handler)


async def test_rerank_scores_keep_input_order_and_batch() -> None:
    seen: list[dict] = []
    docs = [f"doc {i}" for i in range(5)] + ["serving llms fast"]
    async with httpx.AsyncClient(transport=_reranker({"serving": 0.97}, seen)) as client:
        scores = await rerank_scores("fast LLM serving", docs, api_key="k", client=client, batch=4,
                                     base_url="https://api.fireworks.ai/inference/v1")
    assert scores is not None and len(scores) == 6
    assert scores[5] == pytest.approx(0.97) and scores[0] == pytest.approx(0.01)
    assert [len(b["documents"]) for b in seen] == [4, 2]
    assert seen[0]["model"] == "fireworks/qwen3-reranker-8b"


async def test_rerank_scores_fail_soft() -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500))) as client:
        assert await rerank_scores("q", ["d"], api_key="k", client=client,
                                   base_url="https://api.fireworks.ai/inference/v1") is None
    assert await rerank_scores("q", ["d"], api_key=None) is None


def test_interest_queries_come_from_reader_signal_only() -> None:
    profile = InterestProfile(category_weights={"cs.LG": 0.5}, focus_queries=["speculative decoding"],
                              liked_titles=["MiniMax Sparse Attention 2", "FlashAttention-3"])
    qs = interest_queries(profile)
    assert qs[0] == "speculative decoding"
    assert any("MiniMax Sparse Attention 2" in q and "FlashAttention-3" in q for q in qs)
    # no generic scope queries: in the dry run "Research paper on machine learning" scored core
    # LLM/vision papers 0.01-0.08 — the reranker is not a topic classifier
    assert len(qs) == 2
    assert interest_queries(InterestProfile(category_weights={"cs.LG": 0.5})) == []


def test_weak_semantic_scores_never_create_or_remove_interest() -> None:
    profile = InterestProfile(category_weights={"cs.LG": 0.5})
    famous_off_topic = _paper("o", "Galaxy cluster lensing", ["astro-ph.CO"])
    in_scope = _paper("i", "Crop yield regression", ["cs.LG"])
    signals = {"o": OpenAlexSignal(max_author_h=80, cited_by_count=40), "i": OpenAlexSignal(max_author_h=30)}
    by_id = {d.arxiv_id: d for d in decide([famous_off_topic, in_scope], signals, profile, 0.45,
                                           semantic={"o": 0.3, "i": 0.01})}
    assert by_id["o"].outcome == "reject"
    assert by_id["i"].interest == pytest.approx(0.5)


def test_semantic_score_refines_category_interest() -> None:
    profile = InterestProfile(category_weights={"cs.LG": 0.5})
    on_topic = _paper("a", "Serving LLMs 3x cheaper", ["cs.LG"])
    off_topic = _paper("b", "Crop yield regression", ["cs.LG"])
    other_cat = _paper("c", "Speculative decoding for robots", ["cs.RO"])
    signals = {k: OpenAlexSignal(max_author_h=30) for k in "abc"}
    semantic = {"a": 0.95, "b": 0.02, "c": 0.9}
    by_id = {d.arxiv_id: d for d in decide([on_topic, off_topic, other_cat], signals, profile, 0.45, semantic=semantic)}
    assert by_id["a"].interest > by_id["b"].interest == pytest.approx(0.5)  # boost, never demote
    assert by_id["a"].outcome == "admit"
    assert by_id["c"].outcome == "admit"  # outside the category scope, but exactly what readers want
    assert "semantic" in by_id["c"].reason
    # without the reranker the gate behaves exactly as before
    plain = {d.arxiv_id: d for d in decide([off_topic], signals, profile, 0.45)}
    assert plain["b"].interest == pytest.approx(0.5)


async def test_admit_records_calls_reranker_when_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_signals(ids, client=None, api_key=None):
        return {i: OpenAlexSignal(max_author_h=30) for i in ids}

    async def fake_rerank(query, docs, **kw):
        return [0.9 if "robot" in d.lower() else 0.01 for d in docs]

    monkeypatch.setattr(admission, "fetch_openalex_signals", fake_signals)
    monkeypatch.setattr(admission, "rerank_scores", fake_rerank)
    profile = InterestProfile(category_weights={"cs.LG": 0.5}, focus_queries=["robot learning"])
    result = await admission.admit_records(
        [_paper("r", "Robot learning at scale", ["cs.RO"]), _paper("x", "Something else", ["astro-ph.HE"])],
        profile, threshold=0.45, reranker_api_key="k",
    )
    assert {d.arxiv_id: d.outcome for d in result.decisions} == {"r": "admit", "x": "reject"}


async def test_reranker_only_sees_last_10_days_and_is_capped(monkeypatch: pytest.MonkeyPatch) -> None:
    """Budget guard ($1-3/month): only papers published in the last 10 days are reranked, at most
    RERANK_MAX_DOCS of them against at most RERANK_MAX_QUERIES queries. Older papers get no semantic score."""
    calls: list[tuple[str, list[str]]] = []

    async def fake_rerank(query, docs, **kw):
        calls.append((query, list(docs)))
        return [0.9] * len(docs)

    monkeypatch.setattr(admission, "rerank_scores", fake_rerank)
    today = date(2026, 12, 11)
    fresh = [
        HarvestedPaper(arxiv_id=f"f{i}", title=f"Fresh {i}", abstract="", authors=[], categories=["cs.LG"],
                       published_at=date(2026, 12, 5), source="arxiv", upvotes=i)
        for i in range(admission.RERANK_MAX_DOCS + 20)
    ]
    old = HarvestedPaper(arxiv_id="old", title="Old", abstract="", authors=[], categories=["cs.LG"],
                         published_at=date(2026, 11, 20), source="arxiv", upvotes=999)
    edge = HarvestedPaper(arxiv_id="edge", title="Edge", abstract="", authors=[], categories=["cs.LG"],
                          published_at=date(2026, 12, 1), source="arxiv", upvotes=999)
    profile = InterestProfile(category_weights={"cs.LG": 0.5},
                              focus_queries=["q1", "q2", "q3", "q4", "q5"], liked_titles=["T"])

    scores = await admission.semantic_interest([old, edge, *fresh], profile, api_key="k", today=today)

    assert len(calls) == admission.RERANK_MAX_QUERIES == 3
    assert all(len(docs) == admission.RERANK_MAX_DOCS for _, docs in calls)
    assert scores is not None and "old" not in scores
    assert "edge" in scores  # exactly 10 days old still counts
    # the most-upvoted fresh papers win the capped slots
    assert f"f{admission.RERANK_MAX_DOCS + 19}" in scores and "f0" not in scores


async def test_reranker_skipped_when_nothing_is_recent(monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_rerank(query, docs, **kw):
        raise AssertionError("no paid call expected")

    monkeypatch.setattr(admission, "rerank_scores", fake_rerank)
    profile = InterestProfile(category_weights={"cs.LG": 0.5}, focus_queries=["q"])
    old = HarvestedPaper(arxiv_id="o", title="Old", abstract="", authors=[], categories=["cs.LG"],
                         published_at=date(2026, 11, 1), source="arxiv")
    assert await admission.semantic_interest([old], profile, api_key="k", today=date(2026, 12, 11)) is None
