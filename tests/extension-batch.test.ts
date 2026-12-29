import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { BatchScheduler, type ExecutionWindow, type ExecutionWindows, type StoredRun } from "../extension/batch/scheduler";
import {
  batchCounts, batchReply, batchRequest, batchSelection, batchTasks, readBatch, validateBatchReply, validateBatchRequest,
  type BatchSelection, type BatchTask, type ChromeBatch,
} from "../lib/extension/batch-protocol";
import type { ChromeExternalRuntime } from "../lib/extension/client";
import { errezetaLookupReply } from "../lib/extension/errezeta-protocol";
import { krampLookupReply, type KrampLookupStatus } from "../lib/extension/kramp-protocol";
import { tecnoGardenLookupReply } from "../lib/extension/tecnogarden-protocol";
import { BATCH_VERSION as version, type ChromeBatchSupplier } from "../lib/providers/capabilities";
import { executeSearch } from "../lib/providers/search";
import { parsePartNumberLines } from "../lib/search-input";

const sender = { url: "http://localhost:3000/", origin: "http://localhost:3000", frameId: 0 };
const owner = { origin: sender.origin, tabId: 5, windowId: 3 };
const codes = ["00698369", "182004340/1"];
const sites: ChromeBatchSupplier[] = ["tecnogarden", "errezeta", "kramp"];
const selection: BatchSelection = { partNumbers: codes, suppliers: sites };
const start = batchRequest({ type: "START_BATCH", ...selection }, "start");
const empty = { status: "no_matches" as const, candidateCount: 0, products: [], durationMs: 42 };

function fixture(concurrency = 4, windows?: ExecutionWindows) {
  let stored: StoredRun | undefined;
  let time = 100;
  let timer: number | undefined;
  let maximum = 0;
  const used = new Set<string>();
  const calls: BatchTask[] = [];
  const active = new Map<ChromeBatchSupplier, {
    task: BatchTask; signal: AbortSignal; resolve(reply: unknown): void; reject(error: Error): void;
  }>();
  const options = {
    windows, version, concurrency, now: () => time, delayMs: () => 10,
    load: async () => structuredClone(stored),
    used: async (id: string) => used.has(id),
    save: async (run?: StoredRun, id?: string) => {
      if (id) used.add(id);
      stored = structuredClone(run);
    },
    schedule: (ms?: number) => { timer = ms; },
    lookup: (task: BatchTask, windowId: number, signal: AbortSignal) => {
      assert.equal(windowId, stored?.execution?.windowId ?? owner.windowId);
      assert.equal(stored?.batch.tasks.find(t => t.id === task.id)?.state, "running");
      assert.ok(!active.has(task.supplier));
      calls.push(task);
      return new Promise<unknown>((resolve, reject) => {
        active.set(task.supplier, { task, signal, resolve, reject });
        maximum = Math.max(maximum, active.size);
      });
    },
  };
  const scheduler = new BatchScheduler(options);
  return {
    scheduler, active, calls, options,
    get batch() { return stored!.batch; },
    get maximum() { return maximum; },
    get timer() { return timer; },
    async start(input = selection) {
      const batch = await scheduler.start(owner, "start", input);
      assert.ok(batch);
      assert.equal(batchCounts(batch).pending, input.partNumbers.length * input.suppliers.length);
      await scheduler.wake();
      return batch.batchId;
    },
    elapse(ms: number) { time += ms; },
    async advance(ms = 10) { time += ms; await scheduler.wake(); },
    async finish(site: ChromeBatchSupplier, response?: (id: string) => unknown) {
      const item = active.get(site)!;
      active.delete(site);
      const reply = response ? response(item.task.id) : {
        tecnogarden: tecnoGardenLookupReply, kramp: krampLookupReply, errezeta: errezetaLookupReply,
      }[site](item.task.id, version, empty);
      if (reply instanceof Error) item.reject(reply);
      else item.resolve(reply);
      await setImmediate();
    },
  };
}

test("only exact bounded grants are accepted, including ten maximum-length codes", () => {
  const valid = (value: unknown) => validateBatchRequest(value, sender).ok;
  assert.ok(valid(start));
  assert.ok(valid({ ...start, partNumbers: Array.from({ length: 10 }, (_, i) => "字".repeat(63) + i) }));
  for (const partNumbers of [[], ["1"], ["1", "1"], ["1", ".."], ["1", " a"], ["1", "https://x"],
    ["1", "A".repeat(65)], Array.from({ length: 11 }, (_, i) => String(i))]) {
    assert.equal(valid({ ...start, partNumbers }), false);
  }
  for (const suppliers of [[], ["granit"], ["kramp", "granit"], ["kramp", "kramp"], ["other"], ["__proto__"]]) {
    assert.equal(valid({ ...start, suppliers }), false);
  }
  for (const patch of [{ requestId: "" }, { requestId: "x".repeat(65) }, { protocolVersion: 2 },
    { url: "https://other.invalid" }, { type: "RETRY_TASK" }, { delay: 0 }, { script: "x".repeat(4096) }]) {
    assert.equal(valid({ ...start, ...patch }), false);
  }
  for (const change of [{ frameId: 1 }, { origin: undefined }, { origin: "http://127.0.0.1:3000" },
    { origin: "http://localhost:3001", url: "http://localhost:3001/" }]) {
    assert.equal(validateBatchRequest(start, { ...sender, ...change }).ok, false);
  }
  const cancel = batchRequest({ type: "CANCEL_BATCH", batchId: "id" }, "cancel");
  assert.ok(valid(cancel));
  assert.equal(valid({ ...cancel, batchId: "*" }), false);
  assert.equal(valid({ ...cancel, suppliers: sites }), false);
});

test("two products, one supplier, deduplicated first-seen references, pacing and replay protection", async () => {
  const f = fixture();
  const partNumbers = parsePartNumberLines(" 00698369 \n182004340/1\n00698369\n");
  assert.deepEqual(partNumbers, codes);
  const batchId = await f.start({ partNumbers, suppliers: ["kramp"] });
  assert.equal(await f.scheduler.start(owner, "other", selection), undefined);
  assert.equal(await f.scheduler.control(owner, batchId, "CLEAR_BATCH"), undefined);
  await f.finish("kramp");
  await f.advance(9);
  assert.equal(f.calls.length, 1);
  assert.equal(f.timer, 1);
  await f.advance(1);
  await f.finish("kramp");
  assert.deepEqual(f.calls.map(task => task.query), codes);
  assert.equal(batchCounts(f.batch).completed, 2);
  assert.equal(await f.scheduler.control(owner, batchId, "CLEAR_BATCH"), null);
  const restarted = new BatchScheduler(f.options);
  assert.equal(await restarted.start(owner, "start", selection), undefined);
});

test("ten codes across all three queues stay within the global and per-site limits", async () => {
  for (const cap of [1, 2, 4, 20]) {
    const f = fixture(cap);
    const partNumbers = Array.from({ length: 10 }, (_, i) => "000" + i);
    await f.start({ partNumbers, suppliers: sites });
    for (let step = 0; step < 30; step++) {
      const supplier = f.active.keys().next().value;
      assert.ok(supplier);
      await f.finish(supplier);
      await f.advance();
    }
    assert.equal(f.maximum, Math.min(3, cap));
    assert.equal(new Set(f.calls.map(t => t.id)).size, 30);
    for (const id of sites) assert.deepEqual(f.calls.filter(t => t.supplier === id).map(t => t.query), partNumbers);
    assert.deepEqual(batchCounts(f.batch), {
      total: 30, completed: 30, pending: 0, running: 0, failed: 0, intervention: 0, cancelled: 0,
    });
    assert.ok(readBatch(f.batch, version));
  }
});

test("partial multi-offer results publish while a slow supplier runs and another fails", async () => {
  const f = fixture();
  await f.start();
  await f.finish("kramp", id => krampLookupReply(id, version, {
    status: "collected", candidateCount: 3, durationMs: 10, incomplete: true,
    products: ["01", "02"].map(sku => ({
      url: "https://www.kramp.com/shop-it/it/p/fixture-" + sku, description: "Filtro " + sku,
      supplierArticleCode: sku, originalCodesLabel: codes[0],
    })),
  }));
  const partial = readBatch(f.batch, version)?.tasks[2].result;
  assert.equal(partial?.status, "partial");
  assert.equal(partial.offers.length, 2);
  assert.equal(partial.offers[0].customerPrice, undefined);
  await f.finish("tecnogarden", () => new Error("private failure"));
  await f.advance();
  assert.equal(f.active.get("kramp")?.task.query, codes[1]);
  assert.equal(f.active.get("errezeta")?.task.query, codes[0]);
  assert.deepEqual(batchCounts(f.batch), {
    total: 6, completed: 1, failed: 1, intervention: 0, pending: 1, running: 3, cancelled: 0,
  });
  assert.doesNotMatch(JSON.stringify(f.batch), /private failure/);
});

test("expiry, revoked access, restrictions and tab takeover stop only that supplier", async () => {
  for (const status of ["login_required", "permission_denied", "access_restricted", "access_unverified", "tab_released"] as KrampLookupStatus[]) {
    const f = fixture();
    await f.start({ suppliers: ["kramp", "tecnogarden"], partNumbers: [...codes, "3"] });
    await f.finish("kramp");
    await f.advance();
    await f.finish("kramp", id => krampLookupReply(id, version, { ...empty, status }));
    for (let i = 0; i < 3; i++) {
      await f.finish("tecnogarden");
      await f.advance();
    }
    assert.equal(batchCounts(f.batch).completed, 4);
    assert.equal(batchCounts(f.batch).intervention, 2);
    assert.equal(f.calls.length, 5);
    assert.equal(f.scheduler.busy, false);
    assert.ok(readBatch(f.batch, version));
  }
});

test("only the starting tab and origin can cancel, late replies cannot publish or restart work", async () => {
  const f = fixture();
  const id = await f.start();
  await f.finish("tecnogarden");
  for (const foreign of [{ ...owner, tabId: 6 }, { ...owner, origin: "http://127.0.0.1:3000" }]) {
    assert.equal(await f.scheduler.control(foreign, id, "GET_BATCH_STATUS"), undefined);
    assert.equal(await f.scheduler.control(foreign, id, "CANCEL_BATCH"), undefined);
  }
  assert.equal(await f.scheduler.control(owner, "wrong", "CANCEL_BATCH"), undefined);
  const cancelled = await f.scheduler.control(owner, id, "CANCEL_BATCH");
  assert.ok(cancelled);
  assert.equal(batchCounts(cancelled).cancelled, 5);
  assert.ok([...f.active.values()].every(item => item.signal.aborted));
  assert.equal(await f.scheduler.start(owner, "other", selection), undefined);
  await f.finish("errezeta");
  await f.finish("kramp");
  await f.advance();
  assert.deepEqual(f.batch, cancelled);
  assert.equal(f.calls.length, 3);
  assert.equal(batchCounts(f.batch).completed, 1);
  assert.equal(f.scheduler.busy, false);
});

test("worker restoration preserves terminal results and pacing without replaying interrupted claims", async () => {
  const f = fixture();
  const id = await f.start();
  await f.finish("kramp");
  const restored = new BatchScheduler(f.options);
  await restored.ready;
  await restored.wake();
  assert.equal(f.calls.length, 3);
  assert.equal(batchCounts(f.batch).failed, 4);
  assert.equal(batchCounts(f.batch).completed, 1);
  const snapshot = await restored.control(owner, id, "GET_BATCH_STATUS");
  assert.deepEqual(snapshot, f.batch);
  f.elapse(10);
  await restored.wake();
  await restored.wake();
  assert.equal(f.calls.length, 4);
  assert.equal(f.calls[3].supplier, "kramp");
  assert.equal(f.calls[3].query, codes[1]);
});

test("validated batch replies cannot change query, site, task, product origin or run", async () => {
  const f = fixture();
  const batchId = await f.start();
  await f.finish("kramp");
  const operation = { type: "GET_BATCH_STATUS" as const, batchId };
  const reply = batchReply("poll", version, f.batch, true);
  assert.ok(validateBatchReply(reply, operation, "poll", version));
  assert.equal(validateBatchReply(reply, operation, "other", version), undefined);
  assert.equal(validateBatchReply(reply, { ...operation, batchId: "old" }, "poll", version), undefined);
  for (const patch of [{ query: "unknown" }, { supplier: "granit" }, { id: "other" }, { state: "pending" },
    { reply: krampLookupReply("other", version, empty) },
    { reply: krampLookupReply(f.batch.tasks[2].id, version, { ...empty, status: "collected", candidateCount: 1,
      products: [{ supplierArticleCode: "1", description: "demo", url: "https://other.invalid/" }] }) }]) {
    const changed = structuredClone(reply);
    Object.assign(changed.batch!.tasks[2], patch);
    assert.equal(validateBatchReply(changed, operation, "poll", version), undefined);
  }
});

test("the provider sends a single bounded start and keeps older Chrome builds single-code", async t => {
  const sent: unknown[] = [];
  const runtime: ChromeExternalRuntime = {
    sendMessage(_extension, message, done) {
      sent.push(message);
      const { requestId } = message as typeof start;
      const batch: ChromeBatch = { ...selection, batchId: "fixture", startedAt: 1, tasks: batchTasks("fixture", selection) };
      done(batchReply(requestId, version, batch, true));
    },
  };
  Object.assign(globalThis, { chrome: { runtime } });
  t.after(() => Reflect.deleteProperty(globalThis, "chrome"));
  const request = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected local request"); });
  const input = { ...selection, method: "chrome_extension" as const, agentModel: "gpt-6-astra" as const, extensionVersion: version };
  await assert.rejects(executeSearch({ ...input, extensionVersion: "0.6.0" }), /0\.7\.0/);
  await assert.rejects(executeSearch({ ...input, suppliers: ["granit", "kramp"] }), /Granit/);
  await assert.rejects(executeSearch({ ...input, separateWindow: true }), /0\.7\.1/);
  assert.equal(batchSelection(codes, ["kramp", "granit"]), undefined);
  const result = await executeSearch({ ...input, partNumbers: [...codes, codes[0]] });
  assert.ok("batchId" in result);
  assert.equal(sent.length, 1);
  assert.deepEqual(result.partNumbers, codes);
  assert.ok(validateBatchRequest(sent[0], sender).ok);
  assert.equal(request.mock.callCount(), 0);
});

const separate: BatchSelection = { ...selection, executionMode: "separate" };
const execution = { windowId: 20, progressTabId: 21, documentId: "progress-doc" };

function executionFixture() {
  const closed: ExecutionWindow[] = [];
  const windows: ExecutionWindows = {
    open: async () => execution,
    verify: async ref => ref.documentId === execution.documentId,
    close: async ref => { closed.push(ref); },
  };
  return { f: fixture(4, windows), closed, windows };
}

test("the dedicated window is an exact opt-in with no caller-supplied tab or window IDs", () => {
  const grant = { ...start, executionMode: "separate" as const };
  const request = validateBatchRequest(grant, sender);
  assert.ok(request.ok);
  assert.deepEqual(request.request, grant);
  for (const patch of [{ executionMode: "hidden" }, { executionMode: true }, { windowId: 20 },
    { tabId: 21 }, { url: "chrome://settings" }, { incognito: true }, { suppliers: ["granit"] }]) {
    assert.equal(validateBatchRequest({ ...grant, ...patch }, sender).ok, false);
  }
  const response = batchReply("start", "0.7.1", {
    ...selection, batchId: "x", startedAt: 1, tasks: batchTasks("x", selection),
  }, true);
  assert.equal(validateBatchReply(response, grant, "start", "0.7.1"), undefined);
});

test("cancel while Chrome creates a window cleans up a late progress tab without dispatch", async () => {
  const { f, closed, windows } = executionFixture();
  let resolve!: (ref: ExecutionWindow) => void;
  windows.open = () => new Promise(done => { resolve = done; });
  const id = await f.start(separate);
  assert.equal(f.calls.length, 0);
  await f.scheduler.control(owner, id, "CANCEL_BATCH");
  assert.equal(batchCounts(f.batch).cancelled, 6);
  assert.equal(f.scheduler.busy, true);
  resolve(execution);
  await setImmediate();
  await f.scheduler.wake();
  assert.deepEqual(closed, [execution]);
  assert.equal(f.scheduler.busy, false);
  assert.equal(f.calls.length, 0);
});

test("a creation failure cannot fall back to the app window or recreate itself", async () => {
  const { f, windows } = executionFixture();
  let opens = 0;
  windows.open = async () => { opens++; throw new Error("unavailable"); };
  await f.start(separate);
  await setImmediate();
  await f.scheduler.wake();
  assert.equal(opens, 1);
  assert.equal(f.batch.interruption, "window_unavailable");
  assert.equal(batchCounts(f.batch).failed, 6);
  assert.ok(readBatch(f.batch, version));
  assert.equal(f.calls.length, 0);
});

test("the progress tab has no external ownership and cancellation drains workers before cleanup", async () => {
  const { f, closed } = executionFixture();
  const id = await f.start(separate);
  await f.advance();
  assert.deepEqual(f.scheduler.dedicatedRun?.owner, owner);
  assert.deepEqual(f.scheduler.dedicatedRun?.execution, execution);
  assert.equal(f.active.size, 3);
  assert.equal(await f.scheduler.control({ ...owner, tabId: execution.progressTabId }, id, "CANCEL_BATCH"), undefined);
  await f.finish("kramp");
  await f.scheduler.control(owner, id, "CANCEL_BATCH");
  await f.finish("tecnogarden");
  assert.deepEqual(closed, []);
  await f.finish("errezeta");
  assert.deepEqual(closed, [execution]);
  assert.equal(batchCounts(f.batch).completed, 1);
  assert.equal(batchCounts(f.batch).cancelled, 5);
  await f.scheduler.windowLost(id);
  assert.equal(f.batch.interruption, undefined);
});

test("a worker cannot re-adopt matching window and tab IDs when the progress document changed", async () => {
  const { f, windows, closed } = executionFixture();
  await f.start(separate);
  await f.advance();
  await f.finish("kramp");
  const calls = f.calls.length;
  windows.verify = async () => false;
  const restored = new BatchScheduler(f.options);
  await restored.ready;
  await restored.wake();
  assert.equal(f.calls.length, calls);
  assert.deepEqual(closed, []);
  assert.equal(batchCounts(f.batch).completed, 1);
  assert.equal(f.batch.interruption, "window_unavailable");
  assert.equal(restored.busy, false);
});

test("a late close callback cannot cancel a completed run or displace a later one", async () => {
  const { f, closed } = executionFixture();
  const id = await f.start({ ...separate, suppliers: ["kramp"] });
  await f.advance();
  await f.finish("kramp");
  await f.advance();
  await f.finish("kramp");
  await f.scheduler.windowLost(id);
  assert.equal(batchCounts(f.batch).completed, 2);
  assert.deepEqual(closed, [execution]);
  assert.ok(await f.scheduler.start(owner, "second", separate));
  await f.advance();
  await f.scheduler.windowLost(id);
  assert.ok(f.scheduler.busy);
  assert.equal(f.batch.interruption, undefined);
});
