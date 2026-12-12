import * as Sentry from "@sentry/nextjs";

// Sentry server SDK (Node.js runtime) — project skoracare-webportal.
// Errors always on; tracing defaults to 1.0 locally, override with
// SENTRY_TRACES_SAMPLE_RATE in production. Logs are enabled by default in
// SDK v11+ (no flag needed).
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
  tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 1),
});
