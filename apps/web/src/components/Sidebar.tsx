"use client";

import { useEffect, useState } from "react";
import {
  BookCopy,
  BookOpen,
  Folder,
  Hash,
  Inbox,
  Moon,
  Plus,
  Search,
  Sun,
  X,
} from "lucide-react";
import type { CollectionRecord, FocusQueryRecord } from "../lib/api";

export type NavView = "feed" | "queue" | "library";

export interface FocusTopic {
  id: string;
  label: string;
  categories: string[];
}

export const FOCUS_TOPICS: FocusTopic[] = [
  { id: "all", label: "All Research", categories: [] },
  { id: "cs.LG", label: "Machine Learning", categories: ["cs.LG"] },
  { id: "cs.CL", label: "Language & LLMs", categories: ["cs.CL"] },
  { id: "cs.AR", label: "Systems & Hardware", categories: ["cs.AR"] },
];

const FOCUS_CATEGORY_CHIPS = ["cs.LG", "cs.CL", "cs.AR"] as const;

interface SidebarProps {
  activeView: NavView;
  onSelectView: (view: NavView) => void;
  activeTopicId: string;
  onSelectTopic: (topicId: string) => void;
  customQueries: FocusQueryRecord[];
  onCreateQuery: (payload: {
    title: string;
    query_text: string;
    categories: string[];
  }) => Promise<void> | void;
  collections: CollectionRecord[];
  activeCollectionId: string | null;
  onSelectCollection: (collectionId: string | null) => void;
  collectionCounts: Record<string, number>;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  topicCounts: Record<string, number>;
  queueCount: number;
  savedCount: number;
  readCount: number;
  totalCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeView,
  onSelectView,
  activeTopicId,
  onSelectTopic,
  customQueries,
  onCreateQuery,
  collections,
  activeCollectionId,
  onSelectCollection,
  collectionCounts,
  searchQuery,
  onSearchChange,
  topicCounts,
  queueCount,
  savedCount,
  readCount,
  totalCount,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [newFocusOpen, setNewFocusOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newQueryText, setNewQueryText] = useState("");
  const [newCategories, setNewCategories] = useState<string[]>([]);
  const [creatingFocus, setCreatingFocus] = useState(false);

  const toggleCategoryChip = (cat: string) => {
    setNewCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const handleCreateFocusSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    const queryText = newQueryText.trim();
    if (!title || queryText.length < 2 || creatingFocus) return;

    setCreatingFocus(true);
    try {
      await onCreateQuery({
        title,
        query_text: queryText,
        categories: newCategories,
      });
      setNewTitle("");
      setNewQueryText("");
      setNewCategories([]);
      setNewFocusOpen(false);
      onCloseMobile();
    } finally {
      setCreatingFocus(false);
    }
  };

  useEffect(() => {
    const saved = window.localStorage.getItem("lekt-theme");
    if (saved === "light" || saved === "dark") {
      setTheme(saved);
      document.documentElement.classList.toggle("dark", saved === "dark");
    } else {
      document.documentElement.classList.add("dark");
    }
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    window.localStorage.setItem("lekt-theme", next);
  };

  const progressPct = totalCount > 0 ? Math.round((readCount / totalCount) * 100) : 0;

  const navContent = (
    <div className="flex h-full flex-col justify-between px-3 py-4">
      <div className="space-y-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center gap-2.5">
            <svg
              width="22"
              height="22"
              viewBox="0 0 32 32"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-label="Lekt"
              className="shrink-0"
            >
              <rect
                x="0.5"
                y="0.5"
                width="31"
                height="31"
                rx="8"
                fill="#171614"
                stroke="#2A2825"
                strokeWidth="1"
              />
              <path
                d="M8 7.5C8 6.67157 8.67157 6 9.5 6H19L24 11V24.5C24 25.3284 23.3284 26 22.5 26H9.5C8.67157 26 8 25.3284 8 24.5V7.5Z"
                fill="#FAF8F4"
              />
              <path
                d="M8 7.5C8 6.67157 8.67157 6 9.5 6H10V26H9.5C8.67157 26 8 25.3284 8 24.5V7.5Z"
                fill="#D6D1C7"
              />
              <path
                d="M19 6L24 11H20C19.4477 11 19 10.5523 19 10V6Z"
                fill="#D6D1C7"
              />
              <rect x="12" y="14" width="9.5" height="2.5" rx="1.25" fill="#E5A93C" />
              <rect x="12" y="19" width="7" height="2.5" rx="1.25" fill="#292524" />
            </svg>
            <span className="font-display text-[18px] font-medium tracking-[-0.02em] text-textPrimary">
              Lekt
            </span>
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation"
            className="flex h-7 w-7 items-center justify-center rounded-md text-textMuted hover:text-textPrimary lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Instant Filter / Search */}
        <div className="px-1">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-textMuted" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Filter papers..."
              aria-label="Filter papers"
              className="h-8 w-full rounded-lg border border-borderSubtle bg-surface pl-8 pr-2.5 text-[12.5px] text-textPrimary placeholder:text-textMuted lekt-ease transition-colors focus:border-accentFocus/50 focus:outline-none"
            />
          </div>
        </div>

        {/* Primary Views */}
        <nav aria-label="Primary" className="space-y-0.5">
          <button
            type="button"
            onClick={() => {
              onSelectView("feed");
              onCloseMobile();
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] font-medium lekt-ease transition-colors duration-150 ${
              activeView === "feed"
                ? "bg-elevated text-textPrimary"
                : "text-textSecondary hover:bg-elevated/50 hover:text-textPrimary"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <BookOpen className="h-3.5 w-3.5 text-accentSignal" />
              For You
            </span>
            <span className="font-mono text-[11px] tabular-nums text-textMuted">
              {totalCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView("queue");
              onCloseMobile();
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] font-medium lekt-ease transition-colors duration-150 ${
              activeView === "queue"
                ? "bg-elevated text-textPrimary"
                : "text-textSecondary hover:bg-elevated/50 hover:text-textPrimary"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Inbox className="h-3.5 w-3.5 text-accentFocus" />
              Reading Queue
            </span>
            <span className="font-mono text-[11px] tabular-nums text-textMuted">
              {queueCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView("library");
              onSelectCollection(null);
              onCloseMobile();
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] font-medium lekt-ease transition-colors duration-150 ${
              activeView === "library" && activeCollectionId === null
                ? "bg-elevated text-textPrimary"
                : "text-textSecondary hover:bg-elevated/50 hover:text-textPrimary"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <BookCopy className="h-3.5 w-3.5 text-semanticPass" />
              Library
            </span>
            <span className="font-mono text-[11px] tabular-nums text-textMuted">
              {savedCount}
            </span>
          </button>
        </nav>

        {/* Focus Streams */}
        <div>
          <div className="flex items-center justify-between px-2.5 pb-1.5">
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-textMuted">
              Focus Streams
            </p>
            <button
              type="button"
              onClick={() => setNewFocusOpen((v) => !v)}
              aria-expanded={newFocusOpen}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium text-textMuted lekt-ease transition-colors hover:bg-elevated hover:text-textPrimary"
            >
              <Plus className="h-3 w-3" />
              <span>New Focus</span>
            </button>
          </div>

          {newFocusOpen && (
            <form
              onSubmit={handleCreateFocusSubmit}
              className="mx-1 mb-2 space-y-2 rounded-xl border border-borderSubtle bg-surface p-2.5"
            >
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Focus title"
                aria-label="Focus title"
                maxLength={80}
                required
                className="h-7 w-full rounded-md border border-borderSubtle bg-canvas px-2 text-[12px] text-textPrimary placeholder:text-textMuted focus:border-accentFocus/50 focus:outline-none"
              />
              <input
                type="text"
                value={newQueryText}
                onChange={(e) => setNewQueryText(e.target.value)}
                placeholder="e.g. efficient speculative decoding"
                aria-label="Focus query text"
                minLength={2}
                maxLength={500}
                required
                className="h-7 w-full rounded-md border border-borderSubtle bg-canvas px-2 text-[12px] text-textPrimary placeholder:text-textMuted focus:border-accentFocus/50 focus:outline-none"
              />
              <div className="flex flex-wrap gap-1">
                {FOCUS_CATEGORY_CHIPS.map((cat) => {
                  const selected = newCategories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategoryChip(cat)}
                      aria-pressed={selected}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] lekt-ease transition-colors ${
                        selected
                          ? "bg-accentFocus/20 text-accentFocus"
                          : "bg-elevated text-textMuted hover:text-textPrimary"
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-end gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setNewFocusOpen(false)}
                  className="rounded-md px-2 py-1 text-[11px] text-textMuted hover:text-textPrimary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    creatingFocus ||
                    !newTitle.trim() ||
                    newQueryText.trim().length < 2
                  }
                  className="rounded-md bg-textPrimary px-2.5 py-1 text-[11px] font-medium text-canvas disabled:opacity-40"
                >
                  {creatingFocus ? "Saving..." : "Create"}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-0.5">
            {FOCUS_TOPICS.map((topic) => {
              const active = activeTopicId === topic.id && activeView === "feed";
              const count = topicCounts[topic.id] ?? 0;
              return (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => {
                    onSelectView("feed");
                    onSelectTopic(topic.id);
                    onCloseMobile();
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] lekt-ease transition-colors duration-150 ${
                    active
                      ? "bg-elevated/80 font-medium text-textPrimary"
                      : "text-textSecondary hover:bg-elevated/40 hover:text-textPrimary"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Hash
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? "text-accentSignal" : "text-textMuted"
                      }`}
                    />
                    <span className="truncate">{topic.label}</span>
                  </span>
                  <span className="font-mono text-[10.5px] tabular-nums text-textMuted">
                    {count}
                  </span>
                </button>
              );
            })}

            {customQueries.map((query) => {
              const active = activeTopicId === query.id && activeView === "feed";
              const count = topicCounts[query.id] ?? 0;
              return (
                <button
                  key={query.id}
                  type="button"
                  onClick={() => {
                    onSelectView("feed");
                    onSelectTopic(query.id);
                    onCloseMobile();
                  }}
                  title={query.query_text}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] lekt-ease transition-colors duration-150 ${
                    active
                      ? "bg-elevated/80 font-medium text-textPrimary"
                      : "text-textSecondary hover:bg-elevated/40 hover:text-textPrimary"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Hash
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? "text-accentFocus" : "text-textMuted"
                      }`}
                    />
                    <span className="truncate">{query.title}</span>
                  </span>
                  <span className="font-mono text-[10.5px] tabular-nums text-textMuted">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Collections */}
        <div>
          <p className="px-2.5 pb-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-textMuted">
            Collections
          </p>
          <div className="space-y-0.5">
            {collections.map((col) => {
              const active =
                activeView === "library" && activeCollectionId === col.id;
              const count = collectionCounts[col.id] ?? 0;
              return (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => {
                    onSelectView("library");
                    onSelectCollection(col.id);
                    onCloseMobile();
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] lekt-ease transition-colors duration-150 ${
                    active
                      ? "bg-elevated/80 font-medium text-textPrimary"
                      : "text-textSecondary hover:bg-elevated/40 hover:text-textPrimary"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Folder
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? "text-semanticPass" : "text-textMuted"
                      }`}
                    />
                    <span className="truncate">{col.name}</span>
                  </span>
                  <span className="font-mono text-[10.5px] tabular-nums text-textMuted">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom Session Progress + Theme */}
      <div className="space-y-3 border-t border-borderSubtle pt-3.5">
        <div className="px-2.5">
          <div className="flex items-center justify-between font-mono text-[10.5px] text-textMuted">
            <span>Session</span>
            <span className="tabular-nums">
              {readCount}/{totalCount} read
            </span>
          </div>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-elevated">
            <div
              className="h-full rounded-full bg-accentSignal lekt-ease transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] font-medium text-textSecondary lekt-ease transition-colors duration-150 hover:bg-elevated/60 hover:text-textPrimary"
        >
          <span>{theme === "dark" ? "Deep Obsidian" : "Warm Paper"}</span>
          {theme === "dark" ? (
            <Sun className="h-3.5 w-3.5 text-accentSignal" />
          ) : (
            <Moon className="h-3.5 w-3.5 text-accentFocus" />
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden w-[236px] shrink-0 border-r border-borderSubtle bg-canvas/70 lg:block">
        <div className="sticky top-0 h-screen">{navContent}</div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 h-full w-[264px] border-r border-borderSubtle bg-canvas">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
