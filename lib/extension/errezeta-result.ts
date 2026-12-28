import { parseErrezetaProduct } from "../suppliers/errezeta-parser";
import { makeLookupDiagnostics } from "../suppliers/lookup-diagnostics";
import type { LookupDiagnosticCode, SearchResponse, SupplierResultStatus } from "../suppliers/types";
import type { ErrezetaLookupOutcome, ErrezetaLookupStatus } from "./errezeta-protocol";

type ResultStatus = [SupplierResultStatus, string?, LookupDiagnosticCode?];

const TERMINAL_STATUSES: Record<Exclude<ErrezetaLookupStatus, "collected">, ResultStatus> = {
  no_matches: ["no_matches", "Errezeta ha confermato che la ricerca non ha risultati."],
  login_required: ["login_required", "Accedi a Errezeta Garden nello stesso profilo Chrome, quindi riprova."],
  access_unverified: ["access_unverified", "Verifica l’accesso a Errezeta Garden nello stesso profilo Chrome."],
  access_restricted: ["access_blocked", "Errezeta ha mostrato una restrizione di accesso. Apri il sito per verificare."],
  permission_denied: ["configuration_error", "Consenti all’estensione l’accesso a Errezeta Garden in Chrome.", "extension_permission_denied"],
  busy: ["configuration_error", "C’è già una ricerca dell’estensione in corso in Chrome."],
  tab_closed: ["navigation_error", "La scheda di ricerca Errezeta è stata chiusa.", "extension_tab_closed"],
  tab_released: ["navigation_error", "Apri una nuova ricerca lasciando la scheda Errezeta in background.", "extension_tab_released"],
  timeout: ["timeout", "La ricerca Errezeta in Chrome ha superato il limite di 60 secondi."],
  search_unrecognized: ["extraction_error", "Errezeta non ha mostrato un esito verificabile per il codice richiesto.", "search_structure_unrecognized"],
  navigation_error: ["navigation_error", "Impossibile completare la navigazione su Errezeta Garden."],
};

export function errezetaSearchResponse(query: string, outcome: ErrezetaLookupOutcome, startedAt: string, completedAt: string): SearchResponse {
  const offers = outcome.products.flatMap(product => {
    const offer = parseErrezetaProduct({ ...product, query, retrievedAt: completedAt });
    return offer ? [offer] : [];
  });
  let state: ResultStatus;
  if (outcome.status !== "collected") state = TERMINAL_STATUSES[outcome.status];
  else if (offers.length === 0) state = ["extraction_error", "L’estensione ha rilevato prodotti ma non ha riconosciuto i dati delle schede."];
  else if (outcome.incomplete || offers.length < outcome.candidateCount || offers.some(offer => offer.incompleteFields.length > 0)) {
    state = ["partial", "Alcuni prodotti o campi Errezeta richiedono una verifica manuale."];
  } else state = ["success"];

  const [status, message, diagnostic] = state;
  return {
    query,
    startedAt,
    completedAt,
    results: [{
      query,
      supplier: "errezeta",
      supplierName: "Errezeta Garden",
      offers,
      status,
      message,
      diagnostics: makeLookupDiagnostics(status, [], outcome.candidateCount, diagnostic),
      retrievedAt: completedAt,
      run: { method: "chrome_extension", durationMs: outcome.durationMs },
    }],
  };
}
