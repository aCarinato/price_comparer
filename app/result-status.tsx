import { METHODS, SUPPLIERS } from "@/lib/providers/capabilities";
import { confirmedEmpty, permissionDenied } from "@/lib/providers/outcomes";
import type { DisplaySupplierLookupResult, LookupDiagnosticCode, LookupPhaseName } from "@/lib/suppliers/types";
import styles from "./page.module.css";

const STATUS_LABELS: Record<DisplaySupplierLookupResult["status"], string> = {
  success: "Ricerca completata",
  partial: "Risultato parziale",
  no_matches: "Nessun risultato",
  login_required: "Accesso richiesto",
  access_unverified: "Accesso da verificare",
  timeout: "Tempo scaduto",
  access_blocked: "Accesso bloccato",
  navigation_error: "Errore di navigazione",
  extraction_error: "Esito non verificato",
  configuration_error: "Configurazione mancante",
  agent_error: "Errore dell'agente",
};

const PHASE_LABELS: Record<LookupPhaseName, string> = {
  browser_startup: "Avvio browser",
  session_check: "Verifica sessione",
  search_navigation: "Ricerca",
  agent_navigation: "Navigazione AI",
  product_extraction: "Dettagli prodotti",
};

const DIAGNOSTIC_LABELS: Record<LookupDiagnosticCode, string> = {
  auth_state_missing: "Accesso locale non configurato",
  session_expired: "Sessione scaduta",
  extension_login_required: "Il portale richiede l’accesso",
  extension_login_form: "Modulo di accesso visibile",
  extension_login_link: "Comando «Accedi» visibile",
  extension_http_401: "Il portale richiede l’autenticazione (HTTP 401)",
  access_block_detected: "Blocco di accesso rilevato",
  search_results_confirmed: "Prodotti letti sul sito",
  search_no_matches_confirmed: "Assenza di risultati confermata dal portale",
  search_structure_unrecognized: "Struttura dell'esito non riconosciuta",
  product_filter_no_relevant_offers: "Nessuna offerta pertinente dopo la verifica",
  product_extraction_partial: "Estrazione prodotti parziale",
  product_extraction_failed: "Estrazione prodotti non riuscita",
  browser_unavailable: "Browser locale non disponibile",
  unexpected_lookup_error: "Errore imprevisto del fornitore",
  extension_unavailable: "Estensione Chrome disconnessa",
  extension_invalid_reply: "Risposta dell’estensione non valida",
  extension_permission_denied: "Permesso Chrome non concesso",
  extension_access_unverified: "Accesso Chrome non verificato",
  extension_tab_closed: "Scheda Chrome chiusa",
  extension_tab_released: "Scheda Chrome non più controllata",
  navigation_failed: "Navigazione non completata",
  lookup_timeout: "Limite di tempo raggiunto",
};

function statusLabel(result: DisplaySupplierLookupResult) {
  if (permissionDenied(result)) return "Permesso Chrome richiesto";
  if (result.status === "no_matches" && !confirmedEmpty(result)) return "Nessuna offerta pertinente verificata";
  return STATUS_LABELS[result.status];
}

function RunMetadata({ supplierResult }: { supplierResult: DisplaySupplierLookupResult }) {
  return (
    <div className={styles.runMetadata}>
      {supplierResult.run && <span>Metodo: {METHODS[supplierResult.run.method].label}</span>}
      {supplierResult.run?.model && <span>Modello: {supplierResult.run.model}</span>}
      {supplierResult.run && <span>Tempo: {(supplierResult.run.durationMs / 1000).toFixed(1)} s</span>}
      {supplierResult.run?.method === "agent" && <span>Chiamate API: {supplierResult.run.apiCalls ?? 0}</span>}
      {supplierResult.run?.method === "agent" && <span>Token: {(supplierResult.run.inputTokens ?? 0) + (supplierResult.run.outputTokens ?? 0)}</span>}
      {supplierResult.run?.phases?.map((phase) => (
        <span key={`${phase.name}-${phase.durationMs}`}>
          {PHASE_LABELS[phase.name]}: {(phase.durationMs / 1000).toFixed(1)} s
          {phase.itemCount === undefined ? "" : ` (${phase.itemCount})`}
        </span>
      ))}
      {supplierResult.diagnostics?.map((diagnostic) => (
        <span key={`${diagnostic.code}-${diagnostic.phase ?? "lookup"}`} title={diagnostic.code}>
          Esito tecnico: {DIAGNOSTIC_LABELS[diagnostic.code]}
          {diagnostic.observedCount === undefined ? "" : ` (${diagnostic.observedCount})`}
        </span>
      ))}
    </div>
  );
}

export function TechnicalDetails({ results }: { results: DisplaySupplierLookupResult[] }) {
  if (!results.length) return null;
  return <details className={styles.technicalDetails}>
    <summary>Dettagli tecnici</summary>
    {results.map(result => <div key={result.supplier}>
      <strong>{result.supplierName} · {statusLabel(result)}</strong>
      {result.message && <p>{result.message}</p>}
      <RunMetadata supplierResult={result} />
    </div>)}
  </details>;
}

function partialNote(result: DisplaySupplierLookupResult, alternativeQuery?: string) {
  if (result.supplier !== "granit") return "Verifica i dati mancanti sul portale.";
  const missing = result.offers.filter(offer => offer.incompleteFields.includes("customerPrice")).length;
  const alternative = alternativeQuery && `Nessun risultato per ${result.query}. Granit suggerisce ${alternativeQuery}.`;
  const price = missing && `Prezzo netto non rilevato per ${missing} ${missing === 1 ? "offerta" : "offerte"}.`;
  return [alternative, price].filter(Boolean).join(" ") || "Verifica i riferimenti e i dati sul portale.";
}

export function SupplierStatus({ supplierResult, alternativeQuery, focused }: {
  supplierResult: DisplaySupplierLookupResult; alternativeQuery?: string; focused: boolean;
}) {
  const chromeLookup = supplierResult.run?.method === "chrome_extension";
  const manualSupplier = SUPPLIERS[supplierResult.supplier];
  const krampTabReleased = chromeLookup && supplierResult.supplier === "kramp" &&
    supplierResult.diagnostics?.some(d => d.code === "extension_tab_released");
  const showManualLink = chromeLookup && ["login_required", "access_unverified", "access_blocked",
    "navigation_error", "extraction_error"].includes(supplierResult.status);
  const message = supplierResult.status === "partial" ? partialNote(supplierResult, alternativeQuery)
    : confirmedEmpty(supplierResult) ? undefined : supplierResult.message;
  return <div className={`${styles.supplierStatus} ${styles[supplierResult.status]}`} data-outcome={supplierResult.status}>
    <strong>{!focused && supplierResult.supplierName + ": "}{statusLabel(supplierResult)}</strong>
    {message && <span>{message}{krampTabReleased &&
      " A ricerca terminata, verifica l’accesso e riprova solo con Kramp. Lascia la scheda Kramp in secondo piano. Una nuova ricerca sostituisce i risultati."}</span>}
    {showManualLink && (
      <a href={manualSupplier.url} target="_blank" rel="noopener noreferrer">Apri {manualSupplier.name}</a>
    )}
  </div>;
}
