import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { testExecutionWindow } from "./test-execution-window.mjs";
import { chromium } from "playwright";
import { CHROME_EXTENSION_ID } from "../lib/extension/config.ts";
import { CHROME_BATCH_LIMIT } from "../lib/providers/capabilities.ts";

const app = "http://127.0.0.1:3000";
const query = "00698369";
const parts = ["tecnogarden", "errezeta", "kramp"];
const now = "2026-12-28T15:00:00Z";
const pilot = resolve("extension/.output/chrome-mv3-pilot");
const { version: pilotVersion } = JSON.parse(await readFile("extension/package.json", "utf8"));
const home = await readFile(".next/server/app/index.html", "utf8");
const directory = await mkdtemp(join(tmpdir(), "unified-search-"));

function noMatches(partNumber, suppliers, method) {
  return {
    query: partNumber, startedAt: now, completedAt: now,
    results: suppliers.map(supplier => ({
      supplier, supplierName: supplier, query: partNumber, offers: [], status: "no_matches",
      diagnostics: [{ code: "search_no_matches_confirmed" }], run: { method, durationMs: 120 }, retrievedAt: now,
    })),
  };
}

function localResponse(code, suppliers, method) {
  const response = noMatches(code, suppliers, method);
  const kramp = response.results.find(result => result.supplier === "kramp");
  if (kramp) {
    kramp.supplierName = "Kramp";
    kramp.status = code === "35061504" ? "partial" : "success";
    kramp.diagnostics = [{ code: "search_results_confirmed", observedCount: 1 }];
    kramp.offers.push({
      supplier: "kramp", supplierName: "Kramp", supplierArticleCode: code,
      manufacturerReferences: [code], description: "Filtro di prova", matchKind: "exact_reference",
      classification: "unknown", classificationLabel: "Non dichiarata", availabilityText: "Disponibile",
      customerPrice: { currency: "EUR", minorUnits: 345, displayed: "3,45 €" }, promotion: true,
      listPrice: { currency: "EUR", minorUnits: 634, displayed: "6,34 €" },
      vatLabel: "Non verificata", priceBasisLabel: "Ciascuno", retrievedAt: now,
      productUrl: "https://www.kramp.com/shop-it/it/" + code, incompleteFields: [], rawLabels: {},
    });
  }
  return response;
}

// Even a Playwright locator can evaluate in the document with user activation.
// Let the synthetic page finish its automatic permission checks first.
async function probe(page) {
  const ready = page.waitForEvent("console", event => event.text() === "probe-ready");
  await page.goto(app + "/probe");
  await ready;
}

async function fixture(extension) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND",
      ...(extension ? [`--disable-extensions-except=${directory}`, `--load-extension=${directory}`] : [])],
  });
  const errors = [];
  const visits = [];
  const searches = [];
  const batches = [];
  const codes = !extension || extension === "login" ? ["698369", "35061504", "182004340/1", "182004340/10", "35061508"]
    : Array.from({ length: extension === "large" ? 40 : 10 }, (_, index) => "00" + (698369 + index));
  const requests = { tecnogarden: [], errezeta: [], kramp: [] };
  const batchFixture = ["batch", "window", "large", "login", "single", "granit-batch"].includes(extension);
  const granitVisits = [];
  const omitGranitPrices = new Set();
  let slowGranitCode;
  let signedOut = extension === "login" || extension === "single";
  let holdKramp = false;
  let expireErrezeta = false;
  let tecnoHome;
  let sessions = 0;
  const localSessions = parts.map(supplier => ({
    supplier, status: "idle", configured: true, validity: "valid", message: "", lastVerifiedAt: now,
  }));
  const loginActions = [];
  let job;
  const html = (route, body) => route.fulfill({ contentType: "text/html; charset=utf-8", body });
  try {
    // Serve only the static Next build. No API request reaches a real server or saved login.
    await context.route("**/*", async route => {
      const request = route.request();
      if (request.url().startsWith(`chrome-extension://${CHROME_EXTENSION_ID}/`)) return route.continue();
      const { origin, pathname, searchParams } = new URL(request.url());
      if (origin === app) {
        if (pathname === "/") return html(route, home);
        if (pathname === "/probe") return html(route, `
          <button id="missing">Sito non abilitato</button><button id="enable">Abilita</button><button id="compare">Autorizza</button>
          <script>
            window.send = message => chrome.runtime.sendMessage("${CHROME_EXTENSION_ID}", { protocolVersion: 1, ...message });
            const compare = requestId => send({ type: "AUTHORIZE_COMPARISON", suppliers: ["kramp", "granit"],
              partNumber: "${query}", requestId });
            const enable = requestId => send({ type: "ENABLE_SUPPLIER", supplier: "granit", requestId });
            compare("automatic").then(async response => {
              window.automatic = response;
              window.noGesture = await enable("auto-enable");
              window.probeActive = navigator.userActivation.isActive;
              window.noBatchGesture = await send({ type: "START_BATCH", partNumbers: ["1", "2"],
                suppliers: ["kramp"], requestId: "no-batch-gesture" });
              window.noSessionGesture = await send({ type: "CHECK_SESSION", supplier: "kramp", requestId: "no-gesture-session" });
              window.noSingleGesture = await send({ type: "START_SINGLE", partNumbers: ["1"],
                suppliers: ["kramp"], requestId: "no-single-gesture" });
              console.log("probe-ready");
            });
            document.querySelector("#missing").onclick = async () => {
              const reply = await send({ type: "START_BATCH", partNumbers: ["1", "2"],
                suppliers: ["tecnogarden"], requestId: "missing-site" });
              if (!reply.ok) { window.rejected = true; return; }
              const batchId = reply.batch.batchId;
              const poll = async () => {
                const status = await send({ type: "GET_BATCH_STATUS", batchId, requestId: crypto.randomUUID() });
                if (status.batch.tasks.some(t => t.state === "pending" || t.state === "running")) setTimeout(poll, 100);
                else window.missingResult = status.batch.tasks;
              };
              await poll();
            };
            document.querySelector("#enable").onclick = () => enable("site-enable").then(response => window.enabled = response);
            document.querySelector("#compare").onclick = () => compare("manual").then(response => window.manual = response);
          </script>`);
        if (pathname.startsWith("/_next/static/")) return route.fulfill({ path: ".next/" + pathname.slice(7) });
        if (pathname === "/favicon.ico") return route.fulfill({ status: 204 });
        if (pathname === "/api/auth-sessions") {
          sessions++;
          if (request.method() !== "GET") {
            const action = request.method();
            const state = action === "DELETE" ? localSessions.find(item => item.status === "waiting_for_login")
              : localSessions.find(item => item.supplier === request.postDataJSON().supplier);
            loginActions.push([action, state.supplier]);
            if (action === "POST") state.status = "waiting_for_login";
            if (action === "DELETE") state.status = "idle";
            if (action === "PUT") state.validity = "valid";
          }
          return route.fulfill({ json: { suppliers: localSessions } });
        }
        if (pathname === "/api/search") {
          const data = request.postDataJSON();
          searches.push(data);
          await new Promise(resolve => setTimeout(resolve, 300));
          for (const state of localSessions) {
            if (data.suppliers.includes(state.supplier)) state.lastVerificationSource = "search";
          }
          return route.fulfill({ json: localResponse(data.partNumber, data.suppliers, data.method) });
        }
        if (pathname === "/api/batch-search") {
          batches.push(request.method());
          if (request.method() === "POST") {
            const { suppliers, partNumbers, method } = request.postDataJSON();
            job = { id: "fixture", status: "running", suppliers, partNumbers, totalCount: partNumbers.length,
              currentPartNumber: partNumbers[1], completedCount: 1, responses: [localResponse(partNumbers[0], suppliers, method)] };
          } else if (request.method() === "DELETE") job.status = "cancelling";
          else if (job.status === "cancelling") job.status = "cancelled";
          else if (job.totalCount === 5) {
            job.status = "completed";
            job.completedCount = job.totalCount;
            job.responses = job.partNumbers.map(code => localResponse(code, job.suppliers, "deterministic"));
          }
          return route.fulfill({ json: { job } });
        }
      }
      if (batchFixture && origin === "https://www.tecnogarden.com") {
        if (pathname === "/" && tecnoHome) return html(route, tecnoHome);
        if (pathname === "/" && signedOut) return html(route, '<input name="username"><button>Accedi</button>');
        if (pathname === "/catalogo-articoli/prodotti/fixture/filtro") return html(route, `
          <main><div><h1 class="titolo-scheda-prodotto">Filtro di prova</h1>
          <div class="contenitore-prezzi"><div class="primarypriceproduct netprice">12,50 € + IVA</div></div>
          <div class="fieldlabel">Codice Tecno Garden:</div><div>TK-01</div>
          <div class="fieldlabel">Codici originali:</div><div>${requests.tecnogarden.at(-1)}</div></div></main>`);
        if (pathname === "/") return html(route, `<a href="#account">Esci</a>
          <form action="/catalogo-articoli"><input placeholder="Cerca prodotto"><button type="submit">Cerca</button></form>
          <div class="ecCatalogComp-cells"></div><script>
          document.querySelector("form").onsubmit = async event => {
            event.preventDefault();
            const filter = new URLSearchParams({fulltextdata: document.querySelector("input").value});
            await fetch("/Async/Filter/ExecuteFilter", {method:"POST", body:new URLSearchParams({_filters:filter.toString()})});
            history.pushState({}, "", "/catalogo-articoli");
            const grid = document.querySelector(".ecCatalogComp-cells");
            if (${extension === "single"} || (${extension === "login"} && ["698369", "35061504"].includes(filter.get("fulltextdata")))) {
              grid.innerHTML = '<div class="ecCatalogComp-cell"><a href="/catalogo-articoli/prodotti/fixture/filtro">Filtro</a></div>';
            } else grid.innerText = "Nessun Risultato per la ricerca indicata.";
          };</script>`);
        if (pathname === "/Async/Filter/ExecuteFilter" && request.method() === "POST") {
          const fields = new URLSearchParams(request.postData());
          requests.tecnogarden.push(new URLSearchParams(fields.get("_filters")).get("fulltextdata"));
          return route.fulfill({ json: {} });
        }
      }
      if (extension && request.method() === "GET" && request.isNavigationRequest()) {
        visits.push(pathname);
        if (batchFixture && origin === "https://errezetagarden.com") {
          const account = '<header><div class="user-info"><a href="/?mylogout=">Esci</a></div></header>';
          const code = searchParams.get("s");
          if (!code && pathname === "/") return html(route, account + "<main>Catalogo</main>");
          if (codes.includes(code)) {
            requests.errezeta.push(code);
            if (expireErrezeta && code === codes[1]) return html(route, '<header><a href="/login">Accedi</a></header>');
            return html(route, account + `<form><input type="search" name="s" value="${code}"></form>
              <main><div id="js-product-list"><section class="no-products">
              <p>Non abbiamo trovato prodotti per questa ricerca.</p></section></div></main>`);
          }
        }
        if (origin === "https://errezetagarden.com" && pathname === "/") {
          return html(route, '<header><a href="/login">Accedi</a></header><main>Catalogo</main>');
        }
        if (origin === "https://www.kramp.com") {
          const signedIn = '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"isLoggedIn":true}}}</script>';
          if (pathname === "/shop-it/it") return html(route, signedIn + "<main>Catalogo</main>");
          if (extension === "single" && pathname === "/shop-it/it/p/filtro") {
            return html(route, signedIn + `<main>
              <div data-testid="attribute-row"><div>Codice articolo</div><div>KR-01</div></div>
              <div data-testid="show-net-price"><del>4,12 €</del><b>3,45 €</b> Risparmia 16 %</div>
            </main>`);
          }
          const code = decodeURIComponent(pathname.split("/").at(-1));
          if (batchFixture && pathname.startsWith("/shop-it/it/search/") && codes.includes(code)) {
            requests.kramp.push(code);
            if (holdKramp) return html(route, signedIn + "<main>Attendi</main>");
            if (extension === "single") return html(route, signedIn + `<main>
              <h1>1 risultato di ricerca per ${code}</h1>
              <div data-testid="products-overview products-grid"><article data-testid="products-item">
                <a href="/shop-it/it/p/filtro"><span data-testid="item-tile-title">KR-01</span></a>
                <div data-testid="item-tile-description">Filtro aria</div>
                <div data-testid="gross-price">6,34 €</div>
                <div data-testid="show-stock"><span data-testid="product-availability">Disponibile</span></div>
              </article></div>
            </main>`);
            return html(route, signedIn + `<main><p>Purtroppo! Non abbiamo trovato risultati per la ricerca “${code}”.</p></main>`);
          }
          if (pathname === "/shop-it/it/search/" + query) {
            return html(route, signedIn + `<main><p>Purtroppo! Non abbiamo trovato risultati per la ricerca “${query}”.</p></main>`);
          }
        }
        if (origin === "https://www.granit-parts.it") {
          const account = "<header><granit-menu><strong>Il Mio GRANIT</strong><div>1000001 (1000001)</div></granit-menu></header>";
          if (pathname === "/e/home") return html(route, account + '<input type="search" placeholder="Cerca prodotto">');
          const code = searchParams.get("q");
          if (pathname === "/e/search" && (code === query || (extension === "granit-batch" && codes.includes(code)))) {
            if (extension === "granit-batch") {
              const selected = await context.serviceWorkers()[0].evaluate(async () => {
                const run = JSON.parse((await chrome.storage.session.get("currentBatch")).currentBatch);
                const tabs = await chrome.tabs.query({ windowId: run.execution.windowId });
                const tab = tabs.find(t => t.active);
                return { tabId: tab?.id, windowId: run.execution.windowId,
                  separate: run.execution.windowId !== run.owner.windowId,
                  granit: tab?.openerTabId === run.execution.progressTabId && tab.url?.includes("granit-parts.it"),
                  activeCount: tabs.filter(t => t.active).length };
              });
              granitVisits.push({ code, ...selected });
            }
            if (code === slowGranitCode) {
              // The first card has its gross price before the net price and stock, while its neighbour is complete.
              return html(route, account + `<main>
                <h1>Risultati per „${code}“ <span>(2 risultati)</span></h1>
                <article><h2>Filtro di prova</h2><p>Codice: GR-123</p><p>Rif. orig.: ${code}</p>
                  <div>14,50 € Lordo</div><div id="net"></div>
                  <div>UP: Conf.,Unità di vendita: 6</div><div>IVA e trasporto esclusi</div><div id="stock"></div>
                </article>
                <article><h2>Filtro alternativo</h2><p>Codice: GR-456</p><p>Rif. orig.: ${code}</p>
                  <div>45,00 € Lordo</div><div>33,00 € Netto</div>
                  <div>UP: Pz.,Unità di vendita: 1</div><div>IVA e trasporto esclusi</div><div>Disponibile</div>
                </article>
                <script>
                  setTimeout(() => document.getElementById("net").innerText = "10,25 € Netto", 4000);
                  setTimeout(() => document.getElementById("stock").innerText = "fornibile da subito - a magazzino", 8000);
                </script>
              </main>`);
            }
            return html(route, account + `<main>
              <h1>Risultati per „${code}“ <span>(1 risultati)</span></h1>
              <article><h2>Filtro di prova</h2><p>Codice: GR-123</p><p>Rif. orig.: ${code}</p>
              ${omitGranitPrices.has(code) ? "" : `<div>${14 + codes.indexOf(code)},50 € Lordo</div><div>${10 + codes.indexOf(code)},25 € Netto</div>`}
              <div>UP: Conf.,Unità di vendita: 6</div><div>IVA e trasporto esclusi</div>
              <div>fornibile da subito - a magazzino</div></article></main>`);
          }
        }
      }
      errors.push(`${request.method()} ${origin}${pathname}`);
      return route.abort();
    });

    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(10_000);
    if (extension === "single") await page.clock.install();
    await page.goto(app);
    await page.bringToFront();
    const method = value => page.locator(`input[name="method"][value="${value}"]`);
    const supplier = name => page.getByRole("checkbox", { name: new RegExp("^" + name) });
    const text = value => page.getByText(value, { exact: true }).first().waitFor();
    const input = page.locator("#part-number");
    const submit = page.locator('button[type="submit"]');
    await text("Connesso");
    assert.equal(await page.locator('[data-session="authenticated"]').count(), 3);
    assert.equal(await page.locator("label time").count(), 3);
    assert.equal(await page.getByText("Gestione accessi").count(), 0);
    assert.equal(await page.getByRole("button", { name: /Ricontrolla|Verifica ora/ }).count(), 0);
    await input.fill(query);
    assert.ok(await supplier("Granit").isDisabled());
    assert.deepEqual(visits, []);
    await method("chrome_extension").check();
    const session = (name, status) => page.locator("label").filter({ has: supplier(name) })
      .locator(`[data-session="${status}"]`).waitFor();
    if (extension) {
      await session("Kramp", "authenticated");
      await session("Errezeta", batchFixture ? "authenticated" : "login_required");
      if (batchFixture) await session("Tecno", signedOut ? "login_required" : "authenticated");
      assert.deepEqual(visits.sort(), ["/", "/shop-it/it"]);
      assert.deepEqual(parts.flatMap(id => requests[id]), []);
      visits.length = 0;
    }
    if (!extension) {
      await text("Estensione non disponibile");
      assert.ok(await submit.isDisabled());
      assert.equal(await page.getByText("Gestione accessi").count(), 0);
      assert.equal(await input.inputValue(), query);
      await method("agent").check();
      assert.ok(await supplier("Kramp").isDisabled());
      assert.ok(!await supplier("Kramp").isChecked());
      await page.locator("#agent-model").selectOption("gpt-6-astra");
      await input.fill(query + "\n35061504");
      assert.ok(await method("agent").isChecked() && await submit.isDisabled());
      await method("chrome_extension").check();
      assert.equal(await input.inputValue(), query + "\n35061504");
      localSessions[0].validity = "unknown";
      Object.assign(localSessions[1], { configured: false, validity: "unknown" });
      localSessions[2].validity = "expired";
      await method("deterministic").check();
      assert.ok(await supplier("Kramp").isChecked());
      await session("Tecno", "unknown");
      await session("Errezeta", "login_required");
      await session("Kramp", "login_required");
      assert.ok(await page.getByRole("button", { name: "Accedi a Errezeta Garden" }).isVisible());
      await page.getByRole("button", { name: "Ricontrolla accesso Tecno Garden" }).click();
      await session("Tecno", "authenticated");
      await page.getByRole("button", { name: "Accedi di nuovo a Kramp" }).click();
      await session("Kramp", "signing_in");
      assert.ok(await submit.isDisabled() && await method("chrome_extension").isDisabled());
      await page.getByRole("button", { name: "Annulla accesso Kramp" }).click();
      await session("Kramp", "login_required");
      await page.getByRole("button", { name: "Accedi a Errezeta Garden" }).click();
      await session("Errezeta", "signing_in");
      Object.assign(localSessions[1], { status: "success", configured: true, validity: "valid" });
      localSessions[2].validity = "valid";
      await session("Errezeta", "authenticated");
      await session("Kramp", "authenticated");
      assert.deepEqual(loginActions, [["PUT", "tecnogarden"], ["POST", "kramp"], ["DELETE", "kramp"], ["POST", "errezeta"]]);
      assert.equal(await page.getByRole("button", { name: /Ricontrolla|Accedi/ }).count(), 0);
      console.log("PASS inline Playwright login, recheck, cancellation and connected badges");
      await submit.click();
      await text("3 di 6 ricerche concluse");
      const firstRow = page.locator(`tbody[data-code="${query}"]`);
      await firstRow.locator("[data-toggle]").press("Enter");
      await firstRow.locator("tbody[data-offer]").waitFor();
      await page.getByRole("button", { name: "Annulla batch" }).click();
      await text("Batch Playwright annullato");
      assert.ok(await firstRow.locator("tbody[data-offer]").isVisible());
      assert.equal(await page.locator('[data-state="cancelled"]').count(), 3);
      assert.deepEqual(batches.filter(action => action !== "GET"), ["POST", "DELETE"]);
      assert.equal(batches.at(-1), "GET");
      assert.deepEqual(job.partNumbers, [query, "35061504"]);
      await input.fill(query);
      await method("agent").check();
      assert.equal(await page.locator("tbody[data-code]").count(), 0);
      await submit.evaluate(button => {
        button.form.requestSubmit();
        button.form.requestSubmit();
      });
      await text("Totale · Nessun risultato");
      assert.deepEqual(searches, [{ method: "agent", agentModel: "gpt-6-astra", suppliers: parts.slice(0, 2), partNumber: query }]);
      await method("deterministic").check();
      await supplier("Errezeta").uncheck();
      await submit.click();
      await text("Ricerca Playwright terminata");
      await text("2 di 2 ricerche concluse");
      await page.locator("label").filter({ has: supplier("Kramp") }).getByText(/Ricerca ·/).waitFor();
      const filters = page.getByRole("combobox", { name: "Filtra per fornitore" });
      const offer = page.locator(`tbody[data-offer="${query}"]`);
      await filters.selectOption("tecnogarden");
      assert.ok(!await offer.isVisible());
      await filters.selectOption("kramp");
      assert.ok(await offer.isVisible());
      assert.match(await offer.locator("[data-summary]").innerText(), /3,45\s€/);
      assert.ok(await offer.locator("[data-summary]").getByText("Promo").isVisible());
      assert.ok(await offer.getByRole("link").isVisible());
      await offer.locator("[data-expand]").press("Enter");
      await offer.getByRole("link", { name: /Apri prodotto/ }).waitFor();
      assert.match(await offer.innerText(), /6,34\s€/);
      assert.ok(!await page.getByText("Metodo: Playwright", { exact: true }).last().isVisible());
      await page.getByText("Dettagli tecnici", { exact: true }).last().click();
      assert.ok(await page.getByText("Metodo: Playwright", { exact: true }).last().isVisible());
      await filters.selectOption("");
      assert.equal(searches.length, 2);
      assert.deepEqual(searches[1].suppliers, ["tecnogarden", "kramp"]);
      assert.equal(searches[1].method, "deterministic");
      assert.equal(await input.inputValue(), query);
      console.log("PASS missing extension, local methods, supplier choices, reference, overlap and batch cancellation");
      await supplier("Errezeta").check();
      await input.fill(codes.join("\n"));
      await submit.click();
      await text("Batch Playwright terminato");
      await text("15 di 15 ricerche concluse");
      await text("5 di 5 codici completati");
      await supplier("Kramp").uncheck();
      assert.deepEqual(await page.locator("tbody[data-code]").evaluateAll(rows => rows.map(row => row.dataset.code)), codes);
      assert.equal(await page.locator('tbody[data-code] [data-state="completed"]').count(), 15);
      assert.equal(await page.locator("tbody[data-offer]:visible").count(), 0);
      const partial = page.locator('tbody[data-code="35061504"] [data-partial="true"]');
      assert.equal(await partial.locator("..").getAttribute("data-supplier"), "kramp");
      assert.match(await partial.innerText(), /3,45\s€[\s\S]*Esatto[\s\S]*Parziale/);
      await page.setViewportSize({ width: 390, height: 844 });
      for (const code of codes.slice(0, 2)) {
        await page.locator(`tbody[data-code="${code}"] [data-toggle]`).press("Enter");
        await page.locator(`tbody[data-offer="${code}"] [data-summary]`).click();
      }
      assert.equal(await page.locator('tbody[data-offer][data-open="true"]:visible').count(), 2);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await page.getByRole("button", { name: "Cancella risultati Playwright" }).click();
      assert.equal(await page.locator("tbody[data-code]").count(), 0);
      assert.equal(await input.inputValue(), codes.join("\n"));
      console.log("PASS Playwright single filters, folded diagnostics, promo details and five-code mobile batch");
    } else if (extension === "large") {
      await text("Versione " + pilotVersion);
      await input.fill([...codes, "0041"].join("\n"));
      assert.ok(await submit.isDisabled());
      await input.fill([...codes, codes[0]].join("\n"));
      const button = page.getByRole("button", { name: "Cerca 40 codici" });
      for (const mode of ["Finestra attuale", "Finestra separata"]) {
        await page.getByRole("radio", { name: mode }).check();
        for (const supplier of parts) requests[supplier].length = 0;
        await button.click();
        await text("Batch Chrome in corso");
        await page.locator('tbody [data-state="completed"]').first().waitFor({ timeout: 30000 });
        assert.equal(await page.locator("tbody[data-code]").count(), 40);
        await page.reload();
        await text("Batch Chrome in corso");
        await page.getByText("120 di 120 ricerche concluse").waitFor({ timeout: 360000 });
        assert.equal(await page.locator('tbody [data-state="completed"]').count(), 120);
        for (const supplier of parts) assert.deepEqual(requests[supplier], codes);
        assert.deepEqual(batches, []);
        assert.deepEqual(searches, []);
        console.log("PASS 40 references, 120 distinct tasks, progressive results and refresh in " + mode);
      }
    } else if (extension === "single") {
      const worker = context.serviceWorkers()[0];
      const read = () => worker.evaluate(async () =>
        JSON.parse((await chrome.storage.session.get("currentBatch")).currentBatch).batch);
      const verifyTecno = page.getByRole("button", { name: "Ricontrolla accesso Tecno Garden" });
      const rechecks = page.getByRole("button", { name: /^Ricontrolla accesso / });
      const reminder = page.getByText(/Dopo l’accesso premi «Ricontrolla»/);
      const loginLinks = page.getByRole("link", { name: /^Accedi a / });
      const tecnoCard = page.locator("label").filter({ has: supplier("Tecno") });
      await text("Non connesso");
      assert.equal(await rechecks.count(), 1);
      assert.ok(await reminder.isVisible());
      assert.equal(await loginLinks.count(), 1);
      await page.getByRole("link", { name: "Accedi a Tecno Garden" }).waitFor();
      await supplier("Kramp").uncheck();
      await supplier("Kramp").check();
      await session("Kramp", "authenticated");
      assert.deepEqual(visits, []); // reuse fresh positive evidence
      tecnoHome = `<header><input type="submit" value="LOGOUT" hidden>
        <span style="display:none">LOGOUT</span></header>
        <main>Catalogo pubblico. Per uscire seleziona LOGOUT.</main>`;
      await verifyTecno.click();
      await session("Tecno", "checking");
      await text("Verifica in corso…");
      await session("Tecno", "unknown");
      await text("Esito incerto");
      assert.equal(await loginLinks.count(), 0);
      assert.equal(await reminder.count(), 0);
      const time = tecnoCard.locator("time");
      const checkedAt = await time.getAttribute("datetime");
      assert.match(await time.innerText(), /^\d{2}:\d{2}:\d{2}$/);
      await verifyTecno.click();
      await session("Tecno", "checking");
      await session("Tecno", "unknown");
      assert.notEqual(await time.getAttribute("datetime"), checkedAt);
      tecnoHome = `<div><input placeholder="Clicca qui per cercare un articolo ...">
        <div>LISTINO</div><div>LOGOUT</div></div><main>Catalogo</main>`;
      await verifyTecno.click();
      await session("Tecno", "authenticated");
      // Re-selecting after the reuse interval exercises a fresh check without a manual button.
      async function reselectTecno() {
        await page.clock.fastForward(125_000);
        assert.equal(await rechecks.count(), 0);
        await supplier("Tecno").uncheck();
        await supplier("Tecno").check();
        await session("Tecno", "checking");
      }
      for (const header of [
        '<form action="/logout"><input type="submit" value="LOGOUT"></form>',
        '<div><span>LOGOUT</span><span>Account di prova</span></div>',
        '<div role="button" aria-label="Logout">⏻</div>',
        '<span hidden>LOGOUT</span><script>setTimeout(() => document.querySelector("span").hidden = false, 2200)</script>',
      ]) {
        tecnoHome = `<header><input placeholder="Clicca qui per cercare un articolo ...">
          <div>LISTINO</div>${header}</header>`;
        await reselectTecno();
        await session("Tecno", "authenticated");
        assert.equal(await loginLinks.count(), 0);
      }
      console.log("PASS Tecno Garden logout controls in header, including delayed rendering");
      tecnoHome = `<div><input placeholder="Cerca prodotto"><div>LISTINO</div></div>
        <header style="opacity:0"><button>LOGOUT</button></header><main>Guida <span>LOGOUT</span></main>`;
      await reselectTecno();
      await session("Tecno", "unknown");
      tecnoHome = '<header><input type="button" value="LOGOUT"></header><input type="password">';
      await verifyTecno.click();
      await session("Tecno", "login_required");
      tecnoHome = "<header><span>LOGOUT</span></header><main>Accesso negato</main>";
      await verifyTecno.click();
      await session("Tecno", "access_restricted");
      assert.equal(await loginLinks.count(), 0);
      assert.ok(await submit.isDisabled());
      await supplier("Tecno").uncheck();
      assert.ok(await submit.isEnabled());
      await supplier("Tecno").check();
      await session("Tecno", "access_restricted");
      tecnoHome = '<a>Accedi</a><script>setTimeout(() => document.querySelector("a").innerText = "Esci", 600)</script>';
      await verifyTecno.click();
      await session("Tecno", "authenticated");
      tecnoHome = undefined; // Session expires after the positive check.
      assert.deepEqual(requests.tecnogarden, []);
      console.log("PASS inconclusive sign-in, restriction, explicit recheck and transient login control");
      await supplier("Granit").check();
      await session("Granit", "authenticated");
      assert.deepEqual(visits, ["/e/home"]);
      assert.equal(await rechecks.count(), 0);
      assert.equal(await reminder.count(), 0);
      assert.ok(await submit.isEnabled());
      console.log("PASS connected suppliers need no manual check or reminder");
      await page.getByRole("radio", { name: "Finestra separata" }).check();
      await input.fill(query + "\n" + query);
      await submit.click();
      await text("Ricerca Chrome in corso");
      const tab = await worker.evaluate(async () => {
        for (let i = 0; i < 100; i++) {
          const tabs = await chrome.tabs.query({});
          const granit = tabs.find(t => t.url?.includes("/e/search"));
          if (granit) {
            const run = JSON.parse((await chrome.storage.session.get("currentBatch")).currentBatch);
            return { selected: granit.active, separate: granit.windowId !== run.owner.windowId,
              inExecution: granit.windowId === run.execution.windowId,
              otherSitesInactive: tabs.filter(t => t.url?.startsWith("https:") && t.id !== granit.id).every(t => !t.active) };
          }
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      });
      assert.deepEqual(tab, { selected: true, separate: true, inExecution: true, otherSitesInactive: true });
      await page.reload();
      await text("Ricerca Chrome terminata");
      await text("Tecno Garden: Accesso richiesto");
      await text("10,25 €");
      const filters = page.getByRole("combobox", { name: "Filtra per fornitore" });
      assert.equal(await filters.inputValue(), "");
      const kramp = page.locator('tbody[data-offer="KR-01"]');
      await filters.selectOption("kramp");
      await text("Solo suggerimenti.");
      assert.equal(await kramp.getAttribute("data-match"), "uncertain");
      assert.ok(await kramp.isVisible());
      await filters.selectOption("");
      assert.equal(await page.getByText("Solo suggerimenti.").count(), 0);
      assert.ok(!await kramp.isVisible());
      await page.getByRole("button", { name: /suggeriment.*da verificare/ }).click();
      assert.match(await kramp.locator("[data-summary]").innerText(), /3,45\s€/);
      assert.ok(await kramp.locator("[data-summary]").getByText("Promo").isVisible());
      await kramp.locator("[data-summary]").click();
      assert.equal(await kramp.getByText("Promo", { exact: true }).count(), 1);
      assert.match(await kramp.innerText(), /6,34\s€/);
      assert.doesNotMatch(await kramp.innerText(), /4,12\s€/);
      assert.equal(await page.locator('tbody[data-offer="GR-123"]').getByText("Promo").count(), 0);
      console.log("PASS Kramp product fallback and promotional badge in the summary and expanded offer");
      await filters.selectOption("granit");
      assert.equal(await filters.inputValue(), "granit");
      assert.equal(await page.getByText("Tecno Garden: Accesso richiesto").count(), 0);
      assert.equal(await page.getByRole("button", { name: /Riprova ricerca/ }).count(), 0);
      const offer = page.locator('tbody[data-offer="GR-123"]');
      const toggle = offer.locator("[data-expand]");
      const product = offer.getByRole("link", { name: /Apri risultati su Granit/ });
      assert.ok(await toggle.isVisible());
      assert.ok(await product.isVisible());
      await toggle.press("Enter");
      await product.waitFor();
      await text("14,50 €");
      await page.setViewportSize({ width: 390, height: 840 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await toggle.click();
      assert.ok(await product.isVisible());
      await page.setViewportSize({ width: 1280, height: 850 });
      await filters.selectOption("");
      await text("Tecno Garden: Accesso richiesto");
      console.log("PASS supplier filters, compact rows, keyboard expansion, price details and narrow viewport");
      const before = await read();
      assert.equal(before.tasks.filter(t => t.state === "completed").length, 3);
      assert.equal(await page.locator('[data-session="authenticated"]').count(), 3);
      assert.equal(await loginLinks.count(), 1);
      await session("Tecno", "login_required");
      signedOut = false;
      await verifyTecno.click();
      await session("Tecno", "authenticated");
      assert.equal(await rechecks.count(), 0);
      assert.equal(await reminder.count(), 0);
      assert.deepEqual(await read(), before);
      assert.equal(await loginLinks.count(), 0);
      const retry = page.getByRole("button", { name: /Riprova ricerca/ });
      assert.ok(await retry.isDisabled());
      await page.getByRole("checkbox", { name: /Confermo/ }).check();
      await retry.click();
      await page.locator('tbody[data-offer="TK-01"]').waitFor();
      await text("Ricerca Chrome terminata");
      const after = await read();
      assert.deepEqual(after.tasks.slice(1), before.tasks.slice(1));
      assert.equal(after.batchId, before.batchId);
      assert.equal(after.tasks.filter(t => t.state === "completed").length, 4);
      assert.ok(parts.every(id => requests[id].length === 1 && requests[id][0] === query));
      assert.equal(visits.filter(path => path === "/e/search").length, 1);
      assert.deepEqual([...searches, ...batches], []);
      console.log("PASS single code, separate Granit active, refresh, recheck, explicit retry without repeating the other three");
      const visitCount = visits.length;
      await page.reload();
      await text("Ricerca Chrome terminata");
      await session("Tecno", "authenticated");
      assert.equal(await page.locator("tbody[data-offer]").count(), 3);
      assert.equal(await page.locator('tbody[data-match="uncertain"]:visible').count(), 0);
      await filters.selectOption("granit");
      assert.equal(await page.locator("tbody[data-offer]:visible").count(), 1);
      await filters.selectOption("");
      await page.clock.fastForward(125_000);
      assert.equal(await page.getByText("Connesso", { exact: true }).count(), 4);
      assert.equal(await rechecks.count(), 0);
      assert.equal(await reminder.count(), 0);
      assert.equal(await loginLinks.count(), 0);
      assert.equal(visits.length, visitCount);
      console.log("PASS previous checks stay visible beyond two minutes with no automatic visits");
      holdKramp = true;
      const pagesBefore = context.pages().length;
      const granitRequest = context.waitForEvent("request", r => r.url().includes("/e/search?"));
      await submit.click();
      await granitRequest;
      await page.getByRole("button", { name: "Annulla ricerca" }).click();
      await text("Ricerca Chrome annullata");
      for (let i = 0; i < 50 && context.pages().length !== pagesBefore; i++) await page.waitForTimeout(100);
      assert.equal(context.pages().length, pagesBefore);
      assert.ok((await read()).tasks.some(t => t.state === "cancelled"));
      console.log("PASS single-code cancellation");
    } else if (extension === "login") {
      await text("Versione " + pilotVersion);
      await input.fill(codes.join("\n"));
      await page.getByRole("radio", { name: "Finestra separata" }).check();
      await submit.click();
      await text("Batch Chrome in corso");
      const worker = context.serviceWorkers()[0];
      const read = () => worker.evaluate(async () =>
        JSON.parse((await chrome.storage.session.get("currentBatch")).currentBatch).batch);
      await page.locator('tbody [data-state="intervention"]').first().waitFor();
      await text("Tecno Garden in pausa.");
      await page.reload();
      const resume = page.getByRole("button", { name: "Riprendi ricerca" });
      await resume.waitFor({ timeout: 70000 });
      const before = await read();
      const tecno = b => b.tasks.filter(t => t.supplier === "tecnogarden");
      assert.deepEqual(tecno(before).map(t => t.state), ["intervention", ...Array(4).fill("suspended")]);
      assert.equal(before.tasks.filter(t => t.state === "completed").length, 10);
      assert.deepEqual(requests.tecnogarden, []);
      signedOut = false;
      await page.getByRole("checkbox", { name: /Ho verificato/ }).check();
      await resume.click();
      await page.getByText("Batch Chrome terminato", { exact: true }).waitFor({ timeout: 70000 });
      const resumed = await read();
      assert.deepEqual(tecno(resumed)[0], tecno(before)[0]);
      assert.equal(resumed.tasks.filter(t => t.state === "completed").length, 14);
      assert.equal(tecno(resumed)[1].reply.outcome.products.length, 1);
      assert.deepEqual(requests.tecnogarden, codes.slice(1));
      const row = page.locator("tbody[data-code]").first();
      await row.locator("[data-toggle]").click();
      const retry = row.getByRole("button", { name: /Riprova ricerca .*Tecno Garden .*698369/ });
      assert.ok(await retry.isVisible());
      assert.ok(!await row.getByText("Esito tecnico: Modulo di accesso visibile").isVisible());
      await row.getByText("Dettagli tecnici", { exact: true }).click();
      await text("Esito tecnico: Modulo di accesso visibile");
      assert.ok(await retry.isDisabled());
      await row.getByRole("checkbox", { name: /Confermo/ }).check();
      await page.setViewportSize({ width: 390, height: 840 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await retry.click();
      await text("Batch Chrome in corso");
      await page.reload();
      await page.locator('tbody [data-state="completed"]').nth(14).waitFor({ timeout: 30000 });
      await text("15 di 15 ricerche concluse");
      const after = await read();
      assert.equal(after.batchId, before.batchId);
      assert.equal(after.executionMode, "separate");
      assert.deepEqual(after.tasks.slice(1), resumed.tasks.slice(1));
      assert.equal(after.tasks[0].reply.outcome.products[0].references, codes[0]);
      assert.deepEqual(requests.tecnogarden, [...codes.slice(1), codes[0]]);
      assert.deepEqual(requests.errezeta, codes);
      assert.deepEqual(requests.kramp, codes);
      assert.equal(await page.locator('tbody [data-state="completed"]').count(), 15);
      assert.equal(await page.getByRole("button", { name: /Riprova ricerca/, includeHidden: true }).count(), 0);
      await session("Tecno", "authenticated");
      assert.equal(await page.getByRole("link", { name: /^Accedi a / }).count(), 0);
      await row.locator("[data-toggle]").click();
      await row.locator("tbody[data-offer] [data-summary]").click();
      await row.getByRole("link", { name: /Apri prodotto/ }).waitFor();
      assert.deepEqual([...batches, ...searches], []);
      console.log("PASS Tecno Garden 698369 retry after login, separate window, two refreshes, other 14 results unchanged");
    } else if (extension === "granit-batch") {
      await text("Versione " + pilotVersion);
      await supplier("Granit").check();
      await session("Granit", "authenticated");
      await input.fill(codes.slice(0, 2).join("\n"));
      assert.ok(await submit.isDisabled());
      await text("Per cercare più codici con Granit scegli «Finestra separata» o deseleziona Granit.");
      await page.getByRole("radio", { name: "Finestra separata" }).check();
      await text("Batch Granit sperimentale.");
      const worker = context.serviceWorkers()[0];
      const read = () => worker.evaluate(async () =>
        JSON.parse((await chrome.storage.session.get("currentBatch")).currentBatch).batch);
      const finished = () => page.getByText("Batch Chrome terminato", { exact: true }).waitFor({ timeout: 125_000 });
      const clean = async () => {
        for (let i = 0; i < 50 && context.pages().some(tab => tab.url().startsWith("https:") ||
          tab.url().startsWith("chrome-extension:")); i++) await page.waitForTimeout(100);
        assert.ok(!context.pages().some(tab => tab.url().startsWith("https:") || tab.url().startsWith("chrome-extension:")));
      };
      for (const n of [2, 5, 10]) {
        const selected = codes.slice(0, n);
        slowGranitCode = n === 5 ? selected[0] : undefined;
        granitVisits.length = 0;
        for (const id of parts) requests[id].length = 0;
        await input.fill([...selected, selected[0]].join("\n"));
        await page.getByRole("button", { name: `Cerca ${n} codici` }).click();
        await text("Batch Chrome in corso");
        if (n === 5) await page.reload();
        await finished();
        await clean();
        const batch = await read();
        assert.equal(batch.executionMode, "separate");
        assert.equal(batch.tasks.length, 4 * n);
        assert.ok(batch.tasks.every(t => t.state === "completed"));
        assert.equal(await page.locator('tbody[data-code] [data-state="completed"]').count(), 4 * n);
        for (const id of parts) assert.deepEqual(requests[id], selected);
        assert.deepEqual(granitVisits.map(v => v.code), selected);
        assert.ok(granitVisits.every(v => v.separate && v.granit && v.activeCount === 1));
        assert.equal(new Set(granitVisits.map(v => v.tabId)).size, n);
        assert.equal(new Set(granitVisits.map(v => v.windowId)).size, 1);
        for (const [i, task] of batch.tasks.filter(t => t.supplier === "granit").entries()) {
          const [product] = task.reply.outcome.products;
          assert.equal(task.query, selected[i]);
          assert.equal(product.references, task.query);
          assert.match(product.listPriceLabel, new RegExp(`${14 + i},50`));
          assert.match(product.customerPriceLabel, new RegExp(`${10 + i},25`));
          assert.match(product.availabilityText, /magazzino/);
        }
        if (slowGranitCode) {
          const row = page.locator(`tbody[data-code="${slowGranitCode}"]`);
          await row.locator("[data-toggle]").click();
          const first = row.locator('tbody[data-offer="GR-123"]');
          assert.match(await first.locator("[data-summary]").innerText(), /Disponibile[\s\S]*10,25\s€/);
          await first.locator("[data-summary]").click();
          assert.match(await first.innerText(), /magazzino[\s\S]*14,50\s€/);
          assert.match(await row.locator('tbody[data-offer="GR-456"] [data-summary]').innerText(), /33,00\s€/);
          console.log("PASS delayed Granit net price and stock stay with their own card after a batch refresh");
        }
        console.log(`PASS Granit selected in one dedicated window, ${4 * n} distinct results with matching references and prices`);
      }
      for (const site of ["Tecno", "Errezeta", "Kramp"]) await supplier(site).uncheck();
      await input.fill(codes.slice(0, 3).join("\n"));
      omitGranitPrices.add(codes[0]);
      omitGranitPrices.add(codes[1]);
      granitVisits.length = 0;
      await submit.click();
      await text("Batch Chrome in corso");
      await finished();
      await clean();
      assert.equal(await page.getByRole("button", { name: "Riprendi ricerca" }).count(), 0);
      await page.getByText(/1 completa · 2 parziali/).waitFor();
      const continued = await read();
      assert.deepEqual(continued.tasks.map(t => t.state), ["completed", "completed", "completed"]);
      assert.ok(!continued.cleanupUnverified);
      assert.deepEqual(granitVisits.map(v => v.code), codes.slice(0, 3));
      assert.equal(new Set(granitVisits.map(v => v.windowId)).size, 1);
      assert.equal(new Set(granitVisits.map(v => v.tabId)).size, 3);
      for (const [i, task] of continued.tasks.entries()) {
        const [product] = task.reply.outcome.products;
        assert.equal(product.references, codes[i]);
        if (i < 2) assert.equal(product.customerPriceLabel, undefined);
        else assert.match(product.customerPriceLabel, /12,25/);
      }
      const partialCode = page.locator(`tbody[data-code="${codes[0]}"]`);
      await partialCode.locator(':scope [data-partial="true"]').click();
      await partialCode.getByText("Prezzo netto non rilevato per 1 offerta.", { exact: true }).waitFor();
      const priceDetail = partialCode.getByText("Prezzo netto non rilevato per 1 offerta. Controlla i prezzi su Granit.", { exact: true });
      assert.equal(await priceDetail.count(), 1);
      assert.ok(!await priceDetail.isVisible());
      await partialCode.getByText("Dettagli tecnici", { exact: true }).click();
      await priceDetail.waitFor();
      console.log("PASS consecutive unpriced Granit results remain partial and the next code runs automatically");
      await input.fill(codes[0]);
      await submit.click();
      // The unpriced lookup waits up to 12 seconds for the commercial fields.
      await page.getByText("Ricerca Chrome terminata", { exact: true }).waitFor({ timeout: 30_000 });
      assert.ok((await read()).cleanupUnverified);
      await context.pages().find(tab => tab.url().includes("granit-parts.it/e/search")).close();
      omitGranitPrices.clear();
      await clean();
      console.log("PASS a single unpriced Granit lookup retains its tab for inspection");
      await input.fill(codes.slice(0, 2).join("\n"));
      granitVisits.length = 0;
      await submit.click();
      await text("Batch Chrome in corso");
      // Take the foreground during the two-second gap between Granit codes.
      const personal = await worker.evaluate(async () => {
        for (let i = 0; i < 150; i++) {
          const run = JSON.parse((await chrome.storage.session.get("currentBatch")).currentBatch);
          if (run.batch.tasks[0].state === "completed" && run.batch.tasks[1].state === "pending") {
            return chrome.tabs.create({ windowId: run.execution.windowId, active: true, url: "about:blank" });
          }
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      });
      assert.ok(personal);
      await text("Ricerca in pausa");
      assert.equal(granitVisits.length, 1);
      const before = await read();
      assert.deepEqual(before.tasks.map(t => t.state), ["completed", "suspended"]);
      assert.match(await page.locator('tbody [data-state="suspended"]').innerText(), /Da riprendere/);
      assert.ok(await page.getByRole("button", { name: "Riprendi ricerca" }).isDisabled());
      assert.ok(await worker.evaluate(async id => (await chrome.tabs.get(id)).active, personal.id));
      await worker.evaluate(id => chrome.tabs.remove(id), personal.id);
      await page.getByRole("checkbox", { name: /Ho verificato/ }).check();
      await page.getByRole("button", { name: "Riprendi ricerca" }).click();
      await finished();
      assert.deepEqual((await read()).tasks[0], before.tasks[0]);
      assert.deepEqual(granitVisits.map(v => v.code), codes.slice(0, 2));
      assert.notEqual(granitVisits[0].windowId, granitVisits[1].windowId);
      await clean();
      console.log("PASS Granit leaves a newly selected personal tab alone between lookups");
      granitVisits.length = 0;
      await input.fill(codes.slice(0, 3).join("\n"));
      const second = context.waitForEvent("request", r => r.url().includes("/e/search?q=" + codes[1]));
      await submit.click();
      await second;
      await page.getByRole("button", { name: "Annulla batch" }).click();
      await text("Batch Chrome annullato");
      await clean();
      assert.deepEqual((await read()).tasks.map(t => t.state), ["completed", "cancelled", "cancelled"]);
      assert.deepEqual(granitVisits.map(v => v.code), codes.slice(0, 2));
      assert.deepEqual([...batches, ...searches], []);
      console.log("PASS Granit batch cancellation retains completed results and closes working tabs");
    } else if (extension === "window") {
      await text("Versione " + pilotVersion);
      await testExecutionWindow({
        page, context, codes, requests,
        hold(value) { holdKramp = value; },
        expire(value) { expireErrezeta = value; },
      });
      assert.deepEqual(batches, []);
      assert.deepEqual(searches, []);
    } else if (extension === "batch") {
      await text("Versione " + pilotVersion);
      const originalPages = context.pages();
      const pagesBefore = originalPages.length;
      const checks = sessions;
      await input.fill([...codes, query].join("\n"));
      assert.ok(await page.getByRole("radio", { name: "Finestra attuale" }).isChecked());
      await page.getByRole("button", { name: "Cerca 10 codici" }).click();
      await text("Batch Chrome in corso");
      const rows = page.locator("tbody[data-code]");
      assert.equal(await rows.count(), 10);
      await rows.first().locator("[data-toggle]").click();
      await text("Tecno Garden: Nessun risultato");
      assert.ok(await method("deterministic").isDisabled());
      await page.setViewportSize({ width: 390, height: 840 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.setViewportSize({ width: 1280, height: 850 });
      const batchId = await page.evaluate(() => sessionStorage.getItem("ricambi.chrome.batch"));
      const send = (target, message) => target.evaluate(({ id, message }) =>
        chrome.runtime.sendMessage(id, { protocolVersion: 1, requestId: crypto.randomUUID(), ...message }),
        { id: CHROME_EXTENSION_ID, message });
      assert.equal((await send(page, { type: "LOOKUP_KRAMP", partNumber: query })).outcome.status, "busy");
      const peer = await context.newPage();
      await probe(peer);
      assert.equal((await send(peer, { type: "CANCEL_BATCH", batchId })).ok, false);
      await peer.close();
      await page.reload();
      await text("Batch Chrome in corso");
      assert.equal(await input.inputValue(), codes.join("\n"));
      assert.ok(await method("chrome_extension").isChecked());
      await page.getByText("30 di 30 ricerche concluse").waitFor({ timeout: 115_000 });
      const snapshot = await send(page, { type: "GET_BATCH_STATUS", batchId });
      assert.equal(snapshot.batch.executionMode, undefined);
      assert.ok(!context.pages().some(tab => tab.url().endsWith("/progress.html")));
      assert.deepEqual(snapshot.batch.tasks.filter(task => task.state !== "completed"), []);
      assert.equal(await rows.locator('[data-state="completed"]').count(), 30);
      for (const supplier of parts) assert.deepEqual(requests[supplier], codes);
      assert.equal(context.pages().length, pagesBefore);
      assert.equal(sessions, checks);
      console.log("PASS 30 independent Chrome tasks, deduplication, progressive UI, cross-tab denial, refresh and cleanup");
      await page.getByRole("button", { name: "Cancella risultati Chrome" }).click();
      await page.getByText("Batch Chrome terminato").waitFor({ state: "hidden" });
      assert.equal((await send(page, { type: "GET_BATCH_STATUS", batchId })).ok, false);
      holdKramp = true;
      await input.fill(codes.slice(0, 3).join("\n"));
      await submit.click();
      await rows.first().locator("[data-toggle]").click();
      await text("Tecno Garden: Nessun risultato");
      await page.getByRole("button", { name: "Annulla batch" }).click();
      await text("Batch Chrome annullato");
      assert.ok(await rows.locator('[data-state="cancelled"]').count() > 0);
      await text("Tecno Garden: Nessun risultato");
      const cancellationId = await page.evaluate(() => sessionStorage.getItem("ricambi.chrome.batch"));
      const cancelled = await send(page, { type: "GET_BATCH_STATUS", batchId: cancellationId });
      await page.waitForTimeout(1400);
      assert.deepEqual((await send(page, { type: "GET_BATCH_STATUS", batchId: cancellationId })).batch, cancelled.batch);
      assert.ok(originalPages.every(p => context.pages().includes(p)));
      assert.equal(context.pages().length, pagesBefore);
      assert.deepEqual(batches, []);
      assert.deepEqual(searches, []);
      console.log("PASS cancel active background tasks with prior results retained and no server execution");

      expireErrezeta = true;
      const beforeExpiry = requests.errezeta.length;
      await supplier("Kramp").uncheck();
      await submit.click();
      await text("Batch Chrome in corso");
      await page.getByText("5 di 6 ricerche concluse").waitFor({ timeout: 35_000 });
      assert.equal(await rows.locator('[data-state="completed"]').count(), 4);
      assert.equal(await rows.locator('[data-state="intervention"]').count(), 1);
      assert.deepEqual(requests.errezeta.slice(beforeExpiry), codes.slice(0, 2));
      assert.equal(await rows.locator('[data-state="suspended"]').count(), 1);
      await rows.nth(1).locator("[data-toggle]").click();
      await text("Errezeta Garden: Accesso richiesto");
      await rows.nth(1).getByText("Tecno Garden: Nessun risultato", { exact: true }).waitFor();
      assert.equal(context.pages().length, pagesBefore);
      console.log("PASS Errezeta login expires mid-batch, Tecno Garden finishes independently");
      expireErrezeta = false;
      const prior = requests.tecnogarden.length;
      await page.getByRole("checkbox", { name: /Ho verificato/ }).check();
      await page.getByRole("button", { name: "Riprendi ricerca" }).click();
      await text("Batch Chrome in corso");
      await page.getByText("Batch Chrome terminato", { exact: true }).waitFor({ timeout: 35000 });
      assert.deepEqual(requests.errezeta.slice(beforeExpiry), codes.slice(0, 3));
      assert.equal(requests.tecnogarden.length, prior);
      assert.equal(await rows.locator('[data-state="completed"]').count(), 5);
      const current = await page.evaluate(() => sessionStorage.getItem("ricambi.chrome.batch"));
      const updated = await send(page, { type: "GET_BATCH_STATUS", batchId: current });
      const same = await send(page, { type: "GET_BATCH_STATUS", batchId: current, revision: updated.batch.revision });
      assert.equal(same.type, "BATCH_UNCHANGED");
      assert.ok(!("batch" in same));
      console.log("PASS revision-only status and explicit login recovery for never-started work");
      await rows.nth(1).getByRole("checkbox", { name: /Confermo/ }).check();
      await rows.nth(1).getByRole("button", { name: /Riprova ricerca/ }).click();
      await rows.locator('[data-state="completed"]').nth(5).waitFor();
      await text("6 di 6 ricerche concluse");
      assert.deepEqual(requests.errezeta.slice(beforeExpiry), [...codes.slice(0, 3), codes[1]]);
      assert.equal(requests.tecnogarden.length, prior);
      console.log("PASS explicit retry of just the Errezeta login result in the current window");

      await supplier("Kramp").check();
      await supplier("Tecno").uncheck();
      await supplier("Errezeta").uncheck();
      const beforeStop = requests.kramp.length;
      await submit.click();
      await text("Batch Chrome in corso");
      const abandoned = context.pages().find(p => !originalPages.includes(p)) ??
        await context.waitForEvent("page");
      await abandoned.waitForURL(/kramp.com.*search/);
      // The ephemeral DNS-disabled browser only runs this extension. Terminate
      // its MV3 worker with the first search in flight. UI polling wakes it.
      const cdp = await context.newCDPSession(page);
      await cdp.send("ServiceWorker.enable");
      await cdp.send("ServiceWorker.stopAllWorkers");
      await cdp.detach();
      await text("Batch Chrome interrotto");
      assert.equal(await rows.locator('[data-state="interrupted"]').count(), 1);
      assert.equal(await rows.locator('[data-state="suspended"]').count(), 2);
      assert.equal(requests.kramp.length, beforeStop + 1);
      assert.equal(abandoned.isClosed(), false);
      await abandoned.close();
      console.log("PASS Chromium worker termination leaves spent claim untouched and suspends unstarted work");

      await submit.click();
      await text("Batch Chrome in corso");
      const worker = context.serviceWorkers()[0];
      const id = await page.evaluate(() => sessionStorage.getItem("ricambi.chrome.batch"));
      await page.close();
      await worker.evaluate(async () => {
        for (let i = 0; i < 100; i++) {
          if (!(await chrome.storage.session.get("currentBatch")).currentBatch) return;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error("Uncleared orphan");
      });
      const reopened = await context.newPage();
      await reopened.goto(app);
      assert.equal((await send(reopened, { type: "GET_BATCH_STATUS", batchId: id })).ok, false);
      console.log("PASS app tab closure clears current-window batch and denies reattachment");
    } else {
      await text("Versione " + pilotVersion);
      await text("Abilita Tecno Garden");
      assert.ok(await submit.isDisabled());
      await page.setViewportSize({ width: 390, height: 840 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.setViewportSize({ width: 1280, height: 850 });
      const checks = sessions;
      await supplier("Tecno").uncheck();
      await supplier("Granit").check();
      await text("Lascia Granit in primo piano");
      await input.fill(query + "\n123");
      assert.ok(await method("chrome_extension").isChecked() && await submit.isDisabled());
      await input.fill(query);
      await session("Granit", "authenticated");
      assert.deepEqual(visits, ["/e/home"]);
      visits.length = 0;
      const pagesBefore = context.pages().length;
      await submit.click();
      await text("Ricerca Chrome in corso");
      assert.ok(await method("deterministic").isDisabled());
      await page.getByRole("link", { name: "Apri Errezeta Garden" }).waitFor();
      await text("Ricerca Chrome terminata");
      await page.getByText(/Risultato parziale · /).first().waitFor();
      await text("Kramp: Nessun risultato");
      await text("Filtro di prova");
      await text("10,25 €");
      assert.deepEqual(visits.sort(), ["/", "/shop-it/it", "/shop-it/it/search/" + query, "/e/home", "/e/search"].sort());
      assert.equal(sessions, checks);
      assert.equal(searches.length, 0);
      assert.equal(context.pages().length, pagesBefore);
      await method("deterministic").check();
      assert.ok(!await supplier("Tecno").isChecked());
      assert.ok(!await supplier("Granit").isChecked());
      assert.equal(await input.inputValue(), query);
      await session("Errezeta", "authenticated");
      await probe(page);
      assert.equal(await page.evaluate(() => window.probeActive), false);
      assert.equal(await page.evaluate(() => window.noBatchGesture.ok), false);
      assert.equal(await page.evaluate(() => window.noSingleGesture.ok), false);
      assert.equal(await page.evaluate(() => window.noSessionGesture.status), "unavailable");
      assert.equal(await page.evaluate(() => window.automatic.granted), false);
      assert.equal(await page.evaluate(() => window.noGesture.granted), false);
      await page.locator("#missing").click();
      await page.waitForFunction(() => window.missingResult);
      assert.deepEqual(await page.evaluate(() => window.missingResult.map(t => t.state)), ["intervention", "intervention"]);
      assert.equal(await page.evaluate(() => window.missingResult[0].reply.outcome.status), "permission_denied");
      await page.locator("#missing").click();
      await page.waitForFunction(() => window.rejected);
      assert.equal(visits.length, 5);
      console.log("PASS batch gesture, missing site permission and duplicate start rejection without opening a tab");
      await page.locator("#enable").click();
      await page.waitForFunction(() => window.enabled);
      assert.equal(await page.evaluate(() => window.enabled.granted), true);
      await page.locator("#compare").click();
      await page.waitForFunction(() => window.manual);
      assert.equal(await page.evaluate(() => window.manual.granted), true);
      const lookup = { type: "LOOKUP_GRANIT", requestId: "manual:granit", partNumber: query, foreground: true };
      const peer = await context.newPage();
      await probe(peer);
      const send = (target, message) => target.evaluate(message => window.send(message), message);
      assert.equal((await send(peer, lookup)).outcome.status, "busy");
      assert.equal((await send(page, { ...lookup, partNumber: "998" })).outcome.status, "busy");
      assert.equal((await send(page, { ...lookup, foreground: undefined })).outcome.status, "busy");
      assert.equal((await send(page, { type: "LOOKUP_ERREZETA", requestId: "manual:errezeta", partNumber: query })).outcome.status, "busy");
      assert.equal(visits.length, 5);
      console.log("PASS comparison requires a gesture and remains bound to the document, code, supplier and foreground");
      console.log("PASS three parallel Chrome suppliers, permission gating, mixed outcomes, no Playwright polling");
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error({ errors, requests, visits, body: await context.pages().at(-1)?.locator("body").innerText({ timeout: 1000 }).catch(() => "") });
    throw error;
  } finally {
    await context.close();
  }
}

async function run() {
  if (process.argv.includes("--playwright-only")) return fixture(false);
  const singleOnly = process.argv.includes("--single-only");
  const windowsOnly = process.argv.includes("--windows-only");
  const largeOnly = process.argv.includes("--large-only");
  const granitOnly = process.argv.includes("--granit-batch-only");
  if (largeOnly) assert.equal(CHROME_BATCH_LIMIT, 40, "Build both pilot artifacts with pilotBatchLimit 40 first");
  if (!singleOnly && !windowsOnly && !largeOnly && !granitOnly) await fixture(false);
  await cp(pilot, directory, { recursive: true });
  const path = join(directory, "manifest.json");
  const manifest = JSON.parse(await readFile(path, "utf8"));
  manifest.permissions.push("scripting");
  manifest.optional_permissions = ["webRequest"];
  manifest.host_permissions = manifest.optional_host_permissions.filter(origin => !origin.includes("tecnogarden"));
  manifest.optional_host_permissions = manifest.optional_host_permissions.filter(origin => origin.includes("tecnogarden"));
  await writeFile(path, JSON.stringify(manifest));
  if (!windowsOnly && !largeOnly && !granitOnly) await fixture(true);
  manifest.permissions.push(...manifest.optional_permissions);
  manifest.host_permissions.push(...manifest.optional_host_permissions);
  delete manifest.optional_permissions;
  delete manifest.optional_host_permissions;
  await writeFile(path, JSON.stringify(manifest));
  if (!largeOnly && !windowsOnly && !granitOnly) await fixture("single");
  if (!singleOnly && !windowsOnly && !largeOnly) await fixture("granit-batch");
  if (largeOnly) await fixture("large");
  else if (!singleOnly && !granitOnly) {
    if (!windowsOnly) await fixture("batch");
    await fixture("login");
    await fixture("window");
  }
}

try {
  await run();
} finally {
  await rm(directory, { recursive: true, force: true });
}
