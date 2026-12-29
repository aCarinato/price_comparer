import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { chromium } from "playwright";
import { KRAMP_SHOP_URL, krampSearchUrl } from "../lib/suppliers/kramp-site.ts";

const directory = await mkdtemp(join(await realpath(tmpdir()), "kramp-playwright-"));
const authDirectory = join(directory, ".auth");
const authPath = join(authDirectory, "kramp.json");
const initialDirectory = process.cwd();
const signedIn = '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"isLoggedIn":true}}}</script>';
const promo = '<del>4,12 €</del><strong>3,45 €</strong><div>Risparmia 16 %</div>';
const reveal = `<button data-testid="show-net-price-show-lazy-reveal" type="button" onclick="
  const panel = this.parentElement;
  panel.textContent = 'Caricamento';
  setTimeout(() => panel.innerHTML = '${promo}', 450);
">Netto</button>`;
const scenarios = [
  ...["listing", "detail"].map(source => ({
    query: "698369", sku: "698369", reference: "698369", pack: 1, match: "exact_reference", promo: source,
  })),
  { query: "698369", sku: "698369", reference: "698369", pack: 1, match: "exact_reference" },
  { query: "35061504", sku: "1350615040LC", reference: "35061504/0", pack: 6, match: "uncertain", missingNet: true },
  { query: "182004340/10", sku: "1820043401", reference: "182004340/1", pack: 1, match: "uncertain", stale: "182004340/1" },
  { query: "182004340/1", noMatches: true, stale: "182004340/10" },
  { query: "698369", restriction: 429 },
];

function searchPage(scenario, productUrl) {
  const { query, sku, stale, noMatches, missingNet } = scenario;
  const separator = missingNet ? "<br>" : " ";
  const heading = noMatches
    ? `Purtroppo! Non abbiamo trovato risultati per la ricerca "${query}".`
    : `1 risultato di ricerca per${separator}<strong>“${query}”</strong>`;
  const staleCard = noMatches
    ? '<article data-testid="products-item"><a href="/shop-it/it/p/stale">Ricambio precedente</a></article>'
    : "";
  const card = `<article data-testid="products-item">
    <a href="${productUrl}"><span data-testid="item-tile-title">${sku}</span></a>
    <span data-testid="item-tile-description">Ricambio fixture</span>
    <span data-testid="gross-price">${scenario.promo ? "6,34" : "21,50"} € Lordo</span>
    <div data-testid="show-net-price">${scenario.promo === "listing" ? reveal
      : scenario.promo === "detail" ? "<s>4,12 €</s>" : missingNet ? "<del>21,50 €</del>" : "16,40 € Netto"}</div>
    <span data-testid="show-stock"><span data-testid="product-availability">Disponibile</span></span>
  </article>`;
  return `<main>
    <h1>${stale ? `1 risultato di ricerca per ${stale}` : heading}</h1>
    <div data-testid="products-overview products-grid">${staleCard}</div>
    <script>
      setTimeout(() => { document.querySelector("h1").innerHTML = ${JSON.stringify(heading)}; }, 250);
      setTimeout(() => { document.querySelector('[data-testid="products-overview products-grid"]').innerHTML = ${JSON.stringify(noMatches ? "" : card)}; }, 500);
    </script>
  </main>`;
}

function productPage({ sku, reference, pack, promo }) {
  const attributes = [
    ["Codice articolo", sku], ["Codice originale", reference],
    ["Unità", "Ciascuno"], ["Quantità per confezione", `${pack} pz.`],
  ];
  const rows = attributes.map(([label, value]) => `<div data-testid="attribute-row"><div>${label}</div><div>${value}</div></div>`).join("");
  return `<main>${rows}
    ${promo === "detail" ? `<div data-testid="show-net-price">${reveal}</div>` : ""}
    <aside><div data-testid="products-item"><div data-testid="show-net-price">0,01 €</div></div></aside>
  </main>`;
}

try {
  await mkdir(authDirectory);
  await writeFile(authPath, '{"cookies":[],"origins":[]}');
  process.chdir(directory);
  const { krampAdapter, KRAMP_AUTH_STATE_PATH } = await import("../lib/suppliers/kramp.ts");
  assert.equal(KRAMP_AUTH_STATE_PATH, authPath);
  assert.equal(chromium, createRequire(import.meta.url)("playwright").chromium);

  for (const scenario of scenarios) {
    const searchUrl = krampSearchUrl(scenario.query);
    const productUrl = `${KRAMP_SHOP_URL}/p/fixture--${scenario.sku}`;
    const requests = [];
    const unexpected = [];
    const launch = chromium.launch.bind(chromium);
    const launchMock = mock.method(chromium, "launch", async (options) => {
      const browser = await launch({
        ...options,
        args: ["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"],
      });
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (settings) => {
        assert.equal(settings.storageState, authPath);
        const context = await newContext({ ...settings, serviceWorkers: "block" });
        await context.route("**/*", (route) => {
          const request = route.request();
          const url = request.url();
          requests.push(url);
          if (request.method() !== "GET") {
            unexpected.push(`${request.method()} ${url}`);
            return route.abort();
          }
          const html = (body, status = 200) => route.fulfill({
            status, contentType: "text/html; charset=utf-8", body: `<!doctype html>${signedIn}${body}`,
          });
          if (url === KRAMP_SHOP_URL) return html("<main>Portale Kramp fixture</main>");
          if (url === searchUrl) return scenario.restriction
            ? html("<main>Access denied</main>", scenario.restriction)
            : html(searchPage(scenario, productUrl));
          if (url === productUrl && scenario.sku) return html(productPage(scenario));
          unexpected.push(url);
          return route.abort();
        });
        return context;
      };
      return browser;
    });

    try {
      const result = await krampAdapter.lookup(scenario.query);
      const status = scenario.restriction ? "access_blocked" : scenario.noMatches ? "no_matches" : scenario.missingNet ? "partial" : "success";
      const label = `${scenario.query} ${status}${scenario.promo ? " promo " + scenario.promo : ""}`;
      assert.equal(result.status, status, `${label} (${result.diagnostics?.map(item => item.code).join(", ")})`);
      assert.equal(result.run.method, "deterministic");
      assert.deepEqual(unexpected, [], label);
      assert.deepEqual(requests, scenario.sku ? [KRAMP_SHOP_URL, searchUrl, productUrl] : [KRAMP_SHOP_URL, searchUrl], label);
      assert.equal(result.offers.length, scenario.sku ? 1 : 0, label);
      if (scenario.sku) {
        const [offer] = result.offers;
        assert.equal(offer.supplierArticleCode, scenario.sku);
        assert.deepEqual(offer.manufacturerReferences, [scenario.reference]);
        assert.equal(offer.matchKind, scenario.match);
        assert.equal(offer.listPrice?.minorUnits, scenario.promo ? 634 : 2150);
        assert.equal(offer.customerPrice?.minorUnits, scenario.promo ? 345 : scenario.missingNet ? undefined : 1640);
        assert.equal(offer.promotion, scenario.promo ? true : undefined);
        assert.equal(offer.packQuantity, scenario.pack);
        assert.equal(offer.rawLabels["Unità"], "Ciascuno");
        assert.equal(offer.availabilityText, "Disponibile");
        assert.equal(offer.priceBasis, "unknown");
      }
      console.log(`PASS Kramp Playwright ${label}`);
    } finally {
      launchMock.mock.restore();
    }
  }
} finally {
  process.chdir(initialDirectory);
  await rm(directory, { force: true, recursive: true });
}
