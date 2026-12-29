import type { GranitProductSnapshot } from "../../lib/extension/granit-protocol";

export interface GranitDomOptions {
  origin: string;
  pathname: string;
  candidateLimit: number;
  query?: string;
  inspectCommercial?: boolean;
}

type CommercialMarker = "lordo" | "netto" | "vat" | "salesUnit" | "availability";

interface CommercialDiagnostic {
  tabHidden: boolean;
  pageLabels: CommercialMarker[];
  cardLabels: CommercialMarker[];
  openShadowLabels: CommercialMarker[];
  visibleIframe: boolean;
}

export interface GranitSearchPage {
  products: GranitProductSnapshot[];
  candidateCount: number;
  noMatches: boolean;
  alternativeQuery?: string;
  commercialDiagnostic?: CommercialDiagnostic;
}

export type GranitPage = {
  kind: "page";
  access: "authenticated" | "unverified";
  search?: GranitSearchPage;
};

export type GranitDomResult = GranitPage | {
  kind: "moved" | "loading" | "restricted" | "login_required";
};

// Chrome serializes this function for injection. Keep every runtime helper inside it.
export function granitDom(options: GranitDomOptions): GranitDomResult {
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
    /\b(?:ci siamo quasi|just a moment|checking your browser|verifica di sicurezza|accesso (?:negato|bloccato|limitato)|access (?:denied|blocked|restricted)|attention required|richieste automatizzate|robot verification|verify (?:that )?you are human|verifica di essere umano|enable javascript and cookies|ray id)\b/i.test(`${document.title}\n${bodyText}`) ||
    firstVisible(document, 'iframe[src*="challenges.cloudflare.com"], iframe[title*="captcha" i], input[name="cf-turnstile-response"], .cf-turnstile, #challenge-stage, form#challenge-form, .g-recaptcha')
  ) return { kind: "restricted" };

  const status = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.responseStatus;
  if (status === 403 || status === 429) return { kind: "restricted" };
  if (status === 401) return { kind: "login_required" };

  const accountControl = Array.from(document.querySelectorAll<HTMLElement>("a, button")).some(element => {
    if (!visible(element)) return false;
    const href = element instanceof HTMLAnchorElement ? element.getAttribute("href") ?? "" : "";
    return /^(?:Esci|Logout)$/i.test(clean(element.innerText)) || /\/(?:logout|esci)(?:[/?#]|$)/i.test(href);
  });
  // The account number is local evidence only. Return an access flag, never the number.
  const accountBadge = /^Il Mio GRANIT\s*\d{4,20}(?:\s*\(\d{4,20}\))?$/i;
  const signedIn = accountControl || Array.from(document.querySelectorAll<HTMLElement>(
    'div, span, button, a, strong, [role="button"]',
  )).some(element => {
    const text = clean(element.textContent);
    if (text.length > 80 || !/^Il Mio\b/i.test(text) || !visible(element)) return false;
    if (accountBadge.test(clean(element.innerText))) return true;
    // Some menus render the account badge next to the label inside a custom element.
    return /^Il Mio GRANIT$/i.test(text) && accountBadge.test(clean(element.parentElement?.innerText));
  });
  const password = firstVisible<HTMLInputElement>(document, 'input[type="password"]');
  const loginControl = Array.from(document.querySelectorAll<HTMLElement>("a, button")).some(element =>
    visible(element) && /^(?:Accedi|Login|Entra)$/i.test(clean(element.innerText)),
  );
  if (password || (!signedIn && loginControl)) return { kind: "login_required" };
  const page: GranitPage = { kind: "page", access: signedIn ? "authenticated" : "unverified" };
  const { query } = options;
  if (!signedIn || query === undefined) return page;

  const urlQuery = new URL(location.href).searchParams.getAll("q");
  if (urlQuery.length !== 1 || urlQuery[0] !== query) return page;

  const showsAlternative = /\bDal\s+momento\s+che\s+la\s+Sua\s+ricerca\s+tramite\b/i.test(bodyText);
  const headingPrefix = showsAlternative ? /^Dal momento che la Sua ricerca tramite\b/i : /^Risultat[oi]\b/i;
  const headingPattern = /^Risultat[oi] per\s+(.+?)(?:\s*\(\s*(\d+)\s+risultat[oi]\s*\))?$/i;
  const reference = String.raw`[„“«"']([\p{L}\p{N}./_+\- ]{1,64})[“”»"']`;
  const alternativePattern = new RegExp(
    String.raw`^Dal momento che la Sua ricerca tramite\s+${reference}\s+non offre risultati,\s+` +
      String.raw`abbiamo effettuato una ricerca tramite\s+${reference}\s*\.?(?:\s*\(\s*(\d+)\s+risultat[oi]\s*\))?$`,
    "iu",
  );
  const expectedQuery = clean(query).toLocaleUpperCase("it-IT");
  let heading: HTMLElement | undefined;
  let count: number | undefined;
  let alternativeQuery: string | undefined;
  for (const element of document.querySelectorAll<HTMLElement>('h1, h2, [role="heading"], [role="alert"], div, span, p, strong')) {
    const text = clean(element.textContent);
    if (text.length > (showsAlternative ? 300 : 160) || !headingPrefix.test(text) || !visible(element)) continue;
    const match = clean(element.innerText).match(showsAlternative ? alternativePattern : headingPattern);
    const displayedQuery = match?.[1]?.replace(/^[„“”«»"']|[„“”«»"']$/g, "").trim();
    if (displayedQuery?.toLocaleUpperCase("it-IT") !== expectedQuery) continue;
    if (showsAlternative) {
      const substitute = match?.[2]?.trim();
      if (!substitute || substitute.toLocaleUpperCase("it-IT") === expectedQuery) continue;
      alternativeQuery = substitute;
    }
    heading = element;
    const countLabel = match?.[showsAlternative ? 3 : 2] ??
      clean(element.nextElementSibling?.textContent).match(/^\(?\s*(\d+)\s+risultat[oi]\s*\)?$/i)?.[1];
    count = countLabel === undefined ? undefined : Math.min(Number(countLabel), options.candidateLimit);
    break;
  }
  if (!heading) return page;

  const main = heading.closest<HTMLElement>('main, [role="main"]') ?? document.body;
  const emptyMessage = /^(?:Nessun risultato|Nessun prodotto trovato|La ricerca(?:\s+purtroppo)?\s+non ha prodotto risultati)(?:[.\s]|$)/im;
  if (count === 0) {
    // Granit can show product recommendations after the confirmed empty result.
    if (emptyMessage.test(main.innerText)) {
      page.search = { products: [], candidateCount: 0, noMatches: true };
    }
    return page;
  }
  const codeLabel = /^Codice(?: articolo| Granit)?\s*:\s*/i;
  const codeValue = /^[\p{L}\p{N}./_+-]+(?: [\p{L}\p{N}./_+-]+)*$/u;
  const codeRows: { element: HTMLElement; code: string }[] = [];
  for (const element of main.querySelectorAll<HTMLElement>("div, span, p, a, li, dd, td, strong, small")) {
    const text = clean(element.textContent);
    if (text.length > 100 || !codeLabel.test(text) || !visible(element) ||
        !(heading.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    const rendered = clean(element.innerText);
    const code = rendered.replace(codeLabel, "");
    if (rendered !== code && code.length <= 80 && codeValue.test(code)) codeRows.push({ element, code });
  }
  const rows = codeRows.filter(row => !codeRows.some(other => other !== row && row.element.contains(other.element)));
  const products = new Map<string, GranitProductSnapshot>();
  const cardsToInspect: HTMLElement[] = [];
  const limit = count ?? options.candidateLimit;
  for (const row of rows) {
    if (products.has(row.code)) continue;
    // Locate the whole card by its visible code node. Large technical descriptions
    // and columns with different line breaks do not change this boundary.
    let card = row.element;
    for (let parent = card.parentElement; parent && parent !== main; parent = parent.parentElement) {
      const scope = parent;
      if (scope.contains(heading) || rows.some(other => other !== row && scope.contains(other.element))) break;
      card = scope;
    }
    const product = readCard(card, row.element, row.code);
    if (product) {
      products.set(row.code, product);
      if (options.inspectCommercial) cardsToInspect.push(card);
    }
    if (products.size >= limit) break;
  }

  const noMatches = products.size === 0 && count === undefined && emptyMessage.test(main.innerText);
  if (noMatches || products.size > 0) {
    // When the page reports more results than we read, keep that evidence for a partial outcome.
    page.search = {
      products: [...products.values()].slice(0, options.candidateLimit - 1),
      candidateCount: count ?? products.size,
      noMatches,
      ...(alternativeQuery && { alternativeQuery }),
    };
    if (cardsToInspect.length) {
      page.search.commercialDiagnostic = inspectCommercial(main, cardsToInspect);
    }
  }
  return page;

  function inspectCommercial(main: HTMLElement, cards: HTMLElement[]): CommercialDiagnostic {
    const euroAmount = String.raw`(?:\d[\d.,]*\s*(?:€|EUR)|(?:€|EUR)\s*\d[\d.,]*)`;
    const pricedLabel = (label: "lordo" | "netto") => new RegExp(
      String.raw`${euroAmount}\s*\b${label}\b|\b${label}\b\s*:?\s*${euroAmount}`,
      "iu",
    );
    const markers: [CommercialMarker, RegExp][] = [
      ["lordo", pricedLabel("lordo")],
      ["netto", pricedLabel("netto")],
      ["vat", /\bIVA\s+(?:e trasporto|inclusa|compresa|esclusa)\b|\+\s*IVA\b/iu],
      ["salesUnit", /\b(?:UP\s*:|Unit[aà]\s+di\s+vendita\b)/iu],
      ["availability", /\b(?:fornibile da subito|in arrivo a magazzino|da richiedere|non più fornibile|non disponibile|esaurit[oa])\b/iu],
    ];
    const labels = (texts: string[]) => markers
      .filter(([, pattern]) => texts.some(value => pattern.test(clean(value))))
      .map(([marker]) => marker);

    const shadowTexts: string[] = [];
    const roots: ParentNode[] = [main];
    let visibleIframe = false;
    for (const root of roots) {
      visibleIframe ||= Boolean(firstVisible(root, "iframe"));
      for (const element of root.querySelectorAll("*")) {
        const shadow = element.shadowRoot;
        if (!shadow) continue;
        roots.push(shadow);
        for (const child of shadow.children) {
          if (child instanceof HTMLElement && visible(child)) shadowTexts.push(child.innerText);
        }
      }
    }
    // Keep only fixed markers. The page text stays inside the read-only script.
    return {
      tabHidden: document.hidden,
      pageLabels: labels([bodyText]),
      cardLabels: labels(cards.map(card => card.innerText)),
      openShadowLabels: labels(shadowTexts),
      visibleIframe,
    };
  }

  function readCard(card: HTMLElement, codeElement: HTMLElement, supplierCode: string): GranitProductSnapshot | undefined {
    const productLinks = Array.from(card.querySelectorAll<HTMLAnchorElement>("a[href]")).filter(anchor => {
      const url = URL.parse(anchor.href);
      return url?.origin === options.origin && !url.username && !url.password &&
        /\/(?:product|products|prodotto|prodotti|artikel|article|item)\/[^/]+/i.test(url.pathname) && visible(anchor);
    });
    const beforeCode = (element: HTMLElement) => !element.contains(codeElement) &&
      Boolean(element.compareDocumentPosition(codeElement) & Node.DOCUMENT_POSITION_FOLLOWING);
    const titleText = (element: HTMLElement) => {
      const label = clean(element.innerText);
      const ancillaryText = /^(?:Codice:|Rif\.\s*orig\.|Mostra più dettagli|Pacchetto\s+\(conf\.|Questo articolo fa parte della promozione\b)/i;
      return label && label.length <= 400 && !ancillaryText.test(label) ? label : undefined;
    };
    const nameLink = productLinks.find(link => beforeCode(link) && titleText(link));
    const named = Array.from(card.querySelectorAll<HTMLElement>('h2, h3, h4, [itemprop="name"]'))
      .find(element => beforeCode(element) && visible(element) && titleText(element));
    let title = nameLink && titleText(nameLink) || named && titleText(named);
    for (let field = codeElement; !title && field !== card && field.parentElement; field = field.parentElement) {
      let sibling = field.previousElementSibling;
      while (sibling instanceof HTMLElement) {
        if (visible(sibling)) title = titleText(sibling);
        if (title) break;
        sibling = sibling.previousElementSibling;
      }
    }
    if (!title) return undefined;

    const labels = [
      ...card.innerText.split(/\r?\n/),
      ...Array.from(card.querySelectorAll<HTMLElement>("div, span, p, dt, dd, td, strong, small, b"))
        .filter(element => (element.textContent?.length ?? 0) <= 640 && visible(element))
        .map(element => element.innerText),
    ].map(clean).filter(label => label.length > 0 && label.length <= 640);
    const references = labels.findLast(label => /^Rif\.\s*orig\.\s*:\s*[\p{L}\p{N}./_+,; -]{1,512}$/iu.test(label))
      ?.replace(/^Rif\.\s*orig\.\s*:\s*/i, "");
    const grossPrices = new Set<string>();
    const netPrices = new Set<string>();
    for (const label of labels) {
      const text = label.replace(/\b(Lordo|Netto)(?=\d)/gi, "$1 ");
      for (const match of text.matchAll(/(?:^|\s)(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?\s*(?:€|EUR))\s*(Lordo|Netto)\b/gi)) {
        const [, amount, kind] = match;
        if (!amount || !kind) continue;
        const prices = kind.toLowerCase() === "lordo" ? grossPrices : netPrices;
        prices.add(amount.replace(/\s*(€|EUR)$/i, " $1"));
      }
    }
    const listPriceLabel = grossPrices.size === 1 ? grossPrices.values().next().value : undefined;
    const customerPriceLabel = netPrices.size === 1 ? netPrices.values().next().value : undefined;
    const vatLabel = labels.map(label => label.match(/\bIVA e trasporto esclusi\b|\+\s*IVA|\bIVA\s+(?:inclusa|compresa|esclusa)\b/i)?.[0])
      .find(Boolean);
    const saleUnits = labels.map(label => label.match(/\b(?:UP:\s*(?:Pz|Conf)\.\s*,?\s*)?Unità di vendita\s*:\s*\d+(?!\d|[.,]\d)/i)?.[0]);
    const packLabel = saleUnits.find(label => label && /^UP:/i.test(label)) ?? saleUnits.find(Boolean);
    const stockLabels = labels.filter(label =>
      /^(?:fornibile da subito(?:\s*-\s*a magazzino)?|in arrivo a magazzino(?:\s+indicativamente il\s+\d{2}\.\d{2}\.\d{2,4})?|da richiedere|non più fornibile|temporaneamente non disponibile|non disponibile|disponibile|esaurit[oa])$/i.test(label),
    );
    const availabilityText = stockLabels.find(label =>
      stockLabels.every(other => label === other || label.startsWith(other + " ")),
    );
    const productLink = nameLink ?? productLinks[0];
    if (!references && !listPriceLabel && !customerPriceLabel && !availabilityText && !productLink) return undefined;
    let image = firstVisible<HTMLImageElement>(card, 'img[itemprop="image"], img[class*="product" i]') ??
      (productLink && firstVisible<HTMLImageElement>(productLink, "img"));
    if (!image && productLink) {
      // The title and photo can link to the same product from different parts of its card.
      for (const link of productLinks) {
        if (link === productLink || link.pathname !== productLink.pathname) continue;
        image = firstVisible<HTMLImageElement>(link, "img");
        if (image) break;
      }
    }
    const imageUrl = image?.currentSrc || image?.src;
    return {
      title,
      supplierCode,
      ...(references && { references }),
      ...(listPriceLabel && { listPriceLabel }),
      ...(customerPriceLabel && { customerPriceLabel }),
      ...(vatLabel && { vatLabel }),
      ...(packLabel && { packLabel }),
      ...(availabilityText && { availabilityText }),
      ...(productLink && { productUrl: productLink.href }),
      ...(imageUrl && { imageUrl }),
    };
  }
}
