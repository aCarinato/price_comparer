import { batchCounts, type TaskState } from "@/lib/extension/batch-protocol";
import type { DisplaySupplierLookupResult, MatchKind, Money, Offer, OfferClassification, ResultSupplierId } from "@/lib/suppliers/types";

export interface ResultTask {
  query: string;
  supplier: ResultSupplierId;
  state: TaskState;
  startedAt?: number | null;
  alternativeQuery?: string;
  result?: DisplaySupplierLookupResult;
}

// Chrome stops the supplier queue after an intervention. Only the tasks
// without a start time or reply were skipped. Suspended tasks can still resume.
export function wasSkipped(task: ResultTask) {
  return task.state === "intervention" && task.startedAt === null && !task.result;
}

export type Availability = "available" | "incoming" | "on_request" | "unknown" | "unavailable";
export const stockLabels: Record<Availability, string> = {
  available: "Disponibile", incoming: "In arrivo", on_request: "Su richiesta",
  unknown: "Da verificare", unavailable: "Non disponibile",
};

// Kramp appends an order cutoff and "1 il DD/MM" to its warehouse statement.
// Check the shape of the metadata only. The label gives no year or delivery guarantee.
const daysByMonth = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function krampWarehouseStock(value: string) {
  const match = /^disponibile a magazzino ordina prima delle (?:[01]\d|2[0-3]):[0-5]\d 1 il (\d{2})\/(\d{2})$/.exec(value);
  if (!match) return false;
  const day = Number(match[1]);
  const month = Number(match[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysByMonth[month - 1];
}

// Recognise complete stock statements and preserve the original supplier text.
export function availability(text?: string): Availability {
  const value = text?.toLocaleLowerCase("it-IT").replace(/\s+/g, " ").trim().replace(/[.!]+$/, "").trim();
  if (!value) return "unknown";
  if (/^(?:non (?:più )?(?:disponibile|fornibile)(?: a magazzino)?|temporaneamente non disponibile|esaurit[oa]|indisponibile)$/.test(value)) return "unavailable";
  if (/^(?:da richiedere|su richiesta)$/.test(value)) return "on_request";
  if (/^in arrivo(?: a magazzino)?(?: (?:indicativamente )?(?:il )?\d{1,2}[./-]\d{1,2}[./-]\d{2,4})?$/.test(value)) return "incoming";
  if (krampWarehouseStock(value) || /^disponibilità: [1-9]\d*$/.test(value)) return "available";
  if (/^(?:disponibile(?: a magazzino)?|fornibile da subito(?: *[-–] *a magazzino)?)(?:[.,]? ordina prima delle (?:[01]?\d|2[0-3])[:.][0-5]\d)?$/.test(value)) return "available";
  return "unknown";
}

const euro = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", useGrouping: "always" });
export function cents(money?: Money) {
  const amount = money?.minorUnits;
  if (money?.currency !== "EUR" || amount === undefined || !Number.isSafeInteger(amount) || amount < 0) return;
  // The shared Italian parser can stop before the dot in a whole-euro
  // thousands label ("1.250 €" -> 100 cents). Never rank that prefix.
  if (amount < 100_000 && /\b[1-9]\d{0,2}(?:\.\d{3})+\b(?![.,]\d)/.test(money.displayed)) return;
  return amount;
}

export function priceText(money?: Money) {
  const amount = cents(money);
  if (amount === undefined) return money?.displayed.trim() || "Prezzo non rilevato";
  return euro.format(`${amount}e-2` as Intl.StringNumericLiteral);
}

export const classificationLabels: Record<OfferClassification, string> = {
  original: "Originale", aftermarket: "Aftermarket", unknown: "Tipo non verificato",
};
export const matchOrder: MatchKind[] = ["exact_reference", "supplier_declared_compatibility", "uncertain"];

export type Sort = "relevance" | "asc" | "desc";
export type Filters = {
  supplier: ResultSupplierId | "";
  stock: Exclude<Availability, "on_request"> | "";
  classification: OfferClassification | "";
  match: MatchKind | "";
  priced: boolean;
};
export const noFilters: Filters = { supplier: "", stock: "", classification: "", match: "", priced: false };

export function matches(offer: Offer, filters: Filters) {
  const stock = availability(offer.availabilityText);
  return (!filters.supplier || offer.supplier === filters.supplier) &&
    (!filters.stock || filters.stock === stock || (filters.stock === "unknown" && stock === "on_request")) &&
    (!filters.classification || filters.classification === offer.classification) &&
    (!filters.match || filters.match === offer.matchKind) &&
    (!filters.priced || cents(offer.customerPrice) !== undefined);
}

const stockOrder: Record<Availability, number> = {
  available: 0, incoming: 1, unknown: 2, on_request: 2, unavailable: 3,
};

export function ordered(offers: readonly Offer[], sort: Sort) {
  return [...offers].sort((a, b) => {
    const group = matchOrder.indexOf(a.matchKind) - matchOrder.indexOf(b.matchKind);
    if (group) return group;
    if (sort === "relevance") return stockOrder[availability(a.availabilityText)] - stockOrder[availability(b.availabilityText)];
    const left = cents(a.customerPrice);
    const right = cents(b.customerPrice);
    if (left === undefined || right === undefined) return Number(left === undefined) - Number(right === undefined);
    return sort === "asc" ? left - right : right - left;
  });
}

// Never rank different SKUs by a guessed commercial equivalence. Require
// the whole tied tier to be comparable so a cheaper pair cannot jump a third.
function comparable(a: Offer, b: Offer) {
  return a.supplier === b.supplier && a.supplierArticleCode === b.supplierArticleCode &&
    a.productBrand === b.productBrand && a.classification !== "unknown" && a.classification === b.classification &&
    a.vatTreatment !== "unknown" && a.vatTreatment === b.vatTreatment &&
    a.priceBasis !== "unknown" && a.priceBasis === b.priceBasis &&
    Number.isSafeInteger(a.packQuantity) && (a.packQuantity ?? 0) > 0 && a.packQuantity === b.packQuantity &&
    !a.incompleteFields.length && !b.incompleteFields.length &&
    availability(a.availabilityText) === availability(b.availabilityText) &&
    cents(a.customerPrice) !== undefined && cents(b.customerPrice) !== undefined;
}

function tier(offer: Offer) {
  const match = offer.matchKind === "exact_reference" ? 0 : 3;
  if (cents(offer.customerPrice) === undefined) return match + 2;
  return availability(offer.availabilityText) === "available" ? match : match + 1;
}

export function representative(offers: readonly Offer[]): Offer | undefined {
  const relevant = offers.filter(offer => offer.matchKind !== "uncertain");
  if (!relevant.length) return;
  const best = Math.min(...relevant.map(tier));
  const tied = relevant.filter(offer => tier(offer) === best);
  if (tied.length < 2 || !tied.every(offer => comparable(tied[0], offer))) return tied[0];
  return ordered(tied, "asc")[0];
}

export function summarize(offers: readonly Offer[]) {
  const main = representative(offers);
  const alternative = main?.matchKind === "exact_reference" ? representative(offers.filter(offer =>
    offer.matchKind === "supplier_declared_compatibility" && availability(offer.availabilityText) === "available")) : undefined;
  const uncertain = offers.filter(offer => offer.matchKind === "uncertain").length;
  return { main, alternative, uncertain, others: offers.length - uncertain - Number(!!main) - Number(!!alternative) };
}

export function progress(tasks: readonly ResultTask[]) {
  const counts = batchCounts({ tasks });
  const partial = tasks.filter(task => task.state === "completed" && task.result?.status === "partial").length;
  const skipped = tasks.filter(wasSkipped).length;
  return {
    ...counts, complete: counts.completed - partial, partial, skipped, needsReview: counts.intervention - skipped,
    finished: counts.total - counts.pending - counts.running - counts.suspended,
  };
}
