import type {
  MatchKind,
  Money,
  OfferClassification,
  VatTreatment,
} from "./types";

export function normalizeWhitespace(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").trim();
}

export function parseItalianMoney(displayed: string): Money | undefined {
  const normalized = normalizeWhitespace(displayed);
  const match = normalized.match(/(?:€\s*)?(-?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})|-?\d+(?:,\d{1,2})?)(?:\s*€)?/)?.[1];
  if (!match) return undefined;

  const numeric = match.replace(/\./g, "").replace(",", ".");
  const amount = Number(numeric);
  if (!Number.isFinite(amount)) return undefined;

  return {
    minorUnits: Math.round(amount * 100),
    currency: "EUR",
    displayed: normalized,
  };
}

export function splitReferences(value: string): string[] {
  return [...new Set(
    normalizeWhitespace(value)
      .split(/[\s,;]+/)
      .map((item) => item.trim())
      .filter(Boolean),
  )];
}

export function classifyNature(nature: string): OfferClassification {
  const normalized = nature.toLocaleUpperCase("it-IT");
  if (/\bORIGINAL[EI]\b/.test(normalized)) return "original";
  if (/\b(ADATTABILE|COMPATIBILE|ALTERNATIV[AO]|ARAMAX)\b/.test(normalized)) {
    return "aftermarket";
  }
  return "unknown";
}

export function inferProductBrand(
  nature: string,
  classification: OfferClassification,
): string | undefined {
  const cleaned = normalizeWhitespace(nature)
    .replace(/\b(ORIGINAL[EI]|ADATTABILE|COMPATIBILE|ALTERNATIV[AO])\b/gi, "")
    .trim();

  // "BRIGGS & STRATTON ADATTABILE" identifies the compatible machine brand,
  // not necessarily the maker of the physical product. A standalone Natura
  // such as ARAMAX is instead the supplier-declared product brand.
  if (!cleaned || (classification === "aftermarket" && /\bADATTABILE\b/i.test(nature))) {
    return undefined;
  }
  return cleaned;
}

export function determineMatchKind(
  query: string,
  supplierCode: string,
  manufacturerReferences: string[],
): MatchKind {
  const exact = (value: string) => value.toLocaleUpperCase("it-IT") === query.toLocaleUpperCase("it-IT");
  if (exact(supplierCode)) return "exact_reference";
  if (manufacturerReferences.some(exact)) return "supplier_declared_compatibility";
  return "uncertain";
}

export function detectVatTreatment(label: string): VatTreatment {
  const normalized = label.toLocaleUpperCase("it-IT");
  if (/IVA\s+INCLUSA|IVA\s+COMPRESA|TASSE?\s+INCLUSE?/.test(normalized)) return "included";
  if (/\+\s*IVA|IVA\s+ESCLUSA|TASSE?\s+ESCLUSE?/.test(normalized)) return "excluded";
  return "unknown";
}

export function extractVerifiedPackQuantity(description: string): number | undefined {
  const match = normalizeWhitespace(description).match(/\bconfezione\s+(?:da\s+)?(\d+)\b/i);
  if (!match) return undefined;
  const quantity = Number(match[1]);
  return Number.isSafeInteger(quantity) && quantity > 1 ? quantity : undefined;
}
