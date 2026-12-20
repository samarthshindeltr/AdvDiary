import { format } from "date-fns";
import { normalizeHearingId } from "./hearing-id";
import type { Case, Hearing } from "./types";

export const BACKUP_FORMAT = "advdiary-backup-v1" as const;
const BACKUP_META_KEY = "advdiary-backup-meta-v1";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface BackupDataEnvelope {
  format: typeof BACKUP_FORMAT;
  exportedAt: string;
  accountLabel: string;
  workspaceId?: string;
  counts: {
    cases: number;
    hearings: number;
  };
  checksumSha256: string;
  cases: Case[];
  hearings: Hearing[];
}

export interface VerifiedBackup {
  exportedAt: string;
  accountLabel: string;
  workspaceId?: string;
  checksumSha256: string;
  checksumVerified: boolean;
  cases: Case[];
  hearings: Hearing[];
}

export type BackupWorkspaceCompatibility =
  | { status: "matched" }
  | { status: "mismatch"; message: string }
  | { status: "legacy_unverified"; message: string };

export interface RestorePlan {
  casesToAdd: Case[];
  casesToUpdate: Case[];
  casesSkippedNewer: number;
  hearingsToAdd: Hearing[];
  hearingsToUpdate: Hearing[];
  hearingsSkippedNewer: number;
  mergedCases: Case[];
  mergedHearings: Hearing[];
}

export interface RestoreProgress {
  phase: "preparing" | "cases" | "hearings" | "done";
  totalItems: number;
  completedItems: number;
  casesAdded: number;
  casesUpdated: number;
  casesPreserved: number;
  hearingsAdded: number;
  hearingsUpdated: number;
  hearingsPreserved: number;
  failedCount: number;
}

export interface RestoreSummary {
  casesAdded: number;
  casesUpdated: number;
  casesPreserved: number;
  hearingsAdded: number;
  hearingsUpdated: number;
  hearingsPreserved: number;
  failedCount?: number;
}

export interface BackupReminderInfo {
  lastBackupAt: string | null;
  lastBackupCaseCount: number | null;
  isDue: boolean;
}

/** Strip legacy hearing time or transient fields before serializing backup payloads. */
function normalizeCaseRecord(raw: Record<string, unknown>): Case {
  const fee =
    typeof raw.fee === "number" && Number.isFinite(raw.fee) && raw.fee >= 0 && raw.fee <= 1_000_000_000
      ? raw.fee
      : undefined;
  const feesPaid =
    typeof raw.feesPaid === "number" &&
    Number.isFinite(raw.feesPaid) &&
    raw.feesPaid >= 0 &&
    raw.feesPaid <= 1_000_000_000
      ? raw.feesPaid
      : undefined;

  return {
    id: String(raw.id),
    clientName: String(raw.clientName).trim().slice(0, 200),
    caseName: typeof raw.caseName === "string" && raw.caseName.trim() ? raw.caseName.trim().slice(0, 200) : undefined,
    caseNumber: String(raw.caseNumber).trim().slice(0, 100),
    court: String(raw.court).trim().slice(0, 200),
    status: raw.status === "Closed" ? "Closed" : "Active",
    clientPhone: typeof raw.clientPhone === "string" && raw.clientPhone.trim() ? raw.clientPhone.trim().slice(0, 20) : undefined,
    caseType: typeof raw.caseType === "string" && raw.caseType.trim() ? raw.caseType.trim().slice(0, 100) : undefined,
    oppositeParty:
      typeof raw.oppositeParty === "string" && raw.oppositeParty.trim()
        ? raw.oppositeParty.trim().slice(0, 200)
        : undefined,
    cnrNumber: typeof raw.cnrNumber === "string" && raw.cnrNumber.trim() ? raw.cnrNumber.trim().slice(0, 50) : undefined,
    stage: typeof raw.stage === "string" && raw.stage.trim() ? raw.stage.trim().slice(0, 100) : undefined,
    fee,
    feesPaid,
    notes: typeof raw.notes === "string" && raw.notes.trim() ? raw.notes.trim().slice(0, 5000) : undefined,
    nextHearingDate:
      typeof raw.nextHearingDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.nextHearingDate)
        ? raw.nextHearingDate
        : null,
    ownerId: typeof raw.ownerId === "string" ? raw.ownerId : "",
    members: {},
    memberIds: [],
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
    deletedAt: null,
  };
}

function normalizeHearingRecord(raw: Record<string, unknown>): Hearing {
  const ownerId =
    typeof raw.ownerId === "string" && raw.ownerId.trim() ? raw.ownerId.trim() : undefined;
  const time =
    typeof raw.time === "string" && raw.time.trim() ? raw.time.trim().slice(0, 20) : undefined;
  return {
    id: String(raw.id),
    ...(ownerId ? { ownerId } : {}),
    caseId: String(raw.caseId),
    date: String(raw.date),
    ...(time ? { time } : {}),
    notes: typeof raw.notes === "string" && raw.notes.trim() ? raw.notes.trim().slice(0, 2000) : undefined,
    result: typeof raw.result === "string" && raw.result.trim() ? raw.result.trim().slice(0, 500) : undefined,
    completed: Boolean(raw.completed),
    ...(typeof raw.createdByUid === "string" ? { createdByUid: raw.createdByUid } : {}),
    ...(typeof raw.createdByName === "string" ? { createdByName: raw.createdByName } : {}),
    ...(typeof raw.updatedByUid === "string" ? { updatedByUid: raw.updatedByUid } : {}),
    ...(typeof raw.updatedByName === "string" ? { updatedByName: raw.updatedByName } : {}),
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
  };
}

export async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    return "unavailable-non-secure-context";
  }
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

let lastBackupBaseStamp = "";
let sameStampSeq = 0;

/** Build a sanitized, collision-resistant backup filename scoped by workspace and timestamp. */
export function buildBackupFilename(workspaceId?: string, now: Date = new Date()): string {
  const safeWs = (workspaceId || "").trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 8) || "ws";
  const baseStamp = format(now, "yyyy-MM-dd-HHmmss-SSS");
  if (baseStamp === lastBackupBaseStamp) {
    sameStampSeq += 1;
  } else {
    lastBackupBaseStamp = baseStamp;
    sameStampSeq = 0;
  }
  const suffix = sameStampSeq > 0 ? `-${sameStampSeq}` : "";
  return `advdiary-backup-${safeWs}-${baseStamp}${suffix}.json`;
}

/** Validate whether a parsed backup's workspaceId matches the active workspace. */
export function validateBackupWorkspaceCompatibility(
  backupWorkspaceId: string | undefined,
  currentWorkspaceId: string
): BackupWorkspaceCompatibility {
  const cleanBackupWs = typeof backupWorkspaceId === "string" ? backupWorkspaceId.trim() : "";
  const cleanCurrentWs = typeof currentWorkspaceId === "string" ? currentWorkspaceId.trim() : "";
  if (!cleanBackupWs) {
    return {
      status: "legacy_unverified",
      message:
        "This older backup does not record a workspace ID, so its original workspace cannot be verified. Confirm explicitly before merging.",
    };
  }
  if (!cleanCurrentWs || cleanBackupWs !== cleanCurrentWs) {
    return {
      status: "mismatch",
      message:
        "This backup belongs to a different workspace and cannot be restored into the current workspace.",
    };
  }
  return { status: "matched" };
}

/** Build a complete verified JSON backup covering active & closed cases, client info, fees, and hearings. */
export async function buildBackupFile({
  cases,
  hearings,
  accountLabel,
  workspaceId,
}: {
  cases: Case[];
  hearings: Hearing[];
  accountLabel: string;
  workspaceId?: string;
}): Promise<{ json: string; filename: string; counts: { cases: number; hearings: number } }> {
  const activeCases = cases
    .filter((c) => !c.deletedAt)
    .map((c) => normalizeCaseRecord(c as unknown as Record<string, unknown>));
  const activeCaseIds = new Set(activeCases.map((c) => c.id));
  const activeHearings = hearings
    .filter((h) => activeCaseIds.has(h.caseId) && /^\d{4}-\d{2}-\d{2}$/.test(h.date))
    .map((h) => normalizeHearingRecord(h as unknown as Record<string, unknown>));

  const canonicalData = JSON.stringify({ cases: activeCases, hearings: activeHearings });
  const checksumSha256 = await sha256Hex(canonicalData);
  if (checksumSha256 === "unavailable-non-secure-context") {
    throw new Error(
      "Cannot export verified backup in an insecure browser context (SHA-256 unavailable). Open the app over HTTPS or localhost."
    );
  }
  const exportedAt = new Date().toISOString();
  const cleanWorkspaceId = typeof workspaceId === "string" && workspaceId.trim() ? workspaceId.trim() : undefined;

  const envelope: BackupDataEnvelope = {
    format: BACKUP_FORMAT,
    exportedAt,
    accountLabel,
    ...(cleanWorkspaceId ? { workspaceId: cleanWorkspaceId } : {}),
    counts: {
      cases: activeCases.length,
      hearings: activeHearings.length,
    },
    checksumSha256,
    cases: activeCases,
    hearings: activeHearings,
  };

  return {
    json: JSON.stringify(envelope, null, 2),
    filename: buildBackupFilename(cleanWorkspaceId),
    counts: envelope.counts,
  };
}

/** Parse and validate an imported AdvDiary backup JSON file before confirmation/restore. */
export async function parseAndVerifyBackupFile(rawText: string): Promise<VerifiedBackup> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("The selected file is not valid JSON.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Backup file structure is invalid.");
  }

  const record = parsed as Record<string, unknown>;
  if (record.format !== BACKUP_FORMAT) {
    throw new Error("Unsupported backup format. Please choose an AdvDiary v1 backup JSON file.");
  }
  if (!Array.isArray(record.cases) || !Array.isArray(record.hearings)) {
    throw new Error("Backup file is missing cases or hearings arrays.");
  }

  const normalizedCases: Case[] = [];
  const seenCaseIds = new Set<string>();
  for (const item of record.cases) {
    if (!item || typeof item !== "object") {
      throw new Error("Backup contains an invalid case entry.");
    }
    const c = item as Record<string, unknown>;
    if (
      typeof c.id !== "string" ||
      !c.id.trim() ||
      typeof c.clientName !== "string" ||
      !c.clientName.trim() ||
      typeof c.caseNumber !== "string" ||
      !c.caseNumber.trim() ||
      typeof c.court !== "string" ||
      !c.court.trim()
    ) {
      throw new Error("One or more cases in the backup are missing required identifiers.");
    }
    const caseId = c.id.trim();
    if (seenCaseIds.has(caseId)) {
      throw new Error("Backup file contains duplicate case IDs and cannot be restored safely.");
    }
    seenCaseIds.add(caseId);
    for (const feeKey of ["fee", "feesPaid"] as const) {
      const val = c[feeKey];
      if (val !== undefined && val !== null) {
        if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 1_000_000_000) {
          throw new Error(`Case "${String(c.clientName)}" contains an invalid ${feeKey} amount.`);
        }
      }
    }
    normalizedCases.push(normalizeCaseRecord(c));
  }

  const caseIdSet = new Set(normalizedCases.map((c) => c.id));
  const normalizedHearings: Hearing[] = [];
  const seenHearingIds = new Set<string>();
  for (const item of record.hearings) {
    if (!item || typeof item !== "object") {
      throw new Error("Backup contains an invalid hearing entry.");
    }
    const h = item as Record<string, unknown>;
    if (
      typeof h.id !== "string" ||
      !h.id.trim() ||
      typeof h.caseId !== "string" ||
      !caseIdSet.has(h.caseId) ||
      typeof h.date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(h.date)
    ) {
      throw new Error("One or more hearings in the backup have invalid dates or missing case references.");
    }
    const hearingId = h.id.trim();
    if (seenHearingIds.has(hearingId)) {
      throw new Error("Backup file contains duplicate hearing IDs and cannot be restored safely.");
    }
    seenHearingIds.add(hearingId);
    normalizedHearings.push(normalizeHearingRecord(h));
  }

  if (typeof record.checksumSha256 !== "string" || !record.checksumSha256.trim()) {
    throw new Error("Backup file is missing its SHA-256 integrity checksum.");
  }
  if (record.checksumSha256 === "unavailable-non-secure-context") {
    throw new Error(
      "Backup integrity could not be verified (checksum unavailable during export). Export a new backup over HTTPS or localhost."
    );
  }

  const expected = await sha256Hex(JSON.stringify({ cases: normalizedCases, hearings: normalizedHearings }));
  if (expected === "unavailable-non-secure-context") {
    throw new Error(
      "Cannot verify backup SHA-256 checksum in an insecure browser context. Open the app over HTTPS or localhost."
    );
  }
  if (expected !== record.checksumSha256) {
    throw new Error("Backup integrity check failed (checksum mismatch). The file may have been modified or corrupted.");
  }

  const backupWorkspaceId =
    typeof record.workspaceId === "string" && record.workspaceId.trim()
      ? record.workspaceId.trim()
      : undefined;

  return {
    exportedAt: typeof record.exportedAt === "string" ? record.exportedAt : new Date().toISOString(),
    accountLabel: typeof record.accountLabel === "string" ? record.accountLabel : "Unknown account",
    ...(backupWorkspaceId ? { workspaceId: backupWorkspaceId } : {}),
    checksumSha256: record.checksumSha256,
    checksumVerified: true,
    cases: normalizedCases,
    hearings: normalizedHearings,
  };
}

function toTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Plan a conflict-safe merge restore:
 * - Restores missing or soft-deleted records.
 * - Updates existing records ONLY when the backup copy has a strictly newer updatedAt timestamp.
 * - Preserves existing newer records and unrelated cases untouched.
 */
export function planBackupRestore({
  existingCases,
  existingHearings,
  backupCases,
  backupHearings,
}: {
  existingCases: Case[];
  existingHearings: Hearing[];
  backupCases: Case[];
  backupHearings: Hearing[];
}): RestorePlan {
  const existingCaseMap = new Map(existingCases.map((c) => [c.id, c]));
  const existingHearingMap = new Map(existingHearings.map((h) => [h.id, h]));

  const casesToAdd: Case[] = [];
  const casesToUpdate: Case[] = [];
  let casesSkippedNewer = 0;

  for (const bCase of backupCases) {
    const existing = existingCaseMap.get(bCase.id);
    if (!existing) {
      casesToAdd.push(bCase);
      continue;
    }
    if (existing.deletedAt || toTimestampMs(bCase.updatedAt) > toTimestampMs(existing.updatedAt)) {
      casesToUpdate.push({
        ...existing,
        ...bCase,
        ownerId: existing.ownerId || bCase.ownerId,
        members: existing.members || {},
        memberIds: existing.memberIds || [],
        createdAt: existing.createdAt || bCase.createdAt,
        deletedAt: null,
      });
    } else {
      casesSkippedNewer += 1;
    }
  }

  const hearingsToAdd: Hearing[] = [];
  const hearingsToUpdate: Hearing[] = [];
  let hearingsSkippedNewer = 0;

  for (const bHearing of backupHearings) {
    const norm = normalizeHearingId(bHearing.caseId, bHearing.id, bHearing.date);
    if (!norm.ok) {
      hearingsSkippedNewer += 1;
      continue;
    }
    const normalizedHearing: Hearing =
      norm.canonicalId === bHearing.id ? bHearing : { ...bHearing, id: norm.canonicalId };
    const existing = existingHearingMap.get(normalizedHearing.id);
    if (!existing) {
      hearingsToAdd.push(normalizedHearing);
      continue;
    }
    if (toTimestampMs(normalizedHearing.updatedAt) > toTimestampMs(existing.updatedAt)) {
      hearingsToUpdate.push({
        ...existing,
        ...normalizedHearing,
        createdAt: existing.createdAt || normalizedHearing.createdAt,
      });
    } else {
      hearingsSkippedNewer += 1;
    }
  }

  const mergedCaseMap = new Map(existingCaseMap);
  for (const c of casesToAdd) mergedCaseMap.set(c.id, c);
  for (const c of casesToUpdate) mergedCaseMap.set(c.id, c);

  const mergedHearingMap = new Map(existingHearingMap);
  for (const h of hearingsToAdd) mergedHearingMap.set(h.id, h);
  for (const h of hearingsToUpdate) mergedHearingMap.set(h.id, h);

  return {
    casesToAdd,
    casesToUpdate,
    casesSkippedNewer,
    hearingsToAdd,
    hearingsToUpdate,
    hearingsSkippedNewer,
    mergedCases: [...mergedCaseMap.values()],
    mergedHearings: [...mergedHearingMap.values()],
  };
}

export function getBackupReminderInfo(): BackupReminderInfo {
  try {
    const raw = localStorage.getItem(BACKUP_META_KEY);
    if (!raw) return { lastBackupAt: null, lastBackupCaseCount: null, isDue: true };
    const parsed = JSON.parse(raw) as { lastBackupAt?: string; lastBackupCaseCount?: number };
    const lastAt = typeof parsed.lastBackupAt === "string" ? parsed.lastBackupAt : null;
    const lastMs = toTimestampMs(lastAt);
    return {
      lastBackupAt: lastAt,
      lastBackupCaseCount:
        typeof parsed.lastBackupCaseCount === "number" ? parsed.lastBackupCaseCount : null,
      isDue: !lastAt || Date.now() - lastMs >= SEVEN_DAYS_MS,
    };
  } catch {
    return { lastBackupAt: null, lastBackupCaseCount: null, isDue: true };
  }
}

export function recordBackupCompleted(caseCount: number): BackupReminderInfo {
  const now = new Date().toISOString();
  try {
    localStorage.setItem(
      BACKUP_META_KEY,
      JSON.stringify({ lastBackupAt: now, lastBackupCaseCount: caseCount })
    );
  } catch {
    // Ignore restricted storage contexts
  }
  return { lastBackupAt: now, lastBackupCaseCount: caseCount, isDue: false };
}
