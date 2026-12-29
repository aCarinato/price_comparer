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
const cards = [
  '<div class="ecCatalogComp-cell"><a href="' + detailPath + 'netto">Confezione da 6 filtri</a></div>',
  '<div class="ecCatalogComp-cell"><a href="' + detailPath + 'listino">Solo listino</a></div>',
].join("");
const catalogueHtml = '<input placeholder="Cerca prodotto" value="' + query +
  '"><div class="ecCatalogComp-cells">' + cards + '</div>';

function appFixture(automatic) {
  return `<!doctype html><meta charset="utf-8"><button>Cerca fixture</button>
    <script>
      function search() {
        const request = ${JSON.stringify({ type: "LOOKUP_TECNOGARDEN", partNumber: query, protocolVersion: 1 })};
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
  return `<!doctype html><meta charset="utf-8">
    <a href="#account">Esci</a>
    <form action="${catalogue}">
      <input placeholder="Cerca prodotto">
      <button type="submit">Cerca</button>
    </form>
    <div class="ecCatalogComp-cells">${isStale ? cards : ""}</div>
    <script>
      document.querySelector("form").addEventListener("submit", async event => {
        event.preventDefault();
        const code = document.querySelector("input").value;
        const filter = new URLSearchParams({fulltextdata: code});
        await fetch("${filterPath}", { method: "POST", body: new URLSearchParams({_filters: filter.toString(), _token: "synthetic-token"}) });
        ${scenario === "results" ? 'location.assign("' + catalogue + '");' :
          'history.pushState({}, "", "' + catalogue + '");'}
        ${scenario === "empty" ? 'document.querySelector(".ecCatalogComp-cells").innerText = "Nessun Risultato per la ricerca indicata.";' : ""}
      });
    </script>`;
}

function productFixture(netPrice) {
  return `<!doctype html><meta charset="utf-8"><a href="#account">Esci</a>
    <main>
      <div>
        <h1 class="titolo-scheda-prodotto">${netPrice ? "Confezione da 6 filtri" : "Solo listino"}</h1>
        <div class="contenitore-prezzi">
          <div class="originalprice">18,00 €</div>
          ${netPrice ? '<div class="primarypriceproduct netprice">12,50 € + IVA</div>' : ""}
        </div>
        <div class="fieldlabel">Codice Tecno Garden:</div><div>FIXTURE-${netPrice ? "1" : "2"}</div>
        <div class="fieldlabel">Codici originali:</div><div>${query}</div>
        <div class="fieldlabel">Natura:</div><div>ADATTABILE</div>
        <div class="ecMexalAvailabilityComp"><button type="button">Verifica disponibilità</button></div>
      </div>
    </main>
    <script>
      document.querySelector(".ecMexalAvailabilityComp button").onclick = () => {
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
      if (origin === app) return html(route, appFixture(pathname === "/automatic"));
      if (origin !== supplier) return route.abort();
      visited.push(pathname);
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
          scenario === "unmatched-form" ? "different-code" : query);
        if (scenario === "form-redirect" || scenario === "unmatched-form") {
          return route.fulfill({ status: 303, headers: { Location: catalogue + "/" } });
        }
        return route.fulfill({ status: 200, body: "{}" });
      }
      if (pathname === catalogue || pathname === catalogue + "/") {
        return html(route, catalogueHtml);
      }
      if (pathname === detailPath + "netto") return html(route, productFixture(true));
      if (pathname === detailPath + "listino") return html(route, productFixture(false));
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
      assert.equal(reply.outcome?.status, expected, JSON.stringify(reply));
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
      if (["results", "empty", "stale", "form-redirect", "unmatched-form", "delayed-session"].includes(mode)) assert.equal(filters, filtersBefore + 1);
      if (mode === "results" || mode === "form-redirect") {
        assert.equal(reply.outcome.candidateCount, 2);
        const [netto, listino] = reply.outcome.products;
        assert.equal(netto.customerPriceLabel, "12,50 € + IVA");
        assert.equal(netto.availabilityText, "Disponibilità: 12");
        assert.equal(netto.references, query);
        assert.equal(listino.listPriceLabel, "18,00 €");
        assert.equal(listino.customerPriceLabel, undefined);
      } else {
        assert.deepEqual(reply.outcome.products, []);
        assert.ok(!visited.slice(visitsBefore).some(path => path.startsWith(detailPath)));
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
    ["results", "collected"],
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
