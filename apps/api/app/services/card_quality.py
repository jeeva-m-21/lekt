"""Card quality gate: is this card fit to show a reader?

Catches what the deterministic (non-LLM) path produced in production when the LLM step failed:
title + author/affiliation blocks, figure labels, section headings as hooks ("5.1 Experimental
Setup ..."), sentence fragments ("2 )."), and the same sentence pasted into every layer. A card
with any issue must never be stored; callers fall back to a cleaner card instead.

Grounding (grounding_verifier.py) answers "is it true to the paper"; this answers "is it a card".
"""
from __future__ import annotations

import re
from typing import Any

_LAYERS = ("problem", "method", "results", "limitations")
MAX_HOOK_CHARS = 260
MIN_HOOK_WORDS = 6
MIN_BULLET_WORDS = 5

_HEADING_RE = re.compile(r"^\s*(\d+(\.\d+)*|[IVX]+\.?|[A-Z]\.\d*)\s+[A-Z]")
_AUTHOR_MARKS_RE = re.compile(
    r"[∗†‡§]|https?://|\bequal contribution\b|\bcorresponding author\b"
    r"|\b(university|institute|laborator(y|ies)|school of)\b",
    re.IGNORECASE,
)
# affiliation superscripts glued to names: "Lai1", "Zhang1,2". Skip common model families so
# comparing e.g. "Llama3 outperforms Qwen2" doesn't look like an author/affiliation block.
_NAME_SUPERSCRIPT_RE = re.compile(r"\b[A-Z][a-z]{1,}\d(,\d)*\b")
_MODEL_NAME_TOKEN_RE = re.compile(
    r"^(Llama|Qwen|Gemma|Phi|Claude|Gemini|Mistral|Mixtral|DeepSeek|Falcon|Yi|Vicuna|Orca|Solar|Command|Codex|Whisper|Bloom|Opt|Palm|Bart|Roberta|Albert|Electra|Deberta|Resnet|Densenet|Vgg|Yolo|Clip|Blip|Sam|Dino)\d+$"
)
_OPEN_PAREN_END_RE = re.compile(r"\(\s*(fig|figure|tab|table|sec|section|eq)?\.?\s*$", re.IGNORECASE)


def _words(text: str) -> list[str]:
    return re.findall(r"[A-Za-z][A-Za-z'’-]+", text)


def _author_block(text: str) -> bool:
    marks = len(_AUTHOR_MARKS_RE.findall(text))
    sups = [
        m.group(0)
        for m in _NAME_SUPERSCRIPT_RE.finditer(text)
        if not _MODEL_NAME_TOKEN_RE.match(m.group(0))
    ]
    return marks + len(sups) >= 2


def _bullets(card: dict[str, Any]) -> list[tuple[str, str]]:
    out = []
    for layer in _LAYERS:
        for b in (card.get(layer) or {}).get("bullets") or []:
            out.append((layer, str(b.get("text") or "").strip()))
    return out


def card_quality_issues(card: dict[str, Any], *, require_all_layers: bool = False) -> list[str]:
    """Empty list = fit to show. Accepts a card dict (PaperCardContent.model_dump() or DB row JSON).

    ``require_all_layers`` is for LLM cards, which read the whole paper: an empty Problem, Method,
    Results or Caveats section there is a dead tab and a reason to open the PDF. Basic (abstract)
    cards may leave a section empty; the clients hide empty sections.
    """
    issues: list[str] = []
    hook = str((card.get("hook") or {}).get("text") or "").strip()
    if _HEADING_RE.match(hook):
        issues.append("hook is a section heading")
    if _author_block(hook):
        issues.append("hook contains title/author/affiliation text")
    if len(hook) > MAX_HOOK_CHARS:
        issues.append(f"hook is {len(hook)} chars (max {MAX_HOOK_CHARS})")
    if len(_words(hook)) < MIN_HOOK_WORDS:
        issues.append("hook is too short to be a sentence")

    bullets = _bullets(card)
    if not bullets:
        issues.append("card has no bullets")
    if require_all_layers:
        for layer in _LAYERS:
            if not (card.get(layer) or {}).get("bullets"):
                issues.append(f"{layer}: empty section")
    seen: dict[str, str] = {}
    for layer, text in bullets:
        key = re.sub(r"\W+", " ", text.lower()).strip()
        if key in seen:
            issues.append(f"{layer}: repeated text (also in {seen[key]})")
        seen.setdefault(key, layer)
        if len(_words(text)) < MIN_BULLET_WORDS or _OPEN_PAREN_END_RE.search(text):
            issues.append(f"{layer}: sentence fragment")
        elif _author_block(text) or _HEADING_RE.match(text):
            issues.append(f"{layer}: title/author/heading text")
    if key_hook := re.sub(r"\W+", " ", hook.lower()).strip():
        if key_hook in seen:
            issues.append("hook repeated as a bullet")
    return issues
