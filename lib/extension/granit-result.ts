import { makeLookupDiagnostics } from "../suppliers/lookup-diagnostics";
import { parseGranitProduct } from "../suppliers/granit-parser";
import type { LookupDiagnosticCode, Offer, SearchResponse, SupplierResultStatus } from "../suppliers/types";
import type { GranitLookupOutcome, GranitLookupStatus, GranitTabReleaseReason } from "./granit-protocol";

type ResultStatus = [SupplierResultStatus, string?, LookupDiagnosticCode?];

const TERMINAL_STATUSES: Record<Exclude<GranitLookupStatus, "collected">, ResultStatus> = {
  no_matches: ["no_matches", "Granit ha confermato che la ricerca non ha risultati."],
  permission_denied: ["configuration_error", "Consenti all’estensione l’accesso a Granit in Chrome, quindi riprova.", "extension_permission_denied"],
  login_required: ["login_required", "Accedi manualmente a Granit nello stesso profilo Chrome, quindi riprova."],
  access_unverified: ["access_unverified", "L’estensione non ha riconosciuto una sessione cliente nella scheda Granit. Apri Granit per controllare l’accesso.", "extension_access_unverified"],
  access_restricted: ["access_blocked", "Restrizione Granit confermata: la ricerca si è fermata senza tentare di superare la verifica."],
  busy: ["configuration_error", "C’è già una ricerca dell’estensione in corso in Chrome."],
  tab_closed: ["navigation_error", "La scheda Granit di ricerca è stata chiusa.", "extension_tab_closed"],
  tab_released: ["navigation_error", "Chrome ha interrotto il controllo della scheda Granit.", "extension_tab_released"],
  timeout: ["timeout", "La ricerca Granit in Chrome ha superato il limite di 60 secondi."],
  search_control_missing: ["extraction_error", "Il controllo di ricerca Granit non è stato riconosciuto; nessuna ricerca è stata inviata.", "search_structure_unrecognized"],
  search_unrecognized: ["extraction_error", "Granit non ha mostrato un esito aggiornato e verificabile per questo codice.", "search_structure_unrecognized"],
  navigation_error: ["navigation_error", "Impossibile completare la navigazione di sola lettura su Granit."],
};

const TAB_RELEASE_MESSAGES: Record<GranitTabReleaseReason, string> = {
  activated: "La scheda Granit è passata in primo piano. Riprova lasciandola in background.",
  unexpected_destination: "La scheda Granit si è diretta verso una pagina fuori dal percorso di ricerca consentito.",
  url_unavailable: "Chrome non ha reso disponibile l’indirizzo della scheda Granit.",
};

function collectedStatus(offers: Offer[], candidateCount: number, alternativeMessage?: string): ResultStatus {
  if (offers.length === 0) {
    return ["extraction_error", "I risultati Granit erano visibili, ma l’estensione non ha riconosciuto le schede prodotto."];
  }
  const missingNet = offers.filter(offer => offer.incompleteFields.includes("customerPrice")).length;
  if (missingNet) {
    const count = missingNet === 1 ? "1 offerta" : `${missingNet} offerte`;
    const warning = `Prezzo netto non rilevato per ${count}. Controlla i prezzi su Granit.`;
    return ["partial", alternativeMessage ? `${alternativeMessage} ${warning}` : warning];
  }
  const incomplete = offers.length < candidateCount || offers.some(offer => offer.incompleteFields.length > 0);
  if (alternativeMessage) {
    return ["partial", alternativeMessage, incomplete ? undefined : "search_results_confirmed"];
  }
  if (incomplete || offers.every(offer => offer.matchKind === "uncertain")) {
    return ["partial", "Alcuni prodotti, campi o riferimenti Granit richiedono una verifica manuale."];
  }
  return ["success"];
}

export function granitSearchResponse(
  query: string,
  outcome: GranitLookupOutcome,
  startedAt: string,
  completedAt: string,
): SearchResponse {
  const { alternativeQuery } = outcome;
  const offers = outcome.products.flatMap(product => {
    const offer = parseGranitProduct(query, product, completedAt);
    if (!offer) return [];
    return [alternativeQuery ? { ...offer, matchKind: "uncertain" as const } : offer];
  });
  const alternativeMessage = alternativeQuery
    ? `Granit ha mostrato i risultati per il codice alternativo ${alternativeQuery} dopo aver trovato zero risultati per ${query}.`
    : undefined;
  const [status, message, diagnostic] = outcome.status === "collected"
    ? collectedStatus(offers, outcome.candidateCount, alternativeMessage)
    : TERMINAL_STATUSES[outcome.status];
  return {
    query,
    startedAt,
    completedAt,
    results: [{
      supplier: "granit",
      supplierName: "Granit Parts",
      query,
      offers,
      status,
      message: outcome.tabReleaseReason ? TAB_RELEASE_MESSAGES[outcome.tabReleaseReason] : message,
      diagnostics: makeLookupDiagnostics(status, [], outcome.candidateCount, diagnostic),
      retrievedAt: completedAt,
      run: { method: "chrome_extension", durationMs: outcome.durationMs },
    }],
  };
}
