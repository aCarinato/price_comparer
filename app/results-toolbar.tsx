import { SUPPLIERS } from "@/lib/providers/capabilities";
import type { ResultSupplierId } from "@/lib/suppliers/types";
import { noFilters, type Filters, type Sort } from "./comparison";
import styles from "./comparison.module.css";

export interface View {
  bySupplier: boolean;
  filters: Filters;
  sort: Sort;
}
export const initialView: View = { bySupplier: false, filters: noFilters, sort: "relevance" };

export function ResultsToolbar({ suppliers, view, change, count, total }: {
  suppliers: ResultSupplierId[];
  view: View;
  change: (view: View) => void;
  count: number;
  total: number;
}) {
  const { bySupplier, filters, sort } = view;
  const active = Object.values(filters).some(Boolean);
  function filter(values: Partial<Filters>) {
    change({ ...view, filters: { ...filters, ...values } });
  }
  return <div className={styles.toolbar}>
    <div role="group" aria-label="Raggruppa per" className={styles.segment}>
      <button type="button" aria-pressed={!bySupplier} onClick={() => change({ ...view, bySupplier: false })}>Confronto</button>
      <button type="button" aria-pressed={bySupplier} onClick={() => change({ ...view, bySupplier: true })}>Fornitore</button>
    </div>
    {suppliers.length > 1 && <select aria-label="Filtra per fornitore" value={filters.supplier}
      onChange={event => filter({ supplier: event.target.value as Filters["supplier"] })}>
      <option value="">Tutti i fornitori</option>
      {suppliers.map(id => <option key={id} value={id}>{SUPPLIERS[id].name}</option>)}
    </select>}
    <select aria-label="Corrispondenza" value={filters.match} onChange={event => filter({ match: event.target.value as Filters["match"] })}>
      <option value="">Tutte le corrispondenze</option>
      <option value="exact_reference">Solo codici esatti</option>
      <option value="supplier_declared_compatibility">Compatibilità dichiarata</option>
      <option value="uncertain">Suggerimenti da verificare</option>
    </select>
    <select aria-label="Disponibilità" value={filters.stock} onChange={event => filter({ stock: event.target.value as Filters["stock"] })}>
      <option value="">Ogni disponibilità</option>
      <option value="available">Solo disponibili</option>
      <option value="incoming">In arrivo</option>
      <option value="unavailable">Non disponibili</option>
      <option value="unknown">Da verificare / su richiesta</option>
    </select>
    <select aria-label="Tipo di articolo" value={filters.classification}
      onChange={event => filter({ classification: event.target.value as Filters["classification"] })}>
      <option value="">Tutti i tipi</option>
      <option value="original">Originali</option>
      <option value="aftermarket">Aftermarket</option>
      <option value="unknown">Tipo non verificato</option>
    </select>
    <label><input type="checkbox" checked={filters.priced} onChange={event => filter({ priced: event.target.checked })} /> Solo con prezzo</label>
    <select aria-label="Ordina per" value={sort} onChange={event => change({ ...view, sort: event.target.value as Sort })}>
      <option value="relevance">Rilevanza</option>
      <option value="asc">Prezzo crescente</option>
      <option value="desc">Prezzo decrescente</option>
    </select>
    <span role="status" aria-atomic="true">
      {active && `${count} di `}{total} {total === 1 ? "risultato" : "risultati"}
      {active && count === 0 && total > 0 && " · Nessuna offerta con questi filtri"}
    </span>
    <button className={styles.reset} type="button" disabled={!active && sort === "relevance"}
      onClick={() => change({ ...initialView, bySupplier })}>Azzera filtri</button>
  </div>;
}
