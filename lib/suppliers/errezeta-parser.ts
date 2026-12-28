import {
  detectVatTreatment,
  normalizeWhitespace,
  parseItalianMoney,
  splitReferences,
} from "./normalization";
import type { MatchKind, Offer } from "./types";

export interface ErrezetaProductSnapshot {
  query: string;
  url: string;
  supplierArticleCode: string;
  description: string;
  manufacturerLabel?: string;
  compatibleCodesLabel?: string;
  listPriceLabel?: string;
  customerPriceLabel?: string;
  vatLabel?: string;
  availabilityText?: string;
  imageUrl?: string;
  retrievedAt: string;
}

function determineMatch(snapshot: ErrezetaProductSnapshot, references: string[]): MatchKind {
  const query = snapshot.query.toLocaleUpperCase("it-IT");
  const exact = (value: string) => value.toLocaleUpperCase("it-IT") === query;
  if (exact(snapshot.supplierArticleCode)) return "exact_reference";
  if (references.some(exact)) return "supplier_declared_compatibility";
  if (snapshot.description.toLocaleUpperCase("it-IT").match(new RegExp(`(?:^|[^A-Z0-9])${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^A-Z0-9])`))) {
    return "supplier_declared_compatibility";
  }
  return "uncertain";
}

function cleanManufacturer(label?: string): string | undefined {
  if (!label) return undefined;
  const cleaned = normalizeWhitespace(label)
    .replace(/\s*-\s*L\d+\s*\([^)]*\)\s*$/i, "")
    .trim();
  return cleaned || undefined;
}

function extractPackQuantity(description: string): number | undefined {
  const match = normalizeWhitespace(description).match(/\bCONF(?:EZIONE)?\s+(?:DA\s+)?(\d+)\b/i);
  const quantity = match ? Number(match[1]) : undefined;
  return quantity && Number.isSafeInteger(quantity) && quantity > 1 ? quantity : undefined;
}

export function parseErrezetaProduct(snapshot: ErrezetaProductSnapshot): Offer | undefined {
  const supplierArticleCode = normalizeWhitespace(snapshot.supplierArticleCode);
  const description = normalizeWhitespace(snapshot.description);
  if (!supplierArticleCode || !description) return undefined;

  const references = snapshot.compatibleCodesLabel
    ? splitReferences(snapshot.compatibleCodesLabel)
    : [];
  const listPrice = snapshot.listPriceLabel
    ? parseItalianMoney(snapshot.listPriceLabel)
    : undefined;
  const customerPrice = snapshot.customerPriceLabel
    ? parseItalianMoney(snapshot.customerPriceLabel)
    : undefined;
  const vatLabel = normalizeWhitespace(snapshot.vatLabel || "Non verificata");
  const packQuantity = extractPackQuantity(description);
  const incompleteFields: string[] = [];
  if (!customerPrice) incompleteFields.push("customerPrice");
  if (!snapshot.availabilityText) incompleteFields.push("availabilityText");

  return {
    supplier: "errezeta",
    supplierName: "Errezeta Garden",
    supplierArticleCode,
    manufacturerReferences: references,
    description,
    productBrand: cleanManufacturer(snapshot.manufacturerLabel),
    classification: "unknown",
    classificationLabel: "Non dichiarata dal fornitore",
    matchKind: determineMatch(snapshot, references),
    listPrice,
    customerPrice,
    vatTreatment: detectVatTreatment(vatLabel),
    vatLabel,
    packQuantity,
    priceBasis: "unknown",
    priceBasisLabel: packQuantity
      ? `Confezione da ${packQuantity}; base prezzo non verificata`
      : "Non verificata",
    availabilityText: snapshot.availabilityText
      ? normalizeWhitespace(snapshot.availabilityText)
      : undefined,
    imageUrl: snapshot.imageUrl,
    productUrl: snapshot.url,
    retrievedAt: snapshot.retrievedAt,
    incompleteFields,
    rawLabels: {
      ...(snapshot.manufacturerLabel ? { Produttore: normalizeWhitespace(snapshot.manufacturerLabel) } : {}),
      ...(snapshot.compatibleCodesLabel
        ? { "Codici compatibili": normalizeWhitespace(snapshot.compatibleCodesLabel) }
        : {}),
      ...(snapshot.vatLabel ? { Tasse: vatLabel } : {}),
    },
  };
}
