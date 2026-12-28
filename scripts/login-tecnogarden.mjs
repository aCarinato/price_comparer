import { chmod, mkdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { chromium } from "playwright";

const baseUrl = "https://www.tecnogarden.com/";
const verificationUrl = "https://www.tecnogarden.com/catalogo-articoli/prodotti/filtri-aria/filtro-bs-698369";
const authDirectory = path.join(process.cwd(), ".auth");
const authStatePath = path.join(authDirectory, "tecnogarden.json");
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

  console.log("\n1. Inserisci codice cliente e password direttamente nel sito Tecno Garden.");
  console.log("2. Non digitare le credenziali in questo terminale.");
  console.log("3. Quando il sito mostra l'accesso completato, NON chiudere il browser.");
  console.log("4. Torna in questo terminale e premi Invio.");
  console.log("5. Attendi il messaggio 'Sessione verificata e salvata': il browser si chiuderà da solo.");
  await terminal.question("\nPremi Invio solo dopo avere completato il login... ");

  await page.goto(verificationUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  const bodyText = await page.locator("body").innerText();
  const loginPromptVisible = await page
    .locator('input[name="username"], input[placeholder*="codice utente" i]')
    .first()
    .isVisible()
    .catch(() => false);
  const loginLinkVisible = await page
    .getByRole("link", { name: /^Accedi$/i })
    .first()
    .isVisible()
    .catch(() => false);
  const accountControlVisible = await page
    .getByText(/^(Esci|Logout|Area riservata|Il mio account|Profilo)$/i)
    .first()
    .isVisible()
    .catch(() => false);
  const commercialEvidence = /\b(Il tuo prezzo|Prezzo cliente|Prezzo netto|Sconto|Disponibilit[aà])\b/i.test(
    bodyText,
  );
  const changedProtectedCookie = (await context.cookies()).some(
    (cookie) =>
      cookie.httpOnly &&
      cookie.domain.endsWith("tecnogarden.com") &&
      cookiesBeforeLogin.get(cookie.name) !== cookie.value,
  );
  const loggedOut = loginPromptVisible || loginLinkVisible;
  const loggedInEvidence = accountControlVisible || commercialEvidence || changedProtectedCookie;

  if (loggedOut || !loggedInEvidence) {
    throw new Error(
      loggedOut
        ? "Accesso non verificato: il comando Accedi è ancora visibile nel sito."
        : "Accesso non verificato: la pagina non mostra dati account/prezzo e non è comparsa una sessione autenticata.",
    );
  }

  await context.storageState({ path: authStatePath });
  await chmod(authStatePath, 0o600);
  console.log(`Sessione verificata e salvata localmente in ${authStatePath}`);
  console.log("Il file è escluso da Git e non viene esposto dall'applicazione.");
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\nLogin non salvato: ${message}`);
  if (/executable doesn't exist|browser.*not found/i.test(message)) {
    console.error("Installa prima Chromium con: npm run playwright:install");
  }
  process.exitCode = 1;
} finally {
  terminal.close();
  await browser?.close().catch(() => undefined);
}
