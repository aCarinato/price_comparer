import type { SessionStatus } from "@/lib/extension/access-protocol";
import { SUPPLIERS } from "@/lib/providers/capabilities";
import type { SupplierLoginPublicState, SupplierLoginStatus } from "@/lib/suppliers/login-manager";
import type { SupplierId } from "@/lib/suppliers/types";
import styles from "./page.module.css";

const sessionLabels = {
  authenticated: "Connesso",
  login_required: "Non connesso",
  access_restricted: "Accesso bloccato",
  unknown: "Esito incerto",
  signing_in: "Accesso in corso…",
  checking: "Verifica in corso…",
  unavailable: "Verifica non disponibile",
  permission_denied: "Permesso richiesto",
};

export const LOGIN_ACTIVE_STATUSES = new Set<SupplierLoginStatus>([
  "opening_browser", "waiting_for_login", "verifying",
]);

interface SessionBadgeProps {
  status?: SessionStatus | "checking" | "signing_in";
  checkedAt?: number | string;
  source?: "check" | "search";
  detail?: string;
}

export function SessionBadge({ status, checkedAt, source, detail }: SessionBadgeProps) {
  const checking = status === "checking" || status === "signing_in";
  const time = !checking && checkedAt ? new Date(checkedAt) : undefined;
  return (
    <span className={styles.sessionStatus} role="status" aria-atomic="true">
      <strong data-session={status ?? "unchecked"}>
        {checking && <span className={styles.spinner} aria-hidden="true" />}
        {status ? sessionLabels[status] : "Non verificato"}
      </strong>
      {time && (
        <small>{source === "search" ? "Ricerca" : "Ultima verifica"} · <time dateTime={time.toISOString()}>
          {time.toLocaleTimeString("it-IT")}
        </time></small>
      )}
      {detail && <small>{detail}</small>}
    </span>
  );
}

export function localSessionBadge(state?: SupplierLoginPublicState): SessionBadgeProps {
  if (!state) return {};
  if (LOGIN_ACTIVE_STATUSES.has(state.status)) return { status: "signing_in", detail: state.message };
  if (state.validity === "checking") return { status: "checking" };
  const status = !state.configured || state.validity === "expired" ? "login_required"
    : state.validity === "valid" ? "authenticated" : "unknown";
  return {
    status,
    checkedAt: state.configured ? state.lastVerifiedAt : undefined,
    source: state.lastVerificationSource,
    detail: state.status === "error" ? state.message : undefined,
  };
}

export function LocalSessionActions({ state, busy, loginActive, manage }: {
  state: SupplierLoginPublicState;
  busy: boolean;
  loginActive: boolean;
  manage: (supplier: SupplierId, action: "POST" | "PUT" | "DELETE") => void;
}) {
  const { supplier, configured } = state;
  const name = SUPPLIERS[supplier].name;
  const login = configured ? "Accedi di nuovo" : "Accedi";
  const { status } = localSessionBadge(state);
  if (status === "checking" || status === "authenticated") return null;
  if (status === "signing_in") return (
    <div className={styles.sessionActions}>
      <button type="button" disabled={busy} aria-label={`Annulla accesso ${name}`}
        onClick={() => manage(supplier, "DELETE")}>Annulla</button>
    </div>
  );
  return (
    <div className={styles.sessionActions}>
      {status === "unknown" && (
        <button type="button" disabled={busy || loginActive} aria-label={`Ricontrolla accesso ${name}`}
          onClick={() => manage(supplier, "PUT")}>Ricontrolla</button>
      )}
      <button type="button" disabled={busy || loginActive} aria-label={`${login} a ${name}`}
        onClick={() => manage(supplier, "POST")}>{login}</button>
    </div>
  );
}
