import {
  normalizeWhitespace,
  parseItalianMoney,
  splitReferences,
} from "./normalization";
import type { MatchKind, Offer } from "./types";

export interface KrampProductSnapshot {
  query: string;
  url: string;
  supplierArticleCode: string;
  description: string;
  brandLabel?: string;
  originalCodesLabel?: string;
  unitLabel?: string;
  packQuantityLabel?: string;
  grossPriceLabel?: string;
  customerPriceLabel?: string;
  availabilityText?: string;
  imageUrl?: string;
  retrievedAt: string;
}

function determineMatch(snapshot: KrampProductSnapshot, references: string[]): MatchKind {
  const expected = snapshot.query.toLocaleUpperCase("it-IT");
  const exact = (value: string) => value.toLocaleUpperCase("it-IT") === expected;
  if (exact(snapshot.supplierArticleCode)) return "exact_reference";
  if (references.some(exact)) return "supplier_declared_compatibility";
  return "uncertain";
}

function parsePackQuantity(label?: string): number | undefined {
  const match = normalizeWhitespace(label ?? "").match(/^(\d+)\s*(?:pz\.?|pezzi?)?$/i);
  if (!match) return undefined;
  const quantity = Number(match[1]);
  return Number.isSafeInteger(quantity) && quantity > 0 ? quantity : undefined;
}

export function parseKrampProduct(snapshot: KrampProductSnapshot): Offer | undefined {
  const supplierArticleCode = normalizeWhitespace(snapshot.supplierArticleCode);
  const description = normalizeWhitespace(snapshot.description);
  if (!supplierArticleCode || !description) return undefined;

  const manufacturerReferences = snapshot.originalCodesLabel
    ? splitReferences(snapshot.originalCodesLabel)
    : [];
  const packQuantity = parsePackQuantity(snapshot.packQuantityLabel);
  const unitLabel = snapshot.unitLabel ? normalizeWhitespace(snapshot.unitLabel) : undefined;
  const customerPrice = snapshot.customerPriceLabel
    ? parseItalianMoney(snapshot.customerPriceLabel)
    : undefined;
  const availabilityText = snapshot.availabilityText
    ? normalizeWhitespace(snapshot.availabilityText)
    : undefined;
  const incompleteFields: string[] = [];
  if (!customerPrice) incompleteFields.push("customerPrice");
  if (!availabilityText) incompleteFields.push("availabilityText");

  return {
    supplier: "kramp",
    supplierName: "Kramp",
    supplierArticleCode,
    manufacturerReferences,
    description,
    productBrand: snapshot.brandLabel
      ? normalizeWhitespace(snapshot.brandLabel)
      : undefined,
    classification: "unknown",
    classificationLabel: "Non dichiarata dal fornitore",
    matchKind: determineMatch(snapshot, manufacturerReferences),
    listPrice: snapshot.grossPriceLabel
      ? parseItalianMoney(snapshot.grossPriceLabel)
      : undefined,
    customerPrice,
    vatTreatment: "unknown",
    vatLabel: "Non verificata",
    packQuantity,
    priceBasis: "unknown",
    priceBasisLabel: packQuantity
      ? `Confezione da ${packQuantity}${unitLabel ? `; unità fornitore: ${unitLabel}` : ""}; base prezzo non verificata`
      : unitLabel
        ? `Unità fornitore: ${unitLabel}; base prezzo non verificata`
        : "Non verificata",
    availabilityText,
    imageUrl: snapshot.imageUrl,
    productUrl: snapshot.url,
    retrievedAt: snapshot.retrievedAt,
    incompleteFields,
    rawLabels: {
      ...(snapshot.grossPriceLabel
        ? { "Prezzo lordo mostrato": normalizeWhitespace(snapshot.grossPriceLabel) }
        : {}),
      ...(snapshot.customerPriceLabel
        ? { "Prezzo netto mostrato": normalizeWhitespace(snapshot.customerPriceLabel) }
        : {}),
      ...(snapshot.unitLabel ? { "Unità": unitLabel ?? "" } : {}),
      ...(snapshot.packQuantityLabel
        ? { "Quantità per confezione": normalizeWhitespace(snapshot.packQuantityLabel) }
        : {}),
    },
  };
}
