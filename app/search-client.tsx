"use client";

import Image from "next/image";
import { pilotMode } from "@/lib/app-mode";
import { PilotDiagnostics } from "./pilot-diagnostics";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { atLeastVersion, batchLimit, COMPARISON_VERSION, GRANIT_BATCH_VERSION, LOCAL_SUPPLIERS, METHOD_IDS, METHODS, SUPPLIER_IDS, SUPPLIERS, UNIFIED_VERSION, WINDOW_VERSION, supplierAvailability, type ExecutionMethod } from "@/lib/providers/capabilities";
import { getLocalSessions, updateLocalSession } from "@/lib/providers/local-sessions";
import { cancelBatch, executeSearch, getBatch, searchIssue } from "@/lib/providers/search";
import { confirmedEmpty, groupOffers, matchSummary, permissionDenied, resultHeading } from "@/lib/providers/outcomes";
import { granitProductUrl } from "@/lib/suppliers/granit-site";
import { splitReferences } from "@/lib/suppliers/normalization";
import { parsePartNumberLines } from "@/lib/search-input";
import type { SupplierLoginPublicState as SupplierLoginState } from "@/lib/suppliers/login-manager";
import type { AgentModel, BatchSearchJob, DisplaySupplierLookupResult, LookupDiagnosticCode, LookupPhaseName, MatchKind, Offer, ResultSupplierId, SearchResponse, SupplierId } from "@/lib/suppliers/types";
import { taskResultState, type ChromeBatchView } from "@/lib/extension/batch-protocol";
import { ChromeBatchResults, useChromeBatch } from "./chrome-batch";
import { SearchResults, type ResultTask } from "./search-results";
import { LOGIN_ACTIVE_STATUSES, LocalSessionActions, localSessionBadge, SessionBadge } from "./supplier-session";
import ExtensionConnectionIndicator, { useChromeAccess } from "./extension-connection-indicator";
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

const MATCH_LABELS: Record<MatchKind, string> = {
  exact_reference: "Codice articolo esatto",
  supplier_declared_compatibility: "Compatibilità dichiarata dal fornitore",
  uncertain: "Suggerimento · da verificare",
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

function OfferImage({ offer }: { offer: Offer }) {
  const [failed, setFailed] = useState(false);

  return (
    <span className={styles.offerImage}>
      {offer.imageUrl && !failed ? (
        <Image
          src={offer.imageUrl}
          referrerPolicy="no-referrer"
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
    </span>
  );
}

function OfferCard({ offer, compact }: { offer: Offer; compact: boolean }) {
  const showsGrossAndNet = offer.supplier === "kramp" || offer.supplier === "granit";
  const opensGranitResults = offer.supplier === "granit" && !granitProductUrl(offer.productUrl);
  const alternativeCodes = offer.supplier === "kramp" && offer.rawLabels["Codice alternativo"];
  const originals = alternativeCodes ? splitReferences(offer.rawLabels["Codice originale"] ?? "") : offer.manufacturerReferences;
  const match = <>
    <small className={styles.match} data-match={offer.matchKind}>{MATCH_LABELS[offer.matchKind]}</small>
    {offer.matchKind === "uncertain" && (
      <small className={styles.suggestedRefs}>
        {originals.length ? `Rif. produttore · ${originals.slice(0, 2).join(", ")}` : "Riferimenti produttore non indicati"}
        {originals.length > 2 && ` (+${originals.length - 2})`}
      </small>
    )}
  </>;
  const customerPrice = (
    <strong>
      {offer.customerPrice?.displayed ?? "Non disponibile"}
      {offer.customerPrice && offer.promotion && <> <em className={styles.promo}>Promo</em></>}
    </strong>
  );
  const classification = (
    <span className={`${styles.badge} ${styles[offer.classification]}`}>
      {offer.classification === "original" ? "Originale" : offer.classification === "aftermarket" ? "Aftermarket" : "Tipo non verificato"}
    </span>
  );
  const facts = (
    <>
      <dl className={styles.details}>
        {alternativeCodes ? <>
          <div><dt>Codici originali</dt><dd>{offer.rawLabels["Codice originale"] || "Non indicati"}</dd></div>
          <div><dt>Codici alternativi</dt><dd>{alternativeCodes}</dd></div>
        </> : <div><dt>Riferimenti produttore</dt><dd>{offer.manufacturerReferences.join(", ") || "Non indicati"}</dd></div>}
        <div><dt>Marca prodotto</dt><dd>{offer.productBrand ?? "Non identificata"}</dd></div>
        <div><dt>Natura (dato fornitore)</dt><dd>{offer.classificationLabel}</dd></div>
        <div><dt>Disponibilità</dt><dd>{offer.availabilityText ?? "Non verificata"}</dd></div>
      </dl>
      <div className={styles.commercial}>
        <div><span>{showsGrossAndNet ? "Prezzo lordo mostrato" : "Prezzo di listino"}</span><strong>{offer.listPrice?.displayed ?? "Non disponibile"}</strong></div>
        <div className={styles.customerPrice}><span>{showsGrossAndNet ? "Prezzo netto mostrato" : "Prezzo cliente"}</span>{customerPrice}</div>
        <div><span>IVA</span><strong>{offer.vatLabel}</strong></div>
        <div><span>Confezione / base prezzo</span><strong>{offer.priceBasisLabel}</strong></div>
      </div>
    </>
  );
  const footer = (
    <footer className={styles.offerFooter}>
      <span>Rilevato il {new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "medium" }).format(new Date(offer.retrievedAt))}</span>
      <a href={offer.productUrl} target="_blank" rel="noreferrer">
        {opensGranitResults ? "Apri risultati su Granit" : "Apri prodotto"} <span aria-hidden="true">↗</span>
      </a>
    </footer>
  );

  if (compact) return (
    <details className={styles.offerRow} data-offer={offer.supplierArticleCode}>
      <summary>
        <OfferImage key={offer.imageUrl ?? "senza-immagine"} offer={offer} />
        <span className={styles.articleCode}>
          <strong>{offer.supplierArticleCode}</strong>
          {classification}
        </span>
        <span className={styles.product}>
          <strong>{offer.description}</strong>
          {match}
        </span>
        <span className={styles.availability}>{offer.availabilityText ?? "Disponibilità non verificata"}</span>
        <span className={styles.rowPrice}>
          <small>{showsGrossAndNet ? "Prezzo netto" : "Prezzo cliente"}</small>
          {customerPrice}
        </span>
      </summary>
      <div className={styles.offerExtra}>
        {facts}
        {footer}
      </div>
    </details>
  );

  return (
    <article className={styles.offerCard}>
      <div className={styles.offerTopline}>
        <div><span className={styles.supplier}>{offer.supplierName}</span><span className={styles.code}>Cod. {offer.supplierArticleCode}</span></div>
        {classification}
      </div>
      <div className={styles.offerBody}>
        <OfferImage key={offer.imageUrl ?? "senza-immagine"} offer={offer} />
        <div className={styles.offerContent}>
          <h3>{offer.description}</h3>
          {match}
          {facts}
        </div>
      </div>
      {footer}
    </article>
  );
}

function SupplierResultBlock({ supplierResult }: { supplierResult: DisplaySupplierLookupResult }) {
  const groups = groupOffers([supplierResult]);
  const matches = [...groups.exact_reference, ...groups.supplier_declared_compatibility];
  const suggestions = groups.uncertain;
  const chromeLookup = supplierResult.run?.method === "chrome_extension";
  const manualSupplier = SUPPLIERS[supplierResult.supplier];
  const showManualLink = chromeLookup && ["login_required", "access_unverified", "access_blocked",
    "navigation_error", "extraction_error"].includes(supplierResult.status);
  const label = permissionDenied(supplierResult) ? "Permesso Chrome richiesto"
    : supplierResult.status === "success" && supplierResult.offers.length ? matchSummary(groups)
    : supplierResult.status === "no_matches" && !confirmedEmpty(supplierResult) ? "Nessuna offerta pertinente verificata" : STATUS_LABELS[supplierResult.status];
  const compact = chromeLookup || supplierResult.run?.method === "deterministic";
  const foldMetadata = compact && (supplierResult.offers.length > 0 || supplierResult.status === "extraction_error");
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
  function offerList(offers: Offer[]) {
    return (
      <div className={compact ? styles.offerRows : styles.offerList}>
        {offers.map(offer => (
          <OfferCard compact={compact} key={`${offer.supplier}-${offer.supplierArticleCode}-${offer.productUrl}`} offer={offer} />
        ))}
      </div>
    );
  }
  return (
    <div>
      <div className={`${styles.supplierStatus} ${styles[supplierResult.status]}`} data-suggested={suggestions.length > 0 || undefined}>
        <strong>{supplierResult.supplierName}: {label}</strong>
        {supplierResult.message && <span>{supplierResult.message}</span>}
        {showManualLink && (
          <a href={manualSupplier.url} target="_blank" rel="noreferrer">Apri {manualSupplier.name}</a>
        )}
        {foldMetadata && (
          <details className={styles.technicalDetails}>
            <summary>Dettagli tecnici</summary>
            {metadata}
          </details>
        )}
      </div>
      {!foldMetadata && metadata}
      {matches.length > 0 && offerList(matches)}
      {suggestions.length > 0 && (
        <section className={styles.suggestions} aria-label={`Suggerimenti di ${supplierResult.supplierName}`}>
          <p><strong>Compatibilità con {supplierResult.query} da verificare.</strong>{" "}
            Confronta i riferimenti del produttore prima di ordinare.</p>
          {offerList(suggestions)}
        </section>
      )}
    </div>
  );
}

function SearchResponseBlock({ response }: { response: SearchResponse }) {
  return (
    <section className={styles.results} aria-live="polite">
      <div className={styles.resultsHeader}>
        <div><p className={styles.eyebrow}>Risultati per “{response.query}”</p><h2>{resultHeading(response.results)}</h2></div>
        <span>Una ricerca alla volta</span>
      </div>
      {response.results.map((supplierResult) => (
        <SupplierResultBlock key={supplierResult.supplier} supplierResult={supplierResult} />
      ))}
    </section>
  );
}

function PlaywrightResults({ job, response, partNumbers, suppliers, cancel, clear }: {
  job?: BatchSearchJob;
  response?: SearchResponse;
  partNumbers: string[];
  suppliers: ResultSupplierId[];
  cancel: () => void;
  clear: () => void;
}) {
  // A local batch publishes one whole code at a time. Never use edited form
  // selections to reconstruct a completed search.
  const codes = job?.partNumbers ?? (response ? [response.query] : partNumbers);
  const sites = job?.suppliers ?? response?.results.map(result => result.supplier) ?? suppliers;
  const status = job?.status ?? (response ? "completed" : "running");
  const current = job ? job.currentPartNumber : codes[0];
  const tasks = codes.flatMap(query => {
    const row = job ? job.responses.find(item => item.query === query) : response;
    return sites.map((supplier): ResultTask => {
      const result = row?.results.find(item => item.supplier === supplier);
      const state = result ? taskResultState(result)
        : row || status === "completed" ? "failed"
        : status === "cancelled" ? "cancelled"
        : status === "error" ? "interrupted"
        : current === query ? "running" : "pending";
      return { query, supplier, state, result };
    });
  });
  const active = status === "running" || status === "cancelling";
  const progressNote = job && `${job.completedCount} di ${job.totalCount} codici completati${job.currentPartNumber && active ? ` · Ricerca di ${job.currentPartNumber}` : ""}`;
  return (
    <SearchResults provider="Playwright" partNumbers={codes} tasks={tasks} status={status} progressNote={progressNote}
      action={active
        ? job && <button type="button" disabled={status === "cancelling"} onClick={cancel}>Annulla batch</button>
        : <button type="button" onClick={clear}>Cancella risultati Playwright</button>}
      notice={active ? "Non chiudere la pagina." : job?.status === "error" || job?.status === "cancelled" ? job.message : undefined}
      renderResult={result => <SupplierResultBlock supplierResult={result} />}
    />
  );
}

export default function SearchClient() {
  const [chosenMethod, setMethod] = useState<ExecutionMethod>("deterministic");
  const method = pilotMode ? "chrome_extension" : chosenMethod;
  const [partNumber, setPartNumber] = useState("");
  const [searchNumber, setSearchNumber] = useState(0);
  const [lastSearch, setLastSearch] = useState<{ method: ExecutionMethod; response: SearchResponse }>();
  const response = lastSearch?.method === method ? lastSearch.response : undefined;
  const [batchJob, setBatchJob] = useState<BatchSearchJob>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [agentModel, setAgentModel] = useState<AgentModel>("gpt-6.1-terra");
  const [selected, setSelected] = useState<ResultSupplierId[]>(pilotMode ? [] : LOCAL_SUPPLIERS);
  const [loginStates, setLoginStates] = useState<SupplierLoginState[]>([]);
  const [loginError, setLoginError] = useState<string>();
  const [loginRequest, setLoginRequest] = useState<SupplierId>();
  const isChrome = METHODS[method].authentication === "chrome";
  const chrome = useChromeAccess();
  const unified = isChrome && chrome.version && atLeastVersion(chrome.version, UNIFIED_VERSION);
  const [enabling, setEnabling] = useState<ResultSupplierId>();
  const [progress, setProgress] = useState<{ supplier: ResultSupplierId; completed: DisplaySupplierLookupResult[] }>();
  const running = useRef<string | null>(null);
  const [separateWindow, setSeparateWindow] = useState(pilotMode);
  const restoreForm = useCallback((batch: ChromeBatchView) => {
    setMethod("chrome_extension");
    setPartNumber(batch.partNumbers.join("\n"));
    setSelected(batch.suppliers);
    setSeparateWindow(batch.executionMode === "separate");
  }, []);
  const chromeJob = useChromeBatch(restoreForm, chrome.observe);
  const busy = loading || Boolean(enabling) || Boolean(loginRequest) || chromeJob.active || chromeJob.restoring || chromeJob.changing;

  useEffect(() => {
    if (isChrome || loading || loginRequest || chromeJob.restoring) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function refresh() {
      try {
        const states = await getLocalSessions(signal);
        if (signal.aborted) return;
        setLoginStates(states);
        setLoginError(undefined);
      } catch (caught) {
        if (signal.aborted) return;
        setLoginError(caught instanceof Error ? caught.message : "Stato accessi non disponibile.");
      }
      timer = window.setTimeout(refresh, 2_000);
    }
    timer = window.setTimeout(refresh, 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [isChrome, loading, loginRequest, chromeJob.restoring]);

  const batchId = batchJob?.id;
  const batchStatus = batchJob?.status;
  useEffect(() => {
    if (pilotMode || !batchId || (batchStatus !== "running" && batchStatus !== "cancelling")) return;
    let stopped = false;
    let timer: number;
    const poll = async () => {
      try {
        const job = await getBatch(batchId);
        if (stopped) return;
        setBatchJob(job);
        if (job.status === "running" || job.status === "cancelling") {
          timer = window.setTimeout(poll, 1_000);
          return;
        }
      } catch (caught) {
        if (stopped) return;
        setError(caught instanceof Error ? caught.message : "Stato del batch non disponibile.");
        setBatchJob(current => current && { ...current, status: "error" });
      }
      running.current = null;
      setLoading(false);
    };
    timer = window.setTimeout(poll, 600);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [batchId, batchStatus]);

  async function manageLogin(supplier: SupplierId, action: "POST" | "PUT" | "DELETE") {
    if (pilotMode) return;
    setLoginError(undefined);
    setLoginRequest(supplier);
    try {
      setLoginStates(await updateLocalSession(supplier, action));
    } catch (caught) {
      setLoginError(caught instanceof Error ? caught.message : "Stato accessi non disponibile.");
    } finally {
      setLoginRequest(undefined);
    }
  }

  function loginState(supplier: ResultSupplierId): SupplierLoginState | undefined {
    return loginStates.find((item) => item.supplier === supplier);
  }

  function toggleSupplier(supplier: ResultSupplierId) {
    if (unified && !selected.includes(supplier)) void chrome.verify(supplier);
    setSelected(current => current.includes(supplier)
      ? current.filter(item => item !== supplier) : [...current, supplier]);
    setError(undefined);
  }

  const partNumbers = parsePartNumberLines(partNumber);
  const loginOpen = !isChrome && loginStates.some(item => LOGIN_ACTIVE_STATUSES.has(item.status));
  const loginActive = loginOpen || (!isChrome && loginStates.some(item => item.validity === "checking"));
  // Keep the user's choices across method changes. Only checked, available suppliers run.
  const suppliers = SUPPLIER_IDS.filter(id => selected.includes(id) && !supplierAvailability(id, method, chrome.version));
  const granitBatchAvailable = isChrome && chrome.version && atLeastVersion(chrome.version, GRANIT_BATCH_VERSION);
  const granitBatch = granitBatchAvailable && suppliers.includes("granit") && partNumbers.length > 1;
  const input = { method, suppliers, partNumbers, agentModel, separateWindow, extensionVersion: chrome.version };
  const canEnableSites = isChrome && chrome.version && atLeastVersion(chrome.version, COMPARISON_VERSION);
  const needsPermission = canEnableSites && suppliers.some(id => !chrome.permissions[id]);
  const issue = searchIssue(input);
  const restricted = SUPPLIER_IDS.filter(id => unified && chrome.sessions[id]?.status === "access_restricted");
  const hasRestriction = restricted.some(id => suppliers.includes(id));
  const blocked = (pilotMode && !chrome.version) || busy || chrome.checking || hasRestriction || (isChrome && chromeJob.disconnected) || loginActive || Boolean(issue) || Boolean(needsPermission);

  async function enableSupplier(supplier: ResultSupplierId) {
    if (busy || chrome.checking || running.current) return;
    setError(undefined);
    setEnabling(supplier);
    try {
      if (!await chrome.enable(supplier)) setError(`Permesso non concesso per ${SUPPLIERS[supplier].name}. Riprova o deseleziona il fornitore.`);
    } catch (caught) {
      setError(!pilotMode && caught instanceof Error ? caught.message : "Verifica dei permessi non riuscita. Riprova in Chrome.");
      chrome.refresh();
    } finally {
      setEnabling(undefined);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || running.current) return;
    running.current = "submitting";
    setSearchNumber(number => number + 1);
    setLoading(true);
    setError(undefined);
    setLastSearch(undefined);
    setBatchJob(undefined);
    try {
      const result = await executeSearch(input, (supplier, completed) => setProgress({ supplier, completed }));
      if ("batchId" in result) {
        if (!chrome.version) throw new Error("Estensione non connessa.");
        chromeJob.follow(result, chrome.version);
      } else if ("id" in result) {
        setBatchJob(result);
        if (result.status === "running" || result.status === "cancelling") {
          running.current = result.id;
          return;
        }
      } else {
        setLastSearch({ method, response: result });
        if (isChrome && result.results.some(item => permissionDenied(item) ||
            item.diagnostics?.some(diagnostic => ["extension_unavailable", "extension_invalid_reply"].includes(diagnostic.code)))) {
          chrome.refresh();
        }
      }
    } catch (caught) {
      setError(!pilotMode && caught instanceof Error ? caught.message : "Ricerca non avviata. Controlla l’estensione, i permessi e le ricerche già in corso.");
      if (isChrome) chrome.refresh();
    }
    running.current = null;
    setProgress(undefined);
    setLoading(false);
  }

  async function requestCancellation() {
    if (!batchJob || batchJob.status !== "running") return;
    const id = batchJob.id;
    try {
      const job = await cancelBatch(id);
      setBatchJob(current => current?.id === id && current.status === "running" ? job : current);
    } catch (caught) {
      if (running.current === id) setError(caught instanceof Error ? caught.message : "Impossibile annullare il batch.");
    }
  }

  return (
    <>
      <ExtensionConnectionIndicator connection={chrome.connection} disconnected={chromeJob.disconnected} refresh={chrome.refresh} disabled={busy || chrome.checking} />
      {pilotMode && <PilotDiagnostics
        batch={chromeJob.batch} recovered={chromeJob.recovered} disconnected={chromeJob.disconnected}
        connection={chrome.connection} suppliers={selected} codeCount={partNumbers.length}
        separate={separateWindow} permissions={chrome.permissions} sessions={chrome.sessions}
        problem={Boolean(error || chromeJob.error)} />}
      <section className={styles.searchPanel} aria-labelledby="search-title">
        <div className={styles.panelHeader}>
          <div><p className={styles.eyebrow}>Confronto fornitori</p><h2 id="search-title">Cerca ricambi</h2></div>
          {!pilotMode && <span className={styles.localPill}>Solo locale</span>}
        </div>
        <form onSubmit={handleSubmit} className={styles.form}>
          {!pilotMode && <fieldset>
            <legend>Metodo di ricerca</legend>
            <div className={styles.methodGrid}>
              {METHOD_IDS.map(id => (
                <label key={id} className={`${styles.methodCard} ${method === id ? styles.methodSelected : ""}`}>
                  <input type="radio" name="method" value={id} checked={method === id}
                    disabled={busy || chrome.checking || loginOpen || (id === "chrome_extension" && chrome.connection.status === "checking")}
                    onChange={() => {
                      setMethod(id);
                      setError(undefined);
                      if (id === "chrome_extension") {
                        if (chrome.version && atLeastVersion(chrome.version, UNIFIED_VERSION)) {
                          for (const site of selected) void chrome.verify(site);
                        } else chrome.refresh();
                      }
                    }}
                  />
                  <span><strong>{METHODS[id].label}</strong><small>{METHODS[id].description}</small></span>
                </label>
              ))}
            </div>
          </fieldset>}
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
          <fieldset>
            <legend>Fornitori</legend>
            <div className={styles.supplierGrid}>
              {SUPPLIER_IDS.map(id => {
                const supplier = SUPPLIERS[id];
                const unavailable = supplierAvailability(id, method, chrome.version);
                const local = !isChrome ? loginState(id) : undefined;
                const signingIn = local && LOGIN_ACTIVE_STATUSES.has(local.status);
                const showLocal = !isChrome && (suppliers.includes(id) || signingIn);
                const permission = chrome.permissions[id];
                const showSession = unified && permission && suppliers.includes(id);
                const session = chrome.sessions[id]?.status;
                const hint = isChrome && chrome.connection.status === "checking" ? "Verifica in corso…" : unavailable || (isChrome
                  ? !canEnableSites ? "Permesso richiesto all’avvio"
                    : permission === undefined ? "Verifica permesso…" : permission ? "Sito abilitato" : "Permesso richiesto"
                  : "Non selezionato");
                return (
                  <div key={id} className={styles.supplierOption}>
                    <label className={styles.checkbox}>
                      <input type="checkbox" checked={suppliers.includes(id)} onChange={() => toggleSupplier(id)}
                        disabled={busy || Boolean(unavailable)} />
                      <span>
                        <strong>{supplier.name}</strong>
                        {showSession ? <SessionBadge {...chrome.sessions[id]} />
                          : showLocal ? <SessionBadge {...localSessionBadge(local)} /> : <small>{hint}</small>}
                        {isChrome && supplier.foreground && (!pilotMode || unified) && <small>{granitBatchAvailable
                          ? "Più codici in finestra separata" : "In primo piano · solo un codice"}</small>}
                      </span>
                    </label>
                    {showLocal && local && (
                      <LocalSessionActions state={local} busy={busy} loginActive={loginActive} manage={manageLogin} />
                    )}
                    {showSession && session !== "authenticated" && (
                      <div className={styles.sessionActions}>
                        <button type="button" disabled={busy || session === "checking"}
                          aria-label={`${session ? "Ricontrolla" : "Verifica"} accesso ${supplier.name}`} onClick={() => void chrome.verify(id, true)}>
                          {session === "checking" ? "Verifica…" : session ? "Ricontrolla" : "Verifica"}
                        </button>
                        {!busy && session === "login_required" && (
                          <a href={supplier.url} target="_blank" rel="noreferrer" aria-label={`Accedi a ${supplier.name}`}>Accedi ↗</a>
                        )}
                        {!busy && (session === "unknown" || session === "access_restricted") && (
                          <a href={supplier.url} target="_blank" rel="noreferrer" aria-label={`Apri sito di ${supplier.name}`}>Apri sito ↗</a>
                        )}
                      </div>
                    )}
                    {isChrome && !unavailable && permission === false && (
                      <button type="button" disabled={busy || chrome.checking} onClick={() => void enableSupplier(id)}>
                        {enabling === id ? "Conferma in Chrome…" : `Abilita ${supplier.name}`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {!isChrome && loginError && <div className={`${styles.notice} ${styles.error}`} role="alert">{loginError}</div>}
            {!isChrome && loginStates.some(state => suppliers.includes(state.supplier) &&
              (!state.configured || state.validity === "expired" || state.validity === "unknown")) && (
              <p className={styles.accessIntro}>Inserisci le credenziali solo nel portale del fornitore. Playwright verifica e salva l’accesso automaticamente.</p>
            )}
            {isChrome && (!pilotMode || unified) && (
              <div className={styles.accessIntro}>
                {unified ? <>
                  {!busy && suppliers.some(id => chrome.permissions[id] && chrome.sessions[id]?.status === "login_required") && (
                    <p>Dopo l’accesso premi «Ricontrolla» sul fornitore indicato come «Non connesso».</p>
                  )}
                  {pilotMode && !suppliers.length && <p>Seleziona i fornitori e abilita i siti richiesti.</p>}
                  {pilotMode && !busy && suppliers.some(id => chrome.permissions[id] && !chrome.sessions[id]) &&
                    <p>Premi «Verifica» per controllare l’accesso prima della ricerca.</p>}
                  {hasRestriction && <p role="alert">Accesso bloccato. Controlla il portale prima di verificare di nuovo o deseleziona il fornitore.</p>}
                  {chromeJob.batch && !busy && <p>Una nuova ricerca sostituisce i risultati attuali.</p>}
                </> : <p>Accedi ai portali nel tuo profilo Chrome. {partNumbers.length > 1
                  ? "Lascia le schede di lavoro in background e usa gli stessi account. Se chiudi la scheda dell’app, la ricerca si ferma e perdi i risultati."
                  : "L’estensione verifica l’accesso durante la ricerca, un fornitore alla volta."}</p>}
                {needsPermission && <p>Abilita i siti selezionati o deseleziona quelli che vuoi escludere.</p>}
                {partNumbers.length <= 1 && suppliers.some(id => SUPPLIERS[id].foreground) && (
                  <p><strong>Lascia Granit in primo piano</strong> fino al termine della ricerca.
                    {unified && separateWindow && " Non ridurre a icona la finestra separata."}
                    {" "}Se mancano tutti i prezzi, la scheda resta aperta.</p>
                )}
              </div>
            )}
          </fieldset>
          {isChrome && (unified || (!pilotMode && partNumbers.length > 1)) && (
            <fieldset className={styles.executionMode} disabled={busy}>
              <legend>Finestra di ricerca{!pilotMode && " · test"}</legend>
              <label>
                <input type="radio" name="execution" checked={!separateWindow} onChange={() => setSeparateWindow(false)} />
                Finestra attuale
              </label>
              <label>
                <input type="radio" name="execution" checked={separateWindow} onChange={() => setSeparateWindow(true)}
                  disabled={!chrome.version || !atLeastVersion(chrome.version, WINDOW_VERSION)} />
                Finestra separata
              </label>
              <p>{!chrome.version || !atLeastVersion(chrome.version, WINDOW_VERSION)
                ? `La finestra separata richiede l’estensione ${WINDOW_VERSION} o successiva.`
                : separateWindow
                  ? "Tieni aperte questa pagina e la finestra separata. Non cambiare né ricaricare le schede di ricerca."
                  : granitBatch ? "Con Granit e più codici scegli «Finestra separata»."
                    : "Tieni aperta questa pagina e lascia le schede dei fornitori in background, tranne Granit."}</p>
              {granitBatch && separateWindow && (
                <p><strong>{pilotMode ? "Granit passa in primo piano." : "Batch Granit sperimentale."}</strong> Lascia visibile la finestra separata.</p>
              )}
            </fieldset>
          )}
          <label htmlFor="part-number">Codici produttore</label>
          <div className={styles.searchRow}>
            <textarea
              id="part-number"
              name={pilotMode ? undefined : "partNumber"}
              value={partNumber}
              onChange={event => {
                setPartNumber(event.target.value);
                setError(undefined);
              }}
              placeholder={METHODS[method].batch ? "Un codice per riga\nEs. 698369\n35061504" : "Es. 698369"}
              maxLength={650}
              rows={4}
              autoComplete="off"
              required
              disabled={busy}
              aria-describedby="search-hint"
            />
            <button type="submit" disabled={blocked}>
              {loading || chromeJob.active ? "Ricerca in corso…"
                : partNumbers.length > 1 && METHODS[method].batch ? `Cerca ${partNumbers.length} codici` : "Cerca offerte"}
            </button>
          </div>
          <p className={styles.inputHint} id="search-hint" role="status">
            {partNumbers.length > 0 && issue && !(isChrome && chrome.connection.status === "checking") ? issue : METHODS[method].batch
              ? `Un codice per riga, massimo ${batchLimit(method, chrome.version, suppliers)}. I duplicati identici vengono cercati una sola volta.`
              : "Un solo codice. Per la ricerca multipla seleziona Playwright."}
          </p>
        </form>
      </section>
      {loading && method !== "deterministic" && (
        <div className={styles.notice} role="status">
          <span className={styles.spinner} aria-hidden="true" />
          {isChrome ? progress
            ? `Chrome · ${progress.completed.length + 1} di ${suppliers.length} · ${SUPPLIERS[progress.supplier].name} in corso…`
            : "Preparazione del confronto in Chrome…"
            : "La ricerca agente può richiedere fino a 120 secondi e usa l'API OpenAI."} Non chiudere la pagina.
        </div>
      )}
      {progress?.completed.map(result => <SupplierResultBlock key={result.supplier} supplierResult={result} />)}
      {error && <div className={`${styles.notice} ${styles.error}`} role="alert">{error}</div>}
      {chromeJob.error && <div className={`${styles.notice} ${styles.error}`} role="alert">{chromeJob.error}
        {chromeJob.disconnected && <button type="button" disabled={busy} onClick={chromeJob.retry}>Riconnetti ricerca</button>}
      </div>}
      {method === "deterministic" && (loading || response || batchJob) && (
        <PlaywrightResults key={searchNumber} job={batchJob} response={response} partNumbers={partNumbers} suppliers={suppliers}
          cancel={requestCancellation} clear={() => { setBatchJob(undefined); setLastSearch(undefined); setError(undefined); }} />
      )}
      {method !== "deterministic" && response && <SearchResponseBlock response={response} />}
      {isChrome && chromeJob.batch && (
        <ChromeBatchResults key={chromeJob.batch.batchId} batch={chromeJob.batch} version={chromeJob.version}
          disconnected={chromeJob.disconnected}
          changing={chromeJob.changing || chromeJob.disconnected || loading || Boolean(enabling) || chrome.checking}
          restricted={restricted} change={chromeJob.change}
          renderResult={result => <SupplierResultBlock key={result.supplier} supplierResult={result} />} />
      )}
    </>
  );
}
