import { browser, type Browser } from "wxt/browser";
import {
  ERREZETA_EXTENSION_TIMEOUT_MS,
  isErrezetaChromeProduct,
  isErrezetaPriceLabel,
  type ErrezetaChromeProduct,
  type ErrezetaLookupOutcome,
  type ErrezetaLookupStatus,
} from "../../lib/extension/errezeta-protocol";
import {
  ERREZETA_BASE_URL,
  ERREZETA_HOST_MATCH,
  ERREZETA_LOGIN_PATH,
  ERREZETA_MAX_PAGES,
  ERREZETA_MAX_PRODUCTS,
  errezetaImageUrl,
  errezetaProductUrl,
  errezetaSearchPageNumber,
  errezetaSearchUrl,
} from "../../lib/suppliers/errezeta-site";
import { classifyErrezetaSearchEvidence } from "../../lib/suppliers/search-evidence";
import { errezetaDom, type ErrezetaCandidate, type ErrezetaDomRead, type ErrezetaView } from "./errezeta-dom";
import { OwnedSupplierTab } from "./owned-tab";

const HOME = `${ERREZETA_BASE_URL}/`;
const CHALLENGE_PATH = /^\/cdn-cgi\/challenge-platform(?:\/|$)/;
const PAGE_WAIT_MS = 9_000;
const PAGE_SETTLE_MS = 350;
const PARTIAL_SETTLE_MS = 1_500;
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export function errezetaPermissions(): Browser.permissions.Permissions {
  return { permissions: ["scripting"], origins: [ERREZETA_HOST_MATCH] };
}

class LookupStopped extends Error {
  constructor(readonly status: ErrezetaLookupStatus) {
    super(status);
  }
}

export async function collectErrezeta(query: string, windowId?: number, cancellation?: AbortSignal): Promise<ErrezetaLookupOutcome> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const { signal } = controller;
  const stop = (status: ErrezetaLookupStatus) => {
    if (!signal.aborted) controller.abort(new LookupStopped(status));
  };
  const cancel = () => stop("navigation_error");
  cancellation?.addEventListener("abort", cancel, { once: true });
  if (cancellation?.aborted) cancel();
  const timeout = setTimeout(() => stop("timeout"), ERREZETA_EXTENSION_TIMEOUT_MS);
  const products: ErrezetaChromeProduct[] = [];
  let ownedTab: OwnedSupplierTab | undefined;
  let opening = true;
  let target = HOME;
  let previousLocation: string | undefined;
  let previousDocumentId: string | undefined;
  let candidateCount = 0;
  let incomplete = false;

  function outcome(status: ErrezetaLookupStatus): ErrezetaLookupOutcome {
    return {
      status,
      products: status === "collected" ? products : [],
      candidateCount,
      durationMs: Date.now() - startedAt,
      ...(status === "collected" && incomplete && { incomplete: true }),
    };
  }

  function locationKey(value: string): string | undefined {
    if (value === HOME) return HOME;
    const page = errezetaSearchPageNumber(value, query);
    if (page !== undefined) return errezetaSearchUrl(query, page);
    const product = errezetaProductUrl(value);
    if (!product) return undefined;
    const url = new URL(value);
    url.hash = "";
    return product === url.href ? product : undefined;
  }

  function isAllowedLocation(value: string): boolean {
    if (opening && value === "about:blank") return true;
    const url = URL.parse(value);
    if (!url || url.origin !== ERREZETA_BASE_URL || url.username || url.password) return false;
    if (url.pathname.replace(/\/$/, "") === ERREZETA_LOGIN_PATH || CHALLENGE_PATH.test(url.pathname)) return true;
    const key = locationKey(value);
    return key !== undefined && (key === target || key === previousLocation);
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
    if (permissions.origins?.includes(ERREZETA_HOST_MATCH) || permissions.permissions?.includes("scripting")) {
      stop("permission_denied");
    }
  }

  function searchEvidence(read: Extract<ErrezetaDomRead, { kind: "search" }>) {
    return classifyErrezetaSearchEvidence({
      expectedQuery: query,
      currentQuery: read.currentQuery,
      resultCount: read.resultCount,
      noResultsText: read.noResultsText,
    });
  }

  async function readTarget(tabOwner: OwnedSupplierTab, tab: Browser.tabs.Tab, view: ErrezetaView) {
    const href = tab.url;
    if (!href || tab.pendingUrl || !isAllowedLocation(href)) return undefined;
    const path = new URL(href).pathname;
    if (CHALLENGE_PATH.test(path)) throw new LookupStopped("access_restricted");
    if (locationKey(href) !== target && path.replace(/\/$/, "") !== ERREZETA_LOGIN_PATH) return undefined;
    const shots = await bounded(() => browser.scripting.executeScript({
      target: { tabId: tabOwner.id, frameIds: [0] },
      func: errezetaDom,
      args: [{ href, view, query, candidateLimit: ERREZETA_MAX_PRODUCTS }],
    }).catch(() => []));
    const shot = shots[0];
    if (shots.length !== 1 || shot?.frameId !== 0 || !shot.documentId ||
        shot.documentId === previousDocumentId || !shot.result) return undefined;
    const read = shot.result;
    if (read.kind === "restricted") throw new LookupStopped("access_restricted");
    if (read.kind === "login_required") throw new LookupStopped("login_required");
    if (tab.status !== "complete" || (read.kind !== "access_unverified" && read.kind !== view) ||
        (read.kind === "search" && searchEvidence(read) === "unrecognized")) return undefined;
    return { documentId: shot.documentId, read };
  }

  async function visit(tabOwner: OwnedSupplierTab, href: string, view: ErrezetaView): Promise<ErrezetaDomRead | undefined> {
    const current = await bounded(() => tabOwner.current());
    previousLocation = current.url ? locationKey(current.url) : undefined;
    target = href;
    await bounded(() => tabOwner.navigate(href));
    let stable: { key: string; since: number } | undefined;
    const until = Date.now() + PAGE_WAIT_MS;
    while (Date.now() < until) {
      const tab = await bounded(() => tabOwner.current());
      const observation = await readTarget(tabOwner, tab, view);
      if (observation) {
        const { documentId, read } = observation;
        const key = JSON.stringify(observation);
        if (stable?.key !== key) stable = { key, since: Date.now() };
        const needsTime = read.kind === "access_unverified" ||
          (read.kind === "product" && !isErrezetaPriceLabel(read.customerPriceLabel));
        if (Date.now() - stable.since >= (needsTime ? PARTIAL_SETTLE_MS : PAGE_SETTLE_MS)) {
          if (read.kind === "access_unverified") throw new LookupStopped("access_unverified");
          previousDocumentId = documentId;
          previousLocation = undefined;
          opening = false;
          return read;
        }
      } else stable = undefined;
      await bounded(() => pause(150));
    }
    return undefined;
  }

  try {
    signal.throwIfAborted();
    ownedTab = await OwnedSupplierTab.create({
      cancellation, windowId,
      isAllowedLocation,
      isUrlUnavailable: tab => !opening && tab.status === "complete" && !tab.url && !tab.pendingUrl,
      onTerminal: terminal => stop(terminal.status),
    });
    signal.throwIfAborted();
    if (!ownedTab) return outcome("navigation_error");
    browser.permissions.onRemoved.addListener(onPermissionRemoved);

    if (!(await visit(ownedTab, HOME, "home"))) return outcome("navigation_error");
    const candidates = new Map<string, ErrezetaCandidate>();
    for (let page = 1; page <= ERREZETA_MAX_PAGES; page += 1) {
      const search = await visit(ownedTab, errezetaSearchUrl(query, page), "search");
      if (search?.kind !== "search") {
        if (page === 1) return outcome("search_unrecognized");
        incomplete = true;
        break;
      }
      if (searchEvidence(search) === "no_matches") {
        if (page === 1) return outcome("no_matches");
        incomplete = true;
        break;
      }
      if (search.resultCount > search.candidates.length) incomplete = true;
      for (const candidate of search.candidates) {
        const url = errezetaProductUrl(candidate.url);
        const previous = url ? candidates.get(url) : undefined;
        if (!url || (!previous && candidates.size >= ERREZETA_MAX_PRODUCTS)) {
          incomplete = true;
          continue;
        }
        if (!previous) candidates.set(url, { ...candidate, url });
        else if (previous.supplierArticleCode !== candidate.supplierArticleCode) incomplete = true;
      }
      if (!search.nextUrl) break;
      if (candidates.size >= ERREZETA_MAX_PRODUCTS || errezetaSearchPageNumber(search.nextUrl, query) !== page + 1) {
        incomplete = true;
        break;
      }
    }
    candidateCount = candidates.size;
    if (!candidateCount) return outcome("search_unrecognized");

    for (const candidate of candidates.values()) {
      const read = await visit(ownedTab, candidate.url, "product");
      if (read?.kind !== "product") continue;
      const {
        description, supplierArticleCode, manufacturerLabel, compatibleCodesLabel, vatLabel,
        availabilityText, listPriceLabel, customerPriceLabel, imageUrl,
      } = read;
      if (new URL(candidate.url).searchParams.has("id_product_attribute") && candidate.supplierArticleCode &&
          supplierArticleCode?.toUpperCase() !== candidate.supplierArticleCode.toUpperCase()) {
        incomplete = true;
        continue;
      }
      const code = supplierArticleCode ?? candidate.supplierArticleCode;
      const stock = availabilityText ?? candidate.availabilityText;
      const photo = errezetaImageUrl(imageUrl) ?? errezetaImageUrl(candidate.imageUrl);
      const snapshot = {
        description,
        url: candidate.url,
        supplierArticleCode: code,
        ...(manufacturerLabel && { manufacturerLabel }),
        ...(compatibleCodesLabel && { compatibleCodesLabel }),
        ...(vatLabel && { vatLabel }),
        ...(stock && { availabilityText: stock }),
        ...(photo && { imageUrl: photo }),
        ...(isErrezetaPriceLabel(listPriceLabel) && { listPriceLabel }),
        ...(isErrezetaPriceLabel(customerPriceLabel) && { customerPriceLabel }),
      };
      if (isErrezetaChromeProduct(snapshot)) products.push(snapshot);
    }
    return outcome("collected");
  } catch (error) {
    const reason = signal.aborted ? signal.reason : error;
    if (reason instanceof LookupStopped) return outcome(reason.status);
    return outcome("navigation_error");
  } finally {
    cancellation?.removeEventListener("abort", cancel);
    clearTimeout(timeout);
    if (ownedTab) await Promise.race([ownedTab.closeIfOwned(), pause(1_000)]);
    ownedTab?.dispose();
    browser.permissions.onRemoved.removeListener(onPermissionRemoved);
  }
}
