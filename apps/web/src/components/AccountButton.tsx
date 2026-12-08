"use client";

import { LogOut } from "lucide-react";
import { googleSignInUrl, signOut, useSession } from "@/lib/auth";

function GoogleG({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/** Sidebar account row: "Continue with Google" when signed out, avatar + sign-out when signed in. */
export function AccountButton() {
  const user = useSession();

  if (!user) {
    return (
      <button
        type="button"
        onClick={() => {
          window.location.href = googleSignInUrl(window.location.pathname);
        }}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-borderSubtle bg-surface px-2.5 py-2 text-[12.5px] font-medium text-textPrimary lekt-ease transition-colors duration-150 hover:bg-elevated"
      >
        <GoogleG className="h-3.5 w-3.5" />
        Continue with Google
      </button>
    );
  }

  return (
    <div className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5">
      {user.picture ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={user.picture}
          alt=""
          referrerPolicy="no-referrer"
          className="h-6 w-6 shrink-0 rounded-full"
        />
      ) : (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-elevated text-[11px] font-medium text-textPrimary">
          {user.name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-medium text-textPrimary">{user.name}</p>
        <p className="truncate font-mono text-[10.5px] text-textMuted">{user.email}</p>
      </div>
      <button
        type="button"
        onClick={signOut}
        aria-label="Sign out"
        title="Sign out"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-textMuted hover:bg-elevated hover:text-textPrimary"
      >
        <LogOut className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
