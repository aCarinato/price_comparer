import { chmod, mkdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const loginUrl =
  "https://login.kramp.com/?redirectTo=https%3A%2F%2Fwww.kramp.com%2Fshop-it%2Fit&country=it&lang=it";
const shopUrl = "https://www.kramp.com/shop-it/it";
const query = "698369";
const authDirectory = path.join(process.cwd(), ".auth");
const authStatePath = path.join(authDirectory, "kramp.json");
const loginTimeoutMs = 10 * 60_000;
let browser;

async function isAuthenticated(page) {
  if (page.isClosed() || new URL(page.url()).hostname !== "www.kramp.com") return false;
  return page
    .locator("#__NEXT_DATA__")
    .evaluate((element) => {
      try {
        const data = JSON.parse(element.textContent || "{}");
        return data?.props?.pageProps?.isLoggedIn === true;
      } catch {
        return false;
      }
    })
    .catch(() => false);
}

async function waitForAuthentication(page) {
  const deadline = Date.now() + loginTimeoutMs;
  while (Date.now() < deadline) {
    if (page.isClosed()) throw new Error("La finestra Kramp è stata chiusa prima del login.");
    if (await isAuthenticated(page)) return;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error("Tempo scaduto: il login Kramp non è stato rilevato entro dieci minuti.");
}

try {
  await mkdir(authDirectory, { recursive: true, mode: 0o700 });
  await chmod(authDirectory, 0o700);
  browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({
    locale: "it-IT",
    timezoneId: "Europe/Rome",
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  await page.goto(loginUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });

  console.log("Inserisci le credenziali esclusivamente nella finestra Kramp.");
  console.log("Completa manualmente eventuali OTP o CAPTCHA; il test non tenta di aggirarli.");
  console.log("Il login verrà rilevato automaticamente, senza premere Invio nel terminale.");
  await waitForAuthentication(page);

  await context.storageState({ path: authStatePath });
  await chmod(authStatePath, 0o600);

  if (!page.url().startsWith(shopUrl)) {
    await page.goto(shopUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  }
  if (!(await isAuthenticated(page))) {
    throw new Error("La sessione Kramp non risulta autenticata nello storefront italiano.");
  }

  const challengeText = /verify you are human|verifica.*uman|captcha|security check|just a moment|checking your browser|access denied/i;
  const bodyBeforeSearch = await page.locator("body").innerText().catch(() => "");
  if (challengeText.test(bodyBeforeSearch)) {
    throw new Error("Kramp ha mostrato una verifica di sicurezza esplicita dopo il login.");
  }

  const searchTrigger = page.getByTestId("header-search-container-desktop");
  await searchTrigger.click({ timeout: 15_000 });
  const searchInput = page.getByTestId("header-search-input-desktop");
  await searchInput.fill(query);
  await Promise.all([
    page.waitForURL((url) => url.pathname.endsWith(`/search/${query}`), {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    }),
    searchInput.press("Enter"),
  ]);
  await page
    .getByText(new RegExp(`risultati di ricerca per ${query}`, "i"))
    .first()
    .waitFor({ state: "visible", timeout: 20_000 });

  const bodyAfterSearch = await page.locator("body").innerText().catch(() => "");
  if (challengeText.test(bodyAfterSearch)) {
    throw new Error("Kramp ha mostrato una verifica di sicurezza durante la ricerca autenticata.");
  }
  const productUrls = await page
    .locator(`a[href*="/shop-it/it/p/"]`)
    .evaluateAll((anchors) => [...new Set(anchors.map((anchor) => anchor.href))]);

  console.log(`Login Kramp verificato. Ricerca ${query} completata con ${productUrls.length} link prodotto unici.`);
  console.log(`Sessione salvata localmente in ${authStatePath}.`);
  console.log("La pagina dei risultati resta aperta: ispezionala e chiudi la finestra quando hai finito.");

  await new Promise((resolve) => {
    page.once("close", resolve);
    browser.once("disconnected", resolve);
  });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Test Kramp non completato: ${message}`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
}
