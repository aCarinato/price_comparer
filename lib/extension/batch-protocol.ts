import { isChromeBatchSupplier, type ChromeBatchSupplier } from "../providers/capabilities";
import { isValidPartNumber, MAX_BATCH_CODES } from "../search-input";
import type { DisplaySupplierLookupResult } from "../suppliers/types";
import { EXTENSION_PROTOCOL_VERSION } from "./config";
import { validateErrezetaLookupReply } from "./errezeta-protocol";
import { errezetaSearchResponse } from "./errezeta-result";
import { isKrampPartNumber, validateKrampLookupReply } from "./kramp-protocol";
import { krampSearchResponse } from "./kramp-result";
import { validateTecnoGardenLookupReply } from "./tecnogarden-protocol";
import { tecnoGardenSearchResponse } from "./tecnogarden-result";
import {
  hasExactKeys, isRecord, isRequestId, serializedByteLength, validateExternalEnvelope, type ExternalMessageSender,
} from "./protocol";

export const MAX_ACTIVE_SUPPLIERS = 4;
export const MAX_BATCH_BYTES = 4 * 1024 * 1024;
export const BATCH_COMMANDS = ["START_BATCH", "GET_BATCH_STATUS", "CANCEL_BATCH", "CLEAR_BATCH"] as const;
// Omit the mode on the wire for the original 0.7.0 current-window flow.
export type BatchSelection = { executionMode?: "separate"; partNumbers: string[]; suppliers: ChromeBatchSupplier[] };
export type BatchOperation =
  | ({ type: "START_BATCH" } & BatchSelection)
  | { type: "GET_BATCH_STATUS" | "CANCEL_BATCH" | "CLEAR_BATCH"; batchId: string };

export function batchSelection(codes: unknown, sites: unknown): BatchSelection | undefined {
  if (!Array.isArray(sites) || sites.length < 1 || sites.length > MAX_ACTIVE_SUPPLIERS ||
      !sites.every(isChromeBatchSupplier) || new Set(sites).size !== sites.length ||
      !Array.isArray(codes) || codes.length < 2 || codes.length > MAX_BATCH_CODES ||
      !codes.every(isValidPartNumber) || new Set(codes).size !== codes.length ||
      (sites.includes("kramp") && !codes.every(isKrampPartNumber))) return;
  return { partNumbers: [...codes], suppliers: [...sites] };
}

export function batchRequest(operation: BatchOperation, requestId: string) {
  return { ...operation, requestId, protocolVersion: EXTENSION_PROTOCOL_VERSION };
}

export function validateBatchRequest(value: unknown, sender: ExternalMessageSender) {
  const start = isRecord(value) && value.type === "START_BATCH";
  const validation = validateExternalEnvelope(value, sender, start ? 4096 : undefined);
  if (!validation.ok) return validation;
  const { message, requestId, origin } = validation;
  if (sender.frameId !== 0 || sender.origin !== origin) {
    return { ok: false as const, requestId, code: "INVALID_ORIGIN" as const, message: "Expected top-level app page." };
  }
  const { type, batchId } = message;
  if (type === "START_BATCH") {
    const separate = message.executionMode === "separate";
    const keys = ["partNumbers", "protocolVersion", "requestId", "suppliers", "type"];
    if (separate) keys.unshift("executionMode");
    const selection = batchSelection(message.partNumbers, message.suppliers);
    if (selection && hasExactKeys(message, keys)) {
      if (separate) selection.executionMode = "separate";
      return { ok: true as const, origin, request: batchRequest({ type, ...selection }, requestId) };
    }
  }
  if ((type === "GET_BATCH_STATUS" || type === "CANCEL_BATCH" || type === "CLEAR_BATCH") &&
      hasExactKeys(message, ["batchId", "protocolVersion", "requestId", "type"]) && isRequestId(batchId)) {
    return { ok: true as const, origin, request: batchRequest({ type, batchId }, requestId) };
  }
  return { ok: false as const, requestId, code: "MALFORMED_MESSAGE" as const, message: "Invalid batch operation." };
}

export type TaskState = "pending" | "running" | "completed" | "failed" | "cancelled" | "intervention";
export interface BatchTask {
  id: string;
  supplier: ChromeBatchSupplier;
  query: string;
  state: TaskState;
  startedAt: number | null;
  finishedAt: number | null;
  reply: unknown;
}
export interface ChromeBatch extends BatchSelection {
  interruption?: "window_unavailable" | "window_closed";
  batchId: string;
  startedAt: number;
  tasks: BatchTask[];
}
export interface ChromeBatchView extends ChromeBatch {
  tasks: (BatchTask & { result?: DisplaySupplierLookupResult })[];
}

export function batchCounts(batch: ChromeBatch) {
  const counts = { total: batch.tasks.length, pending: 0, running: 0, completed: 0, failed: 0, cancelled: 0, intervention: 0 };
  for (const task of batch.tasks) counts[task.state]++;
  return counts;
}

export function unfinished(task: BatchTask) {
  return task.state === "running" || task.state === "pending";
}

// One attempt per cell. Its ID is also the correlation ID of the connector reply.
export function batchTasks(batchId: string, selection: BatchSelection): BatchTask[] {
  return selection.partNumbers.flatMap((query, index) => selection.suppliers.map((supplier): BatchTask => ({
    id: `${batchId}:${index}:${supplier}`, query, supplier,
    state: "pending", startedAt: null, finishedAt: null, reply: null,
  })));
}

export function readTaskReply(task: BatchTask, version: string) {
  const { id, query, supplier, reply } = task;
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

// Validate the entire ordered cross product before exposing any supplier data.
export function readBatch(value: unknown, version: string): ChromeBatchView | undefined {
  if (!isRecord(value)) return;
  const keys = ["batchId", "partNumbers", "startedAt", "suppliers", "tasks"];
  if (value.executionMode === "separate") keys.push("executionMode");
  const interruption = value.interruption;
  if (value.executionMode === "separate" && (interruption === "window_unavailable" || interruption === "window_closed")) {
    keys.push("interruption");
  }
  if (!hasExactKeys(value, keys.sort()) ||
      !isRequestId(value.batchId) || value.batchId.length > 44 || !timestamp(value.startedAt) ||
      !Array.isArray(value.tasks) || (serializedByteLength(value) ?? Infinity) > MAX_BATCH_BYTES) return;
  const selection = batchSelection(value.partNumbers, value.suppliers);
  if (!selection) return;
  const expected = batchTasks(value.batchId, selection);
  if (value.tasks.length !== expected.length) return;
  const tasks: ChromeBatchView["tasks"] = [];
  for (const [index, cell] of expected.entries()) {
    const raw: unknown = value.tasks[index];
    if (!isRecord(raw) || !hasExactKeys(raw, ["finishedAt", "id", "query", "reply", "startedAt", "state", "supplier"]) ||
        raw.query !== cell.query || raw.supplier !== cell.supplier || raw.id !== cell.id) return;
    const { state, startedAt, finishedAt, reply } = raw;
    if (state !== "pending" && state !== "running" && state !== "completed" && state !== "failed" &&
        state !== "cancelled" && state !== "intervention") return;
    if ((startedAt !== null && !timestamp(startedAt)) || (finishedAt !== null && !timestamp(finishedAt)) ||
        (state === "pending" && startedAt !== null) || (state === "running" && startedAt === null) ||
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
  const batch: ChromeBatchView = { ...selection, tasks, batchId: value.batchId, startedAt: value.startedAt };
  if (value.executionMode === "separate") batch.executionMode = "separate";
  if (interruption === "window_unavailable" || interruption === "window_closed") {
    if (tasks.some(unfinished)) return;
    batch.interruption = interruption;
  }
  return batch;
}

export function batchReply(requestId: string, extensionVersion: string, batch: ChromeBatch | null, ok: boolean) {
  return { type: "BATCH_RESULT", protocolVersion: EXTENSION_PROTOCOL_VERSION, requestId, extensionVersion, ok, batch };
}

export function validateBatchReply(value: unknown, operation: BatchOperation, requestId: string, version: string) {
  if (!isRecord(value) || !hasExactKeys(value, ["batch", "extensionVersion", "ok", "protocolVersion", "requestId", "type"]) ||
      value.protocolVersion !== EXTENSION_PROTOCOL_VERSION || value.type !== "BATCH_RESULT" ||
      value.requestId !== requestId || value.extensionVersion !== version) return;
  if (value.ok === false && value.batch === null) return false;
  if (value.ok !== true) return;
  if (operation.type === "CLEAR_BATCH") return value.batch === null ? true : undefined;
  const batch = readBatch(value.batch, version);
  if (!batch) return;
  if (operation.type === "START_BATCH") {
    if (batch.executionMode !== operation.executionMode || JSON.stringify(batch.partNumbers) !== JSON.stringify(operation.partNumbers) ||
        JSON.stringify(batch.suppliers) !== JSON.stringify(operation.suppliers)) return;
  } else if (batch.batchId !== operation.batchId || (operation.type === "CANCEL_BATCH" && batch.tasks.some(unfinished))) return;
  return batch;
}
