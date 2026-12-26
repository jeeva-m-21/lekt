"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { LektMark } from "@/components/brand/LektMark";
import { getDeviceId } from "@/lib/api";
import { consumeAuthState, mergeGuestIntoSession, setSessionToken } from "@/lib/auth";

const ERRORS: Record<string, string> = {
  access_denied: "Sign-in was cancelled.",
  google_identity_rejected: "Google couldn't verify this account (is the email verified?).",
  google_exchange_failed: "Google sign-in failed. Please try again.",
  state_mismatch: "This sign-in link wasn't started here. Please sign in again.",
};

export default function AuthCallbackPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const handledRef = useRef(false);

  useEffect(() => {
    if (handledRef.current) return;
    handledRef.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1));
    // Drop the token from the address bar / history right away.
    window.history.replaceState(null, "", window.location.pathname);
    const token = params.get("token");
    const stateOk = consumeAuthState(params.get("state"));
    if (token && stateOk && setSessionToken(token)) {
      let back = "/feed";
      try {
        back = window.sessionStorage.getItem("lekt-auth-return") || "/feed";
        window.sessionStorage.removeItem("lekt-auth-return");
      } catch {
        /* ignore */
      }
      // Same-origin paths only: "//host" would be protocol-relative.
      const safe = back.startsWith("/") && !back.startsWith("//") ? back : "/feed";
      void mergeGuestIntoSession(getDeviceId()).finally(() => router.replace(safe));
      return;
    }
    const code = token && !stateOk ? "state_mismatch" : (params.get("error") ?? "unknown");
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
