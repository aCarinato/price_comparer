import SearchClient from "./search-client";
import { pilotMode } from "@/lib/app-mode";
import styles from "./page.module.css";

export default function Home() {
  return (
    <div className={styles.page}>
      <header className={styles.siteHeader}>
        <div className={styles.brandMark} aria-hidden="true">R</div>
        <div><strong>Ricambi chiari</strong><span>Confronto fornitori</span></div>
        <span className={styles.phase}>{pilotMode ? "Beta" : "Prototipo · Fase 6"}</span>
      </header>
      <main className={styles.main}>
        <section className={styles.hero}>
          <h1>Confronta prezzi e disponibilità dei ricambi</h1>
          <p>Inserisci il codice produttore completo, compreso il suffisso. I risultati distinguono il codice articolo esatto, la compatibilità dichiarata dal fornitore e i suggerimenti da verificare.</p>
        </section>
        <SearchClient />
      </main>
      <footer className={styles.siteFooter}>I dati arrivano dal sito del fornitore al momento della ricerca. Verificali prima dell’acquisto.</footer>
    </div>
  );
}
