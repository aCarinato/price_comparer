import { useId, useRef, useState, type ReactNode } from "react";
import { unfinished, type TaskState } from "@/lib/extension/batch-protocol";
import { SUPPLIERS } from "@/lib/providers/capabilities";
import { permissionDenied, resultHeading } from "@/lib/providers/outcomes";
import type { Offer, ResultSupplierId } from "@/lib/suppliers/types";
import { classificationLabels, summarize, wasSkipped, type ResultTask } from "./comparison";
import { CopyCode, OfferTable, Price, Stock } from "./offer-row";
import { SupplierStatus, TechnicalDetails } from "./result-status";
import type { View } from "./results-toolbar";
import page from "./page.module.css";
import styles from "./comparison.module.css";

const labels: Record<TaskState, string> = {
  pending: "In attesa", running: "In corso", completed: "Completata",
  failed: "Errore", cancelled: "Annullata", intervention: "Verifica necessaria",
  suspended: "Non avviata", interrupted: "Interrotta", storage_limit: "Risultato non salvato",
};
export type Pause = "waiting" | "ready";

function cellLabel(task: ResultTask, pause?: Pause) {
  if (wasSkipped(task)) return "Non avviata";
  if (task.state === "suspended" && pause) return pause === "waiting" ? "In pausa · attendi" : "Da riprendere";
  const result = task.result;
  if (result?.status === "login_required") return "Accesso richiesto";
  if (result && permissionDenied(result)) return "Permesso richiesto";
  if (result?.status === "access_blocked") return "Accesso bloccato";
  if (result?.status === "access_unverified") return "Accesso da verificare";
  if (result?.diagnostics?.some(d => d.code === "extension_tab_released")) return "Controllo scheda perso";
  if (result?.diagnostics?.some(d => d.code === "extension_tab_closed")) return "Scheda chiusa";
  if (result?.status === "extraction_error") return "Esito non verificato";
  if (result?.status === "timeout") return "Tempo scaduto";
  if (!result || task.state !== "completed") return labels[task.state];
  return result.offers.length ? "Fuori filtro" : resultHeading([result]);
}

function SupplierCell({ task, offers, pause }: { task: ResultTask; offers: Offer[]; pause?: Pause }) {
  const { main, alternative, uncertain, others } = summarize(offers);
  const more = [others && `+${others} ${others === 1 ? "offerta" : "offerte"}`, uncertain && `${uncertain} da verificare`].filter(Boolean).join(" · ");
  return <>
    <b className={styles.mobileName}>{SUPPLIERS[task.supplier].name}</b>
    {main ? <>
      <span className={styles.mainPrice}>
        {main.classification !== "unknown" && <span>{classificationLabels[main.classification]}</span>}
        <Price offer={main} />
      </span>
      <span className={styles.relationship}>
        <b data-compatible={main.matchKind === "supplier_declared_compatibility"}>
          {main.matchKind === "exact_reference" ? "Esatto" : "Compatibile"}
        </b>
        <Stock offer={main} />
      </span>
      {alternative && <span className={styles.alternative}>Compatibile disponibile <Price offer={alternative} /></span>}
    </> : <strong className={uncertain ? styles.warning : undefined}>{more || cellLabel(task, pause)}</strong>}
    {((main && more) || task.result?.status === "partial") && <span className={styles.cellNote}>
      {main && more && <span>{more}</span>}
      {task.result?.status === "partial" && <span className={styles.partial}>Parziale</span>}
    </span>}
  </>;
}

function TaskStatus({ task, pause, action, stopCode, focused }: {
  task: ResultTask; pause?: Pause; action?: ReactNode; stopCode?: string; focused: boolean;
}) {
  if (task.result) return <><SupplierStatus supplierResult={task.result} alternativeQuery={task.alternativeQuery} focused={focused} />{action}</>;
  return <div className={page.supplierStatus} data-task={task.state}>
    <strong>{!focused && SUPPLIERS[task.supplier].name + " · "}{cellLabel(task, pause)}</strong>
    {task.state === "intervention" && <span>{wasSkipped(task) && stopCode
      ? `La ricerca si è fermata sul codice ${stopCode}. Apri quella riga per i dettagli.`
      : "Verifica la prima interruzione per questo fornitore."}</span>}
    {task.state === "interrupted" && "Operazione interrotta. Verifica il codice prima di ripetere la ricerca."}
    {task.state === "suspended" && (pause === "waiting" ? "Potrai riprendere al termine delle altre ricerche."
      : pause === "ready" ? "Usa «Riprendi ricerca» sopra i risultati." : "Ripresa non disponibile.")}
    {task.state === "storage_limit" && "Risultato non salvato per limite di memoria."}
    {task.state === "failed" && <span>Ricerca interrotta o risultato non disponibile. Riprova manualmente.</span>}
  </div>;
}

export interface ProductProps<T extends ResultTask> {
  query: string;
  tasks: T[];
  stopCodes: ReadonlyMap<ResultSupplierId, string>;
  offers: Offer[];
  pause?: Pause;
  view: View;
  renderAction?: (task: T) => ReactNode;
}

function suggestionLabel(tasks: ResultTask[], view: View) {
  // A filter for suggestions must not imply the complete search had no matches.
  const relevant = tasks.filter(task => !view.filters.supplier || task.supplier === view.filters.supplier);
  const all = relevant.flatMap(t => t.result?.offers ?? []);
  if (!all.length || !all.every(offer => offer.matchKind === "uncertain")) return;
  const waiting = relevant.some(task => unfinished(task) || task.state === "suspended");
  return waiting ? "Finora solo suggerimenti." : "Solo suggerimenti.";
}

export function ProductResults<T extends ResultTask>(props: ProductProps<T> & { supplier?: ResultSupplierId }) {
  const { query, pause, view, renderAction, stopCodes, supplier } = props;
  // Scope the whole panel, including empty states, recovery controls and diagnostics.
  const scope = supplier || view.filters.supplier;
  const tasks = scope ? props.tasks.filter(task => task.supplier === scope) : props.tasks;
  const offers = scope ? props.offers.filter(offer => offer.supplier === scope) : props.offers;
  const results = tasks.flatMap(task => task.result ?? []);
  const filteredOut = !offers.length && results.some(result => result.offers.length);
  const onlySuggestions = offers.length > 0 && offers.every(offer => offer.matchKind === "uncertain");
  const grouped = view.bySupplier && !supplier;
  const tableProps = { query, sort: view.sort, expandSuggestions: onlySuggestions };
  const notice = onlySuggestions ? suggestionLabel(tasks, view) : undefined;
  const statuses = tasks.map(task => {
    const visible = grouped ? offers.filter(offer => offer.supplier === task.supplier) : [];
    const showStatus = task.result?.status !== "success";
    if (!visible.length && !showStatus) return null;
    return <div key={task.supplier} className={styles.supplier}>
      {showStatus ? <TaskStatus task={task} focused={!!supplier} pause={pause} action={renderAction?.(task)} stopCode={stopCodes.get(task.supplier)} />
        : <h3 className={styles.supplierName}>{SUPPLIERS[task.supplier].name}</h3>}
      {grouped && <OfferTable {...tableProps} offers={visible} supplier={SUPPLIERS[task.supplier].name} />}
    </div>;
  });
  return <div className={styles.product}>
    {filteredOut && <p className={styles.warning}>Nessuna offerta con questi filtri per {query}. Premi «Azzera filtri» per rivedere le offerte.</p>}
    {grouped && notice && <p className={styles.warning}><b>{notice}</b> Compatibilità con {query} da verificare.</p>}
    <div className={grouped ? styles.bySupplier : styles.outcomes}>{statuses}</div>
    {!grouped && <OfferTable {...tableProps} offers={offers} supplier={supplier && SUPPLIERS[supplier].name} suggestionLabel={notice} />}
    <TechnicalDetails results={results} />
  </div>;
}

export function MatrixRow<T extends ResultTask>(props: ProductProps<T>) {
  const { query, tasks, offers, pause, view } = props;
  const [panel, setPanel] = useState<"comparison" | ResultSupplierId>();
  const open = panel !== undefined;
  const supplier = panel === "comparison" ? undefined : panel;
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  const heading = useId();
  const done = tasks.filter(t => !unfinished(t) && t.state !== "suspended" && !wasSkipped(t)).length;
  const notice = !open && suggestionLabel(tasks, view);
  const visible = supplier ? offers.filter(offer => offer.supplier === supplier) : offers;
  const suggestions = visible.filter(offer => offer.matchKind === "uncertain").length;
  const confirmed = visible.length - suggestions;
  return <tbody data-code={query} data-open={open}>
    <tr className={styles.matrixRow}>
      <th scope="row">
        <div className={styles.code}>
          <button type="button" data-toggle ref={toggle} aria-expanded={panel === "comparison"} aria-controls={id}
            title={panel === "comparison" ? "Chiudi confronto" : "Confronta i fornitori"}
            onClick={() => setPanel(panel === "comparison" ? undefined : "comparison")}>
            {query}{done < tasks.length && <small>{done}/{tasks.length} {tasks.length === 1 ? "fornitore" : "fornitori"}</small>}
          </button>
          <CopyCode code={query} query />
        </div>
      </th>
      {tasks.map(task => {
        const matches = offers.filter(offer => offer.supplier === task.supplier);
        const selected = open && supplier === task.supplier;
        return <td key={task.supplier} data-supplier={task.supplier}>
          <button type="button" className={styles.cell} data-state={task.state}
            data-skipped={wasSkipped(task) || undefined}
            title={`${selected ? "Chiudi" : "Vedi"} dettagli di ${SUPPLIERS[task.supplier].name} per ${query}`}
            data-partial={task.result?.status === "partial" || undefined}
            data-suggested={matches.some(offer => offer.matchKind === "uncertain") || undefined}
            aria-expanded={selected} aria-controls={id}
            onClick={() => setPanel(selected ? undefined : task.supplier)}>
            <SupplierCell task={task} offers={matches} pause={pause} />
          </button>
        </td>;
      })}
    </tr>
    <tr className={styles.extra}>
      <td colSpan={tasks.length + 1}>
        {notice && <p className={styles.warning}><b>{notice}</b> Controlla il codice produttore, incluso il suffisso.</p>}
        <div hidden={!open} id={id} role="region" aria-labelledby={open ? heading : undefined}>
          {open && <>
            <div className={styles.scope}>
              <h2 id={heading}>{supplier ? SUPPLIERS[supplier].name : "Confronto fornitori"} <span>· {query}</span>
                {confirmed > 0 && <small> · {confirmed} {confirmed === 1 ? "offerta" : "offerte"}</small>}
                {suggestions > 0 && <small> · {suggestions} {suggestions === 1 ? "suggerimento" : "suggerimenti"}</small>}
              </h2>
              {supplier && <button type="button" onClick={() => { setPanel("comparison"); toggle.current?.focus({ preventScroll: true }); }}>
                Torna al confronto
              </button>}
              <button type="button" onClick={() => { setPanel(undefined); toggle.current?.focus({ preventScroll: true }); }}>Chiudi</button>
            </div>
            <ProductResults key={panel} {...props} supplier={supplier} />
          </>}
        </div>
      </td>
    </tr>
  </tbody>;
}
