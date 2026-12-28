import { supportsMethod } from "../providers/capabilities";
import { isValidPartNumber } from "../search-input";
import type { ResultSupplierId } from "../suppliers/types";
import { EXTENSION_MAX_MESSAGE_BYTES, EXTENSION_PROTOCOL_VERSION } from "./config";
import { isKrampPartNumber } from "./kramp-protocol";
import {
  hasExactKeys, isRecord, serializedByteLength, validateExternalEnvelope, type ExternalMessageSender,
} from "./protocol";

export type AccessOperation =
  | { type: "CHECK_SUPPLIER_PERMISSION" | "ENABLE_SUPPLIER"; supplier: ResultSupplierId }
  | { type: "AUTHORIZE_COMPARISON"; partNumber: string; suppliers: ResultSupplierId[] };

export function accessRequest(operation: AccessOperation, requestId: string) {
  return { ...operation, protocolVersion: EXTENSION_PROTOCOL_VERSION, requestId };
}

export function comparisonLookupId(requestId: string, supplier: ResultSupplierId) {
  return `${requestId}:${supplier}`;
}

export function validateAccessRequest(input: unknown, sender: ExternalMessageSender) {
  const validation = validateExternalEnvelope(input, sender);
  if (!validation.ok) return validation;
  const { message, requestId, origin } = validation;
  if (sender.frameId !== 0 || sender.origin !== origin) {
    return { ok: false as const, requestId, code: "INVALID_ORIGIN" as const, message: "Expected top-level app page." };
  }
  const { type, supplier, suppliers, partNumber } = message;
  if ((type === "CHECK_SUPPLIER_PERMISSION" || type === "ENABLE_SUPPLIER") &&
      hasExactKeys(message, ["protocolVersion", "requestId", "supplier", "type"]) &&
      supportsMethod(supplier, "chrome_extension")) {
    return { ok: true as const, request: accessRequest({ type, supplier }, requestId) };
  }
  if (type === "AUTHORIZE_COMPARISON" &&
      hasExactKeys(message, ["partNumber", "protocolVersion", "requestId", "suppliers", "type"]) &&
      requestId.length <= 48 && isValidPartNumber(partNumber) &&
      Array.isArray(suppliers) && suppliers.length >= 2 && suppliers.length <= 4 &&
      new Set(suppliers).size === suppliers.length && suppliers.every(id => supportsMethod(id, "chrome_extension")) &&
      (!suppliers.includes("kramp") || isKrampPartNumber(partNumber))) {
    return { ok: true as const, request: accessRequest({ type, suppliers, partNumber }, requestId) };
  }
  return { ok: false as const, requestId, code: "MALFORMED_MESSAGE" as const, message: "Invalid supplier access request." };
}

export function accessReply(requestId: string, extensionVersion: string, granted: boolean) {
  return { type: "ACCESS_RESULT", protocolVersion: EXTENSION_PROTOCOL_VERSION, requestId, extensionVersion, granted };
}

export function validateAccessReply(value: unknown, requestId: string, version: string): boolean | undefined {
  const length = serializedByteLength(value);
  if (length === undefined || length > EXTENSION_MAX_MESSAGE_BYTES || !isRecord(value) ||
      !hasExactKeys(value, ["extensionVersion", "granted", "protocolVersion", "requestId", "type"]) ||
      value.type !== "ACCESS_RESULT" || value.protocolVersion !== EXTENSION_PROTOCOL_VERSION ||
      value.extensionVersion !== version || value.requestId !== requestId || typeof value.granted !== "boolean") return;
  return value.granted;
}
