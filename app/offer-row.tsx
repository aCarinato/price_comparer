import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";
import { granitProductUrl } from "@/lib/suppliers/granit-site";
import { splitReferences } from "@/lib/suppliers/normalization";
import type { MatchKind, Money, Offer } from "@/lib/suppliers/types";
import { availability, cents, classificationLabels, ordered, priceText, stockLabels, type Sort } from "./comparison";
import styles from "./comparison.module.css";

export function CopyCode({ code, query = false }: { code: string; query?: boolean }) {
  const [status, setStatus] = useState<"copied" | "manual">();
  const field = useRef<HTMLInputElement>(null);
  const label = `Copia codice ${query ? "cercato" : "articolo"} ${code}`;
  useEffect(() => {
    if (status === "manual") field.current?.select();
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus(undefined), 1800);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setStatus("copied");
    } catch {
      setStatus("manual");
    }
  }

  return <span className={styles.copy}>
    <button type="button" className={styles.icon} onClick={copy} title={label} aria-label={label}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="8" y="8" width="12" height="13" rx="2" /><path d="M15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h1" />
      </svg>
    </button>
    <span role="status">{status === "copied" && <span className={styles.copied}>Copiato</span>}</span>
    {status === "manual" && <label className={styles.manual}>
      Copia manualmente
      <input ref={field} readOnly value={code} onFocus={event => event.currentTarget.select()}
        onBlur={() => setStatus(undefined)} />
    </label>}
  </span>;
}

export function Stock({ offer }: { offer: Offer }) {
  const value = availability(offer.availabilityText);
  const label = value === "unavailable" && /^non più fornibile[.!]*$/i.test(offer.availabilityText?.trim() ?? "")
    ? "Non più fornibile" : stockLabels[value];
  return <span className={styles.stock} data-stock={value} title={offer.availabilityText}>{label}</span>;
}

export function Price({ offer }: { offer: Offer }) {
  const valid = cents(offer.customerPrice) !== undefined;
  return <span className={styles.price} data-valid={valid}>
    {offer.promotion && valid && <em>Promo</em>}
    <strong>{priceText(offer.customerPrice)}</strong>
    {!valid && offer.customerPrice?.displayed && <small>Prezzo da verificare</small>}
  </span>;
}

function OfferImage({ offer, large = false }: { offer: Offer; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  return <span className={large ? styles.large : styles.thumb}>
    {offer.imageUrl && !failed ?
      <Image src={offer.imageUrl} referrerPolicy="no-referrer" alt={`Immagine prodotto ${offer.supplierArticleCode}`}
        fill sizes={large ? "136px" : "44px"} onError={() => setFailed(true)} unoptimized />
      : large ? "Immagine non disponibile" : <span aria-label="Immagine non disponibile">—</span>}
  </span>;
}

function Amount({ money }: { money?: Money }) {
  const formatted = priceText(money);
  // Preserve any additional information supplied alongside a price, such as VAT.
  const source = money?.displayed.replace(/\s+/g, " ").trim();
  return <>{formatted}{source && cents(money) === undefined ? <small> · Prezzo da verificare</small>
    : source && source !== formatted.replace(/\s+/g, " ") && <small> · {source}</small>}</>;
}

const fields: Record<string, string> = {
  customerPrice: "prezzo cliente", availabilityText: "disponibilità", manufacturerReferences: "riferimenti produttore",
};
const retrieved = new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "medium" });

const matchLabels: Record<MatchKind, string> = {
  exact_reference: "Esatto", supplier_declared_compatibility: "Compatibile", uncertain: "Da verificare",
};
const matchDescriptions: Record<MatchKind, string> = {
  exact_reference: "Il codice articolo coincide con il codice cercato.",
  supplier_declared_compatibility: "Compatibilità dichiarata dal fornitore.",
  uncertain: "Compatibilità non confermata. Controlla i riferimenti del produttore.",
};

function CommercialDetails({ offer }: { offer: Offer }) {
  const grossNet = offer.supplier === "kramp" || offer.supplier === "granit";
  const alternatives = offer.supplier === "kramp" && offer.rawLabels["Codice alternativo"];
  return <div className={styles.details}>
    <OfferImage key={offer.imageUrl} offer={offer} large />
    <div>
      <p>{offer.description}</p>
      <div className={styles.facts}>
        <dl>
          <div><dt>Articolo</dt><dd>{offer.supplierName} · {offer.supplierArticleCode}</dd></div>
          {alternatives ? <>
            <div><dt>Codici originali</dt><dd>{offer.rawLabels["Codice originale"] || "Non indicati"}</dd></div>
            <div><dt>Codici alternativi</dt><dd>{alternatives}</dd></div>
          </> : <div><dt>Riferimenti produttore</dt><dd>{offer.manufacturerReferences.join(", ") || "Non indicati"}</dd></div>}
          <div><dt>Corrispondenza</dt><dd>{matchDescriptions[offer.matchKind]}</dd></div>
        </dl>
        <dl>
          <div><dt>Marca prodotto</dt><dd>{offer.productBrand ?? "Non identificata"}</dd></div>
          <div><dt>Natura (dato fornitore)</dt><dd>{offer.classificationLabel}</dd></div>
          <div><dt>Disponibilità indicata</dt><dd>{offer.availabilityText || "Non verificata"}</dd></div>
        </dl>
        <dl>
          {offer.listPrice && <div><dt>{grossNet ? "Prezzo lordo mostrato" : "Prezzo di listino"}</dt><dd><Amount money={offer.listPrice} /></dd></div>}
          <div><dt>{grossNet ? "Prezzo netto mostrato" : "Prezzo cliente"}{offer.promotion && " in promozione"}</dt><dd><Amount money={offer.customerPrice} /></dd></div>
          <div><dt>IVA</dt><dd>{offer.vatLabel || "Non verificata"}</dd></div>
          <div><dt>Confezione / base prezzo</dt><dd>
            {offer.packQuantity && !offer.priceBasisLabel.includes(String(offer.packQuantity)) && `Quantità ${offer.packQuantity} · `}
            {offer.priceBasisLabel || "Non verificata"}
          </dd></div>
        </dl>
      </div>
      {offer.incompleteFields.length > 0 && <p className={styles.warning}>
        Dati da verificare · {offer.incompleteFields.map(name => fields[name] ?? name).join(", ")}
      </p>}
      <small>Rilevato il {retrieved.format(new Date(offer.retrievedAt))}</small>
    </div>
  </div>;
}

function OfferRow({ offer, showSupplier, hidden }: { offer: Offer; showSupplier: boolean; hidden: boolean }) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const search = offer.supplier === "granit" && !granitProductUrl(offer.productUrl);
  const action = search ? "Apri risultati su Granit" : `Apri prodotto su ${offer.supplierName}`;
  const expand = `${open ? "Nascondi" : "Mostra"} dettagli di ${offer.supplierArticleCode} · ${offer.supplierName}`;
  const refs = offer.supplier === "kramp" && offer.rawLabels["Codice alternativo"]
    ? splitReferences(offer.rawLabels["Codice originale"] ?? "") : offer.manufacturerReferences;
  const basis = offer.priceBasis === "piece" ? "Pezzo" : offer.priceBasis === "pack" ? "Confezione" : "";
  const vat = offer.vatTreatment === "included" ? "IVA incl." : offer.vatTreatment === "excluded" ? "IVA escl." : "";
  return <tbody data-offer={offer.supplierArticleCode} data-supplier={offer.supplier} data-match={offer.matchKind}
    data-open={open} hidden={hidden}>
    <tr className={styles.row} data-summary onClick={event => {
      if (!(event.target as Element).closest("a, button, input, label")) setOpen(!open);
    }}>
      <td className={styles.photo}><OfferImage key={offer.imageUrl} offer={offer} /></td>
      {showSupplier && <td className={styles.vendor}>{offer.supplierName}</td>}
      <th scope="row" className={styles.article}>{offer.supplierArticleCode}</th>
      <td className={styles.description}>
        <span title={offer.description}>{offer.description}</span>
        {offer.matchKind === "uncertain" && <small>
          {refs.length ? `Rif. produttore · ${refs.slice(0, 2).join(", ")}` : "Riferimenti produttore non indicati"}
          {refs.length > 2 && ` (+${refs.length - 2})`}
        </small>}
      </td>
      <td className={styles.type}>{classificationLabels[offer.classification]}</td>
      <td className={styles.match} title={matchDescriptions[offer.matchKind]}>{matchLabels[offer.matchKind]}</td>
      <td className={styles.availability}><Stock offer={offer} /></td>
      <td className={styles.value}>
        <Price offer={offer} />
        <small>{[basis, vat].filter(Boolean).join(" · ")}</small>
      </td>
      <td className={styles.tools}>
        <div className={styles.actions}>
          <CopyCode code={offer.supplierArticleCode} />
          <a className={styles.icon} href={offer.productUrl} target="_blank" rel="noopener noreferrer"
            referrerPolicy="no-referrer" title={action} aria-label={`${action} · ${offer.supplierArticleCode}`}>
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M14 4h6v6M20 4 10 14M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5" />
            </svg>
          </a>
          <button type="button" className={styles.icon} aria-expanded={open} aria-controls={detailId}
            onClick={() => setOpen(!open)} title={expand} aria-label={expand} data-expand />
        </div>
      </td>
    </tr>
    <tr id={detailId} hidden={!open} className={styles.detailRow}>
      <td colSpan={showSupplier ? 9 : 8}>{open && <CommercialDetails offer={offer} />}</td>
    </tr>
  </tbody>;
}

export function OfferTable({ query, offers, sort, supplier, expandSuggestions, suggestionLabel }: {
  query: string; offers: Offer[]; sort: Sort; supplier?: string; expandSuggestions: boolean; suggestionLabel?: string;
}) {
  const [showExtra, setShowExtra] = useState(false);
  const [showOnly, setShowOnly] = useState(true);
  if (!offers.length) return null;
  const sorted = ordered(offers, sort);
  const confirmed = sorted.filter(offer => offer.matchKind !== "uncertain");
  const suggestions = sorted.filter(offer => offer.matchKind === "uncertain");
  // Closing extra suggestions must not hide every row when filtering to suggestions only.
  const open = expandSuggestions ? showOnly : showExtra;
  const setOpen = expandSuggestions ? setShowOnly : setShowExtra;
  const count = suggestions.length;
  const toggleLabel = `${open ? "Nascondi" : "Mostra"} ${count} ${count === 1 ? "suggerimento" : "suggerimenti"} da verificare`;
  const renderRow = (offer: Offer) => <OfferRow key={JSON.stringify([offer.supplier, offer.supplierArticleCode, offer.productUrl])}
    offer={offer} showSupplier={!supplier} hidden={offer.matchKind === "uncertain" && !open} />;
  return <table className={styles.offers} aria-label={`Offerte${supplier ? " di " + supplier : ""} per ${query}`}>
    <thead hidden={!confirmed.length && !open}><tr>
      <th scope="col" className={styles.photo}>Foto</th>
      {!supplier && <th scope="col" className={styles.vendor}>Fornitore</th>}
      <th scope="col" className={styles.article}>Codice</th>
      <th scope="col">Descrizione</th>
      <th scope="col" className={styles.type}>Tipo</th>
      <th scope="col" className={styles.match}>Corrispondenza</th>
      <th scope="col" className={styles.availability}>Disponibilità</th>
      <th scope="col" className={styles.value}>Prezzo</th>
      <th scope="col" className={styles.tools}>Azioni</th>
    </tr></thead>
    {confirmed.map(renderRow)}
    {count > 0 && <tbody><tr><td className={styles.suggestionBar} colSpan={supplier ? 8 : 9}>
      <button className={styles.suggestions} type="button" aria-expanded={open} title={toggleLabel} onClick={() => setOpen(!open)}>
        {open && suggestionLabel ? suggestionLabel : toggleLabel}
      </button>
      {open && (suggestionLabel || !expandSuggestions) && <span className={styles.warning}>
        {suggestionLabel ? `Compatibilità con ${query} da verificare.` : "Controlla i riferimenti del produttore prima di ordinare."}
      </span>}
    </td></tr></tbody>}
    {suggestions.map(renderRow)}
  </table>;
}
