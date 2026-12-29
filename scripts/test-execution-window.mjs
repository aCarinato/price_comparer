import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { CHROME_EXTENSION_ID } from "../lib/extension/config.ts";

async function until(read, description, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await read();
    if (value) return value;
    await pause(75);
  }
  throw new Error("Timed out waiting for " + description);
}

// Only called inside the DNS-disabled, intercepted unified search fixture.
export async function testExecutionWindow({ page, context, codes, requests, hold, expire }) {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const progressUrl = "chrome-extension://" + CHROME_EXTENSION_ID + "/progress.html";
  const progressPage = () => context.pages().find(p => p.url() === progressUrl);
  const snapshot = () => worker.evaluate(async () => {
    const run = JSON.parse((await chrome.storage.session.get("currentBatch")).currentBatch ?? "null");
    const tabs = await chrome.tabs.query({});
    return { run, tabs, contexts: await chrome.runtime.getContexts({}) };
  });
  const button = page.locator('button[type="submit"]');
  const app = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]);
  const input = page.locator("#part-number");
  await input.fill(codes.slice(0, 5).join("\n"));
  assert.ok(await page.getByRole("radio", { name: "Finestra attuale" }).isChecked());
  await page.getByRole("radio", { name: "Finestra separata" }).check();

  async function start() {
    await button.click();
    const progress = await until(progressPage, "the bundled progress page");
    await progress.locator("#cancel:enabled").waitFor({ timeout: 10000 });
    const { run, tabs } = await snapshot();
    const { progressTabId, windowId } = run.execution;
    assert.equal(run.owner.tabId, app.id);
    assert.equal(run.owner.windowId, app.windowId);
    assert.notEqual(windowId, app.windowId);
    assert.equal(tabs.find(tab => tab.id === progressTabId)?.active, true);
    assert.ok(tabs.filter(tab => tab.windowId === windowId).every(tab => !tab.incognito));
    assert.equal(run.batch.executionMode, "separate");
    assert.equal(await progress.locator("#suppliers article").count(), run.batch.suppliers.length);
    return { progress, windowId, progressTabId };
  }

  try {
    hold(true);
    const { progress, windowId, progressTabId } = await start();
    const supplierTabs = await until(async () => {
      const { tabs } = await snapshot();
      const sites = tabs.filter(t => t.url?.startsWith("https://"));
      return sites.length === 3 && sites;
    }, "three concurrent supplier tabs");
    assert.ok(supplierTabs.every(t => t.windowId === windowId && !t.active));
    assert.equal((await snapshot()).tabs.find(t => t.active && t.windowId === windowId)?.id, progressTabId);
    assert.ok(!((await progress.locator("body").innerText()).includes(codes[0])));
    await until(async () => await progress.locator("progress").evaluate(p => p.value > 0), "progress update");
    const extra = await worker.evaluate(id => chrome.tabs.create({ windowId: id, url: "about:blank", active: false }), windowId);
    const mainExtra = await worker.evaluate(id => chrome.tabs.create({ windowId: id, url: "about:blank", active: true }), app.windowId);
    assert.ok(!(await snapshot()).tabs.find(t => t.id === app.id).active);
    await progress.getByRole("button", { name: "Torna a Ricambi Chiari" }).click();
    await until(async () => (await snapshot()).tabs.some(t => t.id === app.id && t.active), "return to app");
    await progress.getByRole("button", { name: "Annulla batch" }).click();
    await page.getByText("Batch Chrome annullato", { exact: true }).waitFor();
    await until(async () => {
      const { tabs } = await snapshot();
      const remaining = tabs.filter(t => t.windowId === windowId);
      return remaining.length === 1 && remaining[0].id === extra.id;
    }, "cleanup without closing the personal tab");
    assert.ok((await snapshot()).tabs.some(t => t.id === mainExtra.id));
    await worker.evaluate(ids => chrome.tabs.remove(ids), [mainExtra.id, extra.id]);
    assert.ok((await snapshot()).run.batch.tasks.some(t => t.state === "completed"));
    console.log("PASS isolated execution, original app ownership, selected progress, three queues, cancellation and personal tab safety");
    const kramp = tab => tab.url?.startsWith("https://www.kramp.com/shop-it/it/search/");
    const working = async () => until(async () => (await snapshot()).tabs.find(kramp), "Kramp working tab");
    const ended = async label => {
      await page.getByText(label, { exact: true }).waitFor({ timeout: 35000 });
      await until(() => !progressPage(), "progress cleanup");
      const { run } = await snapshot();
      assert.ok(run.batch.tasks.every(t => !["running", "pending"].includes(t.state)));
      assert.ok(!run.execution);
      return run.batch;
    };
    const closeTab = id => worker.evaluate(id => chrome.tabs.remove(id), id);

    await input.fill(codes.slice(0, 3).join("\n"));
    expire(true);
    const expired = await start();
    await expired.progress.locator("#suppliers .warning").filter({ hasText: "Da verificare 1 · Sospese 1" }).waitFor({ timeout: 15000 });
    await expired.progress.locator("#cancel").click();
    await ended("Batch Chrome annullato");
    expire(false);
    console.log("PASS progress marks an expired supplier while other queues continue");
    await page.getByRole("checkbox", { name: /^Errezeta/ }).uncheck();
    const closedWindow = await start();
    await working();
    await until(async () => (await snapshot()).run.batch.tasks.some(t => t.state === "completed"), "first completed result");
    await worker.evaluate(id => chrome.windows.remove(id), closedWindow.windowId);
    const interrupted = await ended("Batch Chrome interrotto");
    assert.equal(interrupted.interruption, "window_closed");
    assert.ok(interrupted.tasks.some(t => t.state === "completed"));
    const before = requests.kramp.length;
    await pause(1200);
    assert.equal(requests.kramp.length, before);
    assert.ok(!progressPage());
    console.log("PASS closing the execution window stops dispatch and preserves prior results");

    await page.getByRole("checkbox", { name: /^Tecno/ }).uncheck();
    const closedTab = await start();
    await working();
    const personal = await worker.evaluate(id => chrome.tabs.create({ windowId: id, url: "about:blank", active: true }), closedTab.windowId);
    await closeTab(closedTab.progressTabId);
    assert.equal((await ended("Batch Chrome interrotto")).interruption, "window_closed");
    await until(async () => {
      const tabs = (await snapshot()).tabs.filter(t => t.windowId === closedTab.windowId);
      return tabs.length === 1 && tabs[0].id === personal.id;
    }, "personal tab preserved on progress closure");
    await closeTab(personal.id);
    console.log("PASS closing progress alone interrupts the batch and preserves personal tabs");

    const navigated = await start();
    await working();
    await worker.evaluate(id => chrome.tabs.update(id, { url: "about:blank" }), navigated.progressTabId);
    await ended("Batch Chrome interrotto");
    assert.ok((await snapshot()).tabs.some(t => t.id === navigated.progressTabId));
    await closeTab(navigated.progressTabId);
    console.log("PASS navigation away from the progress page releases the tab");

    const reloaded = await start();
    await working();
    const seen = requests.kramp.length;
    const original = (await snapshot()).run.batch;
    await reloaded.progress.reload();
    await page.getByText("Batch Chrome interrotto", { exact: true }).waitFor();
    assert.equal(await reloaded.progress.evaluate(() => chrome.runtime.sendMessage("READ_PROGRESS")), false);
    assert.equal(await reloaded.progress.evaluate(() => chrome.runtime.sendMessage("CANCEL_FROM_PROGRESS")), false);
    const stopped = (await snapshot()).run.batch;
    assert.equal(stopped.interruption, "progress_lost");
    assert.deepEqual(stopped.tasks.map(t => t.state), ["interrupted", "suspended", "suspended"]);
    await closeTab(reloaded.progressTabId);
    await page.reload();
    const resume = page.getByRole("button", { name: "Riprendi ricerca" });
    await resume.waitFor();
    assert.ok(await resume.isDisabled());
    await page.getByRole("checkbox", { name: /Ho verificato/ }).check();
    hold(false);
    await resume.click();
    await page.getByText("Batch Chrome in corso", { exact: true }).waitFor();
    const resumed = await ended("Batch Chrome interrotto");
    assert.equal(resumed.batchId, original.batchId);
    assert.deepEqual(resumed.tasks.map(t => t.state), ["interrupted", "completed", "completed"]);
    assert.deepEqual(requests.kramp.slice(seen), codes.slice(1, 3));
    hold(true);
    console.log("PASS progress reload releases the document, app refresh and explicit resume skip the interrupted code");

    const closedSupplier = await start();
    await closeTab((await working()).id);
    const released = await ended("Batch Chrome terminato");
    assert.ok(released.tasks.every(t => t.state === "intervention"));
    assert.ok(!(await snapshot()).tabs.some(t => t.windowId === closedSupplier.windowId));
    console.log("PASS unplanned supplier tab closure stops its queue and removes the verified progress tab");

    for (const action of ["select", "move"]) {
      const job = await start();
      const tab = await working();
      if (action === "select") await worker.evaluate(id => chrome.tabs.update(id, { active: true }), tab.id);
      else await worker.evaluate(({ id, windowId }) => chrome.tabs.move(id, { windowId, index: -1 }),
        { id: tab.id, windowId: app.windowId });
      const outcome = await ended("Batch Chrome terminato");
      assert.ok(outcome.tasks.every(t => t.state === "intervention"));
      const preserved = (await snapshot()).tabs.find(t => t.id === tab.id);
      assert.equal(preserved.windowId, action === "move" ? app.windowId : job.windowId);
      assert.equal(preserved.url, tab.url);
      await closeTab(tab.id);
      console.log("PASS supplier tab released after " + action);
    }

    hold(false);
    await input.fill(codes.slice(0, 5).join("\n"));
    await page.getByRole("checkbox", { name: /^Tecno/ }).check();
    const completed = await start();
    const userTab = await worker.evaluate(id => chrome.tabs.create({ windowId: id, active: false, url: "about:blank" }), completed.windowId);
    const copy = await worker.evaluate(({ windowId, url }) => chrome.tabs.create({ windowId, url, active: false }),
      { windowId: app.windowId, url: progressUrl });
    const copiedPage = await until(() => context.pages().find(p => p !== completed.progress && p.url() === progressUrl), "unbound progress copy");
    assert.equal(await copiedPage.evaluate(() => chrome.runtime.sendMessage("CANCEL_FROM_PROGRESS")), false);
    assert.equal(await copiedPage.evaluate(() => chrome.runtime.sendMessage("READ_PROGRESS")), false);
    await closeTab(copy.id);
    await page.reload();
    await page.getByText("Batch Chrome in corso", { exact: true }).waitFor();
    assert.ok(await page.getByRole("radio", { name: "Finestra separata" }).isChecked());
    const batch = await ended("Batch Chrome terminato");
    assert.equal(batch.tasks.length, 10);
    assert.ok(batch.tasks.every(t => t.state === "completed"));
    const personalTabs = (await snapshot()).tabs.filter(t => t.windowId === completed.windowId);
    assert.deepEqual(personalTabs.map(t => t.id), [userTab.id]);
    await closeTab(userTab.id);
    console.log("PASS copied page denied, app refresh, five codes across two suppliers and successful cleanup");

    await input.fill(codes.slice(0, 2).join("\n"));
    const final = await start();
    await working();
    await page.getByRole("button", { name: "Annulla batch" }).click();
    await ended("Batch Chrome annullato");
    await until(async () => !(await snapshot()).tabs.some(t => t.windowId === final.windowId), "empty window closed after app cancellation");
    console.log("PASS application cancellation closes only the empty working window");

    hold(true);
    const orphan = await start();
    await working();
    const other = await worker.evaluate(async () => chrome.windows.create({ type: "normal", url: "about:blank" }));
    const previous = (await snapshot()).run.batch.batchId;
    await worker.evaluate(id => chrome.windows.remove(id), app.windowId);
    await until(async () => {
      const { run, tabs } = await snapshot();
      return !run && !tabs.some(t => t.windowId === orphan.windowId);
    }, "orphan interrupted and cleared");
    assert.ok((await snapshot()).tabs.some(t => t.windowId === other.id));
    const replacement = await context.newPage();
    await replacement.goto("http://127.0.0.1:3000/");
    const denied = await replacement.evaluate(({ id, batchId }) => chrome.runtime.sendMessage(id,
      { protocolVersion: 1, type: "GET_BATCH_STATUS", requestId: crypto.randomUUID(), batchId }),
      { id: CHROME_EXTENSION_ID, batchId: previous });
    assert.equal(denied.ok, false);
    console.log("PASS original window closure clears orphaned run, preserves unrelated window and denies a new app tab");
  } catch (error) {
    const { run, tabs, contexts } = await snapshot();
    console.error({ states: run?.batch.tasks.map(t => t.state), contexts,
      tabs: tabs.map(({ id, windowId, active, status, url }) => ({ id, windowId, active, status, url })) });
    throw error;
  }
}
