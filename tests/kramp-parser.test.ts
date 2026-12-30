import assert from "node:assert/strict";
import test from "node:test";
import { resolveKrampNet } from "../lib/suppliers/kramp-commercial";
import { krampNetPrice, krampPriceLabel, parseKrampAttributes, parseKrampProduct } from "../lib/suppliers/kramp-parser";

test("Kramp keeps only the current net amount and recognises the promotion", () => {
  const promo = { customerPriceLabel: "3,45 €", promotion: true };
  assert.deepEqual(krampNetPrice({ text: "4,12 €\n3,45 €\nRisparmia 16 %", struck: "4,12 €" }), promo);
  assert.deepEqual(krampNetPrice({ text: "Netto 4,12 €3,45 €", struck: "4,12 €" }), promo);
  assert.deepEqual(krampNetPrice({ text: "Promo 3,45 € Netto" }), promo);
  assert.deepEqual(krampNetPrice({ text: "7,33 € Netto" }), { customerPriceLabel: "7,33 €" });
  for (const field of [
    { text: "4,12 €", struck: "4,12 €" },
    { text: "4,12 € 3,45 € Risparmia 16%" },
    { text: "Lordo 6,34 €" },
    { text: "4,12 € 3,45 € 2,12 €", struck: "4,12 €" },
    { text: "3,45 € 4,12 €", struck: "3,45 €" },
    { text: "3,45 €", struck: "4,12 €" },
    { text: "da 6 pz. 3,45 €" },
    { text: "Risparmia 16 %" },
  ]) assert.equal(krampNetPrice(field), undefined);
});

test("Kramp never reveals a detail price with an unconfirmed SKU or a usable listing price", async () => {
  const listing = {
    url: "https://www.kramp.com/shop-it/it/p/filtro-aria--698369",
    supplierArticleCode: "698369", description: "Filtro aria",
  };
  const unexpected = async () => assert.fail("Unexpected product price check");
  assert.equal(await resolveKrampNet(listing, undefined, unexpected), undefined);
  assert.equal(await resolveKrampNet(listing, "698369/1", unexpected), undefined);
  const price = { customerPriceLabel: "3,45 €", promotion: true as const };
  assert.deepEqual(await resolveKrampNet({ ...listing, ...price }, "698369", unexpected), price);
});

test("preserva prezzi Kramp e non deduce IVA o natura del prodotto", () => {
  const offer = parseKrampProduct({
    query: "698369",
    url: "https://www.kramp.com/shop-it/it/p/filtro-aria--698369",
    supplierArticleCode: "698369",
    description: "Filtro aria",
    brandLabel: "Briggs & Stratton",
    originalCodesLabel: "698369",
    unitLabel: "Ciascuno",
    packQuantityLabel: "1 pezzo",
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

test("Kramp mantiene i suffissi dei codici originali e alternativi e le unità della confezione", () => {
  const attributes = parseKrampAttributes([
    "Codice articolo\n0135061504/0", "Codici originali:\n135061504/0\n35061504/0LC",
    "Codice originale\n35061504-1", "Codici alternativi\n35061504LC, 0135061504/0", "Unità\nConfezione",
    "Quantità per confezione\n6 pezzi", "Quantità\n99",
  ]);
  const offer = parseKrampProduct({
    ...attributes,
    url: "https://www.kramp.com/shop-it/it/p/cinghia--1350615040",
    query: "35061504",
    supplierArticleCode: attributes.supplierArticleCode ?? "",
    description: "Cinghia",
    retrievedAt: "2026-12-28T15:00:00.000Z",
  });
  assert.ok(offer);
  assert.equal(offer.supplierArticleCode, "0135061504/0");
  assert.deepEqual(offer.manufacturerReferences, ["135061504/0", "35061504/0LC", "35061504-1", "35061504LC", "0135061504/0"]);
  assert.equal(offer.matchKind, "uncertain");
  assert.equal(offer.packQuantity, 6);
  assert.equal(offer.priceBasis, "unknown");
  assert.match(offer.priceBasisLabel, /unità fornitore: Confezione/);
});

test("Kramp accetta il prezzo lordo e netto isolato e scarta quantità e importi ambigui", () => {
  const base = {
    url: "https://www.kramp.com/shop-it/it/p/cinghia--1350615040",
    query: "35061504",
    supplierArticleCode: "1350615040",
    description: "Cinghia",
    grossPriceLabel: "1.234 € Lordo",
    retrievedAt: "2026-12-28T15:00:00.000Z",
  };
  const offer = parseKrampProduct({ ...base, customerPriceLabel: "Prezzo netto: EUR 999,50" });
  assert.equal(offer?.listPrice?.minorUnits, 123400);
  assert.equal(offer?.customerPrice?.minorUnits, 99950);
  assert.equal(offer?.listPrice?.displayed, "1.234 €");
  for (const invalid of ["Quantità 6", "6 pz. 18,10 €", "18,10 € 20,00 €", "Lordo: 20,00 €", "da 10,20 €"]) {
    assert.equal(krampPriceLabel(invalid, "netto"), undefined);
    assert.equal(parseKrampProduct({ ...base, customerPriceLabel: invalid })?.customerPrice, undefined);
  }
});

test("Kramp keeps a suggested alternative distinct from the original code", () => {
  const item = {
    query: "182004340/10", supplierArticleCode: "400410", description: "Lama",
    originalCodesLabel: "182004340/1", alternativeCodesLabel: "182004340/10",
    url: "https://www.kramp.com/shop-it/it/p/lama", retrievedAt: "2026-10-30T00:00:00.000Z",
  };
  assert.equal(parseKrampProduct(item)?.matchKind, "uncertain");
  assert.equal(parseKrampProduct(item)?.rawLabels["Codice alternativo"], "182004340/10");
  assert.equal(parseKrampProduct({ ...item, query: item.originalCodesLabel })?.matchKind, "supplier_declared_compatibility");
  assert.equal(parseKrampProduct({ ...item, query: "182004340" })?.matchKind, "uncertain");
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
