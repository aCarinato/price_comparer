import { browser, type Browser } from "wxt/browser";

export type OwnedTabReleaseReason = "activated" | "unexpected_destination" | "url_unavailable";
export type OwnedTabTerminal =
  | { status: "tab_closed" }
  | { status: "tab_released"; reason?: OwnedTabReleaseReason };

interface OwnedTabOptions {
  windowId?: number;
  openerTabId?: number;
  foreground?: boolean;
  cancellation?: AbortSignal;
  isAllowedLocation(url: string): boolean;
  isUrlUnavailable(tab: Browser.tabs.Tab): boolean;
  onTerminal(terminal: OwnedTabTerminal): void;
}

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// Do not retain tab IDs or try to reclaim a tab after cleanup fails.
const unverified = new WeakSet<AbortSignal>();
export const cleanupUnverified = (signal: AbortSignal) => unverified.has(signal);

export class OwnedSupplierTab {
  readonly id: number;
  private owned = true;
  private closing = false;
  private removed = false;
  private initialNavigation = true;
  private terminalSent = false;

  private constructor(
    id: number,
    private readonly windowId: number,
    private readonly options: OwnedTabOptions,
    private preparing?: string,
  ) {
    this.id = id;
    browser.tabs.onActivated.addListener(this.onActivated);
    browser.tabs.onUpdated.addListener(this.onUpdated);
    browser.tabs.onRemoved.addListener(this.onRemoved);
    browser.tabs.onDetached.addListener(this.onDetached);
    browser.tabs.onReplaced.addListener(this.onReplaced);
  }

  static async create(options: OwnedTabOptions): Promise<OwnedSupplierTab | undefined> {
    options.cancellation?.throwIfAborted();
    // Chrome can hide an about:blank URL before the first navigation. Use a
    // unique, local starting page for batch tabs so even early cancellation
    // has a verifiable destination. It contains no supplier or batch data.
    const preparing = options.cancellation && typeof browser.runtime.getContexts === "function"
      ? browser.runtime.getURL("/preparing.html") + "?" + crypto.randomUUID() : undefined;
    const tab = await browser.tabs.create({
      url: preparing ?? "about:blank",
      active: options.foreground ?? false,
      ...(options.windowId !== undefined && { windowId: options.windowId }),
      ...(options.foreground && options.openerTabId !== undefined && { openerTabId: options.openerTabId }),
    });
    if (tab.id === undefined || (options.windowId !== undefined && tab.windowId !== options.windowId)) return;
    return new OwnedSupplierTab(tab.id, tab.windowId, options, preparing);
  }

  private readonly onActivated = (info: { tabId: number; windowId: number }) => {
    if (this.options.foreground) {
      const returningToOpener = this.closing && info.tabId === this.options.openerTabId;
      if (info.windowId === this.windowId && info.tabId !== this.id && !returningToOpener) this.release();
    } else if (info.tabId === this.id) {
      this.release("activated");
    }
  };

  private allowed(url: string) {
    return url === this.preparing || this.options.isAllowedLocation(url);
  }

  private readonly onUpdated = (id: number, change: { url?: string }) => {
    if (id !== this.id || !change.url) return;
    if (!this.allowed(change.url)) this.release("unexpected_destination");
    else if (!this.initialNavigation && change.url !== this.preparing) this.preparing = undefined;
  };

  private readonly onDetached = (id: number) => {
    if (id === this.id) this.release("unexpected_destination");
  };

  private readonly onReplaced = (_added: number, removed: number) => {
    if (removed === this.id) this.release("unexpected_destination");
  };

  private readonly onRemoved = (id: number) => {
    if (id !== this.id) return;
    this.owned = false;
    this.removed = true;
    if (!this.closing) this.terminate({ status: "tab_closed" });
  };

  private terminate(terminal: OwnedTabTerminal) {
    if (this.terminalSent) return;
    this.terminalSent = true;
    this.options.onTerminal(terminal);
  }

  release(reason?: OwnedTabReleaseReason) {
    if (!this.owned) return;
    this.owned = false;
    this.terminate({ status: "tab_released", reason });
  }

  private matchesSelection(tab: Browser.tabs.Tab): boolean {
    return tab.windowId === this.windowId && (this.options.foreground ? tab.active : !tab.active);
  }

  async current(): Promise<Browser.tabs.Tab> {
    let tab: Browser.tabs.Tab;
    try {
      tab = await browser.tabs.get(this.id);
    } catch (error) {
      this.owned = false;
      this.terminate({ status: "tab_closed" });
      throw error;
    }
    if (tab.windowId !== this.windowId) this.release("unexpected_destination");
    else if (!this.matchesSelection(tab)) this.release(this.options.foreground ? undefined : "activated");
    else if ((tab.pendingUrl && !this.allowed(tab.pendingUrl)) ||
        (tab.url && !this.allowed(tab.url))) {
      this.release("unexpected_destination");
    } else if (this.options.isUrlUnavailable(tab)) {
      this.release("url_unavailable");
    }
    return tab;
  }

  async navigate(url: string): Promise<Browser.tabs.Tab | undefined> {
    let tab = await this.current();
    // tabs.create can resolve before the initial document commits.
    // Wait for that document before issuing the first supplier navigation.
    if (this.initialNavigation && this.options.cancellation) {
      const deadline = Date.now() + 3_000;
      while (this.owned && (tab.status !== "complete" || tab.pendingUrl ||
          (this.preparing && !await this.isPreparing(tab)))) {
        this.options.cancellation.throwIfAborted();
        if (Date.now() >= deadline) throw new Error("Working tab did not finish opening.");
        await pause(50);
        tab = await this.current();
      }
    }
    this.options.cancellation?.throwIfAborted();
    this.initialNavigation = false;
    if (!this.owned || this.closing) throw new Error("Owned tab was released.");
    return browser.tabs.update(this.id, { url });
  }

  private async isPreparing(tab: Browser.tabs.Tab) {
    if (!this.preparing || tab.status !== "complete" || tab.pendingUrl) return false;
    const contexts = await browser.runtime.getContexts({
      tabIds: [this.id], windowIds: [this.windowId], frameIds: [0],
    });
    return this.owned && contexts.some(c => c.documentId && c.documentUrl === this.preparing && !c.incognito);
  }

  private async selectOpener(): Promise<void> {
    const openerId = this.options.openerTabId;
    if (!this.options.foreground || openerId === undefined) return;
    const opener = await browser.tabs.get(openerId).catch(() => undefined);
    if (!this.owned || opener?.windowId !== this.windowId || opener.active) return;
    await browser.tabs.update(openerId, { active: true }).catch(() => undefined);
  }

  async closeIfOwned({ returnToOpener = false, waitMs = 900 } = {}): Promise<void> {
    const until = Date.now() + waitMs;
    try {
      while (this.owned && Date.now() < until) {
        const tab = await browser.tabs.get(this.id);
        if (!this.owned || !this.matchesSelection(tab) || (tab.url && !this.allowed(tab.url)) ||
            (tab.pendingUrl && !this.allowed(tab.pendingUrl))) return;
        if (tab.url || tab.pendingUrl || await this.isPreparing(tab)) {
          this.closing = true;
          if (returnToOpener) await this.selectOpener();
          if (!this.owned) return;
          this.owned = false;
          await browser.tabs.remove(this.id);
          this.removed = true;
          return;
        }
        await pause(75);
      }
    } catch {
      // The tab may already have closed or its site access may have been revoked.
    }
  }

  dispose() {
    if (!this.removed && this.options.cancellation) unverified.add(this.options.cancellation);
    this.owned = false;
    browser.tabs.onActivated.removeListener(this.onActivated);
    browser.tabs.onUpdated.removeListener(this.onUpdated);
    browser.tabs.onRemoved.removeListener(this.onRemoved);
    browser.tabs.onDetached.removeListener(this.onDetached);
    browser.tabs.onReplaced.removeListener(this.onReplaced);
  }
}
