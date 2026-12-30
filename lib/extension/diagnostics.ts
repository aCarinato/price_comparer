import { version as appVersion } from "../../package.json";
import { SUPPLIERS, SUPPLIER_IDS } from "../providers/capabilities";
import type { ResultSupplierId } from "../suppliers/types";
import type { SessionStatus } from "./access-protocol";
import type { ChromeBatchView } from "./batch-protocol";
import type { ExtensionConnectionResult } from "./client";
import { EXTENSION_PROTOCOL_VERSION } from "./config";

export interface DiagnosticInput {
  connection: ExtensionConnectionResult | { status: "checking" };
  batch?: ChromeBatchView;
  suppliers: ResultSupplierId[];
  codeCount: number;
  separate: boolean;
  permissions: Partial<Record<ResultSupplierId, boolean>>;
  sessions: Partial<Record<ResultSupplierId, { status: SessionStatus | "checking" }>>;
  disconnected: boolean;
  recovered: boolean;
  problem: boolean;
}

const connectionLabels = { connected: "connessa", unavailable: "non disponibile", checking: "verifica", incompatible: "da aggiornare" };
const categories = {
  login_required: "ACCESSO_RICHIESTO", access_unverified: "ACCESSO_INCERTO", access_blocked: "ACCESSO_BLOCCATO",
  access_restricted: "ACCESSO_BLOCCATO", permission_denied: "PERMESSO", unavailable: "VERIFICA_NON_DISPONIBILE",
  configuration_error: "CONFIGURAZIONE", timeout: "TIMEOUT", navigation_error: "NAVIGAZIONE",
  extraction_error: "LETTURA", unknown: "VERIFICA_INCERTA", storage_limit: "MEMORIA",
  window_closed: "FINESTRA_CHIUSA", progress_lost: "AVANZAMENTO_PERSO", window_unavailable: "FINESTRA_NON_DISPONIBILE",
  storage_error: "SALVATAGGIO", expired: "TEMPO_SCADUTO",
};
function category(status?: string) {
  return status && Object.hasOwn(categories, status) ? categories[status as keyof typeof categories] : undefined;
}

function platform(ua: string) {
  const match = /\b(Edg|OPR|Firefox|Chrome|CriOS)\/(\d{1,3})\b/.exec(ua);
  const browser = match ? ({ Edg: "Edge", OPR: "Opera", Firefox: "Firefox", Chrome: "Chrome", CriOS: "Chrome" }[match[1]] + " " + match[2])
    : "sconosciuto";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS"
    : /Macintosh/.test(ua) ? "macOS" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "sconosciuto";
  return browser + " · " + os;
}

type Tasks = ChromeBatchView["tasks"];
function counts(tasks: Tasks) {
  const totals = { complete: 0, parziali: 0, errori: 0, interrotte: 0, annullate: 0, verifica: 0, sospese: 0, attive: 0 };
  for (const task of tasks) {
    switch (task.state) {
      case "completed": totals[task.result?.status === "partial" ? "parziali" : "complete"]++; break;
      case "failed": case "storage_limit": totals.errori++; break;
      case "interrupted": totals.interrotte++; break;
      case "cancelled": totals.annullate++; break;
      case "intervention": totals.verifica++; break;
      case "suspended": totals.sospese++; break;
      case "pending": case "running": totals.attive++; break;
    }
  }
  return Object.entries(totals).filter(([, n]) => n > 0).map(([label, n]) => label + " " + n).join(", ");
}

// Only format known labels and aggregate numbers. Never serialize an input object, message or user agent.
export function diagnosticReport(input: DiagnosticInput, ua: string, now = Date.now()) {
  const { batch, connection } = input;
  const tasks = batch?.tasks ?? [];
  const selected = SUPPLIER_IDS.filter(id => (batch?.suppliers ?? input.suppliers).includes(id));
  const separate = batch ? batch.executionMode === "separate" : input.separate;
  const rawVersion = "extensionVersion" in connection ? connection.extensionVersion : undefined;
  const version = rawVersion && /^\d{1,5}(\.\d{1,5}){2,3}$/.test(rawVersion) ? rawVersion : "n.d.";
  const lines = [
    "Ricambi Chiari · Beta · " + new Date(now).toISOString(),
    `App ${appVersion} · Estensione ${version} · Protocollo app ${EXTENSION_PROTOCOL_VERSION}`,
    platform(ua) + " · " + (input.disconnected ? "disconnessa" : connectionLabels[connection.status]),
    (separate ? "Finestra separata" : "Finestra attuale") + (batch ? " · ultima ricerca" : " · selezione attuale"),
    `Codici ${batch?.partNumbers.length ?? input.codeCount} · Fornitori ${selected.length} · Ricerche ${tasks.length}`,
  ];
  const errors = new Set<string>();
  if (input.disconnected || connection.status === "unavailable") errors.add("CONNESSIONE");
  if (connection.status === "incompatible") errors.add("AGGIORNAMENTO");
  if (input.problem) errors.add("OPERAZIONE_NON_RIUSCITA");
  const interruption = category(batch?.interruption);
  if (interruption) errors.add(interruption);
  if (batch?.cleanupUnverified) errors.add("SCHEDE_DA_VERIFICARE");
  if (tasks.length) lines.push(counts(tasks));
  for (const id of selected) {
    const group = tasks.filter(task => task.supplier === id);
    const issues = new Set<string>();
    const access = category(input.sessions[id]?.status);
    if (access) issues.add(access);
    if (input.permissions[id] === false) issues.add("PERMESSO");
    for (const task of group) {
      const issue = category(task.result?.status) ?? category(task.state);
      if (issue) issues.add(issue);
      if (task.result?.diagnostics?.some(d => d.code === "extension_permission_denied")) issues.add("PERMESSO");
      if (task.result?.offers.some(o => o.incompleteFields.includes("customerPrice"))) issues.add("PREZZO_MANCANTE");
    }
    for (const issue of issues) errors.add(id.toUpperCase() + "_" + issue);
    lines.push(SUPPLIERS[id].name + " · " + (group.length ? counts(group) : "nessuna ricerca"));
  }
  if (batch && tasks.length) {
    const active = tasks.some(t => t.state === "pending" || t.state === "running");
    const end = active && !input.disconnected ? now : Math.max(...tasks.map(t => t.finishedAt ?? 0));
    if (end >= batch.startedAt) lines.push((active ? "Tempo osservato " : "Durata ") + Math.round((end - batch.startedAt) / 1000) + " s");
    const retry = tasks.some(t => t.retryRevision !== undefined);
    lines.push("Recupero osservato " + (input.recovered || retry ? "sì" : "no") +
      " · Intervento richiesto " + (retry || tasks.some(t => ["intervention", "interrupted", "suspended"].includes(t.state)) ? "sì" : "no"));
  }
  if (errors.size) lines.push("Segnalazioni · " + [...errors].join(", "));
  return lines.join("\n");
}
