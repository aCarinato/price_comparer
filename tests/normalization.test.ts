import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyNature,
  determineMatchKind,
  extractVerifiedPackQuantity,
  inferProductBrand,
  parseItalianMoney,
  splitReferences,
} from "../lib/suppliers/normalization";

test("converte prezzi italiani in centesimi senza perdere il testo mostrato", () => {
  assert.deepEqual(parseItalianMoney("€ 1.234,50"), {
    minorUnits: 123450,
    currency: "EUR",
    displayed: "€ 1.234,50",
  });
  assert.equal(parseItalianMoney("prezzo non disponibile"), undefined);
});

test("preserva riferimenti con slash e suffissi", () => {
  assert.deepEqual(splitReferences("00123/A 35061504 5022931SM"), [
    "00123/A",
    "35061504",
    "5022931SM",
  ]);
});

test("distingue codice esatto, compatibilità dichiarata e corrispondenza incerta", () => {
  assert.equal(determineMatchKind("698369", "698369", []), "exact_reference");
  assert.equal(
    determineMatchKind("698369", "310300", ["698369"]),
    "supplier_declared_compatibility",
  );
  assert.equal(determineMatchKind("698369", "4216", []), "uncertain");
});

test("usa le indicazioni Natura esplicite senza confondere la marca macchina", () => {
  assert.equal(classifyNature("ARAMAX"), "aftermarket");
  assert.equal(classifyNature("BRIGGS & STRATTON ADATTABILE"), "aftermarket");
  assert.equal(classifyNature("STIGA ORIGINALE"), "original");
  assert.equal(inferProductBrand("ARAMAX", "aftermarket"), "ARAMAX");
  assert.equal(inferProductBrand("BRIGGS & STRATTON ADATTABILE", "aftermarket"), undefined);
});

test("riconosce la quantità della confezione senza dedurre la base prezzo", () => {
  assert.equal(extractVerifiedPackQuantity("Confezione 6 filtri 698369"), 6);
  assert.equal(extractVerifiedPackQuantity("Filtro aria 698369"), undefined);
});
