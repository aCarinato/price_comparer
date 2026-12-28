import assert from "node:assert/strict";
import test from "node:test";
import { mapWithConcurrency } from "../lib/suppliers/browser-performance";

test("limita le estrazioni concorrenti e preserva l'ordine dei risultati", async () => {
  let active = 0;
  let maximumActive = 0;
  const results = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (value) => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return value * 10;
  });

  assert.equal(maximumActive, 2);
  assert.deepEqual(results, [10, 20, 30, 40, 50]);
});
