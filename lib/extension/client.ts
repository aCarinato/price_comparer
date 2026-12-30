import {
  CHROME_EXTENSION_ID,
  EXTENSION_HANDSHAKE_TIMEOUT_MS,
} from "./config";
import { createPingRequest, isRecord, validatePingResponse } from "./protocol";
import { pilotMode } from "../app-mode";
import { isValidPartNumber } from "../search-input";
import {
  TECNO_GARDEN_REPLY_TIMEOUT_MS,
  tecnoGardenLookupRequest,
  validateTecnoGardenLookupReply,
} from "./tecnogarden-protocol";
import { tecnoGardenSearchResponse } from "./tecnogarden-result";
import {
  GRANIT_REPLY_TIMEOUT_MS,
  granitLookupRequest,
  validateGranitLookupReply,
} from "./granit-protocol";
import { granitSearchResponse } from "./granit-result";
import {
  ERREZETA_REPLY_TIMEOUT_MS,
  errezetaLookupRequest,
  validateErrezetaLookupReply,
} from "./errezeta-protocol";
import { errezetaSearchResponse } from "./errezeta-result";
import { KRAMP_REPLY_TIMEOUT_MS, isKrampPartNumber, krampLookupRequest, validateKrampLookupReply } from "./kramp-protocol";
import { krampSearchResponse } from "./kramp-result";
import type { DisplaySupplierLookupResult, ResultSupplierId, SearchResponse } from "../suppliers/types";
import { atLeastVersion, BATCH_VERSION, COMPARISON_VERSION, granitBatchIssue, LOGIN_RETRY_VERSION, SUPPLIERS, UNIFIED_VERSION, supplierAvailability } from "../providers/capabilities";
import { batchRequest, validateBatchReply, type BatchOperation, type ChromeBatchView } from "./batch-protocol";
import { accessRequest, comparisonLookupId, validateAccessReply, validateSessionReply, type AccessOperation } from "./access-protocol";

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
  return `${Date.now().toString(36)}-${suffix}`;
}

export class ChromeRequestError extends Error {
  constructor(readonly code: "extension_unavailable" | "lookup_timeout" | "extension_invalid_reply", message: string) {
    super(message);
  }
}

function invalidReply() {
  return new ChromeRequestError("extension_invalid_reply", "Risposta dell’estensione non valida. Ricarica l’estensione e riprova.");
}

function sendToChrome(runtime: ChromeExternalRuntime, request: unknown, timeoutMs: number, timeoutMessage: string) {
  return new Promise<unknown>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new ChromeRequestError("lookup_timeout", timeoutMessage)), timeoutMs);
    try {
      runtime.sendMessage(CHROME_EXTENSION_ID, request, (response) => {
        const lastError = runtime.lastError;
        clearTimeout(timeout);
        if (lastError) reject(new ChromeRequestError("extension_unavailable", UNAVAILABLE_MESSAGE));
        else resolve(response);
      });
    } catch {
      clearTimeout(timeout);
      reject(new ChromeRequestError("extension_unavailable", UNAVAILABLE_MESSAGE));
    }
  });
}

export function supportsTecnoGardenLookup(version: string): boolean {
  return atLeastVersion(version, SUPPLIERS.tecnogarden.minVersion);
}

export function supportsGranitLookup(version: string, foreground = false): boolean {
  return atLeastVersion(version, foreground ? SUPPLIERS.granit.minVersion : "0.3.1");
}

export function supportsErrezetaLookup(version: string): boolean {
  return atLeastVersion(version, SUPPLIERS.errezeta.minVersion);
}

export function supportsKrampLookup(version: string): boolean {
  return atLeastVersion(version, SUPPLIERS.kramp.minVersion);
}

export async function chromeAccess(operation: AccessOperation, version: string, requestId = newRequestId()) {
  if (!atLeastVersion(version, COMPARISON_VERSION)) throw new Error(`Aggiorna l’estensione alla versione ${COMPARISON_VERSION}.`);
  const runtime = installedRuntime();
  if (!runtime) throw new ChromeRequestError("extension_unavailable", UNAVAILABLE_MESSAGE);
  const timeout = operation.type === "CHECK_SUPPLIER_PERMISSION" ? 5_000 : 35_000;
  const reply = await sendToChrome(runtime, accessRequest(operation, requestId), timeout, "Verifica dei permessi scaduta.");
  const granted = validateAccessReply(reply, requestId, version);
  if (granted === undefined) throw invalidReply();
  return granted;
}

export async function checkChromeSession(supplier: ResultSupplierId, version: string) {
  if (!atLeastVersion(version, UNIFIED_VERSION)) throw new Error(`Aggiorna l’estensione alla versione ${UNIFIED_VERSION}.`);
  const runtime = installedRuntime();
  if (!runtime) throw new ChromeRequestError("extension_unavailable", UNAVAILABLE_MESSAGE);
  const requestId = newRequestId();
  const reply = await sendToChrome(runtime, accessRequest({ type: "CHECK_SESSION", supplier }, requestId),
    17_000, "Verifica dell’accesso scaduta.");
  const status = validateSessionReply(reply, requestId, version, supplier);
  if (!status) throw invalidReply();
  return status;
}

export async function authorizeComparison(partNumber: string, suppliers: ResultSupplierId[], version: string) {
  const requestId = newRequestId();
  const granted = await chromeAccess({ type: "AUTHORIZE_COMPARISON", suppliers, partNumber }, version, requestId);
  if (!granted) throw new Error("Confronto non autorizzato. Verifica i permessi e che non ci siano ricerche in corso in Chrome.");
  return requestId;
}

export class BatchUnavailableError extends Error {
  constructor() {
    super("Batch non disponibile in questa scheda Chrome. Dopo il riavvio di Chrome o dell’estensione avvia una nuova ricerca.");
  }
}

export async function chromeBatch(operation: BatchOperation & { type: "CLEAR_BATCH" }, version: string): Promise<true>;
export async function chromeBatch(operation: BatchOperation & { type: "GET_BATCH_STATUS"; revision: number }, version: string): Promise<ChromeBatchView | null>;
export async function chromeBatch(operation: BatchOperation, version: string): Promise<ChromeBatchView>;
export async function chromeBatch(operation: BatchOperation, version: string): Promise<ChromeBatchView | true | null> {
  if (!atLeastVersion(version, BATCH_VERSION)) throw new Error(`Aggiorna l’estensione alla versione ${BATCH_VERSION}.`);
  if (operation.type === "START_SINGLE" && !atLeastVersion(version, UNIFIED_VERSION)) {
    throw new Error(`Aggiorna l’estensione alla versione ${UNIFIED_VERSION}.`);
  }
  if (operation.type === "START_BATCH" && operation.suppliers.includes("granit")) {
    const issue = granitBatchIssue(version, operation.executionMode === "separate");
    if (issue) throw new Error(issue);
  }
  if (operation.type === "RETRY_LOGIN_TASK" && !atLeastVersion(version, LOGIN_RETRY_VERSION)) {
    throw new Error(`Per riprovare una ricerca aggiorna l’estensione alla versione ${LOGIN_RETRY_VERSION}.`);
  }
  const runtime = installedRuntime();
  if (!runtime) throw new ChromeRequestError("extension_unavailable", UNAVAILABLE_MESSAGE);
  const requestId = newRequestId();
  const start = operation.type === "START_SINGLE" || operation.type === "START_BATCH" || operation.type === "RESUME_BATCH" || operation.type === "RETRY_LOGIN_TASK";
  const reply = await sendToChrome(runtime, batchRequest(operation, requestId), start ? 35_000 : 5_000,
    "L’estensione non ha risposto in tempo. Verifica lo stato del batch.");
  const result = validateBatchReply(reply, operation, requestId, version);
  if (result === undefined) throw invalidReply();
  if (result === false) {
    if (!start) throw new BatchUnavailableError();
    if (operation.type === "RETRY_LOGIN_TASK") throw new Error("Impossibile riprovare. Ricarica la scheda originale e controlla lo stato del batch e i permessi.");
    if (operation.type === "RESUME_BATCH") throw new Error("Ripresa non disponibile. Ricarica la scheda originale e verifica lo stato e i permessi.");
    throw new Error("Batch non autorizzato. Verifica i permessi e che Chrome non stia già effettuando una ricerca.");
  }
  return result;
}

export async function searchInChrome({ supplier, partNumber, version, comparisonId }: {
  supplier: ResultSupplierId; partNumber: string; version: string; comparisonId?: string;
}): Promise<DisplaySupplierLookupResult> {
  const unavailable = supplierAvailability(supplier, "chrome_extension", version);
  if (unavailable) throw new Error(unavailable);
  if (!isValidPartNumber(partNumber) || (supplier === "kramp" && !isKrampPartNumber(partNumber))) {
    throw new Error("Inserisci un solo codice prodotto valido.");
  }
  const runtime = installedRuntime();
  if (!runtime) throw new ChromeRequestError("extension_unavailable", UNAVAILABLE_MESSAGE);
  const requestId = comparisonId ? comparisonLookupId(comparisonId, supplier) : newRequestId();
  const startedAt = new Date().toISOString();

  const lookup = async <T>(
    request: unknown, timeout: number, validate: (reply: unknown, id: string) => T | undefined,
    parse: (query: string, outcome: T, start: string, end: string) => SearchResponse,
  ) => {
    const reply = await sendToChrome(runtime, request, timeout, "L’estensione non ha risposto in tempo. Controlla Chrome e riprova.");
    const outcome = validate(reply, requestId);
    if (!outcome || !isRecord(reply) || reply.extensionVersion !== version) throw invalidReply();
    return parse(partNumber, outcome, startedAt, new Date().toISOString()).results[0];
  };

  switch (supplier) {
    case "tecnogarden":
      return lookup(tecnoGardenLookupRequest(partNumber, requestId), TECNO_GARDEN_REPLY_TIMEOUT_MS,
        validateTecnoGardenLookupReply, tecnoGardenSearchResponse);
    case "granit":
      return lookup(granitLookupRequest(partNumber, requestId, SUPPLIERS.granit.foreground), GRANIT_REPLY_TIMEOUT_MS,
        validateGranitLookupReply, granitSearchResponse);
    case "errezeta":
      return lookup(errezetaLookupRequest(partNumber, requestId), ERREZETA_REPLY_TIMEOUT_MS,
        validateErrezetaLookupReply, errezetaSearchResponse);
    case "kramp":
      return lookup(krampLookupRequest(partNumber, requestId), KRAMP_REPLY_TIMEOUT_MS,
        validateKrampLookupReply, krampSearchResponse);
  }
}

// A freshly loaded profile may register external messaging just after hydration.
// Retry discovery only. Never replay a search or a permission request.
export async function discoverChromeExtension() {
  const first = await detectChromeExtension();
  if (!pilotMode || first.status !== "unavailable") return first;
  await new Promise(resolve => setTimeout(resolve, 400));
  return detectChromeExtension();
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
    if (validation.ok) {
      if (pilotMode && !atLeastVersion(validation.extensionVersion, "0.9.0")) {
        return { status: "incompatible", extensionVersion: validation.extensionVersion, message: "Aggiorna l’estensione Ricambi Chiari." };
      }
      return { status: "connected", extensionVersion: validation.extensionVersion };
    }
    if (validation.reason === "incompatible") {
      return { status: "incompatible", extensionVersion: validation.extensionVersion, message: validation.message };
    }
    return { status: "unavailable", message: validation.message };
  } catch (error) {
    return { status: "unavailable", message: error instanceof Error ? error.message : UNAVAILABLE_MESSAGE };
  }
}
