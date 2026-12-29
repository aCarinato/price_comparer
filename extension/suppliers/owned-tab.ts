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

export class OwnedSupplierTab {
  readonly id: number;
  private owned = true;
  private closing = false;
  private initialNavigation = true;
  private terminalSent = false;

  private constructor(
    id: number,
    private readonly windowId: number,
    private readonly options: OwnedTabOptions,
  ) {
    this.id = id;
    browser.tabs.onActivated.addListener(this.onActivated);
    browser.tabs.onUpdated.addListener(this.onUpdated);
    browser.tabs.onRemoved.addListener(this.onRemoved);
    browser.tabs.onDetached.addListener(this.onDetached);
  }

  static async create(options: OwnedTabOptions): Promise<OwnedSupplierTab | undefined> {
    const tab = await browser.tabs.create({
      url: "about:blank",
      active: options.foreground ?? false,
      ...(options.windowId !== undefined && { windowId: options.windowId }),
      ...(options.foreground && options.openerTabId !== undefined && { openerTabId: options.openerTabId }),
    });
    if (tab.id === undefined || (options.windowId !== undefined && tab.windowId !== options.windowId)) return;
    return new OwnedSupplierTab(tab.id, tab.windowId, options);
  }

  private readonly onActivated = (info: { tabId: number; windowId: number }) => {
    if (this.options.foreground) {
      const returningToOpener = this.closing && info.tabId === this.options.openerTabId;
      if (info.windowId === this.windowId && info.tabId !== this.id && !returningToOpener) this.release();
    } else if (info.tabId === this.id) {
      this.release("activated");
    }
  };

  private readonly onUpdated = (id: number, change: { url?: string }) => {
    if (id === this.id && change.url && !this.options.isAllowedLocation(change.url)) {
      this.release("unexpected_destination");
    }
  };

  private readonly onDetached = (id: number) => {
    if (id === this.id) this.release("unexpected_destination");
  };

  private readonly onRemoved = (id: number) => {
    if (id !== this.id) return;
    this.owned = false;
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
    else if ((tab.pendingUrl && !this.options.isAllowedLocation(tab.pendingUrl)) ||
        (tab.url && !this.options.isAllowedLocation(tab.url))) {
      this.release("unexpected_destination");
    } else if (this.options.isUrlUnavailable(tab)) {
      this.release("url_unavailable");
    }
    return tab;
  }

  async navigate(url: string): Promise<Browser.tabs.Tab | undefined> {
    let tab = await this.current();
    // tabs.create can resolve before the initial blank document commits.
    // Wait for that document before issuing the first supplier navigation.
    if (this.initialNavigation && this.options.cancellation) {
      const deadline = Date.now() + 3_000;
      while (this.owned && tab.status !== "complete") {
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
        if (!this.owned || !this.matchesSelection(tab) || (tab.url && !this.options.isAllowedLocation(tab.url)) ||
            (tab.pendingUrl && !this.options.isAllowedLocation(tab.pendingUrl))) return;
        if (tab.url || tab.pendingUrl) {
          this.closing = true;
          if (returnToOpener) await this.selectOpener();
          if (!this.owned) return;
          this.owned = false;
          await browser.tabs.remove(this.id);
          return;
        }
        await pause(75);
      }
    } catch {
      // The tab may already have closed or its site access may have been revoked.
    }
  }

  dispose() {
    this.owned = false;
    browser.tabs.onActivated.removeListener(this.onActivated);
    browser.tabs.onUpdated.removeListener(this.onUpdated);
    browser.tabs.onRemoved.removeListener(this.onRemoved);
    browser.tabs.onDetached.removeListener(this.onDetached);
  }
}
