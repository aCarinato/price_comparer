import assert from "node:assert/strict";
import test from "node:test";
import { parseKrampProduct } from "../lib/suppliers/kramp-parser";

test("preserva prezzi Kramp e non deduce IVA o natura del prodotto", () => {
  const offer = parseKrampProduct({
    query: "698369",
    url: "https://www.kramp.com/shop-it/it/p/filtro-aria--698369",
    supplierArticleCode: "698369",
    description: "Filtro aria",
    brandLabel: "Briggs & Stratton",
    originalCodesLabel: "698369",
    unitLabel: "Ciascuno",
    packQuantityLabel: "1 pz.",
    grossPriceLabel: "6,34 €",
    customerPriceLabel: "3,45 €",
    availabilityText: "Disponibile a magazzino",
    retrievedAt: "2026-10-30T00:00:00.000Z",
  });

  assert.ok(offer);
  assert.equal(offer.supplierArticleCode, "698369");
  assert.equal(offer.listPrice?.minorUnits, 634);
  assert.equal(offer.customerPrice?.minorUnits, 345);
  assert.equal(offer.vatTreatment, "unknown");
  assert.equal(offer.classification, "unknown");
  assert.equal(offer.matchKind, "exact_reference");
  assert.equal(offer.packQuantity, 1);
  assert.equal(offer.priceBasis, "unknown");
});

test("riconosce compatibilità e confezione senza inventare il prezzo unitario", () => {
  const offer = parseKrampProduct({
    query: "698369",
    url: "https://www.kramp.com/shop-it/it/p/filtro-aria-6-x-698369--4216WM",
    supplierArticleCode: "4216WM",
    description: "Filtro aria 6 x 698369",
    originalCodesLabel: "4216 698369",
    unitLabel: "Ciascuno",
    packQuantityLabel: "6 pz.",
    customerPriceLabel: "18,10 €",
    availabilityText: "Disponibile a magazzino",
    retrievedAt: "2026-10-30T00:00:00.000Z",
  });

  assert.ok(offer);
  assert.deepEqual(offer.manufacturerReferences, ["4216", "698369"]);
  assert.equal(offer.matchKind, "supplier_declared_compatibility");
  assert.equal(offer.packQuantity, 6);
  assert.equal(offer.priceBasis, "unknown");
  assert.match(offer.priceBasisLabel, /base prezzo non verificata/i);
});
