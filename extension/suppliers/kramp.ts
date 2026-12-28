import { browser, type Browser } from "wxt/browser";
import {
  KRAMP_EXTENSION_TIMEOUT_MS, isKrampChromeProduct, type KrampChromeProduct, type KrampLookupOutcome, type KrampLookupStatus,
} from "../../lib/extension/kramp-protocol";
import { krampPriceLabel, parseKrampAttributes } from "../../lib/suppliers/kramp-parser";
import { krampSearchHeadingEvidence } from "../../lib/suppliers/kramp-search";
import {
  KRAMP_BASE_URL, KRAMP_HOST_MATCH, KRAMP_MAX_PRODUCTS, KRAMP_SEARCH_PATH, KRAMP_SHOP_URL,
  krampImageUrl, krampProductUrl, krampSearchUrl,
} from "../../lib/suppliers/kramp-site";
import { krampDom, type KrampRevealField, type KrampSearchRead, type KrampView } from "./kramp-dom";
import { OwnedSupplierTab } from "./owned-tab";

const PAGE_WAIT_MS = 9_000;
const SEARCH_WAIT_MS = 15_000;
const SETTLE_MS = 450;
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export function krampPermissions(): Browser.permissions.Permissions {
  return { permissions: ["scripting"], origins: [KRAMP_HOST_MATCH] };
}

class LookupStopped extends Error {
  constructor(readonly status: KrampLookupStatus) {
    super(status);
  }
}

function portalTerminal(href: string): "access_restricted" | "login_required" | undefined {
  const url = URL.parse(href);
  if (url?.origin !== KRAMP_BASE_URL) return undefined;
  if (/^\/cdn-cgi\/challenge-platform(?:\/|$)/.test(url.pathname)) return "access_restricted";
  if (/^\/shop-it\/it\/login\/?$/.test(url.pathname)) return "login_required";
}

function locationKey(href: string): string | undefined {
  const url = URL.parse(href);
  if (!url || url.origin !== KRAMP_BASE_URL || url.username || url.password || url.search || url.hash) return undefined;
  const pathname = url.pathname.replace(/\/$/, "");
  if (`${url.origin}${pathname}` === KRAMP_SHOP_URL) return KRAMP_SHOP_URL;
  if (pathname.startsWith(KRAMP_SEARCH_PATH)) {
    try { return krampSearchUrl(decodeURIComponent(pathname.slice(KRAMP_SEARCH_PATH.length))); }
    catch { return undefined; }
  }
  return krampProductUrl(`${url.origin}${pathname}`);
}

export async function collectKramp(query: string, windowId?: number, cancellation?: AbortSignal): Promise<KrampLookupOutcome> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const { signal } = controller;
  const stop = (status: KrampLookupStatus) => {
    if (!signal.aborted) controller.abort(new LookupStopped(status));
  };
  const cancel = () => stop("navigation_error");
  cancellation?.addEventListener("abort", cancel, { once: true });
  if (cancellation?.aborted) cancel();
  const deadline = setTimeout(() => stop("timeout"), KRAMP_EXTENSION_TIMEOUT_MS);
  const products: KrampChromeProduct[] = [];
  let ownedTab: OwnedSupplierTab | undefined;
  let target: string | undefined;
  let previousLocation: string | undefined;
  let documentId: string | undefined;
  let previousDocumentId: string | undefined;
  let unverifiedSince: number | undefined;
  let navigatingSince = startedAt;
  let candidateCount = 0;
  let incomplete = false;

  function outcome(status: KrampLookupStatus): KrampLookupOutcome {
    return {
      status, products: status === "collected" ? products : [], candidateCount, durationMs: Date.now() - startedAt,
      ...(status === "collected" && incomplete && { incomplete: true }),
    };
  }

  function isAllowedLocation(href: string) {
    if (href === "about:blank") return target === undefined || previousLocation === "about:blank";
    if (portalTerminal(href)) return true;
    const key = locationKey(href);
    return Boolean(key && (key === target || key === previousLocation));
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

  async function waitFor<T>(read: () => Promise<T | undefined>, maxMs: number): Promise<T | undefined> {
    const until = Date.now() + maxMs;
    while (Date.now() < until) {
      const value = await read();
      if (value !== undefined) return value;
      await bounded(() => pause(150));
    }
  }

  function onPermissionRemoved(permissions: Browser.permissions.Permissions) {
    if (permissions.origins?.includes(KRAMP_HOST_MATCH) || permissions.permissions?.includes("scripting")) {
      stop("permission_denied");
    }
  }

  async function open(tab: OwnedSupplierTab, href: string) {
    previousLocation = target ?? "about:blank";
    previousDocumentId = documentId;
    target = href;
    documentId = undefined;
    unverifiedSince = undefined;
    navigatingSince = Date.now();
    await bounded(() => tab.navigate(href));
  }

  async function observe(tab: OwnedSupplierTab, view: KrampView, reveal?: Parameters<typeof krampDom>[0]["reveal"]) {
    const state = await bounded(() => tab.current());
    const href = state.url;
    if (!href || state.pendingUrl) return undefined;
    const terminal = portalTerminal(href);
    if (terminal) throw new LookupStopped(terminal);
    if (locationKey(href) !== target) return undefined;
    const lockedDocument = documentId;
    const shots = await bounded(() => browser.scripting.executeScript({
      target: lockedDocument ? { tabId: tab.id, documentIds: [lockedDocument] } : { tabId: tab.id, frameIds: [0] },
      func: krampDom,
      args: [{ href, view, limit: KRAMP_MAX_PRODUCTS, ...(reveal && { reveal }) }],
    }).catch(() => []));
    const shot = shots[0];
    if (shots.length !== 1 || shot?.frameId !== 0 || !shot.documentId || !shot.result ||
        shot.documentId === previousDocumentId || (lockedDocument && shot.documentId !== lockedDocument)) return undefined;

    const read = shot.result;
    if (read.kind === "restricted") throw new LookupStopped("access_restricted");
    if (read.kind === "login_required") throw new LookupStopped("login_required");
    const complete = state.status === "complete";
    if (read.kind === "access_unverified") {
      if (documentId) throw new LookupStopped("access_unverified");
      if (complete) {
        unverifiedSince ??= Date.now();
        if (Date.now() - unverifiedSince >= 1_500) throw new LookupStopped("access_unverified");
      }
      return undefined;
    }
    unverifiedSince = undefined;
    return { documentId: shot.documentId, read, complete };
  }

  function lockPage(observation: { documentId: string }) {
    documentId = observation.documentId;
    previousLocation = undefined;
  }

  async function waitForSearch(tab: OwnedSupplierTab) {
    const previousGrids = new Set<string>();
    let stable: { key: string; since: number } | undefined;
    return waitFor(async () => {
      const observation = await observe(tab, "search");
      const read = observation?.read;
      if (!observation || read?.kind !== "search") {
        stable = undefined;
        return;
      }
      const matching = read.headings.flatMap(heading => {
        const evidence = krampSearchHeadingEvidence(heading, query);
        return evidence ? [{ heading, ...evidence }] : [];
      });
      const [first] = matching;
      if (!first && read.headings.length && read.resultCount) previousGrids.add(read.gridKey);
      const evidence = matching.find(item => item.count !== undefined) ?? first;
      const readyCards = read.cards.filter(card => card.url && card.supplierArticleCode && card.description).length;
      const confirmed = evidence && matching.every(item => item.outcome === evidence.outcome) &&
        (evidence.outcome === "no_matches" ? read.resultCount === 0 : readyCards > 0 && !previousGrids.has(read.gridKey));
      if (!observation.complete || read.gridBusy || !confirmed) {
        stable = undefined;
        return;
      }
      const key = JSON.stringify([observation.documentId, read.gridKey, evidence.heading, readyCards]);
      if (stable?.key !== key) stable = { key, since: Date.now() };
      const expected = Math.min(evidence.count ?? read.resultCount, KRAMP_MAX_PRODUCTS);
      if (Date.now() - stable.since < (readyCards < expected ? 1_800 : SETTLE_MS)) return;
      lockPage(observation);
      return { read, ...evidence };
    }, SEARCH_WAIT_MS);
  }

  async function readCommercialFields(tab: OwnedSupplierTab, initial: KrampSearchRead, heading: string, indexes: number[]) {
    let current = initial;
    const clicked: { index: number; field: KrampRevealField }[] = [];
    async function readGrid() {
      const read = (await observe(tab, "search"))?.read;
      if (read?.kind === "search" && !read.gridBusy && read.gridKey === initial.gridKey && read.headings.includes(heading)) {
        return read;
      }
    }

    for (const index of indexes) {
      for (const field of ["net", "stock"] as const) {
        const card = current.cards[index];
        const canReveal = field === "net" ? card?.canRevealNet : card?.canRevealStock;
        if (!canReveal) continue;
        const action = { heading, gridKey: initial.gridKey, index, field };
        const result = await observe(tab, "search", action);
        if (result?.read.kind === "reveal" && result.read.clicked) {
          clicked.push({ index, field });
          await bounded(() => pause(200));
        }
        const updated = await waitFor(readGrid, 3_000);
        if (!updated) throw new LookupStopped("search_unrecognized");
        current = updated;
      }
    }

    if (clicked.length) await waitFor(async () => {
      const updated = await readGrid();
      if (!updated) return;
      current = updated;
      return clicked.every(({ index, field }) => field === "net"
        ? Boolean(krampPriceLabel(updated.cards[index]?.customerPriceLabel, "netto"))
        : Boolean(updated.cards[index]?.availabilityText)) ? true : undefined;
    }, 3_500);

    const final = await readGrid();
    if (!final) throw new LookupStopped("search_unrecognized");
    return final.cards;
  }

  async function readProductAttributes(tab: OwnedSupplierTab) {
    let stable: { key: string; since: number } | undefined;
    return waitFor(async () => {
      const observation = await observe(tab, "product");
      if (!observation?.complete || observation.read.kind !== "product" || !observation.read.rows.length) {
        stable = undefined;
        return;
      }
      const key = JSON.stringify([observation.documentId, observation.read.rows]);
      if (stable?.key !== key) stable = { key, since: Date.now() };
      if (Date.now() - stable.since < SETTLE_MS) return;
      lockPage(observation);
      return parseKrampAttributes(observation.read.rows);
    }, PAGE_WAIT_MS);
  }

  browser.permissions.onRemoved.addListener(onPermissionRemoved);
  try {
    if (!await bounded(() => browser.permissions.contains(krampPermissions()))) return outcome("permission_denied");
    signal.throwIfAborted();
    ownedTab = await OwnedSupplierTab.create({
      cancellation, windowId, isAllowedLocation,
      isUrlUnavailable: tab => Boolean(target) && Date.now() - navigatingSince >= SETTLE_MS &&
        tab.status === "complete" && !tab.url && !tab.pendingUrl,
      onTerminal: terminal => stop(terminal.status),
    });
    signal.throwIfAborted();
    if (!ownedTab) return outcome("navigation_error");
    const tab = ownedTab;

    await open(tab, KRAMP_SHOP_URL);
    const home = await waitFor(async () => {
      const observation = await observe(tab, "home");
      return observation?.complete && observation.read.kind === "home" ? observation : undefined;
    }, PAGE_WAIT_MS);
    if (!home) return outcome("navigation_error");
    lockPage(home);

    await open(tab, krampSearchUrl(query));
    const search = await waitForSearch(tab);
    if (!search) return outcome("search_unrecognized");
    if (search.outcome === "no_matches") return outcome("no_matches");

    const indexes = new Map<string, number>();
    for (const [index, card] of search.read.cards.entries()) {
      const url = krampProductUrl(card.url);
      if (url && card.supplierArticleCode && card.description && !indexes.has(url)) indexes.set(url, index);
    }
    candidateCount = Math.min(KRAMP_MAX_PRODUCTS, Math.max(search.count ?? 0, search.read.resultCount));
    if (!indexes.size) return outcome("search_unrecognized");
    incomplete = search.read.resultCount > indexes.size || (search.count ?? 0) > indexes.size;
    const cards = await readCommercialFields(tab, search.read, search.heading, [...indexes.values()]);

    for (const [url, index] of indexes) {
      const card = cards[index];
      if (!card?.supplierArticleCode || !card.description) continue;
      await open(tab, url);
      const attributes = await readProductAttributes(tab);
      if (!attributes || (attributes.supplierArticleCode &&
          attributes.supplierArticleCode.toUpperCase() !== card.supplierArticleCode.toUpperCase())) continue;

      const { brandLabel, originalCodesLabel, alternativeCodesLabel, unitLabel, packQuantityLabel } = attributes;
      const grossPriceLabel = krampPriceLabel(card.grossPriceLabel, "lordo");
      const customerPriceLabel = krampPriceLabel(card.customerPriceLabel, "netto");
      if (!grossPriceLabel) incomplete = true;
      const imageUrl = krampImageUrl(card.imageUrl);
      const snapshot = {
        url, supplierArticleCode: card.supplierArticleCode, description: card.description,
        ...(brandLabel && { brandLabel }),
        ...(originalCodesLabel && { originalCodesLabel }),
        ...(alternativeCodesLabel && { alternativeCodesLabel }),
        ...(unitLabel && { unitLabel }),
        ...(packQuantityLabel && { packQuantityLabel }),
        ...(grossPriceLabel && { grossPriceLabel }),
        ...(customerPriceLabel && { customerPriceLabel }),
        ...(card.availabilityText && { availabilityText: card.availabilityText }),
        ...(imageUrl && { imageUrl }),
      };
      if (isKrampChromeProduct(snapshot)) products.push(snapshot);
    }
    signal.throwIfAborted();
    return outcome("collected");
  } catch (error) {
    const reason = signal.aborted ? signal.reason : error;
    return outcome(reason instanceof LookupStopped ? reason.status : "navigation_error");
  } finally {
    cancellation?.removeEventListener("abort", cancel);
    clearTimeout(deadline);
    if (ownedTab) await Promise.race([ownedTab.closeIfOwned(), pause(1_000)]);
    ownedTab?.dispose();
    browser.permissions.onRemoved.removeListener(onPermissionRemoved);
  }
}
