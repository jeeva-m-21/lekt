"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Bookmark,
  Brain,
  Check,
  Copy,
  Eye,
  EyeOff,
  FileText,
  FolderPlus,
  Headphones,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  ThumbsUp,
  Type,
  X,
} from "lucide-react";
import type { FeedItem } from "@lekt/shared";
import { sendInteraction } from "@/lib/api";

interface ReaderPaneProps {
  item: FeedItem | null;
  liked: boolean;
  bookmarked: boolean;
  saved: boolean;
  note: string;
  onNoteChange: (note: string) => void;
  onToggleLike: () => void;
  onToggleBookmark: () => void;
  onToggleSave: () => void;
  onMuteTopic?: () => void;
  onClose: () => void;
}

export function ReaderPane({
  item,
  liked,
  bookmarked,
  saved,
  note,
  onNoteChange,
  onToggleLike,
  onToggleBookmark,
  onToggleSave,
  onMuteTopic,
  onClose,
}: ReaderPaneProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollPct, setScrollPct] = useState(0);
  const [wideMode, setWideMode] = useState(false);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioSpeed, setAudioSpeed] = useState<1 | 1.25 | 1.5>(1);
  const [copiedBibtex, setCopiedBibtex] = useState(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [showScript, setShowScript] = useState(false);
  const [aaOpen, setAaOpen] = useState(false);
  const [readerFont, setReaderFont] = useState<"sans" | "serif">("sans");
  const [readerSize, setReaderSize] = useState<"sm" | "md" | "lg">("md");
  const [recallRevealed, setRecallRevealed] = useState(false);

  useEffect(() => {
    try {
      const savedFont = localStorage.getItem("lekt_reader_font");
      const savedSize = localStorage.getItem("lekt_reader_size");
      if (savedFont === "serif" || savedFont === "sans") setReaderFont(savedFont);
      if (savedSize === "sm" || savedSize === "md" || savedSize === "lg") {
        setReaderSize(savedSize);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    setAudioPlaying(false);
    setCopiedBibtex(false);
    setCopiedMarkdown(false);
    setShowScript(false);
    setRecallRevealed(false);
    setScrollPct(0);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [item?.paper.id]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const { paper, card } = item;
  const venueOrCat = paper.venue ?? paper.categories[0] ?? "arXiv";
  const year = paper.published_at.slice(0, 4);
  const primaryMetric = card.hook.highlight_metric ?? card.impact_badge;

  const handleCopyBibtex = () => {
    const firstAuthorLast =
      paper.authors[0]?.name.split(" ").slice(-1)[0]?.toLowerCase() ?? "author";
    const key = `${firstAuthorLast}${year}`;
    const bib = `@article{${key},\n  title={${paper.title}},\n  author={${paper.authors
      .map((a) => a.name)
      .join(" and ")}},\n  year={${year}},\n  eprint={${
      paper.arxiv_id ?? ""
    }},\n  archivePrefix={arXiv}\n}`;
    navigator.clipboard?.writeText(bib);
    setCopiedBibtex(true);
    window.setTimeout(() => setCopiedBibtex(false), 1800);
  };

  const handleCopyMarkdown = () => {
    const md = [
      `# ${paper.title}`,
      `${venueOrCat} · ${paper.authors.map((a) => a.name).join(", ")} (${year})`,
      "",
      card.hook.text,
      "",
      "## Problem",
      ...card.problem.bullets.map((b) => `- **${b.lead}** ${b.text}`),
      "",
      "## Method",
      ...card.method.bullets.map((b, i) => `${i + 1}. **${b.lead}** ${b.text}`),
      "",
      "## Results",
      ...card.results.bullets.map((b) => `- **${b.lead}** ${b.text}`),
      "",
      "## Limitations",
      ...card.limitations.bullets.map((b) => `- **${b.lead}** ${b.text}`),
      note ? `\n## Note\n${note}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    navigator.clipboard?.writeText(md);
    setCopiedMarkdown(true);
    window.setTimeout(() => setCopiedMarkdown(false), 1800);
  };

  const cycleSpeed = () => {
    setAudioSpeed((s) => (s === 1 ? 1.25 : s === 1.25 ? 1.5 : 1));
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setScrollPct(max > 0 ? Math.min(100, Math.round((el.scrollTop / max) * 100)) : 0);
  };

  return (
    <aside
      aria-label="Reading mode"
      className={`fixed inset-0 z-40 flex flex-col bg-surface lekt-ease transition-[width] duration-200 lg:static lg:z-auto lg:h-screen lg:shrink-0 lg:border-l lg:border-borderSubtle ${
        wideMode ? "lg:w-[640px] xl:w-[680px]" : "lg:w-[500px] xl:w-[540px]"
      }`}
    >
      {/* Top Sticky Reader Bar + 2px Reading Progress Hairline */}
      <div className="relative flex h-14 shrink-0 items-center justify-between border-b border-borderSubtle px-6">
        <div
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-[2px] bg-accentSignal lekt-ease transition-[width] duration-150"
          style={{ width: `${scrollPct}%` }}
        />
        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-textMuted">
          <span className="font-medium text-textSecondary">{venueOrCat}</span>
          <span>·</span>
          <span>{paper.arxiv_id ?? year}</span>
          {paper.citation_count > 0 && (
            <>
              <span>·</span>
              <span>{paper.citation_count} citations</span>
            </>
          )}
        </div>

        <div className="relative flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAaOpen((v) => !v)}
            aria-expanded={aaOpen}
            aria-label="Reader typography settings"
            title="Typography (Aa)"
            className={`flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium lekt-ease transition-colors ${
              aaOpen
                ? "bg-elevated text-textPrimary"
                : "text-textMuted hover:bg-elevated hover:text-textPrimary"
            }`}
          >
            <Type className="h-3.5 w-3.5" />
            <span className="font-display text-[12px]">Aa</span>
          </button>

          {aaOpen && (
            <div className="absolute right-0 top-10 z-50 w-52 rounded-xl border border-borderSubtle bg-surface p-3 shadow-lg">
              <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-textMuted">
                Typeface
              </p>
              <div className="mt-1.5 grid grid-cols-2 gap-1">
                {(["sans", "serif"] as const).map((font) => (
                  <button
                    key={font}
                    type="button"
                    onClick={() => {
                      setReaderFont(font);
                      try {
                        localStorage.setItem("lekt_reader_font", font);
                      } catch {}
                    }}
                    className={`rounded-md px-2 py-1 text-[12px] capitalize transition-colors ${
                      readerFont === font
                        ? "bg-elevated font-medium text-textPrimary"
                        : "text-textMuted hover:text-textPrimary"
                    } ${font === "serif" ? "font-display" : "font-sans"}`}
                  >
                    {font}
                  </button>
                ))}
              </div>
              <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.08em] text-textMuted">
                Size
              </p>
              <div className="mt-1.5 grid grid-cols-3 gap-1">
                {([
                  { key: "sm", label: "Small" },
                  { key: "md", label: "Medium" },
                  { key: "lg", label: "Large" },
                ] as const).map((sz) => (
                  <button
                    key={sz.key}
                    type="button"
                    onClick={() => {
                      setReaderSize(sz.key);
                      try {
                        localStorage.setItem("lekt_reader_size", sz.key);
                      } catch {}
                    }}
                    className={`rounded-md px-2 py-1 text-[11.5px] transition-colors ${
                      readerSize === sz.key
                        ? "bg-elevated font-medium text-textPrimary"
                        : "text-textMuted hover:text-textPrimary"
                    }`}
                  >
                    {sz.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {paper.oa_pdf_url && (
            <a
              href={paper.oa_pdf_url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => void sendInteraction(paper.id, "open_pdf", { detail: "pane" })}
              className="inline-flex items-center gap-1 rounded-md border border-borderSubtle px-2.5 py-1 text-[12px] font-medium text-textSecondary lekt-ease transition-colors hover:text-textPrimary"
            >
              <span>PDF</span>
              <ArrowUpRight className="h-3 w-3" />
            </a>
          )}
          <Link
            href={`/paper/${paper.id}`}
            aria-label="Expand to full paper view"
            title="Expand to full paper"
            className="flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-textMuted lekt-ease transition-colors hover:bg-elevated hover:text-textPrimary"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Full page</span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reading mode"
            className="flex h-7 w-7 items-center justify-center rounded-md text-textMuted lekt-ease transition-colors hover:bg-elevated hover:text-textPrimary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Text-First Editorial Brief */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`flex-1 overflow-y-auto px-6 py-7 sm:px-8 ${
          readerFont === "serif" ? "font-display" : "font-sans"
        } ${
          readerSize === "sm"
            ? "text-[13.5px]"
            : readerSize === "lg"
              ? "text-[16px]"
              : "text-[14.5px]"
        }`}
      >
        {/* Title & Authors */}
        <header>
          {primaryMetric && (
            <p className="font-mono text-[11px] font-medium tabular-nums text-accentSignal">
              {primaryMetric}
            </p>
          )}
          <h1 className="mt-1.5 max-w-[44ch] font-display text-[26px] font-medium leading-[1.2] tracking-[-0.02em] text-textPrimary">
            {paper.title}
          </h1>
          <p className="mt-2.5 text-[13px] leading-relaxed text-textMuted">
            {paper.authors
              .map((a) => (a.affiliation ? `${a.name} (${a.affiliation})` : a.name))
              .join(", ")}
          </p>
        </header>

        {/* Quiet Action & Audio Toolbar */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-y border-borderSubtle py-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAudioPlaying((p) => !p)}
              className="inline-flex items-center gap-1.5 rounded-md bg-elevated px-2.5 py-1 text-[12px] font-medium text-textPrimary lekt-ease transition-transform active:scale-[0.96]"
            >
              {audioPlaying ? (
                <Pause className="h-3 w-3 text-accentSignal" />
              ) : (
                <Play className="h-3 w-3 text-accentSignal" />
              )}
              <Headphones className="h-3.5 w-3.5 text-textMuted" />
              <span className="font-mono text-[11px] tabular-nums">
                {card.audio_duration_sec}s
              </span>
            </button>

            <button
              type="button"
              onClick={cycleSpeed}
              className="font-mono text-[11px] tabular-nums text-textMuted hover:text-textPrimary"
            >
              {audioSpeed}x
            </button>

            <button
              type="button"
              onClick={() => setShowScript((v) => !v)}
              className="text-[11.5px] text-textMuted hover:text-textPrimary"
            >
              {showScript ? "Hide script" : "Transcript"}
            </button>
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onToggleLike}
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                liked ? "text-accentSignal" : "text-textMuted hover:bg-elevated"
              }`}
              aria-label="Like"
            >
              <ThumbsUp className={`h-3.5 w-3.5 ${liked ? "fill-current" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onToggleBookmark}
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                bookmarked
                  ? "text-accentFocus"
                  : "text-textMuted hover:bg-elevated"
              }`}
              aria-label="Bookmark"
            >
              <Bookmark
                className={`h-3.5 w-3.5 ${bookmarked ? "fill-current" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onToggleSave}
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                saved ? "text-semanticPass" : "text-textMuted hover:bg-elevated"
              }`}
              aria-label="Save to library"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>

            {onMuteTopic && paper.categories[0] && (
              <button
                type="button"
                onClick={onMuteTopic}
                title={`Mute ${paper.categories[0]}`}
                aria-label={`Mute ${paper.categories[0]} topic`}
                className="flex h-7 w-7 items-center justify-center rounded-md text-textMuted transition-colors hover:bg-elevated hover:text-textPrimary"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
            )}

            <div className="mx-1 h-3.5 w-px bg-borderSubtle" />

            <button
              type="button"
              onClick={handleCopyBibtex}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[11px] text-textSecondary hover:bg-elevated hover:text-textPrimary"
            >
              {copiedBibtex ? (
                <Check className="h-3 w-3 text-semanticPass" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>BibTeX</span>
            </button>
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[11px] text-textSecondary hover:bg-elevated hover:text-textPrimary"
            >
              {copiedMarkdown ? (
                <Check className="h-3 w-3 text-semanticPass" />
              ) : (
                <FileText className="h-3 w-3" />
              )}
              <span>MD</span>
            </button>
          </div>
        </div>

        {/* Optional Audio Transcript */}
        {showScript && (
          <div className="mt-4 border-b border-borderSubtle pb-4">
            <p className="max-w-[58ch] text-[13.5px] leading-[1.65] text-textSecondary">
              {card.audio_script}
            </p>
          </div>
        )}

        {/* 1. Executive Summary (Clean Editorial Prose) */}
        <section className="mt-6">
          <h2 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-textMuted">
            Summary
          </h2>
          <p className="mt-2 max-w-[58ch] text-[15.5px] leading-[1.65] text-textPrimary">
            {card.hook.text}
          </p>
        </section>

        {/* 2. The Problem */}
        <section className="mt-7">
          <h2 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-textMuted">
            Problem
          </h2>
          <ul className="mt-2.5 space-y-2.5">
            {card.problem.bullets.map((b, i) => (
              <li
                key={i}
                className="max-w-[58ch] text-[14.5px] leading-[1.65] text-textSecondary"
              >
                <span className="font-medium text-textPrimary">{b.lead} </span>
                <span>{b.text}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 3. Methodology (Numbered Logical Steps) */}
        <section className="mt-7">
          <h2 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-textMuted">
            Approach
          </h2>
          <ol className="mt-2.5 space-y-3">
            {card.method.bullets.map((b, i) => (
              <li
                key={i}
                className="flex max-w-[58ch] gap-3 text-[14.5px] leading-[1.65] text-textSecondary"
              >
                <span className="mt-0.5 shrink-0 font-mono text-[11.5px] tabular-nums text-textMuted">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div>
                  <span className="font-medium text-textPrimary">
                    {b.lead}{" "}
                  </span>
                  <span>{b.text}</span>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* 4. Figure / Diagram Section (Honest, Professional Frame) */}
        {(card.key_figure_url || card.key_figure_caption) && (
          <section className="mt-7">
            <h2 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-textMuted">
              Figure &amp; Diagram
            </h2>
            <figure className="mt-2.5 overflow-hidden rounded-xl border border-borderSubtle bg-canvas/60">
              {card.key_figure_url ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={card.key_figure_url}
                  alt={card.key_figure_caption ?? paper.title}
                  className="max-h-64 w-full object-contain bg-elevated/40 p-2"
                />
              ) : (
                <div className="flex items-center justify-between gap-3 border-b border-borderSubtle px-4 py-3 text-[12.5px] text-textMuted">
                  <span className="flex items-center gap-2">
                    <ImageIcon className="h-4 w-4 text-textMuted" />
                    <span>Figure extraction pending</span>
                  </span>
                  {paper.ar5iv_url && (
                    <a
                      href={paper.ar5iv_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-accentFocus hover:underline"
                    >
                      <span>View on ar5iv</span>
                      <ArrowUpRight className="h-3 w-3" />
                    </a>
                  )}
                </div>
              )}
              {card.key_figure_caption && (
                <figcaption className="px-4 py-2.5 font-mono text-[11.5px] leading-relaxed text-textSecondary">
                  {card.key_figure_caption}
                </figcaption>
              )}
            </figure>
          </section>
        )}

        {/* 5. Results & Benchmarks */}
        <section className="mt-7">
          <h2 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-textMuted">
            Results
          </h2>
          <ul className="mt-2.5 space-y-2.5">
            {card.results.bullets.map((b, i) => (
              <li
                key={i}
                className="max-w-[58ch] text-[14.5px] leading-[1.65] text-textSecondary"
              >
                <span className="font-medium text-textPrimary">{b.lead} </span>
                <span>{b.text}</span>
              </li>
            ))}
          </ul>

          {card.results.metrics.length > 0 && (
            <div className="mt-4 overflow-hidden rounded-lg border border-borderSubtle">
              <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
                <thead>
                  <tr className="border-b border-borderSubtle text-textMuted">
                    <th className="px-3 py-2 font-normal">Dataset</th>
                    <th className="px-3 py-2 font-normal">Metric</th>
                    <th className="px-3 py-2 text-right font-normal">Result</th>
                    <th className="px-3 py-2 text-right font-normal">
                      Baseline
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderSubtle">
                  {card.results.metrics.map((m, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 text-textSecondary">
                        {m.dataset}
                      </td>
                      <td className="px-3 py-2 text-textMuted">{m.metric}</td>
                      <td className="px-3 py-2 text-right font-medium text-semanticPass">
                        {m.value}
                      </td>
                      <td className="px-3 py-2 text-right text-textMuted">
                        {m.baseline ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 6. Limitations */}
        <section className="mt-7">
          <h2 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-semanticWarn">
            Limitations
          </h2>
          <ul className="mt-2.5 space-y-2.5">
            {card.limitations.bullets.map((b, i) => (
              <li
                key={i}
                className="max-w-[58ch] text-[14.5px] leading-[1.65] text-textSecondary"
              >
                <span className="font-medium text-textPrimary">{b.lead} </span>
                <span>{b.text}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 7. Active Recall & Own-Words Retention */}
        <section className="mt-8 border-t border-borderSubtle pt-5">
          <div className="rounded-xl border border-borderSubtle bg-elevated/40 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-accentSignal">
                <Brain className="h-3.5 w-3.5" />
                Active Recall
              </span>
              <button
                type="button"
                onClick={() => setRecallRevealed((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] text-textSecondary lekt-ease transition-colors hover:bg-elevated hover:text-textPrimary"
              >
                <Eye className="h-3 w-3" />
                <span>{recallRevealed ? "Hide answer" : "Reveal takeaway"}</span>
              </button>
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-textSecondary">
              Before moving on: what core bottleneck does this paper solve, and what is the headline result?
            </p>
            {recallRevealed && (
              <div className="mt-2.5 border-t border-borderSubtle pt-2.5 text-[13px] leading-relaxed text-textPrimary">
                {primaryMetric && (
                  <p className="font-mono text-[11px] font-medium text-semanticPass">
                    {primaryMetric}
                  </p>
                )}
                <p className="mt-1">{card.hook.text}</p>
              </div>
            )}
          </div>

          <label
            htmlFor="reader-note"
            className="mt-5 block font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-textMuted"
          >
            Own Words · 1-Sentence Takeaway
          </label>
          <textarea
            id="reader-note"
            rows={3}
            value={note}
            onChange={(e) => onNoteChange(e.target.value)}
            placeholder="In one sentence, what is your key takeaway or implementation idea?"
            className="mt-2 w-full rounded-xl border border-borderSubtle bg-canvas px-3.5 py-2.5 text-[13.5px] leading-relaxed text-textPrimary placeholder:text-textMuted focus:border-accentFocus/50 focus:outline-none"
          />
        </section>
      </div>
    </aside>
  );
}
