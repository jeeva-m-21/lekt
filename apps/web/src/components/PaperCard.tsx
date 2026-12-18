"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Bookmark,
  ChevronDown,
  EyeOff,
  FolderPlus,
  Headphones,
  Pause,
  Play,
  ThumbsUp,
} from "lucide-react";
import {
  cardReadMinutes,
  filledCardLayers,
  isAbstractOnly,
  type CardLayerKey,
  type FeedItem,
  type InteractionType,
} from "@lekt/shared";
import { getApiBaseUrl } from "@/lib/api";
import { FigureLightbox } from "./FigureLightbox";

const loggedDwellIds = new Set<string>();
const DWELL_THRESHOLD_MS = 4000;

type PmrcTab = CardLayerKey;

interface PaperCardProps {
  item: FeedItem;
  isActive?: boolean;
  isReading?: boolean;
  liked: boolean;
  bookmarked: boolean;
  saved: boolean;
  onActivate?: () => void;
  onOpenReader: () => void;
  onExpand?: () => void;
  onDwell?: (dwellMs: number) => void;
  onToggleLike: () => void;
  onToggleBookmark: () => void;
  onToggleSave: () => void;
  onMuteTopic?: () => void;
  /** Reader events (section views, PDF opens, audio) that measure whether the card was enough. */
  onEvent?: (type: InteractionType, detail?: string) => void;
}

export function PaperCard({
  item,
  isActive = false,
  isReading = false,
  liked,
  bookmarked,
  saved,
  onActivate,
  onOpenReader,
  onExpand,
  onDwell,
  onToggleLike,
  onToggleBookmark,
  onToggleSave,
  onMuteTopic,
  onEvent,
}: PaperCardProps) {
  const { paper, card } = item;
  const tabs = filledCardLayers(card);
  const abstractOnly = isAbstractOnly(card);
  const cardMinutes = cardReadMinutes(card);
  const viewedSections = useRef(new Set<string>());

  const cardRef = useRef<HTMLElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<PmrcTab>(tabs[0]?.key ?? "problem");
  const [audioOpen, setAudioOpen] = useState(false);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioElapsed, setAudioElapsed] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [figureFailed, setFigureFailed] = useState(false);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    if (loggedDwellIds.has(paper.id)) return;

    let timerId: number | null = null;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) {
          if (!loggedDwellIds.has(paper.id) && timerId === null) {
            timerId = window.setTimeout(() => {
              timerId = null;
              if (!loggedDwellIds.has(paper.id)) {
                loggedDwellIds.add(paper.id);
                onDwell?.(DWELL_THRESHOLD_MS);
              }
            }, DWELL_THRESHOLD_MS);
          }
        } else if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
      },
      { threshold: 0.5 }
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [paper.id, onDwell]);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioDuration, setAudioDuration] = useState(card.audio_duration_sec);
  const audioSrc = card.audio_url
    ? card.audio_url.startsWith("http")
      ? card.audio_url
      : `${getApiBaseUrl()}${card.audio_url}`
    : `${getApiBaseUrl()}/v1/audio/${paper.id}.mp3`;

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !audioOpen) return;
    if (audioPlaying) {
      void el.play().catch(() => setAudioPlaying(false));
    } else {
      el.pause();
    }
  }, [audioPlaying, audioOpen]);

  const selectTab = (tab: PmrcTab) => {
    setActiveTab(tab);
    if (!viewedSections.current.has(tab)) {
      viewedSections.current.add(tab);
      onEvent?.("section_view", tab);
    }
  };

  const expandWithTab = (tab?: PmrcTab) => {
    if (tab && !tabs.some((t) => t.key === tab)) return; // that section is empty on this card
    if (!expanded) {
      onExpand?.();
    }
    setExpanded(true);
    selectTab(tab ?? activeTab);
  };

  const handleCardKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    ) {
      return;
    }
    if (e.key === "1") {
      expandWithTab("problem");
    } else if (e.key === "2") {
      expandWithTab("method");
    } else if (e.key === "3") {
      expandWithTab("results");
    } else if (e.key === "4") {
      expandWithTab("limitations");
    }
  };

  const leadAuthor = paper.authors[0]?.name ?? "Unknown";
  const authorSummary =
    paper.authors.length > 1 ? `${leadAuthor} et al.` : leadAuthor;
  const venueOrCat = paper.venue ?? paper.categories[0] ?? "arXiv";
  const year = paper.published_at.slice(0, 4);
  const primaryMetric = card.hook.highlight_metric ?? card.impact_badge;
  const sourceBadges = Array.from(
    new Set(
      (paper.sources ?? []).map((src) => {
        const lower = src.toLowerCase();
        if (lower === "huggingface") return "HF";
        if (lower === "hackernews") return "HN";
        if (lower === "arxiv") return "arXiv";
        return src;
      })
    )
  );

  const currentLayer = card[activeTab];
  const bullets = currentLayer.bullets.slice(0, 3);
  const audioProgressPct = Math.min(
    100,
    Math.round((audioElapsed / Math.max(1, audioDuration)) * 100)
  );

  const formatSeconds = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  return (
    <>
      <article
        ref={cardRef}
        tabIndex={0}
        onFocus={onActivate}
        onMouseEnter={onActivate}
        onKeyDown={handleCardKeyDown}
        aria-label={paper.title}
        className={`group lekt-card rounded-2xl border px-5 py-5 focus:outline-none sm:px-6 ${
          isReading
            ? "border-accentSignal/35 bg-elevated/35"
            : isActive
              ? "border-textPrimary/15 bg-surface"
              : "border-borderSubtle bg-surface hover:border-textPrimary/12"
        }`}
      >
        {/* 1. Quiet Single-Line Metadata */}
        <div className="flex items-center justify-between gap-3 text-[12px]">
          <div className="flex min-w-0 items-center gap-1.5 truncate text-textMuted">
            <span className="truncate">
              <span className="font-medium text-textSecondary">{venueOrCat}</span>
              <span className="mx-1.5">·</span>
              <span>{authorSummary}</span>
              <span className="mx-1.5">·</span>
              <span className="tabular-nums">{year}</span>
              {abstractOnly && (
                <span title="Written from the abstract; the full-text card isn't ready yet">
                  <span className="mx-1.5">·</span>
                  <span>Abstract only</span>
                </span>
              )}
            </span>
            {sourceBadges.map((badge) => (
              <span
                key={badge}
                className="shrink-0 rounded bg-elevated px-1.5 py-0.5 font-mono text-[10px] font-medium text-textSecondary"
              >
                {badge}
              </span>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {paper.upvotes > 0 && (
              <span
                className="font-mono text-[11px] font-medium tabular-nums text-accentSignal"
                title={`${paper.upvotes} community upvotes`}
              >
                ▲ {paper.upvotes}
              </span>
            )}
            {paper.upvotes > 0 && primaryMetric && (
              <span className="text-textMuted">·</span>
            )}
            {primaryMetric && (
              <span className="font-mono text-[11px] font-medium tabular-nums text-accentSignal">
                {primaryMetric}
              </span>
            )}
          </div>
        </div>

        {/* 2. Editorial Title (Click to open Reading Mode) */}
        <h2 className="mt-2.5 max-w-[52ch]">
          <Link
            href={`/paper/${paper.id}`}
            onClick={onExpand}
            className="block text-left font-display text-[21px] font-medium leading-[1.26] tracking-[-0.02em] text-textPrimary lekt-ease transition-colors hover:text-accentFocus sm:text-[22px]"
          >
            {paper.title}
          </Link>
        </h2>

        {/* 3. Clean 1–2 Sentence Hook (Tight triage) */}
        <p className="mt-2.5 max-w-[58ch] text-[15px] leading-[1.58] text-textSecondary">
          {card.hook.text}
        </p>

        {/* Key figure: visible in the feed (most cards have one), whole figure on a paper panel so
            diagrams with transparent/white backgrounds stay readable in dark mode. Tap to zoom. */}
        {card.key_figure_url && !figureFailed && (
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label="Enlarge key figure"
            className="mt-4 block w-full overflow-hidden rounded-xl border border-borderSubtle bg-[#FAF8F4] lekt-ease transition-opacity hover:opacity-95"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={card.key_figure_url}
              alt={card.key_figure_caption ?? `Key figure from ${paper.title}`}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setFigureFailed(true)}
              className="mx-auto max-h-60 w-full object-contain p-2"
            />
          </button>
        )}

        {/* 4. Progressive Disclosure: PMRC Breakdown (Hidden until expanded) */}
        {expanded && tabs.length > 0 && (
          <div className="mt-5 border-t border-borderSubtle pt-4">
            {/* Segmented Pill Control */}
            <div
              role="tablist"
              aria-label="Paper breakdown"
              className="inline-flex rounded-lg bg-elevated p-1"
            >
              {tabs.map((tab) => {
                const selected = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => selectTab(tab.key)}
                    className={`rounded-md px-2.5 py-1 text-[12px] font-medium lekt-ease transition-all duration-150 ${
                      selected
                        ? "bg-surface text-textPrimary shadow-sm"
                        : "text-textMuted hover:text-textSecondary"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Clean Unboxed Bullet List */}
            <ul className="mt-3.5 space-y-2.5">
              {bullets.map((bullet, idx) => (
                <li
                  key={idx}
                  className="max-w-[58ch] text-[14px] leading-[1.6] text-textSecondary"
                >
                  <span className="font-medium text-textPrimary">
                    {bullet.lead}{" "}
                  </span>
                  <span>{bullet.text}</span>
                  {bullet.chips.length > 0 && (
                    <span className="ml-1.5 inline-flex flex-wrap gap-1 align-baseline">
                      {bullet.chips.map((chip) => (
                        <span
                          key={chip}
                          className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-textSecondary"
                        >
                          {chip}
                        </span>
                      ))}
                    </span>
                  )}
                </li>
              ))}
            </ul>

            {/* Structured Metrics (Results tab only) */}
            {activeTab === "results" && card.results.metrics.length > 0 && (
              <div className="mt-3.5 flex flex-wrap gap-2">
                {card.results.metrics.map((m, idx) => (
                  <div
                    key={`${m.dataset}-${m.metric}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-borderSubtle bg-elevated/60 px-2 py-1 font-mono text-[11px] tabular-nums"
                  >
                    <span className="text-textMuted">{m.dataset}</span>
                    <span className="font-medium text-semanticPass">
                      {m.value}
                    </span>
                    {m.baseline && (
                      <span className="text-textMuted">vs {m.baseline}</span>
                    )}
                  </div>
                ))}
              </div>
            )}

          </div>
        )}

        {/* 5. Progressive Disclosure: Inline 60s Audio Scrubber (Hidden until clicked) */}
        {audioOpen && (
          <div className="mt-4 flex items-center gap-3 rounded-xl border border-borderSubtle bg-elevated/60 px-3 py-2.5">
            <audio
              ref={audioRef}
              src={audioSrc}
              preload="none"
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                if (Number.isFinite(dur) && dur > 0) setAudioDuration(Math.round(dur));
              }}
              onTimeUpdate={(e) => setAudioElapsed(Math.floor(e.currentTarget.currentTime))}
              onPlay={() => onEvent?.("audio_play")}
              onEnded={() => {
                setAudioPlaying(false);
                setAudioElapsed(0);
                onEvent?.("audio_complete");
              }}
            />
            <button
              type="button"
              onClick={() => setAudioPlaying((p) => !p)}
              aria-label={audioPlaying ? "Pause audio brief" : "Play audio brief"}
              className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-textPrimary before:absolute before:-inset-2 before:content-[''] text-canvas lekt-ease transition-transform duration-150 active:scale-[0.92]"
            >
              {audioPlaying ? (
                <Pause className="h-3 w-3 fill-current" />
              ) : (
                <Play className="ml-0.5 h-3 w-3 fill-current" />
              )}
            </button>

            <div className="min-w-0 flex-1">
              <div className="h-1 w-full overflow-hidden rounded-full bg-borderSubtle">
                <div
                  className="h-full rounded-full bg-accentSignal lekt-ease transition-all duration-300"
                  style={{ width: `${audioProgressPct}%` }}
                />
              </div>
            </div>

            <span className="font-mono text-[11px] tabular-nums text-textMuted">
              {formatSeconds(audioElapsed)} / {formatSeconds(audioDuration)}
            </span>
          </div>
        )}

        {/* 6. Minimal Footer Strip */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-borderSubtle pt-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenReader}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-medium lekt-ease transition-all duration-150 active:scale-[0.96] ${
                isReading
                  ? "bg-accentFocus/15 text-accentFocus"
                  : "bg-elevated/70 text-textPrimary hover:bg-elevated"
              }`}
            >
              <span>Read</span>
            </button>

            {tabs.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (!expanded) {
                  expandWithTab();
                } else {
                  setExpanded(false);
                }
              }}
              aria-expanded={expanded}
              title={`About ${cardMinutes} min to read the card`}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium lekt-ease transition-all duration-150 active:scale-[0.96] ${
                expanded
                  ? "bg-elevated text-textPrimary"
                  : "text-textSecondary hover:bg-elevated/70 hover:text-textPrimary"
              }`}
            >
              <span>Breakdown</span>
              <span className="font-mono text-[11px] tabular-nums text-textMuted">
                {cardMinutes}m
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 lekt-ease transition-transform duration-200 ${
                  expanded ? "rotate-180" : ""
                }`}
              />
            </button>
            )}

            <button
              type="button"
              onClick={() => {
                setAudioOpen((v) => !v);
                if (!audioOpen) setAudioPlaying(true);
              }}
              aria-pressed={audioOpen}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium lekt-ease transition-all duration-150 active:scale-[0.96] ${
                audioOpen
                  ? "bg-elevated text-accentSignal"
                  : "text-textMuted hover:bg-elevated/70 hover:text-textPrimary"
              }`}
            >
              <Headphones className="h-3.5 w-3.5" />
              <span className="font-mono text-[11px] tabular-nums">
                {card.audio_duration_sec}s
              </span>
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onToggleLike}
              aria-pressed={liked}
              aria-label="Like paper"
              title="Like"
              className={`flex h-8 w-8 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 items-center justify-center rounded-lg lekt-ease transition-all duration-150 active:scale-[0.90] ${
                liked
                  ? "text-accentSignal"
                  : "text-textMuted hover:bg-elevated/70 hover:text-textPrimary"
              }`}
            >
              <ThumbsUp className={`h-4 w-4 ${liked ? "fill-current" : ""}`} />
            </button>

            <button
              type="button"
              onClick={onToggleBookmark}
              aria-pressed={bookmarked}
              aria-label="Bookmark to reading queue"
              title="Bookmark"
              className={`flex h-8 w-8 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 items-center justify-center rounded-lg lekt-ease transition-all duration-150 active:scale-[0.90] ${
                bookmarked
                  ? "text-accentFocus"
                  : "text-textMuted hover:bg-elevated/70 hover:text-textPrimary"
              }`}
            >
              <Bookmark
                className={`h-4 w-4 ${bookmarked ? "fill-current" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={onToggleSave}
              aria-pressed={saved}
              aria-label="Save to library"
              title="Save to library"
              className={`flex h-8 w-8 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 items-center justify-center rounded-lg lekt-ease transition-all duration-150 active:scale-[0.90] ${
                saved
                  ? "text-semanticPass"
                  : "text-textMuted hover:bg-elevated/70 hover:text-textPrimary"
              }`}
            >
              <FolderPlus className="h-4 w-4" />
            </button>

            {onMuteTopic && paper.categories[0] && (
              <button
                type="button"
                onClick={onMuteTopic}
                aria-label={`Mute ${paper.categories[0]} topic`}
                title={`Mute ${paper.categories[0]}`}
                className="flex h-8 w-8 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 items-center justify-center rounded-lg text-textMuted opacity-0 [@media(hover:none)]:opacity-100 lekt-ease transition-all duration-150 hover:bg-elevated/70 hover:text-semanticWarn active:scale-[0.90] group-hover:opacity-100 focus-visible:opacity-100"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
            )}

            {paper.oa_pdf_url && (
              <a
                href={paper.oa_pdf_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onEvent?.("open_pdf")}
                aria-label="Open PDF"
                title="Open PDF"
                className="flex h-8 w-8 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 items-center justify-center rounded-lg text-textMuted opacity-0 [@media(hover:none)]:opacity-100 lekt-ease transition-all duration-150 hover:bg-elevated/70 hover:text-textPrimary active:scale-[0.90] group-hover:opacity-100 focus-visible:opacity-100"
              >
                <ArrowUpRight className="h-4 w-4" />
              </a>
            )}
          </div>
        </div>
      </article>

      {card.key_figure_url && (
        <FigureLightbox
          open={lightboxOpen}
          title={paper.title}
          caption={card.key_figure_caption ?? null}
          figureUrl={card.key_figure_url}
          impactBadge={card.hook.highlight_metric}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
}
