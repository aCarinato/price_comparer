import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { granitProductUrl } from "@/lib/suppliers/granit-site";
import { splitReferences } from "@/lib/suppliers/normalization";
import type { Money, Offer } from "@/lib/suppliers/types";
import { availability, cents, classificationLabels, priceText, stockLabels } from "./comparison";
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
  return <span className={styles.stock} data-stock={value} title={offer.availabilityText}>{stockLabels[value]}</span>;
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

function CommercialDetails({ offer }: { offer: Offer }) {
  const grossNet = offer.supplier === "kramp" || offer.supplier === "granit";
  const alternatives = offer.supplier === "kramp" && offer.rawLabels["Codice alternativo"];
  return <div className={styles.details}>
    <OfferImage key={offer.imageUrl} offer={offer} large />
    <div>
      <p>{offer.description}</p>
      <dl>
        {alternatives ? <>
          <div><dt>Codici originali</dt><dd>{offer.rawLabels["Codice originale"] || "Non indicati"}</dd></div>
          <div><dt>Codici alternativi</dt><dd>{alternatives}</dd></div>
        </> : <div><dt>Riferimenti produttore</dt><dd>{offer.manufacturerReferences.join(", ") || "Non indicati"}</dd></div>}
        <div><dt>Marca prodotto</dt><dd>{offer.productBrand ?? "Non identificata"}</dd></div>
        <div><dt>Natura (dato fornitore)</dt><dd>{offer.classificationLabel}</dd></div>
        <div><dt>Disponibilità indicata</dt><dd>{offer.availabilityText || "Non verificata"}</dd></div>
        <div><dt>{grossNet ? "Prezzo lordo mostrato" : "Prezzo di listino"}</dt><dd><Amount money={offer.listPrice} /></dd></div>
        <div><dt>{grossNet ? "Prezzo netto mostrato" : "Prezzo cliente"}</dt><dd><Amount money={offer.customerPrice} /></dd></div>
        <div><dt>IVA</dt><dd>{offer.vatLabel}</dd></div>
        <div><dt>Confezione / base prezzo</dt><dd>
          {offer.packQuantity && !offer.priceBasisLabel.includes(String(offer.packQuantity)) && `Quantità ${offer.packQuantity} · `}
          {offer.priceBasisLabel}
        </dd></div>
      </dl>
      {offer.incompleteFields.length > 0 && <p className={styles.warning}>
        Dati da verificare · {offer.incompleteFields.map(name => fields[name] ?? name).join(", ")}
      </p>}
      <small>Rilevato il {retrieved.format(new Date(offer.retrievedAt))}</small>
    </div>
  </div>;
}

export function OfferRow({ offer, bySupplier }: { offer: Offer; bySupplier: boolean }) {
  const search = offer.supplier === "granit" && !granitProductUrl(offer.productUrl);
  const action = search ? "Apri risultati su Granit" : `Apri prodotto su ${offer.supplierName}`;
  const refs = offer.supplier === "kramp" && offer.rawLabels["Codice alternativo"]
    ? splitReferences(offer.rawLabels["Codice originale"] ?? "") : offer.manufacturerReferences;
  const basis = offer.priceBasis === "piece" ? "Pezzo" : offer.priceBasis === "pack" ? "Confezione" : "";
  const vat = offer.vatTreatment === "included" ? "IVA incl." : offer.vatTreatment === "excluded" ? "IVA escl." : "";
  return <div className={styles.row} data-supplier={offer.supplier}>
    <details data-offer={offer.supplierArticleCode} data-match={offer.matchKind}>
      <summary title={`Mostra o nascondi dettagli di ${offer.supplierArticleCode}`}>
        <OfferImage key={offer.imageUrl} offer={offer} />
        <span className={styles.article}>
          {!bySupplier && <span>{offer.supplierName}</span>}
          <strong>{offer.supplierArticleCode}</strong>
        </span>
        <span className={styles.description}>
          <span>{offer.description}</span>
          {offer.matchKind === "uncertain" && <small>
            {refs.length ? `Rif. produttore · ${refs.slice(0, 2).join(", ")}` : "Riferimenti produttore non indicati"}
            {refs.length > 2 && ` (+${refs.length - 2})`}
          </small>}
        </span>
        <span className={styles.type}>{classificationLabels[offer.classification]}
          {offer.matchKind === "uncertain" && <small>Da verificare</small>}
        </span>
        <Stock offer={offer} />
        <span className={styles.value}>
          <Price offer={offer} />
          <small>{[basis, vat].filter(Boolean).join(" · ")}</small>
        </span>
        <span className={styles.sr}>Dettagli commerciali</span>
      </summary>
      <CommercialDetails offer={offer} />
    </details>
    <div className={styles.actions}>
      <CopyCode code={offer.supplierArticleCode} />
      <a className={styles.icon} href={offer.productUrl} target="_blank" rel="noopener noreferrer"
        referrerPolicy="no-referrer" title={action} aria-label={`${action} · ${offer.supplierArticleCode}`}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M14 4h6v6M20 4 10 14M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5" />
        </svg>
      </a>
    </div>
  </div>;
}
