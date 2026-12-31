import { METHODS, SUPPLIERS } from "@/lib/providers/capabilities";
import { confirmedEmpty, groupOffers, matchSummary, permissionDenied } from "@/lib/providers/outcomes";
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

export function SupplierStatus({ supplierResult, visible }: { supplierResult: DisplaySupplierLookupResult; visible: number }) {
  const groups = groupOffers([supplierResult]);
  const chromeLookup = supplierResult.run?.method === "chrome_extension";
  const manualSupplier = SUPPLIERS[supplierResult.supplier];
  const showManualLink = chromeLookup && ["login_required", "access_unverified", "access_blocked",
    "navigation_error", "extraction_error"].includes(supplierResult.status);
  const label = permissionDenied(supplierResult) ? "Permesso Chrome richiesto"
    : supplierResult.status === "success" && visible < supplierResult.offers.length ? `${visible} di ${supplierResult.offers.length} offerte`
    : supplierResult.status === "success" && supplierResult.offers.length ? matchSummary(groups)
    : supplierResult.status === "no_matches" && !confirmedEmpty(supplierResult) ? "Nessuna offerta pertinente verificata" : STATUS_LABELS[supplierResult.status];
  const compact = chromeLookup || supplierResult.run?.method === "deterministic";
  const foldMetadata = compact && (supplierResult.offers.length > 0 || supplierResult.status === "extraction_error" || supplierResult.status === "no_matches");
  const metadata = supplierResult.run && (
    <div className={styles.runMetadata}>
      <span>Metodo: {METHODS[supplierResult.run.method].label}</span>
      {supplierResult.run.model && <span>Modello: {supplierResult.run.model}</span>}
      <span>Tempo: {(supplierResult.run.durationMs / 1000).toFixed(1)} s</span>
      {supplierResult.run.method === "agent" && <span>Chiamate API: {supplierResult.run.apiCalls ?? 0}</span>}
      {supplierResult.run.method === "agent" && <span>Token: {(supplierResult.run.inputTokens ?? 0) + (supplierResult.run.outputTokens ?? 0)}</span>}
      {supplierResult.run.phases?.map((phase) => (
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
  return (
    <div>
      <div className={`${styles.supplierStatus} ${styles[supplierResult.status]}`} data-outcome={supplierResult.status}>
        <strong>{supplierResult.supplierName}: {label}</strong>
        {supplierResult.message && <span>{supplierResult.message}</span>}
        {showManualLink && (
          <a href={manualSupplier.url} target="_blank" rel="noopener noreferrer">Apri {manualSupplier.name}</a>
        )}
        {foldMetadata && (
          <details className={styles.technicalDetails}>
            <summary>Dettagli tecnici</summary>
            {metadata}
          </details>
        )}
      </div>
      {!foldMetadata && metadata}
    </div>
  );
}
