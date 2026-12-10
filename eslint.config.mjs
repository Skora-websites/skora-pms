import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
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
