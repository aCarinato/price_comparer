import { browser } from "wxt/browser";
import { unfinished, type BatchTask } from "../../lib/extension/batch-protocol";
import { errezetaLookupReply } from "../../lib/extension/errezeta-protocol";
import { krampLookupReply } from "../../lib/extension/kramp-protocol";
import { tecnoGardenLookupReply } from "../../lib/extension/tecnogarden-protocol";
import { collectErrezeta, errezetaPermissions } from "../suppliers/errezeta";
import { collectKramp, krampPermissions } from "../suppliers/kramp";
import { collectTecnoGarden, tecnoGardenPermissions } from "../suppliers/tecnogarden";
import { executionWindows, observeWindow } from "./execution-window";
import { BatchScheduler, type StoredRun } from "./scheduler";

const ALARM = "chrome-batch";
const KEY = "currentBatch";
const permissions = { tecnogarden: tecnoGardenPermissions, errezeta: errezetaPermissions, kramp: krampPermissions };

async function lookup(task: BatchTask, windowId: number, signal: AbortSignal) {
  const { id, query, supplier } = task;
  const version = browser.runtime.getManifest().version;
  const granted = await browser.permissions.contains(permissions[supplier]()).catch(() => false);
  signal.throwIfAborted();
  const denied = { status: "permission_denied" as const, products: [], candidateCount: 0, durationMs: 0 };
  switch (supplier) {
    case "tecnogarden":
      return tecnoGardenLookupReply(id, version, granted ? await collectTecnoGarden(query, windowId, signal) : denied);
    case "errezeta":
      return errezetaLookupReply(id, version, granted ? await collectErrezeta(query, windowId, signal) : denied);
    case "kramp":
      return krampLookupReply(id, version, granted ? await collectKramp(query, windowId, signal) : denied);
  }
}

export function createBatchScheduler() {
  const storage = browser.storage.session;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const scheduler = new BatchScheduler({
    version: browser.runtime.getManifest().version,
    now: Date.now,
    windows: executionWindows,
    changed() {
      void browser.runtime.sendMessage("PROGRESS_CHANGED").catch(() => undefined);
    },
    lookup,
    async load() {
      const encoded = (await storage.get(KEY))[KEY];
      if (typeof encoded === "string") return JSON.parse(encoded) as StoredRun;
      await browser.alarms.clear(ALARM);
    },
    async used(id) {
      const key = "batchUsed:" + id;
      return (await storage.get(key))[key] === true;
    },
    async save(run, requestId) {
      // The alarm survives worker suspension. The short timer only handles normal pacing.
      if (requestId) await browser.alarms.create(ALARM, { periodInMinutes: 1 });
      if (run) {
        await storage.set({ [KEY]: JSON.stringify(run), ...(requestId && { ["batchUsed:" + requestId]: true }) });
      } else {
        await storage.remove(KEY);
      }
      if (!run?.batch.tasks.some(unfinished)) await browser.alarms.clear(ALARM);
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
