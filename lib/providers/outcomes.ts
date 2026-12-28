import type { DisplaySupplierLookupResult, LookupDiagnosticCode, LookupRunMetadata, ResultSupplierId } from "../suppliers/types";
import { SUPPLIERS } from "./capabilities";

export function failedLookup<T extends ResultSupplierId>(
  supplier: T,
  query: string,
  run: LookupRunMetadata,
  code: LookupDiagnosticCode = "unexpected_lookup_error",
  message = "Errore imprevisto durante la ricerca. Riprova manualmente.",
): DisplaySupplierLookupResult & { supplier: T } {
  return {
    supplier, supplierName: SUPPLIERS[supplier].name, query, run,
    status: code === "lookup_timeout" ? "timeout" : code === "extension_permission_denied" ? "configuration_error"
      : run.method === "agent" ? "agent_error" : "navigation_error",
    offers: [], message, diagnostics: [{ code }], retrievedAt: new Date().toISOString(),
  };
}

export function permissionDenied(result: DisplaySupplierLookupResult) {
  return result.diagnostics?.some(item => item.code === "extension_permission_denied");
}

export function confirmedEmpty(result: DisplaySupplierLookupResult) {
  return result.status === "no_matches" && result.offers.length === 0 &&
    result.diagnostics?.some(item => item.code === "search_no_matches_confirmed");
}

export function resultHeading(results: DisplaySupplierLookupResult[]): string {
  if (!results.length) return "Ricerca non completata";
  if (results.every(confirmedEmpty)) return "Nessun risultato";

  const count = results.reduce((sum, result) => sum + result.offers.length, 0);
  const offers = count === 1 ? "1 offerta trovata" : `${count} offerte trovate`;
  const complete = results.every(result => confirmedEmpty(result) ||
    (result.status === "success" && result.offers.length > 0 &&
      result.offers.every(offer => !offer.incompleteFields.length)));
  if (complete) return offers;

  const login = results.some(result => result.status === "login_required");
  const permission = results.some(permissionDenied);
  const action = login && permission ? "Accesso o permesso richiesto"
    : login ? "Accesso richiesto" : permission ? "Permesso Chrome richiesto" : "";
  if (results.every(result => result.status === "login_required" || permissionDenied(result))) return action;
  const suffix = action ? ` · ${action}` : "";
  if (count) return `Risultato parziale · ${offers}${suffix}`;
  const incomplete = results.some(result => result.status === "no_matches" || result.status === "partial");
  return (incomplete ? "Ricerca incompleta" : "Ricerca interrotta") + suffix;
}
