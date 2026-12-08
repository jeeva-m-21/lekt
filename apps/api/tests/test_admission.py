"""Admission gate: a harvested paper is stored only if it is significant AND matches reader interest.

significance  — community signal (HF upvotes / HN points), OpenAlex author track record (max h-index)
                and citations; papers OpenAlex hasn't indexed yet get a modest prior.
interest      — category affinity learned from interactions (saves/likes/expands) on top of the app's
                configured scope, plus matches against users' focus queries.
"""
from datetime import date

import httpx
import pytest

from app.services.arxiv_harvester import HarvestedPaper
from app.services.sources.admission import (
    InterestProfile,
    build_interest_profile,
    decide,
    interest_score,
    significance_score,
)
from app.services.sources.openalex import (
    OpenAlexSignal,
    fetch_openalex_signals,
    parse_openalex_authors,
    parse_openalex_works,
)
from app.services.sources.selection import select_for_cards


def _paper(aid: str, cats: list[str], title: str = "A paper", abstract: str = "", upvotes: int = 0) -> HarvestedPaper:
    return HarvestedPaper(
        arxiv_id=aid,
        title=title,
        abstract=abstract,
        authors=[{"name": "X"}],
        categories=cats,
        published_at=date(2026, 12, 1),
        source="arxiv",
        upvotes=upvotes,
    )


WORKS = {
    "results": [
        {
            "doi": "https://doi.org/10.48550/arxiv.2612.00568",
            "cited_by_count": 3,
            "fwci": None,
            "primary_topic": {"display_name": "Neural Networks", "field": {"display_name": "Computer Science"}},
            "authorships": [
                {"author": {"id": "https://openalex.org/A1"}},
                {"author": {"id": "https://openalex.org/A2"}},
                {"author": {"id": None}},
            ],
        },
        # Published papers are merged under the venue DOI; the arXiv copy is one of its locations.
        {
            "doi": "https://doi.org/10.1109/cvpr52729.2023.01704",
            "cited_by_count": 425,
            "authorships": [{"author": {"id": "https://openalex.org/A2"}}],
            "locations": [
                {"landing_page_url": "https://doi.org/10.1109/cvpr52729.2023.01704"},
                {"landing_page_url": "http://arxiv.org/abs/2202.00667", "pdf_url": "https://arxiv.org/pdf/2202.00667"},
            ],
        },
        # A work we did not ask for (no matching arXiv location) is ignored.
        {"doi": "https://doi.org/10.1/unrelated", "cited_by_count": 9, "locations": [], "authorships": []},
    ]
}
AUTHORS = {
    "results": [
        {"id": "https://openalex.org/A1", "summary_stats": {"h_index": 3}},
        {"id": "https://openalex.org/A2", "summary_stats": {"h_index": 41}},
    ]
}


# --- OpenAlex -------------------------------------------------------------------------------------

def test_parse_works_matches_arxiv_doi_or_arxiv_location() -> None:
    works = parse_openalex_works(WORKS, wanted={"2612.00568", "2202.00667", "2510.01234"})
    assert set(works) == {"2612.00568", "2202.00667"}
    assert works["2202.00667"]["cited_by_count"] == 425
    w = works["2612.00568"]
    assert w["cited_by_count"] == 3
    assert w["author_ids"] == ["A1", "A2"]
    assert w["topic"] == "Neural Networks" and w["field"] == "Computer Science"


def test_parse_authors_reads_h_index() -> None:
    assert parse_openalex_authors(AUTHORS) == {"A1": 3, "A2": 41}


async def test_fetch_signals_joins_works_and_authors() -> None:
    seen: list[httpx.URL] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url)
        if request.url.path == "/works":
            return httpx.Response(200, json=WORKS)
        if request.url.path == "/authors":
            return httpx.Response(200, json=AUTHORS)
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        signals = await fetch_openalex_signals(["2612.00568", "2612.99999"], client=client, api_key="k")

    assert signals["2612.00568"] == OpenAlexSignal(
        cited_by_count=3, max_author_h=41, topic="Neural Networks", field="Computer Science"
    )
    assert "2612.99999" not in signals  # not indexed yet
    works_q = str(seen[0])
    assert "10.48550%2Farxiv.2612.00568" in works_q or "10.48550/arxiv.2612.00568" in works_q
    assert all(u.params.get("api_key") == "k" for u in seen)


async def test_fetch_signals_survives_outage() -> None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(429))) as client:
        assert await fetch_openalex_signals(["2612.00568"], client=client) == {}


# --- interest -------------------------------------------------------------------------------------

def test_profile_scope_baseline_and_learned_affinity() -> None:
    profile = build_interest_profile(
        scope=["cs.LG", "cs.CL"],
        events=[(["cs.CL", "cs.AI"], 1.0), (["cs.CL"], 0.6), (["cs.RO"], -0.3)],
        focus_queries=["speculative decoding"],
    )
    assert profile.category_weights["cs.CL"] == 1.0  # most-engaged category
    assert profile.category_weights["cs.LG"] == pytest.approx(0.5)  # in scope, no engagement yet
    assert 0 < profile.category_weights["cs.AI"] < 1.0  # learned from a save
    assert "cs.RO" not in profile.category_weights  # negative signal never creates interest


def test_interest_score_uses_category_and_focus_queries() -> None:
    profile = InterestProfile(category_weights={"cs.LG": 0.5}, focus_terms=[["speculative", "decoding"]])
    assert interest_score(_paper("1", ["cs.LG"]), profile) == pytest.approx(0.5)
    assert interest_score(_paper("2", ["astro-ph.HE"]), profile) == 0.0
    hit = _paper("3", ["math.OC"], title="Faster Speculative Decoding with Draft Trees")
    assert interest_score(hit, profile) == 1.0  # every focus term present


# --- significance ---------------------------------------------------------------------------------

def test_significance_rewards_authors_citations_and_community() -> None:
    weak = significance_score(_paper("1", ["cs.LG"]), OpenAlexSignal(max_author_h=1))
    strong = significance_score(_paper("2", ["cs.LG"]), OpenAlexSignal(max_author_h=45, cited_by_count=20))
    trending = significance_score(_paper("3", ["cs.LG"], upvotes=150), None)
    unindexed = significance_score(_paper("4", ["cs.LG"]), None)
    assert weak < unindexed < strong
    assert trending > 0.9


# --- decision -------------------------------------------------------------------------------------

def test_decide_admits_significant_interesting_papers_only() -> None:
    profile = InterestProfile(category_weights={"cs.LG": 0.5, "cs.CL": 1.0})
    records = [
        _paper("strong", ["cs.LG"]),
        _paper("weak", ["cs.LG"]),
        _paper("weak_but_loved", ["cs.CL"]),
        _paper("offscope", ["astro-ph.HE"]),
        _paper("viral_offscope", ["q-bio.NC"], upvotes=300),
        _paper("trending_in_scope", ["cs.LG"], upvotes=25),
        _paper("unindexed", ["cs.CL"]),
        _paper("unindexed_offscope", ["astro-ph.HE"]),
    ]
    signals = {
        "strong": OpenAlexSignal(max_author_h=30),
        "weak": OpenAlexSignal(max_author_h=1),
        "weak_but_loved": OpenAlexSignal(max_author_h=1),
        "offscope": OpenAlexSignal(max_author_h=60, cited_by_count=50),
    }
    by_id = {d.arxiv_id: d for d in decide(records, signals, profile, threshold=0.45)}

    assert by_id["strong"].outcome == "admit"
    assert by_id["weak"].outcome == "reject" and "significance" in by_id["weak"].reason
    # interest alone never admits: a significance floor applies even to the favourite topic
    assert by_id["weak_but_loved"].outcome == "reject"
    assert by_id["offscope"].outcome == "reject" and "interest" in by_id["offscope"].reason
    assert by_id["viral_offscope"].outcome == "admit" and "community" in by_id["viral_offscope"].reason
    assert by_id["trending_in_scope"].outcome == "admit"  # community evidence counts as significance
    # interesting but OpenAlex hasn't indexed it yet: wait, don't guess
    assert by_id["unindexed"].outcome == "defer" and "OpenAlex" in by_id["unindexed"].reason
    assert by_id["unindexed_offscope"].outcome == "reject"
    assert all(0.0 <= d.score <= 1.0 for d in by_id.values())


async def test_admit_records_splits_admitted_and_deferred(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services.sources import admission

    async def fake_signals(ids, client=None, api_key=None):
        return {"known": OpenAlexSignal(max_author_h=30)}

    monkeypatch.setattr(admission, "fetch_openalex_signals", fake_signals)
    profile = InterestProfile(category_weights={"cs.LG": 0.5})
    hf = _paper("known", ["cs.LG"])
    arxiv_dup = _paper("known", [])
    result = await admission.admit_records(
        [hf, arxiv_dup, _paper("fresh", ["cs.LG"]), _paper("off", ["astro-ph.HE"])], profile, threshold=0.45
    )
    assert result.admitted == [hf, arxiv_dup]  # every source row of an admitted paper, for the merge-upsert
    assert [r.arxiv_id for r in result.deferred] == ["fresh"]
    assert {d.arxiv_id: d.outcome for d in result.decisions} == {"known": "admit", "fresh": "defer", "off": "reject"}


def test_pending_record_roundtrip() -> None:
    from app.services.sources.pending import record_from_json, record_to_json

    rec = _paper("2612.00001", ["cs.LG"], title="T", abstract="A", upvotes=7)
    assert record_from_json(record_to_json(rec)) == rec


def test_selection_orders_within_category_by_admission_score() -> None:
    a = _paper("a", ["cs.LG"])
    b = _paper("b", ["cs.LG"])
    picked = select_for_cards([a, b], limit=1, scores={"a": 0.4, "b": 0.9})
    assert [p.arxiv_id for p in picked] == ["b"]
