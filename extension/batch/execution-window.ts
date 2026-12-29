import { browser, type Browser } from "wxt/browser";
import { batchCounts, type ChromeBatch } from "../../lib/extension/batch-protocol";
import { SUPPLIERS } from "../../lib/providers/capabilities";
import type { BatchOwner, BatchScheduler, ExecutionWindow, ExecutionWindows } from "./scheduler";

const progressUrl = () => browser.runtime.getURL("/progress.html");

async function progressDocument(windowId: number, tabId: number) {
  const tab = await browser.tabs.get(tabId);
  if (tab.windowId !== windowId || tab.incognito || tab.status !== "complete" || tab.pendingUrl) return;
  const contexts = await browser.runtime.getContexts({ windowIds: [windowId], tabIds: [tabId], frameIds: [0] });
  return contexts.find(c => !c.incognito && c.documentUrl === progressUrl())?.documentId;
}

async function verify(ref: ExecutionWindow) {
  if (!Number.isInteger(ref.progressTabId) || !Number.isInteger(ref.windowId) || !ref.documentId) return false;
  return await progressDocument(ref.windowId, ref.progressTabId).catch(() => undefined) === ref.documentId;
}

export const executionWindows: ExecutionWindows = {
  async open() {
    if (!browser.runtime.getContexts) return;
    const created = await browser.windows.create({
      url: progressUrl(), type: "normal", focused: false, state: "normal", incognito: false,
    });
    const windowId = created?.id;
    const progressTabId = created?.tabs?.[0]?.id;
    if (created?.incognito || windowId === undefined || progressTabId === undefined) return;
    // The creation callback can precede the first document commit. Bind only the
    // exact tab returned by create, never a tab discovered by searching other windows.
    const until = Date.now() + 8_000;
    while (Date.now() < until) {
      const documentId = await progressDocument(windowId, progressTabId);
      if (documentId) return { windowId, progressTabId, documentId };
      await new Promise(resolve => setTimeout(resolve, 75));
    }
  },
  verify,
  async close(ref) {
    // Removing the last owned tab lets Chrome close an empty window naturally.
    if (await verify(ref)) await browser.tabs.remove(ref.progressTabId).catch(() => undefined);
  },
};

function summary(batch: ChromeBatch) {
  return {
    counts: batchCounts(batch),
    suppliers: batch.suppliers.map(id => ({
      name: SUPPLIERS[id].name,
      counts: batchCounts({ ...batch, tasks: batch.tasks.filter(t => t.supplier === id) }),
    })),
  };
}
export type ProgressSummary = ReturnType<typeof summary>;

function isProgressSender(sender: Browser.runtime.MessageSender, ref: ExecutionWindow) {
  return sender.id === browser.runtime.id && sender.url === progressUrl() && sender.frameId === 0 &&
    sender.documentId === ref.documentId && sender.tab?.id === ref.progressTabId &&
    sender.tab.windowId === ref.windowId && !sender.tab.incognito;
}

export function observeWindow(scheduler: BatchScheduler) {
  const lost = (tabId?: number, windowId?: number) => {
    const run = scheduler.dedicatedRun;
    if (run?.execution && (run.execution.progressTabId === tabId || run.execution.windowId === windowId)) {
      void scheduler.windowLost(run.batch.batchId).catch(() => scheduler.halt());
    }
  };
  browser.windows.onRemoved.addListener(id => lost(undefined, id));
  browser.tabs.onRemoved.addListener((id, info) => lost(id, info.isWindowClosing ? info.windowId : undefined));
  browser.tabs.onDetached.addListener(id => lost(id));
  browser.tabs.onReplaced.addListener((_added, removed) => lost(removed));
  browser.tabs.onUpdated.addListener((id, change) => {
    if (change.status === "loading" || (change.url && change.url !== progressUrl())) lost(id);
  });

  // App URLs are private without a broad tabs permission. Only act on a fresh,
  // authenticated status request from the original application tab.
  let pending: { id: string; until: number; resolve(ok: boolean): void } | undefined;
  function returnToApp(id: string) {
    if (pending) return false;
    return new Promise<boolean>(resolve => {
      const request = { id, until: Date.now() + 5_000, resolve };
      pending = request;
      setTimeout(() => {
        if (pending === request) {
          pending = undefined;
          resolve(false);
        }
      }, 5_000);
    });
  }

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (message !== "READ_PROGRESS" && message !== "CANCEL_FROM_PROGRESS" && message !== "RETURN_TO_APP") return false;
    void scheduler.ready.then(async () => {
      const run = scheduler.dedicatedRun;
      if (!run?.execution || !isProgressSender(sender, run.execution)) return false;
      if (message === "READ_PROGRESS") return summary(run.batch);
      if (!await verify(run.execution)) return false;
      if (message === "RETURN_TO_APP") return returnToApp(run.batch.batchId);
      return Boolean(await scheduler.control(run.owner, run.batch.batchId, "CANCEL_BATCH"));
    }).then(respond, () => respond(false));
    return true;
  });

  return (batchId: string, owner: BatchOwner) => {
    const request = pending;
    if (!request || request.id !== batchId || Date.now() > request.until) return;
    pending = undefined;
    void browser.tabs.update(owner.tabId, { active: true }).then(async tab => {
      if (tab?.windowId !== owner.windowId) return false;
      await browser.windows.update(owner.windowId, { focused: true });
      return true;
    }).then(request.resolve, () => request.resolve(false));
  };
}
