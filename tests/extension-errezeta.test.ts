import assert from "node:assert/strict";
import test from "node:test";
import {
  errezetaLookupReply,
  errezetaLookupRequest,
  isErrezetaPriceLabel,
  validateErrezetaLookupReply,
  validateErrezetaLookupRequest,
  type ErrezetaChromeProduct,
} from "../lib/extension/errezeta-protocol";
import { errezetaSearchResponse } from "../lib/extension/errezeta-result";
import { parseErrezetaProduct } from "../lib/suppliers/errezeta-parser";
import { errezetaImageUrl, errezetaProductUrl, errezetaSearchPageNumber, errezetaSearchUrl } from "../lib/suppliers/errezeta-site";

const origin = "http://127.0.0.1:3000";
const fromApp = { url: `${origin}/`, origin, frameId: 0 };
const requestId = "errezeta-fixture-1";
const host = "https://errezetagarden.com";
const product = `${host}/cinghie/123-fixture.html`;
const query = "35061504";
const completedAt = "2026-12-28T15:00:00.000Z";

const pack = {
  url: `${product}?id_product_attribute=6`,
  supplierArticleCode: "GG135061504/0",
  description: "CINGHIA TRAPEZOIDALE CONF DA 6",
  manufacturerLabel: "FIXTURE - L1 (D01)",
  compatibleCodesLabel: "35061504; 0135061504/0",
  listPriceLabel: "1.234,50 €",
  customerPriceLabel: "16,51 €",
  vatLabel: "Tasse escluse",
  availabilityText: "DISPONIBILE",
  imageUrl: `${host}/1234-large_default/fixture.jpg`,
} satisfies ErrezetaChromeProduct;

test("Errezeta accepts a single validated reference from the loopback app's top frame", () => {
  const partNumber = "035061504/0";
  const request = errezetaLookupRequest(partNumber, requestId);
  assert.deepEqual(validateErrezetaLookupRequest(request, fromApp), { ok: true, requestId, partNumber });
  for (const sender of [
    { ...fromApp, frameId: 1 },
    { ...fromApp, origin: "null" },
    { ...fromApp, url: "http://localhost:3001/" },
  ]) assert.equal(validateErrezetaLookupRequest(request, sender).ok, false);
  for (const input of [
    { ...request, partNumber: [query] },
    { ...request, partNumber: `${query}\n698369` },
    { ...request, partNumber: "a".repeat(65) },
    { ...request, url: product },
  ]) assert.equal(validateErrezetaLookupRequest(input, fromApp).ok, false);
});

test("Errezeta keeps confirmed pagination and addressable variants within the supplier origin", () => {
  const reference = "035061504/0";
  const next = errezetaSearchUrl(reference, 2);
  assert.equal(next, `${host}/ricerca?controller=search&s=035061504%2F0&page=2`);
  assert.equal(errezetaSearchPageNumber(next, reference), 2);
  assert.equal(errezetaSearchPageNumber(next, query), undefined);
  assert.equal(errezetaSearchPageNumber(`${next}&s=${reference}`, reference), undefined);
  assert.equal(errezetaSearchPageNumber(next.replace("page=2", "page=11"), reference), undefined);
  assert.equal(errezetaProductUrl(`${pack.url}&tracking=fixture#photos`), pack.url);
  assert.equal(errezetaProductUrl(`${product}#/42-variante`), undefined);
  assert.equal(errezetaProductUrl(`${product}?id_product_attribute=6&id_product_attribute=1`), undefined);
  assert.equal(errezetaProductUrl(`${host}/carrello.html`), undefined);
  assert.equal(errezetaProductUrl("https://example.test/fixture.html"), undefined);
  assert.equal(errezetaImageUrl("/1234-large_default/fixture.jpg?token=sample"), pack.imageUrl);
  assert.equal(errezetaImageUrl("/img/m/11.jpg"), undefined);
  assert.equal(errezetaImageUrl("/img/p/it-default-home_default.jpg"), undefined);
});

test("Errezeta validates bounded product replies and standalone price evidence", () => {
  const outcome = { status: "collected", products: [pack], candidateCount: 1, durationMs: 2000 } as const;
  const reply = errezetaLookupReply(requestId, "0.4.0", { ...outcome, products: [pack] });
  assert.deepEqual(validateErrezetaLookupReply(reply, requestId), outcome);
  assert.equal(validateErrezetaLookupReply(reply, "stale-request"), undefined);
  assert.equal(validateErrezetaLookupReply({ ...reply, protocolVersion: 2 }, requestId), undefined);
  assert.equal(validateErrezetaLookupReply({ ...reply, outcome: { ...outcome, status: "login_required" } }, requestId), undefined);
  assert.equal(validateErrezetaLookupReply({ ...reply, outcome: { ...outcome, candidateCount: 0 } }, requestId), undefined);
  assert.equal(validateErrezetaLookupReply({ ...reply, outcome: { ...outcome, products: Array(51).fill(pack) } }, requestId), undefined);
  for (const invalid of [
    { ...pack, url: `${pack.url}&secret=fixture` },
    { ...pack, imageUrl: "https://example.test/fixture.jpg" },
    { ...pack, customerPriceLabel: "2 pz. – 16,51 €" },
    { ...pack, account: "fixture-account" },
  ]) {
    assert.equal(validateErrezetaLookupReply({ ...reply, outcome: { ...outcome, products: [invalid] } }, requestId), undefined);
  }
  for (const label of ["16,51 €", "EUR 1.234,50", "0,00 €"]) assert.equal(isErrezetaPriceLabel(label), true);
  for (const label of ["1234,50 €", "da 16,51 €", "16,51", "1.234.567.890.123,45 €"]) {
    assert.equal(isErrezetaPriceLabel(label), false);
  }
});

test("Chrome and Playwright's shared Errezeta parser keep each offer, package size and price basis", () => {
  const single: ErrezetaChromeProduct = {
    ...pack,
    url: `${product}?id_product_attribute=1`,
    supplierArticleCode: "GG135061504/1",
    description: "CINGHIA TRAPEZOIDALE",
    compatibleCodesLabel: "35061504/1",
    listPriceLabel: "9,50 €",
    customerPriceLabel: "8,25 €",
  };
  const response = errezetaSearchResponse(query, {
    status: "collected", products: [pack, single], candidateCount: 2, durationMs: 4100,
  }, completedAt, completedAt);
  const [result] = response.results;
  assert.equal(result.status, "success");
  assert.deepEqual(result.run, { method: "chrome_extension", durationMs: 4100 });
  assert.deepEqual(result.offers, [pack, single].map(item => parseErrezetaProduct({ ...item, query, retrievedAt: completedAt })));
  const [packedOffer, singleOffer] = result.offers;
  assert.deepEqual(packedOffer.manufacturerReferences, [query, "0135061504/0"]);
  assert.equal(packedOffer.matchKind, "supplier_declared_compatibility");
  assert.equal(packedOffer.productBrand, "FIXTURE");
  assert.equal(packedOffer.listPrice?.minorUnits, 123450);
  assert.equal(packedOffer.customerPrice?.minorUnits, 1651);
  assert.equal(packedOffer.vatTreatment, "excluded");
  assert.equal(packedOffer.packQuantity, 6);
  assert.equal(packedOffer.priceBasis, "unknown");
  assert.equal(singleOffer.packQuantity, undefined);
  assert.equal(singleOffer.matchKind, "uncertain");
});

test("Errezeta keeps an authenticated list price when the customer price disappears and distinguishes login from zero results", () => {
  const products = [{ ...pack, customerPriceLabel: undefined }];
  const { results: [partial] } = errezetaSearchResponse(query, {
    status: "collected", products, candidateCount: 1, durationMs: 1900,
  }, completedAt, completedAt);
  assert.equal(partial.status, "partial");
  assert.equal(partial.offers[0].listPrice?.minorUnits, 123450);
  assert.equal(partial.offers[0].customerPrice, undefined);
  assert.deepEqual(partial.offers[0].incompleteFields, ["customerPrice"]);
  for (const status of ["login_required", "access_unverified", "no_matches"] as const) {
    const { results: [result] } = errezetaSearchResponse(query, {
      status, products: [], candidateCount: 0, durationMs: 500,
    }, completedAt, completedAt);
    assert.equal(result.status, status);
    assert.deepEqual(result.offers, []);
  }
});
