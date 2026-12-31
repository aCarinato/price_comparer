import { browser, type Browser } from "wxt/browser";
import {
  GRANIT_EXTENSION_PERMISSIONS,
  GRANIT_EXTENSION_TIMEOUT_MS,
  GRANIT_HOST_MATCH,
  isGranitPriceLabel,
  isGranitProductSnapshot,
  type GranitLookupOutcome,
  type GranitLookupStatus,
  type GranitProductSnapshot,
  type GranitTabReleaseReason,
} from "../../lib/extension/granit-protocol";
import {
  GRANIT_BASE_URL,
  GRANIT_HOME_PATH,
  GRANIT_MAX_PRODUCTS,
  GRANIT_SEARCH_PATH,
  granitImageUrl,
  granitProductUrl,
  granitSearchUrl,
  granitStatusWithoutPrices,
} from "../../lib/suppliers/granit-site";
import { granitDom, type GranitPage } from "./granit-dom";
import { OwnedSupplierTab, type OwnedTabTerminal } from "./owned-tab";

const MAX_CANDIDATES = GRANIT_MAX_PRODUCTS + 1;
const NAVIGATION_WAIT_MS = 15_000;
const SESSION_SETTLE_MS = 1_500;
const RESULTS_SETTLE_MS = 600;
const PARTIAL_RESULTS_SETTLE_MS = 2_500;
const COMMERCIAL_WAIT_MS = 12_000;
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const LOGIN_PATH = /\/(?:accedi|login)(?:\/|$)/i;
const CHALLENGE_PATH = /^\/cdn-cgi\/challenge-platform(?:\/|$)/;

export function granitPermissions() {
  return { permissions: [...GRANIT_EXTENSION_PERMISSIONS], origins: [GRANIT_HOST_MATCH] };
}

class LookupStopped extends Error {
  constructor(readonly status: GranitLookupStatus) {
    super(status);
  }
}

function normalizeProduct(product: GranitProductSnapshot): GranitProductSnapshot | undefined {
  const { productUrl, imageUrl, listPriceLabel, customerPriceLabel, ...labels } = product;
  const detail = granitProductUrl(productUrl);
  const image = granitImageUrl(imageUrl);
  const snapshot = {
    ...labels,
    ...(detail && { productUrl: detail }),
    ...(image && { imageUrl: image }),
    ...(isGranitPriceLabel(listPriceLabel) && { listPriceLabel }),
    ...(isGranitPriceLabel(customerPriceLabel) && { customerPriceLabel }),
  };
  return isGranitProductSnapshot(snapshot) ? snapshot : undefined;
}

type PageRead = { documentId: string; page: GranitPage; pathname: string };

function missingAllPrices(products: GranitProductSnapshot[]) {
  return products.some(product => !granitStatusWithoutPrices(product.availabilityText)) &&
    products.every(product => !product.listPriceLabel && !product.customerPriceLabel);
}

export async function collectGranit(
  query: string,
  { windowId, openerTabId, foreground, cancellation, multipleCodes }: {
    windowId?: number; openerTabId?: number; foreground?: boolean; cancellation?: AbortSignal; multipleCodes?: boolean;
  } = {},
): Promise<GranitLookupOutcome> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const { signal } = controller;
  const stop = (status: GranitLookupStatus) => {
    if (!signal.aborted) controller.abort(new LookupStopped(status));
  };
  const cancel = () => stop("navigation_error");
  cancellation?.addEventListener("abort", cancel, { once: true });
  if (cancellation?.aborted) cancel();
  const timeout = setTimeout(() => stop("timeout"), GRANIT_EXTENSION_TIMEOUT_MS);
  let ownedTab: OwnedSupplierTab | undefined;
  let keepResultsTab = false;
  let returnToOpener = false;
  let opening = true;
  let candidateCount = 0;
  let tabReleaseReason: GranitTabReleaseReason | undefined;
  const allowedPaths = new Set(["/", GRANIT_HOME_PATH]);

  function outcome(
    status: GranitLookupStatus,
    products: GranitProductSnapshot[] = [],
    alternativeQuery?: string,
  ): GranitLookupOutcome {
    return {
      status,
      products,
      candidateCount,
      durationMs: Date.now() - startedAt,
      ...(alternativeQuery && { alternativeQuery }),
      ...(status === "tab_released" && tabReleaseReason && { tabReleaseReason }),
    };
  }

  function isOwnedLocation(value: string): boolean {
    if (opening && value === "about:blank") return true;
    const parsed = URL.parse(value);
    if (!parsed || parsed.protocol !== "https:" || parsed.origin !== GRANIT_BASE_URL ||
        parsed.username || parsed.password) return false;
    const path = parsed.pathname.replace(/\/$/, "") || "/";
    if (path === GRANIT_SEARCH_PATH) {
      const references = parsed.searchParams.getAll("q");
      return allowedPaths.has(path) && references.length === 1 && references[0] === query;
    }
    return allowedPaths.has(path) || LOGIN_PATH.test(path) || CHALLENGE_PATH.test(path);
  }

  function onTabTerminal(terminal: OwnedTabTerminal) {
    if (terminal.status === "tab_released") tabReleaseReason = terminal.reason;
    stop(terminal.status);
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

  function onPermissionRemoved(permissions: Browser.permissions.Permissions) {
    if (permissions.origins?.includes(GRANIT_HOST_MATCH) ||
        permissions.permissions?.includes("scripting")) {
      stop("permission_denied");
    }
  }

  async function currentTab() {
    const tabOwner = ownedTab;
    if (!tabOwner) throw new LookupStopped("navigation_error");
    const tab = await bounded(() => tabOwner.current());
    signal.throwIfAborted();
    return tab;
  }

  async function runDom(pathname: string, searchQuery?: string, inspectCommercial = false) {
    const tabOwner = ownedTab;
    if (!tabOwner) return undefined;
    const response = await bounded(() => browser.scripting.executeScript({
      target: { tabId: tabOwner.id, frameIds: [0] },
      func: granitDom,
      args: [{ origin: GRANIT_BASE_URL, pathname, candidateLimit: MAX_CANDIDATES, query: searchQuery, inspectCommercial }],
    })).catch((error: unknown) => {
      if (signal.aborted) throw error;
      return [];
    });
    signal.throwIfAborted();
    const shot = response[0];
    if (response.length !== 1 || shot?.frameId !== 0 || !shot.documentId) return undefined;
    if (shot.result?.kind === "restricted") throw new LookupStopped("access_restricted");
    if (shot.result?.kind === "login_required") throw new LookupStopped("login_required");
    return shot;
  }

  async function waitForPage(
    finished: (read: PageRead, waitingForCommercial: boolean) => boolean,
    searchQuery?: string,
  ): Promise<PageRead | undefined> {
    let until = Date.now() + NAVIGATION_WAIT_MS;
    let commercialUntil: number | undefined;
    let inspectCommercial = false;
    while (Date.now() < until) {
      const tab = await currentTab();
      const parsed = typeof tab.url === "string" && tab.url ? URL.parse(tab.url) : null;
      if (parsed?.origin === GRANIT_BASE_URL && isOwnedLocation(parsed.href)) {
        const pathname = parsed.pathname.replace(/\/$/, "") || "/";
        if (CHALLENGE_PATH.test(pathname)) throw new LookupStopped("access_restricted");
        const shot = await runDom(parsed.pathname, pathname === GRANIT_SEARCH_PATH ? searchQuery : undefined, inspectCommercial);
        if (tab.status === "complete" && !tab.pendingUrl && shot?.result?.kind === "page" && shot.documentId) {
          const read = { documentId: shot.documentId, page: shot.result, pathname: parsed.pathname };
          const search = read.page.search;
          const now = Date.now();
          if (foreground && search && commercialUntil === undefined) {
            // A slow navigation must not consume the time reserved for the price widgets.
            commercialUntil = now + COMMERCIAL_WAIT_MS;
            until = Math.max(until, commercialUntil + PARTIAL_RESULTS_SETTLE_MS + RESULTS_SETTLE_MS);
          }
          if (finished(read, commercialUntil !== undefined && now < commercialUntil)) {
            if (!inspectCommercial && search && missingAllPrices(search.products)) {
              // Validate the diagnostic read like any other poll. Prices can arrive on this read too.
              inspectCommercial = true;
              continue;
            }
            return read;
          }
        }
      }
      await bounded(() => pause(150));
    }
    return undefined;
  }

  function waitForSession() {
    let unverified: { documentId: string; since: number } | undefined;
    return (read: PageRead) => {
      if (read.page.access === "authenticated") {
        unverified = undefined;
        return true;
      }
      if (unverified?.documentId !== read.documentId) {
        unverified = { documentId: read.documentId, since: Date.now() };
      }
      return Date.now() - unverified.since >= SESSION_SETTLE_MS;
    };
  }

  try {
    signal.throwIfAborted();
    ownedTab = await OwnedSupplierTab.create({
      cancellation,
      windowId,
      openerTabId,
      foreground,
      isAllowedLocation: isOwnedLocation,
      isUrlUnavailable: tab => !opening && tab.status === "complete" && !tab.url && !tab.pendingUrl,
      onTerminal: onTabTerminal,
    });
    signal.throwIfAborted();
    if (!ownedTab) return outcome("navigation_error");
    browser.permissions.onRemoved.addListener(onPermissionRemoved);

    const workingTab = ownedTab;
    await bounded(() => workingTab.navigate(GRANIT_BASE_URL + GRANIT_HOME_PATH));
    const home = await waitForPage(waitForSession());
    if (!home) return outcome("navigation_error");
    opening = false;
    if (home.page.access === "unverified") return outcome("access_unverified");

    allowedPaths.add(GRANIT_SEARCH_PATH);
    await bounded(() => workingTab.navigate(granitSearchUrl(query)));

    let stable: { key: string; since: number } | undefined;
    const checkSession = waitForSession();
    const searchResult = await waitForPage((read, waitingForCommercial) => {
      if (read.documentId === home.documentId) return false;
      if (read.pathname.replace(/\/$/, "") === GRANIT_SEARCH_PATH) {
        allowedPaths.delete("/");
        allowedPaths.delete(GRANIT_HOME_PATH);
      }
      if (!checkSession(read)) {
        stable = undefined;
        return false;
      }
      if (read.page.access === "unverified") return true;
      const search = read.page.search;
      if (!search) {
        stable = undefined;
        return false;
      }
      const key = JSON.stringify([read.documentId, search.products, search.candidateCount, search.noMatches, search.alternativeQuery]);
      if (stable?.key !== key) stable = { key, since: Date.now() };
      const expected = search.products.filter(product => !granitStatusWithoutPrices(product.availabilityText));
      // Cards populate independently. A stable title or a gross price alone can precede the net price and stock.
      if (waitingForCommercial && expected.some(product => !product.customerPriceLabel || !product.availabilityText)) return false;
      const complete = search.products.length === search.candidateCount && expected.every(product =>
        product.listPriceLabel && product.customerPriceLabel && product.vatLabel && product.packLabel && product.availabilityText);
      return Date.now() - stable.since >= (complete ? RESULTS_SETTLE_MS : PARTIAL_RESULTS_SETTLE_MS);
    }, query);
    if (!searchResult) return outcome("search_unrecognized");
    if (searchResult.page.access === "unverified") return outcome("access_unverified");
    const search = searchResult.page.search;
    if (!search) return outcome("search_unrecognized");
    if (search.noMatches) {
      returnToOpener = true;
      return outcome("no_matches");
    }
    candidateCount = search.candidateCount;
    const products = search.products.map(normalizeProduct).filter(product => product !== undefined);
    if (missingAllPrices(products)) {
      const layout = search.commercialDiagnostic;
      console.info(`[Granit] Dati commerciali ${JSON.stringify({ productCount: products.length, layout: layout ?? null })}`);
      // Single lookups allow direct inspection. In a batch, keep the partial
      // result and return to the progress tab through normal ownership checks.
      keepResultsTab = foreground === true && !multipleCodes;
    }
    returnToOpener = true;
    return outcome("collected", products, search.alternativeQuery);
  } catch (error) {
    const reason = signal.aborted ? signal.reason : error;
    if (reason instanceof LookupStopped) return outcome(reason.status);
    return outcome("navigation_error");
  } finally {
    cancellation?.removeEventListener("abort", cancel);
    clearTimeout(timeout);
    if (ownedTab && !keepResultsTab) await Promise.race([ownedTab.closeIfOwned({ returnToOpener: returnToOpener || Boolean(cancellation) }), pause(1_000)]);
    ownedTab?.dispose();
    browser.permissions.onRemoved.removeListener(onPermissionRemoved);
  }
}
