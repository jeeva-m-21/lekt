import inspect
import json
import re
from typing import Any
from uuid import UUID, uuid4

import httpx

from app.config import settings

from app.schemas import (
    CardLayer,
    CitationSpan,
    Hook,
    LayerBullet,
    PaperCardContent,
    PaperMeta,
    ResultsLayer,
)
from app.services.card_quality import card_quality_issues
from app.services.grounding_verifier import extract_numeric_tokens, verify_card
from app.services.section_extractor import select_hero_figure
from app.services.reading_time import audio_seconds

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


_METHOD_RE = re.compile(
    r"\b(we (propose|present|introduce|develop|design|build|describe|formulate)|"
    r"this (paper|work|study) (proposes|presents|introduces|develops)|"
    r"(our|the proposed) (method|approach|framework|model|system|algorithm))\b",
    re.IGNORECASE,
)
_RESULT_RE = re.compile(
    r"\d+(?:\.\d+)?\s?(?:x|×|%)|\b(outperform\w*|achiev\w*|improv\w*|reduc\w*|faster|speedup|"
    r"surpass\w*|state-of-the-art|accuracy|experiments? (show|demonstrate)|results? (show|demonstrate)|"
    r"we (show|find|demonstrate|observe))\b",
    re.IGNORECASE,
)
_LIMIT_RE = re.compile(
    r"^(however|but|although|unfortunately)\b|\blimitation|\blimited to\b|\bfuture work\b|\bwe leave\b",
    re.IGNORECASE,
)
_METRIC_RE = re.compile(r"\d+(?:\.\d+)?\s?(?:x|×|%)")
_JUNK_RE = re.compile(r"https?://|@\w+\.|\b(university|institute|corresponding author)\b", re.IGNORECASE)
_HEADING_START_RE = re.compile(r"^\s*(\d+(\.\d+)*|[IVX]+\.)\s+[A-Z]")
_LAYER_LEADS = {"problem": "Problem", "method": "Approach", "results": "Finding", "limitations": "Caveat"}


def _usable(sentence: str) -> bool:
    words = sentence.split()
    return 5 <= len(words) <= 70 and not _JUNK_RE.search(sentence) and not _HEADING_START_RE.match(sentence)


def classify_abstract(abstract: str) -> dict[str, list[str]]:
    """Assign each abstract sentence to exactly one PMRC layer (abstracts follow that order)."""
    parts: dict[str, list[str]] = {k: [] for k in _LAYER_LEADS}
    seen_method = False
    for sent in (s for s in _split_sentences(abstract) if _usable(s)):
        if _LIMIT_RE.search(sent):
            layer = "limitations"
        elif _METHOD_RE.search(sent):
            layer, seen_method = "method", True
        elif _RESULT_RE.search(sent) and (seen_method or parts["problem"]):
            layer = "results"
        else:
            layer = "method" if seen_method else "problem"
        parts[layer].append(sent)
    return parts


_HEADING_LAYERS = (
    ("limitations", ("limitation", "discussion", "conclusion", "future work", "broader impact")),
    ("results", ("result", "experiment", "evaluation", "benchmark", "ablation", "analysis")),
    ("method", ("method", "approach", "architecture", "model", "design", "framework", "algorithm")),
    ("problem", ("intro", "background", "motivation", "problem", "related")),
)


def classify_sections(sections: list[dict[str, str]]) -> dict[str, list[str]]:
    """PMRC sentences from full-paper sections: the heading decides the layer when it says
    something ("4 Experiments" → results); otherwise the abstract heuristic is used."""
    parts: dict[str, list[str]] = {k: [] for k in _LAYER_LEADS}
    seen: set[str] = set()
    for sec in sections:
        heading = str(sec.get("heading") or sec.get("id") or "").lower()
        layer = next((name for name, keys in _HEADING_LAYERS if any(k in heading for k in keys)), None)
        text = str(sec.get("text") or "")
        if layer is None:
            found = classify_abstract(text)
        else:
            found = {layer: [s for s in _split_sentences(text) if _usable(s)]}
        for name, sents in found.items():
            for sent in sents:
                if sent not in seen:
                    seen.add(sent)
                    parts[name].append(sent)
    return parts


def _abstract_card(
    paper_id: UUID, title: str, abstract: str, figures: list[dict[str, Any]],
    parts: dict[str, list[str]] | None = None,
) -> PaperCardContent | None:
    """Extractive card from the arXiv abstract (or pre-classified section sentences): clean text,
    each sentence used once."""
    parts = parts if parts is not None else classify_abstract(abstract)
    if sum(len(v) for v in parts.values()) < 2:
        return None

    hook_text = (parts["method"] or parts["results"] or parts["problem"])[0]

    def layer(name: str, cap: int = 2) -> tuple[list[LayerBullet], list[CitationSpan]]:
        sents = [s for s in parts[name] if s != hook_text][:cap]  # the hook is shown once, on top
        bullets = [LayerBullet(lead=_LAYER_LEADS[name], text=s, chips=[]) for s in sents]
        return bullets, [CitationSpan(section="abstract", quote=s) for s in sents]

    metric_src = " ".join(parts["results"] + [hook_text])
    metric = _METRIC_RE.search(metric_src)
    tokens = extract_numeric_tokens(metric_src)
    prob, prob_c = layer("problem")
    meth, meth_c = layer("method")
    res, res_c = layer("results")
    lim, lim_c = layer("limitations", cap=1)
    hero = select_hero_figure(figures)
    script = " ".join(dict.fromkeys([*parts["problem"][:1], hook_text, *parts["results"][:1]]))
    return PaperCardContent(
        id=uuid4(),
        paper_id=paper_id,
        impact_badge=None,
        hook=Hook(
            text=hook_text,
            highlight_metric=metric.group(0).replace(" ", "") if metric else (tokens[0] if tokens else None),
            citations=[CitationSpan(section="abstract", quote=hook_text)],
        ),
        problem=CardLayer(bullets=prob, citations=prob_c),
        method=CardLayer(bullets=meth, citations=meth_c),
        results=ResultsLayer(bullets=res, citations=res_c, metrics=[]),
        limitations=CardLayer(bullets=lim, citations=lim_c),
        key_figure_url=hero["url"] if hero else None,
        key_figure_caption=hero["caption"] if hero else None,
        audio_script=script or title,
        audio_url=None,
        audio_duration_sec=audio_seconds(script or title),
        verification_status="verified",
    )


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
        audio_duration_sec=audio_seconds(audio_script),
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

    def fallback() -> PaperCardContent:
        """Best non-LLM card that passes the quality gate (card_quality.py). Order: the clean arXiv
        abstract; clean sentences salvaged from the section text (PDF/HTML extraction starts with the
        title, authors, affiliations, figure labels and numbered headings); the old section-picker."""
        candidates: list[PaperCardContent] = []
        if abstract:
            card = _abstract_card(paper_id, title, str(abstract), figures)
            if card is not None:
                if not any((s.get("id") or "").lower() == "abstract" for s in working_sections):
                    working_sections.insert(0, {"id": "abstract", "heading": "Abstract", "text": str(abstract)})
                candidates.append(card)
        if not candidates:
            # salvage clean sentences across all sections (in paper order), cite each one's section
            card = _abstract_card(paper_id, title, "", figures, parts=classify_sections(working_sections))
            if card is not None:
                for cit in [card.hook.citations, card.problem.citations, card.method.citations,
                            card.results.citations, card.limitations.citations]:
                    for c in cit:
                        c.section = next(
                            (sec.get("id") or sec.get("heading") or "abstract"
                             for sec in working_sections if c.quote in str(sec.get("text") or "")),
                            "abstract",
                        )
                candidates.append(card)
            candidates.append(_deterministic_card(paper_id, title, working_sections, figures))
        best = min(candidates, key=lambda c: len(card_quality_issues(c.model_dump())))
        best.verification_status = "summary"
        return best

    card: PaperCardContent | None = None
    if llm_client is not None:
        try:
            card = await _call_llm_client(
                llm_client, paper_id, title, working_sections, figures
            )
        except Exception:
            card = None
        if card is not None and card_quality_issues(card.model_dump()):
            card = None  # an LLM card that isn't a card (echoed front matter, fragments) is worse than a summary
    if card is None:
        return fallback()

    verification = verify_card(
        card,
        working_sections,
        abstract_only=is_abstract_only,
    )
    card.verification_status = verification.status
    return card


class FireworksCardLLMClient:
    """OpenAI-compatible Fireworks AI client for PaperCardContent extraction."""

    def __init__(
        self,
        api_key: str | None = None,
        model: str | None = None,
        base_url: str | None = None,
    ) -> None:
        self.api_key = api_key or settings.fireworks_api_key
        self.model = model or settings.fireworks_llm_model
        self.base_url = (base_url or settings.fireworks_base_url).rstrip("/")

    async def generate_card(
        self,
        *,
        system_prompt: str,
        schema: dict[str, Any],
        context: dict[str, Any],
    ) -> dict[str, Any]:
        if not self.api_key:
            raise ValueError("FIREWORKS_API_KEY is not configured")

        # Keep context compact so fast models produce clean JSON
        compact_sections = [
            {
                "id": s.get("id", "sec"),
                "heading": s.get("heading", "Section"),
                "text": str(s.get("text", ""))[:3500],
            }
            for s in (context.get("sections") or [])[:5]
        ]
        user_msg = (
            f"Paper ID: {context['paper_id']}\n"
            f"Title: {context['title']}\n"
            f"Sections: {json.dumps(compact_sections, ensure_ascii=False)}\n"
            f"Figures: {json.dumps((context.get('figures') or [])[:3], ensure_ascii=False)}\n\n"
            "Return ONLY a valid JSON object matching this exact structure:\n"
            "{\n"
            '  "paper_id": "<Paper ID>",\n'
            '  "impact_badge": "short 2-4 word badge or null",\n'
            '  "hook": {"text": "1-2 sentence punchy summary", "highlight_metric": "metric or null", "citation": {"section_id": "...", "quote": "verbatim quote"}},\n'
            '  "problem": {"bullets": [{"lead": "2-4 words", "text": "concise sentence"}], "citations": [{"section_id": "...", "quote": "verbatim quote"}]},\n'
            '  "method": {"bullets": [{"lead": "2-4 words", "text": "concise sentence"}], "citations": [{"section_id": "...", "quote": "verbatim quote"}]},\n'
            '  "results": {"bullets": [{"lead": "2-4 words", "text": "concise sentence"}], "metrics": [], "citations": [{"section_id": "...", "quote": "verbatim quote"}]},\n'
            '  "limitations": {"bullets": [{"lead": "2-4 words", "text": "concise sentence"}], "citations": [{"section_id": "...", "quote": "verbatim quote"}]},\n'
            '  "audio_script": "45-60s spoken script",\n'
            '  "audio_duration_sec": 55,\n'
            '  "verification_status": "verified"\n'
            "}"
        )

        timeout = httpx.Timeout(settings.fireworks_timeout_seconds, connect=15.0)
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(
                f"{self.base_url}/chat/completions",
                headers={
                    "Authorization": f"Bearer {self.api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": self.model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_msg},
                    ],
                    "response_format": {"type": "json_object"},
                    "max_tokens": 4096,
                    "temperature": 0.2,
                    # reasoning model: uncapped thinking eats the 4096-token budget → truncated JSON
                    "reasoning_effort": settings.fireworks_reasoning_effort,
                },
            )
            resp.raise_for_status()
            data = resp.json()

        content = data["choices"][0]["message"]["content"].strip()
        if content.startswith("```"):
            content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content, flags=re.DOTALL).strip()
        parsed = json.loads(content)
        parsed.setdefault("paper_id", context["paper_id"])
        parsed.setdefault("id", str(uuid4()))
        parsed.setdefault("verification_status", "verified")
        hero = select_hero_figure(context.get("figures") or [])
        if hero:
            parsed.setdefault("key_figure_url", hero.get("url"))
            parsed.setdefault("key_figure_caption", hero.get("caption"))
        return parsed
