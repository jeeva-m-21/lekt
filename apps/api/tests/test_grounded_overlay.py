"""Grounded extraction gate for the production full-paper pipeline.

Every LLM claim must carry a verbatim quote from a real section; numbers must appear in the
cited text; malformed JSON is retried; ungrounded cards are re-prompted, then flagged (never
silently labelled "verified").
"""

from typing import Any

import pytest

from app.services import full_paper_pipeline as fpp
from app.services.paper_parser import ParsedPaperDocument, ParsedSection

METHOD_QUOTE = "We introduce a sparse mixture of adapters routed per token"
RESULT_QUOTE = "improves exact match from 61.2 to 68.4 on NaturalQuestions"
LIMIT_QUOTE = "evaluation is limited to English open-domain QA benchmarks"
PROBLEM_QUOTE = "dense retrievers degrade sharply on long-tail entities"


def _doc() -> ParsedPaperDocument:
    def sec(i: str, heading: str, text: str) -> ParsedSection:
        return ParsedSection(
            id=i, number=i[-1], heading=heading, original_blocks=[{"type": "paragraph", "text": text}]
        )

    return ParsedPaperDocument(
        arxiv_id="2501.00001",
        source_url="https://arxiv.org/html/2501.00001",
        abstract_original="We study retrieval for open-domain QA.",
        sections=[
            sec("sec-1", "1 Introduction", f"Prior work shows {PROBLEM_QUOTE} in practice."),
            sec("sec-2", "2 Method", f"{METHOD_QUOTE}, keeping the backbone frozen."),
            sec("sec-3", "3 Results", f"Our approach {RESULT_QUOTE} with 3x fewer parameters."),
            sec("sec-4", "4 Limitations", f"Our {LIMIT_QUOTE} and may not transfer."),
        ],
    )


def _bullet(lead: str, text: str, section_id: str, quote: str) -> dict[str, Any]:
    return {"lead": lead, "text": text, "evidence": {"section_id": section_id, "quote": quote}}


def _overlay(**overrides: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "hook_text": "Per-token adapter routing lifts NQ exact match 61.2 → 68.4",
        "hook_evidence": {"section_id": "sec-3", "quote": RESULT_QUOTE},
        "impact_badge": "+7.2 EM",
        "problem_bullets": [_bullet("Long tail", "Dense retrievers fail on rare entities.", "sec-1", PROBLEM_QUOTE)],
        "method_bullets": [_bullet("Adapters", "Sparse adapters routed per token.", "sec-2", METHOD_QUOTE)],
        "results_bullets": [_bullet("NQ", "Exact match rises from 61.2 to 68.4.", "sec-3", RESULT_QUOTE)],
        "metrics": [{"dataset": "NQ", "metric": "EM", "value": 68.4, "baseline": "61.2"}],
        "limitations_bullets": [_bullet("English only", "Only English QA evaluated.", "sec-4", LIMIT_QUOTE)],
        "audio_script": "Adapters routed per token raise exact match to 68.4.",
    }
    base.update(overrides)
    return base


def test_grounded_overlay_is_verified_and_carries_citations() -> None:
    overlay = fpp.OverlayPayload.model_validate(_overlay())
    card, verification = fpp.build_grounded_card(overlay, _doc())

    assert verification.passed, verification.ungrounded_claims
    assert verification.status == "verified"
    assert card["method"]["citations"] == [{"section": "sec-2", "quote": METHOD_QUOTE}]
    assert card["hook"]["citations"][0]["section"] == "sec-3"
    # numeric metric values from the LLM are coerced to strings for the card schema
    assert card["results"]["metrics"][0]["value"] == "68.4"
    # evidence moves into citations; bullets stay the plain card shape
    assert "evidence" not in card["method"]["bullets"][0]
    assert verification.checked_claims >= 5


def test_fabricated_quote_and_number_are_caught() -> None:
    overlay = fpp.OverlayPayload.model_validate(
        _overlay(
            method_bullets=[_bullet("Adapters", "Routed adapters.", "sec-2", "We train a 70B model from scratch")],
            results_bullets=[_bullet("NQ", "Exact match rises to 91.7.", "sec-3", RESULT_QUOTE)],
        )
    )
    _, verification = fpp.build_grounded_card(overlay, _doc())

    assert not verification.passed
    joined = " ".join(verification.ungrounded_claims)
    assert "Ungrounded quote in method" in joined
    assert "'91.7'" in joined


async def test_retries_malformed_json_then_succeeds(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str | None] = []

    async def fake_llm(title: str, doc: ParsedPaperDocument, feedback: str | None = None) -> dict[str, Any]:
        calls.append(feedback)
        if len(calls) == 1:
            return {"hook_text": "missing every layer"}
        return _overlay()

    monkeypatch.setattr(fpp, "generate_overlay_with_fireworks", fake_llm)
    overlay, verification, attempts = await fpp.generate_grounded_overlay("T", _doc())

    assert attempts == 2
    assert verification.passed
    assert verification.status == "repaired"  # grounded, but only after a corrective retry
    assert calls[0] is None and calls[1] and "problem_bullets" in calls[1]


async def test_ungrounded_answer_is_reprompted_then_flagged(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str | None] = []
    bad = _overlay(results_bullets=[_bullet("NQ", "Exact match rises to 91.7.", "sec-3", RESULT_QUOTE)])

    async def fake_llm(title: str, doc: ParsedPaperDocument, feedback: str | None = None) -> dict[str, Any]:
        calls.append(feedback)
        return bad

    monkeypatch.setattr(fpp, "generate_overlay_with_fireworks", fake_llm)
    overlay, verification, attempts = await fpp.generate_grounded_overlay("T", _doc())

    assert attempts == fpp.MAX_OVERLAY_ATTEMPTS
    assert calls[1] and "91.7" in calls[1]  # the verifier's findings are fed back to the model
    assert not verification.passed
    assert verification.status == "abstract_only_fallback"  # flagged, never "verified"


async def test_full_pipeline_reports_grounding(monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_parse(arxiv_id: str) -> ParsedPaperDocument:
        return _doc()

    async def fake_llm(title: str, doc: ParsedPaperDocument, feedback: str | None = None) -> dict[str, Any]:
        return _overlay()

    monkeypatch.setattr(fpp, "fetch_and_parse_paper", fake_parse)
    monkeypatch.setattr(fpp, "generate_overlay_with_fireworks", fake_llm)
    result = await fpp.process_paper_full_pipeline("T", "2501.00001")

    assert result is not None
    assert result["verification_status"] == "verified"
    assert result["results"]["citations"][0]["quote"] == RESULT_QUOTE
    report = result["full_document"]["grounding"]
    assert report["score"] == 1.0 and report["attempts"] == 1 and report["ungrounded"] == []


def test_eval_summary_counts_grounded_and_legacy_cards() -> None:
    from app.services.grounding_eval import summarize

    doc = _doc()
    overlay = fpp.OverlayPayload.model_validate(_overlay())
    card, _ = fpp.build_grounded_card(overlay, doc)
    full_document = {
        "abstract_original": doc.abstract_original,
        "sections": [
            {"id": s.id, "heading": s.heading, "original_blocks": s.original_blocks} for s in doc.sections
        ],
        "grounding": {"attempts": 1},
    }
    legacy = {**card, "problem": {"bullets": card["problem"]["bullets"], "citations": []}}
    for k in ("hook", "method", "results", "limitations"):
        legacy[k] = {**legacy[k], "citations": []}

    s = summarize(
        [
            {**card, "model_version": "m", "full_document": full_document},
            {**legacy, "model_version": "old", "full_document": full_document},
            {**card, "model_version": "deterministic-v1", "full_document": None},
        ]
    )

    assert s.cards == 3 and s.with_full_text == 2 and s.with_citations == 1
    assert s.passed == 1 and s.pass_rate == 0.5
    assert s.by_model["m"] == {"cards": 1, "passed": 1}
    assert 0 < s.claim_faithfulness < 1  # legacy uncited bullets count as ungrounded
    assert s.mean_attempts == 1.0
