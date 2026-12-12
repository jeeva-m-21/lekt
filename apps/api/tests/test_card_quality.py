"""Card quality gate. Every "bad" example below is a real production card (2026-12-09): raw text cut
from the PDF/HTML by the deterministic path, all labelled "verified"."""
import pytest

from app.services.card_quality import card_quality_issues

AUTHOR_BLOCK = (
    "MiniMax Sparse Attention 2: Hardware-Efficient Long-Context Modeling at Frontier Scale Xunhao Lai1, "
    "Vito Zhang1,2, Yufeng Yang1, Weiqi Xu1, Xiaoyu He1 1MiniMax, 2Peking University, 3Zhejiang University "
    "Sparse attention bounds the number of tokens each query attends to."
)
FIGURE_SOUP = (
    "CodeV: Taming Video Generation via Agentic Coding Longbin Ji∗ Wenxue Li∗ Kaifei Wang∗ Online Video BU, "
    "Tencent ∗Equal Contribution. †Corresponding Author. https://codev-project.github.io/ 0 s 3.0 s 6.0 s "
    "WIDE VIEW Figure 1: CodeV enables video generation under complex constraints through agentic coding."
)
GOOD_HOOK = "Rephrased benchmark data in finetuning lifts scores up to 15% while detectors drop to chance"


def _card(hook: str, bullets: dict[str, list[str]] | None = None) -> dict:
    bullets = bullets if bullets is not None else {
        "problem": ["Benchmarks leak into finetuning data, so reported scores overstate real ability."],
        "method": ["The authors paraphrase benchmark items and mix them into finetuning sets."],
        "results": ["Scores rise by up to 15% and contamination detectors fall to chance."],
        "limitations": ["Only English multiple-choice benchmarks are studied."],
    }
    card = {"hook": {"text": hook}}
    for layer in ("problem", "method", "results", "limitations"):
        card[layer] = {"bullets": [{"lead": "x", "text": t} for t in bullets.get(layer, [])]}
    return card


def test_a_clean_llm_card_passes() -> None:
    assert card_quality_issues(_card(GOOD_HOOK)) == []


@pytest.mark.parametrize(
    "hook, expected",
    [
        (AUTHOR_BLOCK, "author"),
        (FIGURE_SOUP, "author"),
        ("5.1 Experimental Setup Implementation Details.", "heading"),
        ("4.1 Datasets We train the generator on 29,222 driving videos from four datasets.", "heading"),
        ("Tasks and embodiments.", "short"),
    ],
)
def test_hooks_cut_from_the_pdf_are_rejected(hook: str, expected: str) -> None:
    issues = card_quality_issues(_card(hook))
    assert any(expected in i for i in issues), issues


def test_the_same_text_in_several_layers_is_rejected() -> None:
    same = "We showcase three key capabilities of CodeV across intent, motion and scene state."
    card = _card(GOOD_HOOK, {"problem": [same], "method": [same], "results": [same], "limitations": [same]})
    assert any("repeated" in i for i in card_quality_issues(card))


def test_fragment_bullets_are_rejected() -> None:
    card = _card(GOOD_HOOK, {
        "problem": ["Robot datasets keep growing, yet new robots still lack data."],
        "method": ["ReEmbody combines task requirements with source evidence ( Fig.", "2 )."],
        "results": ["Policies trained on transferred data succeed on real robots."],
    })
    issues = card_quality_issues(card)
    assert any("fragment" in i for i in issues), issues


def test_empty_card_is_rejected() -> None:
    assert card_quality_issues(_card(GOOD_HOOK, {})) != []


def test_model_names_with_digits_are_not_author_superscripts() -> None:
    results = ("Deployed in every attention layer of MiniMax-M4, MSA2 reduces the KV cache by 4 times "
               "over MiniMax-M3 and beats GPT4 and Llama3 baselines.")
    card = _card(GOOD_HOOK, {"problem": ["Long contexts make attention slow and memory hungry."],
                             "results": [results]})
    assert card_quality_issues(card) == []


def test_llm_cards_need_every_section() -> None:
    """Feed review 2026-12-12: an empty Results/Caveats tab is a dead end that sends readers to the PDF."""
    from app.services.card_quality import card_quality_issues

    bullet = {"lead": "x", "text": "The model halves memory use on long documents."}
    card = {
        "hook": {"text": "A cache trick halves the memory long-context models need at inference time."},
        "problem": {"bullets": [bullet]},
        "method": {"bullets": [{"lead": "y", "text": "It stores keys in four bits with a learned scale."}]},
        "results": {"bullets": []},
        "limitations": {"bullets": [{"lead": "z", "text": "Only tested on two English benchmarks so far."}]},
    }
    assert card_quality_issues(card) == []  # a basic (abstract) card may leave a section empty
    assert card_quality_issues(card, require_all_layers=True) == ["results: empty section"]
