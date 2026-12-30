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
          <p className={styles.eyebrow}>Decisioni d’acquisto, senza giri inutili</p>
          <h1>Tutte le offerte per il ricambio che stai cercando.</h1>
          <p>Inserisci un codice produttore. Vedrai ogni corrispondenza trovata, con prezzo cliente, disponibilità e natura del prodotto senza confondere originali e alternative.</p>
        </section>
        <SearchClient />
      </main>
      <footer className={styles.siteFooter}>I dati arrivano dal sito del fornitore al momento della ricerca. Verificali prima dell’acquisto.</footer>
    </div>
  );
}
