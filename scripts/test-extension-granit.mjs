import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const pilot = resolve("extension/.output/chrome-mv3-pilot");
const app = "http://127.0.0.1:3000";
const supplier = "https://www.granit-parts.it";
const extensionId = "iecaedgjnjaihdmjignbdnkkbkemnmkd";
const query = "00698369";
const emptyQuery = "182004340/10";
const queryWithAlternative = "35061504";
const alternativeQuery = "35061508";
const homePath = "/e/home";
const searchPath = "/e/search";
const productPath = "/e/product/fixture-123";
const photoPath = "/images/fixture-123.png";
const account = "<header><granit-menu><strong>Il Mio GRANIT</strong><div>1000001 (1000001)</div></granit-menu></header>";
const restriction = '<title>Ci siamo quasi</title><div id="challenge-stage">Verifica di sicurezza</div>';

function appFixture(automatic, foreground, partNumber) {
  const lookup = { type: "LOOKUP_GRANIT", partNumber, protocolVersion: 1, ...(foreground && { foreground: true }) };
  return `<!doctype html><meta charset="utf-8"><button>Verifica Granit fixture</button>
    <script>
      function search() {
        const request = ${JSON.stringify(lookup)};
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
  if (scenario === "login") return '<input type="password"><a href="/login">Accedi</a>';
  if (scenario === "unverified" || scenario === "foreground-cancelled") {
    return '<header><button>Il Mio GRANIT</button></header>';
  }
  if (scenario === "restricted") return account + restriction;
  return account + '<input type="search" placeholder="Cerca prodotto"><button type="button">Cerca</button>';
}

function commercialFixture(scenario) {
  const delayed = scenario.endsWith("late-commercial");
  const delay = scenario === "foreground-late-commercial" ? 4_500 : 1_600;
  const prices = `<div><strong>14,50 €</strong><span>Lordo</span><strong>10,25 €</strong><span>Netto</span></div>
    <div><span>UP: Conf.,</span><span>Unità di vendita: 6</span><span>IVA e trasporto esclusi</span></div>
    <div><span>fornibile da subito - a magazzino</span></div>`;
  return account + `<main>
    <h1>Risultati per „${query}“ <span>(${delayed ? 1 : 3} risultati)</span></h1>
    <article>
      <div>
        <h2><a href="${productPath}?opaque=fixture">Inserto in espanso per filtro aria</a></h2>
        <div>Pacchetto (conf. 6)</div>
        <div>Codice: <span>GR-321</span></div>
        <div>Rif. orig.: <span>${query}</span></div>
        ${delayed ? "" : '<div style="max-width: 90px; overflow: hidden; white-space: nowrap">Modelli: ' + "ABC123 ".repeat(800) + "</div>"}
      </div>
      <div class="commercial">${delayed ? "" : prices}</div>
    </article>
    ${delayed ? `<script>setTimeout(() => {document.querySelector(".commercial").innerHTML = ${JSON.stringify(prices)}}, ${delay})</script>` : `
      <article>
        <div><h2>Ventola 280 mm</h2><div>Codice: <span>GR-287 000042</span></div>
          <div>Rif. orig.:<div>AB 123-CD, ${query}</div></div></div>
        <div><span>da richiedere</span><button>Richiedi informazioni</button></div>
      </article>
      <article>
        <div><h2>Supporto</h2><div>Codice: <span>GR-888</span></div><div>Rif. orig.: 999 ${query}</div></div>
        <div><span>non più fornibile</span><button>Richiedi informazioni</button></div>
      </article>
    `}
  </main>`;
}

function missingPriceFixture(markup) {
  return account + `<main>
    <h1>Risultati per „${query}“ <span>(2 risultati)</span></h1>
    <article>
      <h2>Filtro aria</h2>
      <p>Codice: GR-001</p>
      <p>Rif. orig.: ${query}</p>
      ${markup ? '<p>Netto: 10,25 €</p><div id="terms"></div><iframe srcdoc="Lordo: 14,50 €"></iframe>' : ""}
    </article>
    <article><h2>Filtro alternativo</h2><p>Codice: GR-002</p><p>Rif. orig.: ${query}</p></article>
    ${markup ? '<p>IVA e trasporto esclusi</p>' : ""}
  </main>
  ${markup ? `<script>
    document.getElementById("terms").attachShadow({ mode: "open" }).innerHTML =
      "<div>Unità di vendita: 1</div><div>fornibile da subito - a magazzino</div>";
  </script>` : ""}`;
}

function visibilityFixture(selected) {
  const commercial = `<div>14,50 € Lordo</div><div>10,25 € Netto</div>
    <div>UP: Conf.,Unità di vendita: 6</div><div>IVA e trasporto esclusi</div>
    <div>fornibile da subito - a magazzino</div>`;
  const product = selected ? `<a href="${productPath}?view=photo">
    <img src="${photoPath}" width="80" height="80" alt="Filtro aria">
    <span>Questo articolo fa parte della promozione “Service-Order”</span>
  </a><h2><a href="${productPath}">Filtro aria</a></h2>` : "<h2>Filtro aria</h2>";
  return account + `<main>
    <h1>Risultati per „${query}“ <span>(1 risultati)</span></h1>
    <article>
      ${product}<p>Codice: GR-123</p><p>Rif. orig.: ${query}</p>
      ${selected ? commercial : ""}
    </article>
  </main><footer>IVA esclusa</footer>`;
}

function alternativeFixture(original, showDirectHeading) {
  const cards = ["GR-508", "GR-508/0"].map(code => `<article>
    <h2>Cinghia trapezoidale doppia</h2>
    <p>Codice: ${code}</p><p>Rif. orig.: ${alternativeQuery}/0</p>
    <div>24,50 € Lordo</div><div>20,00 € Netto</div>
    <div>UP: Pz.,Unità di vendita: 1</div><div>IVA e trasporto esclusi</div>
    <div>fornibile da subito - a magazzino</div>
  </article>`).join("");
  return account + `<main>
    ${showDirectHeading ? `<h1>Risultati per „${queryWithAlternative}“</h1>` : ""}
    <div role="alert"><strong>Dal momento che la Sua ricerca tramite „${original}“ non offre risultati, abbiamo effettuato una ricerca tramite „${alternativeQuery}“.</strong></div>
    <span>(2 risultati)</span>
    ${cards}
  </main>`;
}

function searchFixture(scenario) {
  if (scenario === "restricted-result" || scenario === "foreground-restricted") return account + restriction;
  if (scenario === "foreground-late-restriction") {
    return missingPriceFixture(false) + `<script>setTimeout(() => {document.title = "Verifica di sicurezza"}, 3500)</script>`;
  }
  if (scenario === "unverified-result") return '<header><button>Il Mio GRANIT</button></header>';
  if (scenario === "foreground-query-changed") {
    return visibilityFixture(true) + '<script>history.replaceState(null, "", "/e/search?q=another-reference")</script>';
  }
  if (scenario === "empty") {
    return account + `<main><h1>Risultati per „${query}“ <span>(0 risultati)</span></h1>
      <p>Nessun prodotto trovato.</p></main>`;
  }
  if (scenario === "foreground-empty") {
    return account + `<main>
      <h1>Risultati per „${emptyQuery}“ <span>(0 risultati)</span></h1>
      <h2>La ricerca purtroppo non ha prodotto risultati. Per favore iniziare una nuova ricerca.</h2>
      <form><label>E-mail <input type="email"></label><button>Invia</button></form>
      <section aria-label="Prodotti selezionati per Lei">
        <article><h3>Articolo consigliato</h3><p>Codice: GR-900</p><p>Rif. orig.: ALT-900</p></article>
      </section>
    </main>`;
  }
  if (scenario === "foreground-alternatives") return alternativeFixture(queryWithAlternative, false);
  if (scenario === "alternative-mismatch") return alternativeFixture("3506150", true);
  if (scenario === "wrapped-commercial" || scenario.endsWith("late-commercial")) return commercialFixture(scenario);
  if (["commercial-markup", "commercial-absent", "foreground-commercial-absent"].includes(scenario)) {
    return missingPriceFixture(scenario === "commercial-markup");
  }
  const headingQuery = scenario === "stale" ? `${query}/10` : query;
  return account + `<main>
    <h1>Risultati per „${headingQuery}“ <span>(${scenario === "partial" ? 9 : 2} risultati)</span></h1>
    <div>
      <div>
        <div>
          <div><a href="${productPath}?opaque=fixture">Filtro aria</a></div>
          <div>Codice: <span>GR-123</span></div>
          <div>Rif. orig.: <span>${query}; 698369</span></div>
        </div>
        <div>
          <div><strong>18,00 €</strong> <span>Lordo</span> <strong>12,50 €</strong> <span>Netto</span></div>
          <div>UP: Pz.,Unità di vendita: 1 <span>IVA e trasporto esclusi</span></div>
          <div>fornibile da subito - a magazzino</div>
          <button type="button">Nel carrello</button>
        </div>
      </div>
      <div>
        <div>
          <div><strong>Filtro alternativo</strong></div>
          <div>Codice:<div>GR-456</div></div>
          <div>Rif. orig.: ${query}</div>
        </div>
        <div>
          <div><strong>20,00 €</strong> <span>Lordo</span></div>
          <div>UP: Pz.,Unità di vendita: 1 <span>IVA e trasporto esclusi</span></div>
          <div>Prezzi x quantità</div><div>a partire da 4 pz.</div><div>8,50 € al pezzo</div>
          <div>in arrivo a magazzino indicativamente il 04.01.27</div>
          <button type="button">Mostra più dettagli</button>
        </div>
      </div>
    </div>
  </main>`;
}

async function browserFixture(extensionPath, testCases) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      "--disable-extensions-except=" + extensionPath,
      "--load-extension=" + extensionPath,
      "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  let scenario = "results";
  const visited = [];
  const diagnostics = [];
  const extensionWorker = () => context.serviceWorkers().find(worker => worker.url().startsWith(`chrome-extension://${extensionId}/`));
  async function selectedTabId() {
    const worker = extensionWorker();
    assert.ok(worker);
    return worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id);
  }
  function html(route, body, status = 200) {
    return route.fulfill({ contentType: "text/html; charset=utf-8", body, status });
  }
  try {
    const observeDiagnostics = worker => worker.on("console", message => {
      const prefix = "[Granit] Dati commerciali ";
      const text = message.text();
      if (text.startsWith(prefix)) diagnostics.push(JSON.parse(text.slice(prefix.length)));
    });
    for (const worker of context.serviceWorkers()) observeDiagnostics(worker);
    context.on("serviceworker", observeDiagnostics);
    // Every page is synthetic and public DNS is disabled in this browser.
    await context.route("**/*", async route => {
      const requestUrl = new URL(route.request().url());
      const requestedPart = scenario === "foreground-empty" ? emptyQuery
        : ["foreground-alternatives", "alternative-mismatch"].includes(scenario) ? queryWithAlternative : query;
      if (requestUrl.origin === app) {
        return html(route, appFixture(requestUrl.pathname === "/automatic", requestUrl.searchParams.has("foreground"), requestedPart));
      }
      if (requestUrl.origin !== supplier) return route.abort();
      if (requestUrl.pathname === photoPath) return route.fulfill({ status: 204 });
      visited.push(requestUrl.pathname);
      if (requestUrl.pathname === "/" || requestUrl.pathname === homePath) {
        return html(route, homeFixture(scenario), scenario === "restricted" ? 403 : 200);
      }
      if (requestUrl.pathname === searchPath) {
        assert.equal(route.request().method(), "GET");
        assert.equal(requestUrl.searchParams.get("q"), requestedPart);
        if (scenario === "foreground-commercial" || scenario === "background-commercial") {
          const worker = extensionWorker();
          assert.ok(worker);
          // Headless Playwright can emulate document focus. Use Chrome's actual tab selection for this fixture.
          const selected = await worker.evaluate(async ({ home, search }) => {
            const active = await chrome.tabs.query({ active: true });
            return active.some(tab => tab.url === home || tab.url === search || tab.pendingUrl === search);
          }, { home: supplier + homePath, search: requestUrl.href });
          return html(route, visibilityFixture(selected));
        }
        const restricted = scenario === "restricted-result" || scenario === "foreground-restricted";
        return html(route, searchFixture(scenario), restricted ? 403 : 200);
      }
      return route.abort();
    });

    const page = await context.newPage();
    for (const [mode, expected, releaseReason] of testCases) {
      scenario = mode;
      const sibling = ["foreground-empty", "foreground-alternatives"].includes(mode) ? await context.newPage() : undefined;
      const pagesBefore = new Set(context.pages());
      const visitsBefore = visited.length;
      const diagnosticsBefore = diagnostics.length;
      const automatic = mode === "no-gesture";
      const foreground = mode.startsWith("foreground-");
      const newTab = mode === "activated" || mode === "foreground-cancelled" ? context.waitForEvent("page") : undefined;
      await page.goto(app + (automatic ? "/automatic" : "/fixture") + (foreground ? "?foreground=1" : ""));
      let appTabId;
      if (sibling) {
        await page.bringToFront();
        appTabId = await selectedTabId();
        assert.ok(appTabId !== undefined);
      }
      if (!automatic) await page.getByRole("button", { name: "Verifica Granit fixture" }).click();
      if (newTab) {
        const workingTab = await newTab;
        await workingTab.waitForURL(supplier + homePath);
        await (foreground ? page : workingTab).bringToFront();
      }
      const reply = await (await page.waitForFunction(() => window.reply, undefined, { timeout: 35_000 })).jsonValue();
      const visits = visited.slice(visitsBefore);
      assert.equal(reply.outcome?.status, expected, JSON.stringify({ reply, visits }));
      assert.equal(reply.outcome?.tabReleaseReason, releaseReason);
      if (mode === "foreground-late-commercial") {
        assert.equal(reply.outcome.products[0]?.customerPriceLabel, "10,25 €");
        assert.equal(diagnostics.length, diagnosticsBefore);
      }
      for (const existing of pagesBefore) assert.ok(!existing.isClosed(), "existing tabs stay open");
      const lookupTabs = context.pages().filter(open => !pagesBefore.has(open));
      if (expected === "tab_released" || mode === "foreground-commercial-absent") {
        assert.equal(lookupTabs.length, 1, "a Granit tab left for manual checks stays open");
        await lookupTabs[0].close();
      } else {
        await Promise.all(lookupTabs.map(tab => tab.isClosed() ? undefined : tab.waitForEvent("close", { timeout: 2000 })));
        assert.ok(context.pages().every(open => pagesBefore.has(open)), "the owned Granit tab was cleaned up");
      }
      if (automatic) assert.deepEqual(visits, [], "permission failure makes no supplier request");
      if (["login", "unverified", "restricted"].includes(mode)) assert.deepEqual(visits, [homePath]);
      if (mode === "foreground-cancelled") assert.deepEqual(visits, [homePath]);
      if (["foreground-restricted", "foreground-query-changed"].includes(mode)) {
        assert.deepEqual(visits, [homePath, searchPath]);
      }
      if (sibling) {
        assert.deepEqual(visits, [homePath, searchPath]);
        assert.equal(await selectedTabId(), appTabId, "Chrome selects the original app tab after the lookup");
        assert.equal(sibling.url(), "about:blank");
        await sibling.close();
      }
      if (mode === "foreground-empty") assert.equal(reply.outcome.candidateCount, 0);
      if (mode === "alternative-mismatch") assert.equal(reply.outcome.alternativeQuery, undefined);
      if (mode === "results" || mode === "partial") {
        assert.deepEqual(visits, [homePath, searchPath]);
        assert.equal(reply.outcome.candidateCount, mode === "partial" ? 9 : 2);
        assert.deepEqual(reply.outcome.products, [{
          supplierCode: "GR-123",
          title: "Filtro aria",
          references: query + "; 698369",
          listPriceLabel: "18,00 €",
          customerPriceLabel: "12,50 €",
          vatLabel: "IVA e trasporto esclusi",
          packLabel: "UP: Pz.,Unità di vendita: 1",
          availabilityText: "fornibile da subito - a magazzino",
          productUrl: supplier + productPath,
        }, {
          supplierCode: "GR-456",
          title: "Filtro alternativo",
          references: query,
          listPriceLabel: "20,00 €",
          vatLabel: "IVA e trasporto esclusi",
          packLabel: "UP: Pz.,Unità di vendita: 1",
          availabilityText: "in arrivo a magazzino indicativamente il 04.01.27",
        }]);
      } else if (mode === "foreground-alternatives") {
        assert.equal(reply.outcome.alternativeQuery, alternativeQuery);
        assert.equal(reply.outcome.candidateCount, 2);
        assert.deepEqual(reply.outcome.products, ["GR-508", "GR-508/0"].map(supplierCode => ({
          supplierCode,
          title: "Cinghia trapezoidale doppia",
          references: `${alternativeQuery}/0`,
          listPriceLabel: "24,50 €",
          customerPriceLabel: "20,00 €",
          vatLabel: "IVA e trasporto esclusi",
          packLabel: "UP: Pz.,Unità di vendita: 1",
          availabilityText: "fornibile da subito - a magazzino",
        })));
      } else if (mode === "wrapped-commercial" || mode.endsWith("late-commercial")) {
        assert.deepEqual(visits, [homePath, searchPath]);
        const [pack, onRequest, discontinued] = reply.outcome.products;
        assert.deepEqual(pack, {
          supplierCode: "GR-321",
          title: "Inserto in espanso per filtro aria",
          references: query,
          listPriceLabel: "14,50 €",
          customerPriceLabel: "10,25 €",
          vatLabel: "IVA e trasporto esclusi",
          packLabel: "UP: Conf.,Unità di vendita: 6",
          availabilityText: "fornibile da subito - a magazzino",
          productUrl: supplier + productPath,
        });
        if (mode === "wrapped-commercial") {
          assert.equal(reply.outcome.candidateCount, 3);
          assert.equal(reply.outcome.products.length, 3);
          assert.deepEqual(onRequest, {
            supplierCode: "GR-287 000042",
            title: "Ventola 280 mm",
            references: "AB 123-CD, " + query,
            availabilityText: "da richiedere",
          });
          assert.deepEqual(discontinued, {
            supplierCode: "GR-888",
            title: "Supporto",
            references: "999 " + query,
            availabilityText: "non più fornibile",
          });
        } else {
          assert.equal(reply.outcome.products.length, 1);
        }
      } else if (mode === "foreground-commercial" || mode === "background-commercial") {
        assert.deepEqual(visits, [homePath, searchPath]);
        assert.equal(reply.outcome.candidateCount, 1);
        assert.deepEqual(reply.outcome.products, [{
          supplierCode: "GR-123",
          title: "Filtro aria",
          references: query,
          ...(foreground && {
            productUrl: supplier + productPath,
            imageUrl: supplier + photoPath,
            listPriceLabel: "14,50 €",
            customerPriceLabel: "10,25 €",
            vatLabel: "IVA e trasporto esclusi",
            packLabel: "UP: Conf.,Unità di vendita: 6",
            availabilityText: "fornibile da subito - a magazzino",
          }),
        }]);
        const samples = diagnostics.slice(diagnosticsBefore);
        if (foreground) assert.deepEqual(samples, []);
        else {
          assert.equal(typeof samples[0]?.layout?.tabHidden, "boolean");
          assert.deepEqual(samples, [{
            productCount: 1,
            layout: {
              tabHidden: samples[0].layout.tabHidden,
              pageLabels: ["vat"],
              cardLabels: [],
              openShadowLabels: [],
              visibleIframe: false,
            },
          }]);
        }
      } else if (["commercial-markup", "commercial-absent", "foreground-commercial-absent"].includes(mode)) {
        assert.deepEqual(visits, [homePath, searchPath]);
        assert.equal(reply.outcome.candidateCount, 2);
        assert.deepEqual(reply.outcome.products, [
          { supplierCode: "GR-001", title: "Filtro aria", references: query },
          { supplierCode: "GR-002", title: "Filtro alternativo", references: query },
        ]);
        const [diagnostic] = diagnostics.slice(diagnosticsBefore);
        assert.equal(diagnostics.length, diagnosticsBefore + 1);
        assert.equal(typeof diagnostic.layout.tabHidden, "boolean");
        const markup = mode === "commercial-markup";
        assert.deepEqual(diagnostic, {
          productCount: 2,
          layout: {
            tabHidden: diagnostic.layout.tabHidden,
            pageLabels: markup ? ["netto", "vat"] : [],
            cardLabels: markup ? ["netto"] : [],
            openShadowLabels: markup ? ["salesUnit", "availability"] : [],
            visibleIframe: markup,
          },
        });
      } else {
        assert.deepEqual(reply.outcome.products, []);
      }
      assert.ok(!JSON.stringify(reply).includes("1000001"), "the account indicator remains inside Granit");
      console.log(mode + ": " + expected);
    }
  } finally {
    await context.close();
  }
}

await browserFixture(pilot, [["no-gesture", "permission_denied"]]);

// The temporary fixture grants only scripting and the Granit host. webRequest
// remains optional and ungranted, proving this connector does not depend on it.
const fixtureDirectory = await mkdtemp(join(tmpdir(), "ricambi-granit-fixture-"));
const fixtureExtension = join(fixtureDirectory, "extension");
try {
  await cp(pilot, fixtureExtension, { recursive: true });
  const manifestPath = join(fixtureExtension, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.permissions.push("scripting");
  manifest.host_permissions = [supplier + "/*"];
  manifest.optional_permissions = (manifest.optional_permissions ?? []).filter(permission => permission !== "scripting");
  manifest.optional_host_permissions = (manifest.optional_host_permissions ?? []).filter(origin => origin !== supplier + "/*");
  await writeFile(manifestPath, JSON.stringify(manifest), "utf8");
  await browserFixture(fixtureExtension, [
    ["no-gesture", "permission_denied"],
    ["results", "collected"],
    ["wrapped-commercial", "collected"],
    ["late-commercial", "collected"],
    ["foreground-late-commercial", "collected"],
    ["foreground-late-restriction", "access_restricted"],
    ["commercial-markup", "collected"],
    ["commercial-absent", "collected"],
    ["background-commercial", "collected"],
    ["foreground-commercial", "collected"],
    ["foreground-commercial-absent", "collected"],
    ["foreground-empty", "no_matches"],
    ["foreground-alternatives", "collected"],
    ["foreground-restricted", "access_restricted"],
    ["foreground-cancelled", "tab_released"],
    ["foreground-query-changed", "tab_released", "unexpected_destination"],
    ["partial", "collected"],
    ["empty", "no_matches"],
    ["login", "login_required"],
    ["unverified", "access_unverified"],
    ["restricted", "access_restricted"],
    ["unverified-result", "access_unverified"],
    ["restricted-result", "access_restricted"],
    ["stale", "search_unrecognized"],
    ["alternative-mismatch", "search_unrecognized"],
    ["activated", "tab_released", "activated"],
  ]);
} finally {
  await rm(fixtureDirectory, { recursive: true, force: true });
}
