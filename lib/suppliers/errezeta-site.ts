export const ERREZETA_BASE_URL = "https://errezetagarden.com";
export const ERREZETA_HOST_MATCH = `${ERREZETA_BASE_URL}/*`;
export const ERREZETA_SEARCH_PATH = "/ricerca";
export const ERREZETA_LOGIN_PATH = "/login";
export const ERREZETA_MAX_PRODUCTS = 50;
export const ERREZETA_MAX_PAGES = 10;

const SENSITIVE_PATH = /\/(?:account|login|logout|autenticazione|authentication|cart|carrello|checkout|ordine|ordini|ordine-rapido|order|profilo)(?:[/.]|$)/i;

function parseSiteUrl(value: unknown, base?: string): URL | undefined {
  if (typeof value !== "string" || value.length > 1024) return undefined;
  try {
    const url = new URL(value, base);
    if (url.origin !== ERREZETA_BASE_URL || url.username || url.password ||
        /%(?:2f|5c|25|0[0-9a-f])|\/\//i.test(url.pathname)) return undefined;
    return url;
  } catch {
    return undefined;
  }
}

export function errezetaSearchUrl(query: string, page = 1): string {
  const url = new URL(ERREZETA_SEARCH_PATH, ERREZETA_BASE_URL);
  url.searchParams.set("controller", "search");
  url.searchParams.set("s", query);
  if (page > 1) url.searchParams.set("page", String(page));
  return url.href;
}

export function errezetaSearchPageNumber(value: unknown, query: string): number | undefined {
  const url = parseSiteUrl(value);
  if (!url || url.pathname.replace(/\/$/, "") !== ERREZETA_SEARCH_PATH || url.hash) return undefined;
  const params = url.searchParams;
  const reference = params.getAll("s");
  const controller = params.getAll("controller");
  const pages = params.getAll("page");
  if ([...params.keys()].some(key => key !== "s" && key !== "controller" && key !== "page") ||
      reference.length !== 1 || reference[0] !== query || controller.length > 1 ||
      (controller.length === 1 && controller[0] !== "search") || pages.length > 1) return undefined;
  const page = pages[0] ?? "1";
  return /^[1-9]\d?$/.test(page) && Number(page) <= ERREZETA_MAX_PAGES ? Number(page) : undefined;
}

export function errezetaProductUrl(value: unknown): string | undefined {
  const url = parseSiteUrl(value);
  if (!url || !url.pathname.endsWith(".html") || SENSITIVE_PATH.test(url.pathname) || url.hash.startsWith("#/")) return undefined;
  const attributes = url.searchParams.getAll("id_product_attribute");
  const [attribute] = attributes;
  if (attributes.length > 1 || (attribute !== undefined && !/^\d{1,12}$/.test(attribute))) return undefined;
  url.search = "";
  url.hash = "";
  if (attribute !== undefined) url.searchParams.set("id_product_attribute", attribute);
  return url.href;
}

export function errezetaImageUrl(value: unknown): string | undefined {
  const url = parseSiteUrl(value, ERREZETA_BASE_URL);
  if (!url || SENSITIVE_PATH.test(url.pathname) || !/\.(?:avif|gif|jpe?g|png|webp)$/i.test(url.pathname) ||
      /\/img\/(?:m\/|logo|p\/(?:[a-z]{2}-)?default-)/i.test(url.pathname)) return undefined;
  url.search = "";
  url.hash = "";
  return url.href;
}
