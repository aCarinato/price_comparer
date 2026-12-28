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
export interface StoredRun {
  owner: BatchOwner;
  batch: ChromeBatch;
}

interface SchedulerOptions {
  version: string;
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
  private readonly controllers = new Map<string, AbortController>();
  private transitions: Promise<void>;
  readonly ready: Promise<void>;

  constructor(private readonly options: SchedulerOptions) {
    this.ready = this.restore();
    this.transitions = this.ready;
  }

  get busy() {
    return this.controllers.size > 0 || Boolean(this.current?.batch.tasks.some(unfinished));
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.transitions.then(operation);
    this.transitions = next.then(() => undefined, () => undefined);
    return next;
  }

  private async commit(run?: StoredRun, requestId?: string) {
    await this.options.save(run, requestId);
    this.current = run;
  }

  private async restore() {
    const run = await this.options.load();
    if (!run) return;
    if (!readBatch(run.batch, this.options.version)) {
      await this.commit();
      return;
    }
    this.current = run;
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
      const batchId = crypto.randomUUID();
      const batch = {
        batchId, ...grant,
        startedAt: this.options.now(), tasks: batchTasks(batchId, grant),
      };
      // Persist the replay marker and the exact grant together, before dispatch.
      await this.commit({ owner, batch }, requestId);
      this.options.schedule(0);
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
        const batch = stopRemaining(run.batch, this.options.now(), "cancelled");
        this.options.schedule(undefined);
        for (const controller of this.controllers.values()) controller.abort();
        await this.commit({ ...run, batch });
        return batch;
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
        for (const controller of this.controllers.values()) controller.abort();
        await this.commit({ ...run, batch: stopRemaining(run.batch, now, "failed") });
        return;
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
    const lookup = async () => this.options.lookup(task, run.owner.windowId, controller.signal);
    void lookup().catch(() => null).then(reply => this.serialize(async () => {
      this.controllers.delete(task.id);
      const current = this.current;
      if (controller.signal.aborted || current?.batch.batchId !== run.batch.batchId ||
          !current.batch.tasks.some(t => t.id === task.id && t.state === "running")) return;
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
    if (this.current) this.current.batch = stopRemaining(this.current.batch, this.options.now(), "failed");
  }
}
