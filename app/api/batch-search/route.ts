import { randomUUID } from "node:crypto";
import { supportsMethod } from "@/lib/providers/capabilities";
import { isLocalSameOrigin } from "@/lib/http-security";
import { isValidPartNumber, MAX_BATCH_CODES } from "@/lib/search-input";
import { isSupplierLoginActive } from "@/lib/suppliers/login-manager";
import { runSupplierSearch } from "@/lib/suppliers/search-runner";
import type { BatchSearchJob, SupplierId } from "@/lib/suppliers/types";

const BATCH_TIMEOUT_MS = 10 * 60_000;

interface InternalBatchJob {
  job: BatchSearchJob;
  controller: AbortController;
}

const state = globalThis as typeof globalThis & {
  __priceComparerSearchActive?: boolean;
  __priceComparerBatchJob?: InternalBatchJob;
};

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function publicJob(internal: InternalBatchJob): BatchSearchJob {
  return {
    ...internal.job,
    partNumbers: [...internal.job.partNumbers],
    suppliers: [...internal.job.suppliers],
    responses: [...internal.job.responses],
  };
}

async function runBatch(internal: InternalBatchJob): Promise<void> {
  const timeout = setTimeout(() => {
    if (!internal.controller.signal.aborted) internal.controller.abort("batch_timeout");
  }, BATCH_TIMEOUT_MS);

  try {
    for (const partNumber of internal.job.partNumbers) {
      if (internal.controller.signal.aborted) break;
      internal.job.currentPartNumber = partNumber;
      internal.job.updatedAt = new Date().toISOString();
      const response = await runSupplierSearch(partNumber, internal.job.suppliers, {
        method: "deterministic",
        agentModel: "gpt-6.1-terra",
        signal: internal.controller.signal,
      });
      if (internal.controller.signal.aborted) break;
      internal.job.responses.push(response);
      internal.job.completedCount = internal.job.responses.length;
      internal.job.updatedAt = new Date().toISOString();
    }

    if (internal.controller.signal.aborted) {
      const timedOut = internal.controller.signal.reason === "batch_timeout";
      internal.job.status = timedOut ? "error" : "cancelled";
      internal.job.message = timedOut
        ? "Il batch ha superato il limite complessivo di 10 minuti ed è stato interrotto."
        : "Batch annullato. I risultati già completati sono stati conservati.";
    } else {
      internal.job.status = "completed";
      internal.job.message = "Batch completato.";
    }
  } catch (error) {
    internal.job.status = "error";
    internal.job.message = error instanceof Error
      ? `Il batch non è stato completato: ${error.message}`
      : "Il batch non è stato completato.";
  } finally {
    clearTimeout(timeout);
    internal.job.currentPartNumber = undefined;
    internal.job.completedAt = new Date().toISOString();
    internal.job.updatedAt = internal.job.completedAt;
    state.__priceComparerSearchActive = false;
  }
}

export async function GET(request: Request): Promise<Response> {
  if (!isLocalSameOrigin(request)) return json({ error: "Origine della richiesta non consentita." }, 403);
  const id = new URL(request.url).searchParams.get("id");
  const internal = state.__priceComparerBatchJob;
  if (!id || !internal || internal.job.id !== id) {
    return json({ error: "Batch non trovato o non più disponibile." }, 404);
  }
  return json({ job: publicJob(internal) });
}

export async function POST(request: Request): Promise<Response> {
  if (!isLocalSameOrigin(request)) return json({ error: "Origine della richiesta non consentita." }, 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "È richiesto un corpo JSON." }, 415);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "JSON non valido." }, 400);
  }
  if (!body || typeof body !== "object") return json({ error: "JSON non valido." }, 400);
  const candidate = body as { partNumbers?: unknown; suppliers?: unknown; method?: unknown };
  if (candidate.method !== undefined && candidate.method !== "deterministic") {
    return json({ error: "La ricerca multipla richiede Playwright." }, 400);
  }
  const rawPartNumbers = Array.isArray(candidate.partNumbers) ? candidate.partNumbers : [];
  const rawSuppliers = Array.isArray(candidate.suppliers) ? candidate.suppliers : [];
  if (rawPartNumbers.some((item) => typeof item !== "string")) {
    return json({ error: "I codici prodotto devono essere stringhe." }, 400);
  }
  const partNumbers = [...new Set((rawPartNumbers as string[]).map((item) => item.trim()).filter(Boolean))];
  if (partNumbers.length < 2 || partNumbers.length > MAX_BATCH_CODES) {
    return json({ error: `Inserisci da 2 a ${MAX_BATCH_CODES} codici distinti, uno per riga.` }, 400);
  }
  if (partNumbers.some((partNumber) => !isValidPartNumber(partNumber))) {
    return json({ error: "Uno o più codici non sono validi (massimo 64 caratteri)." }, 400);
  }
  if (
    rawSuppliers.length === 0 ||
    rawSuppliers.some((supplier) => !supportsMethod(supplier, "deterministic", true))
  ) {
    return json({ error: "Seleziona almeno un fornitore supportato." }, 400);
  }

  if (state.__priceComparerSearchActive) {
    return json({ error: "È già in corso una ricerca. Attendi il completamento o annullala." }, 409);
  }
  if (isSupplierLoginActive()) {
    return json({ error: "È in corso una procedura di accesso. Completala prima del batch." }, 409);
  }

  const now = new Date().toISOString();
  const internal: InternalBatchJob = {
    controller: new AbortController(),
    job: {
      id: randomUUID(),
      status: "running",
      partNumbers,
      suppliers: [...new Set(rawSuppliers as SupplierId[])],
      completedCount: 0,
      totalCount: partNumbers.length,
      responses: [],
      startedAt: now,
      updatedAt: now,
    },
  };
  state.__priceComparerBatchJob = internal;
  state.__priceComparerSearchActive = true;
  void runBatch(internal);
  return json({ job: publicJob(internal) }, 202);
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isLocalSameOrigin(request)) return json({ error: "Origine della richiesta non consentita." }, 403);
  const id = new URL(request.url).searchParams.get("id");
  const internal = state.__priceComparerBatchJob;
  if (!id || !internal || internal.job.id !== id) {
    return json({ error: "Batch non trovato o non più disponibile." }, 404);
  }
  if (internal.job.status !== "running") {
    return json({ error: "Il batch non è più in esecuzione." }, 409);
  }
  internal.job.status = "cancelling";
  internal.job.message = "Annullamento in corso…";
  internal.job.updatedAt = new Date().toISOString();
  internal.controller.abort("cancelled");
  return json({ job: publicJob(internal) }, 202);
}
