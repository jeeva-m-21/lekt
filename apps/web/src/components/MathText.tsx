"use client";

import React, { memo, useMemo } from "react";
import katex from "katex";
import type { GlossaryEntry } from "@/lib/paperViewAdapter";
import { GlossaryText } from "./GlossaryText";

const KATEX_CACHE = new Map<string, string | null>();
const KATEX_CACHE_LIMIT = 2000;

const KATEX_MACROS: Record<string, string> = {
  "\\norm": "\\left\\lVert #1 \\right\\rVert",
  "\\abs": "\\left\\lvert #1 \\right\\rvert",
  "\\inner": "\\left\\langle #1 \\right\\rangle",
  "\\ceil": "\\left\\lceil #1 \\right\\rceil",
  "\\floor": "\\left\\lfloor #1 \\right\\rfloor",
  "\\set": "\\left\\{ #1 \\right\\}",
  "\\quantity": "",
  "\\qty": "",
  "\\E": "\\mathbb{E}",
  "\\R": "\\mathbb{R}",
  "\\N": "\\mathbb{N}",
  "\\Z": "\\mathbb{Z}",
  "\\P": "\\mathbb{P}",
  "\\Prob": "\\mathbb{P}",
  "\\Var": "\\operatorname{Var}",
  "\\Cov": "\\operatorname{Cov}",
  "\\argmax": "\\operatorname*{arg\\,max}",
  "\\argmin": "\\operatorname*{arg\\,min}",
  "\\tr": "\\operatorname{tr}",
  "\\diag": "\\operatorname{diag}",
  "\\ind": "\\mathbb{1}",
  "\\1": "\\mathbb{1}",
  "\\dd": "\\mathrm{d}",
};

export function cleanLatex(raw: string): string {
  return raw
    .trim()
    .replace(/^\$\$|\$\$$/g, "")
    .replace(/^\$|\$$/g, "")
    .replace(/^\\\[|\\\]$/g, "")
    .replace(/\\label\{[^}]*\}/g, "")
    .replace(/\\(?:nonumber|notag)\b/g, "")
    .replace(/\\eqref\{([^}]+)\}/g, "(\\text{$1})")
    .replace(/\\(?:c|C)?ref\{([^}]+)\}/g, "\\text{[$1]}")
    .replace(/\\(?:c|C)?ref\s+([a-zA-Z0-9_:-]+)/g, "\\text{[$1]}")
    .trim();
}

export function renderKatexCached(
  latex: string,
  displayMode: boolean
): string | null {
  const normalized = cleanLatex(latex);
  const key = `${displayMode ? "D" : "I"}:${normalized}`;
  if (KATEX_CACHE.has(key)) {
    return KATEX_CACHE.get(key) ?? null;
  }
  let html: string | null = null;
  try {
    html = katex.renderToString(normalized, {
      displayMode,
      throwOnError: false,
      strict: false,
      errorColor: "inherit",
      macros: KATEX_MACROS,
    });
  } catch {
    html = null;
  }
  if (KATEX_CACHE.size >= KATEX_CACHE_LIMIT) {
    KATEX_CACHE.clear();
  }
  KATEX_CACHE.set(key, html);
  return html;
}

export const EquationBlock = memo(function EquationBlock({
  latex,
}: {
  latex: string;
}) {
  const html = useMemo(
    () => renderKatexCached(cleanLatex(latex), true),
    [latex]
  );

  if (!html) {
    return (
      <div className="overflow-x-auto rounded-lg border border-borderSubtle bg-surface px-4 py-3 font-mono text-[13px] text-textPrimary">
        {latex}
      </div>
    );
  }

  return (
    <div
      className="my-3 overflow-x-auto rounded-xl border border-borderSubtle bg-surface/70 px-4 py-3 text-center text-textPrimary"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

function shouldPromoteToDisplay(latex: string): boolean {
  if (latex.length > 48) return true;
  if (/\\(?:sum|prod|int|begin|displaystyle|lim|sup|inf)\b/.test(latex)) {
    return true;
  }
  if (/\\frac\{/.test(latex) && latex.length > 26) {
    return true;
  }
  return false;
}

export const MathText = memo(function MathText({
  text,
  terms,
}: {
  text: string;
  terms: GlossaryEntry[];
}) {
  const parts = useMemo(() => {
    // Match $$...$$ or $...$
    const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
    const out: Array<{ type: "text" | "inline-math" | "display-math"; value: string }> = [];
    let lastIndex = 0;

    for (const match of text.matchAll(regex)) {
      const idx = match.index ?? 0;
      const raw = match[0];
      if (idx > lastIndex) {
        out.push({ type: "text", value: text.slice(lastIndex, idx) });
      }
      const cleaned = cleanLatex(raw);
      if (raw.startsWith("$$") || shouldPromoteToDisplay(cleaned)) {
        out.push({ type: "display-math", value: cleaned });
      } else {
        out.push({ type: "inline-math", value: cleaned });
      }
      lastIndex = idx + raw.length;
    }

    if (lastIndex < text.length) {
      out.push({ type: "text", value: text.slice(lastIndex) });
    }
    // A sentence's closing punctuation after display math would sit alone on the next line:
    // move it inside the math block instead.
    for (let i = 0; i < out.length - 1; i++) {
      const next = out[i + 1];
      if (out[i].type === "display-math" && next.type === "text") {
        const m = /^\s*([.,;:])/.exec(next.value);
        if (m) {
          out[i] = { ...out[i], value: `${out[i].value}${m[1]}` };
          next.value = next.value.slice(m[0].length);
        }
      }
    }
    const parts = out.filter((p) => p.value !== "");
    return parts.length > 0 ? parts : [{ type: "text" as const, value: text }];
  }, [text]);

  return (
    <>
      {parts.map((part, idx) => {
        if (part.type === "text") {
          return <GlossaryText key={idx} text={part.value} terms={terms} />;
        }
        const html = renderKatexCached(part.value, part.type === "display-math");
        if (html) {
          return (
            <span
              key={idx}
              className={
                part.type === "display-math"
                  ? "my-3 block overflow-x-auto rounded-lg border border-borderSubtle/60 bg-surface/60 px-3.5 py-2.5 text-center"
                  : "inline max-w-full align-baseline"
              }
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return (
          <code key={idx} className="font-mono text-[0.9em]">
            {part.value}
          </code>
        );
      })}
    </>
  );
});
