"""Pipeline combining lossless ar5iv parsing with Fireworks minimax-m3p1-flash compact overlay."""

from __future__ import annotations

import json
import re
import uuid
from typing import Any

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.config import settings
from app.schemas import PaperCardContent
from app.services.grounding_verifier import VerificationResult, verify_card
from app.services.paper_parser import ParsedPaperDocument, fetch_and_parse_paper

# 1 first try + up to 2 corrective re-prompts (malformed JSON or ungrounded claims)
MAX_OVERLAY_ATTEMPTS = 3

SYSTEM_PROMPT = """You are a senior research editor building a reading-first digest on top of a lossless research paper.
STRICT RULES:
1. NEVER use marketing fluff or filler phrases such as "novel framework", "paves the way", "comprehensive evaluation", "significantly outperforms", "groundbreaking", or "state-of-the-art" without an exact number.
2. Replace every vague adjective with a specific mechanism, architecture detail, or measured number from the paper.
3. Keep feed triage fields tight:
   - hook_text <= 100 characters (falsifiable delta: what changed)
   - first method bullet <= 160 characters
   - first limitation bullet <= 160 characters
4. For section_guides, generate a substantive, clear compact reading guide for EACH provided section_id (3-4 detailed points per section, 2-3 sentences each), preserving real technical terms and inline $LaTeX$ math where helpful.
5. Choose ALL figures (by figure id) that help explain the paper's architecture, intuition, or results in Compact mode, and write a 1-sentence reason for each selected figure.
6. Extract 4 to 8 domain-specific technical terms from the paper for the first-use glossary (term, plain-English definition, and how this paper uses it).
7. GROUNDING (mandatory): hook_evidence and EVERY problem/method/results/limitations bullet must carry
   "evidence": {"section_id": <one of the provided section ids, or "abstract">, "quote": <8-40 words copied VERBATIM from that section's excerpt>}.
   Never paraphrase inside "quote". Every number you write in hook_text, results bullets, or audio_script must appear in a quoted section.
   If the paper does not support a claim, leave the claim out.
Return ONLY valid JSON matching the requested schema."""


def _build_user_prompt(title: str, doc: ParsedPaperDocument) -> str:
    sec_summaries = []
    for sec in doc.sections[:10]:
        paras = [
            b["text"] for b in sec.original_blocks if b.get("type") == "paragraph"
        ]
        excerpt = " ".join(paras)[:1400]
        sec_summaries.append(
            {
                "section_id": sec.id,
                "number": sec.number,
                "heading": sec.heading,
                "excerpt": excerpt,
            }
        )

    figs = [
        {"id": f.id, "label": f.label, "caption": f.caption[:300]}
        for f in doc.figures[:12]
    ]

    schema_hint = {
        "hook_text": "string (<= 100 chars)",
        "impact_badge": "string (short metric or topic tag, <= 24 chars)",
        "scope_tags": ["string"],
        "abstract_compact": "string (2 crisp sentences)",
        "hook_evidence": {"section_id": "sec-3", "quote": "verbatim sentence fragment"},
        "problem_bullets": [{"lead": "string", "text": "string", "chips": ["string"], "evidence": {"section_id": "sec-1", "quote": "verbatim"}}],
        "method_bullets": [{"lead": "string", "text": "string", "chips": ["string"], "evidence": {"section_id": "sec-2", "quote": "verbatim"}}],
        "results_bullets": [{"lead": "string", "text": "string", "chips": ["string"], "evidence": {"section_id": "sec-4", "quote": "verbatim"}}],
        "metrics": [{"dataset": "string", "metric": "string", "value": "string", "baseline": "string"}],
        "limitations_bullets": [{"lead": "string", "text": "string", "chips": ["string"], "evidence": {"section_id": "sec-5", "quote": "verbatim"}}],
        "audio_script": "string (~80 words spoken brief)",
        "section_guides": [
            {
                "section_id": "sec-1",
                "compact_lead": "1-line subtitle",
                "compact_bullets": [{"lead": "string", "text": "string (2-3 clear sentences with concrete detail and inline $LaTeX$ if relevant)"}],
                "compact_figure_ids": ["fig-1"],
            }
        ],
        "figure_reasons": {"fig-1": "1-sentence reason why this figure is shown in Compact mode"},
        "glossary": [{"term": "string", "definition": "string", "in_paper": "string"}],
        "recall_prompt": "string",
        "recall_answer": "string",
    }

    return json.dumps(
        {
            "title": title,
            "abstract": doc.abstract_original[:2000],
            "sections": sec_summaries,
            "figures": figs,
            "required_json_schema": schema_hint,
        },
        ensure_ascii=False,
    )


async def generate_overlay_with_fireworks(
    title: str, doc: ParsedPaperDocument, feedback: str | None = None
) -> dict[str, Any]:
    if not settings.fireworks_api_key:
        raise RuntimeError("FIREWORKS_API_KEY is not configured")

    url = f"{settings.fireworks_base_url.rstrip('/')}/chat/completions"
    headers = {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Authorization": f"Bearer {settings.fireworks_api_key}",
    }
    payload = {
        "model": settings.fireworks_llm_model,
        "max_tokens": 12000,
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": _build_user_prompt(title, doc)},
        ],
    }
    if feedback:
        payload["messages"].append(
            {
                "role": "user",
                "content": "Your previous answer was rejected by the validator:\n"
                + feedback
                + "\nReturn the COMPLETE corrected JSON. Copy quotes verbatim; drop any claim you cannot quote.",
            }
        )

    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(url, headers=headers, json=payload)
        resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"]

    cleaned = re.sub(r"^```json\s*|\s*```$", "", content.strip())
    return json.loads(cleaned)


class Evidence(BaseModel):
    section_id: str = Field(min_length=1)
    quote: str = Field(min_length=8)


class OverlayBullet(BaseModel):
    model_config = ConfigDict(extra="ignore")
    lead: str
    text: str
    chips: list[str] = Field(default_factory=list)
    evidence: Evidence | None = None


class OverlayMetric(BaseModel):
    model_config = ConfigDict(extra="ignore", coerce_numbers_to_str=True)
    dataset: str = ""
    metric: str = ""
    value: str
    baseline: str | None = None


class OverlayPayload(BaseModel):
    """Strict contract for the LLM overlay; anything else is retried, never stored."""

    model_config = ConfigDict(extra="ignore", coerce_numbers_to_str=True)
    hook_text: str = Field(min_length=1)
    hook_evidence: Evidence | None = None
    impact_badge: str | None = None
    scope_tags: list[str] = Field(default_factory=list)
    abstract_compact: str = ""
    problem_bullets: list[OverlayBullet] = Field(min_length=1)
    method_bullets: list[OverlayBullet] = Field(min_length=1)
    results_bullets: list[OverlayBullet] = Field(min_length=1)
    metrics: list[OverlayMetric] = Field(default_factory=list)
    limitations_bullets: list[OverlayBullet] = Field(min_length=1)
    audio_script: str = ""
    section_guides: list[dict[str, Any]] = Field(default_factory=list)
    figure_reasons: dict[str, Any] = Field(default_factory=dict)
    glossary: list[dict[str, Any]] = Field(default_factory=list)
    recall_prompt: str | None = None
    recall_answer: str | None = None


def grounding_sections(doc: ParsedPaperDocument) -> list[dict[str, str]]:
    """Full section text (not the truncated prompt excerpt) that quotes are checked against."""
    out = [{"id": "abstract", "heading": "Abstract", "text": doc.abstract_original}]
    for sec in doc.sections:
        text = " ".join(
            b.get("text", "") for b in sec.original_blocks if b.get("type") == "paragraph"
        )
        out.append({"id": sec.id, "heading": sec.heading, "text": text})
    return out


def _layer(bullets: list[OverlayBullet]) -> dict[str, Any]:
    top = bullets[:3]
    return {
        "bullets": [b.model_dump(exclude={"evidence"}) for b in top],
        "citations": [
            {"section": b.evidence.section_id, "quote": b.evidence.quote}
            for b in top
            if b.evidence is not None
        ],
    }


def build_grounded_card(
    overlay: OverlayPayload, doc: ParsedPaperDocument, *, was_repaired: bool = False
) -> tuple[dict[str, Any], VerificationResult]:
    """Turn a validated overlay into card layers with citations and verify every claim."""
    card: dict[str, Any] = {
        "hook": {
            "text": overlay.hook_text[:140],
            "highlight_metric": overlay.impact_badge,
            "citations": (
                [{"section": overlay.hook_evidence.section_id, "quote": overlay.hook_evidence.quote}]
                if overlay.hook_evidence
                else []
            ),
        },
        "problem": _layer(overlay.problem_bullets),
        "method": _layer(overlay.method_bullets),
        "results": {
            **_layer(overlay.results_bullets),
            "metrics": [m.model_dump() for m in overlay.metrics[:4]],
        },
        "limitations": _layer(overlay.limitations_bullets),
        "audio_script": overlay.audio_script or overlay.hook_text,
    }
    content = PaperCardContent.model_validate(
        {
            **card,
            "id": uuid.uuid4(),
            "paper_id": uuid.uuid4(),
            "verification_status": "verified",
        }
    )
    uncited = sum(
        len(card[k]["bullets"]) - len(card[k]["citations"])
        for k in ("problem", "method", "results", "limitations")
    )
    verification = verify_card(content, grounding_sections(doc), was_repaired=was_repaired)
    if uncited:
        # a claim with no evidence at all is ungrounded by definition
        verification.ungrounded_claims.append(f"{uncited} bullet(s) without evidence")
        verification.checked_claims += uncited
        verification.passed = False
        verification.status = "abstract_only_fallback"
    return card, verification


async def generate_grounded_overlay(
    title: str, doc: ParsedPaperDocument
) -> tuple[OverlayPayload | None, VerificationResult | None, int]:
    """Validate → verify → re-prompt loop. Returns the best attempt (fewest ungrounded claims)."""
    feedback: str | None = None
    best: tuple[OverlayPayload, VerificationResult] | None = None
    attempts = 0
    for attempts in range(1, MAX_OVERLAY_ATTEMPTS + 1):
        try:
            raw = await generate_overlay_with_fireworks(title, doc, feedback)
            overlay = OverlayPayload.model_validate(raw)
        except (ValidationError, json.JSONDecodeError) as exc:
            feedback = f"Schema errors: {str(exc)[:1500]}"
            continue

        _, verification = build_grounded_card(overlay, doc, was_repaired=attempts > 1)
        if best is None or len(verification.ungrounded_claims) < len(best[1].ungrounded_claims):
            best = (overlay, verification)
        if verification.passed:
            return overlay, verification, attempts
        feedback = "Ungrounded claims:\n- " + "\n- ".join(verification.ungrounded_claims[:20])

    if best is None:
        return None, None, attempts
    return best[0], best[1], attempts


async def process_paper_full_pipeline(
    title: str, arxiv_id: str, fallback_abstract: str = ""
) -> dict[str, Any] | None:
    """Run lossless ar5iv parse + Fireworks compact overlay for one genuine paper."""
    doc = await fetch_and_parse_paper(arxiv_id)
    if not doc or not doc.sections:
        return None

    if not doc.abstract_original and fallback_abstract:
        doc.abstract_original = fallback_abstract

    parsed, verification, attempts = await generate_grounded_overlay(title, doc)
    if parsed is None or verification is None:
        raise RuntimeError(f"overlay failed schema validation after {attempts} attempts")
    grounded_card, verification = build_grounded_card(parsed, doc, was_repaired=attempts > 1)
    overlay = parsed.model_dump()

    guides_by_id = {
        g["section_id"]: g
        for g in overlay.get("section_guides", [])
        if isinstance(g, dict) and "section_id" in g
    }
    fig_reasons = overlay.get("figure_reasons") or {}

    full_document = {
        "source": doc.source,
        "source_url": doc.source_url,
        "scope_tags": overlay.get("scope_tags", [])[:4],
        "abstract_compact": overlay.get("abstract_compact") or overlay.get("hook_text", ""),
        "abstract_original": doc.abstract_original,
        "figures": [
            {
                "id": f.id,
                "label": f.label,
                "url": f.url,
                "caption": f.caption,
                "llm_reason": fig_reasons.get(f.id),
            }
            for f in doc.figures
        ],
        "sections": [
            {
                "id": sec.id,
                "number": sec.number,
                "heading": sec.heading,
                "original_blocks": sec.original_blocks,
                "compact_lead": guides_by_id.get(sec.id, {}).get(
                    "compact_lead", sec.heading
                ),
                "compact_bullets": guides_by_id.get(sec.id, {}).get(
                    "compact_bullets", []
                )[:5],
                "compact_figure_ids": guides_by_id.get(sec.id, {}).get(
                    "compact_figure_ids", []
                ),
            }
            for sec in doc.sections
        ],
        "glossary": overlay.get("glossary", []),
        "recall_prompt": overlay.get("recall_prompt"),
        "recall_answer": overlay.get("recall_answer"),
        "grounding": {
            "score": round(verification.score, 4),
            "checked_claims": verification.checked_claims,
            "ungrounded": verification.ungrounded_claims[:20],
            "attempts": attempts,
            "verifier": "fuzzy-quote+numeric-v1",
        },
    }

    # Pick first LLM-selected figure as hero figure for Feed Card
    selected_fig_ids = [
        fid
        for sec in full_document["sections"]
        for fid in sec.get("compact_figure_ids", [])
    ]
    hero_fig = next(
        (f for f in full_document["figures"] if f["id"] in selected_fig_ids),
        full_document["figures"][0] if full_document["figures"] else None,
    )

    return {
        **grounded_card,
        "key_figure_url": hero_fig["url"] if hero_fig else None,
        "key_figure_caption": hero_fig["caption"] if hero_fig else None,
        "full_document": full_document,
        "model_version": settings.fireworks_llm_model,
        "verification_status": verification.status,
    }
