export interface ErrezetaCandidate {
  url: string;
  supplierArticleCode?: string;
  availabilityText?: string;
  imageUrl?: string;
}

export type ErrezetaView = "home" | "search" | "product";

interface ErrezetaDomOptions {
  href: string;
  view: ErrezetaView;
  query: string;
  candidateLimit: number;
}

export type ErrezetaDomRead =
  | { kind: "pending" | "restricted" | "login_required" | "access_unverified" | "home" }
  | { kind: "search"; candidates: ErrezetaCandidate[]; resultCount: number; currentQuery: string | null; noResultsText: string; nextUrl?: string }
  | {
    kind: "product";
    description: string;
    supplierArticleCode?: string;
    manufacturerLabel?: string;
    compatibleCodesLabel?: string;
    listPriceLabel?: string;
    customerPriceLabel?: string;
    vatLabel?: string;
    availabilityText?: string;
    imageUrl?: string;
  };

// Chrome serializes this read-only function for the top frame of the owned tab.
export function errezetaDom(options: ErrezetaDomOptions): ErrezetaDomRead {
  if (location.href !== options.href || !document.body) return { kind: "pending" };

  const clean = (value: string | null | undefined, limit: number) => {
    const text = value?.replace(/\s+/gu, " ").trim();
    return text && text.length <= limit ? text : undefined;
  };
  const visible = (element: HTMLElement) => {
    const style = getComputedStyle(element);
    const { width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0 && style.visibility === "visible";
  };
  const firstVisible = <T extends HTMLElement>(scope: ParentNode, selector: string): T | undefined =>
    Array.from(scope.querySelectorAll<T>(selector)).find(visible);
  const text = (scope: ParentNode, selector: string, limit: number) =>
    clean(firstVisible(scope, selector)?.innerText, limit);
  const status = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.responseStatus;
  if (status === 403 || status === 429 ||
      /accesso negato|access denied|verifica di sicurezza|protezione dai bot|just a moment|verify you are human/i.test(`${document.title}\n${document.body.innerText}`) ||
      firstVisible(document, 'iframe[src*="challenges.cloudflare.com"], iframe[title*="captcha" i], .cf-turnstile, #challenge-stage, .g-recaptcha')) {
    return { kind: "restricted" };
  }
  if (status === 401) return { kind: "login_required" };
  if (location.pathname.replace(/\/$/, "") === "/login" || firstVisible(document, 'input[type="password"]')) {
    return { kind: "login_required" };
  }

  const controls = Array.from(document.querySelectorAll<HTMLElement>("a[href], button")).filter(visible);
  let signedIn = false;
  let signInPrompt = false;
  for (const control of controls) {
    const label = clean(control.innerText, 100) ?? "";
    const link = control instanceof HTMLAnchorElement ? URL.parse(control.href) : null;
    const path = link?.origin === location.origin ? link.pathname.replace(/\/$/, "") : undefined;
    if ((control.closest("header, #header, .user-info") && /^(?:Esci|Logout|Disconnetti)$/i.test(label)) ||
        (path !== undefined && (link?.searchParams.has("mylogout") || path === "/logout" ||
          (/^\/(?:my-account|il-mio-account|mio-account|account)$/i.test(path) &&
           control.matches(".user-info a.account, header a.account"))))) signedIn = true;
    if (path === "/login" || /^(?:Accedi|Login|Accedi al tuo account)$/i.test(label)) signInPrompt = true;
  }
  if (!signedIn) return { kind: signInPrompt ? "login_required" : "access_unverified" };
  if (options.view === "home") return { kind: "home" };

  const main = document.querySelector<HTMLElement>('main, [role="main"]') ?? document.body;
  if (options.view === "search") {
    const searchInput = firstVisible<HTMLInputElement>(document, 'input[name="s"]');
    if (searchInput?.value.trim() && searchInput.value.trim() !== options.query) return { kind: "pending" };
    const results = main.querySelector<HTMLElement>("#js-product-list") ?? main.querySelector<HTMLElement>("#products");
    const cards = results ? Array.from(results.querySelectorAll<HTMLElement>("article.product-miniature")).filter(visible) : [];
    const candidates = cards.slice(0, options.candidateLimit).map(card => {
      const link = firstVisible<HTMLAnchorElement>(card, ".product-title a[href]");
      const image = firstVisible<HTMLImageElement>(card, 'img[data-full-size-image-url]:not(.manufacturer-logo), .thumbnail img:not(.manufacturer-logo)');
      return {
        url: clean(link?.href, 1024) ?? "",
        supplierArticleCode: clean(link?.innerText, 80),
        availabilityText: text(card, ".product-availability", 240),
        imageUrl: clean(image?.dataset.fullSizeImageUrl || image?.currentSrc || image?.src, 1024),
      };
    });
    const notice = Array.from(main.querySelectorAll<HTMLElement>(".no-products, #js-product-list .alert"))
      .filter(visible)
      .map(element => clean(element.innerText, 512))
      .filter(Boolean)
      .slice(0, 4)
      .join(" ");
    const next = firstVisible<HTMLAnchorElement>(main, 'a[rel="next"][href], .pagination .next a[href], .pagination a.next[href]');
    return {
      kind: "search",
      candidates,
      resultCount: Math.min(cards.length, options.candidateLimit + 1),
      currentQuery: new URL(location.href).searchParams.get("s"),
      noResultsText: notice,
      nextUrl: clean(next?.href, 1024),
    };
  }

  const title = firstVisible(main, ".product-title-container h1") ?? firstVisible(main, "h1");
  const product = main.querySelector(".product-title-container, .product-information, .product-prices") || document.body.id === "product";
  const description = clean(document.title, 400);
  if (!title || !product || !description) return { kind: "pending" };
  const photo = firstVisible<HTMLImageElement>(main, "img.js-qv-product-cover");
  const prices = Array.from(main.querySelectorAll<HTMLElement>(".product-prices")).find(element =>
    !element.closest("article.product-miniature, .product-accessories, .featured-products") && visible(element));
  return {
    kind: "product",
    description,
    supplierArticleCode: clean(title.innerText, 80),
    manufacturerLabel: clean(firstVisible<HTMLImageElement>(main, ".product-manufacturer img[alt]")?.alt, 160),
    compatibleCodesLabel: text(main, ".product-information .product-reference span", 512),
    listPriceLabel: prices && text(prices, ".regular-price", 64),
    customerPriceLabel: prices && text(prices, ".current-price-value", 64),
    vatLabel: prices && text(prices, ".tax-shipping-delivery-label", 64),
    availabilityText: text(main, "#product-availability, .product-information .product-availability", 240),
    imageUrl: clean(photo?.dataset.imageLargeSrc || photo?.dataset.fullSizeImageUrl || photo?.currentSrc || photo?.src, 1024),
  };
}
