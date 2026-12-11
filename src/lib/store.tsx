"use client";
import {
  createContext, useContext, useState, useEffect, useCallback, useMemo, useRef,
  type ReactNode
} from 'react';
import {
  collection, doc, getDocs, limit, onSnapshot, onSnapshotsInSync, setDoc, updateDoc,
  query, orderBy, serverTimestamp, Timestamp, writeBatch, runTransaction, deleteField,
  waitForPendingWrites, type Unsubscribe
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/lib/auth';
import { toast } from '@/components/ui/toast';
import {
  planBackupRestore,
  type RestoreProgress,
  type RestoreSummary,
  type VerifiedBackup,
} from './backup';
import {
  applyOutboxOverlay,
  enqueueOutboxMutation,
  hasConflictingChanges,
  hasConflictingFinanceChanges,
  hasConflictingHearingChanges,
  loadCloudCacheAsync,
  loadConflicts,
  loadOutbox,
  mergeConflictingCases,
  mergeConflictingFinances,
  mergeConflictingHearings,
  resolveNextHearingDateFromServer,
  saveCloudCacheAsync,
  saveConflicts,
  saveOutbox,
  shouldRestoreFinanceRecord,
  toMs,
  type ConflictStrategy,
  type OutboxMutation,
  type SyncCaseConflict,
  type SyncConflict,
  type SyncFinanceConflict,
  type SyncHearingConflict,
  type SyncStatusKind,
} from './sync';
import {
  acceptJuniorInvitation,
  ensureOwnWorkspaceInitialized,
  subscribeToIncomingInvitations,
  subscribeToOwnMembership,
  subscribeToUserWorkspaceLink,
  switchToOwnSeniorWorkspace,
} from './workspace';
import type {
  Case,
  CaseActivityEntry,
  CaseFinanceRecord,
  Hearing,
  UserWorkspaceLink,
  WorkspaceInvitation,
  WorkspaceMember,
  WorkspaceRole,
} from './types';

class ConflictDetectedError extends Error {
  serverCase: Case;
  constructor(serverCase: Case) {
    super('A newer edit from another session was detected on the server.');
    this.name = 'ConflictDetectedError';
    this.serverCase = serverCase;
  }
}

class HearingConflictDetectedError extends Error {
  serverHearing: Hearing | null;
  constructor(serverHearing: Hearing | null) {
    super('A newer hearing edit from another session was detected on the server.');
    this.name = 'HearingConflictDetectedError';
    this.serverHearing = serverHearing;
  }
}

class FinanceConflictDetectedError extends Error {
  serverFinance: CaseFinanceRecord;
  constructor(serverFinance: CaseFinanceRecord) {
    super('A newer fee/payment edit from another session was detected on the server.');
    this.name = 'FinanceConflictDetectedError';
    this.serverFinance = serverFinance;
  }
}

// ── helpers ──────────────────────────────────────────────────────────────────
function genId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).substr(2, 9) + Date.now().toString(36);
}

function nowISO() { return new Date().toISOString(); }

function isOfflineBrowser(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

function getFirestoreErrorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : '';
}

function isNetworkUnavailableError(error: unknown): boolean {
  const code = getFirestoreErrorCode(error);
  return code === 'unavailable' || code === 'deadline-exceeded' || isOfflineBrowser();
}

function formatSyncErrorMessage(error: unknown): string {
  const code = getFirestoreErrorCode(error);
  if (code === 'permission-denied') {
    return 'Firestore rejected the write (permission-denied). Verify your signed-in account and deployed Firestore rules.';
  }
  if (code === 'deadline-exceeded') {
    return 'Firestore request timed out. Changes will retry when connection stabilizes.';
  }
  if (code === 'unavailable') {
    return 'Firestore is temporarily unavailable. Check your connection and retry.';
  }
  return error instanceof Error ? error.message : 'Synchronization paused. Check connection and retry.';
}

/** Convert Firestore Timestamp or string to ISO string safely; returns "" when serverTimestamp is still pending. */
function toConfirmedServerISO(val: unknown): string {
  if (!val) return '';
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return '';
}

/** Convert Firestore Timestamp or string to ISO string safely */
function toISO(val: unknown): string {
  const confirmed = toConfirmedServerISO(val);
  return confirmed || nowISO();
}

/** Deserialise a raw Firestore doc into a typed Case */
function docToCase(id: string, data: Record<string, unknown>, hasPendingWrites = false): Case {
  return {
    id,
    clientName: (data.clientName as string) || '',
    caseName: data.caseName as string | undefined,
    caseNumber: (data.caseNumber as string) || '',
    court: (data.court as string) || '',
    status: (data.status as 'Active' | 'Closed') || 'Active',
    clientPhone: data.clientPhone as string | undefined,
    caseType: data.caseType as string | undefined,
    oppositeParty: data.oppositeParty as string | undefined,
    cnrNumber: data.cnrNumber as string | undefined,
    stage: data.stage as string | undefined,
    fee: typeof data.fee === 'number' && Number.isFinite(data.fee) ? data.fee : undefined,
    feesPaid: typeof data.feesPaid === 'number' && Number.isFinite(data.feesPaid) ? data.feesPaid : undefined,
    notes: data.notes as string | undefined,
    nextHearingDate: (data.nextHearingDate as string | null) ?? null,
    ownerId: (data.ownerId as string) || '',
    members: (data.members as Record<string, string>) || {},
    memberIds: (data.memberIds as string[]) || [],
    createdByUid: data.createdByUid as string | undefined,
    createdByName: data.createdByName as string | undefined,
    createdByRole: data.createdByRole as WorkspaceRole | undefined,
    updatedByUid: data.updatedByUid as string | undefined,
    updatedByName: data.updatedByName as string | undefined,
    updatedByRole: data.updatedByRole as WorkspaceRole | undefined,
    createdAt: toISO(data.createdAt),
    updatedAt: hasPendingWrites ? '' : toConfirmedServerISO(data.updatedAt),
    deletedAt: (data.deletedAt as string | null) ?? null,
  };
}

/** Deserialise a raw Firestore doc into a typed Hearing */
function docToHearing(id: string, data: Record<string, unknown>): Hearing {
  return {
    id,
    caseId: (data.caseId as string) || '',
    date: (data.date as string) || '',
    notes: data.notes as string | undefined,
    result: data.result as string | undefined,
    completed: Boolean(data.completed),
    createdByUid: data.createdByUid as string | undefined,
    createdByName: data.createdByName as string | undefined,
    updatedByUid: data.updatedByUid as string | undefined,
    updatedByName: data.updatedByName as string | undefined,
    createdAt: toISO(data.createdAt),
    updatedAt: toISO(data.updatedAt),
  };
}

function docToCaseFinance(id: string, data: Record<string, unknown>, hasPendingWrites = false): CaseFinanceRecord {
  return {
    caseId: (data.caseId as string) || id,
    fee: typeof data.fee === 'number' && Number.isFinite(data.fee) ? data.fee : undefined,
    feesPaid: typeof data.feesPaid === 'number' && Number.isFinite(data.feesPaid) ? data.feesPaid : undefined,
    // Keep "" while serverTimestamp() is pending or unconfirmed so local clocks never masquerade as server versions
    updatedAt: hasPendingWrites ? '' : toConfirmedServerISO(data.updatedAt),
  };
}

function docToCaseActivity(id: string, data: Record<string, unknown>): CaseActivityEntry {
  return {
    id,
    caseId: (data.caseId as string) || '',
    action: (data.action as CaseActivityEntry['action']) || 'case_updated',
    summary: (data.summary as string) || '',
    actorUid: (data.actorUid as string) || '',
    actorName: (data.actorName as string) || 'Advocate',
    actorRole: data.actorRole === 'junior' ? 'junior' : 'senior',
    createdAt: toISO(data.createdAt),
  };
}

// ── Firestore paths ───────────────────────────────────────────────────────────
const casesCol = (workspaceId: string) => collection(db, 'users', workspaceId, 'cases');
const caseDoc  = (workspaceId: string, caseId: string) => doc(db, 'users', workspaceId, 'cases', caseId);
const hearingsCol = (workspaceId: string, caseId: string) =>
  collection(db, 'users', workspaceId, 'cases', caseId, 'hearings');
const hearingDoc = (workspaceId: string, caseId: string, hId: string) =>
  doc(db, 'users', workspaceId, 'cases', caseId, 'hearings', hId);
const caseFinancesCol = (workspaceId: string) => collection(db, 'users', workspaceId, 'caseFinances');
const caseFinanceDoc = (workspaceId: string, caseId: string) => doc(db, 'users', workspaceId, 'caseFinances', caseId);
const caseActivityCol = (workspaceId: string) => collection(db, 'users', workspaceId, 'caseActivity');
const caseActivityDoc = (workspaceId: string, activityId: string) => doc(db, 'users', workspaceId, 'caseActivity', activityId);

// ── Context types ─────────────────────────────────────────────────────────────
interface StoreCtx {
  cases: Case[];
  hearings: Hearing[];
  loaded: boolean;
  workspaceId: string;
  workspaceRole: WorkspaceRole;
  workspaceName: string;
  incomingInvitations: WorkspaceInvitation[];
  acceptInvitation: (invite: WorkspaceInvitation) => Promise<void>;
  leaveWorkspace: () => Promise<void>;
  getCaseActivity: (caseId: string) => CaseActivityEntry[];
  isOnline: boolean;
  justCameOnline: boolean;
  syncStatus: SyncStatusKind;
  syncError: string | null;
  pendingCount: number;
  conflicts: SyncConflict[];
  retrySync: () => Promise<void>;
  resolveConflict: (conflictId: string, strategy: ConflictStrategy) => Promise<void>;
  addCase: (d: Partial<Case>) => Promise<Case>;
  ensureInitialHearing: (caseId: string, date: string) => Promise<void>;
  updateCase: (id: string, d: Partial<Case>) => Promise<void>;
  deleteCase: (id: string) => Promise<void>;
  getCase: (id: string) => Case | undefined;
  getCaseHearings: (caseId: string) => Hearing[];
  addHearing: (d: Partial<Hearing> & { caseId: string; date: string }) => Promise<Hearing>;
  updateHearing: (id: string, d: Partial<Hearing>) => Promise<void>;
  deleteHearing: (caseId: string, id: string) => Promise<void>;
  restoreBackup: (
    backup: VerifiedBackup,
    onProgress?: (progress: RestoreProgress) => void
  ) => Promise<RestoreSummary>;
}

const Ctx = createContext<StoreCtx | null>(null);

interface ActorMeta {
  uid: string;
  name: string;
  role: WorkspaceRole;
}

function splitCasePatch(d: Partial<Case>): {
  hasFinancial: boolean;
  financialPatch: { fee?: number; feesPaid?: number };
  sharedPatch: Partial<Case>;
} {
  const hasFinancial = 'fee' in d || 'feesPaid' in d;
  const financialPatch: { fee?: number; feesPaid?: number } = {};
  if ('fee' in d) financialPatch.fee = d.fee;
  if ('feesPaid' in d) financialPatch.feesPaid = d.feesPaid;
  const sharedPatch: Partial<Case> = { ...d };
  delete sharedPatch.fee;
  delete sharedPatch.feesPaid;
  return { hasFinancial, financialPatch, sharedPatch };
}

function buildCleanCasePatch(
  d: Partial<Case>,
  existing?: Case,
  actor?: ActorMeta
): Record<string, unknown> {
  const updates: Record<string, unknown> = { ...d, updatedAt: serverTimestamp() };
  delete updates.id;
  delete updates.ownerId;
  delete updates.members;
  delete updates.memberIds;
  delete updates.createdAt;
  delete updates.createdByUid;
  delete updates.createdByName;
  delete updates.createdByRole;
  delete updates.fee;
  delete updates.feesPaid;
  if (actor) {
    updates.updatedByUid = actor.uid;
    updates.updatedByName = actor.name.slice(0, 100);
    updates.updatedByRole = actor.role;
  }
  return Object.fromEntries(
    Object.entries(updates).flatMap(([key, value]) => {
      if (value === undefined) {
        if (existing && (existing as unknown as Record<string, unknown>)[key] === undefined) {
          return [];
        }
        return [[key, deleteField()]];
      }
      return [[key, value]];
    })
  );
}

function buildCleanHearingPatch(
  d: Partial<Hearing>,
  existing?: Hearing | null,
  actor?: ActorMeta
): Record<string, unknown> {
  const updates: Record<string, unknown> = { ...d, updatedAt: serverTimestamp() };
  delete updates.id;
  delete updates.caseId;
  delete updates.createdAt;
  delete updates.createdByUid;
  delete updates.createdByName;
  if (actor) {
    updates.updatedByUid = actor.uid;
    updates.updatedByName = actor.name.slice(0, 100);
  }
  return Object.fromEntries(
    Object.entries(updates).flatMap(([key, value]) => {
      if (value === undefined) {
        if (existing && (existing as unknown as Record<string, unknown>)[key] === undefined) {
          return [];
        }
        return [[key, deleteField()]];
      }
      return [[key, value]];
    })
  );
}

function buildNewCaseFirestoreDoc(
  workspaceId: string,
  c: Case,
  actor?: ActorMeta
): Record<string, unknown> {
  const actorUid = actor?.uid || c.createdByUid || workspaceId;
  const actorName = (actor?.name || c.createdByName || 'Advocate').slice(0, 100);
  const actorRole = actor?.role || c.createdByRole || 'senior';
  const firestoreData: Record<string, unknown> = {
    clientName: c.clientName,
    caseNumber: c.caseNumber,
    court: c.court,
    status: c.status,
    nextHearingDate: c.nextHearingDate || null,
    ownerId: workspaceId,
    members: {},
    memberIds: [],
    createdByUid: actorUid,
    createdByName: actorName,
    createdByRole: actorRole,
    updatedByUid: actorUid,
    updatedByName: actorName,
    updatedByRole: actorRole,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    deletedAt: null,
  };
  if (c.caseName)      firestoreData.caseName      = c.caseName;
  if (c.clientPhone)   firestoreData.clientPhone   = c.clientPhone;
  if (c.caseType)      firestoreData.caseType      = c.caseType;
  if (c.oppositeParty) firestoreData.oppositeParty = c.oppositeParty;
  if (c.cnrNumber)     firestoreData.cnrNumber     = c.cnrNumber;
  if (c.stage)         firestoreData.stage         = c.stage;
  if (c.notes)         firestoreData.notes         = c.notes;
  return firestoreData;
}

function buildFinanceFirestoreDoc(
  caseId: string,
  patch: { fee?: number; feesPaid?: number }
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    caseId,
    updatedAt: serverTimestamp(),
  };
  if ('fee' in patch) {
    payload.fee = typeof patch.fee === 'number' && Number.isFinite(patch.fee) ? patch.fee : deleteField();
  }
  if ('feesPaid' in patch) {
    payload.feesPaid =
      typeof patch.feesPaid === 'number' && Number.isFinite(patch.feesPaid) ? patch.feesPaid : deleteField();
  }
  return payload;
}

// ── Provider ──────────────────────────────────────────────────────────────────
export function DataProvider({ children }: { children: ReactNode }) {
  const { user, displayName } = useAuth();
  const [baseCases, setBaseCases] = useState<Case[]>([]);
  const [baseHearings, setBaseHearings] = useState<Hearing[]>([]);
  const [baseFinances, setBaseFinances] = useState<Record<string, CaseFinanceRecord>>({});
  const [baseActivities, setBaseActivities] = useState<CaseActivityEntry[]>([]);
  const [outbox, setOutbox] = useState<OutboxMutation[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [loaded, setLoaded] = useState(false);

  const [workspaceLink, setWorkspaceLink] = useState<UserWorkspaceLink | null>(null);
  const [activeMembership, setActiveMembership] = useState<WorkspaceMember | null>(null);
  const [incomingInvitations, setIncomingInvitations] = useState<WorkspaceInvitation[]>([]);

  const effectiveLink = user ? workspaceLink : null;
  const effectiveMembership =
    user && effectiveLink && effectiveLink.role === 'junior' && effectiveLink.workspaceId !== user.uid
      ? activeMembership
      : null;
  const effectiveInvitations = user ? incomingInvitations : [];

  const isActiveJunior = Boolean(
    effectiveMembership && effectiveMembership.status === 'active'
  );
  const workspaceId = isActiveJunior && effectiveLink ? effectiveLink.workspaceId : (user?.uid || '');
  const workspaceRole: WorkspaceRole = isActiveJunior ? 'junior' : 'senior';
  const workspaceName = isActiveJunior
    ? (effectiveLink?.seniorName || 'Senior Workspace')
    : (displayName || user?.displayName || 'My Workspace');
  const storageScope = user && workspaceId ? `${user.uid}:${workspaceId}` : '';

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [justCameOnline, setJustCameOnline] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatusKind>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online'
  );
  const [syncError, setSyncError] = useState<string | null>(null);
  const [sdkPendingWrites, setSdkPendingWrites] = useState(false);

  const flushingRef = useRef(false);
  const uidRef = useRef<string | null>(null);
  const workspaceIdRef = useRef<string | null>(null);
  const storageScopeRef = useRef<string | null>(null);
  const workspaceRoleRef = useRef<WorkspaceRole>('senior');
  const actorRef = useRef<ActorMeta>({ uid: '', name: 'Advocate', role: 'senior' });
  const migratedCasesRef = useRef<Set<string>>(new Set());
  const pendingWriteSourcesRef = useRef<Set<string>>(new Set());
  const hasServerSnapshotRef = useRef(false);
  const syncStatusRef = useRef<SyncStatusKind>(syncStatus);
  const latestCasesRef = useRef<Case[]>([]);

  useEffect(() => {
    workspaceRoleRef.current = workspaceRole;
    workspaceIdRef.current = workspaceId || null;
    storageScopeRef.current = storageScope || null;
    actorRef.current = {
      uid: user?.uid || '',
      name: (displayName || user?.displayName || 'Advocate').trim().slice(0, 100),
      role: workspaceRole,
    };
  }, [user, displayName, workspaceRole, workspaceId, storageScope]);

  const updateSyncStatus = useCallback((next: SyncStatusKind | ((prev: SyncStatusKind) => SyncStatusKind)) => {
    setSyncStatus(prev => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      syncStatusRef.current = resolved;
      return resolved;
    });
  }, []);

  // Derived view: overlays queued offline edits and merges senior-only financial records.
  const { cases: rawCases, hearings } = useMemo(() => {
    const mergedBase =
      workspaceRole === 'senior'
        ? baseCases.map(c => {
            const fin = baseFinances[c.id];
            if (!fin) return c;
            return {
              ...c,
              fee: fin.fee !== undefined ? fin.fee : c.fee,
              feesPaid: fin.feesPaid !== undefined ? fin.feesPaid : c.feesPaid,
            };
          })
        : baseCases.map(c => ({ ...c, fee: undefined, feesPaid: undefined }));

    if (!user) return { cases: mergedBase, hearings: baseHearings };
    return applyOutboxOverlay(mergedBase, baseHearings, outbox);
  }, [user, workspaceRole, baseCases, baseFinances, baseHearings, outbox]);

  // Helpers for next hearing date calculation
  const computeNextDate = (caseId: string, list: Hearing[]): string | null => {
    const upcoming = list
      .filter(h => h.caseId === caseId && !h.completed)
      .sort((a, b) => a.date.localeCompare(b.date));
    return upcoming[0]?.date || null;
  };

  const recordCaseActivity = useCallback(
    async (
      wsId: string,
      caseId: string,
      action: CaseActivityEntry['action'],
      summary: string
    ) => {
      if (!wsId || isOfflineBrowser()) return;
      const actor = actorRef.current;
      if (!actor.uid) return;
      try {
        await setDoc(caseActivityDoc(wsId, genId()), {
          caseId,
          action,
          summary: summary.slice(0, 300),
          actorUid: actor.uid,
          actorName: actor.name,
          actorRole: actor.role,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Activity logging is best-effort and never blocks primary case/hearing writes
      }
    },
    []
  );

  const recalcNextHearing = useCallback(async (wsId: string, caseId: string) => {
    const actor = actorRef.current;
    // Never fall back to [] if getDocs fails; propagate the error so nextHearingDate is never overwritten to null.
    const nextDate = await resolveNextHearingDateFromServer(caseId, async () => {
      const hSnap = await getDocs(hearingsCol(wsId, caseId));
      return hSnap.docs.map(d => docToHearing(d.id, d.data() as Record<string, unknown>));
    });
    await runTransaction(db, async (tx) => {
      const cRef = caseDoc(wsId, caseId);
      const cSnap = await tx.get(cRef);
      if (!cSnap.exists()) return;
      const data = cSnap.data() as Record<string, unknown>;
      if (data.deletedAt) return;
      if ((data.nextHearingDate ?? null) === nextDate) return;
      tx.update(cRef, {
        nextHearingDate: nextDate,
        ...(actor.uid ? { updatedByUid: actor.uid, updatedByName: actor.name, updatedByRole: actor.role } : {}),
        updatedAt: serverTimestamp(),
      });
    });
  }, []);

  const queueMutation = useCallback((scopeKey: string, mutation: OutboxMutation) => {
    setOutbox(prev => {
      const nextQueue = enqueueOutboxMutation(prev, mutation);
      saveOutbox(scopeKey, nextQueue);
      return nextQueue;
    });
    updateSyncStatus(isOfflineBrowser() ? 'offline' : 'pending');
  }, [updateSyncStatus]);

  const flushOutbox = useCallback(async (wsId: string, scopeKey: string) => {
    if (flushingRef.current || isOfflineBrowser()) return;
    const queue = loadOutbox(scopeKey);
    if (queue.length === 0) {
      try {
        await Promise.race([
          waitForPendingWrites(db),
          new Promise<void>((resolve) => window.setTimeout(resolve, 4000)),
        ]);
        if (pendingWriteSourcesRef.current.size === 0 && hasServerSnapshotRef.current) {
          setSyncError(null);
          updateSyncStatus('synced');
        }
      } catch {
        // Ignore timeout if SDK writes still flushing cleanly
      }
      return;
    }

    flushingRef.current = true;
    updateSyncStatus('syncing');
    setSyncError(null);

    let remaining = [...queue];
    const detectedConflicts = loadConflicts(scopeKey);
    const actor = actorRef.current;

    try {
      for (const item of queue) {
        if (isOfflineBrowser()) {
          throw new Error('Lost internet connection while synchronizing.');
        }

        if (item.kind === 'addCase') {
          const batch = writeBatch(db);
          batch.set(caseDoc(wsId, item.targetId), buildNewCaseFirestoreDoc(wsId, item.payload, actor));
          if (
            workspaceRoleRef.current === 'senior' &&
            (typeof item.payload.fee === 'number' || typeof item.payload.feesPaid === 'number')
          ) {
            batch.set(
              caseFinanceDoc(wsId, item.targetId),
              buildFinanceFirestoreDoc(item.targetId, {
                fee: item.payload.fee,
                feesPaid: item.payload.feesPaid,
              }),
              { merge: true }
            );
          }
          if (item.hasInitialHearing && item.payload.nextHearingDate) {
            const initialHearingId = `initial-${item.payload.nextHearingDate}`;
            batch.set(hearingDoc(wsId, item.targetId, initialHearingId), {
              caseId: item.targetId,
              date: item.payload.nextHearingDate,
              completed: false,
              createdByUid: actor.uid,
              createdByName: actor.name,
              updatedByUid: actor.uid,
              updatedByName: actor.name,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        } else if (item.kind === 'updateCase') {
          const { hasFinancial, financialPatch, sharedPatch } = splitCasePatch(item.patch);
          if (hasFinancial && workspaceRoleRef.current !== 'senior') {
            throw new Error('Only the senior advocate can update fee records.');
          }
          let conflictDetected = false;
          if (Object.keys(sharedPatch).length > 0) {
            try {
              await runTransaction(db, async (tx) => {
                const snap = await tx.get(caseDoc(wsId, item.targetId));
                if (!snap.exists()) return;
                const serverCase = docToCase(item.targetId, snap.data() as Record<string, unknown>);
                if (hasConflictingChanges(serverCase, sharedPatch, item.baseUpdatedAtIso)) {
                  throw new ConflictDetectedError(serverCase);
                }
                tx.update(caseDoc(wsId, item.targetId), buildCleanCasePatch(sharedPatch, serverCase, actor));
              });
            } catch (err) {
              if (err instanceof ConflictDetectedError) {
                conflictDetected = true;
                const conflict: SyncConflict = {
                  id: genId(),
                  caseId: item.targetId,
                  detectedAtIso: nowISO(),
                  baseUpdatedAtIso: item.baseUpdatedAtIso,
                  serverCase: err.serverCase,
                  localCase: { ...err.serverCase, ...sharedPatch, updatedAt: item.createdAtIso },
                  localPatch: sharedPatch,
                  mutationId: item.mutationId,
                };
                detectedConflicts.push(conflict);
                saveConflicts(scopeKey, detectedConflicts);
                setConflicts([...detectedConflicts]);
                toast.add({
                  type: 'error',
                  title: 'Sync conflict detected',
                  description: `${err.serverCase.clientName} was edited on another device. Resolve conflict to avoid overwriting newer data.`,
                });
              } else {
                throw err;
              }
            }
          }
          if (hasFinancial && workspaceRoleRef.current === 'senior' && !conflictDetected) {
            try {
              await runTransaction(db, async (tx) => {
                const fRef = caseFinanceDoc(wsId, item.targetId);
                const fSnap = await tx.get(fRef);
                if (fSnap.exists()) {
                  const serverFin = docToCaseFinance(item.targetId, fSnap.data() as Record<string, unknown>);
                  if (hasConflictingFinanceChanges(serverFin, financialPatch, item.baseFinanceUpdatedAtIso)) {
                    throw new FinanceConflictDetectedError(serverFin);
                  }
                }
                tx.set(fRef, buildFinanceFirestoreDoc(item.targetId, financialPatch), { merge: true });
              });
            } catch (err) {
              if (err instanceof FinanceConflictDetectedError) {
                const cachedCase = latestCasesRef.current.find(c => c.id === item.targetId);
                const fConflict: SyncFinanceConflict = {
                  entityKind: 'finance',
                  id: genId(),
                  caseId: item.targetId,
                  caseLabel: cachedCase ? `${cachedCase.clientName} (${cachedCase.caseNumber})` : `Case ${item.targetId}`,
                  detectedAtIso: nowISO(),
                  baseUpdatedAtIso: item.baseFinanceUpdatedAtIso || '',
                  serverFinance: err.serverFinance,
                  localFinance: {
                    caseId: item.targetId,
                    fee: 'fee' in financialPatch ? financialPatch.fee : err.serverFinance.fee,
                    feesPaid: 'feesPaid' in financialPatch ? financialPatch.feesPaid : err.serverFinance.feesPaid,
                    updatedAt: item.createdAtIso,
                  },
                  localPatch: financialPatch,
                  mutationId: item.mutationId,
                };
                detectedConflicts.push(fConflict);
                saveConflicts(scopeKey, detectedConflicts);
                setConflicts([...detectedConflicts]);
                toast.add({
                  type: 'error',
                  title: 'Financial sync conflict detected',
                  description: `Fee records for ${fConflict.caseLabel} were updated on another device.`,
                });
              } else {
                throw err;
              }
            }
          }
        } else if (item.kind === 'deleteCase') {
          try {
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(caseDoc(wsId, item.targetId));
              if (!snap.exists()) return;
              const serverCase = docToCase(item.targetId, snap.data() as Record<string, unknown>);
              if (hasConflictingChanges(serverCase, { deletedAt: item.deletedAtIso }, item.baseUpdatedAtIso)) {
                throw new ConflictDetectedError(serverCase);
              }
              tx.update(caseDoc(wsId, item.targetId), {
                deletedAt: item.deletedAtIso,
                updatedByUid: actor.uid,
                updatedByName: actor.name,
                updatedByRole: actor.role,
                updatedAt: serverTimestamp(),
              });
            });
          } catch (err) {
            if (err instanceof ConflictDetectedError) {
              detectedConflicts.push({
                id: genId(),
                caseId: item.targetId,
                detectedAtIso: nowISO(),
                baseUpdatedAtIso: item.baseUpdatedAtIso,
                serverCase: err.serverCase,
                localCase: { ...err.serverCase, deletedAt: item.deletedAtIso },
                localPatch: { deletedAt: item.deletedAtIso },
                mutationId: item.mutationId,
              });
              saveConflicts(scopeKey, detectedConflicts);
              setConflicts([...detectedConflicts]);
            } else {
              throw err;
            }
          }
        } else if (item.kind === 'addHearing') {
          const firestoreHearing: Record<string, unknown> = {
            caseId: item.caseId,
            date: item.payload.date,
            completed: false,
            createdByUid: actor.uid,
            createdByName: actor.name,
            updatedByUid: actor.uid,
            updatedByName: actor.name,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (item.payload.notes)  firestoreHearing.notes  = item.payload.notes;
          if (item.payload.result) firestoreHearing.result = item.payload.result;
          await setDoc(hearingDoc(wsId, item.caseId, item.targetId), firestoreHearing);
          if (item.payload.completed) {
            await updateDoc(hearingDoc(wsId, item.caseId, item.targetId), {
              completed: true,
              updatedByUid: actor.uid,
              updatedByName: actor.name,
              updatedAt: serverTimestamp(),
            });
          }
          await recalcNextHearing(wsId, item.caseId);
        } else if (item.kind === 'updateHearing') {
          try {
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(hearingDoc(wsId, item.caseId, item.targetId));
              if (!snap.exists()) {
                if (hasConflictingHearingChanges(null, item.patch, false, item.baseUpdatedAtIso)) {
                  throw new HearingConflictDetectedError(null);
                }
                return;
              }
              const serverH = docToHearing(item.targetId, snap.data() as Record<string, unknown>);
              if (hasConflictingHearingChanges(serverH, item.patch, false, item.baseUpdatedAtIso)) {
                throw new HearingConflictDetectedError(serverH);
              }
              tx.update(hearingDoc(wsId, item.caseId, item.targetId), buildCleanHearingPatch(item.patch, serverH, actor));
            });
          } catch (err) {
            if (err instanceof HearingConflictDetectedError) {
              const cachedCase = latestCasesRef.current.find(c => c.id === item.caseId);
              const baseH: Hearing = err.serverHearing ?? {
                id: item.targetId,
                caseId: item.caseId,
                date: item.patch.date || '',
                completed: Boolean(item.patch.completed),
                createdAt: item.createdAtIso,
                updatedAt: item.createdAtIso,
              };
              const conflict: SyncHearingConflict = {
                entityKind: 'hearing',
                id: genId(),
                caseId: item.caseId,
                hearingId: item.targetId,
                caseLabel: cachedCase ? `${cachedCase.clientName} (${cachedCase.caseNumber})` : `Case ${item.caseId}`,
                detectedAtIso: nowISO(),
                baseUpdatedAtIso: item.baseUpdatedAtIso,
                serverHearing: err.serverHearing,
                localHearing: { ...baseH, ...item.patch, updatedAt: item.createdAtIso },
                localPatch: item.patch,
                isDelete: false,
                mutationId: item.mutationId,
              };
              detectedConflicts.push(conflict);
              saveConflicts(scopeKey, detectedConflicts);
              setConflicts([...detectedConflicts]);
              toast.add({
                type: 'error',
                title: 'Hearing sync conflict detected',
                description: `Hearing changes on ${conflict.caseLabel} conflicted with another device.`,
              });
            } else {
              throw err;
            }
          }
          await recalcNextHearing(wsId, item.caseId);
        } else if (item.kind === 'deleteHearing') {
          try {
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(hearingDoc(wsId, item.caseId, item.targetId));
              if (!snap.exists()) return;
              const serverH = docToHearing(item.targetId, snap.data() as Record<string, unknown>);
              if (hasConflictingHearingChanges(serverH, {}, true, item.baseUpdatedAtIso)) {
                throw new HearingConflictDetectedError(serverH);
              }
              tx.delete(hearingDoc(wsId, item.caseId, item.targetId));
            });
          } catch (err) {
            if (err instanceof HearingConflictDetectedError) {
              const cachedCase = latestCasesRef.current.find(c => c.id === item.caseId);
              const conflict: SyncHearingConflict = {
                entityKind: 'hearing',
                id: genId(),
                caseId: item.caseId,
                hearingId: item.targetId,
                caseLabel: cachedCase ? `${cachedCase.clientName} (${cachedCase.caseNumber})` : `Case ${item.caseId}`,
                detectedAtIso: nowISO(),
                baseUpdatedAtIso: item.baseUpdatedAtIso,
                serverHearing: err.serverHearing,
                localHearing: err.serverHearing ?? {
                  id: item.targetId,
                  caseId: item.caseId,
                  date: '',
                  completed: false,
                  createdAt: item.createdAtIso,
                  updatedAt: item.createdAtIso,
                },
                localPatch: {},
                isDelete: true,
                mutationId: item.mutationId,
              };
              detectedConflicts.push(conflict);
              saveConflicts(scopeKey, detectedConflicts);
              setConflicts([...detectedConflicts]);
              toast.add({
                type: 'error',
                title: 'Hearing deletion conflict',
                description: `Preserved hearing on ${conflict.caseLabel} because another device updated it.`,
              });
            } else {
              throw err;
            }
          }
          await recalcNextHearing(wsId, item.caseId);
        }

        remaining = remaining.filter(m => m.mutationId !== item.mutationId);
        saveOutbox(scopeKey, remaining);
        setOutbox(remaining);
      }

      await waitForPendingWrites(db);
      if (pendingWriteSourcesRef.current.size === 0 && hasServerSnapshotRef.current) {
        updateSyncStatus('synced');
      } else {
        updateSyncStatus('pending');
      }
      setSyncError(null);
      setJustCameOnline(false);
    } catch (error: unknown) {
      const msg = formatSyncErrorMessage(error);
      setSyncError(msg);
      updateSyncStatus(isOfflineBrowser() ? 'offline' : 'failed');
    } finally {
      flushingRef.current = false;
    }
  }, [recalcNextHearing, updateSyncStatus]);

  const retrySync = useCallback(async () => {
    const wsId = workspaceIdRef.current;
    const scopeKey = storageScopeRef.current;
    if (!wsId || !scopeKey) return;
    if (isOfflineBrowser()) {
      updateSyncStatus('offline');
      toast.add({
        type: 'error',
        title: 'Still offline',
        description: 'Connect to the internet to synchronize pending changes.',
      });
      return;
    }
    await flushOutbox(wsId, scopeKey);
  }, [flushOutbox, updateSyncStatus]);

  // Network online/offline listeners + automatic reconnection sync
  useEffect(() => {
    const onOffline = () => {
      setIsOnline(false);
      setJustCameOnline(false);
      updateSyncStatus('offline');
    };

    const onOnline = () => {
      setIsOnline(true);
      setJustCameOnline(true);
      const wsId = workspaceIdRef.current;
      const scopeKey = storageScopeRef.current;
      if (wsId && scopeKey) {
        const queued = loadOutbox(scopeKey);
        if (queued.length > 0 || sdkPendingWrites || pendingWriteSourcesRef.current.size > 0) {
          updateSyncStatus('syncing');
          void flushOutbox(wsId, scopeKey);
        } else if (syncStatusRef.current !== 'failed') {
          updateSyncStatus(hasServerSnapshotRef.current ? 'synced' : 'online');
          window.setTimeout(() => setJustCameOnline(false), 3500);
        }
      } else {
        updateSyncStatus('online');
        window.setTimeout(() => setJustCameOnline(false), 3000);
      }
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [flushOutbox, sdkPendingWrites, updateSyncStatus]);

  // Monitor Firestore snapshot sync state
  useEffect(() => {
    if (!user) return;
    const unsubSync = onSnapshotsInSync(db, () => {
      const scopeKey = storageScopeRef.current;
      if (!scopeKey) return;
      const queued = loadOutbox(scopeKey);
      const hasSdkPending = pendingWriteSourcesRef.current.size > 0;
      if (
        queued.length === 0 &&
        !hasSdkPending &&
        hasServerSnapshotRef.current &&
        navigator.onLine &&
        !flushingRef.current &&
        syncStatusRef.current !== 'failed'
      ) {
        updateSyncStatus(prev => (prev === 'syncing' || prev === 'pending' ? 'synced' : prev));
      }
    });
    return () => unsubSync();
  }, [user, updateSyncStatus]);

  // Subscribe to workspace link, membership, and incoming invitations
  useEffect(() => {
    if (!user) {
      return;
    }

    void ensureOwnWorkspaceInitialized(user, displayName).catch(() => {
      // Offline or transient init errors are handled safely by fallback to user.uid
    });

    const unsubLink = subscribeToUserWorkspaceLink(user.uid, (link) => {
      setWorkspaceLink(link);
    });
    const unsubInvites = user.email
      ? subscribeToIncomingInvitations(user.email, (invites) => {
          setIncomingInvitations(invites);
        })
      : () => {};

    return () => {
      unsubLink();
      unsubInvites();
    };
  }, [user, displayName]);

  useEffect(() => {
    if (!user || !workspaceLink || workspaceLink.role !== 'junior' || workspaceLink.workspaceId === user.uid) {
      return;
    }
    const unsubMember = subscribeToOwnMembership(
      workspaceLink.workspaceId,
      user.uid,
      (member) => {
        setActiveMembership(member);
      },
      () => {
        setActiveMembership(null);
      }
    );
    return () => unsubMember();
  }, [user, workspaceLink]);

  // Subscribe to Firestore workspace cases, hearings, finances (senior-only), and activity
  useEffect(() => {
    pendingWriteSourcesRef.current.clear();
    hasServerSnapshotRef.current = false;
    if (!user || !workspaceId || !storageScope) {
      uidRef.current = null;
      const timer = window.setTimeout(() => {
        setBaseCases([]);
        setBaseHearings([]);
        setBaseFinances({});
        setBaseActivities([]);
        setOutbox([]);
        setConflicts([]);
        setSdkPendingWrites(false);
        setLoaded(true);
        updateSyncStatus(isOfflineBrowser() ? 'offline' : 'online');
        setSyncError(null);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    const wsId = workspaceId;
    const scopeKey = storageScope;
    const isSenior = workspaceRole === 'senior';
    uidRef.current = user.uid;

    // Immediately hydrate cached cloud data (IndexedDB + idempotent localStorage migration) + outbox + conflicts.
    let cacheHydrationCancelled = false;
    const initialOutbox = loadOutbox(scopeKey);
    const initialConflicts = loadConflicts(scopeKey);
    const hydrateTimer = window.setTimeout(() => {
      setOutbox(initialOutbox);
      setConflicts(initialConflicts);
      void loadCloudCacheAsync(scopeKey).then((res) => {
        if (cacheHydrationCancelled) return;
        if (res.warning) {
          toast.add({
            type: 'error',
            title: 'Offline Cache Warning',
            description: res.warning,
          });
        }
        if (res.cache.cases.length > 0 || res.cache.hearings.length > 0) {
          setBaseCases(prev => {
            const next =
              prev.length > 0
                ? prev
                : isSenior
                  ? res.cache.cases
                  : res.cache.cases.map(c => ({ ...c, fee: undefined, feesPaid: undefined }));
            latestCasesRef.current = next;
            return next;
          });
          setBaseHearings(prev => (prev.length > 0 ? prev : res.cache.hearings));
          setLoaded(true);
        }
      });
      if (isOfflineBrowser()) {
        updateSyncStatus('offline');
      } else if (initialOutbox.length > 0) {
        void flushOutbox(wsId, scopeKey);
      }
    }, 0);

    const hearingUnsubs = new Map<string, Unsubscribe>();
    let cacheSaveTimer: number | null = null;
    let cacheWarningShown = false;
    let latestCasesSnapshot: Case[] = [];
    let latestHearingsSnapshot: Hearing[] = [];
    const scheduleCloudCacheSave = () => {
      if (cacheSaveTimer !== null) window.clearTimeout(cacheSaveTimer);
      cacheSaveTimer = window.setTimeout(() => {
        cacheSaveTimer = null;
        void saveCloudCacheAsync(
          scopeKey,
          isSenior
            ? latestCasesSnapshot
            : latestCasesSnapshot.map(c => ({ ...c, fee: undefined, feesPaid: undefined })),
          latestHearingsSnapshot
        ).then((res) => {
          if (!res.saved && res.warning && !cacheWarningShown) {
            cacheWarningShown = true;
            toast.add({
              type: 'error',
              title: 'Offline Cache Error',
              description: res.warning,
            });
          }
        });
      }, 150);
    };

    const casesQ = query(casesCol(wsId), orderBy('createdAt', 'desc'));
    const unsubCases = onSnapshot(casesQ, { includeMetadataChanges: true }, (snap) => {
      const newCases = snap.docs.map(d =>
        docToCase(d.id, d.data() as Record<string, unknown>, snap.metadata.hasPendingWrites || d.metadata.hasPendingWrites)
      );
      latestCasesSnapshot = newCases;
      latestCasesRef.current = newCases;

      // Non-destructive lazy migration of any legacy fee/feesPaid fields from shared case docs to caseFinances
      if (isSenior && navigator.onLine) {
        for (const c of newCases) {
          if (
            (c.fee !== undefined || c.feesPaid !== undefined) &&
            !migratedCasesRef.current.has(c.id)
          ) {
            migratedCasesRef.current.add(c.id);
            void (async () => {
              try {
                await setDoc(
                  caseFinanceDoc(wsId, c.id),
                  buildFinanceFirestoreDoc(c.id, { fee: c.fee, feesPaid: c.feesPaid }),
                  { merge: true }
                );
                await updateDoc(caseDoc(wsId, c.id), {
                  fee: deleteField(),
                  feesPaid: deleteField(),
                  updatedAt: serverTimestamp(),
                });
              } catch {
                migratedCasesRef.current.delete(c.id);
              }
            })();
          }
        }
      }

      // Never wipe cached data on an empty cache response while offline if we already had records.
      if (newCases.length === 0 && isOfflineBrowser() && latestCasesSnapshot.length > 0) {
        setLoaded(true);
        return;
      }

      setBaseCases(newCases);
      setLoaded(true);

      if (snap.metadata.hasPendingWrites) {
        pendingWriteSourcesRef.current.add('cases');
      } else {
        pendingWriteSourcesRef.current.delete('cases');
      }
      if (!snap.metadata.fromCache) {
        hasServerSnapshotRef.current = true;
        scheduleCloudCacheSave();
      }

      const hasSdkPending = pendingWriteSourcesRef.current.size > 0;
      setSdkPendingWrites(hasSdkPending);

      if (hasSdkPending) {
        updateSyncStatus(isOfflineBrowser() ? 'offline' : 'pending');
      } else if (
        loadOutbox(scopeKey).length === 0 &&
        navigator.onLine &&
        !flushingRef.current &&
        syncStatusRef.current !== 'failed'
      ) {
        updateSyncStatus(prev =>
          hasServerSnapshotRef.current && (prev === 'syncing' || prev === 'pending')
            ? 'synced'
            : prev === 'failed'
              ? 'failed'
              : 'online'
        );
      }

      const activeCaseIds = new Set(newCases.filter(c => !c.deletedAt).map(c => c.id));

      for (const [caseId, unsubscribe] of hearingUnsubs) {
        if (!activeCaseIds.has(caseId)) {
          unsubscribe();
          hearingUnsubs.delete(caseId);
          pendingWriteSourcesRef.current.delete(`hearing:${caseId}`);
        }
      }
      setBaseHearings(prev => prev.filter(h => activeCaseIds.has(h.caseId)));

      newCases.forEach(c => {
        if (c.deletedAt || hearingUnsubs.has(c.id)) return;
        const hQ = query(hearingsCol(wsId, c.id), orderBy('date', 'asc'));
        const unsubH = onSnapshot(hQ, { includeMetadataChanges: true }, (hSnap) => {
          if (hSnap.metadata.hasPendingWrites) {
            pendingWriteSourcesRef.current.add(`hearing:${c.id}`);
          } else {
            pendingWriteSourcesRef.current.delete(`hearing:${c.id}`);
          }
          const anyPending = pendingWriteSourcesRef.current.size > 0;
          setSdkPendingWrites(anyPending);
          if (anyPending) {
            updateSyncStatus(isOfflineBrowser() ? 'offline' : 'pending');
          }

          const caseHearings = hSnap.docs.map(d =>
            docToHearing(d.id, d.data() as Record<string, unknown>)
          );
          setBaseHearings(prev => {
            const others = prev.filter(h => h.caseId !== c.id);
            const merged = [...others, ...caseHearings];
            latestHearingsSnapshot = merged;
            if (!hSnap.metadata.fromCache) {
              scheduleCloudCacheSave();
            }
            return merged;
          });
        }, () => {
          if (navigator.onLine) {
            toast.add({
              type: 'error',
              title: 'Could not refresh hearings',
              description: 'Showing locally cached hearings until connection stabilizes.',
            });
          }
        });
        hearingUnsubs.set(c.id, unsubH);
      });
    }, () => {
      setLoaded(true);
      if (navigator.onLine) {
        toast.add({
          type: 'error',
          title: 'Could not sync cases',
          description: 'Showing locally cached cases. Check your connection.',
        });
      }
    });

    // Senior-only financial subscription (never queried by juniors)
    let unsubFinances: Unsubscribe = () => {};
    if (isSenior) {
      unsubFinances = onSnapshot(caseFinancesCol(wsId), { includeMetadataChanges: true }, (fSnap) => {
        const nextMap: Record<string, CaseFinanceRecord> = {};
        for (const d of fSnap.docs) {
          nextMap[d.id] = docToCaseFinance(
            d.id,
            d.data() as Record<string, unknown>,
            fSnap.metadata.hasPendingWrites || d.metadata.hasPendingWrites
          );
        }
        setBaseFinances(nextMap);
      });
    }

    // Activity feed subscription (bounded to latest 50 entries for fast loads)
    const actQ = query(caseActivityCol(wsId), orderBy('createdAt', 'desc'), limit(50));
    const unsubActivity = onSnapshot(actQ, (aSnap) => {
      setBaseActivities(aSnap.docs.map(d => docToCaseActivity(d.id, d.data() as Record<string, unknown>)));
    });

    return () => {
      cacheHydrationCancelled = true;
      window.clearTimeout(hydrateTimer);
      if (cacheSaveTimer !== null) window.clearTimeout(cacheSaveTimer);
      unsubCases();
      unsubFinances();
      unsubActivity();
      hearingUnsubs.forEach(unsubscribe => unsubscribe());
    };
  }, [user, workspaceId, workspaceRole, storageScope, flushOutbox, updateSyncStatus]);

  // ── CASE CRUD ─────────────────────────────────────────────────────────────
  const addCase = useCallback(async (d: Partial<Case>): Promise<Case> => {
    if (!user || !workspaceId || !storageScope) {
      throw new Error('Please sign in with Google to create a case.');
    }
    const id = genId();
    const isoNow = nowISO();
    const wsId = workspaceId;
    const scopeKey = storageScope;
    const actor = actorRef.current;
    const isSenior = workspaceRole === 'senior';
    const returned: Case = {
      id,
      clientName: d.clientName || '',
      caseName: d.caseName,
      caseNumber: d.caseNumber || '',
      court: d.court || '',
      status: d.status || 'Active',
      clientPhone: d.clientPhone,
      caseType: d.caseType,
      oppositeParty: d.oppositeParty,
      cnrNumber: d.cnrNumber,
      stage: d.stage,
      fee: isSenior ? d.fee : undefined,
      feesPaid: isSenior ? d.feesPaid : undefined,
      notes: d.notes,
      nextHearingDate: d.nextHearingDate || null,
      ownerId: wsId,
      members: {},
      memberIds: [],
      createdByUid: actor.uid,
      createdByName: actor.name,
      createdByRole: actor.role,
      updatedByUid: actor.uid,
      updatedByName: actor.name,
      updatedByRole: actor.role,
      createdAt: isoNow,
      updatedAt: isoNow,
      deletedAt: null,
    };
    const mutation: OutboxMutation = {
      mutationId: genId(),
      kind: 'addCase',
      targetId: id,
      payload: returned,
      hasInitialHearing: Boolean(d.nextHearingDate),
      createdAtIso: isoNow,
    };

    if (isOfflineBrowser()) {
      queueMutation(scopeKey, mutation);
      return returned;
    }

    updateSyncStatus('syncing');
    setSyncError(null);
    try {
      const batch = writeBatch(db);
      batch.set(caseDoc(wsId, id), buildNewCaseFirestoreDoc(wsId, returned, actor));
      if (isSenior && (typeof d.fee === 'number' || typeof d.feesPaid === 'number')) {
        batch.set(
          caseFinanceDoc(wsId, id),
          buildFinanceFirestoreDoc(id, { fee: d.fee, feesPaid: d.feesPaid }),
          { merge: true }
        );
      }
      if (d.nextHearingDate) {
        const initialHearingId = `initial-${d.nextHearingDate}`;
        batch.set(hearingDoc(wsId, id, initialHearingId), {
          caseId: id,
          date: d.nextHearingDate,
          completed: false,
          createdByUid: actor.uid,
          createdByName: actor.name,
          updatedByUid: actor.uid,
          updatedByName: actor.name,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      void recordCaseActivity(wsId, id, 'case_created', `Created case ${returned.caseNumber} for ${returned.clientName}`);
      setSyncError(null);
      updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
      return returned;
    } catch (error) {
      if (isNetworkUnavailableError(error)) {
        queueMutation(scopeKey, mutation);
        return returned;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, workspaceRole, storageScope, queueMutation, updateSyncStatus, recordCaseActivity]);

  const ensureInitialHearing = useCallback(async (caseId: string, date: string): Promise<void> => {
    if (!user || !workspaceId || isOfflineBrowser()) return;
    const initialId = `initial-${date}`;
    const wsId = workspaceId;
    const actor = actorRef.current;
    const initialHearingRef = hearingDoc(wsId, caseId, initialId);
    await runTransaction(db, async (transaction) => {
      const existing = await transaction.get(initialHearingRef);
      if (existing.exists()) return;
      transaction.set(initialHearingRef, {
        caseId,
        date,
        completed: false,
        createdByUid: actor.uid,
        createdByName: actor.name,
        updatedByUid: actor.uid,
        updatedByName: actor.name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  }, [user, workspaceId]);

  const updateCase = useCallback(async (id: string, d: Partial<Case>): Promise<void> => {
    if (!user || !workspaceId || !storageScope) {
      throw new Error('Please sign in with Google to update this case.');
    }

    const wsId = workspaceId;
    const scopeKey = storageScope;
    const actor = actorRef.current;
    const { hasFinancial, financialPatch, sharedPatch } = splitCasePatch(d);

    if (hasFinancial && workspaceRole !== 'senior') {
      throw new Error('Only the senior advocate can view or update financial records.');
    }

    const existing = rawCases.find(c => c.id === id);
    const baseFinanceUpdatedAtIso = baseFinances[id]?.updatedAt;
    const isoNow = nowISO();
    const effectivePatch = workspaceRole === 'senior' ? d : sharedPatch;
    const mutation: OutboxMutation = {
      mutationId: genId(),
      kind: 'updateCase',
      targetId: id,
      baseUpdatedAtIso: existing?.updatedAt || isoNow,
      ...(hasFinancial && baseFinanceUpdatedAtIso ? { baseFinanceUpdatedAtIso } : {}),
      patch: effectivePatch,
      createdAtIso: isoNow,
    };

    if (isOfflineBrowser()) {
      queueMutation(scopeKey, mutation);
      return;
    }

    updateSyncStatus('syncing');
    setSyncError(null);
    try {
      if (Object.keys(sharedPatch).length > 0) {
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(caseDoc(wsId, id));
          if (!snap.exists()) {
            throw new Error('This case could not be found on the server.');
          }
          const serverCase = docToCase(id, snap.data() as Record<string, unknown>);
          if (existing && hasConflictingChanges(serverCase, sharedPatch, existing.updatedAt)) {
            throw new ConflictDetectedError(serverCase);
          }
          tx.update(caseDoc(wsId, id), buildCleanCasePatch(sharedPatch, serverCase, actor));
        });
        void recordCaseActivity(wsId, id, 'case_updated', `Updated case ${existing?.caseNumber || id}`);
      }

      if (hasFinancial && workspaceRole === 'senior') {
        await runTransaction(db, async (tx) => {
          const fRef = caseFinanceDoc(wsId, id);
          const fSnap = await tx.get(fRef);
          if (fSnap.exists()) {
            const serverFin = docToCaseFinance(id, fSnap.data() as Record<string, unknown>);
            if (hasConflictingFinanceChanges(serverFin, financialPatch, baseFinanceUpdatedAtIso)) {
              throw new FinanceConflictDetectedError(serverFin);
            }
          }
          tx.set(fRef, buildFinanceFirestoreDoc(id, financialPatch), { merge: true });
        });
      }

      setSyncError(null);
      updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
    } catch (error) {
      if (error instanceof FinanceConflictDetectedError) {
        const fConflict: SyncFinanceConflict = {
          entityKind: 'finance',
          id: genId(),
          caseId: id,
          caseLabel: existing ? `${existing.clientName} (${existing.caseNumber})` : `Case ${id}`,
          detectedAtIso: isoNow,
          baseUpdatedAtIso: baseFinanceUpdatedAtIso || '',
          serverFinance: error.serverFinance,
          localFinance: {
            caseId: id,
            fee: 'fee' in financialPatch ? financialPatch.fee : error.serverFinance.fee,
            feesPaid: 'feesPaid' in financialPatch ? financialPatch.feesPaid : error.serverFinance.feesPaid,
            updatedAt: isoNow,
          },
          localPatch: financialPatch,
          mutationId: mutation.mutationId,
        };
        setConflicts(prev => {
          const nextConflicts = [...prev, fConflict];
          saveConflicts(scopeKey, nextConflicts);
          return nextConflicts;
        });
        setSyncError('Financial sync conflict detected. Resolve conflict to finish syncing.');
        updateSyncStatus('failed');
        throw error;
      }
      if (error instanceof ConflictDetectedError) {
        const conflict: SyncConflict = {
          id: genId(),
          caseId: id,
          detectedAtIso: isoNow,
          baseUpdatedAtIso: existing?.updatedAt || isoNow,
          serverCase: error.serverCase,
          localCase: { ...error.serverCase, ...sharedPatch, updatedAt: isoNow },
          localPatch: sharedPatch,
          mutationId: mutation.mutationId,
        };
        setConflicts(prev => {
          const nextConflicts = [...prev, conflict];
          saveConflicts(scopeKey, nextConflicts);
          return nextConflicts;
        });
        setSyncError('Sync conflict detected. Resolve conflict to finish syncing.');
        updateSyncStatus('failed');
        throw error;
      }
      if (isNetworkUnavailableError(error)) {
        queueMutation(scopeKey, mutation);
        return;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, workspaceRole, storageScope, rawCases, baseFinances, queueMutation, updateSyncStatus, recordCaseActivity]);

  const deleteCase = useCallback(async (id: string): Promise<void> => {
    if (!user || !workspaceId || !storageScope) {
      throw new Error('Please sign in with Google to delete this case.');
    }

    const wsId = workspaceId;
    const scopeKey = storageScope;
    const actor = actorRef.current;
    const existing = rawCases.find(c => c.id === id);
    const isoNow = nowISO();
    const mutation: OutboxMutation = {
      mutationId: genId(),
      kind: 'deleteCase',
      targetId: id,
      baseUpdatedAtIso: existing?.updatedAt || isoNow,
      deletedAtIso: isoNow,
      createdAtIso: isoNow,
    };

    if (isOfflineBrowser()) {
      queueMutation(scopeKey, mutation);
      return;
    }

    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(caseDoc(wsId, id));
        if (!snap.exists()) return;
        const serverCase = docToCase(id, snap.data() as Record<string, unknown>);
        if (existing && hasConflictingChanges(serverCase, { deletedAt: isoNow }, existing.updatedAt)) {
          throw new ConflictDetectedError(serverCase);
        }
        tx.update(caseDoc(wsId, id), {
          deletedAt: isoNow,
          updatedByUid: actor.uid,
          updatedByName: actor.name,
          updatedByRole: actor.role,
          updatedAt: serverTimestamp(),
        });
      });
      void recordCaseActivity(wsId, id, 'case_deleted', `Removed case ${existing?.caseNumber || id}`);
      setSyncError(null);
      updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
    } catch (error) {
      if (error instanceof ConflictDetectedError) {
        const conflict: SyncCaseConflict = {
          entityKind: 'case',
          id: genId(),
          caseId: id,
          detectedAtIso: isoNow,
          baseUpdatedAtIso: existing?.updatedAt || isoNow,
          serverCase: error.serverCase,
          localCase: { ...error.serverCase, deletedAt: isoNow, updatedAt: isoNow },
          localPatch: { deletedAt: isoNow },
          mutationId: mutation.mutationId,
        };
        setConflicts(prev => {
          const nextConflicts = [...prev, conflict];
          saveConflicts(scopeKey, nextConflicts);
          return nextConflicts;
        });
        setSyncError('Sync conflict detected. Resolve conflict to finish syncing.');
        updateSyncStatus('failed');
        throw error;
      }
      if (isNetworkUnavailableError(error)) {
        queueMutation(scopeKey, mutation);
        return;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, storageScope, rawCases, queueMutation, updateSyncStatus, recordCaseActivity]);

  const getCase = useCallback((id: string) =>
    rawCases.find(c => c.id === id && !c.deletedAt), [rawCases]);

  const getCaseHearings = useCallback((caseId: string) =>
    hearings.filter(h => h.caseId === caseId).sort((a, b) => b.date.localeCompare(a.date)),
    [hearings]);

  // ── HEARING CRUD ──────────────────────────────────────────────────────────
  const addHearing = useCallback(async (
    d: Partial<Hearing> & { caseId: string; date: string }
  ): Promise<Hearing> => {
    if (!user || !workspaceId || !storageScope) {
      throw new Error('Please sign in with Google to add a hearing.');
    }
    const id = genId();
    const isoNow = nowISO();
    const actor = actorRef.current;
    const returnedHearing: Hearing = {
      id,
      caseId: d.caseId,
      date: d.date,
      notes: d.notes,
      result: d.result,
      completed: false,
      createdByUid: actor.uid,
      createdByName: actor.name,
      updatedByUid: actor.uid,
      updatedByName: actor.name,
      createdAt: isoNow,
      updatedAt: isoNow,
    };

    const wsId = workspaceId;
    const scopeKey = storageScope;
    const merged = [...hearings.filter(h => h.caseId === d.caseId), returnedHearing];
    const nextDate = computeNextDate(d.caseId, merged);
    const parentCase = rawCases.find(c => c.id === d.caseId);

    if (isOfflineBrowser()) {
      queueMutation(scopeKey, {
        mutationId: genId(),
        kind: 'addHearing',
        targetId: id,
        caseId: d.caseId,
        payload: returnedHearing,
        createdAtIso: isoNow,
      });
      queueMutation(scopeKey, {
        mutationId: genId(),
        kind: 'updateCase',
        targetId: d.caseId,
        baseUpdatedAtIso: parentCase?.updatedAt || isoNow,
        patch: { nextHearingDate: nextDate },
        createdAtIso: isoNow,
      });
      return returnedHearing;
    }

    updateSyncStatus('syncing');
    setSyncError(null);
    try {
      const firestoreHearing: Record<string, unknown> = {
        caseId: d.caseId,
        date: d.date,
        completed: false,
        createdByUid: actor.uid,
        createdByName: actor.name,
        updatedByUid: actor.uid,
        updatedByName: actor.name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (d.notes)  firestoreHearing.notes  = d.notes;
      if (d.result) firestoreHearing.result = d.result;

      await setDoc(hearingDoc(wsId, d.caseId, id), firestoreHearing);
      await recalcNextHearing(wsId, d.caseId);
      void recordCaseActivity(wsId, d.caseId, 'hearing_added', `Scheduled hearing on ${d.date}`);
      setSyncError(null);
      updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
      return returnedHearing;
    } catch (error) {
      if (isNetworkUnavailableError(error)) {
        queueMutation(scopeKey, {
          mutationId: genId(),
          kind: 'addHearing',
          targetId: id,
          caseId: d.caseId,
          payload: returnedHearing,
          createdAtIso: isoNow,
        });
        queueMutation(scopeKey, {
          mutationId: genId(),
          kind: 'updateCase',
          targetId: d.caseId,
          baseUpdatedAtIso: parentCase?.updatedAt || isoNow,
          patch: { nextHearingDate: nextDate },
          createdAtIso: isoNow,
        });
        return returnedHearing;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, storageScope, hearings, rawCases, recalcNextHearing, queueMutation, updateSyncStatus, recordCaseActivity]);

  const updateHearing = useCallback(async (id: string, d: Partial<Hearing>): Promise<void> => {
    if (!user || !workspaceId || !storageScope) {
      throw new Error('Please sign in with Google to update this hearing.');
    }
    const hearing = hearings.find(h => h.id === id);
    if (!hearing) throw new Error('Hearing not found');

    const wsId = workspaceId;
    const scopeKey = storageScope;
    const actor = actorRef.current;
    const isoNow = nowISO();
    const updatedHearing = { ...hearing, ...d, id, caseId: hearing.caseId };
    const updatedHearings = [
      ...hearings.filter(h => h.caseId === hearing.caseId && h.id !== id),
      updatedHearing,
    ];
    const parentCase = rawCases.find(c => c.id === hearing.caseId);

    const queueHearingOffline = () => {
      queueMutation(scopeKey, {
        mutationId: genId(),
        kind: 'updateHearing',
        targetId: id,
        caseId: hearing.caseId,
        baseUpdatedAtIso: hearing.updatedAt,
        patch: d,
        createdAtIso: isoNow,
      });
      if (d.completed !== undefined || d.date !== undefined) {
        const nextDate = computeNextDate(hearing.caseId, updatedHearings);
        queueMutation(scopeKey, {
          mutationId: genId(),
          kind: 'updateCase',
          targetId: hearing.caseId,
          baseUpdatedAtIso: parentCase?.updatedAt || isoNow,
          patch: { nextHearingDate: nextDate },
          createdAtIso: isoNow,
        });
      }
    };

    if (isOfflineBrowser()) {
      queueHearingOffline();
      return;
    }

    updateSyncStatus('syncing');
    setSyncError(null);
    const onlineMutationId = genId();
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(hearingDoc(wsId, hearing.caseId, id));
        if (!snap.exists()) {
          if (hasConflictingHearingChanges(null, d, false, hearing.updatedAt)) {
            throw new HearingConflictDetectedError(null);
          }
          throw new Error('This hearing no longer exists on the server.');
        }
        const serverH = docToHearing(id, snap.data() as Record<string, unknown>);
        if (hasConflictingHearingChanges(serverH, d, false, hearing.updatedAt)) {
          throw new HearingConflictDetectedError(serverH);
        }
        tx.update(hearingDoc(wsId, hearing.caseId, id), buildCleanHearingPatch(d, serverH, actor));
      });
      if (d.completed !== undefined || d.date !== undefined) {
        await recalcNextHearing(wsId, hearing.caseId);
      }
      void recordCaseActivity(
        wsId,
        hearing.caseId,
        'hearing_updated',
        d.completed ? `Marked hearing (${hearing.date}) completed` : `Updated hearing (${d.date || hearing.date})`
      );
      setSyncError(null);
      updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
    } catch (error) {
      if (error instanceof HearingConflictDetectedError) {
        const baseH: Hearing = error.serverHearing ?? hearing;
        const conflict: SyncHearingConflict = {
          entityKind: 'hearing',
          id: genId(),
          caseId: hearing.caseId,
          hearingId: id,
          caseLabel: parentCase ? `${parentCase.clientName} (${parentCase.caseNumber})` : `Case ${hearing.caseId}`,
          detectedAtIso: isoNow,
          baseUpdatedAtIso: hearing.updatedAt,
          serverHearing: error.serverHearing,
          localHearing: { ...baseH, ...d, updatedAt: isoNow },
          localPatch: d,
          isDelete: false,
          mutationId: onlineMutationId,
        };
        setConflicts(prev => {
          const nextConflicts = [...prev, conflict];
          saveConflicts(scopeKey, nextConflicts);
          return nextConflicts;
        });
        setSyncError('Hearing sync conflict detected. Resolve conflict to finish syncing.');
        updateSyncStatus('failed');
        throw error;
      }
      if (isNetworkUnavailableError(error)) {
        queueHearingOffline();
        return;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, storageScope, hearings, rawCases, recalcNextHearing, queueMutation, updateSyncStatus, recordCaseActivity]);

  const deleteHearing = useCallback(async (caseId: string, id: string): Promise<void> => {
    if (!user || !workspaceId || !storageScope) {
      throw new Error('Please sign in with Google to delete this hearing.');
    }
    const targetHearing = hearings.find(h => h.caseId === caseId && h.id === id);

    const wsId = workspaceId;
    const scopeKey = storageScope;
    const isoNow = nowISO();
    const remaining = hearings.filter(h => !(h.caseId === caseId && h.id === id));
    const parentCase = rawCases.find(c => c.id === caseId);
    const baseHearingUpdatedAt = targetHearing?.updatedAt || isoNow;

    const queueDeleteOffline = () => {
      queueMutation(scopeKey, {
        mutationId: genId(),
        kind: 'deleteHearing',
        targetId: id,
        caseId,
        baseUpdatedAtIso: baseHearingUpdatedAt,
        createdAtIso: isoNow,
      });
      queueMutation(scopeKey, {
        mutationId: genId(),
        kind: 'updateCase',
        targetId: caseId,
        baseUpdatedAtIso: parentCase?.updatedAt || isoNow,
        patch: { nextHearingDate: computeNextDate(caseId, remaining) },
        createdAtIso: isoNow,
      });
    };

    if (isOfflineBrowser()) {
      queueDeleteOffline();
      return;
    }

    updateSyncStatus('syncing');
    setSyncError(null);
    const onlineMutationId = genId();
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(hearingDoc(wsId, caseId, id));
        if (!snap.exists()) return;
        const serverH = docToHearing(id, snap.data() as Record<string, unknown>);
        if (targetHearing && hasConflictingHearingChanges(serverH, {}, true, targetHearing.updatedAt)) {
          throw new HearingConflictDetectedError(serverH);
        }
        tx.delete(hearingDoc(wsId, caseId, id));
      });
      await recalcNextHearing(wsId, caseId);
      void recordCaseActivity(wsId, caseId, 'hearing_deleted', `Deleted hearing (${targetHearing?.date || id})`);
      setSyncError(null);
      updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
    } catch (error) {
      if (error instanceof HearingConflictDetectedError) {
        const conflict: SyncHearingConflict = {
          entityKind: 'hearing',
          id: genId(),
          caseId,
          hearingId: id,
          caseLabel: parentCase ? `${parentCase.clientName} (${parentCase.caseNumber})` : `Case ${caseId}`,
          detectedAtIso: isoNow,
          baseUpdatedAtIso: baseHearingUpdatedAt,
          serverHearing: error.serverHearing,
          localHearing: targetHearing ?? (error.serverHearing as Hearing),
          localPatch: {},
          isDelete: true,
          mutationId: onlineMutationId,
        };
        setConflicts(prev => {
          const nextConflicts = [...prev, conflict];
          saveConflicts(scopeKey, nextConflicts);
          return nextConflicts;
        });
        setSyncError('Hearing deletion conflict detected. Resolve conflict to finish syncing.');
        updateSyncStatus('failed');
        throw error;
      }
      if (isNetworkUnavailableError(error)) {
        queueDeleteOffline();
        return;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, storageScope, hearings, rawCases, recalcNextHearing, queueMutation, updateSyncStatus, recordCaseActivity]);

  const resolveConflict = useCallback(async (conflictId: string, strategy: ConflictStrategy): Promise<void> => {
    const wsId = workspaceIdRef.current;
    const scopeKey = storageScopeRef.current;
    if (!wsId || !scopeKey) return;
    const actor = actorRef.current;
    const conflict = conflicts.find(c => c.id === conflictId);
    if (!conflict) return;

    if (conflict.entityKind === 'finance') {
      if (workspaceRoleRef.current !== 'senior' || wsId !== user?.uid) {
        throw new Error('Only the senior advocate can resolve financial conflicts.');
      }
      if (strategy === 'keep_server') {
        const next = conflicts.filter(c => c.id !== conflictId);
        saveConflicts(scopeKey, next);
        setConflicts(next);
        updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
        toast.add({ type: 'success', title: 'Kept Server Fees', description: `${conflict.caseLabel} fees kept intact.` });
        return;
      }

      const chosenFinPatch =
        strategy === 'smart_merge'
          ? mergeConflictingFinances(conflict.serverFinance, conflict.localFinance, conflict.localPatch)
          : conflict.localPatch;

      if (isOfflineBrowser()) {
        queueMutation(scopeKey, {
          mutationId: genId(),
          kind: 'updateCase',
          targetId: conflict.caseId,
          baseUpdatedAtIso: nowISO(),
          baseFinanceUpdatedAtIso: conflict.serverFinance.updatedAt,
          patch: chosenFinPatch,
          createdAtIso: nowISO(),
        });
      } else {
        try {
          await runTransaction(db, async (tx) => {
            const fRef = caseFinanceDoc(wsId, conflict.caseId);
            const fSnap = await tx.get(fRef);
            const latestServer = fSnap.exists()
              ? docToCaseFinance(conflict.caseId, fSnap.data() as Record<string, unknown>)
              : null;
            if (
              strategy === 'keep_local' &&
              latestServer &&
              hasConflictingFinanceChanges(latestServer, chosenFinPatch, conflict.serverFinance.updatedAt)
            ) {
              throw new FinanceConflictDetectedError(latestServer);
            }
            const baseServer = latestServer ?? conflict.serverFinance;
            const finalFinPatch =
              strategy === 'smart_merge'
                ? mergeConflictingFinances(baseServer, conflict.localFinance, chosenFinPatch)
                : chosenFinPatch;
            tx.set(fRef, buildFinanceFirestoreDoc(conflict.caseId, finalFinPatch), { merge: true });
          });
          updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
        } catch (err) {
          if (err instanceof FinanceConflictDetectedError) {
            const refreshedConflict: SyncFinanceConflict = {
              ...conflict,
              id: genId(),
              detectedAtIso: nowISO(),
              baseUpdatedAtIso: conflict.serverFinance.updatedAt,
              serverFinance: err.serverFinance,
            };
            const nextList = conflicts.map(c => (c.id === conflictId ? refreshedConflict : c));
            saveConflicts(scopeKey, nextList);
            setConflicts(nextList);
            setSyncError('Newer financial update detected on server. Review the updated conflict.');
            updateSyncStatus('failed');
            toast.add({
              type: 'error',
              title: 'Newer fee update detected',
              description: `${conflict.caseLabel} was updated again while resolving. Please review the latest server fees.`,
            });
            throw err;
          }
          throw err;
        }
      }

      const next = conflicts.filter(c => c.id !== conflictId);
      saveConflicts(scopeKey, next);
      setConflicts(next);
      toast.add({
        type: 'success',
        title: strategy === 'smart_merge' ? 'Fees Merged Safely' : 'Local Fee Changes Applied',
        description: `${conflict.caseLabel} fee records updated.`,
      });
      return;
    }

    if (conflict.entityKind === 'hearing') {
      if (strategy === 'keep_server') {
        const next = conflicts.filter(c => c.id !== conflictId);
        saveConflicts(scopeKey, next);
        setConflicts(next);
        updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
        toast.add({ type: 'success', title: 'Kept Server Hearing', description: `${conflict.caseLabel} hearing kept intact.` });
        return;
      }

      if (conflict.isDelete && strategy === 'keep_local') {
        if (isOfflineBrowser()) {
          queueMutation(scopeKey, {
            mutationId: genId(),
            kind: 'deleteHearing',
            targetId: conflict.hearingId,
            caseId: conflict.caseId,
            baseUpdatedAtIso: conflict.serverHearing?.updatedAt || nowISO(),
            createdAtIso: nowISO(),
          });
        } else {
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(hearingDoc(wsId, conflict.caseId, conflict.hearingId));
            if (snap.exists()) tx.delete(hearingDoc(wsId, conflict.caseId, conflict.hearingId));
          });
          await recalcNextHearing(wsId, conflict.caseId);
          updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
        }
      } else {
        const baseServerH = conflict.serverHearing ?? conflict.localHearing;
        const chosenPatch =
          strategy === 'smart_merge' && conflict.serverHearing
            ? mergeConflictingHearings(conflict.serverHearing, conflict.localHearing, conflict.localPatch)
            : conflict.localPatch;

        if (isOfflineBrowser()) {
          if (conflict.serverHearing) {
            queueMutation(scopeKey, {
              mutationId: genId(),
              kind: 'updateHearing',
              targetId: conflict.hearingId,
              caseId: conflict.caseId,
              baseUpdatedAtIso: conflict.serverHearing.updatedAt,
              patch: chosenPatch,
              createdAtIso: nowISO(),
            });
          } else {
            queueMutation(scopeKey, {
              mutationId: genId(),
              kind: 'addHearing',
              targetId: conflict.hearingId,
              caseId: conflict.caseId,
              payload: { ...baseServerH, ...chosenPatch, updatedAt: nowISO() },
              createdAtIso: nowISO(),
            });
          }
        } else {
          await runTransaction(db, async (tx) => {
            const ref = hearingDoc(wsId, conflict.caseId, conflict.hearingId);
            const snap = await tx.get(ref);
            if (!snap.exists()) {
              const recreated: Hearing = { ...baseServerH, ...chosenPatch };
              const payload: Record<string, unknown> = {
                caseId: conflict.caseId,
                date: recreated.date,
                completed: false,
                createdByUid: actor.uid,
                createdByName: actor.name,
                updatedByUid: actor.uid,
                updatedByName: actor.name,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              };
              if (recreated.notes) payload.notes = recreated.notes;
              if (recreated.result) payload.result = recreated.result;
              tx.set(ref, payload);
            } else {
              const latestServerH = docToHearing(conflict.hearingId, snap.data() as Record<string, unknown>);
              tx.update(ref, buildCleanHearingPatch(chosenPatch, latestServerH, actor));
            }
          });
          updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
        }
      }

      const next = conflicts.filter(c => c.id !== conflictId);
      saveConflicts(scopeKey, next);
      setConflicts(next);
      toast.add({
        type: 'success',
        title: strategy === 'smart_merge' ? 'Hearing Conflict Merged' : 'Local Hearing Choice Applied',
        description: `${conflict.caseLabel} updated safely.`,
      });
      return;
    }

    if (strategy === 'keep_server') {
      const next = conflicts.filter(c => c.id !== conflictId);
      saveConflicts(scopeKey, next);
      setConflicts(next);
      updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
      toast.add({ type: 'success', title: 'Kept Server Version', description: `${conflict.serverCase.clientName} kept intact.` });
      return;
    }

    const chosenPatch =
      strategy === 'smart_merge'
        ? mergeConflictingCases(conflict.serverCase, conflict.localCase, conflict.localPatch)
        : conflict.localPatch;
    const { sharedPatch } = splitCasePatch(chosenPatch);

    if (isOfflineBrowser()) {
      queueMutation(scopeKey, {
        mutationId: genId(),
        kind: 'updateCase',
        targetId: conflict.caseId,
        baseUpdatedAtIso: conflict.serverCase.updatedAt,
        patch: sharedPatch,
        createdAtIso: nowISO(),
      });
    } else {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(caseDoc(wsId, conflict.caseId));
        if (!snap.exists()) return;
        const latestServer = docToCase(conflict.caseId, snap.data() as Record<string, unknown>);
        const finalPatch =
          strategy === 'smart_merge'
            ? mergeConflictingCases(latestServer, conflict.localCase, sharedPatch)
            : sharedPatch;
        const { sharedPatch: cleanShared } = splitCasePatch(finalPatch);
        tx.update(caseDoc(wsId, conflict.caseId), buildCleanCasePatch(cleanShared, latestServer, actor));
      });
      updateSyncStatus(loadOutbox(scopeKey).length > 0 ? 'pending' : 'synced');
    }

    const next = conflicts.filter(c => c.id !== conflictId);
    saveConflicts(scopeKey, next);
    setConflicts(next);
    toast.add({
      type: 'success',
      title: strategy === 'smart_merge' ? 'Conflict Merged Safely' : 'Local Changes Applied',
      description: `${conflict.serverCase.clientName} updated without losing payment history.`,
    });
  }, [user, conflicts, queueMutation, recalcNextHearing, updateSyncStatus]);

  const restoreBackup = useCallback(async (
    backup: VerifiedBackup,
    onProgress?: (progress: RestoreProgress) => void
  ): Promise<RestoreSummary> => {
    if (!user || !workspaceId || !storageScope) {
      throw new Error('Please sign in with Google to restore a backup.');
    }
    if (workspaceRoleRef.current !== 'senior' || workspaceId !== user.uid) {
      throw new Error('Only the senior workspace owner can restore backups.');
    }

    const plan = planBackupRestore({
      existingCases: rawCases,
      existingHearings: hearings,
      backupCases: backup.cases,
      backupHearings: backup.hearings,
    });

    const wsId = workspaceId;
    const scopeKey = storageScope;
    const actor = actorRef.current;

    const totalItems =
      plan.casesToAdd.length +
      plan.casesToUpdate.length +
      plan.hearingsToAdd.length +
      plan.hearingsToUpdate.length;

    let casesAdded = 0;
    let casesUpdated = 0;
    let casesPreserved = plan.casesSkippedNewer;
    let hearingsAdded = 0;
    let hearingsUpdated = 0;
    let hearingsPreserved = plan.hearingsSkippedNewer;
    let failedCount = 0;
    let completedItems = 0;

    const emitProgress = (phase: RestoreProgress['phase']) => {
      onProgress?.({
        phase,
        totalItems,
        completedItems,
        casesAdded,
        casesUpdated,
        casesPreserved,
        hearingsAdded,
        hearingsUpdated,
        hearingsPreserved,
        failedCount,
      });
    };

    if (isOfflineBrowser()) {
      const isoNow = nowISO();
      for (const c of plan.casesToAdd) {
        queueMutation(scopeKey, {
          mutationId: genId(),
          kind: 'addCase',
          targetId: c.id,
          payload: c,
          hasInitialHearing: false,
          createdAtIso: isoNow,
        });
      }
      for (const c of plan.casesToUpdate) {
        const existingLocal = rawCases.find(ex => ex.id === c.id);
        queueMutation(scopeKey, {
          mutationId: genId(),
          kind: 'updateCase',
          targetId: c.id,
          baseUpdatedAtIso: existingLocal?.updatedAt || c.updatedAt,
          baseFinanceUpdatedAtIso: baseFinances[c.id]?.updatedAt,
          patch: c,
          createdAtIso: isoNow,
        });
      }
      for (const h of plan.hearingsToAdd) {
        queueMutation(scopeKey, {
          mutationId: genId(),
          kind: 'addHearing',
          targetId: h.id,
          caseId: h.caseId,
          payload: h,
          createdAtIso: isoNow,
        });
      }
      for (const h of plan.hearingsToUpdate) {
        const existingLocalH = hearings.find(ex => ex.id === h.id);
        queueMutation(scopeKey, {
          mutationId: genId(),
          kind: 'updateHearing',
          targetId: h.id,
          caseId: h.caseId,
          baseUpdatedAtIso: existingLocalH?.updatedAt || h.updatedAt,
          patch: h,
          createdAtIso: isoNow,
        });
      }
      completedItems = totalItems;
      emitProgress('done');
      return {
        casesAdded: plan.casesToAdd.length,
        casesUpdated: plan.casesToUpdate.length,
        casesPreserved: plan.casesSkippedNewer,
        hearingsAdded: plan.hearingsToAdd.length,
        hearingsUpdated: plan.hearingsToUpdate.length,
        hearingsPreserved: plan.hearingsSkippedNewer,
        failedCount: 0,
      };
    }

    emitProgress('preparing');

    const buildCaseFields = (c: Case) => {
      const payload: Record<string, unknown> = {
        clientName: c.clientName,
        caseNumber: c.caseNumber,
        court: c.court,
        status: c.status,
        nextHearingDate: c.nextHearingDate || null,
        updatedByUid: actor.uid,
        updatedByName: actor.name,
        updatedByRole: actor.role,
        updatedAt: serverTimestamp(),
        deletedAt: null,
      };
      if (c.caseName) payload.caseName = c.caseName;
      if (c.clientPhone) payload.clientPhone = c.clientPhone;
      if (c.caseType) payload.caseType = c.caseType;
      if (c.oppositeParty) payload.oppositeParty = c.oppositeParty;
      if (c.cnrNumber) payload.cnrNumber = c.cnrNumber;
      if (c.stage) payload.stage = c.stage;
      if (c.notes) payload.notes = c.notes;
      return payload;
    };

    // Fetch live server cases and finances once to separate truly new records from existing ones requiring conflict checks.
    const serverCasesMap = new Map<string, Case>();
    const serverCaseSnap = await getDocs(casesCol(wsId));
    for (const d of serverCaseSnap.docs) {
      serverCasesMap.set(d.id, docToCase(d.id, d.data() as Record<string, unknown>));
    }

    const serverFinancesMap = new Map<string, CaseFinanceRecord>();
    const serverFinSnap = await getDocs(caseFinancesCol(wsId));
    for (const d of serverFinSnap.docs) {
      serverFinancesMap.set(d.id, docToCaseFinance(d.id, d.data() as Record<string, unknown>));
    }

    const batchNewCases: Case[] = [];
    const txCases: Case[] = [];
    for (const c of [...plan.casesToAdd, ...plan.casesToUpdate]) {
      if (!serverCasesMap.has(c.id)) {
        batchNewCases.push(c);
      } else {
        txCases.push(c);
      }
    }

    // 1) Chunked writeBatch (200 cases max = max 400 Firestore ops including caseFinances, well below 500-op limit)
    const CASE_BATCH_SIZE = 200;
    for (let i = 0; i < batchNewCases.length; i += CASE_BATCH_SIZE) {
      const chunk = batchNewCases.slice(i, i + CASE_BATCH_SIZE);
      try {
        const batch = writeBatch(db);
        for (const c of chunk) {
          batch.set(caseDoc(wsId, c.id), {
            ...buildCaseFields(c),
            ownerId: wsId,
            members: {},
            memberIds: [],
            createdByUid: actor.uid,
            createdByName: actor.name,
            createdByRole: actor.role,
            createdAt: serverTimestamp(),
          });
          if (typeof c.fee === 'number' || typeof c.feesPaid === 'number') {
            const existingFin = serverFinancesMap.get(c.id) ?? null;
            if (shouldRestoreFinanceRecord(existingFin, c.updatedAt)) {
              batch.set(
                caseFinanceDoc(wsId, c.id),
                buildFinanceFirestoreDoc(c.id, { fee: c.fee, feesPaid: c.feesPaid }),
                { merge: true }
              );
            }
          }
        }
        await batch.commit();
        casesAdded += chunk.length;
      } catch {
        failedCount += chunk.length;
      }
      completedItems += chunk.length;
      emitProgress('cases');
    }

    // 2) Transaction-protected updates for existing cases and their financial records
    for (const c of txCases) {
      try {
        let wroteCase = false;
        await runTransaction(db, async (tx) => {
          const ref = caseDoc(wsId, c.id);
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            tx.set(ref, {
              ...buildCaseFields(c),
              ownerId: wsId,
              members: {},
              memberIds: [],
              createdByUid: actor.uid,
              createdByName: actor.name,
              createdByRole: actor.role,
              createdAt: serverTimestamp(),
            });
            casesAdded += 1;
            wroteCase = true;
            return;
          }
          const serverCase = docToCase(c.id, snap.data() as Record<string, unknown>);
          if (serverCase.deletedAt || toMs(c.updatedAt) > toMs(serverCase.updatedAt)) {
            tx.update(ref, buildCaseFields(c));
            casesUpdated += 1;
            wroteCase = true;
          } else {
            casesPreserved += 1;
          }
        });
        if (wroteCase && (typeof c.fee === 'number' || typeof c.feesPaid === 'number')) {
          await runTransaction(db, async (tx) => {
            const fRef = caseFinanceDoc(wsId, c.id);
            const fSnap = await tx.get(fRef);
            const serverFin = fSnap.exists()
              ? docToCaseFinance(c.id, fSnap.data() as Record<string, unknown>)
              : null;
            if (shouldRestoreFinanceRecord(serverFin, c.updatedAt)) {
              tx.set(fRef, buildFinanceFirestoreDoc(c.id, { fee: c.fee, feesPaid: c.feesPaid }), { merge: true });
            }
          });
        }
      } catch {
        failedCount += 1;
      }
      completedItems += 1;
      emitProgress('cases');
    }

    // 3) Chunked writeBatch for new hearings (200 per batch) + transaction-protected updates for existing hearings
    const existingHearingIds = new Set(hearings.map(h => h.id));
    const batchNewHearings: Hearing[] = [];
    const txHearings: Hearing[] = [];
    for (const h of [...plan.hearingsToAdd, ...plan.hearingsToUpdate]) {
      if (!existingHearingIds.has(h.id) && !serverCasesMap.has(h.caseId)) {
        batchNewHearings.push(h);
      } else {
        txHearings.push(h);
      }
    }

    const HEARING_BATCH_SIZE = 200;
    for (let i = 0; i < batchNewHearings.length; i += HEARING_BATCH_SIZE) {
      const chunk = batchNewHearings.slice(i, i + HEARING_BATCH_SIZE);
      try {
        const batch = writeBatch(db);
        const completedInChunk: Hearing[] = [];
        for (const h of chunk) {
          const hPayload: Record<string, unknown> = {
            caseId: h.caseId,
            date: h.date,
            completed: false,
            createdByUid: actor.uid,
            createdByName: actor.name,
            updatedByUid: actor.uid,
            updatedByName: actor.name,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (h.notes) hPayload.notes = h.notes;
          if (h.result) hPayload.result = h.result;
          batch.set(hearingDoc(wsId, h.caseId, h.id), hPayload);
          if (h.completed) completedInChunk.push(h);
        }
        await batch.commit();
        if (completedInChunk.length > 0) {
          const compBatch = writeBatch(db);
          for (const h of completedInChunk) {
            compBatch.update(hearingDoc(wsId, h.caseId, h.id), {
              completed: true,
              ...(h.result ? { result: h.result } : {}),
              updatedByUid: actor.uid,
              updatedByName: actor.name,
              updatedAt: serverTimestamp(),
            });
          }
          await compBatch.commit();
        }
        hearingsAdded += chunk.length;
      } catch {
        failedCount += chunk.length;
      }
      completedItems += chunk.length;
      emitProgress('hearings');
    }

    for (const h of txHearings) {
      try {
        let needsCompletedFollowup = false;
        await runTransaction(db, async (tx) => {
          const ref = hearingDoc(wsId, h.caseId, h.id);
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            const hPayload: Record<string, unknown> = {
              caseId: h.caseId,
              date: h.date,
              completed: false,
              createdByUid: actor.uid,
              createdByName: actor.name,
              updatedByUid: actor.uid,
              updatedByName: actor.name,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (h.notes) hPayload.notes = h.notes;
            if (h.result) hPayload.result = h.result;
            tx.set(ref, hPayload);
            hearingsAdded += 1;
            needsCompletedFollowup = Boolean(h.completed);
            return;
          }
          const serverH = docToHearing(h.id, snap.data() as Record<string, unknown>);
          if (toMs(h.updatedAt) > toMs(serverH.updatedAt)) {
            const hUpdate: Record<string, unknown> = {
              date: h.date,
              completed: h.completed,
              updatedByUid: actor.uid,
              updatedByName: actor.name,
              updatedAt: serverTimestamp(),
            };
            if (h.notes) hUpdate.notes = h.notes;
            if (h.result) hUpdate.result = h.result;
            tx.update(ref, hUpdate);
            hearingsUpdated += 1;
          } else {
            hearingsPreserved += 1;
          }
        });
        if (needsCompletedFollowup) {
          await updateDoc(hearingDoc(wsId, h.caseId, h.id), {
            completed: true,
            ...(h.result ? { result: h.result } : {}),
            updatedByUid: actor.uid,
            updatedByName: actor.name,
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        failedCount += 1;
      }
      completedItems += 1;
      emitProgress('hearings');
    }

    emitProgress('done');
    return {
      casesAdded,
      casesUpdated,
      casesPreserved,
      hearingsAdded,
      hearingsUpdated,
      hearingsPreserved,
      failedCount,
    };
  }, [user, workspaceId, storageScope, rawCases, hearings, baseFinances, queueMutation]);

  const acceptInvitation = useCallback(async (invite: WorkspaceInvitation): Promise<void> => {
    if (!user) throw new Error('Please sign in with Google first.');
    await acceptJuniorInvitation(user, displayName, invite);
    toast.add({
      type: 'success',
      title: 'Workspace Joined',
      description: `You now have junior advocate access to ${invite.seniorName}'s workspace.`,
    });
  }, [user, displayName]);

  const leaveWorkspace = useCallback(async (): Promise<void> => {
    if (!user) return;
    await switchToOwnSeniorWorkspace(user, displayName);
    toast.add({
      type: 'success',
      title: 'Switched to Personal Workspace',
      description: 'You are now viewing your own workspace.',
    });
  }, [user, displayName]);

  const getCaseActivity = useCallback(
    (caseId: string) => baseActivities.filter(a => a.caseId === caseId),
    [baseActivities]
  );

  // Loading screen
  if (!loaded) return (
    <div className="min-h-screen bg-[#0B2A5B] flex items-center justify-center">
      <div className="flex flex-col items-center gap-4">
        <div className="w-16 h-16 bg-white/10 rounded-3xl flex items-center justify-center border border-white/20">
          <span className="text-3xl">⚖️</span>
        </div>
        <div className="w-6 h-6 border-2 border-white/30 border-t-white rounded-full animate-spin" />
        <p className="text-white/50 text-xs">Loading your cases…</p>
      </div>
    </div>
  );

  return (
    <Ctx.Provider value={{
      cases: rawCases.filter(c => !c.deletedAt),
      hearings,
      loaded,
      workspaceId,
      workspaceRole,
      workspaceName,
      incomingInvitations: effectiveInvitations,
      acceptInvitation,
      leaveWorkspace,
      getCaseActivity,
      isOnline,
      justCameOnline,
      syncStatus,
      syncError,
      pendingCount: outbox.length,
      conflicts,
      retrySync,
      resolveConflict,
      addCase, ensureInitialHearing, updateCase, deleteCase, getCase, getCaseHearings,
      addHearing, updateHearing, deleteHearing,
      restoreBackup,
    }}>
      {children}
    </Ctx.Provider>
  );
}

export function useStore() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useStore must be used within DataProvider');
  return ctx;
}
