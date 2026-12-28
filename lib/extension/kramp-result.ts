import { makeLookupDiagnostics } from "../suppliers/lookup-diagnostics";
import { parseKrampProduct } from "../suppliers/kramp-parser";
import type { LookupDiagnosticCode, SearchResponse, SupplierResultStatus } from "../suppliers/types";
import type { KrampLookupOutcome, KrampLookupStatus } from "./kramp-protocol";

type ResultStatus = [SupplierResultStatus, string?, LookupDiagnosticCode?];

const TERMINAL_STATUSES: Record<Exclude<KrampLookupStatus, "collected">, ResultStatus> = {
  no_matches: ["no_matches", "Kramp ha confermato che la ricerca non ha risultati."],
  login_required: ["login_required", "Accedi a Kramp nello stesso profilo Chrome, quindi riprova."],
  access_unverified: ["access_unverified", "Verifica l’accesso a Kramp nello stesso profilo Chrome."],
  access_restricted: ["access_blocked", "Kramp ha mostrato una restrizione di accesso. Apri il sito per verificare."],
  permission_denied: ["configuration_error", "Consenti all’estensione l’accesso a Kramp in Chrome.", "extension_permission_denied"],
  busy: ["configuration_error", "C’è già una ricerca dell’estensione in corso in Chrome."],
  tab_closed: ["navigation_error", "La scheda di ricerca Kramp è stata chiusa.", "extension_tab_closed"],
  tab_released: ["navigation_error", "Chrome ha perso il controllo della scheda Kramp.", "extension_tab_released"],
  timeout: ["timeout", "La ricerca Kramp in Chrome ha superato il limite di 60 secondi."],
  search_unrecognized: ["extraction_error", "Kramp non ha mostrato risultati verificabili per il codice richiesto.", "search_structure_unrecognized"],
  navigation_error: ["navigation_error", "Impossibile completare la navigazione su Kramp."],
};

export function krampSearchResponse(query: string, outcome: KrampLookupOutcome, startedAt: string, completedAt: string): SearchResponse {
  const offers = outcome.products.flatMap(product => {
    const offer = parseKrampProduct({ ...product, query, retrievedAt: completedAt });
    return offer ? [offer] : [];
  });
  let state: ResultStatus;
  if (outcome.status !== "collected") state = TERMINAL_STATUSES[outcome.status];
  else if (offers.length === 0) state = ["extraction_error", "Kramp ha mostrato prodotti con dati insufficienti per il confronto."];
  else if (outcome.incomplete || offers.length < outcome.candidateCount || offers.some(offer => offer.incompleteFields.length > 0)) {
    state = ["partial", "Alcuni prodotti o campi Kramp richiedono una verifica manuale."];
  } else state = ["success"];

  const [status, message, diagnostic] = state;
  return {
    query,
    startedAt,
    completedAt,
    results: [{
      query,
      supplier: "kramp",
      supplierName: "Kramp",
      offers,
      status,
      message,
      diagnostics: makeLookupDiagnostics(status, [], outcome.candidateCount, diagnostic),
      retrievedAt: completedAt,
      run: { method: "chrome_extension", durationMs: outcome.durationMs },
    }],
  };
}
