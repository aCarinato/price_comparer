import assert from "node:assert/strict";
import test from "node:test";
import type { ChromeExternalRuntime } from "../lib/extension/client";
import { detectChromeExtension, supportsErrezetaLookup, supportsGranitLookup, supportsKrampLookup, supportsTecnoGardenLookup } from "../lib/extension/client";
import { CHROME_EXTENSION_ID, EXTENSION_PROTOCOL_VERSION } from "../lib/extension/config";

test("reports an unavailable extension without a Chrome runtime", async () => {
  const result = await detectChromeExtension({ runtime: undefined, requestId: "missing-runtime" });
  assert.equal(result.status, "unavailable");
});

test("connects through the configured extension ID and reports its version", async () => {
  const requestId = "client-request-1";
  const runtime: ChromeExternalRuntime = {
    sendMessage(extensionId, message, callback) {
      assert.equal(extensionId, CHROME_EXTENSION_ID);
      assert.deepEqual(message, {
        protocolVersion: EXTENSION_PROTOCOL_VERSION,
        type: "PING",
        requestId,
      });
      callback({
        ok: true,
        protocolVersion: EXTENSION_PROTOCOL_VERSION,
        type: "PONG",
        requestId,
        extensionVersion: "0.1.0",
      });
    },
  };

  assert.deepEqual(await detectChromeExtension({ runtime, requestId }), {
    status: "connected",
    extensionVersion: "0.1.0",
  });
});

test("reports version mismatch, Chrome errors and handshake timeouts", async () => {
  const incompatibleRuntime: ChromeExternalRuntime = {
    sendMessage(_extensionId, message, callback) {
      const request = message as { requestId: string };
      callback({
        ok: true,
        protocolVersion: EXTENSION_PROTOCOL_VERSION + 1,
        type: "PONG",
        requestId: request.requestId,
        extensionVersion: "2.0.0",
      });
    },
  };
  const incompatible = await detectChromeExtension({
    runtime: incompatibleRuntime,
    requestId: "mismatch",
  });
  assert.equal(incompatible.status, "incompatible");

  const errorRuntime: ChromeExternalRuntime = {
    lastError: { message: "Could not establish connection." },
    sendMessage(_extensionId, _message, callback) {
      callback(undefined);
    },
  };
  assert.equal(
    (await detectChromeExtension({ runtime: errorRuntime, requestId: "runtime-error" })).status,
    "unavailable",
  );

  const timeoutRuntime: ChromeExternalRuntime = {
    sendMessage() {},
  };
  assert.equal(
    (await detectChromeExtension({ runtime: timeoutRuntime, requestId: "timeout", timeoutMs: 5 })).status,
    "unavailable",
  );
});

test("gates supplier lookup features by the extension version that introduced them", () => {
  assert.equal(supportsTecnoGardenLookup("0.1.9"), false);
  assert.equal(supportsTecnoGardenLookup("0.2.0"), true);
  assert.equal(supportsGranitLookup("0.2.9"), false);
  assert.equal(supportsGranitLookup("0.3.0"), false);
  assert.equal(supportsGranitLookup("0.3.1"), true);
  assert.equal(supportsGranitLookup("0.3.3", true), false);
  assert.equal(supportsGranitLookup("0.3.4", true), true);
  assert.equal(supportsGranitLookup("1.0.0"), true);
  assert.equal(supportsErrezetaLookup("0.3.7"), false);
  assert.equal(supportsErrezetaLookup("0.4.0"), true);
  assert.equal(supportsErrezetaLookup("1.0.0"), true);
  assert.equal(supportsKrampLookup("0.4.0"), false);
  assert.equal(supportsKrampLookup("0.5.0"), true);
  assert.equal(supportsKrampLookup("1.0.0"), true);
});
