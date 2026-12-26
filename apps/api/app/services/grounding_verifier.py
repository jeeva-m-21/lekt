from dataclasses import dataclass, field
from difflib import SequenceMatcher
import re
from typing import Literal

from app.schemas import CitationSpan, PaperCardContent

try:
    from rapidfuzz import fuzz as _rapidfuzz_fuzz  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - exercised when rapidfuzz is absent
    _rapidfuzz_fuzz = None


DEFAULT_SIMILARITY_THRESHOLD = 88.0
_NUMERIC_TOKEN_RE = re.compile(r"(?<![A-Za-z0-9])[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s?%)?")
_SECTION_PREFIX_RE = re.compile(r"^\d+(?:\.\d+)*\.?\s+")


@dataclass(slots=True)
class VerificationResult:
    passed: bool
    status: Literal["verified", "repaired", "abstract_only_fallback"]
    ungrounded_claims: list[str] = field(default_factory=list)
    checked_claims: int = 0

    @property
    def score(self) -> float:
        """Share of checked claims (quotes + numbers) that were grounded, 0..1."""
        if self.checked_claims <= 0:
            return 0.0 if self.ungrounded_claims else 1.0
        return max(0.0, 1.0 - len(self.ungrounded_claims) / self.checked_claims)


def _normalize_text(text: str) -> str:
    return " ".join(text.lower().split())


def fuzzy_partial_score(quote: str, source_text: str) -> float:
    """Return 0..100 fuzzy partial match score for quote inside source_text."""
    norm_quote = _normalize_text(quote)
    norm_source = _normalize_text(source_text)
    if not norm_quote or not norm_source:
        return 0.0

    if _rapidfuzz_fuzz is not None:
        return float(_rapidfuzz_fuzz.partial_ratio(norm_quote, norm_source))

    if norm_quote in norm_source:
        return 100.0

    q_len = len(norm_quote)
    s_len = len(norm_source)
    if s_len <= q_len:
        return SequenceMatcher(None, norm_quote, norm_source).ratio() * 100.0

    best = 0.0
    step = max(1, q_len // 8)
    for start in range(0, s_len - q_len + 1, step):
        window = norm_source[start : start + q_len]
        ratio = SequenceMatcher(None, norm_quote, window).ratio() * 100.0
        if ratio > best:
            best = ratio
            if best >= 99.5:
                return best

    # Also check the trailing tail window so the end of source_text isn't skipped.
    tail_ratio = SequenceMatcher(None, norm_quote, norm_source[-q_len:]).ratio() * 100.0
    return max(best, tail_ratio)


def _build_section_lookup(sections: list[dict[str, str]]) -> dict[str, str]:
    lookup: dict[str, str] = {}
    for sec in sections:
        text = sec.get("text", "")
        sec_id = (sec.get("id") or "").strip().lower()
        heading = (sec.get("heading") or "").strip().lower()
        if sec_id:
            lookup[sec_id] = text
        if heading:
            lookup[heading] = text
            stripped = _SECTION_PREFIX_RE.sub("", heading).strip()
            if stripped:
                lookup.setdefault(stripped, text)
    return lookup


def _resolve_section_text(section_ref: str, lookup: dict[str, str]) -> str | None:
    key = section_ref.strip().lower()
    if not key:
        return None
    if key in lookup:
        return lookup[key]
    stripped = _SECTION_PREFIX_RE.sub("", key).strip()
    if stripped in lookup:
        return lookup[stripped]
    # Bound substring matching with word/number boundaries so "sec-1" never matches "sec-10".
    key_re = re.compile(rf"(?<![a-z0-9]){re.escape(key)}(?![a-z0-9])")
    for candidate_key, text in lookup.items():
        if key_re.search(candidate_key):
            return text
        if len(candidate_key) >= 4:
            cand_re = re.compile(rf"(?<![a-z0-9]){re.escape(candidate_key)}(?![a-z0-9])")
            if cand_re.search(key):
                return text
    return None


def _norm_num(token: str) -> str:
    return token.replace(",", "").replace(" ", "").lstrip("+")


def extract_numeric_tokens(text: str) -> list[str]:
    """Extract numeric tokens (integers, decimals, signed values, percentages) from text."""
    return [_norm_num(m) for m in _NUMERIC_TOKEN_RE.findall(text)]


def _iter_card_citations(card: PaperCardContent) -> list[tuple[str, CitationSpan]]:
    items: list[tuple[str, CitationSpan]] = []
    for c in card.hook.citations:
        items.append(("hook", c))
    for layer_name, layer in (
        ("problem", card.problem),
        ("method", card.method),
        ("results", card.results),
        ("limitations", card.limitations),
    ):
        for c in layer.citations:
            items.append((layer_name, c))
    return items


def verify_card(
    card: PaperCardContent,
    sections: list[dict[str, str]],
    *,
    threshold: float = DEFAULT_SIMILARITY_THRESHOLD,
    was_repaired: bool = False,
    abstract_only: bool = False,
) -> VerificationResult:
    """Verify all CitationSpans and numeric claims in a PaperCardContent against extracted sections."""
    lookup = _build_section_lookup(sections)
    ungrounded: list[str] = []
    cited_texts: list[str] = []
    checked = 0

    for layer_name, citation in _iter_card_citations(card):
        checked += 1
        section_text = _resolve_section_text(citation.section, lookup)
        if section_text is None:
            ungrounded.append(
                f"Missing cited section '{citation.section}' in {layer_name}"
            )
            continue

        cited_texts.append(section_text)
        score = fuzzy_partial_score(citation.quote, section_text)
        if score < threshold:
            ungrounded.append(
                f"Ungrounded quote in {layer_name} ({citation.section}, score={score:.1f}): {citation.quote[:80]}"
            )

    cited_source = " ".join(cited_texts)
    cited_source_lower = cited_source.lower()
    source_tokens = set(extract_numeric_tokens(cited_source))

    numeric_fields: list[tuple[str, str]] = [
        ("hook.text", card.hook.text),
        ("audio_script", card.audio_script),
    ]
    for idx, metric in enumerate(card.results.metrics):
        numeric_fields.append((f"results.metrics[{idx}]", f"{metric.value} {metric.baseline or ''}"))
    for idx, bullet in enumerate(card.results.bullets):
        numeric_fields.append((f"results.bullets[{idx}]", f"{bullet.lead} {bullet.text}"))

    for field_name, text in numeric_fields:
        for token in extract_numeric_tokens(text):
            checked += 1
            if token in source_tokens:
                continue
            if token.endswith("%") and f"{token[:-1]} percent" in cited_source_lower:
                continue
            ungrounded.append(
                f"Ungrounded numeric token '{token}' in {field_name}"
            )

    passed = len(ungrounded) == 0
    if not passed:
        status: Literal["verified", "repaired", "abstract_only_fallback"] = (
            "abstract_only_fallback"
        )
    elif abstract_only:
        status = "abstract_only_fallback"
    elif was_repaired:
        status = "repaired"
    else:
        status = "verified"

    return VerificationResult(
        passed=passed,
        status=status,
        ungrounded_claims=ungrounded,
        checked_claims=checked,
    )
