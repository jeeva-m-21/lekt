"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LektMark } from "@/components/brand/LektMark";
import { setSessionToken } from "@/lib/auth";

const ERRORS: Record<string, string> = {
  access_denied: "Sign-in was cancelled.",
  google_identity_rejected: "Google couldn't verify this account (is the email verified?).",
  google_exchange_failed: "Google sign-in failed. Please try again.",
};

export default function AuthCallbackPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    // Drop the token from the address bar / history right away.
    window.history.replaceState(null, "", window.location.pathname);
    const token = params.get("token");
    if (token && setSessionToken(token)) {
      let back = "/feed";
      try {
        back = window.sessionStorage.getItem("lekt-auth-return") || "/feed";
        window.sessionStorage.removeItem("lekt-auth-return");
      } catch {
        /* ignore */
      }
      router.replace(back.startsWith("/") ? back : "/feed");
      return;
    }
    const code = params.get("error") ?? "unknown";
    setError(ERRORS[code] ?? "Sign-in failed. Please try again.");
  }, [router]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-canvas px-6 text-center">
      <LektMark size={40} />
      {error ? (
        <>
          <p className="text-[15px] text-textPrimary">{error}</p>
          <a
            href="/feed"
            className="rounded-lg border border-borderSubtle bg-surface px-4 py-2 text-[13px] font-medium text-textSecondary hover:text-textPrimary"
          >
            Back to the feed
          </a>
        </>
      ) : (
        <p className="font-mono text-[12px] text-textMuted">Signing you in…</p>
      )}
    </main>
  );
}
