import assert from "node:assert/strict";
import test from "node:test";
import {
  availability, cents, matches, noFilters, ordered, priceText, progress, representative, summarize,
  type ResultTask,
} from "../app/comparison";
import { granitSearchResponse } from "../lib/extension/granit-result";
import type { Money, Offer } from "../lib/suppliers/types";

const price = (minorUnits: number): Money => ({ currency: "EUR", minorUnits, displayed: "valore sorgente" });
const exact: Offer = {
  supplier: "tecnogarden", supplierName: "Tecno Garden", supplierArticleCode: "698369",
  description: "Filtro aria", manufacturerReferences: ["698369"], classification: "original",
  classificationLabel: "Originale", matchKind: "exact_reference", vatTreatment: "excluded", vatLabel: "+ IVA",
  priceBasis: "unknown", priceBasisLabel: "Non verificata", customerPrice: price(406), listPrice: price(634),
  availabilityText: "Disponibile", productUrl: "https://www.tecnogarden.com/catalogo-articoli/prodotti/fixture/filtro",
  retrievedAt: "2026-12-30T12:00:00Z", incompleteFields: [], rawLabels: {},
};
const compatible: Offer = {
  ...exact, supplierArticleCode: "310300", classification: "aftermarket", classificationLabel: "Adattabile",
  matchKind: "supplier_declared_compatibility", customerPrice: price(160),
};
const pack: Offer = {
  ...exact, supplierArticleCode: "4216", classification: "unknown", classificationLabel: "Non dichiarata",
  manufacturerReferences: ["698369/0"], description: "Confezione 6 filtri 698369",
  matchKind: "uncertain", customerPrice: price(2064),
};

test("a cheaper compatible article and a six-pack never replace the exact price", () => {
  const snapshot = structuredClone([exact, compatible, pack]);
  const input = Object.freeze([compatible, pack, exact]);
  assert.deepEqual(summarize(input), { main: exact, alternative: compatible, uncertain: 1, others: 0 });
  assert.equal(summarize([pack]).main, undefined);
  assert.equal(summarize([]).main, undefined);
  assert.equal(priceText(pack.customerPrice), "20,64\u00a0€");
  assert.deepEqual([exact, compatible, pack], snapshot);
});

test("representatives respect all six confirmed tiers including stock and missing net prices", () => {
  const tiers = [exact, compatible].flatMap(item => [
    item, { ...item, customerPrice: price(1), availabilityText: "Non disponibile" },
    { ...item, customerPrice: undefined },
  ]);
  for (const [i, expected] of tiers.entries()) {
    assert.equal(representative([pack, ...tiers.slice(i).reverse()]), expected);
  }
  assert.equal(summarize([tiers[1], compatible]).alternative, compatible);
  assert.equal(summarize([tiers[1], tiers[4]]).alternative, undefined);
  assert.equal(representative([tiers[2], compatible])?.customerPrice, undefined);
});

test("ties retain supplier order unless every article has the same known commercial basis", () => {
  const first: Offer = { ...exact, packQuantity: 1, priceBasis: "piece" };
  const lower = { ...first, customerPrice: price(0) };
  assert.equal(representative([first, lower]), lower);
  for (const difference of [
    { classification: "unknown" }, { classification: "aftermarket" }, { priceBasis: "pack" }, { priceBasis: "unknown" },
    { vatTreatment: "included" }, { vatTreatment: "unknown" }, { packQuantity: 6 }, { packQuantity: undefined },
    { supplierArticleCode: "698369/0" }, { productBrand: "Altra" }, { incompleteFields: ["manufacturerReferences"] },
  ] satisfies Partial<Offer>[]) {
    const mixed = { ...lower, ...difference };
    assert.equal(representative([first, mixed]), first);
    assert.equal(representative([first, lower, mixed]), first);
  }
  assert.equal(representative([exact, { ...exact, customerPrice: price(1) }]), exact);
});

test("Italian currency, valid zero, missing and unsortable source text", () => {
  assert.equal(priceText(price(125000)), "1.250,00\u00a0€");
  assert.equal(priceText(price(Number.MAX_SAFE_INTEGER)), "90.071.992.547.409,91\u00a0€");
  assert.equal(priceText(price(0)), "0,00\u00a0€");
  assert.equal(priceText(), "Prezzo non rilevato");
  assert.equal(priceText({ currency: "EUR", displayed: "1.230 ?" }), "1.230 ?");
  for (const amount of [1.01, NaN, Infinity, -1, 2 ** 53]) {
    assert.equal(cents(price(amount)), undefined);
    assert.equal(priceText(price(amount)), "valore sorgente");
  }
});

test("stock recognises explicit supplier language, never embedded positive words or contradictory messages", () => {
  for (const [value, examples] of Object.entries({
    available: ["Disponibile.", "DISPONIBILE", " Disponibile  a magazzino ", "Fornibile da subito - a magazzino.",
      "Disponibilità: 12", "Fornibile da subito-a magazzino",
      "Disponibile a magazzino Ordina prima delle 17:00..."],
    unavailable: ["Non disponibile", "NON DISPONIBILE A MAGAZZINO", "Non più fornibile.", "Esaurito", "Indisponibile",
      "Temporaneamente non disponibile", "Esaurita"],
    incoming: ["In arrivo", "IN ARRIVO A MAGAZZINO", "in arrivo a magazzino indicativamente il 04.01.27"],
    on_request: ["DA RICHIEDERE", "Su richiesta."],
    unknown: [undefined, "", "   ", "Disponibilità limitata", "non è disponibile", "Disponibile / esaurito",
      "Disponibile solo su richiesta", "NON DISPONIBILE - in arrivo", "Non disponibile o disponibile", "domani", "€ 3,45",
      "Disponibilità: 12 giorni", "Disponibilità: 12 su richiesta", "Verifica disponibilità"],
  })) {
    for (const text of examples) assert.equal(availability(text), value, String(text));
  }
});

for (const availabilityText of [
  "Disponibile a magazzino Ordina prima delle 17:00 1 il 05/01",
  "Disponibile a magazzino Ordina prima delle 17:00 1 il 06/01",
]) {
  test("Kramp stock, filter, representative and relevance order · " + availabilityText, () => {
    const item = Object.freeze({ ...exact, supplier: "kramp" as const, supplierName: "Kramp", availabilityText });
    const incoming = { ...item, availabilityText: "In arrivo", customerPrice: price(1) };
    const unknown = { ...item, availabilityText: undefined };
    const unpriced = { ...item, customerPrice: undefined };
    const offers = [unknown, incoming, item];
    assert.equal(availability(availabilityText), "available");
    assert.deepEqual(offers.filter(offer => matches(offer, { ...noFilters, stock: "available" })), [item]);
    assert.equal(representative(offers), item);
    assert.deepEqual(ordered(offers, "relevance"), [item, incoming, unknown]);
    assert.deepEqual(ordered(offers, "asc"), [incoming, unknown, item]);
    assert.ok(matches(unpriced, { ...noFilters, stock: "available" }));
    assert.ok(!matches(unpriced, { ...noFilters, stock: "available", priced: true }));
    assert.equal(item.availabilityText, availabilityText);
  });
}

test("Kramp metadata must follow an explicit stock statement with no conflicting information", () => {
  const label = "Disponibile a magazzino Ordina prima delle 17:00 1 il 05/01";
  assert.equal(availability("DISPONIBILE A MAGAZZINO\nOrdina prima delle 16:30  1 il 29/02"), "available");
  for (const text of [
    "Non " + label, "Forse " + label, label + " / Esaurito", label + " solo su richiesta",
    "Disponibile a magazzino 1 il 05/01", "Ordina prima delle 17:00 1 il 05/01",
    label.replace("17:00", "24:61"), label.replace("1 il", "0 il"), label.replace("05/01", "31/04"),
    label.replace("05/01", "00/01"), label.replace("05/01", "06/13"), label + "/2027",
  ]) assert.equal(availability(text), "unknown", text);
});

test("sorting keeps match groups and stable ties, both directions put unsortable prices last", () => {
  const none = { ...exact, customerPrice: undefined };
  const text = { ...exact, customerPrice: { currency: "EUR" as const, displayed: "valore ?" } };
  const zero = { ...exact, customerPrice: price(0) };
  const offers = Object.freeze([pack, compatible, none, text, exact, zero]);
  assert.deepEqual(ordered(offers, "asc"), [zero, exact, none, text, compatible, pack]);
  assert.deepEqual(ordered(offers, "desc"), [exact, zero, none, text, compatible, pack]);
  const incoming = { ...exact, availabilityText: "In arrivo" };
  const unknown = { ...exact, availabilityText: undefined };
  const out = { ...exact, availabilityText: "Non disponibile" };
  assert.deepEqual(ordered([out, unknown, pack, incoming, exact], "relevance"), [exact, incoming, unknown, out, pack]);
  assert.deepEqual(offers, [pack, compatible, none, text, exact, zero]);
});

test("filters intersect without inferring type from match, supplier, description, brand or list price", () => {
  const item: Offer = { ...exact, supplier: "kramp", productBrand: "B&S", classification: "unknown" };
  assert.ok(matches(item, { supplier: "kramp", stock: "available", classification: "unknown", match: "exact_reference", priced: true }));
  assert.ok(!matches(item, { ...noFilters, classification: "original" }));
  assert.ok(matches(compatible, { ...noFilters, classification: "aftermarket" }));
  assert.ok(!matches(pack, { ...noFilters, match: "exact_reference" }));
  assert.ok(!matches({ ...item, customerPrice: undefined }, { ...noFilters, priced: true }));
  assert.ok(matches({ ...item, customerPrice: price(0) }, { ...noFilters, priced: true }));
  assert.ok(matches({ ...item, availabilityText: "Da richiedere" }, { ...noFilters, stock: "unknown" }));
  assert.ok(!matches({ ...item, availabilityText: undefined }, { ...noFilters, stock: "available" }));
  assert.ok(!matches(item, { ...noFilters, supplier: "granit" }));
});

test("a partial Granit result preserves net prices, list-only products, stock and verification links", () => {
  const at = exact.retrievedAt;
  const product = { title: "Filtro", supplierCode: "G1", references: "698369", availabilityText: "Disponibile", listPriceLabel: "19,80 €" };
  const result = granitSearchResponse("698369", {
    status: "collected", candidateCount: 2, durationMs: 2000,
    products: [product, { ...product, supplierCode: "G2", customerPriceLabel: "10,25 €" }],
  }, at, at).results[0];
  const before = structuredClone(result);
  assert.equal(result.status, "partial");
  assert.match(result.message!, /Prezzo netto non rilevato per 1 offerta/);
  assert.equal(cents(representative(result.offers)?.customerPrice), 1025);
  assert.equal(priceText(result.offers[0].customerPrice), "Prezzo non rilevato");
  assert.equal(availability(result.offers[0].availabilityText), "available");
  assert.match(result.offers[0].productUrl, /search\?q=698369/);
  assert.deepEqual(result, before);
});

test("complete, partial and failed counts are disjoint, suspended work is unfinished", () => {
  const tasks: ResultTask[] = Array.from({ length: 20 }, (_, i) => ({
    supplier: "tecnogarden", query: "698369", state: i < 18 ? "completed" : "failed",
    result: { supplier: "tecnogarden", supplierName: "Tecno Garden", query: "698369", retrievedAt: exact.retrievedAt,
      status: i < 14 ? "success" : i < 18 ? "partial" : "extraction_error", offers: i < 18 ? [exact] : [] },
  }));
  const counts = progress(tasks);
  assert.deepEqual([counts.finished, counts.complete, counts.partial, counts.failed], [20, 14, 4, 2]);
  assert.equal(progress([...tasks, { ...tasks[0], state: "suspended", result: undefined }]).finished, 20);
});

test("a stopped supplier queue counts only unstarted interventions as skipped", () => {
  const task: ResultTask = { supplier: "kramp", query: "698369", state: "intervention", startedAt: 0 };
  const skipped = { ...task, startedAt: null };
  const counts = progress([
    task, { ...skipped, query: "35061504" }, { ...skipped, query: "182004340/1" },
    { ...skipped, query: "182004340/10", state: "suspended" },
    { ...task, query: "35061508", startedAt: undefined },
  ]);
  assert.equal(counts.skipped, 2);
  assert.equal(counts.needsReview, 2);
  assert.equal(counts.suspended, 1);
  assert.equal(counts.finished, 4);
});

test("a whole-euro grouped label cannot be ranked as just its first digit", () => {
  const product = { title: "Motore", supplierCode: "G1", references: "G1", availabilityText: "Disponibile" };
  const result = granitSearchResponse("G1", {
    status: "collected", candidateCount: 2, durationMs: 2000, products: [
      { ...product, customerPriceLabel: "1.250 €" }, { ...product, customerPriceLabel: "1.250,00 €" },
    ],
  }, exact.retrievedAt, exact.retrievedAt).results[0];
  const [whole, decimal] = result.offers;
  assert.equal(priceText(whole.customerPrice), "1.250 €");
  assert.equal(cents(whole.customerPrice), undefined);
  assert.equal(cents(decimal.customerPrice), 125000);
  assert.equal(representative(result.offers), decimal);
});
