import { browser, type Browser } from "wxt/browser";
import { batchCounts, type ChromeBatch } from "../../lib/extension/batch-protocol";
import { SUPPLIERS } from "../../lib/providers/capabilities";
import type { BatchOwner, BatchScheduler, ExecutionWindow, ExecutionWindows } from "./scheduler";

// Only a top-level bundled page which has run its script can finish binding.
// The exact tab and context returned by Chrome are still required.
const initialized = new Set<string>();
const progressUrl = () => browser.runtime.getURL("/progress.html");

async function progressDocument(windowId: number, tabId: number) {
  const tab = await browser.tabs.get(tabId);
  if (tab.windowId !== windowId || tab.incognito || tab.status !== "complete" || tab.pendingUrl) return;
  const contexts = await browser.runtime.getContexts({ windowIds: [windowId], tabIds: [tabId], frameIds: [0] });
  return contexts.find(c => !c.incognito && c.contextType === "TAB" && c.documentUrl === progressUrl() &&
    c.windowId === windowId && c.tabId === tabId && c.frameId === 0)?.documentId;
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
    let firstDocument: string | undefined;
    while (Date.now() < until) {
      const documentId = await progressDocument(windowId, progressTabId);
      if (firstDocument && firstDocument !== documentId) return;
      firstDocument ??= documentId;
      if (documentId && initialized.delete(documentId)) return { windowId, progressTabId, documentId };
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    if (firstDocument) await executionWindows.close({ windowId, progressTabId, documentId: firstDocument });
  },
  verify,
  async canStartForeground(ref) {
    const [window, progress] = await Promise.all([
      browser.windows.get(ref.windowId), browser.tabs.get(ref.progressTabId),
    ]);
    return window.state !== "minimized" && progress.active && progress.windowId === ref.windowId &&
      !progress.incognito && !progress.pendingUrl && progress.status === "complete";
  },
  async close(ref) {
    // Removing the last owned tab lets Chrome close an empty window naturally.
    if (!await verify(ref)) return false;
    await browser.tabs.remove(ref.progressTabId);
    return true;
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
  const lost = (tabId?: number, windowId?: number, navigation = false) => {
    if (!navigation) void scheduler.ownerLost(tabId, windowId).catch(() => scheduler.halt());
    const run = scheduler.dedicatedRun;
    if (run?.execution && (run.execution.progressTabId === tabId || run.execution.windowId === windowId)) {
      void scheduler.windowLost(run.batch.batchId, navigation ? "progress_lost" : "window_closed", run.execution)
        .catch(() => scheduler.halt());
    }
  };
  browser.windows.onRemoved.addListener(id => lost(undefined, id));
  browser.tabs.onRemoved.addListener((id, info) => lost(id, info.isWindowClosing ? info.windowId : undefined));
  browser.tabs.onDetached.addListener(id => lost(id));
  browser.tabs.onReplaced.addListener((_added, removed) => lost(removed));
  browser.tabs.onUpdated.addListener((id, change) => {
    if (change.status === "loading" || (change.url && change.url !== progressUrl())) lost(id, undefined, true);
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
    if (message === "READ_PROGRESS" && sender.id === browser.runtime.id && sender.url === progressUrl() &&
        sender.frameId === 0 && sender.documentId && !sender.tab?.incognito) {
      if (initialized.size >= 16) initialized.clear();
      initialized.add(sender.documentId);
    }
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
    void browser.tabs.get(owner.tabId).then(async tab => {
      if (tab.windowId !== owner.windowId || tab.incognito || tab.status !== "complete" || tab.pendingUrl ||
          scheduler.dedicatedRun?.batch.batchId !== batchId) return false;
      const selected = await browser.tabs.update(owner.tabId, { active: true });
      if (selected?.windowId !== owner.windowId) return false;
      await browser.windows.update(owner.windowId, { focused: true });
      return true;
    }).then(request.resolve, () => request.resolve(false));
  };
}
