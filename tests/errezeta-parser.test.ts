import assert from "node:assert/strict";
import test from "node:test";
import { parseErrezetaProduct } from "../lib/suppliers/errezeta-parser";

test("preserva il codice Errezeta e verifica il trattamento fiscale mostrato", () => {
  const offer = parseErrezetaProduct({
    query: "35061504",
    url: "https://errezetagarden.com/ggp/example.html",
    supplierArticleCode: "GG135061504/0",
    description: "CINGHIA TRAPEZOIDALE A77 PET GATES S2009 610025",
    compatibleCodesLabel: "640077 680079",
    listPriceLabel: "23,59 €",
    customerPriceLabel: "16,51 €",
    vatLabel: "Tasse escluse",
    availabilityText: "DISPONIBILE",
    imageUrl: "https://errezetagarden.com/1234-large_default/example.jpg",
    retrievedAt: "2026-10-29T00:00:00.000Z",
  });

  assert.ok(offer);
  assert.equal(offer.supplierArticleCode, "GG135061504/0");
  assert.deepEqual(offer.manufacturerReferences, ["640077", "680079"]);
  assert.equal(offer.customerPrice?.minorUnits, 1651);
  assert.equal(offer.listPrice?.minorUnits, 2359);
  assert.equal(offer.vatTreatment, "excluded");
  assert.equal(offer.classification, "unknown");
  assert.equal(offer.matchKind, "uncertain");
  assert.equal(offer.imageUrl, "https://errezetagarden.com/1234-large_default/example.jpg");
});

test("riconosce la confezione senza dedurre la compatibilità dal solo titolo", () => {
  const offer = parseErrezetaProduct({
    query: "698369",
    url: "https://errezetagarden.com/briggs/example.html",
    supplierArticleCode: "BS004216",
    description: "CONF 6 FILTRI 698369 SPRINT NEW",
    manufacturerLabel: "BRIGGS & STRATTON - L1 (D01)",
    customerPriceLabel: "20,64 €",
    vatLabel: "Tasse escluse",
    availabilityText: "DISPONIBILE",
    retrievedAt: "2026-10-29T00:00:00.000Z",
  });

  assert.ok(offer);
  assert.equal(offer.packQuantity, 6);
  assert.equal(offer.priceBasis, "unknown");
  assert.equal(offer.productBrand, "BRIGGS & STRATTON");
  assert.equal(offer.matchKind, "uncertain");
});

test("Errezeta requires the complete reference, including its suffix, in a code field", () => {
  const item = {
    query: "182004340/10", supplierArticleCode: "400410", description: "Lama 182004340/10",
    url: "https://errezetagarden.com/lame/example.html", retrievedAt: "2026-10-29T00:00:00.000Z",
  };
  assert.equal(parseErrezetaProduct({ ...item, compatibleCodesLabel: "182004340/1" })?.matchKind, "uncertain");
  assert.equal(parseErrezetaProduct({ ...item, compatibleCodesLabel: item.query })?.matchKind, "supplier_declared_compatibility");
  assert.equal(parseErrezetaProduct({ ...item, supplierArticleCode: item.query })?.matchKind, "exact_reference");
});
