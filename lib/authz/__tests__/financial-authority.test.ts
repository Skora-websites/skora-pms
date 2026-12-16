import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readdirSync, statSync } from "node:fs";

import { matrixGrant, effectiveOperations } from "../../authz/matrix";

/**
 * Financial operation authority (specs/sensitive-operations; change task
 * 2.2). Route modules and server actions cannot be imported under this
 * runner, so the contract is pinned at two levels:
 *
 *   1. SOURCE: every money-moving server action (bills, ledger) must open
 *      with `requireWriteScope(<financial-permission>)` — the permission +
 *      tenancy-scope gate; and the mobile billing surface must expose no
 *      write method at all.
 *   2. MATRIX: the billing/ledger areas are marked financial and follow the
 *      module gate, so a role without the financial grant is refused by the
 *      engine too (tested directly here — that part IS importable).
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", ".."); // skoracare_old/

function walkActions(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkActions(p, out);
    else if (name === "actions.ts") out.push(p);
  }
  return out;
}

/** Money-moving permission prefixes and the files that must gate on them. */
const FINANCIAL_PERMISSIONS = ["billing-", "income-expense-"] as const;

function isFinancial(permission: string): boolean {
  return FINANCIAL_PERMISSIONS.some((p) => permission.startsWith(p));
}

test("every money-moving server action gates on requireWriteScope with its financial permission", () => {
  const files = walkActions(join(repoRoot, "app"));
  let gated = 0;
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    // Find every requireWriteScope call's permission argument.
    const calls = [...source.matchAll(/requireWriteScope\(\s*"([a-z-]+)"/g)].map((m) => m[1]);
    for (const permission of calls) {
      if (!isFinancial(permission)) continue;
      gated++;
      // The action body between the guard and the next export must not
      // proceed when the guard returns null — assert the standard null-check
      // pattern appears right after the guard's block.
      const afterGuard = source.slice(source.indexOf(`requireWriteScope("${permission}"`));
      assert.ok(
        /if \(!scope\) return/.test(afterGuard.slice(0, 800)),
        `${file}: the '${permission}' guard must short-circuit on null`
      );
    }
  }
  assert.ok(gated >= 10, `expected the full financial write surface to be gated (found ${gated})`);
});

test("the mobile billing surface exposes no write method", () => {
  const source = readFileSync(
    join(repoRoot, "app", "api", "mobile", "doctor", "billing", "route.ts"),
    "utf8"
  );
  assert.ok(/export const GET/.test(source), "the mobile billing route must be readable");
  assert.ok(
    !/export const (POST|PUT|DELETE|PATCH)/.test(source),
    "the mobile billing surface must not carry a write method — money moves on the web panel only"
  );
});

test("the matrix marks billing and ledger as FINANCIAL and module-gated", () => {
  for (const area of ["billing", "ledger"] as const) {
    const g = matrixGrant(area, "doctor");
    assert.equal(g.financial, true, `${area} must be financial-gated`);
    assert.ok(g.module, `${area} must be module-gated`);
    // A doctor without the financial module: no operations at all.
    assert.equal(effectiveOperations(area, "doctor", new Set()).size, 0);
    // A doctor WITH it: full lifecycle.
    assert.equal(effectiveOperations(area, "doctor", new Set([g.module!])).size, 5);
    // A patient has no cell at all — never a financial actor.
    assert.equal(matrixGrant(area, "patient").ops.length, 0);
  }
});

test("the financial permission names the actions use exist in the matrix's module vocabulary", () => {
  // The action-level permissions (billing-create etc.) ride the spatie
  // module grants; the matrix's module for billing/ledger is the gate.
  assert.equal(matrixGrant("billing", "doctor")!.module, "billing");
  assert.equal(matrixGrant("ledger", "doctor")!.module, "income-expense");
});
