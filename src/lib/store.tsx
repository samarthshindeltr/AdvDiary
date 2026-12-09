"use client";
import {
  createContext, useContext, useState, useEffect, useCallback, useMemo, useRef,
  type ReactNode
} from 'react';
import {
  collection, doc, onSnapshot, onSnapshotsInSync, setDoc, updateDoc,
  query, orderBy, serverTimestamp, Timestamp, writeBatch, runTransaction, deleteField,
  waitForPendingWrites, type Unsubscribe
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/lib/auth';
import { toast } from '@/components/ui/toast';
import {
  createSampleGuestData,
  GUEST_CASES_KEY,
  GUEST_HEARINGS_KEY,
  GUEST_INIT_KEY,
} from './guest-seed';
import {
  planBackupRestore,
  type RestoreSummary,
  type VerifiedBackup,
} from './backup';
import {
  applyOutboxOverlay,
  enqueueOutboxMutation,
  hasConflictingChanges,
  hasConflictingHearingChanges,
  loadCloudCache,
  loadConflicts,
  loadOutbox,
  mergeConflictingCases,
  mergeConflictingHearings,
  saveCloudCache,
  saveConflicts,
  saveOutbox,
  toMs,
  type ConflictStrategy,
  type OutboxMutation,
  type SyncCaseConflict,
  type SyncConflict,
  type SyncHearingConflict,
  type SyncStatusKind,
} from './sync';
import type { Case, Hearing } from './types';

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

/** Convert Firestore Timestamp or string to ISO string safely */
function toISO(val: unknown): string {
  if (!val) return nowISO();
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return nowISO();
}

/** Deserialise a raw Firestore doc into a typed Case */
function docToCase(id: string, data: Record<string, unknown>): Case {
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
    createdAt: toISO(data.createdAt),
    updatedAt: toISO(data.updatedAt),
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
    createdAt: toISO(data.createdAt),
    updatedAt: toISO(data.updatedAt),
  };
}

function loadGuestStore(): { cases: Case[]; hearings: Hearing[] } {
  try {
    const initialized = localStorage.getItem(GUEST_INIT_KEY);
    if (!initialized) {
      const sample = createSampleGuestData();
      localStorage.setItem(GUEST_CASES_KEY, JSON.stringify(sample.cases));
      localStorage.setItem(GUEST_HEARINGS_KEY, JSON.stringify(sample.hearings));
      localStorage.setItem(GUEST_INIT_KEY, '1');
      return sample;
    }
    const rawCases = localStorage.getItem(GUEST_CASES_KEY);
    const rawHearings = localStorage.getItem(GUEST_HEARINGS_KEY);
    const parsedCases = rawCases ? (JSON.parse(rawCases) as Case[]) : [];
    const parsedHearings = rawHearings ? (JSON.parse(rawHearings) as Hearing[]) : [];
    return {
      cases: Array.isArray(parsedCases) ? parsedCases : [],
      hearings: Array.isArray(parsedHearings) ? parsedHearings : [],
    };
  } catch {
    return createSampleGuestData();
  }
}

function saveGuestCases(next: Case[]) {
  try {
    localStorage.setItem(GUEST_CASES_KEY, JSON.stringify(next));
    localStorage.setItem(GUEST_INIT_KEY, '1');
  } catch {
    // Ignore storage quota errors in restricted browsing contexts
  }
}

function saveGuestHearings(next: Hearing[]) {
  try {
    localStorage.setItem(GUEST_HEARINGS_KEY, JSON.stringify(next));
    localStorage.setItem(GUEST_INIT_KEY, '1');
  } catch {
    // Ignore storage quota errors in restricted browsing contexts
  }
}

// ── Firestore paths ───────────────────────────────────────────────────────────
const casesCol = (uid: string) => collection(db, 'users', uid, 'cases');
const caseDoc  = (uid: string, caseId: string) => doc(db, 'users', uid, 'cases', caseId);
const hearingsCol = (uid: string, caseId: string) =>
  collection(db, 'users', uid, 'cases', caseId, 'hearings');
const hearingDoc = (uid: string, caseId: string, hId: string) =>
  doc(db, 'users', uid, 'cases', caseId, 'hearings', hId);

// ── Context types ─────────────────────────────────────────────────────────────
interface StoreCtx {
  cases: Case[];
  hearings: Hearing[];
  loaded: boolean;
  isGuestMode: boolean;
  isOnline: boolean;
  justCameOnline: boolean;
  syncStatus: SyncStatusKind;
  syncError: string | null;
  pendingCount: number;
  conflicts: SyncConflict[];
  retrySync: () => Promise<void>;
  resolveConflict: (conflictId: string, strategy: ConflictStrategy) => Promise<void>;
  resetGuestSampleData: () => void;
  addCase: (d: Partial<Case>) => Promise<Case>;
  ensureInitialHearing: (caseId: string, date: string) => Promise<void>;
  updateCase: (id: string, d: Partial<Case>) => Promise<void>;
  deleteCase: (id: string) => Promise<void>;
  getCase: (id: string) => Case | undefined;
  getCaseHearings: (caseId: string) => Hearing[];
  addHearing: (d: Partial<Hearing> & { caseId: string; date: string }) => Promise<Hearing>;
  updateHearing: (id: string, d: Partial<Hearing>) => Promise<void>;
  deleteHearing: (caseId: string, id: string) => Promise<void>;
  restoreBackup: (backup: VerifiedBackup) => Promise<RestoreSummary>;
}

const Ctx = createContext<StoreCtx | null>(null);

function buildCleanCasePatch(
  d: Partial<Case>,
  existing?: Case
): Record<string, unknown> {
  const updates: Record<string, unknown> = { ...d, updatedAt: serverTimestamp() };
  delete updates.id;
  delete updates.ownerId;
  delete updates.members;
  delete updates.memberIds;
  delete updates.createdAt;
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
  existing?: Hearing | null
): Record<string, unknown> {
  const updates: Record<string, unknown> = { ...d, updatedAt: serverTimestamp() };
  delete updates.id;
  delete updates.caseId;
  delete updates.createdAt;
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

function buildNewCaseFirestoreDoc(uid: string, c: Case): Record<string, unknown> {
  const firestoreData: Record<string, unknown> = {
    clientName: c.clientName,
    caseNumber: c.caseNumber,
    court: c.court,
    status: c.status,
    nextHearingDate: c.nextHearingDate || null,
    ownerId: uid,
    members: {},
    memberIds: [],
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
  if (typeof c.fee === 'number' && Number.isFinite(c.fee)) firestoreData.fee = c.fee;
  if (typeof c.feesPaid === 'number' && Number.isFinite(c.feesPaid)) firestoreData.feesPaid = c.feesPaid;
  if (c.notes)         firestoreData.notes         = c.notes;
  return firestoreData;
}

// ── Provider ──────────────────────────────────────────────────────────────────
export function DataProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [baseCases, setBaseCases] = useState<Case[]>([]);
  const [baseHearings, setBaseHearings] = useState<Hearing[]>([]);
  const [outbox, setOutbox] = useState<OutboxMutation[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [loaded, setLoaded] = useState(false);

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
  const pendingWriteSourcesRef = useRef<Set<string>>(new Set());
  const hasServerSnapshotRef = useRef(false);
  const syncStatusRef = useRef<SyncStatusKind>(syncStatus);

  const updateSyncStatus = useCallback((next: SyncStatusKind | ((prev: SyncStatusKind) => SyncStatusKind)) => {
    setSyncStatus(prev => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      syncStatusRef.current = resolved;
      return resolved;
    });
  }, []);

  // Derived view: overlays queued offline edits so refreshes while offline never lose pending changes.
  const { cases: rawCases, hearings } = useMemo(() => {
    if (!user) return { cases: baseCases, hearings: baseHearings };
    return applyOutboxOverlay(baseCases, baseHearings, outbox);
  }, [user, baseCases, baseHearings, outbox]);

  // Helpers for next hearing date calculation
  const computeNextDate = (caseId: string, list: Hearing[]): string | null => {
    const upcoming = list
      .filter(h => h.caseId === caseId && !h.completed)
      .sort((a, b) => a.date.localeCompare(b.date));
    return upcoming[0]?.date || null;
  };

  const recalcNextHearing = useCallback(async (uid: string, caseId: string, currentHearings: Hearing[]) => {
    const nextDate = computeNextDate(caseId, currentHearings);
    await updateDoc(caseDoc(uid, caseId), { nextHearingDate: nextDate, updatedAt: serverTimestamp() });
  }, []);

    const queueMutation = useCallback((uid: string, mutation: OutboxMutation) => {
    setOutbox(prev => {
      const nextQueue = enqueueOutboxMutation(prev, mutation);
      saveOutbox(uid, nextQueue);
      return nextQueue;
    });
    updateSyncStatus(isOfflineBrowser() ? 'offline' : 'pending');
  }, [updateSyncStatus]);

  const flushOutbox = useCallback(async (uid: string) => {
    if (flushingRef.current || isOfflineBrowser()) return;
    const queue = loadOutbox(uid);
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
    const detectedConflicts = loadConflicts(uid);

    try {
      for (const item of queue) {
        if (isOfflineBrowser()) {
          throw new Error('Lost internet connection while synchronizing.');
        }

        if (item.kind === 'addCase') {
          const batch = writeBatch(db);
          batch.set(caseDoc(uid, item.targetId), buildNewCaseFirestoreDoc(uid, item.payload));
          if (item.hasInitialHearing && item.payload.nextHearingDate) {
            const initialHearingId = `initial-${item.payload.nextHearingDate}`;
            batch.set(hearingDoc(uid, item.targetId, initialHearingId), {
              caseId: item.targetId,
              date: item.payload.nextHearingDate,
              completed: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        } else if (item.kind === 'updateCase') {
          try {
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(caseDoc(uid, item.targetId));
              if (!snap.exists()) return;
              const serverCase = docToCase(item.targetId, snap.data() as Record<string, unknown>);
              if (hasConflictingChanges(serverCase, item.patch, item.baseUpdatedAtIso)) {
                throw new ConflictDetectedError(serverCase);
              }
              tx.update(caseDoc(uid, item.targetId), buildCleanCasePatch(item.patch, serverCase));
            });
          } catch (err) {
            if (err instanceof ConflictDetectedError) {
              const conflict: SyncConflict = {
                id: genId(),
                caseId: item.targetId,
                detectedAtIso: nowISO(),
                baseUpdatedAtIso: item.baseUpdatedAtIso,
                serverCase: err.serverCase,
                localCase: { ...err.serverCase, ...item.patch, updatedAt: item.createdAtIso },
                localPatch: item.patch,
                mutationId: item.mutationId,
              };
              detectedConflicts.push(conflict);
              saveConflicts(uid, detectedConflicts);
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
        } else if (item.kind === 'deleteCase') {
          try {
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(caseDoc(uid, item.targetId));
              if (!snap.exists()) return;
              const serverCase = docToCase(item.targetId, snap.data() as Record<string, unknown>);
              if (hasConflictingChanges(serverCase, { deletedAt: item.deletedAtIso }, item.baseUpdatedAtIso)) {
                throw new ConflictDetectedError(serverCase);
              }
              tx.update(caseDoc(uid, item.targetId), {
                deletedAt: item.deletedAtIso,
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
              saveConflicts(uid, detectedConflicts);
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
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (item.payload.notes)  firestoreHearing.notes  = item.payload.notes;
          if (item.payload.result) firestoreHearing.result = item.payload.result;
          await setDoc(hearingDoc(uid, item.caseId, item.targetId), firestoreHearing);
          if (item.payload.completed) {
            await updateDoc(hearingDoc(uid, item.caseId, item.targetId), {
              completed: true,
              updatedAt: serverTimestamp(),
            });
          }
        } else if (item.kind === 'updateHearing') {
          try {
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(hearingDoc(uid, item.caseId, item.targetId));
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
              tx.update(hearingDoc(uid, item.caseId, item.targetId), buildCleanHearingPatch(item.patch, serverH));
            });
          } catch (err) {
            if (err instanceof HearingConflictDetectedError) {
              const cachedCase = loadCloudCache(uid).cases.find(c => c.id === item.caseId);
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
              saveConflicts(uid, detectedConflicts);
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
        } else if (item.kind === 'deleteHearing') {
          try {
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(hearingDoc(uid, item.caseId, item.targetId));
              if (!snap.exists()) return;
              const serverH = docToHearing(item.targetId, snap.data() as Record<string, unknown>);
              if (hasConflictingHearingChanges(serverH, {}, true, item.baseUpdatedAtIso)) {
                throw new HearingConflictDetectedError(serverH);
              }
              tx.delete(hearingDoc(uid, item.caseId, item.targetId));
            });
          } catch (err) {
            if (err instanceof HearingConflictDetectedError) {
              const cachedCase = loadCloudCache(uid).cases.find(c => c.id === item.caseId);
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
              saveConflicts(uid, detectedConflicts);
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
        }

        remaining = remaining.filter(m => m.mutationId !== item.mutationId);
        saveOutbox(uid, remaining);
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
  }, [updateSyncStatus]);

  const retrySync = useCallback(async () => {
    const uid = uidRef.current;
    if (!uid) return;
    if (isOfflineBrowser()) {
      setSyncStatus('offline');
      toast.add({
        type: 'error',
        title: 'Still offline',
        description: 'Connect to the internet to synchronize pending changes.',
      });
      return;
    }
    await flushOutbox(uid);
  }, [flushOutbox]);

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
      const uid = uidRef.current;
      if (uid) {
        const queued = loadOutbox(uid);
        if (queued.length > 0 || sdkPendingWrites || pendingWriteSourcesRef.current.size > 0) {
          updateSyncStatus('syncing');
          void flushOutbox(uid);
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
      const uid = uidRef.current;
      if (!uid) return;
      const queued = loadOutbox(uid);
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

  // Subscribe to Firestore when signed in, or load local Guest workspace when signed out.
  useEffect(() => {
    pendingWriteSourcesRef.current.clear();
    hasServerSnapshotRef.current = false;
    if (!user) {
      uidRef.current = null;
      const timer = window.setTimeout(() => {
        const guestData = loadGuestStore();
        setBaseCases(guestData.cases);
        setBaseHearings(guestData.hearings);
        setOutbox([]);
        setConflicts([]);
        setSdkPendingWrites(false);
        setLoaded(true);
        updateSyncStatus(isOfflineBrowser() ? 'offline' : 'online');
        setSyncError(null);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    const uid = user.uid;
    uidRef.current = uid;

    // Immediately hydrate cached cloud data + outbox + conflicts so offline reloads work cleanly.
    const cachedCloud = loadCloudCache(uid);
    const initialOutbox = loadOutbox(uid);
    const initialConflicts = loadConflicts(uid);
    const hydrateTimer = window.setTimeout(() => {
      setOutbox(initialOutbox);
      setConflicts(initialConflicts);
      if (cachedCloud.cases.length > 0 || cachedCloud.hearings.length > 0) {
        setBaseCases(cachedCloud.cases);
        setBaseHearings(cachedCloud.hearings);
        setLoaded(true);
      }
      if (isOfflineBrowser()) {
        updateSyncStatus('offline');
      } else if (initialOutbox.length > 0) {
        void flushOutbox(uid);
      }
    }, 0);

    const hearingUnsubs = new Map<string, Unsubscribe>();
    const casesQ = query(casesCol(uid), orderBy('createdAt', 'desc'));
    const unsubCases = onSnapshot(casesQ, { includeMetadataChanges: true }, (snap) => {
      const newCases = snap.docs.map(d => docToCase(d.id, d.data() as Record<string, unknown>));
      // Never wipe cached data on an empty cache response while offline if we already had records.
      if (newCases.length === 0 && isOfflineBrowser() && loadCloudCache(uid).cases.length > 0) {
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
        saveCloudCache(uid, newCases, loadCloudCache(uid).hearings);
      }

      const hasSdkPending = pendingWriteSourcesRef.current.size > 0;
      setSdkPendingWrites(hasSdkPending);

      if (hasSdkPending) {
        updateSyncStatus(isOfflineBrowser() ? 'offline' : 'pending');
      } else if (
        loadOutbox(uid).length === 0 &&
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
        const hQ = query(hearingsCol(uid, c.id), orderBy('date', 'asc'));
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
            if (!hSnap.metadata.fromCache) {
              saveCloudCache(uid, newCases, merged);
            }
            return merged;
          });
        }, () => {
          // Preserve cached hearings cleanly if a transient/offline snapshot error occurs.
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
      // Preserve cached cases on offline/network listener error instead of wiping state.
      setLoaded(true);
      if (navigator.onLine) {
        toast.add({
          type: 'error',
          title: 'Could not sync cases',
          description: 'Showing locally cached cases. Check your connection.',
        });
      }
    });

    return () => {
      window.clearTimeout(hydrateTimer);
      unsubCases();
      hearingUnsubs.forEach(unsubscribe => unsubscribe());
    };
  }, [user, flushOutbox, updateSyncStatus]);

  const resetGuestSampleData = useCallback(() => {
    if (user) return;
    const sample = createSampleGuestData();
    saveGuestCases(sample.cases);
    saveGuestHearings(sample.hearings);
    setBaseCases(sample.cases);
    setBaseHearings(sample.hearings);
    toast.add({ type: 'success', title: 'Sample data restored' });
  }, [user]);

  // ── CASE CRUD ─────────────────────────────────────────────────────────────
  const addCase = useCallback(async (d: Partial<Case>): Promise<Case> => {
    const id = genId();
    const isoNow = nowISO();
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
      fee: d.fee,
      feesPaid: d.feesPaid,
      notes: d.notes,
      nextHearingDate: d.nextHearingDate || null,
      ownerId: user ? user.uid : 'guest',
      members: {},
      memberIds: [],
      createdAt: isoNow,
      updatedAt: isoNow,
      deletedAt: null,
    };

    if (!user) {
      setBaseCases(prev => {
        const next = [returned, ...prev];
        saveGuestCases(next);
        return next;
      });
      if (d.nextHearingDate) {
        const initialHearing: Hearing = {
          id: `initial-${d.nextHearingDate}`,
          caseId: id,
          date: d.nextHearingDate,
          completed: false,
          createdAt: isoNow,
          updatedAt: isoNow,
        };
        setBaseHearings(prev => {
          const next = [...prev, initialHearing];
          saveGuestHearings(next);
          return next;
        });
      }
      return returned;
    }

    const uid = user.uid;
    const mutation: OutboxMutation = {
      mutationId: genId(),
      kind: 'addCase',
      targetId: id,
      payload: returned,
      hasInitialHearing: Boolean(d.nextHearingDate),
      createdAtIso: isoNow,
    };

    if (isOfflineBrowser()) {
      queueMutation(uid, mutation);
      return returned;
    }

    updateSyncStatus('syncing');
    setSyncError(null);
    try {
      const batch = writeBatch(db);
      batch.set(caseDoc(uid, id), buildNewCaseFirestoreDoc(uid, returned));
      if (d.nextHearingDate) {
        const initialHearingId = `initial-${d.nextHearingDate}`;
        batch.set(hearingDoc(uid, id, initialHearingId), {
          caseId: id,
          date: d.nextHearingDate,
          completed: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setSyncError(null);
      updateSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
      return returned;
    } catch (error) {
      if (isNetworkUnavailableError(error)) {
        queueMutation(uid, mutation);
        return returned;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, queueMutation, updateSyncStatus]);

  const ensureInitialHearing = useCallback(async (caseId: string, date: string): Promise<void> => {
    const initialId = `initial-${date}`;
    if (!user) {
      const isoNow = nowISO();
      setBaseHearings(prev => {
        if (prev.some(h => h.caseId === caseId && (h.id === initialId || h.date === date))) return prev;
        const next: Hearing[] = [
          ...prev,
          { id: initialId, caseId, date, completed: false, createdAt: isoNow, updatedAt: isoNow },
        ];
        saveGuestHearings(next);
        return next;
      });
      return;
    }

    if (isOfflineBrowser()) return;

    const uid = user.uid;
    const initialHearingRef = hearingDoc(uid, caseId, initialId);
    await runTransaction(db, async (transaction) => {
      const existing = await transaction.get(initialHearingRef);
      if (existing.exists()) return;
      transaction.set(initialHearingRef, {
        caseId,
        date,
        completed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  }, [user]);

  const updateCase = useCallback(async (id: string, d: Partial<Case>): Promise<void> => {
    if (!user) {
      const isoNow = nowISO();
      const next = baseCases.map(c => c.id === id
        ? { ...c, ...d, id: c.id, ownerId: c.ownerId, createdAt: c.createdAt, updatedAt: isoNow }
        : c);
      if (next.every(c => c.id !== id)) throw new Error('This case could not be found. Refresh the page and try again.');
      try {
        localStorage.setItem(GUEST_CASES_KEY, JSON.stringify(next));
        localStorage.setItem(GUEST_INIT_KEY, '1');
      } catch {
        throw new Error('Your browser blocked local storage, so these changes could not be saved. Allow site storage and try again.');
      }
      setBaseCases(next);
      return;
    }

    const uid = user.uid;
    const existing = rawCases.find(c => c.id === id);
    const isoNow = nowISO();
    const mutation: OutboxMutation = {
      mutationId: genId(),
      kind: 'updateCase',
      targetId: id,
      baseUpdatedAtIso: existing?.updatedAt || isoNow,
      patch: d,
      createdAtIso: isoNow,
    };

    if (isOfflineBrowser()) {
      queueMutation(uid, mutation);
      return;
    }

    updateSyncStatus('syncing');
    setSyncError(null);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(caseDoc(uid, id));
        if (!snap.exists()) {
          throw new Error('This case could not be found on the server.');
        }
        const serverCase = docToCase(id, snap.data() as Record<string, unknown>);
        if (existing && hasConflictingChanges(serverCase, d, existing.updatedAt)) {
          throw new ConflictDetectedError(serverCase);
        }
        tx.update(caseDoc(uid, id), buildCleanCasePatch(d, serverCase));
      });
      setSyncError(null);
      updateSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
    } catch (error) {
      if (error instanceof ConflictDetectedError) {
        const conflict: SyncConflict = {
          id: genId(),
          caseId: id,
          detectedAtIso: isoNow,
          baseUpdatedAtIso: existing?.updatedAt || isoNow,
          serverCase: error.serverCase,
          localCase: { ...error.serverCase, ...d, updatedAt: isoNow },
          localPatch: d,
          mutationId: mutation.mutationId,
        };
        setConflicts(prev => {
          const nextConflicts = [...prev, conflict];
          saveConflicts(uid, nextConflicts);
          return nextConflicts;
        });
        setSyncError('Sync conflict detected. Resolve conflict to finish syncing.');
        updateSyncStatus('failed');
        throw error;
      }
      if (isNetworkUnavailableError(error)) {
        queueMutation(uid, mutation);
        return;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, baseCases, rawCases, queueMutation, updateSyncStatus]);

  const deleteCase = useCallback(async (id: string): Promise<void> => {
    if (!user) {
      const isoNow = nowISO();
      setBaseCases(prev => {
        const next = prev.map(c => (c.id === id ? { ...c, deletedAt: isoNow, updatedAt: isoNow } : c));
        saveGuestCases(next);
        return next;
      });
      setBaseHearings(prev => {
        const next = prev.filter(h => h.caseId !== id);
        saveGuestHearings(next);
        return next;
      });
      return;
    }

    const uid = user.uid;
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
      queueMutation(uid, mutation);
      return;
    }

    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(caseDoc(uid, id));
        if (!snap.exists()) return;
        const serverCase = docToCase(id, snap.data() as Record<string, unknown>);
        if (existing && hasConflictingChanges(serverCase, { deletedAt: isoNow }, existing.updatedAt)) {
          throw new ConflictDetectedError(serverCase);
        }
        tx.update(caseDoc(uid, id), { deletedAt: isoNow, updatedAt: serverTimestamp() });
      });
      setSyncError(null);
      updateSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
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
          saveConflicts(uid, nextConflicts);
          return nextConflicts;
        });
        setSyncError('Sync conflict detected. Resolve conflict to finish syncing.');
        updateSyncStatus('failed');
        throw error;
      }
      if (isNetworkUnavailableError(error)) {
        queueMutation(uid, mutation);
        return;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, rawCases, queueMutation, updateSyncStatus]);

  const getCase = useCallback((id: string) =>
    rawCases.find(c => c.id === id && !c.deletedAt), [rawCases]);

  const getCaseHearings = useCallback((caseId: string) =>
    hearings.filter(h => h.caseId === caseId).sort((a, b) => b.date.localeCompare(a.date)),
    [hearings]);

  // ── HEARING CRUD ──────────────────────────────────────────────────────────
  const addHearing = useCallback(async (
    d: Partial<Hearing> & { caseId: string; date: string }
  ): Promise<Hearing> => {
    const id = genId();
    const isoNow = nowISO();
    const returnedHearing: Hearing = {
      id,
      caseId: d.caseId,
      date: d.date,
      notes: d.notes,
      result: d.result,
      completed: false,
      createdAt: isoNow,
      updatedAt: isoNow,
    };

    if (!user) {
      const merged = [...hearings.filter(h => h.caseId === d.caseId), returnedHearing];
      const nextDate = computeNextDate(d.caseId, merged);
      setBaseHearings(prev => {
        const next = [...prev, returnedHearing];
        saveGuestHearings(next);
        return next;
      });
      setBaseCases(prev => {
        const next = prev.map(c => (c.id === d.caseId ? { ...c, nextHearingDate: nextDate, updatedAt: isoNow } : c));
        saveGuestCases(next);
        return next;
      });
      return returnedHearing;
    }

    const uid = user.uid;
    const merged = [...hearings.filter(h => h.caseId === d.caseId), returnedHearing];
    const nextDate = computeNextDate(d.caseId, merged);
    const parentCase = rawCases.find(c => c.id === d.caseId);

    if (isOfflineBrowser()) {
      queueMutation(uid, {
        mutationId: genId(),
        kind: 'addHearing',
        targetId: id,
        caseId: d.caseId,
        payload: returnedHearing,
        createdAtIso: isoNow,
      });
      queueMutation(uid, {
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
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (d.notes)  firestoreHearing.notes  = d.notes;
      if (d.result) firestoreHearing.result = d.result;

      await setDoc(hearingDoc(uid, d.caseId, id), firestoreHearing);
      await recalcNextHearing(uid, d.caseId, merged);
      setSyncError(null);
      updateSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
      return returnedHearing;
    } catch (error) {
      if (isNetworkUnavailableError(error)) {
        queueMutation(uid, {
          mutationId: genId(),
          kind: 'addHearing',
          targetId: id,
          caseId: d.caseId,
          payload: returnedHearing,
          createdAtIso: isoNow,
        });
        queueMutation(uid, {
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
  }, [user, hearings, rawCases, recalcNextHearing, queueMutation, updateSyncStatus]);

  const updateHearing = useCallback(async (id: string, d: Partial<Hearing>): Promise<void> => {
    const hearing = hearings.find(h => h.id === id);
    if (!hearing) throw new Error('Hearing not found');

    if (!user) {
      const isoNow = nowISO();
      const updatedHearing = { ...hearing, ...d, id, caseId: hearing.caseId, updatedAt: isoNow };
      const nextHearings = hearings.map(h => (h.id === id ? updatedHearing : h));
      saveGuestHearings(nextHearings);
      setBaseHearings(nextHearings);
      if (d.completed !== undefined || d.date !== undefined) {
        const nextDate = computeNextDate(hearing.caseId, nextHearings);
        setBaseCases(prev => {
          const next = prev.map(c => (c.id === hearing.caseId ? { ...c, nextHearingDate: nextDate, updatedAt: isoNow } : c));
          saveGuestCases(next);
          return next;
        });
      }
      return;
    }

    const uid = user.uid;
    const isoNow = nowISO();
    const updatedHearing = { ...hearing, ...d, id, caseId: hearing.caseId };
    const updatedHearings = [
      ...hearings.filter(h => h.caseId === hearing.caseId && h.id !== id),
      updatedHearing,
    ];
    const parentCase = rawCases.find(c => c.id === hearing.caseId);

    const queueHearingOffline = () => {
      queueMutation(uid, {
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
        queueMutation(uid, {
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
        const snap = await tx.get(hearingDoc(uid, hearing.caseId, id));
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
        tx.update(hearingDoc(uid, hearing.caseId, id), buildCleanHearingPatch(d, serverH));
      });
      if (d.completed !== undefined || d.date !== undefined) {
        await recalcNextHearing(uid, hearing.caseId, updatedHearings);
      }
      setSyncError(null);
      updateSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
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
          saveConflicts(uid, nextConflicts);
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
  }, [user, hearings, rawCases, recalcNextHearing, queueMutation, updateSyncStatus]);

  const deleteHearing = useCallback(async (caseId: string, id: string): Promise<void> => {
    const targetHearing = hearings.find(h => h.caseId === caseId && h.id === id);
    if (!user) {
      const isoNow = nowISO();
      const remaining = hearings.filter(h => !(h.caseId === caseId && h.id === id));
      saveGuestHearings(remaining);
      setBaseHearings(remaining);
      const nextDate = computeNextDate(caseId, remaining);
      setBaseCases(prev => {
        const next = prev.map(c => (c.id === caseId ? { ...c, nextHearingDate: nextDate, updatedAt: isoNow } : c));
        saveGuestCases(next);
        return next;
      });
      return;
    }

    const uid = user.uid;
    const isoNow = nowISO();
    const remaining = hearings.filter(h => !(h.caseId === caseId && h.id === id));
    const parentCase = rawCases.find(c => c.id === caseId);
    const baseHearingUpdatedAt = targetHearing?.updatedAt || isoNow;

    const queueDeleteOffline = () => {
      queueMutation(uid, {
        mutationId: genId(),
        kind: 'deleteHearing',
        targetId: id,
        caseId,
        baseUpdatedAtIso: baseHearingUpdatedAt,
        createdAtIso: isoNow,
      });
      queueMutation(uid, {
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
        const snap = await tx.get(hearingDoc(uid, caseId, id));
        if (!snap.exists()) return;
        const serverH = docToHearing(id, snap.data() as Record<string, unknown>);
        if (targetHearing && hasConflictingHearingChanges(serverH, {}, true, targetHearing.updatedAt)) {
          throw new HearingConflictDetectedError(serverH);
        }
        tx.delete(hearingDoc(uid, caseId, id));
      });
      await recalcNextHearing(uid, caseId, remaining);
      setSyncError(null);
      updateSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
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
          saveConflicts(uid, nextConflicts);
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
  }, [user, hearings, rawCases, recalcNextHearing, queueMutation, updateSyncStatus]);

  const resolveConflict = useCallback(async (conflictId: string, strategy: ConflictStrategy): Promise<void> => {
    const uid = uidRef.current;
    if (!uid) return;
    const conflict = conflicts.find(c => c.id === conflictId);
    if (!conflict) return;

    if (conflict.entityKind === 'hearing') {
      if (strategy === 'keep_server') {
        const next = conflicts.filter(c => c.id !== conflictId);
        saveConflicts(uid, next);
        setConflicts(next);
        setSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
        toast.add({ type: 'success', title: 'Kept Server Hearing', description: `${conflict.caseLabel} hearing kept intact.` });
        return;
      }

      if (conflict.isDelete && strategy === 'keep_local') {
        if (isOfflineBrowser()) {
          queueMutation(uid, {
            mutationId: genId(),
            kind: 'deleteHearing',
            targetId: conflict.hearingId,
            caseId: conflict.caseId,
            baseUpdatedAtIso: conflict.serverHearing?.updatedAt || nowISO(),
            createdAtIso: nowISO(),
          });
        } else {
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(hearingDoc(uid, conflict.caseId, conflict.hearingId));
            if (snap.exists()) tx.delete(hearingDoc(uid, conflict.caseId, conflict.hearingId));
          });
          await recalcNextHearing(
            uid,
            conflict.caseId,
            hearings.filter(h => !(h.caseId === conflict.caseId && h.id === conflict.hearingId))
          );
          setSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
        }
      } else {
        const baseServerH = conflict.serverHearing ?? conflict.localHearing;
        const chosenPatch =
          strategy === 'smart_merge' && conflict.serverHearing
            ? mergeConflictingHearings(conflict.serverHearing, conflict.localHearing, conflict.localPatch)
            : conflict.localPatch;

        if (isOfflineBrowser()) {
          if (conflict.serverHearing) {
            queueMutation(uid, {
              mutationId: genId(),
              kind: 'updateHearing',
              targetId: conflict.hearingId,
              caseId: conflict.caseId,
              baseUpdatedAtIso: conflict.serverHearing.updatedAt,
              patch: chosenPatch,
              createdAtIso: nowISO(),
            });
          } else {
            queueMutation(uid, {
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
            const ref = hearingDoc(uid, conflict.caseId, conflict.hearingId);
            const snap = await tx.get(ref);
            if (!snap.exists()) {
              const recreated: Hearing = { ...baseServerH, ...chosenPatch };
              const payload: Record<string, unknown> = {
                caseId: conflict.caseId,
                date: recreated.date,
                completed: false,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              };
              if (recreated.notes) payload.notes = recreated.notes;
              if (recreated.result) payload.result = recreated.result;
              tx.set(ref, payload);
            } else {
              const latestServerH = docToHearing(conflict.hearingId, snap.data() as Record<string, unknown>);
              tx.update(ref, buildCleanHearingPatch(chosenPatch, latestServerH));
            }
          });
          setSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
        }
      }

      const next = conflicts.filter(c => c.id !== conflictId);
      saveConflicts(uid, next);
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
      saveConflicts(uid, next);
      setConflicts(next);
      setSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
      toast.add({ type: 'success', title: 'Kept Server Version', description: `${conflict.serverCase.clientName} kept intact.` });
      return;
    }

    const chosenPatch =
      strategy === 'smart_merge'
        ? mergeConflictingCases(conflict.serverCase, conflict.localCase, conflict.localPatch)
        : conflict.localPatch;

    if (isOfflineBrowser()) {
      queueMutation(uid, {
        mutationId: genId(),
        kind: 'updateCase',
        targetId: conflict.caseId,
        baseUpdatedAtIso: conflict.serverCase.updatedAt,
        patch: chosenPatch,
        createdAtIso: nowISO(),
      });
    } else {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(caseDoc(uid, conflict.caseId));
        if (!snap.exists()) return;
        const latestServer = docToCase(conflict.caseId, snap.data() as Record<string, unknown>);
        const finalPatch =
          strategy === 'smart_merge'
            ? mergeConflictingCases(latestServer, conflict.localCase, chosenPatch)
            : chosenPatch;
        tx.update(caseDoc(uid, conflict.caseId), buildCleanCasePatch(finalPatch, latestServer));
      });
      setSyncStatus(loadOutbox(uid).length > 0 ? 'pending' : 'synced');
    }

    const next = conflicts.filter(c => c.id !== conflictId);
    saveConflicts(uid, next);
    setConflicts(next);
    toast.add({
      type: 'success',
      title: strategy === 'smart_merge' ? 'Conflict Merged Safely' : 'Local Changes Applied',
      description: `${conflict.serverCase.clientName} updated without losing payment history.`,
    });
  }, [conflicts, hearings, queueMutation, recalcNextHearing]);

  const restoreBackup = useCallback(async (backup: VerifiedBackup): Promise<RestoreSummary> => {
    const plan = planBackupRestore({
      existingCases: rawCases,
      existingHearings: hearings,
      backupCases: backup.cases,
      backupHearings: backup.hearings,
    });

    if (!user) {
      saveGuestCases(plan.mergedCases);
      saveGuestHearings(plan.mergedHearings);
      setBaseCases(plan.mergedCases);
      setBaseHearings(plan.mergedHearings);
      return {
        casesAdded: plan.casesToAdd.length,
        casesUpdated: plan.casesToUpdate.length,
        casesPreserved: plan.casesSkippedNewer,
        hearingsAdded: plan.hearingsToAdd.length,
        hearingsUpdated: plan.hearingsToUpdate.length,
        hearingsPreserved: plan.hearingsSkippedNewer,
      };
    }

    const uid = user.uid;
    if (isOfflineBrowser()) {
      const isoNow = nowISO();
      for (const c of plan.casesToAdd) {
        queueMutation(uid, {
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
        queueMutation(uid, {
          mutationId: genId(),
          kind: 'updateCase',
          targetId: c.id,
          baseUpdatedAtIso: existingLocal?.updatedAt || c.updatedAt,
          patch: c,
          createdAtIso: isoNow,
        });
      }
      for (const h of plan.hearingsToAdd) {
        queueMutation(uid, {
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
        queueMutation(uid, {
          mutationId: genId(),
          kind: 'updateHearing',
          targetId: h.id,
          caseId: h.caseId,
          baseUpdatedAtIso: existingLocalH?.updatedAt || h.updatedAt,
          patch: h,
          createdAtIso: isoNow,
        });
      }
      return {
        casesAdded: plan.casesToAdd.length,
        casesUpdated: plan.casesToUpdate.length,
        casesPreserved: plan.casesSkippedNewer,
        hearingsAdded: plan.hearingsToAdd.length,
        hearingsUpdated: plan.hearingsToUpdate.length,
        hearingsPreserved: plan.hearingsSkippedNewer,
      };
    }

    const buildCaseFields = (c: Case) => {
      const payload: Record<string, unknown> = {
        clientName: c.clientName,
        caseNumber: c.caseNumber,
        court: c.court,
        status: c.status,
        nextHearingDate: c.nextHearingDate || null,
        updatedAt: serverTimestamp(),
        deletedAt: null,
      };
      if (c.caseName) payload.caseName = c.caseName;
      if (c.clientPhone) payload.clientPhone = c.clientPhone;
      if (c.caseType) payload.caseType = c.caseType;
      if (c.oppositeParty) payload.oppositeParty = c.oppositeParty;
      if (c.cnrNumber) payload.cnrNumber = c.cnrNumber;
      if (c.stage) payload.stage = c.stage;
      if (typeof c.fee === 'number' && Number.isFinite(c.fee)) payload.fee = c.fee;
      if (typeof c.feesPaid === 'number' && Number.isFinite(c.feesPaid)) payload.feesPaid = c.feesPaid;
      if (c.notes) payload.notes = c.notes;
      return payload;
    };

    let casesAdded = 0;
    let casesUpdated = 0;
    let casesPreserved = plan.casesSkippedNewer;
    let hearingsAdded = 0;
    let hearingsUpdated = 0;
    let hearingsPreserved = plan.hearingsSkippedNewer;

    // Verify each case against live server state inside a transaction so stale client state never overwrites newer server records.
    for (const c of [...plan.casesToAdd, ...plan.casesToUpdate]) {
      await runTransaction(db, async (tx) => {
        const ref = caseDoc(uid, c.id);
        const snap = await tx.get(ref);
        if (!snap.exists()) {
          tx.set(ref, {
            ...buildCaseFields(c),
            ownerId: uid,
            members: {},
            memberIds: [],
            createdAt: serverTimestamp(),
          });
          casesAdded += 1;
          return;
        }
        const serverCase = docToCase(c.id, snap.data() as Record<string, unknown>);
        if (serverCase.deletedAt || toMs(c.updatedAt) > toMs(serverCase.updatedAt)) {
          tx.update(ref, buildCaseFields(c));
          casesUpdated += 1;
        } else {
          casesPreserved += 1;
        }
      });
    }

    for (const h of [...plan.hearingsToAdd, ...plan.hearingsToUpdate]) {
      await runTransaction(db, async (tx) => {
        const ref = hearingDoc(uid, h.caseId, h.id);
        const snap = await tx.get(ref);
        if (!snap.exists()) {
          const hPayload: Record<string, unknown> = {
            caseId: h.caseId,
            date: h.date,
            completed: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (h.notes) hPayload.notes = h.notes;
          if (h.result) hPayload.result = h.result;
          tx.set(ref, hPayload);
          hearingsAdded += 1;
          return;
        }
        const serverH = docToHearing(h.id, snap.data() as Record<string, unknown>);
        if (toMs(h.updatedAt) > toMs(serverH.updatedAt)) {
          const hUpdate: Record<string, unknown> = {
            date: h.date,
            completed: h.completed,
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
      if (h.completed) {
        await updateDoc(hearingDoc(uid, h.caseId, h.id), {
          completed: true,
          ...(h.result ? { result: h.result } : {}),
          updatedAt: serverTimestamp(),
        });
      }
    }

    return {
      casesAdded,
      casesUpdated,
      casesPreserved,
      hearingsAdded,
      hearingsUpdated,
      hearingsPreserved,
    };
  }, [user, rawCases, hearings, queueMutation]);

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
      isGuestMode: !user,
      isOnline,
      justCameOnline,
      syncStatus,
      syncError,
      pendingCount: outbox.length,
      conflicts,
      retrySync,
      resolveConflict,
      resetGuestSampleData,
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
