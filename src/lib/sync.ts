import type { Case, CaseFinanceRecord, Hearing, WorkspaceRole } from "./types";
import type { CloudSnapshotCache, PendingCompletionRecord } from "./cloud-cache";
import { makeInitialHearingId } from "./hearing-id";
export {
  acknowledgeOutboxMutationAsync,
  prepareOutboxReplayAsync,
  commitOutboxRemovalAndEnqueueRecalcAsync,
  enqueueAndVerifyPendingRecalcAsync,
  enqueueOutboxMutationDurableAsync,
  loadCloudCacheAsync,
  loadOutboxAsync,
  loadPendingCompletionsAsync,
  loadPendingRecalcAsync,
  makePendingCompletionKey,
  removeAndVerifyPendingRecalcAsync,
  removePendingCompletionAsync,
  runWithOutboxLock,
  saveCloudCacheAsync,
  saveOutboxAsync,
  savePendingCompletionsAsync,
  savePendingRecalcAsync,
  type CloudCacheLoadResult,
  type CloudCacheSaveResult,
  type CloudSnapshotCache,
  type PendingCompletionRecord,
} from "./cloud-cache";

/**
 * Normalize legacy `initial-YYYY-MM-DD` outbox target IDs into case-scoped `initial-${caseId}-YYYY-MM-DD`
 * without requiring the hearing date field to be present on delete/patch mutations.
 */
export function normalizeOutboxHearingTargetId(caseId: string, rawTargetId: string): string {
  const m = /^initial-(\d{4}-\d{2}-\d{2})$/.exec(rawTargetId.trim());
  if (m && caseId.trim()) {
    return makeInitialHearingId(caseId.trim(), m[1]);
  }
  return rawTargetId;
}

export type SyncStatusKind =
  | "online"
  | "offline"
  | "pending"
  | "syncing"
  | "synced"
  | "failed";

export type ConflictStrategy = "keep_server" | "keep_local" | "smart_merge";

export type OutboxMutation =
  | {
      mutationId: string;
      kind: "addCase";
      targetId: string;
      payload: Case;
      hasInitialHearing: boolean;
      createdAtIso: string;
    }
  | {
      mutationId: string;
      kind: "updateCase";
      targetId: string;
      baseUpdatedAtIso: string;
      baseFinanceUpdatedAtIso?: string;
      patch: Partial<Case>;
      createdAtIso: string;
    }
  | {
      mutationId: string;
      kind: "deleteCase";
      targetId: string;
      baseUpdatedAtIso: string;
      deletedAtIso: string;
      createdAtIso: string;
    }
  | {
      mutationId: string;
      kind: "addHearing";
      targetId: string;
      caseId: string;
      payload: Hearing;
      createdAtIso: string;
    }
  | {
      mutationId: string;
      kind: "updateHearing";
      targetId: string;
      caseId: string;
      baseUpdatedAtIso: string;
      patch: Partial<Hearing>;
      createdAtIso: string;
    }
  | {
      mutationId: string;
      kind: "deleteHearing";
      targetId: string;
      caseId: string;
      baseUpdatedAtIso: string;
      createdAtIso: string;
    };

export interface SyncCaseConflict {
  entityKind?: "case";
  id: string;
  caseId: string;
  detectedAtIso: string;
  baseUpdatedAtIso: string;
  serverCase: Case;
  localCase: Case;
  localPatch: Partial<Case>;
  mutationId: string;
}

export interface SyncHearingConflict {
  entityKind: "hearing";
  id: string;
  caseId: string;
  hearingId: string;
  caseLabel: string;
  detectedAtIso: string;
  baseUpdatedAtIso: string;
  serverHearing: Hearing | null;
  localHearing: Hearing;
  localPatch: Partial<Hearing>;
  isDelete: boolean;
  mutationId: string;
}

export interface SyncFinanceConflict {
  entityKind: "finance";
  id: string;
  caseId: string;
  caseLabel: string;
  detectedAtIso: string;
  baseUpdatedAtIso: string;
  serverFinance: CaseFinanceRecord;
  localFinance: CaseFinanceRecord;
  localPatch: { fee?: number; feesPaid?: number };
  mutationId: string;
}

export type SyncConflict = SyncCaseConflict | SyncHearingConflict | SyncFinanceConflict;

const OUTBOX_PREFIX = "advdiary-sync-outbox-v1";
const CONFLICTS_PREFIX = "advdiary-sync-conflicts-v1";
const CLOUD_CACHE_PREFIX = "advdiary-cloud-cache-v1";

export function toMs(iso?: string | null): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Detect whether a local patch actually conflicts with fields already changed on the server. */
export function hasConflictingChanges(
  serverCase: Case,
  localPatch: Partial<Case>,
  baseUpdatedAtIso: string
): boolean {
  const serverMs = toMs(serverCase.updatedAt);
  const baseMs = toMs(baseUpdatedAtIso);
  if (!baseMs || serverMs <= baseMs) return false;

  const comparableKeys: Array<keyof Case> = [
    "clientName",
    "caseName",
    "caseNumber",
    "court",
    "status",
    "clientPhone",
    "caseType",
    "oppositeParty",
    "cnrNumber",
    "stage",
    "fee",
    "feesPaid",
    "notes",
    "nextHearingDate",
    "deletedAt",
  ];

  for (const key of comparableKeys) {
    if (!(key in localPatch)) continue;
    const localVal = localPatch[key] ?? undefined;
    const serverVal = serverCase[key] ?? undefined;
    if (localVal !== serverVal) {
      return true;
    }
  }
  return false;
}

/** Merge two conflicting versions safely while preserving payment history and both notes. */
export function mergeConflictingCases(
  serverCase: Case,
  localCase: Case,
  localPatch: Partial<Case>
): Partial<Case> {
  const merged: Partial<Case> = { ...localPatch };

  // Never downgrade or lose recorded fees / payment history.
  const serverFee = typeof serverCase.fee === "number" ? serverCase.fee : 0;
  const localFee = typeof localCase.fee === "number" ? localCase.fee : 0;
  if ("fee" in localPatch || typeof serverCase.fee === "number") {
    const chosenFee = Math.max(serverFee, localFee);
    merged.fee = chosenFee > 0 || serverCase.fee === 0 || localCase.fee === 0 ? chosenFee : undefined;
  }

  const serverPaid = typeof serverCase.feesPaid === "number" ? serverCase.feesPaid : 0;
  const localPaid = typeof localCase.feesPaid === "number" ? localCase.feesPaid : 0;
  if ("feesPaid" in localPatch || typeof serverCase.feesPaid === "number") {
    const chosenPaid = Math.max(serverPaid, localPaid);
    merged.feesPaid =
      chosenPaid > 0 || serverCase.feesPaid === 0 || localCase.feesPaid === 0
        ? chosenPaid
        : undefined;
  }

  // Combine notes when both devices edited different notes rather than losing either.
  const serverNotes = (serverCase.notes || "").trim();
  const localNotes = (localPatch.notes ?? localCase.notes ?? "").trim();
  if (serverNotes && localNotes && serverNotes !== localNotes && !serverNotes.includes(localNotes)) {
    merged.notes = `${serverNotes}\n\n[Offline Edit]: ${localNotes}`.slice(0, 5000);
  } else if (serverNotes && !localNotes) {
    merged.notes = serverNotes;
  }

  // Record audit trail if both devices altered feesPaid to different amounts so neither figure is forgotten.
  if (
    "feesPaid" in localPatch &&
    typeof serverCase.feesPaid === "number" &&
    typeof localCase.feesPaid === "number" &&
    serverCase.feesPaid !== localCase.feesPaid
  ) {
    const paymentNote = `[Payment Merge Check]: Server Paid Rs.${serverCase.feesPaid.toLocaleString("en-IN")}, Offline Edit Paid Rs.${localCase.feesPaid.toLocaleString("en-IN")} (kept higher figure).`;
    const baseNote = (merged.notes || "").trim();
    if (!baseNote.includes(paymentNote)) {
      merged.notes = (baseNote ? `${baseNote}\n\n${paymentNote}` : paymentNote).slice(0, 5000);
    }
  }

  // Never silently delete a case modified on another device unless local explicitly deleted; preserve active if server updated.
  if (serverCase.deletedAt === null && localPatch.deletedAt) {
    merged.deletedAt = null;
  }

  return merged;
}

/** Detect whether a local financial patch conflicts with newer server finance data. */
export function hasConflictingFinanceChanges(
  serverFinance: CaseFinanceRecord | null,
  localPatch: { fee?: number; feesPaid?: number },
  baseFinanceUpdatedAtIso?: string
): boolean {
  if (!serverFinance) return false;
  const serverMs = toMs(serverFinance.updatedAt);
  const baseMs = toMs(baseFinanceUpdatedAtIso);

  // If the client had a confirmed server base timestamp and server has not advanced, no conflict.
  if (baseMs > 0 && serverMs > 0 && serverMs <= baseMs) return false;

  if ("fee" in localPatch && (localPatch.fee ?? undefined) !== (serverFinance.fee ?? undefined)) {
    return true;
  }
  if ("feesPaid" in localPatch && (localPatch.feesPaid ?? undefined) !== (serverFinance.feesPaid ?? undefined)) {
    return true;
  }
  return false;
}

/**
 * Determine whether a backup financial record should be written over an existing server finance record.
 * Never overwrites a confirmed server finance record with an older or equal backup.
 */
export function shouldRestoreFinanceRecord(
  serverFinance: CaseFinanceRecord | null,
  backupUpdatedAtIso: string
): boolean {
  if (!serverFinance) return true;
  const serverMs = toMs(serverFinance.updatedAt);
  const backupMs = toMs(backupUpdatedAtIso);
  if (serverMs === 0) return true;
  return backupMs > serverMs;
}

/** Merge two conflicting financial records safely by retaining the higher fee and feesPaid values. */
export function mergeConflictingFinances(
  serverFinance: CaseFinanceRecord,
  localFinance: CaseFinanceRecord,
  localPatch: { fee?: number; feesPaid?: number }
): { fee?: number; feesPaid?: number } {
  const merged: { fee?: number; feesPaid?: number } = {};
  if ("fee" in localPatch || typeof serverFinance.fee === "number") {
    const sFee = typeof serverFinance.fee === "number" ? serverFinance.fee : 0;
    const lFee = typeof localFinance.fee === "number" ? localFinance.fee : 0;
    const chosen = Math.max(sFee, lFee);
    merged.fee = chosen > 0 || serverFinance.fee === 0 || localFinance.fee === 0 ? chosen : undefined;
  }
  if ("feesPaid" in localPatch || typeof serverFinance.feesPaid === "number") {
    const sPaid = typeof serverFinance.feesPaid === "number" ? serverFinance.feesPaid : 0;
    const lPaid = typeof localFinance.feesPaid === "number" ? localFinance.feesPaid : 0;
    const chosen = Math.max(sPaid, lPaid);
    merged.feesPaid =
      chosen > 0 || serverFinance.feesPaid === 0 || localFinance.feesPaid === 0 ? chosen : undefined;
  }
  return merged;
}

export function computeNextHearingDate(caseId: string, list: Hearing[]): string | null {
  const upcoming = list
    .filter((h) => h.caseId === caseId && !h.completed && /^\d{4}-\d{2}-\d{2}$/.test(h.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  return upcoming[0]?.date || null;
}

/**
 * Fetch authoritative hearings and compute nextHearingDate.
 * Never falls back to an empty list when the fetch fails, preventing accidental null overwrites.
 */
export async function resolveNextHearingDateFromServer(
  caseId: string,
  fetchHearings: () => Promise<Hearing[]>
): Promise<string | null> {
  const serverHearings = await fetchHearings();
  return computeNextHearingDate(caseId, serverHearings);
}

/** Detect whether a local hearing update/delete conflicts with newer server changes. */
export function hasConflictingHearingChanges(
  serverHearing: Hearing | null,
  localPatch: Partial<Hearing>,
  isDelete: boolean,
  baseUpdatedAtIso: string
): boolean {
  const baseMs = toMs(baseUpdatedAtIso);
  if (!serverHearing) {
    // Another device already deleted this hearing; flag conflict if local was trying to edit it.
    return !isDelete && Boolean(baseMs);
  }
  const serverMs = toMs(serverHearing.updatedAt);
  if (!baseMs || serverMs <= baseMs) return false;

  if (isDelete) {
    // Any server edit newer than base conflicts with a stale offline deletion.
    return true;
  }

  const comparableKeys: Array<keyof Hearing> = ["date", "completed", "notes", "result"];
  for (const key of comparableKeys) {
    if (!(key in localPatch)) continue;
    const localVal = localPatch[key] ?? undefined;
    const serverVal = serverHearing[key] ?? undefined;
    if (localVal !== serverVal) {
      return true;
    }
  }
  return false;
}

/** Safely merge two conflicting hearing edits (preserves completed progress & combines notes/results). */
export function mergeConflictingHearings(
  serverHearing: Hearing,
  localHearing: Hearing,
  localPatch: Partial<Hearing>
): Partial<Hearing> {
  const merged: Partial<Hearing> = {
    date: localPatch.date || serverHearing.date,
    completed: serverHearing.completed || Boolean(localPatch.completed),
  };

  const serverNotes = (serverHearing.notes || "").trim();
  const localNotes = (localPatch.notes ?? localHearing.notes ?? "").trim();
  if (serverNotes && localNotes && serverNotes !== localNotes && !serverNotes.includes(localNotes)) {
    merged.notes = `${serverNotes}\n\n[Offline Edit]: ${localNotes}`.slice(0, 2000);
  } else if (serverNotes || localNotes) {
    merged.notes = (localNotes || serverNotes).slice(0, 2000);
  }

  const serverResult = (serverHearing.result || "").trim();
  const localResult = (localPatch.result ?? localHearing.result ?? "").trim();
  if (serverResult && localResult && serverResult !== localResult && !serverResult.includes(localResult)) {
    merged.result = `${serverResult} | ${localResult}`.slice(0, 500);
  } else if (serverResult || localResult) {
    merged.result = (localResult || serverResult).slice(0, 500);
  }

  return merged;
}

/**
 * Enqueue a mutation cleanly in memory (coalescing consecutive offline updates to the same newly added
 * or existing case when appropriate while preserving the original baseUpdatedAtIso for conflict checks).
 */
export function enqueueOutboxMutation(
  queue: OutboxMutation[],
  mutation: OutboxMutation
): OutboxMutation[] {
  if (mutation.kind === "updateCase") {
    const addIdx = queue.findIndex((m) => m.kind === "addCase" && m.targetId === mutation.targetId);
    if (addIdx >= 0) {
      const addItem = queue[addIdx] as Extract<OutboxMutation, { kind: "addCase" }>;
      const updatedQueue = [...queue];
      updatedQueue[addIdx] = {
        ...addItem,
        payload: { ...addItem.payload, ...mutation.patch, updatedAt: mutation.createdAtIso },
      };
      return updatedQueue;
    }

    const updIdx = queue.findIndex((m) => m.kind === "updateCase" && m.targetId === mutation.targetId);
    if (updIdx >= 0) {
      const prevUpd = queue[updIdx] as Extract<OutboxMutation, { kind: "updateCase" }>;
      const updatedQueue = [...queue];
      updatedQueue[updIdx] = {
        ...prevUpd,
        patch: { ...prevUpd.patch, ...mutation.patch },
        createdAtIso: mutation.createdAtIso,
      };
      return updatedQueue;
    }
  }

  if (mutation.kind === "deleteCase") {
    // If created purely offline and not yet synced, drop queued mutations for that local-only case cleanly.
    const wasOnlyLocalAdd = queue.some((m) => m.kind === "addCase" && m.targetId === mutation.targetId);
    if (wasOnlyLocalAdd) {
      return queue.filter(
        (m) => !(m.targetId === mutation.targetId || ("caseId" in m && m.caseId === mutation.targetId))
      );
    }
    const prevUpd = queue.find((m) => m.kind === "updateCase" && m.targetId === mutation.targetId) as
      | Extract<OutboxMutation, { kind: "updateCase" }>
      | undefined;
    const filtered = queue.filter((m) => !(m.kind === "updateCase" && m.targetId === mutation.targetId));
    return [
      ...filtered,
      {
        ...mutation,
        baseUpdatedAtIso: prevUpd?.baseUpdatedAtIso || mutation.baseUpdatedAtIso,
      },
    ];
  }

  if (mutation.kind === "updateHearing") {
    const addIdx = queue.findIndex((m) => m.kind === "addHearing" && m.targetId === mutation.targetId);
    if (addIdx >= 0) {
      const addItem = queue[addIdx] as Extract<OutboxMutation, { kind: "addHearing" }>;
      const updatedQueue = [...queue];
      updatedQueue[addIdx] = {
        ...addItem,
        payload: { ...addItem.payload, ...mutation.patch, updatedAt: mutation.createdAtIso },
      };
      return updatedQueue;
    }

    const updIdx = queue.findIndex((m) => m.kind === "updateHearing" && m.targetId === mutation.targetId);
    if (updIdx >= 0) {
      const prevUpd = queue[updIdx] as Extract<OutboxMutation, { kind: "updateHearing" }>;
      const updatedQueue = [...queue];
      updatedQueue[updIdx] = {
        ...prevUpd,
        patch: { ...prevUpd.patch, ...mutation.patch },
        createdAtIso: mutation.createdAtIso,
      };
      return updatedQueue;
    }
  }

  if (mutation.kind === "deleteHearing") {
    const wasLocalHearing = queue.some((m) => m.kind === "addHearing" && m.targetId === mutation.targetId);
    if (wasLocalHearing) {
      return queue.filter((m) => m.targetId !== mutation.targetId);
    }
    const prevUpd = queue.find((m) => m.kind === "updateHearing" && m.targetId === mutation.targetId) as
      | Extract<OutboxMutation, { kind: "updateHearing" }>
      | undefined;
    const filtered = queue.filter((m) => !(m.kind === "updateHearing" && m.targetId === mutation.targetId));
    return [
      ...filtered,
      {
        ...mutation,
        baseUpdatedAtIso: prevUpd?.baseUpdatedAtIso || mutation.baseUpdatedAtIso,
      },
    ];
  }

  return [...queue, mutation];
}

/** Apply pending outbox mutations on top of base Firestore/cached cases and hearings for instant UI continuity. */
export function applyOutboxOverlay(
  baseCases: Case[],
  baseHearings: Hearing[],
  outbox: OutboxMutation[]
): { cases: Case[]; hearings: Hearing[] } {
  if (outbox.length === 0) return { cases: baseCases, hearings: baseHearings };

  const caseMap = new Map(baseCases.map((c) => [c.id, { ...c }]));
  const hearingMap = new Map(baseHearings.map((h) => [h.id, { ...h }]));

  const affectedHearingCases = new Set<string>();
  const explicitNextDateCases = new Set<string>();

  for (const m of outbox) {
    if (m.kind === "addCase") {
      caseMap.set(m.payload.id, { ...m.payload });
      if (m.hasInitialHearing && m.payload.nextHearingDate) {
        const hId = makeInitialHearingId(m.payload.id, m.payload.nextHearingDate);
        if (!hearingMap.has(hId)) {
          hearingMap.set(hId, {
            id: hId,
            ownerId: m.payload.ownerId,
            caseId: m.payload.id,
            date: m.payload.nextHearingDate,
            completed: false,
            createdAt: m.createdAtIso,
            updatedAt: m.createdAtIso,
          });
        }
      }
    } else if (m.kind === "updateCase") {
      const existing = caseMap.get(m.targetId);
      if ("nextHearingDate" in m.patch) {
        explicitNextDateCases.add(m.targetId);
      }
      if (existing) {
        caseMap.set(m.targetId, {
          ...existing,
          ...m.patch,
          updatedAt: m.createdAtIso,
        });
      }
    } else if (m.kind === "deleteCase") {
      const existing = caseMap.get(m.targetId);
      if (existing) {
        caseMap.set(m.targetId, { ...existing, deletedAt: m.deletedAtIso, updatedAt: m.deletedAtIso });
      }
    } else if (m.kind === "addHearing") {
      const targetId = normalizeOutboxHearingTargetId(m.caseId, m.targetId);
      hearingMap.set(targetId, { ...m.payload, id: targetId });
      affectedHearingCases.add(m.caseId);
    } else if (m.kind === "updateHearing") {
      const targetId = normalizeOutboxHearingTargetId(m.caseId, m.targetId);
      const existing = hearingMap.get(targetId);
      if (existing) {
        hearingMap.set(targetId, { ...existing, ...m.patch, id: targetId, updatedAt: m.createdAtIso });
      }
      affectedHearingCases.add(m.caseId);
    } else if (m.kind === "deleteHearing") {
      const targetId = normalizeOutboxHearingTargetId(m.caseId, m.targetId);
      hearingMap.delete(targetId);
      affectedHearingCases.add(m.caseId);
    }
  }

  for (const caseId of affectedHearingCases) {
    if (explicitNextDateCases.has(caseId)) continue;
    const c = caseMap.get(caseId);
    if (!c || c.deletedAt) continue;
    const nextDate =
      [...hearingMap.values()]
        .filter((h) => h.caseId === caseId && !h.completed)
        .sort((a, b) => a.date.localeCompare(b.date))[0]?.date ?? null;
    caseMap.set(caseId, { ...c, nextHearingDate: nextDate });
  }

  return {
    cases: [...caseMap.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    hearings: [...hearingMap.values()],
  };
}

export function loadOutbox(uid: string): OutboxMutation[] {
  if (!uid) return [];
  try {
    const raw = localStorage.getItem(`${OUTBOX_PREFIX}:${uid}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as OutboxMutation[]) : [];
  } catch {
    return [];
  }
}

export function saveOutbox(uid: string, queue: OutboxMutation[]): void {
  if (!uid) return;
  try {
    localStorage.setItem(`${OUTBOX_PREFIX}:${uid}`, JSON.stringify(queue));
  } catch {
    // Ignore quota errors
  }
}

export function loadConflicts(uid: string): SyncConflict[] {
  if (!uid) return [];
  try {
    const raw = localStorage.getItem(`${CONFLICTS_PREFIX}:${uid}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as SyncConflict[]) : [];
  } catch {
    return [];
  }
}

export function saveConflicts(uid: string, list: SyncConflict[]): boolean {
  if (!uid) return false;
  try {
    const key = `${CONFLICTS_PREFIX}:${uid}`;
    const encoded = JSON.stringify(list);
    localStorage.setItem(key, encoded);
    return localStorage.getItem(key) === encoded;
  } catch {
    return false;
  }
}

export const RECEIPT_RETENTION_POLICY = "preserve_indefinitely_until_safe_cleanup" as const;
export const MAX_AUTO_REPLAY_AGE_DAYS = 90;
export const MAX_AUTO_REPLAY_AGE_MS = MAX_AUTO_REPLAY_AGE_DAYS * 24 * 60 * 60 * 1000;

/**
 * Determine whether an offline outbox mutation has exceeded the maximum automatic replay
 * age and must be held for manual recovery review instead of silent automatic replay.
 */
export function isOutboxMutationExpiredForAutoReplay(createdAtIso: string, nowMs: number): boolean {
  const createdMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs > MAX_AUTO_REPLAY_AGE_MS;
}

function extractTimestampParts(value: unknown): { seconds: number; nanoseconds: number } | null {
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.seconds === "number" &&
    typeof obj.nanoseconds === "number" &&
    Number.isInteger(obj.seconds) &&
    Number.isInteger(obj.nanoseconds)
  ) {
    return { seconds: obj.seconds, nanoseconds: obj.nanoseconds };
  }
  if (
    typeof obj._seconds === "number" &&
    typeof obj._nanoseconds === "number" &&
    Number.isInteger(obj._seconds) &&
    Number.isInteger(obj._nanoseconds)
  ) {
    return { seconds: obj._seconds, nanoseconds: obj._nanoseconds };
  }
  return null;
}

/**
 * Value-based Firestore Timestamp equality (uses Timestamp.isEqual() when present,
 * otherwise exact integer seconds + nanoseconds — NEVER JS `===` object identity).
 */
export function areFirestoreTimestampsEqual(a: unknown, b: unknown): boolean {
  if (!a || !b) return false;
  if (typeof (a as { isEqual?: unknown }).isEqual === "function") {
    try {
      return Boolean((a as { isEqual: (other: unknown) => boolean }).isEqual(b));
    } catch {
      return false;
    }
  }
  const aParts = extractTimestampParts(a);
  const bParts = extractTimestampParts(b);
  if (aParts && bParts) {
    return aParts.seconds === bParts.seconds && aParts.nanoseconds === bParts.nanoseconds;
  }
  if (typeof a === "string" && typeof b === "string" && a.length > 0) {
    return a === b;
  }
  return false;
}

/**
 * Determine whether an interrupted completed-hearing restore operation can safely apply
 * its completion update without overwriting independent user edits, reopenings, or
 * a different restore operation.
 */
export function canSafelyCompleteRestoredHearing(
  rawDocData: Record<string, unknown> | null,
  pendingRecord: PendingCompletionRecord,
  receiptExists: boolean
): { safe: true } | { safe: false; reason: string; retirePendingRecord: boolean } {
  if (receiptExists) {
    return {
      safe: false,
      reason: "Restore completion receipt already committed.",
      retirePendingRecord: true,
    };
  }
  if (!rawDocData) {
    return {
      safe: false,
      reason: "Restored hearing document no longer exists on server.",
      retirePendingRecord: true,
    };
  }
  if (rawDocData.completed !== false) {
    return {
      safe: false,
      reason: "Hearing is already completed or modified.",
      retirePendingRecord: true,
    };
  }
  if (
    rawDocData.caseId !== pendingRecord.caseId ||
    rawDocData.date !== pendingRecord.expectedDate ||
    (rawDocData.notes ?? undefined) !== (pendingRecord.expectedNotes ?? undefined)
  ) {
    return {
      safe: false,
      reason: "Hearing fields differ from expected restore baseline (independent edit or different restore).",
      retirePendingRecord: true,
    };
  }
  if (
    typeof rawDocData.createdByUid === "string" &&
    (rawDocData.createdByUid !== pendingRecord.actorUid ||
      (typeof rawDocData.updatedByUid === "string" && rawDocData.updatedByUid !== pendingRecord.actorUid))
  ) {
    return {
      safe: false,
      reason: "Hearing was created or modified by another actor.",
      retirePendingRecord: true,
    };
  }
  if (!areFirestoreTimestampsEqual(rawDocData.createdAt, rawDocData.updatedAt)) {
    return {
      safe: false,
      reason: "Server updatedAt differs from createdAt (hearing edited or reopened after restore create).",
      retirePendingRecord: true,
    };
  }
  return { safe: true };
}

/**
 * Trusted cleanup predicate for mutation receipts.
 * Because the server cannot observe offline devices' pending outbox queues, receipts
 * must NEVER be auto-deleted unless an explicit bounded-replay policy is active
 * AND no pending/offline/restore work remains anywhere in the workspace.
 */
export function isReceiptEligibleForTrustedCleanup(
  createdAtValue: unknown,
  nowMs: number,
  hasPendingOutboxOrRestoreWork: boolean,
  explicitSafeCleanupApproved = false
): boolean {
  if (!explicitSafeCleanupApproved || hasPendingOutboxOrRestoreWork) return false;
  const tsParts = extractTimestampParts(createdAtValue);
  let createdMs: number | null = null;
  if (tsParts) {
    createdMs = tsParts.seconds * 1000 + Math.floor(tsParts.nanoseconds / 1_000_000);
  } else if (typeof createdAtValue === "string") {
    const parsed = Date.parse(createdAtValue);
    if (Number.isFinite(parsed)) createdMs = parsed;
  }
  if (createdMs === null) return false;
  return nowMs - createdMs >= MAX_AUTO_REPLAY_AGE_MS;
}

export function loadCloudCache(uid: string): CloudSnapshotCache {
  if (!uid) return { cases: [], hearings: [], savedAtIso: "" };
  try {
    const raw = localStorage.getItem(`${CLOUD_CACHE_PREFIX}:${uid}`);
    if (!raw) return { cases: [], hearings: [], savedAtIso: "" };
    const parsed = JSON.parse(raw) as Partial<CloudSnapshotCache>;
    return {
      cases: Array.isArray(parsed.cases) ? parsed.cases : [],
      hearings: Array.isArray(parsed.hearings) ? parsed.hearings : [],
      savedAtIso: typeof parsed.savedAtIso === "string" ? parsed.savedAtIso : "",
    };
  } catch {
    return { cases: [], hearings: [], savedAtIso: "" };
  }
}

export function saveCloudCache(uid: string, cases: Case[], hearings: Hearing[]): void {
  if (!uid) return;
  try {
    localStorage.setItem(
      `${CLOUD_CACHE_PREFIX}:${uid}`,
      JSON.stringify({ cases, hearings, savedAtIso: new Date().toISOString() })
    );
  } catch {
    // Ignore quota errors
  }
}

export interface ReplayActorMeta {
  uid: string;
  name: string;
  role: "senior" | "junior";
}

export interface HearingUpdatedActivityPayload {
  caseId: string;
  action: "hearing_updated";
  summary: string;
  actorUid: string;
  actorName: string;
  actorRole: "senior" | "junior";
  createdAt: unknown;
}

export function buildHearingUpdatedActivity(
  caseId: string,
  patch: Partial<Hearing>,
  serverHearingDate: string,
  actor: ReplayActorMeta,
  createdAt: unknown
): HearingUpdatedActivityPayload {
  const safeActorName = (actor.name.trim() || "Advocate").slice(0, 100);
  const rawSummary = patch.completed
    ? `Marked hearing (${serverHearingDate}) completed`
    : `Updated hearing (${patch.date || serverHearingDate})`;
  return {
    caseId,
    action: "hearing_updated",
    summary: rawSummary.slice(0, 300),
    actorUid: actor.uid,
    actorName: safeActorName,
    actorRole: actor.role,
    createdAt,
  };
}

export interface UpdateHearingReplayTxArgs {
  caseId: string;
  patch: Partial<Hearing>;
  baseUpdatedAtIso: string;
  actor: ReplayActorMeta;
  createdAt: unknown;
  getReceiptExists: () => Promise<boolean>;
  getServerHearing: () => Promise<Hearing | null>;
  updateHearing: (serverHearing: Hearing) => void;
  setReceipt: () => void;
  setActivity: (payload: HearingUpdatedActivityPayload) => void;
  onConflict: (serverHearing: Hearing | null) => Error;
}

export type UpdateHearingReplayResult = "committed" | "skipped_duplicate" | "missing";

export async function replayUpdateHearingTransaction(
  args: UpdateHearingReplayTxArgs
): Promise<UpdateHearingReplayResult> {
  // Always perform reads before any write to satisfy Firestore transaction rules.
  const [receiptExists, serverHearing] = await Promise.all([
    args.getReceiptExists(),
    args.getServerHearing(),
  ]);
  if (receiptExists) return "skipped_duplicate";
  if (!serverHearing) {
    if (hasConflictingHearingChanges(null, args.patch, false, args.baseUpdatedAtIso)) {
      throw args.onConflict(null);
    }
    return "missing";
  }
  if (hasConflictingHearingChanges(serverHearing, args.patch, false, args.baseUpdatedAtIso)) {
    throw args.onConflict(serverHearing);
  }
  args.updateHearing(serverHearing);
  args.setReceipt();
  args.setActivity(
    buildHearingUpdatedActivity(
      args.caseId,
      args.patch,
      serverHearing.date,
      args.actor,
      args.createdAt
    )
  );
  return "committed";
}

export interface LegacyCaseFinanceTxArgs {
  getCaseDoc: () => Promise<Record<string, unknown> | null>;
  getFinanceDoc: () => Promise<Record<string, unknown> | null>;
  writeFinanceDoc: (patch: { fee?: number; feesPaid?: number }, merge: boolean) => void;
  clearLegacyCaseFields: () => void;
}

export type LegacyCaseFinanceMigrationResult =
  | "missing_case"
  | "no_legacy_fields"
  | "migrated"
  | "backfilled"
  | "cleaned_stale_only";

/**
 * Atomically migrate legacy fee/feesPaid fields from cases/{caseId} to caseFinances/{caseId}
 * inside a single Firestore transaction without ever overwriting existing caseFinances values.
 */
export async function migrateLegacyCaseFinanceTransaction(
  args: LegacyCaseFinanceTxArgs
): Promise<LegacyCaseFinanceMigrationResult> {
  // Perform all reads before any write to satisfy Firestore transaction rules.
  const [caseData, financeData] = await Promise.all([
    args.getCaseDoc(),
    args.getFinanceDoc(),
  ]);
  if (!caseData) return "missing_case";

  const hasLegacyFeeField = "fee" in caseData && caseData.fee !== undefined;
  const hasLegacyFeesPaidField = "feesPaid" in caseData && caseData.feesPaid !== undefined;
  if (!hasLegacyFeeField && !hasLegacyFeesPaidField) return "no_legacy_fields";

  const legacyFee =
    typeof caseData.fee === "number" && Number.isFinite(caseData.fee) ? caseData.fee : undefined;
  const legacyFeesPaid =
    typeof caseData.feesPaid === "number" && Number.isFinite(caseData.feesPaid)
      ? caseData.feesPaid
      : undefined;

  if (!financeData) {
    const initialPatch: { fee?: number; feesPaid?: number } = {};
    if (legacyFee !== undefined) initialPatch.fee = legacyFee;
    if (legacyFeesPaid !== undefined) initialPatch.feesPaid = legacyFeesPaid;
    if (Object.keys(initialPatch).length > 0) {
      args.writeFinanceDoc(initialPatch, false);
    }
    args.clearLegacyCaseFields();
    return "migrated";
  }

  const backfillPatch: { fee?: number; feesPaid?: number } = {};
  if (financeData.fee === undefined && legacyFee !== undefined) {
    backfillPatch.fee = legacyFee;
  }
  if (financeData.feesPaid === undefined && legacyFeesPaid !== undefined) {
    backfillPatch.feesPaid = legacyFeesPaid;
  }

  const hasBackfill = Object.keys(backfillPatch).length > 0;
  if (hasBackfill) {
    args.writeFinanceDoc(backfillPatch, true);
  }
  args.clearLegacyCaseFields();
  return hasBackfill ? "backfilled" : "cleaned_stale_only";
}

export interface ScopedSlice<T> {
  scopeKey: string;
  data: T;
}

/**
 * Resolve workspace-scoped data synchronously on render so records from a previous
 * workspace scope are masked immediately before async snapshots or effects run.
 */
export function resolveScopedData<T>(
  slice: ScopedSlice<T>,
  activeScopeKey: string,
  emptyValue: T
): T {
  if (!activeScopeKey || slice.scopeKey !== activeScopeKey) {
    return emptyValue;
  }
  return slice.data;
}

/**
 * Determine whether an async callback for a captured scope is still valid for the
 * currently active scope.
 */
export function isScopeCallbackValid(
  callbackScopeKey: string,
  activeScopeKey: string | null | undefined,
  cancelled: boolean
): boolean {
  return !cancelled && Boolean(callbackScopeKey) && callbackScopeKey === activeScopeKey;
}

/**
 * Merge hydrated cache data into a scope-tagged array slice only when that scope
 * does not already have live records. Records from a prior scope never block hydration.
 */
export function mergeScopedCacheArray<T>(
  prev: ScopedSlice<T[]>,
  targetScopeKey: string,
  cachedItems: T[]
): ScopedSlice<T[]> {
  if (prev.scopeKey === targetScopeKey && prev.data.length > 0) {
    return prev;
  }
  return { scopeKey: targetScopeKey, data: cachedItems };
}

/**
 * Merge authoritative server `caseFinances` records with active cases and pending
 * offline outbox financial mutations for complete Senior backup exports.
 */
export function mergeCasesWithFinancesForBackup(
  activeCases: Case[],
  serverFinancesMap: Record<string, CaseFinanceRecord>,
  outbox: OutboxMutation[]
): Case[] {
  const merged = new Map<string, Case>();
  for (const c of activeCases) {
    const fin = serverFinancesMap[c.id];
    merged.set(c.id, {
      ...c,
      fee: fin && fin.fee !== undefined ? fin.fee : c.fee,
      feesPaid: fin && fin.feesPaid !== undefined ? fin.feesPaid : c.feesPaid,
    });
  }

  for (const m of outbox) {
    if (m.kind === "addCase") {
      const existing = merged.get(m.payload.id);
      if (existing) {
        merged.set(m.payload.id, {
          ...existing,
          ...(m.payload.fee !== undefined ? { fee: m.payload.fee } : {}),
          ...(m.payload.feesPaid !== undefined ? { feesPaid: m.payload.feesPaid } : {}),
        });
      }
    } else if (m.kind === "updateCase") {
      const existing = merged.get(m.targetId);
      if (existing) {
        const next: Case = { ...existing };
        if ("fee" in m.patch) next.fee = m.patch.fee;
        if ("feesPaid" in m.patch) next.feesPaid = m.patch.feesPaid;
        merged.set(m.targetId, next);
      }
    }
  }

  return [...merged.values()];
}

/**
 * Permit offline Senior backup export only when the active workspace has a ready,
 * server-confirmed full finance collection snapshot in memory.
 */
export function canExportOfflineSeniorFinances(
  financesStatus: string,
  financesServerConfirmed: boolean
): boolean {
  return financesStatus === "ready" && financesServerConfirmed;
}

/** Reject backup export when unresolved sync conflicts exist so neither version is silently discarded. */
export function assertNoUnresolvedBackupConflicts(conflicts: SyncConflict[]): void {
  if (conflicts.length > 0) {
    throw new Error(
      `Resolve ${conflicts.length} pending sync conflict${conflicts.length === 1 ? "" : "s"} before exporting a backup so neither version is silently discarded.`
    );
  }
}

/**
 * Permit offline complete backup export only when all required workspace collections
 * have been confirmed from the server during the current session without revocation.
 */
export function canExportOfflineCompleteBackup({
  workspaceRole,
  casesServerConfirmed,
  hearingsServerConfirmed,
  financesStatus,
  financesServerConfirmed,
}: {
  workspaceRole: "senior" | "junior";
  casesServerConfirmed: boolean;
  hearingsServerConfirmed: boolean;
  financesStatus: string;
  financesServerConfirmed: boolean;
}): boolean {
  if (!casesServerConfirmed || !hearingsServerConfirmed) return false;
  if (workspaceRole === "senior") {
    return canExportOfflineSeniorFinances(financesStatus, financesServerConfirmed);
  }
  return true;
}

/**
 * Build a complete, conflict-checked backup payload from authoritative collection snapshots
 * and pending outbox mutations, independent of paginated UI state.
 */
export function prepareCompleteWorkspaceBackupPayload({
  serverCases,
  serverHearings,
  serverFinancesMap,
  outbox,
  conflicts,
  isSenior,
}: {
  serverCases: Case[];
  serverHearings: Hearing[];
  serverFinancesMap: Record<string, CaseFinanceRecord>;
  outbox: OutboxMutation[];
  conflicts: SyncConflict[];
  isSenior: boolean;
}): { cases: Case[]; hearings: Hearing[] } {
  assertNoUnresolvedBackupConflicts(conflicts);

  const baseCasesWithRole = isSenior
    ? serverCases.map((c) => {
        const fin = serverFinancesMap[c.id];
        if (!fin) return c;
        return {
          ...c,
          fee: fin.fee !== undefined ? fin.fee : c.fee,
          feesPaid: fin.feesPaid !== undefined ? fin.feesPaid : c.feesPaid,
        };
      })
    : serverCases.map((c) => ({ ...c, fee: undefined, feesPaid: undefined }));

  const overlaid = applyOutboxOverlay(baseCasesWithRole, serverHearings, outbox);
  const activeCases = overlaid.cases
    .filter((c) => !c.deletedAt)
    .map((c) => (isSenior ? c : { ...c, fee: undefined, feesPaid: undefined }));
  const activeCaseIds = new Set(activeCases.map((c) => c.id));
  const activeHearings = overlaid.hearings.filter((h) => activeCaseIds.has(h.caseId));

  return { cases: activeCases, hearings: activeHearings };
}

export const BACKUP_SYNC_CHANGED_ERROR =
  "Synchronization changed while the backup was being prepared. Please wait for sync to finish and export again.";

/**
 * Validate that workspace scope and outbox/conflict synchronization state remained
 * stable across async backup capture boundaries.
 */
export function assertConsistentBackupCaptureWindow({
  expectedScopeKey,
  activeScopeKey,
  isFlushingBefore,
  isFlushingAfter,
  epochBefore,
  epochAfter,
}: {
  expectedScopeKey: string;
  activeScopeKey: string | null | undefined;
  isFlushingBefore: boolean;
  isFlushingAfter: boolean;
  epochBefore: number;
  epochAfter: number;
}): void {
  if (!expectedScopeKey || activeScopeKey !== expectedScopeKey) {
    throw new Error("Workspace changed while the backup was being prepared. Export cancelled.");
  }
  if (isFlushingBefore || isFlushingAfter || epochBefore !== epochAfter) {
    throw new Error(BACKUP_SYNC_CHANGED_ERROR);
  }
}

export const DEFAULT_CASES_PAGE_SIZE = 50;
export const MAX_CASES_PAGE_SIZE = 50;

export interface CasesPageCursor<TSnap = unknown> {
  scopeKey: string;
  snapshot: TSnap;
}

export interface CasesPageResult<TCursor = CasesPageCursor<unknown>> {
  cases: Case[];
  nextCursor: TCursor | null;
  hasMore: boolean;
  fromCache: boolean;
  scopeKey: string;
}

export interface CaseByIdResult {
  caseData: Case | null;
  fromCache: boolean;
  scopeKey: string;
}

/** Validate and clamp requested case page size to [1, MAX_CASES_PAGE_SIZE]. */
export function normalizeCasesPageSize(pageSize?: number): number {
  if (pageSize === undefined) return DEFAULT_CASES_PAGE_SIZE;
  if (typeof pageSize !== "number" || !Number.isInteger(pageSize) || pageSize < 1) {
    throw new Error(`Page size must be a positive integer (1-${MAX_CASES_PAGE_SIZE}).`);
  }
  return Math.min(pageSize, MAX_CASES_PAGE_SIZE);
}

/** Reject pagination cursors belonging to a different workspace scope. */
export function assertCasesPageCursorScope<TSnap>(
  cursor: CasesPageCursor<TSnap>,
  activeScopeKey: string
): void {
  if (!activeScopeKey || !cursor || cursor.scopeKey !== activeScopeKey) {
    throw new Error("Pagination cursor belongs to a different workspace. Restart from the first page.");
  }
}

export interface FirestoreCursorSnapshotLike {
  exists?: () => boolean;
  ref?: {
    parent?: {
      path?: string;
    } | null;
  } | null;
}

/** Validate that a pagination cursor snapshot belongs to the active workspace's cases collection. */
export function assertCasesPageCursorCollectionPath(
  snapshot: unknown,
  expectedCollectionPath: string
): void {
  if (!expectedCollectionPath || !snapshot || typeof snapshot !== "object") {
    throw new Error("Invalid pagination cursor snapshot. Restart from the first page.");
  }
  const snap = snapshot as FirestoreCursorSnapshotLike;
  if (typeof snap.exists === "function" && !snap.exists()) {
    throw new Error("Invalid pagination cursor snapshot. Restart from the first page.");
  }
  const parentPath = snap.ref?.parent?.path;
  if (typeof parentPath !== "string" || parentPath !== expectedCollectionPath) {
    throw new Error("Pagination cursor does not belong to the active workspace cases collection.");
  }
}

/** Verify workspace scope and role did not change while an async case query was in flight. */
export function assertActiveScopeAndRole(args: {
  expectedScopeKey: string;
  activeScopeKey: string | null;
  expectedRole: WorkspaceRole;
  activeRole: WorkspaceRole;
}): void {
  if (!args.expectedScopeKey || args.activeScopeKey !== args.expectedScopeKey) {
    throw new Error("Workspace changed while loading case data.");
  }
  if (args.activeRole !== args.expectedRole) {
    throw new Error("Workspace role changed while loading case data.");
  }
}

/** Return a shallow copy of a Case with legacy financial fields removed without mutating the input. */
export function stripLegacyCaseFees(caseRecord: Case): Case {
  const copy: Case = { ...caseRecord };
  delete copy.fee;
  delete copy.feesPaid;
  return copy;
}

/** Validate a direct case document ID before issuing a targeted getDoc(). */
export function validateCaseLookupId(caseId: string): string {
  if (typeof caseId !== "string") {
    throw new Error("Invalid case ID.");
  }
  const trimmed = caseId.trim();
  if (!trimmed || trimmed.includes("/")) {
    throw new Error("Invalid case ID.");
  }
  return trimmed;
}

/** Assemble a paginated cases result using a real document cursor and limit(pageSize) semantics. */
export function buildCasesPageResult<TSnap>(args: {
  cases: Case[];
  docSnapshots: readonly TSnap[];
  pageSize: number;
  fromCache: boolean;
  scopeKey: string;
}): CasesPageResult<CasesPageCursor<TSnap>> {
  const hasMore = args.docSnapshots.length === args.pageSize;
  const lastSnap =
    hasMore && args.docSnapshots.length > 0
      ? args.docSnapshots[args.docSnapshots.length - 1]
      : null;
  return {
    cases: args.cases,
    nextCursor: lastSnap ? { scopeKey: args.scopeKey, snapshot: lastSnap } : null,
    hasMore,
    fromCache: args.fromCache,
    scopeKey: args.scopeKey,
  };
}

export interface ReconcileCaseWithOutboxResult {
  caseData: Case | null;
  isDeleted: boolean;
  unresolvedConflicts: SyncConflict[];
}

export interface ApplyOutboxToCasesPageResult {
  cases: Case[];
  removedIds: string[];
  unresolvedConflicts: SyncConflict[];
}

function applySingleCaseMutationStep(args: {
  caseId: string;
  current: Case | null;
  mutation: OutboxMutation;
  hearingMap: Map<string, Hearing>;
  affectedHearingCases: Set<string>;
  explicitNextDateCases: Set<string>;
  allowAddCase: boolean;
}): Case | null {
  const { caseId, mutation: m, hearingMap, affectedHearingCases, explicitNextDateCases, allowAddCase } = args;
  let current = args.current;

  if (m.kind === "addCase") {
    if (allowAddCase && m.payload.id === caseId) {
      current = { ...m.payload };
      if (m.hasInitialHearing && m.payload.nextHearingDate) {
        const hId = makeInitialHearingId(m.payload.id, m.payload.nextHearingDate);
        if (!hearingMap.has(hId)) {
          hearingMap.set(hId, {
            id: hId,
            ownerId: m.payload.ownerId,
            caseId: m.payload.id,
            date: m.payload.nextHearingDate,
            completed: false,
            createdAt: m.createdAtIso,
            updatedAt: m.createdAtIso,
          });
        }
      }
    }
  } else if (m.kind === "updateCase" && m.targetId === caseId) {
    if ("nextHearingDate" in m.patch) {
      explicitNextDateCases.add(caseId);
    }
    if (current) {
      const isExplicitRestore = "deletedAt" in m.patch && m.patch.deletedAt === null;
      const merged: Case = {
        ...current,
        ...m.patch,
        updatedAt: m.createdAtIso,
      };
      // Prevent non-restore updates from accidentally clearing an existing deletedAt marker.
      if (current.deletedAt && !isExplicitRestore) {
        merged.deletedAt = current.deletedAt;
      }
      current = merged;
    }
  } else if (m.kind === "deleteCase" && m.targetId === caseId) {
    if (current) {
      current = {
        ...current,
        deletedAt: m.deletedAtIso,
        updatedAt: m.deletedAtIso,
      };
    }
  } else if (m.kind === "addHearing" && m.caseId === caseId) {
    const targetId = normalizeOutboxHearingTargetId(m.caseId, m.targetId);
    hearingMap.set(targetId, { ...m.payload, id: targetId });
    affectedHearingCases.add(caseId);
  } else if (m.kind === "updateHearing" && m.caseId === caseId) {
    const targetId = normalizeOutboxHearingTargetId(m.caseId, m.targetId);
    const existing = hearingMap.get(targetId);
    if (existing) {
      hearingMap.set(targetId, { ...existing, ...m.patch, id: targetId, updatedAt: m.createdAtIso });
    }
    affectedHearingCases.add(caseId);
  } else if (m.kind === "deleteHearing" && m.caseId === caseId) {
    const targetId = normalizeOutboxHearingTargetId(m.caseId, m.targetId);
    hearingMap.delete(targetId);
    affectedHearingCases.add(caseId);
  }

  return current;
}

function recomputeNextHearingDateFromMap(caseId: string, hearingMap: Map<string, Hearing>): string | null {
  return (
    [...hearingMap.values()]
      .filter((h) => h.caseId === caseId && !h.completed)
      .sort((a, b) => a.date.localeCompare(b.date))[0]?.date ?? null
  );
}

/** Reconcile a single fetched case (or offline addCase) with pending outbox mutations without mutating inputs. */
export function reconcileCaseWithOutbox(args: {
  caseId: string;
  serverCase: Case | null;
  baseHearings?: readonly Hearing[];
  outbox: readonly OutboxMutation[];
  conflicts?: readonly SyncConflict[];
  isSenior: boolean;
  expectedScopeKey?: string;
  activeScopeKey?: string | null;
}): ReconcileCaseWithOutboxResult {
  if (args.expectedScopeKey !== undefined && args.activeScopeKey !== args.expectedScopeKey) {
    throw new Error("Workspace changed while reconciling case.");
  }

  const cleanId = validateCaseLookupId(args.caseId);
  let current: Case | null = args.serverCase ? { ...args.serverCase } : null;
  const hearingMap = new Map<string, Hearing>(
    (args.baseHearings ?? [])
      .filter((h) => h.caseId === cleanId)
      .map((h) => [h.id, { ...h }])
  );
  const affectedHearingCases = new Set<string>();
  const explicitNextDateCases = new Set<string>();

  for (const m of args.outbox) {
    current = applySingleCaseMutationStep({
      caseId: cleanId,
      current,
      mutation: m,
      hearingMap,
      affectedHearingCases,
      explicitNextDateCases,
      allowAddCase: true,
    });
  }

  if (current && !current.deletedAt && affectedHearingCases.has(cleanId) && !explicitNextDateCases.has(cleanId)) {
    current = {
      ...current,
      nextHearingDate: recomputeNextHearingDateFromMap(cleanId, hearingMap),
    };
  }

  const unresolvedConflicts = (args.conflicts ?? []).filter((c) => c.caseId === cleanId);
  const isDeleted = Boolean(current?.deletedAt);
  if (!current || isDeleted) {
    return {
      caseData: null,
      isDeleted,
      unresolvedConflicts,
    };
  }

  return {
    caseData: args.isSenior ? current : stripLegacyCaseFees(current),
    isDeleted: false,
    unresolvedConflicts,
  };
}

/**
 * Reconcile an already-fetched Firestore page with pending outbox mutations in place.
 * Does not insert un-fetched addCase records into arbitrary pages or re-sort globally.
 */
export function applyOutboxOverlayToCasesPage(args: {
  pageCases: readonly Case[];
  baseHearings?: readonly Hearing[];
  outbox: readonly OutboxMutation[];
  conflicts?: readonly SyncConflict[];
  isSenior: boolean;
  expectedScopeKey?: string;
  activeScopeKey?: string | null;
}): ApplyOutboxToCasesPageResult {
  if (args.expectedScopeKey !== undefined && args.activeScopeKey !== args.expectedScopeKey) {
    throw new Error("Workspace changed while reconciling cases page.");
  }

  const pageIds = new Set(args.pageCases.map((c) => c.id));
  const hearingMap = new Map<string, Hearing>(
    (args.baseHearings ?? [])
      .filter((h) => pageIds.has(h.caseId))
      .map((h) => [h.id, { ...h }])
  );
  const affectedHearingCases = new Set<string>();
  const explicitNextDateCases = new Set<string>();
  const caseMap = new Map<string, Case>(args.pageCases.map((c) => [c.id, { ...c }]));

  for (const m of args.outbox) {
    const targetCaseId =
      m.kind === "addCase" || m.kind === "updateCase" || m.kind === "deleteCase"
        ? m.targetId
        : m.caseId;
    if (!pageIds.has(targetCaseId)) continue;

    const updated = applySingleCaseMutationStep({
      caseId: targetCaseId,
      current: caseMap.get(targetCaseId) ?? null,
      mutation: m,
      hearingMap,
      affectedHearingCases,
      explicitNextDateCases,
      allowAddCase: false,
    });
    if (updated) {
      caseMap.set(targetCaseId, updated);
    }
  }

  const cases: Case[] = [];
  const removedIds: string[] = [];

  for (const original of args.pageCases) {
    let resolved = caseMap.get(original.id) ?? { ...original };
    if (!resolved.deletedAt && affectedHearingCases.has(original.id) && !explicitNextDateCases.has(original.id)) {
      resolved = {
        ...resolved,
        nextHearingDate: recomputeNextHearingDateFromMap(original.id, hearingMap),
      };
    }
    if (resolved.deletedAt) {
      removedIds.push(original.id);
      continue;
    }
    cases.push(args.isSenior ? resolved : stripLegacyCaseFees(resolved));
  }

  const unresolvedConflicts = (args.conflicts ?? []).filter((c) => pageIds.has(c.caseId));
  return {
    cases,
    removedIds,
    unresolvedConflicts,
  };
}

export type CaseFallbackResultState =
  | {
      status: "ready";
      caseId: string;
      scopeKey: string;
      retryNonce: number;
      caseData: Case | null;
    }
  | {
      status: "error";
      caseId: string;
      scopeKey: string;
      retryNonce: number;
      errorMessage: string;
    };

export interface ResolvedCaseDetailState {
  phase: "loading" | "ready" | "not_found" | "error";
  caseData: Case | null;
  errorMessage: string | null;
  shouldFetchFallback: boolean;
}

/** Resolve CaseDetailPage state by preferring synchronous storeCase and validating fallback scope/caseId/retryNonce. */
export function resolveCaseDetailState(args: {
  caseId: string;
  activeScopeKey: string;
  retryNonce: number;
  storeCase: Case | undefined;
  fallbackState: CaseFallbackResultState | null;
  isSenior: boolean;
}): ResolvedCaseDetailState {
  if (!args.caseId) {
    return {
      phase: "loading",
      caseData: null,
      errorMessage: null,
      shouldFetchFallback: false,
    };
  }

  if (args.storeCase && !args.storeCase.deletedAt) {
    return {
      phase: "ready",
      caseData: args.isSenior ? args.storeCase : stripLegacyCaseFees(args.storeCase),
      errorMessage: null,
      shouldFetchFallback: false,
    };
  }

  if (!args.activeScopeKey) {
    return {
      phase: "loading",
      caseData: null,
      errorMessage: null,
      shouldFetchFallback: false,
    };
  }

  const matchesCurrentRequest =
    args.fallbackState !== null &&
    args.fallbackState.caseId === args.caseId &&
    args.fallbackState.scopeKey === args.activeScopeKey &&
    args.fallbackState.retryNonce === args.retryNonce;

  if (!matchesCurrentRequest || !args.fallbackState) {
    return {
      phase: "loading",
      caseData: null,
      errorMessage: null,
      shouldFetchFallback: true,
    };
  }

  if (args.fallbackState.status === "error") {
    return {
      phase: "error",
      caseData: null,
      errorMessage: args.fallbackState.errorMessage,
      shouldFetchFallback: false,
    };
  }

  if (!args.fallbackState.caseData || args.fallbackState.caseData.deletedAt) {
    return {
      phase: "not_found",
      caseData: null,
      errorMessage: null,
      shouldFetchFallback: false,
    };
  }

  return {
    phase: "ready",
    caseData: args.isSenior
      ? args.fallbackState.caseData
      : stripLegacyCaseFees(args.fallbackState.caseData),
    errorMessage: null,
    shouldFetchFallback: false,
  };
}

export const DEFAULT_CASE_READ_MAX_ATTEMPTS = 3;
export const CASE_READ_CONSISTENCY_ERROR =
  "Case data changed while loading. Please retry.";

/**
 * Execute a bounded consistent single-case read across Firestore + outbox.
 * Discards and retries if syncMutationEpoch or flush state changes mid-read.
 */
export async function readConsistentCaseWithRetry(args: {
  caseId: string;
  baseHearings?: readonly Hearing[];
  conflicts?: readonly SyncConflict[];
  expectedScopeKey: string;
  getActiveScopeKey: () => string | null;
  getEpoch: () => number;
  isFlushing?: () => boolean;
  readServerCase: () => Promise<{ serverCase: Case | null; fromCache: boolean }>;
  readOutbox: () => Promise<OutboxMutation[]>;
  assertScopeAndRole: () => { isSenior: boolean };
  maxAttempts?: number;
}): Promise<{ caseData: Case | null; fromCache: boolean; attempts: number }> {
  const maxAttempts = args.maxAttempts ?? DEFAULT_CASE_READ_MAX_ATTEMPTS;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const epochBefore = args.getEpoch();
    const flushingBefore = args.isFlushing ? args.isFlushing() : false;

    const { serverCase, fromCache } = await args.readServerCase();
    const freshOutbox = await args.readOutbox();
    const { isSenior } = args.assertScopeAndRole();

    const flushingAfter = args.isFlushing ? args.isFlushing() : false;
    const epochAfter = args.getEpoch();

    if (!flushingBefore && !flushingAfter && epochBefore === epochAfter) {
      const reconciled = reconcileCaseWithOutbox({
        caseId: args.caseId,
        serverCase,
        baseHearings: args.baseHearings,
        outbox: freshOutbox,
        conflicts: args.conflicts,
        isSenior,
        expectedScopeKey: args.expectedScopeKey,
        activeScopeKey: args.getActiveScopeKey(),
      });
      return {
        caseData: reconciled.caseData,
        fromCache,
        attempts: attempt,
      };
    }
  }

  throw new Error(CASE_READ_CONSISTENCY_ERROR);
}

export const PERMISSION_DENIED_SESSION_MESSAGE =
  "Your sign-in session expired or lacks permission. Please sign out and sign in again.";

export const LISTENER_SYNC_ERROR_MESSAGE =
  "Could not sync data. Check your connection and reload.";

export function isFirestorePermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code =
    "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code.toLowerCase()
      : "";
  if (code === "permission-denied" || code === "firestore/permission-denied") {
    return true;
  }
  const message =
    "message" in error && typeof (error as { message?: unknown }).message === "string"
      ? (error as { message: string }).message.toLowerCase()
      : "";
  return (
    message.includes("permission-denied") ||
    message.includes("missing or insufficient permissions")
  );
}

export function classifyFirestoreListenerError(error: unknown): {
  isPermissionDenied: boolean;
  message: string;
} {
  const isPermissionDenied = isFirestorePermissionDeniedError(error);
  return {
    isPermissionDenied,
    message: isPermissionDenied
      ? PERMISSION_DENIED_SESSION_MESSAGE
      : LISTENER_SYNC_ERROR_MESSAGE,
  };
}

export interface OneShotAuthRefreshGuard {
  tryRefreshOnce: (
    refreshFn: () => Promise<unknown>
  ) => Promise<{ attemptedNow: boolean; refreshed: boolean }>;
  hasAttempted: () => boolean;
  reset: () => void;
}

/**
 * Coordinates at most one forced ID-token refresh per auth generation/error cycle
 * so permission-denied listeners can recover once without infinite retry loops.
 */
export function createOneShotAuthRefreshGuard(): OneShotAuthRefreshGuard {
  let attempted = false;
  let inFlight: Promise<boolean> | null = null;

  return {
    async tryRefreshOnce(refreshFn) {
      if (inFlight) {
        const refreshed = await inFlight;
        return { attemptedNow: false, refreshed };
      }
      if (attempted) {
        return { attemptedNow: false, refreshed: false };
      }
      attempted = true;
      inFlight = (async () => {
        try {
          await refreshFn();
          return true;
        } catch {
          return false;
        } finally {
          inFlight = null;
        }
      })();
      const refreshed = await inFlight;
      return { attemptedNow: true, refreshed };
    },
    hasAttempted() {
      return attempted;
    },
    reset() {
      attempted = false;
      inFlight = null;
    },
  };
}

export interface ReadPermissionDeniedRecoveryDeps {
  error: unknown;
  guard: OneShotAuthRefreshGuard;
  initiatingUid: string | null;
  getCurrentUid: () => string | null;
  refreshToken: () => Promise<unknown>;
  isFinance?: boolean;
  onAuthRecovery?: () => void;
  onFinanceRetry?: () => void;
  onSessionError: (message: string) => void;
  onNonPermissionError?: () => void;
}

export type ReadPermissionDeniedOutcome =
  | "non_permission_error"
  | "stale_user"
  | "refreshed_primary"
  | "refreshed_concurrent"
  | "session_error";

/**
 * Coordinates one-shot forced token refresh for read listeners, ensuring concurrent
 * callers share a successful refresh without falling through to session-error state,
 * and discarding callbacks if the signed-in user changed or signed out mid-flight.
 */
export async function runReadPermissionDeniedRecovery(
  deps: ReadPermissionDeniedRecoveryDeps
): Promise<ReadPermissionDeniedOutcome> {
  if (!isFirestorePermissionDeniedError(deps.error)) {
    deps.onNonPermissionError?.();
    return "non_permission_error";
  }

  if (!deps.initiatingUid) {
    if (deps.getCurrentUid() === deps.initiatingUid) {
      deps.onSessionError(PERMISSION_DENIED_SESSION_MESSAGE);
    }
    return "session_error";
  }

  const { attemptedNow, refreshed } = await deps.guard.tryRefreshOnce(deps.refreshToken);

  if (deps.getCurrentUid() !== deps.initiatingUid) {
    return "stale_user";
  }

  if (refreshed) {
    if (attemptedNow) {
      deps.onAuthRecovery?.();
    }
    if (deps.isFinance) {
      deps.onFinanceRetry?.();
    }
    return attemptedNow ? "refreshed_primary" : "refreshed_concurrent";
  }

  deps.onSessionError(PERMISSION_DENIED_SESSION_MESSAGE);
  return "session_error";
}

export interface MutationWriteOutcome {
  queuedOffline: boolean;
}

export function getWriteSuccessToastContent(
  kind: "fees" | "case_delete",
  outcome?: MutationWriteOutcome,
  clientName?: string
): {
  type: "success" | "warning";
  title: string;
  description?: string;
} {
  const queuedOffline = Boolean(outcome?.queuedOffline);
  if (kind === "fees") {
    if (queuedOffline) {
      return {
        type: "warning",
        title: "Fees saved locally (pending sync)",
        description: clientName
          ? `${clientName}'s fee changes are queued locally and will sync when online.`
          : "Fee changes are queued locally and will sync when online.",
      };
    }
    return {
      type: "success",
      title: "Fees saved",
      description: clientName
        ? `${clientName}'s fees were updated.`
        : "Fees were updated.",
    };
  }

  if (queuedOffline) {
    return {
      type: "warning",
      title: "Case removed locally (pending sync)",
      description: "Case deletion is queued locally and will sync when online.",
    };
  }
  return {
    type: "success",
    title: "Case Deleted",
  };
}
