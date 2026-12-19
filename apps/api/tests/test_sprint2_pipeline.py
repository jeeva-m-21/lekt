from uuid import uuid4

import httpx
from httpx import AsyncClient

from app.schemas import (
    CardLayer,
    CitationSpan,
    Hook,
    LayerBullet,
    PaperCardContent,
    ResultsLayer,
)
from app.services.card_generator import generate_paper_card
from app.services.grounding_verifier import verify_card
from app.services.section_extractor import (
    extract_from_arxiv_id,
    parse_ar5iv_html,
    select_hero_figure,
)

SAMPLE_AR5IV_HTML = """
<!DOCTYPE html>
<html>
<head><title>FlashAttention-3</title></head>
<body>
  <div class="ltx_abstract">
    <h6>Abstract</h6>
    <p>We introduce FlashAttention-3, achieving 1.5x to 2.0x speedup on H100 GPUs.</p>
  </div>
  <section class="ltx_section" id="S1">
    <h2 class="ltx_title">1. Introduction</h2>
    <div class="ltx_para">
      <p>Standard attention is memory-bandwidth bound on modern accelerators. Our warp-specialized kernel overlaps asynchronous tensor core operations with softmax.</p>
    </div>
    <figure class="ltx_figure" id="S1.F2">
      <img src="/html/2407.08608/assets/loss.png" alt="Loss curve" />
      <figcaption class="ltx_caption">Training loss curve over 100 steps.</figcaption>
    </figure>
    <figure class="ltx_figure" id="S1.F1">
      <img src="/html/2407.08608/assets/arch.png" alt="Architecture" />
      <figcaption class="ltx_caption">Fig. 1: Overall architecture and asynchronous pipeline overview.</figcaption>
    </figure>
  </section>
  <section class="ltx_section" id="S2">
    <h2 class="ltx_title">2. Results</h2>
    <div class="ltx_para">
      <p>FlashAttention-3 reaches 740 TFLOPs/s on FP16 and 1.2 PFLOPs/s on FP8, improving utilization to 75%.</p>
    </div>
  </section>
</body>
</html>
"""


def test_parse_ar5iv_html_extracts_sections_and_ranks_hero_figure() -> None:
    parsed = parse_ar5iv_html(SAMPLE_AR5IV_HTML, base_url="https://ar5iv.labs.arxiv.org/html/2407.08608")
    sections = parsed["sections"]
    figures = parsed["figures"]

    assert [s["id"] for s in sections] == ["abstract", "S1", "S2"]
    assert "1.5x to 2.0x speedup" in sections[0]["text"]
    assert "warp-specialized kernel" in sections[1]["text"]
    assert "740 TFLOPs/s" in sections[2]["text"]

    assert len(figures) == 2
    assert figures[0]["id"] == "S1.F1"
    assert figures[0]["url"] == "https://ar5iv.labs.arxiv.org/html/2407.08608/assets/arch.png"
    assert figures[0]["score"] > figures[1]["score"]

    hero = select_hero_figure(figures)
    assert hero is not None
    assert hero["id"] == "S1.F1"


def test_parse_ar5iv_html_skips_url_less_figures() -> None:
    html = """
    <html><body>
      <figure class="ltx_figure" id="S2.F1">
        <svg class="ltx_picture"><path d="M 0 0 L 10 10"/></svg>
        <figcaption>Figure 1: Inline TikZ diagram without img src.</figcaption>
      </figure>
      <figure class="ltx_table" id="S3.T1">
        <table><tr><td>1</td></tr></table>
        <figcaption>Table 1: Verified properties.</figcaption>
      </figure>
      <figure class="ltx_figure" id="S4.F2">
        <img src="assets/plot.png" alt="plot" />
        <figcaption>Figure 2: Accuracy comparison across benchmarks.</figcaption>
      </figure>
    </body></html>
    """
    parsed = parse_ar5iv_html(html, base_url="https://arxiv.org/html/2612.26424")
    assert [f["id"] for f in parsed["figures"]] == ["S4.F2"]
    assert parsed["figures"][0]["url"] == "https://arxiv.org/html/2612.26424/assets/plot.png"

    from app.services.section_extractor import _FallbackAr5ivParser

    fb = _FallbackAr5ivParser(base_url="https://arxiv.org/html/2612.26424")
    fb.feed(html)
    fb.close()
    assert [f["id"] for f in fb.figures] == ["S4.F2"]


async def test_extract_from_arxiv_id_ar5iv_and_abstract_fallback() -> None:
    def _handler(request: httpx.Request) -> httpx.Response:
        if "2407.08608" in str(request.url):
            return httpx.Response(200, text=SAMPLE_AR5IV_HTML)
        return httpx.Response(404, text="Not Found")

    transport = httpx.MockTransport(_handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        ok = await extract_from_arxiv_id("arXiv:2407.08608v1", client=http_client)
        assert ok["source"] == "arxiv_html"  # native arXiv HTML is tried before ar5iv
        assert len(ok["sections"]) == 3
        assert ok["hero_figure"]["id"] == "S1.F1"

        fallback = await extract_from_arxiv_id(
            "2501.00001",
            abstract="Fallback abstract with 42% accuracy.",
            client=http_client,
        )
        assert fallback["source"] == "abstract_fallback"
        assert fallback["sections"] == [
            {
                "id": "abstract",
                "heading": "Abstract",
                "text": "Fallback abstract with 42% accuracy.",
            }
        ]
        assert fallback["hero_figure"] is None


def _make_sample_card(
    *,
    hook_text: str = "FlashAttention-3 reaches 740 TFLOPs/s and 75% utilization.",
    results_text: str = "Reaches 740 TFLOPs/s on FP16 with 75% utilization.",
    results_quote: str = "FlashAttention-3 reaches 740 TFLOPs/s on FP16 and 1.2 PFLOPs/s on FP8, improving utilization to 75%.",
    audio_script: str = "FlashAttention-3 reaches 740 TFLOPs/s and 75% utilization.",
) -> PaperCardContent:
    return PaperCardContent(
        id=uuid4(),
        paper_id=uuid4(),
        hook=Hook(
            text=hook_text,
            highlight_metric="740",
            citations=[CitationSpan(section="S2", quote=results_quote)],
        ),
        problem=CardLayer(
            bullets=[LayerBullet(lead="Memory bound", text="Standard attention is memory-bandwidth bound on modern accelerators.")],
            citations=[CitationSpan(section="S1", quote="Standard attention is memory-bandwidth bound on modern accelerators.")],
        ),
        method=CardLayer(
            bullets=[LayerBullet(lead="Warp specialization", text="Our warp-specialized kernel overlaps asynchronous tensor core operations with softmax.")],
            citations=[CitationSpan(section="S1", quote="Our warp-specialized kernel overlaps asynchronous tensor core operations with softmax.")],
        ),
        results=ResultsLayer(
            bullets=[LayerBullet(lead="FP16 throughput", text=results_text)],
            citations=[CitationSpan(section="S2", quote=results_quote)],
        ),
        limitations=CardLayer(
            bullets=[LayerBullet(lead="Hardware target", text="Evaluated on H100 GPUs.")],
            citations=[CitationSpan(section="abstract", quote="achieving 1.5x to 2.0x speedup on H100 GPUs.")],
        ),
        audio_script=audio_script,
        verification_status="verified",
    )


def test_grounding_verifier_passes_and_catches_ungrounded_claims() -> None:
    parsed = parse_ar5iv_html(SAMPLE_AR5IV_HTML)
    sections = parsed["sections"]

    valid_card = _make_sample_card()
    ok = verify_card(valid_card, sections)
    assert ok.passed is True
    assert ok.status == "verified"
    assert ok.ungrounded_claims == []

    bad_quote_card = _make_sample_card(
        results_quote="This completely fabricated sentence never appeared in the paper."
    )
    bad_quote = verify_card(bad_quote_card, sections)
    assert bad_quote.passed is False
    assert any("Ungrounded quote" in claim for claim in bad_quote.ungrounded_claims)

    bad_num_card = _make_sample_card(
        hook_text="FlashAttention-3 achieves 99.9% speedup!",
        results_text="Achieves 888 TFLOPs/s on custom hardware.",
        audio_script="Our model reaches 1234 TFLOPs/s.",
    )
    bad_num = verify_card(bad_num_card, sections)
    assert bad_num.passed is False
    assert any("99.9%" in claim for claim in bad_num.ungrounded_claims)
    assert any("888" in claim for claim in bad_num.ungrounded_claims)
    assert any("1234" in claim for claim in bad_num.ungrounded_claims)


async def test_generate_paper_card_offline_flow() -> None:
    parsed = parse_ar5iv_html(SAMPLE_AR5IV_HTML, base_url="https://ar5iv.labs.arxiv.org/html/2407.08608")
    paper_id = uuid4()

    card = await generate_paper_card(
        paper_meta={"id": paper_id, "title": "FlashAttention-3"},
        sections=parsed["sections"],
        figures=parsed["figures"],
        llm_client=None,
    )
    assert card.paper_id == paper_id
    assert card.verification_status == "summary"  # no LLM → extractive summary, never "verified"
    assert card.key_figure_url == "https://ar5iv.labs.arxiv.org/html/2407.08608/assets/arch.png"
    assert len(card.problem.bullets) >= 1
    assert len(card.results.citations) >= 1

    abstract_card = await generate_paper_card(
        paper_meta={
            "id": paper_id,
            "title": "Abstract-Only Paper",
            "abstract": "We propose a compact method with 91.5% accuracy on CIFAR-10.",
        },
        sections=[],
        figures=[],
        llm_client=None,
    )
    # no LLM ran, so nothing was "flagged" (= LLM card failed grounding): it's an extractive summary
    assert abstract_card.verification_status == "summary"
    assert abstract_card.key_figure_url is None


async def test_collections_api_create_list_and_upsert_items(client: AsyncClient) -> None:
    empty_resp = await client.get("/v1/collections")
    assert empty_resp.status_code == 200
    assert empty_resp.json() == {"collections": [], "paper_collections": {}}

    create_resp = await client.post(
        "/v1/collections",
        json={"name": "Attention Kernels", "description": "Fast GPU kernels"},
    )
    assert create_resp.status_code == 201
    collection_id = create_resp.json()["id"]
    assert create_resp.json()["name"] == "Attention Kernels"

    paper_id = str(uuid4())
    item_resp = await client.post(
        f"/v1/collections/{collection_id}/items",
        json={
            "paper_id": paper_id,
            "note_markdown": "## Notes\n- Great FP8 throughput",
            "tags": ["gpu", "attention"],
        },
    )
    assert item_resp.status_code == 200
    assert item_resp.json()["paper_id"] == paper_id
    assert item_resp.json()["tags"] == ["gpu", "attention"]

    # Upsert same paper with updated note and tags
    update_resp = await client.post(
        f"/v1/collections/{collection_id}/items",
        json={
            "paper_id": paper_id,
            "note_markdown": "Updated note",
            "tags": ["fp8"],
        },
    )
    assert update_resp.status_code == 200
    assert update_resp.json()["note_markdown"] == "Updated note"
    assert update_resp.json()["tags"] == ["fp8"]

    list_resp = await client.get("/v1/collections")
    assert list_resp.status_code == 200
    data = list_resp.json()
    assert len(data["collections"]) == 1
    assert len(data["collections"][0]["items"]) == 1
    assert data["paper_collections"] == {paper_id: [collection_id]}

    missing_resp = await client.post(
        f"/v1/collections/{uuid4()}/items",
        json={"paper_id": paper_id, "note_markdown": None, "tags": []},
    )
    assert missing_resp.status_code == 404
