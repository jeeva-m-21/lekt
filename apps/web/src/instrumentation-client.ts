import * as Sentry from "@sentry/nextjs";
import { SENTRY_DSN, TRACES_SAMPLE_RATE, scrubBreadcrumb, scrubEvent } from "@/lib/sentryShared";

Sentry.init({
  dsn: SENTRY_DSN,
  enabled: Boolean(SENTRY_DSN),
  tracesSampleRate: TRACES_SAMPLE_RATE,
  // Trace calls to the Lekt API so a slow feed shows the backend span too.
  tracePropagationTargets: ["localhost", /^https:\/\/lekt\.onrender\.com/],
  // Session Replay only when an error happens; all text and media are masked by default.
  integrations: [Sentry.replayIntegration()],
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 1.0,
  dataCollection: { userInfo: false },
  beforeSend: scrubEvent,
  beforeBreadcrumb: scrubBreadcrumb,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
