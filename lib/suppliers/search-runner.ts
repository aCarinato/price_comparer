import { getSupplierAdapter } from "./index";
import {
  markSupplierSessionExpired,
  markSupplierSessionValid,
} from "./login-manager";
import type {
  AgentModel,
  LookupMethod,
  SearchResponse,
  SupplierId,
} from "./types";

export async function runSupplierSearch(
  partNumber: string,
  suppliers: SupplierId[],
  options: {
    method: LookupMethod;
    agentModel: AgentModel;
    signal?: AbortSignal;
  },
): Promise<SearchResponse> {
  const startedAt = new Date().toISOString();
  const results = await Promise.all(
    suppliers.map((supplier) => getSupplierAdapter(supplier, {
      method: options.method,
      agentModel: options.agentModel,
    }).lookup(partNumber, { signal: options.signal })),
  );

  for (const supplierResult of results) {
    if (supplierResult.status === "login_required") {
      markSupplierSessionExpired(supplierResult.supplier);
    } else if (["success", "partial", "no_matches"].includes(supplierResult.status)) {
      markSupplierSessionValid(supplierResult.supplier);
    }
  }

  return {
    query: partNumber,
    results,
    startedAt,
    completedAt: new Date().toISOString(),
  };
}
