import type { PaperCardContent } from "@lekt/shared";

export type EvidenceLayer = "Hook" | "Problem" | "Method" | "Results" | "Caveats";

export interface EvidenceSpan {
  section: string;
  quote: string;
  layer: EvidenceLayer;
}

export interface VerifiedTextSegment {
  text: string;
  evidence: EvidenceSpan | null;
}

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from",
  "in", "is", "it", "of", "on", "or", "that", "the", "to", "with",
  "model", "models", "paper", "method", "results", "using", "based",
  "show", "shows", "shown", "task", "tasks", "data", "more", "than",
]);

// Match numbers with optional thousands grouping, decimals, and common scientific units.
// Longer units come before single-letter units so "16 MB" never captures "16 M".
// Word boundaries prevent matching "12 s" inside "12 samples" or "10 m" inside "10 models".
const UNIT_PART = "(?:%|×|GB|MB|TB|KB|dB|ms|Hz|kHz|MHz|GHz|x|s|m|h|k|K|M|B)";
const NUMBER_TOKEN_SOURCE =
  `(?<![a-zA-Z0-9])\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?(?:\\s?${UNIT_PART}(?![a-zA-Z0-9]))?|(?<![a-zA-Z0-9])\\d+(?:\\.\\d+)?(?:\\s?${UNIT_PART}(?![a-zA-Z0-9]))?`;

function makeNumberTokenRe(): RegExp {
  return new RegExp(NUMBER_TOKEN_SOURCE, "g");
}

// Split LaTeX math spans so we never inject clickable buttons inside $...$, $$...$$, \(...\), or \[...\].
const MATH_SPAN_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?:\\.|[^$\\])+\$)/g;

function normalizeNumeric(raw: string): string {
  return raw.replace(/,/g, "").replace(/\s+/g, "").toLowerCase();
}

function numericCoreOf(raw: string): string {
  return normalizeNumeric(raw).replace(/[^0-9.]/g, "");
}

function extractNumericTokens(text: string): string[] {
  const out: string[] = [];
  const re = makeNumberTokenRe();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push(m[0]);
  }
  return out;
}

export function collectCardEvidence(
  card: Pick<PaperCardContent, "hook" | "problem" | "method" | "results" | "limitations">,
): EvidenceSpan[] {
  const out: EvidenceSpan[] = [];
  const layers: ReadonlyArray<[EvidenceLayer, ReadonlyArray<{ section: string; quote: string }>]> = [
    ["Hook", card.hook?.citations ?? []],
    ["Problem", card.problem?.citations ?? []],
    ["Method", card.method?.citations ?? []],
    ["Results", card.results?.citations ?? []],
    ["Caveats", card.limitations?.citations ?? []],
  ];
  for (const [layer, citations] of layers) {
    for (const c of citations) {
      const quote = (c?.quote ?? "").trim();
      const section = (c?.section ?? "").trim();
      if (quote && section) {
        out.push({ section, quote, layer });
      }
    }
  }
  return out;
}

export function findEvidenceForNumber(
  rawNumber: string,
  evidence: ReadonlyArray<EvidenceSpan>,
): EvidenceSpan | null {
  const needle = normalizeNumeric(rawNumber);
  if (!needle) return null;
  const needleCore = numericCoreOf(rawNumber);

  // Pass 1: exact normalized token match (unit-aware, boundary-safe: "10" will not match "100").
  for (const span of evidence) {
    const tokens = extractNumericTokens(span.quote);
    if (tokens.some((t) => normalizeNumeric(t) === needle)) {
      return span;
    }
  }

  // Pass 2: match numeric core only when units don't conflict (e.g. "10" must not match "10s" or "10%").
  const needleHasUnit = /[a-z%×]/i.test(needle);
  if (needleCore.length >= 2 && !needleHasUnit) {
    for (const span of evidence) {
      const tokens = extractNumericTokens(span.quote);
      if (
        tokens.some((t) => {
          const nt = normalizeNumeric(t);
          return !/[a-z%×]/i.test(nt) && numericCoreOf(t) === needleCore;
        })
      ) {
        return span;
      }
    }
  }
  return null;
}

export function findEvidenceHighlightRange(
  quote: string,
  rawToken: string,
): { start: number; end: number } | null {
  if (!quote || !rawToken) return null;
  const needle = normalizeNumeric(rawToken);
  const needleCore = numericCoreOf(rawToken);
  if (!needle) return null;

  const needleHasUnit = /[a-z%×]/i.test(needle);
  const re = makeNumberTokenRe();
  let m: RegExpExecArray | null;
  let coreFallback: { start: number; end: number } | null = null;
  while ((m = re.exec(quote)) !== null) {
    const norm = normalizeNumeric(m[0]);
    if (norm === needle) {
      return { start: m.index, end: m.index + m[0].length };
    }
    if (
      !coreFallback &&
      needleCore.length >= 2 &&
      !needleHasUnit &&
      !/[a-z%×]/i.test(norm) &&
      numericCoreOf(m[0]) === needleCore
    ) {
      coreFallback = { start: m.index, end: m.index + m[0].length };
    }
  }
  return coreFallback;
}

export function findMatchingSectionId(
  citationSection: string,
  sections: ReadonlyArray<{ id: string; title?: string; heading?: string; number?: string }>,
): string | null {
  const target = citationSection.trim().toLowerCase();
  if (!target) return null;

  const exact = sections.find((s) => s.id.toLowerCase() === target);
  if (exact) return exact.id;

  const secNumMatch = target.match(/\b(?:sec(?:tion)?[\s._-]*)?(\d+(?:\.\d+)*)\b/);
  const secNum = secNumMatch?.[1];
  if (secNum) {
    const byId = sections.find((s) => s.id.toLowerCase() === `sec-${secNum}`);
    if (byId) return byId.id;
    const byNumber = sections.find((s) => (s.number ?? "").trim() === secNum);
    if (byNumber) return byNumber.id;
  }

  const byHeading = sections.find((s) => {
    const label = (s.title ?? s.heading ?? "").trim().toLowerCase();
    return label.length > 0 && (label === target || label.includes(target) || target.includes(label));
  });
  return byHeading?.id ?? null;
}

function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return new Set(words.filter((w) => w.length >= 3 && !STOPWORDS.has(w)));
}

export function findBestEvidence(
  text: string,
  evidence: ReadonlyArray<EvidenceSpan>,
  preferredLayer?: EvidenceLayer,
): EvidenceSpan | null {
  if (!text.trim() || evidence.length === 0) return null;
  const target = contentWords(text);
  if (target.size === 0) return null;
  const minOverlap = target.size >= 3 ? 2 : 1;
  let best: EvidenceSpan | null = null;
  let bestScore = 0;

  for (const span of evidence) {
    const quoteWords = contentWords(span.quote);
    let overlap = 0;
    for (const w of target) {
      if (quoteWords.has(w)) overlap += 1;
    }
    if (overlap < minOverlap) continue;
    const bonus = preferredLayer && span.layer === preferredLayer ? 0.5 : 0;
    const score = overlap + bonus;
    if (score > bestScore) {
      bestScore = score;
      best = span;
    }
  }
  return best;
}

function segmentPlainText(
  text: string,
  evidence: ReadonlyArray<EvidenceSpan>,
): VerifiedTextSegment[] {
  const segments: VerifiedTextSegment[] = [];
  let lastIndex = 0;
  const re = makeNumberTokenRe();

  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const token = match[0];
    const start = match.index;
    const end = start + token.length;
    // Skip single-digit bare integers unless they carry a unit (e.g. "4×" or "9%") to reduce noise.
    const isBareSingleDigit = /^\d$/.test(token.trim());
    const hit = isBareSingleDigit ? null : findEvidenceForNumber(token, evidence);
    if (!hit) continue;

    if (start > lastIndex) {
      segments.push({ text: text.slice(lastIndex, start), evidence: null });
    }
    segments.push({ text: token, evidence: hit });
    lastIndex = end;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), evidence: null });
  }
  return segments;
}

export function segmentVerifiedNumbers(
  text: string,
  evidence: ReadonlyArray<EvidenceSpan>,
): VerifiedTextSegment[] {
  if (!text || evidence.length === 0) {
    return text ? [{ text, evidence: null }] : [];
  }

  const out: VerifiedTextSegment[] = [];
  let lastIndex = 0;
  MATH_SPAN_RE.lastIndex = 0;

  let mathMatch: RegExpExecArray | null;
  while ((mathMatch = MATH_SPAN_RE.exec(text)) !== null) {
    if (mathMatch.index > lastIndex) {
      out.push(...segmentPlainText(text.slice(lastIndex, mathMatch.index), evidence));
    }
    // Keep math spans intact so KaTeX renders cleanly.
    out.push({ text: mathMatch[0], evidence: null });
    lastIndex = mathMatch.index + mathMatch[0].length;
  }

  if (lastIndex < text.length) {
    out.push(...segmentPlainText(text.slice(lastIndex), evidence));
  }

  // Merge adjacent non-evidence segments so plain text / math isn't unnecessarily fragmented.
  const merged: VerifiedTextSegment[] = [];
  for (const seg of out) {
    const prev = merged[merged.length - 1];
    if (prev && !prev.evidence && !seg.evidence) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}
