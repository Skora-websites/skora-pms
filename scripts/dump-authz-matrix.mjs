// Dump the live authorization matrix to JSON for the owner review artifact.
const m = await import("../lib/authz/matrix.ts");
import { writeFileSync } from "node:fs";
const out = m.capabilityAreas().map((a) => ({
  area: a,
  roles: Object.fromEntries(
    m.AUTHZ_ROLES.map((r) => {
      const g = m.MATRIX[a]?.[r];
      return [r, g ? { ops: [...g.ops], module: g.module ?? null, clinical: !!g.clinical, financial: !!g.financial, selfOnly: !!g.selfOnly, ownerBypass: !!g.ownerBypass } : null];
    })
  ),
}));
writeFileSync("C:/skora-mobile/artifacts/authz-matrix.json", JSON.stringify(out, null, 1));
console.log("areas:", out.length);
