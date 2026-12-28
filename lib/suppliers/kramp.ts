import { access } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";
import {
  DETAIL_PAGE_CONCURRENCY,
  mapWithConcurrency,
  measurePhase,
} from "./browser-performance";
import { makeLookupDiagnostics } from "./lookup-diagnostics";
import { parseKrampProduct } from "./kramp-parser";
import type {
  LookupDiagnostic,
  LookupDiagnosticCode,
  LookupOptions,
  LookupPhaseTiming,
  LookupRunMetadata,
  Offer,
  SupplierAdapter,
  SupplierLookupResult,
  SupplierResultStatus,
} from "./types";

export const KRAMP_BASE_URL = "https://www.kramp.com";
export const KRAMP_SHOP_URL = "https://www.kramp.com/shop-it/it";
export const KRAMP_LOGIN_URL =
  "https://login.kramp.com/?redirectTo=https%3A%2F%2Fwww.kramp.com%2Fshop-it%2Fit&country=it&lang=it";
export const KRAMP_AUTH_STATE_PATH = path.join(process.cwd(), ".auth", "kramp.json");
export const KRAMP_VERIFICATION_URL =
  "https://www.kramp.com/shop-it/it/p/filtro-aria--698369";

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_PRODUCTS = 50;

interface KrampSearchCandidate {
  url: string;
  supplierArticleCode: string;
  description: string;
  grossPriceLabel?: string;
  customerPriceLabel?: string;
  availabilityText?: string;
  imageUrl?: string;
}

export class KrampLookupFailure extends Error {
  constructor(
    readonly status: SupplierResultStatus,
    message: string,
    readonly diagnosticCode?: LookupDiagnosticCode,
  ) {
    super(message);
  }
}

function result(
  query: string,
  status: SupplierResultStatus,
  offers: Offer[],
  message?: string,
  run?: LookupRunMetadata,
  diagnostics?: LookupDiagnostic[],
): SupplierLookupResult {
  return {
    supplier: "kramp",
    supplierName: "Kramp",
    query,
    status,
    offers,
    message,
    diagnostics,
    retrievedAt: new Date().toISOString(),
    run,
  };
}

export async function krampAuthStateExists(): Promise<boolean> {
  try {
    await access(KRAMP_AUTH_STATE_PATH);
    return true;
  } catch {
    return false;
  }
}

export async function krampPageIsAuthenticated(page: Page): Promise<boolean> {
  if (page.isClosed()) return false;
  try {
    if (new URL(page.url()).hostname !== "www.kramp.com") return false;
  } catch {
    return false;
  }
  return page.locator("#__NEXT_DATA__").evaluate((element) => {
    try {
      const data = JSON.parse(element.textContent || "{}");
      return data?.props?.pageProps?.isLoggedIn === true;
    } catch {
      return false;
    }
  }).catch(() => false);
}

export function isKrampExplicitAccessBlock(status: number, bodyText: string): boolean {
  return status === 403 || status === 429 ||
    /verify you are human|verifica.*uman|captcha|security check|just a moment|checking your browser|access denied/i.test(bodyText);
}

function safeKrampImageUrl(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value, KRAMP_BASE_URL);
    return url.protocol === "https:" && url.hostname === "images.kramp.com"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

async function optionalText(locator: Locator): Promise<string | undefined> {
  if ((await locator.count()) === 0) return undefined;
  return locator.first().innerText().catch(() => undefined);
}

function lastMoneyLabel(labels: string[]): string | undefined {
  return labels.map((label) => label.trim()).filter((label) => /\d[\d.,]*\s*€|€\s*\d/.test(label)).at(-1);
}

export function classifyKrampSearchHeading(
  heading: string,
  query: string,
): "results" | "no_matches" | undefined {
  const normalized = heading.replace(/\s+/g, " ").trim();
  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`risultat[oi] di ricerca per ${escapedQuery}`, "i").test(normalized)) {
    return "results";
  }
  if (new RegExp(`non abbiamo trovato risultati per la ricerca [“\"]?${escapedQuery}[”\"]?`, "i").test(normalized)) {
    return "no_matches";
  }
  if (new RegExp(`nessuna corrispondenza esatta trovata per:\\s*[“\"]?${escapedQuery}[”\"]?`, "i").test(normalized)) {
    return "no_matches";
  }
  return undefined;
}

function krampSearchOutcomePattern(query: string): RegExp {
  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(?:risultat[oi] di ricerca per ${escapedQuery}|non abbiamo trovato risultati per la ricerca [“\"]?${escapedQuery}[”\"]?|nessuna corrispondenza esatta trovata per:\\s*[“\"]?${escapedQuery}[”\"]?)`,
    "i",
  );
}

async function revealCommercialFields(card: Locator): Promise<{
  customerPriceLabel?: string;
  availabilityText?: string;
}> {
  const netPrice = card.getByTestId("show-net-price").first();
  const netButton = netPrice.getByTestId("show-net-price-show-lazy-reveal");
  if ((await netButton.count()) > 0) {
    await netButton.click().catch(() => undefined);
    await netPrice.locator("span").first().waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined);
  }
  const customerPriceLabel = lastMoneyLabel(await netPrice.locator("span").allInnerTexts().catch(() => []));

  const stock = card.getByTestId("show-stock").first();
  const stockButton = stock.getByTestId("show-stock-show-lazy-reveal");
  if ((await stockButton.count()) > 0) {
    await stockButton.click().catch(() => undefined);
    await stock.getByTestId("product-availability").waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined);
  }
  const availabilityText = await optionalText(stock.getByTestId("product-availability"));
  return { customerPriceLabel, availabilityText };
}

async function collectKrampSearchCandidates(page: Page): Promise<KrampSearchCandidate[]> {
  const grid = page.getByTestId("products-overview products-grid");
  if ((await grid.count()) === 0) return [];
  const cards = grid.getByTestId("products-item");
  const count = Math.min(await cards.count(), MAX_PRODUCTS);
  const candidates: KrampSearchCandidate[] = [];

  for (let index = 0; index < count; index += 1) {
    const card = cards.nth(index);
    const href = await card.locator('a[href*="/shop-it/it/p/"]').first().getAttribute("href");
    if (!href) continue;
    let url: URL;
    try {
      url = new URL(href, KRAMP_BASE_URL);
    } catch {
      continue;
    }
    if (url.origin !== KRAMP_BASE_URL || !url.pathname.startsWith("/shop-it/it/p/")) continue;

    const supplierArticleCode = (await optionalText(card.getByTestId("item-tile-title")))?.trim();
    const description = (await optionalText(card.getByTestId("item-tile-description")))?.trim();
    if (!supplierArticleCode || !description) continue;
    const image = card.getByTestId("item-image").locator("img").first();
    const rawImageUrl = (await image.count()) > 0
      ? await image.evaluate((element) => (element as HTMLImageElement).currentSrc || (element as HTMLImageElement).src)
        .catch(() => null)
      : null;
    const revealed = await revealCommercialFields(card);
    candidates.push({
      url: url.href,
      supplierArticleCode,
      description,
      grossPriceLabel: await optionalText(card.getByTestId("gross-price")),
      customerPriceLabel: revealed.customerPriceLabel,
      availabilityText: revealed.availabilityText,
      imageUrl: safeKrampImageUrl(rawImageUrl),
    });
  }
  return candidates;
}

async function extractKrampOffer(
  page: Page,
  query: string,
  candidate: KrampSearchCandidate,
): Promise<Offer | undefined> {
  const response = await page.goto(candidate.url, { waitUntil: "domcontentloaded" });
  const bodyText = await page.locator("body").innerText().catch(() => "");
  if (isKrampExplicitAccessBlock(response?.status() ?? 0, bodyText)) {
    throw new KrampLookupFailure(
      "access_blocked",
      "Kramp ha mostrato un blocco di accesso esplicito. Non sono stati tentati aggiramenti.",
    );
  }
  if (!(await krampPageIsAuthenticated(page))) {
    throw new KrampLookupFailure(
      "login_required",
      "La sessione Kramp è scaduta. Usa “Accedi di nuovo” in Gestione accessi.",
    );
  }

  const rows = page.getByTestId("attribute-row");
  await rows.first().waitFor({ state: "visible", timeout: 10_000 });
  const attributes = new Map<string, string>();
  for (const text of await rows.allInnerTexts()) {
    const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length >= 2) attributes.set(lines[0], lines.slice(1).join(" "));
  }

  return parseKrampProduct({
    query,
    url: candidate.url,
    supplierArticleCode: attributes.get("Codice articolo") || candidate.supplierArticleCode,
    description: candidate.description,
    brandLabel: attributes.get("Marchio"),
    originalCodesLabel: attributes.get("Codice originale"),
    unitLabel: attributes.get("Unità"),
    packQuantityLabel: attributes.get("Quantità per confezione"),
    grossPriceLabel: candidate.grossPriceLabel,
    customerPriceLabel: candidate.customerPriceLabel,
    availabilityText: candidate.availabilityText,
    imageUrl: candidate.imageUrl,
    retrievedAt: new Date().toISOString(),
  });
}

export const krampAdapter: SupplierAdapter = {
  id: "kramp",
  name: "Kramp",

  async lookup(query: string, options: LookupOptions = {}): Promise<SupplierLookupResult> {
    const startedAt = Date.now();
    const phases: LookupPhaseTiming[] = [];
    const complete = (
      status: SupplierResultStatus,
      offers: Offer[],
      message?: string,
      diagnosticCode?: LookupDiagnosticCode,
      observedCount = offers.length,
    ) => result(
      query,
      status,
      offers,
      message,
      {
        method: "deterministic",
        durationMs: Date.now() - startedAt,
        phases: [...phases],
      },
      makeLookupDiagnostics(status, phases, observedCount, diagnosticCode),
    );
    if (!(await krampAuthStateExists())) {
      return complete(
        "login_required",
        [],
        "Accesso non configurato. Usa “Configura accesso” in Gestione accessi.",
        "auth_state_missing",
      );
    }

    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timeout = setTimeout(() => controller.abort("timeout"), timeoutMs);
    const forwardAbort = () => controller.abort(options.signal?.reason ?? "cancelled");
    options.signal?.addEventListener("abort", forwardAbort, { once: true });
    let browser: Browser | undefined;
    let context: BrowserContext | undefined;
    let searchPage: Page | undefined;
    const closeOnAbort = () => {
      void context?.close().catch(() => undefined);
      void browser?.close().catch(() => undefined);
    };
    controller.signal.addEventListener("abort", closeOnAbort, { once: true });

    try {
      await measurePhase(phases, "browser_startup", async () => {
        browser = await chromium.launch({ headless: true });
        context = await browser.newContext({ storageState: KRAMP_AUTH_STATE_PATH, locale: "it-IT" });
        searchPage = await context.newPage();
        searchPage.setDefaultTimeout(Math.min(timeoutMs, 15_000));
      });
      if (!context || !searchPage) throw new Error("browser context unavailable");
      const activeContext = context;
      const activeSearchPage = searchPage;

      await measurePhase(phases, "session_check", async () => {
        const response = await activeSearchPage.goto(KRAMP_SHOP_URL, { waitUntil: "domcontentloaded" });
        const bodyText = await activeSearchPage.locator("body").innerText().catch(() => "");
        if (isKrampExplicitAccessBlock(response?.status() ?? 0, bodyText)) {
          throw new KrampLookupFailure("access_blocked", "Kramp ha mostrato un blocco di accesso esplicito.");
        }
        if (!(await krampPageIsAuthenticated(activeSearchPage))) {
          throw new KrampLookupFailure(
            "login_required",
            "La sessione Kramp è scaduta. Usa “Accedi di nuovo” in Gestione accessi.",
          );
        }
        await activeContext.storageState({ path: KRAMP_AUTH_STATE_PATH });
      });

      const search = await measurePhase(phases, "search_navigation", async () => {
        const searchUrl = `${KRAMP_SHOP_URL}/search/${encodeURIComponent(query)}`;
        const response = await activeSearchPage.goto(searchUrl, { waitUntil: "domcontentloaded" });
        const bodyText = await activeSearchPage.locator("body").innerText().catch(() => "");
        if (isKrampExplicitAccessBlock(response?.status() ?? 0, bodyText)) {
          throw new KrampLookupFailure("access_blocked", "Kramp ha mostrato un blocco di accesso esplicito.");
        }
        const outcomeHeading = activeSearchPage
          .getByText(krampSearchOutcomePattern(query), { exact: false })
          .first();
        const outcomeVisible = await outcomeHeading
          .waitFor({ state: "visible", timeout: 15_000 })
          .then(() => true)
          .catch(() => false);
        if (!outcomeVisible) {
          throw new KrampLookupFailure(
            "extraction_error",
            "Kramp non ha mostrato un esito riconoscibile per la ricerca corrente.",
            "search_structure_unrecognized",
          );
        }
        const outcome = classifyKrampSearchHeading(await outcomeHeading.innerText(), query);
        if (outcome === "no_matches") return { outcome, candidates: [] as KrampSearchCandidate[] };
        if (outcome !== "results") {
          throw new KrampLookupFailure(
            "extraction_error",
            "Kramp ha mostrato un esito di ricerca non riconosciuto.",
            "search_structure_unrecognized",
          );
        }
        return { outcome, candidates: await collectKrampSearchCandidates(activeSearchPage) };
      });
      if (search.outcome === "no_matches") {
        return complete(
          "no_matches",
          [],
          "Nessun prodotto corrispondente trovato.",
          "search_no_matches_confirmed",
          0,
        );
      }
      const candidates = search.candidates;
      if (candidates.length === 0) {
        return complete(
          "extraction_error",
          [],
          "Kramp ha mostrato risultati, ma le relative schede non sono state riconosciute.",
          "search_structure_unrecognized",
          0,
        );
      }

      let extractionFailures = 0;
      const extracted = await measurePhase(
        phases,
        "product_extraction",
        () => mapWithConcurrency(candidates, DETAIL_PAGE_CONCURRENCY, async (candidate) => {
          if (controller.signal.aborted) throw controller.signal.reason;
          const detailPage = await activeContext.newPage();
          try {
            detailPage.setDefaultTimeout(Math.min(timeoutMs, 15_000));
            return await extractKrampOffer(detailPage, query, candidate);
          } catch (error) {
            if (error instanceof KrampLookupFailure) throw error;
            if (controller.signal.aborted) throw error;
            extractionFailures += 1;
            return undefined;
          } finally {
            await detailPage.close().catch(() => undefined);
          }
        }),
        candidates.length,
      );
      const offers = extracted.filter((offer): offer is Offer => Boolean(offer));
      if (offers.length === 0 && extractionFailures > 0) {
        return complete(
          "extraction_error",
          [],
          "Kramp ha restituito prodotti, ma i campi obbligatori non sono stati estratti con sicurezza.",
          "product_extraction_failed",
          candidates.length,
        );
      }
      if (offers.length === 0) {
        return complete(
          "no_matches",
          [],
          "Nessun prodotto pertinente trovato.",
          "product_filter_no_relevant_offers",
          candidates.length,
        );
      }
      if (extractionFailures > 0 || offers.some((offer) => offer.incompleteFields.length > 0)) {
        return complete(
          "partial",
          offers,
          "Alcuni dati Kramp non sono stati estratti con sicurezza; i risultati disponibili sono preservati.",
          "product_extraction_partial",
          candidates.length,
        );
      }
      return complete("success", offers);
    } catch (error) {
      if (controller.signal.aborted) {
        return complete(
          "timeout",
          [],
          `La ricerca ha superato il limite di ${Math.round(timeoutMs / 1_000)} secondi ed è stata interrotta.`,
        );
      }
      if (error instanceof KrampLookupFailure) {
        return complete(error.status, [], error.message, error.diagnosticCode);
      }
      const message = error instanceof Error ? error.message : "";
      return complete(
        "navigation_error",
        [],
        /executable doesn't exist|browser.*not found/i.test(message)
          ? "Chromium non è installato. Esegui npm run playwright:install."
          : "Impossibile completare la navigazione su Kramp.",
        /executable doesn't exist|browser.*not found/i.test(message)
          ? "browser_unavailable"
          : "navigation_failed",
      );
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", forwardAbort);
      controller.signal.removeEventListener("abort", closeOnAbort);
      await context?.close().catch(() => undefined);
      await browser?.close().catch(() => undefined);
    }
  },
};
