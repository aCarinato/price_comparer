import { isValidPartNumber } from "../search-input";
import {
  GRANIT_HOST_MATCH,
  GRANIT_MAX_PRODUCTS,
  granitImageUrl,
  granitProductUrl,
} from "../suppliers/granit-site";
import { EXTENSION_PROTOCOL_VERSION } from "./config";
import {
  hasExactKeys,
  isExtensionVersion,
  isRecord,
  serializedByteLength,
  validateExternalEnvelope,
  type ExternalMessageSender,
} from "./protocol";

export const GRANIT_LOOKUP = "LOOKUP_GRANIT";
export { GRANIT_HOST_MATCH };
export const GRANIT_EXTENSION_PERMISSIONS = ["scripting"] as const;
export const GRANIT_EXTENSION_TIMEOUT_MS = 60_000;
export const GRANIT_PERMISSION_TIMEOUT_MS = 30_000;
export const GRANIT_REPLY_TIMEOUT_MS = GRANIT_EXTENSION_TIMEOUT_MS + GRANIT_PERMISSION_TIMEOUT_MS + 5_000;
const MAX_REPLY_BYTES = 192 * 1024;
const REQUEST_KEYS = ["partNumber", "protocolVersion", "requestId", "type"] as const;
const REPLY_KEYS = ["extensionVersion", "ok", "outcome", "protocolVersion", "requestId", "type"] as const;
const OUTCOME_KEYS = ["candidateCount", "durationMs", "products", "status"] as const;

const LOOKUP_STATUSES = [
  "collected", "no_matches", "permission_denied", "login_required", "access_unverified",
  "access_restricted", "busy", "tab_closed", "tab_released", "timeout",
  "search_control_missing", "search_unrecognized", "navigation_error",
] as const;

export type GranitLookupStatus = typeof LOOKUP_STATUSES[number];

const TAB_RELEASE_REASONS = ["activated", "unexpected_destination", "url_unavailable"] as const;
export type GranitTabReleaseReason = typeof TAB_RELEASE_REASONS[number];

export interface GranitProductSnapshot {
  productUrl?: string;
  title: string;
  supplierCode: string;
  references?: string;
  brand?: string;
  listPriceLabel?: string;
  customerPriceLabel?: string;
  availabilityText?: string;
  vatLabel?: string;
  packLabel?: string;
  imageUrl?: string;
}

export interface GranitLookupOutcome {
  status: GranitLookupStatus;
  products: GranitProductSnapshot[];
  candidateCount: number;
  durationMs: number;
  alternativeQuery?: string;
  tabReleaseReason?: GranitTabReleaseReason;
}

export function granitLookupRequest(partNumber: string, requestId: string, foreground = false) {
  return {
    protocolVersion: EXTENSION_PROTOCOL_VERSION,
    type: GRANIT_LOOKUP,
    requestId,
    partNumber,
    ...(foreground && { foreground: true as const }),
  };
}

export function validateGranitLookupRequest(input: unknown, sender: ExternalMessageSender) {
  const validation = validateExternalEnvelope(input, sender);
  if (!validation.ok) return validation;
  const { origin, message, requestId } = validation;
  if (sender.frameId !== 0 || sender.origin !== origin) {
    return {
      ok: false as const,
      requestId,
      code: "INVALID_ORIGIN" as const,
      message: "Lookup requires an authorized top-level app page.",
    };
  }
  const foreground = Object.hasOwn(message, "foreground");
  const keys = foreground ? ["foreground", ...REQUEST_KEYS] : REQUEST_KEYS;
  if (!hasExactKeys(message, keys) || message.type !== GRANIT_LOOKUP ||
      (foreground && message.foreground !== true) ||
      !isValidPartNumber(message.partNumber)) {
    return {
      ok: false as const,
      requestId,
      code: "MALFORMED_MESSAGE" as const,
      message: "Invalid Granit lookup request.",
    };
  }
  return {
    ok: true as const,
    requestId,
    partNumber: message.partNumber,
    ...(foreground && { foreground: true as const }),
  };
}

export function granitLookupReply(requestId: string, extensionVersion: string, outcome: GranitLookupOutcome) {
  return {
    ok: true,
    type: "GRANIT_RESULT",
    protocolVersion: EXTENSION_PROTOCOL_VERSION,
    extensionVersion,
    requestId,
    outcome,
  } as const;
}

const LABEL_LENGTHS: Record<Exclude<keyof GranitProductSnapshot, "productUrl" | "imageUrl">, number> = {
  title: 400,
  supplierCode: 80,
  references: 512,
  brand: 160,
  listPriceLabel: 80,
  customerPriceLabel: 80,
  availabilityText: 240,
  vatLabel: 64,
  packLabel: 160,
};

function isLabel(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength &&
    value.trim() === value && !/[\r\n\u0000-\u001f]/u.test(value);
}

export function isGranitPriceLabel(value: unknown): value is string {
  return isLabel(value, LABEL_LENGTHS.customerPriceLabel) &&
    /^(?:€\s*)?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?\s*(?:€|EUR)(?:\s*(?:\+\s*IVA|IVA (?:inclusa|compresa|esclusa)))?$/i.test(value);
}

export function isGranitProductSnapshot(value: unknown): value is GranitProductSnapshot {
  if (!isRecord(value) || !isLabel(value.title, LABEL_LENGTHS.title) ||
      !isLabel(value.supplierCode, LABEL_LENGTHS.supplierCode)) {
    return false;
  }
  return Object.entries(value).every(([key, item]) => {
    if (key === "productUrl") return typeof item === "string" && granitProductUrl(item) === item;
    if (key === "imageUrl") return typeof item === "string" && granitImageUrl(item) === item;
    if (key === "listPriceLabel" || key === "customerPriceLabel") return isGranitPriceLabel(item);
    if (!Object.hasOwn(LABEL_LENGTHS, key)) return false;
    return isLabel(item, LABEL_LENGTHS[key as keyof typeof LABEL_LENGTHS]);
  });
}

export function validateGranitLookupReply(
  value: unknown,
  expectedRequestId: string,
): GranitLookupOutcome | undefined {
  const length = serializedByteLength(value);
  if (length === undefined || length > MAX_REPLY_BYTES || !isRecord(value) ||
      !hasExactKeys(value, REPLY_KEYS) || value.protocolVersion !== EXTENSION_PROTOCOL_VERSION ||
      value.ok !== true || value.type !== "GRANIT_RESULT" || value.requestId !== expectedRequestId ||
      !isExtensionVersion(value.extensionVersion)) return undefined;

  const outcome = value.outcome;
  if (!isRecord(outcome)) return undefined;
  const hasAlternativeQuery = Object.hasOwn(outcome, "alternativeQuery");
  const hasReleaseReason = Object.hasOwn(outcome, "tabReleaseReason");
  const keys = [
    ...(hasAlternativeQuery ? ["alternativeQuery"] : []),
    ...OUTCOME_KEYS,
    ...(hasReleaseReason ? ["tabReleaseReason"] : []),
  ];
  const alternativeQuery = hasAlternativeQuery && isValidPartNumber(outcome.alternativeQuery) ? outcome.alternativeQuery : undefined;
  const tabReleaseReason = hasReleaseReason && TAB_RELEASE_REASONS.find(reason => reason === outcome.tabReleaseReason);
  if (!hasExactKeys(outcome, keys) ||
      !LOOKUP_STATUSES.some(status => status === outcome.status) ||
      (hasAlternativeQuery && (outcome.status !== "collected" || !alternativeQuery)) ||
      (hasReleaseReason && (outcome.status !== "tab_released" || !tabReleaseReason)) ||
      !Array.isArray(outcome.products) || outcome.products.length > GRANIT_MAX_PRODUCTS ||
      !outcome.products.every(isGranitProductSnapshot) ||
      typeof outcome.candidateCount !== "number" || !Number.isInteger(outcome.candidateCount) ||
      outcome.candidateCount < outcome.products.length || outcome.candidateCount > GRANIT_MAX_PRODUCTS + 1 ||
      typeof outcome.durationMs !== "number" || !Number.isSafeInteger(outcome.durationMs) ||
      outcome.durationMs < 0 ||
      (outcome.status !== "collected" && outcome.products.length > 0)) return undefined;

  return {
    status: outcome.status as GranitLookupStatus,
    products: outcome.products,
    candidateCount: outcome.candidateCount,
    durationMs: outcome.durationMs,
    ...(alternativeQuery && { alternativeQuery }),
    ...(tabReleaseReason && { tabReleaseReason }),
  };
}
