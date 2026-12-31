import { useEffect, useState } from "react";
import { pilotMode } from "@/lib/app-mode";
import { batchCounts, retryableLogins, RUN_LIMIT_MS, unfinished, type ChromeBatchView } from "@/lib/extension/batch-protocol";
import { BatchUnavailableError, chromeBatch, discoverChromeExtension } from "@/lib/extension/client";
import { isRecord, isRequestId } from "@/lib/extension/protocol";
import { isValidPartNumber } from "@/lib/search-input";
import { atLeastVersion, LOGIN_RETRY_VERSION, SUPPLIERS } from "@/lib/providers/capabilities";
import { SearchResults } from "./search-results";
import type { ResultSupplierId } from "@/lib/suppliers/types";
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
      if (extension.status !== "connected") throw new Error("Controlla l’estensione, poi premi «Riconnetti ricerca».");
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
        // A saved ID can outlive Chrome's session. Only an explicit reconnect
        // needs feedback when the extension confirms the search is gone.
        remember();
        setBatch(undefined);
        setDisconnected(false);
        setError(reconnect ? caught.message : undefined);
        return;
      }
      setDisconnected(true);
      setError(!pilotMode && caught instanceof Error
        ? caught.message : "Controlla l’estensione, poi premi «Riconnetti ricerca».");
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
          setError("Connessione interrotta. La ricerca potrebbe essere ancora in corso. Premi «Riconnetti ricerca».");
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
        setError(active || recovery ? caught.message : undefined);
        return;
      }
      setError(!pilotMode && caught instanceof Error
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

export function ChromeBatchResults({ batch, version, changing, disconnected, change, restricted }: {
  batch: ChromeBatchView;
  version: string;
  changing: boolean;
  disconnected: boolean;
  change: (recovery?: Recovery) => void;
  restricted: ResultSupplierId[];
}) {
  const single = batch.partNumbers.length === 1;
  const counts = batchCounts(batch);
  const active = counts.pending + counts.running > 0;
  const [confirmed, setConfirmed] = useState(false);
  const deadline = batch.startedAt + RUN_LIMIT_MS;
  const [expired, setExpired] = useState(() => Date.now() >= deadline);
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline]);
  const retries = !expired && atLeastVersion(version, LOGIN_RETRY_VERSION) ? retryableLogins(batch) : [];
  // Keep the alternate code from the validated batch instead of parsing the supplier message.
  const tasks = batch.tasks.map(task => {
    if (task.supplier !== "granit" || task.result?.status !== "partial" ||
        !isRecord(task.reply) || !isRecord(task.reply.outcome)) return task;
    const { alternativeQuery } = task.reply.outcome;
    return isValidPartNumber(alternativeQuery) ? { ...task, alternativeQuery } : task;
  });
  const paused = batch.suppliers.flatMap(site => {
    const codes = batch.tasks.filter(t => t.supplier === site && t.state === "suspended").map(t => t.query);
    return codes.length ? [{ site, codes }] : [];
  });
  const resumeBlocked = paused.some(({ site }) => restricted.includes(site));
  const canResume = paused.length > 0 && !expired && !disconnected && Boolean(batch.revision) &&
    batch.interruption !== "storage_error" && batch.interruption !== "expired";
  const resume = canResume && !active;
  const waiting = canResume && active && !resumeBlocked;
  const status = active ? "running" : counts.cancelled ? "cancelled"
    : batch.interruption || counts.interrupted ? "error"
    : resume ? "paused" : counts.suspended ? "error" : "completed";
  const messages = {
    window_closed: "La finestra di ricerca o la scheda di avanzamento è stata chiusa o spostata.",
    progress_lost: "Scheda di avanzamento ricaricata, cambiata o non verificabile. Chiudi manualmente la vecchia scheda.",
    window_unavailable: resume ? "Chrome non ha aperto la finestra separata."
      : !single && batch.suppliers.includes("granit")
      ? "Finestra separata non disponibile. Per cercare più codici con Granit riprova in una nuova finestra separata."
      : "Finestra separata non disponibile. Puoi avviare una nuova ricerca nella finestra attuale.",
    expired: "Tempo massimo raggiunto. Avvia una nuova ricerca per i codici mancanti.",
    storage_error: "Salvataggio non riuscito. Controlla i risultati prima di ricaricare la pagina. Nessuna ripresa automatica.",
  };
  return (
    <SearchResults provider="Chrome" partNumbers={batch.partNumbers} tasks={tasks}
      status={status}
      pause={waiting ? "waiting" : resume && !resumeBlocked ? "ready" : undefined}
      progressNote={batch.executionMode === "separate" ? "Finestra separata" : undefined}
      action={(
        <button type="button" disabled={changing} onClick={() => change()}>
          {active ? single || pilotMode ? "Annulla ricerca" : "Annulla batch" : pilotMode ? "Cancella risultati" : "Cancella risultati Chrome"}
        </button>
      )}
      notice={<>
        {batch.interruption && messages[batch.interruption] + " "}
        {!active && !resume && (batch.cleanupUnverified || counts.cancelled > 0) && "Controlla e chiudi le eventuali schede dei fornitori rimaste aperte. "}
        {expired && counts.suspended > 0 && batch.interruption !== "expired" && "Tempo per la ripresa scaduto. Cerca di nuovo i codici mancanti. "}
        {counts.storage_limit > 0 && "Limite di memoria raggiunto. Verifica le ricerche non salvate separatamente. "}
        {retries.length > 0 && "Per i codici con «Accesso richiesto», accedi e premi «Riprova ricerca» entro 30 minuti dall’avvio."}
      </>}
      renderAction={task => retries.includes(task) && <LoginRetry key={batch.revision} supplier={SUPPLIERS[task.supplier].name}
          query={task.query} changing={changing || restricted.includes(task.supplier)}
          retry={() => change({ type: "RETRY_LOGIN_TASK", taskId: task.id, sameAccount: true })} />}
    >
      {waiting && <div className={styles.pauseNotice} role="status">
        <strong>{paused.map(({ site }) => SUPPLIERS[site].name).join(", ")} in pausa.</strong>{" "}
        Attendi la fine delle altre ricerche. Poi potrai premere «Riprendi ricerca».
      </div>}
      {resume && <section className={styles.recovery} aria-label="Ricerche in pausa">
        <strong>{resumeBlocked ? "Verifica l’accesso prima di riprendere" : "Puoi riprendere la ricerca"}</strong>
        <p>Riprendi entro le{" "}
          <strong>{new Date(deadline).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}</strong>{" "}
          (30 minuti dall’avvio). Partiranno solo le ricerche mai avviate. Conservi i risultati già ottenuti.</p>
        <ul>{paused.map(({ site, codes }) =>
          <li key={site}><b>{SUPPLIERS[site].name}</b> · {codes.join(", ")}</li>
        )}</ul>
        {paused.some(({ site }) => site === "granit")
          ? <p>Controlla i prezzi nelle schede Granit rimaste aperte e chiudile. Lascia visibile la nuova finestra senza cambiare scheda.</p>
          : batch.executionMode && <p>Alla ripresa si aprirà una nuova finestra separata.</p>}
        <div className={styles.resumeActions}>
          <label><input type="checkbox" checked={confirmed} disabled={changing || resumeBlocked}
            onChange={event => setConfirmed(event.target.checked)} />
            Ho verificato che gli account siano gli stessi e chiuso le schede di lavoro precedenti.</label>
          <button type="button" disabled={!confirmed || changing || resumeBlocked} onClick={() => {
            setConfirmed(false);
            change({ type: "RESUME_BATCH" });
          }}>Riprendi ricerca</button>
        </div>
      </section>}
    </SearchResults>
  );
}
