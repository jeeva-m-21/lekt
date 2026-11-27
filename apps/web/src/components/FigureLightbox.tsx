"use client";

import { useEffect } from "react";
import { X, ZoomIn } from "lucide-react";

interface FigureLightboxProps {
  open: boolean;
  onClose: () => void;
  title: string;
  figureUrl?: string | null;
  caption?: string | null;
  impactBadge?: string | null;
}

export function FigureLightbox({
  open,
  onClose,
  title,
  figureUrl,
  caption,
  impactBadge,
}: FigureLightboxProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Figure preview for ${title}`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-2xl overflow-hidden rounded-2xl border border-borderSubtle bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-borderSubtle px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <ZoomIn className="h-4 w-4 shrink-0 text-accentFocus" />
            <span className="truncate text-xs font-medium text-textSecondary">
              {title}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close figure lightbox"
            className="rounded-lg p-1.5 text-textMuted transition-colors hover:bg-elevated hover:text-textPrimary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5">
          {figureUrl ? (
            <div className="overflow-hidden rounded-xl border border-borderSubtle bg-elevated">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={figureUrl}
                alt={caption || title}
                className="max-h-[65vh] w-full object-contain"
              />
            </div>
          ) : (
            <div className="relative flex min-h-[260px] flex-col items-center justify-center overflow-hidden rounded-xl border border-borderSubtle bg-elevated p-6">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-20"
                style={{
                  backgroundImage:
                    "radial-gradient(var(--border-subtle) 1px, transparent 1px)",
                  backgroundSize: "16px 16px",
                }}
              />
              {/* Enlarged clean schematic diagram preview */}
              <svg
                viewBox="0 0 420 150"
                className="relative z-10 w-full max-w-md text-textSecondary"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <rect
                  x="16"
                  y="45"
                  width="96"
                  height="60"
                  rx="8"
                  fill="var(--bg-surface)"
                  stroke="var(--border-subtle)"
                  strokeWidth="1.5"
                />
                <text
                  x="64"
                  y="79"
                  textAnchor="middle"
                  fill="var(--text-secondary)"
                  fontSize="11"
                  fontFamily="var(--font-jetbrains-mono)"
                >
                  INPUT
                </text>

                <path
                  d="M112 75H158"
                  stroke="var(--accent-focus)"
                  strokeWidth="1.75"
                  strokeDasharray="4 3"
                />
                <circle cx="158" cy="75" r="3" fill="var(--accent-focus)" />

                <rect
                  x="162"
                  y="32"
                  width="116"
                  height="86"
                  rx="10"
                  fill="var(--bg-surface)"
                  stroke="var(--accent-signal)"
                  strokeWidth="1.75"
                />
                <text
                  x="220"
                  y="70"
                  textAnchor="middle"
                  fill="var(--text-primary)"
                  fontSize="11"
                  fontWeight="600"
                  fontFamily="var(--font-jetbrains-mono)"
                >
                  CORE METHOD
                </text>
                <text
                  x="220"
                  y="90"
                  textAnchor="middle"
                  fill="var(--accent-signal)"
                  fontSize="10"
                  fontFamily="var(--font-jetbrains-mono)"
                >
                  {impactBadge ?? "Key Architecture"}
                </text>

                <path
                  d="M278 75H322"
                  stroke="var(--semantic-pass)"
                  strokeWidth="1.75"
                />
                <circle cx="322" cy="75" r="3" fill="var(--semantic-pass)" />

                <rect
                  x="326"
                  y="45"
                  width="78"
                  height="60"
                  rx="8"
                  fill="var(--bg-surface)"
                  stroke="var(--semantic-pass)"
                  strokeWidth="1.5"
                />
                <text
                  x="365"
                  y="79"
                  textAnchor="middle"
                  fill="var(--semantic-pass)"
                  fontSize="11"
                  fontFamily="var(--font-jetbrains-mono)"
                >
                  OUTPUT
                </text>
              </svg>
            </div>
          )}

          {caption && (
            <p className="mt-4 max-w-[58ch] font-mono text-xs leading-relaxed text-textSecondary">
              {caption}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
