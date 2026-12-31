import { useState, type ReactNode } from "react";
import { pilotMode } from "@/lib/app-mode";
import { taskResultState } from "@/lib/extension/batch-protocol";
import { SUPPLIERS, SUPPLIER_IDS } from "@/lib/providers/capabilities";
import { resultHeading } from "@/lib/providers/outcomes";
import type { BatchSearchStatus, DisplaySupplierLookupResult } from "@/lib/suppliers/types";
import { matches, progress, type ResultTask } from "./comparison";
import { CopyCode } from "./offer-row";
import { MatrixRow, ProductResults, type Pause } from "./product-results";
import { initialView, ResultsToolbar } from "./results-toolbar";
import styles from "./page.module.css";
import comparison from "./comparison.module.css";

export type { ResultTask } from "./comparison";

type ProgressStatus = BatchSearchStatus | "paused";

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
  provider, partNumbers, tasks, status, progressNote, pause, action, notice, children, renderAction,
}: {
  provider: "Playwright" | "Chrome" | "Agente AI";
  partNumbers: string[];
  tasks: T[];
  status: ProgressStatus;
  progressNote?: string;
  pause?: Pause;
  action?: ReactNode;
  notice?: ReactNode;
  children?: ReactNode;
  renderAction?: (task: T) => ReactNode;
}) {
  const [view, setView] = useState(initialView);
  const single = partNumbers.length === 1;
  const counts = progress(tasks);
  const active = status === "running" || status === "cancelling";
  const details = [
    counts.pending && `${counts.pending} in attesa`,
    counts.running && `${counts.running} in corso`,
    counts.complete && `${counts.complete} ${counts.complete === 1 ? "completa" : "complete"}`,
    counts.partial && `${counts.partial} ${counts.partial === 1 ? "parziale" : "parziali"}`,
    counts.failed && `${counts.failed} ${counts.failed === 1 ? "errore" : "errori"}`,
    counts.cancelled && `${counts.cancelled} ${counts.cancelled === 1 ? "annullata" : "annullate"}`,
    counts.needsReview && `${counts.needsReview} da verificare`,
    counts.interrupted && `${counts.interrupted} ${counts.interrupted === 1 ? "interrotta" : "interrotte"}`,
    counts.suspended && `${counts.suspended} ${pause ? "in pausa" : counts.suspended === 1 ? "non avviata" : "non avviate"}`,
    counts.storage_limit && `${counts.storage_limit} ${counts.storage_limit === 1 ? "non salvata" : "non salvate"}`,
  ].filter(Boolean).join(" · ");
  const suppliers = SUPPLIER_IDS.filter(id => tasks.some(task => task.supplier === id));
  const results = tasks.flatMap(task => task.result ?? []);
  const stopCodes = new Map(tasks.filter(task => task.state === "intervention" && task.result)
    .map(task => [task.supplier, task.query]));
  const rows = partNumbers.map(query => {
    const row = suppliers.flatMap(id => tasks.find(task => task.query === query && task.supplier === id) ?? []);
    const offers = row.flatMap(task => task.result?.offers ?? []).filter(offer => matches(offer, view.filters));
    return { query, tasks: row, offers, pause, view, renderAction, stopCodes };
  });
  const total = results.reduce((sum, result) => sum + result.offers.length, 0);
  return (
    <section className={styles.batchResults} aria-label={`${single ? "Ricerca" : "Ricerca multipla"} ${provider}`}>
      <div className={styles.batchProgress} role="status">
        <div>
          <strong>{progressTitle(provider, single, status)}</strong>
          {progressNote && <small>{progressNote}</small>}
          <small>{details}</small>
        </div>
        <div>
          <strong>{counts.finished} di {counts.total} {counts.skipped
            ? `· ${counts.skipped} ${counts.skipped === 1 ? "non avviata" : "non avviate"}`
            : counts.total === 1 ? "ricerca conclusa" : "ricerche concluse"}</strong>
          <progress value={counts.finished} max={counts.total} aria-label="Avanzamento ricerca" />
        </div>
        {action}
      </div>
      {children}
      <p className={styles.accessIntro}>{notice}</p>
      {single && <div className={comparison.heading}>
        <h2>Risultati per {partNumbers[0]}</h2><CopyCode code={partNumbers[0]} query />
        {!active && results.length === counts.total && <span>Totale · {resultHeading(results)}</span>}
      </div>}
      <p className={styles.resultHint}>
        {!single && "Premi il codice per il confronto o una cella per il singolo fornitore. "}
        {total > 0 && "Prezzi cliente. Controlla IVA e confezione nei dettagli. "}
        {active ? action ? "Se cambi account, ferma la ricerca e cancella i risultati." : "Mantieni lo stesso account durante la ricerca."
          : "Prima di cambiare account, cancella i risultati."}
      </p>
      <ResultsToolbar suppliers={suppliers} view={view} change={setView} total={total}
        count={rows.reduce((sum, row) => sum + row.offers.length, 0)} />
      {view.sort !== "relevance" && <p className={comparison.warning}>
        Ordine per prezzo cliente nel gruppo. IVA e quantità possono differire. Prezzi da verificare in fondo.
      </p>}
      {single ? <ProductResults {...rows[0]} /> :
        <table className={comparison.matrix} aria-label="Confronto per codice e fornitore">
          <thead><tr>
            <th scope="col">Codice cercato</th>
            {suppliers.map(id => <th key={id} scope="col">{SUPPLIERS[id].name}</th>)}
          </tr></thead>
          {rows.map(row => <MatrixRow key={row.query} {...row} />)}
        </table>}
    </section>
  );
}

// Older Chrome single searches and the local agent return standalone results.
export function StandaloneResults({ results, running }: { results: DisplaySupplierLookupResult[]; running?: boolean }) {
  if (!results.length) return <p className={styles.notice}>Ricerca non completata</p>;
  const tasks = results.map(result => ({
    supplier: result.supplier, query: result.query, state: taskResultState(result), result,
  }));
  return <SearchResults tasks={tasks} provider={results[0].run?.method === "agent" ? "Agente AI" : "Chrome"}
    partNumbers={[results[0].query]} status={running ? "running" : "completed"} />;
}
