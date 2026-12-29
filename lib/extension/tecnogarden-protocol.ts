import { isValidPartNumber } from "../search-input";
import {
  TECNO_GARDEN_BASE_URL,
  TECNO_GARDEN_MAX_PRODUCTS,
  tecnoGardenImageUrl,
  tecnoGardenProductUrl,
} from "../suppliers/tecnogarden-site";
import { EXTENSION_PROTOCOL_VERSION } from "./config";
import {
  hasExactKeys,
  isExtensionVersion,
  isRecord,
  serializedByteLength,
  validateExternalEnvelope,
  type ExternalMessageSender,
} from "./protocol";

export const TECNO_GARDEN_LOOKUP = "LOOKUP_TECNOGARDEN";
export const TECNO_GARDEN_HOST_MATCH = `${TECNO_GARDEN_BASE_URL}/*`;
export const TECNO_GARDEN_EXTENSION_PERMISSIONS = ["scripting", "webRequest"] as const;
export const TECNO_GARDEN_EXTENSION_TIMEOUT_MS = 60_000;
export const TECNO_GARDEN_PERMISSION_TIMEOUT_MS = 30_000;
export const TECNO_GARDEN_REPLY_TIMEOUT_MS = TECNO_GARDEN_EXTENSION_TIMEOUT_MS + TECNO_GARDEN_PERMISSION_TIMEOUT_MS + 5_000;
const MAX_REPLY_BYTES = 192 * 1024;
const REQUEST_KEYS = ["partNumber", "protocolVersion", "requestId", "type"] as const;
const REPLY_KEYS = ["extensionVersion", "ok", "outcome", "protocolVersion", "requestId", "type"] as const;
const OUTCOME_KEYS = ["candidateCount", "durationMs", "products", "status"] as const;

const LOOKUP_STATUSES = [
  "collected", "no_matches", "permission_denied", "login_required", "access_blocked",
  "busy", "tab_closed", "tab_released", "timeout", "search_unrecognized", "navigation_error",
] as const;

export type TecnoGardenLookupStatus = typeof LOOKUP_STATUSES[number];

const TAB_RELEASE_REASONS = ["activated", "unexpected_destination", "url_unavailable"] as const;
export type TecnoGardenTabReleaseReason = typeof TAB_RELEASE_REASONS[number];
const LOGIN_SIGNALS = ["login_form", "login_link", "http_401"] as const;
export type TecnoGardenLoginSignal = typeof LOGIN_SIGNALS[number];

export interface TecnoGardenProductSnapshot {
  productUrl: string;
  title: string;
  supplierCode: string;
  references?: string;
  nature?: string;
  listPriceLabel?: string;
  customerPriceLabel?: string;
  availabilityText?: string;
  vatLabel?: string;
  imageUrl?: string;
}

export interface TecnoGardenLookupOutcome {
  status: TecnoGardenLookupStatus;
  products: TecnoGardenProductSnapshot[];
  candidateCount: number;
  durationMs: number;
  tabReleaseReason?: TecnoGardenTabReleaseReason;
  loginSignal?: TecnoGardenLoginSignal;
}

export function tecnoGardenLookupRequest(partNumber: string, requestId: string) {
  return {
    protocolVersion: EXTENSION_PROTOCOL_VERSION,
    type: TECNO_GARDEN_LOOKUP,
    requestId,
    partNumber,
  };
}

export function validateTecnoGardenLookupRequest(input: unknown, sender: ExternalMessageSender) {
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
  if (!hasExactKeys(message, REQUEST_KEYS) || message.type !== TECNO_GARDEN_LOOKUP ||
      !isValidPartNumber(message.partNumber)) {
    return {
      ok: false as const,
      requestId,
      code: "MALFORMED_MESSAGE" as const,
      message: "Invalid Tecno Garden lookup request.",
    };
  }
  return { ok: true as const, requestId, partNumber: message.partNumber };
}

export function tecnoGardenLookupReply(requestId: string, extensionVersion: string, outcome: TecnoGardenLookupOutcome) {
  return {
    ok: true,
    type: "TECNOGARDEN_RESULT",
    protocolVersion: EXTENSION_PROTOCOL_VERSION,
    extensionVersion,
    requestId,
    outcome,
  } as const;
}

const LABEL_LENGTHS: Record<Exclude<keyof TecnoGardenProductSnapshot, "productUrl" | "imageUrl">, number> = {
  title: 400,
  supplierCode: 80,
  references: 512,
  nature: 160,
  listPriceLabel: 80,
  customerPriceLabel: 80,
  availabilityText: 240,
  vatLabel: 32,
};

function isLabel(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength &&
    value.trim() === value && !/[\r\n\u0000-\u001f]/u.test(value);
}

export function isTecnoGardenPriceLabel(value: unknown): value is string {
  return isLabel(value, LABEL_LENGTHS.customerPriceLabel) &&
    /^(?:€\s*)?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?(?:\s*(?:€|EUR))?(?:\s*(?:\+\s*IVA|IVA (?:inclusa|compresa|esclusa)))?$/i.test(value);
}

export function isTecnoGardenProductSnapshot(value: unknown): value is TecnoGardenProductSnapshot {
  if (!isRecord(value) || !isLabel(value.title, LABEL_LENGTHS.title) ||
      !isLabel(value.supplierCode, LABEL_LENGTHS.supplierCode) ||
      typeof value.productUrl !== "string" || tecnoGardenProductUrl(value.productUrl) !== value.productUrl) {
    return false;
  }
  return Object.entries(value).every(([key, item]) => {
    if (key === "productUrl") return true;
    if (key === "imageUrl") return typeof item === "string" && tecnoGardenImageUrl(item) === item;
    if (key === "listPriceLabel" || key === "customerPriceLabel") return isTecnoGardenPriceLabel(item);
    if (!Object.hasOwn(LABEL_LENGTHS, key)) return false;
    return isLabel(item, LABEL_LENGTHS[key as keyof typeof LABEL_LENGTHS]);
  });
}

export function validateTecnoGardenLookupReply(
  value: unknown,
  expectedRequestId: string,
): TecnoGardenLookupOutcome | undefined {
  const length = serializedByteLength(value);
  if (length === undefined || length > MAX_REPLY_BYTES || !isRecord(value) ||
      !hasExactKeys(value, REPLY_KEYS) || value.protocolVersion !== EXTENSION_PROTOCOL_VERSION ||
      value.ok !== true || value.type !== "TECNOGARDEN_RESULT" || value.requestId !== expectedRequestId ||
      !isExtensionVersion(value.extensionVersion)) return undefined;

  const outcome = value.outcome;
  if (!isRecord(outcome)) return undefined;
  const hasReleaseReason = Object.hasOwn(outcome, "tabReleaseReason");
  const hasLoginSignal = Object.hasOwn(outcome, "loginSignal");
  const keys: string[] = [...OUTCOME_KEYS];
  if (hasReleaseReason) keys.push("tabReleaseReason");
  if (hasLoginSignal) keys.push("loginSignal");
  const loginSignal = hasLoginSignal && LOGIN_SIGNALS.find(signal => signal === outcome.loginSignal);
  const tabReleaseReason = hasReleaseReason && TAB_RELEASE_REASONS.find(reason => reason === outcome.tabReleaseReason);
  if (!hasExactKeys(outcome, keys.sort()) ||
      !LOOKUP_STATUSES.some(status => status === outcome.status) ||
      (hasReleaseReason && (outcome.status !== "tab_released" || !tabReleaseReason)) ||
      (hasLoginSignal && (outcome.status !== "login_required" || !loginSignal)) ||
      !Array.isArray(outcome.products) || outcome.products.length > TECNO_GARDEN_MAX_PRODUCTS ||
      !outcome.products.every(isTecnoGardenProductSnapshot) ||
      typeof outcome.candidateCount !== "number" || !Number.isInteger(outcome.candidateCount) ||
      outcome.candidateCount < outcome.products.length || outcome.candidateCount > TECNO_GARDEN_MAX_PRODUCTS + 1 ||
      typeof outcome.durationMs !== "number" || !Number.isSafeInteger(outcome.durationMs) ||
      outcome.durationMs < 0 ||
      (outcome.status !== "collected" && outcome.products.length > 0)) return undefined;

  return {
    status: outcome.status as TecnoGardenLookupStatus,
    products: outcome.products,
    candidateCount: outcome.candidateCount,
    durationMs: outcome.durationMs,
    ...(tabReleaseReason && { tabReleaseReason }),
    ...(loginSignal && { loginSignal }),
  };
}
