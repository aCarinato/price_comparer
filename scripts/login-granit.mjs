import { chmod, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { chromium } from "playwright";

const baseUrl = "https://www.granit-parts.it/";
const profileDirectory = path.join(process.cwd(), ".playwright-profile", "granit");
const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
let context;

async function restrictProfilePermissions(directory) {
  await chmod(directory, 0o700).catch(() => undefined);
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await restrictProfilePermissions(entryPath);
    } else if (entry.isFile()) {
      await chmod(entryPath, 0o600).catch(() => undefined);
    }
  }
}

try {
  await mkdir(profileDirectory, { recursive: true, mode: 0o700 });
  await chmod(profileDirectory, 0o700);
  context = await chromium.launchPersistentContext(profileDirectory, {
    headless: false,
    locale: "it-IT",
  });
  const page = context.pages()[0] ?? await context.newPage();
  const cookiesBefore = new Map((await context.cookies()).map((cookie) => [cookie.name, cookie.value]));
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });

  console.log("\n1. Completa manualmente l'eventuale verifica di sicurezza Granit.");
  console.log("2. Accedi al sito inserendo le credenziali esclusivamente nel browser.");
  console.log("3. Non digitare credenziali, OTP o altri dati in questo terminale.");
  console.log("4. Apri, se possibile, una pagina che mostri prezzi o disponibilità cliente.");
  console.log("5. Non aggiungere prodotti al carrello e non modificare l'account.");
  console.log("6. Torna qui e premi Invio senza chiudere il browser.");
  await terminal.question("\nPremi Invio solo dopo avere completato verifica e login... ");

  await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => undefined);
  const title = await page.title();
  const bodyText = await page.locator("body").innerText().catch(() => "");
  const securityChallenge =
    /ci siamo quasi|verifica di sicurezza|cf-turnstile|protezione dai bot/i.test(`${title}\n${bodyText}`) ||
    (await page.locator('input[name="cf-turnstile-response"]').count()) > 0;
  const passwordVisible = await page.locator('input[type="password"]:visible').count() > 0;
  const loginControlVisible = await page
    .getByRole("link", { name: /^(Accedi|Login|Entra)$/i })
    .or(page.getByRole("button", { name: /^(Accedi|Login|Entra)$/i }))
    .first()
    .isVisible()
    .catch(() => false);
  const accountEvidence = /\b(Esci|Logout|Il mio account|Profilo|Area cliente|Benvenuto)\b/i.test(bodyText);
  const commercialEvidence = /\b(Prezzo cliente|Il tuo prezzo|Prezzo netto|Disponibilit[aà]|Aggiungi al carrello)\b/i.test(
    bodyText,
  );
  const changedProtectedCookie = (await context.cookies()).some(
    (cookie) =>
      cookie.httpOnly &&
      cookie.domain.endsWith("granit-parts.it") &&
      !cookie.name.toLowerCase().startsWith("cf_") &&
      cookiesBefore.get(cookie.name) !== cookie.value,
  );

  if (securityChallenge) {
    throw new Error(
      "La verifica di sicurezza è ancora visibile. Completala manualmente nel browser; non verrà aggirata.",
    );
  }
  if (passwordVisible || loginControlVisible) {
    throw new Error("Accesso non verificato: il sito mostra ancora il modulo o il comando di login.");
  }
  if (!accountEvidence && !commercialEvidence && !changedProtectedCookie) {
    throw new Error(
      "Accesso non verificato: non è stato trovato un indicatore affidabile di sessione cliente.",
    );
  }

  await restrictProfilePermissions(profileDirectory);
  console.log(`Profilo Granit verificato e conservato localmente in ${profileDirectory}`);
  console.log("Il profilo è escluso da Git e non viene esposto dall'applicazione.");
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\nLogin Granit non verificato: ${message}`);
  console.error(`Il profilo dedicato resta in ${profileDirectory} per il prossimo tentativo.`);
  if (/executable doesn't exist|browser.*not found/i.test(message)) {
    console.error("Installa prima Chromium con: npm run playwright:install");
  }
  process.exitCode = 1;
} finally {
  terminal.close();
  await context?.close().catch(() => undefined);
  await restrictProfilePermissions(profileDirectory).catch(() => undefined);
}
