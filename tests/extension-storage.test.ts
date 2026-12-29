import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { BatchScheduler, type StoredRun } from "../extension/batch/scheduler";
import {
  batchCounts, batchReply, batchRequest, batchSelection, MAX_BATCH_BYTES, readBatch, unchangedReply,
  validateBatchRequest, type BatchSelection, type BatchTask,
} from "../lib/extension/batch-protocol";
import { serializedByteLength } from "../lib/extension/protocol";
import { errezetaLookupReply } from "../lib/extension/errezeta-protocol";
import { krampLookupReply } from "../lib/extension/kramp-protocol";
import { tecnoGardenLookupReply } from "../lib/extension/tecnogarden-protocol";
import { batchLimit, RECOVERY_VERSION as version, SUPPLIERS } from "../lib/providers/capabilities";

const owner = { origin: "http://localhost:3000", tabId: 1, windowId: 2 };
const sender = { url: owner.origin + "/", origin: owner.origin, frameId: 0 };
const partNumbers = Array.from({ length: 40 }, (_, i) => String(35061500 + i));
const selection: BatchSelection = { partNumbers, suppliers: ["tecnogarden", "errezeta", "kramp"] };
const bytes = (value: unknown) => serializedByteLength(value)!;

test("40 is opt-in and limited to Chrome. Worst-case Unicode fits only the expanded start envelope", () => {
  const partNumbers = selection.partNumbers.map(code => "𐐀".repeat(56) + code);
  const request = batchRequest({ ...selection, partNumbers, type: "START_BATCH", executionMode: "separate" }, "r".repeat(64));
  assert.ok(bytes(request) > 4096 && bytes(request) < 16384);
  assert.equal(validateBatchRequest(request, sender, 10).ok, false);
  assert.equal(validateBatchRequest(request, sender, 40).ok, true);
  assert.equal(validateBatchRequest({ ...request, suppliers: ["granit"] }, sender, 40).ok, false);
  assert.equal(validateBatchRequest({ ...request, partNumbers: [...partNumbers, "41"] }, sender, 40).ok, false);
  assert.equal(validateBatchRequest({ ...request, type: "GET_BATCH_STATUS" }, sender, 40).ok, false);
  assert.equal(batchSelection(partNumbers, selection.suppliers, 10), undefined);
  assert.equal(batchLimit("deterministic", version), 10);
  assert.equal(batchLimit("chrome_extension", "0.7.1"), 10);
});

// Synthetic, schema-valid connector responses. One price is intentionally missing
// on every task. Dense labels exercise the snapshot limit without adding HTML.
function reply(task: BatchTask, count: number) {
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  const base = { status: "collected" as const, candidateCount: count, durationMs: 2000 };
  const description = (i: number) => "Cinghia di trasmissione " + i + (count === 30 ? "輪".repeat(360) : "");
  const fields = (i: number) => ({
    ...(i > 1 && { customerPriceLabel: "16,51 €" }), availabilityText: "Disponibile a magazzino",
  });
  const result = task.supplier === "kramp" ? krampLookupReply(task.id, version, {
    ...base, products: numbers.map(i => ({
      ...fields(i), supplierArticleCode: "K-" + i, description: description(i),
      url: "https://www.kramp.com/shop-it/it/p/cinghia--" + i,
      originalCodesLabel: task.query, grossPriceLabel: "30,25 €", unitLabel: "Ciascuno",
    })),
  }) : task.supplier === "errezeta" ? errezetaLookupReply(task.id, version, {
    ...base, products: numbers.map(i => ({
      ...fields(i), supplierArticleCode: "E-" + i, description: description(i),
      url: "https://errezetagarden.com/cinghie/" + i + "-fixture.html",
      compatibleCodesLabel: task.query, listPriceLabel: "30,25 €", vatLabel: "Tasse escluse",
    })),
  }) : tecnoGardenLookupReply(task.id, version, {
    ...base, products: numbers.map(i => ({
      ...fields(i), supplierCode: "TG-" + i, title: description(i),
      productUrl: "https://www.tecnogarden.com/catalogo-articoli/prodotti/fixture/" + i,
      references: task.query, listPriceLabel: "30,25 €", nature: "ADATTABILE",
    })),
  });
  return result;
}

function pilot(separate: boolean, count: number) {
  let stored: StoredRun | undefined;
  let time = 1_798_500_000_000;
  let maxActive = 0;
  let maxReply = 0;
  const calls = new Set<string>();
  const last = new Map<string, number>();
  const active = new Map<string, () => void>();
  const options = {
    version, limit: 40 as const, now: () => time, schedule: () => {}, used: async () => false,
    load: async () => stored && structuredClone(stored),
    save: async (run?: StoredRun) => { stored = run; },
    windows: {
      open: async () => ({ windowId: 3, progressTabId: 4, documentId: "progress" }),
      verify: async () => true, canStartForeground: async () => true, close: async () => {},
    },
    lookup(task: BatchTask, windowId: number) {
      assert.equal(windowId, separate ? 3 : owner.windowId);
      assert.ok(!active.has(task.supplier) && !calls.has(task.id));
      const delay = SUPPLIERS[task.supplier].chromeBatchDelayMs;
      assert.ok(delay !== null && time - (last.get(task.supplier) ?? 0) >= delay);
      calls.add(task.id);
      return new Promise(resolve => {
        active.set(task.supplier, () => {
          active.delete(task.supplier);
          last.set(task.supplier, time);
          const outcome = reply(task, count);
          maxReply = Math.max(maxReply, bytes(outcome));
          resolve(outcome);
        });
        maxActive = Math.max(maxActive, active.size);
      });
    },
  };
  let scheduler = new BatchScheduler(options);
  return {
    get batch() { return stored!.batch; },
    get run() { return stored!; },
    get scheduler() { return scheduler; },
    get maxActive() { return maxActive; },
    get maxReply() { return maxReply; },
    calls, active,
    async start() {
      const result = await scheduler.start(owner, "start", separate ? { ...selection, executionMode: "separate" } : selection);
      assert.ok(result);
      await setImmediate();
      await scheduler.wake();
    },
    async restart() {
      active.clear();
      scheduler = new BatchScheduler(options);
      await scheduler.ready;
    },
    async tick() {
      time += 1000;
      await scheduler.wake();
      await setImmediate();
    },
  };
}

for (const [separate, offers] of [[false, 3], [true, 3], [true, 30]] as const) {
  test(`120 paced tasks, separate=${separate}, ${offers} offers per reply`, async () => {
    const f = pilot(separate, offers);
    await f.start();
    assert.equal(f.batch.tasks.length, 120);
    const first = [...f.active.values()][0];
    first();
    await setImmediate();
    await f.tick();
    assert.equal(batchCounts(f.batch).completed, 1);
    assert.equal(f.calls.size, 4); // fastest queue advances before either slower queue finishes
    const preserved = structuredClone(f.batch.tasks[0]);
    for (let i = 0; i < 100 && f.scheduler.busy; i++) {
      for (const complete of [...f.active.values()]) complete();
      await setImmediate();
      await f.tick();
    }
    assert.equal(f.maxActive, 3);
    assert.equal(f.calls.size, 120);
    assert.deepEqual(f.batch.tasks[0], preserved);
    const counts = batchCounts(f.batch);
    assert.equal(counts.completed + counts.storage_limit, 120);
    assert.equal(counts.storage_limit > 0, offers === 30);
    assert.ok(bytes(f.batch) <= MAX_BATCH_BYTES);
    const view = readBatch(f.batch, version, 40);
    assert.ok(view);
    assert.equal(readBatch(f.batch, version, 10), undefined);
    const products = f.batch.tasks.flatMap(t => t.reply ? (t.reply as ReturnType<typeof reply>).outcome.products as unknown[] : []);
    assert.equal(products.length, counts.completed * offers);
    assert.equal(view.tasks.flatMap(t => t.result?.offers ?? []).length, products.length);
    const requestId = "r".repeat(36);
    console.log("synthetic snapshot", JSON.stringify({
      separate, offers, completed: counts.completed, storageLimit: counts.storage_limit,
      batch: bytes(f.batch), stored: bytes(f.run), largestReply: f.maxReply,
      meanProduct: Math.round(products.reduce<number>((sum, p) => sum + bytes(p), 0) / products.length),
      fullPoll: bytes(batchReply(requestId, version, f.batch, true)),
      unchangedPoll: bytes(unchangedReply(requestId, version, f.batch.batchId, f.batch.revision!)),
    }));
  });
}

test("40-code worker recovery and cancellation retain completed offers in both modes", async () => {
  for (const separate of [false, true]) {
    const f = pilot(separate, 3);
    await f.start();
    for (const finish of f.active.values()) finish();
    await setImmediate();
    await f.tick();
    await f.tick();
    await f.restart();
    const counts = batchCounts(f.batch);
    assert.equal(counts.completed, 3);
    assert.equal(counts.interrupted, 3);
    assert.equal(counts.suspended, 114);
    const { batchId, revision } = f.batch;
    assert.ok(await f.scheduler.resume(owner, batchId, revision!));
    await setImmediate();
    await f.tick();
    await f.tick();
    assert.equal(f.calls.size, 9);
    await f.scheduler.control(owner, batchId, "CANCEL_BATCH");
    for (const finish of f.active.values()) finish();
    await setImmediate();
    await f.tick();
    assert.equal(f.calls.size, 9);
    assert.equal(batchCounts(f.batch).cancelled, 114);
    assert.equal(batchCounts(f.batch).completed, 3);
    assert.ok(readBatch(f.batch, version, 40));
  }
});
