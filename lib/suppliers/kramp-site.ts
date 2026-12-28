export const KRAMP_BASE_URL = "https://www.kramp.com";
export const KRAMP_SHOP_PATH = "/shop-it/it";
export const KRAMP_SHOP_URL = `${KRAMP_BASE_URL}${KRAMP_SHOP_PATH}`;
export const KRAMP_HOST_MATCH = `${KRAMP_BASE_URL}/*`;
export const KRAMP_SEARCH_PATH = `${KRAMP_SHOP_PATH}/search/`;
export const KRAMP_MAX_PRODUCTS = 50;

export function krampSearchUrl(query: string): string {
  return `${KRAMP_BASE_URL}${KRAMP_SEARCH_PATH}${encodeURIComponent(query)}`;
}

function parseUrl(value: unknown, origin: string): URL | undefined {
  if (typeof value !== "string" || value.length > 1024) return undefined;
  try {
    const url = new URL(value, KRAMP_BASE_URL);
    if (url.origin === origin && !url.username && !url.password) return url;
  } catch {
    return undefined;
  }
}

export function krampProductUrl(value: unknown): string | undefined {
  const url = parseUrl(value, KRAMP_BASE_URL);
  if (!url || !/^\/shop-it\/it\/p\/[^/]+\/?$/.test(url.pathname) ||
      /%(?:2f|5c|25|0[0-9a-f])/i.test(url.pathname)) return undefined;
  url.pathname = url.pathname.replace(/\/$/, "");
  url.search = "";
  url.hash = "";
  return url.href;
}

export function krampImageUrl(value: unknown): string | undefined {
  const url = parseUrl(value, "https://images.kramp.com");
  if (!url || url.pathname === "/") return undefined;
  url.search = "";
  url.hash = "";
  return url.href;
}
