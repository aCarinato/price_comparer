import { browser, type Browser } from "wxt/browser";
import {
  TECNO_GARDEN_EXTENSION_PERMISSIONS,
  TECNO_GARDEN_EXTENSION_TIMEOUT_MS,
  TECNO_GARDEN_HOST_MATCH,
  isTecnoGardenPriceLabel,
  isTecnoGardenProductSnapshot,
  type TecnoGardenLookupOutcome,
  type TecnoGardenLookupStatus,
  type TecnoGardenProductSnapshot,
  type TecnoGardenTabReleaseReason,
} from "../../lib/extension/tecnogarden-protocol";
import {
  classifyTecnoGardenSearchEvidence,
  tecnoGardenFilterRequestMatchesQuery,
} from "../../lib/suppliers/search-evidence";
import {
  TECNO_GARDEN_BASE_URL,
  TECNO_GARDEN_CATALOGUE_PATH,
  TECNO_GARDEN_FILTER_PATH,
  TECNO_GARDEN_GRID_SELECTOR,
  TECNO_GARDEN_MAX_PRODUCTS,
  TECNO_GARDEN_PRODUCT_PATH,
  TECNO_GARDEN_SEARCH_SELECTOR,
  tecnoGardenImageUrl,
  tecnoGardenProductUrl,
} from "../../lib/suppliers/tecnogarden-site";
import { tecnoGardenDom, type TecnoGardenDomAction, type TecnoGardenPage } from "./tecnogarden-dom";

const FILTER_URL = TECNO_GARDEN_BASE_URL + TECNO_GARDEN_FILTER_PATH;
const MAX_CANDIDATES = TECNO_GARDEN_MAX_PRODUCTS + 1;
const NAVIGATION_WAIT_MS = 15_000;

function lookupPath(pathname: string): string {
  return pathname === `${TECNO_GARDEN_CATALOGUE_PATH}/` ? TECNO_GARDEN_CATALOGUE_PATH : pathname;
}

export function tecnoGardenPermissions() {
  return { permissions: [...TECNO_GARDEN_EXTENSION_PERMISSIONS], origins: [TECNO_GARDEN_HOST_MATCH] };
}

class LookupStopped extends Error {
  constructor(readonly status: TecnoGardenLookupStatus) {
    super(status);
  }
}

function isAccessBlock(statusCode: number): boolean {
  return statusCode === 403 || statusCode === 429;
}

function observedFilterQuery(body: Browser.webRequest.OnBeforeRequestDetails["requestBody"], query: string): boolean {
  const filters = body?.formData?._filters;
  if (filters) {
    const value = filters[0];
    return filters.length === 1 && typeof value === "string" && value.length <= 4096 &&
      new URLSearchParams(value).get("fulltextdata")?.trim() === query;
  }
  // Chrome occasionally reports an encoded form as bytes. Inspect the bounded
  // payload in memory and retain only whether its search field matched.
  const raw = body?.raw;
  if (!raw?.length || raw.some(part => !part.bytes) ||
      raw.reduce((total, part) => total + (part.bytes?.byteLength ?? 0), 0) > 16_384) return false;
  const decoder = new TextDecoder();
  const encoded = raw.map(part => decoder.decode(part.bytes, { stream: true })).join("") + decoder.decode();
  return tecnoGardenFilterRequestMatchesQuery(encoded, query);
}

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function normalizeProduct(product: TecnoGardenProductSnapshot): TecnoGardenProductSnapshot | undefined {
  const productUrl = tecnoGardenProductUrl(product.productUrl);
  if (!productUrl) return undefined;
  const { imageUrl, listPriceLabel, customerPriceLabel, ...labels } = product;
  const image = tecnoGardenImageUrl(imageUrl);
  const snapshot = {
    ...labels,
    productUrl,
    ...(image && { imageUrl: image }),
    ...(isTecnoGardenPriceLabel(listPriceLabel) && { listPriceLabel }),
    ...(isTecnoGardenPriceLabel(customerPriceLabel) && { customerPriceLabel }),
  };
  return isTecnoGardenProductSnapshot(snapshot) ? snapshot : undefined;
}

type PageRead = { documentId: string; page: TecnoGardenPage };

export async function collectTecnoGarden(
  query: string,
  windowId?: number,
): Promise<TecnoGardenLookupOutcome> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const { signal } = controller;
  const stop = (status: TecnoGardenLookupStatus) => controller.abort(new LookupStopped(status));
  const timeout = setTimeout(() => stop("timeout"), TECNO_GARDEN_EXTENSION_TIMEOUT_MS);
  let tabId: number | undefined;
  let opening = true;
  let allowedPaths = new Set(["/"]);
  let filterArmed = false;
  let filter: { requestId: string; documentId?: string; navigation: boolean; completed: boolean } | undefined;
  let candidateCount = 0;
  let owned = true;
  let tabReleaseReason: TecnoGardenTabReleaseReason | undefined;
  const products: TecnoGardenProductSnapshot[] = [];

  function outcome(status: TecnoGardenLookupStatus): TecnoGardenLookupOutcome {
    return {
      status,
      products: status === "collected" ? products : [],
      candidateCount,
      durationMs: Date.now() - startedAt,
      ...(status === "tab_released" && tabReleaseReason && { tabReleaseReason }),
    };
  }

  function release(reason: TecnoGardenTabReleaseReason) {
    owned = false;
    if (signal.aborted) return;
    tabReleaseReason = reason;
    stop("tab_released");
  }

  function isOwnedLocation(url: string): boolean {
    if (opening && url === "about:blank") return true;
    // Chrome can expose the pending form URL before dispatching onBeforeRequest.
    if (filterArmed && url === FILTER_URL && (!filter || filter.navigation)) return true;
    const parsed = URL.parse(url);
    return Boolean(parsed && parsed.protocol === "https:" && parsed.origin === TECNO_GARDEN_BASE_URL &&
      !parsed.username && !parsed.password && allowedPaths.has(lookupPath(parsed.pathname)));
  }

  function isCatalogueLocation(url: string): boolean {
    const pathname = URL.parse(url)?.pathname;
    return Boolean(pathname && lookupPath(pathname) === TECNO_GARDEN_CATALOGUE_PATH && isOwnedLocation(url));
  }

  async function bounded<T>(operation: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      Promise.resolve().then(() => {
        signal.throwIfAborted();
        return operation();
      }).then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
    });
  }

  function onActivated(info: { tabId: number }) {
    if (info.tabId === tabId) release("activated");
  }

  function onUpdated(id: number, change: { url?: string }) {
    if (id === tabId && change.url && !isOwnedLocation(change.url)) release("unexpected_destination");
  }

  function onRemoved(id: number) {
    if (id === tabId) {
      owned = false;
      stop("tab_closed");
    }
  }

  function onPermissionRemoved(permissions: Browser.permissions.Permissions) {
    if (permissions.origins?.includes(TECNO_GARDEN_HOST_MATCH) ||
        permissions.permissions?.some(name => name === "scripting" || name === "webRequest")) {
      stop("permission_denied");
    }
  }

  function onBeforeFilter(details: Browser.webRequest.OnBeforeRequestDetails): undefined {
    if (details.tabId !== tabId || details.frameId !== 0) return undefined;
    const navigation = details.type === "main_frame";
    if (filterArmed && !filter &&
        details.initiator === TECNO_GARDEN_BASE_URL && details.url === FILTER_URL && details.method === "POST" &&
        (navigation || details.documentId) && observedFilterQuery(details.requestBody, query)) {
      filter = { requestId: details.requestId, documentId: details.documentId, navigation, completed: false };
    } else if (navigation) {
      release("unexpected_destination");
    }
    return undefined;
  }

  function onCompleted(details: Browser.webRequest.OnCompletedDetails) {
    if (details.tabId !== tabId || details.frameId !== 0) return;
    const matchedFilter = filter && details.requestId === filter.requestId ? filter : undefined;
    const sameSite = details.type === "main_frame" || details.initiator === TECNO_GARDEN_BASE_URL;
    if (sameSite && isAccessBlock(details.statusCode)) {
      stop("access_blocked");
    } else if (sameSite && details.statusCode === 401) {
      stop("login_required");
    } else if (matchedFilter) {
      const expectedResponse = !matchedFilter.navigation || (details.method === "GET" && isCatalogueLocation(details.url));
      if (expectedResponse && !details.fromCache &&
          details.statusCode >= 200 && details.statusCode < 300) {
        matchedFilter.completed = true;
      } else {
        stop("navigation_error");
      }
    }
  }

  function onRedirect(details: Browser.webRequest.OnBeforeRedirectDetails) {
    if (details.tabId !== tabId || details.frameId !== 0) return;
    const matchedFilter = details.requestId === filter?.requestId ? filter : undefined;
    if (!isOwnedLocation(details.redirectUrl)) {
      if (details.type === "main_frame") release("unexpected_destination");
      else if (matchedFilter) stop("navigation_error");
    } else if (matchedFilter?.navigation) {
      const redirectsToGet = details.method === "GET" || details.statusCode === 302 || details.statusCode === 303;
      if (!redirectsToGet || !isCatalogueLocation(details.redirectUrl)) release("unexpected_destination");
    }
  }

  async function currentTab(id: number) {
    const tab = await bounded(() => browser.tabs.get(id)).catch((error: unknown) => {
      if (signal.aborted) throw error;
      throw new LookupStopped("tab_closed");
    });
    if (tab.active) release("activated");
    else if ((tab.pendingUrl && !isOwnedLocation(tab.pendingUrl)) ||
        (tab.url && !isOwnedLocation(tab.url))) release("unexpected_destination");
    else if (!tab.url && !tab.pendingUrl && tab.status === "complete" && !opening) release("url_unavailable");
    signal.throwIfAborted();
    return tab;
  }

  async function closeOwnedTab(id: number) {
    const until = Date.now() + 900;
    try {
      while (owned && Date.now() < until) {
        const tab = await browser.tabs.get(id);
        if (!owned || tab.active || (tab.url && !isOwnedLocation(tab.url)) ||
            (tab.pendingUrl && !isOwnedLocation(tab.pendingUrl))) return;
        // A blocked response can arrive before Chrome exposes the committed URL.
        // Close only after Chrome reports an allowed current or pending location.
        if (tab.url || tab.pendingUrl) {
          await browser.tabs.remove(id);
          return;
        }
        await pause(75);
      }
    } catch {
      // The tab may already have closed or access may have been revoked.
    }
  }

  async function runDom(id: number, pathname: string, action: TecnoGardenDomAction, documentId?: string) {
    const response = await bounded(() => browser.scripting.executeScript({
      target: documentId ? { tabId: id, documentIds: [documentId] } : { tabId: id, frameIds: [0] },
      func: tecnoGardenDom,
      args: [{
        origin: TECNO_GARDEN_BASE_URL,
        pathname,
        cataloguePath: TECNO_GARDEN_CATALOGUE_PATH,
        filterPath: TECNO_GARDEN_FILTER_PATH,
        productPath: TECNO_GARDEN_PRODUCT_PATH,
        searchSelector: TECNO_GARDEN_SEARCH_SELECTOR,
        gridSelector: TECNO_GARDEN_GRID_SELECTOR,
        candidateLimit: MAX_CANDIDATES,
      }, action],
    })).catch((error: unknown) => {
      if (signal.aborted) throw error;
      return [];
    });
    signal.throwIfAborted();
    const shot = response[0];
    if (response.length !== 1 || shot?.frameId !== 0 || !shot.documentId ||
        (documentId && shot.documentId !== documentId)) return undefined;
    if (shot.result?.kind === "restricted") throw new LookupStopped("access_blocked");
    if (shot.result?.kind === "login_required") throw new LookupStopped("login_required");
    return shot;
  }

  async function waitForPage(
    id: number,
    expectedPath: string,
    finished: (read: PageRead) => boolean,
    waitMs: number,
  ): Promise<PageRead | undefined> {
    const until = Date.now() + waitMs;
    while (Date.now() < until) {
      const tab = await currentTab(id);
      const pathname = tab.url && URL.parse(tab.url)?.pathname;
      if (pathname && lookupPath(pathname) === expectedPath) {
        const shot = await runDom(id, pathname, { type: "read" });
        if (shot?.result?.kind === "page" && shot.documentId) {
          const read = { documentId: shot.documentId, page: shot.result };
          if (finished(read)) return read;
        }
      }
      await bounded(() => pause(150));
    }
    return undefined;
  }

  try {
    const tab = await browser.tabs.create({ url: "about:blank", active: false, ...(windowId !== undefined && { windowId }) });
    const id = tab.id;
    tabId = id;
    if (id === undefined) return outcome("navigation_error");
    signal.throwIfAborted();

    browser.tabs.onActivated.addListener(onActivated);
    browser.tabs.onUpdated.addListener(onUpdated);
    browser.tabs.onRemoved.addListener(onRemoved);
    browser.permissions.onRemoved.addListener(onPermissionRemoved);
    browser.webRequest.onBeforeRequest.addListener(onBeforeFilter, {
      tabId: id, urls: [FILTER_URL], types: ["xmlhttprequest", "main_frame"],
    }, ["requestBody"]);
    const networkFilter: Browser.webRequest.RequestFilter = {
      tabId: id, urls: [TECNO_GARDEN_HOST_MATCH], types: ["main_frame", "xmlhttprequest"],
    };
    browser.webRequest.onCompleted.addListener(onCompleted, networkFilter);
    browser.webRequest.onBeforeRedirect.addListener(onRedirect, networkFilter);

    await currentTab(id);
    await bounded(() => browser.tabs.update(id, { url: TECNO_GARDEN_BASE_URL + "/" }));
    const home = await waitForPage(id, "/", read => read.page.searchReady, NAVIGATION_WAIT_MS);
    if (!home) return outcome("search_unrecognized");
    opening = false;
    allowedPaths.add(TECNO_GARDEN_CATALOGUE_PATH);
    await currentTab(id);
    filterArmed = true;
    const submitted = await runDom(id, "/", { type: "submit", query }, home.documentId);
    if (submitted && submitted.result?.kind !== "submitted") return outcome("search_unrecognized");

    let candidates: string[] = [];
    const before = new Set(home.page.productLinks.map(tecnoGardenProductUrl).filter(Boolean));
    let beforeFilter: { documentId: string; key: string } | undefined;
    let stable: { key: string; since: number } | undefined;
    const catalogue = await waitForPage(id, TECNO_GARDEN_CATALOGUE_PATH, ({ documentId, page }) => {
      candidates = Array.from(new Set(page.productLinks.map(tecnoGardenProductUrl).filter((url): url is string => Boolean(url))));
      const key = JSON.stringify([candidates, page.noMatches]);
      if (!filter?.completed) {
        beforeFilter = { documentId, key };
        return false;
      }
      if (filter.navigation) {
        if (documentId === home.documentId) return false;
      } else if ((filter.documentId !== home.documentId && filter.documentId !== documentId) ||
          (beforeFilter?.documentId === documentId && beforeFilter.key === key)) return false;
      const changed = candidates.length !== before.size || candidates.some(url => !before.has(url)) ||
        page.noMatches !== home.page.noMatches;
      if (!changed || (page.noMatches && candidates.length > 0) ||
          (page.productLinks.length > 0 && candidates.length === 0)) return false;
      const evidence = classifyTecnoGardenSearchEvidence({
        expectedQuery: query,
        displayedQuery: page.displayedQuery,
        requestMatchedQuery: true,
        resultCount: candidates.length,
        noResultsText: page.noMatches ? "Nessun Risultato per la ricerca indicata" : undefined,
      });
      if (evidence === "unrecognized") return false;
      const stableKey = `${documentId}:${key}`;
      if (stable?.key !== stableKey) stable = { key: stableKey, since: Date.now() };
      return Date.now() - stable.since >= 250;
    }, NAVIGATION_WAIT_MS);
    filterArmed = false;
    if (!catalogue) return outcome("search_unrecognized");
    if (catalogue.page.noMatches) return outcome("no_matches");
    candidateCount = catalogue.page.productLinks.length === MAX_CANDIDATES ? MAX_CANDIDATES : candidates.length;

    let previousPath = TECNO_GARDEN_CATALOGUE_PATH;
    for (const url of candidates.slice(0, TECNO_GARDEN_MAX_PRODUCTS)) {
      const pathname = new URL(url).pathname;
      await currentTab(id);
      allowedPaths = new Set([previousPath, pathname]);
      await bounded(() => browser.tabs.update(id, { url }));
      const detail = await waitForPage(id, pathname, read => Boolean(read.page.product), 8_000);
      previousPath = pathname;
      if (!detail?.page.product) continue;
      allowedPaths = new Set([pathname]);

      let raw = detail.page.product;
      if (detail.page.canReveal) {
        await currentTab(id);
        const reveal = await runDom(id, pathname, { type: "reveal" }, detail.documentId);
        if (reveal?.result?.kind === "revealed") {
          const updated = await waitForPage(id, pathname,
            read => Boolean(read.page.product?.availabilityText), 5_000);
          raw = updated?.page.product ?? raw;
        }
      }
      const snapshot = normalizeProduct(raw);
      if (snapshot?.productUrl === url) products.push(snapshot);
    }
    return outcome("collected");
  } catch (error) {
    if (error instanceof LookupStopped) return outcome(error.status);
    return outcome("navigation_error");
  } finally {
    clearTimeout(timeout);
    if (tabId !== undefined && owned) {
      await Promise.race([closeOwnedTab(tabId), pause(1_000)]);
    }
    browser.tabs.onActivated.removeListener(onActivated);
    browser.tabs.onUpdated.removeListener(onUpdated);
    browser.tabs.onRemoved.removeListener(onRemoved);
    browser.permissions.onRemoved.removeListener(onPermissionRemoved);
    browser.webRequest?.onBeforeRequest.removeListener(onBeforeFilter);
    browser.webRequest?.onCompleted.removeListener(onCompleted);
    browser.webRequest?.onBeforeRedirect.removeListener(onRedirect);
  }
}
