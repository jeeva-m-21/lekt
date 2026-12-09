"""The deterministic fallback card (shown until the LLM card exists) must read like a summary:
built from the clean arXiv abstract, each sentence used once, no title/author/affiliation junk."""
from uuid import uuid4

from app.services.card_generator import classify_abstract, generate_paper_card

ABSTRACT = (
    "Sparse attention bounds the number of tokens each query attends to, yet reducing theoretical "
    "FLOPs does not automatically translate into end-to-end speedups. "
    "We present MSA2, a hardware-aware sparse attention kernel that co-designs block selection with "
    "the GPU memory layout. "
    "On 128K-token contexts MSA2 runs 3.1x faster than FlashAttention-3 while matching dense "
    "accuracy on RULER. "
    "However, the gains shrink for contexts shorter than 8K tokens."
)

# What the PDF fallback extractor produced for real papers: title, authors, affiliations, figure labels
PDF_FRONT_MATTER = {
    "id": "pdf-1",
    "heading": "Body",
    "text": (
        "MiniMax Sparse Attention 2: Hardware-Efficient Long-Context Modeling at Frontier Scale "
        "Xunhao Lai1, Vito Zhang1,2, Yufeng Yang1 1MiniMax, 2Peking University https://x.io/ "
        "0 s 3.0 s 6.0 s WIDE VIEW Figure 1: overview. On modern GPUs, realized efficiency is "
        "governed by arithmetic intensity."
    ),
}


def test_classify_abstract_assigns_each_sentence_to_one_layer() -> None:
    parts = classify_abstract(ABSTRACT)
    assert parts["problem"][0].startswith("Sparse attention bounds")
    assert parts["method"][0].startswith("We present MSA2")
    assert parts["results"][0].startswith("On 128K-token contexts")
    assert parts["limitations"][0].startswith("However")
    used = [s for layer in parts.values() for s in layer]
    assert len(used) == len(set(used))


async def test_fallback_card_prefers_the_abstract_over_pdf_front_matter() -> None:
    card = await generate_paper_card(
        paper_meta={"id": uuid4(), "title": "MiniMax Sparse Attention 2", "abstract": ABSTRACT},
        sections=[PDF_FRONT_MATTER],
        figures=[],
        llm_client=None,
    )
    texts = [card.hook.text] + [
        b.text for layer in (card.problem, card.method, card.results, card.limitations) for b in layer.bullets
    ]
    assert not any("Xunhao" in t or "University" in t or "WIDE VIEW" in t for t in texts)
    assert card.hook.text.startswith("We present MSA2")  # what changed
    assert card.results.bullets[0].text.startswith("On 128K-token contexts")
    bullet_texts = texts[1:]
    assert len(bullet_texts) == len(set(bullet_texts))  # no sentence repeated across layers
    assert card.hook.highlight_metric == "3.1x"
    assert card.verification_status == "verified"  # every quote is verbatim abstract text


async def test_fallback_card_leads_are_layer_labels_not_sentence_fragments() -> None:
    card = await generate_paper_card(
        paper_meta={"id": uuid4(), "title": "T", "abstract": ABSTRACT},
        sections=[], figures=[], llm_client=None,
    )
    assert card.problem.bullets[0].lead == "Problem"
    assert card.method.bullets[0].lead == "Approach"


def test_short_abstract_still_fills_every_layer_without_repeats() -> None:
    parts = classify_abstract("We propose a compact method. It reaches 91.5% accuracy on CIFAR-10.")
    assert parts["method"] and parts["results"]
    used = [s for layer in parts.values() for s in layer]
    assert len(used) == len(set(used))


async def test_basic_card_llm_call_caps_reasoning(monkeypatch) -> None:
    import json as _json

    import httpx

    from app.services import card_generator as cg

    seen: dict = {}
    real_client = httpx.AsyncClient

    def handler(request: httpx.Request) -> httpx.Response:
        seen["payload"] = _json.loads(request.content)
        seen["read_timeout"] = request.extensions["timeout"]["read"]
        return httpx.Response(200, json={"choices": [{"message": {"content": "{}"}, "finish_reason": "stop"}]})

    monkeypatch.setattr(cg.httpx, "AsyncClient", lambda *a, **kw: real_client(*a, transport=httpx.MockTransport(handler), **kw))
    client = cg.FireworksCardLLMClient(api_key="k", model="m", base_url="https://fw.test")
    try:
        await client.generate_card(system_prompt="s", schema={}, context={"paper_id": "p", "title": "t", "sections": []})
    except Exception:
        pass  # response parsing is not under test here
    assert seen["payload"]["reasoning_effort"] == cg.settings.fireworks_reasoning_effort
    assert seen["read_timeout"] == cg.settings.fireworks_timeout_seconds
