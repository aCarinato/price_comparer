import { access } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";
import {
  DETAIL_PAGE_CONCURRENCY,
  mapWithConcurrency,
  measurePhase,
} from "./browser-performance";
import { makeLookupDiagnostics } from "./lookup-diagnostics";
import { classifyErrezetaSearchEvidence } from "./search-evidence";
import { parseErrezetaProduct } from "./errezeta-parser";
import type {
  LookupDiagnostic,
  LookupDiagnosticCode,
  LookupPhaseTiming,
  LookupOptions,
  LookupRunMetadata,
  Offer,
  SupplierAdapter,
  SupplierLookupResult,
  SupplierResultStatus,
} from "./types";

export const ERREZETA_BASE_URL = "https://errezetagarden.com";
export const ERREZETA_AUTH_STATE_PATH = path.join(process.cwd(), ".auth", "errezeta.json");
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_PRODUCTS = 50;

export interface ErrezetaSearchCandidate {
  url: string;
  supplierArticleCode: string;
  availabilityText?: string;
  imageUrl?: string;
}

export class ErrezetaLookupFailure extends Error {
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
    supplier: "errezeta",
    supplierName: "Errezeta Garden",
    query,
    status,
    offers,
    message,
    diagnostics,
    retrievedAt: new Date().toISOString(),
    run,
  };
}

export async function errezetaAuthStateExists(): Promise<boolean> {
  try {
    await access(ERREZETA_AUTH_STATE_PATH);
    return true;
  } catch {
    return false;
  }
}

export async function errezetaPageShowsLogin(page: Page): Promise<boolean> {
  const [passwordVisible, loginVisible] = await Promise.all([
    page.locator('input[type="password"]:visible').first().isVisible().catch(() => false),
    page.getByRole("link", { name: /^Accedi$/i }).first().isVisible().catch(() => false),
  ]);
  return passwordVisible || loginVisible;
}

export function isErrezetaExplicitAccessBlock(status: number, bodyText: string): boolean {
  return (
    status === 403 ||
    status === 429 ||
    /captcha|accesso negato|access denied|verifica di sicurezza|protezione dai bot/i.test(bodyText)
  );
}

function safeErrezetaImageUrl(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value, ERREZETA_BASE_URL);
    const isPlaceholderOrLogo =
      /\/img\/m\//i.test(url.pathname) ||
      /\/img\/logo/i.test(url.pathname) ||
      /\/img\/p\/(?:[a-z]{2}-)?default-/i.test(url.pathname);
    return url.protocol === "https:" && url.origin === ERREZETA_BASE_URL && !isPlaceholderOrLogo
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

async function optionalAttribute(locator: Locator, name: string): Promise<string | undefined> {
  if ((await locator.count()) === 0) return undefined;
  return (await locator.first().getAttribute(name).catch(() => null)) || undefined;
}

export async function collectErrezetaSearchCandidates(page: Page): Promise<ErrezetaSearchCandidate[]> {
  const candidates = new Map<string, ErrezetaSearchCandidate>();
  for (let pageNumber = 0; pageNumber < 10 && candidates.size < MAX_PRODUCTS; pageNumber += 1) {
    const current = await page.locator("article.product-miniature").evaluateAll((articles) =>
      articles.map((article) => ({
        url: (article.querySelector<HTMLAnchorElement>(".product-title a[href]")?.href ?? "").trim(),
        supplierArticleCode:
          article.querySelector<HTMLElement>(".product-title a[href]")?.innerText.trim() ?? "",
        availabilityText:
          article.querySelector<HTMLElement>(".product-availability")?.innerText.trim() || undefined,
        imageUrl: (() => {
          const image = article.querySelector<HTMLImageElement>(
            'img[data-full-size-image-url]:not(.manufacturer-logo), .thumbnail img:not(.manufacturer-logo)',
          );
          return image?.dataset.fullSizeImageUrl || image?.currentSrc || image?.src || undefined;
        })(),
      })),
    );
    for (const candidate of current) {
      try {
        const parsed = new URL(candidate.url);
        if (
          parsed.origin === ERREZETA_BASE_URL &&
          parsed.pathname.endsWith(".html") &&
          candidate.supplierArticleCode
        ) {
          candidates.set(candidate.url, {
            ...candidate,
            imageUrl: safeErrezetaImageUrl(candidate.imageUrl ?? null),
          });
        }
      } catch {
        // Ignore malformed or external links.
      }
    }

    const next = page.locator('a[rel="next"], .pagination .next a').filter({ visible: true }).first();
    if ((await next.count()) === 0) break;
    const nextUrl = await next.getAttribute("href").catch(() => null);
    if (!nextUrl || candidates.size >= MAX_PRODUCTS) break;
    const resolved = new URL(nextUrl, page.url());
    if (resolved.origin !== ERREZETA_BASE_URL) break;
    await page.goto(resolved.href, { waitUntil: "domcontentloaded" });
    const pageUpdated = await page
      .locator("article.product-miniature, .no-products, #js-product-list .alert")
      .first()
      .waitFor({ state: "visible", timeout: 8_000 })
      .then(() => true)
      .catch(() => false);
    if (!pageUpdated) {
      throw new ErrezetaLookupFailure(
        "extraction_error",
        "La pagina successiva dei risultati Errezeta non ha mostrato una struttura riconoscibile.",
        "search_structure_unrecognized",
      );
    }
  }
  return [...candidates.values()].slice(0, MAX_PRODUCTS);
}

export async function extractErrezetaOffer(
  page: Page,
  query: string,
  candidate: ErrezetaSearchCandidate,
): Promise<Offer | undefined> {
  const response = await page.goto(candidate.url, { waitUntil: "domcontentloaded" });
  const bodyText = await page.locator("body").innerText();
  if (isErrezetaExplicitAccessBlock(response?.status() ?? 0, bodyText)) {
    throw new ErrezetaLookupFailure(
      "access_blocked",
      "Errezeta ha mostrato un blocco di accesso esplicito. Non sono stati tentati aggiramenti.",
    );
  }
  if (await errezetaPageShowsLogin(page)) {
    throw new ErrezetaLookupFailure(
      "login_required",
      "La sessione Errezeta è scaduta. Usa “Accedi di nuovo” in Gestione accessi.",
    );
  }

  const productTitle = page.locator(".product-title-container h1, main h1").first();
  await productTitle.waitFor({ state: "visible", timeout: 8_000 }).catch(() => undefined);
  const supplierArticleCode =
    (await productTitle.innerText().catch(() => "")).trim() || candidate.supplierArticleCode;
  const description = (await page.title()).trim();
  const manufacturerLabel = await optionalAttribute(page.locator(".product-manufacturer img[alt]"), "alt");
  const compatibleCodesLabel = await optionalText(page.locator(".product-information .product-reference span"));
  const customerPriceLabel = await optionalText(page.locator(".product-prices .current-price-value"));
  const listPriceLabel = await optionalText(page.locator(".product-prices .regular-price"));
  const vatLabel = await optionalText(page.locator(".product-prices .tax-shipping-delivery-label"));
  const imageUrl = safeErrezetaImageUrl(
    await (async () => {
      const image = page.locator("img.js-qv-product-cover").first();
      if ((await image.count()) === 0) return candidate.imageUrl ?? null;
      return image.evaluate((element) => {
        const htmlImage = element as HTMLImageElement;
        return htmlImage.dataset.imageLargeSrc ||
          htmlImage.getAttribute("data-full-size-image-url") ||
          htmlImage.currentSrc ||
          htmlImage.src;
      }).catch(() => candidate.imageUrl ?? null);
    })(),
  );

  return parseErrezetaProduct({
    query,
    url: candidate.url,
    supplierArticleCode,
    description,
    manufacturerLabel: manufacturerLabel || undefined,
    compatibleCodesLabel,
    listPriceLabel,
    customerPriceLabel,
    vatLabel,
    availabilityText: candidate.availabilityText,
    imageUrl,
    retrievedAt: new Date().toISOString(),
  });
}

export const errezetaAdapter: SupplierAdapter = {
  id: "errezeta",
  name: "Errezeta Garden",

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
    if (!(await errezetaAuthStateExists())) {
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
        context = await browser.newContext({ storageState: ERREZETA_AUTH_STATE_PATH, locale: "it-IT" });
        searchPage = await context.newPage();
        searchPage.setDefaultTimeout(Math.min(timeoutMs, 15_000));
      });
      if (!context || !searchPage) throw new Error("browser context unavailable");
      const activeContext = context;
      const activeSearchPage = searchPage;

      await measurePhase(phases, "session_check", async () => {
        const response = await activeSearchPage.goto(ERREZETA_BASE_URL, { waitUntil: "domcontentloaded" });
        const bodyText = await activeSearchPage.locator("body").innerText();
        if (isErrezetaExplicitAccessBlock(response?.status() ?? 0, bodyText)) {
          throw new ErrezetaLookupFailure("access_blocked", "Errezeta ha mostrato un blocco di accesso esplicito.");
        }
        if (await errezetaPageShowsLogin(activeSearchPage)) {
          throw new ErrezetaLookupFailure(
            "login_required",
            "La sessione Errezeta è scaduta. Usa “Accedi di nuovo” in Gestione accessi.",
          );
        }
        await activeContext.storageState({ path: ERREZETA_AUTH_STATE_PATH });
      });

      const search = await measurePhase(phases, "search_navigation", async () => {
        const searchUrl = new URL("/ricerca", ERREZETA_BASE_URL);
        searchUrl.searchParams.set("controller", "search");
        searchUrl.searchParams.set("s", query);
        await activeSearchPage.goto(searchUrl.href, { waitUntil: "domcontentloaded" });
        const outcomeVisible = await activeSearchPage.waitForFunction(
          (expected) =>
            new URL(location.href).searchParams.get("s") === expected &&
            Boolean(document.querySelector("article.product-miniature, .no-products, #js-product-list .alert")),
          query,
          { timeout: 8_000 },
        ).then(() => true).catch(() => false);
        if (!outcomeVisible) {
          throw new ErrezetaLookupFailure(
            "extraction_error",
            "Errezeta non ha mostrato un esito riconoscibile per la ricerca corrente.",
            "search_structure_unrecognized",
          );
        }
        const resultCount = await activeSearchPage.locator("article.product-miniature").count();
        const noResultsText = (await activeSearchPage
          .locator(".no-products, #js-product-list .alert")
          .filter({ visible: true })
          .allInnerTexts())
          .join(" ");
        const evidence = classifyErrezetaSearchEvidence({
          expectedQuery: query,
          currentQuery: new URL(activeSearchPage.url()).searchParams.get("s"),
          resultCount,
          noResultsText,
        });
        if (evidence === "unrecognized") {
          throw new ErrezetaLookupFailure(
            "extraction_error",
            "Errezeta ha mostrato un esito di ricerca non riconosciuto.",
            "search_structure_unrecognized",
          );
        }
        const candidates = evidence === "results"
          ? await collectErrezetaSearchCandidates(activeSearchPage)
          : [];
        return { evidence, candidates };
      });
      if (search.evidence === "no_matches") {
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
          "Errezeta ha mostrato risultati, ma le relative schede non sono state riconosciute.",
          "search_structure_unrecognized",
          0,
        );
      }

      let extractionFailures = 0;
      const extractedOffers = await measurePhase(
        phases,
        "product_extraction",
        () => mapWithConcurrency(candidates, DETAIL_PAGE_CONCURRENCY, async (candidate) => {
          if (controller.signal.aborted) throw controller.signal.reason;
          const detailPage = await activeContext.newPage();
          try {
            detailPage.setDefaultTimeout(Math.min(timeoutMs, 15_000));
            return await extractErrezetaOffer(detailPage, query, candidate);
          } catch (error) {
            if (error instanceof ErrezetaLookupFailure) throw error;
            if (controller.signal.aborted) throw error;
            extractionFailures += 1;
            return undefined;
          } finally {
            await detailPage.close().catch(() => undefined);
          }
        }),
        candidates.length,
      );
      const offers = extractedOffers.filter((offer): offer is Offer => Boolean(offer));

      if (offers.length === 0 && extractionFailures > 0) {
        return complete(
          "extraction_error",
          [],
          "Errezeta ha restituito prodotti, ma i campi obbligatori non sono stati estratti con sicurezza.",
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
          "Alcuni dati Errezeta non sono stati estratti con sicurezza; i risultati disponibili sono preservati.",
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
      if (error instanceof ErrezetaLookupFailure) {
        return complete(error.status, [], error.message, error.diagnosticCode);
      }
      const message = error instanceof Error ? error.message : "";
      return complete(
        "navigation_error",
        [],
        /executable doesn't exist|browser.*not found/i.test(message)
          ? "Chromium non è installato. Esegui npm run playwright:install."
          : "Impossibile completare la navigazione su Errezeta.",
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
