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
  alternativeCodesLabel?: string;
  unitLabel?: string;
  packQuantityLabel?: string;
  grossPriceLabel?: string;
  customerPriceLabel?: string;
  promotion?: true;
  availabilityText?: string;
  imageUrl?: string;
  retrievedAt: string;
}

const AMOUNT = String.raw`(?:\d{1,3}(?:\.\d{3}){1,3}|\d{1,12})(?:,\d{1,2})?`;
const PRICE = new RegExp(
  String.raw`^(?:(?:prezzo\s+)?(lordo|netto)\s*:?\s*)?((?:€|EUR)\s*${AMOUNT}|${AMOUNT}\s*(?:€|EUR))(?:\s+(lordo|netto))?$`,
  "iu",
);

export function krampPriceLabel(value: unknown, label: "lordo" | "netto"): string | undefined {
  if (typeof value !== "string" || value.length > 64) return undefined;
  const match = PRICE.exec(value.replace(/\s+/gu, " ").trim());
  if (!match || (match[1] && match[1].toLowerCase() !== label) || (match[3] && match[3].toLowerCase() !== label)) {
    return undefined;
  }
  return match[2];
}

function parseKrampMoney(value: unknown, label: "lordo" | "netto") {
  const displayed = krampPriceLabel(value, label);
  if (!displayed) return undefined;
  const amount = displayed.replace(/€|EUR/iu, "").replace(/\./g, "");
  const money = parseItalianMoney(amount);
  return money && { ...money, displayed };
}

/** Rendered text from one Netto control. A struck amount is never a candidate. */
export interface KrampNetField {
  text: string;
  struck?: string;
}

export function krampNetPrice(field?: KrampNetField): Pick<KrampProductSnapshot, "customerPriceLabel" | "promotion"> | undefined {
  if (!field || field.text.length > 180) return;
  let text = field.text.replace(/\s+/gu, " ").trim();
  let previous: number | undefined;
  if (field.struck !== undefined) {
    previous = parseKrampMoney(field.struck, "netto")?.minorUnits;
    if (previous === undefined || !text.includes(field.struck)) return;
    text = text.replace(field.struck, " ").trim();
  }
  // Only strip the storefront's known promotional captions. Keep quantity
  // tiers, extra amounts and gross labels in the text so validation rejects them.
  const price = text.replace(/^Promo\s*/iu, "").replace(/\s*Risparmia\s*[1-9]\d?(?:,\d+)?\s*%$/iu, "").trim();
  const current = parseKrampMoney(price, "netto");
  if (current?.minorUnits === undefined || (previous !== undefined && current.minorUnits >= previous)) return;
  return {
    customerPriceLabel: current.displayed,
    ...(previous !== undefined || text !== price ? { promotion: true } : {}),
  };
}

export function parseKrampAttributes(rowTexts: string[]) {
  const attributes = new Map<string, string>();
  const originals: string[] = [];
  const alternatives: string[] = [];
  for (const row of rowTexts) {
    const [label, ...lines] = row.split("\n").map(line => normalizeWhitespace(line)).filter(Boolean);
    if (!label || lines.length === 0) continue;
    const key = label.replace(/:$/, "").trim().toLowerCase();
    const value = lines.join(" ");
    if (/^codic[ei] original[ei]$/.test(key)) originals.push(value);
    else if (/^codic[ei] alternativ[oi]$/.test(key)) alternatives.push(value);
    else attributes.set(key, value);
  }
  return {
    supplierArticleCode: attributes.get("codice articolo"),
    brandLabel: attributes.get("marchio"),
    originalCodesLabel: originals.join(" ") || undefined,
    alternativeCodesLabel: alternatives.join(" ") || undefined,
    unitLabel: attributes.get("unità"),
    packQuantityLabel: attributes.get("quantità per confezione"),
  };
}

function determineMatch(snapshot: KrampProductSnapshot, references: string[]): MatchKind {
  const expected = snapshot.query.toLocaleUpperCase("it-IT");
  const exact = (value: string) => value.toLocaleUpperCase("it-IT") === expected;
  if (exact(snapshot.supplierArticleCode)) return "exact_reference";
  if (references.some(exact)) return "supplier_declared_compatibility";
  return "uncertain";
}

function parsePackQuantity(label?: string): number | undefined {
  const match = normalizeWhitespace(label ?? "").match(/^(\d+)\s*(?:pz\.?|pezz[oi])?$/i);
  if (!match) return undefined;
  const quantity = Number(match[1]);
  return Number.isSafeInteger(quantity) && quantity > 0 ? quantity : undefined;
}

export function parseKrampProduct(snapshot: KrampProductSnapshot): Offer | undefined {
  const supplierArticleCode = normalizeWhitespace(snapshot.supplierArticleCode);
  const description = normalizeWhitespace(snapshot.description);
  if (!supplierArticleCode || !description) return undefined;

  const manufacturerReferences = splitReferences([snapshot.originalCodesLabel, snapshot.alternativeCodesLabel].filter(Boolean).join(" "));
  const packQuantity = parsePackQuantity(snapshot.packQuantityLabel);
  const unitLabel = snapshot.unitLabel ? normalizeWhitespace(snapshot.unitLabel) : undefined;
  const listPrice = parseKrampMoney(snapshot.grossPriceLabel, "lordo");
  const customerPrice = parseKrampMoney(snapshot.customerPriceLabel, "netto");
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
    listPrice,
    customerPrice,
    ...(customerPrice && snapshot.promotion === true ? { promotion: true } : {}),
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
      ...(listPrice ? { "Prezzo lordo mostrato": listPrice.displayed } : {}),
      ...(customerPrice ? { "Prezzo netto mostrato": customerPrice.displayed } : {}),
      ...(snapshot.originalCodesLabel ? { "Codice originale": normalizeWhitespace(snapshot.originalCodesLabel) } : {}),
      ...(snapshot.alternativeCodesLabel ? { "Codice alternativo": normalizeWhitespace(snapshot.alternativeCodesLabel) } : {}),
      ...(snapshot.unitLabel ? { "Unità": unitLabel ?? "" } : {}),
      ...(snapshot.packQuantityLabel
        ? { "Quantità per confezione": normalizeWhitespace(snapshot.packQuantityLabel) }
        : {}),
    },
  };
}
