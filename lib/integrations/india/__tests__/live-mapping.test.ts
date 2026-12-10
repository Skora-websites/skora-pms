/**
 * Pure mapping tests for the keyless live fetchers (super-admin audit
 * follow-up: symptoms/examinations/lab-tests now come from free APIs).
 *
 * These assert the PARSING half only — the network half is the same
 * fetchPayload/fetchRows plumbing every existing fetcher shares. No
 * network, no DB: hermetic.
 *
 * Run: npm run test
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { icd10SignsFromRows, loincItemsFromPayload } from "../live";

test("icd10SignsFromRows keeps only R-chapter rows (signs & symptoms)", () => {
  const items = icd10SignsFromRows([
    ["G44.81", "Hypnic headache"],
    ["R51.9", "Headache, unspecified"],
    ["R50.9", "Fever, unspecified"],
    ["E11.9", "Type 2 diabetes mellitus without complications"],
  ]);
  assert.deepEqual(
    items.map((i) => i.code),
    ["R51.9", "R50.9"],
    "a diagnosis that merely mentions the word must not surface as a symptom"
  );
  assert.equal(items[0].label, "Headache, unspecified");
  assert.ok(items[0].detail?.includes("R00–R99"));
});

test("icd10SignsFromRows drops rows without an R code — not codable signs", () => {
  const items = icd10SignsFromRows([["", "Pallor"], ["R23.1", "Pallor"]]);
  assert.equal(items.length, 1, "a sign the terminology does not code must not enter the picker");
  assert.equal(items[0].code, "R23.1");
});

test("loincItemsFromPayload maps ids positionally over the RAW rows", () => {
  const payload = [3, ["74790-7", "104708-3", "53553-4"], null, [["Glucose challenge panel"], ["Deprecated Est. average glucose"], ["Est. average glucose Bld"]]];
  const items = loincItemsFromPayload(payload);
  assert.equal(items.length, 2, "deprecated LOINC rows are skipped without shifting later codes");
  assert.equal(items[0].code, "74790-7");
  assert.equal(items[1].code, "53553-4", "the code after a dropped deprecated row stays aligned");
  assert.equal(items[1].label, "Est. average glucose Bld");
  assert.ok(items[0].detail?.includes("LOINC"));
});

test("loincItemsFromPayload survives a malformed payload", () => {
  assert.deepEqual(loincItemsFromPayload(null), []);
  assert.deepEqual(loincItemsFromPayload([1, 2]), []);
  assert.deepEqual(loincItemsFromPayload([1, [], null, "junk"]), []);
});
