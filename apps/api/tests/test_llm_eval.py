"""LLM eval harness: runs the real card pipeline on a fixed paper set and measures what the
grounding gate buys (first attempt vs after the repair loop), plus an independent check that every
number on the card exists somewhere in the paper."""
from typing import Any

import pytest

from app.services import full_paper_pipeline as fpp
from app.services import llm_eval
from app.services.paper_parser import ParsedPaperDocument
from tests.test_grounded_overlay import RESULT_QUOTE, _bullet, _doc, _overlay


async def test_grounded_overlay_records_every_attempt(monkeypatch: pytest.MonkeyPatch) -> None:
    bad = _overlay(results_bullets=[_bullet("NQ", "Exact match rises to 91.7.", "sec-3", RESULT_QUOTE)])
    replies = [{"hook_text": "schema broken"}, bad, _overlay()]

    async def fake_llm(title: str, doc: ParsedPaperDocument, feedback: str | None = None) -> dict[str, Any]:
        return replies.pop(0)

    monkeypatch.setattr(fpp, "generate_overlay_with_fireworks", fake_llm)
    trace: list[dict[str, Any]] = []
    _, verification, attempts = await fpp.generate_grounded_overlay("T", _doc(), trace=trace)

    assert attempts == 3 and verification.passed
    assert [t["outcome"] for t in trace] == ["schema_error", "ungrounded", "grounded"]
    assert trace[1]["ungrounded"] >= 1 and trace[1]["checked"] > 0
    assert trace[2]["card"]["hook"]["text"].startswith("Per-token")
    assert all(t["seconds"] >= 0 for t in trace)


def test_unsupported_numbers_checks_the_whole_paper() -> None:
    doc = _doc()
    card = {
        "hook": {"text": "EM 61.2 → 68.4, 3x fewer params"},
        "results": {"bullets": [{"lead": "NQ", "text": "rises to 91.7 on 2 benchmarks"}]},
        "audio_script": "",
    }
    # 61.2, 68.4, 3 are in the paper; 91.7 and 2 are not
    assert llm_eval.unsupported_numbers(card, doc) == ["91.7", "2"]


def _record(first: str, final: str, attempts: int, first_ungrounded: int, final_ungrounded: int,
            checked: int = 10, bad_numbers: int = 0, first_bad_numbers: int = 0, secs: float = 10.0) -> dict:
    return {
        "arxiv_id": "x", "status": "ok", "source": "arxiv_html", "sections": 6,
        "first": {"outcome": first, "checked": checked, "ungrounded": first_ungrounded,
                  "numbers": 5, "unsupported_numbers": first_bad_numbers},
        "final": {"outcome": final, "checked": checked, "ungrounded": final_ungrounded,
                  "numbers": 5, "unsupported_numbers": bad_numbers},
        "final_status": {"grounded": "verified" if attempts == 1 else "repaired"}.get(final, "flagged"),
        "attempts": attempts, "seconds": secs,
    }


def test_summarize_compares_first_attempt_with_repair_loop() -> None:
    records = [
        _record("grounded", "grounded", 1, 0, 0, secs=8),
        _record("ungrounded", "grounded", 2, 3, 0, first_bad_numbers=1, secs=20),
        _record("schema_error", "ungrounded", 3, 0, 2, bad_numbers=1, secs=40),
        {"arxiv_id": "y", "status": "no_full_text"},
    ]
    s = llm_eval.summarize(records)
    assert s["papers"] == 4 and s["evaluated"] == 3 and s["no_full_text"] == 1
    assert s["first_attempt"]["schema_valid_rate"] == pytest.approx(2 / 3)
    assert s["first_attempt"]["card_pass_rate"] == pytest.approx(1 / 3)
    assert s["with_gate"]["card_pass_rate"] == pytest.approx(2 / 3)
    assert s["with_gate"]["verified_first_try"] == 1 and s["with_gate"]["repaired"] == 1
    assert s["with_gate"]["flagged"] == 1
    # schema failures have no claims, so claim faithfulness counts only parsed attempts
    assert s["first_attempt"]["claim_faithfulness"] == pytest.approx(1 - 3 / 20)
    assert s["with_gate"]["claim_faithfulness"] == pytest.approx(1 - 2 / 30)
    assert s["with_gate"]["unsupported_number_rate"] == pytest.approx(1 / 15)
    assert s["mean_attempts"] == pytest.approx(2.0)
    assert s["latency_p50_s"] == pytest.approx(20.0)


def test_markdown_report_has_the_headline_table() -> None:
    md = llm_eval.to_markdown(llm_eval.summarize([_record("grounded", "grounded", 1, 0, 0)]), model="m")
    assert "| Card pass rate" in md and "First attempt" in md and "With grounding gate" in md
