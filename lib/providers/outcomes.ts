import type { DisplaySupplierLookupResult, LookupDiagnosticCode, LookupRunMetadata, MatchKind, Offer, ResultSupplierId } from "../suppliers/types";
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

// A successful lookup can contain only suggestions. Keep the supplier's
// evidence (including explicit substitutions) independent of lookup status.
export function groupOffers(results: DisplaySupplierLookupResult[]) {
  const groups: Record<MatchKind, Offer[]> = {
    exact_reference: [], supplier_declared_compatibility: [], uncertain: [],
  };
  for (const result of results) {
    for (const offer of result.offers) groups[offer.matchKind].push(offer);
  }
  return groups;
}

export function matchSummary(groups: ReturnType<typeof groupOffers>) {
  const exact = groups.exact_reference.length;
  const declared = groups.supplier_declared_compatibility.length;
  const suggested = groups.uncertain.length;
  return [
    exact && (exact === 1 ? "1 codice esatto" : `${exact} codici esatti`),
    declared && `${declared} compatibilità ${declared === 1 ? "dichiarata" : "dichiarate"}`,
    suggested && `${suggested} ${suggested === 1 ? "suggerimento" : "suggerimenti"}`,
  ].filter(Boolean).join(" · ");
}

export function resultHeading(results: DisplaySupplierLookupResult[]): string {
  if (!results.length) return "Ricerca non completata";
  if (results.every(confirmedEmpty)) return "Nessun risultato";

  const offers = matchSummary(groupOffers(results));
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
  if (offers) return `Risultato parziale · ${offers}${suffix}`;
  if (results.every(result => result.status === "extraction_error")) return "Esito non verificato";
  const incomplete = results.some(result => result.status === "no_matches" || result.status === "partial");
  return (incomplete ? "Ricerca incompleta" : "Ricerca interrotta") + suffix;
}
