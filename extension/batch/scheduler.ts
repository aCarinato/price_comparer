import {
  batchSelection, batchTasks, MAX_ACTIVE_SUPPLIERS, MAX_BATCH_BYTES, RUN_LIMIT_MS, readBatch, readTaskReply,
  retryableLogins, supportsSelectionVersion, taskRequestId, taskResultState, unfinished,
  type BatchSelection, type BatchTask, type ChromeBatch, type PilotLimit,
} from "../../lib/extension/batch-protocol";
import { EXTENSION_ALLOWED_APP_ORIGINS } from "../../lib/extension/config";
import { isRequestId, serializedByteLength } from "../../lib/extension/protocol";
import { SUPPLIERS } from "../../lib/providers/capabilities";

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
  canStartForeground(window: ExecutionWindow): Promise<boolean>;
  close(window: ExecutionWindow): Promise<boolean | void>;
}

export interface StoredRun {
  writeFailed?: true;
  // Keep the previous finish time for pacing until a replacement is claimed.
  retryFinishedAt?: number;
  execution?: ExecutionWindow;
  owner: BatchOwner;
  batch: ChromeBatch;
}

interface SchedulerOptions {
  version: string;
  windows?: ExecutionWindows;
  ownerPresent?(owner: BatchOwner): Promise<boolean>;
  cleanupUnverified?(signal: AbortSignal): boolean;
  changed?(): void;
  load(): Promise<StoredRun | undefined>;
  used(requestId: string): Promise<boolean>;
  save(run: StoredRun | undefined, requestId?: string): Promise<void>;
  lookup(task: BatchTask, windowId: number, signal: AbortSignal, openerTabId: number, multipleCodes: boolean): Promise<unknown>;
  schedule(delayMs: number | undefined): void;
  now(): number;
  concurrency?: number;
  delayMs?(supplier: BatchTask["supplier"]): number;
  limit?: PilotLimit;
  openTimeoutMs?: number;
}

export const RETENTION_MS = 2 * 60 * 60_000;
const GRANIT_FOREGROUND_RECHECK_MS = 1_000;
const RESERVE_BYTES = 8192; // terminal timestamps, state changes and diagnostics for up to 120 cells

function sameOwner(a: BatchOwner, b: BatchOwner) {
  return a.tabId === b.tabId && a.windowId === b.windowId && a.origin === b.origin;
}

// A persisted claim spends the attempt, even if the worker died before navigation.
function interrupt(batch: ChromeBatch, time: number, reason?: ChromeBatch["interruption"]): ChromeBatch {
  const affected = new Set(batch.tasks.filter(t => t.state === "running").map(t => t.supplier));
  const tasks = batch.tasks.map((t): BatchTask => {
    if (t.state === "running") return { ...t, state: "interrupted", finishedAt: time };
    if (t.state === "pending" && (reason || affected.has(t.supplier))) {
      // An interrupted manual retry must never become part of a bulk resume.
      if (t.retryRevision) return { ...t, state: "failed", finishedAt: time };
      return { ...t, state: "suspended", finishedAt: time };
    }
    return t;
  });
  return { ...batch, tasks, ...(reason && { interruption: reason }) };
}

async function bounded<T>(operation: Promise<T>, timeout: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation.catch(() => fallback),
      new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), timeout); })]);
  } finally {
    clearTimeout(timer);
  }
}

// Only state transitions are serialized. Supplier I/O always runs outside this chain.
export class BatchScheduler {
  private current?: StoredRun;
  private opening?: symbol;
  private retiring?: ExecutionWindow;
  private stopping?: string;
  private foregroundWait?: { taskId: string; until: number };
  private readonly controllers = new Map<string, AbortController>();
  private transitions: Promise<void>;
  readonly ready: Promise<void>;

  constructor(private readonly options: SchedulerOptions) {
    this.ready = this.restore().catch(() => this.halt());
    this.transitions = this.ready;
  }

  get busy() {
    return Boolean(this.opening || this.retiring || this.controllers.size || this.current?.batch.tasks.some(unfinished));
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.transitions.then(operation);
    this.transitions = next.then(() => undefined, () => undefined);
    return next;
  }

  get dedicatedRun() {
    return this.current?.execution ? this.current : undefined;
  }

  private async commit(run?: StoredRun, requestId?: string) {
    if (run?.execution && !run.batch.tasks.some(unfinished)) {
      this.retiring = run.execution;
      run = { owner: run.owner, batch: run.batch };
    }
    if (run) run.batch.revision = (run.batch.revision ?? 0) + 1;
    try {
      await this.options.save(run, requestId);
    } catch (error) {
      // No action follows a failed write. Keep even a just-completed reply for
      // the owner and make one best-effort save of a non-dispatchable snapshot.
      if (!requestId) {
        if (run) this.current = run;
        await this.halt();
      }
      throw error;
    }
    this.current = run;
    if (run?.batch.executionMode === "separate") this.options.changed?.();
    await this.cleanup();
  }

  private async close(ref: ExecutionWindow) {
    return bounded(Promise.resolve().then(() => this.options.windows?.close(ref)), 2500, false);
  }

  private async cleanup() {
    // Removing the selected progress page too soon could activate a working tab.
    if (!this.retiring || this.controllers.size) return;
    const verified = await this.close(this.retiring);
    this.retiring = undefined;
    if (verified === false && this.current && !this.current.batch.cleanupUnverified) {
      const { batch } = this.current;
      await this.commit({ ...this.current, batch: { ...batch, cleanupUnverified: true } });
    }
  }

  private abort() {
    this.foregroundWait = undefined;
    this.options.schedule(undefined);
    for (const controller of this.controllers.values()) controller.abort();
  }

  private async stop(run: StoredRun, reason?: ChromeBatch["interruption"]) {
    this.abort();
    const now = this.options.now();
    const batch = reason ? interrupt(run.batch, now, reason) : {
      ...run.batch, tasks: run.batch.tasks.map((t): BatchTask =>
        unfinished(t) || t.state === "suspended" ? { ...t, state: "cancelled", finishedAt: now } : t),
    };
    const lost = reason === "window_closed" || reason === "progress_lost" || reason === "window_unavailable";
    if (lost) batch.cleanupUnverified = true;
    try {
      await this.commit(lost ? { owner: run.owner, batch } : { ...run, batch });
    } catch (error) {
      // Return the explicit storage diagnostic, never an apparent loss of ownership.
      if (this.current?.batch.interruption !== "storage_error") throw error;
    } finally {
      this.stopping = undefined;
    }
    return this.current!.batch;
  }

  windowLost(batchId: string, reason: "window_closed" | "progress_lost" = "window_closed", ref?: ExecutionWindow) {
    const active = this.dedicatedRun;
    if (active?.batch.batchId === batchId && (!ref || active.execution?.documentId === ref.documentId)) {
      this.stopping = batchId;
    }
    return this.serialize(async () => {
      const run = this.dedicatedRun;
      if (run?.batch.batchId === batchId && (!ref || ref.documentId === run.execution?.documentId)) {
        await this.stop(run, reason);
      } else if (this.stopping === batchId) {
        this.stopping = undefined;
      }
    });
  }

  // There is no authenticated app identity that can safely transfer a grant.
  // Destroy inaccessible data, even when the owner closed after completion.
  ownerLost(tabId?: number, windowId?: number) {
    const active = this.current;
    if (active && (active.owner.tabId === tabId || active.owner.windowId === windowId)) this.stopping = active.batch.batchId;
    return this.serialize(async () => {
      const run = this.current;
      if (run && (run.owner.tabId === tabId || run.owner.windowId === windowId)) await this.discard(run);
    });
  }

  private async discard(run: StoredRun) {
    this.abort();
    this.retiring ??= run.execution;
    this.current = undefined;
    this.stopping = undefined;
    await this.commit();
  }

  private async reconcileOwner(run: StoredRun) {
    if (this.options.now() - run.batch.startedAt >= RETENTION_MS ||
        (this.options.ownerPresent && !await this.options.ownerPresent(run.owner))) {
      await this.discard(run);
      return false;
    }
    return true;
  }

  private openWindow(batchId: string, windows: ExecutionWindows) {
    const token = this.opening = Symbol();
    const open = Promise.resolve().then(() => windows.open());
    // A Chrome callback can arrive after timeout, cancellation or another run.
    void bounded(open, this.options.openTimeoutMs ?? 15_000, undefined).then(execution => this.serialize(async () => {
      if (this.opening !== token) {
        if (execution) await this.close(execution);
        return;
      }
      this.opening = undefined;
      const run = this.current;
      if (!execution) {
        void open.then(late => late && this.close(late), () => undefined);
      }
      if (run?.batch.batchId !== batchId || !run.batch.tasks.some(unfinished)) {
        if (execution) await this.close(execution);
        return;
      }
      if (!execution) {
        await this.stop(run, "window_unavailable");
        return;
      }
      await this.commit({ ...run, execution, batch: { ...run.batch } });
      this.options.schedule(0);
    })).catch(() => this.halt());
  }

  private async verify(ref: ExecutionWindow) {
    const windows = this.options.windows;
    return !!windows && bounded(Promise.resolve().then(() => windows.verify(ref)), 3000, false);
  }

  private async restore() {
    const run = await this.options.load();
    if (!run) return;
    if (!readBatch(run.batch, this.options.version, this.options.limit) || !run.owner ||
        !EXTENSION_ALLOWED_APP_ORIGINS.includes(run.owner.origin) || !Number.isInteger(run.owner.tabId) || !Number.isInteger(run.owner.windowId)) {
      await this.commit();
      return;
    }
    if (run.batch.executionMode !== "separate") delete run.execution;
    this.current = run;
    if (!await this.reconcileOwner(run) || !run.batch.tasks.some(unfinished)) return;
    if (run.writeFailed) {
      await this.halt();
      return;
    }
    if (run.batch.executionMode === "separate" && (!run.execution || !await this.verify(run.execution))) {
      await this.stop(run, "window_unavailable");
      return;
    }
    if (run.batch.tasks.some(t => t.state === "running")) {
      const batch = interrupt(run.batch, this.options.now());
      // A restarted worker cannot prove ownership of the old supplier tabs.
      batch.cleanupUnverified = true;
      await this.commit({ ...run, batch });
    }
    if (this.busy) this.options.schedule(0);
  }

  start(owner: BatchOwner, requestId: string, selection: BatchSelection) {
    return this.serialize(async () => {
      const grant = batchSelection(selection.partNumbers, selection.suppliers, this.options.limit, selection.executionMode);
      if (!grant || !isRequestId(requestId) || this.busy || await this.options.used(requestId)) return;
      if (!supportsSelectionVersion(grant, this.options.version)) return;
      if (this.options.ownerPresent && !await this.options.ownerPresent(owner)) return;
      if (grant.executionMode && !this.options.windows) return;
      const batchId = crypto.randomUUID();
      const batch: ChromeBatch = {
        batchId, ...grant,
        startedAt: this.options.now(), tasks: batchTasks(batchId, grant),
      };
      await this.commit({ owner, batch }, requestId);
      if (grant.executionMode && this.options.windows) this.openWindow(batchId, this.options.windows);
      else this.options.schedule(0);
      return batch;
    });
  }

  resume(owner: BatchOwner, batchId: string, revision: number) {
    return this.recover(owner, batchId, revision);
  }

  retryLogin(owner: BatchOwner, batchId: string, revision: number, taskId: string) {
    if (!isRequestId(taskId)) return Promise.resolve(undefined);
    return this.recover(owner, batchId, revision, taskId);
  }

  private recover(owner: BatchOwner, batchId: string, revision: number, retryId?: string) {
    return this.serialize(async () => {
      const run = this.current;
      if (!run || !sameOwner(run.owner, owner) || run.batch.batchId !== batchId || run.batch.revision !== revision ||
          this.busy || !await this.reconcileOwner(run) || this.options.now() - run.batch.startedAt >= RUN_LIMIT_MS ||
          run.batch.interruption === "storage_error" || run.batch.interruption === "expired") return;
      if (run.batch.executionMode && !this.options.windows) return;
      let tasks: BatchTask[];
      let retryFinishedAt: number | undefined;
      if (retryId) {
        const view = readBatch(run.batch, this.options.version, this.options.limit);
        const target = view && retryableLogins(view).find(t => t.id === retryId);
        if (!target || target.finishedAt === null) return;
        retryFinishedAt = target.finishedAt;
        // Derive the supplier and reference exclusively from the saved grant.
        tasks = run.batch.tasks.map(t => t.id !== retryId ? t : {
          ...t, retryRevision: revision + 1, state: "pending", startedAt: null, finishedAt: null, reply: null,
        });
      } else {
        if (!run.batch.tasks.some(t => t.state === "suspended")) return;
        tasks = run.batch.tasks.map(t => t.state === "suspended" && t.startedAt === null
          ? { ...t, state: "pending", finishedAt: null } : t);
      }
      const batch = { ...run.batch, tasks };
      delete batch.interruption;
      await this.commit({ ...run, batch, retryFinishedAt });
      if (batch.executionMode && this.options.windows) this.openWindow(batchId, this.options.windows);
      else this.options.schedule(0);
      return batch;
    });
  }

  control(owner: BatchOwner, batchId: string, command: "GET_BATCH_STATUS" | "CANCEL_BATCH" | "CLEAR_BATCH") {
    // A verified stop can arrive while a claim is being saved. Fence dispatch
    // immediately, then serialize the terminal transition with that write.
    const active = this.current;
    if (command === "CANCEL_BATCH" && active?.batch.batchId === batchId &&
        sameOwner(active.owner, owner) && active.batch.tasks.some(unfinished)) this.stopping = batchId;
    return this.serialize(async () => {
      const run = this.current;
      if (!run || run.batch.batchId !== batchId || !sameOwner(run.owner, owner)) return;
      if (command === "CLEAR_BATCH") {
        if (run.batch.tasks.some(unfinished)) return;
        await this.commit();
        return null;
      }
      if (command === "CANCEL_BATCH" && run.batch.tasks.some(t => unfinished(t) || t.state === "suspended")) {
        return this.stop(run);
      }
      return run.batch;
    });
  }

  wake() {
    return this.serialize(async () => {
      const run = this.current;
      if (!run || !await this.reconcileOwner(run) || !run.batch.tasks.some(unfinished)) return;
      const now = this.options.now();
      if (now - run.batch.startedAt >= RUN_LIMIT_MS) {
        await this.stop(run, "expired");
        return;
      }
      if (run.batch.executionMode === "separate") {
        if (this.opening) return;
        if (!run.execution || !await this.verify(run.execution)) {
          await this.stop(run, "progress_lost");
          return;
        }
      }
      const limit = Math.min(MAX_ACTIVE_SUPPLIERS, Math.max(1, this.options.concurrency ?? MAX_ACTIVE_SUPPLIERS));
      const claims: BatchTask[] = [];
      let pauseGranit = false;
      let nextDelay: number | undefined;
      for (const supplier of run.batch.suppliers) {
        if (this.controllers.size + claims.length >= limit) break;
        const queue = run.batch.tasks.filter(t => t.supplier === supplier);
        if (queue.some(t => t.state === "running")) continue;
        const task = queue.find(t => t.state === "pending");
        if (!task) continue;
        // A retry can replace the most recent task, regardless of its row.
        const last = Math.max(run.retryFinishedAt ?? -Infinity, ...queue.map(t => t.finishedAt ?? -Infinity));
        const pace = this.options.delayMs?.(supplier) ?? SUPPLIERS[supplier].chromeBatchDelayMs ?? 0;
        if (last + pace > now) {
          nextDelay = Math.min(nextDelay ?? Infinity, last + pace - now);
          continue;
        }
        // Between Granit codes the progress page must be selected again. Never
        // take the foreground back from a user tab or use the app as fallback.
        if (supplier === "granit" && run.batch.partNumbers.length > 1) {
          // Allow a brief tab transition in the same verified window. Recheck
          // on wake so cancellation and the other suppliers remain responsive.
          const waiting = this.foregroundWait;
          if (waiting?.taskId === task.id && waiting.until > now) {
            nextDelay = Math.min(nextDelay ?? Infinity, waiting.until - now);
            continue;
          }
          this.foregroundWait = undefined;
          if (!run.execution || !this.options.windows ||
              !await bounded(this.options.windows.canStartForeground(run.execution), 3000, false)) {
            if (waiting?.taskId === task.id) {
              pauseGranit = true;
            } else {
              this.foregroundWait = { taskId: task.id, until: this.options.now() + GRANIT_FOREGROUND_RECHECK_MS };
              nextDelay = Math.min(nextDelay ?? Infinity, GRANIT_FOREGROUND_RECHECK_MS);
            }
            continue;
          }
        }
        claims.push({ ...task, state: "running", startedAt: now });
      }
      if (claims.length || pauseGranit) {
        const tasks = run.batch.tasks.map((task): BatchTask => {
          if (pauseGranit && task.supplier === "granit" && task.state === "pending") {
            return { ...task, state: task.retryRevision ? "failed" : "suspended", finishedAt: now };
          }
          return claims.find(c => c.id === task.id) ?? task;
        });
        await this.commit({ ...run, retryFinishedAt: undefined, batch: { ...run.batch, tasks } });
        if (this.stopping === run.batch.batchId) return;
        for (const claim of claims) this.launch(run, claim);
      }
      this.options.schedule(nextDelay);
    });
  }

  private launch(run: StoredRun, task: BatchTask) {
    const controller = new AbortController();
    this.controllers.set(task.id, controller);
    const lookup = async () => this.options.lookup(task, run.execution?.windowId ?? run.owner.windowId,
      controller.signal, run.execution?.progressTabId ?? run.owner.tabId, run.batch.partNumbers.length > 1);
    // Allow normal collector cleanup first. A hung browser API must not hold
    // the whole scheduler forever after an abort.
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const aborted = new Promise<null>(resolve => controller.signal.addEventListener("abort", () => {
      timeout = setTimeout(() => { timedOut = true; resolve(null); }, 3000);
    }, { once: true }));
    void Promise.race([lookup().catch(() => null), aborted]).then(reply => this.serialize(async () => {
      clearTimeout(timeout);
      this.controllers.delete(task.id);
      const current = this.current;
      if (current?.batch.batchId !== run.batch.batchId) return this.cleanup();
      const unverified = timedOut || this.options.cleanupUnverified?.(controller.signal);
      if (controller.signal.aborted || !current.batch.tasks.some(t => taskRequestId(t) === taskRequestId(task) && t.state === "running")) {
        if (unverified && !current.batch.cleanupUnverified) {
          await this.commit({ ...current, batch: { ...current.batch, cleanupUnverified: true } });
        }
        return this.cleanup();
      }
      const finishedAt = this.options.now();
      const finished: BatchTask = { ...task, finishedAt, reply, state: "failed" };
      const result = readTaskReply(finished, this.options.version);
      if (result) finished.state = taskResultState(result);
      else finished.reply = null;

      // There is no verified cross-login account ID. Never append prices
      // across an observed login boundary for a supplier with prior offers.
      const canLogin = result?.status === "login_required" && !current.batch.tasks.some(t =>
        t.supplier === task.supplier && t.state === "completed" && readTaskReply(t, this.options.version)?.offers.length);
      const tasks = current.batch.tasks.map((t): BatchTask => {
        if (t.id === task.id) return finished;
        if (finished.state === "intervention" && t.supplier === task.supplier &&
            (t.state === "pending" || (t.state === "suspended" && !canLogin))) {
          return { ...t, state: canLogin ? "suspended" : "intervention", finishedAt };
        }
        // A released tab or failed cleanup still requires explicit recovery.
        if (unverified && task.supplier === "granit" && t.supplier === "granit" && t.state === "pending") {
          return { ...t, state: "suspended", finishedAt };
        }
        return t;
      });
      const batch = { ...current.batch, tasks };
      if (unverified) batch.cleanupUnverified = true;
      if ((serializedByteLength(batch) ?? Infinity) > MAX_BATCH_BYTES - RESERVE_BYTES) {
        finished.reply = null;
        finished.state = "storage_limit";
      }
      await this.commit({ ...current, batch });
      this.options.schedule(tasks.some(unfinished) ? 0 : undefined);
    })).catch(() => this.halt());
  }

  async halt() {
    this.abort();
    const run = this.current;
    if (!run || run.batch.interruption === "storage_error") return;
    this.stopping = undefined;
    this.retiring ??= run.execution;
    const batch = interrupt(run.batch, this.options.now(), "storage_error");
    batch.revision = (batch.revision ?? 0) + 1;
    this.current = { owner: run.owner, batch };
    await this.options.save(this.current).catch(() => undefined);
    await this.cleanup().catch(() => undefined);
  }
}
