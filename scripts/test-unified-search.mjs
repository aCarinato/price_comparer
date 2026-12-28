import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { CHROME_EXTENSION_ID } from "../lib/extension/config.ts";
import { COMPARISON_VERSION } from "../lib/providers/capabilities.ts";

const app = "http://127.0.0.1:3000";
const query = "00698369";
const parts = ["tecnogarden", "errezeta", "kramp"];
const now = "2026-12-28T15:00:00Z";
const pilot = resolve("extension/.output/chrome-mv3-pilot");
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
  let sessions = 0;
  let job;
  const html = (route, body) => route.fulfill({ contentType: "text/html; charset=utf-8", body });
  try {
    // Serve only the static Next build. No API request reaches a real server or saved login.
    await context.route("**/*", async route => {
      const request = route.request();
      const { origin, pathname, searchParams } = new URL(request.url());
      if (origin === app) {
        if (pathname === "/") return html(route, home);
        if (pathname === "/probe") return html(route, `
          <button id="enable">Abilita</button><button id="compare">Autorizza</button>
          <script>
            window.send = message => chrome.runtime.sendMessage("${CHROME_EXTENSION_ID}", { protocolVersion: 1, ...message });
            const compare = requestId => send({ type: "AUTHORIZE_COMPARISON", suppliers: ["kramp", "granit"],
              partNumber: "${query}", requestId });
            const enable = requestId => send({ type: "ENABLE_SUPPLIER", supplier: "granit", requestId });
            compare("automatic").then(async response => {
              window.automatic = response;
              window.noGesture = await enable("auto-enable");
            });
            document.querySelector("#enable").onclick = () => enable("site-enable").then(response => window.enabled = response);
            document.querySelector("#compare").onclick = () => compare("manual").then(response => window.manual = response);
          </script>`);
        if (pathname.startsWith("/_next/static/")) return route.fulfill({ path: ".next/" + pathname.slice(7) });
        if (pathname === "/favicon.ico") return route.fulfill({ status: 204 });
        if (pathname === "/api/auth-sessions") {
          sessions++;
          return route.fulfill({ json: { suppliers: parts.map(supplier => ({
            supplier, status: "idle", configured: true, validity: "valid", message: "",
          })) } });
        }
        if (pathname === "/api/search") {
          const data = request.postDataJSON();
          searches.push(data);
          await new Promise(resolve => setTimeout(resolve, 300));
          return route.fulfill({ json: noMatches(data.partNumber, data.suppliers, data.method) });
        }
        if (pathname === "/api/batch-search") {
          batches.push(request.method());
          if (request.method() === "POST") {
            const { suppliers, partNumbers, method } = request.postDataJSON();
            job = { id: "fixture", status: "running", suppliers, partNumbers, totalCount: 2, completedCount: 1,
              responses: [noMatches(partNumbers[0], suppliers, method)] };
          } else if (request.method() === "DELETE") job.status = "cancelling";
          else if (job.status === "cancelling") job.status = "cancelled";
          return route.fulfill({ json: { job } });
        }
      }
      if (extension && request.method() === "GET" && request.isNavigationRequest()) {
        visits.push(pathname);
        if (origin === "https://errezetagarden.com" && pathname === "/") {
          return html(route, '<header><a href="/login">Accedi</a></header><main>Catalogo</main>');
        }
        if (origin === "https://www.kramp.com") {
          const signedIn = '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"isLoggedIn":true}}}</script>';
          if (pathname === "/shop-it/it") return html(route, signedIn + "<main>Catalogo</main>");
          if (pathname === "/shop-it/it/search/" + query) {
            return html(route, signedIn + `<main><p>Purtroppo! Non abbiamo trovato risultati per la ricerca “${query}”.</p></main>`);
          }
        }
        if (origin === "https://www.granit-parts.it") {
          const account = "<header><granit-menu><strong>Il Mio GRANIT</strong><div>1000001 (1000001)</div></granit-menu></header>";
          if (pathname === "/e/home") return html(route, account + '<input type="search" placeholder="Cerca prodotto">');
          if (pathname === "/e/search" && searchParams.get("q") === query) {
            return html(route, account + `<main>
              <h1>Risultati per „${query}“ <span>(1 risultati)</span></h1>
              <article><h2>Filtro di prova</h2><p>Codice: GR-123</p><p>Rif. orig.: ${query}</p>
              <div>14,50 € Lordo</div><div>10,25 € Netto</div>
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
    await page.goto(app);
    await page.bringToFront();
    const method = value => page.locator(`input[name="method"][value="${value}"]`);
    const supplier = name => page.getByRole("checkbox", { name: new RegExp("^" + name) });
    const text = value => page.getByText(value, { exact: true }).first().waitFor();
    const input = page.locator("#part-number");
    const submit = page.locator('button[type="submit"]');
    await text("Accesso attivo");
    await input.fill(query);
    assert.ok(await supplier("Granit").isDisabled());
    await method("chrome_extension").check();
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
      await method("deterministic").check();
      assert.ok(await supplier("Kramp").isChecked());
      await submit.click();
      await page.getByRole("button", { name: "Annulla batch" }).click();
      await text("Ricerca multipla annullata");
      assert.deepEqual(batches, ["POST", "DELETE", "GET"]);
      assert.deepEqual(job.partNumbers, [query, "35061504"]);
      await input.fill(query);
      await method("agent").check();
      await submit.evaluate(button => {
        button.form.requestSubmit();
        button.form.requestSubmit();
      });
      await text("Nessun risultato");
      assert.deepEqual(searches, [{ method: "agent", agentModel: "gpt-6-astra", suppliers: parts.slice(0, 2), partNumber: query }]);
      await method("deterministic").check();
      await supplier("Errezeta").uncheck();
      await submit.click();
      await text("Metodo: Playwright");
      assert.equal(searches.length, 2);
      assert.deepEqual(searches[1].suppliers, ["tecnogarden", "kramp"]);
      assert.equal(searches[1].method, "deterministic");
      assert.equal(await input.inputValue(), query);
      console.log("PASS missing extension, local methods, supplier choices, reference, overlap and batch cancellation");
    } else {
      await text("Versione " + COMPARISON_VERSION);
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
      assert.deepEqual(visits, []);
      const pagesBefore = context.pages().length;
      await submit.click();
      await page.getByRole("link", { name: "Apri Errezeta Garden" }).waitFor();
      assert.ok(await method("deterministic").isDisabled());
      await page.getByRole("heading", { name: /Risultato parziale/ }).waitFor({ timeout: 45_000 });
      await text("Kramp: Nessun risultato");
      await text("Filtro di prova");
      await text("10,25 €");
      assert.deepEqual(visits, ["/", "/shop-it/it", "/shop-it/it/search/" + query, "/e/home", "/e/search"]);
      assert.equal(sessions, checks);
      assert.equal(searches.length, 0);
      assert.equal(context.pages().length, pagesBefore);
      await method("deterministic").check();
      assert.ok(!await supplier("Tecno").isChecked());
      assert.ok(!await supplier("Granit").isChecked());
      assert.equal(await input.inputValue(), query);
      await text("Gestione accessi");
      await page.goto(app + "/probe");
      await page.waitForFunction(() => window.noGesture);
      assert.equal(await page.evaluate(() => window.automatic.granted), false);
      assert.equal(await page.evaluate(() => window.noGesture.granted), false);
      await page.locator("#enable").click();
      await page.waitForFunction(() => window.enabled);
      assert.equal(await page.evaluate(() => window.enabled.granted), true);
      await page.locator("#compare").click();
      await page.waitForFunction(() => window.manual);
      assert.equal(await page.evaluate(() => window.manual.granted), true);
      const lookup = { type: "LOOKUP_GRANIT", requestId: "manual:granit", partNumber: query, foreground: true };
      const peer = await context.newPage();
      await peer.goto(app + "/probe");
      const send = (target, message) => target.evaluate(message => window.send(message), message);
      assert.equal((await send(peer, lookup)).outcome.status, "busy");
      assert.equal((await send(page, { ...lookup, partNumber: "998" })).outcome.status, "busy");
      assert.equal((await send(page, { ...lookup, foreground: undefined })).outcome.status, "busy");
      assert.equal((await send(page, { type: "LOOKUP_ERREZETA", requestId: "manual:errezeta", partNumber: query })).outcome.status, "busy");
      assert.equal(visits.length, 5);
      console.log("PASS comparison requires a gesture and remains bound to the document, code, supplier and foreground");
      console.log("PASS three sequential Chrome suppliers, permission gating, mixed outcomes, no Playwright polling");
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error({ errors, visits, body: await context.pages().at(-1)?.locator("body").innerText({ timeout: 1000 }).catch(() => "") });
    throw error;
  } finally {
    await context.close();
  }
}

try {
  await fixture(false);
  await cp(pilot, directory, { recursive: true });
  const path = join(directory, "manifest.json");
  const manifest = JSON.parse(await readFile(path, "utf8"));
  manifest.permissions = ["scripting"];
  manifest.optional_permissions = ["webRequest"];
  manifest.host_permissions = manifest.optional_host_permissions.filter(origin => !origin.includes("tecnogarden"));
  manifest.optional_host_permissions = manifest.optional_host_permissions.filter(origin => origin.includes("tecnogarden"));
  await writeFile(path, JSON.stringify(manifest));
  await fixture(true);
} finally {
  await rm(directory, { recursive: true, force: true });
}
