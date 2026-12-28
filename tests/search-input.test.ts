import assert from "node:assert/strict";
import test from "node:test";
import { parsePartNumberLines } from "../lib/search-input";

test("legge un codice per riga preservando slash, suffissi e zeri", () => {
  assert.deepEqual(
    parsePartNumberLines(" 00123/1 \n35061504\n00123/1\nAB-07_X "),
    ["00123/1", "35061504", "AB-07_X"],
  );
});
