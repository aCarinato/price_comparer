import assert from "node:assert/strict";
import test from "node:test";
import { EXTENSION_PROTOCOL_VERSION } from "../lib/extension/config";
import {
  createPingRequest,
  respondToExternalMessage,
  validateExternalPingRequest,
  validatePingResponse,
} from "../lib/extension/protocol";

const REQUEST_ID = "phase1-request-1";
const VALID_REQUEST = createPingRequest(REQUEST_ID);

test("accepts only the two exact local app origins", () => {
  for (const url of [
    "http://localhost:3000/",
    "http://localhost:3000/search?code=698369",
    "http://127.0.0.1:3000/",
  ]) {
    const validation = validateExternalPingRequest(VALID_REQUEST, { url });
    assert.equal(validation.ok, true, url);
  }

  for (const url of [
    "http://localhost:3001/",
    "https://localhost:3000/",
    "http://sub.localhost:3000/",
    "http://127.0.0.2:3000/",
    "not a URL",
  ]) {
    const validation = validateExternalPingRequest(VALID_REQUEST, { url });
    assert.deepEqual(validation.ok ? undefined : validation.code, "INVALID_ORIGIN", url);
  }
});

test("rejects a sender origin that disagrees with the sender URL", () => {
  const validation = validateExternalPingRequest(VALID_REQUEST, {
    url: "http://localhost:3000/",
    origin: "http://127.0.0.1:3000",
  });
  assert.equal(validation.ok, false);
  if (!validation.ok) assert.equal(validation.code, "INVALID_ORIGIN");
});

test("rejects malformed, unknown, oversized and incompatible messages", () => {
  const sender = { url: "http://localhost:3000/" };
  const cases: Array<[unknown, string]> = [
    [null, "MALFORMED_MESSAGE"],
    [{ ...VALID_REQUEST, extra: true }, "MALFORMED_MESSAGE"],
    [{ ...VALID_REQUEST, requestId: "spaces are invalid" }, "MALFORMED_MESSAGE"],
    [{ ...VALID_REQUEST, type: "START_SEARCH" }, "UNKNOWN_OPERATION"],
    [{ ...VALID_REQUEST, protocolVersion: EXTENSION_PROTOCOL_VERSION + 1 }, "INCOMPATIBLE_PROTOCOL"],
    [{ ...VALID_REQUEST, padding: "x".repeat(600) }, "MESSAGE_TOO_LARGE"],
  ];

  for (const [message, code] of cases) {
    const validation = validateExternalPingRequest(message, sender);
    assert.equal(validation.ok, false);
    if (!validation.ok) assert.equal(validation.code, code);
  }
});

test("responds with the actual extension version and matching request ID", () => {
  const response = respondToExternalMessage(
    VALID_REQUEST,
    { url: "http://127.0.0.1:3000/" },
    "0.1.0",
  );
  assert.deepEqual(response, {
    ok: true,
    protocolVersion: EXTENSION_PROTOCOL_VERSION,
    type: "PONG",
    requestId: REQUEST_ID,
    extensionVersion: "0.1.0",
  });
  assert.deepEqual(validatePingResponse(response, REQUEST_ID), {
    ok: true,
    extensionVersion: "0.1.0",
  });
});

test("detects incompatible and replayed responses", () => {
  const incompatible = {
    ok: true,
    protocolVersion: EXTENSION_PROTOCOL_VERSION + 1,
    type: "PONG",
    requestId: REQUEST_ID,
    extensionVersion: "2.0.0",
  };
  const incompatibleResult = validatePingResponse(incompatible, REQUEST_ID);
  assert.equal(incompatibleResult.ok, false);
  if (!incompatibleResult.ok) assert.equal(incompatibleResult.reason, "incompatible");

  const replayedResult = validatePingResponse(
    { ...incompatible, protocolVersion: EXTENSION_PROTOCOL_VERSION },
    "other-request",
  );
  assert.equal(replayedResult.ok, false);
  if (!replayedResult.ok) assert.equal(replayedResult.reason, "invalid");
});
