"""Readability lint for LLM card text: grounded is not enough, a card must read like plain English
to a smart engineer outside the subfield."""
import pytest

from app.services.readability import flesch_reading_ease, readability_issues, undefined_acronyms


def _card(hook: str, method: str = "The model routes each token to a small adapter network.", **layers: str) -> dict:
    def layer(text: str) -> dict:
        return {"bullets": [{"lead": "x", "text": text}]}

    return {
        "hook": {"text": hook},
        "problem": layer(layers.get("problem", "Retrieval models miss rare entities, so answers about them are wrong.")),
        "method": layer(method),
        "results": layer(layers.get("results", "Exact match rises from 61.2 to 68.4 on NaturalQuestions.")),
        "limitations": layer(layers.get("limitations", "The evaluation covers only English question answering.")),
        "audio_script": "",
    }


GOOD_HOOK = "Routing each token to a small adapter raises question-answering accuracy by seven points."


def test_clean_card_has_no_issues() -> None:
    assert readability_issues(_card(GOOD_HOOK)) == []


def test_telegraphic_hook_is_flagged() -> None:
    issues = readability_issues(_card("MSA2: 4x smaller KV cache than M3; 4.48x prefill and 8.00x decode TFLOP/s vs MSA"))
    joined = " ".join(issues)
    assert "hook" in joined and "full sentence" in joined
    assert "MSA2" in joined and "KV" in joined  # acronyms never spelled out


def test_acronym_defined_in_the_card_is_fine() -> None:
    card = _card(
        "Keeping fewer past tokens in memory makes long prompts 4x cheaper to serve.",
        method="MiniMax Sparse Attention 2 (MSA2) shrinks the key-value (KV) cache by attending to fewer tokens.",
    )
    assert undefined_acronyms(card) == []


def test_common_acronyms_need_no_definition() -> None:
    card = _card("Running the model on a GPU with an LLM judge cuts AI evaluation cost by half.")
    assert undefined_acronyms(card) == []


def test_long_sentences_and_latex_in_feed_text_are_flagged() -> None:
    long = " ".join(["word"] * 40) + "."
    issues = readability_issues(_card(GOOD_HOOK, method=long, problem=r"The bound $\Sigma_1 z \le \Phi(z)$ holds for all inputs."))
    joined = " ".join(issues)
    assert "method" in joined and "40 words" in joined
    assert "problem" in joined and "math" in joined


def test_results_may_keep_numbers_but_not_matrices() -> None:
    issues = readability_issues(_card(GOOD_HOOK, results=r"$A=\begin{bmatrix}-5.41 & 0.40\end{bmatrix}$ is Metzler, so the loop is stable."))
    assert any("results" in i and "math" in i for i in issues)


@pytest.mark.parametrize(
    "text, low, high",
    [
        ("The cat sat on the mat. It was warm.", 90, 121),
        ("Hierarchical variational autoencoders parameterize multimodal posterior distributions.", -300, 30),
    ],
)
def test_flesch_reading_ease_orders_easy_above_hard(text: str, low: float, high: float) -> None:
    assert low <= flesch_reading_ease(text) <= high


# --- in the repair loop ---------------------------------------------------------------------------

async def test_grounded_but_unreadable_card_is_reprompted_for_style(monkeypatch: pytest.MonkeyPatch) -> None:
    from typing import Any

    from app.services import full_paper_pipeline as fpp
    from tests.test_grounded_overlay import _doc, _overlay

    terse = _overlay(hook_text="PTAR: NQ EM 61.2 → 68.4; 3x fewer params")
    calls: list[str | None] = []

    async def fake_llm(title: str, doc: Any, feedback: str | None = None) -> dict[str, Any]:
        calls.append(feedback)
        return terse if len(calls) == 1 else _overlay(
            hook_text="Routing each token to a small adapter raises exact match from 61.2 to 68.4."
        )

    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)
    trace: list[dict[str, Any]] = []
    overlay, verification, attempts = await fpp.generate_grounded_overlay("T", _doc(), trace=trace)
    assert attempts == 2 and verification.passed
    assert overlay.hook_text.startswith("Routing each token")
    assert calls[1] and "hard to read" in calls[1] and "PTAR" in calls[1]
    assert trace[0]["readability"] and trace[1]["readability"] == []


async def test_readability_never_beats_grounding(monkeypatch: pytest.MonkeyPatch) -> None:
    """If later attempts are readable but ungrounded, the grounded (terse) attempt is kept."""
    from typing import Any

    from app.services import full_paper_pipeline as fpp
    from tests.test_grounded_overlay import RESULT_QUOTE, _bullet, _doc, _overlay

    terse = _overlay(hook_text="PTAR: NQ EM 61.2 → 68.4; 3x fewer params")
    fabricated = _overlay(results_bullets=[_bullet("NQ", "Exact match rises to 91.7.", "sec-3", RESULT_QUOTE)])
    replies = [terse, fabricated, fabricated]

    async def fake_llm(title: str, doc: Any, feedback: str | None = None) -> dict[str, Any]:
        return replies.pop(0)

    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)
    overlay, verification, _ = await fpp.generate_grounded_overlay("T", _doc())
    assert verification.passed and overlay.hook_text.startswith("PTAR")


def test_prompt_version_selects_style_guide(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services import full_paper_pipeline as fpp

    monkeypatch.setattr(fpp.settings, "llm_prompt_version", "v1")
    assert "<= 100 chars" in fpp._build_user_prompt("T", __import__("tests.test_grounded_overlay", fromlist=["_doc"])._doc())
    assert fpp.system_prompt() == fpp.SYSTEM_PROMPT_V1
    monkeypatch.setattr(fpp.settings, "llm_prompt_version", "v2")
    assert "plain English" in fpp.system_prompt() and "Spell out every acronym" in fpp.system_prompt()
    assert "GROUNDING" in fpp.system_prompt()  # grounding rules are kept verbatim
    monkeypatch.setattr(fpp.settings, "llm_prompt_version", "v3")
    assert "busy engineers and builders" in fpp.system_prompt()
    assert "Source-aware angle" in fpp.system_prompt()
    assert "GROUNDING" in fpp.system_prompt()


def test_eval_reports_readability() -> None:
    from app.services import llm_eval
    from tests.test_llm_eval import _record

    rec = _record("grounded", "grounded", 2, 0, 0)
    rec["first"].update(readability_issues=2, flesch=20.0, words_per_sentence=28.0)
    rec["final"].update(readability_issues=0, flesch=50.0, words_per_sentence=16.0)
    s = llm_eval.summarize([rec])
    assert s["first_attempt"]["readable_rate"] == 0.0 and s["with_gate"]["readable_rate"] == 1.0
    assert s["with_gate"]["flesch"] == 50.0 and s["first_attempt"]["words_per_sentence"] == 28.0
    md = llm_eval.to_markdown(s, model="m")
    assert "Readable" in md and "Flesch" in md


async def test_pipeline_stores_readability_report(monkeypatch: pytest.MonkeyPatch) -> None:
    from typing import Any

    from app.services import full_paper_pipeline as fpp
    from tests.test_grounded_overlay import _doc, _overlay

    async def fake_parse(arxiv_id: str) -> Any:
        return _doc()

    async def fake_llm(title: str, doc: Any, feedback: str | None = None) -> dict[str, Any]:
        return _overlay()

    monkeypatch.setattr(fpp, "fetch_and_parse_paper", fake_parse)
    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)
    result = await fpp.process_paper_full_pipeline("T", "2501.00001")
    report = result["full_document"]["readability"]
    assert report["issues"] == [] and report["flesch"] > 0 and report["prompt"] in ("v1", "v2", "v3")


def test_model_and_benchmark_names_are_not_jargon_acronyms() -> None:
    # Seen in the v2 eval: mixed-case names (SigLIP, HPSv3, CodeV) and household model names
    # (GPT, DINO, CLIP, BERT) were flagged as undefined acronyms. Readers don't need them spelled out.
    card = _card(
        "CodeV beats GPT image models and matches SigLIP, DINO, CLIP and BERT features on HPSv3.",
    )
    assert undefined_acronyms(card) == []
    # genuine all-caps jargon is still flagged
    assert undefined_acronyms(_card("The FID drops from 12.1 to 9.4 on the VGIF benchmark set.")) == ["FID", "VGIF"]


def test_dataset_and_benchmark_names_are_not_undefined_acronyms() -> None:
    """Muse Spark run (2026-12-11): the lint demanded expansions for names like COCO, so a re-prompt
    produced "sigmoid language-image pretraining version 2" for SigLIP 2. Names stay names."""
    card = _card(
        GOOD_HOOK,
        results="Recall at one rises by six points on COCO and by two points on MMLU and GSM8K.",
    )
    assert undefined_acronyms(card) == []
    # names the model listed as metric datasets count as names too
    card = _card(GOOD_HOOK, results="Accuracy rises by four points on XM3600.")
    card["results"]["metrics"] = [{"dataset": "XM3600", "metric": "Recall@1", "value": "+4"}]
    assert undefined_acronyms(card) == []
    # real jargon is still flagged
    assert undefined_acronyms(_card(GOOD_HOOK, method="The KV cache is compressed per head.")) == ["KV"]


def test_hooks_over_twenty_words_are_sent_back() -> None:
    from app.services.readability import readability_issues

    long_hook = ("Researchers show that a carefully tuned sparse attention design can make very long prompts "
                 "about four times cheaper to serve in production")
    issues = readability_issues({"hook": {"text": long_hook}})
    assert any("at most 20" in i for i in issues)
    short = readability_issues({"hook": {"text": "A sparse attention design makes long prompts four times cheaper to serve."}})
    assert not any("at most 20" in i for i in short)


def test_robotic_boilerplate_phrases_are_flagged_while_contractions_pass() -> None:
    robotic = readability_issues(
        _card(
            "This paper proposes a new method for caching attention states quickly.",
            method="The authors present a mechanism that paves the way for fast inference.",
        )
    )
    joined = " ".join(robotic).lower()
    assert "robotic" in joined or "boilerplate" in joined

    conversational = readability_issues(
        _card(
            "Long prompts eat memory, so this cache trick cuts usage by 4x.",
            method="It doesn't keep every key; it drops low-impact tokens so the GPU does half the work.",
        )
    )
    assert conversational == []


async def test_source_context_and_editorial_note_flow_through_pipeline(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from typing import Any

    from app.services import full_paper_pipeline as fpp
    from app.services.paper_parser import ParsedFigure
    from tests.test_grounded_overlay import _doc, _overlay

    doc = _doc()
    doc.figures = [
        ParsedFigure(id="fig-1", label="Figure 1", url="https://arxiv.org/html/2501.00001/logo.png", caption="Project icon"),
        ParsedFigure(id="fig-2", label="Figure 2", url="https://arxiv.org/html/2501.00001/arch.png", caption="System architecture overview"),
    ]
    seen_ctx: list[dict[str, Any] | None] = []

    async def fake_parse(arxiv_id: str) -> Any:
        return doc

    async def fake_llm(
        title: str, parsed_doc: Any, feedback: str | None = None, source_context: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        seen_ctx.append(source_context)
        return _overlay(
            editorial_note="Trending on Hacker News, 84 points.",
            section_guides=[{"section_id": "sec-1", "compact_lead": "Intro", "compact_bullets": [], "compact_figure_ids": ["fig-1", "fig-2"]}],
        )

    monkeypatch.setattr(fpp, "fetch_and_parse_paper", fake_parse)
    monkeypatch.setattr(fpp, "generate_overlay_with_llm", fake_llm)

    src = {"sources": ["hackernews", "arxiv"], "upvotes": 84, "code_url": "https://github.com/org/repo"}
    prompt_json = fpp._build_user_prompt("T", doc, source_context=src)
    assert '"source_context"' in prompt_json and "hackernews" in prompt_json

    result = await fpp.process_paper_full_pipeline("T", "2501.00001", source_context=src)
    assert seen_ctx == [src]
    assert result is not None
    assert result["full_document"]["editorial_note"] == "Trending on Hacker News, 84 points."
    assert result["key_figure_url"] == "https://arxiv.org/html/2501.00001/arch.png"
