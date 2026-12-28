import { tecnoGardenAdapter } from "./tecnogarden";
import { createTecnoGardenAgentAdapter } from "./tecnogarden-agent";
import { errezetaAdapter } from "./errezeta";
import { createErrezetaAgentAdapter } from "./errezeta-agent";
import { krampAdapter } from "./kramp";
import type { AgentModel, LookupMethod, SupplierAdapter, SupplierId } from "./types";

const adapters: Record<SupplierId, SupplierAdapter> = {
  tecnogarden: tecnoGardenAdapter,
  errezeta: errezetaAdapter,
  kramp: krampAdapter,
};

export function getSupplierAdapter(
  id: SupplierId,
  options: { method?: LookupMethod; agentModel?: AgentModel } = {},
): SupplierAdapter {
  if (id === "tecnogarden" && options.method === "agent") {
    return createTecnoGardenAgentAdapter(options.agentModel ?? "gpt-6.1-terra");
  }
  if (id === "errezeta" && options.method === "agent") {
    return createErrezetaAgentAdapter(options.agentModel ?? "gpt-6.1-terra");
  }
  if (options.method !== undefined && options.method !== "deterministic") {
    throw new Error("Metodo non disponibile per questo fornitore.");
  }
  return adapters[id];
}
