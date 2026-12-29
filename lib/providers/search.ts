import { batchSelection, type ChromeBatchView } from "../extension/batch-protocol";
import { authorizeComparison, chromeBatch, ChromeRequestError, searchInChrome } from "../extension/client";
import { isKrampPartNumber } from "../extension/kramp-protocol";
import { isValidPartNumber } from "../search-input";
import type {
  AgentModel, BatchSearchJob, DisplaySupplierLookupResult, ResultSupplierId, SearchResponse,
} from "../suppliers/types";
import { atLeastVersion, batchLimit, BATCH_VERSION, COMPARISON_VERSION, granitBatchIssue, METHODS, UNIFIED_VERSION, WINDOW_VERSION, supportsMethod, supplierAvailability, type ExecutionMethod } from "./capabilities";
import { failedLookup } from "./outcomes";

interface SearchInput {
  method: ExecutionMethod;
  suppliers: ResultSupplierId[];
  partNumbers: string[];
  agentModel: AgentModel;
  extensionVersion?: string;
  separateWindow?: boolean;
}

export function searchIssue({ method, suppliers, partNumbers, extensionVersion, separateWindow }: SearchInput): string | undefined {
  if (!Object.hasOwn(METHODS, method)) return "Metodo di ricerca non supportato.";
  if (!partNumbers.length) return "Inserisci almeno un codice prodotto.";
  if (partNumbers.length > 1 && !METHODS[method].batch) return "Per più codici seleziona Playwright o lascia un solo codice.";
  const limit = batchLimit(method, extensionVersion, suppliers);
  if (partNumbers.length > limit) return `Puoi cercare al massimo ${limit} codici per volta.`;
  if (!partNumbers.every(isValidPartNumber)) return "Inserisci codici validi di massimo 64 caratteri.";
  if (method === "chrome_extension" && !extensionVersion) return "Collega l’estensione Chrome per avviare la ricerca.";
  if (method === "chrome_extension" && partNumbers.length > 1) {
    if (separateWindow && extensionVersion && !atLeastVersion(extensionVersion, WINDOW_VERSION)) {
      return `Per la finestra separata aggiorna l’estensione alla versione ${WINDOW_VERSION} o scegli la finestra attuale.`;
    }
    if (suppliers.includes("granit")) {
      const issue = granitBatchIssue(extensionVersion, separateWindow);
      if (issue) return issue;
    }
    if (extensionVersion && !atLeastVersion(extensionVersion, BATCH_VERSION)) {
      return `Per più codici aggiorna l’estensione alla versione ${BATCH_VERSION} o successiva.`;
    }
  }
  if (!suppliers.length) return "Seleziona almeno un fornitore disponibile.";
  if (new Set(suppliers).size !== suppliers.length ||
      !suppliers.every(id => supportsMethod(id, method, partNumbers.length > 1, separateWindow))) {
    return "Fornitori non validi per il metodo selezionato.";
  }
  if (method === "chrome_extension" && extensionVersion) {
    if (suppliers.length > 1 && !atLeastVersion(extensionVersion, COMPARISON_VERSION)) {
      return `Per confrontare più fornitori aggiorna l’estensione alla versione ${COMPARISON_VERSION} o seleziona un solo fornitore.`;
    }
    if (suppliers.includes("kramp") && !partNumbers.every(isKrampPartNumber)) return "Codice non valido per Kramp.";
    for (const id of suppliers) {
      const unavailable = supplierAvailability(id, method, extensionVersion);
      if (unavailable) return unavailable;
    }
  }
}

async function batchRequest(method: "GET" | "DELETE" | "POST", id?: string, body?: string) {
  const result = await fetch(`/api/batch-search${id ? `?id=${encodeURIComponent(id)}` : ""}`, {
    method, cache: "no-store", ...(body && { body, headers: { "Content-Type": "application/json" } }),
  });
  const data = await result.json() as { job?: BatchSearchJob; error?: string };
  if (!result.ok || !data.job || (id && data.job.id !== id)) throw new Error(data.error || "Batch non disponibile.");
  return data.job;
}

export const getBatch = (id: string) => batchRequest("GET", id);
export const cancelBatch = (id: string) => batchRequest("DELETE", id);

async function localSearch(input: SearchInput): Promise<SearchResponse> {
  const { method, suppliers, partNumbers: [partNumber], agentModel } = input;
  const result = await fetch("/api/search", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ partNumber, suppliers, method, agentModel }),
  });
  const data = await result.json() as SearchResponse & { error?: string };
  if (!result.ok || data.query !== partNumber || !Array.isArray(data.results)) {
    throw new Error(data.error || "La ricerca non è riuscita.");
  }
  // A missing or mismatched reply cannot establish that the comparison is empty.
  const results = suppliers.map(supplier => data.results.find(item =>
    item.supplier === supplier && item.query === partNumber && item.run?.method === method,
  ) ?? failedLookup(supplier, partNumber, { method, durationMs: 0 }));
  return { ...data, results };
}

type Progress = (supplier: ResultSupplierId, completed: DisplaySupplierLookupResult[]) => void;

async function chromeSearch(input: SearchInput, onProgress?: Progress): Promise<SearchResponse> {
  const { extensionVersion: version, suppliers, partNumbers: [query] } = input;
  if (!version) throw new Error("Estensione non connessa.");
  const startedAt = new Date().toISOString();
  // Call Chrome synchronously from submit. Later lookups spend one scoped grant each.
  const comparisonId = suppliers.length > 1 ? await authorizeComparison(query, suppliers, version) : undefined;
  const results: DisplaySupplierLookupResult[] = [];
  for (const supplier of suppliers) {
    onProgress?.(supplier, [...results]);
    const start = Date.now();
    try {
      results.push(await searchInChrome({ supplier, partNumber: query, version, comparisonId }));
    } catch (error) {
      const failure = error instanceof ChromeRequestError ? error : undefined;
      results.push(failedLookup(supplier, query, {
        method: "chrome_extension", durationMs: Date.now() - start,
      }, failure?.code, failure?.message));
    }
  }
  return { query, results, startedAt, completedAt: new Date().toISOString() };
}

const providers: Record<ExecutionMethod, (input: SearchInput, onProgress?: Progress) => Promise<SearchResponse>> = {
  deterministic: localSearch,
  agent: localSearch,
  chrome_extension: chromeSearch,
};

export async function executeSearch(input: SearchInput, onProgress?: Progress): Promise<SearchResponse | BatchSearchJob | ChromeBatchView> {
  if (input.method === "chrome_extension") input = { ...input, partNumbers: [...new Set(input.partNumbers)] };
  const issue = searchIssue(input);
  if (issue) throw new Error(issue);
  const singleChrome = input.method === "chrome_extension" && input.partNumbers.length === 1 &&
    input.extensionVersion && atLeastVersion(input.extensionVersion, UNIFIED_VERSION);
  if (input.partNumbers.length > 1 || singleChrome) {
    const { method, partNumbers, suppliers } = input;
    if (method === "chrome_extension") {
      const selection = batchSelection(partNumbers, suppliers, undefined, input.separateWindow ? "separate" : undefined);
      if (!selection || !input.extensionVersion) throw new Error("Selezione non valida per il batch Chrome.");
      return chromeBatch({ type: singleChrome ? "START_SINGLE" : "START_BATCH", ...selection }, input.extensionVersion);
    }
    return batchRequest("POST", undefined, JSON.stringify({ method, partNumbers, suppliers }));
  }
  return providers[input.method](input, onProgress);
}
