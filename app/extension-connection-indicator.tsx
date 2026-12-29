import { useCallback, useEffect, useState } from "react";
import type { ChromeBatchView } from "@/lib/extension/batch-protocol";
import type { SessionStatus } from "@/lib/extension/access-protocol";
import { checkChromeSession, chromeAccess, detectChromeExtension, type ExtensionConnectionResult } from "@/lib/extension/client";
import { EXTENSION_PROTOCOL_VERSION } from "@/lib/extension/config";
import { atLeastVersion, COMPARISON_VERSION, SUPPLIER_IDS, UNIFIED_VERSION } from "@/lib/providers/capabilities";
import type { ResultSupplierId } from "@/lib/suppliers/types";
import styles from "./page.module.css";

type ConnectionState = { status: "checking" } | ExtensionConnectionResult;
type Permissions = Partial<Record<ResultSupplierId, boolean>>;

type Session = { status: SessionStatus | "checking"; checkedAt: number; source: "check" | "search" };
type Sessions = Partial<Record<ResultSupplierId, Session>>;
// Limit reuse on reselection, never erase the last observation or schedule a portal visit.
const SESSION_REUSE_MS = 120_000;

function observeSearch(current: Sessions, batch: ChromeBatchView): Sessions {
  const next = { ...current };
  // Retries can finish out of input order. Replayed snapshots must not replace a newer check.
  const tasks = batch.tasks.filter(t => t.result && t.finishedAt)
    .sort((a, b) => a.finishedAt! - b.finishedAt!);
  for (const { supplier, finishedAt, result, state } of tasks) {
    const prior = next[supplier];
    if (!result || !finishedAt || (prior && prior.checkedAt >= finishedAt)) continue;
    let status: SessionStatus;
    if (result.status === "access_blocked") status = "access_restricted";
    else if (result.status === "login_required") status = "login_required";
    else if (result.status === "access_unverified") status = "unknown";
    else if (state === "completed") {
      // Only Tecno Garden allows a public catalogue. Require a customer price there.
      const verified = supplier !== "tecnogarden" ||
        result.offers.some(offer => offer.customerPrice?.minorUnits !== undefined);
      if (!verified && prior?.status === "authenticated") continue;
      status = verified ? "authenticated" : "unknown";
    } else continue;
    next[supplier] = { status, checkedAt: finishedAt, source: "search" };
  }
  return next;
}

export function useChromeAccess() {
  const [connection, setConnection] = useState<ConnectionState>({ status: "checking" });
  const [permissions, setPermissions] = useState<Permissions>({});
  const [sessions, setSessions] = useState<Sessions>({});
  const [revision, setRevision] = useState(0);
  const version = connection.status === "connected" ? connection.extensionVersion : undefined;

  function refresh() {
    setConnection({ status: "checking" });
    setPermissions({});
    setSessions({});
    setRevision(current => current + 1);
  }

  useEffect(() => {
    let stopped = false;
    void detectChromeExtension().then(async result => {
      if (stopped) return;
      if (result.status === "connected" && atLeastVersion(result.extensionVersion, COMPARISON_VERSION)) {
        // Read local grants before the method click. This never visits a supplier.
        try {
          const grants = await Promise.all(SUPPLIER_IDS.map(async supplier =>
            [supplier, await chromeAccess({ type: "CHECK_SUPPLIER_PERMISSION", supplier }, result.extensionVersion)] as const));
          if (!stopped) setPermissions(Object.fromEntries(grants));
        } catch {
          if (!stopped) setConnection({ status: "unavailable", message: "Verifica dei permessi non riuscita. Ricarica l’estensione." });
          return;
        }
      }
      if (!stopped) setConnection(result);
    });
    return () => { stopped = true; };
  }, [revision]);

  function forget(supplier: ResultSupplierId) {
    setSessions(current => {
      const next = { ...current };
      delete next[supplier];
      return next;
    });
  }

  async function verify(supplier: ResultSupplierId, force = false) {
    const prior = sessions[supplier];
    if (!version || !atLeastVersion(version, UNIFIED_VERSION) || !permissions[supplier] ||
        prior?.status === "checking" || (!force && (prior?.status === "access_restricted" ||
        (prior?.status === "authenticated" && Date.now() - prior.checkedAt < SESSION_REUSE_MS)))) return;
    setSessions(current => ({ ...current, [supplier]: { status: "checking", checkedAt: Date.now(), source: "check" } }));
    const status = await checkChromeSession(supplier, version).catch(() => "unavailable" as const);
    if (status === "permission_denied") setPermissions(current => ({ ...current, [supplier]: false }));
    const checkedAt = Date.now();
    setSessions(current => ({ ...current, [supplier]: { status, checkedAt, source: "check" } }));
  }

  const observe = useCallback((batch: ChromeBatchView) => {
    setSessions(current => observeSearch(current, batch));
  }, []);

  async function enable(supplier: ResultSupplierId) {
    if (!version) return false;
    forget(supplier);
    const granted = await chromeAccess({ type: "ENABLE_SUPPLIER", supplier }, version);
    setPermissions(current => ({ ...current, [supplier]: granted }));
    return granted;
  }

  const checking = Object.values(sessions).some(s => s.status === "checking");
  return { connection, version, permissions, refresh, enable, sessions, verify, checking, observe };
}

export default function ExtensionConnectionIndicator({ connection, refresh, disabled }: {
  connection: ConnectionState; refresh: () => void; disabled: boolean;
}) {
  const label = connection.status === "connected"
    ? "Estensione connessa"
    : connection.status === "incompatible"
      ? "Versione non compatibile"
      : connection.status === "checking"
        ? "Verifica estensione…"
        : "Estensione non disponibile";

  const detail = connection.status === "connected"
    ? `Versione ${connection.extensionVersion}`
    : connection.status === "incompatible"
      ? `${connection.message} Versione rilevata: ${connection.extensionVersion ?? "sconosciuta"}.`
      : connection.status === "checking"
        ? "Controllo locale in corso."
        : `${connection.message} Carica il pilot da chrome://extensions/ e ricarica la pagina. Playwright e Agente AI restano disponibili.`;

  return (
    <section
      className={`${styles.extensionConnection} ${styles[`extensionConnection_${connection.status}`]}`}
      aria-live="polite"
      aria-label="Stato connessione estensione Chrome"
    >
      <span className={styles.extensionConnectionDot} aria-hidden="true" />
      <div>
        <strong>{label}</strong>
        <span>{detail}</span>
      </div>
      {connection.status === "connected" && (
        <span className={styles.extensionProtocol}>Protocollo {EXTENSION_PROTOCOL_VERSION}</span>
      )}
      <button type="button" onClick={refresh} disabled={disabled || connection.status === "checking"}>
        {connection.status === "connected" ? "Verifica di nuovo" : "Riprova"}
      </button>
    </section>
  );
}
