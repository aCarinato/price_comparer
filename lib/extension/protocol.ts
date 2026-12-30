import {
  EXTENSION_ALLOWED_APP_ORIGINS,
  EXTENSION_MAX_MESSAGE_BYTES,
  EXTENSION_PROTOCOL_VERSION,
} from "./config";

export type ProtocolErrorCode =
  | "INVALID_ORIGIN"
  | "MALFORMED_MESSAGE"
  | "MESSAGE_TOO_LARGE"
  | "UNKNOWN_OPERATION"
  | "INCOMPATIBLE_PROTOCOL";

export interface PingRequest {
  protocolVersion: number;
  type: "PING";
  requestId: string;
}

export interface PingResponse {
  ok: true;
  protocolVersion: number;
  type: "PONG";
  requestId: string;
  extensionVersion: string;
}

export interface ProtocolErrorResponse {
  ok: false;
  protocolVersion: number;
  type: "ERROR";
  requestId: string | null;
  extensionVersion: string;
  error: {
    code: ProtocolErrorCode;
    message: string;
  };
}

export type ExternalMessageResponse = PingResponse | ProtocolErrorResponse;

export interface ExternalMessageSender {
  url?: string;
  origin?: string;
  frameId?: number;
}

type RequestRejection = {
  ok: false;
  code: ProtocolErrorCode;
  message: string;
  requestId: string | null;
};

export type PingRequestValidation =
  | { ok: true; request: PingRequest; origin: string }
  | RequestRejection;

export type PingResponseValidation =
  | { ok: true; extensionVersion: string }
  | {
      ok: false;
      reason: "incompatible" | "invalid";
      extensionVersion?: string;
      message: string;
    };

const ALLOWED_ORIGINS = new Set(EXTENSION_ALLOWED_APP_ORIGINS);
const REQUEST_KEYS = ["protocolVersion", "requestId", "type"] as const;
const SUCCESS_RESPONSE_KEYS = [
  "extensionVersion",
  "ok",
  "protocolVersion",
  "requestId",
  "type",
] as const;
const ERROR_RESPONSE_KEYS = [
  "error",
  "extensionVersion",
  "ok",
  "protocolVersion",
  "requestId",
  "type",
] as const;
const ERROR_CODES = new Set<ProtocolErrorCode>([
  "INVALID_ORIGIN",
  "MALFORMED_MESSAGE",
  "MESSAGE_TOO_LARGE",
  "UNKNOWN_OPERATION",
  "INCOMPATIBLE_PROTOCOL",
]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

export function serializedByteLength(value: unknown): number | undefined {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return undefined;
    return new TextEncoder().encode(serialized).byteLength;
  } catch {
    return undefined;
  }
}

export function isRequestId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(value);
}

export function isExtensionVersion(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]+(?:\.[0-9]+){0,3}$/.test(value);
}

function requestIdFrom(message: unknown): string | null {
  if (!isRecord(message) || !isRequestId(message.requestId)) return null;
  return message.requestId;
}

function validateSenderOrigin(sender: ExternalMessageSender): string | undefined {
  if (typeof sender.url !== "string") return undefined;

  try {
    const url = new URL(sender.url);
    if (url.username || url.password || !["http:", "https:"].includes(url.protocol)) return undefined;
    const origin = url.origin;
    if (!ALLOWED_ORIGINS.has(origin)) return undefined;
    if (sender.origin !== undefined && sender.origin !== origin) return undefined;
    return origin;
  } catch {
    return undefined;
  }
}

export function createPingRequest(requestId: string): PingRequest {
  if (!isRequestId(requestId)) throw new Error("Invalid extension request ID.");
  return {
    protocolVersion: EXTENSION_PROTOCOL_VERSION,
    type: "PING",
    requestId,
  };
}

export function validateExternalEnvelope(
  message: unknown,
  sender: ExternalMessageSender,
  maxBytes = EXTENSION_MAX_MESSAGE_BYTES,
): { ok: true; origin: string; requestId: string; message: Record<string, unknown> } | RequestRejection {
  const requestId = requestIdFrom(message);
  const origin = validateSenderOrigin(sender);
  if (!origin) {
    return {
      ok: false,
      code: "INVALID_ORIGIN",
      message: "The sender origin is not permitted.",
      requestId,
    };
  }

  const byteLength = serializedByteLength(message);
  if (byteLength === undefined) {
    return {
      ok: false,
      code: "MALFORMED_MESSAGE",
      message: "The message is not serializable.",
      requestId,
    };
  }
  if (byteLength > maxBytes) {
    return {
      ok: false,
      code: "MESSAGE_TOO_LARGE",
      message: "The message exceeds the permitted size.",
      requestId,
    };
  }
  if (!isRecord(message)) {
    return {
      ok: false,
      code: "MALFORMED_MESSAGE",
      message: "The message must be an object.",
      requestId,
    };
  }
  if (
    typeof message.protocolVersion === "number" &&
    message.protocolVersion !== EXTENSION_PROTOCOL_VERSION
  ) {
    return {
      ok: false,
      code: "INCOMPATIBLE_PROTOCOL",
      message: `Protocol ${EXTENSION_PROTOCOL_VERSION} is required.`,
      requestId,
    };
  }
  if (message.protocolVersion !== EXTENSION_PROTOCOL_VERSION || requestId === null) {
    return {
      ok: false,
      code: "MALFORMED_MESSAGE",
      message: "Invalid protocol version or request ID.",
      requestId,
    };
  }
  return { ok: true, origin, requestId, message };
}

export function validateExternalPingRequest(
  input: unknown,
  sender: ExternalMessageSender,
): PingRequestValidation {
  const validation = validateExternalEnvelope(input, sender);
  if (!validation.ok) return validation;
  const { message, requestId, origin } = validation;
  if (typeof message.type === "string" && message.type !== "PING") {
    return {
      ok: false,
      code: "UNKNOWN_OPERATION",
      message: "The requested operation is not supported.",
      requestId,
    };
  }
  if (!hasExactKeys(message, REQUEST_KEYS) || message.type !== "PING") {
    return {
      ok: false,
      code: "MALFORMED_MESSAGE",
      message: "The message does not match the PING schema.",
      requestId,
    };
  }

  return {
    ok: true,
    request: createPingRequest(requestId),
    origin,
  };
}

export function respondToExternalMessage(
  message: unknown,
  sender: ExternalMessageSender,
  extensionVersion: string,
): ExternalMessageResponse {
  const validation = validateExternalPingRequest(message, sender);
  if (!validation.ok) {
    return protocolErrorResponse(validation, extensionVersion);
  }

  return {
    ok: true,
    protocolVersion: EXTENSION_PROTOCOL_VERSION,
    type: "PONG",
    requestId: validation.request.requestId,
    extensionVersion,
  };
}

export function protocolErrorResponse(
  rejection: RequestRejection,
  extensionVersion: string,
): ProtocolErrorResponse {
  return {
    ok: false,
    protocolVersion: EXTENSION_PROTOCOL_VERSION,
    type: "ERROR",
    requestId: rejection.requestId,
    extensionVersion,
    error: { code: rejection.code, message: rejection.message },
  };
}

export function validatePingResponse(
  response: unknown,
  expectedRequestId: string,
): PingResponseValidation {
  const byteLength = serializedByteLength(response);
  if (
    byteLength === undefined ||
    byteLength > EXTENSION_MAX_MESSAGE_BYTES ||
    !isRecord(response)
  ) {
    return { ok: false, reason: "invalid", message: "Risposta dell’estensione non valida." };
  }

  if (response.ok === false) {
    const error = response.error;
    if (
      !hasExactKeys(response, ERROR_RESPONSE_KEYS) ||
      response.type !== "ERROR" ||
      response.requestId !== expectedRequestId ||
      !isExtensionVersion(response.extensionVersion) ||
      !isRecord(error) ||
      !hasExactKeys(error, ["code", "message"]) ||
      !ERROR_CODES.has(error.code as ProtocolErrorCode) ||
      typeof error.message !== "string"
    ) {
      return { ok: false, reason: "invalid", message: "Risposta dell’estensione non valida." };
    }

    if (error.code === "INCOMPATIBLE_PROTOCOL") {
      return {
        ok: false,
        reason: "incompatible",
        extensionVersion: response.extensionVersion,
        message: `Protocollo richiesto: ${EXTENSION_PROTOCOL_VERSION}.`,
      };
    }

    return {
      ok: false,
      reason: "invalid",
      extensionVersion: response.extensionVersion,
      message: "L’estensione ha rifiutato la verifica.",
    };
  }

  if (
    !hasExactKeys(response, SUCCESS_RESPONSE_KEYS) ||
    response.ok !== true ||
    response.type !== "PONG" ||
    response.requestId !== expectedRequestId ||
    !isExtensionVersion(response.extensionVersion)
  ) {
    return { ok: false, reason: "invalid", message: "Risposta dell’estensione non valida." };
  }

  if (response.protocolVersion !== EXTENSION_PROTOCOL_VERSION) {
    return {
      ok: false,
      reason: "incompatible",
      extensionVersion: response.extensionVersion,
      message: `Protocollo richiesto: ${EXTENSION_PROTOCOL_VERSION}.`,
    };
  }

  return { ok: true, extensionVersion: response.extensionVersion };
}
