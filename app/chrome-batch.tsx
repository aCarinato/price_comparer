import { useEffect, useState, type ReactNode } from "react";
import { pilotMode } from "@/lib/app-mode";
import { batchCounts, retryableLogins, RUN_LIMIT_MS, unfinished, type ChromeBatchView } from "@/lib/extension/batch-protocol";
import { BatchUnavailableError, chromeBatch, discoverChromeExtension } from "@/lib/extension/client";
import { isRequestId } from "@/lib/extension/protocol";
import { atLeastVersion, LOGIN_RETRY_VERSION, SUPPLIERS } from "@/lib/providers/capabilities";
import { SearchResults } from "./search-results";
import type { DisplaySupplierLookupResult, ResultSupplierId } from "@/lib/suppliers/types";
import styles from "./page.module.css";

const KEY = "ricambi.chrome.batch";
type Recovery = { type: "RESUME_BATCH" } | { type: "RETRY_LOGIN_TASK"; taskId: string; sameAccount: true };

function remember(id?: string) {
  try {
    if (id) sessionStorage.setItem(KEY, id);
    else sessionStorage.removeItem(KEY);
  } catch {
    // When site storage is disabled the current page can still follow the batch.
  }
}

export function useChromeBatch(restoreForm: (batch: ChromeBatchView) => void, observe: (batch: ChromeBatchView) => void) {
  const [restoring, setRestoring] = useState(true);
  const [batch, setBatch] = useState<ChromeBatchView>();
  const [version, setVersion] = useState("");
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string>();
  const batchId = batch?.batchId;
  const revision = batch?.revision;
  const [reconnect, setReconnect] = useState(0);
  const [disconnected, setDisconnected] = useState(false);
  const [recovered, setRecovered] = useState(false);
  const active = Boolean(batch?.tasks.some(unfinished));

  useEffect(() => {
    let stopped = false;
    async function restore() {
      let id;
      try { id = sessionStorage.getItem(KEY); } catch { return; }
      if (!isRequestId(id)) {
        setDisconnected(false);
        setError(undefined);
        return;
      }
      const extension = await discoverChromeExtension();
      if (extension.status !== "connected") throw new Error("Estensione non disponibile. Ricarica la pagina per ritrovare il batch.");
      const restored = await chromeBatch({ type: "GET_BATCH_STATUS", batchId: id }, extension.extensionVersion);
      if (stopped) return;
      setError(undefined);
      setDisconnected(false);
      observe(restored);
      setBatch(restored);
      setRecovered(true);
      setVersion(extension.extensionVersion);
      restoreForm(restored);
    }
    void restore().catch(caught => {
      if (stopped) return;
      if (caught instanceof BatchUnavailableError) {
        remember();
        setBatch(undefined);
        setDisconnected(false);
      } else setDisconnected(true);
      setError(caught instanceof BatchUnavailableError || (!pilotMode && caught instanceof Error)
        ? caught.message : "Impossibile recuperare la ricerca. Controlla l’estensione e riprova.");
    }).finally(() => { if (!stopped) setRestoring(false); });
    return () => { stopped = true; };
  }, [restoreForm, reconnect, observe]);

  useEffect(() => {
    if (!active || !batchId || changing || disconnected) return;
    let misses = 0;
    let stopped = false;
    let timer: number;
    async function poll(id: string) {
      try {
        const next = revision
          ? await chromeBatch({ type: "GET_BATCH_STATUS", batchId: id, revision }, version)
          : await chromeBatch({ type: "GET_BATCH_STATUS", batchId: id }, version);
        if (stopped) return;
        setError(undefined);
        misses = 0;
        if (next) {
          observe(next);
          setBatch(current => current?.batchId === id && current.revision === revision && current.tasks.some(unfinished) ? next : current);
          if (!next.tasks.some(unfinished)) return;
        }
      } catch (caught) {
        if (stopped) return;
        if (caught instanceof BatchUnavailableError) {
          setError(caught.message);
          remember();
          setBatch(undefined);
          return;
        }
        if (++misses >= 3) {
          setDisconnected(true);
          setError("Connessione interrotta. Il batch potrebbe essere ancora attivo. Riconnetti la ricerca da questa scheda.");
          return;
        }
      }
      timer = window.setTimeout(() => void poll(id), 750);
    }
    timer = window.setTimeout(() => void poll(batchId), 400);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active, batchId, changing, version, revision, disconnected, observe]);

  function follow(next: ChromeBatchView, extensionVersion: string) {
    if (next.batchId !== batchId) setRecovered(false);
    remember(next.batchId);
    observe(next);
    setDisconnected(false);
    setBatch(next);
    setVersion(extensionVersion);
    setError(undefined);
  }

  async function change(recovery?: Recovery) {
    if (!batchId || changing || (recovery && (active || !revision))) return;
    setChanging(true);
    try {
      if (recovery) {
        const next = await chromeBatch({ ...recovery, batchId, revision: revision! }, version);
        follow(next, version);
        setRecovered(true);
        if (recovery.type === "RESUME_BATCH") restoreForm(next);
      } else if (active) {
        follow(await chromeBatch({ type: "CANCEL_BATCH", batchId }, version), version);
      } else {
        await chromeBatch({ type: "CLEAR_BATCH", batchId }, version);
        remember();
        setBatch(undefined);
      }
      setError(undefined);
    } catch (caught) {
      if (caught instanceof BatchUnavailableError) {
        remember();
        setBatch(undefined);
      }
      setError(caught instanceof BatchUnavailableError || (!pilotMode && caught instanceof Error)
        ? caught.message : "Operazione non riuscita. Controlla la connessione e i permessi prima di riprovare.");
    } finally {
      setChanging(false);
    }
  }

  function retry() {
    setRestoring(true);
    setReconnect(n => n + 1);
  }

  return { batch, version, recovered, active: active && !disconnected, disconnected, changing, restoring, follow, change, error, retry };
}

function LoginRetry({ supplier, query, changing, retry }: {
  supplier: string; query: string; changing: boolean; retry: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  return (
    <div className={`${styles.recovery} ${styles.loginRetry}`}>
      <label>
        <input type="checkbox" checked={confirmed} disabled={changing} onChange={event => setConfirmed(event.target.checked)} />
        Confermo di aver verificato lo stesso account di {supplier} e chiuso le eventuali schede di lavoro precedenti.
      </label>
      <button type="button" disabled={!confirmed || changing} aria-label={`Riprova ricerca · ${supplier} · ${query}`}
        onClick={() => { setConfirmed(false); retry(); }}>Riprova ricerca</button>
    </div>
  );
}

export function ChromeBatchResults({ batch, version, changing, change, renderResult, restricted }: {
  batch: ChromeBatchView;
  version: string;
  changing: boolean;
  change: (recovery?: Recovery) => void;
  renderResult: (result: DisplaySupplierLookupResult) => ReactNode;
  restricted: ResultSupplierId[];
}) {
  const single = batch.partNumbers.length === 1;
  const counts = batchCounts(batch);
  const active = counts.pending + counts.running > 0;
  const [confirmed, setConfirmed] = useState(false);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), Math.max(0, batch.startedAt + RUN_LIMIT_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [batch.startedAt]);
  const resume = !expired && !active && counts.suspended > 0 && Boolean(batch.revision) &&
    batch.interruption !== "storage_error" && batch.interruption !== "expired";
  const retries = !expired && atLeastVersion(version, LOGIN_RETRY_VERSION) ? retryableLogins(batch) : [];
  const resumeBlocked = batch.tasks.some(t => t.state === "suspended" && restricted.includes(t.supplier));
  const issue = batch.interruption || counts.interrupted || counts.suspended;
  const messages = {
    window_closed: "La finestra di ricerca o la scheda di avanzamento è stata chiusa o spostata.",
    progress_lost: "Scheda di avanzamento ricaricata, cambiata o non verificabile. Chiudi manualmente la vecchia scheda.",
    window_unavailable: !single && batch.suppliers.includes("granit")
      ? "Finestra separata non disponibile. Per cercare più codici con Granit riprova in una nuova finestra separata."
      : "Finestra separata non disponibile. Puoi avviare una nuova ricerca nella finestra attuale.",
    expired: "Tempo massimo raggiunto. Avvia una nuova ricerca per i codici mancanti.",
    storage_error: "Salvataggio non riuscito. Controlla i risultati prima di ricaricare la pagina. Nessuna ripresa automatica.",
  };
  return (
    <SearchResults provider="Chrome" partNumbers={batch.partNumbers} tasks={batch.tasks}
      status={active ? "running" : counts.cancelled ? "cancelled" : issue ? "error" : "completed"}
      progressNote={batch.executionMode === "separate" ? "Finestra separata" : undefined}
      action={(
        <button type="button" disabled={changing} onClick={() => change()}>
          {active ? single ? "Annulla ricerca" : "Annulla batch" : "Cancella risultati Chrome"}
        </button>
      )}
      notice={<>
        {batch.interruption && messages[batch.interruption] + " "}
        {(batch.cleanupUnverified || counts.cancelled > 0) && "Controlla e chiudi manualmente le eventuali schede di lavoro rimaste aperte. "}
        {expired && counts.suspended > 0 && !batch.interruption && "Tempo per la ripresa scaduto. Avvia un nuovo batch per i codici mancanti. "}
        {counts.storage_limit > 0 && "Limite di memoria raggiunto. Verifica le ricerche non salvate separatamente. "}
        {retries.length > 0
          ? "Dopo l’accesso scegli «Riprova ricerca» entro 30 minuti dall’avvio. Solo questa azione aggiorna il risultato del fornitore indicato."
          : counts.intervention + counts.failed > 0 && "Controlla i fornitori indicati prima di avviare una nuova ricerca per i codici mancanti."}
      </>}
      renderResult={(result, task) => <>
        {renderResult(result)}
        {retries.includes(task) && <LoginRetry key={batch.revision} supplier={SUPPLIERS[task.supplier].name}
          query={task.query} changing={changing || restricted.includes(task.supplier)}
          retry={() => change({ type: "RETRY_LOGIN_TASK", taskId: task.id, sameAccount: true })} />}
      </>}
    >
      {resume && <section className={styles.recovery}>
        <strong>Ricerche mai avviate da riprendere · {counts.suspended}</strong>
        {batch.tasks.some(t => t.supplier === "granit" && t.state === "suspended") &&
          <p>Controlla i prezzi nelle eventuali schede Granit rimaste aperte e chiudile. Alla ripresa lascia visibile la nuova finestra senza cambiare scheda.</p>}
        <p>Le ricerche interrotte o già eseguite non verranno ripetute.
          {batch.executionMode && " Si aprirà una nuova finestra separata."} Ripresa disponibile entro 30 minuti dall’avvio.</p>
        <ul>{batch.suppliers.map(site => {
          const codes = batch.tasks.filter(t => t.supplier === site && t.state === "suspended").map(t => t.query);
          return codes.length ? <li key={site}>{SUPPLIERS[site].name} · {codes.join(", ")}</li> : null;
        })}</ul>
        <label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          Ho verificato l’accesso agli stessi account e chiuso le eventuali schede di lavoro precedenti.</label>
        <button type="button" disabled={!confirmed || changing || resumeBlocked} onClick={() => {
          setConfirmed(false);
          change({ type: "RESUME_BATCH" });
        }}>Riprendi ricerca</button>
      </section>}
    </SearchResults>
  );
}
