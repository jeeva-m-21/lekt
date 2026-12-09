import type { ErrorEvent, Breadcrumb } from "@sentry/nextjs";

/** Sentry settings shared by the browser, Node and edge runtimes. Off when the DSN is unset. */
export const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;
export const TRACES_SAMPLE_RATE = process.env.NODE_ENV === "development" ? 1.0 : 0.1;

// The Google sign-in callback lands on /auth/callback#token=<session JWT>; never ship it to Sentry.
const TOKEN_IN_URL = /([#?&]token=)[^&#\s"]+/g;
export function scrubToken(text: string): string;
export function scrubToken(text: string | undefined): string | undefined;
export function scrubToken(text: string | undefined): string | undefined {
  return text?.replace(TOKEN_IN_URL, "$1[Filtered]");
}

export function scrubEvent<T extends ErrorEvent>(event: T): T {
  if (event.request?.url) event.request.url = scrubToken(event.request.url);
  if (event.transaction) event.transaction = scrubToken(event.transaction);
  return event;
}

export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  if (crumb.data) {
    for (const key of ["url", "from", "to"]) {
      const v = crumb.data[key];
      if (typeof v === "string") crumb.data[key] = scrubToken(v);
    }
  }
  if (crumb.message) crumb.message = scrubToken(crumb.message);
  return crumb;
}
