import assert from "node:assert/strict";
import test from "node:test";
import { classifyKrampSearchHeading } from "../lib/suppliers/kramp";
import { krampSearchHeadingEvidence } from "../lib/suppliers/kramp-search";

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

test("Kramp richiede il codice completo nel titolo dei risultati e del risultato vuoto", () => {
  const query = "182004340/1";
  assert.deepEqual(krampSearchHeadingEvidence(`3 risultati di ricerca per “${query}”`, query), { outcome: "results", count: 3 });
  assert.equal(classifyKrampSearchHeading(`Purtroppo! Non abbiamo trovato risultati per la ricerca "${query}".`, query), "no_matches");
  assert.equal(classifyKrampSearchHeading(`0 risultati di ricerca per ${query}`, query), "no_matches");
  for (const other of ["182004340/10", "182004340/1-A", "182004340/1LC", "0182004340/1"]) {
    assert.equal(classifyKrampSearchHeading(`1 risultato di ricerca per ${other}`, query), undefined);
    assert.equal(classifyKrampSearchHeading(`Nessuna corrispondenza esatta trovata per: ${other}`, query), undefined);
    assert.equal(classifyKrampSearchHeading(`Purtroppo! Non abbiamo trovato risultati per la ricerca "${other}".`, query), undefined);
  }
  assert.equal(classifyKrampSearchHeading("Risultati di ricerca per 0001+A.5/2", "0001+A.5/2"), "results");
  assert.equal(classifyKrampSearchHeading("Risultati di ricerca per 0001+A05/2", "0001+A.5/2"), undefined);
});
