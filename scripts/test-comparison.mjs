// Synthetic supplier replies pass the same validators as a restored pilot search.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { batchReply, batchTasks, readBatch } from "../lib/extension/batch-protocol.ts";
import { tecnoGardenLookupReply } from "../lib/extension/tecnogarden-protocol.ts";
import { errezetaLookupReply } from "../lib/extension/errezeta-protocol.ts";
import { krampLookupReply } from "../lib/extension/kramp-protocol.ts";
import { granitLookupReply } from "../lib/extension/granit-protocol.ts";

const air = "698369", belt = "35061508", blade = "182004340/1", typo = "182004340/10";
const codes = [air, "35061504", blade, typo, belt];
const reply = {
  tecnogarden: tecnoGardenLookupReply, errezeta: errezetaLookupReply, kramp: krampLookupReply, granit: granitLookupReply,
};
const imageUrl = "https://www.tecnogarden.com/ProductsResources/sample.png";
const available = "Disponibile";
const krampExactStock = "Disponibile a magazzino Ordina prima delle 17:00 1 il 05/01";
const krampCompatibleStock = "Disponibile a magazzino Ordina prima delle 17:00 1 il 06/01";
function tecno(code, title, price, nature, references = code) {
  return {
    supplierCode: code, title, customerPriceLabel: price, nature, references, vatLabel: "+ IVA",
    listPriceLabel: "6,34 €", availabilityText: available, imageUrl,
    productUrl: "https://www.tecnogarden.com/catalogo-articoli/prodotti/fixture/" + code,
  };
}
function errezeta(code, description, price) {
  return {
    supplierArticleCode: code, description, availabilityText: "DISPONIBILE", customerPriceLabel: price,
    url: "https://errezetagarden.com/ricambi/123-" + code.toLowerCase() + ".html",
  };
}
function kramp(code, description, price, originalCodesLabel) {
  return {
    supplierArticleCode: code, description, customerPriceLabel: price, originalCodesLabel,
    availabilityText: "Disponibile a magazzino Ordina prima delle 17:00",
    url: "https://www.kramp.com/shop-it/it/p/ricambio--" + code,
  };
}
function products(query) {
  if (query === air) return {
    tecnogarden: [
      tecno("310300", "Filtro aria Sprint/Quattro con primer seconda serie", "1,60 €", "ADATTABILE", air),
      tecno(air, "Filtro aria originale B&S Sprint, Quattro con carburatore a membrana e primer · 130×72×32 mm", "4,06 €", "BRIGGS & STRATTON ORIGINALE"),
      tecno("4216", "Confezione 6 filtri 698369", "20,64 €", "BRIGGS & STRATTON", "4216"),
    ],
    errezeta: [errezeta("BS698369", "Filtro aria", "4,06 €"), errezeta("BS004216", "Kit filtri", "20,64 €")],
    kramp: [
      { ...kramp(air, "Filtro aria Sprint", "3,45 €", air), availabilityText: krampExactStock, grossPriceLabel: "6,34 €", promotion: true },
      { ...kramp("992352", "Filtro aria", "7,33 €", air), availabilityText: krampCompatibleStock, alternativeCodesLabel: "698369/0" },
    ],
    granit: Array.from({ length: 9 }, (_, i) => ({
      supplierCode: "GR-" + (100 + i), references: i < 3 ? air : "0698369", title: i < 3 ? "Filtro aria" : "Ricambio motore",
      availabilityText: ["fornibile da subito - a magazzino", "In arrivo a magazzino", "Non più fornibile"][i % 3],
      ...(i === 1 && { productUrl: "https://www.granit-parts.it/e/product/fixture" }),
    })),
  };
  if (query === typo || query === blade) return {
    errezeta: [errezeta("XX400410", "Lama 520 mm", "12,60 €"), errezeta("XX400421", "Lama 620 mm", "22,61 €")],
    kramp: [kramp("400410", "Lama Twin Cut 102", "10,25 €", blade)],
    granit: query === typo ? [] : [{ supplierCode: "GR-440", references: blade, title: "Lama", availabilityText: available }],
  };
  return {
    tecnogarden: [tecno(query, "Cinghia di trasmissione", "27,94 €", "ORIGINALE")],
    errezeta: [errezeta("A35061", "Cinghia dentata", "9,45 €")],
    kramp: [kramp("K13506", "Cinghia trapezoidale", "19,80 €", "35061508/0; 135061508/0; 35065701/0")],
    granit: ["34,76 €", "35,50 €"].map((customerPriceLabel, i) => ({
      supplierCode: "GR-" + (101 + i), title: "Cinghia", references: "35061508/0", customerPriceLabel, availabilityText: available,
    })),
  };
}

export function purchasingFixture(partNumbers, version) {
  const selection = { partNumbers, executionMode: "separate", suppliers: Object.keys(reply) };
  const batchId = "purchasing-fixture";
  const now = Date.now();
  const tasks = batchTasks(batchId, selection).map(task => {
    const items = products(task.query)[task.supplier];
    const outcome = {
      status: !items ? "search_unrecognized" : items.length ? "collected" : "no_matches",
      products: items ?? [], durationMs: 1200, candidateCount: items?.length ?? 0,
    };
    return {
      ...task, startedAt: now, finishedAt: now + 1200, state: items ? "completed" : "failed",
      reply: reply[task.supplier](task.id, version, outcome),
    };
  });
  const batch = { ...selection, batchId, revision: 1, startedAt: now, tasks };
  const parsed = readBatch(batch, version);
  assert.ok(parsed, "The fixture must pass existing batch and supplier protocol validation");
  if (partNumbers.length === 5) assert.equal(parsed.tasks.filter(task => task.result?.status === "partial").length, 4);
  return batchReply("poll", version, batch, true);
}

export async function checkPurchasing(context, app, version) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  const output = process.env.COMPARISON_SCREENSHOTS;
  if (output) await mkdir(output, { recursive: true });
  async function capture(name, locator, offset = 48) {
    await locator.evaluate((element, top) => window.scrollBy(0, element.getBoundingClientRect().top - top), offset);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const overflow = await page.evaluate(() => Array.from(document.querySelectorAll("main, table, tbody, td, summary, article, select, button"))
      .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 2).map(el => [el.tagName, el.className, el.scrollWidth, el.clientWidth]));
    assert.deepEqual(overflow, [], name);
    if (output) await page.screenshot({ path: join(output, name + ".png") });
  }
  await page.route(imageUrl, route => route.fulfill({ contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><path fill="#dec144" fill-rule="evenodd" d="M8 60 49 15 150 8 139 83 37 91ZM76 52a18 16 0 1 0 36 0 18 16 0 1 0-36 0"/></svg>' }));
  await page.addInitScript(replies => {
    const response = replies[location.hash.slice(1)] ?? replies.batch;
    sessionStorage.setItem("ricambi.chrome.batch", response.batch.batchId);
    window.testMessages = [];
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (id, message, done) => {
      window.testMessages.push(message.type);
      if (message.type !== "GET_BATCH_STATUS") return send(id, message, done);
      done({ ...response, requestId: message.requestId });
    };
  }, { batch: purchasingFixture(codes, version), single: purchasingFixture([air], version) });
  const button = name => page.getByRole("button", { name, exact: true });
  const filter = name => page.getByRole("combobox", { name });
  const row = code => page.locator(`tbody[data-code="${code}"]`);
  const cell = (code, site) => row(code).locator(`td[data-supplier="${site}"] button`);
  const filterRow = row(air);
  const toggle = code => row(code).locator("[data-toggle]");
  const offer = (parent, code) => parent.locator(`details[data-offer="${code}"]`);
  const viewport = (width, height) => page.setViewportSize({ width, height });
  await viewport(1366, 768);
  await page.goto(app + "/");
  const totals = page.getByText("14 complete · 4 parziali · 2 errori", { exact: true });
  await totals.waitFor();
  const before = await page.evaluate(() => window.testMessages.length);
  assert.deepEqual(await page.locator("thead th").allTextContents(), ["Codice cercato", "Tecno Garden", "Errezeta Garden", "Kramp", "Granit"]);
  assert.match(await cell(air, "tecnogarden").innerText(), /4,06\s€[\s\S]+Esatto[\s\S]+1,60\s€/);
  assert.match(await cell(air, "kramp").innerText(), /3,45\s€[\s\S]+Esatto[\s\S]+Disponibile[\s\S]+Compatibile disponibile[\s\S]+7,33\s€/);
  assert.match(await cell(air, "granit").innerText(), /Prezzo non rilevato[\s\S]+Disponibile[\s\S]+Parziale/);
  assert.doesNotMatch(await cell(belt, "errezeta").innerText(), /€/);
  assert.match(await cell(typo, "tecnogarden").innerText(), /Esito non verificato/);
  assert.match(await cell(typo, "granit").innerText(), /Nessun risultato/);
  await capture("01-matrix-1366", totals, 42);
  await toggle(air).press("Enter");
  const suggestions = filterRow.getByRole("button", { name: /suggerimenti da verificare/ });
  assert.equal(await suggestions.getAttribute("aria-expanded"), "false");
  assert.deepEqual(await filterRow.locator("details[data-offer]:visible").evaluateAll(items => items.map(el => el.dataset.offer)),
    [air, air, "310300", "992352", "GR-100", "GR-101", "GR-102"]);
  const kramp = filterRow.locator('[data-supplier="kramp"] details[data-offer="698369"]');
  assert.match(await kramp.innerText(), /Tipo non verificato/);
  await viewport(1440, 900);
  await capture("02-comparison-1440", filterRow);
  const product = filterRow.getByRole("link", { name: /Apri prodotto su Tecno Garden · 310300/ });
  assert.equal(await product.getAttribute("target"), "_blank");
  assert.match(await product.getAttribute("rel"), /noreferrer/);
  const alternative = offer(filterRow, "310300");
  await button("Copia codice articolo 310300").click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "310300");
  const copied = page.getByText("Copiato", { exact: true });
  await copied.waitFor();
  assert.ok(await copied.evaluate(el => el.clientHeight < 40));
  assert.ok(!await alternative.evaluate(el => el.open));
  await button("Copia codice cercato " + typo).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), typo);
  await page.getByText("Copiato", { exact: true }).first().waitFor({ state: "hidden" });
  await suggestions.click();
  const pack = offer(filterRow, "4216");
  assert.match(await pack.innerText(), /20,64\s€/);
  await filter("Ordina per").selectOption("asc");
  assert.equal(await suggestions.getAttribute("aria-expanded"), "true");
  assert.match(await filterRow.locator("details[data-offer]").first().innerText(), /Kramp/);
  await filter("Ordina per").selectOption("relevance");
  await suggestions.click();
  await alternative.locator("summary").press("Enter");
  await capture("03-commercial-details", alternative, 150);
  assert.match(await alternative.innerText(), /ADATTABILE[\s\S]*6,34\s€[\s\S]*1,60\s€/);
  await alternative.locator("summary").press("Enter");
  await offer(filterRow, "GR-100").locator("summary").click();
  await capture("04-granit-prices", filterRow);
  assert.match(await filterRow.getByRole("link", { name: "Apri risultati su Granit · GR-100" }).getAttribute("href"), /search\?q=698369/);
  assert.match(await filterRow.getByRole("link", { name: /Apri prodotto su Granit Parts · GR-101/ }).getAttribute("href"), /product\/fixture/);
  await button("Fornitore").click();
  const suggestionsOnly = filterRow.getByRole("button", { name: "2 suggerimenti da verificare" });
  assert.equal(await suggestionsOnly.getAttribute("aria-expanded"), "false");
  await suggestionsOnly.click();
  assert.ok(await filterRow.locator('[data-supplier="errezeta"] details[data-offer="BS698369"]').isVisible());
  await viewport(1920, 1080);
  await capture("05-supplier-1920", filterRow);
  await button("Confronto").click();
  await filter("Disponibilità").selectOption("available");
  assert.ok(!await offer(filterRow, "GR-102").isVisible());
  for (const [item, kind, stock] of [
    [kramp, "exact_reference", krampExactStock],
    [offer(filterRow, "992352"), "supplier_declared_compatibility", krampCompatibleStock],
  ]) {
    assert.ok(await item.isVisible());
    assert.equal(await item.getAttribute("data-match"), kind);
    const summary = item.locator("summary");
    assert.ok(await summary.getByText("Disponibile", { exact: true }).isVisible());
    await summary.click();
    assert.ok(await item.getByText(stock, { exact: true }).isVisible());
    await summary.click();
  }
  await filter("Tipo di articolo").selectOption("aftermarket");
  await page.getByLabel("Solo con prezzo").check();
  assert.equal(await page.locator("details[data-offer]:visible").count(), 1);
  assert.ok(await totals.isVisible());
  await viewport(1366, 768);
  await capture("06-filtered", totals, 42);
  await filter("Corrispondenza").selectOption("exact_reference");
  assert.ok(await page.getByText(/Nessuna offerta con questi filtri per 698369/).isVisible());
  assert.match(await filterRow.innerText(), /Prezzo netto non rilevato/);
  await button("Azzera filtri").click();
  await toggle(air).click();
  await toggle(typo).click();
  assert.equal(await row(typo).locator('details[data-match="uncertain"]:visible').count(), 3);
  assert.match(await row(typo).innerText(), /Compatibilità con 182004340\/10 da verificare/);
  await capture("07-uncertain-and-error", row(typo));
  await toggle(typo).click();
  await cell(belt, "kramp").click();
  const beltOffer = offer(row(belt), "K13506");
  await beltOffer.locator("summary").click();
  assert.match(await beltOffer.innerText(), /35061508\/0, 135061508\/0, 35065701\/0/);
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await button("Copia codice articolo K13506").click();
  assert.equal(await page.locator("input[readonly]").inputValue(), "K13506");
  await page.locator("input[readonly]").press("Tab");
  await viewport(390, 844);
  await capture("08-mobile-matrix", filterRow, 8);
  await capture("09-mobile-details", beltOffer);
  assert.deepEqual(await page.evaluate(n => window.testMessages.slice(n), before), []);
  assert.equal(await page.locator("summary :is(button,a),button :is(button,a)").count(), 0);
  await page.goto(app + "/?fixture#single");
  await page.getByText("4 di 4 ricerche concluse").waitFor();
  assert.equal(await page.locator("tbody").count(), 0);
  await button("Fornitore").click();
  await filter("Filtra per fornitore").selectOption("kramp");
  await button("Confronto").click();
  assert.equal(await page.locator("details[data-offer]:visible").count(), 2);
  await viewport(1024, 768);
  await capture("10-laptop", page.getByText("4 di 4 ricerche concluse"));
  await viewport(1440, 900);
  await button("Azzera filtri").click();
  await capture("11-single", page.getByText("4 di 4 ricerche concluse"));
  assert.deepEqual(errors, []);
  await page.close();
  console.log("PASS purchasing matrix, exact and compatible offers, copy and fallback, filters, links, suggestions, single and responsive views");
}
