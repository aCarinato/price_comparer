import { isValidPartNumber } from "../search-input";
import { krampPriceLabel, type KrampProductSnapshot } from "../suppliers/kramp-parser";
import { KRAMP_MAX_PRODUCTS, krampImageUrl, krampProductUrl } from "../suppliers/kramp-site";
import { EXTENSION_PROTOCOL_VERSION } from "./config";
import {
  hasExactKeys, isExtensionVersion, isRecord, serializedByteLength, validateExternalEnvelope, type ExternalMessageSender,
} from "./protocol";

export const KRAMP_LOOKUP = "LOOKUP_KRAMP";
export const KRAMP_EXTENSION_TIMEOUT_MS = 60_000;
export const KRAMP_PERMISSION_TIMEOUT_MS = 30_000;
export const KRAMP_REPLY_TIMEOUT_MS = KRAMP_EXTENSION_TIMEOUT_MS + KRAMP_PERMISSION_TIMEOUT_MS + 5_000;

export type KrampChromeProduct = Omit<KrampProductSnapshot, "query" | "retrievedAt">;

const MAX_REPLY_BYTES = 384 * 1024;
const REQUEST_KEYS = ["partNumber", "protocolVersion", "requestId", "type"] as const;
const REPLY_KEYS = ["extensionVersion", "ok", "outcome", "protocolVersion", "requestId", "type"] as const;
const OUTCOME_KEYS = ["candidateCount", "durationMs", "products", "status"] as const;
const PARTIAL_OUTCOME_KEYS = ["candidateCount", "durationMs", "incomplete", "products", "status"] as const;
const LOOKUP_STATUSES = [
  "collected", "no_matches", "permission_denied", "login_required", "access_unverified", "access_restricted",
  "busy", "tab_closed", "tab_released", "timeout", "search_unrecognized", "navigation_error",
] as const;

export type KrampLookupStatus = typeof LOOKUP_STATUSES[number];

export interface KrampLookupOutcome {
  status: KrampLookupStatus;
  products: KrampChromeProduct[];
  candidateCount: number;
  durationMs: number;
  incomplete?: true;
}

export function isKrampPartNumber(value: unknown): value is string {
  return isValidPartNumber(value) && value !== "." && value !== "..";
}

export function krampLookupRequest(partNumber: string, requestId: string) {
  return { protocolVersion: EXTENSION_PROTOCOL_VERSION, type: KRAMP_LOOKUP, requestId, partNumber };
}

export function validateKrampLookupRequest(input: unknown, sender: ExternalMessageSender) {
  const validation = validateExternalEnvelope(input, sender);
  if (!validation.ok) return validation;
  const { origin, message, requestId } = validation;
  if (sender.frameId !== 0 || sender.origin !== origin) {
    return { ok: false as const, requestId, code: "INVALID_ORIGIN" as const, message: "Lookup requires an authorized top-level app page." };
  }
  if (!hasExactKeys(message, REQUEST_KEYS) || message.type !== KRAMP_LOOKUP ||
      !isKrampPartNumber(message.partNumber)) {
    return { ok: false as const, requestId, code: "MALFORMED_MESSAGE" as const, message: "Invalid Kramp lookup request." };
  }
  return { ok: true as const, requestId, partNumber: message.partNumber };
}

export function krampLookupReply(requestId: string, extensionVersion: string, outcome: KrampLookupOutcome) {
  return { ok: true, type: "KRAMP_RESULT", protocolVersion: EXTENSION_PROTOCOL_VERSION, extensionVersion, requestId, outcome } as const;
}

const LABEL_LENGTHS = {
  supplierArticleCode: 80,
  description: 400,
  brandLabel: 120,
  originalCodesLabel: 256,
  alternativeCodesLabel: 256,
  unitLabel: 80,
  packQuantityLabel: 80,
  availabilityText: 240,
} satisfies Record<Exclude<keyof KrampChromeProduct, "url" | "imageUrl" | "grossPriceLabel" | "customerPriceLabel" | "promotion">, number>;

function isLabel(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength &&
    value.trim() === value && !/[\u0000-\u001f]/u.test(value);
}

export function isKrampChromeProduct(value: unknown): value is KrampChromeProduct {
  if (!isRecord(value) || typeof value.url !== "string" || krampProductUrl(value.url) !== value.url ||
      !isLabel(value.supplierArticleCode, LABEL_LENGTHS.supplierArticleCode) ||
      !isLabel(value.description, LABEL_LENGTHS.description)) return false;
  return Object.entries(value).every(([key, item]) => {
    if (key === "url") return true;
    if (key === "promotion") return item === true && Object.hasOwn(value, "customerPriceLabel");
    if (key === "imageUrl") return typeof item === "string" && krampImageUrl(item) === item;
    if (key === "grossPriceLabel" || key === "customerPriceLabel") {
      const field = key === "grossPriceLabel" ? "lordo" : "netto";
      return typeof item === "string" && krampPriceLabel(item, field) === item;
    }
    return Object.hasOwn(LABEL_LENGTHS, key) && isLabel(item, LABEL_LENGTHS[key as keyof typeof LABEL_LENGTHS]);
  });
}

export function validateKrampLookupReply(value: unknown, expectedRequestId: string): KrampLookupOutcome | undefined {
  const length = serializedByteLength(value);
  if (length === undefined || length > MAX_REPLY_BYTES || !isRecord(value) || !hasExactKeys(value, REPLY_KEYS) ||
      value.protocolVersion !== EXTENSION_PROTOCOL_VERSION || value.type !== "KRAMP_RESULT" || value.ok !== true ||
      value.requestId !== expectedRequestId || !isExtensionVersion(value.extensionVersion)) return undefined;

  const outcome = value.outcome;
  if (!isRecord(outcome)) return undefined;
  const incomplete = Object.hasOwn(outcome, "incomplete");
  const status = LOOKUP_STATUSES.find(entry => entry === outcome.status);
  if (!hasExactKeys(outcome, incomplete ? PARTIAL_OUTCOME_KEYS : OUTCOME_KEYS) || !status ||
      (incomplete && (outcome.incomplete !== true || status !== "collected")) ||
      !Array.isArray(outcome.products) || outcome.products.length > KRAMP_MAX_PRODUCTS ||
      !outcome.products.every(isKrampChromeProduct) || (status !== "collected" && outcome.products.length > 0) ||
      typeof outcome.candidateCount !== "number" || !Number.isInteger(outcome.candidateCount) ||
      outcome.candidateCount < outcome.products.length || outcome.candidateCount > KRAMP_MAX_PRODUCTS ||
      (status === "no_matches" && outcome.candidateCount !== 0) ||
      typeof outcome.durationMs !== "number" || !Number.isSafeInteger(outcome.durationMs) || outcome.durationMs < 0) return undefined;

  return {
    status,
    products: outcome.products,
    candidateCount: outcome.candidateCount,
    durationMs: outcome.durationMs,
    ...(incomplete && { incomplete: true }),
  };
}
