import {
  detectVatTreatment,
  determineMatchKind,
  normalizeWhitespace,
  parseItalianMoney,
} from "./normalization";
import { granitProductUrl, granitSearchUrl, granitStatusWithoutPrices } from "./granit-site";
import type { GranitProductSnapshot } from "../extension/granit-protocol";
import type { Offer } from "./types";

function packQuantity(snapshot: GranitProductSnapshot): number | undefined {
  const source = normalizeWhitespace(`${snapshot.packLabel ?? ""} ${snapshot.title}`);
  const declaredPack = source.match(/\bUP:\s*Conf\.\s*,?\s*Unità di vendita\s*:\s*(\d+)\b/i)?.[1];
  const match = source.match(/\b(?:(?:confezione|imballo|unit[aà](?: di imballaggio)?|pezzi)\s*(?::|da)?\s*(\d+)|(\d+)\s*pezzi)\b/i);
  const quantity = Number(declaredPack ?? match?.[1] ?? match?.[2]);
  return Number.isSafeInteger(quantity) && quantity > 1 ? quantity : undefined;
}

export function parseGranitProduct(
  query: string,
  snapshot: GranitProductSnapshot,
  retrievedAt: string,
): Offer | undefined {
  const supplierArticleCode = normalizeWhitespace(snapshot.supplierCode);
  const description = normalizeWhitespace(snapshot.title);
  if (!supplierArticleCode || !description) return undefined;

  const manufacturerReferences = [...new Set((snapshot.references ?? "")
    .split(/[,;]+/)
    .map(normalizeWhitespace)
    .filter(Boolean))];
  const listPrice = snapshot.listPriceLabel ? parseItalianMoney(snapshot.listPriceLabel) : undefined;
  const customerPrice = snapshot.customerPriceLabel ? parseItalianMoney(snapshot.customerPriceLabel) : undefined;
  const vatLabel = normalizeWhitespace(snapshot.vatLabel || "Non verificata");
  const quantity = packQuantity(snapshot);
  const availabilityText = snapshot.availabilityText && normalizeWhitespace(snapshot.availabilityText);
  const salesUnit = snapshot.packLabel && /Unità di vendita/i.test(snapshot.packLabel)
    ? normalizeWhitespace(snapshot.packLabel)
    : undefined;
  const incompleteFields: string[] = [];
  if (manufacturerReferences.length === 0) incompleteFields.push("manufacturerReferences");
  if (!customerPrice && !granitStatusWithoutPrices(availabilityText)) incompleteFields.push("customerPrice");
  if (!availabilityText) incompleteFields.push("availabilityText");

  return {
    supplier: "granit",
    supplierName: "Granit Parts",
    supplierArticleCode,
    manufacturerReferences,
    description,
    productBrand: snapshot.brand ? normalizeWhitespace(snapshot.brand) : undefined,
    classification: "unknown",
    classificationLabel: "Non dichiarata dal fornitore",
    matchKind: determineMatchKind(query, supplierArticleCode, manufacturerReferences),
    listPrice,
    customerPrice,
    vatTreatment: /\bIVA e trasporto esclusi\b/i.test(vatLabel) ? "excluded" : detectVatTreatment(vatLabel),
    vatLabel,
    packQuantity: quantity,
    priceBasis: "unknown",
    priceBasisLabel: salesUnit
      ? salesUnit + " · base prezzo non verificata"
      : quantity ? `Confezione da ${quantity} · base prezzo non verificata` : "Non verificata",
    availabilityText,
    imageUrl: snapshot.imageUrl,
    productUrl: granitProductUrl(snapshot.productUrl) ?? granitSearchUrl(query),
    retrievedAt,
    incompleteFields,
    rawLabels: {
      ...(snapshot.references ? { Riferimenti: normalizeWhitespace(snapshot.references) } : {}),
      ...(snapshot.brand ? { Marca: normalizeWhitespace(snapshot.brand) } : {}),
      ...(salesUnit ? { "Unità di vendita": salesUnit } : snapshot.packLabel ? { Confezione: normalizeWhitespace(snapshot.packLabel) } : {}),
    },
  };
}
