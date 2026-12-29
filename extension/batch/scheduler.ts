import {
  batchSelection, batchTasks, MAX_ACTIVE_SUPPLIERS, MAX_BATCH_BYTES, readBatch, readTaskReply, taskResultState, unfinished,
  type BatchSelection, type BatchTask, type ChromeBatch,
} from "../../lib/extension/batch-protocol";
import { isRequestId, serializedByteLength } from "../../lib/extension/protocol";
import { SUPPLIERS, type ChromeBatchSupplier } from "../../lib/providers/capabilities";

export interface BatchOwner {
  origin: string;
  tabId: number;
  windowId: number;
}
export interface ExecutionWindow {
  windowId: number;
  progressTabId: number;
  documentId: string;
}

export interface ExecutionWindows {
  open(): Promise<ExecutionWindow | undefined>;
  verify(window: ExecutionWindow): Promise<boolean>;
  close(window: ExecutionWindow): Promise<void>;
}

export interface StoredRun {
  execution?: ExecutionWindow;
  owner: BatchOwner;
  batch: ChromeBatch;
}

interface SchedulerOptions {
  version: string;
  windows?: ExecutionWindows;
  changed?(): void;
  load(): Promise<StoredRun | undefined>;
  used(requestId: string): Promise<boolean>;
  save(run: StoredRun | undefined, requestId?: string): Promise<void>;
  lookup(task: BatchTask, windowId: number, signal: AbortSignal): Promise<unknown>;
  schedule(delayMs: number | undefined): void;
  now(): number;
  concurrency?: number;
  delayMs?(supplier: ChromeBatchSupplier): number;
}

const RUN_LIMIT_MS = 30 * 60_000;

function stopRemaining(batch: ChromeBatch, time: number, state: "failed" | "cancelled"): ChromeBatch {
  return { ...batch, tasks: batch.tasks.map(task => unfinished(task) ? { ...task, state, finishedAt: time } : task) };
}

// Only state transitions are serialized. Supplier I/O always runs outside this chain.
export class BatchScheduler {
  private current?: StoredRun;
  private opening = false;
  private retiring?: ExecutionWindow;
  private readonly controllers = new Map<string, AbortController>();
  private transitions: Promise<void>;
  readonly ready: Promise<void>;

  constructor(private readonly options: SchedulerOptions) {
    this.ready = this.restore();
    this.transitions = this.ready;
  }

  get busy() {
    return this.opening || Boolean(this.retiring) || this.controllers.size > 0 || Boolean(this.current?.batch.tasks.some(unfinished));
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.transitions.then(operation);
    this.transitions = next.then(() => undefined, () => undefined);
    return next;
  }

  // Only the extension runtime can use this binding. No window identity goes to the web app.
  get dedicatedRun() {
    return this.current?.execution ? this.current : undefined;
  }

  private async commit(run?: StoredRun, requestId?: string) {
    if (run?.execution && !run.batch.tasks.some(unfinished)) {
      this.retiring = run.execution;
      run = { owner: run.owner, batch: run.batch };
    }
    await this.options.save(run, requestId);
    this.current = run;
    if (run?.batch.executionMode === "separate") this.options.changed?.();
    await this.cleanup();
  }

  private async cleanup() {
    // Removing the selected progress page too soon could activate a working tab.
    if (!this.retiring || this.controllers.size) return;
    try {
      await this.options.windows?.close(this.retiring);
    } finally {
      this.retiring = undefined;
    }
  }

  private async stop(run: StoredRun, state: "failed" | "cancelled", reason?: ChromeBatch["interruption"]) {
    const batch = stopRemaining(run.batch, this.options.now(), state);
    if (reason) batch.interruption = reason;
    this.options.schedule(undefined);
    for (const controller of this.controllers.values()) controller.abort();
    // An interrupted window is no longer ours to clean up. Ordinary cancellation
    // keeps the binding until the last connector has released its resources.
    await this.commit(reason ? { owner: run.owner, batch } : { ...run, batch });
    return batch;
  }

  windowLost(batchId: string) {
    return this.serialize(async () => {
      const run = this.dedicatedRun;
      if (run?.batch.batchId === batchId) await this.stop(run, "cancelled", "window_closed");
    });
  }

  private openWindow(batchId: string, windows: ExecutionWindows) {
    // Do not block cancellation on windows.create or wait for the UI to poll.
    this.opening = true;
    void windows.open().catch(() => undefined).then(execution => this.serialize(async () => {
      this.opening = false;
      const run = this.current;
      if (run?.batch.batchId !== batchId || !run.batch.tasks.some(unfinished)) {
        this.retiring = execution;
        await this.cleanup();
        return;
      }
      if (!execution) {
        await this.stop(run, "failed", "window_unavailable");
        return;
      }
      await this.commit({ ...run, execution });
      this.options.schedule(0);
    })).catch(() => this.halt());
  }

  private async restore() {
    const run = await this.options.load();
    if (!run) return;
    if (!readBatch(run.batch, this.options.version)) {
      await this.commit();
      return;
    }
    this.current = run;
    if (run.batch.executionMode !== "separate") delete run.execution;
    if (run.batch.executionMode === "separate" && run.batch.tasks.some(unfinished)) {
      if (!run.execution || !await this.options.windows?.verify(run.execution)) {
        await this.stop(run, "failed", "window_unavailable");
        return;
      }
    }
    // Once claimed, an attempt is spent. A new worker cannot prove ownership of
    // an old tab. Stop that supplier without touching any tab or replaying a task.
    const interrupted = new Set(run.batch.tasks.filter(t => t.state === "running").map(t => t.supplier));
    if (interrupted.size) {
      const tasks = run.batch.tasks.map((t): BatchTask => unfinished(t) && interrupted.has(t.supplier)
        ? { ...t, state: "failed", finishedAt: this.options.now() } : t);
      await this.commit({ ...run, batch: { ...run.batch, tasks } });
    }
    if (this.busy) this.options.schedule(0);
  }

  start(owner: BatchOwner, requestId: string, selection: BatchSelection) {
    return this.serialize(async () => {
      const grant = batchSelection(selection.partNumbers, selection.suppliers);
      if (!grant || !isRequestId(requestId) || this.busy || await this.options.used(requestId)) return;
      if (selection.executionMode === "separate") {
        if (!this.options.windows) return;
        grant.executionMode = "separate";
      }
      const batchId = crypto.randomUUID();
      const batch = {
        batchId, ...grant,
        startedAt: this.options.now(), tasks: batchTasks(batchId, grant),
      };
      // Persist the replay marker and the exact grant together, before dispatch.
      await this.commit({ owner, batch }, requestId);
      if (grant.executionMode && this.options.windows) this.openWindow(batchId, this.options.windows);
      else this.options.schedule(0);
      return batch;
    });
  }

  control(owner: BatchOwner, batchId: string, command: "GET_BATCH_STATUS" | "CANCEL_BATCH" | "CLEAR_BATCH") {
    return this.serialize(async () => {
      const run = this.current;
      if (!run || run.batch.batchId !== batchId || run.owner.tabId !== owner.tabId || run.owner.origin !== owner.origin) return;
      if (command === "CLEAR_BATCH") {
        if (run.batch.tasks.some(unfinished)) return;
        await this.commit();
        return null;
      }
      if (command === "CANCEL_BATCH" && run.batch.tasks.some(unfinished)) {
        return this.stop(run, "cancelled");
      }
      return run.batch;
    });
  }

  wake() {
    return this.serialize(async () => {
      const run = this.current;
      if (!run || !run.batch.tasks.some(unfinished)) return;
      const now = this.options.now();
      if (now - run.batch.startedAt >= RUN_LIMIT_MS) {
        await this.stop(run, "failed");
        return;
      }
      if (run.batch.executionMode === "separate") {
        if (this.opening) return;
        if (!run.execution || !await this.options.windows?.verify(run.execution)) {
          await this.stop(run, "cancelled", "window_closed");
          return;
        }
      }
      const limit = Math.min(MAX_ACTIVE_SUPPLIERS, Math.max(1, this.options.concurrency ?? MAX_ACTIVE_SUPPLIERS));
      const claims: BatchTask[] = [];
      let nextDelay: number | undefined;
      for (const supplier of run.batch.suppliers) {
        if (this.controllers.size + claims.length >= limit) break;
        const queue = run.batch.tasks.filter(t => t.supplier === supplier);
        if (queue.some(t => t.state === "running")) continue;
        const task = queue.find(t => t.state === "pending");
        if (!task) continue;
        const last = queue.findLast(t => t.finishedAt !== null)?.finishedAt;
        const pace = this.options.delayMs?.(supplier) ?? SUPPLIERS[supplier].chromeBatchDelayMs;
        if (last != null && last + pace > now) {
          nextDelay = Math.min(nextDelay ?? Infinity, last + pace - now);
          continue;
        }
        claims.push({ ...task, state: "running", startedAt: now });
      }
      if (claims.length) {
        const tasks = run.batch.tasks.map(task => claims.find(c => c.id === task.id) ?? task);
        await this.commit({ ...run, batch: { ...run.batch, tasks } });
        for (const claim of claims) this.launch(run, claim);
      }
      this.options.schedule(nextDelay);
    });
  }

  private launch(run: StoredRun, task: BatchTask) {
    const controller = new AbortController();
    this.controllers.set(task.id, controller);
    const lookup = async () => this.options.lookup(task, run.execution?.windowId ?? run.owner.windowId, controller.signal);
    void lookup().catch(() => null).then(reply => this.serialize(async () => {
      this.controllers.delete(task.id);
      const current = this.current;
      if (controller.signal.aborted || current?.batch.batchId !== run.batch.batchId ||
          !current.batch.tasks.some(t => t.id === task.id && t.state === "running")) return this.cleanup();
      const finishedAt = this.options.now();
      const finished: BatchTask = { ...task, finishedAt, reply, state: "failed" };
      const result = readTaskReply(finished, this.options.version);
      if (result) finished.state = taskResultState(result);
      else finished.reply = null;

      const tasks = current.batch.tasks.map((t): BatchTask => {
        if (t.id === task.id) return finished;
        if (finished.state === "intervention" && t.supplier === task.supplier && t.state === "pending") {
          return { ...t, state: "intervention", finishedAt };
        }
        return t;
      });
      const batch = { ...current.batch, tasks };
      // Leave space for later terminal states even with unusually large products.
      if ((serializedByteLength(batch) ?? Infinity) > MAX_BATCH_BYTES - 8192) {
        finished.reply = null;
        finished.state = "failed";
      }
      await this.commit({ ...current, batch });
      this.options.schedule(tasks.some(unfinished) ? 0 : undefined);
    })).catch(() => this.halt());
  }

  // A persistence error must never cause a new attempt on the same worker.
  halt() {
    this.options.schedule(undefined);
    for (const controller of this.controllers.values()) controller.abort();
    if (this.current) {
      this.retiring ??= this.current.execution;
      this.current = { owner: this.current.owner, batch: stopRemaining(this.current.batch, this.options.now(), "failed") };
      void this.cleanup();
    }
  }
}
