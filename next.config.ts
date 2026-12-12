import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Largest in-action friendly limit is the support-video upload (200MB);
  // every action below that enforces its own size+magic-byte validation, so
  // the framework limit must sit above the largest cap, never below it.
  experimental: { serverActions: { bodySizeLimit: "200mb" } },
  async rewrites() {
    // Legacy edge-gateway alias: /api/v1/<mobile-subtree>/* → /api/mobile/*
    // (doc/deployment/CLOUDFLARE_EDGE_GUIDE.md). Scoped to the EXPLICIT mobile
    // subtrees so the SHARED generic CRUD layer (app/api/v1/[entity]) — same
    // prefix, dynamic segments — is not shadowed: afterFiles rewrites run
    // before dynamic filesystem routes. Add a subtree here ONLY when a new
    // top-level /api/mobile/<name> directory is added.
    const legacySubtrees = [
      "admin",
      "device-tokens",
      "doctor",
      "doctors",
      "emergency",
      "patient",
      "prescriptions",
      "session",
      "super",
      "support",
    ];
    return legacySubtrees.map((subtree) => ({
      source: `/api/v1/${subtree}/:path*`,
      destination: `/api/mobile/${subtree}/:path*`,
    }));
  },
  async redirects() {
    // Legacy/guessed URLs: aliased paths land on the real page instead of
    // 404ing — a hand-typed or bookmarked guess should never dead-end.
    return [
      { source: "/admin/clinic-staff", destination: "/admin/staff", permanent: false },
      { source: "/admin/registrations", destination: "/admin/patients", permanent: false },
      // The doctor nav labels the schedule page "Schedule Time" but the route
      // is /doctor/schedule — alias the label-derived URL so a hand-typed or
      // bookmarked /doctor/schedule-time lands on the real page.
      { source: "/doctor/schedule-time", destination: "/doctor/schedule", permanent: false },
      // Help & FAQs (PRD DASHBOARD_FEATURES §"FAQ"): the page is /doctor/faq;
      // the plural and the "help" spelling are label-derived guesses.
      { source: "/doctor/faqs", destination: "/doctor/faq", permanent: false },
      { source: "/doctor/help", destination: "/doctor/faq", permanent: false },
      // Admin-tier mirror: /admin/faq, with the same label-derived aliases.
      { source: "/admin/faqs", destination: "/admin/faq", permanent: false },
      { source: "/admin/help", destination: "/admin/faq", permanent: false },
      // Public help intents: the marketing landing page carries the FAQ
      // section (id="faq"), so send the singular/plural guesses there.
      { source: "/help", destination: "/#faq", permanent: false },
      { source: "/faqs", destination: "/#faq", permanent: false },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  // Sentry release + source-map upload settings (project skoracare-webportal).
  // Set SENTRY_AUTH_TOKEN in the build environment to enable source-map
  // uploads; without it builds still succeed and errors are still captured.
  org: "skora-infotech-pvt-ltd",
  project: "skoracare-webportal",
});
