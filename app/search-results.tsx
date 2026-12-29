import { useState, type ReactNode } from "react";
import { batchCounts, unfinished, type TaskState } from "@/lib/extension/batch-protocol";
import { SUPPLIERS } from "@/lib/providers/capabilities";
import { permissionDenied, resultHeading } from "@/lib/providers/outcomes";
import type { BatchSearchStatus, DisplaySupplierLookupResult, ResultSupplierId } from "@/lib/suppliers/types";
import styles from "./page.module.css";

export interface ResultTask {
  query: string;
  supplier: ResultSupplierId;
  state: TaskState;
  result?: DisplaySupplierLookupResult;
}

const labels: Record<TaskState, string> = {
  pending: "In attesa", running: "In corso", completed: "Completata",
  failed: "Errore", cancelled: "Annullata", intervention: "Verifica necessaria",
  suspended: "Sospesa", interrupted: "Interrotta", storage_limit: "Risultato non salvato",
};

function cellLabel(task: ResultTask) {
  const result = task.result;
  if (result?.status === "login_required") return "Accesso richiesto";
  if (result && permissionDenied(result)) return "Permesso richiesto";
  if (result?.status === "access_blocked") return "Accesso bloccato";
  return result && task.state === "completed" ? resultHeading([result]) : labels[task.state];
}

function progressTitle(provider: string, single: boolean, status: BatchSearchStatus) {
  const subject = single ? `Ricerca ${provider}` : `Batch ${provider}`;
  switch (status) {
    case "running": return `${subject} in corso`;
    case "cancelling": return "Annullamento in corso…";
    case "cancelled": return `${subject} ${single ? "annullata" : "annullato"}`;
    case "error": return `${subject} ${single ? "interrotta" : "interrotto"}`;
    case "completed": return `${subject} ${single ? "terminata" : "terminato"}`;
  }
}

export function SearchResults<T extends ResultTask>({
  provider, partNumbers, tasks: searches, status, progressNote, action, notice, children, renderResult,
}: {
  provider: "Playwright" | "Chrome";
  partNumbers: string[];
  tasks: T[];
  status: BatchSearchStatus;
  progressNote?: string;
  action?: ReactNode;
  notice?: ReactNode;
  children?: ReactNode;
  renderResult: (result: DisplaySupplierLookupResult, task: T) => ReactNode;
}) {
  const [filter, setFilter] = useState<ResultSupplierId>();
  const single = partNumbers.length === 1;
  const singleResults = single ? searches.flatMap(t => t.result ?? []) : [];
  const offerCount = singleResults.reduce((sum, result) => sum + result.offers.length, 0);
  const counts = batchCounts({ tasks: searches });
  const partial = searches.filter(task => task.state === "completed" && task.result?.status === "partial").length;
  const finished = counts.total - counts.pending - counts.running - counts.suspended;
  const active = status === "running" || status === "cancelling";
  return (
    <section className={styles.batchResults} aria-label={`${single ? "Ricerca" : "Ricerca multipla"} ${provider}`}>
      <div className={styles.batchProgress} role="status">
        <div>
          <div>
            {progressNote && <small>{progressNote}</small>}
            <strong>{progressTitle(provider, single, status)}</strong>
            <strong>{finished} di {counts.total} {counts.total === 1 ? "ricerca conclusa" : "ricerche concluse"}</strong>
            <small>In attesa {counts.pending} · In corso {counts.running} · Completate {counts.completed}
              {partial > 0 && ` (di cui ${partial} ${partial === 1 ? "parziale" : "parziali"})`}
              {" · "}Errori {counts.failed} · Annullate {counts.cancelled} · Da verificare {counts.intervention}
              {counts.interrupted > 0 && ` · Interrotte ${counts.interrupted}`}
              {counts.suspended > 0 && ` · Sospese ${counts.suspended}`}
              {counts.storage_limit > 0 && ` · Non salvate ${counts.storage_limit}`}
            </small>
          </div>
        </div>
        <progress value={finished} max={counts.total} aria-label="Ricerche concluse" />
        {action}
      </div>
      {singleResults.length === counts.total && (
        <div className={styles.resultsHeader}>
          <div><p className={styles.eyebrow}>Risultati per “{partNumbers[0]}”</p><h2>{resultHeading(singleResults)}</h2></div>
        </div>
      )}
      <p className={styles.accessIntro}>
        {!single && "Apri un codice per vedere le offerte già disponibili. "}
        {notice}
      </p>
      <p className={styles.accessIntro}>
        {offerCount > 0 && "Apri un’offerta per controllare IVA, confezione e base prezzo. "}
        {active ? action ? "Se cambi account, ferma la ricerca e cancella i risultati." : "Mantieni lo stesso account durante la ricerca."
          : "Prima di cambiare account, cancella i risultati."}
      </p>
      {children}
      {partNumbers.map(query => {
        const tasks = searches.filter(t => t.query === query);
        const done = tasks.filter(t => !unfinished(t) && t.state !== "suspended").length;
        const results = tasks.map(task => (
          <div key={task.supplier} hidden={filter && filter !== task.supplier}>
            {task.result ? renderResult(task.result, task) : <div className={styles.supplierStatus}>
              <strong>{SUPPLIERS[task.supplier].name} · {labels[task.state]}</strong>
              {task.state === "intervention" && <span>Ricerca non avviata. Verifica la prima interruzione per questo fornitore.</span>}
              {task.state === "interrupted" && "Operazione interrotta. Verifica il codice prima di ripetere la ricerca."}
              {task.state === "suspended" && "Ricerca mai avviata."}
              {task.state === "storage_limit" && "Risultato non salvato per limite di memoria."}
              {task.state === "failed" && <span>Ricerca interrotta o risultato non disponibile. Riprova manualmente.</span>}
            </div>}
          </div>
        ));
        if (single) return (
          <div className={styles.singleResults} key={query}>
            {tasks.length > 1 && (
              <div className={styles.supplierFilters} role="group" aria-label="Filtra per fornitore">
                <button type="button" aria-pressed={!filter} onClick={() => setFilter(undefined)}>
                  Tutti <span>{offerCount}</span>
                </button>
                {tasks.map(task => (
                  <button type="button" key={task.supplier} aria-pressed={filter === task.supplier}
                    onClick={() => setFilter(task.supplier)}>
                    {SUPPLIERS[task.supplier].name}
                    <span>{task.state === "completed" ? task.result?.offers.length : cellLabel(task)}</span>
                    {task.result?.status === "partial" && <small>Parziale</small>}
                  </button>
                ))}
              </div>
            )}
            {results}
          </div>
        );
        return (
          <details className={styles.batchCode} key={query} data-code={query}>
            <summary>
              <strong>{query} · {done}/{tasks.length}</strong>
              {tasks.map(task => (
                <span key={task.supplier} data-state={task.state} data-partial={task.result?.status === "partial" || undefined}>
                  {SUPPLIERS[task.supplier].name} · {cellLabel(task)}
                </span>
              ))}
            </summary>
            {results}
          </details>
        );
      })}
    </section>
  );
}
