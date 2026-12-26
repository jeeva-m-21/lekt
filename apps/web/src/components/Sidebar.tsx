"use client";

import { useEffect, useState } from "react";
import {
  BookCopy,
  BookOpen,
  Folder,
  Inbox,
  Moon,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import type { CollectionRecord, FocusQueryRecord } from "../lib/api";
import { LektMark } from "@/components/brand/LektMark";
import { AccountButton } from "@/components/AccountButton";

export type NavView = "feed" | "queue" | "library";

interface SidebarProps {
  activeView: NavView;
  onSelectView: (view: NavView) => void;
  activeStreamId: string;
  onSelectStream: (streamId: string) => void;
  customQueries: FocusQueryRecord[];
  onCreateQuery: (payload: {
    title: string;
    query_text: string;
  }) => Promise<void> | void;
  onUpdateQuery: (
    queryId: string,
    payload: { title: string; query_text: string }
  ) => Promise<void> | void;
  onDeleteQuery: (queryId: string) => Promise<void> | void;
  collections: CollectionRecord[];
  activeCollectionId: string | null;
  onSelectCollection: (collectionId: string | null) => void;
  collectionCounts: Record<string, number>;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  allPapersCount: number | null;
  queueCount: number;
  savedCount: number;
  readCount: number;
  totalCount: number | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeView,
  onSelectView,
  activeStreamId,
  onSelectStream,
  customQueries,
  onCreateQuery,
  onUpdateQuery,
  onDeleteQuery,
  collections,
  activeCollectionId,
  onSelectCollection,
  collectionCounts,
  searchQuery,
  onSearchChange,
  allPapersCount,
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
  const [creatingFocus, setCreatingFocus] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editQueryText, setEditQueryText] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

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
      });
      setNewTitle("");
      setNewQueryText("");
      setNewFocusOpen(false);
      onCloseMobile();
    } finally {
      setCreatingFocus(false);
    }
  };

  const handleStartEdit = (query: FocusQueryRecord) => {
    setEditingId(query.id);
    setEditTitle(query.title);
    setEditQueryText(query.query_text);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId || savingEdit) return;
    const title = editTitle.trim();
    const queryText = editQueryText.trim();
    if (!title || queryText.length < 2) return;
    setSavingEdit(true);
    try {
      await onUpdateQuery(editingId, { title, query_text: queryText });
      setEditingId(null);
    } finally {
      setSavingEdit(false);
    }
  };

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("lekt-theme");
      if (saved === "light" || saved === "dark") {
        setTheme(saved);
        document.documentElement.classList.toggle("dark", saved === "dark");
      } else {
        document.documentElement.classList.add("dark");
      }
    } catch {
      document.documentElement.classList.add("dark");
    }
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    try {
      window.localStorage.setItem("lekt-theme", next);
    } catch {
      /* ignore */
    }
  };

  const progressPct = totalCount
    ? Math.min(100, Math.round((readCount / totalCount) * 100))
    : 0;

  const navContent = (
    <div className="flex h-full flex-col justify-between px-3 py-4">
      <div className="space-y-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center gap-2.5">
            <LektMark size={22} className="shrink-0" />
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
              {totalCount ?? "—"}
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

        {/* Streams */}
        <div>
          <div className="flex items-center justify-between px-2.5 pb-1.5">
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-textMuted">
              Streams
            </p>
            <button
              type="button"
              onClick={() => setNewFocusOpen((v) => !v)}
              aria-expanded={newFocusOpen}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium text-textMuted lekt-ease transition-colors hover:bg-elevated hover:text-textPrimary"
            >
              <Plus className="h-3 w-3" />
              <span>New Stream</span>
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
                placeholder="Stream title"
                aria-label="Stream title"
                maxLength={80}
                required
                className="h-7 w-full rounded-md border border-borderSubtle bg-canvas px-2 text-[12px] text-textPrimary placeholder:text-textMuted focus:border-accentFocus/50 focus:outline-none"
              />
              <textarea
                value={newQueryText}
                onChange={(e) => setNewQueryText(e.target.value)}
                placeholder="Describe what papers to surface, e.g. speculative decoding and KV-cache compression"
                aria-label="Stream description"
                rows={2}
                minLength={2}
                maxLength={500}
                required
                className="w-full resize-none rounded-md border border-borderSubtle bg-canvas px-2 py-1.5 text-[12px] text-textPrimary placeholder:text-textMuted focus:border-accentFocus/50 focus:outline-none"
              />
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
            <button
              type="button"
              onClick={() => {
                onSelectView("feed");
                onSelectStream("all");
                onCloseMobile();
              }}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] lekt-ease transition-colors duration-150 ${
                activeStreamId === "all" && activeView === "feed"
                  ? "bg-elevated/80 font-medium text-textPrimary"
                  : "text-textSecondary hover:bg-elevated/40 hover:text-textPrimary"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Sparkles
                  className={`h-3.5 w-3.5 shrink-0 ${
                    activeStreamId === "all" && activeView === "feed"
                      ? "text-accentSignal"
                      : "text-textMuted"
                  }`}
                />
                <span className="truncate">All Papers</span>
              </span>
              <span className="font-mono text-[10.5px] tabular-nums text-textMuted">
                {allPapersCount ?? "—"}
              </span>
            </button>

            {customQueries.map((query) => {
              const active = activeStreamId === query.id && activeView === "feed";
              if (editingId === query.id) {
                return (
                  <form
                    key={query.id}
                    onSubmit={handleEditSubmit}
                    className="mx-1 my-1 space-y-2 rounded-xl border border-borderSubtle bg-surface p-2.5"
                  >
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      aria-label="Edit stream title"
                      maxLength={80}
                      required
                      className="h-7 w-full rounded-md border border-borderSubtle bg-canvas px-2 text-[12px] text-textPrimary focus:border-accentFocus/50 focus:outline-none"
                    />
                    <textarea
                      value={editQueryText}
                      onChange={(e) => setEditQueryText(e.target.value)}
                      aria-label="Edit stream description"
                      rows={2}
                      minLength={2}
                      maxLength={500}
                      required
                      className="w-full resize-none rounded-md border border-borderSubtle bg-canvas px-2 py-1.5 text-[12px] text-textPrimary focus:border-accentFocus/50 focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-md px-2 py-1 text-[11px] text-textMuted hover:text-textPrimary"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={
                          savingEdit ||
                          !editTitle.trim() ||
                          editQueryText.trim().length < 2
                        }
                        className="rounded-md bg-textPrimary px-2.5 py-1 text-[11px] font-medium text-canvas disabled:opacity-40"
                      >
                        {savingEdit ? "Saving..." : "Save"}
                      </button>
                    </div>
                  </form>
                );
              }
              return (
                <div
                  key={query.id}
                  className={`group flex items-center justify-between rounded-lg pr-1 lekt-ease transition-colors duration-150 ${
                    active
                      ? "bg-elevated/80 font-medium text-textPrimary"
                      : "text-textSecondary hover:bg-elevated/40 hover:text-textPrimary"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectView("feed");
                      onSelectStream(query.id);
                      onCloseMobile();
                    }}
                    title={query.query_text}
                    className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-left text-[13px]"
                  >
                    <Sparkles
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? "text-accentFocus" : "text-textMuted"
                      }`}
                    />
                    <span className="truncate">{query.title}</span>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                    <button
                      type="button"
                      onClick={() => handleStartEdit(query)}
                      aria-label={`Edit stream ${query.title}`}
                      title="Edit stream"
                      className="rounded p-1 text-textMuted hover:bg-elevated hover:text-textPrimary"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteQuery(query.id)}
                      aria-label={`Delete stream ${query.title}`}
                      title="Delete stream"
                      className="rounded p-1 text-textMuted hover:bg-elevated hover:text-semanticWarn"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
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
        <AccountButton />

        <div className="px-2.5">
          <div className="flex items-center justify-between font-mono text-[10.5px] text-textMuted">
            <span>Session</span>
            <span className="tabular-nums">
              {totalCount === null ? `${readCount} read` : `${readCount}/${totalCount} read`}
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
