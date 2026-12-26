/**
 * Adapter for `card.full_document` as written by the API's full-paper pipeline
 * (sections with `heading`, `original_blocks`, `compact_lead`, `compact_bullets`,
 * `compact_figure_ids`; top-level `figures`, `glossary`, `recall_*`).
 * Also accepts the older mobile-only shape (`title`, `blocks`, `compact_summary`).
 * Pure and dependency-free so it runs under `node --test`.
 */

export interface DocFigure {
  id: string;
  label: string | null;
  url: string;
  caption: string | null;
  reason: string | null;
}

export type DocBlock =
  | { type: "paragraph"; text: string }
  | { type: "equation"; latex: string }
  | { type: "figure"; figure: DocFigure };

export interface DocBullet {
  lead: string;
  text: string;
  chips: string[];
}

export interface DocSection {
  id: string;
  number: string | null;
  heading: string;
  compactLead: string;
  compactBullets: DocBullet[];
  compactFigures: DocFigure[];
  blocks: DocBlock[];
}

export interface GlossaryTerm {
  term: string;
  definition: string;
  inPaper: string | null;
}

export interface PaperDoc {
  sections: DocSection[];
  figures: DocFigure[];
  glossary: GlossaryTerm[];
  recall: { prompt: string; answer: string | null } | null;
  sourceUrl: string | null;
}

type Raw = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Raw | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null;

/** "Figure 1: Foo [21]" with label "Figure 1" -> "Foo" (the label is rendered separately). */
function cleanCaption(caption: string, label: string): string {
  let c = caption.replace(/\s*\[\d+(?:\s*[,–-]\s*\d+)*\]/g, "");
  if (label) c = c.replace(/^\s*(?:fig(?:ure)?\.?)\s*\d+[a-z]?\s*[:.]\s*/i, "");
  return c.trim();
}

/** PDF extraction leaves "[ 13 ] ," and "word ." — tighten brackets and space before punctuation. */
function tidyText(t: string): string {
  return t
    .replace(/\[\s*(\d+(?:\s*[,–-]\s*\d+)*)\s*\]/g, (_m, inner: string) =>
      `[${inner.replace(/\s*,\s*/g, ", ").replace(/\s*([–-])\s*/g, "$1")}]`
    )
    .replace(/\s+([.,;:!?)])(?=\s|$)/g, "$1"); // not " .5"
}

function parseFigure(raw: unknown): DocFigure | null {
  const f = obj(raw);
  const url = f ? str(f.url) : "";
  if (!f || !url) return null;
  const label = str(f.label);
  return {
    id: str(f.id) || url,
    label: label || null,
    url,
    caption: cleanCaption(str(f.caption), label) || null,
    reason: str(f.llm_reason) || str(f.reason) || null,
  };
}

export function parsePaperDoc(raw: unknown): PaperDoc | null {
  const fd = obj(raw);
  if (!fd) return null;

  const figures = arr(fd.figures)
    .map(parseFigure)
    .filter((f): f is DocFigure => f !== null);
  const byId = new Map(figures.map((f) => [f.id, f]));

  const sections: DocSection[] = [];
  const shownCompact = new Set<string>();
  arr(fd.sections).forEach((rawSec, idx) => {
    const s = obj(rawSec);
    if (!s) return;
    const blocks: DocBlock[] = [];
    for (const rb of arr(s.original_blocks ?? s.blocks)) {
      const b = obj(rb);
      if (!b) continue;
      const type = str(b.type) || (b.latex ? "equation" : "paragraph");
      if (type === "equation" && str(b.latex)) {
        blocks.push({ type: "equation", latex: str(b.latex) });
      } else if (type === "figure") {
        const fig = byId.get(str(b.figureId) || str(b.figure_id)) ?? parseFigure(b);
        if (fig) blocks.push({ type: "figure", figure: fig });
      } else if (str(b.text)) {
        blocks.push({ type: "paragraph", text: tidyText(str(b.text)) });
      }
    }
    const compactBullets: DocBullet[] = arr(s.compact_bullets)
      .map((rb) => {
        const b = obj(rb);
        if (!b) return null;
        return {
          lead: str(b.lead),
          text: str(b.text),
          chips: arr(b.chips).map(str).filter(Boolean),
        };
      })
      .filter((b): b is DocBullet => b !== null && Boolean(b.lead || b.text));
    const compactFigures = arr(s.compact_figure_ids)
      .map((id) => byId.get(str(id)))
      .filter((f): f is DocFigure => Boolean(f) && !shownCompact.has(f!.id));
    compactFigures.forEach((f) => shownCompact.add(f.id));

    const heading = str(s.heading) || str(s.title) || `Section ${idx + 1}`;
    const compactLead = str(s.compact_lead) || str(s.compact_summary);
    if (!blocks.length && !compactBullets.length && !compactLead) return;
    sections.push({
      id: str(s.id) || `sec-${idx}`,
      number: str(s.number) || null,
      heading,
      compactLead: compactLead && compactLead !== heading ? compactLead : "",
      compactBullets,
      compactFigures,
      blocks,
    });
  });

  if (!sections.length) return null;

  const glossary: GlossaryTerm[] = arr(fd.glossary)
    .map((rg) => {
      const g = obj(rg);
      if (!g || !str(g.term) || !str(g.definition)) return null;
      return { term: str(g.term), definition: str(g.definition), inPaper: str(g.in_paper) || null };
    })
    .filter((g): g is GlossaryTerm => g !== null);

  const prompt = str(fd.recall_prompt);
  return {
    sections,
    figures,
    glossary,
    recall: prompt ? { prompt, answer: str(fd.recall_answer) || null } : null,
    sourceUrl: str(fd.source_url) || null,
  };
}

// ---- first-use glossary highlighting ------------------------------------------------------

export interface TextSegment {
  text: string;
  term?: GlossaryTerm;
}

function aliases(term: string): string[] {
  // "Stochastic approximation (SA)" -> ["Stochastic approximation", "SA"]
  const m = term.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  const out = m ? [m[1], m[2]] : [term];
  return out.map((a) => a.trim()).filter((a) => a.length >= 2);
}

const isAcronym = (a: string) => a.length <= 6 && a === a.toUpperCase() && /[A-Z]/.test(a);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Split `text` so the first occurrence (document-wide, tracked in `used`) of each glossary term
 * becomes a tappable segment. Acronyms match case-sensitively; whole words only.
 */
export function glossarySegments(
  text: string,
  terms: GlossaryTerm[],
  used: Set<string>
): TextSegment[] {
  const pending = terms.filter((t) => !used.has(t.term));
  if (!text || !pending.length) return [{ text }];

  const aliasToTerm = new Map<string, GlossaryTerm>();
  for (const t of pending) for (const a of aliases(t.term)) aliasToTerm.set(a.toLowerCase(), t);
  const sorted = [...aliasToTerm.keys()].sort((a, b) => b.length - a.length);
  if (sorted.length === 0) return [{ text }];
  const re = new RegExp(`\\b(${sorted.map(escapeRe).join("|")})\\b`, "gi");

  const segs: TextSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const hit = m[0];
    const term = aliasToTerm.get(hit.toLowerCase());
    if (!term || used.has(term.term)) continue;
    const alias = aliases(term.term).find((a) => a.toLowerCase() === hit.toLowerCase()) ?? hit;
    if (isAcronym(alias) && hit !== alias) continue;
    const start = m.index ?? 0;
    if (start > last) segs.push({ text: text.slice(last, start) });
    segs.push({ text: hit, term });
    used.add(term.term);
    last = start + hit.length;
  }
  if (last < text.length) segs.push({ text: text.slice(last) });
  return segs.length ? segs : [{ text }];
}
