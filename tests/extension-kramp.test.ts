import assert from "node:assert/strict";
import test from "node:test";
import {
  krampLookupReply, krampLookupRequest, validateKrampLookupReply, validateKrampLookupRequest, type KrampChromeProduct,
} from "../lib/extension/kramp-protocol";
import { krampSearchResponse } from "../lib/extension/kramp-result";
import { parseKrampProduct } from "../lib/suppliers/kramp-parser";
import { krampImageUrl, krampProductUrl, krampSearchUrl } from "../lib/suppliers/kramp-site";

const origin = "http://127.0.0.1:3000";
const fromApp = { url: `${origin}/`, origin, frameId: 0 };
const requestId = "kramp-fixture-1";
const now = "2026-12-28T15:00:00.000Z";
const query = "35061504";
const fixture = {
  url: "https://www.kramp.com/shop-it/it/p/cinghia--1350615040",
  supplierArticleCode: "135061504/0",
  description: "Cinghia",
  brandLabel: "Fixture",
  originalCodesLabel: "135061504/0; 35061504/0LC",
  alternativeCodesLabel: "35061504-1",
  unitLabel: "Ciascuno",
  packQuantityLabel: "6 pz.",
  grossPriceLabel: "30,25 €",
  customerPriceLabel: "23,45 €",
  availabilityText: "Disponibile a magazzino",
  imageUrl: "https://images.kramp.com/fixtures/belt.jpg",
} satisfies KrampChromeProduct;

test("Kramp accepts one intact reference only from the authorized top-level app", () => {
  const partNumber = "0182004340/1+A";
  const request = krampLookupRequest(partNumber, requestId);
  assert.deepEqual(validateKrampLookupRequest(request, fromApp), { ok: true, requestId, partNumber });
  assert.equal(krampSearchUrl(partNumber), "https://www.kramp.com/shop-it/it/search/0182004340%2F1%2BA");
  for (const sender of [
    { ...fromApp, frameId: 2 }, { ...fromApp, origin: "null" }, { ...fromApp, url: "http://localhost:3001/" },
  ]) assert.equal(validateKrampLookupRequest(request, sender).ok, false);
  for (const input of [
    { ...request, partNumber: "." }, { ...request, partNumber: ".." },
    { ...request, partNumber: [query] }, { ...request, partNumber: "698369\n35061504" }, { ...request, url: fixture.url },
  ]) assert.equal(validateKrampLookupRequest(input, fromApp).ok, false);
});

test("Kramp requires canonical catalogue and image URLs and bounded price-labelled replies", () => {
  assert.equal(krampProductUrl(`${fixture.url}/?opaque=example#virtual`), fixture.url);
  assert.equal(krampProductUrl("/shop-it/it/cart"), undefined);
  assert.equal(krampProductUrl("https://login.kramp.com/shop-it/it/p/test"), undefined);
  assert.equal(krampProductUrl("/shop-it/it/p/example%2F..%2Faccount"), undefined);
  assert.equal(krampImageUrl(`${fixture.imageUrl}?opaque=example`), fixture.imageUrl);
  assert.equal(krampImageUrl("https://images.kramp.com:8443/belt.jpg"), undefined);

  const outcome = { status: "collected" as const, candidateCount: 1, durationMs: 1200, products: [fixture] };
  const reply = krampLookupReply(requestId, "0.5.0", outcome);
  assert.deepEqual(validateKrampLookupReply(reply, requestId), outcome);
  const promo = { ...outcome, products: [{ ...fixture, promotion: true as const }] };
  assert.deepEqual(validateKrampLookupReply({ ...reply, outcome: promo }, requestId), promo);
  assert.equal(krampSearchResponse(query, promo, now, now).results[0].offers[0].promotion, true);
  assert.equal(validateKrampLookupReply(reply, "old-request"), undefined);
  assert.equal(validateKrampLookupReply({ ...reply, protocolVersion: 2 }, requestId), undefined);
  assert.equal(validateKrampLookupReply({ ...reply, outcome: { ...outcome, status: "access_restricted" } }, requestId), undefined);
  assert.equal(validateKrampLookupReply({ ...reply, outcome: { ...outcome, products: Array(51).fill(fixture) } }, requestId), undefined);
  for (const product of [
    { ...fixture, promotion: "true" }, { ...fixture, promotion: false },
    { url: fixture.url, supplierArticleCode: "1", description: "Test", promotion: true },
    { ...fixture, url: `${fixture.url}?opaque=example` }, { ...fixture, imageUrl: "https://another.test/image.jpg" },
    { ...fixture, customerPriceLabel: "Quantità 6" }, { ...fixture, customerPriceLabel: "Lordo 23,45 €" },
    { ...fixture, description: "a".repeat(401) }, { ...fixture, session: "example" },
  ]) assert.equal(validateKrampLookupReply({ ...reply, outcome: { ...outcome, products: [product] } }, requestId), undefined);
});

test("Kramp Chrome uses the shared parser and preserves partial results and terminal access states", () => {
  const snapshot = { ...fixture, customerPriceLabel: undefined };
  const { results: [partial] } = krampSearchResponse(query, {
    status: "collected", candidateCount: 1, durationMs: 1400, products: [snapshot],
  }, now, now);
  assert.equal(partial.status, "partial");
  assert.deepEqual(partial.run, { method: "chrome_extension", durationMs: 1400 });
  assert.deepEqual(partial.offers[0], parseKrampProduct({ ...snapshot, query, retrievedAt: now }));
  assert.equal(partial.offers[0].listPrice?.minorUnits, 3025);
  assert.equal(partial.offers[0].customerPrice, undefined);
  assert.equal(partial.offers[0].matchKind, "uncertain");
  assert.equal(partial.offers[0].priceBasis, "unknown");
  for (const [status, expected] of [
    ["login_required", "login_required"], ["access_restricted", "access_blocked"], ["no_matches", "no_matches"],
  ] as const) {
    const { results: [result] } = krampSearchResponse(query, { status, products: [], candidateCount: 0, durationMs: 300 }, now, now);
    assert.equal(result.status, expected);
    assert.deepEqual(result.offers, []);
  }
});
