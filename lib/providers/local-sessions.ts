import type { SupplierLoginPublicState } from "../suppliers/login-manager";
import type { SupplierId } from "../suppliers/types";

export function getLocalSessions(signal: AbortSignal) {
  return requestSessions({ signal, cache: "no-store" });
}

export function updateLocalSession(supplier: SupplierId, method: "POST" | "PUT" | "DELETE") {
  return requestSessions(method === "DELETE" ? { method } : {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ supplier }),
  });
}

async function requestSessions(options: RequestInit) {
  const response = await fetch("/api/auth-sessions", options);
  const body = await response.json() as { suppliers?: SupplierLoginPublicState[]; error?: string };
  if (!response.ok || !body.suppliers) throw new Error(body.error || "Stato accessi non disponibile.");
  return body.suppliers;
}
