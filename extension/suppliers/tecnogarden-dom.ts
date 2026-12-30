import type { TecnoGardenProductSnapshot } from "../../lib/extension/tecnogarden-protocol";

export interface TecnoGardenDomOptions {
  origin: string;
  pathname: string;
  cataloguePath: string;
  filterPath: string;
  productPath: string;
  searchSelector: string;
  gridSelector: string;
  candidateLimit: number;
}

export type TecnoGardenDomAction =
  | { type: "read" | "session" | "reveal" }
  | { type: "dismiss_welcome" }
  | { type: "submit"; query: string };

export type TecnoGardenPage = {
  kind: "page";
  loaded: boolean;
  catalogueNavigationAt?: number;
  searchReady: boolean;
  welcomeVisible: boolean;
  displayedQuery: string;
  productLinks: string[];
  noMatches: boolean;
  product?: TecnoGardenProductSnapshot;
  canReveal: boolean;
};

export type TecnoGardenDomResult = TecnoGardenPage | {
  kind: "home" | "access_unverified" | "moved" | "loading" | "restricted" | "submitted" | "revealed" | "control_missing";
} | {
  kind: "login_required";
  signal: "login_form" | "login_link";
};

// Chrome serializes this function for injection. Keep the helpers inside it.
export function tecnoGardenDom(
  options: TecnoGardenDomOptions,
  action: TecnoGardenDomAction,
): TecnoGardenDomResult {
  if (location.origin !== options.origin || location.pathname !== options.pathname) return { kind: "moved" };
  if (!document.body) return { kind: "loading" };

  const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
  const visible = (element: HTMLElement) => {
    const style = getComputedStyle(element);
    return element.getClientRects().length > 0 && style.visibility === "visible" && style.display !== "none";
  };
  const firstVisible = <T extends HTMLElement>(parent: ParentNode, selector: string): T | undefined =>
    Array.from(parent.querySelectorAll<T>(selector)).find(visible);
  const bodyText = document.body.innerText;

  if (
    /\b(?:accesso negato|accesso bloccato|access denied|richieste automatizzate|robot verification|verify (?:that )?you are human|verifica di essere umano)\b/i.test(bodyText) ||
    firstVisible(document, 'iframe[src*="challenges.cloudflare.com"], iframe[title*="captcha" i], .g-recaptcha')
  ) return { kind: "restricted" };

  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const status = navigation?.responseStatus;
  if (status === 403 || status === 429) return { kind: "restricted" };
  if (status === 401) return { kind: "login_required", signal: "login_form" };
  if (action.type === "session") {
    if (/just a moment|checking your browser|verifica di sicurezza/i.test(document.title) ||
        firstVisible(document, ".cf-turnstile, #challenge-stage, form#challenge-form")) return { kind: "restricted" };
    if (firstVisible(document, 'input[type="password"]')) {
      return { kind: "login_required", signal: "login_form" };
    }
  }

  // Return before any interaction. Never read credentials or click a login control.
  if (firstVisible(document, 'input[name="username"], input[placeholder*="codice utente" i]')) {
    return { kind: "login_required", signal: "login_form" };
  }
  if (Array.from(document.querySelectorAll<HTMLElement>("a, button")).some(
    element => /^accedi$/i.test(clean(element.innerText)) && visible(element),
  )) return { kind: "login_required", signal: "login_link" };

  if (action.type === "session") {
    const logout = (label: string | null) => /^(?:esci|log ?out|disconnetti)$/i.test(clean(label));
    const shown = (element: HTMLElement) => visible(element) &&
      element.checkVisibility({ opacityProperty: true }) && !element.closest('[aria-hidden="true"]');
    // A submit button displays its value. Never inspect values of editable inputs.
    const controls = 'a, button, [role="button"], [role="link"], [onclick], .btn, ' +
      'input[type="submit"], input[type="button"], input[type="image"]';
    for (const control of document.querySelectorAll<HTMLElement>(controls)) {
      if (!shown(control)) continue;
      if (logout(control.getAttribute("aria-label")) || logout(control.title)) return { kind: "home" };
      if (control instanceof HTMLInputElement) {
        if (control.type === "image" && logout(control.alt)) return { kind: "home" };
        if ((control.type === "submit" || control.type === "button") && logout(control.value)) return { kind: "home" };
      } else if (logout(control.innerText)) return { kind: "home" };
    }

    // The header can render LOGOUT beside the account name inside a single wrapper.
    // Match the standalone label, never a mention of logout in catalogue or help text.
    const header = 'header, nav, [role="banner"], [role="navigation"], [class*="header" i], [id*="header" i]';
    const toolbar = firstVisible(document, options.searchSelector) && /\blistino\b/i.test(bodyText);
    const text = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = text.nextNode(); node; node = text.nextNode()) {
      if (!/^\s*log\s*out\s*$/i.test(node.nodeValue ?? "")) continue;
      const parent = node.parentElement;
      if (!parent || !shown(parent)) continue;
      if (parent.closest(header + ", " + controls)) return { kind: "home" };
      // Some layouts use plain divs for the search, LISTINO and LOGOUT toolbar.
      if (toolbar && logout(parent.innerText) && !parent.closest("main, article, footer")) return { kind: "home" };
    }
    return { kind: "access_unverified" };
  }

  // On a cold load the form can be visible before the portal attaches its filter handler.
  if (options.pathname === "/" && document.readyState !== "complete") return { kind: "loading" };

  const welcomeClose = () => {
    const close = firstVisible<HTMLElement>(
      document,
      '.modal.show .close, .popup .close, .modal.show [aria-label^="chiudi" i], .popup [aria-label^="chiudi" i], [role="dialog"] [aria-label="Close" i]',
    );
    if ((close instanceof HTMLButtonElement || close instanceof HTMLInputElement) && close.form &&
        (close.type === "submit" || close.type === "image")) return;
    return close;
  };
  const welcome = options.pathname === "/" ? welcomeClose() : undefined;

  const input = firstVisible<HTMLInputElement>(document, options.searchSelector);
  const form = input?.form;
  const submit = form && firstVisible<HTMLButtonElement | HTMLInputElement>(
    form, 'input[type="submit"], button[type="submit"]',
  );
  const searchReady = Boolean(input && !input.disabled && !input.readOnly && submit && !submit.disabled);

  if (action.type === "submit" || action.type === "dismiss_welcome") {
    if (!searchReady || !input || !form || !submit || options.pathname !== "/" || submit.form !== form) {
      return { kind: "control_missing" };
    }
    const target = submit.getAttribute("formtarget") ?? form.getAttribute("target");
    const destination = new URL(submit.getAttribute("formaction") ?? form.action, location.href);
    if ((target && target !== "_self") || destination.origin !== options.origin ||
        destination.username || destination.password ||
        !["/", options.cataloguePath, `${options.cataloguePath}/`, options.filterPath].includes(destination.pathname)) {
      return { kind: "control_missing" };
    }
    if (action.type === "dismiss_welcome") {
      welcome?.click();
      return { kind: "loading" };
    }
    if (welcome) return { kind: "control_missing" };
    input.value = action.query;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    if (input.value !== action.query || !input.isConnected || !submit.isConnected ||
        input.form !== form || submit.form !== form || submit.disabled) return { kind: "control_missing" };
    submit.click();
    return { kind: "submitted" };
  }

  const page: TecnoGardenPage = {
    kind: "page",
    loaded: document.readyState === "complete",
    searchReady,
    welcomeVisible: Boolean(welcome),
    displayedQuery: input?.value.slice(0, 65) ?? "",
    productLinks: [],
    noMatches: false,
    canReveal: false,
  };
  if (!options.pathname.startsWith(options.productPath)) {
    // The browser may commit a fresh catalogue without delivering a matching
    // webRequest event to the worker. Keep the URL and referrer in the page.
    if ((options.pathname === options.cataloguePath || options.pathname === options.cataloguePath + "/") &&
        page.loaded && !location.search && !location.hash && document.referrer === options.origin + "/" &&
        navigation?.type === "navigate" && navigation.name === location.href &&
        navigation.responseStatus === 200 && navigation.transferSize > 0) {
      page.catalogueNavigationAt = performance.timeOrigin;
    }
    const links = new Set<string>();
    for (const anchor of document.querySelectorAll<HTMLAnchorElement>(options.gridSelector)) {
      if (anchor.href.length <= 1024 && visible(anchor)) links.add(anchor.href);
      if (links.size === options.candidateLimit) break;
    }
    page.productLinks = [...links];
    page.noMatches = /^ *Nessun Risultato per la ricerca indicata\.? *$/im.test(bodyText);
    return page;
  }

  const title = firstVisible<HTMLElement>(document, ".titolo-scheda-prodotto");
  let product = title?.closest<HTMLElement>("div") ?? null;
  while (product && product !== document.body) {
    if (product.querySelector(".contenitore-prezzi") && product.querySelector(".fieldlabel")) break;
    product = product.parentElement?.closest<HTMLElement>("div") ?? null;
  }
  if (!title || !product || product === document.body) return page;

  const availability = firstVisible<HTMLElement>(product, ".ecMexalAvailabilityComp");
  const availabilityText = clean(availability?.innerText);
  const verify = /\bverifica(?:re)?(?: la)? disponibilit[aà](?=$|[\s:.,!?])/i;
  const unknownAvailability = /^(?:disponibilit[aà]\s*:?\s*)?(?:[-—–]|n\.?d\.?)?$/i;
  const availabilityButtons = Array.from(availability?.querySelectorAll<HTMLButtonElement>("button") ?? [])
    .filter(button => visible(button) && !button.disabled && !(button.form && button.type === "submit"));
  const availabilityButton = availabilityButtons.find(button =>
    verify.test(clean(button.innerText || button.getAttribute("aria-label") || button.title)),
  ) ?? (availabilityButtons.length === 1 && verify.test(availabilityText) ? availabilityButtons[0] : undefined);
  page.canReveal = Boolean(availabilityButton && verify.test(availabilityText));

  if (action.type === "reveal") {
    if (!page.canReveal || !availabilityButton) return { kind: "control_missing" };
    welcomeClose()?.click();
    availabilityButton.click();
    return { kind: "revealed" };
  }

  const lines = product.innerText.split(/\r?\n/).map(clean).filter(Boolean);
  const fieldLabel = /^(?:Codice Tecno Garden|Codici originali|Natura|Codice a barre|Ulteriori informazioni)(?:\s*:|$)/i;
  function field(label: string, limit: number): string | undefined {
    const index = lines.findIndex(line => clean(line.split(":", 1)[0]).toLowerCase() === label.toLowerCase());
    if (index < 0) return undefined;
    const line = lines[index];
    if (!line) return undefined;
    const value = clean(line.slice(label.length).replace(/^\s*:\s*/, "")) || lines[index + 1];
    return value && !fieldLabel.test(value) && value.length <= limit ? value : undefined;
  }

  const supplierCode = field("Codice Tecno Garden", 80);
  const heading = clean(title.innerText).slice(0, 400);
  if (!supplierCode || !heading) return page;

  const prices = product.querySelector(".contenitore-prezzi") ?? product;
  const listPriceLabel = clean(firstVisible(prices, ".originalprice")?.innerText);
  const customerPriceLabel = clean(firstVisible(prices, ".primarypriceproduct.netprice, .primaryprice.netprice")?.innerText);
  const vatLabel = (prices as HTMLElement).innerText.match(/\+\s*IVA|IVA\s+(?:inclusa|compresa|esclusa)/i)?.[0];
  const image = firstVisible<HTMLImageElement>(product, 'img.img_zommed[src*="/ProductsResources/"]') ??
    firstVisible<HTMLImageElement>(document, 'img.img_zommed[src*="/ProductsResources/"]');
  const references = field("Codici originali", 512);
  const nature = field("Natura", 160);
  page.product = {
    productUrl: location.origin + location.pathname,
    title: heading,
    supplierCode,
    ...(references && { references }),
    ...(nature && { nature }),
    ...(listPriceLabel && listPriceLabel.length <= 80 && { listPriceLabel }),
    ...(customerPriceLabel && customerPriceLabel.length <= 80 && { customerPriceLabel }),
    ...(vatLabel && { vatLabel: clean(vatLabel) }),
    ...(availabilityText && !verify.test(availabilityText) && !unknownAvailability.test(availabilityText) &&
      { availabilityText: availabilityText.slice(0, 240).trim() }),
    ...(image && image.src.length <= 1024 && { imageUrl: image.src }),
  };
  return page;
}
