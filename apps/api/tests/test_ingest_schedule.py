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
