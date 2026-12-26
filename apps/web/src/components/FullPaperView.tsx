"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Headphones,
  Moon,
  Pause,
  Play,
  Sun,
  Type,
  X,
  ZoomIn,
} from "lucide-react";
import type { FeedItem } from "@lekt/shared";
import { getApiBaseUrl, sendInteraction } from "@/lib/api";
import {
  collectCardEvidence,
  findBestEvidence,
  findEvidenceHighlightRange,
  findMatchingSectionId,
  segmentVerifiedNumbers,
  type EvidenceSpan,
} from "@/lib/evidence";
import {
  buildFullPaperViewModel,
  type PaperFigure,
} from "@/lib/paperViewAdapter";
import { computeFirstUseByBlock } from "./GlossaryText";
import { EquationBlock, MathText } from "./MathText";
import { FigureLightbox } from "./FigureLightbox";

type DisclosureMode = "compact" | "original";

interface FullPaperViewProps {
  item: FeedItem;
}

function PaperFigureCard({
  figure,
  mode,
  onZoom,
}: {
  figure: PaperFigure;
  mode: DisclosureMode;
  onZoom: (fig: PaperFigure) => void;
}) {
  return (
    <figure className="mt-6 overflow-hidden rounded-xl border border-borderSubtle bg-surface">
      <button
        type="button"
        onClick={() => onZoom(figure)}
        aria-label={`Inspect ${figure.label}`}
        className="group relative block w-full bg-[#FAF8F4] p-4 text-left sm:p-5"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={figure.url}
          alt={figure.caption}
          referrerPolicy="no-referrer"
          className="mx-auto max-h-[420px] w-full object-contain transition-transform duration-200 group-hover:scale-[1.01]"
        />
        <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-md border border-black/10 bg-white/90 px-2 py-1 font-mono text-[10.5px] text-neutral-700 opacity-85 shadow-sm transition-opacity group-hover:opacity-100">
          <ZoomIn className="h-3 w-3" />
          <span>Zoom</span>
        </span>
      </button>
      <figcaption className="border-t border-borderSubtle px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] font-medium text-accentSignal">
            {figure.label}
          </span>
          {mode === "compact" && figure.llmReason && (
            <span className="font-sans text-[12.5px] font-medium text-textPrimary">
              — {figure.llmReason}
            </span>
          )}
        </div>
        <p className="mt-1 font-sans text-[12.5px] leading-[1.55] text-textMuted">
          {figure.caption}
        </p>
      </figcaption>
    </figure>
  );
}

export function FullPaperView({ item }: FullPaperViewProps) {
  const vm = useMemo(() => buildFullPaperViewModel(item), [item]);
  const { paper, card } = item;

  const [globalMode, setGlobalMode] = useState<DisclosureMode>("compact");
  const [sectionOverrides, setSectionOverrides] = useState<
    Record<string, DisclosureMode>
  >({});

  const [readerFont, setReaderFont] = useState<"sans" | "serif">("sans");
  const [readerSize, setReaderSize] = useState<"sm" | "md" | "lg">("md");
  const [aaOpen, setAaOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const progressBarRef = useRef<HTMLDivElement | null>(null);

  const [showAllAuthors, setShowAllAuthors] = useState(false);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioSpeed, setAudioSpeed] = useState<1 | 1.25 | 1.5>(1);
  const [audioElapsed, setAudioElapsed] = useState(0);
  const [audioDuration, setAudioDuration] = useState(card.audio_duration_sec);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [activeFigure, setActiveFigure] = useState<PaperFigure | null>(null);
  const [activeEvidence, setActiveEvidence] = useState<{
    span: EvidenceSpan;
    token?: string;
  } | null>(null);

  const evidence = useMemo(() => collectCardEvidence(card), [card]);

  const compactReadMinutes = useMemo(() => {
    const words = [
      vm.deltaText,
      vm.abstractCompact,
      ...vm.sections.flatMap((s) => [
        s.compactLead,
        ...s.compactBullets.map((b) => `${b.lead} ${b.text}`),
      ]),
    ]
      .join(" ")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    return Math.max(1, Math.round(words / 220));
  }, [vm]);

  const jumpTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (jumpTimerRef.current !== null) {
        window.clearTimeout(jumpTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!activeEvidence) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveEvidence(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeEvidence]);

  useEffect(() => {
    if (!aaOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAaOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [aaOpen]);

  const matchedEvidenceSectionId = useMemo(
    () =>
      activeEvidence
        ? findMatchingSectionId(activeEvidence.span.section, vm.sections)
        : null,
    [activeEvidence, vm.sections],
  );

  const jumpToEvidenceSection = (sectionId: string) => {
    const resolvedId = findMatchingSectionId(sectionId, vm.sections);
    setActiveEvidence(null);
    if (resolvedId) {
      setSectionOverrides((prev) => ({ ...prev, [resolvedId]: "original" }));
      if (jumpTimerRef.current !== null) {
        window.clearTimeout(jumpTimerRef.current);
      }
      jumpTimerRef.current = window.setTimeout(() => {
        document.getElementById(resolvedId)?.scrollIntoView({ behavior: "smooth", block: "start" });
        jumpTimerRef.current = null;
      }, 60);
    }
  };

  const audioSrc = card.audio_url
    ? card.audio_url.startsWith("http")
      ? card.audio_url
      : `${getApiBaseUrl()}${card.audio_url}`
    : `${getApiBaseUrl()}/v1/audio/${paper.id}.mp3`;

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = audioSpeed;
  }, [audioSpeed]);

  const toggleAudio = () => {
    const el = audioRef.current;
    if (!el) return;
    if (audioPlaying) {
      el.pause();
      setAudioPlaying(false);
    } else {
      void el.play().then(
        () => setAudioPlaying(true),
        () => setAudioPlaying(false)
      );
    }
  };

  const figureMap = useMemo(
    () => new Map(vm.figures.map((f) => [f.id, f])),
    [vm.figures]
  );

  const getSectionMode = (sectionId: string): DisclosureMode =>
    sectionOverrides[sectionId] ?? globalMode;

  // Measures how often the compact text isn't enough and the reader switches to the original.
  const loggedOriginal = useRef(false);
  const logOriginal = (mode: DisclosureMode, detail: string) => {
    if (mode !== "original" || loggedOriginal.current) return;
    loggedOriginal.current = true;
    void sendInteraction(paper.id, "open_original", { detail });
  };

  const setGlobalAndClearOverrides = (mode: DisclosureMode) => {
    setGlobalMode(mode);
    setSectionOverrides({});
    logOriginal(mode, "all");
  };

  const toggleSectionMode = (sectionId: string, mode: DisclosureMode) => {
    setSectionOverrides((prev) => ({ ...prev, [sectionId]: mode }));
    logOriginal(mode, sectionId.slice(0, 64));
  };

  useEffect(() => {
    void sendInteraction(paper.id, "open_full_text");
  }, [paper.id]);

  useEffect(() => {
    try {
      const f = localStorage.getItem("lekt_reader_font");
      const s = localStorage.getItem("lekt_reader_size");
      if (f === "sans" || f === "serif") setReaderFont(f);
      if (s === "sm" || s === "md" || s === "lg") setReaderSize(s);

      const savedTheme = localStorage.getItem("lekt-theme");
      const isDark = savedTheme
        ? savedTheme === "dark"
        : document.documentElement.classList.contains("dark");
      setTheme(isDark ? "dark" : "light");
      document.documentElement.classList.toggle("dark", isDark);
    } catch {
      // ignore storage failures
    }
  }, []);

  useEffect(() => {
    let rafId = 0;
    const updateProgress = () => {
      rafId = 0;
      const el = progressBarRef.current;
      if (!el) return;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const pct = max > 0 ? Math.min(100, Math.round((window.scrollY / max) * 100)) : 0;
      el.style.width = `${pct}%`;
    };
    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateProgress);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    updateProgress();
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    try {
      localStorage.setItem("lekt-theme", next);
    } catch {
      // ignore
    }
  };

  // Compute deterministic first-use glossary assignments across active visible prose
  const firstUseByBlock = useMemo(() => {
    const abstractMode = sectionOverrides["abstract"] ?? globalMode;
    const blocks: Array<{ id: string; text: string }> = [
      { id: "delta", text: vm.deltaText },
      {
        id: "abstract",
        text:
          abstractMode === "original" ? vm.abstractOriginal : vm.abstractCompact,
      },
      ...vm.sections.flatMap((sec) => {
        const mode = sectionOverrides[sec.id] ?? globalMode;
        if (mode === "original") {
          return sec.originalBlocks
            .filter((b) => b.type === "paragraph")
            .map((b) => ({
              id: `${sec.id}-orig-${b.id}`,
              text: b.type === "paragraph" ? b.text : "",
            }));
        }
        return sec.compactBullets.map((b, idx) => ({
          id: `${sec.id}-cmp-${idx}`,
          text: `${b.lead} ${b.text}`,
        }));
      }),
    ];
    return computeFirstUseByBlock(blocks, vm.glossary);
  }, [vm, globalMode, sectionOverrides]);

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const bodySizeClass =
    readerSize === "sm"
      ? "text-[14px] leading-[1.65]"
      : readerSize === "lg"
        ? "text-[19px] leading-[1.78]"
        : "text-[16px] leading-[1.72]";

  const abstractMode = getSectionMode("abstract");

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-canvas text-textPrimary">
      {/* Top Sticky Reading Bar + 2px Progress Hairline */}
      <header className="sticky top-0 z-30 border-b border-borderSubtle bg-surface/90 backdrop-blur-md">
        <div
          ref={progressBarRef}
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-[2px] w-0 bg-accentSignal lekt-ease transition-[width] duration-150"
        />
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-8">
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <Link
              href="/feed"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[12.5px] font-medium text-textSecondary transition-colors hover:bg-elevated hover:text-textPrimary sm:px-2.5 sm:text-[13px]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Feed</span>
            </Link>
            <span className="hidden h-4 w-[1px] bg-borderSubtle sm:inline-block" />
            <span className="hidden font-mono text-[11px] tabular-nums text-textMuted md:inline">
              {vm.venueLabel} · {paper.arxiv_id ?? vm.year}
            </span>
          </div>

          {/* Global User-Controlled Disclosure Switcher: Compact | Original */}
          <div
            role="group"
            aria-label="Paper reading disclosure level"
            className="inline-flex rounded-lg border border-borderSubtle bg-elevated/70 p-0.5"
          >
            {(
              [
                { key: "compact", label: "Compact" },
                { key: "original", label: "Original" },
              ] as const
            ).map((opt) => {
              const active = globalMode === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setGlobalAndClearOverrides(opt.key)}
                  className={`rounded-md px-2 py-1 font-sans text-[11.5px] font-medium transition-colors sm:px-3 sm:text-[12px] ${
                    active
                      ? "bg-surface text-textPrimary shadow-sm"
                      : "text-textMuted hover:text-textPrimary"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="relative flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAaOpen((v) => !v)}
              aria-expanded={aaOpen}
              aria-label="Typography settings"
              className={`flex h-8 items-center gap-1 rounded-lg px-2.5 text-[12px] font-medium transition-colors ${
                aaOpen
                  ? "bg-elevated text-textPrimary"
                  : "text-textMuted hover:bg-elevated hover:text-textPrimary"
              }`}
            >
              <Type className="h-3.5 w-3.5" />
              <span className="font-display text-[12.5px]">Aa</span>
            </button>

            {aaOpen && (
              <div className="absolute right-0 top-11 z-50 w-52 rounded-xl border border-borderSubtle bg-surface p-3 shadow-xl">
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

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-textMuted transition-colors hover:bg-elevated hover:text-textPrimary"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {paper.oa_pdf_url && (
              <a
                href={paper.oa_pdf_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void sendInteraction(paper.id, "open_pdf", { detail: "reader" })}
                className="hidden items-center gap-1 rounded-lg border border-borderSubtle px-2.5 py-1 text-[12px] font-medium text-textSecondary transition-colors hover:text-textPrimary sm:inline-flex"
              >
                <span>PDF</span>
                <ArrowUpRight className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
      </header>

      {/* Main Centered Reading Layout with Quiet Dynamic Outline Rail */}
      <div className="mx-auto flex max-w-6xl gap-10 px-4 py-10 sm:px-8 lg:py-12">
        <aside className="hidden w-44 shrink-0 lg:block">
          <nav
            aria-label="Paper sections"
            className="sticky top-24 space-y-1.5 border-l border-borderSubtle pl-3.5"
          >
            <p className="pb-1 font-mono text-[10px] uppercase tracking-[0.1em] text-textMuted">
              Contents
            </p>
            <a
              href="#abstract"
              className="block py-1 text-[12.5px] text-textSecondary transition-colors hover:text-textPrimary"
            >
              Abstract
            </a>
            {vm.sections.map((sec) => (
              <a
                key={sec.id}
                href={`#${sec.id}`}
                className="block py-1 text-[12.5px] text-textSecondary transition-colors hover:text-textPrimary"
              >
                {sec.number ? `${sec.number}. ` : ""}
                {sec.heading.split(" & ")[0]}
              </a>
            ))}
          </nav>
        </aside>

        {/* Primary Reading Column */}
        <main
          className={`mx-auto w-full min-w-0 max-w-[68ch] break-words ${
            readerFont === "serif" ? "font-display" : "font-sans"
          } ${bodySizeClass}`}
        >
          {/* Provenance, Title, Authors & Orientation */}
          <section aria-label="Paper overview">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11.5px] tabular-nums text-textMuted">
              <span className="font-medium text-accentSignal">{vm.venueLabel}</span>
              {vm.year && (
                <>
                  <span>·</span>
                  <span>{vm.year}</span>
                </>
              )}
              {paper.read_time_minutes ? (
                <>
                  <span>·</span>
                  <span>
                    Compact {compactReadMinutes} min · Original {paper.read_time_minutes} min
                  </span>
                </>
              ) : (
                <>
                  <span>·</span>
                  <span>Compact {compactReadMinutes} min</span>
                </>
              )}
              {paper.citation_count > 0 && (
                <>
                  <span>·</span>
                  <span>{paper.citation_count} citations</span>
                </>
              )}
              {card.impact_badge && (
                <>
                  <span>·</span>
                  <span className="text-textSecondary">{card.impact_badge}</span>
                </>
              )}
            </div>

            <h1 className="mt-3 font-display text-[24px] font-medium leading-[1.2] tracking-[-0.02em] text-textPrimary sm:text-[34px]">
              {paper.title}
            </h1>

            <div className="mt-3 text-[13.5px] leading-relaxed text-textMuted">
              {showAllAuthors ? (
                <span>{vm.allAuthors.join(", ")}</span>
              ) : (
                <span>{vm.primaryAuthors.join(" … ")}</span>
              )}
              {vm.remainingAuthorCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllAuthors((v) => !v)}
                  className="ml-2 font-mono text-[11.5px] text-accentSignal hover:underline"
                >
                  {showAllAuthors
                    ? "Collapse authors"
                    : `+${vm.remainingAuthorCount} more`}
                </button>
              )}
            </div>

            {/* Core Delta */}
            <div className="mt-6 rounded-xl border border-borderSubtle bg-surface p-5">
              <p className="font-mono text-[10.5px] uppercase tracking-[0.09em] text-accentSignal">
                Core Contribution · What Changed
              </p>
              <p className="mt-2 text-[1.04em] leading-[1.6] text-textPrimary">
                {(() => {
                  const segs = segmentVerifiedNumbers(vm.deltaText, evidence);
                  if (!segs.some((s) => s.evidence)) {
                    return <MathText text={vm.deltaText} terms={firstUseByBlock["delta"] ?? []} />;
                  }
                  return segs.map((seg, i) =>
                    seg.evidence ? (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setActiveEvidence({ span: seg.evidence!, token: seg.text })}
                        title={`Verify "${seg.text}" in ${seg.evidence.section}`}
                        className="inline rounded px-0.5 font-medium text-accentSignal underline decoration-accentSignal/60 decoration-dotted underline-offset-4 transition-colors hover:bg-accentSignal/15"
                      >
                        {seg.text}
                      </button>
                    ) : (
                      <MathText key={i} text={seg.text} terms={firstUseByBlock["delta"] ?? []} />
                    )
                  );
                })()}
              </p>
              {vm.scopeTags.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-textMuted">
                    Scope:
                  </span>
                  {vm.scopeTags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md bg-elevated px-2 py-0.5 font-mono text-[11px] text-textSecondary"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Quiet 60s Audio Brief Bar */}
            <div className="mt-4 flex items-center justify-between rounded-xl border border-borderSubtle bg-surface/60 px-4 py-2.5">
              <audio
                ref={audioRef}
                src={audioSrc}
                preload="none"
                onLoadedMetadata={(e) => {
                  const dur = e.currentTarget.duration;
                  if (Number.isFinite(dur) && dur > 0) setAudioDuration(Math.round(dur));
                }}
                onTimeUpdate={(e) => setAudioElapsed(Math.floor(e.currentTarget.currentTime))}
                onPause={() => setAudioPlaying(false)}
                onError={() => setAudioPlaying(false)}
                onEnded={() => {
                  setAudioPlaying(false);
                  setAudioElapsed(0);
                }}
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={toggleAudio}
                  aria-label={audioPlaying ? "Pause audio brief" : "Play audio brief"}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-textPrimary text-canvas transition-opacity hover:opacity-90"
                >
                  {audioPlaying ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="ml-0.5 h-3.5 w-3.5" />
                  )}
                </button>
                <div>
                  <p className="flex items-center gap-1.5 font-sans text-[12.5px] font-medium text-textPrimary">
                    <Headphones className="h-3.5 w-3.5 text-textMuted" />
                    <span>Spoken Researcher Dialogue</span>
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-textMuted">
                    {formatDuration(audioElapsed)} / {formatDuration(audioDuration)} ·{" "}
                    {audioPlaying ? "Playing" : "Ready"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setAudioSpeed((s) => (s === 1 ? 1.25 : s === 1.25 ? 1.5 : 1))
                }
                className="rounded-md border border-borderSubtle px-2 py-1 font-mono text-[11px] tabular-nums text-textSecondary hover:text-textPrimary"
              >
                {audioSpeed}×
              </button>
            </div>
          </section>

          {/* ABSTRACT with per-section Compact | Original toggle */}
          <section
            id="abstract"
            className="mt-10 scroll-mt-20 border-t border-borderSubtle pt-8"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-[22px] font-medium tracking-[-0.01em] text-textPrimary">
                Abstract
              </h2>
              <div className="inline-flex rounded-md border border-borderSubtle bg-elevated/50 p-0.5">
                {(["compact", "original"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={abstractMode === m}
                    onClick={() => toggleSectionMode("abstract", m)}
                    className={`rounded px-2 py-0.5 font-mono text-[10.5px] capitalize transition-colors ${
                      abstractMode === m
                        ? "bg-surface text-textPrimary shadow-sm"
                        : "text-textMuted hover:text-textPrimary"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-3.5 leading-[1.72] text-textSecondary">
              <MathText
                text={
                  abstractMode === "original"
                    ? vm.abstractOriginal
                    : vm.abstractCompact
                }
                terms={firstUseByBlock["abstract"] ?? []}
              />
            </p>
          </section>

          {/* Dynamic Paper Sections: Compact (LLM-curated + selected figures) OR Original (Verbatim lossless) */}
          {vm.sections.map((sec) => {
            const mode = getSectionMode(sec.id);

            return (
              <section
                key={sec.id}
                id={sec.id}
                className="mt-10 scroll-mt-20 border-t border-borderSubtle pt-8"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="font-display text-[22px] font-medium tracking-[-0.01em] text-textPrimary">
                      {sec.number ? `${sec.number}. ` : ""}
                      {sec.heading}
                    </h2>
                    <p className="mt-0.5 font-sans text-[13px] text-textMuted">
                      {mode === "original" ? (
                        "Verbatim source text"
                      ) : (
                        <MathText text={sec.compactLead} terms={[]} />
                      )}
                    </p>
                  </div>

                  {/* Per-section Compact | Original toggle */}
                  <div className="inline-flex rounded-md border border-borderSubtle bg-elevated/50 p-0.5">
                    {(["compact", "original"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={mode === m}
                        onClick={() => toggleSectionMode(sec.id, m)}
                        className={`rounded px-2 py-0.5 font-mono text-[10.5px] capitalize transition-colors ${
                          mode === m
                            ? "bg-surface text-textPrimary shadow-sm"
                            : "text-textMuted hover:text-textPrimary"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                {mode === "compact" ? (
                  <>
                    <ul className="mt-5 space-y-4">
                      {sec.compactBullets.map((b, idx) => {
                        const segs = segmentVerifiedNumbers(b.text, evidence);
                        const hasClickableNum = segs.some((s) => s.evidence);
                        const fallbackEv = findBestEvidence(`${b.lead} ${b.text}`, evidence);
                        return (
                          <li
                            key={`${sec.id}-cmp-${idx}`}
                            className="leading-[1.7] text-textSecondary"
                          >
                            <span className="font-semibold text-textPrimary">
                              <MathText text={b.lead} terms={[]} />
                            </span>{" "}
                            {hasClickableNum ? (
                              segs.map((seg, i) =>
                                seg.evidence ? (
                                  <button
                                    key={i}
                                    type="button"
                                    onClick={() =>
                                      setActiveEvidence({ span: seg.evidence!, token: seg.text })
                                    }
                                    title={`Verify "${seg.text}" in ${seg.evidence.section}`}
                                    className="inline rounded px-0.5 font-medium text-accentSignal underline decoration-accentSignal/60 decoration-dotted underline-offset-4 transition-colors hover:bg-accentSignal/15"
                                  >
                                    {seg.text}
                                  </button>
                                ) : (
                                  <MathText
                                    key={i}
                                    text={seg.text}
                                    terms={firstUseByBlock[`${sec.id}-cmp-${idx}`] ?? []}
                                  />
                                )
                              )
                            ) : (
                              <MathText
                                text={b.text}
                                terms={firstUseByBlock[`${sec.id}-cmp-${idx}`] ?? []}
                              />
                            )}
                            {fallbackEv && (
                              <button
                                type="button"
                                onClick={() => setActiveEvidence({ span: fallbackEv })}
                                className="ml-2 inline-flex items-center rounded border border-borderSubtle px-1.5 py-0.5 font-mono text-[10px] text-textMuted transition-colors hover:border-accentSignal/50 hover:text-accentSignal"
                                aria-label="View source quote in paper"
                              >
                                {fallbackEv.section}
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>

                    {/* LLM-Selected Visuals for this section */}
                    {sec.compactFigureIds.map((figId) => {
                      const fig = figureMap.get(figId);
                      if (!fig) return null;
                      return (
                        <PaperFigureCard
                          key={fig.id}
                          figure={fig}
                          mode="compact"
                          onZoom={setActiveFigure}
                        />
                      );
                    })}
                  </>
                ) : (
                  <div className="mt-5 space-y-4">
                    {sec.originalBlocks.map((block) => {
                      if (block.type === "paragraph") {
                        return (
                          <p
                            key={block.id}
                            className="leading-[1.75] text-textSecondary"
                          >
                            <MathText
                              text={block.text}
                              terms={
                                firstUseByBlock[`${sec.id}-orig-${block.id}`] ??
                                []
                              }
                            />
                          </p>
                        );
                      }
                      if (block.type === "equation") {
                        return <EquationBlock key={block.id} latex={block.latex} />;
                      }
                      if (block.type === "figure") {
                        const fig = figureMap.get(block.figureId);
                        if (!fig) return null;
                        return (
                          <PaperFigureCard
                            key={block.id}
                            figure={fig}
                            mode="original"
                            onZoom={setActiveFigure}
                          />
                        );
                      }
                      return null;
                    })}
                  </div>
                )}

                {/* Results Baseline Comparison Table */}
                {sec.id === "sec-3" && vm.metrics.length > 0 && (
                  <div className="mt-6 overflow-x-auto rounded-xl border border-borderSubtle bg-surface">
                    <table className="w-full border-collapse text-left font-sans text-[13px]">
                      <thead>
                        <tr className="border-b border-borderSubtle bg-elevated/50 font-mono text-[10.5px] uppercase tracking-[0.07em] text-textMuted">
                          <th className="px-4 py-2.5 font-medium">Dataset</th>
                          <th className="px-4 py-2.5 font-medium">Metric</th>
                          <th className="px-4 py-2.5 font-medium">Result</th>
                          <th className="px-4 py-2.5 font-medium">Baseline</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-borderSubtle font-mono text-[12px] tabular-nums">
                        {vm.metrics.map((m, idx) => (
                          <tr key={idx}>
                            <td className="px-4 py-2.5 text-textPrimary">
                              <MathText text={m.dataset} terms={[]} />
                            </td>
                            <td className="px-4 py-2.5 text-textSecondary">
                              <MathText text={m.metric} terms={[]} />
                            </td>
                            <td className="px-4 py-2.5 font-semibold text-accentSignal">
                              <MathText text={m.value} terms={[]} />
                            </td>
                            <td className="px-4 py-2.5 text-textMuted">
                              {m.baseline ? <MathText text={m.baseline} terms={[]} /> : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </main>
      </div>

      <FigureLightbox
        open={Boolean(activeFigure)}
        figureUrl={activeFigure?.url}
        caption={activeFigure?.caption}
        title={paper.title}
        impactBadge={card.impact_badge}
        onClose={() => setActiveFigure(null)}
      />

      {activeEvidence && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Source verification"
          onClick={() => setActiveEvidence(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-borderSubtle bg-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.09em] text-accentSignal">
                  Source Quote
                </span>
                <span className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[10.5px] text-textSecondary">
                  {activeEvidence.span.section} · {activeEvidence.span.layer}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveEvidence(null)}
                aria-label="Close source quote"
                className="rounded-md p-1 text-textMuted transition-colors hover:bg-elevated hover:text-textPrimary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <blockquote className="mt-3 rounded-lg border-l-2 border-accentSignal bg-elevated/60 px-4 py-3 font-sans text-[14px] leading-[1.65] text-textPrimary">
              “
              {(() => {
                const quote = activeEvidence.span.quote;
                const token = activeEvidence.token;
                if (!token) return quote;
                const range = findEvidenceHighlightRange(quote, token);
                if (!range) return quote;
                return (
                  <>
                    {quote.slice(0, range.start)}
                    <mark className="rounded bg-accentSignal/25 px-1 text-textPrimary">
                      {quote.slice(range.start, range.end)}
                    </mark>
                    {quote.slice(range.end)}
                  </>
                );
              })()}
              ”
            </blockquote>
            <div className="mt-4 flex items-center justify-end gap-2">
              {matchedEvidenceSectionId && (
                <button
                  type="button"
                  onClick={() => jumpToEvidenceSection(matchedEvidenceSectionId)}
                  className="rounded-lg bg-accentSignal px-3 py-1.5 font-sans text-[12.5px] font-medium text-[#121110] transition-opacity hover:opacity-90"
                >
                  Jump to section in Original
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveEvidence(null)}
                className="rounded-lg border border-borderSubtle bg-elevated px-3 py-1.5 font-sans text-[12.5px] text-textSecondary hover:text-textPrimary"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
