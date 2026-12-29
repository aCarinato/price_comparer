import { access, chmod, mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import {
  ERREZETA_AUTH_STATE_PATH,
  errezetaPageShowsLogin,
} from "./errezeta";
import {
  TECNO_GARDEN_AUTH_STATE_PATH,
  TECNO_GARDEN_BASE_URL,
  tecnoGardenPageShowsLogin,
} from "./tecnogarden";
import {
  KRAMP_AUTH_STATE_PATH,
  KRAMP_LOGIN_URL,
  KRAMP_VERIFICATION_URL,
  krampPageIsAuthenticated,
} from "./kramp";
import type { SupplierId } from "./types";
import { LOCAL_SUPPLIERS as SUPPLIERS } from "../providers/capabilities";

export type SupplierLoginStatus =
  | "idle"
  | "opening_browser"
  | "waiting_for_login"
  | "verifying"
  | "success"
  | "error";

export type SupplierSessionValidity = "unknown" | "checking" | "valid" | "expired";

export interface SupplierLoginPublicState {
  supplier: SupplierId;
  status: SupplierLoginStatus;
  configured: boolean;
  validity: SupplierSessionValidity;
  message: string;
  startedAt?: string;
  completedAt?: string;
  lastVerifiedAt?: string;
  lastVerificationSource?: "check" | "search";
}

type SupplierLoginState = Omit<SupplierLoginPublicState, "configured">;

interface LoginManagerState {
  activeSupplier?: SupplierId;
  activeBrowser?: Browser;
  validatingSuppliers: Set<SupplierId>;
  suppliers: Record<SupplierId, SupplierLoginState>;
}

const LOGIN_TIMEOUT_MS = 10 * 60_000;
const POLL_INTERVAL_MS = 1_000;
const SESSION_STATUS_FRESHNESS_MS = 10 * 60_000;
const TECNO_VERIFICATION_URL =
  "https://www.tecnogarden.com/catalogo-articoli/prodotti/filtri-aria/filtro-bs-698369";
const ERREZETA_LOGIN_URL = "https://errezetagarden.com/login";
const ERREZETA_VERIFICATION_URL =
  "https://errezetagarden.com/filtri-aria/11064-bs698369-filtro-aria-x-4-45-hp-serie-10g-004216-6pz.html";

const globalState = globalThis as typeof globalThis & {
  __supplierLoginManager?: LoginManagerState;
  __priceComparerSearchActive?: boolean;
};

function initialSupplierState(supplier: SupplierId): SupplierLoginState {
  return {
    supplier,
    status: "idle",
    validity: "unknown",
    message: "Nessuna procedura di accesso in corso.",
  };
}

function manager(): LoginManagerState {
  globalState.__supplierLoginManager ??= {
    validatingSuppliers: new Set<SupplierId>(),
    suppliers: {
      tecnogarden: initialSupplierState("tecnogarden"),
      errezeta: initialSupplierState("errezeta"),
      kramp: initialSupplierState("kramp"),
    },
  };
  globalState.__supplierLoginManager.validatingSuppliers ??= new Set<SupplierId>();
  for (const supplier of SUPPLIERS) {
    globalState.__supplierLoginManager.suppliers[supplier] ??= initialSupplierState(supplier);
    globalState.__supplierLoginManager.suppliers[supplier].validity ??= "unknown";
  }
  return globalState.__supplierLoginManager;
}

function authStatePath(supplier: SupplierId): string {
  if (supplier === "tecnogarden") return TECNO_GARDEN_AUTH_STATE_PATH;
  if (supplier === "errezeta") return ERREZETA_AUTH_STATE_PATH;
  return KRAMP_AUTH_STATE_PATH;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function updateState(
  supplier: SupplierId,
  update: Partial<Omit<SupplierLoginState, "supplier">>,
): void {
  const state = manager();
  state.suppliers[supplier] = { ...state.suppliers[supplier], ...update };
}

async function changedProtectedCookie(
  context: BrowserContext,
  before: Map<string, string>,
  isAuthenticationCookie: (name: string) => boolean,
): Promise<boolean> {
  return (await context.cookies()).some(
    (cookie) =>
      cookie.httpOnly &&
      isAuthenticationCookie(cookie.name) &&
      before.get(cookie.name) !== cookie.value,
  );
}

async function hasAuthenticationCookie(
  context: BrowserContext,
  supplier: SupplierId,
): Promise<boolean> {
  return (await context.cookies()).some((cookie) =>
    supplier === "tecnogarden"
      ? cookie.name.startsWith("AuthenticationToken_")
      : supplier === "errezeta"
        ? cookie.name.startsWith("PrestaShop-")
        : false,
  );
}

async function hasTecnoLoginEvidence(
  page: Page,
  context: BrowserContext,
  cookiesBefore: Map<string, string>,
): Promise<boolean> {
  const bodyText = await page.locator("body").innerText().catch(() => "");
  if (/\b(Esci|Logout|Area riservata|Il mio account|Profilo)\b/i.test(bodyText)) return true;
  if (await tecnoGardenPageShowsLogin(page)) return false;
  return changedProtectedCookie(
    context,
    cookiesBefore,
    (name) => name.startsWith("AuthenticationToken_"),
  );
}

async function hasErrezetaLoginEvidence(
  page: Page,
  context: BrowserContext,
  cookiesBefore: Map<string, string>,
): Promise<boolean> {
  const bodyText = await page.locator("body").innerText().catch(() => "");
  if (/\b(Esci|Logout|Il mio account|Profilo|Area personale|Benvenuto)\b/i.test(bodyText)) return true;
  if (await errezetaPageShowsLogin(page)) return false;
  return changedProtectedCookie(
    context,
    cookiesBefore,
    (name) => name.startsWith("PrestaShop-"),
  );
}

async function hasKrampLoginEvidence(page: Page): Promise<boolean> {
  return krampPageIsAuthenticated(page);
}

async function waitForManualLogin(
  supplier: SupplierId,
  page: Page,
  context: BrowserContext,
  cookiesBefore: Map<string, string>,
): Promise<void> {
  const deadline = Date.now() + LOGIN_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (page.isClosed()) {
      throw new Error("La finestra di accesso è stata chiusa prima della verifica.");
    }
    const loggedIn = supplier === "tecnogarden"
      ? await hasTecnoLoginEvidence(page, context, cookiesBefore)
      : supplier === "errezeta"
        ? await hasErrezetaLoginEvidence(page, context, cookiesBefore)
        : await hasKrampLoginEvidence(page);
    if (loggedIn) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error("Tempo scaduto: riapri la procedura di accesso e riprova.");
}

async function verifyLogin(
  supplier: SupplierId,
  page: Page,
  context: BrowserContext,
): Promise<void> {
  const verificationUrl = supplier === "tecnogarden"
    ? TECNO_VERIFICATION_URL
    : supplier === "errezeta"
      ? ERREZETA_VERIFICATION_URL
      : KRAMP_VERIFICATION_URL;
  await page.goto(verificationUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  const bodyText = await page.locator("body").innerText().catch(() => "");
  const loggedOut = supplier === "tecnogarden"
    ? await tecnoGardenPageShowsLogin(page)
    : supplier === "errezeta"
      ? await errezetaPageShowsLogin(page)
      : !(await krampPageIsAuthenticated(page));
  const commercialEvidence = supplier === "tecnogarden"
    ? /\b(Il tuo prezzo|Prezzo cliente|Prezzo netto|Sconto)\b/i.test(bodyText)
    : /(?:€|EUR)\s*\d|\b(Prezzo|Disponibilit[aà])\b/i.test(bodyText);
  const accountEvidence = /\b(Esci|Logout|Il mio account|Profilo|Area riservata|Area personale)\b/i.test(
    bodyText,
  );
  const verified = supplier === "kramp"
    ? !loggedOut && await krampPageIsAuthenticated(page)
    : !loggedOut && (
      accountEvidence || commercialEvidence || await hasAuthenticationCookie(context, supplier)
    );
  if (!verified) {
    throw new Error(
      "Accesso non verificato: il fornitore non mostra ancora una sessione autenticata riconoscibile.",
    );
  }
}

async function saveState(context: BrowserContext, supplier: SupplierId): Promise<void> {
  const destination = authStatePath(supplier);
  const directory = path.dirname(destination);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  await context.storageState({ path: destination });
  await chmod(destination, 0o600);
}

async function validateStoredSession(supplier: SupplierId): Promise<void> {
  const state = manager();
  if (state.validatingSuppliers.has(supplier) || state.activeSupplier) return;
  state.validatingSuppliers.add(supplier);
  updateState(supplier, {
    validity: "checking",
    message: "Verifica automatica della sessione in corso…",
  });
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      locale: "it-IT",
      storageState: authStatePath(supplier),
    });
    const page = await context.newPage();
    const verificationUrl = supplier === "tecnogarden"
      ? TECNO_VERIFICATION_URL
      : supplier === "errezeta"
        ? ERREZETA_VERIFICATION_URL
        : KRAMP_VERIFICATION_URL;
    await page.goto(verificationUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const bodyText = await page.locator("body").innerText().catch(() => "");
    const loggedOut = supplier === "tecnogarden"
      ? await tecnoGardenPageShowsLogin(page)
      : supplier === "errezeta"
        ? await errezetaPageShowsLogin(page)
        : !(await krampPageIsAuthenticated(page));
    const authenticatedEvidence = supplier === "tecnogarden"
      ? /\b(Esci|Logout|Il tuo prezzo|Prezzo cliente|Prezzo netto|Sconto)\b/i.test(bodyText)
      : supplier === "errezeta"
        ? /\b(Esci|Logout|Il mio account|Profilo|Area personale|Benvenuto)\b/i.test(bodyText) ||
          /(?:€|EUR)\s*\d|\b(Prezzo|Disponibilit[aà])\b/i.test(bodyText)
        : await krampPageIsAuthenticated(page);
    const validity: SupplierSessionValidity = loggedOut
      ? "expired"
      : authenticatedEvidence
        ? "valid"
        : "unknown";
    if (validity === "valid") {
      // Some suppliers rotate authentication/session cookies while a protected
      // page is opened. Persist the accepted state instead of reusing the
      // potentially stale snapshot on the next lookup.
      await saveState(context, supplier);
    }
    updateState(supplier, {
      status: "idle",
      validity,
      message:
        validity === "valid"
          ? "Accesso attivo. Sessione verificata automaticamente."
          : validity === "expired"
            ? "Sessione scaduta. È necessario accedere di nuovo."
            : "Verifica non conclusiva. Riprova oppure accedi di nuovo.",
      lastVerifiedAt: new Date().toISOString(),
      lastVerificationSource: "check",
    });
  } catch {
    updateState(supplier, {
      status: "idle",
      validity: "unknown",
      message: "Impossibile verificare la sessione in questo momento.",
      lastVerifiedAt: new Date().toISOString(),
      lastVerificationSource: "check",
    });
  } finally {
    state.validatingSuppliers.delete(supplier);
    await browser?.close().catch(() => undefined);
  }
}

async function runLogin(supplier: SupplierId): Promise<void> {
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    updateState(supplier, {
      status: "opening_browser",
      message: "Apertura del browser dedicato…",
      startedAt: new Date().toISOString(),
      completedAt: undefined,
    });
    browser = await chromium.launch({ headless: false });
    manager().activeBrowser = browser;
    const existingState = await fileExists(authStatePath(supplier));
    const context = await browser.newContext({
      locale: "it-IT",
      ...(existingState ? { storageState: authStatePath(supplier) } : {}),
    });
    const page = await context.newPage();
    const startUrl = supplier === "tecnogarden"
      ? TECNO_GARDEN_BASE_URL
      : supplier === "errezeta"
        ? ERREZETA_LOGIN_URL
        : KRAMP_LOGIN_URL;
    await page.goto(startUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const cookiesBefore = new Map(
      (await context.cookies()).map((cookie) => [cookie.name, cookie.value]),
    );

    updateState(supplier, {
      status: "waiting_for_login",
      message: "Inserisci le credenziali direttamente nel sito. La verifica partirà automaticamente.",
    });
    await waitForManualLogin(supplier, page, context, cookiesBefore);

    updateState(supplier, {
      status: "verifying",
      message: "Accesso rilevato. Verifica e salvataggio della sessione…",
    });
    await verifyLogin(supplier, page, context);
    await saveState(context, supplier);
    updateState(supplier, {
      status: "success",
      validity: "valid",
      message: "Sessione verificata e salvata localmente.",
      completedAt: new Date().toISOString(),
      lastVerifiedAt: new Date().toISOString(),
      lastVerificationSource: "check",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Accesso non completato.";
    updateState(supplier, {
      status: "error",
      message:
        /executable doesn't exist|browser.*not found/i.test(message)
          ? "Chromium non è installato. Esegui npm run playwright:install una sola volta."
          : /target.*closed|page.*closed|browser.*closed/i.test(message)
            ? "La finestra di accesso è stata chiusa prima della verifica."
            : message,
      completedAt: new Date().toISOString(),
    });
  } finally {
    const state = manager();
    state.activeSupplier = undefined;
    state.activeBrowser = undefined;
    await browser?.close().catch(() => undefined);
  }
}

export function isSupplierLoginActive(): boolean {
  const state = manager();
  return Boolean(state.activeSupplier || state.validatingSuppliers.size > 0);
}

export async function getSupplierLoginStates(): Promise<SupplierLoginPublicState[]> {
  for (const supplier of SUPPLIERS) {
    const current = manager().suppliers[supplier];
    const verifiedAt = current.lastVerifiedAt ? Date.parse(current.lastVerifiedAt) : Number.NaN;
    if (
      current.validity === "valid" &&
      Number.isFinite(verifiedAt) &&
      Date.now() - verifiedAt > SESSION_STATUS_FRESHNESS_MS
    ) {
      updateState(supplier, {
        validity: "unknown",
        message: "L'ultima verifica non è recente. Controlla di nuovo la sessione.",
      });
    }
  }
  const states = await Promise.all(
    SUPPLIERS.map(async (supplier) => {
      const configured = await fileExists(authStatePath(supplier));
      if (!configured && manager().suppliers[supplier].validity !== "unknown") {
        updateState(supplier, { validity: "unknown" });
      }
      return { ...manager().suppliers[supplier], configured };
    }),
  );
  for (const state of states) {
    if (
      state.configured &&
      !globalState.__priceComparerSearchActive &&
      state.validity === "unknown" &&
      !state.lastVerifiedAt &&
      !["opening_browser", "waiting_for_login", "verifying"].includes(state.status) &&
      !manager().activeSupplier
    ) {
      void validateStoredSession(state.supplier);
    }
  }
  return states.map((state) => ({
    ...state,
    validity: manager().suppliers[state.supplier].validity,
    message: manager().suppliers[state.supplier].message,
  }));
}

export function markSupplierSessionExpired(supplier: SupplierId): void {
  updateState(supplier, {
    status: "idle",
    validity: "expired",
    message: "Sessione scaduta. È necessario accedere di nuovo.",
    lastVerifiedAt: new Date().toISOString(),
    lastVerificationSource: "search",
  });
}

export function markSupplierSessionValid(supplier: SupplierId): void {
  updateState(supplier, {
    status: "idle",
    validity: "valid",
    message: "Accesso attivo. Confermato dall'ultima ricerca.",
    lastVerifiedAt: new Date().toISOString(),
    lastVerificationSource: "search",
  });
}

export function startSupplierLogin(supplier: SupplierId): { started: boolean; message?: string } {
  const state = manager();
  if (globalState.__priceComparerSearchActive) {
    return { started: false, message: "Attendi la fine della ricerca prima di rinnovare un accesso." };
  }
  if (state.activeSupplier) {
    return { started: false, message: "È già aperta una procedura di accesso." };
  }
  state.activeSupplier = supplier;
  void runLogin(supplier);
  return { started: true };
}

export function startSupplierSessionValidation(
  supplier: SupplierId,
): { started: boolean; message?: string } {
  const state = manager();
  if (globalState.__priceComparerSearchActive) {
    return { started: false, message: "Attendi la fine della ricerca prima di verificare un accesso." };
  }
  if (state.activeSupplier || state.validatingSuppliers.size > 0) {
    return { started: false, message: "È già in corso una verifica o una procedura di accesso." };
  }
  updateState(supplier, { validity: "checking" });
  void validateStoredSession(supplier);
  return { started: true };
}

export async function cancelSupplierLogin(): Promise<{ cancelled: boolean; message?: string }> {
  const state = manager();
  if (!state.activeSupplier) {
    return { cancelled: false, message: "Non è aperta alcuna procedura di accesso." };
  }
  const supplier = state.activeSupplier;
  state.activeSupplier = undefined;
  updateState(supplier, {
    status: "error",
    message: "Procedura di accesso annullata.",
    completedAt: new Date().toISOString(),
  });
  await state.activeBrowser?.close().catch(() => undefined);
  state.activeBrowser = undefined;
  return { cancelled: true };
}
