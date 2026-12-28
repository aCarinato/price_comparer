import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { CHROME_EXTENSION_ID } from "../lib/extension/config.ts";
import { validateErrezetaLookupReply } from "../lib/extension/errezeta-protocol.ts";
import { errezetaSearchResponse } from "../lib/extension/errezeta-result.ts";
import { errezetaSearchUrl } from "../lib/suppliers/errezeta-site.ts";

const pilot = resolve("extension/.output/chrome-mv3-pilot");
const app = "http://127.0.0.1:3000";
const supplier = "https://errezetagarden.com";
const reference = "35061504";
const emptyReference = "035061504/10";
const completedAt = "2026-12-28T15:00:00.000Z";
const productPath = "/cinghie/123-fixture.html";
const packPath = `${productPath}?id_product_attribute=6`;
const singlePath = `${productPath}?id_product_attribute=1`;
const packPhoto = "/1234-large_default/pack.jpg";
const singlePhoto = "/1235-large_default/single.jpg";
const manufacturerLogo = "/img/m/10.jpg";
const packCode = "GG135061504/0";
const singleCode = "GG135061504/1";
const account = '<header><div class="user-info"><a href="/?mylogout=">Esci</a></div></header>';
const accountLink = '<header><div class="user-info"><a class="account" href="/il-mio-account">Account fixture</a></div></header>';
const retail = '<div class="product-prices"><span class="current-price-value">120,00 €</span></div>';
const publicPage = `<header><a href="/login">Accedi</a></header><main>${retail}</main>`;

function appFixture(automatic, partNumber) {
  return `<!doctype html><meta charset="utf-8"><button>Cerca Errezeta fixture</button>
    <script>
      function search() {
        window.requestId = crypto.randomUUID();
        window.reply = null;
        chrome.runtime.sendMessage(${JSON.stringify(CHROME_EXTENSION_ID)}, {
          type: "LOOKUP_ERREZETA", partNumber: ${JSON.stringify(partNumber)}, protocolVersion: 1, requestId: window.requestId
        }, reply => { window.reply = reply ?? { error: chrome.runtime.lastError?.message }; });
      }
      document.querySelector("button").onclick = search;
      ${automatic ? "search();" : ""}
    </script>`;
}

function card(path, sku, photo = "", stock = "") {
  return `<article class="product-miniature">
    <h2 class="product-title"><a href="${path}">${sku}</a></h2>
    ${photo && `<a class="thumbnail" href="${path}"><img width="20" height="20" src="${photo}"></a>`}
    ${stock && `<div class="product-availability">${stock}</div>`}
  </article>`;
}

function searchFixture(mode, url, partNumber) {
  const secondPage = url.searchParams.get("page") === "2";
  const visibleReference = mode === "stale-results" ? "35061508" : partNumber;
  const packCard = card(`${packPath}&opaque=fixture#photos`, packCode, packPhoto, "DISPONIBILE");
  const singleCard = card(singlePath, singleCode, singlePhoto, "IN ARRIVO");
  const next = errezetaSearchUrl(partNumber, 2).replaceAll("&", "&amp;");
  const recommendations = `<section class="featured-products">${card("/cinghie/999-consigliato.html", "OTHER-999")}</section>`;
  let list = packCard;
  if (mode === "multiple-offers") list = secondPage ? singleCard + packCard : packCard;
  if (mode === "expired-on-detail" || mode === "variant-mismatch") list += singleCard;
  if (mode === "empty" || mode === "expired-on-results") {
    list = '<section class="no-products"><p>Non abbiamo trovato prodotti per questa ricerca.</p></section>';
  }
  if (mode === "restricted-results") {
    return account + '<main><div id="challenge-stage">Verifica di sicurezza</div></main>';
  }
  const header = mode === "expired-on-results" ? '<header><a href="/login">Accedi</a></header>' : accountLink;
  return `${header}<form><input type="search" name="s" value="${visibleReference}"></form>
    <main>
      <div id="js-product-list">${list}</div>
      ${mode === "multiple-offers" && !secondPage ? `<nav class="pagination"><a rel="next" href="${next}">Successivo</a></nav>` : ""}
      ${recommendations}
    </main>`;
}

function detailFixture(mode, packed) {
  const code = packed || mode === "variant-mismatch" ? packCode : singleCode;
  const description = packed ? "CINGHIA TRAPEZOIDALE CONF DA 6" : "CINGHIA TRAPEZOIDALE";
  const basePrice = packed ? "29,50 €" : "9,50 €";
  const customerPrice = packed ? "17,25 €" : "8,25 €";
  const delayPrice = packed && mode === "multiple-offers";
  return `<title>${description}</title>${account}<main>
    <div class="product-title-container"><h1>${code}</h1></div>
    <img class="js-qv-product-cover" width="40" height="40" src="${packed ? packPhoto : manufacturerLogo}">
    <div class="product-information">
      <div class="product-manufacturer"><img width="20" height="20" alt="FIXTURE - L1 (D01)" src="${manufacturerLogo}"></div>
      <div class="product-reference"><span>${packed ? reference + "; 0135061504/0" : reference + "/1"}</span></div>
    </div>
    <div class="product-prices">
      <span class="regular-price">${basePrice}</span>
      ${mode === "list-only" || delayPrice ? "" : `<span class="current-price-value">${customerPrice}</span>`}
      <p class="tax-shipping-delivery-label">Tasse escluse</p>
    </div>
    ${packed ? '<div id="product-availability">DISPONIBILE</div>' : ""}
    <section class="product-accessories"><article class="product-miniature">${retail}</article></section>
  </main>
    ${delayPrice ? `<script>setTimeout(() => {
      document.querySelector(".product-prices").insertAdjacentHTML("beforeend", '<span class="current-price-value">${customerPrice}</span>');
    }, 750);</script>` : ""}`;
}

function html(route, body, status = 200) {
  return route.fulfill({ contentType: "text/html; charset=utf-8", status, body: `<!doctype html><meta charset="utf-8">${body}` });
}

async function browserFixture(extensionPath, testCases) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  let scenario;
  let partNumber;
  const visits = [];
  try {
    // Every allowed request is fulfilled by a fixture. Public DNS is disabled in this profile.
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === app && url.pathname === "/fixture") return html(route, appFixture(scenario === "no-gesture", partNumber));
      if (url.origin !== supplier || request.method() !== "GET") return route.abort();
      if ([packPhoto, singlePhoto, manufacturerLogo].includes(url.pathname)) {
        return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' });
      }
      if (!request.isNavigationRequest()) return route.abort();
      visits.push({ url: url.href, page: request.frame().page() });
      if (url.pathname === "/") {
        if (scenario === "public-price") return html(route, publicPage);
        if (scenario === "unverified-access") return html(route, `<div hidden>${account}</div><main>${retail}</main>`);
        if (scenario === "restricted-http") return html(route, account + "<main>Non disponibile</main>", 403);
        return html(route, scenario === "takeover" ? "<main>Caricamento</main>" : account);
      }
      if (url.pathname === "/ricerca" && url.searchParams.get("s") === partNumber) {
        return html(route, searchFixture(scenario, url, partNumber));
      }
      if (url.pathname === productPath) {
        const packed = url.search === "?id_product_attribute=6";
        if (!packed && url.search !== "?id_product_attribute=1") return route.abort();
        if (!packed && scenario === "expired-on-detail") {
          return html(route, '<script>location.replace("/login?back=fixture")</script>');
        }
        return html(route, detailFixture(scenario, packed));
      }
      if (url.pathname === "/login") return html(route, publicPage + '<input type="password">');
      return route.abort();
    });

    const appTab = await context.newPage();
    for (const [mode, expectedStatus, expectedVisits, expectedResult = expectedStatus] of testCases) {
      scenario = mode;
      partNumber = mode === "empty" ? emptyReference : reference;
      const before = new Map(context.pages().map(page => [page, page.url()]));
      const visitStart = visits.length;
      await appTab.goto(`${app}/fixture`);
      await appTab.bringToFront();
      const newTab = mode === "takeover" ? context.waitForEvent("page") : undefined;
      if (mode !== "no-gesture") await appTab.getByRole("button", { name: "Cerca Errezeta fixture" }).click();
      if (newTab) {
        const workingTab = await newTab;
        await workingTab.waitForURL(`${supplier}/`);
        await workingTab.bringToFront();
      }
      const { reply, requestId } = await (await appTab.waitForFunction(() => window.reply && {
        reply: window.reply, requestId: window.requestId,
      }, undefined, { timeout: 35_000 })).jsonValue();
      const observed = visits.slice(visitStart);
      const urls = observed.map(visit => visit.url);
      const result = validateErrezetaLookupReply(reply, requestId);
      assert.equal(result?.status, expectedStatus, JSON.stringify({ reply, urls }));
      assert.deepEqual(urls, expectedVisits);
      const [first] = observed;
      if (first) {
        assert.ok(!before.has(first.page), "the worker opened its own supplier tab");
        assert.ok(observed.every(visit => visit.page === first.page), "all supplier navigations used one tab");
      }
      for (const [existing, originalUrl] of before) {
        assert.equal(existing.isClosed(), false, "pre-existing tabs stay open");
        if (existing !== appTab) assert.equal(existing.url(), originalUrl);
      }
      const workingTabs = context.pages().filter(page => !before.has(page));
      if (mode === "takeover") {
        assert.equal(workingTabs.length, 1, "Chrome keeps the tab taken over by the user");
        await workingTabs[0].close();
      } else {
        await Promise.all(workingTabs.map(tab => tab.isClosed() ? undefined : tab.waitForEvent("close", { timeout: 2000 })));
        assert.ok(context.pages().every(page => before.has(page)), "the supplier tab closed");
      }

      const [mapped] = errezetaSearchResponse(partNumber, result, completedAt, completedAt).results;
      assert.equal(mapped.status, expectedResult);
      assert.equal(mapped.run.method, "chrome_extension");
      if (mode === "multiple-offers") {
        assert.equal(result.candidateCount, 2);
        assert.equal(result.incomplete, undefined);
        assert.deepEqual(mapped.offers.map(offer => offer.supplierArticleCode), [packCode, singleCode]);
        const [pack, single] = mapped.offers;
        assert.equal(pack.productUrl, supplier + packPath);
        assert.equal(pack.description, "CINGHIA TRAPEZOIDALE CONF DA 6");
        assert.equal(pack.productBrand, "FIXTURE");
        assert.deepEqual(pack.manufacturerReferences, [reference, "0135061504/0"]);
        assert.equal(pack.matchKind, "supplier_declared_compatibility");
        assert.equal(pack.packQuantity, 6);
        assert.equal(pack.priceBasis, "unknown");
        assert.equal(pack.listPrice.minorUnits, 2950);
        assert.equal(pack.customerPrice.minorUnits, 1725);
        assert.equal(pack.vatTreatment, "excluded");
        assert.equal(pack.availabilityText, "DISPONIBILE");
        assert.equal(pack.imageUrl, supplier + packPhoto);
        assert.equal(single.productUrl, supplier + singlePath);
        assert.equal(single.packQuantity, undefined);
        assert.equal(single.matchKind, "uncertain");
        assert.equal(single.customerPrice.minorUnits, 825);
        assert.equal(single.availabilityText, "IN ARRIVO");
        assert.equal(single.imageUrl, supplier + singlePhoto);
      } else if (mode === "list-only") {
        const [offer] = mapped.offers;
        assert.equal(mapped.offers.length, 1);
        assert.equal(offer.listPrice.minorUnits, 2950);
        assert.equal(offer.customerPrice, undefined);
      } else if (mode === "variant-mismatch") {
        assert.equal(result.candidateCount, 2);
        assert.equal(result.incomplete, true);
        assert.deepEqual(mapped.offers.map(offer => offer.productUrl), [supplier + packPath]);
      } else {
        assert.deepEqual(mapped.offers, []);
        if (mode === "expired-on-detail") assert.equal(result.candidateCount, 2);
        else assert.equal(result.candidateCount, 0);
      }
      console.log(`${mode}: ${expectedStatus}${expectedResult === expectedStatus ? "" : ` (${expectedResult})`}`);
    }
  } finally {
    await context.close();
  }
}

await browserFixture(pilot, [["no-gesture", "permission_denied", [], "configuration_error"]]);

const granted = await mkdtemp(join(tmpdir(), "ricambi-errezeta-chrome-"));
try {
  await cp(pilot, granted, { recursive: true });
  const manifestPath = join(granted, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  // Use only Errezeta's two grants in this disposable copy. The pilot manifest remains untouched.
  manifest.permissions.push("scripting");
  manifest.host_permissions = [`${supplier}/*`];
  manifest.optional_permissions = manifest.optional_permissions.filter(permission => permission !== "scripting");
  manifest.optional_host_permissions = manifest.optional_host_permissions.filter(host => host !== `${supplier}/*`);
  await writeFile(manifestPath, JSON.stringify(manifest));

  const home = `${supplier}/`;
  const search = errezetaSearchUrl(reference);
  const packUrl = supplier + packPath;
  const singleUrl = supplier + singlePath;
  await browserFixture(granted, [
    ["multiple-offers", "collected", [home, search, errezetaSearchUrl(reference, 2), packUrl, singleUrl], "success"],
    ["list-only", "collected", [home, search, packUrl], "partial"],
    ["variant-mismatch", "collected", [home, search, packUrl, singleUrl], "partial"],
    ["public-price", "login_required", [home]],
    ["unverified-access", "access_unverified", [home]],
    ["expired-on-detail", "login_required", [home, search, packUrl, singleUrl, `${supplier}/login?back=fixture`]],
    ["expired-on-results", "login_required", [home, search]],
    ["empty", "no_matches", [home, errezetaSearchUrl(emptyReference)]],
    ["stale-results", "search_unrecognized", [home, search], "extraction_error"],
    ["restricted-http", "access_restricted", [home], "access_blocked"],
    ["restricted-results", "access_restricted", [home, search], "access_blocked"],
    ["takeover", "tab_released", [home], "navigation_error"],
  ]);
} finally {
  await rm(granted, { recursive: true, force: true });
}
