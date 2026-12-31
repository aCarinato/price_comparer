import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { checkPurchasing } from "./test-comparison.mjs";
import { pilotOrigin } from "../extension/scripts/origins.mjs";
import { CHROME_EXTENSION_ID, EXTENSION_PROTOCOL_VERSION } from "../lib/extension/config.ts";
import { batchReply, batchTasks, readBatch, unchangedReply } from "../lib/extension/batch-protocol.ts";
import { granitLookupReply } from "../lib/extension/granit-protocol.ts";
import { krampLookupReply } from "../lib/extension/kramp-protocol.ts";
import { tecnoGardenLookupReply } from "../lib/extension/tecnogarden-protocol.ts";

const app = pilotOrigin(process.env.PILOT_APP_ORIGIN);
const build = resolve(".next");
const home = await readFile(join(build, "server/app/index.html"), "utf8");
assert.match(home, />Beta</, "Run NEXT_PUBLIC_APP_MODE=pilot npm run build first");
assert.doesNotMatch(home, /Prototipo|Agente AI|Playwright|Estensione non connessa|Estensione non disponibile/);
for (const api of ["auth-sessions", "search", "batch-search"]) {
  const trace = await readFile(join(build, "server/app/api", api, "route.js.nft.json"), "utf8");
  assert.doesNotMatch(trace, /node_modules\/(playwright|openai)/i);
}
const version = process.env.PILOT_TEST_EXTENSION_VERSION ?? JSON.parse(await readFile("extension/package.json", "utf8")).version;
assert.match(version, /^\d+\.\d+\.\d+$/);
const { version: appVersion } = JSON.parse(await readFile("package.json", "utf8"));
const zip = resolve("dist", "ricambi-chiari-extension-" + version + ".zip");
const folder = await mkdtemp(join(tmpdir(), "ricambi-hosted-"));

// Restore a synthetic comparison through the normal, validated status channel.
// The permission and resume operations are exercised with real tabs in test-unified-search.
async function checkComparison(page) {
  await page.clock.install();
  const [reference, typo] = ["182004340/1", "182004340/10"];
  const selection = { partNumbers: [reference, typo], suppliers: ["tecnogarden", "kramp", "granit"], executionMode: "separate" };
  const batchId = "paused-fixture";
  const now = Date.now();
  const tasks = batchTasks(batchId, selection).map(task => {
    const finished = { ...task, startedAt: now, finishedAt: now, state: "completed" };
    const empty = { status: "search_unrecognized", durationMs: 100, products: [], candidateCount: 0 };
    if (task.supplier === "tecnogarden") {
      return { ...finished, state: "failed", reply: tecnoGardenLookupReply(task.id, version, empty) };
    }
    if (task.supplier === "granit") {
      if (task.query === typo) return { ...task, state: "suspended", finishedAt: now };
      return { ...finished, reply: granitLookupReply(task.id, version, {
        status: "collected", durationMs: 100, candidateCount: 1,
        products: [{ supplierCode: "GR-123", references: reference, title: "Lama", availabilityText: "Disponibile" }],
      }) };
    }
    const item = { supplierArticleCode: "KR-1", originalCodesLabel: reference, description: "Lama",
      url: "https://www.kramp.com/shop-it/it/p/lama--1", customerPriceLabel: "12,60 €", availabilityText: "Disponibile" };
    const products = task.query === typo ? [item] : [
      { ...item, originalCodesLabel: typo }, { ...item, supplierArticleCode: reference, url: item.url + "2" },
    ];
    return { ...finished, reply: krampLookupReply(task.id, version, {
      status: "collected", durationMs: 100, candidateCount: products.length, products,
    }) };
  });
  const ready = { ...selection, batchId, revision: 2, startedAt: now, cleanupUnverified: true, tasks };
  const waiting = { ...ready, revision: 1, tasks: tasks.map(t => t.query === typo && t.supplier === "kramp"
    ? { ...t, state: "running", finishedAt: null, reply: null } : t) };
  assert.ok(readBatch(ready, version));
  assert.ok(readBatch(waiting, version));
  await page.addInitScript(({ responses, unchanged, batchId }) => {
    sessionStorage.setItem("ricambi.chrome.batch", batchId);
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (id, message, done) => {
      if (message.type !== "GET_BATCH_STATUS") return send(id, message, done);
      if (window.disconnected) return done(undefined);
      const response = window.finished ? responses[1] : message.revision ? unchanged : responses[0];
      done({ ...response, requestId: message.requestId });
    };
  }, { batchId, unchanged: unchangedReply("poll", version, batchId, waiting.revision),
    responses: [waiting, ready].map(b => batchReply("poll", version, b, true)) });
  await page.reload();
  await page.getByText("Granit in pausa.", { exact: true }).waitFor();
  const resume = page.getByRole("button", { name: "Riprendi ricerca" });
  assert.equal(await resume.count(), 0);
  assert.match(await page.locator('tbody [data-state="suspended"]').innerText(), /attendi/);
  await page.evaluate(() => { window.disconnected = true; });
  const reconnect = page.getByRole("button", { name: "Riconnetti ricerca" });
  await reconnect.waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem("ricambi.chrome.batch")), batchId);
  await page.evaluate(() => { window.disconnected = false; });
  await reconnect.click();
  await page.getByText("Granit in pausa.", { exact: true }).waitFor();
  const mixed = page.locator(`tbody[data-code="${reference}"]`);
  await mixed.locator("[data-toggle]").press("Enter");
  const suggestions = mixed.getByRole("button", { name: /suggerimento da verificare/ });
  assert.equal(await suggestions.getAttribute("aria-expanded"), "false");
  await suggestions.click();
  await page.evaluate(() => { window.finished = true; });
  await resume.waitFor();
  assert.equal(await suggestions.getAttribute("aria-expanded"), "true");
  assert.ok(await mixed.locator('[data-match="uncertain"]').isVisible());
  assert.ok(await resume.isDisabled());
  assert.doesNotMatch(await page.locator("body").innerText(), /attendi la fine|avviare una nuova ricerca/i);
  const row = page.locator(`tbody[data-code="${typo}"]`);
  assert.match(await row.innerText(), /Finora solo suggerimenti/);
  assert.match(await row.locator("[data-suggested]").innerText(), /1 da verificare/);
  await row.locator("[data-toggle]").press("Enter");
  await row.getByRole("link", { name: "Apri Tecno Garden" }).waitFor();
  assert.match(await row.innerText(), /Esito non verificato/);
  assert.equal(await row.locator('[data-match="uncertain"]').count(), 1);
  assert.ok(await row.locator("tbody[data-offer] [data-summary]").getByText("Rif. produttore · " + reference, { exact: true }).isVisible());
  assert.deepEqual(await mixed.locator("[data-match]").evaluateAll(nodes => nodes.map(n => n.dataset.match)),
    ["exact_reference", "supplier_declared_compatibility", "uncertain"]);
  await page.setViewportSize({ width: 390, height: 840 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.clock.fastForward(30 * 60_000 + 1000);
  await page.getByText(/Tempo per la ripresa scaduto/).waitFor();
  assert.equal(await resume.count(), 0);
  assert.doesNotMatch(await row.innerText(), /Da riprendere|In pausa · attendi/);
  console.log("PASS stale search, reconnect, Granit wait, resume and expiry, unverified Tecno, mixed and suggestion-only references");
}

async function fixture(installed) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND",
      ...(installed ? ["--disable-extensions-except=" + folder, "--load-extension=" + folder] : [])],
  });
  const errors = [];
  const others = [app + ".invalid", app + ":8443", app.replace("https://", "https://sub."),
    "http://localhost:3000", "http://127.0.0.1:3000"];
  try {
    await context.route("**/*", route => {
      const request = route.request();
      const { origin, pathname, search } = new URL(request.url());
      if (request.url().startsWith("chrome-extension://" + CHROME_EXTENSION_ID + "/")) return route.continue();
      if (request.method() === "GET" && !search.includes("PRIVATE")) {
        if (origin === app && pathname === "/") return route.fulfill({ contentType: "text/html; charset=utf-8", body: home });
        if (origin === app && pathname.startsWith("/_next/static/")) return route.fulfill({ path: join(build, pathname.slice(7)) });
        if (pathname === "/favicon.ico") return route.fulfill({ status: 204 });
        if (others.includes(origin) && pathname === "/") return route.fulfill({ contentType: "text/html", body: "<p>Other origin</p>" });
      }
      errors.push("Unexpected network request " + request.method() + " " + pathname);
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(app + "/?method=agent");
    const text = value => page.getByText(value, { exact: true }).first().waitFor();
    await text(installed ? "Estensione connessa" : "Estensione non disponibile");
    assert.doesNotMatch(await page.locator("body").innerText(), /Playwright|Agente AI|Prototipo|Metodo di ricerca|Fase 6|Solo locale/);
    const input = page.locator("#part-number");
    const submit = page.locator('button[type="submit"]');
    await input.fill("PRIVATE-123\nPRIVATE-456");
    assert.ok(await submit.isDisabled());
    const copy = page.getByRole("button", { name: "Copia informazioni diagnostiche" });
    if (installed) {
      await text("Versione " + version);
      assert.ok(await page.getByRole("radio", { name: "Finestra separata" }).isChecked());
      await page.getByRole("checkbox", { name: /^Granit/ }).check();
      await text("Abilita Granit");
      await page.getByRole("radio", { name: "Finestra attuale" }).check();
      await text("Per cercare più codici con Granit scegli «Finestra separata» o deseleziona Granit.");
      await page.getByRole("radio", { name: "Finestra separata" }).check();
      await input.fill(Array.from({ length: 11 }, (_, i) => "PRIVATE-" + i).join("\n"));
      await text("Puoi cercare al massimo 10 codici per volta.");
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: app });
      await copy.click();
      await text("Informazioni copiate");
      const report = await page.evaluate(() => navigator.clipboard.readText());
      assert.ok(report.includes(`App ${appVersion} · Estensione ${version} · Protocollo app ${EXTENSION_PROTOCOL_VERSION}`));
      assert.match(report, /GRANIT_PERMESSO/);
      assert.doesNotMatch(report, /https|PRIVATE/);
      const probe = await context.newPage();
      for (const origin of others) {
        await probe.goto(origin);
        const accepted = await probe.evaluate(async ({ id, protocolVersion }) => {
          try {
            const response = await globalThis.chrome?.runtime?.sendMessage(id, { type: "PING", requestId: "test-origin", protocolVersion });
            return response?.type === "PONG";
          } catch { return false; }
        }, { id: CHROME_EXTENSION_ID, protocolVersion: EXTENSION_PROTOCOL_VERSION });
        assert.equal(accepted, false, origin);
      }
      await probe.close();
      // Simulate a connector going away after the real handshake.
      await page.evaluate(() => {
        window.chrome.runtime.sendMessage = () => { throw new Error("PRIVATE-ERROR"); };
      });
      await page.getByRole("button", { name: "Verifica di nuovo" }).click();
      await text("Estensione non disponibile");
      assert.ok(await submit.isDisabled());
      assert.doesNotMatch(await page.locator("body").innerText(), /PRIVATE-ERROR|Playwright|Agente AI/);
      await page.reload();
      await text("Estensione connessa");
      await page.evaluate(() => sessionStorage.setItem("ricambi.chrome.batch", "stale-search"));
      await page.reload();
      await page.waitForFunction(() => sessionStorage.getItem("ricambi.chrome.batch") === null);
      assert.deepEqual(await page.locator("main").getByRole("alert").allTextContents(), []);
      await checkComparison(page);
      await checkPurchasing(context, app, version);
      console.log("PASS unchanged ZIP, real HTTPS handshake, permission gate, Granit mode, limit, clipboard, rejected origins, disconnect and reload");
    } else {
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
      await copy.click();
      const report = await page.locator("textarea[readonly]").inputValue();
      assert.match(report, /CONNESSIONE/);
      assert.doesNotMatch(report, /PRIVATE|https/);
      // Simulate an outdated connector in the profile without an installed extension.
      await page.addInitScript(() => {
        Object.defineProperty(window.chrome, "runtime", { value: { sendMessage(_id, msg, respond) {
          respond({ type: "PONG", ok: true, requestId: msg.requestId, extensionVersion: "0.8.6", protocolVersion: 1 });
        } } });
      });
      await page.reload();
      await text("Versione non compatibile");
      assert.match(await page.locator("body").innerText(), /aggiornare l’estensione/);
      assert.ok(await submit.isDisabled());
      console.log("PASS clean profile, absent and incompatible extension, manual copy fallback");
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

try {
  execFileSync("unzip", ["-q", zip, "-d", folder]);
  const manifest = JSON.parse(await readFile(join(folder, "manifest.json"), "utf8"));
  assert.equal(manifest.version, version);
  assert.deepEqual(manifest.externally_connectable.matches, [app + "/*"]);
  await fixture(false);
  await fixture(true);
} finally {
  await rm(folder, { force: true, recursive: true });
}
