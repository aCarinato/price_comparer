import assert from "node:assert/strict";
import test from "node:test";
import { classifyKrampSearchHeading } from "../lib/suppliers/kramp";

test("distingue risultati Kramp singolari, plurali e nessun risultato", () => {
  assert.equal(
    classifyKrampSearchHeading("1 risultato di ricerca per 13270221", "13270221"),
    "results",
  );
  assert.equal(
    classifyKrampSearchHeading("3 risultati di ricerca per 698369", "698369"),
    "results",
  );
  assert.equal(
    classifyKrampSearchHeading(
      'Purtroppo! Non abbiamo trovato risultati per la ricerca "M154061".',
      "M154061",
    ),
    "no_matches",
  );
  assert.equal(
    classifyKrampSearchHeading(
      "Nessuna corrispondenza esatta trovata per: RZ194040",
      "RZ194040",
    ),
    "no_matches",
  );
});
