import { atLeastVersion, CHROME_BATCH_LIMIT, GRANIT_BATCH_VERSION, supportsMethod, UNIFIED_VERSION } from "../providers/capabilities";
import { isValidPartNumber, MAX_BATCH_CODES } from "../search-input";
import type { DisplaySupplierLookupResult, ResultSupplierId } from "../suppliers/types";
import { EXTENSION_PROTOCOL_VERSION } from "./config";
import { validateErrezetaLookupReply } from "./errezeta-protocol";
import { errezetaSearchResponse } from "./errezeta-result";
import { validateGranitLookupReply } from "./granit-protocol";
import { granitSearchResponse } from "./granit-result";
import { isKrampPartNumber, validateKrampLookupReply } from "./kramp-protocol";
import { krampSearchResponse } from "./kramp-result";
import { validateTecnoGardenLookupReply } from "./tecnogarden-protocol";
import { tecnoGardenSearchResponse } from "./tecnogarden-result";
import {
  hasExactKeys, isRecord, isRequestId, serializedByteLength, validateExternalEnvelope, type ExternalMessageSender,
} from "./protocol";

export const MAX_ACTIVE_SUPPLIERS = 4;
export const RUN_LIMIT_MS = 30 * 60_000;
export const MAX_BATCH_BYTES = 4 * 1024 * 1024;
export const BATCH_COMMANDS = ["START_SINGLE", "START_BATCH", "GET_BATCH_STATUS", "CANCEL_BATCH", "CLEAR_BATCH", "RESUME_BATCH", "RETRY_LOGIN_TASK"] as const;
// Omit the mode on the wire for the original 0.7.0 current-window flow.
export type BatchSelection = { executionMode?: "separate"; partNumbers: string[]; suppliers: ResultSupplierId[] };
export type BatchOperation =
  | ({ type: "START_SINGLE" } & BatchSelection)
  | ({ type: "START_BATCH" } & BatchSelection)
  | { type: "GET_BATCH_STATUS"; batchId: string; revision?: number }
  | { type: "RESUME_BATCH"; batchId: string; revision: number }
  | { type: "RETRY_LOGIN_TASK"; batchId: string; revision: number; taskId: string; sameAccount: true }
  | { type: "CANCEL_BATCH" | "CLEAR_BATCH"; batchId: string };

export type PilotLimit = 10 | 40;
function isRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

export function batchSelection(codes: unknown, sites: unknown, limit: PilotLimit = CHROME_BATCH_LIMIT, executionMode?: unknown): BatchSelection | undefined {
  if (executionMode !== undefined && executionMode !== "separate") return;
  if (!Array.isArray(codes) || codes.length < 1 || codes.length > (limit === 40 ? 40 : 10) ||
      !Array.isArray(sites) || sites.length < 1 || sites.length > MAX_ACTIVE_SUPPLIERS ||
      !sites.every(site => supportsMethod(site, "chrome_extension", codes.length > 1, executionMode === "separate")) ||
      (sites.includes("granit") && codes.length > MAX_BATCH_CODES) || new Set(sites).size !== sites.length ||
      !codes.every(isValidPartNumber) || new Set(codes).size !== codes.length ||
      (sites.includes("kramp") && !codes.every(isKrampPartNumber))) return;
  return { partNumbers: [...codes], suppliers: [...sites], ...(executionMode && { executionMode }) };
}

export function supportsSelectionVersion(selection: BatchSelection, version: string) {
  if (selection.partNumbers.length === 1) return atLeastVersion(version, UNIFIED_VERSION);
  return !selection.suppliers.includes("granit") || atLeastVersion(version, GRANIT_BATCH_VERSION);
}

export function batchRequest(operation: BatchOperation, requestId: string) {
  return { ...operation, requestId, protocolVersion: EXTENSION_PROTOCOL_VERSION };
}

export function validateBatchRequest(value: unknown, sender: ExternalMessageSender, limit: PilotLimit = CHROME_BATCH_LIMIT) {
  const start = isRecord(value) && (value.type === "START_BATCH" || value.type === "START_SINGLE");
  const validation = validateExternalEnvelope(value, sender, start ? (limit === 40 ? 16384 : 4096) : undefined);
  if (!validation.ok) return validation;
  const { message, requestId, origin } = validation;
  if (sender.frameId !== 0 || sender.origin !== origin) {
    return { ok: false as const, requestId, code: "INVALID_ORIGIN" as const, message: "Expected top-level app page." };
  }
  const { type, batchId } = message;
  if (type === "START_BATCH" || type === "START_SINGLE") {
    const separate = message.executionMode === "separate";
    const keys = ["partNumbers", "protocolVersion", "requestId", "suppliers", "type"];
    if (separate) keys.unshift("executionMode");
    const selection = batchSelection(message.partNumbers, message.suppliers, limit, message.executionMode);
    if (selection && (type === "START_SINGLE") === (selection.partNumbers.length === 1) && hasExactKeys(message, keys)) {
      return { ok: true as const, origin, request: batchRequest({ type, ...selection }, requestId) };
    }
  }
  if ((type === "RESUME_BATCH" || type === "GET_BATCH_STATUS") && isRequestId(batchId) &&
      isRevision(message.revision) && hasExactKeys(message, ["batchId", "protocolVersion", "requestId", "revision", "type"])) {
    return { ok: true as const, origin, request: batchRequest({ type, batchId, revision: message.revision }, requestId) };
  }
  if (type === "RETRY_LOGIN_TASK" && isRequestId(batchId) && isRequestId(message.taskId) &&
      isRevision(message.revision) && message.sameAccount === true &&
      hasExactKeys(message, ["batchId", "protocolVersion", "requestId", "revision", "sameAccount", "taskId", "type"])) {
    return { ok: true as const, origin, request: batchRequest({
      type, batchId, revision: message.revision, taskId: message.taskId, sameAccount: true,
    }, requestId) };
  }
  if ((type === "GET_BATCH_STATUS" || type === "CANCEL_BATCH" || type === "CLEAR_BATCH") &&
      hasExactKeys(message, ["batchId", "protocolVersion", "requestId", "type"]) && isRequestId(batchId)) {
    return { ok: true as const, origin, request: batchRequest({ type, batchId }, requestId) };
  }
  return { ok: false as const, requestId, code: "MALFORMED_MESSAGE" as const, message: "Invalid batch operation." };
}

export type TaskState = "pending" | "running" | "completed" | "failed" | "cancelled" | "intervention" | "interrupted" | "suspended" | "storage_limit";
export interface BatchTask {
  id: string;
  retryRevision?: number;
  supplier: ResultSupplierId;
  query: string;
  state: TaskState;
  startedAt: number | null;
  finishedAt: number | null;
  reply: unknown;
}
export interface ChromeBatch extends BatchSelection {
  // Legacy 0.7.x snapshots have no revision and use full polling.
  revision?: number;
  cleanupUnverified?: true;
  interruption?: "window_unavailable" | "window_closed" | "progress_lost" | "storage_error" | "expired";
  batchId: string;
  startedAt: number;
  tasks: BatchTask[];
}
export interface ChromeBatchView extends ChromeBatch {
  tasks: (BatchTask & { result?: DisplaySupplierLookupResult })[];
}

export function batchCounts(batch: { tasks: readonly Pick<BatchTask, "state">[] }) {
  const counts = {
    total: batch.tasks.length, pending: 0, running: 0, completed: 0, failed: 0, cancelled: 0,
    intervention: 0, interrupted: 0, suspended: 0, storage_limit: 0,
  };
  for (const task of batch.tasks) counts[task.state]++;
  return counts;
}

export function unfinished(task: Pick<BatchTask, "state">) {
  return task.state === "running" || task.state === "pending";
}

// The cell ID stays fixed. Each explicitly authorized retry has a distinct reply ID.
export function taskRequestId(task: BatchTask) {
  return task.retryRevision ? `${task.id}:r${task.retryRevision}` : task.id;
}

export function batchTasks(batchId: string, selection: BatchSelection): BatchTask[] {
  return selection.partNumbers.flatMap((query, index) => selection.suppliers.map((supplier): BatchTask => ({
    id: `${batchId}:${index}:${supplier}`, query, supplier,
    state: "pending", startedAt: null, finishedAt: null, reply: null,
  })));
}

export function readTaskReply(task: BatchTask, version: string) {
  const { query, supplier, reply } = task;
  const id = taskRequestId(task);
  if (!isRecord(reply) || reply.extensionVersion !== version || task.startedAt === null || task.finishedAt === null) return;
  const start = new Date(task.startedAt).toISOString();
  const end = new Date(task.finishedAt).toISOString();
  switch (supplier) {
    case "tecnogarden": {
      const outcome = validateTecnoGardenLookupReply(reply, id);
      return outcome && tecnoGardenSearchResponse(query, outcome, start, end).results[0];
    }
    case "errezeta": {
      const outcome = validateErrezetaLookupReply(reply, id);
      return outcome && errezetaSearchResponse(query, outcome, start, end).results[0];
    }
    case "granit": {
      const outcome = validateGranitLookupReply(reply, id);
      return outcome && granitSearchResponse(query, outcome, start, end).results[0];
    }
    case "kramp": {
      const outcome = validateKrampLookupReply(reply, id);
      return outcome && krampSearchResponse(query, outcome, start, end).results[0];
    }
  }
}

export function taskResultState(result: DisplaySupplierLookupResult): TaskState {
  if (["success", "partial", "no_matches"].includes(result.status)) return "completed";
  if (["login_required", "access_blocked", "access_unverified"].includes(result.status) ||
      result.diagnostics?.some(d => ["extension_permission_denied", "extension_tab_closed", "extension_tab_released"].includes(d.code))) {
    return "intervention";
  }
  return "failed";
}

function timestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
}

// A retry can finish out of row order. Offers from before an observed login
// boundary cannot be safely combined with new prices from that supplier.
function offersBeforeLogin(queue: ChromeBatchView["tasks"]) {
  const lastLogin = Math.max(-1, ...queue.map(t => t.result?.status === "login_required" ? t.startedAt! : -1));
  return queue.some(t => t.result?.offers.length && t.finishedAt! <= lastLogin);
}

export function retryableLogins(batch: ChromeBatchView) {
  if (!batch.revision || batch.interruption || batch.tasks.some(t => unfinished(t) || t.state === "cancelled")) return [];
  return batch.suppliers.flatMap(supplier => {
    const queue = batch.tasks.filter(t => t.supplier === supplier);
    if (offersBeforeLogin(queue) || queue.some(t => t.state === "intervention" && t.result?.status !== "login_required")) return [];
    return queue.filter(t => t.state === "intervention" && t.result?.status === "login_required");
  });
}

// Validate the entire ordered cross product before exposing any supplier data.
export function readBatch(value: unknown, version: string, limit: PilotLimit = CHROME_BATCH_LIMIT): ChromeBatchView | undefined {
  if (!isRecord(value)) return;
  const keys = ["batchId", "partNumbers", "startedAt", "suppliers", "tasks"];
  if (value.executionMode === "separate") keys.push("executionMode");
  if (isRevision(value.revision)) keys.push("revision");
  if (value.cleanupUnverified === true) keys.push("cleanupUnverified");
  const interruption = value.interruption;
  if (interruption === "storage_error" || interruption === "expired" ||
      (value.executionMode === "separate" && (interruption === "window_unavailable" ||
        interruption === "window_closed" || interruption === "progress_lost"))) keys.push("interruption");
  if (!hasExactKeys(value, keys.sort()) ||
      !isRequestId(value.batchId) || value.batchId.length > 44 || !timestamp(value.startedAt) ||
      !Array.isArray(value.tasks) || (serializedByteLength(value) ?? Infinity) > MAX_BATCH_BYTES) return;
  const selection = batchSelection(value.partNumbers, value.suppliers, limit, value.executionMode);
  if (!selection || !supportsSelectionVersion(selection, version)) return;
  const expected = batchTasks(value.batchId, selection);
  if (value.tasks.length !== expected.length) return;
  const tasks: ChromeBatchView["tasks"] = [];
  for (const [index, cell] of expected.entries()) {
    const raw: unknown = value.tasks[index];
    if (!isRecord(raw)) return;
    const taskKeys = ["finishedAt", "id", "query", "reply", "startedAt", "state", "supplier"];
    if (isRevision(raw.retryRevision) && isRevision(value.revision) && raw.retryRevision <= value.revision) {
      taskKeys.push("retryRevision");
      cell.retryRevision = raw.retryRevision;
      if (!isRequestId(taskRequestId(cell))) return;
    }
    if (!hasExactKeys(raw, taskKeys.sort()) ||
        raw.query !== cell.query || raw.supplier !== cell.supplier || raw.id !== cell.id) return;
    const { state, startedAt, finishedAt, reply } = raw;
    if (state !== "pending" && state !== "running" && state !== "completed" && state !== "failed" &&
        state !== "cancelled" && state !== "intervention" && state !== "interrupted" &&
        state !== "suspended" && state !== "storage_limit") return;
    if ((startedAt !== null && !timestamp(startedAt)) || (finishedAt !== null && !timestamp(finishedAt)) ||
        ((state === "pending" || state === "suspended") && startedAt !== null) ||
        ((state === "running" || state === "interrupted" || state === "storage_limit") && startedAt === null) ||
        ((state === "pending" || state === "running") !== (finishedAt === null))) return;
    const task = { ...cell, state, startedAt, finishedAt, reply } satisfies BatchTask;
    if (reply === null) {
      if (state === "completed") return;
      tasks.push(task);
    } else {
      const result = readTaskReply(task, version);
      if (!result || taskResultState(result) !== state) return;
      tasks.push({ ...task, result });
    }
  }
  // No later cell may dispatch through an unresolved access or ownership barrier.
  for (const supplier of selection.suppliers) {
    const queue = tasks.filter(task => task.supplier === supplier);
    if (queue.filter(task => task.state === "running").length > 1) return;
    if (queue.some(task => task.state === "intervention" && task.result?.status !== "login_required") &&
        queue.some(task => unfinished(task) || task.state === "suspended")) return;
    if (queue.some(task => task.state === "suspended" || unfinished(task)) && offersBeforeLogin(queue)) return;
  }
  if (tasks.some(task => task.state === "cancelled") && tasks.some(task => unfinished(task) || task.state === "suspended")) return;
  const batch: ChromeBatchView = { ...selection, tasks, batchId: value.batchId, startedAt: value.startedAt };
  if (isRevision(value.revision)) batch.revision = value.revision;
  if (value.cleanupUnverified === true) batch.cleanupUnverified = true;
  if (interruption !== undefined) {
    if (tasks.some(unfinished)) return;
    batch.interruption = interruption as ChromeBatch["interruption"];
  }
  return batch;
}

export function batchReply(requestId: string, extensionVersion: string, batch: ChromeBatch | null, ok: boolean) {
  return { type: "BATCH_RESULT", protocolVersion: EXTENSION_PROTOCOL_VERSION, requestId, extensionVersion, ok, batch };
}

export function unchangedReply(requestId: string, extensionVersion: string, batchId: string, revision: number) {
  return { type: "BATCH_UNCHANGED", protocolVersion: EXTENSION_PROTOCOL_VERSION, requestId, extensionVersion, batchId, revision };
}

export function validateBatchReply(value: unknown, operation: BatchOperation, requestId: string, version: string) {
  if (operation.type === "GET_BATCH_STATUS" && isRevision(operation.revision) && isRecord(value) &&
      hasExactKeys(value, ["batchId", "extensionVersion", "protocolVersion", "requestId", "revision", "type"]) &&
      value.type === "BATCH_UNCHANGED" && value.protocolVersion === EXTENSION_PROTOCOL_VERSION &&
      value.extensionVersion === version && value.requestId === requestId && value.batchId === operation.batchId &&
      value.revision === operation.revision) return null;
  if (!isRecord(value) || !hasExactKeys(value, ["batch", "extensionVersion", "ok", "protocolVersion", "requestId", "type"]) ||
      value.protocolVersion !== EXTENSION_PROTOCOL_VERSION || value.type !== "BATCH_RESULT" ||
      value.requestId !== requestId || value.extensionVersion !== version) return;
  if (value.ok === false && value.batch === null) return false;
  if (value.ok !== true) return;
  if (operation.type === "CLEAR_BATCH") return value.batch === null ? true : undefined;
  const batch = readBatch(value.batch, version);
  if (!batch) return;
  if (operation.type === "START_BATCH" || operation.type === "START_SINGLE") {
    if ((operation.type === "START_SINGLE") !== (batch.partNumbers.length === 1)) return;
    if (batch.executionMode !== operation.executionMode || JSON.stringify(batch.partNumbers) !== JSON.stringify(operation.partNumbers) ||
        JSON.stringify(batch.suppliers) !== JSON.stringify(operation.suppliers)) return;
  } else if (batch.batchId !== operation.batchId || (operation.type === "CANCEL_BATCH" && batch.tasks.some(unfinished)) ||
      ("revision" in operation && operation.revision !== undefined && (!batch.revision || batch.revision <= operation.revision))) return;
  if (operation.type === "RETRY_LOGIN_TASK") {
    const active = batch.tasks.filter(unfinished);
    if (active.length !== 1 || active[0]?.id !== operation.taskId || active[0].retryRevision !== operation.revision + 1) return;
  }
  return batch;
}
