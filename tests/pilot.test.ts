import assert from "node:assert/strict";
import test from "node:test";
import { pilotOrigin } from "../extension/scripts/origins.mjs";
import { validateAppMode } from "../lib/app-mode";
import { localOnly } from "../app/api/local-only";
import { batchTasks, type ChromeBatchView } from "../lib/extension/batch-protocol";
import { diagnosticReport, type DiagnosticInput } from "../lib/extension/diagnostics";
import { createPingRequest, validateExternalPingRequest } from "../lib/extension/protocol";
import { granitSearchResponse } from "../lib/extension/granit-result";

test("hosted mode is explicit and fails closed on Vercel even when public settings are missing", () => {
  const local = { NODE_ENV: "production" } as const;
  assert.doesNotThrow(() => validateAppMode(local));
  for (const [key, value] of Object.entries({ VERCEL: "1", VERCEL_ENV: "preview", VERCEL_URL: "site.example", VERCEL_REGION: "ams1" })) {
    const env = { ...local, [key]: value };
    assert.throws(() => validateAppMode(env), /NEXT_PUBLIC_APP_MODE/);
    assert.throws(() => validateAppMode({ ...env, NEXT_PUBLIC_APP_MODE: "local" }));
    assert.doesNotThrow(() => validateAppMode({ ...env, NEXT_PUBLIC_APP_MODE: "pilot" }));
  }
});

test("a hosted runtime never loads a local handler, even with a loopback request", async t => {
  const original = process.env.VERCEL;
  t.after(() => { if (original === undefined) delete process.env.VERCEL; else process.env.VERCEL = original; });
  process.env.VERCEL = "1";
  const request = new Request("http://localhost:3000/api/search?mode=local");
  const handler = localOnly(async () => { throw new Error("local module loaded"); }, "POST");
  assert.equal((await handler(request)).status, 404);
});

test("one canonical hosted origin, no wildcards, credentials, URL normalization surprises or ports", () => {
  const origin = "https://viasanti-1.vercel.app";
  assert.equal(pilotOrigin(origin), origin);
  assert.equal(pilotOrigin(origin + "/"), origin);
  for (const value of [
    undefined, "", "http://example.org", "https://*.vercel.app", "https://localhost", "https://127.0.0.1",
    "https://[::1]", "https://host.localhost", "https://bad-.app", "https://-bad.it", "https://two..dots.it",
    "https://a_b.it", "https://@example.org", "https://user:pass@example.org", "https://ex%61mple.org",
    "https://exаmple.org", "https://xn--pypal-4ve.example", "https://example.org.", "https://example.org:443",
    ...["/path", "/../", "/.", "//", "/?", "#", "?x", "#x", ":444", ":3000/", ":","\n", " ", ",https://other.example"].map(s => origin + s),
  ]) assert.throws(() => pilotOrigin(value), /PILOT_APP_ORIGIN/);
  for (const url of ["https://viasanti-1.vercel.app/", "http://user:pass@localhost:3000/", "blob:http://localhost:3000/id"]) {
    assert.equal(validateExternalPingRequest(createPingRequest("origin-test"), { url }).ok, false);
  }
});

const input: DiagnosticInput = {
  connection: { status: "connected", extensionVersion: "0.9.0" },
  codeCount: 0, suppliers: [], separate: false, permissions: {}, sessions: {},
  problem: false, disconnected: false, recovered: false,
};

test("diagnostics count each task once and exclude search, session, offer and browser details", () => {
  const selection = {
    suppliers: ["granit" as const, "kramp" as const], executionMode: "separate" as const,
    partNumbers: ["698369", "private-code", "secret-reference"],
  };
  const id = "private-session-id";
  const batch: ChromeBatchView = { ...selection, batchId: id, startedAt: 1000, tasks: batchTasks(id, selection) };
  const now = new Date().toISOString();
  const result = granitSearchResponse("698369", {
    status: "collected", candidateCount: 1, durationMs: 2000,
    products: [{ title: "Private product", supplierCode: "secret-article", references: "698369", listPriceLabel: "18,12 €" }],
  }, now, now).results[0];
  result.message = "account-here cookie=private https://private.example/user";
  const states = ["completed", "completed", "failed", "cancelled", "interrupted", "intervention"] as const;
  batch.tasks.forEach((task, i) => Object.assign(task, {
    state: states[i], finishedAt: 49000, reply: { password: "private-token", tabId: 45678, path: "/Users/secret" },
  }));
  batch.tasks[0].result = result;
  const report = diagnosticReport({ ...input, recovered: true, batch }, "Macintosh secret-name Chrome/141.0.9876.123", 99999);
  assert.ok(report.includes("App 0.10.0 · Estensione 0.9.0 · Protocollo app 1"));
  assert.match(report, /Chrome 141 · macOS/);
  assert.match(report, /Finestra separata/);
  assert.match(report, /Codici 3 · Fornitori 2 · Ricerche 6/);
  assert.match(report, /complete 1, parziali 1, errori 1, interrotte 1, annullate 1, verifica 1/);
  assert.match(report, /Granit · parziali 1, errori 1, interrotte 1/);
  assert.match(report, /Durata 48 s/);
  assert.match(report, /Recupero osservato sì · Intervento richiesto sì/);
  assert.match(report, /GRANIT_PREZZO_MANCANTE/);
  assert.doesNotMatch(report, /secret|private|45678|9876|698369|18,12|account|cookie|https|Users/i);
});

test("diagnostics before a search disclose only predefined connection and supplier categories", () => {
  const report = diagnosticReport({ ...input, codeCount: 2, suppliers: ["kramp"], permissions: { kramp: false },
    connection: { status: "unavailable", message: "private exception" } }, "private browser");
  assert.match(report, /Ricerche 0/);
  assert.match(report, /CONNESSIONE, KRAMP_PERMESSO/);
  assert.doesNotMatch(report, /private|Durata/);
});
