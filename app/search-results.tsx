import { useState, type ReactNode } from "react";
import { pilotMode } from "@/lib/app-mode";
import { batchCounts, unfinished, type TaskState } from "@/lib/extension/batch-protocol";
import { SUPPLIERS } from "@/lib/providers/capabilities";
import { groupOffers, matchSummary, permissionDenied, resultHeading } from "@/lib/providers/outcomes";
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
  suspended: "Non avviata", interrupted: "Interrotta", storage_limit: "Risultato non salvato",
};

type Pause = "waiting" | "ready";
type ProgressStatus = BatchSearchStatus | "paused";

function cellLabel(task: ResultTask, pause?: Pause) {
  if (task.state === "suspended" && pause) return pause === "waiting" ? "In pausa · attendi" : "Da riprendere";
  const result = task.result;
  if (result?.status === "login_required") return "Accesso richiesto";
  if (result && permissionDenied(result)) return "Permesso richiesto";
  if (result?.status === "access_blocked") return "Accesso bloccato";
  if (result?.status === "extraction_error") return "Esito non verificato";
  if (!result || task.state !== "completed") return labels[task.state];
  return matchSummary(groupOffers([result])) || resultHeading([result]);
}

function SuggestionNotice({ tasks }: { tasks: ResultTask[] }) {
  const groups = groupOffers(tasks.flatMap(t => t.result ?? []));
  if (!groups.uncertain.length || groups.exact_reference.length || groups.supplier_declared_compatibility.length) return null;
  return (
    <span className={styles.suggestionNotice}>
      <b>{tasks.some(task => unfinished(task) || task.state === "suspended") ? "Finora solo suggerimenti." : "Solo suggerimenti."}</b>{" "}
      Nessuna corrispondenza confermata. Controlla il codice produttore, incluso il suffisso.
    </span>
  );
}

function progressTitle(provider: string, single: boolean, status: ProgressStatus) {
  const subject = pilotMode ? "Ricerca" : single ? `Ricerca ${provider}` : `Batch ${provider}`;
  switch (status) {
    case "paused": return "Ricerca in pausa";
    case "running": return `${subject} in corso`;
    case "cancelling": return "Annullamento in corso…";
    case "cancelled": return `${subject} ${single || pilotMode ? "annullata" : "annullato"}`;
    case "error": return `${subject} ${single || pilotMode ? "interrotta" : "interrotto"}`;
    case "completed": return `${subject} ${single || pilotMode ? "terminata" : "terminato"}`;
  }
}

export function SearchResults<T extends ResultTask>({
  provider, partNumbers, tasks: searches, status, progressNote, pause, action, notice, children, renderResult,
}: {
  provider: "Playwright" | "Chrome";
  partNumbers: string[];
  tasks: T[];
  status: ProgressStatus;
  progressNote?: string;
  pause?: Pause;
  action?: ReactNode;
  notice?: ReactNode;
  children?: ReactNode;
  renderResult: (result: DisplaySupplierLookupResult, task: T) => ReactNode;
}) {
  const [filter, setFilter] = useState<ResultSupplierId>();
  const single = partNumbers.length === 1;
  const singleResults = single ? searches.flatMap(t => t.result ?? []) : [];
  const visibleResults = filter ? singleResults.filter(result => result.supplier === filter) : singleResults;
  const counts = batchCounts({ tasks: searches });
  const partial = searches.filter(task => task.state === "completed" && task.result?.status === "partial").length;
  const finished = counts.total - counts.pending - counts.running - counts.suspended;
  const active = status === "running" || status === "cancelling";
  const details = [
    counts.pending && `In attesa ${counts.pending}`,
    counts.running && `In corso ${counts.running}`,
    counts.completed && `Completate ${counts.completed}` + (partial ? ` (di cui ${partial} ${partial === 1 ? "parziale" : "parziali"})` : ""),
    counts.failed && `Errori ${counts.failed}`,
    counts.cancelled && `Annullate ${counts.cancelled}`,
    counts.intervention && `Da verificare ${counts.intervention}`,
    counts.interrupted && `Interrotte ${counts.interrupted}`,
    counts.suspended && `${pause ? "In pausa" : "Non avviate"} ${counts.suspended}`,
    counts.storage_limit && `Non salvate ${counts.storage_limit}`,
  ].filter(Boolean).join(" · ");
  return (
    <section className={styles.batchResults} aria-label={`${single ? "Ricerca" : "Ricerca multipla"} ${provider}`}>
      <div className={styles.batchProgress} role="status">
        <div>
          <strong>{progressTitle(provider, single, status)}</strong>
          {progressNote && <small>{progressNote}</small>}
          <small>{details}</small>
        </div>
        <div>
          <strong>{finished} di {counts.total} {counts.total === 1 ? "ricerca conclusa" : "ricerche concluse"}</strong>
          <progress value={finished} max={counts.total} aria-label="Ricerche concluse" />
        </div>
        {action}
      </div>
      {children}
      {single && singleResults.length === counts.total && visibleResults.length > 0 && (
        <div className={styles.resultsHeader}>
          <div><p className={styles.eyebrow}>Risultati per “{partNumbers[0]}”{filter && ` · ${SUPPLIERS[filter].name}`}</p>
            <h2>{resultHeading(visibleResults)}</h2></div>
        </div>
      )}
      <p className={styles.accessIntro}>{notice}</p>
      <p className={styles.resultHint}>
        {!single && "Apri un codice per vedere i dettagli. "}
        {visibleResults.some(result => result.offers.length) && "Apri un articolo per verificare IVA, confezione e base prezzo. "}
        {active ? action ? "Se cambi account, ferma la ricerca e cancella i risultati." : "Mantieni lo stesso account durante la ricerca."
          : "Prima di cambiare account, cancella i risultati."}
      </p>
      {partNumbers.map(query => {
        const tasks = searches.filter(t => t.query === query);
        const done = tasks.filter(t => !unfinished(t) && t.state !== "suspended").length;
        const results = tasks.map(task => (
          <div key={task.supplier} hidden={filter && filter !== task.supplier}>
            {task.result ? renderResult(task.result, task) : <div className={styles.supplierStatus} data-task={task.state}>
              <strong>{SUPPLIERS[task.supplier].name} · {cellLabel(task, pause)}</strong>
              {task.state === "intervention" && <span>Ricerca non avviata. Verifica la prima interruzione per questo fornitore.</span>}
              {task.state === "interrupted" && "Operazione interrotta. Verifica il codice prima di ripetere la ricerca."}
              {task.state === "suspended" && (pause === "waiting" ? "Potrai riprendere al termine delle altre ricerche."
                : pause === "ready" ? "Usa «Riprendi ricerca» sopra i risultati." : "Ripresa non disponibile.")}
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
                  Tutti
                </button>
                {tasks.map(task => (
                  <button type="button" key={task.supplier} aria-pressed={filter === task.supplier}
                    onClick={() => setFilter(task.supplier)}>
                    {SUPPLIERS[task.supplier].name}
                    <span>{cellLabel(task, pause)}</span>
                    {task.result?.status === "partial" && <small>Parziale</small>}
                  </button>
                ))}
              </div>
            )}
            <SuggestionNotice tasks={filter ? tasks.filter(t => t.supplier === filter) : tasks} />
            {results}
          </div>
        );
        return (
          <details className={styles.batchCode} key={query} data-code={query}>
            <summary>
              <strong>{query}<small>{done}/{tasks.length} {tasks.length === 1 ? "fornitore" : "fornitori"}</small></strong>
              <span className={styles.supplierCells}>
                {tasks.map(task => (
                  <span key={task.supplier} data-state={task.state} data-partial={task.result?.status === "partial" || undefined}
                    data-suggested={task.result?.offers.some(offer => offer.matchKind === "uncertain") || undefined}>
                    <b>{SUPPLIERS[task.supplier].name}</b>
                    {cellLabel(task, pause)}
                    {task.result?.status === "partial" && <small>Parziale</small>}
                  </span>
                ))}
              </span>
              <SuggestionNotice tasks={tasks} />
            </summary>
            {results}
          </details>
        );
      })}
    </section>
  );
}
