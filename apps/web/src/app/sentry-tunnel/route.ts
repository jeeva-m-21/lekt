// Sentry's managed tunnel: browser error reports go through our own domain, so ad blockers don't drop them.
// @sentry/nextjs generates an untyped route.js here on Vercel builds when this file is missing, which fails the typecheck.
export { POST } from "@sentry/nextjs/tunnel";
