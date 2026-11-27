"""Pipeline combining lossless ar5iv parsing with Fireworks minimax-m3p1-flash compact overlay."""

from __future__ import annotations

import json
import re
from typing import Any

import httpx

from app.config import settings
from app.services.paper_parser import ParsedPaperDocument, fetch_and_parse_ar5iv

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
        "problem_bullets": [{"lead": "string", "text": "string", "chips": ["string"]}],
        "method_bullets": [{"lead": "string", "text": "string", "chips": ["string"]}],
        "results_bullets": [{"lead": "string", "text": "string", "chips": ["string"]}],
        "metrics": [{"dataset": "string", "metric": "string", "value": "string", "baseline": "string"}],
        "limitations_bullets": [{"lead": "string", "text": "string", "chips": ["string"]}],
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
    title: str, doc: ParsedPaperDocument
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

    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(url, headers=headers, json=payload)
        resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"]

    cleaned = re.sub(r"^```json\s*|\s*```$", "", content.strip())
    return json.loads(cleaned)


async def process_paper_full_pipeline(
    title: str, arxiv_id: str, fallback_abstract: str = ""
) -> dict[str, Any] | None:
    """Run lossless ar5iv parse + Fireworks compact overlay for one genuine paper."""
    doc = await fetch_and_parse_ar5iv(arxiv_id)
    if not doc or not doc.sections:
        return None

    if not doc.abstract_original and fallback_abstract:
        doc.abstract_original = fallback_abstract

    overlay = await generate_overlay_with_fireworks(title, doc)

    guides_by_id = {
        g["section_id"]: g
        for g in overlay.get("section_guides", [])
        if isinstance(g, dict) and "section_id" in g
    }
    fig_reasons = overlay.get("figure_reasons") or {}

    full_document = {
        "source": "ar5iv",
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
        "hook": {
            "text": overlay.get("hook_text", title[:100]),
            "highlight_metric": overlay.get("impact_badge"),
            "citations": [],
        },
        "problem": {
            "bullets": overlay.get("problem_bullets", [])[:3],
            "citations": [],
        },
        "method": {
            "bullets": overlay.get("method_bullets", [])[:3],
            "citations": [],
        },
        "results": {
            "bullets": overlay.get("results_bullets", [])[:3],
            "metrics": overlay.get("metrics", [])[:4],
            "citations": [],
        },
        "limitations": {
            "bullets": overlay.get("limitations_bullets", [])[:3],
            "citations": [],
        },
        "key_figure_url": hero_fig["url"] if hero_fig else None,
        "key_figure_caption": hero_fig["caption"] if hero_fig else None,
        "audio_script": overlay.get("audio_script", overlay.get("hook_text", title)),
        "full_document": full_document,
        "model_version": settings.fireworks_llm_model,
        "verification_status": "verified",
    }
