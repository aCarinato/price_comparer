import { browser } from "wxt/browser";
import type { SessionStatus } from "../../lib/extension/access-protocol";
import { SUPPLIERS } from "../../lib/providers/capabilities";
import { GRANIT_HOME_PATH } from "../../lib/suppliers/granit-site";
import type { ResultSupplierId } from "../../lib/suppliers/types";
import { errezetaDom } from "./errezeta-dom";
import { granitDom } from "./granit-dom";
import { krampDom } from "../../lib/suppliers/kramp-dom";
import { OwnedSupplierTab } from "./owned-tab";
import { tecnoGardenOptions } from "./tecnogarden";
import { tecnoGardenDom } from "./tecnogarden-dom";

// Use only the read-only home branch of each collector. No query or product data.
async function readHome(supplier: ResultSupplierId, tabId: number, { href, origin, pathname }: URL) {
  const target = { tabId, frameIds: [0] };
  switch (supplier) {
    case "tecnogarden":
      return browser.scripting.executeScript({ target, func: tecnoGardenDom, args: [tecnoGardenOptions(pathname), { type: "session" }] });
    case "errezeta":
      return browser.scripting.executeScript({ target, func: errezetaDom, args: [{ href, view: "home", query: "", candidateLimit: 0 }] });
    case "kramp":
      return browser.scripting.executeScript({ target, func: krampDom, args: [{ href, view: "home", limit: 0 }] });
    case "granit":
      return browser.scripting.executeScript({ target, func: granitDom, args: [{ origin, pathname, candidateLimit: 0 }] });
  }
}

const loginPath = /^\/(?:e\/|shop-it\/it\/)?(?:login|accedi)\/?$/i;
const challengePath = /^\/cdn-cgi\/challenge-platform(?:\/|$)/;
const pause = () => new Promise(resolve => setTimeout(resolve, 250));

export async function checkSession(supplier: ResultSupplierId, windowId: number, ownerId: number): Promise<SessionStatus> {
  const home = new URL(SUPPLIERS[supplier].url);
  if (supplier === "granit") home.pathname = GRANIT_HOME_PATH;
  const controller = new AbortController();
  const { signal } = controller;
  const timeout = setTimeout(() => controller.abort(), 12_000);
  async function bounded<T>(promise: Promise<T>) {
    signal.throwIfAborted();
    let abort: () => void;
    const aborted = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    try { return await Promise.race([promise, aborted]); }
    finally { signal.removeEventListener("abort", abort!); }
  }
  const ownerGone = (id: number) => { if (id === ownerId) controller.abort(); };
  browser.tabs.onRemoved.addListener(ownerGone);
  browser.tabs.onDetached.addListener(ownerGone);
  let tab: OwnedSupplierTab | undefined;
  let opening = true;
  try {
    tab = await OwnedSupplierTab.create({
      windowId, cancellation: signal, onTerminal: () => controller.abort(),
      isAllowedLocation(href) {
        if (opening && href === "about:blank") return true;
        const url = URL.parse(href);
        if (!url || url.origin !== home.origin || url.username || url.password) return false;
        return loginPath.test(url.pathname) || challengePath.test(url.pathname) ||
          (!url.search && !url.hash && (url.pathname.replace(/\/$/, "") === home.pathname.replace(/\/$/, "") ||
            (supplier === "granit" && url.pathname === "/")));
      },
      isUrlUnavailable: t => !opening && t.status === "complete" && !t.url && !t.pendingUrl,
    });
    if (!tab) return "unknown";
    signal.throwIfAborted();
    await bounded(tab.navigate(home.href));
    let stable: { status: SessionStatus; document: string; since: number } | undefined;
    while (!signal.aborted) {
      await pause();
      signal.throwIfAborted();
      const current = await bounded(tab.current());
      signal.throwIfAborted();
      if (current.status !== "complete" || current.pendingUrl || !current.url) {
        stable = undefined;
        continue;
      }
      const url = new URL(current.url);
      if (url.origin !== home.origin) continue;
      opening = false;
      if (challengePath.test(url.pathname)) return "access_restricted";
      const shots = await bounded(readHome(supplier, tab.id, url));
      signal.throwIfAborted();
      const shot = shots[0];
      if (shots.length !== 1 || shot?.frameId !== 0 || !shot.documentId || !shot.result) return "unknown";
      const read = shot.result;
      if (read.kind === "restricted") return "access_restricted";
      const status = read.kind === "login_required" || loginPath.test(url.pathname) ? "login_required"
        : read.kind === "home" || ("access" in read && read.access === "authenticated") ? "authenticated" : "unknown";
      // Tecno Garden may render its account header after the catalogue is ready.
      const settleMs = status === "authenticated" ? 250
        : supplier === "tecnogarden" && status === "unknown" ? 3_500 : 1_500;
      // An Accedi link can be visible briefly while the site restores a session.
      if (stable?.document !== shot.documentId || stable.status !== status) {
        stable = { status, document: shot.documentId, since: Date.now() };
      } else if (Date.now() - stable.since >= settleMs) {
        const after = await bounded(tab.current());
        if (!signal.aborted && after.url === current.url && !after.pendingUrl && after.status === "complete") return status;
        stable = undefined;
      }
    }
  } catch {
    // Switching tabs, revoked permissions and navigation failures prove nothing about login.
  } finally {
    clearTimeout(timeout);
    browser.tabs.onRemoved.removeListener(ownerGone);
    browser.tabs.onDetached.removeListener(ownerGone);
    await Promise.race([tab?.closeIfOwned(), new Promise(resolve => setTimeout(resolve, 1_000))]);
    tab?.dispose();
  }
  return "unknown";
}
