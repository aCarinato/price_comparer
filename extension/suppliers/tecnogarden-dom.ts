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

export type TecnoGardenDomAction = { type: "read" } | { type: "submit"; query: string } | { type: "reveal" };

export type TecnoGardenPage = {
  kind: "page";
  searchReady: boolean;
  displayedQuery: string;
  productLinks: string[];
  noMatches: boolean;
  product?: TecnoGardenProductSnapshot;
  canReveal: boolean;
};

export type TecnoGardenDomResult = TecnoGardenPage | {
  kind: "moved" | "loading" | "restricted" | "submitted" | "revealed" | "control_missing";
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

  // Return before any interaction. Never read credentials or click a login control.
  if (firstVisible(document, 'input[name="username"], input[placeholder*="codice utente" i]')) {
    return { kind: "login_required", signal: "login_form" };
  }
  if (Array.from(document.querySelectorAll<HTMLElement>("a, button")).some(
    element => /^accedi$/i.test(clean(element.innerText)) && visible(element),
  )) return { kind: "login_required", signal: "login_link" };

  const dismissWelcome = () => {
    const close = firstVisible<HTMLElement>(
      document,
      '.modal.show .close, .popup .close, .modal.show [aria-label^="chiudi" i], .popup [aria-label^="chiudi" i], [role="dialog"] [aria-label="Close" i]',
    );
    if (close && !(close instanceof HTMLButtonElement && close.form && close.type === "submit")) close.click();
  };

  const input = firstVisible<HTMLInputElement>(document, options.searchSelector);
  const form = input?.form;
  const submit = form && firstVisible<HTMLButtonElement | HTMLInputElement>(
    form, 'input[type="submit"], button[type="submit"]',
  );
  const searchReady = Boolean(input && !input.disabled && !input.readOnly && submit && !submit.disabled);

  if (action.type === "submit") {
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
    dismissWelcome();
    input.value = action.query;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    submit.click();
    return { kind: "submitted" };
  }

  const page: TecnoGardenPage = {
    kind: "page",
    searchReady,
    displayedQuery: input?.value.slice(0, 65) ?? "",
    productLinks: [],
    noMatches: false,
    canReveal: false,
  };
  if (!options.pathname.startsWith(options.productPath)) {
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
    dismissWelcome();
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
