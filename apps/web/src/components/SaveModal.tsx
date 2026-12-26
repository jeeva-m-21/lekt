"use client";

import { useEffect, useRef, useState } from "react";
import { Check, FolderPlus, Hash, Plus, X } from "lucide-react";
import type { CollectionRecord } from "../lib/api";

interface SaveModalProps {
  open: boolean;
  paperTitle: string;
  collections: CollectionRecord[];
  initialCollectionIds: string[];
  initialTags: string[];
  initialNote: string;
  onAddCollection: (name: string) => CollectionRecord | null;
  onSave: (data: {
    collectionIds: string[];
    tags: string[];
    note: string;
  }) => void;
  onClose: () => void;
}

export function SaveModal({
  open,
  paperTitle,
  collections,
  initialCollectionIds,
  initialTags,
  initialNote,
  onAddCollection,
  onSave,
  onClose,
}: SaveModalProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(initialCollectionIds);
  const [tags, setTags] = useState<string[]>(initialTags);
  const [tagInput, setTagInput] = useState("");
  const [note, setNote] = useState(initialNote);
  const [newCollectionName, setNewCollectionName] = useState("");

  const wasOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setSelectedIds(initialCollectionIds);
    setTags(initialTags);
    setNote(initialNote);
    setTagInput("");
    setNewCollectionName("");
  }, [open, initialCollectionIds, initialTags, initialNote]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const toggleCollection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleCreateCollection = () => {
    const trimmed = newCollectionName.trim();
    if (!trimmed) return;
    const created = onAddCollection(trimmed);
    if (created) {
      setSelectedIds((prev) =>
        prev.includes(created.id) ? prev : [...prev, created.id]
      );
      setNewCollectionName("");
    }
  };

  const commitTag = (raw: string) => {
    const normalized = raw.replace(/^#+/, "").trim().toLowerCase();
    if (!normalized) return;
    setTags((prev) => (prev.includes(normalized) ? prev : [...prev, normalized]));
    setTagInput("");
  };

  const handleTagKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commitTag(tagInput);
    } else if (e.key === "Backspace" && !tagInput && tags.length > 0) {
      setTags((prev) => prev.slice(0, -1));
    }
  };

  const handleTagChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (val.includes(",")) {
      const parts = val.split(",");
      for (const part of parts.slice(0, -1)) {
        commitTag(part);
      }
      setTagInput(parts[parts.length - 1] ?? "");
    } else {
      setTagInput(val);
    }
  };

  const removeTag = (tagToRemove: string) => {
    setTags((prev) => prev.filter((t) => t !== tagToRemove));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const pendingTag = tagInput.replace(/^#+/, "").trim().toLowerCase();
    const finalTags =
      pendingTag && !tags.includes(pendingTag) ? [...tags, pendingTag] : tags;
    onSave({
      collectionIds: selectedIds,
      tags: finalTags,
      note,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />

      <div className="lekt-card relative z-10 w-full max-w-[460px] rounded-2xl border border-borderSubtle bg-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-borderSubtle px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[12px] font-medium text-textPrimary">
              <FolderPlus className="h-3.5 w-3.5 text-semanticPass" />
              <h2 id="save-modal-title">Save to Library</h2>
            </div>
            <p className="mt-1 truncate text-[12px] text-textMuted">
              {paperTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close save modal"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-textMuted lekt-ease transition-colors hover:bg-elevated hover:text-textPrimary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          {/* Collections Multi-select */}
          <div>
            <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-textMuted">
              Collections
            </p>
            <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {collections.map((col) => {
                const selected = selectedIds.includes(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => toggleCollection(col.id)}
                    aria-pressed={selected}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-[12.5px] lekt-ease transition-colors ${
                      selected
                        ? "border-semanticPass/50 bg-semanticPass/10 font-medium text-textPrimary"
                        : "border-borderSubtle bg-canvas text-textSecondary hover:border-textPrimary/20 hover:text-textPrimary"
                    }`}
                  >
                    <span className="truncate">{col.name}</span>
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        selected
                          ? "border-semanticPass bg-semanticPass text-canvas"
                          : "border-borderSubtle bg-surface"
                      }`}
                    >
                      {selected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Add Custom Collection */}
            <div className="mt-2 flex items-center gap-1.5">
              <input
                type="text"
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleCreateCollection();
                  }
                }}
                placeholder="New collection name..."
                aria-label="New collection name"
                className="h-8 flex-1 rounded-lg border border-borderSubtle bg-canvas px-3 text-[12.5px] text-textPrimary placeholder:text-textMuted focus:border-accentFocus/50 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCreateCollection}
                disabled={!newCollectionName.trim()}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-borderSubtle bg-elevated px-2.5 text-[12px] font-medium text-textPrimary lekt-ease transition-colors hover:border-textPrimary/20 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add</span>
              </button>
            </div>
          </div>

          {/* #tags input */}
          <div>
            <label
              htmlFor="save-modal-tags"
              className="block font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-textMuted"
            >
              Tags
            </label>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-borderSubtle bg-canvas px-2.5 py-2 focus-within:border-accentFocus/50">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-md bg-elevated px-2 py-0.5 font-mono text-[11px] text-textPrimary"
                >
                  <span className="text-accentSignal">#</span>
                  <span>{tag}</span>
                  <button
                    type="button"
                    onClick={() => removeTag(tag)}
                    aria-label={`Remove tag ${tag}`}
                    className="ml-0.5 text-textMuted hover:text-textPrimary"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <div className="flex min-w-[120px] flex-1 items-center gap-1">
                <Hash className="h-3 w-3 shrink-0 text-textMuted" />
                <input
                  id="save-modal-tags"
                  type="text"
                  value={tagInput}
                  onChange={handleTagChange}
                  onKeyDown={handleTagKeyDown}
                  placeholder={tags.length === 0 ? "Add #tags (Enter or comma)" : "Add tag..."}
                  className="w-full bg-transparent text-[12.5px] text-textPrimary placeholder:text-textMuted focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Personal Markdown Note */}
          <div>
            <label
              htmlFor="save-modal-note"
              className="block font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-textMuted"
            >
              Personal Note (Markdown)
            </label>
            <textarea
              id="save-modal-note"
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Write a personal note or implementation takeaway..."
              className="mt-1.5 w-full rounded-xl border border-borderSubtle bg-canvas px-3 py-2 text-[13px] leading-relaxed text-textPrimary placeholder:text-textMuted focus:border-accentFocus/50 focus:outline-none"
            />
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2 border-t border-borderSubtle pt-3.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-textSecondary lekt-ease transition-colors hover:bg-elevated hover:text-textPrimary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-textPrimary px-4 py-1.5 text-[12.5px] font-medium text-canvas lekt-ease transition-opacity hover:opacity-90 active:scale-[0.98]"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
