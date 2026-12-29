import { makeLookupDiagnostics } from "../suppliers/lookup-diagnostics";
import { parseTecnoGardenProduct } from "../suppliers/tecnogarden-parser";
import type { LookupDiagnosticCode, Offer, SearchResponse, SupplierResultStatus } from "../suppliers/types";
import type { TecnoGardenLookupOutcome, TecnoGardenLookupStatus, TecnoGardenTabReleaseReason } from "./tecnogarden-protocol";

type ResultStatus = [SupplierResultStatus, string?, LookupDiagnosticCode?];

const TERMINAL_STATUSES: Record<Exclude<TecnoGardenLookupStatus, "collected">, ResultStatus> = {
  no_matches: ["no_matches", "Tecno Garden ha confermato che la ricerca non ha risultati."],
  permission_denied: ["configuration_error", "Consenti all’estensione l’accesso a Tecno Garden in Chrome, quindi riprova.", "extension_permission_denied"],
  login_required: ["login_required", "Verifica l’accesso a Tecno Garden nel tuo profilo Chrome, quindi riprova.", "extension_login_required"],
  access_blocked: ["access_blocked", "Tecno Garden ha interrotto l’accesso. Apri il sito per verificare."],
  busy: ["configuration_error", "C’è già una ricerca Tecno Garden in corso in Chrome."],
  tab_closed: ["navigation_error", "La scheda di ricerca è stata chiusa.", "extension_tab_closed"],
  tab_released: ["navigation_error", "Chrome ha interrotto il controllo della scheda di ricerca.", "extension_tab_released"],
  timeout: ["timeout", "La ricerca in Chrome ha superato il limite di 60 secondi."],
  search_unrecognized: ["extraction_error", "La pagina Tecno Garden non ha confermato un esito aggiornato per questo codice.", "search_structure_unrecognized"],
  navigation_error: ["navigation_error", "Impossibile completare la navigazione su Tecno Garden."],
};

const TAB_RELEASE_MESSAGES: Record<TecnoGardenTabReleaseReason, string> = {
  activated: "La scheda di ricerca è passata in primo piano. Riprova lasciandola in background.",
  unexpected_destination: "La scheda si è diretta verso una pagina fuori dal percorso di ricerca previsto.",
  url_unavailable: "Chrome non ha reso disponibile l’indirizzo della scheda di ricerca.",
};

function collectedStatus(offers: Offer[], candidateCount: number): ResultStatus {
  if (offers.length === 0) {
    return ["extraction_error", "I risultati erano visibili, ma i dettagli dei prodotti non sono stati riconosciuti."];
  }
  if (offers.length < candidateCount || offers.some(offer => offer.incompleteFields.length > 0) ||
      offers.every(offer => offer.matchKind === "uncertain")) {
    return ["partial", "Alcuni prodotti, campi o riferimenti richiedono una verifica."];
  }
  return ["success"];
}

export function tecnoGardenSearchResponse(
  query: string,
  outcome: TecnoGardenLookupOutcome,
  startedAt: string,
  completedAt: string,
): SearchResponse {
  const offers = outcome.products.flatMap(product => {
    const offer = parseTecnoGardenProduct({
      query,
      url: product.productUrl,
      title: product.title,
      imageUrl: product.imageUrl,
      retrievedAt: completedAt,
      text: [
        `Codice Tecno Garden: ${product.supplierCode}`,
        product.references && `Codici originali: ${product.references}`,
        product.nature && `Natura: ${product.nature}`,
        "Codice a barre:",
      ].filter(Boolean).join("\n"),
      commercial: product,
    });
    return offer ? [offer] : [];
  });
  const [status, message, diagnostic] = outcome.status === "collected"
    ? collectedStatus(offers, outcome.candidateCount)
    : TERMINAL_STATUSES[outcome.status];
  const loginDiagnostic = outcome.loginSignal && `extension_${outcome.loginSignal}` as const;
  return {
    query,
    startedAt,
    completedAt,
    results: [{
      supplier: "tecnogarden",
      supplierName: "Tecno Garden",
      query,
      offers,
      status,
      message: outcome.tabReleaseReason ? TAB_RELEASE_MESSAGES[outcome.tabReleaseReason] : message,
      diagnostics: makeLookupDiagnostics(status, [], status === "login_required" ? undefined : outcome.candidateCount,
        loginDiagnostic ?? diagnostic),
      retrievedAt: completedAt,
      run: { method: "chrome_extension", durationMs: outcome.durationMs },
    }],
  };
}
