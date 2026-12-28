export const TECNO_GARDEN_BASE_URL = "https://www.tecnogarden.com";
export const TECNO_GARDEN_CATALOGUE_PATH = "/catalogo-articoli";
export const TECNO_GARDEN_FILTER_PATH = "/Async/Filter/ExecuteFilter";
export const TECNO_GARDEN_PRODUCT_PATH = "/catalogo-articoli/prodotti/";
export const TECNO_GARDEN_IMAGE_PATH = "/ProductsResources/";
export const TECNO_GARDEN_MAX_PRODUCTS = 30;
export const TECNO_GARDEN_SEARCH_SELECTOR = [
  'input[placeholder="Cerca prodotto"]',
  'input[placeholder*="Clicca qui per cercare un articolo" i]',
].join(", ");
export const TECNO_GARDEN_GRID_SELECTOR =
  `.ecCatalogComp-cells .ecCatalogComp-cell a[href*="${TECNO_GARDEN_PRODUCT_PATH}"]`;

function catalogueResourceUrl(value: unknown, pathPrefix: string): string | undefined {
  if (typeof value !== "string" || value.length > 1024) return undefined;
  try {
    const url = new URL(value);
    if (url.origin !== TECNO_GARDEN_BASE_URL || url.protocol !== "https:" ||
        url.username || url.password || !url.pathname.startsWith(pathPrefix) ||
        url.pathname === pathPrefix || /%(?:2f|5c|25|0[0-9a-f])/i.test(url.pathname)) {
      return undefined;
    }
    // Product and image paths are sufficient. URL parameters may include session data.
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return undefined;
  }
}

export function tecnoGardenProductUrl(value: unknown): string | undefined {
  return catalogueResourceUrl(value, TECNO_GARDEN_PRODUCT_PATH);
}

export function tecnoGardenImageUrl(value: unknown): string | undefined {
  return catalogueResourceUrl(value, TECNO_GARDEN_IMAGE_PATH);
}
