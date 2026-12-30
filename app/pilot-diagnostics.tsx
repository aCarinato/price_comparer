import { useState } from "react";
import { diagnosticReport, type DiagnosticInput } from "@/lib/extension/diagnostics";
import styles from "./page.module.css";

export function PilotDiagnostics(input: DiagnosticInput) {
  const [fallback, setFallback] = useState("");
  const [copied, setCopied] = useState(false);

  async function copy() {
    const report = diagnosticReport(input, navigator.userAgent);
    setFallback("");
    setCopied(false);
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 3500);
    } catch {
      setFallback(report);
    }
  }

  return (
    <div className={styles.diagnostics}>
      <button type="button" onClick={copy}>Copia informazioni diagnostiche</button>
      <span role="status">{copied && "Informazioni copiate"}</span>
      {fallback && <label>Seleziona e copia queste informazioni manualmente.
        <textarea readOnly value={fallback} rows={8} onFocus={event => event.target.select()} />
      </label>}
    </div>
  );
}
