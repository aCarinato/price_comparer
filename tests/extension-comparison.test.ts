import assert from "node:assert/strict";
import test from "node:test";
import {
  accessReply, accessRequest, comparisonLookupId, sessionReply, validateAccessReply, validateAccessRequest, validateSessionReply,
} from "../lib/extension/access-protocol";
import { checkChromeSession, type ChromeExternalRuntime } from "../lib/extension/client";
import { errezetaLookupReply } from "../lib/extension/errezeta-protocol";
import { granitLookupReply } from "../lib/extension/granit-protocol";
import { krampLookupReply } from "../lib/extension/kramp-protocol";
import { tecnoGardenLookupReply } from "../lib/extension/tecnogarden-protocol";
import { COMPARISON_VERSION as version, SUPPLIER_IDS, UNIFIED_VERSION } from "../lib/providers/capabilities";
import { resultHeading } from "../lib/providers/outcomes";
import { executeSearch } from "../lib/providers/search";

const origin = "http://127.0.0.1:3000";
const app = { url: origin + "/", origin, frameId: 0 };
const query = "00698369/1";
const input = {
  method: "chrome_extension" as const, suppliers: SUPPLIER_IDS, agentModel: "gpt-6-astra" as const,
  extensionVersion: version, partNumbers: [query],
};

test("site permission and comparison messages accept only exact, bounded operations from the top-level app", () => {
  const grant = accessRequest({ type: "AUTHORIZE_COMPARISON", suppliers: SUPPLIER_IDS, partNumber: query }, "compare");
  const check = accessRequest({ type: "CHECK_SUPPLIER_PERMISSION", supplier: "granit" }, "check");
  const enable = accessRequest({ type: "ENABLE_SUPPLIER", supplier: "kramp" }, "enable");
  const probe = accessRequest({ type: "CHECK_SESSION", supplier: "granit" }, "probe");
  for (const request of [grant, check, enable, probe]) {
    assert.deepEqual(validateAccessRequest(request, app), { ok: true, request });
    for (const sender of [{ ...app, origin: undefined }, { ...app, frameId: 1 }, { ...app, url: origin + "1/" }]) {
      assert.equal(validateAccessRequest(request, sender).ok, false);
    }
    for (const extra of [{ url: origin }, { protocolVersion: 2 }, { permissions: ["tabs"] }, { extra: "a".repeat(513) }]) {
      assert.equal(validateAccessRequest({ ...request, ...extra }, app).ok, false);
    }
  }
  for (const message of [
    { ...probe, supplier: "other" }, { ...probe, partNumber: query },
    { ...check, supplier: "__proto__" }, { ...enable, supplier: "unregistered" }, { ...grant, partNumber: ".." },
    { ...grant, partNumber: "123\n456" }, { ...grant, suppliers: ["kramp", "kramp"] },
    { ...grant, suppliers: ["kramp", "invalid"] }, { ...grant, suppliers: ["granit"] },
    { ...grant, requestId: "a".repeat(49) }, { ...grant, type: "LOOKUP" },
  ]) assert.equal(validateAccessRequest(message, app).ok, false);
  const reply = accessReply("enable", version, false);
  assert.equal(validateAccessReply(reply, "enable", version), false);
  for (const extra of [{ requestId: "other" }, { extensionVersion: "0.5.0" }, { granted: "true" }, { url: origin }]) {
    assert.equal(validateAccessReply({ ...reply, ...extra }, "enable", version), undefined);
  }
});

type Request = { requestId: string; type: string; partNumber: string; foreground?: boolean };
const empty = { candidateCount: 0, products: [], durationMs: 120 };

test("one reference runs in order, never overlaps, retains offers and reports a later disconnect", async t => {
  let active = 0;
  let maxActive = 0;
  const messages: Request[] = [];
  const runtime: ChromeExternalRuntime = {
    sendMessage(_extension, message, done) {
      const request = message as Request;
      messages.push(request);
      active++;
      maxActive = Math.max(maxActive, active);
      const id = request.requestId;
      setTimeout(() => {
        active--;
        switch (request.type) {
          case "AUTHORIZE_COMPARISON": return done(accessReply(id, version, true));
          case "LOOKUP_TECNOGARDEN": return done(tecnoGardenLookupReply(id, version, {
            status: "collected", candidateCount: 1, durationMs: 100, products: [{
              productUrl: "https://www.tecnogarden.com/catalogo-articoli/prodotti/fixture/pack",
              title: "Filtro", supplierCode: query, references: query, availabilityText: "Disponibile",
              customerPriceLabel: "€ 12,50 + IVA",
            }],
          }));
          case "LOOKUP_ERREZETA": return done(errezetaLookupReply(id, version, { ...empty, status: "timeout" }));
          case "LOOKUP_KRAMP": return done(krampLookupReply(id, version, { ...empty, status: "permission_denied" }));
          default:
            runtime.lastError = { message: "private runtime message" };
            done(undefined);
        }
      }, 5);
    },
  };
  Object.assign(globalThis, { chrome: { runtime } });
  t.after(() => Reflect.deleteProperty(globalThis, "chrome"));
  const progress: number[] = [];
  const response = await executeSearch(input, (_, completed) => progress.push(completed.length));
  assert.ok("results" in response);
  assert.equal(maxActive, 1);
  assert.deepEqual(progress, [0, 1, 2, 3]);
  assert.deepEqual(messages.map(item => item.type), [
    "AUTHORIZE_COMPARISON", "LOOKUP_TECNOGARDEN", "LOOKUP_ERREZETA", "LOOKUP_KRAMP", "LOOKUP_GRANIT",
  ]);
  assert.ok(messages.every(item => item.partNumber === query));
  assert.equal(messages.at(-1)?.foreground, true);
  assert.deepEqual(messages.slice(1).map(item => item.requestId), SUPPLIER_IDS.map(id => comparisonLookupId(messages[0].requestId, id)));
  assert.deepEqual(response.results.map(item => item.diagnostics?.[0].code), [
    "search_results_confirmed", "lookup_timeout", "extension_permission_denied", "extension_unavailable",
  ]);
  assert.equal(response.results[0].offers[0].customerPrice?.minorUnits, 1250);
  assert.match(resultHeading(response.results), /parziale.*1 codice esatto/);
  assert.doesNotMatch(JSON.stringify(response), /private runtime/);
});

test("wrong version and mismatched supplier replies fail individually with no alternative method", async t => {
  const runtime: ChromeExternalRuntime = {
    sendMessage(_extension, message, done) {
      const { requestId, type } = message as Request;
      const outcome = { ...empty, status: "no_matches" as const };
      if (type === "AUTHORIZE_COMPARISON") return done(accessReply(requestId, version, true));
      if (type === "LOOKUP_TECNOGARDEN") return done(tecnoGardenLookupReply(requestId, "0.4.0", outcome));
      if (type === "LOOKUP_KRAMP") return done(granitLookupReply(requestId, version, outcome));
      done(granitLookupReply(requestId, version, { ...empty, status: "login_required" }));
    },
  };
  Object.assign(globalThis, { chrome: { runtime } });
  t.after(() => Reflect.deleteProperty(globalThis, "chrome"));
  const response = await executeSearch({ ...input, suppliers: ["tecnogarden", "kramp", "granit"] });
  assert.ok("results" in response);
  assert.ok(response.results.every(item => item.run?.method === "chrome_extension"));
  assert.deepEqual(response.results.map(item => item.diagnostics?.[0].code), [
    "extension_invalid_reply", "extension_invalid_reply", "session_expired",
  ]);
});

test("session checks are versioned and return only a correlated supplier status", async t => {
  const reply = sessionReply("check", UNIFIED_VERSION, "tecnogarden", "login_required");
  assert.equal(validateSessionReply(reply, "check", UNIFIED_VERSION, "tecnogarden"), "login_required");
  for (const extra of [{ requestId: "other" }, { extensionVersion: version }, { supplier: "granit" }, { protocolVersion: 2 },
    { url: origin }, { account: "private" }, { status: "ok" }, { type: "ACCESS_RESULT" }]) {
    assert.equal(validateSessionReply({ ...reply, ...extra }, "check", UNIFIED_VERSION, "tecnogarden"), undefined);
  }
  let calls = 0;
  const runtime: ChromeExternalRuntime = {
    sendMessage(_extension, message, done) {
      calls++;
      const { requestId } = message as { requestId: string };
      assert.deepEqual(message, accessRequest({ type: "CHECK_SESSION", supplier: "kramp" }, requestId));
      done(sessionReply(requestId, UNIFIED_VERSION, "kramp", "unknown"));
    },
  };
  Object.assign(globalThis, { chrome: { runtime } });
  t.after(() => Reflect.deleteProperty(globalThis, "chrome"));
  await assert.rejects(checkChromeSession("kramp", "0.8.1"), /Aggiorna/);
  assert.equal(await checkChromeSession("kramp", UNIFIED_VERSION), "unknown");
  assert.equal(calls, 1);
});
