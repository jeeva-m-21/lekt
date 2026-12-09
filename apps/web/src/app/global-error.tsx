"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ background: "#121110", color: "#F4F1EA", fontFamily: "system-ui, sans-serif" }}>
        <main style={{ maxWidth: 480, margin: "20vh auto", padding: 24, textAlign: "center" }}>
          <h1 style={{ fontFamily: "Georgia, serif", fontSize: 28, marginBottom: 12 }}>Something went wrong</h1>
          <p style={{ opacity: 0.7, marginBottom: 24 }}>The error has been reported. Try again in a moment.</p>
          <button
            onClick={reset}
            style={{ background: "#E5A93C", color: "#121110", border: 0, borderRadius: 8, padding: "10px 20px", cursor: "pointer" }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
