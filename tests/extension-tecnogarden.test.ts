import assert from "node:assert/strict";
import test from "node:test";
import {
  isTecnoGardenPriceLabel,
  tecnoGardenLookupReply,
  tecnoGardenLookupRequest,
  validateTecnoGardenLookupReply,
  validateTecnoGardenLookupRequest,
  type TecnoGardenProductSnapshot,
} from "../lib/extension/tecnogarden-protocol";
import { tecnoGardenSearchResponse } from "../lib/extension/tecnogarden-result";
import { tecnoGardenProductUrl, tecnoGardenImageUrl } from "../lib/suppliers/tecnogarden-site";

const requestId = "fixture-single-1";
const fromApp = { url: "http://127.0.0.1:3000/", origin: "http://127.0.0.1:3000", frameId: 0 };
const productUrl = "https://www.tecnogarden.com/catalogo-articoli/prodotti/fixture/pack";
const fixture = {
  productUrl,
  title: "Confezione da 6 filtri",
  supplierCode: "TK-01",
  references: "00698369",
  nature: "BRIGGS & STRATTON ADATTABILE",
  listPriceLabel: "18,00 €",
  customerPriceLabel: "€ 12,50 + IVA",
  availabilityText: "Disponibilità limitata",
  vatLabel: "+ IVA",
} satisfies TecnoGardenProductSnapshot;

test("the Chrome lookup accepts one reference from the authorized top-level app page", () => {
  const request = tecnoGardenLookupRequest("00698369/1", requestId);
  assert.deepEqual(validateTecnoGardenLookupRequest(request, fromApp), {
    ok: true, requestId, partNumber: "00698369/1",
  });
  for (const sender of [
    { ...fromApp, frameId: 4 },
    { ...fromApp, origin: "null" },
    { ...fromApp, url: "http://127.0.0.1:3001/" },
  ]) {
    assert.equal(validateTecnoGardenLookupRequest(request, sender).ok, false);
  }
  for (const invalid of [
    { ...request, partNumber: ["123", "456"] },
    { ...request, partNumber: "123\n456" },
    { ...request, partNumber: "x".repeat(65) },
    { ...request, protocolVersion: 999 },
    { ...request, url: productUrl },
  ]) assert.equal(validateTecnoGardenLookupRequest(invalid, fromApp).ok, false);
});

test("catalogue URLs are scoped and omit query and fragment data", () => {
  assert.equal(tecnoGardenProductUrl(productUrl + "?example=opaque#detail"), productUrl);
  assert.equal(tecnoGardenProductUrl(productUrl.replace("www.tecnogarden.com", "other.invalid")), undefined);
  assert.equal(tecnoGardenProductUrl(productUrl + "/%2fprofile"), undefined);
  assert.equal(tecnoGardenProductUrl("https://www.tecnogarden.com/carrello"), undefined);
  assert.equal(tecnoGardenProductUrl("blob:" + productUrl), undefined);
  assert.equal(tecnoGardenImageUrl("https://www.tecnogarden.com/ProductsResources/sample.png"), "https://www.tecnogarden.com/ProductsResources/sample.png");
  assert.equal(tecnoGardenImageUrl(productUrl), undefined);
});

test("only correlated Tecno Garden replies with bounded, validated fields can be displayed", () => {
  const outcome = { status: "collected", products: [fixture], candidateCount: 1, durationMs: 1200 } as const;
  const reply = tecnoGardenLookupReply(requestId, "0.2.0", { ...outcome, products: [fixture] });
  assert.deepEqual(validateTecnoGardenLookupReply(reply, requestId), outcome);
  assert.equal(validateTecnoGardenLookupReply(reply, "previous-request"), undefined);
  const withOffer = (offer: unknown) => ({ ...reply, outcome: { ...outcome, products: [offer] } });
  assert.equal(validateTecnoGardenLookupReply(withOffer({ ...fixture, productUrl: "https://other.invalid/" }), requestId), undefined);
  assert.equal(validateTecnoGardenLookupReply(withOffer({ ...fixture, imageUrl: "https://other.invalid/1.png" }), requestId), undefined);
  assert.equal(validateTecnoGardenLookupReply(withOffer({ ...fixture, customerPriceLabel: "Quantità 6" }), requestId), undefined);
  assert.equal(validateTecnoGardenLookupReply(withOffer({ ...fixture, references: "x".repeat(513) }), requestId), undefined);
  assert.equal(validateTecnoGardenLookupReply(withOffer({ ...fixture, extraRawPage: "ignored" }), requestId), undefined);
});

test("tab release replies accept only a bounded reason and still accept the original reply shape", () => {
  const released = { status: "tab_released", products: [], candidateCount: 0, durationMs: 3700 } as const;
  const original = tecnoGardenLookupReply(requestId, "0.2.0", { ...released, products: [] });
  assert.deepEqual(validateTecnoGardenLookupReply(original, requestId), released);
  const reply = (reason: unknown, status = "tab_released") => ({
    ...original, extensionVersion: "0.2.1", outcome: { ...released, status, tabReleaseReason: reason },
  });
  const validated = validateTecnoGardenLookupReply(reply("activated"), requestId);
  assert.equal(validated?.tabReleaseReason, "activated");
  const now = "2026-12-28T15:00:00.000Z";
  assert.ok(validated);
  const [result] = tecnoGardenSearchResponse("698369", validated, now, now).results;
  assert.equal(result.status, "navigation_error");
  assert.match(result.message ?? "", /primo piano/);
  assert.equal(validateTecnoGardenLookupReply(reply(productUrl), requestId), undefined);
  assert.equal(validateTecnoGardenLookupReply(reply("url_unavailable", "login_required"), requestId), undefined);
});

test("login diagnostics identify the signal, never treating a control or 401 as proof of expiry or zero matches", () => {
  const outcome = { status: "login_required" as const, candidateCount: 0, products: [], durationMs: 2000 };
  const base = tecnoGardenLookupReply(requestId, "0.8.1", outcome);
  const now = "2026-12-29T11:00:00.000Z";
  for (const loginSignal of ["login_link", "login_form", "http_401", undefined]) {
    const reply = loginSignal ? { ...base, outcome: { ...outcome, loginSignal } } : base;
    const validated = validateTecnoGardenLookupReply(reply, requestId);
    assert.ok(validated);
    const [result] = tecnoGardenSearchResponse("698369", validated, now, now).results;
    assert.equal(result.status, "login_required");
    assert.equal(result.diagnostics?.[0].code, "extension_" + (loginSignal ?? "login_required"));
    assert.equal(result.diagnostics?.[0].observedCount, undefined);
  }
  for (const patch of [{ loginSignal: "secret" }, { loginSignal: null }, { status: "no_matches", loginSignal: "http_401" },
    { loginSignal: "login_link", tabReleaseReason: "activated" }]) {
    assert.equal(validateTecnoGardenLookupReply({ ...base, outcome: { ...outcome, ...patch } }, requestId), undefined);
  }
});

test("the shared parser preserves net price, references, packaging and stock", () => {
  const now = "2026-12-28T15:00:00.000Z";
  const [result] = tecnoGardenSearchResponse("00698369", {
    status: "collected", products: [fixture], candidateCount: 1, durationMs: 1200,
  }, now, now).results;
  const [offer] = result.offers;
  assert.equal(result.run?.method, "chrome_extension");
  assert.equal(result.status, "success");
  assert.deepEqual(offer.manufacturerReferences, ["00698369"]);
  assert.equal(offer.customerPrice?.minorUnits, 1250);
  assert.equal(offer.listPrice?.minorUnits, 1800);
  assert.equal(offer.packQuantity, 6);
  assert.equal(offer.priceBasis, "unknown");
  assert.equal(offer.availabilityText, "Disponibilità limitata");

  const withoutNet: TecnoGardenProductSnapshot = { ...fixture };
  delete withoutNet.customerPriceLabel;
  const [partial] = tecnoGardenSearchResponse("00698369", {
    status: "collected", products: [withoutNet], candidateCount: 1, durationMs: 1200,
  }, now, now).results;
  assert.equal(partial.status, "partial");
  assert.equal(partial.offers[0].customerPrice, undefined);
  assert.equal(partial.offers[0].listPrice?.minorUnits, 1800);
  assert.equal(isTecnoGardenPriceLabel("quantità 6"), false);
  assert.equal(isTecnoGardenPriceLabel("1234,56 €"), false);
  assert.equal(isTecnoGardenPriceLabel("1.234,56 EUR IVA inclusa"), true);
});

test("Tecno Garden suggestions keep their own references and never imply fit from a pack title or a similar code", () => {
  const now = "2026-12-30T12:17:56.383Z";
  function suggestion(query: string, product: TecnoGardenProductSnapshot) {
    const [result] = tecnoGardenSearchResponse(query, {
      status: "collected", candidateCount: 1, durationMs: 1200, products: [product],
    }, now, now).results;
    assert.equal(result.status, "partial");
    const [offer] = result.offers;
    assert.equal(offer.matchKind, "uncertain");
    assert.deepEqual(offer.manufacturerReferences, [product.references]);
    return offer;
  }
  const pack = suggestion("698369", {
    ...fixture, supplierCode: "4216", references: "4216", title: "Confezione 6 filtri 698369",
    nature: "BRIGGS & STRATTON", listPriceLabel: "€ 31,75", customerPriceLabel: "€ 20,64",
  });
  assert.equal(pack.packQuantity, 6);
  assert.equal(pack.priceBasis, "unknown");
  assert.equal(pack.customerPrice?.minorUnits, 2064);
  const blade = suggestion("182004340/1", {
    ...fixture, supplierCode: "400410", references: "82004340", title: "Lunghezza 520 mm Twin Cut 102 oraria",
  });
  assert.equal(blade.supplierArticleCode, "400410");
});
