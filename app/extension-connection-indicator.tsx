"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  detectChromeExtension,
  type ExtensionConnectionResult,
} from "@/lib/extension/client";
import { EXTENSION_PROTOCOL_VERSION } from "@/lib/extension/config";
import styles from "./page.module.css";

type ConnectionState = { status: "checking" } | ExtensionConnectionResult;

export default function ExtensionConnectionIndicator({ onResult }: {
  onResult?: (result: ExtensionConnectionResult) => void;
}) {
  const [connection, setConnection] = useState<ConnectionState>({ status: "checking" });
  const checkNumber = useRef(0);

  const checkConnection = useCallback(async () => {
    const currentCheck = ++checkNumber.current;
    setConnection({ status: "checking" });
    const result = await detectChromeExtension();
    if (currentCheck === checkNumber.current) {
      setConnection(result);
      onResult?.(result);
    }
  }, [onResult]);

  useEffect(() => {
    const currentCheck = ++checkNumber.current;
    void detectChromeExtension().then((result) => {
      if (currentCheck === checkNumber.current) {
        setConnection(result);
        onResult?.(result);
      }
    });
    return () => {
      checkNumber.current += 1;
    };
  }, [onResult]);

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
        : `${connection.message} Playwright e Agente AI restano disponibili.`;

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
      {connection.status === "connected" ? (
        <span className={styles.extensionProtocol}>Protocollo {EXTENSION_PROTOCOL_VERSION}</span>
      ) : (
        <button type="button" onClick={() => void checkConnection()} disabled={connection.status === "checking"}>
          Riprova
        </button>
      )}
    </section>
  );
}
