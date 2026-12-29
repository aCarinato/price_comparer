import { useEffect, useState, type ReactNode } from "react";
import { batchCounts, unfinished, type ChromeBatchView, type TaskState } from "@/lib/extension/batch-protocol";
import { BatchUnavailableError, chromeBatch, detectChromeExtension } from "@/lib/extension/client";
import { isRequestId } from "@/lib/extension/protocol";
import { SUPPLIERS } from "@/lib/providers/capabilities";
import { permissionDenied, resultHeading } from "@/lib/providers/outcomes";
import type { DisplaySupplierLookupResult } from "@/lib/suppliers/types";
import styles from "./page.module.css";

const KEY = "ricambi.chrome.batch";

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
  const active = Boolean(batch?.tasks.some(unfinished));

  useEffect(() => {
    let stopped = false;
    async function restore() {
      let id;
      try { id = sessionStorage.getItem(KEY); } catch { return; }
      if (!isRequestId(id)) return;
      const extension = await detectChromeExtension();
      if (extension.status !== "connected") throw new Error("Estensione non disponibile. Ricarica la pagina per ritrovare il batch.");
      const restored = await chromeBatch({ type: "GET_BATCH_STATUS", batchId: id }, extension.extensionVersion);
      if (stopped) return;
      setBatch(restored);
      setVersion(extension.extensionVersion);
      restoreForm(restored);
    }
    void restore().catch(caught => {
      if (stopped) return;
      if (caught instanceof BatchUnavailableError) remember();
      setError(caught instanceof Error ? caught.message : "Impossibile recuperare il batch.");
    }).finally(() => { if (!stopped) setRestoring(false); });
    return () => { stopped = true; };
  }, [restoreForm]);

  useEffect(() => {
    if (!active || !batchId || changing) return;
    let stopped = false;
    let timer: number;
    async function poll(id: string) {
      try {
        const next = await chromeBatch({ type: "GET_BATCH_STATUS", batchId: id }, version);
        if (stopped) return;
        setBatch(current => current?.batchId === id && current.tasks.some(unfinished) ? next : current);
        setError(undefined);
        if (!next.tasks.some(unfinished)) return;
      } catch (caught) {
        if (stopped) return;
        setError(caught instanceof Error ? caught.message : "Stato del batch non disponibile.");
        if (caught instanceof BatchUnavailableError) {
          remember();
          setBatch(undefined);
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
  }, [active, batchId, changing, version]);

  function follow(next: ChromeBatchView, extensionVersion: string) {
    remember(next.batchId);
    setBatch(next);
    setVersion(extensionVersion);
    setError(undefined);
  }

  async function change() {
    if (!batchId || changing) return;
    setChanging(true);
    try {
      if (active) {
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

  return { batch, active, changing, restoring, follow, change, error };
}

const labels: Record<TaskState, string> = {
  pending: "In attesa", running: "In corso", completed: "Completata",
  failed: "Errore", cancelled: "Annullata", intervention: "Verifica necessaria",
};

function cellLabel(task: ChromeBatchView["tasks"][number]) {
  const result = task.result;
  if (result?.status === "login_required") return "Accesso richiesto";
  if (result && permissionDenied(result)) return "Permesso richiesto";
  if (result?.status === "access_blocked") return "Accesso bloccato";
  return result && task.state === "completed" ? resultHeading([result]) : labels[task.state];
}

export function ChromeBatchResults({ batch, changing, change, renderResult }: {
  batch: ChromeBatchView;
  changing: boolean;
  change: () => void;
  renderResult: (result: DisplaySupplierLookupResult) => ReactNode;
}) {
  const counts = batchCounts(batch);
  const finished = counts.total - counts.pending - counts.running;
  const active = finished < counts.total;
  return (
    <section className={styles.batchResults} aria-label="Ricerca multipla Chrome">
      <div className={styles.batchProgress} role="status">
        <div>
          <div>
            {batch.executionMode === "separate" && <small>Finestra separata</small>}
            <strong>{batch.interruption ? "Batch Chrome interrotto" : active ? "Batch Chrome in corso" : counts.cancelled ? "Batch Chrome annullato" : "Batch Chrome terminato"}</strong>
            <strong>{finished} di {counts.total} ricerche concluse</strong>
            <small>In attesa {counts.pending} · In corso {counts.running} · Completate {counts.completed} · Errori {counts.failed} · Annullate {counts.cancelled} · Da verificare {counts.intervention}</small>
          </div>
        </div>
        <progress value={finished} max={counts.total} aria-label="Ricerche concluse" />
        <button type="button" disabled={changing} onClick={change}>
          {active ? "Annulla batch" : "Cancella risultati Chrome"}
        </button>
      </div>
      <p className={styles.accessIntro}>
        {batch.interruption === "window_closed" && "La finestra di ricerca o la scheda di avanzamento non è più disponibile. "}
        {batch.interruption === "window_unavailable" && "Impossibile verificare la finestra separata. Puoi avviare un nuovo batch nella finestra attuale. "}
        Apri un codice per vedere le offerte già disponibili. {counts.intervention + counts.failed > 0 &&
          "Controlla i fornitori indicati prima di avviare una nuova ricerca per i codici mancanti."}
      </p>
      {batch.partNumbers.map(query => {
        const tasks = batch.tasks.filter(t => t.query === query);
        const done = tasks.filter(t => !unfinished(t)).length;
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
            {tasks.map(task => task.result ? renderResult(task.result) : (
              <div key={task.id} className={styles.supplierStatus}>
                <strong>{SUPPLIERS[task.supplier].name} · {labels[task.state]}</strong>
                {task.state === "intervention" && <span>Ricerca non avviata. Verifica la prima interruzione per questo fornitore.</span>}
                {task.state === "failed" && <span>Ricerca interrotta o risultato non disponibile. Riprova manualmente.</span>}
              </div>
            ))}
          </details>
        );
      })}
    </section>
  );
}
