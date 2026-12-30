import { browser, type Browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { BATCH_COMMANDS, batchReply, unchangedReply, validateBatchRequest } from "../../lib/extension/batch-protocol";
import { createBatchScheduler } from "../batch/runtime";
import { accessReply, comparisonLookupId, sessionReply, validateAccessRequest, type SessionStatus } from "../../lib/extension/access-protocol";
import type { ResultSupplierId } from "../../lib/suppliers/types";
import { isRecord, protocolErrorResponse, respondToExternalMessage } from "../../lib/extension/protocol";
import {
  ERREZETA_LOOKUP,
  ERREZETA_PERMISSION_TIMEOUT_MS,
  errezetaLookupReply,
  validateErrezetaLookupRequest,
  type ErrezetaLookupStatus,
} from "../../lib/extension/errezeta-protocol";
import {
  GRANIT_LOOKUP,
  GRANIT_PERMISSION_TIMEOUT_MS,
  granitLookupReply,
  validateGranitLookupRequest,
  type GranitLookupStatus,
} from "../../lib/extension/granit-protocol";
import {
  KRAMP_LOOKUP, KRAMP_PERMISSION_TIMEOUT_MS, krampLookupReply, validateKrampLookupRequest, type KrampLookupStatus,
} from "../../lib/extension/kramp-protocol";
import {
  TECNO_GARDEN_LOOKUP,
  TECNO_GARDEN_PERMISSION_TIMEOUT_MS,
  tecnoGardenLookupReply,
  validateTecnoGardenLookupRequest,
  type TecnoGardenLookupStatus,
} from "../../lib/extension/tecnogarden-protocol";
import { collectTecnoGarden, tecnoGardenPermissions } from "../suppliers/tecnogarden";
import { checkSession } from "../suppliers/session";
import { collectGranit, granitPermissions } from "../suppliers/granit";
import { collectErrezeta, errezetaPermissions } from "../suppliers/errezeta";
import { collectKramp, krampPermissions } from "../suppliers/kramp";

async function requestSupplierAccess(
  permissions: Browser.permissions.Permissions,
  timeoutMs: number,
): Promise<boolean> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    // The external message is dispatched directly from the app button click.
    // Request Chrome's optional permissions before awaiting any other operation.
    const request = browser.permissions.request(permissions);
    return await Promise.race([
      request,
      new Promise<false>(resolve => { timeout = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

const permissionsFor = {
  tecnogarden: tecnoGardenPermissions, granit: granitPermissions, errezeta: errezetaPermissions, kramp: krampPermissions,
};

export default defineBackground(() => {
  if (import.meta.env.MODE !== "pilot" && import.meta.env.MODE !== "hosted") return;
  const { scheduler: batches, onOwnerPoll } = createBatchScheduler();
  const recentRequests = new Set<string>();
  const checking = new Set<ResultSupplierId>();
  let lookupActive = false;
  // Only the initiating document may spend these single-use IDs, for this reference.
  // Discard the grant if the app stops sending lookups or the worker restarts.
  let comparison: {
    id: string; documentId: string; tabId: number; partNumber: string;
    remaining: Set<ResultSupplierId>; expiresAt: number;
  } | undefined;

  function remember(requestId: string) {
    recentRequests.add(requestId);
    if (recentRequests.size > 32) {
      const oldest = recentRequests.values().next().value;
      if (oldest !== undefined) recentRequests.delete(oldest);
    }
  }

  browser.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    const version = browser.runtime.getManifest().version;
    if (!lookupActive && comparison && Date.now() >= comparison.expiresAt) comparison = undefined;
    if (isRecord(message) && BATCH_COMMANDS.some(command => message.type === command)) {
      const validation = validateBatchRequest(message, sender);
      if (!validation.ok) {
        sendResponse(protocolErrorResponse(validation, version));
        return false;
      }
      const { request, origin } = validation;
      const deny = () => sendResponse(batchReply(request.requestId, version, null, false));
      const tabId = sender.tab?.id;
      const windowId = sender.tab?.windowId;
      if (!sender.documentId || tabId === undefined || windowId === undefined || sender.tab?.incognito) {
        deny();
        return false;
      }
      // A refreshed document in the same tab can read or stop this batch, never add tasks.
      const owner = { origin, tabId, windowId };
      if (request.type !== "START_SINGLE" && request.type !== "START_BATCH" && request.type !== "RESUME_BATCH" && request.type !== "RETRY_LOGIN_TASK") {
        void batches.control(owner, request.batchId, request.type).then(batch => {
          if (batch === undefined) deny();
          else {
            if (request.type === "GET_BATCH_STATUS" && batch) onOwnerPoll(batch.batchId, owner);
            if (request.type === "GET_BATCH_STATUS" && batch?.revision && request.revision === batch.revision) {
              sendResponse(unchangedReply(request.requestId, version, batch.batchId, batch.revision));
            } else sendResponse(batchReply(request.requestId, version, batch, true));
          }
        }, deny);
        return true;
      }
      if (checking.size || lookupActive || comparison || batches.busy || recentRequests.has(request.requestId)) {
        deny();
        return false;
      }
      lookupActive = true;
      remember(request.requestId);
      // Preserve Chrome's submit gesture before awaiting worker restoration or storage.
      void requestSupplierAccess({ permissions: ["scripting"] }, 30_000)
        .then(granted => {
          if (!granted) return;
          if (request.type === "RETRY_LOGIN_TASK") {
            return batches.retryLogin(owner, request.batchId, request.revision, request.taskId);
          }
          return request.type === "RESUME_BATCH"
            ? batches.resume(owner, request.batchId, request.revision)
            : batches.start(owner, request.requestId, request);
        })
        .then(batch => {
          lookupActive = false;
          if (batch) sendResponse(batchReply(request.requestId, version, batch, true));
          else deny();
        }, () => { lookupActive = false; deny(); });
      return true;
    }

    if (isRecord(message) && (message.type === "CHECK_SESSION" || message.type === "CHECK_SUPPLIER_PERMISSION" ||
        message.type === "ENABLE_SUPPLIER" || message.type === "AUTHORIZE_COMPARISON")) {
      const validation = validateAccessRequest(message, sender);
      if (!validation.ok) {
        sendResponse(protocolErrorResponse(validation, version));
        return false;
      }
      const { request } = validation;
      const reply = (granted: boolean) => sendResponse(accessReply(request.requestId, version, granted));
      if (request.type === "CHECK_SUPPLIER_PERMISSION") {
        void browser.permissions.contains(permissionsFor[request.supplier]()).then(reply, () => reply(false));
        return true;
      }
      const tabId = sender.tab?.id;
      const documentId = sender.documentId;
      if (request.type === "CHECK_SESSION") {
        const { supplier, requestId } = request;
        const windowId = sender.tab?.windowId;
        const respond = (status: SessionStatus) => sendResponse(sessionReply(requestId, version, supplier, status));
        if (!documentId || tabId === undefined || windowId === undefined || sender.tab?.incognito ||
            checking.has(supplier) || lookupActive || comparison || batches.busy || recentRequests.has(requestId)) {
          respond("unavailable");
          return false;
        }
        remember(requestId);
        checking.add(supplier);
        // Keep the initiating click. A session check cannot request a new site grant.
        void Promise.all([requestSupplierAccess({ permissions: ["scripting"] }, 2_000), batches.ready])
          .then(async ([gesture]): Promise<SessionStatus> => {
            if (!gesture || batches.busy) return "unavailable";
            if (!await browser.permissions.contains(permissionsFor[supplier]())) return "permission_denied";
            const owner = await browser.tabs.get(tabId);
            if (owner.windowId !== windowId || owner.incognito) return "unavailable";
            return checkSession(supplier, windowId, tabId);
          }).catch(() => "unavailable" as const)
          .finally(() => checking.delete(supplier)).then(respond);
        return true;
      }
      if (checking.size || lookupActive || batches.busy || comparison || recentRequests.has(request.requestId) || !documentId || tabId === undefined) {
        reply(false);
        return false;
      }
      remember(request.requestId);
      lookupActive = true;
      // Chrome checks the user gesture even for an already granted permission.
      // Only Enable may ask for a new site. Check each site's grant again before use.
      const permissions = request.type === "AUTHORIZE_COMPARISON"
        ? { permissions: ["scripting" as const] } : permissionsFor[request.supplier]();
      void Promise.all([requestSupplierAccess(permissions, 30_000), batches.ready])
        .then(([granted]) => granted && !batches.busy, () => false).then(granted => {
          if (granted && request.type === "AUTHORIZE_COMPARISON") {
            comparison = {
              id: request.requestId, documentId, tabId, partNumber: request.partNumber,
              remaining: new Set(request.suppliers), expiresAt: Date.now() + 10_000,
            };
          }
          lookupActive = false;
          reply(granted);
        });
      return true;
    }

    if (!isRecord(message) ||
        (message.type !== TECNO_GARDEN_LOOKUP && message.type !== GRANIT_LOOKUP &&
          message.type !== ERREZETA_LOOKUP && message.type !== KRAMP_LOOKUP)) {
      sendResponse(respondToExternalMessage(message, sender, version));
      return false;
    }

    function beginLookup(
      supplier: ResultSupplierId,
      request: { requestId: string; partNumber: string; foreground?: boolean },
      permissionTimeoutMs: number,
      emptyResult: (status: "busy" | "permission_denied" | "navigation_error") => unknown,
      collect: () => Promise<unknown>,
    ) {
      const { requestId } = request;
      if (checking.size || lookupActive || batches.busy || recentRequests.has(requestId)) {
        sendResponse(emptyResult("busy"));
        return false;
      }
      const grant = comparison;
      if (grant) {
        if (grant.documentId !== sender.documentId || grant.tabId !== sender.tab?.id ||
            grant.partNumber !== request.partNumber || requestId !== comparisonLookupId(grant.id, supplier) ||
            (supplier === "granit" && !request.foreground) || !grant.remaining.delete(supplier)) {
          sendResponse(emptyResult("busy"));
          return false;
        }
      }
      remember(requestId);
      lookupActive = true;
      const permissions = permissionsFor[supplier]();
      const access = grant ? browser.permissions.contains(permissions) : requestSupplierAccess(permissions, permissionTimeoutMs);
      void Promise.all([access, batches.ready]).then(([granted]) => {
        if (batches.busy) return emptyResult("busy");
        return granted ? collect() : emptyResult("permission_denied");
      })
        .catch(() => emptyResult("navigation_error")).then(reply => {
          if (grant?.remaining.size) grant.expiresAt = Date.now() + 10_000;
          else comparison = undefined;
          lookupActive = false;
          sendResponse(reply);
        });
      return true;
    }

    if (message.type === GRANIT_LOOKUP) {
      const validation = validateGranitLookupRequest(message, sender);
      if (!validation.ok) {
        sendResponse(protocolErrorResponse(validation, version));
        return false;
      }
      const { requestId, partNumber, foreground } = validation;
      const appTab = sender.tab;
      const emptyResult = (status: GranitLookupStatus) => granitLookupReply(
        requestId, version, { status, products: [], candidateCount: 0, durationMs: 0 },
      );
      return beginLookup(
        "granit", validation,
        GRANIT_PERMISSION_TIMEOUT_MS,
        emptyResult,
        async () => granitLookupReply(requestId, version, await collectGranit(partNumber, {
          windowId: appTab?.windowId,
          openerTabId: appTab?.id,
          foreground,
        })),
      );
    }

    if (message.type === ERREZETA_LOOKUP) {
      const validation = validateErrezetaLookupRequest(message, sender);
      if (!validation.ok) {
        sendResponse(protocolErrorResponse(validation, version));
        return false;
      }
      const { requestId, partNumber } = validation;
      const emptyResult = (status: ErrezetaLookupStatus) => errezetaLookupReply(
        requestId, version, { status, products: [], candidateCount: 0, durationMs: 0 },
      );
      return beginLookup(
        "errezeta", validation,
        ERREZETA_PERMISSION_TIMEOUT_MS,
        emptyResult,
        async () => errezetaLookupReply(requestId, version, await collectErrezeta(partNumber, sender.tab?.windowId)),
      );
    }

    if (message.type === KRAMP_LOOKUP) {
      const validation = validateKrampLookupRequest(message, sender);
      if (!validation.ok) {
        sendResponse(protocolErrorResponse(validation, version));
        return false;
      }
      const { requestId, partNumber } = validation;
      const emptyResult = (status: KrampLookupStatus) => krampLookupReply(
        requestId, version, { status, products: [], candidateCount: 0, durationMs: 0 },
      );
      return beginLookup(
        "kramp", validation,
        KRAMP_PERMISSION_TIMEOUT_MS,
        emptyResult,
        async () => krampLookupReply(requestId, version, await collectKramp(partNumber, sender.tab?.windowId)),
      );
    }

    const validation = validateTecnoGardenLookupRequest(message, sender);
    if (!validation.ok) {
      sendResponse(protocolErrorResponse(validation, version));
      return false;
    }
    const { requestId, partNumber } = validation;
    const emptyResult = (status: TecnoGardenLookupStatus) => tecnoGardenLookupReply(
      requestId, version, { status, products: [], candidateCount: 0, durationMs: 0 },
    );
    return beginLookup(
      "tecnogarden", validation,
      TECNO_GARDEN_PERMISSION_TIMEOUT_MS,
      emptyResult,
      async () => tecnoGardenLookupReply(
        requestId,
        version,
        await collectTecnoGarden(partNumber, sender.tab?.windowId),
      ),
    );
  });
});
