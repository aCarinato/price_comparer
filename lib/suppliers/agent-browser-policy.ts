import type { Page } from "playwright";

const FORBIDDEN_PATH = /\/(carrello|cart|checkout|wishlist|lista-desideri|account|ordini|orders)(?:\/|$)/i;
const FORBIDDEN_LABEL = /carrello|cart|checkout|acquista|aggiungi|lista\s+desideri|wishlist|ordini|account|logout|esci/i;

export function isAllowedTecnoGardenUrl(rawUrl: string): boolean {
  return isAllowedSupplierUrl(rawUrl, ["www.tecnogarden.com", "tecnogarden.com"]);
}

export function isAllowedErrezetaUrl(rawUrl: string): boolean {
  return isAllowedSupplierUrl(rawUrl, ["errezetagarden.com", "www.errezetagarden.com"]);
}

function isAllowedSupplierUrl(rawUrl: string, hostnames: string[]): boolean {
  try {
    const url = new URL(rawUrl);
    return (
      url.protocol === "https:" &&
      hostnames.includes(url.hostname) &&
      !FORBIDDEN_PATH.test(url.pathname)
    );
  } catch {
    return false;
  }
}

export async function assertSafeClick(
  page: Page,
  x: number,
  y: number,
  isAllowedUrl: (url: string) => boolean = isAllowedTecnoGardenUrl,
): Promise<void> {
  const target = await page.evaluate(
    ({ clickX, clickY }) => {
      const element = document.elementFromPoint(clickX, clickY)?.closest("a, button, input, [role=button]");
      if (!element) return { label: "", href: "", inputType: "" };
      return {
        label: [element.textContent, element.getAttribute("aria-label"), element.getAttribute("title")]
          .filter(Boolean)
          .join(" "),
        href: element instanceof HTMLAnchorElement ? element.href : "",
        inputType: element instanceof HTMLInputElement ? element.type : "",
      };
    },
    { clickX: x, clickY: y },
  );

  if (target.inputType === "password" || FORBIDDEN_LABEL.test(target.label)) {
    throw new Error("L'agente ha richiesto un'interazione non consentita.");
  }
  if (target.href && !isAllowedUrl(target.href)) {
    throw new Error("L'agente ha richiesto una navigazione non consentita.");
  }
}

export async function assertSafeTypingTarget(page: Page): Promise<void> {
  const unsafe = await page.evaluate(() => {
    const element = document.activeElement;
    if (!element) return false;
    const descriptor = [
      element.textContent,
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element instanceof HTMLInputElement ? element.type : "",
      element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.name : "",
      element.id,
      element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.placeholder : "",
      element instanceof HTMLAnchorElement ? element.href : "",
    ].join(" ");
    return /password|passwd|username|codice\s*(utente|cliente)|login|carrello|cart|checkout|acquista|aggiungi|lista\s+desideri|wishlist|ordini|account|logout|esci/i.test(descriptor);
  });
  if (unsafe) throw new Error("L'agente non può scrivere nei campi di autenticazione.");
}

export function normalizeComputerKey(key: string): string {
  const aliases: Record<string, string> = {
    CTRL: "Control",
    CMD: "Meta",
    ENTER: "Enter",
    RETURN: "Enter",
    ESC: "Escape",
    SPACE: "Space",
    BACKSPACE: "Backspace",
    TAB: "Tab",
  };
  return aliases[key.toUpperCase()] ?? key;
}
