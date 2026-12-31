import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate, setTimeout as pause } from "node:timers/promises";
import { BatchScheduler, type ExecutionWindow, type ExecutionWindows, type StoredRun } from "../extension/batch/scheduler";
import {
  batchCounts, batchReply, batchRequest, batchSelection, batchTasks, readBatch, retryableLogins, taskRequestId,
  unchangedReply, validateBatchReply, validateBatchRequest,
  type BatchSelection, type BatchTask, type ChromeBatch,
} from "../lib/extension/batch-protocol";
import { chromeBatch, type ChromeExternalRuntime } from "../lib/extension/client";
import { granitLookupReply } from "../lib/extension/granit-protocol";
import { errezetaLookupReply } from "../lib/extension/errezeta-protocol";
import { krampLookupReply, type KrampLookupStatus } from "../lib/extension/kramp-protocol";
import { tecnoGardenLookupReply } from "../lib/extension/tecnogarden-protocol";
import { BATCH_VERSION, GRANIT_BATCH_VERSION as version, SUPPLIERS, type ChromeBatchSupplier } from "../lib/providers/capabilities";
import { executeSearch } from "../lib/providers/search";
import { parsePartNumberLines } from "../lib/search-input";

const sender = { url: "http://localhost:3000/", origin: "http://localhost:3000", frameId: 0 };
const owner = { origin: sender.origin, tabId: 5, windowId: 3 };
const codes = ["00698369", "182004340/1"];
const sites: ChromeBatchSupplier[] = ["tecnogarden", "errezeta", "kramp"];
const selection: BatchSelection = { partNumbers: codes, suppliers: sites };
const start = batchRequest({ type: "START_BATCH", ...selection }, "start");
const empty = { status: "no_matches" as const, candidateCount: 0, products: [], durationMs: 42 };

function fixture(concurrency = 4, windows?: ExecutionWindows, limit: 10 | 40 = 10) {
  let stored: StoredRun | undefined;
  let time = 100;
  let timer: number | undefined;
  let maximum = 0;
  const used = new Set<string>();
  const retainedTabs = new WeakSet<AbortSignal>();
  const calls: BatchTask[] = [];
  const active = new Map<BatchTask["supplier"], {
    task: BatchTask; signal: AbortSignal; resolve(reply: unknown): void; reject(error: Error): void;
  }>();
  const options = {
    windows, version, concurrency, limit, openTimeoutMs: 15000, ownerPresent: async (target: typeof owner) => target.tabId === owner.tabId, now: () => time, delayMs: () => 10,
    cleanupUnverified: (signal: AbortSignal) => retainedTabs.has(signal),
    load: async () => structuredClone(stored),
    used: async (id: string) => used.has(id),
    save: async (run?: StoredRun, id?: string) => {
      if (id) used.add(id);
      stored = structuredClone(run);
    },
    schedule: (ms?: number) => { timer = ms; },
    lookup: (task: BatchTask, windowId: number, signal: AbortSignal, openerTabId: number, multipleCodes: boolean) => {
      assert.equal(multipleCodes, stored!.batch.partNumbers.length > 1);
      assert.equal(openerTabId, stored?.execution?.progressTabId ?? owner.tabId);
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
    scheduler, active, calls, options, retainedTabs,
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
    async finish(site: BatchTask["supplier"], response?: (id: string) => unknown) {
      const item = active.get(site)!;
      active.delete(site);
      const requestId = taskRequestId(item.task);
      const reply = response ? response(requestId) : {
        granit: granitLookupReply, tecnogarden: tecnoGardenLookupReply, kramp: krampLookupReply, errezeta: errezetaLookupReply,
      }[site](requestId, version, empty);
      if (reply instanceof Error) item.reject(reply);
      else item.resolve(reply);
      await setImmediate();
    },
  };
}

test("only exact bounded grants are accepted, including ten maximum-length codes", () => {
  const valid = (value: unknown) => validateBatchRequest(value, sender, 10).ok;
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
      total: 30, completed: 30, pending: 0, running: 0, failed: 0, intervention: 0, cancelled: 0, interrupted: 0, suspended: 0, storage_limit: 0,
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
    total: 6, completed: 1, failed: 1, intervention: 0, pending: 1, running: 3, cancelled: 0, interrupted: 0, suspended: 0, storage_limit: 0,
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
    assert.equal(batchCounts(f.batch).intervention, status === "login_required" ? 1 : 2);
    assert.equal(batchCounts(f.batch).suspended, status === "login_required" ? 1 : 0);
    assert.equal(f.calls.length, 5);
    assert.equal(f.scheduler.busy, false);
    assert.ok(readBatch(f.batch, version));
  }
});

test("only the starting tab and origin can cancel, late replies cannot publish or restart work", async () => {
  const f = fixture();
  const id = await f.start();
  await f.finish("tecnogarden");
  for (const foreign of [{ ...owner, windowId: 8 }, { ...owner, tabId: 6 }, { ...owner, origin: "http://127.0.0.1:3000" }]) {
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
  assert.equal(batchCounts(f.batch).interrupted, 2);
  assert.equal(batchCounts(f.batch).suspended, 2);
  assert.equal(batchCounts(f.batch).failed, 0);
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
  await assert.rejects(chromeBatch({ type: "START_BATCH", ...granitBatch, executionMode: undefined }, version), /Finestra separata/);
  await assert.rejects(chromeBatch({ type: "START_BATCH", ...granitBatch }, "0.8.3"), /0\.8\.4/);
  await assert.rejects(executeSearch({ ...input, extensionVersion: BATCH_VERSION, separateWindow: true }), /0\.7\.1/);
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
    canStartForeground: async ref => ref.progressTabId === execution.progressTabId,
    close: async ref => { closed.push(ref); },
  };
  return { f: fixture(4, windows), closed, windows };
}

test("one code accepts all four suppliers in either window, with a distinct versioned grant", async () => {
  for (const mode of [selection, separate]) {
    const single: BatchSelection = { ...mode, partNumbers: [codes[0]], suppliers: [...sites, "granit"] };
    const grant = batchRequest({ ...single, type: "START_SINGLE" }, "single");
    assert.ok(validateBatchRequest(grant, sender).ok);
    for (const patch of [{ type: "START_BATCH" }, { partNumbers: codes }, { partNumbers: [] },
      { suppliers: ["granit", "granit"] }, { foreground: false }, { windowId: 1 }]) {
      assert.equal(validateBatchRequest({ ...grant, ...patch }, sender).ok, false);
    }
    const { f } = executionFixture();
    assert.equal(await new BatchScheduler({ ...f.options, version: "0.8.1" }).start(owner, "legacy", single), undefined);
    const id = await f.start(single);
    await f.advance();
    assert.equal(f.maximum, 4);
    assert.equal(readBatch(f.batch, "0.8.1"), undefined);
    await f.finish("granit", request => granitLookupReply(request, version, { ...empty, status: "login_required" }));
    for (const site of sites) await f.finish(site);
    const snapshot = readBatch(f.batch, version)!;
    const [retry] = retryableLogins(snapshot);
    assert.equal(retry.supplier, "granit");
    assert.ok(await f.scheduler.retryLogin(owner, id, f.batch.revision!, retry.id));
    await setImmediate();
    await f.advance();
    assert.deepEqual(f.calls.map(t => t.supplier), [...sites, "granit", "granit"]);
    await f.finish("granit");
    assert.equal(batchCounts(f.batch).completed, 4);
    assert.deepEqual(readBatch(f.batch, version)!.tasks.slice(0, 3), snapshot.tasks.slice(0, 3));
    const reply = batchReply("single", version, f.batch, true);
    assert.ok(validateBatchReply(reply, grant, "single", version));
    assert.equal(validateBatchReply(reply, { ...single, type: "START_BATCH" }, "single", version), undefined);
  }
});

test("one supplier, duplicate input lines and cancellation still use one scheduled lookup", async () => {
  const f = fixture();
  const id = await f.start({ partNumbers: parsePartNumberLines("698369\n698369"), suppliers: ["granit"] });
  assert.equal(f.calls.length, 1);
  await f.scheduler.control(owner, id, "CANCEL_BATCH");
  assert.ok(f.active.get("granit")!.signal.aborted);
  await f.finish("granit");
  assert.equal(f.batch.tasks[0].state, "cancelled");
  assert.equal(f.batch.tasks[0].reply, null);
});

test("the dedicated window is an exact opt-in with no caller-supplied tab or window IDs", () => {
  const grant = { ...start, executionMode: "separate" as const };
  const request = validateBatchRequest(grant, sender);
  assert.ok(request.ok);
  assert.deepEqual(request.request, grant);
  for (const patch of [{ executionMode: "hidden" }, { executionMode: true }, { windowId: 20 },
    { tabId: 21 }, { url: "chrome://settings" }, { incognito: true }, { foreground: true }]) {
    assert.equal(validateBatchRequest({ ...grant, ...patch }, sender).ok, false);
  }
  const response = batchReply("start", "0.7.1", {
    ...selection, batchId: "x", startedAt: 1, tasks: batchTasks("x", selection),
  }, true);
  assert.equal(validateBatchReply(response, grant, "start", "0.7.1"), undefined);
});

const granitBatch: BatchSelection = { ...separate, suppliers: [...sites, "granit"] };

test("multi-code Granit requires a separate window and 0.8.4 throughout start and restore", async () => {
  const { f } = executionFixture();
  for (const suppliers of [["granit"], granitBatch.suppliers]) {
    const request = { ...start, suppliers, executionMode: "separate" };
    assert.ok(validateBatchRequest(request, sender).ok);
    for (const executionMode of [undefined, "current", true]) {
      assert.equal(validateBatchRequest({ ...request, executionMode }, sender).ok, false);
    }
  }
  assert.equal(await f.scheduler.start(owner, "current", { ...granitBatch, executionMode: undefined }), undefined);
  assert.equal(await fixture().scheduler.start(owner, "no-window", granitBatch), undefined);
  const legacy = new BatchScheduler({ ...f.options, version: "0.8.3" });
  assert.equal(await legacy.start(owner, "legacy", granitBatch), undefined);
  await f.start(granitBatch);
  const snapshot = structuredClone(f.batch);
  assert.ok(readBatch(snapshot, version));
  assert.equal(readBatch(snapshot, "0.8.3"), undefined);
  delete snapshot.executionMode;
  assert.equal(readBatch(snapshot, version), undefined);
  assert.equal(batchSelection(Array.from({ length: 11 }, (_, i) => String(i)), ["granit"], 40, "separate"), undefined);
});

test("two, five and ten codes run once per supplier with an independent paced Granit queue", async () => {
  for (const count of [2, 5, 10]) {
    const { f, closed } = executionFixture();
    const partNumbers = Array.from({ length: count }, (_, i) => String(698369 + i));
    f.options.delayMs = () => SUPPLIERS.granit.chromeBatchDelayMs;
    await f.start({ ...granitBatch, partNumbers });
    await setImmediate();
    await f.advance();
    assert.equal(f.maximum, 4);
    for (let i = 0; i < count; i++) {
      await f.finish("granit");
      if (i < count - 1) {
        await f.advance(1999);
        assert.ok(!f.active.has("granit"));
        await f.advance(1);
        assert.equal(f.active.get("granit")?.task.query, partNumbers[i + 1]);
      }
    }
    assert.equal(f.active.get("kramp")?.task.query, partNumbers[0]);
    for (let i = 0; i < count; i++) {
      for (const site of sites) await f.finish(site);
      await f.advance(2000);
    }
    assert.equal(batchCounts(f.batch).completed, 4 * count);
    assert.equal(new Set(f.calls.map(t => t.id)).size, 4 * count);
    for (const site of granitBatch.suppliers) assert.deepEqual(f.calls.filter(t => t.supplier === site).map(t => t.query), partNumbers);
    assert.ok(readBatch(f.batch, version));
    assert.deepEqual(closed, [execution]);
  }
});

test("Granit rechecks a transient foreground change without resubmitting previous codes", async () => {
  const { f, windows, closed } = executionFixture();
  await f.start({ ...granitBatch, suppliers: ["granit"] });
  await f.advance();
  await f.finish("granit");
  const first = f.batch.tasks[0];
  windows.canStartForeground = async () => false;
  await f.advance();
  assert.equal(f.timer, 1000);
  assert.equal(f.batch.tasks[1].state, "pending");
  windows.canStartForeground = async () => true;
  await f.advance(999);
  assert.equal(f.calls.length, 1);
  await f.advance(1);
  assert.deepEqual(f.calls.map(t => t.query), codes);
  await f.finish("granit");
  assert.deepEqual(f.batch.tasks[0], first);
  assert.equal(batchCounts(f.batch).completed, 2);
  assert.deepEqual(closed, [execution]);
});

test("cancellation or window loss during the Granit recheck prevents dispatch", async () => {
  for (const cancel of [true, false]) {
    const { f, windows } = executionFixture();
    const id = await f.start({ ...granitBatch, suppliers: ["granit"] });
    await f.advance();
    await f.finish("granit");
    windows.canStartForeground = async () => false;
    await f.advance();
    assert.equal(f.timer, 1000);
    if (cancel) await f.scheduler.control(owner, id, "CANCEL_BATCH");
    else await f.scheduler.windowLost(id);
    windows.canStartForeground = async () => true;
    await f.advance(1000);
    assert.equal(f.calls.length, 1);
    assert.equal(f.batch.tasks[1].state, cancel ? "cancelled" : "suspended");
  }
});

test("a user-selected tab or unverified Granit cleanup pauses only unstarted Granit work until explicit resume", async () => {
  for (const retained of [false, true]) {
    const { f, windows } = executionFixture();
    const id = await f.start({ ...granitBatch, suppliers: ["granit", "kramp"] });
    await setImmediate();
    await f.advance();
    if (retained) f.retainedTabs.add(f.active.get("granit")!.signal);
    await f.finish("granit");
    windows.canStartForeground = async () => retained;
    await f.finish("kramp");
    await f.advance();
    assert.deepEqual([...f.active.keys()], ["kramp"]);
    await f.finish("kramp");
    if (!retained) await f.advance(1000);
    const before = readBatch(f.batch, version)!;
    assert.deepEqual(before.tasks.map(t => t.state), ["completed", "completed", "suspended", "completed"]);
    assert.equal(before.cleanupUnverified, retained || undefined);
    windows.canStartForeground = async () => true;
    assert.ok(await f.scheduler.resume(owner, id, f.batch.revision!));
    await setImmediate();
    await f.advance();
    assert.deepEqual([...f.active.keys()], ["granit"]);
    assert.equal(f.active.get("granit")!.task.query, codes[1]);
    await f.finish("granit");
    assert.equal(batchCounts(f.batch).completed, 4);
    assert.deepEqual(readBatch(f.batch, version)!.tasks[0], before.tasks[0]);
  }
});

test("Granit tab loss and restrictions end its queue while the other supplier finishes", async () => {
  for (const status of ["tab_released", "tab_closed", "access_restricted", "access_unverified", "permission_denied"] as const) {
    const { f } = executionFixture();
    await f.start({ ...granitBatch, suppliers: ["granit", "kramp"] });
    await setImmediate();
    await f.advance();
    await f.finish("granit", id => granitLookupReply(id, version, { ...empty, status }));
    await f.finish("kramp");
    await f.advance();
    await f.finish("kramp");
    assert.deepEqual(f.calls.map(t => t.supplier), ["granit", "kramp", "kramp"]);
    assert.deepEqual(readBatch(f.batch, version)!.tasks.map(t => t.state), ["intervention", "completed", "intervention", "completed"]);
  }
});

test("after a worker restart Granit resumes only unstarted codes in a new verified window", async () => {
  const { f, windows } = executionFixture();
  const batchId = await f.start({ ...granitBatch, partNumbers: [...codes, "35061508"], suppliers: ["granit"] });
  await f.advance();
  await f.finish("granit");
  await f.advance();
  const first = f.batch.tasks[0];
  f.active.clear();
  const restored = new BatchScheduler(f.options);
  await restored.ready;
  assert.deepEqual(f.batch.tasks.map(t => t.state), ["completed", "interrupted", "suspended"]);
  const next = { windowId: 50, progressTabId: 51, documentId: "next-doc" };
  windows.open = async () => next;
  windows.verify = windows.canStartForeground = async ref => ref === next;
  assert.ok(await restored.resume(owner, batchId, f.batch.revision!));
  await setImmediate();
  f.elapse(10);
  await restored.wake();
  assert.deepEqual(f.calls.map(t => t.query), [...codes, "35061508"]);
  await f.finish("granit");
  assert.deepEqual(f.batch.tasks[0], first);
  assert.deepEqual(readBatch(f.batch, version)?.tasks.map(t => t.state), ["completed", "interrupted", "completed"]);
});

test("Granit login retry and resume run in separate windows and keep the other supplier's results", async () => {
  const { f, closed } = executionFixture();
  const batchId = await f.start({ ...granitBatch, suppliers: ["granit", "kramp"] });
  await f.advance();
  await f.finish("granit", id => granitLookupReply(id, version, { ...empty, status: "login_required" }));
  await f.finish("kramp");
  await f.advance();
  await f.finish("kramp");
  const before = readBatch(f.batch, version)!;
  assert.deepEqual(before.tasks.map(t => t.state), ["intervention", "completed", "suspended", "completed"]);
  const [target] = retryableLogins(before);
  assert.ok(await f.scheduler.retryLogin(owner, batchId, before.revision!, target.id));
  await setImmediate();
  await f.advance();
  await f.finish("granit");
  assert.ok(await f.scheduler.resume(owner, batchId, f.batch.revision!));
  await setImmediate();
  await f.advance();
  await f.finish("granit");
  assert.equal(closed.length, 3);
  assert.deepEqual(f.calls.filter(t => t.supplier === "granit").map(t => t.query), [codes[0], ...codes]);
  const after = readBatch(f.batch, version)!;
  assert.deepEqual(after.tasks.filter(t => t.supplier === "kramp"), before.tasks.filter(t => t.supplier === "kramp"));
  assert.equal(batchCounts(after).completed, 4);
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
  assert.equal(batchCounts(f.batch).suspended, 6);
  assert.equal(batchCounts(f.batch).failed, 0);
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

test("only owner-approved suspended cells resume, spent claims and other queues survive worker loss", async () => {
  for (const mode of [selection, separate]) {
    const { windows } = executionFixture();
    const f = fixture(4, windows);
    const id = await f.start({ ...mode, partNumbers: [...codes, "3"], suppliers: ["kramp", "errezeta"] });
    await f.advance();
    await f.finish("kramp");
    await f.advance();
    const spent = f.calls.map(task => task.id);
    f.active.clear(); // the old worker is gone
    const worker = new BatchScheduler(f.options);
    await worker.ready;
    await worker.wake();
    assert.equal(worker.busy, false);
    assert.deepEqual(f.batch.tasks.map(t => t.state), ["completed", "interrupted", "interrupted", "suspended", "suspended", "suspended"]);
    assert.equal(f.batch.cleanupUnverified, true);
    assert.equal(f.calls.length, spent.length);
    const revision = f.batch.revision!;
    for (const change of [{ tabId: 99 }, { windowId: 88 }, { origin: "http://127.0.0.1:3000" }]) {
      assert.equal(await worker.resume({ ...owner, ...change }, id, revision), undefined);
    }
    assert.equal(await worker.resume(owner, id, revision - 1), undefined);
    assert.ok(await worker.resume(owner, id, revision));
    assert.equal(await worker.resume(owner, id, revision), undefined);
    await setImmediate();
    for (let i = 0; i < 2; i++) {
      f.elapse(10);
      await worker.wake();
      for (const supplier of [...f.active.keys()]) await f.finish(supplier);
    }
    assert.equal(f.calls.length, 6);
    assert.equal(new Set(f.calls.map(t => t.id)).size, 6);
    assert.equal(batchCounts(f.batch).completed, 4);
    assert.equal(batchCounts(f.batch).interrupted, 2);
    assert.ok(readBatch(f.batch, version));
  }
});

test("revision polling validates the exact owner response and resume cannot supply new work", async () => {
  const f = fixture();
  const batchId = await f.start();
  const revision = f.batch.revision!;
  const poll = { type: "GET_BATCH_STATUS" as const, batchId, revision };
  const same = unchangedReply("poll", version, batchId, revision);
  assert.equal(validateBatchReply(same, poll, "poll", version), null);
  for (const patch of [{ batchId: "other" }, { extra: true }, { revision: 0 }, { revision: revision + 1 },
    { protocolVersion: 999 }, { requestId: "other" }, { extensionVersion: "1.0" }]) {
    assert.equal(validateBatchReply({ ...same, ...patch }, poll, "poll", version), undefined);
  }
  for (const type of ["GET_BATCH_STATUS", "RESUME_BATCH"] as const) {
    const message = batchRequest({ type, batchId, revision }, "request");
    assert.ok(validateBatchRequest(message, sender).ok);
    for (const extra of [{ suppliers: sites }, { partNumbers: codes }, { tasks: [] }, { revision: 1.5 },
      { revision: 0 }, { executionMode: "separate" }]) {
      assert.equal(validateBatchRequest({ ...message, ...extra }, sender).ok, false);
    }
  }
  assert.equal(validateBatchReply(batchReply("poll", version, f.batch, true), poll, "poll", version), undefined);
  await f.finish("kramp");
  assert.ok(validateBatchReply(batchReply("poll", version, f.batch, true), poll, "poll", version));
});

test("login retry requires an exact owner grant and only replaces the selected supplier result", async () => {
  for (const mode of [selection, separate]) {
    const { f } = executionFixture();
    const batchId = await f.start(mode);
    await f.advance();
    await f.finish("tecnogarden", id => tecnoGardenLookupReply(id, version, {
      ...empty, status: "login_required", loginSignal: "login_link",
    }));
    const taskId = f.batch.tasks[0].id;
    assert.equal(await f.scheduler.retryLogin(owner, batchId, f.batch.revision!, taskId), undefined);
    for (let i = 0; i < 2; i++) {
      await f.finish("errezeta");
      await f.finish("kramp");
      await f.advance();
    }
    const before = f.batch;
    const revision = before.revision!;
    const operation = { type: "RETRY_LOGIN_TASK", batchId, taskId, revision, sameAccount: true } as const;
    const request = batchRequest(operation, "retry");
    assert.ok(validateBatchRequest(request, sender).ok);
    for (const patch of [{ sameAccount: false }, { sameAccount: undefined }, { revision: 0 }, { taskId: "*" },
      { query: codes[0] }, { supplier: "granit" }, { windowId: 99 }, { tasks: [] }]) {
      assert.equal(validateBatchRequest({ ...request, ...patch }, sender).ok, false);
    }
    for (const patch of [{ tabId: 42 }, { windowId: 42 }, { origin: "http://127.0.0.1:3000" }]) {
      assert.equal(await f.scheduler.retryLogin({ ...owner, ...patch }, batchId, revision, taskId), undefined);
    }
    for (const badId of ["unknown", ...before.tasks.slice(1).map(t => t.id)]) {
      assert.equal(await f.scheduler.retryLogin(owner, batchId, revision, badId), undefined);
    }
    assert.equal(await f.scheduler.retryLogin(owner, batchId, revision - 1, taskId), undefined);
    const retry = await f.scheduler.retryLogin(owner, batchId, revision, taskId);
    assert.ok(retry);
    assert.deepEqual(retry.tasks.slice(1), before.tasks.slice(1));
    const reply = batchReply("retry", version, retry, true);
    assert.ok(validateBatchReply(reply, operation, "retry", version));
    assert.equal(validateBatchReply(reply, { ...operation, taskId: before.tasks[1].id }, "retry", version), undefined);
    assert.equal(await f.scheduler.retryLogin(owner, batchId, revision, taskId), undefined);
    await setImmediate();
    await f.advance();
    assert.equal(f.calls.length, 6);
    assert.notEqual(taskRequestId(f.calls.at(-1)!), taskId);
    await f.finish("tecnogarden");
    assert.equal(f.batch.tasks[0].state, "completed");
    assert.deepEqual(f.batch.tasks.slice(1), before.tasks.slice(1));
    assert.equal(batchCounts(f.batch).suspended, 1);
    assert.equal(await f.scheduler.retryLogin(owner, batchId, f.batch.revision!, taskId), undefined);
    const changed = structuredClone(f.batch);
    changed.tasks[0].reply = before.tasks[0].reply;
    changed.tasks[0].state = "intervention";
    assert.equal(readBatch(changed, version), undefined);
    assert.ok(await f.scheduler.resume(owner, batchId, f.batch.revision!));
    await setImmediate();
    await f.advance();
    await f.finish("tecnogarden");
    assert.equal(batchCounts(f.batch).completed, 6);
    assert.equal(f.calls.length, 7);
    assert.ok(readBatch(f.batch, version));
  }
});

test("repeated login prompts require fresh confirmation and retain pacing, deadlines and access barriers", async () => {
  for (const outcome of ["expired", "restricted", "cancelled", "worker"] as const) {
    const f = fixture();
    const id = await f.start({ partNumbers: codes, suppliers: ["kramp"] });
    const login = (requestId: string) => krampLookupReply(requestId, version, { ...empty, status: "login_required" });
    await f.finish("kramp", login);
    const taskId = f.batch.tasks[0].id;
    const revision = f.batch.revision!;
    assert.ok(await f.scheduler.retryLogin(owner, id, revision, taskId));
    await f.advance(9);
    assert.equal(f.calls.length, 1);
    await f.advance(1);
    assert.equal(f.calls.length, 2);
    if (outcome === "worker") {
      const restored = new BatchScheduler(f.options);
      await restored.ready;
      assert.equal(f.batch.tasks[0].state, "interrupted");
      assert.equal(await restored.retryLogin(owner, id, f.batch.revision!, taskId), undefined);
      await restored.wake();
      assert.equal(f.calls.length, 2);
      continue;
    }
    if (outcome === "cancelled") await f.scheduler.control(owner, id, "CANCEL_BATCH");
    await f.finish("kramp", outcome === "restricted" ? requestId =>
      krampLookupReply(requestId, version, { ...empty, status: "access_restricted" }) : login);
    assert.ok(readBatch(f.batch, version));
    assert.equal(await f.scheduler.retryLogin(owner, id, revision, taskId), undefined);
    if (outcome === "expired") {
      assert.equal(retryableLogins(readBatch(f.batch, version)!).length, 1);
      f.elapse(30 * 60_000);
    } else {
      assert.equal(batchCounts(f.batch).suspended, 0);
      assert.equal(await f.scheduler.resume(owner, id, f.batch.revision!), undefined);
    }
    assert.equal(await f.scheduler.retryLogin(owner, id, f.batch.revision!, taskId), undefined);
    assert.equal(f.calls.length, 2);
  }
});

test("a fresh login prompt on an earlier row protects prices returned since the first prompt", async () => {
  const f = fixture();
  const batchId = await f.start({ partNumbers: codes, suppliers: ["kramp"] });
  const login = (id: string) => krampLookupReply(id, version, { ...empty, status: "login_required" });
  await f.finish("kramp", login);
  assert.ok(await f.scheduler.resume(owner, batchId, f.batch.revision!));
  await f.advance();
  await f.finish("kramp", id => krampLookupReply(id, version, {
    status: "collected", candidateCount: 1, durationMs: 1, products: [{
      url: "https://www.kramp.com/shop-it/it/p/fixture-2", description: "Filtro",
      supplierArticleCode: "2", customerPriceLabel: "23,45 €", originalCodesLabel: codes[1],
    }],
  }));
  const saved = f.batch.tasks[1];
  assert.equal(readBatch(f.batch, version)?.tasks[1].result?.offers.length, 1);
  const taskId = f.batch.tasks[0].id;
  assert.ok(await f.scheduler.retryLogin(owner, batchId, f.batch.revision!, taskId));
  await f.advance();
  await f.finish("kramp", login);
  assert.deepEqual(f.batch.tasks[1], saved);
  assert.deepEqual(retryableLogins(readBatch(f.batch, version)!), []);
  assert.equal(await f.scheduler.retryLogin(owner, batchId, f.batch.revision!, taskId), undefined);
  assert.equal(f.calls.length, 3);
});

test("no cross-login price mixing, no resumption after a restriction, takeover, revocation or cancellation", async () => {
  for (const status of ["login_required", "access_restricted", "permission_denied", "tab_closed", "tab_released"] as const) {
    const f = fixture();
    const id = await f.start({ partNumbers: [...codes, "3"], suppliers: ["kramp"] });
    await f.finish("kramp", requestId => krampLookupReply(requestId, version, {
      status: "collected", candidateCount: 1, durationMs: 1, products: [{
        url: "https://www.kramp.com/shop-it/it/p/fixture-1", description: "Filtro",
        supplierArticleCode: "1", customerPriceLabel: "23,45 €", originalCodesLabel: codes[0],
      }],
    }));
    assert.equal(readBatch(f.batch, version)?.tasks[0].result?.offers.length, 1);
    await f.advance();
    await f.finish("kramp", requestId => krampLookupReply(requestId, version, { ...empty, status }));
    const worker = new BatchScheduler(f.options);
    await worker.ready;
    assert.equal(await worker.resume(owner, id, f.batch.revision!), undefined);
    assert.equal(await worker.retryLogin(owner, id, f.batch.revision!, f.batch.tasks[1].id), undefined);
    await worker.wake();
    assert.equal(f.calls.length, 2);
    assert.equal(batchCounts(f.batch).intervention, 2);
  }
  const f = fixture();
  const id = await f.start({ partNumbers: codes, suppliers: ["kramp"] });
  await f.finish("kramp", requestId => krampLookupReply(requestId, version, { ...empty, status: "login_required" }));
  assert.equal(batchCounts(f.batch).suspended, 1);
  await f.scheduler.control(owner, id, "CANCEL_BATCH");
  assert.equal(await f.scheduler.resume(owner, id, f.batch.revision!), undefined);
  assert.equal(batchCounts(f.batch).cancelled, 1);
});

test("owner tab or window loss purges orphaned data, while another tab cannot claim the batch", async () => {
  for (const mode of [selection, separate]) {
    for (const window of [true, false]) {
      const { f, closed } = executionFixture();
      const id = await f.start(mode);
      await f.advance();
      await f.scheduler.ownerLost(99, 99);
      assert.ok(f.scheduler.busy);
      await f.scheduler.ownerLost(window ? undefined : owner.tabId, window ? owner.windowId : undefined);
      assert.ok([...f.active.values()].every(item => item.signal.aborted));
      for (const supplier of [...f.active.keys()]) await f.finish(supplier);
      assert.equal(await f.options.load(), undefined);
      assert.equal(await f.scheduler.control(owner, id, "GET_BATCH_STATUS"), undefined);
      assert.equal(closed.length, mode.executionMode ? 1 : 0);
      assert.ok(await f.scheduler.start(owner, "fresh", selection));
    }
  }
  const f = fixture();
  await f.start();
  f.options.ownerPresent = async () => false;
  const worker = new BatchScheduler(f.options);
  await worker.ready;
  assert.equal(await f.options.load(), undefined);
  assert.equal(worker.busy, false);
});

test("session loss, elapsed limits and restored owner loss never cause silent restart", async () => {
  const f = fixture();
  const id = await f.start();
  await f.finish("tecnogarden");
  await f.advance(30 * 60_000);
  for (const supplier of [...f.active.keys()]) await f.finish(supplier);
  assert.equal(f.batch.interruption, "expired");
  assert.equal(batchCounts(f.batch).interrupted, 2);
  assert.equal(batchCounts(f.batch).completed, 1);
  assert.equal(await f.scheduler.resume(owner, id, f.batch.revision!), undefined);
  await f.advance(2 * 60 * 60_000);
  assert.equal(await f.options.load(), undefined);
  const restarted = new BatchScheduler({ ...f.options, load: async () => undefined });
  await restarted.wake();
  assert.equal(await restarted.control(owner, id, "GET_BATCH_STATUS"), undefined);
  assert.equal(f.calls.length, 3);
  assert.ok(await restarted.start(owner, "new", selection));
});

test("window timeout, worker interruption before binding and cleanup errors release the lock", async () => {
  const { f, windows, closed } = executionFixture();
  let resolve!: (ref: ExecutionWindow) => void;
  windows.open = () => new Promise(done => { resolve = done; });
  f.options.openTimeoutMs = 10;
  await f.start(separate);
  const snapshot = await f.options.load();
  await pause(25);
  assert.equal(f.scheduler.busy, false);
  assert.equal(f.batch.interruption, "window_unavailable");
  assert.ok(await f.scheduler.start(owner, "new", selection));
  resolve(execution);
  await setImmediate();
  assert.deepEqual(closed, [execution]);
  assert.equal(f.batch.interruption, undefined);
  const restored = new BatchScheduler({ ...f.options, load: async () => snapshot });
  await restored.ready;
  assert.equal(f.batch.interruption, "window_unavailable");
  assert.equal(batchCounts(f.batch).suspended, 6);
  assert.equal(f.calls.length, 0);

  const other = executionFixture();
  other.windows.close = async () => { throw new Error("tab no longer exists"); };
  const id = await other.f.start(separate);
  await other.f.advance();
  await other.f.scheduler.control(owner, id, "CANCEL_BATCH");
  for (const site of sites) await other.f.finish(site);
  assert.equal(other.f.batch.cleanupUnverified, true);
  assert.equal(other.f.scheduler.busy, false);
  assert.ok(await other.f.scheduler.start(owner, "again", selection));
});

test("persistence failures at claim, completion and cancellation fence off stale dispatch", async () => {
  for (const step of ["claim", "complete", "cancel"]) {
    const f = fixture();
    const started = await f.scheduler.start(owner, "start", selection);
    assert.ok(started);
    if (step !== "claim") await f.scheduler.wake();
    const save = f.options.save;
    f.options.save = async () => {
      f.options.save = save;
      throw new Error("storage full");
    };
    if (step === "claim") await assert.rejects(f.scheduler.wake());
    if (step === "complete") await f.finish("kramp");
    if (step === "cancel") assert.equal((await f.scheduler.control(owner, started.batchId, "CANCEL_BATCH"))?.interruption, "storage_error");
    for (const supplier of [...f.active.keys()]) await f.finish(supplier);
    assert.equal(f.scheduler.busy, false);
    assert.equal(f.batch.interruption, "storage_error");
    assert.equal(batchCounts(f.batch).completed, step === "complete" ? 1 : 0);
    const restarted = new BatchScheduler(f.options);
    await restarted.wake();
    assert.equal(f.calls.length, step === "claim" ? 0 : 3);
    assert.equal(await restarted.resume(owner, started.batchId, f.batch.revision!), undefined);
    assert.ok(await restarted.start(owner, "replacement", selection));
  }
});

test("completion and cancellation serialize around a delayed write and ignore duplicates", async () => {
  const f = fixture();
  const id = await f.start();
  const save = f.options.save;
  let release!: () => void;
  f.options.save = async run => {
    f.options.save = save;
    await new Promise<void>(resolve => { release = resolve; });
    await save(run);
  };
  const late = f.active.get("kramp")!;
  await f.finish("kramp");
  const stop = f.scheduler.control(owner, id, "CANCEL_BATCH");
  release();
  await stop;
  await f.finish("errezeta");
  await f.finish("tecnogarden");
  assert.equal(batchCounts(f.batch).completed, 1);
  assert.equal(batchCounts(f.batch).cancelled, 5);
  const next = await f.scheduler.start(owner, "next", selection);
  late.resolve(krampLookupReply(late.task.id, version, empty));
  await setImmediate();
  assert.deepEqual(f.batch, next);
});

test("owner cancellation while a claim is being saved prevents the first navigation", async () => {
  const f = fixture();
  const started = await f.scheduler.start(owner, "start", selection);
  assert.ok(started);
  const original = f.options.save;
  let release!: () => void;
  f.options.save = async run => {
    f.options.save = original;
    await new Promise<void>(resolve => { release = resolve; });
    await original(run);
  };
  const dispatch = f.scheduler.wake();
  await setImmediate();
  const cancellation = f.scheduler.control(owner, started.batchId, "CANCEL_BATCH");
  release();
  await Promise.all([dispatch, cancellation]);
  assert.equal(batchCounts(f.batch).cancelled, 6);
  assert.equal(f.calls.length, 0);
  assert.equal(f.scheduler.busy, false);
});

test("no progress document means no supplier work until an explicit, successful rebind", async () => {
  const { f, windows } = executionFixture();
  const open = windows.open;
  windows.open = async () => undefined;
  const id = await f.start(separate);
  await setImmediate();
  assert.equal(f.batch.interruption, "window_unavailable");
  assert.ok(f.batch.tasks.every(t => t.state === "suspended" && t.startedAt === null));
  windows.open = open;
  await f.advance();
  assert.equal(f.calls.length, 0);
  assert.ok(await f.scheduler.resume(owner, id, f.batch.revision!));
  await setImmediate();
  await f.advance();
  assert.equal(f.calls.length, 3);
  assert.equal(f.batch.interruption, undefined);
});

test("a persisted write-failure marker fences untouched queues after a worker restart", async () => {
  const f = fixture();
  const start = await f.scheduler.start(owner, "first", selection);
  assert.ok(start);
  const run = await f.options.load();
  assert.ok(run);
  const worker = new BatchScheduler({ ...f.options, load: async () => ({ ...run, writeFailed: true }) });
  await worker.wake();
  assert.equal(f.calls.length, 0);
  assert.equal(f.batch.interruption, "storage_error");
  assert.equal(await worker.resume(owner, start.batchId, f.batch.revision!), undefined);
  assert.ok(await worker.start(owner, "replacement", selection));
});

test("a cancellation arriving during final progress cleanup preserves completed data and releases the next grant", async () => {
  const { f, windows } = executionFixture();
  let release!: () => void;
  windows.close = () => new Promise<void>(resolve => { release = resolve; });
  const id = await f.start({ ...separate, suppliers: ["kramp"] });
  await f.advance();
  await f.finish("kramp");
  await f.advance();
  await f.finish("kramp");
  assert.ok(f.scheduler.busy);
  const cancel = f.scheduler.control(owner, id, "CANCEL_BATCH");
  release();
  const final = await cancel;
  assert.ok(final);
  assert.equal(batchCounts(final).completed, 2);
  assert.equal(batchCounts(final).cancelled, 0);
  assert.ok(await f.scheduler.start(owner, "next", selection));
});
