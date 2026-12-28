import { isLocalSameOrigin } from "@/lib/http-security";
import { isSupplierLoginActive } from "@/lib/suppliers/login-manager";
import { runSupplierSearch } from "@/lib/suppliers/search-runner";
import type { AgentModel, LookupMethod, SearchResponse, SupplierId } from "@/lib/suppliers/types";

const SUPPORTED_SUPPLIERS = new Set<SupplierId>(["tecnogarden", "errezeta", "kramp"]);
const PART_NUMBER_PATTERN = /^[\p{L}\p{N}./_+\- ]{1,64}$/u;
const SUPPORTED_METHODS = new Set<LookupMethod>(["deterministic", "agent"]);
const SUPPORTED_AGENT_MODELS = new Set<AgentModel>(["gpt-6.1-terra", "gpt-6-astra"]);

const state = globalThis as typeof globalThis & { __priceComparerSearchActive?: boolean };

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!isLocalSameOrigin(request)) {
    return json({ error: "Origine della richiesta non consentita." }, 403);
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "È richiesto un corpo JSON." }, 415);
  }
  if (state.__priceComparerSearchActive) {
    return json(
      { error: "È già in corso una ricerca. Attendi il completamento prima di avviarne un'altra." },
      409,
    );
  }
  if (isSupplierLoginActive()) {
    return json(
      { error: "È in corso una procedura di accesso. Completala prima di avviare la ricerca." },
      409,
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "JSON non valido." }, 400);
  }

  const candidate = body as {
    partNumber?: unknown;
    suppliers?: unknown;
    method?: unknown;
    agentModel?: unknown;
  };
  const partNumber = typeof candidate.partNumber === "string" ? candidate.partNumber.trim() : "";
  const suppliers = Array.isArray(candidate.suppliers) ? candidate.suppliers : [];
  const method = candidate.method ?? "deterministic";
  const agentModel = candidate.agentModel ?? "gpt-6.1-terra";
  if (!PART_NUMBER_PATTERN.test(partNumber)) {
    return json(
      { error: "Inserisci un codice valido (massimo 64 caratteri; lettere, numeri e ./_+- consentiti)." },
      400,
    );
  }
  if (
    suppliers.length === 0 ||
    suppliers.some((supplier) => typeof supplier !== "string" || !SUPPORTED_SUPPLIERS.has(supplier as SupplierId))
  ) {
    return json({ error: "Seleziona almeno un fornitore supportato." }, 400);
  }
  if (typeof method !== "string" || !SUPPORTED_METHODS.has(method as LookupMethod)) {
    return json({ error: "Metodo di ricerca non supportato." }, 400);
  }
  if (
    method === "agent" &&
    (typeof agentModel !== "string" || !SUPPORTED_AGENT_MODELS.has(agentModel as AgentModel))
  ) {
    return json({ error: "Modello agente non supportato." }, 400);
  }
  if (method === "agent" && suppliers.includes("kramp")) {
    return json({ error: "Kramp è disponibile soltanto con l'adapter deterministico." }, 400);
  }

  state.__priceComparerSearchActive = true;
  try {
    const selectedSuppliers = [...new Set(suppliers as SupplierId[])];
    const response: SearchResponse = await runSupplierSearch(partNumber, selectedSuppliers, {
      method: method as LookupMethod,
      agentModel: agentModel as AgentModel,
    });
    return json(response);
  } finally {
    state.__priceComparerSearchActive = false;
  }
}
