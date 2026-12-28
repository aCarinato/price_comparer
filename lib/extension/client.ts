import {
  CHROME_EXTENSION_ID,
  EXTENSION_HANDSHAKE_TIMEOUT_MS,
} from "./config";
import { createPingRequest, validatePingResponse } from "./protocol";
import { isValidPartNumber } from "../search-input";
import {
  TECNO_GARDEN_REPLY_TIMEOUT_MS,
  tecnoGardenLookupRequest,
  validateTecnoGardenLookupReply,
} from "./tecnogarden-protocol";
import { tecnoGardenSearchResponse } from "./tecnogarden-result";
import type { SearchResponse } from "../suppliers/types";

export interface ChromeExternalRuntime {
  lastError?: { message?: string };
  sendMessage(
    extensionId: string,
    message: unknown,
    callback: (response: unknown) => void,
  ): void;
}

export type ExtensionConnectionResult =
  | { status: "connected"; extensionVersion: string }
  | { status: "incompatible"; extensionVersion?: string; message: string }
  | { status: "unavailable"; message: string };

const UNAVAILABLE_MESSAGE = "Estensione non installata, disattivata o non accessibile da questa origine.";

function installedRuntime(): ChromeExternalRuntime | undefined {
  const chromeValue = (globalThis as {
    chrome?: { runtime?: Partial<ChromeExternalRuntime> };
  }).chrome;
  const runtime = chromeValue?.runtime;
  if (!runtime || typeof runtime.sendMessage !== "function") return undefined;
  return runtime as ChromeExternalRuntime;
}

function newRequestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) return randomUuid;

  const bytes = new Uint8Array(16);
  globalThis.crypto?.getRandomValues?.(bytes);
  const suffix = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `request-${Date.now().toString(36)}-${suffix}`;
}

function sendToChrome(runtime: ChromeExternalRuntime, request: unknown, timeoutMs: number, timeoutMessage: string) {
  return new Promise<unknown>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
    try {
      runtime.sendMessage(CHROME_EXTENSION_ID, request, (response) => {
        const lastError = runtime.lastError;
        clearTimeout(timeout);
        if (lastError) reject(new Error(UNAVAILABLE_MESSAGE));
        else resolve(response);
      });
    } catch {
      clearTimeout(timeout);
      reject(new Error(UNAVAILABLE_MESSAGE));
    }
  });
}

export function supportsTecnoGardenLookup(extensionVersion: string): boolean {
  const [major, minor] = extensionVersion.split(".").map(Number);
  return major > 0 || minor >= 2;
}

export async function searchTecnoGardenInChrome(partNumber: string): Promise<SearchResponse> {
  if (!isValidPartNumber(partNumber)) throw new Error("Inserisci un solo codice prodotto valido.");
  const runtime = installedRuntime();
  if (!runtime) throw new Error(UNAVAILABLE_MESSAGE);
  const requestId = newRequestId();
  const startedAt = new Date().toISOString();
  const reply = await sendToChrome(
    runtime,
    tecnoGardenLookupRequest(partNumber, requestId),
    TECNO_GARDEN_REPLY_TIMEOUT_MS,
    "L’estensione non ha risposto in tempo. Controlla Chrome e riprova.",
  );
  const outcome = validateTecnoGardenLookupReply(reply, requestId);
  if (!outcome) throw new Error("Risposta dell’estensione non valida. Ricarica l’estensione e riprova.");
  return tecnoGardenSearchResponse(partNumber, outcome, startedAt, new Date().toISOString());
}

export async function detectChromeExtension(options: {
  runtime?: ChromeExternalRuntime;
  requestId?: string;
  timeoutMs?: number;
} = {}): Promise<ExtensionConnectionResult> {
  const runtime = options.runtime ?? installedRuntime();
  if (!runtime) {
    return {
      status: "unavailable",
      message: UNAVAILABLE_MESSAGE,
    };
  }

  const requestId = options.requestId ?? newRequestId();
  const request = createPingRequest(requestId);
  const timeoutMs = Math.max(1, Math.min(options.timeoutMs ?? EXTENSION_HANDSHAKE_TIMEOUT_MS, 5_000));

  try {
    const response = await sendToChrome(runtime, request, timeoutMs, "L’estensione non ha risposto in tempo.");
    const validation = validatePingResponse(response, requestId);
    if (validation.ok) return { status: "connected", extensionVersion: validation.extensionVersion };
    if (validation.reason === "incompatible") {
      return { status: "incompatible", extensionVersion: validation.extensionVersion, message: validation.message };
    }
    return { status: "unavailable", message: validation.message };
  } catch (error) {
    return { status: "unavailable", message: error instanceof Error ? error.message : UNAVAILABLE_MESSAGE };
  }
}
