import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";

const pilot = resolve("extension/.output/chrome-mv3-pilot");
const app = "http://127.0.0.1:3000";
const supplier = "https://www.tecnogarden.com";
const extensionId = "iecaedgjnjaihdmjignbdnkkbkemnmkd";
const catalogue = "/catalogo-articoli";
const detailPath = catalogue + "/prodotti/fixture/";
const filterPath = "/Async/Filter/ExecuteFilter";
const query = "00698369";
const packCode = "698369";
const catalogueCodes = ["310300", packCode, "4216"];
const bladeCode = "182004340/1";
const wrongCode = "182004340/10";
function lookupCode(scenario) {
  if (scenario === "direct-pack" || scenario === "direct-post") return packCode;
  if (scenario === "direct-post-blade" || scenario === "direct-post-conflict") return bladeCode;
  if (["direct-post-empty", "direct-post-broad", "direct-pack-suffix"].includes(scenario)) return wrongCode;
  return query;
}
const cards = [
  '<div class="ecCatalogComp-cell"><a href="' + detailPath + 'netto">Confezione da 6 filtri</a></div>',
  '<div class="ecCatalogComp-cell"><a href="' + detailPath + 'listino">Solo listino</a></div>',
].join("");
const catalogueHtml = '<input placeholder="Cerca prodotto" value="' + query +
  '"><div class="ecCatalogComp-cells">' + cards + '</div>';

function appFixture(automatic, partNumber) {
  return `<!doctype html><meta charset="utf-8"><button>Cerca fixture</button>
    <script>
      function search() {
        const request = ${JSON.stringify({ type: "LOOKUP_TECNOGARDEN", partNumber, protocolVersion: 1 })};
        request.requestId = crypto.randomUUID();
        window.reply = null;
        if (!window.chrome?.runtime?.sendMessage) {
          window.reply = { blocked: true };
          return;
        }
        chrome.runtime.sendMessage("${extensionId}", request, (reply) => {
          window.reply = reply ?? { error: chrome.runtime.lastError?.message };
        });
      }
      document.querySelector("button").onclick = search;
      ${automatic ? "search();" : ""}
    </script>`;
}

function homeFixture(scenario) {
  if (scenario.startsWith("direct-post")) {
    return `<!doctype html><meta charset="utf-8"><a href="#account">Esci</a>
      <form method="post" action="${catalogue}">
        <input placeholder="Clicca qui per cercare un articolo ..." name="fulltextdata_29874">
        ${scenario === "direct-post-conflict" ? '<input type="hidden" name="fulltextdata" value="' + wrongCode + '">' : ""}
        <button type="submit">Cerca</button>
      </form>`;
  }
  if (scenario.startsWith("direct-") || scenario === "unmatched-xhr") {
    // The pilot reached a bare catalogue with no query in its header and no
    // confirmed ExecuteFilter. Only individual product details identify a match.
    return `<!doctype html><meta charset="utf-8"><a href="#account">Esci</a>
      <form action="${catalogue}">
        <input placeholder="Cerca prodotto">
        <button type="submit">Cerca</button>
      </form>
      <script>
        document.querySelector("form").onsubmit = async event => {
          event.preventDefault();
          if (document.querySelector("input").value !== "${lookupCode(scenario)}") return;
          if (${scenario === "unmatched-xhr"}) {
            await fetch("${filterPath}", {method: "POST", body: new URLSearchParams({_filters: "fulltextdata=different-code"})});
          }
          if (${scenario === "direct-same-document"}) {
            history.pushState({}, "", "${catalogue}");
            document.body.innerHTML = '<div class="ecCatalogComp-cells">${cards}</div>';
          } else location.assign("${catalogue}");
        };
      </script>`;
  }
  if (scenario === "form-redirect" || scenario === "unmatched-form") {
    return `<!doctype html><meta charset="utf-8">
      <a href="#account">Esci</a>
      <form method="post" action="${filterPath}">
        <input placeholder="Cerca prodotto">
        <input type="hidden" name="_filters">
        <button type="submit">Cerca</button>
      </form>
      <script>
        document.querySelector("form").addEventListener("submit", () => {
          const code = ${scenario === "unmatched-form" ? '"different-code"' : 'document.querySelector("input").value'};
          document.querySelector('[name="_filters"]').value = new URLSearchParams({fulltextdata: code});
        });
      </script>`;
  }
  const isStale = scenario === "stale";
  const delayed = scenario === "cold-load";
  const welcome = scenario === "welcome" || scenario === "welcome-login";
  return `<!doctype html><meta charset="utf-8">
    <a href="#account">Esci</a>
    ${delayed ? '<img src="/slow-image">' : ""}
    ${welcome ? '<div class="popup"><button type="button" class="close">Chiudi</button></div>' : ""}
    <form action="${catalogue}">
      <input placeholder="Cerca prodotto">
      <button type="submit">Cerca</button>
    </form>
    <div class="ecCatalogComp-cells">${isStale ? cards : ""}</div>
    <script>
      // A visible form can precede its filter handler, or be replaced as the welcome dialog closes.
      if (${welcome}) document.querySelector(".close").onclick = () => {
        document.querySelector(".popup").remove();
        const form = document.querySelector("form");
        form.replaceWith(form.cloneNode(true));
        if (${scenario === "welcome-login"}) document.querySelector("a").innerText = "Accedi";
      };
      function installFilter() {
        document.addEventListener("submit", async event => {
          event.preventDefault();
          const code = document.querySelector("input").value;
          const filter = new URLSearchParams({fulltextdata: code});
          await fetch("${filterPath}", { method: "POST", body: new URLSearchParams({_filters: filter.toString(), _token: "synthetic-token"}) });
          ${scenario === "results" || delayed || welcome ? 'location.assign("' + catalogue + '");' :
            'history.pushState({}, "", "' + catalogue + '");'}
          ${scenario === "empty" ? 'document.querySelector(".ecCatalogComp-cells").innerText = "Nessun Risultato per la ricerca indicata.";' : ""}
        });
      }
      if (${delayed}) window.addEventListener("load", installFilter);
      else installFilter();
    </script>`;
}

function productFixture(netPrice, scenario, sku = netPrice ? "FIXTURE-1" : "FIXTURE-2") {
  const unrelated = scenario === "direct-unrelated" || scenario === "direct-post-broad" ||
    (scenario === "direct-mixed" && !netPrice);
  const code = lookupCode(scenario);
  const references = sku === "4216" ? sku : sku === "400410" ? "82004340" :
    sku === code ? "OTHER" : unrelated ? code + "0" : code;
  const title = sku === "4216" ? "Confezione 6 filtri " + (scenario === "direct-pack-suffix" ? bladeCode : packCode) :
    sku === "400410" ? "Lunghezza 520 mm Twin Cut 102 oraria, Honda HF2213" :
    netPrice ? "Confezione da 6 filtri" : "Solo listino";
  return `<!doctype html><meta charset="utf-8"><a href="#account">Esci</a>
    <main>
      <div>
        <h1 class="titolo-scheda-prodotto">${title}</h1>
        <div class="contenitore-prezzi">
          <div class="originalprice">18,00 €</div>
          ${netPrice ? '<div class="primarypriceproduct netprice">12,50 € + IVA</div>' : ""}
        </div>
        <div class="fieldlabel">Codice Tecno Garden:</div><div>${sku}</div>
        <div class="fieldlabel">Codici originali:</div><div>${references}</div>
        <div class="fieldlabel">Natura:</div><div>ADATTABILE</div>
        <div class="ecMexalAvailabilityComp"><button type="button">Verifica disponibilità</button></div>
      </div>
    </main>
    <script>
      document.querySelector(".ecMexalAvailabilityComp button").onclick = () => {
        if (${unrelated || scenario === "direct-pack-suffix"}) fetch("/unexpected-stock");
        setTimeout(() => {
          document.querySelector(".ecMexalAvailabilityComp").innerText = "Disponibilità: 12";
        }, 80);
      };
    </script>`;
}

async function redirectFixture(directory) {
  // Playwright routes only the first URL in a redirect chain. Serve the
  // redirected catalogue on loopback with an ephemeral, pinned certificate.
  const keyPath = join(directory, "fixture.key");
  const certPath = join(directory, "fixture.crt");
  await promisify(execFile)("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "1",
    "-subj", "/CN=" + new URL(supplier).hostname, "-keyout", keyPath, "-out", certPath,
  ]);
  const [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)]);
  const publicKey = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
  const fingerprint = createHash("sha256").update(publicKey).digest("base64");
  const server = createServer({ key, cert }, (request, response) => {
    if (request.method === "GET" && request.headers.host === new URL(supplier).hostname &&
        request.url === catalogue + "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      response.end(catalogueHtml);
    } else {
      response.writeHead(404).end();
    }
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  return { server, port: server.address().port, fingerprint };
}

async function browserFixture(extensionPath, testCases, redirect) {
  const supplierMapping = redirect ? `MAP ${new URL(supplier).hostname} 127.0.0.1:${redirect.port}, ` : "";
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      "--disable-extensions-except=" + extensionPath,
      "--load-extension=" + extensionPath,
      "--no-proxy-server",
      "--host-resolver-rules=" + supplierMapping + "MAP * ~NOTFOUND",
      ...(redirect ? ["--ignore-certificate-errors-spki-list=" + redirect.fingerprint] : []),
    ],
  });
  let scenario = "results";
  let filters = 0;
  const visited = [];
  function html(route, body, status = 200) {
    return route.fulfill({ contentType: "text/html", body, status });
  }
  try {
    // Every page is synthetic. Only the fixture host can resolve, to loopback.
    await context.route("**/*", route => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin === app) return html(route, appFixture(pathname === "/automatic", lookupCode(scenario)));
      if (origin !== supplier) return route.abort();
      visited.push(pathname);
      if (pathname === "/slow-image") {
        return new Promise(resolve => setTimeout(resolve, 1200)).then(() => route.fulfill({ status: 204 }));
      }
      if (pathname === "/") {
        if (scenario === "login") return html(route, '<input name="username">');
        if (scenario === "login-link") return html(route, '<a href="#">Accedi</a>' + homeFixture("empty"));
        if (scenario === "unauthorized") return html(route, "<main>Accesso</main>", 401);
        if (scenario === "delayed-session") return html(route, `
          <button id="temporary">Accedi</button>
          <script>setTimeout(() => document.getElementById("temporary").remove(), 1000)</script>
          ${homeFixture("empty")}`);
        if (scenario === "challenge") return html(route, '<button>Accedi</button><div class="g-recaptcha">Verifica</div>');
        if (scenario === "restricted") return html(route, "<h1>Accesso negato</h1>", 403);
        if (scenario === "redirected") return route.fulfill({ status: 302, headers: { Location: "https://outside.invalid/" } });
        if (scenario === "activated") return html(route, "<h1>Home Tecno Garden</h1>");
        return html(route, homeFixture(scenario));
      }
      if (pathname === filterPath && route.request().method() === "POST") {
        filters++;
        const fields = new URLSearchParams(route.request().postData());
        assert.equal(new URLSearchParams(fields.get("_filters")).get("fulltextdata"),
          scenario === "unmatched-form" || scenario === "unmatched-xhr" ? "different-code" : query);
        if (scenario === "form-redirect" || scenario === "unmatched-form") {
          return route.fulfill({ status: 303, headers: { Location: catalogue + "/" } });
        }
        return route.fulfill({ status: 200, body: "{}" });
      }
      if (pathname === catalogue || pathname === catalogue + "/") {
        if (scenario.startsWith("direct-post")) {
          assert.equal(route.request().method(), "POST");
          assert.equal(new URLSearchParams(route.request().postData()).get("fulltextdata_29874"), lookupCode(scenario));
        }
        if (scenario === "direct-post-empty") return html(route, "<main>Nessun Risultato per la ricerca indicata.</main>");
        if (scenario.startsWith("direct-post") || scenario.startsWith("direct-pack")) {
          const skus = scenario === "direct-post-broad" ? ["82004360", "82004370", "84013626"] :
            scenario === "direct-post-blade" || scenario === "direct-post-conflict" ? ["400410"] :
            scenario === "direct-pack-suffix" ? ["4216"] : catalogueCodes;
          const products = skus.map(sku =>
            '<div class="ecCatalogComp-cell"><a href="' + detailPath + sku + '">' + sku + '</a></div>').join("");
          return html(route, '<input placeholder="Clicca qui per cercare un articolo ...">' +
            '<div class="ecCatalogComp-cells">' + products + '</div>', scenario === "direct-post-error" ? 500 : 200);
        }
        if (scenario === "direct-empty") return html(route, "<main>Nessun Risultato per la ricerca indicata.</main>");
        if (scenario === "direct-conflict") return html(route, catalogueHtml.replace(query, "different-code"));
        if (scenario.startsWith("direct-") || scenario === "unmatched-xhr") {
          return html(route, '<div class="ecCatalogComp-cells">' + cards + '</div>');
        }
        return html(route, catalogueHtml);
      }
      if ((scenario.startsWith("direct-post") || scenario.startsWith("direct-pack")) && pathname.startsWith(detailPath)) {
        return html(route, productFixture(true, scenario, pathname.slice(detailPath.length)));
      }
      if (pathname === detailPath + "netto") return html(route, productFixture(true, scenario));
      if (pathname === detailPath + "listino") return html(route, productFixture(false, scenario));
      return route.abort();
    });

    const page = await context.newPage();
    for (const [mode, expected, releaseReason, loginSignal] of testCases) {
      scenario = mode;
      const pagesBefore = new Set(context.pages());
      const visitsBefore = visited.length;
      const filtersBefore = filters;
      const automatic = mode === "no-gesture";
      await page.goto(app + (automatic ? "/automatic" : "/fixture"));
      const newTab = mode === "activated" ? context.waitForEvent("page") : undefined;
      if (!automatic) await page.getByRole("button", { name: "Cerca fixture" }).click();
      if (newTab) {
        const workingTab = await newTab;
        await workingTab.waitForURL(supplier + "/");
        await workingTab.bringToFront();
      }
      const reply = await (await page.waitForFunction(() => window.reply, undefined, { timeout: 35_000 })).jsonValue();
      assert.equal(reply.outcome?.status, expected, mode + ": " + JSON.stringify(reply.outcome));
      assert.equal(reply.outcome.tabReleaseReason, releaseReason);
      assert.equal(reply.outcome.loginSignal, loginSignal);
      if (loginSignal || expected === "access_blocked") assert.equal(filters, filtersBefore);
      for (const existing of pagesBefore) assert.ok(!existing.isClosed(), "existing tabs stay open");
      const lookupTabs = context.pages().filter(open => !pagesBefore.has(open));
      if (releaseReason) {
        assert.equal(lookupTabs.length, 1, "a tab that leaves the lookup is released to the user");
        if (mode === "unmatched-form") await lookupTabs[0].waitForURL(supplier + catalogue + "/");
        await lookupTabs[0].close();
      } else {
        await Promise.all(lookupTabs.map(tab => tab.isClosed() ? undefined : tab.waitForEvent("close", { timeout: 2000 })));
        assert.ok(context.pages().every(open => pagesBefore.has(open)), "the owned lookup tab was cleaned up");
      }
      if (automatic) assert.equal(visited.length, visitsBefore, "permission failure makes no supplier request");
      if (mode.startsWith("direct-")) {
        assert.equal(filters, filtersBefore);
        assert.equal(visited.slice(visitsBefore).filter(path => path === catalogue).length, mode === "direct-same-document" ? 0 : 1);
        assert.ok(!visited.slice(visitsBefore).includes("/unexpected-stock"));
      } else if (["collected", "no_matches", "search_unrecognized"].includes(expected) || mode === "unmatched-form") {
        assert.equal(filters, filtersBefore + 1);
      }
      if (mode === "direct-post" || mode === "direct-pack") {
        assert.equal(reply.outcome.candidateCount, 3);
        assert.deepEqual(reply.outcome.products.map(product => product.supplierCode), catalogueCodes);
        assert.equal(reply.outcome.products[2].references, "4216");
        assert.ok(reply.outcome.products.every(product => product.customerPriceLabel === "12,50 € + IVA"));
      } else if (mode === "direct-post-blade") {
        assert.equal(reply.outcome.candidateCount, 1);
        assert.deepEqual(reply.outcome.products.map(p => [p.supplierCode, p.references]), [["400410", "82004340"]]);
      } else if (expected === "collected") {
        assert.equal(reply.outcome.candidateCount, 2);
        const [netto, listino] = reply.outcome.products;
        assert.equal(netto.customerPriceLabel, "12,50 € + IVA");
        assert.equal(netto.availabilityText, "Disponibilità: 12");
        assert.equal(netto.references, query);
        if (mode === "direct-mixed") assert.equal(reply.outcome.products.length, 1);
        else {
          assert.equal(listino.listPriceLabel, "18,00 €");
          assert.equal(listino.customerPriceLabel, undefined);
        }
      } else {
        assert.deepEqual(reply.outcome.products, []);
        assert.equal(visited.slice(visitsBefore).some(path => path.startsWith(detailPath)),
          ["direct-unrelated", "direct-pack-suffix", "direct-post-broad"].includes(mode));
        if (mode === "direct-post-broad") assert.equal(reply.outcome.candidateCount, 3);
      }
      assert.ok(!JSON.stringify(reply).includes("synthetic-token"));
      console.log(mode + ": " + expected);
    }
  } finally {
    await context.close();
  }
}

await browserFixture(pilot, [["no-gesture", "permission_denied"]]);

// Headless Chromium cannot be relied on to accept native permission prompts.
// Only this temporary copy starts with pregranted access to the routed fixtures.
const configuredFixture = await mkdtemp(join(tmpdir(), "ricambi-tecno-fixture-"));
const configuredExtension = join(configuredFixture, "extension");
let redirect;
try {
  await cp(pilot, configuredExtension, { recursive: true });
  const manifestPath = join(configuredExtension, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.permissions.push(...manifest.optional_permissions);
  manifest.host_permissions = manifest.optional_host_permissions;
  delete manifest.optional_permissions;
  delete manifest.optional_host_permissions;
  await writeFile(manifestPath, JSON.stringify(manifest), "utf8");
  redirect = await redirectFixture(configuredFixture);
  await browserFixture(configuredExtension, [
    ["no-gesture", "permission_denied"],
    ["direct-pack", "collected"],
    ["direct-pack-suffix", "search_unrecognized"],
    ["direct-post-blade", "collected"],
    ["direct-post-broad", "search_unrecognized"],
    ["direct-post-empty", "no_matches"],
    ["direct-post-conflict", "search_unrecognized"],
    ["direct-post", "collected"],
    ["direct-post-error", "search_unrecognized"],
    ["direct-results", "collected"],
    ["direct-mixed", "collected"],
    ["direct-unrelated", "search_unrecognized"],
    ["direct-empty", "search_unrecognized"],
    ["direct-conflict", "search_unrecognized"],
    ["direct-same-document", "search_unrecognized"],
    ["unmatched-xhr", "search_unrecognized"],
    ["results", "collected"],
    ["welcome", "collected"],
    ["welcome-login", "login_required", undefined, "login_link"],
    ["cold-load", "collected"],
    ["form-redirect", "collected"],
    ["unmatched-form", "tab_released", "unexpected_destination"],
    ["empty", "no_matches"],
    ["stale", "search_unrecognized"],
    ["login", "login_required", undefined, "login_form"],
    ["login-link", "login_required", undefined, "login_link"],
    ["unauthorized", "login_required", undefined, "http_401"],
    ["delayed-session", "no_matches"],
    ["challenge", "access_blocked"],
    ["restricted", "access_blocked"],
    ["redirected", "tab_released", "unexpected_destination"],
    ["activated", "tab_released", "activated"],
  ], redirect);
} finally {
  if (redirect) await new Promise(resolve => redirect.server.close(resolve));
  await rm(configuredFixture, { recursive: true, force: true });
}
