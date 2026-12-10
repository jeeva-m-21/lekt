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
    assert len(texts) == len(set(texts))  # no sentence repeated, not even the hook
    assert card.hook.highlight_metric == "3.1x"
    assert card.verification_status == "summary"  # extractive, no LLM: never labelled "verified"


async def test_fallback_card_leads_are_layer_labels_not_sentence_fragments() -> None:
    card = await generate_paper_card(
        paper_meta={"id": uuid4(), "title": "T", "abstract": ABSTRACT},
        sections=[], figures=[], llm_client=None,
    )
    assert card.problem.bullets[0].lead == "Problem"
    assert card.results.bullets[0].lead == "Finding"
    assert card.limitations.bullets[0].lead == "Caveat"
    # the only method sentence is the hook, so it isn't repeated as an "Approach" bullet
    assert card.hook.text.startswith("We present") and card.method.bullets == []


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

    from app.services import llm_client

    monkeypatch.setattr(llm_client.httpx, "AsyncClient", lambda *a, **kw: real_client(*a, transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(cg.settings, "llm_api_key", "k")
    client = cg.CardLLMClient()
    try:
        await client.generate_card(system_prompt="s", schema={}, context={"paper_id": "p", "title": "t", "sections": []})
    except Exception:
        pass  # response parsing is not under test here
    assert seen["payload"]["reasoning_effort"] == cg.settings.llm_reasoning_effort
    assert seen["read_timeout"] == cg.settings.llm_timeout_seconds


# --- quality gate (2026-12-09: 28/82 prod cards were raw PDF text labelled "verified") ---------
from app.services.card_quality import card_quality_issues  # noqa: E402


async def test_non_llm_cards_are_labelled_summary_not_verified() -> None:
    card = await generate_paper_card({"id": str(uuid4()), "title": "MSA2", "abstract": ABSTRACT}, [], [], None)
    assert card.verification_status == "summary"
    assert card_quality_issues(card.model_dump()) == []


async def test_without_an_abstract_the_card_is_still_clean() -> None:
    body = {
        "id": "s2", "heading": "Method",
        "text": "5.1 Experimental Setup Implementation Details. We train a sparse attention kernel on "
                "long documents with block-level selection. The kernel reduces memory traffic by "
                "grouping queries that share key blocks. On 128K-token contexts it runs three times "
                "faster than dense attention.",
    }
    card = await generate_paper_card(
        {"id": str(uuid4()), "title": "Hardware-aware sparse attention for long contexts"},
        [PDF_FRONT_MATTER, body], [], None,
    )
    assert card_quality_issues(card.model_dump()) == [], card.model_dump()["hook"]
    assert card.verification_status == "summary"


async def test_an_llm_card_that_fails_the_gate_is_replaced() -> None:
    class JunkLLM:
        async def generate_card(self, payload):  # noqa: ANN001
            raise AssertionError("not used")

    import app.services.card_generator as cg

    async def junk(*a, **k):  # the LLM echoed the PDF front matter
        return cg._deterministic_card(uuid4(), "MSA2", [PDF_FRONT_MATTER] * 4, [])

    orig = cg._call_llm_client
    cg._call_llm_client = junk
    try:
        card = await generate_paper_card({"id": str(uuid4()), "title": "MSA2", "abstract": ABSTRACT}, [], [], JunkLLM())
    finally:
        cg._call_llm_client = orig
    assert card_quality_issues(card.model_dump()) == []
    assert card.verification_status == "summary"


async def test_llm_card_accepts_section_id_citations() -> None:
    """Real Muse Spark output (2026-12-11): the basic-card prompt asked for "section_id" while the
    schema wants "section", so every citation failed validation and the card fell back to a summary."""
    from uuid import uuid4

    from app.services import card_generator as cg

    cit = [{"section_id": "abstract", "quote": "We train a video world model on long play sessions."}]
    layer = {"bullets": [{"lead": "Lead", "text": "A concise sentence."}], "citations": cit}

    async def fake_llm(**kw):
        return {
            "id": str(uuid4()),
            "paper_id": str(uuid4()),
            "hook": {"text": "A hook sentence.", "citation": cit[0]},
            "problem": layer, "method": layer, "results": {**layer, "metrics": []}, "limitations": layer,
            "audio_script": "Host: hi. Researcher: hello.", "audio_duration_sec": 55,
            "verification_status": "verified",
        }

    card = await cg._call_llm_client(fake_llm, uuid4(), "T", [], [])
    assert card.problem.citations[0].section == "abstract"
    assert card.hook.citations[0].section == "abstract"  # the prompt's singular "citation" is kept too


def test_basic_card_prompt_asks_for_schema_field_names() -> None:
    import inspect

    from app.services import card_generator as cg

    src = inspect.getsource(cg.CardLLMClient.generate_card)
    assert '"section_id"' not in src and '"section": "' in src
