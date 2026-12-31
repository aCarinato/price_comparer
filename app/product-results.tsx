import { useId, useState, type ReactNode } from "react";
import { unfinished, type TaskState } from "@/lib/extension/batch-protocol";
import { SUPPLIERS } from "@/lib/providers/capabilities";
import { permissionDenied, resultHeading } from "@/lib/providers/outcomes";
import type { MatchKind, Offer, ResultSupplierId } from "@/lib/suppliers/types";
import { classificationLabels, matchOrder, ordered, summarize, type ResultTask } from "./comparison";
import { CopyCode, OfferRow, Price, Stock } from "./offer-row";
import { SupplierStatus } from "./result-status";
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
  if (task.state === "suspended" && pause) return pause === "waiting" ? "In pausa · attendi" : "Da riprendere";
  const result = task.result;
  if (result?.status === "login_required") return "Accesso richiesto";
  if (result && permissionDenied(result)) return "Permesso richiesto";
  if (result?.status === "access_blocked") return "Accesso bloccato";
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
      {more && <span>{more}</span>}
    </> : <strong className={uncertain ? styles.warning : undefined}>{more || cellLabel(task, pause)}</strong>}
    {task.result?.status === "partial" && <span className={styles.partial}>Parziale</span>}
  </>;
}

function TaskStatus({ task, pause, action, visible }: { task: ResultTask; pause?: Pause; action?: ReactNode; visible: number }) {
  if (task.result) return <><SupplierStatus supplierResult={task.result} visible={visible} />{action}</>;
  return <div className={page.supplierStatus} data-task={task.state}>
    <strong>{SUPPLIERS[task.supplier].name} · {cellLabel(task, pause)}</strong>
    {task.state === "intervention" && <span>Ricerca non avviata. Verifica la prima interruzione per questo fornitore.</span>}
    {task.state === "interrupted" && "Operazione interrotta. Verifica il codice prima di ripetere la ricerca."}
    {task.state === "suspended" && (pause === "waiting" ? "Potrai riprendere al termine delle altre ricerche."
      : pause === "ready" ? "Usa «Riprendi ricerca» sopra i risultati." : "Ripresa non disponibile.")}
    {task.state === "storage_limit" && "Risultato non salvato per limite di memoria."}
    {task.state === "failed" && <span>Ricerca interrotta o risultato non disponibile. Riprova manualmente.</span>}
  </div>;
}

function OfferGroup({ query, kind, offers, bySupplier, expanded }: {
  query: string; kind: MatchKind; offers: Offer[]; bySupplier: boolean; expanded: boolean;
}) {
  const [choice, setChoice] = useState<boolean>();
  const id = useId();
  if (!offers.length) return null;
  const uncertain = kind === "uncertain";
  const open = !uncertain || (choice ?? expanded);
  return <section className={styles.group} data-kind={kind}>
    {uncertain ? <button className={styles.suggestions} type="button" aria-expanded={open} aria-controls={id}
      onClick={() => setChoice(!open)}>
      {offers.length} {offers.length === 1 ? "suggerimento" : "suggerimenti"} da verificare
    </button> : <h3>
      {kind === "exact_reference" ? "Codice articolo esatto" : "Compatibilità dichiarata dal fornitore"}
      <span>{offers.length}</span>
    </h3>}
    <div id={id} hidden={!open}>
      {uncertain && <p className={styles.warning}><strong>Compatibilità con {query} da verificare.</strong>{" "}
        Confronta i riferimenti del produttore prima di ordinare.</p>}
      {offers.map(offer => <OfferRow key={JSON.stringify([query, offer.supplier, offer.supplierArticleCode, offer.productUrl])}
        offer={offer} bySupplier={bySupplier} />)}
    </div>
  </section>;
}

function Groups({ query, offers, view, onlySuggestions }: { query: string; offers: Offer[]; view: View; onlySuggestions: boolean }) {
  const sorted = ordered(offers, view.sort);
  return matchOrder.map(kind => <OfferGroup key={kind} query={query} kind={kind}
    bySupplier={view.bySupplier} offers={sorted.filter(offer => offer.matchKind === kind)} expanded={onlySuggestions} />);
}

export interface ProductProps<T extends ResultTask> {
  query: string;
  tasks: T[];
  offers: Offer[];
  pause?: Pause;
  view: View;
  renderAction?: (task: T) => ReactNode;
}

function SuggestionNotice({ tasks, view }: { tasks: ResultTask[]; view: View }) {
  // A filter for suggestions must not imply the complete search had no matches.
  const relevant = tasks.filter(task => !view.filters.supplier || task.supplier === view.filters.supplier);
  const all = relevant.flatMap(t => t.result?.offers ?? []);
  if (!all.length || !all.every(offer => offer.matchKind === "uncertain")) return null;
  const waiting = relevant.some(task => unfinished(task) || task.state === "suspended");
  return <p className={styles.warning}>
    <b>{waiting ? "Finora solo suggerimenti." : "Solo suggerimenti."}</b>{" "}
    Nessuna corrispondenza confermata nei dati ricevuti. Controlla il codice produttore, incluso il suffisso.
  </p>;
}

export function ProductResults<T extends ResultTask>({ query, tasks, offers, pause, view, renderAction, single }: ProductProps<T> & { single?: boolean }) {
  const filteredOut = !offers.length && tasks.some(task => task.result?.offers.length);
  const onlySuggestions = offers.every(offer => offer.matchKind === "uncertain");
  const statuses = tasks.map(task => {
    const visible = offers.filter(offer => offer.supplier === task.supplier);
    const success = task.result?.status === "success" && !task.result.message;
    if (!visible.length && success && task.result?.offers.length) return null;
    return <div key={task.supplier} className={styles.supplier}>
      <TaskStatus task={task} pause={pause} action={renderAction?.(task)} visible={visible.length} />
      {view.bySupplier && <Groups query={query} offers={visible} view={view} onlySuggestions={onlySuggestions} />}
    </div>;
  });
  return <div className={styles.product}>
    {single && <SuggestionNotice tasks={tasks} view={view} />}
    {filteredOut && <p className={styles.warning}>Nessuna offerta con questi filtri per {query}.</p>}
    <div className={view.bySupplier ? styles.bySupplier : styles.outcomes}>{statuses}</div>
    {!view.bySupplier && <Groups query={query} offers={offers} view={view} onlySuggestions={onlySuggestions} />}
  </div>;
}

export function MatrixRow<T extends ResultTask>(props: ProductProps<T>) {
  const { query, tasks, offers, pause, view } = props;
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<{ supplier: ResultSupplierId; view: View }>();
  const supplier = scope?.view === view ? scope.supplier : undefined;
  const id = useId();
  const done = tasks.filter(t => !unfinished(t) && t.state !== "suspended").length;
  return <tbody data-code={query} data-open={open}>
    <tr>
      <th scope="row">
        <div className={styles.code}>
          <button type="button" data-toggle aria-expanded={open} aria-controls={id}
            onClick={() => { setOpen(!open); setScope(undefined); }}>
            {query}<small>{done}/{tasks.length} {tasks.length === 1 ? "fornitore" : "fornitori"}</small>
          </button>
          <CopyCode code={query} query />
        </div>
      </th>
      {tasks.map(task => {
        const matches = offers.filter(offer => offer.supplier === task.supplier);
        const selected = open && supplier === task.supplier;
        return <td key={task.supplier} data-supplier={task.supplier}>
          <button type="button" className={styles.cell} data-state={task.state}
            title={`Vedi dettagli di ${SUPPLIERS[task.supplier].name} per ${query}`}
            data-partial={task.result?.status === "partial" || undefined}
            data-suggested={matches.some(offer => offer.matchKind === "uncertain") || undefined}
            aria-expanded={selected} aria-controls={id}
            onClick={() => {
              setOpen(true);
              setScope(selected || !matches.length ? undefined : { supplier: task.supplier, view });
            }}>
            <SupplierCell task={task} offers={matches} pause={pause} />
          </button>
        </td>;
      })}
    </tr>
    <tr className={styles.extra}>
      <td colSpan={tasks.length + 1}>
        <SuggestionNotice tasks={tasks} view={view} />
        <div hidden={!open} id={id}>
          {supplier && <div className={styles.scope}>
            Offerte di {SUPPLIERS[supplier].name}
            <button type="button" onClick={() => setScope(undefined)}>Torna al confronto</button>
          </div>}
          {open && <ProductResults {...props} offers={supplier ? offers.filter(item => item.supplier === supplier) : offers} />}
        </div>
      </td>
    </tr>
  </tbody>;
}
