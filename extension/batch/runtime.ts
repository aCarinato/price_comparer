import { browser } from "wxt/browser";
import { taskRequestId, unfinished, type BatchTask } from "../../lib/extension/batch-protocol";
import { errezetaLookupReply } from "../../lib/extension/errezeta-protocol";
import { granitLookupReply } from "../../lib/extension/granit-protocol";
import { collectGranit, granitPermissions } from "../suppliers/granit";
import { krampLookupReply } from "../../lib/extension/kramp-protocol";
import { tecnoGardenLookupReply } from "../../lib/extension/tecnogarden-protocol";
import { collectErrezeta, errezetaPermissions } from "../suppliers/errezeta";
import { collectKramp, krampPermissions } from "../suppliers/kramp";
import { collectTecnoGarden, tecnoGardenPermissions } from "../suppliers/tecnogarden";
import { executionWindows, observeWindow } from "./execution-window";
import { cleanupUnverified } from "../suppliers/owned-tab";
import { BatchScheduler, RETENTION_MS, type StoredRun } from "./scheduler";

const ALARM = "chrome-batch";
const KEY = "currentBatch";
const USED = "batchStarts";
const BLOCKED = "batchWriteFailed";
// A session-long bounded ledger. Never evict a still-valid authorization ID.
const MAX_STARTS = 4096;
const permissions = { granit: granitPermissions, tecnogarden: tecnoGardenPermissions, errezeta: errezetaPermissions, kramp: krampPermissions };

async function lookup(task: BatchTask, windowId: number, signal: AbortSignal, openerTabId: number, multipleCodes: boolean) {
  const { query, supplier } = task;
  const id = taskRequestId(task);
  const version = browser.runtime.getManifest().version;
  const granted = await browser.permissions.contains(permissions[supplier]()).catch(() => false);
  signal.throwIfAborted();
  const denied = { status: "permission_denied" as const, products: [], candidateCount: 0, durationMs: 0 };
  switch (supplier) {
    case "tecnogarden":
      return tecnoGardenLookupReply(id, version, granted ? await collectTecnoGarden(query, windowId, signal) : denied);
    case "errezeta":
      return errezetaLookupReply(id, version, granted ? await collectErrezeta(query, windowId, signal) : denied);
    case "granit":
      return granitLookupReply(id, version, granted ? await collectGranit(query, {
        windowId, openerTabId, foreground: true, cancellation: signal, multipleCodes,
      }) : denied);
    case "kramp":
      return krampLookupReply(id, version, granted ? await collectKramp(query, windowId, signal) : denied);
  }
}

export function createBatchScheduler() {
  const storage = browser.storage.session;
  let alarmActive: boolean | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const scheduler = new BatchScheduler({
    version: browser.runtime.getManifest().version,
    now: Date.now,
    windows: executionWindows,
    cleanupUnverified,
    async ownerPresent(owner) {
      const tab = await browser.tabs.get(owner.tabId).catch(() => undefined);
      return tab?.id === owner.tabId && tab.windowId === owner.windowId && !tab.incognito;
    },
    changed() {
      void browser.runtime.sendMessage("PROGRESS_CHANGED").catch(() => undefined);
    },
    lookup,
    async load() {
      const data = await storage.get([KEY, BLOCKED]);
      if (typeof data[KEY] === "string") {
        const run = JSON.parse(data[KEY]) as StoredRun;
        if (data[BLOCKED] === run.batch.batchId) run.writeFailed = true;
        return run;
      }
      await browser.alarms.clear(ALARM);
    },
    async used(id) {
      const starts = (await storage.get(USED))[USED] ?? [];
      return !Array.isArray(starts) || starts.length >= MAX_STARTS || starts.includes(id);
    },
    async save(run, requestId) {
      // The alarm survives worker suspension. The short timer only handles normal pacing.
      const active = run?.batch.tasks.some(unfinished);
      if (active && (requestId || !alarmActive)) {
        await browser.alarms.create(ALARM, { periodInMinutes: 1 });
        alarmActive = true;
      }
      if (!run) {
        await storage.remove([KEY, BLOCKED]);
        alarmActive = false;
        await browser.alarms.clear(ALARM).catch(() => false);
        return;
      }
      const starts = requestId ? (await storage.get(USED))[USED] ?? [] : undefined;
      if (starts !== undefined && !Array.isArray(starts)) throw new Error("Invalid start ledger.");
      try {
        await storage.set({ [KEY]: JSON.stringify(run), [BLOCKED]: null,
          ...(starts && { [USED]: [...starts, requestId] }) });
      } catch (error) {
        // Even when the full snapshot no longer fits, fence off stale dispatch.
        await storage.set({ [BLOCKED]: run.batch.batchId }).catch(() => undefined);
        throw error;
      }
      if (!active) {
        alarmActive = false;
        await browser.alarms.create(ALARM, { when: run.batch.startedAt + RETENTION_MS }).catch(() => undefined);
      }
    },
    schedule(delay) {
      clearTimeout(timer);
      if (delay !== undefined) timer = setTimeout(() => void scheduler.wake().catch(() => scheduler.halt()), delay);
    },
  });
  browser.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === ALARM) void scheduler.wake().catch(() => scheduler.halt());
  });
  return { scheduler, onOwnerPoll: observeWindow(scheduler) };
}
