"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import type { FeedSource } from "@/lib/feed";

interface HeaderProps {
  feedSource: FeedSource;
  totalCount: number;
}

export function Header({ feedSource, totalCount }: HeaderProps) {
  const [theme, setTheme] = useState<"dark" | "light">("dark");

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

  return (
    <header className="sticky top-0 z-30 border-b border-borderSubtle bg-canvas/80 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-[640px] items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          {/* Lekt Stacked Prism Mark */}
          <svg
            width="24"
            height="24"
            viewBox="0 0 32 32"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-label="Lekt"
            className="shrink-0"
          >
            <rect width="32" height="32" rx="8" fill="#11131A" />
            <path
              d="M7 8.5C7 7.67157 7.67157 7 8.5 7H23.5C24.3284 7 25 7.67157 25 8.5C25 9.32843 24.3284 10 23.5 10H8.5C7.67157 10 7 9.32843 7 8.5Z"
              fill="#F59E0B"
            />
            <rect x="7" y="13.5" width="14" height="3.2" rx="1.6" fill="#F2F0EB" />
            <rect x="7" y="20" width="10" height="3.2" rx="1.6" fill="#98A0B0" />
            <rect x="22.5" y="13.5" width="2.5" height="9.7" rx="1.25" fill="#38BDF8" />
          </svg>

          <span className="font-display text-[19px] font-medium tracking-[-0.02em] text-textPrimary">
            Lekt
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span
            className="font-mono text-[11px] tabular-nums text-textMuted"
            title={feedSource === "api" ? "Connected to FastAPI" : "Local fixture"}
          >
            {totalCount} papers
          </span>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              theme === "dark"
                ? "Switch to Warm Paper light mode"
                : "Switch to Deep Obsidian dark mode"
            }
            title={theme === "dark" ? "Warm Paper" : "Deep Obsidian"}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-borderSubtle bg-surface text-textSecondary lekt-ease transition-all duration-150 hover:text-textPrimary active:scale-[0.94]"
          >
            {theme === "dark" ? (
              <Sun className="h-3.5 w-3.5" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
