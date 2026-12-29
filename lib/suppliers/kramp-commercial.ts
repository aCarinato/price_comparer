import type { KrampDomOptions, KrampDomRead, KrampSearchRead } from "./kramp-dom";
import { krampNetPrice, krampPriceLabel, type KrampProductSnapshot } from "./kramp-parser";
import { krampImageUrl, krampProductUrl } from "./kramp-site";

export type KrampAction = Pick<KrampDomOptions, "reveal" | "productCode" | "revealProductNet">;
export type KrampListing = Pick<KrampProductSnapshot,
  "url" | "supplierArticleCode" | "description" | "grossPriceLabel" | "customerPriceLabel" | "promotion" | "availabilityText" | "imageUrl">;
type Observe = (action?: KrampAction) => Promise<KrampDomRead | undefined>;
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const REVEAL_WAIT_MS = 3_500;

// Recheck the grid after every action. An index alone cannot identify a product
// while Kramp is updating search results.
export async function readKrampListings(initial: KrampSearchRead, heading: string, observe: Observe): Promise<KrampListing[] | undefined> {
  const indexes = new Map<string, number>();
  for (const [index, card] of initial.cards.entries()) {
    const url = krampProductUrl(card.url);
    if (url && card.supplierArticleCode && card.description && !indexes.has(url)) indexes.set(url, index);
  }
  if (!indexes.size) return;

  async function readGrid() {
    const until = Date.now() + 3_000;
    do {
      const read = await observe();
      if (read?.kind === "search" && !read.gridBusy && read.gridKey === initial.gridKey && read.headings.includes(heading)) {
        return read;
      }
      await pause(150);
    } while (Date.now() < until);
  }

  let current = initial;
  const clicked = [];
  for (const index of indexes.values()) {
    for (const field of ["net", "stock"] as const) {
      const card = current.cards[index];
      if (!(field === "net" ? card?.canRevealNet : card?.canRevealStock)) continue;
      const result = await observe({ reveal: { heading, gridKey: initial.gridKey, index, field } });
      if (result?.kind === "reveal" && result.clicked) {
        clicked.push({ index, field });
        await pause(200);
      }
      const updated = await readGrid();
      if (!updated) return;
      current = updated;
    }
  }

  // The prompt can disappear before its amount arrives. Wait for the actual
  // amount and stock separately, with one shared time budget across the grid.
  const until = Date.now() + REVEAL_WAIT_MS;
  do {
    const updated = await readGrid();
    if (!updated) return;
    current = updated;
    if (clicked.every(({ index, field }) => field === "net"
      ? krampNetPrice(current.cards[index]?.net)
      : current.cards[index]?.availabilityText)) break;
    await pause(150);
  } while (Date.now() < until);

  return [...indexes].flatMap(([url, index]) => {
    const card = current.cards[index];
    if (!card?.supplierArticleCode || !card.description) return [];
    return [{
      url, supplierArticleCode: card.supplierArticleCode, description: card.description,
      grossPriceLabel: krampPriceLabel(card.grossPriceLabel, "lordo"),
      ...krampNetPrice(card.net),
      availabilityText: card.availabilityText,
      imageUrl: krampImageUrl(card.imageUrl),
    }];
  });
}

// Use the already open, SKU-checked detail page only for a missing net price.
export async function resolveKrampNet(card: KrampListing, productCode: string | undefined, observe: Observe) {
  if (card.customerPriceLabel) {
    return { customerPriceLabel: card.customerPriceLabel, ...(card.promotion && { promotion: card.promotion }) };
  }
  if (!productCode || productCode.toUpperCase() !== card.supplierArticleCode.toUpperCase()) return;

  const started = Date.now();
  const until = started + REVEAL_WAIT_MS;
  let attempted = false;
  do {
    const read = await observe({ productCode });
    if (read?.kind === "product") {
      // Avoid spending the full reveal timeout on every item without a price panel.
      if (!attempted && !read.hasNetPanel && Date.now() - started >= 750) return;
      const price = krampNetPrice(read.net);
      if (price) return price;
      if (!attempted && read.canRevealNet) {
        attempted = true;
        await observe({ productCode, revealProductNet: true });
      }
    }
    await pause(150);
  } while (Date.now() < until);
}
