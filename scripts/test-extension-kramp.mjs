import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { observeSupplierTabs } from "./fixture-supplier-tabs.mjs";
import { CHROME_EXTENSION_ID } from "../lib/extension/config.ts";
import { validateKrampLookupReply } from "../lib/extension/kramp-protocol.ts";
import { krampSearchResponse } from "../lib/extension/kramp-result.ts";
import { KRAMP_BASE_URL, KRAMP_SHOP_PATH, krampSearchUrl } from "../lib/suppliers/kramp-site.ts";

const pilot = resolve("extension/.output/chrome-mv3-pilot");
const app = "http://127.0.0.1:3000";
const now = "2026-12-28T15:00:00.000Z";
const airCode = "698369";
const beltCode = "35061504";
const slashCode = "182004340/1";
const emptyCode = "035061504/10";
const image = "https://images.kramp.com/fixture.jpg";
const air = {
  id: "filter", sku: airCode, title: "Filtro aria", original: airCode, gross: "6,34 €", net: "3,45 €", pack: "1 pz.",
};
const pack = {
  id: "pack", sku: "4216WM", title: "Filtro aria confezione da 6", original: `4216 ${airCode}`, gross: "23,00 €", net: "18,10 €", pack: "6 pezzi",
};
const other = {
  id: "filter-alt", sku: "4102WM", title: "Cartuccia aria", original: "698369LC", gross: "8,00 €", net: "5,25 €", pack: "1 pz.",
};
const belt = {
  id: "belt", sku: "135061504/0", title: "Cinghia", original: "135061504/0; 35061504/0LC", gross: "44,38 €", net: "35,50 €", pack: "1 pz.",
};
const beltAlt = {
  id: "belt-alt", sku: "35061504/1", title: "Cinghia dentata", original: "135061508/0", alternative: "035061504; 35061504LC",
  gross: "40,00 €", net: "30,00 €", pack: "2 pz.",
};
const products = new Map([air, pack, other, belt, beltAlt].map(product => [product.id, product]));
const pathFor = product => `${KRAMP_SHOP_PATH}/p/${product.id}`;
const promo = '<span style="text-decoration:line-through">4,12 €</span><strong>3,45 €</strong><div>Risparmia <b>16 %</b></div>';

function pageState(signedIn) {
  return `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { isLoggedIn: signedIn, account: "fixture-account-marker" } },
  })}</script>`;
}

function html(route, body, status = 200) {
  return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><meta charset="utf-8">${body}`, status });
}

function appFixture(automatic, partNumber) {
  return `<button>Cerca Kramp fixture</button><script>
    function search() {
      window.requestId = crypto.randomUUID();
      window.reply = null;
      chrome.runtime.sendMessage(${JSON.stringify(CHROME_EXTENSION_ID)}, {
        type: "LOOKUP_KRAMP", partNumber: ${JSON.stringify(partNumber)}, protocolVersion: 1, requestId: window.requestId
      }, reply => { window.reply = reply ?? { error: chrome.runtime.lastError?.message }; });
    }
    document.querySelector("button").onclick = search;
    ${automatic ? "search();" : ""}
  </script>`;
}

function card(product, reveal = false, mark = product.id) {
  return `<article data-testid="products-item" data-product="${mark}">
    <a href="${pathFor(product)}?opaque=fixture#photo">
      <div data-testid="item-tile-title">${product.sku}</div><div data-testid="item-tile-description">${product.title}</div>
    </a>
    <div data-testid="item-image"><img width="20" height="20" src="${image}?opaque=fixture"></div>
    <div data-testid="gross-price">${product.gross} <span>Lordo</span></div>
    <div data-testid="show-net-price">${reveal
      ? '<button data-testid="show-net-price-show-lazy-reveal" data-read="net" type="button">Mostra prezzo netto</button>'
      : `<span>${product.net} Netto</span>`}</div>
    <div data-testid="show-stock">${reveal
      ? '<button data-testid="show-stock-show-lazy-reveal" data-read="stock" type="button">Verifica disponibilità</button>'
      : '<span data-testid="product-availability">Disponibile a magazzino</span>'}</div>
    <form action="/fixture/cart" method="post"><label>Quantità <input value="6"></label><button>Aggiungi al carrello</button></form>
  </article>`;
}

const reveals = `<script>
  document.addEventListener("click", async event => {
    const button = event.target.closest("button[data-read]");
    if (!button) return;
    const field = button.dataset.read;
    const container = button.parentElement;
    const product = button.closest("article").dataset.product;
    const response = await fetch("/fixture/reveal/" + product + "/" + field);
    if (response.status === 403) {
      document.body.insertAdjacentHTML("beforeend", '<div id="challenge-stage">Security check</div>');
      return;
    }
    const value = await response.text();
    setTimeout(() => { container.innerHTML = value; }, 350);
  });
</script>`;

function searchFixture(mode, partNumber) {
  const isBeltSearch = partNumber === beltCode;
  const firstGrid = isBeltSearch ? [belt, beltAlt] : [air, pack, other];
  const usesReveals = ["dynamic", "list-only", "restricted-reveal", "promo-listing", "promo-detail"].includes(mode);
  const partial = mode === "partial-grid";
  const actualProducts = ["list-only", "restricted-reveal", "partial-grid", "promo-listing", "promo-detail", "restricted-detail"].includes(mode) ? [air] : firstGrid;
  const heading = `${partial ? 2 : actualProducts.length} risultati di ricerca per ${partNumber}`;
  const recommendations = `<aside aria-label="Prodotti suggeriti">${card(other, true, "suggested")}</aside>`;
  if (mode === "empty" || mode === "stale-suffix") {
    const displayed = mode === "stale-suffix" ? `${partNumber}0` : partNumber;
    return pageState(true) + `<main><p>Purtroppo! Non abbiamo trovato risultati per la ricerca “${displayed}”.</p>${recommendations}</main>`;
  }

  const contents = actualProducts.map(item => card(mode === "restricted-detail" ? { ...item, net: "" } : item, usesReveals)).join("");
  const stale = mode === "dynamic" ? [belt, beltAlt, other].map(item => card(item, true, `stale-${item.id}`)).join("") : "";
  return pageState(mode !== "expired-results") + `<main>
    <h1>${stale ? `3 risultati di ricerca per ${beltCode}` : heading}</h1>
    <div data-testid="products-overview products-grid">${stale || contents}</div>
    ${recommendations}
  </main>${reveals}${stale ? `<script>
    setTimeout(() => { document.querySelector("h1").textContent = ${JSON.stringify(heading)}; }, 600);
    setTimeout(() => {
      document.querySelector('[data-testid="products-overview products-grid"]').innerHTML = ${JSON.stringify(contents)};
    }, 1900);
  </script>` : ""}`;
}

function productFixture(product, mode) {
  if (mode === "expired-detail" && product === beltAlt) return pageState(false) + '<main><input type="password"></main>';
  const rows = [
    ["Codice articolo", product.sku], ["Marchio", "Fixture"], ["Codice originale", product.original],
    ["Unità", "Ciascuno"], ["Quantità per confezione", product.pack],
  ];
  if (product.alternative) rows.push(["Codici alternativi", product.alternative]);
  const details = rows.map(([name, value]) => `<div data-testid="attribute-row"><div>${name}</div><div>${value}</div></div>`).join("");
  const panel = mode.startsWith("promo-") || mode === "restricted-detail" ? `<article data-product="detail">
    <div data-testid="show-net-price"><button type="button" data-read="net">Netto</button></div>
    <form action="/fixture/cart" method="post"><button>Carrello</button></form>
  </article>` : "";
  return pageState(true) + `<main><h1>${product.sku}</h1><section id="details"></section>
    ${panel}<aside>${card(other, false, "suggested")}</aside></main>${reveals}<script>
    setTimeout(() => { document.getElementById("details").innerHTML = ${JSON.stringify(details)}; }, 300);
  </script>`;
}

async function browserFixture(extensionPath, testCases) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: [
      `--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`,
      "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  let mode;
  let partNumber;
  const tabs = observeSupplierTabs(context, KRAMP_BASE_URL);
  const visits = [];
  const reads = [];
  const unexpected = [];
  try {
    // Supplier and login pages are synthetic. Public DNS stays disabled.
    await context.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === app && url.pathname === "/fixture") return html(route, appFixture(mode === "no-gesture", partNumber));
      if (url.origin === "https://images.kramp.com" && url.pathname === "/fixture.jpg") {
        return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' });
      }
      if (url.origin === "https://login.kramp.com" && mode === "login-redirect" && url.pathname === "/") {
        return html(route, "<main>Login fixture</main>");
      }
      if (url.origin !== KRAMP_BASE_URL) return route.abort();
      if (request.method() !== "GET") {
        unexpected.push(`${request.method()} ${url.pathname}`);
        return route.abort();
      }
      if (url.pathname.startsWith("/fixture/reveal/")) {
        const [, , , id, field] = url.pathname.split("/");
        reads.push(`${id}/${field}`);
        const item = id === "detail" ? air : products.get(id);
        if (!item || (field !== "net" && field !== "stock")) return route.abort();
        if (mode === "restricted-reveal" || mode === "restricted-detail") return route.fulfill({ status: 403 });
        const body = field === "stock" ? '<span data-testid="product-availability">Disponibile a magazzino</span>'
          : mode === "promo-listing" || id === "detail" ? promo
          : mode === "promo-detail" ? "<span>4,12 € 3,45 €</span>"
          : mode === "list-only" ? `<span style="text-decoration: line-through">${item.gross}</span>` : `<span>${item.net} Netto</span>`;
        return route.fulfill({ body });
      }
      if (!request.isNavigationRequest()) return route.abort();
      visits.push(url.href);
      if (url.pathname === KRAMP_SHOP_PATH) {
        if (mode === "restricted-http") return html(route, "<main>Non disponibile</main>", 429);
        if (mode === "login-redirect") return html(route, '<script>location.replace("https://login.kramp.com/")</script>');
        if (mode === "takeover" || mode === "unverified") return html(route, "<main>Ingresso al catalogo</main>");
        return html(route, pageState(true) + "<main>Catalogo fixture</main>");
      }
      if (url.href === krampSearchUrl(partNumber)) return html(route, searchFixture(mode, partNumber));
      const item = [...products.values()].find(product => pathFor(product) === url.pathname);
      if (item && !url.search) return html(route, productFixture(item, mode));
      return route.abort();
    });

    const appTab = await context.newPage();
    for (const spec of testCases) {
      const { name, query = airCode, status, appStatus = status, paths, actions = [] } = spec;
      mode = name;
      partNumber = query;
      tabs.reset();
      const before = new Map(context.pages().map(page => [page, page.url()]));
      const start = visits.length;
      const readStart = reads.length;
      await appTab.goto(`${app}/fixture`);
      await appTab.bringToFront();
      const released = name === "takeover" || name === "login-redirect";
      const takeover = name === "takeover" ? context.waitForEvent("page") : undefined;
      if (name !== "no-gesture") await appTab.getByRole("button", { name: "Cerca Kramp fixture" }).click();
      if (takeover) {
        const workingTab = await takeover;
        await workingTab.waitForURL(KRAMP_BASE_URL + KRAMP_SHOP_PATH, { waitUntil: "commit" });
        await workingTab.bringToFront();
      }

      const { reply, requestId } = await (await appTab.waitForFunction(() => window.reply && {
        reply: window.reply, requestId: window.requestId,
      }, undefined, { timeout: 35_000 })).jsonValue();
      const urls = visits.slice(start);
      const outcome = validateKrampLookupReply(reply, requestId);
      assert.equal(outcome?.status, status, JSON.stringify({ reply, urls, reads: reads.slice(readStart) }));
      assert.deepEqual(urls, paths, name);
      assert.deepEqual(reads.slice(readStart), actions, name);
      assert.deepEqual(unexpected, [], "no cart or other write action was triggered");
      assert.ok(!JSON.stringify(reply).includes("fixture-account-marker"));

      tabs.verify(urls.length);
      for (const [existing, oldUrl] of before) {
        assert.equal(existing.isClosed(), false, "pre-existing tabs stay open");
        if (existing !== appTab) assert.equal(existing.url(), oldUrl);
      }
      const workingTabs = context.pages().filter(page => !before.has(page));
      if (released) {
        assert.equal(workingTabs.length, 1, "the released tab stays available to the operator");
        await workingTabs[0].close();
      } else {
        await Promise.all(workingTabs.map(tab => tab.isClosed() ? undefined : tab.waitForEvent("close", { timeout: 2000 })));
        assert.ok(context.pages().every(page => before.has(page)), "a still-owned tab closes at completion");
      }

      const [mapped] = krampSearchResponse(partNumber, outcome, now, now).results;
      assert.equal(mapped.status, appStatus);
      if (spec.check) spec.check(mapped, outcome);
      else assert.deepEqual(mapped.offers, []);
      console.log(`${name}: ${status}${appStatus === status ? "" : ` (${appStatus})`}`);
    }
  } finally {
    await context.close();
  }
}

await browserFixture(pilot, [{ name: "no-gesture", status: "permission_denied", appStatus: "configuration_error", paths: [] }]);

const granted = await mkdtemp(join(tmpdir(), "ricambi-kramp-chrome-"));
try {
  await cp(pilot, granted, { recursive: true });
  const manifestPath = join(granted, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  // The actual pilot remains unchanged. This copy grants only scripting and the storefront host.
  manifest.permissions.push("scripting");
  manifest.host_permissions = [`${KRAMP_BASE_URL}/*`];
  manifest.optional_permissions = manifest.optional_permissions.filter(permission => permission !== "scripting");
  manifest.optional_host_permissions = manifest.optional_host_permissions.filter(host => host !== `${KRAMP_BASE_URL}/*`);
  await writeFile(manifestPath, JSON.stringify(manifest));

  const home = KRAMP_BASE_URL + KRAMP_SHOP_PATH;
  const airResults = krampSearchUrl(airCode);
  const beltResults = krampSearchUrl(beltCode);
  const airDetails = [air, pack, other].map(item => KRAMP_BASE_URL + pathFor(item));
  const beltDetails = [belt, beltAlt].map(item => KRAMP_BASE_URL + pathFor(item));
  const checkAir = ({ offers }) => {
    assert.deepEqual(offers.map(offer => offer.supplierArticleCode), [air.sku, pack.sku, other.sku]);
    assert.deepEqual(offers.map(offer => offer.customerPrice?.minorUnits), [345, 1810, 525]);
    assert.deepEqual(offers.map(offer => offer.listPrice?.minorUnits), [634, 2300, 800]);
    assert.deepEqual(offers.map(offer => offer.matchKind), ["exact_reference", "supplier_declared_compatibility", "uncertain"]);
    assert.deepEqual(offers.map(offer => offer.packQuantity), [1, 6, 1]);
    assert.ok(offers.every(offer => offer.vatTreatment === "unknown" && offer.priceBasis === "unknown" &&
      offer.availabilityText === "Disponibile a magazzino" && offer.imageUrl === image && offer.productBrand === "Fixture"));
  };

  await browserFixture(granted, [
    ...["promo-listing", "promo-detail"].map(name => ({
      name, status: "collected", appStatus: "success", paths: [home, airResults, airDetails[0]],
      actions: ["filter/net", "filter/stock", ...(name === "promo-detail" ? ["detail/net"] : [])],
      check: ({ offers }, outcome) => {
        assert.equal(offers.length, 1);
        assert.equal(offers[0].listPrice.minorUnits, 634);
        assert.equal(offers[0].customerPrice.minorUnits, 345);
        assert.equal(offers[0].promotion, true);
        assert.equal(offers[0].availabilityText, "Disponibile a magazzino");
        assert.ok(!JSON.stringify(outcome).includes("4,12"));
      },
    })),
    { name: "dynamic", status: "collected", appStatus: "success", paths: [home, airResults, ...airDetails],
      actions: [air, pack, other].flatMap(item => [`${item.id}/net`, `${item.id}/stock`]), check: checkAir },
    { name: "next-code", query: beltCode, status: "collected", appStatus: "success", paths: [home, beltResults, ...beltDetails], check: ({ offers }) => {
      assert.deepEqual(offers.map(offer => offer.supplierArticleCode), [belt.sku, beltAlt.sku]);
      assert.deepEqual(offers.map(offer => offer.matchKind), ["uncertain", "uncertain"]);
      assert.deepEqual(offers[1].manufacturerReferences, ["135061508/0", "035061504", "35061504LC"]);
    } },
    { name: "repeat-code", status: "collected", appStatus: "success", paths: [home, airResults, ...airDetails], check: checkAir },
    { name: "list-only", status: "collected", appStatus: "partial", paths: [home, airResults, airDetails[0]], actions: ["filter/net", "filter/stock"], check: ({ offers }) => {
      assert.equal(offers.length, 1);
      assert.equal(offers[0].listPrice?.minorUnits, 634);
      assert.equal(offers[0].customerPrice, undefined);
    } },
    { name: "partial-grid", status: "collected", appStatus: "partial", paths: [home, airResults, airDetails[0]], check: ({ offers }, outcome) => {
      assert.equal(offers.length, 1);
      assert.equal(outcome.candidateCount, 2);
      assert.equal(outcome.incomplete, true);
    } },
    { name: "expired-results", status: "login_required", paths: [home, airResults] },
    { name: "expired-detail", query: beltCode, status: "login_required", paths: [home, beltResults, ...beltDetails] },
    { name: "login-redirect", status: "tab_released", appStatus: "navigation_error", paths: [home] },
    { name: "restricted-http", status: "access_restricted", appStatus: "access_blocked", paths: [home] },
    { name: "restricted-reveal", status: "access_restricted", appStatus: "access_blocked", paths: [home, airResults], actions: ["filter/net"] },
    { name: "restricted-detail", status: "access_restricted", appStatus: "access_blocked", paths: [home, airResults, airDetails[0]], actions: ["detail/net"] },
    { name: "empty", query: emptyCode, status: "no_matches", paths: [home, krampSearchUrl(emptyCode)] },
    { name: "stale-suffix", query: slashCode, status: "search_unrecognized", appStatus: "extraction_error", paths: [home, krampSearchUrl(slashCode)] },
    { name: "unverified", status: "access_unverified", paths: [home] },
    { name: "takeover", status: "tab_released", appStatus: "navigation_error", paths: [home] },
  ]);
} finally {
  await rm(granted, { recursive: true, force: true });
}
