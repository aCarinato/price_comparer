import assert from "node:assert/strict";
import test from "node:test";
import { POST as search } from "../app/api/search/route";
import { POST as batch } from "../app/api/batch-search/route";
import { LOCAL_SUPPLIERS, SUPPLIER_IDS, supplierAvailability, supportsMethod } from "../lib/providers/capabilities";
import { groupOffers, resultHeading } from "../lib/providers/outcomes";
import { executeSearch } from "../lib/providers/search";
import { getSupplierAdapter } from "../lib/suppliers";
import { makeLookupDiagnostics } from "../lib/suppliers/lookup-diagnostics";
import { parseKrampProduct } from "../lib/suppliers/kramp-parser";
import type { SupplierLookupResult, SupplierResultStatus } from "../lib/suppliers/types";

const query = "00698369";
const retrievedAt = "2026-12-28T15:00:00Z";
const product = parseKrampProduct({
  query, retrievedAt, url: "https://www.kramp.com/shop-it/it/p/fixture",
  supplierArticleCode: query, description: "Filtro", grossPriceLabel: "18,00 €",
  customerPriceLabel: "12,50 €", availabilityText: "Disponibile",
})!;

function outcome(status: SupplierResultStatus): SupplierLookupResult {
  return {
    supplier: "kramp", supplierName: "Kramp", query, status, retrievedAt,
    offers: status === "success" ? [product] : [], diagnostics: makeLookupDiagnostics(status, []),
  };
}

test("capabilities match installed adapters, batch support and foreground Granit versions", () => {
  assert.deepEqual(LOCAL_SUPPLIERS, ["tecnogarden", "errezeta", "kramp"]);
  assert.deepEqual(SUPPLIER_IDS.filter(id => supportsMethod(id, "agent")), ["tecnogarden", "errezeta"]);
  assert.ok(SUPPLIER_IDS.every(id => supportsMethod(id, "chrome_extension")));
  for (const id of SUPPLIER_IDS) {
    assert.equal(supportsMethod(id, "chrome_extension", true), id !== "granit");
    assert.ok(supportsMethod(id, "chrome_extension", true, true));
    assert.equal(supportsMethod(id, "agent", true), false);
    assert.equal(supportsMethod(id, "deterministic", true), id !== "granit");
  }
  assert.match(supplierAvailability("granit", "chrome_extension", "0.3.3")!, /0\.3\.4/);
  assert.equal(supplierAvailability("granit", "chrome_extension", "0.3.4"), undefined);
  assert.ok(supplierAvailability("kramp", "chrome_extension", "0.4.9"));
  assert.ok(supplierAvailability("tecnogarden", "chrome_extension", "invalid"));
  assert.throws(() => getSupplierAdapter("kramp", { method: "agent" }));
});

test("unsupported combinations and unavailable Chrome never reach a local search endpoint", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unwanted request"); });
  const input = {
    suppliers: SUPPLIER_IDS, partNumbers: [query], method: "chrome_extension" as const, agentModel: "gpt-6-astra" as const,
  };
  await assert.rejects(executeSearch(input), /Collega/);
  await assert.rejects(executeSearch({ ...input, extensionVersion: "0.5.0" }), /0\.6\.0/);
  await assert.rejects(executeSearch({ ...input, method: "agent", suppliers: ["kramp"] }), /Fornitori/);
  await assert.rejects(executeSearch({ ...input, method: "deterministic", suppliers: ["granit"] }), /Fornitori/);
  await assert.rejects(executeSearch({ ...input, method: "agent", partNumbers: [query, "1"] }), /Playwright/);
  await assert.rejects(executeSearch({ ...input, extensionVersion: "0.8.4", partNumbers: [query, "1"] }), /Finestra separata/);
  await assert.rejects(executeSearch({ ...input, extensionVersion: "0.8.3", separateWindow: true, partNumbers: [query, "1"] }), /0\.8\.4/);
  assert.equal(request.mock.callCount(), 0);
});

test("headings require a fully confirmed empty comparison, independent of supplier order", () => {
  const empty = outcome("no_matches");
  const success = outcome("success");
  const denied = outcome("configuration_error");
  denied.diagnostics = [{ code: "extension_permission_denied" }];
  assert.equal(resultHeading([empty, empty]), "Nessun risultato");
  assert.equal(resultHeading([success, empty]), "1 codice esatto");
  assert.equal(resultHeading([success, success]), "2 codici esatti");
  assert.equal(resultHeading([outcome("extraction_error")]), "Esito non verificato");
  assert.equal(resultHeading([denied]), "Permesso Chrome richiesto");
  assert.equal(resultHeading([outcome("login_required")]), "Accesso richiesto");
  assert.match(resultHeading([denied, outcome("login_required")]), /Accesso o permesso/);
  assert.match(resultHeading([outcome("navigation_error"), outcome("timeout")]), /interrotta/);
  assert.match(resultHeading([{ ...success, status: "partial" }]), /parziale/);
  assert.match(resultHeading([{ ...success, offers: [{ ...product, customerPrice: undefined, incompleteFields: ["customerPrice"] }] }]), /parziale/);
  assert.match(resultHeading([{ ...empty, diagnostics: undefined }]), /incompleta/);
  assert.match(resultHeading([{ ...empty, diagnostics: [{ code: "product_filter_no_relevant_offers" }] }]), /incompleta/);
  assert.doesNotMatch(resultHeading([]), /Nessun risultato|0 offerte/);
  for (const status of ["login_required", "access_blocked", "access_unverified", "partial", "configuration_error",
    "timeout", "extraction_error", "agent_error", "navigation_error"] as const) {
    const failure = outcome(status);
    assert.match(resultHeading([failure, empty]), /incompleta/);
    assert.match(resultHeading([failure, success]), /parziale.*1 codice esatto/);
    assert.equal(resultHeading([failure, success]), resultHeading([success, failure]));
  }
});

test("a successful search can be suggestions only, even when a supplier substitutes an apparently exact code", () => {
  const suggestion = { ...product, matchKind: "uncertain" as const };
  const declared = { ...product, supplierArticleCode: "ABC", manufacturerReferences: [query], matchKind: "supplier_declared_compatibility" as const };
  const only = { ...outcome("success"), offers: [suggestion] };
  assert.equal(resultHeading([only]), "1 suggerimento");
  assert.equal(resultHeading([only, outcome("no_matches"), outcome("extraction_error")]), "Risultato parziale · 1 suggerimento");
  const mixed = { ...only, offers: [suggestion, declared, product] };
  assert.deepEqual(groupOffers([mixed]), {
    exact_reference: [product], supplier_declared_compatibility: [declared], uncertain: [suggestion],
  });
  assert.equal(resultHeading([mixed, only]), "1 codice esatto · 1 compatibilità dichiarata · 2 suggerimenti");
});

function post(data: object) {
  return new Request("http://127.0.0.1:3000/api/search", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
  });
}

test("local routes reject unsupported methods before looking up suppliers", async () => {
  for (const [method, supplier] of [["deterministic", "granit"], ["agent", "kramp"], ["chrome_extension", "kramp"]]) {
    assert.equal((await search(post({ method, suppliers: [supplier], partNumber: query }))).status, 400);
  }
  for (const method of ["chrome_extension", "agent"]) {
    assert.equal((await batch(post({ method, suppliers: ["tecnogarden"], partNumbers: [query, "123"] }))).status, 400);
  }
});

test("simultaneous POSTs share one lock and rejected adapters leave completed offers intact", async t => {
  const failed = t.mock.method(getSupplierAdapter("tecnogarden"), "lookup", async () => { throw new Error("private message"); });
  const completed = t.mock.method(getSupplierAdapter("kramp"), "lookup", async () => outcome("success"));
  const body = { method: "deterministic", partNumber: query, suppliers: ["tecnogarden", "kramp"] };
  const responses = await Promise.all([search(post(body)), search(post(body))]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  assert.equal(failed.mock.callCount(), 1);
  assert.equal(completed.mock.callCount(), 1);
  const data = await responses.find(response => response.ok)!.json();
  assert.equal(data.results[0].diagnostics[0].code, "unexpected_lookup_error");
  assert.doesNotMatch(JSON.stringify(data), /private message/);
  assert.equal(data.results[1].offers[0].supplierArticleCode, query);
  assert.match(resultHeading(data.results), /parziale.*1 codice esatto/);
});

test("partial local responses cannot present a missing or misrouted supplier as a confirmed empty result", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({
    query, startedAt: retrievedAt, completedAt: retrievedAt,
    results: [{ ...outcome("no_matches"), run: { method: "deterministic", durationMs: 120 } }],
  }));
  const response = await executeSearch({
    method: "deterministic", suppliers: ["kramp", "errezeta"], partNumbers: [query], agentModel: "gpt-6-astra",
  });
  assert.ok("results" in response);
  assert.equal(response.results[1].diagnostics?.[0].code, "unexpected_lookup_error");
  assert.equal(resultHeading(response.results), "Ricerca incompleta");
  assert.equal(request.mock.callCount(), 1);
});
