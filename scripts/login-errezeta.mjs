import { chmod, mkdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { chromium } from "playwright";

const baseUrl = "https://errezetagarden.com/login";
const verificationUrl =
  "https://errezetagarden.com/filtri-aria/11064-bs698369-filtro-aria-x-4-45-hp-serie-10g-004216-6pz.html";
const authDirectory = path.join(process.cwd(), ".auth");
const authStatePath = path.join(authDirectory, "errezeta.json");
const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
let browser;

try {
  await mkdir(authDirectory, { recursive: true, mode: 0o700 });
  await chmod(authDirectory, 0o700);
  browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ locale: "it-IT" });
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  const cookiesBeforeLogin = new Map(
    (await context.cookies()).map((cookie) => [cookie.name, cookie.value]),
  );

  console.log("\n1. Inserisci e-mail e password esclusivamente nel sito Errezeta.");
  console.log("2. Non digitare credenziali, OTP o altri dati in questo terminale.");
  console.log("3. Completa manualmente eventuali verifiche richieste dal sito.");
  console.log("4. Quando il sito mostra l'accesso completato, NON chiudere il browser.");
  console.log("5. Torna qui e premi Invio; il browser si chiuderà dopo la verifica.");
  await terminal.question("\nPremi Invio solo dopo avere completato il login... ");

  await page.goto(verificationUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForTimeout(1_000);
  const bodyText = await page.locator("body").innerText().catch(() => "");
  const passwordVisible = await page.locator('input[type="password"]:visible').count() > 0;
  const loginControlVisible = await page
    .getByRole("link", { name: /^Accedi$/i })
    .or(page.getByRole("button", { name: /^Accedi$/i }))
    .first()
    .isVisible()
    .catch(() => false);
  const accountEvidence = /\b(Esci|Logout|Il mio account|Profilo|Area personale|Benvenuto)\b/i.test(bodyText);
  const commercialEvidence = /(?:€|EUR)\s*\d|\b(Prezzo|Disponibilit[aà]|Aggiungi al carrello)\b/i.test(
    bodyText,
  );
  const changedProtectedCookie = (await context.cookies()).some(
    (cookie) =>
      cookie.httpOnly &&
      cookie.domain.endsWith("errezetagarden.com") &&
      cookiesBeforeLogin.get(cookie.name) !== cookie.value,
  );

  if (passwordVisible || loginControlVisible) {
    throw new Error("Accesso non verificato: il sito mostra ancora il modulo o il comando Accedi.");
  }
  if (!accountEvidence && !commercialEvidence && !changedProtectedCookie) {
    throw new Error(
      "Accesso non verificato: la pagina prodotto non mostra dati cliente né una nuova sessione autenticata.",
    );
  }

  await context.storageState({ path: authStatePath });
  await chmod(authStatePath, 0o600);
  console.log(`Sessione Errezeta verificata e salvata localmente in ${authStatePath}`);
  console.log("Il file è escluso da Git e non viene esposto dall'applicazione.");
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\nLogin Errezeta non salvato: ${message}`);
  if (/executable doesn't exist|browser.*not found/i.test(message)) {
    console.error("Installa prima Chromium con: npm run playwright:install");
  }
  process.exitCode = 1;
} finally {
  terminal.close();
  await browser?.close().catch(() => undefined);
}
