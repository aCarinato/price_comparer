import assert from "node:assert/strict";
import test from "node:test";
import { makeLookupDiagnostics } from "../lib/suppliers/lookup-diagnostics";

test("la diagnostica conserva solo codice, fase e conteggio sicuri", () => {
  assert.deepEqual(makeLookupDiagnostics(
    "extraction_error",
    [{ name: "search_navigation", durationMs: 1200 }],
    3,
    "search_structure_unrecognized",
  ), [{
    code: "search_structure_unrecognized",
    phase: "search_navigation",
    observedCount: 3,
  }]);
});
