"use client";

import React, { memo, useMemo } from "react";
import katex from "katex";
import type { GlossaryEntry } from "@/lib/paperViewAdapter";
import { GlossaryText } from "./GlossaryText";

const KATEX_CACHE = new Map<string, string | null>();
const KATEX_CACHE_LIMIT = 2000;

function renderKatexCached(latex: string, displayMode: boolean): string | null {
  const key = `${displayMode ? "D" : "I"}:${latex}`;
  if (KATEX_CACHE.has(key)) {
    return KATEX_CACHE.get(key) ?? null;
  }
  let html: string | null = null;
  try {
    html = katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: false,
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

function cleanLatex(raw: string): string {
  return raw
    .trim()
    .replace(/^\$\$|\$\$$/g, "")
    .replace(/^\$|\$$/g, "")
    .replace(/^\\\[|\\\]$/g, "")
    .trim();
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
      if (raw.startsWith("$$")) {
        out.push({ type: "display-math", value: cleanLatex(raw) });
      } else {
        out.push({ type: "inline-math", value: cleanLatex(raw) });
      }
      lastIndex = idx + raw.length;
    }

    if (lastIndex < text.length) {
      out.push({ type: "text", value: text.slice(lastIndex) });
    }
    return out.length > 0 ? out : [{ type: "text" as const, value: text }];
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
                  ? "my-2 block overflow-x-auto text-center"
                  : "inline-block align-baseline"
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
