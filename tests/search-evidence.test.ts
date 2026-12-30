import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyErrezetaSearchEvidence,
  classifyTecnoGardenSearchEvidence,
  tecnoGardenFilterRequestMatchesQuery,
} from "../lib/suppliers/search-evidence";

test("Tecno Garden richiede risultati o un messaggio zero esplicito legati alla query corrente", () => {
  assert.equal(classifyTecnoGardenSearchEvidence({
    expectedQuery: "698369",
    displayedQuery: "698369",
    requestMatchedQuery: true,
    resultCount: 3,
  }), "results");
  assert.equal(classifyTecnoGardenSearchEvidence({
    expectedQuery: "698369",
    displayedQuery: "",
    requestMatchedQuery: true,
    resultCount: 0,
    noResultsText: "Nessun Risultato per la ricerca indicata.",
  }), "no_matches");
  assert.equal(classifyTecnoGardenSearchEvidence({
    expectedQuery: "698369",
    displayedQuery: "35061504",
    requestMatchedQuery: true,
    resultCount: 2,
  }), "unrecognized");
  assert.equal(classifyTecnoGardenSearchEvidence({
    expectedQuery: "698369",
    displayedQuery: "698369",
    requestMatchedQuery: true,
    resultCount: 0,
  }), "unrecognized");
  assert.equal(classifyTecnoGardenSearchEvidence({
    expectedQuery: "698369",
    displayedQuery: "",
    requestMatchedQuery: false,
    resultCount: 3,
  }), "unrecognized");
});

test("Tecno Garden lega i risultati al codice nel payload del filtro senza conservare il token", () => {
  assert.equal(
    tecnoGardenFilterRequestMatchesQuery(
      "_filters=fulltextdata%3D698369&__RequestVerificationToken=segreto",
      "698369",
    ),
    true,
  );
  assert.equal(
    tecnoGardenFilterRequestMatchesQuery(
      "_filters=fulltextdata%3D35061504&__RequestVerificationToken=segreto",
      "698369",
    ),
    false,
  );
});

test("Tecno Garden rejects ambiguous filter requests and preserves exact part numbers", () => {
  const post = (values: string[]) => new URLSearchParams(values.map(value => ["_filters", value])).toString();
  const exact = "fulltextdata=00698369%2F1";
  const other = "fulltextdata=00698369%2F10";
  assert.ok(tecnoGardenFilterRequestMatchesQuery(post([exact]), "00698369/1"));
  for (const body of [post([other]), post([exact, other]), post([exact + "&" + other])]) {
    assert.equal(tecnoGardenFilterRequestMatchesQuery(body, "00698369/1"), false);
  }
});

test("Errezeta non trasforma una pagina vuota o una query precedente in nessun risultato", () => {
  assert.equal(classifyErrezetaSearchEvidence({
    expectedQuery: "698369",
    currentQuery: "698369",
    resultCount: 2,
  }), "results");
  assert.equal(classifyErrezetaSearchEvidence({
    expectedQuery: "M154061",
    currentQuery: "M154061",
    resultCount: 0,
    noResultsText: "Nessun prodotto trovato",
  }), "no_matches");
  assert.equal(classifyErrezetaSearchEvidence({
    expectedQuery: "M154061",
    currentQuery: "M154061",
    resultCount: 0,
    noResultsText: "Non abbiamo trovato prodotti per questa ricerca.",
  }), "no_matches");
  assert.equal(classifyErrezetaSearchEvidence({
    expectedQuery: "698369",
    currentQuery: "35061504",
    resultCount: 1,
  }), "unrecognized");
  assert.equal(classifyErrezetaSearchEvidence({
    expectedQuery: "698369",
    currentQuery: "698369",
    resultCount: 0,
  }), "unrecognized");
  assert.equal(classifyErrezetaSearchEvidence({
    expectedQuery: "698369",
    currentQuery: "698369",
    resultCount: 0,
    noResultsText: "Nessun filtro è attivo.",
  }), "unrecognized");
});
