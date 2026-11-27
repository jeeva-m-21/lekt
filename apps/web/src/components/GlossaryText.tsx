"use client";

import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import katex from "katex";
import { ArrowUpRight, BookOpen, X } from "lucide-react";
import type { GlossaryEntry } from "@/lib/paperViewAdapter";

function renderInlineMath(value: string): React.ReactNode {
  if (!value.includes("$")) return value;
  const parts = value.split(/(\$[^$]+\$)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
      try {
        const html = katex.renderToString(part.slice(1, -1).trim(), {
          displayMode: false,
          throwOnError: false,
          strict: false,
        });
        return (
          <span
            key={idx}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      } catch {
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      }
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Deterministically assigns each glossary term ONLY to the first text block
 * in reading order where it appears. Pure & React StrictMode-safe.
 */
export function computeFirstUseByBlock(
  blocks: Array<{ id: string; text: string }>,
  glossary: GlossaryEntry[]
): Record<string, GlossaryEntry[]> {
  const claimed = new Set<string>();
  const result: Record<string, GlossaryEntry[]> = {};
  const compiled = glossary.map((entry) => ({
    entry,
    key: entry.term.toLowerCase(),
    pattern: new RegExp(`\\b${escapeRegex(entry.term)}\\b`, "i"),
  }));

  for (const block of blocks) {
    const blockTerms: GlossaryEntry[] = [];
    for (const { entry, key, pattern } of compiled) {
      if (claimed.has(key)) continue;
      if (pattern.test(block.text)) {
        claimed.add(key);
        blockTerms.push(entry);
      }
    }
    result[block.id] = blockTerms;
  }

  return result;
}

interface GlossaryTextProps {
  text: string;
  terms: GlossaryEntry[];
}

export const GlossaryText = memo(function GlossaryText({
  text,
  terms,
}: GlossaryTextProps) {
  const [activeTerm, setActiveTerm] = useState<{
    entry: GlossaryEntry;
    matchedWord: string;
    openUpward: boolean;
  } | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!activeTerm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveTerm(null);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setActiveTerm(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [activeTerm]);

  const segments = useMemo(() => {
    if (!terms.length) return [{ type: "text" as const, value: text }];

    const sorted = [...terms].sort((a, b) => b.term.length - a.term.length);
    const lookup = new Map(sorted.map((t) => [t.term.toLowerCase(), t]));
    const regex = new RegExp(
      `\\b(${sorted.map((t) => escapeRegex(t.term)).join("|")})\\b`,
      "gi"
    );

    const out: Array<
      | { type: "text"; value: string }
      | { type: "term"; value: string; entry: GlossaryEntry }
    > = [];
    const seenLocally = new Set<string>();
    let lastIndex = 0;

    for (const match of text.matchAll(regex)) {
      const idx = match.index ?? 0;
      const matched = match[0];
      const key = matched.toLowerCase();
      const entry = lookup.get(key);

      if (!entry || seenLocally.has(key)) {
        continue;
      }

      if (idx > lastIndex) {
        out.push({ type: "text", value: text.slice(lastIndex, idx) });
      }
      seenLocally.add(key);
      out.push({ type: "term", value: matched, entry });
      lastIndex = idx + matched.length;
    }

    if (lastIndex < text.length) {
      out.push({ type: "text", value: text.slice(lastIndex) });
    }

    return out.length > 0 ? out : [{ type: "text" as const, value: text }];
  }, [text, terms]);

  return (
    <span className="relative">
      {segments.map((seg, i) => {
        if (seg.type === "text") {
          return <React.Fragment key={i}>{seg.value}</React.Fragment>;
        }
        const isOpen =
          activeTerm?.entry.term.toLowerCase() === seg.entry.term.toLowerCase();

        return (
          <span key={i} className="relative inline">
            <button
              type="button"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const openUpward =
                  typeof window !== "undefined" &&
                  window.innerHeight - rect.bottom < 250;
                setActiveTerm((prev) =>
                  prev?.entry.term.toLowerCase() === seg.entry.term.toLowerCase()
                    ? null
                    : { entry: seg.entry, matchedWord: seg.value, openUpward }
                );
              }}
              aria-expanded={isOpen}
              title={`What is "${seg.value}"?`}
              className={`inline cursor-pointer border-b border-dotted pb-[1px] transition-colors lekt-ease ${
                isOpen
                  ? "border-accentSignal bg-accentSignal/15 text-textPrimary"
                  : "border-accentSignal/70 text-textPrimary hover:border-accentSignal hover:bg-accentSignal/10"
              }`}
            >
              {seg.value}
            </button>

            {isOpen && activeTerm && (
              <span
                ref={popoverRef}
                role="dialog"
                aria-label={`Definition of ${activeTerm.entry.term}`}
                className={`fixed inset-x-4 bottom-4 z-50 block rounded-xl border border-borderSubtle bg-surface p-3.5 text-left shadow-2xl sm:absolute sm:inset-x-auto sm:left-0 sm:w-[320px] ${
                  activeTerm.openUpward
                    ? "sm:bottom-full sm:top-auto sm:mb-2"
                    : "sm:bottom-auto sm:top-full sm:mt-2"
                }`}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-accentSignal">
                    <BookOpen className="h-3 w-3 shrink-0" />
                    <span>{activeTerm.entry.term}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTerm(null)}
                    aria-label="Close term definition"
                    className="rounded p-0.5 text-textMuted transition-colors hover:bg-elevated hover:text-textPrimary"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>

                <span className="mt-1.5 block font-sans text-[13px] leading-[1.55] text-textPrimary">
                  {renderInlineMath(activeTerm.entry.definition)}
                </span>

                {activeTerm.entry.inPaper && (
                  <span className="mt-2 block rounded-md bg-elevated/80 px-2.5 py-1.5 font-sans text-[12px] leading-[1.45] text-textSecondary">
                    <span className="font-medium text-textPrimary">In this paper: </span>
                    {renderInlineMath(activeTerm.entry.inPaper)}
                  </span>
                )}

                <span className="mt-2.5 flex items-center justify-between border-t border-borderSubtle pt-2">
                  <span className="font-mono text-[10px] text-textMuted">
                    First-use term note
                  </span>
                  <a
                    href={`https://www.google.com/search?q=${encodeURIComponent(
                      `${activeTerm.entry.term} research meaning`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-sans text-[11.5px] font-medium text-accentSignal transition-opacity hover:opacity-80"
                  >
                    <span>Search Google</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </a>
                </span>
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
});
