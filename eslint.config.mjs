import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Scratch/QA scripts routinely carry intentionally-unused probe params;
      // the underscore prefix is the standard suppress convention.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
  {
    // Timestamp discipline (specs/db-integrity — consistent timestamp
    // handling): migrated server code takes persisted timestamps from the
    // shared `nowUtc()` helper (lib/utils/now.ts), never from ad-hoc
    // `new Date()` construction. WARNING-level on purpose: pre-migrated
    // call sites still exist across the incremental migration, and the repo
    // runs a warnings-only baseline. New domain/api code must use nowUtc()
    // or suppress with a stated reason.
    files: ["lib/domains/**", "app/api/**"],
    rules: {
      "no-restricted-syntax": [
        "warn",
        {
          selector: "NewExpression[callee.name='Date']",
          message:
            "Use nowUtc() from @/lib/utils/now for persisted timestamps — one helper, one precision.",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Legacy Laravel reference app — not linted.
    "legacy/**",
    "storage/**",
    // Mobile React Native app — separate project with its own tooling.
    "skora-mobile/**",
    // Local scratch probes and one-off audit scripts (also skipped by the
    // test runner) — not held to production lint rules.
    ".local-scratch/**",
  ]),
]);

export default eslintConfig;
