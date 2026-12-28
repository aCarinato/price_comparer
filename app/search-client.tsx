"use client";

import Image from "next/image";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  searchErrezetaInChrome, searchGranitInChrome, searchKrampInChrome, searchTecnoGardenInChrome,
  supportsErrezetaLookup, supportsGranitLookup, supportsKrampLookup, supportsTecnoGardenLookup, type ExtensionConnectionResult,
} from "@/lib/extension/client";
import { ERREZETA_BASE_URL } from "@/lib/suppliers/errezeta-site";
import { KRAMP_SHOP_URL } from "@/lib/suppliers/kramp-site";
import { GRANIT_BASE_URL, granitProductUrl } from "@/lib/suppliers/granit-site";
import { isValidPartNumber, MAX_BATCH_CODES, parsePartNumberLines } from "@/lib/search-input";
import { TECNO_GARDEN_BASE_URL } from "@/lib/suppliers/tecnogarden-site";
import type { AgentModel, BatchSearchJob, DisplaySupplierLookupResult, LookupDiagnosticCode, LookupMethod, LookupPhaseName, MatchKind, Offer, SearchResponse, SupplierId } from "@/lib/suppliers/types";
import ExtensionConnectionIndicator from "./extension-connection-indicator";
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
  extraction_error: "Errore di estrazione",
  configuration_error: "Configurazione mancante",
  agent_error: "Errore dell'agente",
};

const MATCH_LABELS: Record<MatchKind, string> = {
  exact_reference: "Riferimento esatto",
  supplier_declared_compatibility: "Compatibilità dichiarata dal fornitore",
  uncertain: "Corrispondenza da verificare",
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
  access_block_detected: "Blocco di accesso rilevato",
  search_results_confirmed: "Risultati della ricerca confermati",
  search_no_matches_confirmed: "Assenza di risultati confermata dal portale",
  search_structure_unrecognized: "Struttura dell'esito non riconosciuta",
  product_filter_no_relevant_offers: "Nessuna offerta pertinente dopo la verifica",
  product_extraction_partial: "Estrazione prodotti parziale",
  product_extraction_failed: "Estrazione prodotti non riuscita",
  browser_unavailable: "Browser locale non disponibile",
  extension_permission_denied: "Permesso Chrome non concesso",
  extension_access_unverified: "Accesso Chrome non verificato",
  extension_tab_closed: "Scheda Chrome chiusa",
  extension_tab_released: "Scheda Chrome non più controllata",
  navigation_failed: "Navigazione non completata",
  lookup_timeout: "Limite di tempo raggiunto",
};

type SupplierLoginStatus =
  | "idle"
  | "opening_browser"
  | "waiting_for_login"
  | "verifying"
  | "success"
  | "error";

interface SupplierLoginState {
  supplier: SupplierId;
  status: SupplierLoginStatus;
  configured: boolean;
  validity: "unknown" | "checking" | "valid" | "expired";
  message: string;
  lastVerifiedAt?: string;
}

type ChromeSupplier = "tecnogarden" | "granit" | "errezeta" | "kramp";

const LOGIN_ACTIVE_STATUSES = new Set<SupplierLoginStatus>([
  "opening_browser",
  "waiting_for_login",
  "verifying",
]);

const SUPPLIER_NAMES: Record<SupplierId, string> = {
  tecnogarden: "Tecno Garden",
  errezeta: "Errezeta Garden",
  kramp: "Kramp",
};

const SUPPLIERS = ["tecnogarden", "errezeta", "kramp"] as const satisfies readonly SupplierId[];
const CHROME_SUPPLIER_LINKS: Partial<Record<DisplaySupplierLookupResult["supplier"], { name: string; url: string }>> = {
  granit: { name: "Granit", url: GRANIT_BASE_URL },
  tecnogarden: { name: "Tecno Garden", url: TECNO_GARDEN_BASE_URL },
  errezeta: { name: "Errezeta Garden", url: ERREZETA_BASE_URL },
  kramp: { name: "Kramp", url: KRAMP_SHOP_URL },
};

function OfferImage({ offer }: { offer: Offer }) {
  const [failed, setFailed] = useState(false);

  return (
    <div className={styles.offerImage}>
      {offer.imageUrl && !failed ? (
        <Image
          src={offer.imageUrl}
          alt={`Immagine prodotto ${offer.supplierArticleCode}`}
          fill
          sizes="(max-width: 720px) 100vw, 168px"
          className={styles.offerImageContent}
          onError={() => setFailed(true)}
          unoptimized
        />
      ) : (
        <span>Immagine non disponibile</span>
      )}
    </div>
  );
}

function OfferCard({ offer }: { offer: Offer }) {
  const showsGrossAndNet = offer.supplier === "kramp" || offer.supplier === "granit";
  const opensGranitResults = offer.supplier === "granit" && !granitProductUrl(offer.productUrl);
  return (
    <article className={styles.offerCard}>
      <div className={styles.offerTopline}>
        <div><span className={styles.supplier}>{offer.supplierName}</span><span className={styles.code}>Cod. {offer.supplierArticleCode}</span></div>
        <span className={`${styles.badge} ${styles[offer.classification]}`}>
          {offer.classification === "original" ? "Originale" : offer.classification === "aftermarket" ? "Aftermarket" : "Tipo non verificato"}
        </span>
      </div>
      <div className={styles.offerBody}>
        <OfferImage key={offer.imageUrl ?? "senza-immagine"} offer={offer} />
        <div className={styles.offerContent}>
          <h3>{offer.description}</h3>
          <p className={styles.match}>{MATCH_LABELS[offer.matchKind]}</p>
          <dl className={styles.details}>
            <div><dt>Riferimenti produttore</dt><dd>{offer.manufacturerReferences.join(", ") || "Non indicati"}</dd></div>
            <div><dt>Marca prodotto</dt><dd>{offer.productBrand ?? "Non identificata"}</dd></div>
            <div><dt>Natura (dato fornitore)</dt><dd>{offer.classificationLabel}</dd></div>
            <div><dt>Disponibilità</dt><dd>{offer.availabilityText ?? "Non verificata"}</dd></div>
          </dl>
          <div className={styles.commercial}>
            <div><span>{showsGrossAndNet ? "Prezzo lordo mostrato" : "Prezzo di listino"}</span><strong>{offer.listPrice?.displayed ?? "Non disponibile"}</strong></div>
            <div className={styles.customerPrice}><span>{showsGrossAndNet ? "Prezzo netto mostrato" : "Prezzo cliente"}</span><strong>{offer.customerPrice?.displayed ?? "Non disponibile"}</strong></div>
            <div><span>IVA</span><strong>{offer.vatLabel}</strong></div>
            <div><span>Confezione / base prezzo</span><strong>{offer.priceBasisLabel}</strong></div>
          </div>
        </div>
      </div>
      <footer className={styles.offerFooter}>
        <span>Rilevato il {new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "medium" }).format(new Date(offer.retrievedAt))}</span>
        <a href={offer.productUrl} target="_blank" rel="noreferrer">
          {opensGranitResults ? "Apri risultati su Granit" : "Apri prodotto"} <span aria-hidden="true">↗</span>
        </a>
      </footer>
    </article>
  );
}

function SupplierResultBlock({ supplierResult }: { supplierResult: DisplaySupplierLookupResult }) {
  const chromeLookup = supplierResult.run?.method === "chrome_extension";
  const manualSupplier = CHROME_SUPPLIER_LINKS[supplierResult.supplier];
  const showManualLink = chromeLookup && manualSupplier && (
    supplierResult.status === "login_required" || supplierResult.status === "access_unverified" ||
    supplierResult.status === "access_blocked" ||
    ((supplierResult.supplier === "granit" || supplierResult.supplier === "errezeta" || supplierResult.supplier === "kramp") &&
      ["navigation_error", "extraction_error"].includes(supplierResult.status))
  );
  return (
    <div>
      <div className={`${styles.supplierStatus} ${styles[supplierResult.status]}`}>
        <strong>{supplierResult.supplierName}: {STATUS_LABELS[supplierResult.status]}</strong>
        {supplierResult.message && <span>{supplierResult.message}</span>}
        {showManualLink && (
          <a href={manualSupplier.url} target="_blank" rel="noreferrer">Apri {manualSupplier.name}</a>
        )}
      </div>
      {supplierResult.run && (
        <div className={styles.runMetadata}>
          <span>Metodo: {chromeLookup ? "Estensione Chrome" : supplierResult.run.method === "agent" ? "Agente AI" : "Deterministico"}</span>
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
      )}
      <div className={styles.offerList}>{supplierResult.offers.map((offer) => <OfferCard key={`${offer.supplier}-${offer.supplierArticleCode}-${offer.productUrl}`} offer={offer} />)}</div>
    </div>
  );
}

function SearchResponseBlock({ response, showHeader = true }: { response: SearchResponse; showHeader?: boolean }) {
  const offerCount = response.results.reduce((total, item) => total + item.offers.length, 0);
  const [firstResult] = response.results;
  const chromeShop = (firstResult?.supplier === "errezeta" || firstResult?.supplier === "kramp") &&
    firstResult.run?.method === "chrome_extension";
  const singleKramp = response.results.length === 1 && firstResult?.supplier === "kramp";
  const stopped = offerCount === 0 && firstResult?.status !== "no_matches" &&
    (firstResult?.supplier === "granit" || chromeShop || singleKramp);
  const heading = stopped
    ? `Ricerca ${firstResult.supplier === "granit" ? "Granit" : firstResult.supplierName} interrotta`
    : offerCount === 1 ? "1 offerta trovata" : `${offerCount} offerte trovate`;
  return (
    <section className={showHeader ? styles.results : styles.batchTabContent} aria-live="polite">
    <>
      {showHeader && (
        <div className={styles.resultsHeader}>
          <div><p className={styles.eyebrow}>Risultati per “{response.query}”</p><h2>{heading}</h2></div>
          <span>Una ricerca alla volta</span>
        </div>
      )}
      {response.results.map((supplierResult) => (
        <SupplierResultBlock key={supplierResult.supplier} supplierResult={supplierResult} />
      ))}
    </>
    </section>
  );
}

function BatchResultsTabs({ job }: { job: BatchSearchJob }) {
  const [activeQuery, setActiveQuery] = useState(job.responses[0]?.query ?? "");

  const activeIndex = Math.max(0, job.responses.findIndex((item) => item.query === activeQuery));
  const activeResponse = job.responses[activeIndex];

  function selectTab(index: number, focus = false) {
    const normalizedIndex = (index + job.responses.length) % job.responses.length;
    setActiveQuery(job.responses[normalizedIndex].query);
    if (focus) {
      window.requestAnimationFrame(() => {
        document.getElementById(`batch-tab-${job.id}-${normalizedIndex}`)?.focus();
      });
    }
  }

  if (!activeResponse) return null;

  return (
    <section className={styles.batchResults} aria-live="polite">
      <div className={styles.resultsHeader}>
        <div><p className={styles.eyebrow}>Risultati completati</p><h2>{job.completedCount} di {job.totalCount} codici</h2></div>
        <span>Seleziona una scheda per vedere le offerte</span>
      </div>
      <div className={styles.batchTabs} role="tablist" aria-label="Risultati per codice prodotto">
        {job.responses.map((item, index) => {
          const selected = index === activeIndex;
          const offerCount = item.results.reduce((total, result) => total + result.offers.length, 0);
          return (
            <button
              key={item.query}
              type="button"
              role="tab"
              id={`batch-tab-${job.id}-${index}`}
              aria-selected={selected}
              aria-controls={`batch-panel-${job.id}`}
              tabIndex={selected ? 0 : -1}
              className={selected ? styles.batchTabSelected : undefined}
              onClick={() => selectTab(index)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") {
                  event.preventDefault();
                  selectTab(index + 1, true);
                } else if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  selectTab(index - 1, true);
                } else if (event.key === "Home") {
                  event.preventDefault();
                  selectTab(0, true);
                } else if (event.key === "End") {
                  event.preventDefault();
                  selectTab(job.responses.length - 1, true);
                }
              }}
            >
              <span>{item.query}</span>
              <small>{offerCount === 1 ? "1 offerta" : `${offerCount} offerte`}</small>
            </button>
          );
        })}
      </div>
      <div
        className={styles.batchTabPanel}
        role="tabpanel"
        id={`batch-panel-${job.id}`}
        aria-labelledby={`batch-tab-${job.id}-${activeIndex}`}
      >
        <SearchResponseBlock response={activeResponse} showHeader={false} />
      </div>
    </section>
  );
}

export default function SearchClient() {
  const [partNumber, setPartNumber] = useState("");
  const [response, setResponse] = useState<SearchResponse>();
  const [batchJob, setBatchJob] = useState<BatchSearchJob>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [method, setMethod] = useState<LookupMethod>("deterministic");
  const [agentModel, setAgentModel] = useState<AgentModel>("gpt-6.1-terra");
  const [suppliers, setSuppliers] = useState<SupplierId[]>(["tecnogarden", "errezeta", "kramp"]);
  const [loginStates, setLoginStates] = useState<SupplierLoginState[]>([]);
  const [loginError, setLoginError] = useState<string>();
  const [loginRequest, setLoginRequest] = useState<SupplierId>();
  const [chromeConnection, setChromeConnection] = useState<ExtensionConnectionResult>();
  const [chromeLoading, setChromeLoading] = useState<ChromeSupplier>();
  const chromeLookupInProgress = useRef(false);

  const refreshLoginStates = useCallback(async () => {
    try {
      const response = await fetch("/api/auth-sessions", { cache: "no-store" });
      const body = await response.json() as { suppliers?: SupplierLoginState[]; error?: string };
      if (!response.ok || !body.suppliers) throw new Error(body.error || "Stato accessi non disponibile.");
      setLoginStates(body.suppliers);
      setLoginError(undefined);
    } catch (caught) {
      setLoginError(caught instanceof Error ? caught.message : "Stato accessi non disponibile.");
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void refreshLoginStates(), 0);
    const interval = window.setInterval(() => void refreshLoginStates(), 2_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [refreshLoginStates]);

  useEffect(() => {
    if (!batchJob || !["running", "cancelling"].includes(batchJob.status)) return;
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const result = await fetch(`/api/batch-search?id=${encodeURIComponent(batchJob.id)}`, {
          cache: "no-store",
        });
        const body = await result.json() as { job?: BatchSearchJob; error?: string };
        if (!result.ok || !body.job) throw new Error(body.error || "Stato del batch non disponibile.");
        if (stopped) return;
        setBatchJob(body.job);
        if (["completed", "cancelled", "error"].includes(body.job.status)) {
          setLoading(false);
          void refreshLoginStates();
          return;
        }
        timer = window.setTimeout(() => void poll(), 1_000);
      } catch (caught) {
        if (stopped) return;
        setError(caught instanceof Error ? caught.message : "Stato del batch non disponibile.");
        setLoading(false);
      }
    };
    timer = window.setTimeout(() => void poll(), 600);
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [batchJob, refreshLoginStates]);

  async function startLogin(supplier: SupplierId) {
    setLoginError(undefined);
    setLoginRequest(supplier);
    try {
      const response = await fetch("/api/auth-sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplier }),
      });
      const body = await response.json() as { suppliers?: SupplierLoginState[]; error?: string };
      if (!response.ok) throw new Error(body.error || "Impossibile aprire la procedura di accesso.");
      if (body.suppliers) setLoginStates(body.suppliers);
    } catch (caught) {
      setLoginError(caught instanceof Error ? caught.message : "Impossibile aprire la procedura di accesso.");
    } finally {
      setLoginRequest(undefined);
    }
  }

  async function verifySession(supplier: SupplierId) {
    setLoginError(undefined);
    setLoginRequest(supplier);
    try {
      const response = await fetch("/api/auth-sessions", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplier }),
      });
      const body = await response.json() as { suppliers?: SupplierLoginState[]; error?: string };
      if (!response.ok) throw new Error(body.error || "Impossibile verificare la sessione.");
      if (body.suppliers) setLoginStates(body.suppliers);
    } catch (caught) {
      setLoginError(caught instanceof Error ? caught.message : "Impossibile verificare la sessione.");
    } finally {
      setLoginRequest(undefined);
    }
  }

  async function cancelLogin() {
    setLoginError(undefined);
    try {
      const response = await fetch("/api/auth-sessions", { method: "DELETE" });
      const body = await response.json() as { suppliers?: SupplierLoginState[]; error?: string };
      if (!response.ok) throw new Error(body.error || "Impossibile annullare la procedura.");
      if (body.suppliers) setLoginStates(body.suppliers);
    } catch (caught) {
      setLoginError(caught instanceof Error ? caught.message : "Impossibile annullare la procedura.");
    }
  }

  function loginState(supplier: SupplierId): SupplierLoginState | undefined {
    return loginStates.find((item) => item.supplier === supplier);
  }

  function toggleSupplier(supplier: SupplierId) {
    setSuppliers((current) =>
      current.includes(supplier)
        ? current.filter((item) => item !== supplier)
        : [...current, supplier],
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || chromeLookupInProgress.current) return;
    const partNumbers = parsePartNumberLines(partNumber);
    setError(undefined);
    setResponse(undefined);
    setBatchJob(undefined);
    if (partNumbers.length === 0) {
      setError("Inserisci almeno un codice prodotto.");
      return;
    }
    if (partNumbers.length > MAX_BATCH_CODES) {
      setError(`Puoi cercare al massimo ${MAX_BATCH_CODES} codici per volta.`);
      return;
    }
    if (partNumbers.length > 1 && method === "agent") {
      setError("La ricerca multipla è disponibile soltanto con l'adapter deterministico.");
      return;
    }
    setLoading(true);
    try {
      if (partNumbers.length > 1) {
        const result = await fetch("/api/batch-search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ partNumbers, suppliers }),
        });
        const body = await result.json() as { job?: BatchSearchJob; error?: string };
        if (!result.ok || !body.job) throw new Error(body.error || "Impossibile avviare il batch.");
        setBatchJob(body.job);
        return;
      }
      const result = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ partNumber: partNumbers[0], suppliers, method, agentModel }),
      });
      const body = (await result.json()) as SearchResponse | { error?: string };
      if (!result.ok) throw new Error("error" in body && body.error ? body.error : "La ricerca non è riuscita.");
      setResponse(body as SearchResponse);
      void refreshLoginStates();
      setLoading(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "La ricerca non è riuscita.");
      setLoading(false);
    }
  }

  async function cancelBatch() {
    if (!batchJob || batchJob.status !== "running") return;
    try {
      const result = await fetch(`/api/batch-search?id=${encodeURIComponent(batchJob.id)}`, {
        method: "DELETE",
      });
      const body = await result.json() as { job?: BatchSearchJob; error?: string };
      if (!result.ok || !body.job) throw new Error(body.error || "Impossibile annullare il batch.");
      setBatchJob(body.job);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossibile annullare il batch.");
    }
  }

  const partNumbers = parsePartNumberLines(partNumber);
  const loginActive = loginStates.some(
    (item) => LOGIN_ACTIVE_STATUSES.has(item.status) || item.validity === "checking",
  );
  const chromeCode = partNumbers.length === 1 && isValidPartNumber(partNumbers[0]) ? partNumbers[0] : undefined;
  const tecnoChromeReady = chromeConnection?.status === "connected" && supportsTecnoGardenLookup(chromeConnection.extensionVersion);
  const granitChromeReady = chromeConnection?.status === "connected" && supportsGranitLookup(chromeConnection.extensionVersion);
  const errezetaChromeReady = chromeConnection?.status === "connected" && supportsErrezetaLookup(chromeConnection.extensionVersion);
  const krampChromeReady = chromeConnection?.status === "connected" && supportsKrampLookup(chromeConnection.extensionVersion);
  const granitForeground = chromeConnection?.status === "connected" && supportsGranitLookup(chromeConnection.extensionVersion, true);

  async function handleChromeLookup(supplier: ChromeSupplier) {
    const ready = { tecnogarden: tecnoChromeReady, granit: granitChromeReady, errezeta: errezetaChromeReady, kramp: krampChromeReady }[supplier];
    if (!chromeCode || !ready || loading || loginActive || loginRequest || chromeLookupInProgress.current) return;
    chromeLookupInProgress.current = true;
    setChromeLoading(supplier);
    setLoading(true);
    setError(undefined);
    setResponse(undefined);
    setBatchJob(undefined);
    try {
      const lookup = {
        tecnogarden: searchTecnoGardenInChrome,
        granit: (code: string) => searchGranitInChrome(code, granitForeground),
        errezeta: searchErrezetaInChrome,
        kramp: searchKrampInChrome,
      }[supplier];
      setResponse(await lookup(chromeCode));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Impossibile completare la ricerca in Chrome.");
    } finally {
      chromeLookupInProgress.current = false;
      setChromeLoading(undefined);
      setLoading(false);
    }
  }

  return (
    <>
      <ExtensionConnectionIndicator onResult={process.env.NODE_ENV === "development" ? setChromeConnection : undefined} />
      <section className={styles.accessPanel} aria-labelledby="access-title">
        <div className={styles.panelHeader}>
          <div><p className={styles.eyebrow}>Sessioni fornitori</p><h2 id="access-title">Gestione accessi</h2></div>
          <span className={styles.localPill}>Credenziali solo nel sito</span>
        </div>
        <p className={styles.accessIntro}>Lo stato viene verificato automaticamente. Apri il browser di accesso solo quando la sessione risulta scaduta; le credenziali restano sempre nel portale del fornitore.</p>
        <div className={styles.accessGrid}>
          {SUPPLIERS.map((supplier) => {
            const state = loginState(supplier);
            const active = state ? LOGIN_ACTIVE_STATUSES.has(state.status) : false;
            const checking = state?.validity === "checking";
            const verifiedTime = state?.lastVerifiedAt
              ? new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit" }).format(new Date(state.lastVerifiedAt))
              : undefined;
            const statusLabel = active
              ? state?.message
              : checking
                ? "Verifica della sessione in corso…"
                : state?.validity === "valid"
                  ? `Accesso attivo${verifiedTime ? ` · verificato alle ${verifiedTime}` : ""}.`
                  : state?.validity === "expired"
                    ? "Sessione scaduta. Accedi di nuovo."
                    : state?.status === "error"
                      ? state.message
                      : state?.configured
                        ? state.message === "Nessuna procedura di accesso in corso."
                          ? "Sessione salvata, validità da verificare."
                          : state.message
                        : "Accesso non ancora configurato.";
            const statusTone = state?.validity === "valid"
              ? styles.accessStatusValid
              : state?.validity === "expired" || state?.status === "error"
                ? styles.accessStatusError
                : "";
            const actionLabel = active
              ? "Annulla"
              : checking
                ? "Verifica in corso…"
                : !state?.configured || state.validity === "expired"
                  ? state?.configured ? "Accedi di nuovo" : "Configura accesso"
                  : state.validity === "valid" ? "Verifica ora" : "Verifica sessione";
            return (
              <article className={styles.accessCard} key={supplier}>
                <div>
                  <strong>{SUPPLIER_NAMES[supplier]}</strong>
                  <span className={`${styles.accessStatus} ${statusTone}`} role="status">
                    {(active || checking) && <span className={styles.spinner} aria-hidden="true" />}
                    {!active && !checking && <span className={styles.statusDot} aria-hidden="true" />}
                    {statusLabel}
                  </span>
                </div>
                <div className={styles.accessActions}>
                  <button
                    type="button"
                    onClick={() => {
                      if (active) void cancelLogin();
                      else if (!state?.configured || state.validity === "expired") void startLogin(supplier);
                      else void verifySession(supplier);
                    }}
                    disabled={
                      loading ||
                      checking ||
                      Boolean(loginRequest) ||
                      (loginActive && !active)
                    }
                  >
                    {actionLabel}
                  </button>
                  {state?.configured && state.validity === "unknown" && !active && !checking && (
                    <button
                      type="button"
                      className={styles.accessSecondaryAction}
                      onClick={() => void startLogin(supplier)}
                      disabled={loading || Boolean(loginRequest) || loginActive}
                    >
                      Accedi di nuovo
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
        {loginError && <div className={`${styles.notice} ${styles.error}`} role="alert">{loginError}</div>}
      </section>

      <section className={styles.searchPanel} aria-labelledby="search-title">
        <div className={styles.panelHeader}>
          <div><p className={styles.eyebrow}>Ricerca singola o multipla</p><h2 id="search-title">Cerca uno o più ricambi</h2></div>
          <span className={styles.localPill}>Solo locale</span>
        </div>
        <form onSubmit={handleSubmit} className={styles.form}>
          <label htmlFor="part-number">Codici produttore</label>
          <div className={styles.searchRow}>
            <textarea
              id="part-number"
              name="partNumber"
              value={partNumber}
              onChange={(event) => {
                const value = event.target.value;
                setPartNumber(value);
                if (parsePartNumberLines(value).length > 1) setMethod("deterministic");
              }}
              placeholder={"Un codice per riga\nEs. 698369\n35061504"}
              maxLength={650}
              rows={4}
              autoComplete="off"
              required
              disabled={loading}
            />
            <button type="submit" disabled={loading || loginActive || !partNumber.trim() || suppliers.length === 0}>
              {loading
                ? partNumbers.length > 1 ? "Batch in corso…" : "Ricerca in corso…"
                : partNumbers.length > 1 ? `Cerca ${partNumbers.length} codici` : "Cerca offerte"}
            </button>
          </div>
          <p className={styles.inputHint}>Un codice per riga, massimo {MAX_BATCH_CODES}. I duplicati identici vengono cercati una sola volta.</p>
          {process.env.NODE_ENV === "development" && (
            <div className={styles.chromeTest}>
              <button
                type="button"
                onClick={() => void handleChromeLookup("tecnogarden")}
                disabled={!chromeCode || !tecnoChromeReady || loading || loginActive || Boolean(loginRequest)}
              >
                Cerca Tecno Garden in Chrome (test)
              </button>
              <button
                type="button"
                onClick={() => void handleChromeLookup("errezeta")}
                disabled={!chromeCode || !errezetaChromeReady || loading || loginActive || Boolean(loginRequest)}
              >
                Cerca Errezeta Garden in Chrome (test)
              </button>
              <button
                type="button"
                onClick={() => void handleChromeLookup("kramp")}
                disabled={!chromeCode || !krampChromeReady || loading || loginActive || Boolean(loginRequest)}
              >
                Cerca Kramp in Chrome (test)
              </button>
              <button
                type="button"
                onClick={() => void handleChromeLookup("granit")}
                disabled={!chromeCode || !granitChromeReady || loading || loginActive || Boolean(loginRequest)}
              >
                {granitForeground ? "Verifica Granit in scheda visibile (test)" : "Verifica Granit in Chrome (test)"}
              </button>
              <span>{granitForeground
                ? "Lascia Granit in primo piano durante la verifica. Se mancano i prezzi, la scheda resta aperta."
                : granitChromeReady
                  ? "Un solo codice, con la sessione del tuo profilo Chrome."
                  : "Tecno Garden richiede almeno la versione 0.2.0. Granit richiede la 0.3.1."}
                {!errezetaChromeReady && " Errezeta Garden richiede almeno la versione 0.4.0."}
                {!krampChromeReady && " Kramp richiede almeno la versione 0.5.0."}</span>
            </div>
          )}
          <fieldset>
            <legend>Fornitori</legend>
            <div className={styles.supplierGrid}>
              <label className={styles.checkbox}>
                <input type="checkbox" checked={suppliers.includes("tecnogarden")} onChange={() => toggleSupplier("tecnogarden")} disabled={loading} />
                <span><strong>Tecno Garden</strong><small>{loginState("tecnogarden")?.validity === "valid" ? "Accesso attivo" : loginState("tecnogarden")?.validity === "expired" ? "Sessione scaduta" : "Stato accesso da verificare"}</small></span>
              </label>
              <label className={styles.checkbox}>
                <input type="checkbox" checked={suppliers.includes("errezeta")} onChange={() => toggleSupplier("errezeta")} disabled={loading} />
                <span><strong>Errezeta Garden</strong><small>{loginState("errezeta")?.validity === "valid" ? "Accesso attivo" : loginState("errezeta")?.validity === "expired" ? "Sessione scaduta" : "Stato accesso da verificare"}</small></span>
              </label>
              <label className={styles.checkbox}>
                <input type="checkbox" checked={suppliers.includes("kramp")} onChange={() => toggleSupplier("kramp")} disabled={loading || method === "agent"} />
                <span><strong>Kramp</strong><small>{method === "agent" ? "Solo adapter deterministico" : loginState("kramp")?.validity === "valid" ? "Accesso attivo" : loginState("kramp")?.validity === "expired" ? "Sessione scaduta" : "Stato accesso da verificare"}</small></span>
              </label>
            </div>
          </fieldset>
          <fieldset>
            <legend>Metodo di ricerca</legend>
            <div className={styles.methodGrid}>
              <label className={`${styles.methodCard} ${method === "deterministic" ? styles.methodSelected : ""}`}>
                <input type="radio" name="method" value="deterministic" checked={method === "deterministic"} onChange={() => setMethod("deterministic")} disabled={loading} />
                <span><strong>Adapter deterministico</strong><small>Playwright e selettori verificati; percorso predefinito.</small></span>
              </label>
              <label className={`${styles.methodCard} ${method === "agent" ? styles.methodSelected : ""}`}>
                <input type="radio" name="method" value="agent" checked={method === "agent"} onChange={() => {
                  setMethod("agent");
                  setSuppliers((current) => current.filter((supplier) => supplier !== "kramp"));
                }} disabled={loading || partNumbers.length > 1} />
                <span><strong>Agente AI sperimentale</strong><small>{partNumbers.length > 1 ? "Non disponibile per la ricerca multipla." : "Il modello guida il browser; i dati finali sono estratti deterministicamente."}</small></span>
              </label>
            </div>
          </fieldset>
          {method === "agent" && (
            <div className={styles.agentOptions}>
              <label htmlFor="agent-model">Modello</label>
              <select id="agent-model" value={agentModel} onChange={(event) => setAgentModel(event.target.value as AgentModel)} disabled={loading}>
                <option value="gpt-6.1-terra">Terra — consigliato per il test</option>
                <option value="gpt-6-astra">Astra — maggiore capacità, costo superiore</option>
              </select>
              <p>Le schermate del browser, inclusi prezzi e contenuti visibili dell&apos;account, vengono inviate all&apos;API OpenAI. Non vengono inviate credenziali e non vengono salvate dall&apos;app.</p>
            </div>
          )}
        </form>
      </section>

      {loading && !batchJob && <div className={styles.notice} role="status"><span className={styles.spinner} aria-hidden="true" />{chromeLoading
        ? `${chromeLoading === "granit" ? "Verifica Granit" : `Ricerca ${SUPPLIER_NAMES[chromeLoading]}`} in Chrome. Conferma il permesso in Chrome se richiesto.`
        : method === "agent" ? "La ricerca agente può richiedere fino a 120 secondi e usa l'API OpenAI." : "La ricerca può richiedere fino a 60 secondi."} Non chiudere la pagina.</div>}
      {batchJob && (
        <div className={styles.batchProgress} role="status">
          <div>
            {(["running", "cancelling"].includes(batchJob.status)) && <span className={styles.spinner} aria-hidden="true" />}
            <div>
              <strong>
                {batchJob.status === "completed"
                  ? "Ricerca multipla completata"
                  : batchJob.status === "cancelled"
                    ? "Ricerca multipla annullata"
                    : batchJob.status === "error"
                      ? "Ricerca multipla interrotta"
                      : batchJob.status === "cancelling"
                        ? "Annullamento in corso…"
                        : `Codice ${Math.min(batchJob.completedCount + 1, batchJob.totalCount)} di ${batchJob.totalCount}`}
              </strong>
              <span>{batchJob.currentPartNumber ? `Ricerca di ${batchJob.currentPartNumber}` : batchJob.message}</span>
            </div>
          </div>
          <progress value={batchJob.completedCount} max={batchJob.totalCount} />
          {batchJob.status === "running" && <button type="button" onClick={() => void cancelBatch()}>Annulla batch</button>}
        </div>
      )}
      {error && <div className={`${styles.notice} ${styles.error}`} role="alert">{error}</div>}
      {response && <SearchResponseBlock response={response} />}
      {batchJob && batchJob.responses.length > 0 && (
        <BatchResultsTabs job={batchJob} />
      )}
    </>
  );
}
