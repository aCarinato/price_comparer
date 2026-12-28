import { useEffect, useState } from "react";
import { chromeAccess, detectChromeExtension, type ExtensionConnectionResult } from "@/lib/extension/client";
import { EXTENSION_PROTOCOL_VERSION } from "@/lib/extension/config";
import { atLeastVersion, COMPARISON_VERSION, SUPPLIER_IDS } from "@/lib/providers/capabilities";
import type { ResultSupplierId } from "@/lib/suppliers/types";
import styles from "./page.module.css";

type ConnectionState = { status: "checking" } | ExtensionConnectionResult;
type Permissions = Partial<Record<ResultSupplierId, boolean>>;

export function useChromeAccess(active: boolean) {
  const [connection, setConnection] = useState<ConnectionState>({ status: "checking" });
  const [permissions, setPermissions] = useState<Permissions>({});
  const [revision, setRevision] = useState(0);
  const version = connection.status === "connected" ? connection.extensionVersion : undefined;

  function refresh() {
    setConnection({ status: "checking" });
    setPermissions({});
    setRevision(current => current + 1);
  }

  useEffect(() => {
    let stopped = false;
    void detectChromeExtension().then(async result => {
      if (stopped) return;
      setConnection(result);
      if (!active || result.status !== "connected" || !atLeastVersion(result.extensionVersion, COMPARISON_VERSION)) return;
      // These only read Chrome permissions. They never open a supplier or request access.
      for (const supplier of SUPPLIER_IDS) {
        try {
          const granted = await chromeAccess({ type: "CHECK_SUPPLIER_PERMISSION", supplier }, result.extensionVersion);
          if (stopped) return;
          setPermissions(current => ({ ...current, [supplier]: granted }));
        } catch {
          if (!stopped) setConnection({ status: "unavailable", message: "Verifica dei permessi non riuscita. Ricarica l’estensione." });
          return;
        }
      }
    });
    return () => { stopped = true; };
  }, [active, revision]);

  async function enable(supplier: ResultSupplierId) {
    if (!version) return false;
    const granted = await chromeAccess({ type: "ENABLE_SUPPLIER", supplier }, version);
    setPermissions(current => ({ ...current, [supplier]: granted }));
    return granted;
  }

  return { connection, version, permissions, refresh, enable };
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
