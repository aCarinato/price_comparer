import assert from "node:assert/strict";
import test from "node:test";
import { isAllowedTecnoGardenUrl, normalizeComputerKey } from "../lib/suppliers/agent-browser-policy";

test("consente soltanto pagine Tecno Garden non sensibili", () => {
  assert.equal(isAllowedTecnoGardenUrl("https://www.tecnogarden.com/"), true);
  assert.equal(
    isAllowedTecnoGardenUrl("https://www.tecnogarden.com/catalogo-articoli/prodotti/cinghie/test"),
    true,
  );
  assert.equal(isAllowedTecnoGardenUrl("https://www.tecnogarden.com/carrello"), false);
  assert.equal(isAllowedTecnoGardenUrl("https://www.tecnogarden.com/account/ordini"), false);
  assert.equal(isAllowedTecnoGardenUrl("https://tecnogarden.example/search"), false);
  assert.equal(isAllowedTecnoGardenUrl("javascript:alert(1)"), false);
});

test("normalizza i tasti del computer tool per Playwright", () => {
  assert.equal(normalizeComputerKey("CTRL"), "Control");
  assert.equal(normalizeComputerKey("ENTER"), "Enter");
  assert.equal(normalizeComputerKey("a"), "a");
});
