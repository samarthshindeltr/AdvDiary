import type { Case, CaseFinanceRecord, Hearing } from "./types";
import type { CloudSnapshotCache } from "./cloud-cache";
export {
  loadCloudCacheAsync,
  saveCloudCacheAsync,
  type CloudCacheLoadResult,
  type CloudCacheSaveResult,
  type CloudSnapshotCache,
} from "./cloud-cache";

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

  for (const m of outbox) {
    if (m.kind === "addCase") {
      caseMap.set(m.payload.id, { ...m.payload });
      if (m.hasInitialHearing && m.payload.nextHearingDate) {
        const hId = `initial-${m.payload.nextHearingDate}`;
        if (!hearingMap.has(hId)) {
          hearingMap.set(hId, {
            id: hId,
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
      hearingMap.set(m.payload.id, { ...m.payload });
    } else if (m.kind === "updateHearing") {
      const existing = hearingMap.get(m.targetId);
      if (existing) {
        hearingMap.set(m.targetId, { ...existing, ...m.patch, updatedAt: m.createdAtIso });
      }
    } else if (m.kind === "deleteHearing") {
      hearingMap.delete(m.targetId);
    }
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

export function saveConflicts(uid: string, list: SyncConflict[]): void {
  if (!uid) return;
  try {
    localStorage.setItem(`${CONFLICTS_PREFIX}:${uid}`, JSON.stringify(list));
  } catch {
    // Ignore quota errors
  }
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
