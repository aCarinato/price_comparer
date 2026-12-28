export const GRANIT_BASE_URL = "https://www.granit-parts.it";
export const GRANIT_HOST_MATCH = `${GRANIT_BASE_URL}/*`;
export const GRANIT_HOME_PATH = "/e/home";
export const GRANIT_SEARCH_PATH = "/e/search";
export const GRANIT_MAX_PRODUCTS = 20;

export function granitSearchUrl(query: string): string {
  const url = new URL(GRANIT_SEARCH_PATH, GRANIT_BASE_URL);
  url.searchParams.set("q", query);
  return url.href;
}

export function granitStatusWithoutPrices(availability: string | undefined): boolean {
  return /^(?:da richiedere|non più fornibile)$/i.test(availability ?? "");
}

const SENSITIVE_PATH = /\/(?:account|accedi|login|logout|cart|carrello|checkout|order|ordine|profile|profilo|settings|impostazioni)(?:\/|$)/i;
const PRODUCT_SEGMENT = /\/(?:product|products|prodotto|prodotti|artikel|article|item)\/[^/]+/i;

export function isSafeGranitPathname(pathname: string): boolean {
  return pathname.startsWith("/") && pathname.length <= 1024 &&
    !SENSITIVE_PATH.test(pathname) && !/%(?:2f|5c|25|0[0-9a-f])/i.test(pathname);
}

export function granitProductUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 1024) return undefined;
  try {
    const url = new URL(value);
    if (url.origin !== GRANIT_BASE_URL || url.protocol !== "https:" || url.username || url.password ||
        !isSafeGranitPathname(url.pathname) || !PRODUCT_SEGMENT.test(url.pathname)) {
      return undefined;
    }
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return undefined;
  }
}

export function granitImageUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 1024) return undefined;
  try {
    const url = new URL(value);
    if (url.origin !== GRANIT_BASE_URL || url.protocol !== "https:" || url.username || url.password ||
        !isSafeGranitPathname(url.pathname) || !/\.(?:avif|gif|jpe?g|png|webp)$/i.test(url.pathname)) {
      return undefined;
    }
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return undefined;
  }
}
