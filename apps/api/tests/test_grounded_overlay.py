"""Grounded extraction gate for the production full-paper pipeline.

Every LLM claim must carry a verbatim quote from a real section; numbers must appear in the
cited text; malformed JSON is retried; ungrounded cards are re-prompted, then flagged (never
silently labelled "verified").
"""

import json
from typing import Any

import pytest

from app.services import llm_client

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
        "hook_text": "Per-token adapter routing lifts NaturalQuestions exact match from 61.2 to 68.4",
        "hook_evidence": {"section_id": "sec-3", "quote": RESULT_QUOTE},
        "impact_badge": "+7.2 EM",
        "problem_bullets": [_bullet("Long tail", "Dense retrievers fail on rare entities.", "sec-1", PROBLEM_QUOTE)],
        "method_bullets": [_bullet("Adapters", "Sparse adapters routed per token.", "sec-2", METHOD_QUOTE)],
        "results_bullets": [_bullet("NQ", "Exact match rises from 61.2 to 68.4.", "sec-3", RESULT_QUOTE)],
        "metrics": [{"dataset": "NQ", "metric": "EM", "value": 68.4, "baseline": "61.2"}],
        "limitations_bullets": [_bullet("English only", "Only English question answering is evaluated.", "sec-4", LIMIT_QUOTE)],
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

    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)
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

    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)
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
    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)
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


async def test_llm_call_uses_configured_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    """A full card can take >60 s to generate; a hard 60 s timeout silently dropped most papers."""
    import httpx

    seen: dict[str, Any] = {}
    real_client = httpx.AsyncClient

    def handler(request: httpx.Request) -> httpx.Response:
        seen["read_timeout"] = request.extensions["timeout"]["read"]
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"hook_text": "x"}'}}]})

    def fake_client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        return real_client(*args, transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr(fpp.settings, "llm_api_key", "k")
    monkeypatch.setattr(fpp.settings, "llm_timeout_seconds", 240.0)
    monkeypatch.setattr(llm_client.httpx, "AsyncClient", fake_client)
    assert await fpp.generate_overlay_with_llm("T", _doc()) == {"hook_text": "x"}
    assert seen["read_timeout"] == 240.0


def _mock_llm(monkeypatch: pytest.MonkeyPatch, reply: dict[str, Any]) -> dict[str, Any]:
    import httpx

    seen: dict[str, Any] = {}
    real_client = httpx.AsyncClient

    def handler(request: httpx.Request) -> httpx.Response:
        import json as _json

        seen["payload"] = _json.loads(request.content)
        return httpx.Response(200, json=reply)

    monkeypatch.setattr(fpp.settings, "llm_api_key", "k")
    monkeypatch.setattr(
        llm_client.httpx, "AsyncClient",
        lambda *a, **kw: real_client(*a, transport=httpx.MockTransport(handler), **kw),
    )
    return seen


async def test_reasoning_effort_is_capped(monkeypatch: pytest.MonkeyPatch) -> None:
    """minimax-m3 is a reasoning model: uncapped, it spent 10.6k of 12k tokens thinking and the JSON
    answer was truncated (finish_reason=length) on most papers."""
    seen = _mock_llm(monkeypatch, {"choices": [{"message": {"content": "{}"}, "finish_reason": "stop"}]})
    monkeypatch.setattr(fpp.settings, "llm_reasoning_effort", "low")
    await fpp.generate_overlay_with_llm("T", _doc())
    assert seen["payload"]["reasoning_effort"] == "low"


@pytest.mark.parametrize(
    "choice, needle",
    [
        ({"message": {"reasoning_content": "thinking..."}, "finish_reason": "length"}, "no answer"),
        ({"message": {"content": '{"hook_text": "cut'}, "finish_reason": "length"}, "cut off"),
    ],
)
async def test_missing_or_truncated_answer_is_a_retryable_error(
    monkeypatch: pytest.MonkeyPatch, choice: dict[str, Any], needle: str
) -> None:
    _mock_llm(monkeypatch, {"choices": [choice]})
    with pytest.raises(fpp.OverlayResponseError, match=needle):
        await fpp.generate_overlay_with_llm("T", _doc())


async def test_truncated_answer_is_reprompted_to_be_shorter(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str | None] = []

    async def fake_llm(title: str, doc: ParsedPaperDocument, feedback: str | None = None) -> dict[str, Any]:
        calls.append(feedback)
        if len(calls) == 1:
            raise fpp.OverlayResponseError("answer was cut off at the output limit")
        return _overlay()

    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)
    trace: list[dict[str, Any]] = []
    _, verification, attempts = await fpp.generate_grounded_overlay("T", _doc(), trace=trace)
    assert attempts == 2 and verification.passed
    assert "cut off" in calls[1] and "shorter" in calls[1]
    assert trace[0]["outcome"] == "response_error" and "cut off" in trace[0]["error"]


@pytest.mark.parametrize(
    "value, baseline, kept",
    [
        ("21 seconds", "14 operations in prior work", None),  # real Muse Spark output: units differ
        ("68.4", "61.2", "61.2"),
        ("45%", "38%", "38%"),
        ("2.4x faster", "1x", "1x"),
        ("+2.34", "SigLIP 2", "SigLIP 2"),  # a named comparison method, no unit to clash
        ("120 ms", "0.3 s", "0.3 s"),  # same quantity (time), different scale
    ],
)
def test_metric_baseline_dropped_when_units_disagree(value: str, baseline: str, kept: str | None) -> None:
    overlay = fpp.OverlayPayload.model_validate(
        _overlay(metrics=[{"dataset": "d", "metric": "m", "value": value, "baseline": baseline}])
    )
    card, _ = fpp.build_grounded_card(overlay, _doc())
    assert card["results"]["metrics"][0]["baseline"] == kept


def test_prompt_handles_surveys_names_and_baselines() -> None:
    p = fpp.SYSTEM_PROMPT_V2
    assert "survey" in p.lower() and "takeaway" in p.lower()
    assert "COCO" in p  # names of datasets/models/benchmarks are not expanded
    assert "same unit" in p.lower()


def test_prompt_asks_for_professional_depth_in_plain_language() -> None:
    """Muse Spark cards (2026-12-11) had 6-7 bullets / ~150 words vs 12 / ~330 from the previous model:
    the prompt never fixed the count and asked for phone-sized brevity. Professionals want substance."""
    p = fpp.SYSTEM_PROMPT_V2
    assert "exactly 3 bullets" in p.lower()
    assert "baseline" in p.lower() and "dataset" in p.lower()
    assert "active voice" in p.lower() and "analogy" in p.lower()
    assert "phone" not in p.lower()
    # The only 20-word cap is on the hook (feed review 2026-12-12), never on bullets or sentences.
    capped = [line for line in p.splitlines() if "20 words" in line]
    assert capped and all(line.lstrip().startswith("- hook_text") for line in capped)
    assert "3-5 points" in p


def test_user_prompt_gives_the_model_enough_paper_text() -> None:
    doc = _doc()
    long = "word " * 2000
    for sec in doc.sections:
        sec.original_blocks = [{"type": "paragraph", "text": long}]
    prompt = fpp._build_user_prompt("T", doc)
    assert ("word " * 700) in prompt  # far more than the old 1400-char excerpt per section


def _three(layer_bullet: dict[str, Any]) -> list[dict[str, Any]]:
    return [layer_bullet, dict(layer_bullet, lead="Again"), dict(layer_bullet, lead="Once more")]


async def test_a_few_ungrounded_bullets_are_dropped_not_the_whole_card(monkeypatch: pytest.MonkeyPatch) -> None:
    # Real run 2612.14240: 24/26 claims grounded, yet the whole 12-bullet card was flagged as a fallback
    # and stored WITH the 2 unverified claims. Dropping exactly those bullets leaves a fully verified card.
    good = _overlay()
    bad = _overlay(
        problem_bullets=_three(good["problem_bullets"][0]),
        method_bullets=_three(good["method_bullets"][0])[:2]
        + [_bullet("Loss", "Losses are averaged per route.", "sec-2", "We average losses over tokens within each route")],
        results_bullets=_three(good["results_bullets"][0])[:2]
        + [_bullet("Recall", "Recall reaches 99.6 on the probe set.", "sec-3", RESULT_QUOTE)],
        limitations_bullets=_three(good["limitations_bullets"][0]),
    )

    async def fake_llm(title: str, doc: ParsedPaperDocument, feedback: str | None = None) -> dict[str, Any]:
        return bad

    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)
    overlay, verification, attempts = await fpp.generate_grounded_overlay("T", _doc())

    assert verification.passed, verification.ungrounded_claims
    assert verification.status == "repaired"
    assert [len(overlay.problem_bullets), len(overlay.method_bullets),
            len(overlay.results_bullets), len(overlay.limitations_bullets)] == [3, 2, 2, 3]
    card, rebuilt = fpp.build_grounded_card(overlay, _doc(), was_repaired=True)
    assert rebuilt.passed  # the pipeline rebuilds from the returned overlay: it must still pass
    assert "99.6" not in json.dumps(card)


async def test_pruning_never_leaves_a_layer_with_fewer_than_two_bullets(monkeypatch: pytest.MonkeyPatch) -> None:
    good = _overlay()
    bad = _overlay(
        results_bullets=[
            good["results_bullets"][0],
            _bullet("Recall", "Recall reaches 99.6 on the probe set.", "sec-3", RESULT_QUOTE),
        ],
    )

    async def fake_llm(title: str, doc: ParsedPaperDocument, feedback: str | None = None) -> dict[str, Any]:
        return bad

    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)
    overlay, verification, _ = await fpp.generate_grounded_overlay("T", _doc())

    assert not verification.passed
    assert verification.status == "abstract_only_fallback"
    assert len(overlay.results_bullets) == 2


async def test_ungrounded_hook_cannot_be_pruned_away(monkeypatch: pytest.MonkeyPatch) -> None:
    good = _overlay()
    bad = _overlay(
        hook_text="Routing lifts exact match to 91.7",
        problem_bullets=_three(good["problem_bullets"][0]),
        method_bullets=_three(good["method_bullets"][0]),
        results_bullets=_three(good["results_bullets"][0]),
        limitations_bullets=_three(good["limitations_bullets"][0]),
    )

    async def fake_llm(title: str, doc: ParsedPaperDocument, feedback: str | None = None) -> dict[str, Any]:
        return bad

    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)
    _, verification, _ = await fpp.generate_grounded_overlay("T", _doc())

    assert not verification.passed
