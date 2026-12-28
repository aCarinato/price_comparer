import {
  classifyNature,
  detectVatTreatment,
  determineMatchKind,
  extractVerifiedPackQuantity,
  inferProductBrand,
  normalizeWhitespace,
  parseItalianMoney,
  splitReferences,
} from "./normalization";
import type { Offer } from "./types";

interface ParseProductInput {
  query: string;
  url: string;
  text: string;
  title?: string;
  imageUrl?: string;
  retrievedAt: string;
  commercial?: {
    listPriceLabel?: string;
    customerPriceLabel?: string;
    availabilityText?: string;
    vatLabel?: string;
  };
}

function captureLabel(text: string, label: string, nextLabels: string[]): string | undefined {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const boundary = nextLabels.map((item) => item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const pattern = new RegExp(`${escaped}\\s*:?\\s*([\\s\\S]*?)(?=\\n\\s*(?:${boundary})\\s*:|$)`, "i");
  const match = text.match(pattern);
  return match ? normalizeWhitespace(match[1]?.split("\n")[0] ?? "") : undefined;
}

function captureLine(text: string, patterns: RegExp[]): string | undefined {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return normalizeWhitespace(match[1] ?? match[0]);
  }
  return undefined;
}

export function parseTecnoGardenProduct(input: ParseProductInput): Offer | undefined {
  const text = input.text.replace(/\r/g, "");
  const supplierCode = captureLabel(text, "Codice Tecno Garden", ["Codici originali", "Natura", "Codice a barre"]);
  if (!supplierCode) return undefined;

  const referencesLabel = captureLabel(text, "Codici originali", ["Natura", "Codice a barre", "Ulteriori informazioni"]);
  const nature = captureLabel(text, "Natura", ["Codice a barre", "Ulteriori informazioni"]) ?? "";
  const description = normalizeWhitespace(
    input.title?.replace(/\s+-\s+[^-]+\s+-\s+TECNO GARDEN$/i, "") ||
      text.slice(0, text.indexOf("Codice Tecno Garden")),
  );
  const classification = classifyNature(`${nature} ${description}`);
  const manufacturerReferences = referencesLabel ? splitReferences(referencesLabel) : [];
  // The Chrome connector collects each visible commercial field separately.
  const commercial = input.commercial;
  const listPriceLabel = commercial ? commercial.listPriceLabel : captureLine(text, [
    /(?:Prezzo\s+(?:di\s+)?listino)\s*:?\s*([^\n]+)/i,
  ]);
  const customerPriceLabel = commercial ? commercial.customerPriceLabel : captureLine(text, [
    /(?:Il\s+tuo\s+prezzo|Prezzo\s+cliente|Prezzo\s+netto|Prezzo\s+riservato)\s*:?\s*([^\n]+)/i,
  ]);
  const listPrice = listPriceLabel ? parseItalianMoney(listPriceLabel) : undefined;
  const customerPrice = customerPriceLabel ? parseItalianMoney(customerPriceLabel) : undefined;
  const availability = commercial ? commercial.availabilityText : captureLine(text, [
    /((?:Disponibilit[aà]|Disponibile|Non disponibile|Esaurito)[^\n]*)/i,
  ]);
  const vatLabel = (commercial ? commercial.vatLabel : captureLine(text, [
    /(\+\s*IVA|IVA\s+(?:inclusa|compresa|esclusa))/i,
  ])) ?? "Non verificata";
  const packQuantity = extractVerifiedPackQuantity(description);
  const incompleteFields = [];
  if (!referencesLabel) incompleteFields.push("manufacturerReferences");
  if (!customerPrice) incompleteFields.push("customerPrice");
  if (!availability) incompleteFields.push("availabilityText");

  return {
    supplier: "tecnogarden",
    supplierName: "Tecno Garden",
    supplierArticleCode: supplierCode,
    manufacturerReferences,
    description,
    productBrand: inferProductBrand(nature, classification),
    classification,
    classificationLabel: nature || "Non determinata",
    matchKind: determineMatchKind(input.query, supplierCode, manufacturerReferences),
    listPrice,
    customerPrice,
    vatTreatment: detectVatTreatment(vatLabel),
    vatLabel,
    packQuantity,
    priceBasis: "unknown",
    priceBasisLabel: packQuantity
      ? `Confezione da ${packQuantity}; base prezzo non verificata`
      : "Non verificata",
    availabilityText: availability,
    imageUrl: input.imageUrl,
    productUrl: input.url,
    retrievedAt: input.retrievedAt,
    incompleteFields,
    rawLabels: {
      ...(nature ? { Natura: nature } : {}),
      ...(referencesLabel ? { "Codici originali": referencesLabel } : {}),
    },
  };
}
