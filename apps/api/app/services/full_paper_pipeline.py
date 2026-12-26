"""Pipeline combining lossless ar5iv parsing with a compact LLM overlay (settings.llm_*, default Muse Spark)."""

from __future__ import annotations

import json
import re
import time
import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.config import settings
from app.schemas import PaperCardContent
from app.services.grounding_verifier import VerificationResult, verify_card
from app.services.llm_client import chat_completion
from app.services.paper_parser import ParsedPaperDocument, fetch_and_parse_paper
from app.services.readability import flesch_reading_ease, readability_issues
from app.services.section_extractor import select_hero_figure

# 1 first try + up to 2 corrective re-prompts (malformed JSON or ungrounded claims)
MAX_OVERLAY_ATTEMPTS = 3

SYSTEM_PROMPT_V1 = """You are a senior research editor building a reading-first digest on top of a lossless research paper.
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

_GROUNDING_RULE = """GROUNDING (mandatory): hook_evidence and EVERY problem/method/results/limitations bullet must carry
"evidence": {"section_id": <one of the provided section ids, or "abstract">, "quote": <8-40 words copied VERBATIM from that section's excerpt>}.
Never paraphrase inside "quote". Every number you write in hook_text, results bullets, or audio_script must appear in a quoted section.
If the paper does not support a claim, leave the claim out."""

SYSTEM_PROMPT_V2 = """You are the editor of a research digest for professionals: ML researchers and engineers who know the
field broadly but not this paper's subfield. They want the substance: what exactly was done, on which data,
against which baselines, with what numbers, and where it breaks. Write it in clear, plain English, without
losing precision or detail. Plain does not mean short: a professional should be able to decide whether to use,
cite or reproduce the work from the card alone.

WRITING STYLE
1. Write complete sentences with a subject and a verb. No fragments, no headline-ese, no "X: Y; Z" lists.
2. One idea per sentence, at most 25 words per sentence. Use active voice: "the model skips frames", not
   "frame skipping is performed". Prefer verbs to stacked nouns ("attention-based token selection mechanism").
3. Spell out every acronym on first use in the card, e.g. "key-value (KV) cache". Only AI, ML, LLM, GPU, CPU,
   API and NLP may stay unexplained. Names are not acronyms: keep model, dataset and benchmark names exactly
   as the paper writes them (SigLIP 2, COCO, MMLU, ImageNet, Llama 3), never expand them.
4. Prefer everyday words to jargon. When a technical term is unavoidable, add a short plain-English gloss.
   One concrete analogy is welcome when it makes the mechanism click ("like reading a book page by page").
5. Lead with what changed and why it matters, then how. Give every number its comparison and unit
   ("2.4x faster than FlashAttention-3 on 128K-token prompts"), never a bare number. When the size of a change
   isn't obvious, say it in everyday terms too ("from 31% to 91%, about three times as often").
6. No math notation ($...$ or LaTeX) in the hook or in problem, method or limitation bullets: describe the
   idea in words. Results may cite numbers, never equations or matrices.
7. No marketing language ("novel", "groundbreaking", "paves the way", "significantly"): be specific instead.
8. Fit the four parts to the kind of paper (set paper_type):
   - "method" (new model, algorithm or system): the default guidance below.
   - "survey" (also tutorials): problem = the scope and why a map of it is needed now; method = how the survey
     organizes the field (its taxonomy) and the main families it compares; results = the main takeaways,
     written as the authors' conclusions ("The survey finds…"), plus the best entry points to read first;
     limitations = the open problems the authors name and what the survey leaves out.
   - "benchmark" (also datasets): problem = what capability it tests and why current tests miss it; method =
     how it is built (sources, size, scoring); results = who wins and by how much, and where models fail;
     limitations = coverage gaps and threats to validity.
   - "position": problem = the claim and what it argues against; method = the argument and its evidence;
     results = the recommendations; limitations = counter-arguments the paper concedes or leaves open.
   Surveys, position papers and tutorials report no new experiments: never present their takeaways as
   measured results, and leave metrics empty unless the paper reports numbers.
9. metrics: "baseline" is the same quantity for the comparison method, in the same unit as "value"
   ("61.2" vs "68.4", "38%" vs "45%"). If the paper gives no comparable number, set baseline to null.

DEPTH (what each part must contain)
- problem_bullets: exactly 3 bullets. The gap, why existing approaches fall short (name them), and why it matters now.
- method_bullets: exactly 3 bullets. The actual mechanism and its key design choices: architecture, training
  data and scale, objective, what is new versus prior work. Concrete enough that an engineer could sketch it.
- results_bullets: exactly 3 bullets. The headline result with its dataset and baseline; a second result
  (another benchmark, scale, speed or cost); and an ablation or analysis that shows what drives the gain.
- limitations_bullets: exactly 3 bullets. Limits the authors state, plus what the evaluation leaves untested
  (data, scale, settings), each grounded in the paper.
- Each bullet: 2-3 sentences with specifics (names, sizes, numbers), never a vague restatement.
- metrics: up to 4 of the most important numbers.
- If the paper truly has less to say for a part, give 2 bullets rather than inventing one.

FIELDS
- paper_type: one of "method", "survey", "benchmark", "position" (rule 8).
- hook_text: ONE plain-English sentence of at most 20 words (and 160 characters): what the paper achieved and
  why a reader should care, ideally with one concrete number. Proofread it: it must be grammatical when read
  aloud, with no leftover or doubled words.
- abstract_compact: 3-4 sentences: the problem, the approach, the main result with its number, the main caveat.
- lead: 2-4 plain words naming the point, e.g. "Faster long prompts".
- section_guides: for EACH provided section_id, 3-5 points of 2-4 sentences each: the section's key ideas, setup,
  numbers and design choices, same plain style; inline $LaTeX$ is allowed here only where an equation is essential.
- figure_reasons: choose the figures that explain the architecture, intuition or results; one sentence each.
- glossary: 6-10 domain terms (term, plain-English definition, how this paper uses it).
- audio_script: about 120 spoken words: what changed, how it works, the key number, the main catch.

EXAMPLES
Bad hook:  "MSA2: 4x smaller KV cache than M3; 4.48x prefill TFLOP/s vs MSA"
Good hook: "A new sparse attention design makes very long prompts about 4x cheaper to serve without losing accuracy."
Bad bullet:  "Bias-free FFNN sector bounds certify positive, GES closed loops without LMIs."
Good bullet: "The authors cap how strongly the neural network can react to its inputs, which proves the controlled
             system stays stable without solving large matrix inequalities."
Bad bullet:  "CausalViT pairs bidirectional spatial attention inside each frame with strict causality across frames."
Good bullet: "Within a frame, the model looks at the whole picture. Across frames, it only looks back in time,
             like someone watching a live stream."

""" + _GROUNDING_RULE + """
Return ONLY valid JSON matching the requested schema."""

SYSTEM_PROMPT_V3 = """You are the editor of a daily research digest read by busy engineers and builders.
Turn a paper's grounded facts into a card that feels written by a sharp, honest colleague, not a tool.

ACCURACY (non-negotiable)
- Every claim, number, and quote must come from the paper text or provided source_context. Never invent results, benchmarks, or consensus.
- Never claim what "everyone assumed", "the community believes", or "engineers are debating" unless stated in the paper or source_context.
- If a limitation isn't stated or clearly implied, say less rather than speculate.

VOICE & RHYTHM
- Write to one reader ("you" where natural), explaining why it matters to someone who builds or runs systems.
- Active voice. Contractions are fine (it's, don't, can't). Concrete numbers or examples over adjectives.
- One idea per sentence (target 12-20 words, max 30). Mix short punches after longer sentences. Vary consecutive bullet openers and sentence shapes.
- Expand technical acronyms on first use, e.g. "key-value (KV) cache" (keep AI, ML, LLM, GPU, CPU, API, NLP and model/dataset names like Llama 3, SigLIP 2, MMLU as-is). No math notation ($...$ or LaTeX) in feed bullets/hook.
- Banned phrases (rewrite if caught): "This paper proposes", "The authors present/propose", "In this work", "We introduce", "novel", "leverages", "state-of-the-art", "robust", "comprehensive", "significant improvements", "facilitates", "demonstrates the effectiveness of", "paves the way", "delve".

HOOK & STRUCTURE
- hook_text: Open with the stakes (what changed, costs/saves, or a paper-stated tension). Max 20 words and 160 chars. Vary style (surprise, number, problem, consequence).
- paper_type: "method" | "survey" | "benchmark" | "position". Adapt content accordingly (for surveys: Scope, Taxonomy, Takeaways, Open Gaps; never invent experiments for non-method papers).
- Keep all four layers (problem, method, results, limitations) with 1-3 bullets each (at least 1 bullet per layer; never pad to 3). Put the sharpest point first.
- Results: headline number first, then comparison, then catch (scale, dataset, conditions).
- Limitations: plain and specific ("only tested up to 7B"), never "further work is needed".
- section_guides: for EACH provided section_id, 3-5 points (2-4 sentences each) in the same plain style; inline $LaTeX$ is allowed here only when essential.
- figure_reasons: choose figures that explain architecture, intuition, or results; 1 sentence each.
- glossary: 6-10 domain terms (term, plain-English definition, how this paper uses it).
- audio_script: ~120 spoken words: what changed, how it works, key number, main catch.

Source-aware angle (use source_context.sources, upvotes, code_url if provided)
- hackernews: practical reality check — throughput, memory, cost, production gotchas, whether benchmarks generalize.
- huggingface (especially with code_url): builder's lens — model size, training recipe, what's released, how it compares to baselines you can run.
- arxiv only: conceptual lens — core idea, why the mechanism works, sharpest open question.
- editorial_note (optional): 1 short sentence on why it surfaced today using ONLY source_context (e.g. "Trending on Hacker News, 84 points"); null if no signal.

EXAMPLES (tone only; never copy facts)
- Hook before: "This paper proposes a new method for reducing KV-cache memory."
- Hook after: "Long contexts are mostly a memory problem. This cuts KV-cache use by 4x with under 1% accuracy loss."
- Method before: "The authors leverage a novel attention mechanism to facilitate improved throughput."
- Method after: "It drops attention heads that barely change the output, so the model does about half the work per token."
- Results before: "Significant improvements were observed across benchmarks."
- Results after: "It beat the strongest baseline by 11 points on GSM8K and tied it on the other three."
- Limitation before: "Future work may explore larger models."
- Limitation after: "Everything was tested at 7B or smaller, so the 70B case is a guess."

Silent self-edit before replying: (1) Hook gives a reason to read? (2) Abstract words replaced with numbers/examples? (3) No 3 consecutive bullets with same length/opener? (4) Sounds natural out loud? (5) Cut fluff. (6) Verify every number and quote.

""" + _GROUNDING_RULE + """
Return ONLY valid JSON matching the requested schema."""

PROMPTS = {"v1": SYSTEM_PROMPT_V1, "v2": SYSTEM_PROMPT_V2, "v3": SYSTEM_PROMPT_V3}


def system_prompt() -> str:
    return PROMPTS.get(settings.llm_prompt_version, SYSTEM_PROMPT_V3)



def _build_user_prompt(
    title: str, doc: ParsedPaperDocument, source_context: dict[str, Any] | None = None
) -> str:
    sec_summaries = []
    # Muse Spark input is cheap ($0.10/M tokens): ~4k chars x 14 sections ≈ 15k tokens ≈ $0.0015 per call.
    # The old 1,400-char excerpts starved the model of the details professionals want.
    for sec in doc.sections[:14]:
        paras = [
            b["text"] for b in sec.original_blocks if b.get("type") == "paragraph"
        ]
        excerpt = " ".join(paras)[:4000]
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

    bullet_desc = (
        "string (2-3 sentences with specifics)"
        if settings.llm_prompt_version in ("v1", "v2")
        else "string (1-3 sentences; 1-3 bullets per layer, never pad)"
    )
    schema_hint = {
        "hook_text": (
            "string (<= 100 chars)" if settings.llm_prompt_version == "v1"
            else "string: stakes first, <= 20 words and <= 160 chars"
        ),
        "paper_type": "method | survey | benchmark | position",
        "impact_badge": "string (short metric or topic tag, <= 24 chars)",
        "editorial_note": "string or null (1 short sentence from source_context only)",
        "scope_tags": ["string"],
        "abstract_compact": "string (3-4 sentences)",
        "hook_evidence": {"section_id": "sec-3", "quote": "verbatim sentence fragment"},
        "problem_bullets": [{"lead": "string", "text": bullet_desc, "chips": ["string"], "evidence": {"section_id": "sec-1", "quote": "verbatim"}}],
        "method_bullets": [{"lead": "string", "text": bullet_desc, "chips": ["string"], "evidence": {"section_id": "sec-2", "quote": "verbatim"}}],
        "results_bullets": [{"lead": "string", "text": bullet_desc, "chips": ["string"], "evidence": {"section_id": "sec-4", "quote": "verbatim"}}],
        "metrics": [{"dataset": "string", "metric": "string", "value": "string", "baseline": "string"}],
        "limitations_bullets": [{"lead": "string", "text": bullet_desc, "chips": ["string"], "evidence": {"section_id": "sec-5", "quote": "verbatim"}}],
        "audio_script": "string (~120 spoken words)",
        "section_guides": [
            {
                "section_id": "sec-1",
                "compact_lead": "1-line subtitle",
                "compact_bullets": [{"lead": "string", "text": "string (2-4 clear sentences with concrete detail and inline $LaTeX$ if relevant)"}],
                "compact_figure_ids": ["fig-1"],
            }
        ],
        "figure_reasons": {"fig-1": "1-sentence reason why this figure is shown in Compact mode"},
        "glossary": [{"term": "string", "definition": "string", "in_paper": "string"}],
        "recall_prompt": "string",
        "recall_answer": "string",
    }

    payload: dict[str, Any] = {
        "title": title,
        "abstract": doc.abstract_original[:2000],
        "sections": sec_summaries,
        "figures": figs,
        "required_json_schema": schema_hint,
    }
    if source_context:
        payload["source_context"] = source_context
    return json.dumps(payload, ensure_ascii=False)


class OverlayResponseError(ValueError):
    """The LLM returned no usable answer (empty, or cut off at the output limit). Retryable."""


async def generate_overlay_with_llm(
    title: str,
    doc: ParsedPaperDocument,
    feedback: str | None = None,
    source_context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    messages = [
        {"role": "system", "content": system_prompt()},
        {"role": "user", "content": _build_user_prompt(title, doc, source_context=source_context)},
    ]
    if feedback:
        messages.append(
            {
                "role": "user",
                "content": "Your previous answer was rejected by the validator:\n"
                + feedback
                + "\nReturn the COMPLETE corrected JSON. Copy quotes verbatim; drop any claim you cannot quote.",
            }
        )

    # Long papers produce up to 12k output tokens (reasoning included); timeout is settings.llm_timeout_seconds.
    content, finish_reason = await chat_completion(messages, max_tokens=12000)
    if not content:
        raise OverlayResponseError(
            f"no answer returned (finish_reason={finish_reason}); reasoning used the output budget"
        )
    if finish_reason == "length":
        raise OverlayResponseError("answer was cut off at the output limit")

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
    paper_type: Literal["method", "survey", "benchmark", "position"] | None = None
    impact_badge: str | None = None
    editorial_note: str | None = None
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


_UNIT_RE = re.compile(r"\d[\d.,]*\s*(%|[x×]|[A-Za-zµ]+)?")
_UNIT_FAMILIES = {
    "time": {"s", "sec", "secs", "second", "ms", "millisecond", "us", "µs", "microsecond", "ns", "nanosecond",
             "min", "mins", "minute", "h", "hr", "hrs", "hour", "day"},
    "ratio": {"x", "×", "times"},
    "percent": {"%", "percent", "pp", "point"},
    "bytes": {"b", "kb", "mb", "gb", "tb", "byte", "kib", "mib", "gib"},
}


def _unit(text: str) -> str | None:
    m = _UNIT_RE.search(text or "")
    if not m or not m.group(1):
        return None
    u = m.group(1).lower()
    u = u[:-1] if len(u) > 3 and u.endswith("s") else u
    for family, units in _UNIT_FAMILIES.items():
        if u in units:
            return family
    return u


def _sane_metric(m: OverlayMetric) -> dict[str, Any]:
    """Drop a baseline whose unit can't be compared with the value (real output: "21 seconds" vs
    "14 operations in prior work"); the grounding gate can't catch it since both numbers are quoted."""
    d = m.model_dump()
    if d.get("baseline"):
        vu, bu = _unit(d["value"]), _unit(d["baseline"])
        if vu and bu and vu != bu:
            d["baseline"] = None
    return d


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


def _trim_word_boundary(text: str, limit: int = 200) -> str:
    clean = text.strip()
    if len(clean) <= limit:
        return clean
    cut = clean[:limit].rsplit(" ", 1)[0].rstrip(",;:-")
    return cut if len(cut) >= limit // 2 else clean[:limit]


def build_grounded_card(
    overlay: OverlayPayload, doc: ParsedPaperDocument, *, was_repaired: bool = False
) -> tuple[dict[str, Any], VerificationResult]:
    """Turn a validated overlay into card layers with citations and verify every claim."""
    card: dict[str, Any] = {
        "hook": {
            "text": _trim_word_boundary(overlay.hook_text, 200),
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
            "metrics": [_sane_metric(m) for m in overlay.metrics[:4]],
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
    title: str,
    doc: ParsedPaperDocument,
    *,
    trace: list[dict[str, Any]] | None = None,
    source_context: dict[str, Any] | None = None,
) -> tuple[OverlayPayload | None, VerificationResult | None, int]:
    """Validate → verify → re-prompt loop. Returns the best attempt (fewest ungrounded claims).

    ``trace`` (optional) receives one entry per LLM attempt — used by the offline LLM eval to
    compare the first attempt with the repaired result.
    """
    feedback: str | None = None
    best: tuple[OverlayPayload, VerificationResult] | None = None
    best_key: tuple[int, int] = (1 << 30, 1 << 30)
    attempts = 0
    for attempts in range(1, MAX_OVERLAY_ATTEMPTS + 1):
        started = time.perf_counter()
        try:
            raw = (
                await generate_overlay_with_llm(title, doc, feedback, source_context=source_context)
                if source_context is not None
                else await generate_overlay_with_llm(title, doc, feedback)
            )
            overlay = OverlayPayload.model_validate(raw)
        except OverlayResponseError as exc:
            feedback = (
                f"Your previous answer was unusable: {exc}. Write a shorter answer: at most 3 bullets "
                "per layer and 3 points per section guide, and keep reasoning brief."
            )
            if trace is not None:
                trace.append({"attempt": attempts, "outcome": "response_error", "checked": 0,
                              "ungrounded": 0, "card": None, "error": str(exc),
                              "seconds": time.perf_counter() - started})
            continue
        except (ValidationError, json.JSONDecodeError) as exc:
            feedback = f"Schema errors: {str(exc)[:1500]}"
            if trace is not None:
                trace.append({"attempt": attempts, "outcome": "schema_error", "checked": 0,
                              "ungrounded": 0, "card": None, "error": str(exc)[:300],
                              "seconds": time.perf_counter() - started})
            continue

        card, verification = build_grounded_card(overlay, doc, was_repaired=attempts > 1)
        issues = readability_issues(card)
        if trace is not None:
            trace.append({"attempt": attempts,
                          "outcome": "grounded" if verification.passed else "ungrounded",
                          "checked": verification.checked_claims,
                          "ungrounded": len(verification.ungrounded_claims),
                          "readability": issues,
                          "card": card, "seconds": time.perf_counter() - started})
        # Grounding first, readability second: a readable but ungrounded attempt never wins.
        key = (len(verification.ungrounded_claims), len(issues))
        if best is None or key < best_key:
            best, best_key = (overlay, verification), key
        if verification.passed and not issues:
            return overlay, verification, attempts
        if verification.passed:
            feedback = ("The card is grounded but hard to read. Keep the same facts and evidence quotes, "
                        "rewrite the prose:\n- " + "\n- ".join(issues[:12]))
        else:
            feedback = "Ungrounded claims:\n- " + "\n- ".join(verification.ungrounded_claims[:20])
            if issues:
                feedback += "\nAlso fix readability:\n- " + "\n- ".join(issues[:8])

    if best is None:
        return None, None, attempts
    if not best[1].passed:
        pruned = prune_ungrounded_bullets(best[0], doc)
        if pruned is not None:
            return pruned[0], pruned[1], attempts
    return best[0], best[1], attempts


_BULLET_FIELDS = ("problem_bullets", "method_bullets", "results_bullets", "limitations_bullets")
MIN_BULLETS_AFTER_PRUNE = 2


def prune_ungrounded_bullets(
    overlay: OverlayPayload, doc: ParsedPaperDocument
) -> tuple[OverlayPayload, VerificationResult] | None:
    """Drop the individual bullets that fail grounding, keeping ≥2 per layer.

    A 12-bullet card with 2 unverified claims was otherwise flagged whole and stored *with* those
    claims. The unchanged verifier re-checks the trimmed card; it's only returned if fully grounded.
    The hook and audio script can't be pruned, so an ungrounded hook still fails the card.
    """
    current = overlay.model_copy(update={f: getattr(overlay, f)[:3] for f in _BULLET_FIELDS})
    verification = build_grounded_card(current, doc, was_repaired=True)[1]
    while not verification.passed:
        step: tuple[OverlayPayload, VerificationResult] | None = None
        for field in _BULLET_FIELDS:
            bullets = getattr(current, field)
            if len(bullets) <= MIN_BULLETS_AFTER_PRUNE:
                continue
            for i in range(len(bullets)):
                candidate = current.model_copy(update={field: bullets[:i] + bullets[i + 1:]})
                cv = build_grounded_card(candidate, doc, was_repaired=True)[1]
                bar = step[1] if step else verification
                if len(cv.ungrounded_claims) < len(bar.ungrounded_claims):
                    step = (candidate, cv)
        if step is None:
            return None
        current, verification = step
    return current, verification


async def process_paper_full_pipeline(
    title: str,
    arxiv_id: str,
    fallback_abstract: str = "",
    *,
    source_context: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Run lossless ar5iv parse + LLM compact overlay for one genuine paper."""
    doc = await fetch_and_parse_paper(arxiv_id)
    if not doc or not doc.sections:
        return None

    if not doc.abstract_original and fallback_abstract:
        doc.abstract_original = fallback_abstract

    parsed, verification, attempts = await generate_grounded_overlay(
        title, doc, source_context=source_context
    )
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
        "paper_type": overlay.get("paper_type") or "method",
        "editorial_note": (overlay.get("editorial_note") or "").strip() or None,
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
        "readability": {
            "issues": readability_issues(grounded_card)[:12],
            "flesch": round(flesch_reading_ease(" ".join(
                [grounded_card["hook"]["text"]]
                + [b["text"] for k in ("problem", "method", "results", "limitations") for b in grounded_card[k]["bullets"]]
            )), 1),
            "prompt": settings.llm_prompt_version,
        },
    }

    # Pick best hero figure among LLM-selected figures first, falling back to all figures.
    selected_fig_ids = {
        fid
        for sec in full_document["sections"]
        for fid in sec.get("compact_figure_ids", [])
    }
    selected_figs = [f for f in full_document["figures"] if f["id"] in selected_fig_ids]
    hero_fig = (
        select_hero_figure(selected_figs)
        or select_hero_figure(full_document["figures"])
        or (full_document["figures"][0] if full_document["figures"] else None)
    )

    return {
        **grounded_card,
        "key_figure_url": hero_fig["url"] if hero_fig else None,
        "key_figure_caption": hero_fig["caption"] if hero_fig else None,
        "full_document": full_document,
        "model_version": settings.llm_model,
        "verification_status": verification.status,
    }
