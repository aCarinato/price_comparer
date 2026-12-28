import assert from "node:assert/strict";
import test from "node:test";
import { parseTecnoGardenProduct } from "../lib/suppliers/tecnogarden-parser";

test("estrae una compatibilità senza trasformarla in prodotto identico", () => {
  const offer = parseTecnoGardenProduct({
    query: "698369",
    url: "https://www.tecnogarden.com/catalogo-articoli/prodotti/filtri-aria/filtro-bs-698369",
    title: "Filtro aria Sprint/Quattro",
    imageUrl: "https://www.tecnogarden.com/ProductsResources/2162/C310300_0_pr.jpeg",
    retrievedAt: "2026-10-28T12:00:00.000Z",
    text: `Filtro aria Sprint/Quattro
Codice Tecno Garden:
310300
Codici originali:
698369
Natura:
BRIGGS & STRATTON ADATTABILE
Prezzo di listino: € 18,00
Prezzo cliente: € 12,50
+ IVA
Disponibilità limitata
Codice a barre:
8055112353409`,
  });

  assert.ok(offer);
  assert.equal(offer.supplierArticleCode, "310300");
  assert.deepEqual(offer.manufacturerReferences, ["698369"]);
  assert.equal(offer.matchKind, "supplier_declared_compatibility");
  assert.equal(offer.classification, "aftermarket");
  assert.equal(offer.productBrand, undefined);
  assert.equal(offer.customerPrice?.minorUnits, 1250);
  assert.equal(offer.vatTreatment, "excluded");
  assert.equal(offer.availabilityText, "Disponibilità limitata");
  assert.equal(offer.imageUrl, "https://www.tecnogarden.com/ProductsResources/2162/C310300_0_pr.jpeg");
});

test("mantiene sconosciuta la base prezzo di una confezione", () => {
  const offer = parseTecnoGardenProduct({
    query: "698369",
    url: "https://www.tecnogarden.com/catalogo-articoli/prodotti/filtri-aria/confezione-6-filtri-698369",
    title: "Confezione 6 filtri 698369",
    retrievedAt: "2026-10-28T12:00:00.000Z",
    text: `Confezione 6 filtri 698369
Codice Tecno Garden: 4216
Codici originali: 698369
Natura: TECNO GARDEN ADATTABILE
Prezzo cliente: 30,00 €
+ IVA
Disponibile
Codice a barre: 123`,
  });

  assert.ok(offer);
  assert.equal(offer.packQuantity, 6);
  assert.equal(offer.priceBasis, "unknown");
  assert.match(offer.priceBasisLabel, /base prezzo non verificata/i);
});

test("preserva una corrispondenza incerta senza rimuovere prefissi o suffissi", () => {
  const offer = parseTecnoGardenProduct({
    query: "182004340/1",
    url: "https://www.tecnogarden.com/catalogo-articoli/prodotti/lame/lama-520-al-or-82004340",
    title: "Lunghezza 520 mm Twin Cut 102 oraria, Honda HF2213",
    retrievedAt: "2026-10-30T12:00:00.000Z",
    text: `Lunghezza 520 mm Twin Cut 102 oraria, Honda HF2213
Codice Tecno Garden:
400410
Codici originali:
82004340
Natura:
STIGA G.G.P.
Prezzo cliente: € 12,60
+ IVA
Disponibile
Codice a barre:`,
  });

  assert.ok(offer);
  assert.equal(offer.supplierArticleCode, "400410");
  assert.deepEqual(offer.manufacturerReferences, ["82004340"]);
  assert.equal(offer.matchKind, "uncertain");
});
