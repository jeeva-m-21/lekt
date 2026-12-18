"""The ingest runs 6x a day with 2 cards each; only one run harvests (and pays for reranking).
Card-only runs (harvest=False) must not touch sources, admission/reranker or citation lookups."""
import pytest

from app.services import ingest_runner


class _Rows:
    def all(self):
        return []


class _Session:
    async def scalars(self, *a, **kw):
        return _Rows()

    async def commit(self):
        pass


async def test_card_only_run_skips_harvest_admission_and_citations(monkeypatch: pytest.MonkeyPatch) -> None:
    async def forbidden(*a, **kw):
        raise AssertionError("card-only run must not harvest, rerank or look up citations")

    monkeypatch.setattr(ingest_runner, "fetch_from_sources", forbidden)
    monkeypatch.setattr(ingest_runner, "admit_records", forbidden)
    monkeypatch.setattr(ingest_runner, "enrich_citations", forbidden)
    stats = await ingest_runner.harvest_and_generate_cards(_Session(), max_cards=2, harvest=False)
    assert stats["harvested"] == 0 and stats["cards_created"] == 0


async def test_basic_card_step_skips_llm_when_use_llm_is_false(monkeypatch: pytest.MonkeyPatch) -> None:
    from datetime import date
    from types import SimpleNamespace
    from uuid import uuid4

    paper = SimpleNamespace(
        id=uuid4(),
        arxiv_id="2612.00001",
        title="Fast Attention Caching",
        abstract=(
            "Long context inference is bottlenecked by key-value cache memory bandwidth on GPUs. "
            "We propose a block pruning rule that drops low-attention cache pages during decoding. "
            "Memory traffic drops by 3.2x on 64K prompts with less than 0.4% accuracy loss."
        ),
        embedding=[0.1] * 768,
    )

    class _BacklogRows:
        def all(self):
            return [paper]

    class _CardSession:
        def __init__(self) -> None:
            self.executed = []

        async def scalars(self, *a, **kw):
            return _BacklogRows()

        async def execute(self, stmt):
            self.executed.append(stmt)

        async def commit(self):
            pass

    def forbidden_llm():
        raise AssertionError("CardLLMClient must not be called when use_llm=False")

    async def fake_extract(arxiv_id: str, abstract: str = ""):
        return {"sections": [], "figures": []}

    monkeypatch.setattr(ingest_runner, "llm_configured", lambda: True)
    monkeypatch.setattr(ingest_runner, "CardLLMClient", forbidden_llm)
    monkeypatch.setattr(ingest_runner, "extract_from_arxiv_id", fake_extract)

    session = _CardSession()
    stats = await ingest_runner.harvest_and_generate_cards(
        session, max_cards=1, harvest=False, use_llm=False
    )
    assert stats["cards_created"] == 1
    assert len(session.executed) == 1
    params = session.executed[0].compile().params
    assert params["verification_status"] == "summary"
    assert params["model_version"] == "deterministic-v1"
