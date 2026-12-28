import { access } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import {
  DETAIL_PAGE_CONCURRENCY,
  installLeanResourceRouting,
  mapWithConcurrency,
  measurePhase,
} from "./browser-performance";
import { makeLookupDiagnostics } from "./lookup-diagnostics";
import {
  classifyTecnoGardenSearchEvidence,
  tecnoGardenFilterRequestMatchesQuery,
  type SearchEvidence,
} from "./search-evidence";
import { parseTecnoGardenProduct } from "./tecnogarden-parser";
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

export const TECNO_GARDEN_BASE_URL = "https://www.tecnogarden.com";
export const TECNO_GARDEN_AUTH_STATE_PATH = path.join(process.cwd(), ".auth", "tecnogarden.json");
export const TECNO_GARDEN_DEFAULT_TIMEOUT_MS = 60_000;
export const TECNO_GARDEN_PRODUCT_PATH = "/catalogo-articoli/prodotti/";
const SEARCH_INPUT_SELECTOR = [
  'input[placeholder="Cerca prodotto"]',
  'input[placeholder*="Clicca qui per cercare un articolo" i]',
].join(", ");

export class TecnoGardenLookupFailure extends Error {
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
    supplier: "tecnogarden",
    supplierName: "Tecno Garden",
    query,
    status,
    offers,
    message,
    diagnostics,
    retrievedAt: new Date().toISOString(),
    run,
  };
}

export async function tecnoGardenAuthStateExists(): Promise<boolean> {
  try {
    await access(TECNO_GARDEN_AUTH_STATE_PATH);
    return true;
  } catch {
    return false;
  }
}

export async function tecnoGardenPageShowsLogin(page: Page): Promise<boolean> {
  const login = page.locator('input[name="username"], input[placeholder*="codice utente" i]').first();
  const loginLink = page.getByRole("link", { name: /^Accedi$/i }).first();
  const [formVisible, linkVisible] = await Promise.all([
    login.isVisible().catch(() => false),
    loginLink.isVisible().catch(() => false),
  ]);
  return formVisible || linkVisible;
}

async function dismissOverlays(page: Page, waitForDelayedPopup = false): Promise<void> {
  const closeSelector = '[aria-label*="chiudi" i], [aria-label="Close" i], .modal.show .close, .popup .close';
  if (waitForDelayedPopup) {
    await page.locator(closeSelector).first().waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined);
  }
  const buttons = [
    page.getByRole("button", { name: /chiudi|close|no grazie/i }),
    page.locator(closeSelector),
  ];
  for (const candidate of buttons) {
    const button = candidate.first();
    if (await button.isVisible().catch(() => false)) {
      await button.click({ timeout: 1_500 }).catch(() => undefined);
    }
  }
}

export function isTecnoGardenExplicitAccessBlock(status: number, bodyText: string): boolean {
  return (
    status === 403 ||
    status === 429 ||
    /captcha|accesso negato|access denied|richieste automatizzate|robot verification/i.test(bodyText)
  );
}

function safeTecnoGardenImageUrl(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value, TECNO_GARDEN_BASE_URL);
    return url.protocol === "https:" &&
      url.origin === TECNO_GARDEN_BASE_URL &&
      url.pathname.startsWith("/ProductsResources/")
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

async function submitSearch(page: Page, query: string): Promise<SearchEvidence> {
  const input = page.locator(SEARCH_INPUT_SELECTOR).filter({ visible: true }).first();
  if (!(await input.isVisible().catch(() => false))) {
    throw new TecnoGardenLookupFailure(
      "extraction_error",
      "Il campo di ricerca Tecno Garden non è stato trovato: la pagina potrebbe essere cambiata.",
      "search_structure_unrecognized",
    );
  }

  await input.fill(query);
  await dismissOverlays(page);
  const submit = input.locator("xpath=ancestor::form").locator('input[type="submit"], button[type="submit"]').first();
  if (!(await submit.isVisible().catch(() => false))) {
    throw new TecnoGardenLookupFailure(
      "extraction_error",
      "Il pulsante di ricerca Tecno Garden non è stato trovato: la pagina potrebbe essere cambiata.",
      "search_structure_unrecognized",
    );
  }
  const [filterResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url() === `${TECNO_GARDEN_BASE_URL}/Async/Filter/ExecuteFilter` &&
        response.request().method() === "POST",
      { timeout: 15_000 },
    ),
    page.waitForURL(
      (url) => url.origin === TECNO_GARDEN_BASE_URL && url.pathname === "/catalogo-articoli",
      { timeout: 15_000 },
    ),
    submit.click({ force: true }),
  ]);
  const requestMatchedQuery = tecnoGardenFilterRequestMatchesQuery(
    filterResponse.request().postData(),
    query,
  );
  const filterFailure = await filterResponse.finished();
  if (filterFailure) {
    throw new TecnoGardenLookupFailure(
      "navigation_error",
      "La richiesta di ricerca Tecno Garden non è stata completata.",
      "navigation_failed",
    );
  }

  const resultsUpdated = await page
    .waitForFunction(
      (expected) => {
        const field = document.querySelector<HTMLInputElement>(
          'input[placeholder="Cerca prodotto"], input[placeholder*="Clicca qui per cercare un articolo" i]',
        );
        const currentUrls = [...new Set(
          [...document.querySelectorAll<HTMLAnchorElement>(
            '.ecCatalogComp-cells .ecCatalogComp-cell a[href*="/catalogo-articoli/prodotti/"]',
          )]
            .map((anchor) => anchor.href),
        )];
        const hasNoResults = /Nessun Risultato per la ricerca indicata\.?/i.test(document.body.innerText);
        return (!field || !field.value || field.value === expected) && (currentUrls.length > 0 || hasNoResults);
      },
      query,
      { timeout: 12_000 },
    )
    .then(() => true)
    .catch(() => false);
  if (!resultsUpdated) {
    throw new TecnoGardenLookupFailure(
      "extraction_error",
      "I risultati Tecno Garden non si sono aggiornati in modo verificabile per il codice richiesto.",
      "search_structure_unrecognized",
    );
  }

  const noResultsText = (await page.locator("body").innerText().catch(() => ""))
    .match(/Nessun Risultato per la ricerca indicata\.?/i)
    ?.at(0);
  const evidence = classifyTecnoGardenSearchEvidence({
    expectedQuery: query,
    displayedQuery: await input.inputValue(),
    requestMatchedQuery,
    resultCount: await page
      .locator(`.ecCatalogComp-cells .ecCatalogComp-cell a[href*="${TECNO_GARDEN_PRODUCT_PATH}"]`)
      .count(),
    noResultsText,
  });
  if (evidence === "unrecognized") {
    throw new TecnoGardenLookupFailure(
      "extraction_error",
      "Tecno Garden ha mostrato un esito di ricerca non riconosciuto.",
      "search_structure_unrecognized",
    );
  }
  return evidence;
}

export async function collectTecnoGardenProductUrls(page: Page): Promise<string[]> {
  const hrefs = await page
    .locator(`.ecCatalogComp-cells .ecCatalogComp-cell a[href*="${TECNO_GARDEN_PRODUCT_PATH}"]`)
    .evaluateAll((anchors) => anchors.map((anchor) => (anchor as HTMLAnchorElement).href));

  return [...new Set(hrefs)]
    .filter((url) => {
      try {
        const parsed = new URL(url);
        return parsed.origin === TECNO_GARDEN_BASE_URL && parsed.pathname.startsWith(TECNO_GARDEN_PRODUCT_PATH);
      } catch {
        return false;
      }
    })
    .slice(0, 30);
}

export async function extractTecnoGardenOffer(page: Page, query: string, url: string): Promise<Offer | undefined> {
  const response = await page.goto(url, { waitUntil: "domcontentloaded" });
  const bodyText = await page.locator("body").innerText();
  if (isTecnoGardenExplicitAccessBlock(response?.status() ?? 0, bodyText)) {
    throw new TecnoGardenLookupFailure(
      "access_blocked",
      "Tecno Garden ha mostrato un blocco di accesso esplicito. Non sono stati tentati aggiramenti.",
    );
  }
  if (await tecnoGardenPageShowsLogin(page)) {
    throw new TecnoGardenLookupFailure(
      "login_required",
      "La sessione Tecno Garden è scaduta. Usa “Accedi di nuovo” in Gestione accessi.",
    );
  }

  const title = page.locator(".titolo-scheda-prodotto").first();
  await title.waitFor({ state: "visible", timeout: 8_000 }).catch(() => undefined);
  const mainProduct = title.locator(
    'xpath=ancestor::div[.//*[contains(@class,"contenitore-prezzi")] and .//*[contains(@class,"fieldlabel")]][1]',
  );
  const hasScopedProduct = (await mainProduct.count()) > 0;

  let availabilityText: string | undefined;
  if (hasScopedProduct) {
    const availability = mainProduct.locator(".ecMexalAvailabilityComp").first();
    if ((await availability.count()) > 0) {
      availabilityText = (await availability.innerText().catch(() => "")).trim() || undefined;
      const button = availability.locator("button:visible").first();
      if (/verifica disponibilit[aà]/i.test(availabilityText ?? "") && (await button.count()) > 0) {
        const previousAvailability = availabilityText;
        await button.click({ force: true }).catch(() => undefined);
        await availability
          .evaluate((element, previous) => new Promise<void>((resolve) => {
            const changed = () => element.textContent?.trim() !== previous;
            if (changed()) {
              resolve();
              return;
            }
            const observer = new MutationObserver(() => {
              if (changed()) {
                observer.disconnect();
                resolve();
              }
            });
            observer.observe(element, { childList: true, subtree: true, characterData: true });
            window.setTimeout(() => {
              observer.disconnect();
              resolve();
            }, 5_000);
          }), previousAvailability)
          .catch(() => undefined);
        availabilityText = (await availability.innerText().catch(() => "")).trim() || undefined;
      }
    }
  }

  const scopedText = hasScopedProduct ? await mainProduct.innerText() : bodyText;
  const heading = await title.innerText().catch(() => undefined);
  const listPriceLabel = hasScopedProduct
    ? await mainProduct.locator(".originalprice:visible").first().innerText().catch(() => undefined)
    : undefined;
  const customerPriceLabel = hasScopedProduct
    ? await mainProduct
        .locator(".primarypriceproduct.netprice:visible, .primaryprice.netprice:visible")
        .first()
        .innerText()
        .catch(() => undefined)
    : undefined;
  const imageUrl = safeTecnoGardenImageUrl(
    await page
      .locator('img.img_zommed[src*="/ProductsResources/"]')
      .first()
      .getAttribute("src")
      .catch(() => null),
  );
  const enrichedText = [
    scopedText,
    listPriceLabel ? `Prezzo di listino: ${listPriceLabel}` : "",
    customerPriceLabel ? `Prezzo cliente: ${customerPriceLabel}` : "",
    availabilityText ?? "",
  ]
    .filter(Boolean)
    .join("\n");
  const offer = parseTecnoGardenProduct({
    query,
    url,
    text: enrichedText,
    title: heading ?? (await page.title()),
    imageUrl,
    retrievedAt: new Date().toISOString(),
  });
  return offer;
}

export const tecnoGardenAdapter: SupplierAdapter = {
  id: "tecnogarden",
  name: "Tecno Garden",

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
    if (!(await tecnoGardenAuthStateExists())) {
      return complete(
        "login_required",
        [],
        "Accesso non configurato. Usa “Configura accesso” in Gestione accessi.",
        "auth_state_missing",
      );
    }

    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? TECNO_GARDEN_DEFAULT_TIMEOUT_MS;
    const timeout = setTimeout(() => controller.abort("timeout"), timeoutMs);
    const forwardAbort = () => controller.abort(options.signal?.reason ?? "cancelled");
    options.signal?.addEventListener("abort", forwardAbort, { once: true });

    let browser: Browser | undefined;
    let context: BrowserContext | undefined;
    let searchPage: Page | undefined;
    let extractionFailures = 0;

    const closeOnAbort = () => {
      void context?.close().catch(() => undefined);
      void browser?.close().catch(() => undefined);
    };
    controller.signal.addEventListener("abort", closeOnAbort, { once: true });

    try {
      await measurePhase(phases, "browser_startup", async () => {
        browser = await chromium.launch({ headless: true });
        context = await browser.newContext({
          storageState: TECNO_GARDEN_AUTH_STATE_PATH,
          locale: "it-IT",
        });
        await installLeanResourceRouting(context, { blockImages: true });
        searchPage = await context.newPage();
        searchPage.setDefaultTimeout(Math.min(timeoutMs, 15_000));
      });
      if (!context || !searchPage) throw new Error("browser context unavailable");
      const activeContext = context;
      const activeSearchPage = searchPage;
      await measurePhase(phases, "session_check", async () => {
        const verificationResponse = await activeSearchPage.goto(TECNO_GARDEN_BASE_URL, { waitUntil: "domcontentloaded" });
        const initialText = await activeSearchPage.locator("body").innerText();

        if (isTecnoGardenExplicitAccessBlock(verificationResponse?.status() ?? 0, initialText)) {
          throw new TecnoGardenLookupFailure(
            "access_blocked",
            "Tecno Garden ha mostrato un blocco di accesso esplicito. Non sono stati tentati aggiramenti.",
          );
        }
        if (await tecnoGardenPageShowsLogin(activeSearchPage)) {
          throw new TecnoGardenLookupFailure(
            "login_required",
            "La sessione Tecno Garden è scaduta. Usa “Accedi di nuovo” in Gestione accessi.",
          );
        }
        await activeContext.storageState({ path: TECNO_GARDEN_AUTH_STATE_PATH });
      });

      const search = await measurePhase(phases, "search_navigation", async () => {
        await dismissOverlays(activeSearchPage, true);
        const evidence = await submitSearch(activeSearchPage, query);
        const productUrls = evidence === "results"
          ? await collectTecnoGardenProductUrls(activeSearchPage)
          : [];
        return { evidence, productUrls };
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
      const productUrls = search.productUrls;
      if (productUrls.length === 0) {
        return complete(
          "extraction_error",
          [],
          "Tecno Garden ha mostrato risultati, ma i relativi collegamenti non sono stati riconosciuti.",
          "search_structure_unrecognized",
          0,
        );
      }

      const extractedOffers = await measurePhase(
        phases,
        "product_extraction",
        () => mapWithConcurrency(productUrls, DETAIL_PAGE_CONCURRENCY, async (url) => {
          if (controller.signal.aborted) throw new Error("lookup aborted");
          let detailPage: Page | undefined;
          try {
            detailPage = await activeContext.newPage();
            detailPage.setDefaultTimeout(Math.min(timeoutMs, 15_000));
            return await extractTecnoGardenOffer(detailPage, query, url);
          } catch (error) {
            if (error instanceof TecnoGardenLookupFailure) throw error;
            if (controller.signal.aborted) throw error;
            extractionFailures += 1;
            return undefined;
          } finally {
            await detailPage?.close().catch(() => undefined);
          }
        }),
        productUrls.length,
      );
      const offers = extractedOffers.filter((offer): offer is Offer => Boolean(offer));

      if (offers.length === 0 && extractionFailures > 0) {
        return complete(
          "extraction_error",
          [],
          "Tecno Garden ha restituito prodotti, ma i campi obbligatori non sono stati estratti con sicurezza.",
          "product_extraction_failed",
          productUrls.length,
        );
      }
      if (offers.length === 0) {
        return complete(
          "no_matches",
          [],
          "Nessun prodotto pertinente trovato.",
          "product_filter_no_relevant_offers",
          productUrls.length,
        );
      }
      if (extractionFailures > 0 || offers.some((offer) => offer.incompleteFields.length > 0)) {
        return complete(
          "partial",
          offers,
          "Alcuni campi o prodotti non sono stati estratti con sicurezza; i risultati disponibili sono preservati.",
          "product_extraction_partial",
          productUrls.length,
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
      if (error instanceof TecnoGardenLookupFailure) {
        return complete(error.status, [], error.message, error.diagnosticCode);
      }
      const message = error instanceof Error ? error.message : "Errore sconosciuto";
      const browserMissing = /executable doesn't exist|browser.*not found/i.test(message);
      return complete(
        "navigation_error",
        [],
        browserMissing
          ? "Chromium non è installato. Esegui npm run playwright:install."
          : "Impossibile completare la navigazione su Tecno Garden.",
        browserMissing ? "browser_unavailable" : "navigation_failed",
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
