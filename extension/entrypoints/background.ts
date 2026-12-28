import { browser, type Browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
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

export default defineBackground(() => {
  if (import.meta.env.MODE !== "pilot") return;
  const recentRequests = new Set<string>();
  let lookupActive = false;

  function beginLookup(
    requestId: string,
    permissions: Browser.permissions.Permissions,
    permissionTimeoutMs: number,
    busy: () => unknown,
    permissionDenied: () => unknown,
    navigationError: () => unknown,
    collect: () => Promise<unknown>,
    sendResponse: (response: unknown) => void,
  ) {
    if (lookupActive || recentRequests.has(requestId)) {
      sendResponse(busy());
      return false;
    }
    recentRequests.add(requestId);
    if (recentRequests.size > 32) {
      const oldest = recentRequests.values().next().value;
      if (oldest !== undefined) recentRequests.delete(oldest);
    }
    lookupActive = true;
    void requestSupplierAccess(permissions, permissionTimeoutMs).then(async (granted) => {
      if (!granted) return permissionDenied();
      return collect();
    }).catch(navigationError).then(reply => {
      lookupActive = false;
      sendResponse(reply);
    });
    return true;
  }

  browser.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    const version = browser.runtime.getManifest().version;
    if (!isRecord(message) ||
        (message.type !== TECNO_GARDEN_LOOKUP && message.type !== GRANIT_LOOKUP &&
          message.type !== ERREZETA_LOOKUP && message.type !== KRAMP_LOOKUP)) {
      sendResponse(respondToExternalMessage(message, sender, version));
      return false;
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
        requestId,
        granitPermissions(),
        GRANIT_PERMISSION_TIMEOUT_MS,
        () => emptyResult("busy"),
        () => emptyResult("permission_denied"),
        () => emptyResult("navigation_error"),
        async () => granitLookupReply(requestId, version, await collectGranit(partNumber, {
          windowId: appTab?.windowId,
          openerTabId: appTab?.id,
          foreground,
        })),
        sendResponse,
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
        requestId,
        errezetaPermissions(),
        ERREZETA_PERMISSION_TIMEOUT_MS,
        () => emptyResult("busy"),
        () => emptyResult("permission_denied"),
        () => emptyResult("navigation_error"),
        async () => errezetaLookupReply(requestId, version, await collectErrezeta(partNumber, sender.tab?.windowId)),
        sendResponse,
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
        requestId,
        krampPermissions(),
        KRAMP_PERMISSION_TIMEOUT_MS,
        () => emptyResult("busy"),
        () => emptyResult("permission_denied"),
        () => emptyResult("navigation_error"),
        async () => krampLookupReply(requestId, version, await collectKramp(partNumber, sender.tab?.windowId)),
        sendResponse,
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
      requestId,
      tecnoGardenPermissions(),
      TECNO_GARDEN_PERMISSION_TIMEOUT_MS,
      () => emptyResult("busy"),
      () => emptyResult("permission_denied"),
      () => emptyResult("navigation_error"),
      async () => tecnoGardenLookupReply(
        requestId,
        version,
        await collectTecnoGarden(partNumber, sender.tab?.windowId),
      ),
      sendResponse,
    );
  });
});
