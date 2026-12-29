import { useEffect, useState, type ReactNode } from "react";
import { batchCounts, retryableLogins, RUN_LIMIT_MS, unfinished, type ChromeBatchView, type TaskState } from "@/lib/extension/batch-protocol";
import { BatchUnavailableError, chromeBatch, detectChromeExtension } from "@/lib/extension/client";
import { isRequestId } from "@/lib/extension/protocol";
import { atLeastVersion, LOGIN_RETRY_VERSION, SUPPLIERS } from "@/lib/providers/capabilities";
import { permissionDenied, resultHeading } from "@/lib/providers/outcomes";
import type { DisplaySupplierLookupResult } from "@/lib/suppliers/types";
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

export function useChromeBatch(restoreForm: (batch: ChromeBatchView) => void) {
  const [restoring, setRestoring] = useState(true);
  const [batch, setBatch] = useState<ChromeBatchView>();
  const [version, setVersion] = useState("");
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string>();
  const batchId = batch?.batchId;
  const revision = batch?.revision;
  const [reconnect, setReconnect] = useState(0);
  const [disconnected, setDisconnected] = useState(false);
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
      const extension = await detectChromeExtension();
      if (extension.status !== "connected") throw new Error("Estensione non disponibile. Ricarica la pagina per ritrovare il batch.");
      const restored = await chromeBatch({ type: "GET_BATCH_STATUS", batchId: id }, extension.extensionVersion);
      if (stopped) return;
      setError(undefined);
      setDisconnected(false);
      setBatch(restored);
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
      setError(caught instanceof Error ? caught.message : "Impossibile recuperare il batch.");
    }).finally(() => { if (!stopped) setRestoring(false); });
    return () => { stopped = true; };
  }, [restoreForm, reconnect]);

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
          setBatch(current => current?.batchId === id && current.revision === revision && current.tasks.some(unfinished) ? next : current);
          if (!next.tasks.some(unfinished)) return;
        }
      } catch (caught) {
        if (stopped) return;
        setError(caught instanceof Error ? caught.message : "Stato del batch non disponibile.");
        if (caught instanceof BatchUnavailableError) {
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
  }, [active, batchId, changing, version, revision, disconnected]);

  function follow(next: ChromeBatchView, extensionVersion: string) {
    remember(next.batchId);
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
        if (recovery.type === "RESUME_BATCH") restoreForm(next);
      } else if (active) {
        setBatch(await chromeBatch({ type: "CANCEL_BATCH", batchId }, version));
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
      setError(caught instanceof Error ? caught.message : "Operazione non riuscita.");
    } finally {
      setChanging(false);
    }
  }

  function retry() {
    setRestoring(true);
    setReconnect(n => n + 1);
  }

  return { batch, version, active: active && !disconnected, disconnected, changing, restoring, follow, change, error, retry };
}

const labels: Record<TaskState, string> = {
  pending: "In attesa", running: "In corso", completed: "Completata",
  failed: "Errore", cancelled: "Annullata", intervention: "Verifica necessaria",
  suspended: "Sospesa", interrupted: "Interrotta", storage_limit: "Risultato non salvato",
};

function cellLabel(task: ChromeBatchView["tasks"][number]) {
  const result = task.result;
  if (result?.status === "login_required") return "Accesso richiesto";
  if (result && permissionDenied(result)) return "Permesso richiesto";
  if (result?.status === "access_blocked") return "Accesso bloccato";
  return result && task.state === "completed" ? resultHeading([result]) : labels[task.state];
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

export function ChromeBatchResults({ batch, version, changing, change, renderResult }: {
  batch: ChromeBatchView;
  version: string;
  changing: boolean;
  change: (recovery?: Recovery) => void;
  renderResult: (result: DisplaySupplierLookupResult) => ReactNode;
}) {
  const counts = batchCounts(batch);
  const finished = counts.total - counts.pending - counts.running - counts.suspended;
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
  const issue = batch.interruption || counts.interrupted || counts.suspended;
  const messages = {
    window_closed: "La finestra di ricerca o la scheda di avanzamento è stata chiusa o spostata.",
    progress_lost: "Scheda di avanzamento ricaricata, cambiata o non verificabile. Chiudi manualmente la vecchia scheda.",
    window_unavailable: "Finestra separata non disponibile. Puoi avviare una nuova ricerca nella finestra attuale.",
    expired: "Tempo massimo raggiunto. Avvia una nuova ricerca per i codici mancanti.",
    storage_error: "Salvataggio non riuscito. Controlla i risultati prima di ricaricare la pagina. Nessuna ripresa automatica.",
  };
  return (
    <section className={styles.batchResults} aria-label="Ricerca multipla Chrome">
      <div className={styles.batchProgress} role="status">
        <div>
          <div>
            {batch.executionMode === "separate" && <small>Finestra separata</small>}
            <strong>{active ? "Batch Chrome in corso" : counts.cancelled ? "Batch Chrome annullato" : issue ? "Batch Chrome interrotto" : "Batch Chrome terminato"}</strong>
            <strong>{finished} di {counts.total} ricerche concluse</strong>
            <small>In attesa {counts.pending} · In corso {counts.running} · Completate {counts.completed} · Errori {counts.failed} · Annullate {counts.cancelled} · Da verificare {counts.intervention}
              {counts.interrupted > 0 && ` · Interrotte ${counts.interrupted}`}
              {counts.suspended > 0 && ` · Sospese ${counts.suspended}`}
              {counts.storage_limit > 0 && ` · Non salvate ${counts.storage_limit}`}
            </small>
          </div>
        </div>
        <progress value={finished} max={counts.total} aria-label="Ricerche concluse" />
        <button type="button" disabled={changing} onClick={() => change()}>
          {active ? "Annulla batch" : "Cancella risultati Chrome"}
        </button>
      </div>
      <p className={styles.accessIntro}>
        {batch.interruption && messages[batch.interruption] + " "}
        {(batch.cleanupUnverified || counts.cancelled > 0) && "Controlla e chiudi manualmente le eventuali schede di lavoro rimaste aperte. "}
        {expired && counts.suspended > 0 && !batch.interruption && "Tempo per la ripresa scaduto. Avvia un nuovo batch per i codici mancanti. "}
        {counts.storage_limit > 0 && "Limite di memoria raggiunto. Verifica le ricerche non salvate separatamente. "}
        Apri un codice per vedere le offerte già disponibili. {retries.length > 0
          ? "Per i codici con accesso richiesto, apri la riga e scegli «Riprova ricerca» entro 30 minuti dall’avvio. Verrà aggiornato solo il risultato del fornitore indicato."
          : counts.intervention + counts.failed > 0 && "Controlla i fornitori indicati prima di avviare una nuova ricerca per i codici mancanti."}
      </p>
      <p className={styles.accessIntro}>
        Continuità degli account non verificata. Se cambi account, annulla la ricerca, cancella i risultati e avvia un nuovo batch.
      </p>
      {resume && <section className={styles.recovery}>
        <strong>Ricerche mai avviate da riprendere · {counts.suspended}</strong>
        <p>Le ricerche interrotte o già eseguite non verranno ripetute.
          {batch.executionMode && " Si aprirà una nuova finestra separata."} Ripresa disponibile entro 30 minuti dall’avvio.</p>
        <ul>{batch.suppliers.map(site => {
          const codes = batch.tasks.filter(t => t.supplier === site && t.state === "suspended").map(t => t.query);
          return codes.length ? <li key={site}>{SUPPLIERS[site].name} · {codes.join(", ")}</li> : null;
        })}</ul>
        <label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          Ho verificato l’accesso agli stessi account e chiuso le eventuali schede di lavoro precedenti.</label>
        <button type="button" disabled={!confirmed || changing} onClick={() => {
          setConfirmed(false);
          change({ type: "RESUME_BATCH" });
        }}>Riprendi ricerca</button>
      </section>}
      {batch.partNumbers.map(query => {
        const tasks = batch.tasks.filter(t => t.query === query);
        const done = tasks.filter(t => !unfinished(t) && t.state !== "suspended").length;
        return (
          <details className={styles.batchCode} key={query}>
            <summary>
              <strong>{query} · {done}/{tasks.length}</strong>
              {tasks.map(task => (
                <span key={task.id} data-state={task.state}>
                  {SUPPLIERS[task.supplier].name} · {cellLabel(task)}
                </span>
              ))}
            </summary>
            {tasks.map(task => task.result ? (
              <div key={task.id}>
                {renderResult(task.result)}
                {retries.includes(task) && <LoginRetry key={batch.revision} supplier={SUPPLIERS[task.supplier].name}
                  query={task.query} changing={changing}
                  retry={() => change({ type: "RETRY_LOGIN_TASK", taskId: task.id, sameAccount: true })} />}
              </div>
            ) : (
              <div key={task.id} className={styles.supplierStatus}>
                <strong>{SUPPLIERS[task.supplier].name} · {labels[task.state]}</strong>
                {task.state === "intervention" && <span>Ricerca non avviata. Verifica la prima interruzione per questo fornitore.</span>}
                {task.state === "interrupted" && "Operazione interrotta. Verifica il codice prima di ripetere la ricerca."}
                {task.state === "suspended" && "Ricerca mai avviata."}
                {task.state === "storage_limit" && "Risultato non salvato per limite di memoria."}
                {task.state === "failed" && <span>Ricerca interrotta o risultato non disponibile. Riprova manualmente.</span>}
              </div>
            ))}
          </details>
        );
      })}
    </section>
  );
}
