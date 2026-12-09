import * as Sentry from "@sentry/nextjs";
import { SENTRY_DSN, TRACES_SAMPLE_RATE, scrubEvent } from "@/lib/sentryShared";

Sentry.init({
  dsn: SENTRY_DSN,
  enabled: Boolean(SENTRY_DSN),
  tracesSampleRate: TRACES_SAMPLE_RATE,
  dataCollection: { userInfo: false },
  beforeSend: scrubEvent,
});
