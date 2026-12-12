import * as Sentry from "@sentry/nextjs";

// Sentry edge SDK (middleware / edge routes) — project skoracare-webportal.
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
  tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 1),
});
