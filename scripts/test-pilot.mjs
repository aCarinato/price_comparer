import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { pilotOrigin } from "../extension/scripts/origins.mjs";
import { CHROME_EXTENSION_ID, EXTENSION_PROTOCOL_VERSION } from "../lib/extension/config.ts";

const app = pilotOrigin(process.env.PILOT_APP_ORIGIN);
const build = resolve(".next");
const home = await readFile(join(build, "server/app/index.html"), "utf8");
assert.match(home, />Beta</, "Run NEXT_PUBLIC_APP_MODE=pilot npm run build first");
assert.doesNotMatch(home, /Prototipo|Agente AI|Playwright|Estensione non connessa|Estensione non disponibile/);
for (const api of ["auth-sessions", "search", "batch-search"]) {
  const trace = await readFile(join(build, "server/app/api", api, "route.js.nft.json"), "utf8");
  assert.doesNotMatch(trace, /node_modules\/(playwright|openai)/i);
}
const { version } = JSON.parse(await readFile("extension/package.json", "utf8"));
const zip = resolve("dist", "ricambi-chiari-extension-" + version + ".zip");
const folder = await mkdtemp(join(tmpdir(), "ricambi-hosted-"));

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
      assert.ok(report.includes("Estensione " + version + " · Protocollo app " + EXTENSION_PROTOCOL_VERSION));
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
