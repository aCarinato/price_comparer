import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { isRecord, protocolErrorResponse, respondToExternalMessage } from "../../lib/extension/protocol";
import {
  TECNO_GARDEN_LOOKUP,
  TECNO_GARDEN_PERMISSION_TIMEOUT_MS,
  tecnoGardenLookupReply,
  validateTecnoGardenLookupRequest,
  type TecnoGardenLookupStatus,
} from "../../lib/extension/tecnogarden-protocol";
import { collectTecnoGarden, tecnoGardenPermissions } from "../suppliers/tecnogarden";

async function requestTecnoGardenAccess(): Promise<boolean> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    // The external message is dispatched directly from the app button click.
    // Request Chrome's optional permissions before awaiting any other operation.
    const request = browser.permissions.request(tecnoGardenPermissions());
    return await Promise.race([
      request,
      new Promise<false>(resolve => { timeout = setTimeout(() => resolve(false), TECNO_GARDEN_PERMISSION_TIMEOUT_MS); }),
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
  browser.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    const version = browser.runtime.getManifest().version;
    if (!isRecord(message) || message.type !== TECNO_GARDEN_LOOKUP) {
      sendResponse(respondToExternalMessage(message, sender, version));
      return false;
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
    if (lookupActive || recentRequests.has(requestId)) {
      sendResponse(emptyResult("busy"));
      return false;
    }
    recentRequests.add(requestId);
    if (recentRequests.size > 32) {
      const oldest = recentRequests.values().next().value;
      if (oldest !== undefined) recentRequests.delete(oldest);
    }
    lookupActive = true;
    void requestTecnoGardenAccess().then(async (granted) => {
      if (!granted) return emptyResult("permission_denied");
      const result = await collectTecnoGarden(partNumber, sender.tab?.windowId);
      return tecnoGardenLookupReply(requestId, version, result);
    }).catch(() => emptyResult("navigation_error"))
      .then(reply => {
        lookupActive = false;
        sendResponse(reply);
      });
    return true;
  });
});
