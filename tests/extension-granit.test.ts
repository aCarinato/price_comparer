import assert from "node:assert/strict";
import test from "node:test";
import {
  granitLookupReply,
  granitLookupRequest,
  isGranitPriceLabel,
  validateGranitLookupReply,
  validateGranitLookupRequest,
  type GranitProductSnapshot,
} from "../lib/extension/granit-protocol";
import { granitSearchResponse } from "../lib/extension/granit-result";
import { granitImageUrl, granitProductUrl, granitSearchUrl } from "../lib/suppliers/granit-site";

const requestId = "granit-fixture-1";
const fromApp = { url: "http://127.0.0.1:3000/", origin: "http://127.0.0.1:3000", frameId: 0 };
const productUrl = "https://www.granit-parts.it/e/product/fixture-123";
const fixture = {
  productUrl,
  title: "Filtro aria confezione da 2",
  supplierCode: "GR-123",
  references: "00698369; 698369",
  brand: "Fixture",
  listPriceLabel: "18,00 €",
  customerPriceLabel: "12,50 € + IVA",
  availabilityText: "Disponibile",
  vatLabel: "+ IVA",
  packLabel: "Confezione: 2 pezzi",
  imageUrl: "https://www.granit-parts.it/images/fixture.png",
} satisfies GranitProductSnapshot;

test("the Granit lookup accepts one reference only from the authorized top-level app", () => {
  const request = granitLookupRequest("00698369/1", requestId);
  assert.deepEqual(validateGranitLookupRequest(request, fromApp), {
    ok: true, requestId, partNumber: "00698369/1",
  });
  assert.deepEqual(validateGranitLookupRequest(granitLookupRequest("00698369/1", requestId, true), fromApp), {
    ok: true, requestId, partNumber: "00698369/1", foreground: true,
  });
  for (const sender of [
    { ...fromApp, frameId: 2 },
    { ...fromApp, origin: "null" },
    { ...fromApp, url: "http://localhost:3001/" },
  ]) assert.equal(validateGranitLookupRequest(request, sender).ok, false);
  for (const invalid of [
    { ...request, partNumber: ["123"] },
    { ...request, partNumber: "123\n456" },
    { ...request, url: productUrl },
    { ...request, foreground: "true" },
    { ...request, foreground: false },
    { ...request, foreground: true, url: productUrl },
  ]) assert.equal(validateGranitLookupRequest(invalid, fromApp).ok, false);
});

test("Granit product resources stay on the permitted origin and omit opaque URL data", () => {
  assert.equal(granitProductUrl(productUrl + "?session=opaque#price"), productUrl);
  assert.equal(granitProductUrl("https://other.invalid/e/product/fixture-123"), undefined);
  assert.equal(granitProductUrl("https://www.granit-parts.it/account/product/fixture-123"), undefined);
  assert.equal(granitProductUrl("https://www.granit-parts.it/e/search?q=698369"), undefined);
  assert.equal(granitProductUrl("https://www.granit-parts.it/e/product/%2faccount"), undefined);
  assert.equal(granitImageUrl(fixture.imageUrl + "?token=opaque"), fixture.imageUrl);
  assert.equal(granitImageUrl("https://cdn.invalid/fixture.png"), undefined);
});

test("only bounded and correlated Granit replies can reach the UI", () => {
  const outcome = { status: "collected", products: [fixture], candidateCount: 1, durationMs: 900 } as const;
  const reply = granitLookupReply(requestId, "0.3.0", { ...outcome, products: [fixture] });
  assert.deepEqual(validateGranitLookupReply(reply, requestId), outcome);
  assert.equal(validateGranitLookupReply(reply, "replayed"), undefined);
  const alternative = { ...outcome, products: [fixture], alternativeQuery: "35061508" };
  assert.deepEqual(validateGranitLookupReply(granitLookupReply(requestId, "0.3.7", alternative), requestId), alternative);
  assert.equal(validateGranitLookupReply({ ...reply, outcome: { ...outcome, alternativeQuery: "<div>35061508</div>" } }, requestId), undefined);
  assert.equal(validateGranitLookupReply({ ...reply, outcome: { ...alternative, status: "no_matches", products: [], candidateCount: 0 } }, requestId), undefined);
  const withProduct = (product: unknown) => ({ ...reply, outcome: { ...outcome, products: [product] } });
  assert.equal(validateGranitLookupReply(withProduct({ ...fixture, productUrl: "https://other.invalid/e/product/1" }), requestId), undefined);
  assert.equal(validateGranitLookupReply(withProduct({ ...fixture, customerPriceLabel: "Quantità 6" }), requestId), undefined);
  assert.equal(validateGranitLookupReply(withProduct({ ...fixture, rawHtml: "not permitted" }), requestId), undefined);
  assert.equal(isGranitPriceLabel("12,50 € + IVA"), true);
  assert.equal(isGranitPriceLabel("quantità 6"), false);
});

test("Granit keeps empty results, access states and technical failures distinct", () => {
  const now = "2026-12-28T16:00:00.000Z";
  const cases = [
    ["no_matches", "no_matches", "search_no_matches_confirmed"],
    ["login_required", "login_required", "session_expired"],
    ["access_unverified", "access_unverified", "extension_access_unverified"],
    ["access_restricted", "access_blocked", "access_block_detected"],
    ["search_control_missing", "extraction_error", "search_structure_unrecognized"],
  ] as const;
  for (const [outcomeStatus, resultStatus, diagnostic] of cases) {
    const [result] = granitSearchResponse("698369", {
      status: outcomeStatus,
      products: [],
      candidateCount: 0,
      durationMs: 25,
    }, now, now).results;
    assert.equal(result.status, resultStatus);
    assert.equal(result.diagnostics?.[0]?.code, diagnostic);
  }
});

test("the Granit parser preserves references, commercial labels and cautious packaging", () => {
  const now = "2026-12-28T16:00:00.000Z";
  const [result] = granitSearchResponse("698369", {
    status: "collected",
    products: [fixture],
    candidateCount: 1,
    durationMs: 900,
  }, now, now).results;
  const [offer] = result.offers;
  assert.equal(result.status, "success");
  assert.equal(result.run?.method, "chrome_extension");
  assert.deepEqual(offer.manufacturerReferences, ["00698369", "698369"]);
  assert.equal(offer.matchKind, "supplier_declared_compatibility");
  assert.equal(offer.customerPrice?.minorUnits, 1250);
  assert.equal(offer.listPrice?.minorUnits, 1800);
  assert.equal(offer.vatTreatment, "excluded");
  assert.equal(offer.packQuantity, 2);
  assert.equal(offer.priceBasis, "unknown");
});

test("Granit reports substitution without promoting the offers to matches for the requested code", () => {
  const query = "35061504";
  const alternativeQuery = "35061508";
  const now = "2026-12-28T17:55:00.000Z";
  const response = granitSearchResponse(query, {
    status: "collected",
    alternativeQuery,
    products: [{ ...fixture, references: query, productUrl: undefined }],
    candidateCount: 1,
    durationMs: 900,
  }, now, now);
  const [result] = response.results;
  assert.equal(response.query, query);
  assert.equal(result.query, query);
  assert.equal(result.status, "partial");
  assert.match(result.message ?? "", /codice alternativo 35061508.*35061504\./);
  assert.equal(result.diagnostics?.[0]?.code, "search_results_confirmed");
  const [offer] = result.offers;
  assert.deepEqual(offer.manufacturerReferences, [query]);
  assert.equal(offer.matchKind, "uncertain");
  assert.equal(offer.customerPrice?.minorUnits, 1250);
  assert.equal(offer.productUrl, granitSearchUrl(query));
});

test("Granit sale units preserve VAT and leave an unlabeled net price and package quantity unknown", () => {
  const query = "00698369/1+A";
  const now = "2026-12-28T16:00:00.000Z";
  const [result] = granitSearchResponse(query, {
    status: "collected",
    candidateCount: 9,
    durationMs: 900,
    products: [{
      supplierCode: "GR-456",
      title: "Filtro alternativo",
      references: query,
      listPriceLabel: "20,00 €",
      vatLabel: "IVA e trasporto esclusi",
      packLabel: "UP: Pz.,Unità di vendita: 1",
      availabilityText: "in arrivo a magazzino indicativamente il 04.01.27",
    }],
  }, now, now).results;
  assert.equal(result.status, "partial");
  assert.equal(result.diagnostics?.[0]?.observedCount, 9);
  const [offer] = result.offers;
  assert.equal(offer.listPrice?.minorUnits, 2000);
  assert.equal(offer.customerPrice, undefined);
  assert.equal(offer.vatTreatment, "excluded");
  assert.equal(offer.packQuantity, undefined);
  assert.equal(offer.priceBasis, "unknown");
  assert.match(offer.priceBasisLabel, /Unità di vendita: 1/);
  assert.equal(offer.productUrl, granitSearchUrl(query));
  assert.equal(new URL(offer.productUrl).searchParams.get("q"), query);
});

test("Granit counts missing net prices separately from on-request and discontinued products", () => {
  const now = "2026-12-29T16:00:00.000Z";
  const unpriced = { title: "Filtro", references: "698369" };
  const [result] = granitSearchResponse("698368", {
    status: "collected", candidateCount: 5, durationMs: 12500, alternativeQuery: "698369",
    products: [
      fixture,
      { ...unpriced, supplierCode: "GR-1" },
      { ...unpriced, supplierCode: "GR-2", listPriceLabel: "18,00 €" },
      { ...unpriced, supplierCode: "GR-3", availabilityText: "da richiedere" },
      { ...unpriced, supplierCode: "GR-4", availabilityText: "non più fornibile" },
    ],
  }, now, now).results;
  assert.equal(result.status, "partial");
  assert.match(result.message ?? "", /codice alternativo 698369.*Prezzo netto non rilevato per 2 offerte/);
  assert.equal(result.offers[1].customerPrice, undefined);
  assert.equal(result.offers[2].customerPrice, undefined);
});

test("Granit preserves grouped references and explicit pack quantities across the returned cards", () => {
  const query = "698369";
  const now = "2026-12-28T16:37:47.000Z";
  const [result] = granitSearchResponse(query, {
    status: "collected",
    candidateCount: 2,
    durationMs: 900,
    products: [{
      supplierCode: "GR-321",
      title: "Inserto in espanso per filtro aria",
      references: "AB 123-CD, " + query,
      listPriceLabel: "14,50 €",
      customerPriceLabel: "10,25 €",
      vatLabel: "IVA e trasporto esclusi",
      packLabel: "UP: Conf.,Unità di vendita: 6",
      availabilityText: "fornibile da subito - a magazzino",
    }, {
      supplierCode: "GR-287 000042",
      title: "Ventola 280 mm",
      references: "999 " + query,
      availabilityText: "da richiedere",
    }],
  }, now, now).results;
  assert.equal(result.status, "success");
  const [pack, onRequest] = result.offers;
  assert.equal(pack.packQuantity, 6);
  assert.equal(pack.priceBasis, "unknown");
  assert.deepEqual(pack.manufacturerReferences, ["AB 123-CD", query]);
  assert.equal(pack.matchKind, "supplier_declared_compatibility");
  assert.equal(onRequest.supplierArticleCode, "GR-287 000042");
  assert.deepEqual(onRequest.manufacturerReferences, ["999 " + query]);
  assert.equal(onRequest.matchKind, "uncertain");
  assert.equal(onRequest.customerPrice, undefined);
  assert.deepEqual(onRequest.incompleteFields, []);
});
