"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import type { FeedSource } from "@/lib/feed";
import { LektMark } from "@/components/brand/LektMark";

interface HeaderProps {
  feedSource: FeedSource;
  totalCount: number;
}

export function Header({ feedSource, totalCount }: HeaderProps) {
  const [theme, setTheme] = useState<"dark" | "light">("dark");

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

  return (
    <header className="sticky top-0 z-30 border-b border-borderSubtle bg-canvas/80 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-[640px] items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <LektMark size={24} className="shrink-0" />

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
