import config from "../extension/config.json";
import { MAX_BATCH_CODES } from "../search-input";
import { isExtensionVersion } from "../extension/protocol";
import { ERREZETA_BASE_URL } from "../suppliers/errezeta-site";
import { GRANIT_BASE_URL } from "../suppliers/granit-site";
import { KRAMP_SHOP_URL } from "../suppliers/kramp-site";
import { TECNO_GARDEN_BASE_URL } from "../suppliers/tecnogarden-site";
import type { LookupRunMetadata, ResultSupplierId, SupplierId } from "../suppliers/types";

export type ExecutionMethod = LookupRunMetadata["method"];

export const RECOVERY_VERSION = "0.8.0";
export const UNIFIED_VERSION = "0.8.2";
export const GRANIT_BATCH_VERSION = "0.8.4";
export const LOGIN_RETRY_VERSION = "0.8.1";
// One shared build setting for the app and unpacked extension. Fail closed on typos.
export const CHROME_BATCH_LIMIT = config.pilotBatchLimit === 40 ? 40 : MAX_BATCH_CODES;

export function batchLimit(method: ExecutionMethod, version?: string, suppliers: readonly ResultSupplierId[] = []) {
  return method === "chrome_extension" && !suppliers.includes("granit") && version && atLeastVersion(version, RECOVERY_VERSION)
    ? CHROME_BATCH_LIMIT : MAX_BATCH_CODES;
}

export const METHODS = {
  deterministic: {
    label: "Playwright", authentication: "local", single: true, batch: true,
    description: "Ricerca deterministica, fino a 10 codici per volta.",
  },
  chrome_extension: {
    label: "Chrome Extension", authentication: "chrome", single: true, batch: true,
    description: "Usa le sessioni dei fornitori nel tuo profilo Chrome.",
  },
  agent: {
    label: "Agente AI", authentication: "local", single: true, batch: false,
    description: "Sperimentale. Il modello guida il browser per un solo codice.",
  },
} as const satisfies Record<ExecutionMethod, {
  label: string; authentication: "local" | "chrome"; single: boolean; batch: boolean; description: string;
}>;

export const SUPPLIERS = {
  tecnogarden: {
    chromeBatchDelayMs: 1000,
    name: "Tecno Garden", url: TECNO_GARDEN_BASE_URL,
    methods: ["deterministic", "chrome_extension", "agent"], foreground: false, minVersion: "0.2.0",
  },
  errezeta: {
    chromeBatchDelayMs: 1500,
    name: "Errezeta Garden", url: ERREZETA_BASE_URL,
    methods: ["deterministic", "chrome_extension", "agent"], foreground: false, minVersion: "0.4.0",
  },
  kramp: {
    chromeBatchDelayMs: 2000,
    name: "Kramp", url: KRAMP_SHOP_URL,
    methods: ["deterministic", "chrome_extension"], foreground: false, minVersion: "0.5.0",
  },
  granit: {
    chromeBatchDelayMs: 2000,
    name: "Granit", url: GRANIT_BASE_URL,
    methods: ["chrome_extension"], foreground: true, minVersion: "0.3.4",
  },
} satisfies Record<ResultSupplierId, {
  name: string; url: string; methods: ExecutionMethod[]; foreground: boolean; minVersion: string; chromeBatchDelayMs: number | null;
}>;

export const SUPPLIER_IDS = Object.keys(SUPPLIERS) as ResultSupplierId[];
export const METHOD_IDS = Object.keys(METHODS) as ExecutionMethod[];
export const WINDOW_VERSION = "0.7.1";
export const BATCH_VERSION = "0.7.0";
export type ChromeBatchSupplier = {
  [K in ResultSupplierId]: typeof SUPPLIERS[K]["chromeBatchDelayMs"] extends number ? K : never
}[ResultSupplierId];

export const COMPARISON_VERSION = "0.6.0";

export function supportsMethod(supplier: unknown, method: ExecutionMethod, batch = false, separateWindow = false): supplier is ResultSupplierId {
  if (typeof supplier !== "string" || !Object.hasOwn(SUPPLIERS, supplier) || !Object.hasOwn(METHODS, method)) return false;
  if (batch && method === "chrome_extension") {
    const site = SUPPLIERS[supplier as ResultSupplierId];
    if ((site.foreground && !separateWindow) || site.chromeBatchDelayMs === null) return false;
  }
  const methods: ExecutionMethod[] = SUPPLIERS[supplier as ResultSupplierId].methods;
  return methods.includes(method) && (batch ? METHODS[method].batch : METHODS[method].single);
}

export function isChromeBatchSupplier(id: unknown, separateWindow = false): id is ChromeBatchSupplier {
  return supportsMethod(id, "chrome_extension", true, separateWindow);
}

export function granitBatchIssue(version: string | undefined, separateWindow = false) {
  if (!version || !atLeastVersion(version, GRANIT_BATCH_VERSION)) {
    return `Per cercare più codici con Granit aggiorna l’estensione alla versione ${GRANIT_BATCH_VERSION} o successiva.`;
  }
  if (!separateWindow) return "Per cercare più codici con Granit scegli «Finestra separata» o deseleziona Granit.";
}

export const LOCAL_SUPPLIERS = SUPPLIER_IDS.filter((id): id is SupplierId => supportsMethod(id, "deterministic"));

export function atLeastVersion(actual: string, required: string): boolean {
  if (!isExtensionVersion(actual)) return false;
  const parts = actual.split(".").map(Number);
  for (const [index, minimum] of required.split(".").map(Number).entries()) {
    const current = parts[index] ?? 0;
    if (current !== minimum) return current > minimum;
  }
  return true;
}

export function supplierAvailability(id: ResultSupplierId, method: ExecutionMethod, version?: string) {
  const supplier = SUPPLIERS[id];
  if (!supportsMethod(id, method)) return `Disponibile con ${supplier.methods.map(key => METHODS[key].label).join(" o ")}`;
  if (method === "chrome_extension") {
    if (!version) return "Estensione non connessa";
    if (!atLeastVersion(version, supplier.minVersion)) return `Richiede l’estensione ${supplier.minVersion} o successiva`;
  }
}
