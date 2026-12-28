import assert from "node:assert/strict";
import test from "node:test";
import { isLocalSameOrigin } from "../lib/http-security";

test("accetta alias loopback sulla stessa porta e rifiuta origini esterne", () => {
  assert.equal(isLocalSameOrigin(new Request("http://localhost:3000/api/search", {
    headers: { origin: "http://127.0.0.1:3000" },
  })), true);
  assert.equal(isLocalSameOrigin(new Request("http://localhost:3000/api/search", {
    headers: { origin: "http://127.0.0.1:3001" },
  })), false);
  assert.equal(isLocalSameOrigin(new Request("http://localhost:3000/api/search", {
    headers: { origin: "https://example.com" },
  })), false);
});
