import inspect
import json
import re
from typing import Any
from uuid import UUID, uuid4

from app.schemas import (
    CardLayer,
    CitationSpan,
    Hook,
    LayerBullet,
    PaperCardContent,
    PaperMeta,
    ResultsLayer,
)
from app.services.grounding_verifier import extract_numeric_tokens, verify_card
from app.services.section_extractor import select_hero_figure

CARD_EXTRACTION_SYSTEM_PROMPT = """You are a scientific paper card extractor for Lekt.
Extract a structured, claim-anchored summary strictly from the provided paper sections.
Rules:
1. Every layer (hook, problem, method, results, limitations) MUST include verbatim CitationSpan quotes from the provided sections.
2. NEVER invent, round, or extrapolate numeric metrics. Every number in hook.text, results.bullets, and audio_script must appear verbatim in a cited section.
3. Keep bullets concise (max 3 per layer) with a short 2-4 word lead phrase.
4. Output valid JSON matching the provided schema."""

CARD_EXTRACTION_JSON_SCHEMA: dict[str, Any] = PaperCardContent.model_json_schema()

_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9])")


def _split_sentences(text: str) -> list[str]:
    cleaned = " ".join(text.split())
    if not cleaned:
        return []
    parts = [s.strip() for s in _SENTENCE_SPLIT_RE.split(cleaned) if s.strip()]
    return parts or [cleaned]


def _make_lead(sentence: str, fallback: str) -> str:
    words = re.findall(r"[A-Za-z0-9%-]+", sentence)
    if not words:
        return fallback
    lead = " ".join(words[:4])
    return lead[:48]


def _pick_section(
    sections: list[dict[str, str]],
    keywords: tuple[str, ...],
    default_index: int = 0,
) -> dict[str, str]:
    for sec in sections:
        haystack = f"{sec.get('id', '')} {sec.get('heading', '')}".lower()
        if any(kw in haystack for kw in keywords):
            if sec.get("text", "").strip():
                return sec
    non_empty = [s for s in sections if s.get("text", "").strip()]
    if not non_empty:
        return {"id": "abstract", "heading": "Abstract", "text": ""}
    return non_empty[min(default_index, len(non_empty) - 1)]


def _build_layer_from_section(
    sec: dict[str, str],
    fallback_lead: str,
    max_bullets: int = 2,
) -> tuple[list[LayerBullet], list[CitationSpan], list[str]]:
    sentences = _split_sentences(sec.get("text", ""))
    selected = sentences[:max_bullets] if sentences else [sec.get("heading", fallback_lead)]
    sec_ref = sec.get("id") or sec.get("heading") or "abstract"

    bullets: list[LayerBullet] = []
    citations: list[CitationSpan] = []
    for sent in selected:
        bullets.append(
            LayerBullet(
                lead=_make_lead(sent, fallback_lead),
                text=sent,
                chips=[],
            )
        )
        citations.append(CitationSpan(section=sec_ref, quote=sent))
    return bullets, citations, selected


def _deterministic_card(
    paper_id: UUID,
    title: str,
    sections: list[dict[str, str]],
    figures: list[dict[str, Any]],
) -> PaperCardContent:
    problem_sec = _pick_section(
        sections, ("intro", "problem", "background", "motivation", "abstract"), 0
    )
    method_sec = _pick_section(
        sections, ("method", "approach", "architecture", "model", "design"), 1
    )
    results_sec = _pick_section(
        sections, ("result", "experiment", "evaluation", "benchmark"), 2
    )
    limits_sec = _pick_section(
        sections, ("limitation", "discussion", "conclusion", "future"), 3
    )

    prob_bullets, prob_cites, prob_sents = _build_layer_from_section(
        problem_sec, "Problem context"
    )
    meth_bullets, meth_cites, _ = _build_layer_from_section(
        method_sec, "Core method"
    )
    res_bullets, res_cites, res_sents = _build_layer_from_section(
        results_sec, "Key results"
    )
    lim_bullets, lim_cites, _ = _build_layer_from_section(
        limits_sec, "Scope and limits", max_bullets=1
    )

    hook_sec = results_sec if res_sents else problem_sec
    hook_sents = res_sents if res_sents else prob_sents
    hook_quote = hook_sents[0] if hook_sents else title
    hook_tokens = extract_numeric_tokens(hook_quote)
    hook = Hook(
        text=hook_quote,
        highlight_metric=hook_tokens[0] if hook_tokens else None,
        citations=[
            CitationSpan(
                section=hook_sec.get("id") or hook_sec.get("heading") or "abstract",
                quote=hook_quote,
            )
        ],
    )

    hero = select_hero_figure(figures)
    script_parts = [title]
    if prob_sents:
        script_parts.append(prob_sents[0])
    if res_sents and res_sents[0] not in script_parts:
        script_parts.append(res_sents[0])
    audio_script = " ".join(script_parts)

    return PaperCardContent(
        id=uuid4(),
        paper_id=paper_id,
        impact_badge=None,
        hook=hook,
        problem=CardLayer(bullets=prob_bullets, citations=prob_cites),
        method=CardLayer(bullets=meth_bullets, citations=meth_cites),
        results=ResultsLayer(bullets=res_bullets, citations=res_cites, metrics=[]),
        limitations=CardLayer(bullets=lim_bullets, citations=lim_cites),
        key_figure_url=hero["url"] if hero else None,
        key_figure_caption=hero["caption"] if hero else None,
        audio_script=audio_script,
        audio_url=None,
        audio_duration_sec=58,
        verification_status="verified",
    )


async def _call_llm_client(
    llm_client: Any,
    paper_id: UUID,
    title: str,
    sections: list[dict[str, str]],
    figures: list[dict[str, Any]],
) -> PaperCardContent:
    payload = {
        "paper_id": str(paper_id),
        "title": title,
        "sections": sections,
        "figures": figures,
    }
    if hasattr(llm_client, "generate_card"):
        raw = llm_client.generate_card(
            system_prompt=CARD_EXTRACTION_SYSTEM_PROMPT,
            schema=CARD_EXTRACTION_JSON_SCHEMA,
            context=payload,
        )
    elif callable(llm_client):
        raw = llm_client(
            system_prompt=CARD_EXTRACTION_SYSTEM_PROMPT,
            schema=CARD_EXTRACTION_JSON_SCHEMA,
            context=payload,
        )
    else:
        raise TypeError("llm_client must be callable or define generate_card(...)")

    if inspect.isawaitable(raw):
        raw = await raw
    if isinstance(raw, PaperCardContent):
        return raw
    if isinstance(raw, str):
        raw = json.loads(raw)
    return PaperCardContent.model_validate(raw)


async def generate_paper_card(
    paper_meta: PaperMeta | dict[str, Any],
    sections: list[dict[str, str]],
    figures: list[dict[str, Any]],
    llm_client: Any = None,
) -> PaperCardContent:
    """Generate a claim-anchored PaperCardContent and run deterministic grounding verification."""
    if isinstance(paper_meta, PaperMeta):
        paper_id = paper_meta.id
        title = paper_meta.title
        abstract = None
    else:
        raw_id = paper_meta.get("id") or paper_meta.get("paper_id") or uuid4()
        paper_id = raw_id if isinstance(raw_id, UUID) else UUID(str(raw_id))
        title = str(paper_meta.get("title") or "Untitled Paper")
        abstract = paper_meta.get("abstract")

    working_sections = list(sections)
    if not working_sections and abstract:
        working_sections = [
            {"id": "abstract", "heading": "Abstract", "text": str(abstract)}
        ]

    is_abstract_only = (
        len(working_sections) <= 1
        and all(
            (s.get("id") or "").lower() == "abstract"
            or (s.get("heading") or "").lower() == "abstract"
            for s in working_sections
        )
    )

    if llm_client is None:
        card = _deterministic_card(paper_id, title, working_sections, figures)
    else:
        card = await _call_llm_client(
            llm_client, paper_id, title, working_sections, figures
        )

    verification = verify_card(
        card,
        working_sections,
        abstract_only=is_abstract_only,
    )
    card.verification_status = verification.status
    return card
