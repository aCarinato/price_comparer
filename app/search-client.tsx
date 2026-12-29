"use client";

import Image from "next/image";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { atLeastVersion, batchLimit, COMPARISON_VERSION, LOCAL_SUPPLIERS, METHOD_IDS, METHODS, SUPPLIER_IDS, SUPPLIERS, WINDOW_VERSION, supplierAvailability, type ExecutionMethod } from "@/lib/providers/capabilities";
import { getLocalSessions, updateLocalSession } from "@/lib/providers/local-sessions";
import { cancelBatch, executeSearch, getBatch, searchIssue } from "@/lib/providers/search";
import { confirmedEmpty, permissionDenied, resultHeading } from "@/lib/providers/outcomes";
import { granitProductUrl } from "@/lib/suppliers/granit-site";
import { parsePartNumberLines } from "@/lib/search-input";
import type { SupplierLoginPublicState as SupplierLoginState, SupplierLoginStatus } from "@/lib/suppliers/login-manager";
import type { AgentModel, BatchSearchJob, DisplaySupplierLookupResult, LookupDiagnosticCode, LookupPhaseName, MatchKind, Offer, ResultSupplierId, SearchResponse, SupplierId } from "@/lib/suppliers/types";
import type { ChromeBatchView } from "@/lib/extension/batch-protocol";
import { ChromeBatchResults, useChromeBatch } from "./chrome-batch";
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
  extension_login_required: "Il portale richiede l’accesso",
  extension_login_form: "Modulo di accesso visibile",
  extension_login_link: "Comando «Accedi» visibile",
  extension_http_401: "Il portale richiede l’autenticazione (HTTP 401)",
  access_block_detected: "Blocco di accesso rilevato",
  search_results_confirmed: "Risultati della ricerca confermati",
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

const LOGIN_ACTIVE_STATUSES = new Set<SupplierLoginStatus>([
  "opening_browser",
  "waiting_for_login",
  "verifying",
]);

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
  const manualSupplier = SUPPLIERS[supplierResult.supplier];
  const showManualLink = chromeLookup && ["login_required", "access_unverified", "access_blocked",
    "navigation_error", "extraction_error"].includes(supplierResult.status);
  const label = permissionDenied(supplierResult) ? "Permesso Chrome richiesto"
    : supplierResult.status === "no_matches" && !confirmedEmpty(supplierResult) ? "Nessuna offerta pertinente verificata" : STATUS_LABELS[supplierResult.status];
  return (
    <div>
      <div className={`${styles.supplierStatus} ${styles[supplierResult.status]}`}>
        <strong>{supplierResult.supplierName}: {label}</strong>
        {supplierResult.message && <span>{supplierResult.message}</span>}
        {showManualLink && (
          <a href={manualSupplier.url} target="_blank" rel="noreferrer">Apri {manualSupplier.name}</a>
        )}
      </div>
      {supplierResult.run && (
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
      )}
      <div className={styles.offerList}>{supplierResult.offers.map((offer) => <OfferCard key={`${offer.supplier}-${offer.supplierArticleCode}-${offer.productUrl}`} offer={offer} />)}</div>
    </div>
  );
}

function SearchResponseBlock({ response, showHeader = true }: { response: SearchResponse; showHeader?: boolean }) {
  const heading = resultHeading(response.results);
  return (
    <section className={showHeader ? styles.results : styles.batchTabContent} aria-live="polite">
      {showHeader && (
        <div className={styles.resultsHeader}>
          <div><p className={styles.eyebrow}>Risultati per “{response.query}”</p><h2>{heading}</h2></div>
          <span>Una ricerca alla volta</span>
        </div>
      )}
      {response.results.map((supplierResult) => (
        <SupplierResultBlock key={supplierResult.supplier} supplierResult={supplierResult} />
      ))}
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
              <small>{resultHeading(item.results)}</small>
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
  const [method, setMethod] = useState<ExecutionMethod>("deterministic");
  const [agentModel, setAgentModel] = useState<AgentModel>("gpt-6.1-terra");
  const [selected, setSelected] = useState<ResultSupplierId[]>(LOCAL_SUPPLIERS);
  const [loginStates, setLoginStates] = useState<SupplierLoginState[]>([]);
  const [loginError, setLoginError] = useState<string>();
  const [loginRequest, setLoginRequest] = useState<SupplierId>();
  const isChrome = METHODS[method].authentication === "chrome";
  const chrome = useChromeAccess(isChrome);
  const [enabling, setEnabling] = useState<ResultSupplierId>();
  const [progress, setProgress] = useState<{ supplier: ResultSupplierId; completed: DisplaySupplierLookupResult[] }>();
  const running = useRef<string | null>(null);
  const [separateWindow, setSeparateWindow] = useState(false);
  const restoreForm = useCallback((batch: ChromeBatchView) => {
    setMethod("chrome_extension");
    setPartNumber(batch.partNumbers.join("\n"));
    setSelected(batch.suppliers);
    setSeparateWindow(batch.executionMode === "separate");
  }, []);
  const chromeJob = useChromeBatch(restoreForm);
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
    if (!batchId || (batchStatus !== "running" && batchStatus !== "cancelling")) return;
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
    setSelected(current => current.includes(supplier)
      ? current.filter(item => item !== supplier) : [...current, supplier]);
    setError(undefined);
  }

  const partNumbers = parsePartNumberLines(partNumber);
  const loginOpen = !isChrome && loginStates.some(item => LOGIN_ACTIVE_STATUSES.has(item.status));
  const loginActive = loginOpen || (!isChrome && loginStates.some(item => item.validity === "checking"));
  // Keep the user's choices across method changes. Only checked, available suppliers run.
  const suppliers = SUPPLIER_IDS.filter(id => selected.includes(id) && !supplierAvailability(id, method, chrome.version));
  const input = { method, suppliers, partNumbers, agentModel, separateWindow, extensionVersion: chrome.version };
  const canEnableSites = isChrome && chrome.version && atLeastVersion(chrome.version, COMPARISON_VERSION);
  const needsPermission = canEnableSites && suppliers.some(id => !chrome.permissions[id]);
  const issue = searchIssue(input);
  const blocked = busy || (isChrome && chromeJob.disconnected) || loginActive || Boolean(issue) || Boolean(needsPermission);

  async function enableSupplier(supplier: ResultSupplierId) {
    if (busy || running.current) return;
    setError(undefined);
    setEnabling(supplier);
    try {
      if (!await chrome.enable(supplier)) setError(`Permesso non concesso per ${SUPPLIERS[supplier].name}. Riprova o deseleziona il fornitore.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Verifica dei permessi non riuscita.");
      chrome.refresh();
    } finally {
      setEnabling(undefined);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || running.current) return;
    running.current = "submitting";
    setLoading(true);
    setError(undefined);
    setResponse(undefined);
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
        setResponse(result);
        if (isChrome && result.results.some(item => permissionDenied(item) ||
            item.diagnostics?.some(diagnostic => ["extension_unavailable", "extension_invalid_reply"].includes(diagnostic.code)))) {
          chrome.refresh();
        }
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "La ricerca non è riuscita.");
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
      <ExtensionConnectionIndicator connection={chrome.connection} refresh={chrome.refresh} disabled={busy} />
      <section className={styles.searchPanel} aria-labelledby="search-title">
        <div className={styles.panelHeader}>
          <div><p className={styles.eyebrow}>Confronto fornitori</p><h2 id="search-title">Cerca ricambi</h2></div>
          <span className={styles.localPill}>Solo locale</span>
        </div>
        <form onSubmit={handleSubmit} className={styles.form}>
          <fieldset>
            <legend>Metodo di ricerca</legend>
            <div className={styles.methodGrid}>
              {METHOD_IDS.map(id => (
                <label key={id} className={`${styles.methodCard} ${method === id ? styles.methodSelected : ""}`}>
                  <input type="radio" name="method" value={id} checked={method === id}
                    disabled={busy || loginOpen}
                    onChange={() => {
                      setMethod(id);
                      setError(undefined);
                      if (id === "chrome_extension") chrome.refresh();
                    }}
                  />
                  <span><strong>{METHODS[id].label}</strong><small>{METHODS[id].description}</small></span>
                </label>
              ))}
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
          <fieldset>
            <legend>Fornitori</legend>
            <div className={styles.supplierGrid}>
              {SUPPLIER_IDS.map(id => {
                const supplier = SUPPLIERS[id];
                const unavailable = supplierAvailability(id, method, chrome.version);
                const validity = !isChrome && !unavailable ? loginState(id)?.validity : undefined;
                const permission = chrome.permissions[id];
                const hint = unavailable || (isChrome
                  ? !canEnableSites ? "Permesso richiesto all’avvio"
                    : permission === undefined ? "Verifica permesso…" : permission ? "Sito abilitato" : "Permesso richiesto"
                  : validity === "valid" ? "Accesso attivo" : validity === "expired" ? "Sessione scaduta" : "Accesso da verificare");
                return (
                  <div key={id} className={styles.supplierOption}>
                    <label className={styles.checkbox}>
                      <input type="checkbox" checked={suppliers.includes(id)} onChange={() => toggleSupplier(id)}
                        disabled={busy || Boolean(unavailable)} />
                      <span>
                        <strong>{supplier.name}</strong>
                        <small>{hint}</small>
                        {isChrome && supplier.foreground && <small>In primo piano · solo un codice</small>}
                      </span>
                    </label>
                    {isChrome && !unavailable && permission === false && (
                      <button type="button" disabled={busy} onClick={() => void enableSupplier(id)}>
                        {enabling === id ? "Conferma in Chrome…" : `Abilita ${supplier.name}`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {isChrome && (
              <div className={styles.accessIntro}>
                <p>Accedi ai portali nel tuo profilo Chrome. {partNumbers.length > 1
                  ? "Lascia le schede di lavoro in background e usa gli stessi account. Se chiudi la scheda dell’app, la ricerca si ferma e perdi i risultati."
                  : "L’estensione verifica l’accesso durante la ricerca, un fornitore alla volta."}</p>
                {needsPermission && <p>Abilita i siti selezionati o deseleziona quelli che vuoi escludere.</p>}
                {partNumbers.length <= 1 && suppliers.some(id => SUPPLIERS[id].foreground) && (
                  <p><strong>Lascia Granit in primo piano</strong> fino al termine della ricerca. Se mancano tutti i prezzi, la scheda resta aperta.</p>
                )}
              </div>
            )}
          </fieldset>
          {isChrome && partNumbers.length > 1 && (
            <fieldset className={styles.executionMode} disabled={busy}>
              <legend>Finestra di ricerca · test</legend>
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
                  ? "Continua a lavorare qui. Se chiudi la finestra separata o ricarichi la scheda di avanzamento interrompi il batch."
                  : "Le schede dei fornitori si aprono qui in background."}</p>
            </fieldset>
          )}
          <label htmlFor="part-number">Codici produttore</label>
          <div className={styles.searchRow}>
            <textarea
              id="part-number"
              name="partNumber"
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
              {loading || chromeJob.active ? partNumbers.length > 1 ? "Batch in corso…" : "Ricerca in corso…"
                : partNumbers.length > 1 && METHODS[method].batch ? `Cerca ${partNumbers.length} codici` : "Cerca offerte"}
            </button>
          </div>
          <p className={styles.inputHint} id="search-hint" role="status">
            {partNumbers.length > 0 && issue ? issue : METHODS[method].batch
              ? `Un codice per riga, massimo ${batchLimit(method, chrome.version)}. I duplicati identici vengono cercati una sola volta.`
              : "Un solo codice. Per la ricerca multipla seleziona Playwright."}
          </p>
        </form>
      </section>
      {!isChrome && (
        <section className={styles.accessPanel} aria-labelledby="access-title">
          <div className={styles.panelHeader}>
            <div><p className={styles.eyebrow}>Sessioni Playwright</p><h2 id="access-title">Gestione accessi</h2></div>
            <span className={styles.localPill}>Credenziali solo nel sito</span>
          </div>
          <p className={styles.accessIntro}>Lo stato viene verificato automaticamente. Apri il browser di accesso solo quando la sessione risulta scaduta; le credenziali restano sempre nel portale del fornitore.</p>
          <div className={styles.accessGrid}>
            {LOCAL_SUPPLIERS.map((supplier) => {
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
                    <strong>{SUPPLIERS[supplier].name}</strong>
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
                        if (active) void manageLogin(supplier, "DELETE");
                        else if (!state?.configured || state.validity === "expired") void manageLogin(supplier, "POST");
                        else void manageLogin(supplier, "PUT");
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
                        onClick={() => void manageLogin(supplier, "POST")}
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
      )}
      {loading && !batchJob && (
        <div className={styles.notice} role="status">
          <span className={styles.spinner} aria-hidden="true" />
          {isChrome ? progress
            ? `Chrome · ${progress.completed.length + 1} di ${suppliers.length} · ${SUPPLIERS[progress.supplier].name} in corso…`
            : "Preparazione del confronto in Chrome…"
            : method === "agent" ? "La ricerca agente può richiedere fino a 120 secondi e usa l'API OpenAI." : "La ricerca può richiedere fino a 60 secondi."} Non chiudere la pagina.
        </div>
      )}
      {progress?.completed.map(result => <SupplierResultBlock key={result.supplier} supplierResult={result} />)}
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
          {batchJob.status === "running" && <button type="button" onClick={() => void requestCancellation()}>Annulla batch</button>}
        </div>
      )}
      {error && <div className={`${styles.notice} ${styles.error}`} role="alert">{error}</div>}
      {chromeJob.error && <div className={`${styles.notice} ${styles.error}`} role="alert">{chromeJob.error}
        {chromeJob.disconnected && <button type="button" disabled={busy} onClick={chromeJob.retry}>Riconnetti ricerca</button>}
      </div>}
      {response && <SearchResponseBlock response={response} />}
      {isChrome && chromeJob.batch && (
        <ChromeBatchResults key={chromeJob.batch.batchId} batch={chromeJob.batch} version={chromeJob.version}
          changing={chromeJob.changing || chromeJob.disconnected || loading || Boolean(enabling)} change={chromeJob.change}
          renderResult={result => <SupplierResultBlock key={result.supplier} supplierResult={result} />} />
      )}
      {batchJob && batchJob.responses.length > 0 && (
        <BatchResultsTabs job={batchJob} />
      )}
    </>
  );
}
