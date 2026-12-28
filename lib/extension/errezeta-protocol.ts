import { isValidPartNumber } from "../search-input";
import type { ErrezetaProductSnapshot } from "../suppliers/errezeta-parser";
import { ERREZETA_MAX_PRODUCTS, errezetaImageUrl, errezetaProductUrl } from "../suppliers/errezeta-site";
import { EXTENSION_PROTOCOL_VERSION } from "./config";
import {
  hasExactKeys,
  isExtensionVersion,
  isRecord,
  serializedByteLength,
  validateExternalEnvelope,
  type ExternalMessageSender,
} from "./protocol";

export const ERREZETA_LOOKUP = "LOOKUP_ERREZETA";
export const ERREZETA_EXTENSION_TIMEOUT_MS = 60_000;
export const ERREZETA_PERMISSION_TIMEOUT_MS = 30_000;
export const ERREZETA_REPLY_TIMEOUT_MS = ERREZETA_EXTENSION_TIMEOUT_MS + ERREZETA_PERMISSION_TIMEOUT_MS + 5_000;

export type ErrezetaChromeProduct = Omit<ErrezetaProductSnapshot, "query" | "retrievedAt">;

const MAX_REPLY_BYTES = 384 * 1024;
const REQUEST_KEYS = ["partNumber", "protocolVersion", "requestId", "type"] as const;
const REPLY_KEYS = ["extensionVersion", "ok", "outcome", "protocolVersion", "requestId", "type"] as const;
const LOOKUP_STATUSES = [
  "collected", "no_matches", "permission_denied", "login_required", "access_unverified", "access_restricted",
  "busy", "tab_closed", "tab_released", "timeout", "search_unrecognized", "navigation_error",
] as const;

export type ErrezetaLookupStatus = typeof LOOKUP_STATUSES[number];

export interface ErrezetaLookupOutcome {
  status: ErrezetaLookupStatus;
  products: ErrezetaChromeProduct[];
  candidateCount: number;
  durationMs: number;
  incomplete?: true;
}

export function errezetaLookupRequest(partNumber: string, requestId: string) {
  return { protocolVersion: EXTENSION_PROTOCOL_VERSION, type: ERREZETA_LOOKUP, requestId, partNumber };
}

export function validateErrezetaLookupRequest(input: unknown, sender: ExternalMessageSender) {
  const validation = validateExternalEnvelope(input, sender);
  if (!validation.ok) return validation;
  const { origin, message, requestId } = validation;
  if (sender.frameId !== 0 || sender.origin !== origin) {
    return { ok: false as const, requestId, code: "INVALID_ORIGIN" as const, message: "Lookup requires an authorized top-level app page." };
  }
  if (!hasExactKeys(message, REQUEST_KEYS) || message.type !== ERREZETA_LOOKUP || !isValidPartNumber(message.partNumber)) {
    return { ok: false as const, requestId, code: "MALFORMED_MESSAGE" as const, message: "Invalid Errezeta lookup request." };
  }
  return { ok: true as const, requestId, partNumber: message.partNumber };
}

export function errezetaLookupReply(requestId: string, extensionVersion: string, outcome: ErrezetaLookupOutcome) {
  return {
    ok: true,
    type: "ERREZETA_RESULT",
    protocolVersion: EXTENSION_PROTOCOL_VERSION,
    extensionVersion,
    requestId,
    outcome,
  } as const;
}

const LABEL_LENGTHS: Record<Exclude<keyof ErrezetaChromeProduct, "url" | "imageUrl">, number> = {
  supplierArticleCode: 80,
  description: 400,
  manufacturerLabel: 160,
  compatibleCodesLabel: 512,
  listPriceLabel: 64,
  customerPriceLabel: 64,
  vatLabel: 64,
  availabilityText: 240,
};

function isLabel(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength &&
    value.trim() === value && !/[\u0000-\u001f]/u.test(value);
}

const amount = String.raw`\d{1,3}(?:\.\d{3}){0,3}(?:,\d{1,2})?`;
const price = new RegExp(String.raw`^(?:(?:€|EUR)\s*${amount}|${amount}\s*(?:€|EUR))$`, "iu");

export function isErrezetaPriceLabel(value: unknown): value is string {
  return isLabel(value, LABEL_LENGTHS.customerPriceLabel) && price.test(value);
}

export function isErrezetaChromeProduct(value: unknown): value is ErrezetaChromeProduct {
  if (!isRecord(value) || typeof value.url !== "string" || errezetaProductUrl(value.url) !== value.url ||
      !isLabel(value.supplierArticleCode, LABEL_LENGTHS.supplierArticleCode) ||
      !isLabel(value.description, LABEL_LENGTHS.description)) return false;
  return Object.entries(value).every(([key, item]) => {
    if (key === "url") return true;
    if (key === "imageUrl") return typeof item === "string" && errezetaImageUrl(item) === item;
    if (key === "listPriceLabel" || key === "customerPriceLabel") return isErrezetaPriceLabel(item);
    return Object.hasOwn(LABEL_LENGTHS, key) && isLabel(item, LABEL_LENGTHS[key as keyof typeof LABEL_LENGTHS]);
  });
}

export function validateErrezetaLookupReply(value: unknown, expectedRequestId: string): ErrezetaLookupOutcome | undefined {
  const length = serializedByteLength(value);
  if (length === undefined || length > MAX_REPLY_BYTES || !isRecord(value) || !hasExactKeys(value, REPLY_KEYS) ||
      value.protocolVersion !== EXTENSION_PROTOCOL_VERSION || value.type !== "ERREZETA_RESULT" || value.ok !== true ||
      value.requestId !== expectedRequestId || !isExtensionVersion(value.extensionVersion)) return undefined;

  const outcome = value.outcome;
  if (!isRecord(outcome)) return undefined;
  const incomplete = Object.hasOwn(outcome, "incomplete");
  const keys = incomplete
    ? ["candidateCount", "durationMs", "incomplete", "products", "status"]
    : ["candidateCount", "durationMs", "products", "status"];
  const status = LOOKUP_STATUSES.find(value => value === outcome.status);
  if (!hasExactKeys(outcome, keys) || !status || (incomplete && (outcome.incomplete !== true || status !== "collected")) ||
      !Array.isArray(outcome.products) || outcome.products.length > ERREZETA_MAX_PRODUCTS ||
      !outcome.products.every(isErrezetaChromeProduct) || (status !== "collected" && outcome.products.length > 0) ||
      typeof outcome.candidateCount !== "number" || !Number.isInteger(outcome.candidateCount) ||
      outcome.candidateCount < outcome.products.length || outcome.candidateCount > ERREZETA_MAX_PRODUCTS ||
      typeof outcome.durationMs !== "number" || !Number.isSafeInteger(outcome.durationMs) || outcome.durationMs < 0) return undefined;

  return {
    status,
    products: outcome.products,
    candidateCount: outcome.candidateCount,
    durationMs: outcome.durationMs,
    ...(incomplete && { incomplete: true }),
  };
}
