"""Deterministic readability lint for LLM card text.

The grounding verifier proves a card is *true*; this checks it is *readable* by a smart engineer
outside the paper's subfield. Issues are fed back to the model through the same repair loop as
grounding failures (they never flag a card on their own), and the offline eval reports them.
"""

from __future__ import annotations

import re
from typing import Any

MAX_SENTENCE_WORDS = 32
# Feed review 2026-12-12: 9 of 23 recent hooks ran over 20 words; the hook decides attention in seconds.
MAX_HOOK_WORDS = 20
COMMON_ACRONYMS = {
    "AI", "ML", "LLM", "LLMs", "GPU", "GPUs", "CPU", "CPUs", "TPU", "API", "APIs", "NLP", "RL", "CNN",
    "CNNs", "RNN", "URL", "PDF", "HTML", "JSON", "SQL", "RAM", "IO", "ID", "IDs", "US", "UK", "EU",
    "RGB", "3D", "2D", "FAQ", "OK", "PhD",
    # model names readers know by name, not by expansion
    "GPT", "BERT", "CLIP", "DINO", "T5", "VAE", "GAN", "GANs",
    # datasets / benchmarks are names, not abbreviations: expanding them reads worse
    "COCO", "MMLU", "GSM8K", "MATH", "VQA", "GQA", "CIFAR", "MNIST", "LAION", "SWE", "HELM", "ARC",
    "BLEU", "ROUGE", "WMT", "GLUE", "KITTI", "LVIS", "ADE20K", "UCF101", "MSRVTT", "DROP", "BBH", "MBPP",
}
_LAYERS = ("problem", "method", "results", "limitations")
_SENT_RE = re.compile(r"(?<=[.!?])\s+")
_WORD_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9'’-]*")
_TOKEN_RE = re.compile(r"\b[A-Za-z][A-Za-z0-9]*\b")
_INLINE_MATH_RE = re.compile(r"\$[^$]+\$|\\[a-zA-Z]+")
_MATRIX_RE = re.compile(r"\\begin\{")
_LABEL_START_RE = re.compile(r"^\s*\S+(?:\s+\S+){0,2}:\s")
_ROBOTIC_PHRASES_RE = re.compile(
    r"\b(?:this paper proposes|the authors (?:propose|present)|in this work|we introduce|"
    r"paves the way|demonstrates the effectiveness of|significant improvements|delves?(?: into)?)\b",
    re.IGNORECASE,
)


def _sentences(text: str) -> list[str]:
    return [s for s in _SENT_RE.split(" ".join(text.split())) if s]


def _words(text: str) -> list[str]:
    return _WORD_RE.findall(text)


def _syllables(word: str) -> int:
    w = word.lower()
    groups = re.findall(r"[aeiouy]+", w)
    n = len(groups)
    if w.endswith("e") and not w.endswith(("le", "ee")) and n > 1:
        n -= 1
    return max(1, n)


def flesch_reading_ease(text: str) -> float:
    """Classic Flesch score: ~60–70 plain English, <30 academic. Heuristic syllable counter."""
    sents = _sentences(text)
    words = [w for w in _words(text) if any(c.isalpha() for c in w)]
    if not sents or not words:
        return 0.0
    syll = sum(_syllables(w) for w in words)
    return 206.835 - 1.015 * (len(words) / len(sents)) - 84.6 * (syll / len(words))


def _is_acronym(token: str) -> bool:
    """All-caps jargon (KV, MSA2, FID, plural "LLMs"). Mixed-case tokens (SigLIP, HPSv3, CodeV) are
    product/model names, not abbreviations a reader needs expanded."""
    core = token[:-1] if token.endswith("s") else token
    letters = [c for c in core if c.isalpha()]
    return len(letters) >= 2 and all(c.isupper() for c in letters)


def card_fields(card: dict[str, Any]) -> list[tuple[str, str]]:
    fields = [("hook", str((card.get("hook") or {}).get("text") or ""))]
    for layer in _LAYERS:
        for i, b in enumerate((card.get(layer) or {}).get("bullets") or []):
            fields.append((f"{layer}[{i}]", str(b.get("text") or "")))
    if card.get("audio_script"):
        fields.append(("audio_script", str(card["audio_script"])))
    return fields


def _metric_names(card: dict[str, Any]) -> set[str]:
    """Tokens the model itself listed as dataset names in results.metrics (XM3600, NQ, …)."""
    names: set[str] = set()
    for m in ((card.get("results") or {}).get("metrics") or []):
        names.update(_TOKEN_RE.findall(str((m or {}).get("dataset") or "")))
    return names


def undefined_acronyms(card: dict[str, Any]) -> list[str]:
    text = " ".join(t for _, t in card_fields(card))
    names = _metric_names(card)
    found: list[str] = []
    for tok in _TOKEN_RE.findall(text):
        if tok in found or tok in COMMON_ACRONYMS or tok in names or not _is_acronym(tok):
            continue
        esc = re.escape(tok)
        if re.search(rf"\(\s*{esc}s?\b", text) or re.search(rf"\b{esc}\s*\(", text):
            continue  # defined: "key-value (KV)" or "KV (key-value)"
        found.append(tok)
    return found


def readability_issues(card: dict[str, Any]) -> list[str]:
    issues: list[str] = []
    hook = str((card.get("hook") or {}).get("text") or "")
    hook_words = len(_words(hook))
    if ";" in hook or _LABEL_START_RE.match(hook) or hook_words < 6:
        issues.append("hook: write one full sentence (who/what + verb + why it matters), not fragments "
                      "joined by ':' or ';'")
    elif hook_words > MAX_HOOK_WORDS:
        issues.append(f"hook: {hook_words} words; say it in at most {MAX_HOOK_WORDS}")
    for field, text in card_fields(card):
        for sent in _sentences(text):
            n = len(_words(sent))
            if n > MAX_SENTENCE_WORDS:
                issues.append(f"{field}: a sentence has {n} words (keep sentences under {MAX_SENTENCE_WORDS})")
                break
        is_results = field.startswith("results")
        if (is_results and _MATRIX_RE.search(text)) or (not is_results and field != "audio_script" and _INLINE_MATH_RE.search(text)):
            issues.append(f"{field}: contains math notation; describe it in words (keep equations for the reader view)")
        if field != "audio_script" and (hit := _ROBOTIC_PHRASES_RE.search(text)):
            issues.append(f"{field}: robotic boilerplate ('{hit.group(0)}'); rewrite directly for the reader")
    acr = undefined_acronyms(card)
    if acr:
        issues.append("undefined acronyms: " + ", ".join(acr[:8])
                      + " — spell each out on first use, e.g. 'key-value (KV) cache'")
    return issues
