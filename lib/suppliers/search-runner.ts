import { getSupplierAdapter } from "./index";
import { failedLookup } from "../providers/outcomes";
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
    suppliers.map(async (supplier) => {
      const start = Date.now();
      try {
        return await getSupplierAdapter(supplier, options).lookup(partNumber, { signal: options.signal });
      } catch {
        return failedLookup(supplier, partNumber, {
          method: options.method,
          ...(options.method === "agent" && { model: options.agentModel }),
          durationMs: Date.now() - start,
        });
      }
    }),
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
