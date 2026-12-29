import type { KrampNetField } from "./kramp-parser";

export type KrampView = "home" | "search" | "product";
export type KrampRevealField = "net" | "stock";

export interface KrampListingCard {
  url?: string;
  supplierArticleCode?: string;
  description?: string;
  grossPriceLabel?: string;
  net?: KrampNetField;
  availabilityText?: string;
  imageUrl?: string;
  canRevealNet: boolean;
  canRevealStock: boolean;
}

export interface RevealRequest {
  heading: string;
  gridKey: string;
  index: number;
  field: KrampRevealField;
}

export interface KrampDomOptions {
  href: string;
  view: KrampView;
  limit: number;
  reveal?: RevealRequest;
  productCode?: string;
  revealProductNet?: boolean;
}

export type KrampSearchRead = {
  kind: "search";
  headings: string[];
  gridKey: string;
  gridBusy: boolean;
  resultCount: number;
  cards: KrampListingCard[];
};

export type KrampDomRead =
  | { kind: "pending" | "restricted" | "login_required" | "access_unverified" | "home" }
  | KrampSearchRead
  | { kind: "product"; rows: string[]; net?: KrampNetField; canRevealNet?: boolean; hasNetPanel?: boolean }
  | { kind: "reveal"; clicked: boolean };

// Both browser drivers serialize this function into the supplier page.
export function krampDom(options: KrampDomOptions): KrampDomRead {
  if (location.href !== options.href || !document.body) return { kind: "pending" };

  // Method syntax keeps these helpers self-contained even under the TS test runner.
  const { clean, visible, firstVisible, byTestId, buttonFor, resourceUrl, readNet } = {
    clean(value: string | null | undefined, limit: number) {
      const text = value?.replace(/\s+/gu, " ").trim();
      return text && text.length <= limit ? text : undefined;
    },
    visible(element: HTMLElement) {
      const { width, height } = element.getBoundingClientRect();
      return width > 0 && height > 0 && getComputedStyle(element).visibility === "visible";
    },
    firstVisible<T extends HTMLElement>(scope: ParentNode, selector: string): T | undefined {
      return Array.from(scope.querySelectorAll<T>(selector)).find(visible);
    },
    byTestId(scope: ParentNode, id: string): HTMLElement | undefined {
      return firstVisible(scope, `[data-testid="${id}"]`);
    },
    buttonFor(prompt: HTMLElement | undefined) {
      if (!prompt) return undefined;
      const selector = 'button, [role="button"]';
      const button = prompt.matches(selector) ? prompt : firstVisible(prompt, selector);
      if (!button || button.closest('a, [role="link"]') || button.matches(':disabled, [aria-disabled="true"]')) return undefined;
      if (button instanceof HTMLButtonElement && button.type === "reset") return undefined;
      if (button.closest("form") && (!(button instanceof HTMLButtonElement) || button.type !== "button")) return undefined;
      return button;
    },
    resourceUrl(value: string | undefined, origin: string, prefix: string) {
      const url = value && URL.parse(value);
      if (!url || url.origin !== origin || url.username || url.password || !url.pathname.startsWith(prefix)) return undefined;
      return clean(`${url.origin}${url.pathname}`, 1024);
    },
    readNet(root?: HTMLElement): { field?: KrampNetField; button?: HTMLElement } {
      if (!root || root.closest('[aria-busy="true"]')) return {};
      const prompt = byTestId(root, "show-net-price-show-lazy-reveal");
      if (prompt) {
        const parent = prompt.closest<HTMLElement>('button, [role="button"]');
        return { button: buttonFor(parent && root.contains(parent) ? parent : prompt) };
      }
      // Some product pages expose only the button label inside the net panel.
      if (clean(root.innerText, 64)?.toLowerCase() === "netto") {
        const button = buttonFor(root);
        if (button?.innerText.trim().toLowerCase() === "netto") return { button };
      }
      const text = clean(root.innerText, 180);
      if (!text) return {};
      const struck = [root, ...root.querySelectorAll<HTMLElement>("*")].filter(element =>
        visible(element) && (element.matches("s, del, strike") ||
          getComputedStyle(element).textDecorationLine.includes("line-through")));
      if (!struck.length) return { field: { text } };
      const old = struck.length === 1 && clean(struck[0]?.innerText, 64);
      return old ? { field: { text, struck: old } } : {};
    },
  };

  const status = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.responseStatus;
  if (status === 403 || status === 429 ||
      /verify you are human|verifica di sicurezza|security check|just a moment|checking your browser|access denied|accesso negato/i.test(`${document.title}\n${document.body.innerText}`) ||
      firstVisible(document, 'iframe[src*="challenges.cloudflare.com"], iframe[title*="captcha" i], #challenge-stage, .cf-turnstile, .g-recaptcha')) {
    return { kind: "restricted" };
  }
  if (status === 401) return { kind: "login_required" };

  let signedIn: unknown;
  const bootstrap = document.getElementById("__NEXT_DATA__")?.textContent;
  if (bootstrap) {
    try { signedIn = JSON.parse(bootstrap)?.props?.pageProps?.isLoggedIn; }
    catch { /* Wait for the storefront to expose its session indicator. */ }
  }
  if (signedIn === false || /\/login\/?$/.test(location.pathname) ||
      firstVisible(document, 'input[type="password"]')) return { kind: "login_required" };
  if (signedIn !== true) {
    const signIn = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href^="https://login.kramp.com/"]'))
      .some(link => visible(link) && /\b(?:accedi|login|log in|sign in)\b/i.test(link.innerText));
    return { kind: signIn ? "login_required" : "access_unverified" };
  }
  if (options.view === "home") return { kind: "home" };

  const main = document.querySelector("main, [role=main]") ?? document.querySelector("#__next") ?? document.body;
  if (options.view === "product") {
    const attributeRow = /^(?:Codice articolo|Marchio|Codic[ei] original[ei]|Codic[ei] alternativ[oi]|Unità|Quantità per confezione)\s*:?$/iu;
    const rows = Array.from(main.querySelectorAll<HTMLElement>('[data-testid="attribute-row"]'))
      .filter(visible)
      .map(row => row.innerText.trim())
      .filter(value => value.length <= 640 && attributeRow.test(value.split("\n")[0]?.trim() ?? ""))
      .slice(0, 40);
    if (!options.productCode) return { kind: "product", rows };

    // Never reveal a price from a suggested product or a different article.
    const codes = rows.filter(row => /^Codice articolo\s*:?\s*\n/iu.test(row));
    const sku = codes[0]?.split("\n").slice(1).join(" ").trim();
    if (codes.length !== 1 || sku?.toUpperCase() !== options.productCode.toUpperCase()) {
      return { kind: "product", rows };
    }
    const suggestions = '[data-testid="products-item"], [data-testid="products-overview products-grid"], ' +
      '[role="listitem"], [aria-roledescription="carousel"], [aria-label*="suggeriti" i], [aria-label*="acquistati insieme" i]';
    const panels = Array.from(main.querySelectorAll<HTMLElement>('[data-testid="show-net-price"]'))
      .filter(panel => visible(panel) && !panel.closest(suggestions));
    const net = readNet(panels.length === 1 ? panels[0] : undefined);
    if (options.revealProductNet) {
      net.button?.click();
      return { kind: "reveal", clicked: Boolean(net.button) };
    }
    return { kind: "product", rows, net: net.field, canRevealNet: Boolean(net.button), hasNetPanel: panels.length === 1 };
  }

  const headingPattern = /risultat[oi] di ricerca per|non abbiamo trovato risultati per la ricerca|nessuna corrispondenza esatta trovata per/iu;
  const headings = new Set<string>();
  for (const element of main.querySelectorAll<HTMLElement>('h1, h2, h3, [role="heading"], p, span, div')) {
    const source = clean(element.textContent, 320);
    if (!source || !headingPattern.test(source) || !visible(element)) continue;
    const heading = clean(element.innerText, 320);
    if (heading) headings.add(heading);
    if (headings.size >= 24) break;
  }

  const grid = byTestId(main, "products-overview products-grid");
  const gridBusy = Boolean(grid?.closest('[aria-busy="true"]') ||
      (grid && firstVisible(grid, '[aria-busy="true"], [role="progressbar"]')) || main.closest('[aria-busy="true"]'));
  const elements = grid ? Array.from(grid.querySelectorAll<HTMLElement>('[data-testid="products-item"]')).filter(visible) : [];

  const inspected = elements.slice(0, options.limit).map(card => {
    const net = readNet(byTestId(card, "show-net-price"));
    const stock = byTestId(card, "show-stock");
    const stockPrompt = stock && byTestId(stock, "show-stock-show-lazy-reveal");
    const netButton = net.button;
    const stockButton = buttonFor(stockPrompt);
    const imageBlock = byTestId(card, "item-image");
    const image = imageBlock && firstVisible<HTMLImageElement>(imageBlock, "img");
    const link = firstVisible<HTMLAnchorElement>(card, 'a[href*="/shop-it/it/p/"]');
    const availability = stock && clean(byTestId(stock, "product-availability")?.innerText, 240);
    const product: KrampListingCard = {
      url: resourceUrl(link?.href, location.origin, "/shop-it/it/p/"),
      supplierArticleCode: clean(byTestId(card, "item-tile-title")?.innerText, 80),
      description: clean(byTestId(card, "item-tile-description")?.innerText, 400),
      grossPriceLabel: clean(byTestId(card, "gross-price")?.innerText, 64),
      net: net.field,
      availabilityText: stockPrompt || /^(?:verifica|mostra|caricamento)\b/i.test(availability ?? "") ? undefined : availability,
      imageUrl: resourceUrl(image?.currentSrc || image?.src, "https://images.kramp.com", "/"),
      canRevealNet: Boolean(netButton),
      canRevealStock: Boolean(stockButton),
    };
    return { product, netButton, stockButton };
  });
  const cards = inspected.map(item => item.product);
  const resultCount = Math.min(elements.length, options.limit + 1);
  const gridKey = JSON.stringify([resultCount, cards.map(card => [card.url, card.supplierArticleCode])]);

  const reveal = options.reveal;
  if (reveal) {
    const card = inspected[reveal.index];
    const button = reveal.field === "net" ? card?.netButton : card?.stockButton;
    if (gridBusy || reveal.gridKey !== gridKey || !headings.has(reveal.heading) || !button?.isConnected) {
      return { kind: "reveal", clicked: false };
    }
    button.click();
    return { kind: "reveal", clicked: true };
  }
  return { kind: "search", headings: [...headings], gridKey, gridBusy, resultCount, cards };
}
