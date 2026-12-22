"use client";
import { canCreateInitialHearing, createDiaryTracker, resolveDiaryWorkspace, scheduleWarning } from "./diary-status";
import { diaryCasesQuery } from "./diary-queries.mjs";
import { AppLogo } from '@/components/app-logo';
import {
  createContext, useContext, useState, useEffect, useCallback, useMemo, useRef,
  type ReactNode
} from 'react';
import {
  collection, doc, documentId, getDoc, getDocs, getDocsFromServer, limit, onSnapshot, onSnapshotsInSync, setDoc,
  query, orderBy, serverTimestamp, startAfter, Timestamp, where, writeBatch, runTransaction, deleteField,
  waitForPendingWrites, type DocumentData, type QueryConstraint, type QueryDocumentSnapshot, type QuerySnapshot
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/lib/auth';
import { toast } from '@/components/ui/toast';
import {
  buildBackupFile,
  planBackupRestore,
  type RestoreProgress,
  type RestoreSummary,
  type VerifiedBackup,
} from './backup';
import {
  makeInitialHearingId,
  normalizeHearingId,
} from './hearing-id';
import {
  applyOutboxOverlay,
  assertActiveScopeAndRole,
  assertCasesPageCursorCollectionPath,
  assertCasesPageCursorScope,
  assertConsistentBackupCaptureWindow,
  buildCasesPageResult,
  canExportOfflineCompleteBackup,
  canSafelyCompleteRestoredHearing,
  acknowledgeOutboxMutationAsync,
  prepareOutboxReplayAsync,
  runWithOutboxLock,
  createOneShotAuthRefreshGuard,
  enqueueAndVerifyPendingRecalcAsync,
  enqueueOutboxMutation,
  enqueueOutboxMutationDurableAsync,
  hasConflictingChanges,
  hasConflictingFinanceChanges,
  hasConflictingHearingChanges,
  isOutboxMutationExpiredForAutoReplay,
  isScopeCallbackValid,
  loadCloudCacheAsync,
  loadConflicts,
  loadOutbox,
  loadOutboxAsync,
  loadPendingCompletionsAsync,
  loadPendingRecalcAsync,
  makePendingCompletionKey,
  mergeConflictingCases,
  mergeConflictingFinances,
  mergeConflictingHearings,
  mergeScopedCacheArray,
  migrateLegacyCaseFinanceTransaction,
  normalizeCasesPageSize,
  normalizeOutboxHearingTargetId,
  prepareCompleteWorkspaceBackupPayload,
  runReadPermissionDeniedRecovery,
  readConsistentCaseWithRetry,
  removeAndVerifyPendingRecalcAsync,
  removePendingCompletionAsync,
  replayUpdateHearingTransaction,
  resolveNextHearingDateFromServer,
  resolveScopedData,
  saveCloudCacheAsync,
  saveConflicts,
  savePendingCompletionsAsync,
  shouldRestoreFinanceRecord,
  stripLegacyCaseFees,
  toMs,
  validateCaseLookupId,
  type CaseByIdResult,
  type CasesPageCursor,
  type CasesPageResult,
  type ConflictStrategy,
  type MutationWriteOutcome,
  type OutboxMutation,
  type PendingCompletionRecord,
  type ScopedSlice,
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
    createdAt: toConfirmedServerISO(data.createdAt),
    updatedAt: hasPendingWrites ? '' : toConfirmedServerISO(data.updatedAt),
    deletedAt: (data.deletedAt as string | null) ?? null,
  };
}

// Preserve the newest-first register order without filtering out undated
// cases on the server. Unknown creation dates sort after known dates.
function readDiaryCases(snapshot: QuerySnapshot): Case[] {
  return snapshot.docs
    .map(d => docToCase(d.id, d.data(), snapshot.metadata.hasPendingWrites || d.metadata.hasPendingWrites))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

/** Deserialise a raw Firestore doc into a typed Hearing */
function docToHearing(id: string, data: Record<string, unknown>, hasPendingWrites = false): Hearing {
  return {
    id,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : undefined,
    caseId: (data.caseId as string) || '',
    date: (data.date as string) || '',
    time: typeof data.time === 'string' ? data.time : undefined,
    notes: data.notes as string | undefined,
    result: data.result as string | undefined,
    completed: Boolean(data.completed),
    createdByUid: data.createdByUid as string | undefined,
    createdByName: data.createdByName as string | undefined,
    updatedByUid: data.updatedByUid as string | undefined,
    updatedByName: data.updatedByName as string | undefined,
    createdAt: toISO(data.createdAt),
    updatedAt: hasPendingWrites ? '' : toConfirmedServerISO(data.updatedAt),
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
const workspaceHearingsCol = (workspaceId: string) =>
  collection(db, 'users', workspaceId, 'hearings');
const workspaceHearingDoc = (workspaceId: string, hId: string) =>
  doc(db, 'users', workspaceId, 'hearings', hId);
const hearingReceiptDoc = (workspaceId: string, mutationId: string) =>
  doc(db, 'users', workspaceId, 'hearingMutationReceipts', mutationId);
const caseFinancesCol = (workspaceId: string) => collection(db, 'users', workspaceId, 'caseFinances');
const caseFinanceDoc = (workspaceId: string, caseId: string) => doc(db, 'users', workspaceId, 'caseFinances', caseId);
const caseActivityCol = (workspaceId: string) => collection(db, 'users', workspaceId, 'caseActivity');
const caseActivityDoc = (workspaceId: string, activityId: string) => doc(db, 'users', workspaceId, 'caseActivity', activityId);

// ── Context types ─────────────────────────────────────────────────────────────
export type FinancesStatus = 'idle' | 'loading' | 'ready' | 'error';

interface StoreCtx {
  cases: Case[];
  hearings: Hearing[];
  loaded: boolean;
  diaryVerified: boolean;
  diaryWarning: string | null;
  canRetryDiary: boolean;
  diaryCheckedAt: string;
  retryDiary: () => void;
  casesServerConfirmed: boolean;
  hearingsServerConfirmed: boolean;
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
  acquireFinances: () => () => void;
  retryFinances: () => void;
  financesStatus: FinancesStatus;
  financesFromCache: boolean;
  financesServerConfirmed: boolean;
  financesError: string | null;
  exportCompleteWorkspaceBackup: (accountLabel: string) => Promise<{ json: string; filename: string; counts: { cases: number; hearings: number } }>;
  getCasesPage: (options?: {
    pageSize?: number;
    cursor?: CasesPageCursor<QueryDocumentSnapshot<DocumentData>> | null;
  }) => Promise<CasesPageResult<CasesPageCursor<QueryDocumentSnapshot<DocumentData>>>>;
  getCaseById: (caseId: string) => Promise<CaseByIdResult>;
  addCase: (d: Partial<Case>) => Promise<Case>;
  ensureInitialHearing: (caseId: string, date: string) => Promise<void>;
  updateCase: (id: string, d: Partial<Case>) => Promise<MutationWriteOutcome>;
  deleteCase: (id: string) => Promise<MutationWriteOutcome>;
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
  delete updates.ownerId;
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

const EMPTY_CASES: Case[] = [];
const EMPTY_HEARINGS: Hearing[] = [];
const EMPTY_FINANCES: Record<string, CaseFinanceRecord> = {};
const EMPTY_ACTIVITIES: CaseActivityEntry[] = [];
const EMPTY_OUTBOX: OutboxMutation[] = [];
const EMPTY_CONFLICTS: SyncConflict[] = [];

// ── Provider ──────────────────────────────────────────────────────────────────
export function DataProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return <SessionData key={user?.uid}>{children}</SessionData>;
}

type ReadSource = 'Workspace' | 'Membership' | 'Invitations' | 'Cases' | 'Hearings' | 'Activity' | 'Fees';

function SessionData({ children }: { children: ReactNode }) {
  const { user, displayName } = useAuth();
  const [baseCasesState, setBaseCasesState] = useState<ScopedSlice<Case[]>>({ scopeKey: '', data: EMPTY_CASES });
  const [casesServerConfirmedState, setCasesServerConfirmedState] = useState<ScopedSlice<boolean>>({ scopeKey: '', data: false });
  const [baseHearingsState, setBaseHearingsState] = useState<ScopedSlice<Hearing[]>>({ scopeKey: '', data: EMPTY_HEARINGS });
  const [hearingsServerConfirmedState, setHearingsServerConfirmedState] = useState<ScopedSlice<boolean>>({ scopeKey: '', data: false });
  const [baseFinancesState, setBaseFinancesState] = useState<ScopedSlice<Record<string, CaseFinanceRecord>>>({ scopeKey: '', data: EMPTY_FINANCES });
  const [financesStatusState, setFinancesStatusState] = useState<ScopedSlice<FinancesStatus>>({ scopeKey: '', data: 'idle' });
  const [financesFromCacheState, setFinancesFromCacheState] = useState<ScopedSlice<boolean>>({ scopeKey: '', data: false });
  const [financesServerConfirmedState, setFinancesServerConfirmedState] = useState<ScopedSlice<boolean>>({ scopeKey: '', data: false });
  const [financesErrorState, setFinancesErrorState] = useState<ScopedSlice<string | null>>({ scopeKey: '', data: null });
  const financesLeaseCountRef = useRef(0);
  const [financesRequested, setFinancesRequested] = useState(false);
  const [financesRetryNonce, setFinancesRetryNonce] = useState(0);
  const [authRecoveryNonce, setAuthRecoveryNonce] = useState(0);
  const authRefreshGuardRef = useRef(createOneShotAuthRefreshGuard());
  const [baseActivitiesState, setBaseActivitiesState] = useState<ScopedSlice<CaseActivityEntry[]>>({ scopeKey: '', data: EMPTY_ACTIVITIES });
  const [outboxState, setOutboxState] = useState<ScopedSlice<OutboxMutation[]>>({ scopeKey: '', data: EMPTY_OUTBOX });
  const outboxRef = useRef<OutboxMutation[]>([]);
  const [conflictsState, setConflictsState] = useState<ScopedSlice<SyncConflict[]>>({ scopeKey: '', data: EMPTY_CONFLICTS });
  const [recovering, setRecovering] = useState(false);
  const [queueReady, setQueueReady] = useState<{ scope: string; generation: number } | null>(null);
  const [checked, setChecked] = useState<ScopedSlice<string>>({ scopeKey: '', data: '' });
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

  const workspaceId = resolveDiaryWorkspace(user?.uid || '', effectiveLink, effectiveMembership);
  const workspaceRole: WorkspaceRole = effectiveLink?.role === 'senior' && workspaceId ? 'senior' : 'junior';
  const workspaceName = !workspaceId ? 'Checking workspace' : workspaceRole === 'junior'
    ? (effectiveLink?.seniorName || 'Senior Workspace')
    : (displayName || user?.displayName || 'My Workspace');
  const storageScope = user && workspaceId ? `${user.uid}:${workspaceId}` : '';
  const userUid = user?.uid || '';
  const userEmail = user?.email || '';
  const workspaceLinkRole = workspaceLink?.role || '';
  const workspaceLinkId = workspaceLink?.workspaceId || '';

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [justCameOnline, setJustCameOnline] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatusKind>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online'
  );
  const [syncError, setSyncError] = useState<string | null>(null);
  // A successful outbox replay cannot clear a denied listener. Only a fresh
  // server acknowledgement from that source can do so.
  const [denials, setDenials] = useState<Partial<Record<ReadSource, string>>>({});
  const confirmRead = useCallback((source: ReadSource, confirmed: boolean) => {
    if (!confirmed) return;
    setDenials(prev => {
      if (!(source in prev)) return prev;
      const next = { ...prev };
      delete next[source];
      return next;
    });
  }, []);
  const denied = (Object.keys(denials) as ReadSource[]).find(source => {
    if (source === 'Membership') return workspaceLinkRole === 'junior' && denials[source] === workspaceLinkId;
    if (source === 'Fees' && !financesRequested) return false;
    return denials[source] === userUid || denials[source] === storageScope;
  });
  const [sdkPendingWrites, setSdkPendingWrites] = useState(false);

  const flushingRef = useRef(false);
  const syncMutationEpochRef = useRef(0);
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
  const userRef = useRef(user);
  const displayNameRef = useRef(displayName);

  const baseCases = useMemo(
    () => resolveScopedData(baseCasesState, storageScope, EMPTY_CASES),
    [baseCasesState, storageScope]
  );
  const casesServerConfirmed = useMemo(
    () => resolveScopedData(casesServerConfirmedState, storageScope, false),
    [casesServerConfirmedState, storageScope]
  );
  const baseHearings = useMemo(
    () => resolveScopedData(baseHearingsState, storageScope, EMPTY_HEARINGS),
    [baseHearingsState, storageScope]
  );
  const hearingsServerConfirmed = useMemo(
    () => resolveScopedData(hearingsServerConfirmedState, storageScope, false),
    [hearingsServerConfirmedState, storageScope]
  );
  const baseFinances = useMemo(
    () =>
      workspaceRole === 'senior'
        ? resolveScopedData(baseFinancesState, storageScope, EMPTY_FINANCES)
        : EMPTY_FINANCES,
    [workspaceRole, baseFinancesState, storageScope]
  );
  const financesStatus = useMemo<FinancesStatus>(
    () =>
      workspaceRole === 'senior'
        ? resolveScopedData(financesStatusState, storageScope, 'idle')
        : 'idle',
    [workspaceRole, financesStatusState, storageScope]
  );
  const financesFromCache = useMemo(
    () =>
      workspaceRole === 'senior'
        ? resolveScopedData(financesFromCacheState, storageScope, false)
        : false,
    [workspaceRole, financesFromCacheState, storageScope]
  );
  const financesServerConfirmed = useMemo(
    () =>
      workspaceRole === 'senior'
        ? resolveScopedData(financesServerConfirmedState, storageScope, false)
        : false,
    [workspaceRole, financesServerConfirmedState, storageScope]
  );
  const financesError = useMemo(
    () =>
      workspaceRole === 'senior'
        ? resolveScopedData(financesErrorState, storageScope, null)
        : null,
    [workspaceRole, financesErrorState, storageScope]
  );

  const acquireFinances = useCallback(() => {
    financesLeaseCountRef.current += 1;
    if (financesLeaseCountRef.current > 0) {
      setFinancesRequested(true);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      financesLeaseCountRef.current = Math.max(0, financesLeaseCountRef.current - 1);
      if (financesLeaseCountRef.current === 0) {
        setFinancesRequested(false);
      }
    };
  }, []);

  const retryFinances = useCallback(() => {
    setFinancesRetryNonce(n => n + 1);
  }, []);
  const baseActivities = useMemo(
    () => resolveScopedData(baseActivitiesState, storageScope, EMPTY_ACTIVITIES),
    [baseActivitiesState, storageScope]
  );
  const outbox = useMemo(
    () => resolveScopedData(outboxState, storageScope, EMPTY_OUTBOX),
    [outboxState, storageScope]
  );
  const conflicts = useMemo(
    () => resolveScopedData(conflictsState, storageScope, EMPTY_CONFLICTS),
    [conflictsState, storageScope]
  );

  const setOutbox = useCallback((nextQueue: OutboxMutation[], scopeKeyOverride?: string) => {
    syncMutationEpochRef.current += 1;
    const targetScope = scopeKeyOverride ?? storageScopeRef.current ?? '';
    setOutboxState({ scopeKey: targetScope, data: nextQueue });
  }, []);

  const syncScopedOutboxState = useCallback((nextQueue: OutboxMutation[], scopeKey: string) => {
    if (storageScopeRef.current !== scopeKey) return;
    outboxRef.current = nextQueue;
    setOutbox(nextQueue, scopeKey);
  }, [setOutbox]);

  const setConflicts = useCallback(
    (
      nextOrUpdater: SyncConflict[] | ((prev: SyncConflict[]) => SyncConflict[]),
      scopeKeyOverride?: string
    ) => {
      syncMutationEpochRef.current += 1;
      const targetScope = scopeKeyOverride ?? storageScopeRef.current ?? '';
      setConflictsState(prev => {
        const current = prev.scopeKey === targetScope ? prev.data : EMPTY_CONFLICTS;
        const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(current) : nextOrUpdater;
        return { scopeKey: targetScope, data: next };
      });
    },
    []
  );

  useEffect(() => {
    userRef.current = user;
    displayNameRef.current = displayName;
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
    // Query authoritative workspace hearings for this case; propagate error so nextHearingDate is never overwritten to null.
    const nextDate = await resolveNextHearingDateFromServer(caseId, async () => {
      const hearingsQuery = query(workspaceHearingsCol(wsId), where('caseId', '==', caseId));
      // A reopened browser can briefly lack an active Firestore connection.
      // Never infer an empty schedule from the local cache during recovery.
      for (let attempt = 0; ; attempt++) {
        try {
          const snap = await getDocsFromServer(hearingsQuery);
          return snap.docs.map(d => docToHearing(d.id, d.data() as Record<string, unknown>));
        } catch (error) {
          if (getFirestoreErrorCode(error) !== 'unavailable' || isOfflineBrowser() || attempt >= 2) throw error;
          await new Promise(resolve => window.setTimeout(resolve, attempt === 0 ? 1000 : 4500));
          if (workspaceIdRef.current !== wsId || isOfflineBrowser()) throw error;
        }
      }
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

  const enqueuePendingRecalc = useCallback(async (scopeKey: string, caseId: string) => {
    await enqueueAndVerifyPendingRecalcAsync(scopeKey, caseId);
  }, []);

  const retryPendingRecalculations = useCallback(async (wsId: string, scopeKey: string) => {
    if (isOfflineBrowser()) return;
    const pendingIds = await loadPendingRecalcAsync(scopeKey);
    if (pendingIds.length === 0) return;

    let lastError: unknown = null;
    let remainingFailureCount = 0;
    for (const caseId of pendingIds) {
      try {
        await recalcNextHearing(wsId, caseId);
        // 5. Remove pendingRecalc ONLY after successful server verification
        await removeAndVerifyPendingRecalcAsync(scopeKey, caseId);
      } catch (err) {
        lastError = err;
        remainingFailureCount += 1;
      }
    }
    if (lastError && remainingFailureCount > 0) {
      throw lastError;
    }
  }, [recalcNextHearing]);

  const queueMutation = useCallback(async (scopeKey: string, mutation: OutboxMutation): Promise<void> => {
    try {
      const nextQueue = await enqueueOutboxMutationDurableAsync<OutboxMutation>(scopeKey, mutation, {
        merge: enqueueOutboxMutation,
      });
      if (storageScopeRef.current !== scopeKey) return;
      syncScopedOutboxState(nextQueue, scopeKey);
      updateSyncStatus(isOfflineBrowser() ? 'offline' : 'pending');
    } catch (err) {
      const msg = err instanceof Error && err.message
        ? err.message
        : 'Offline changes could not be saved to device storage.';
      setSyncError(msg);
      updateSyncStatus('failed');
      throw err instanceof Error ? err : new Error(msg);
    }
  }, [updateSyncStatus, syncScopedOutboxState]);

  const buildReceiptDoc = (
    workspaceOwnerId: string,
    mutationId: string,
    kind: 'addHearing' | 'updateHearing' | 'deleteHearing' | 'restoreComplete',
    caseId: string,
    hearingId: string,
    actorUid: string
  ) => ({
    ownerId: workspaceOwnerId,
    mutationId,
    kind,
    caseId,
    hearingId,
    actorUid,
    createdAt: serverTimestamp(),
  });

  const recoverPendingCompletions = useCallback(async (wsId: string, actor: ActorMeta) => {
    if (isOfflineBrowser() || !actor.uid || workspaceRoleRef.current !== 'senior' || wsId !== actor.uid) return;
    const pending = await loadPendingCompletionsAsync(wsId);
    if (pending.length === 0) return;

    for (const rec of pending) {
      try {
        let shouldRetireRecord = false;
        await runTransaction(db, async (tx) => {
          const rRef = hearingReceiptDoc(wsId, rec.mutationId);
          const hRef = workspaceHearingDoc(wsId, rec.canonicalHearingId);
          const [rSnap, hSnap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
          const rawData = hSnap.exists() ? (hSnap.data() as Record<string, unknown>) : null;
          const safety = canSafelyCompleteRestoredHearing(rawData, rec, rSnap.exists());
          if (!safety.safe) {
            shouldRetireRecord = safety.retirePendingRecord;
            return;
          }
          tx.update(hRef, {
            completed: true,
            ...(rec.result ? { result: rec.result } : {}),
            updatedByUid: actor.uid,
            updatedByName: actor.name,
            updatedAt: serverTimestamp(),
          });
          tx.set(rRef, buildReceiptDoc(wsId, rec.mutationId, 'restoreComplete', rec.caseId, rec.canonicalHearingId, actor.uid));
          shouldRetireRecord = true;
        });
        if (shouldRetireRecord) {
          await removePendingCompletionAsync(rec.key);
        }
      } catch {
        // Leave pending record intact for next recovery attempt
      }
    }
  }, []);

  const replayOutbox = useCallback(async (wsId: string, scopeKey: string) => {
    if (storageScopeRef.current !== scopeKey || isOfflineBrowser()) return;
    const queue = await prepareOutboxReplayAsync<OutboxMutation>(scopeKey);
    if (storageScopeRef.current !== scopeKey) return;
    syncScopedOutboxState(queue, scopeKey);
    const actor = actorRef.current;
    if (queue.length > 0) {
      updateSyncStatus('syncing');
      setSyncError(null);
    }

    const acknowledge = async (id: string, recalcCaseId?: string) => {
      const next = await acknowledgeOutboxMutationAsync<OutboxMutation>(scopeKey, id, recalcCaseId);
      syncScopedOutboxState(next, scopeKey);
    };
    const detectedConflicts = loadConflicts(scopeKey);
    const persistConflicts = () => {
      if (!saveConflicts(scopeKey, detectedConflicts)) {
        throw new Error('Could not save a conflict on this device. The edit is still queued.');
      }
      if (storageScopeRef.current === scopeKey) setConflicts([...detectedConflicts], scopeKey);
    };
    let heldForReview = false;

    try {
      for (const item of queue) {
        if (storageScopeRef.current !== scopeKey) return;
        if (isOfflineBrowser()) {
          throw new Error('Lost internet connection while synchronizing.');
        }
        if (isOutboxMutationExpiredForAutoReplay(item.createdAtIso, Date.now())) {
          heldForReview = true;
          setSyncError(
            `Offline mutation (${item.kind}) from ${item.createdAtIso.slice(0, 10)} exceeded the automatic replay window and requires manual review.`
          );
          updateSyncStatus('failed');
          continue;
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
            const initialHearingId = makeInitialHearingId(item.targetId, item.payload.nextHearingDate);
            batch.set(workspaceHearingDoc(wsId, initialHearingId), {
              ownerId: wsId,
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
                persistConflicts();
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
                persistConflicts();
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
              persistConflicts();
            } else {
              throw err;
            }
          }
        } else if (item.kind === 'addHearing') {
          const hId = normalizeOutboxHearingTargetId(item.caseId, item.targetId);
          await runTransaction(db, async (tx) => {
            const rRef = hearingReceiptDoc(wsId, item.mutationId);
            const hRef = workspaceHearingDoc(wsId, hId);
            const [rSnap, hSnap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
            if (rSnap.exists()) return;
            if (!hSnap.exists()) {
              const firestoreHearing: Record<string, unknown> = {
                ownerId: wsId,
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
              if (item.payload.time) firestoreHearing.time = item.payload.time;
              if (item.payload.notes) firestoreHearing.notes = item.payload.notes;
              if (item.payload.result) firestoreHearing.result = item.payload.result;
              tx.set(hRef, firestoreHearing);
              tx.set(rRef, buildReceiptDoc(wsId, item.mutationId, 'addHearing', item.caseId, hId, actor.uid));
            }
          });
          if (item.payload.completed) {
            const compMutationId = `${item.mutationId}_cmp`;
            await runTransaction(db, async (tx) => {
              const r2Ref = hearingReceiptDoc(wsId, compMutationId);
              const hRef = workspaceHearingDoc(wsId, hId);
              const [r2Snap, hSnap] = await Promise.all([tx.get(r2Ref), tx.get(hRef)]);
              if (r2Snap.exists() || !hSnap.exists()) return;
              const rawData = hSnap.data() as Record<string, unknown>;
              const check = canSafelyCompleteRestoredHearing(
                rawData,
                {
                  key: compMutationId,
                  backupChecksum: item.mutationId,
                  workspaceId: wsId,
                  caseId: item.caseId,
                  canonicalHearingId: hId,
                  mutationId: compMutationId,
                  actorUid: actor.uid,
                  expectedDate: item.payload.date,
                  expectedNotes: item.payload.notes,
                  result: item.payload.result,
                  backupUpdatedAtIso: item.createdAtIso,
                  createdAtIso: item.createdAtIso,
                },
                r2Snap.exists()
              );
              if (!check.safe) return;
              tx.update(hRef, {
                completed: true,
                updatedByUid: actor.uid,
                updatedByName: actor.name,
                updatedAt: serverTimestamp(),
              });
              tx.set(r2Ref, buildReceiptDoc(wsId, compMutationId, 'restoreComplete', item.caseId, hId, actor.uid));
            });
          }
          await acknowledge(item.mutationId, item.caseId);
          continue;
        } else if (item.kind === 'updateHearing') {
          const hId = normalizeOutboxHearingTargetId(item.caseId, item.targetId);
          let committed = false;
          try {
            await runTransaction(db, async (tx) => {
              const rRef = hearingReceiptDoc(wsId, item.mutationId);
              const hRef = workspaceHearingDoc(wsId, hId);
              const aRef = caseActivityDoc(wsId, item.mutationId);
              const [rSnap, snap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
              await replayUpdateHearingTransaction({
                caseId: item.caseId,
                patch: item.patch,
                baseUpdatedAtIso: item.baseUpdatedAtIso,
                actor,
                createdAt: serverTimestamp(),
                getReceiptExists: async () => rSnap.exists(),
                getServerHearing: async () =>
                  snap.exists() ? docToHearing(hId, snap.data() as Record<string, unknown>) : null,
                updateHearing: (serverH) => {
                  tx.update(hRef, buildCleanHearingPatch(item.patch, serverH, actor));
                },
                setReceipt: () => {
                  tx.set(rRef, buildReceiptDoc(wsId, item.mutationId, 'updateHearing', item.caseId, hId, actor.uid));
                },
                setActivity: (payload) => {
                  tx.set(aRef, payload);
                },
                onConflict: (serverH) => new HearingConflictDetectedError(serverH),
              });
            });
            committed = true;
          } catch (err) {
            if (err instanceof HearingConflictDetectedError) {
              const cachedCase = latestCasesRef.current.find(c => c.id === item.caseId);
              const baseH: Hearing = err.serverHearing ?? {
                id: hId,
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
                hearingId: hId,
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
              persistConflicts();
              toast.add({
                type: 'error',
                title: 'Hearing sync conflict detected',
                description: `Hearing changes on ${conflict.caseLabel} conflicted with another device.`,
              });
            } else {
              throw err;
            }
          }
          await acknowledge(item.mutationId, committed ? item.caseId : undefined);
          continue;
        } else if (item.kind === 'deleteHearing') {
          const hId = normalizeOutboxHearingTargetId(item.caseId, item.targetId);
          let committed = false;
          try {
            await runTransaction(db, async (tx) => {
              const rRef = hearingReceiptDoc(wsId, item.mutationId);
              const hRef = workspaceHearingDoc(wsId, hId);
              const [rSnap, snap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
              if (rSnap.exists()) return;
              if (!snap.exists()) return;
              const serverH = docToHearing(hId, snap.data() as Record<string, unknown>);
              if (hasConflictingHearingChanges(serverH, {}, true, item.baseUpdatedAtIso)) {
                throw new HearingConflictDetectedError(serverH);
              }
              tx.delete(hRef);
              // Delete receipt is committed atomically with tx.delete and survives hearing deletion
              tx.set(rRef, buildReceiptDoc(wsId, item.mutationId, 'deleteHearing', item.caseId, hId, actor.uid));
            });
            committed = true;
          } catch (err) {
            if (err instanceof HearingConflictDetectedError) {
              const cachedCase = latestCasesRef.current.find(c => c.id === item.caseId);
              const conflict: SyncHearingConflict = {
                entityKind: 'hearing',
                id: genId(),
                caseId: item.caseId,
                hearingId: hId,
                caseLabel: cachedCase ? `${cachedCase.clientName} (${cachedCase.caseNumber})` : `Case ${item.caseId}`,
                detectedAtIso: nowISO(),
                baseUpdatedAtIso: item.baseUpdatedAtIso,
                serverHearing: err.serverHearing,
                localHearing: err.serverHearing ?? {
                  id: hId,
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
              persistConflicts();
              toast.add({
                type: 'error',
                title: 'Hearing deletion conflict',
                description: `Preserved hearing on ${conflict.caseLabel} because another device updated it.`,
              });
            } else {
              throw err;
            }
          }
          await acknowledge(item.mutationId, committed ? item.caseId : undefined);
          continue;
        }

        await acknowledge(item.mutationId);
      }

      // Do not run a second recovery on mount. An early empty query could
      // remove the next-date retry just as a queued hearing was committed.
      if (storageScopeRef.current !== scopeKey) return;
      await recoverPendingCompletions(wsId, actor);
      await retryPendingRecalculations(wsId, scopeKey);

      if (queue.length || pendingWriteSourcesRef.current.size) await waitForPendingWrites(db);
      if (storageScopeRef.current === scopeKey && !heldForReview) {
        if (outboxRef.current.length || pendingWriteSourcesRef.current.size) {
          updateSyncStatus('pending');
        } else {
          updateSyncStatus(hasServerSnapshotRef.current ? 'synced' : 'online');
        }
        setSyncError(null);
        setJustCameOnline(false);
      }
    } catch (error: unknown) {
      if (storageScopeRef.current === scopeKey) {
        const msg = formatSyncErrorMessage(error);
        setSyncError(msg);
        updateSyncStatus(isOfflineBrowser() ? 'offline' : 'failed');
      }
    }
  }, [recoverPendingCompletions, retryPendingRecalculations, updateSyncStatus, syncScopedOutboxState, setConflicts]);

  const flushOutbox = useCallback(async (wsId: string, scopeKey: string) => {
    if (isOfflineBrowser() || storageScopeRef.current !== scopeKey) return;
    // A separate replay lock serializes reconnects across tabs without blocking
    // durable offline edits while a network request is outstanding.
    await runWithOutboxLock('replay:' + scopeKey, async () => {
      if (isOfflineBrowser() || storageScopeRef.current !== scopeKey) return;
      flushingRef.current = true;
      setRecovering(true);
      syncMutationEpochRef.current += 1;
      try {
        await replayOutbox(wsId, scopeKey);
      } finally {
        flushingRef.current = false;
        setRecovering(false);
        syncMutationEpochRef.current += 1;
      }
    }).catch((err: unknown) => {
      if (storageScopeRef.current !== scopeKey) return;
      setSyncError(formatSyncErrorMessage(err));
      updateSyncStatus('failed');
    });
  }, [replayOutbox, updateSyncStatus]);

  const retrySync = useCallback(async () => {
    const wsId = workspaceIdRef.current;
    const scopeKey = storageScopeRef.current;
    if (isOfflineBrowser()) {
      updateSyncStatus('offline');
      toast.add({
        type: 'error',
        title: 'Still offline',
        description: 'Connect to the internet to synchronize pending changes.',
      });
      return;
    }
    if (denied || !wsId || !scopeKey) {
      // Firestore stops a denied listener permanently. Reattach all reads.
      authRefreshGuardRef.current.reset();
      setCasesServerConfirmedState({ scopeKey: '', data: false });
      setHearingsServerConfirmedState({ scopeKey: '', data: false });
      setAuthRecoveryNonce(n => n + 1);
      return;
    }
    await flushOutbox(wsId, scopeKey);
  }, [denied, flushOutbox, updateSyncStatus]);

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
        // Recalculate interrupted hearing changes even when the outbox is empty.
        updateSyncStatus('syncing');
        void flushOutbox(wsId, scopeKey);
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
  }, [flushOutbox, updateSyncStatus]);

  // Monitor Firestore snapshot sync state
  useEffect(() => {
    if (!userUid) return;
    const unsubSync = onSnapshotsInSync(db, () => {
      const scopeKey = storageScopeRef.current;
      if (!scopeKey) return;
      const hasSdkPending = pendingWriteSourcesRef.current.size > 0;
      if (
        outboxRef.current.length === 0 &&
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
  }, [userUid, updateSyncStatus]);

  useEffect(() => {
    authRefreshGuardRef.current.reset();
  }, [userUid]);

  const handleReadPermissionDenied = useCallback(
    (
      error: unknown,
      options: { source: ReadSource; current: () => boolean; scopeKey?: string; isFinance?: boolean; onNonPermissionError?: () => void }
    ) => {
      if (!options.current()) return;
      const initiatingUid = userRef.current?.uid ?? null;
      void runReadPermissionDeniedRecovery({
        error,
        guard: authRefreshGuardRef.current,
        initiatingUid,
        getCurrentUid: () => options.current() ? userRef.current?.uid ?? null : null,
        refreshToken: async () => {
          const activeUser = userRef.current;
          if (!activeUser || activeUser.uid !== initiatingUid) {
            throw new Error('Signed-in user changed');
          }
          await activeUser.getIdToken(true);
        },
        isFinance: options?.isFinance,
        onAuthRecovery: () => {
          setAuthRecoveryNonce((n) => n + 1);
        },
        onFinanceRetry: () => {
          setFinancesRetryNonce((n) => n + 1);
        },
        onSessionError: (message) => {
          setDenials(prev => ({ ...prev, [options.source]: options.scopeKey ?? initiatingUid ?? '' }));
          if (options?.isFinance && options.scopeKey) {
            setFinancesServerConfirmedState({ scopeKey: options.scopeKey, data: false });
            setFinancesErrorState({
              scopeKey: options.scopeKey,
              data: message,
            });
            setFinancesStatusState({ scopeKey: options.scopeKey, data: 'error' });
          }
          toast.add({
            type: 'error',
            title: options.source + ' · Session authorization error',
            description: message,
          });
        },
        onNonPermissionError: options?.onNonPermissionError,
      });
    },
    []
  );

  // Subscribe to workspace link, membership, and incoming invitations
  useEffect(() => {
    const currentUser = userRef.current;
    if (!userUid || !currentUser) {
      return;
    }

    void ensureOwnWorkspaceInitialized(currentUser, displayNameRef.current).catch(() => {
      // Offline or transient init errors are handled safely by fallback to user.uid
    });

    let disposed = false;
    const unsubLink = subscribeToUserWorkspaceLink(
      userUid,
      (link, confirmed) => {
        if (disposed) return;
        confirmRead('Workspace', confirmed);
        setWorkspaceLink(link);
      },
      (err) => {
        handleReadPermissionDenied(err, { source: 'Workspace', current: () => !disposed });
      }
    );
    const unsubInvites = userEmail
      ? subscribeToIncomingInvitations(
          userEmail,
          (invites, confirmed) => {
            if (disposed) return;
            confirmRead('Invitations', confirmed);
            setIncomingInvitations(invites);
          },
          (err) => {
            handleReadPermissionDenied(err, { source: 'Invitations', current: () => !disposed });
          }
        )
      : () => {};

    return () => {
      disposed = true;
      unsubLink();
      unsubInvites();
    };
  }, [userUid, userEmail, authRecoveryNonce, handleReadPermissionDenied, confirmRead]);

  useEffect(() => {
    if (!userUid || workspaceLinkRole !== 'junior' || !workspaceLinkId || workspaceLinkId === userUid) {
      return;
    }
    let disposed = false;
    const unsubMember = subscribeToOwnMembership(
      workspaceLinkId,
      userUid,
      (member, confirmed) => {
        if (disposed) return;
        confirmRead('Membership', confirmed);
        setActiveMembership(member);
      },
      (err) => {
        handleReadPermissionDenied(err, {
          source: 'Membership', scopeKey: workspaceLinkId, current: () => !disposed,
          onNonPermissionError: () => {
            setActiveMembership(null);
          },
        });
      }
    );
    return () => { disposed = true; unsubMember(); };
  }, [userUid, workspaceLinkRole, workspaceLinkId, authRecoveryNonce, handleReadPermissionDenied, confirmRead]);

  // Subscribe to Firestore workspace cases, hearings, finances (senior-only), and activity
  useEffect(() => {
    pendingWriteSourcesRef.current.clear();
    hasServerSnapshotRef.current = false;
    if (!userUid || !workspaceId || !storageScope) {
      uidRef.current = null;
      const timer = window.setTimeout(() => {
        setBaseCasesState({ scopeKey: '', data: EMPTY_CASES });
        setCasesServerConfirmedState({ scopeKey: '', data: false });
        setBaseHearingsState({ scopeKey: '', data: EMPTY_HEARINGS });
        setHearingsServerConfirmedState({ scopeKey: '', data: false });
        setBaseFinancesState({ scopeKey: '', data: EMPTY_FINANCES });
        setFinancesStatusState({ scopeKey: '', data: 'idle' });
        setFinancesFromCacheState({ scopeKey: '', data: false });
        setFinancesServerConfirmedState({ scopeKey: '', data: false });
        setFinancesErrorState({ scopeKey: '', data: null });
        setBaseActivitiesState({ scopeKey: '', data: EMPTY_ACTIVITIES });
        setOutboxState({ scopeKey: '', data: EMPTY_OUTBOX });
        outboxRef.current = EMPTY_OUTBOX;
        latestCasesRef.current = EMPTY_CASES;
        setConflictsState({ scopeKey: '', data: EMPTY_CONFLICTS });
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
    uidRef.current = userUid;

    // Immediately hydrate cached cloud data (IndexedDB + idempotent localStorage migration) + outbox + conflicts.
    let effectDisposed = false;
    const tracker = createDiaryTracker();
    // Cached SDK queries can be partial after eviction. Prefer the last full
    // app snapshot until a listener supplies live data or a local write.
    const saved = { cases: false, hearings: false };
    const initialOutbox = loadOutbox(scopeKey);
    const initialConflicts = loadConflicts(scopeKey);
    const hydrateTimer = window.setTimeout(() => {
      if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
      if (!tracker.received.cases) setCasesServerConfirmedState({ scopeKey, data: false });
      if (!tracker.received.hearings) setHearingsServerConfirmedState({ scopeKey, data: false });
      if (!isSenior) {
        setBaseFinancesState({ scopeKey, data: EMPTY_FINANCES });
      }
      outboxRef.current = initialOutbox;
      setOutbox(initialOutbox, scopeKey);
      setConflicts(initialConflicts, scopeKey);
      void loadOutboxAsync<OutboxMutation>(scopeKey).then(async (migratedOutbox) => {
        if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
        syncScopedOutboxState(migratedOutbox, scopeKey);
        if (!isOfflineBrowser()) await flushOutbox(wsId, scopeKey);
        if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
        setQueueReady({ scope: scopeKey, generation: authRecoveryNonce });
      }).catch((err: unknown) => {
        if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
        setSyncError(formatSyncErrorMessage(err));
        updateSyncStatus('failed');
      });
      void loadCloudCacheAsync(scopeKey).then((res) => {
        if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
        if (res.warning) {
          toast.add({
            type: 'error',
            title: 'Offline Cache Warning',
            description: res.warning,
          });
        }
        if (res.cache.savedAtIso || res.cache.cases.length > 0 || res.cache.hearings.length > 0) {
          saved.cases = res.cache.cases.length > 0;
          saved.hearings = res.cache.hearings.length > 0;
          const cachedCases = isSenior
            ? res.cache.cases
            : res.cache.cases.map(c => ({ ...c, fee: undefined, feesPaid: undefined }));
          if (!tracker.complete() && res.cache.savedAtIso) setChecked({ scopeKey, data: res.cache.savedAtIso });
          if (!tracker.received.cases && cachedCases.length) {
            latestCasesRef.current = cachedCases;
            setBaseCasesState({ scopeKey, data: cachedCases });
          }
          if (!tracker.received.hearings && res.cache.hearings.length) {
            setBaseHearingsState({ scopeKey, data: res.cache.hearings });
          }
          setLoaded(true);
        }
      });
      if (isOfflineBrowser()) {
        updateSyncStatus('offline');
      }
    }, 0);

    let cacheSaveTimer: number | null = null;
    let cacheWarningShown = false;
    let latestCasesSnapshot: Case[] = [];
    let latestHearingsSnapshot: Hearing[] = [];
    const scheduleCloudCacheSave = () => {
      if (!tracker.complete()) return;
      setChecked({ scopeKey, data: new Date().toISOString() });
      if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
      if (cacheSaveTimer !== null) window.clearTimeout(cacheSaveTimer);
      cacheSaveTimer = window.setTimeout(() => {
        cacheSaveTimer = null;
        if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
        if (!tracker.complete()) return;
        void saveCloudCacheAsync(
          scopeKey,
          isSenior
            ? latestCasesSnapshot
            : latestCasesSnapshot.map(c => ({ ...c, fee: undefined, feesPaid: undefined })),
          latestHearingsSnapshot
        ).then((res) => {
          if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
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

    // A cache-only acknowledgement can clear pending writes even when the
    // snapshot is too incomplete to replace the diary. Handle it before returning.
    const trackWrites = (source: 'cases' | 'hearings', pending: boolean) => {
      const sources = pendingWriteSourcesRef.current;
      if (pending) sources.add(source);
      else sources.delete(source);
      setSdkPendingWrites(sources.size > 0);
      if (sources.size) {
        updateSyncStatus(isOfflineBrowser() ? 'offline' : 'pending');
      } else if (tracker.complete() && !outboxRef.current.length && navigator.onLine && !flushingRef.current) {
        updateSyncStatus(prev => prev === 'pending' || prev === 'syncing' ? 'synced' : prev);
      }
    };

    const casesQ = diaryCasesQuery(casesCol(wsId));
    const unsubCases = onSnapshot(casesQ, { includeMetadataChanges: true }, (snap) => {
      if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
      confirmRead('Cases', !snap.metadata.fromCache && !snap.metadata.hasPendingWrites);
      const result = tracker.update('cases', snap.metadata);
      setCasesServerConfirmedState({ scopeKey, data: result.confirmed });
      hasServerSnapshotRef.current = tracker.complete();
      trackWrites('cases', snap.metadata.hasPendingWrites);
      if (!result.apply) {
        if (!saved.cases && !tracker.received.cases && snap.size) {
          const cached = readDiaryCases(snap);
          setBaseCasesState(prev => mergeScopedCacheArray(prev, scopeKey, cached));
        }
        setLoaded(true);
        return;
      }
      const newCases = readDiaryCases(snap);
      latestCasesSnapshot = newCases;
      latestCasesRef.current = newCases;

      // Atomic non-destructive lazy migration of any legacy fee/feesPaid fields from shared case docs to caseFinances
      if (isSenior && navigator.onLine) {
        for (const c of newCases) {
          if (
            (c.fee !== undefined || c.feesPaid !== undefined) &&
            !migratedCasesRef.current.has(c.id)
          ) {
            migratedCasesRef.current.add(c.id);
            void (async () => {
              try {
                await runTransaction(db, async (tx) => {
                  const cRef = caseDoc(wsId, c.id);
                  const fRef = caseFinanceDoc(wsId, c.id);
                  const [cSnap, fSnap] = await Promise.all([tx.get(cRef), tx.get(fRef)]);
                  await migrateLegacyCaseFinanceTransaction({
                    getCaseDoc: async () =>
                      cSnap.exists() ? (cSnap.data() as Record<string, unknown>) : null,
                    getFinanceDoc: async () =>
                      fSnap.exists() ? (fSnap.data() as Record<string, unknown>) : null,
                    writeFinanceDoc: (patch, merge) => {
                      const payload = buildFinanceFirestoreDoc(c.id, patch);
                      if (merge) {
                        tx.set(fRef, payload, { merge: true });
                      } else {
                        tx.set(fRef, payload);
                      }
                    },
                    clearLegacyCaseFields: () => {
                      tx.update(cRef, {
                        fee: deleteField(),
                        feesPaid: deleteField(),
                        updatedAt: serverTimestamp(),
                      });
                    },
                  });
                });
              } catch {
                migratedCasesRef.current.delete(c.id);
              }
            })();
          }
        }
      }

      setBaseCasesState({ scopeKey, data: newCases });
      setLoaded(true);

      if (!snap.metadata.fromCache) {
        scheduleCloudCacheSave();
      }

    }, (err) => {
      if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
      tracker.fail('cases');
      hasServerSnapshotRef.current = false;
      setCasesServerConfirmedState({ scopeKey, data: false });
      setLoaded(true);
      handleReadPermissionDenied(err, {
        source: 'Cases', scopeKey, current: () => !effectDisposed,
        onNonPermissionError: () => {
          if (navigator.onLine) {
            toast.add({
              type: 'error',
              title: 'Could not sync cases',
              description: 'Showing locally cached cases. Check your connection.',
            });
          }
        },
      });
    });

    // Single workspace-scoped hearings listener (replaces N per-case subcollection listeners)
    const hearingsQ = query(workspaceHearingsCol(wsId), orderBy('date', 'asc'));
    const unsubHearings = onSnapshot(hearingsQ, { includeMetadataChanges: true }, (hSnap) => {
      if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
      confirmRead('Hearings', !hSnap.metadata.fromCache && !hSnap.metadata.hasPendingWrites);
      const result = tracker.update('hearings', hSnap.metadata);
      setHearingsServerConfirmedState({ scopeKey, data: result.confirmed });
      hasServerSnapshotRef.current = tracker.complete();
      trackWrites('hearings', hSnap.metadata.hasPendingWrites);
      if (!result.apply) {
        if (!saved.hearings && !tracker.received.hearings && hSnap.size) {
          const cached = hSnap.docs.map(d => docToHearing(d.id, d.data() as Record<string, unknown>, false));
          setBaseHearingsState(prev => mergeScopedCacheArray(prev, scopeKey, cached));
        }
        setLoaded(true);
        return;
      }
      const allWorkspaceHearings = hSnap.docs.map(d =>
        docToHearing(
          d.id,
          d.data() as Record<string, unknown>,
          hSnap.metadata.hasPendingWrites || d.metadata.hasPendingWrites
        )
      );
      latestHearingsSnapshot = allWorkspaceHearings;
      setBaseHearingsState({ scopeKey, data: allWorkspaceHearings });
      if (!hSnap.metadata.fromCache) {
        scheduleCloudCacheSave();
      }
    }, (err) => {
      if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
      tracker.fail('hearings');
      hasServerSnapshotRef.current = false;
      setHearingsServerConfirmedState({ scopeKey, data: false });
      handleReadPermissionDenied(err, {
        source: 'Hearings', scopeKey, current: () => !effectDisposed,
        onNonPermissionError: () => {
          if (navigator.onLine) {
            toast.add({
              type: 'error',
              title: 'Could not refresh hearings',
              description: 'Showing locally cached hearings until connection stabilizes.',
            });
          }
        },
      });
    });

    // Activity feed subscription (bounded to latest 50 entries for fast loads)
    const actQ = query(caseActivityCol(wsId), orderBy('createdAt', 'desc'), limit(50));
    const unsubActivity = onSnapshot(actQ, { includeMetadataChanges: true }, (aSnap) => {
      if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
      confirmRead('Activity', !aSnap.metadata.fromCache && !aSnap.metadata.hasPendingWrites);
      setBaseActivitiesState({
        scopeKey,
        data: aSnap.docs.map(d => docToCaseActivity(d.id, d.data() as Record<string, unknown>)),
      });
    }, (err) => {
      if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
      handleReadPermissionDenied(err, { source: 'Activity', scopeKey, current: () => !effectDisposed });
    });

    return () => {
      effectDisposed = true;
      window.clearTimeout(hydrateTimer);
      if (cacheSaveTimer !== null) window.clearTimeout(cacheSaveTimer);
      unsubCases();
      unsubHearings();
      unsubActivity();
    };
  }, [userUid, workspaceId, workspaceRole, storageScope, authRecoveryNonce, flushOutbox, updateSyncStatus, setOutbox, syncScopedOutboxState, setConflicts, handleReadPermissionDenied, confirmRead]);

  // Lazy Senior-only financial subscription (attached only when FeesPage or another Senior finance consumer acquires a lease)
  useEffect(() => {
    if (!userUid || !workspaceId || !storageScope || workspaceRole !== 'senior' || !financesRequested ||
        workspaceLinkRole !== 'senior' || workspaceLinkId !== userUid || workspaceId !== userUid) {
      return;
    }

    const wsId = workspaceId;
    const scopeKey = storageScope;
    let effectDisposed = false;
    let snapshotArrived = false;

    const loadingTimer = window.setTimeout(() => {
      if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed) || snapshotArrived) return;
      setFinancesStatusState(prev =>
        prev.scopeKey === scopeKey && prev.data === 'ready'
          ? prev
          : { scopeKey, data: 'loading' }
      );
      setFinancesErrorState({ scopeKey, data: null });
    }, 0);

    const unsubFinances = onSnapshot(
      caseFinancesCol(wsId),
      { includeMetadataChanges: true },
      (fSnap) => {
        if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
        snapshotArrived = true;
        confirmRead('Fees', !fSnap.metadata.fromCache && !fSnap.metadata.hasPendingWrites);
        const nextMap: Record<string, CaseFinanceRecord> = {};
        for (const d of fSnap.docs) {
          nextMap[d.id] = docToCaseFinance(
            d.id,
            d.data() as Record<string, unknown>,
            fSnap.metadata.hasPendingWrites || d.metadata.hasPendingWrites
          );
        }
        setBaseFinancesState({ scopeKey, data: nextMap });
        setFinancesFromCacheState({ scopeKey, data: fSnap.metadata.fromCache });
        setFinancesServerConfirmedState({ scopeKey, data: !fSnap.metadata.fromCache });
        setFinancesErrorState({ scopeKey, data: null });
        setFinancesStatusState({ scopeKey, data: 'ready' });
      },
      (err) => {
        if (!isScopeCallbackValid(scopeKey, storageScopeRef.current, effectDisposed)) return;
        snapshotArrived = true;
        handleReadPermissionDenied(err, {
          scopeKey,
          source: 'Fees', current: () => !effectDisposed, isFinance: true,
          onNonPermissionError: () => {
            setFinancesServerConfirmedState({ scopeKey, data: false });
            setFinancesErrorState({ scopeKey, data: formatSyncErrorMessage(err) });
            setFinancesStatusState({ scopeKey, data: 'error' });
          },
        });
      }
    );

    return () => {
      effectDisposed = true;
      window.clearTimeout(loadingTimer);
      unsubFinances();
    };
  }, [userUid, workspaceId, workspaceRole, storageScope, financesRequested, financesRetryNonce, workspaceLinkId, workspaceLinkRole, authRecoveryNonce, handleReadPermissionDenied, confirmRead]);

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
      await queueMutation(scopeKey, mutation);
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
        const initialHearingId = makeInitialHearingId(id, d.nextHearingDate);
        batch.set(workspaceHearingDoc(wsId, initialHearingId), {
          ownerId: wsId,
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
      updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
      return returned;
    } catch (error) {
      if (isNetworkUnavailableError(error)) {
        await queueMutation(scopeKey, mutation);
        return returned;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, workspaceRole, storageScope, queueMutation, updateSyncStatus, recordCaseActivity]);

  const ensureInitialHearing = useCallback(async (caseId: string, date: string): Promise<void> => {
    if (!user || !workspaceId || isOfflineBrowser()) return;
    const initialId = makeInitialHearingId(caseId, date);
    const wsId = workspaceId;
    const actor = actorRef.current;
    const initialHearingRef = workspaceHearingDoc(wsId, initialId);
    await runTransaction(db, async (transaction) => {
      const parent = await transaction.get(caseDoc(wsId, caseId));
      if (!canCreateInitialHearing(parent.data(), date)) return;
      const existing = await transaction.get(initialHearingRef);
      if (existing.exists()) return;
      transaction.set(initialHearingRef, {
        ownerId: wsId,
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

  const updateCase = useCallback(async (id: string, d: Partial<Case>): Promise<MutationWriteOutcome> => {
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
      await queueMutation(scopeKey, mutation);
      return { queuedOffline: true };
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
      updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
      return { queuedOffline: false };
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
        await queueMutation(scopeKey, mutation);
        return { queuedOffline: true };
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, workspaceRole, storageScope, rawCases, baseFinances, queueMutation, updateSyncStatus, recordCaseActivity, setConflicts]);

  const deleteCase = useCallback(async (id: string): Promise<MutationWriteOutcome> => {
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
      await queueMutation(scopeKey, mutation);
      return { queuedOffline: true };
    }

    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(caseDoc(wsId, id));
        if (!snap.exists()) {
          throw new Error('This case could not be found on the server.');
        }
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
      updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
      return { queuedOffline: false };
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
        await queueMutation(scopeKey, mutation);
        return { queuedOffline: true };
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, storageScope, rawCases, queueMutation, updateSyncStatus, recordCaseActivity, setConflicts]);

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
    const mutationId = genId();
    const isoNow = nowISO();
    const actor = actorRef.current;
    const wsId = workspaceId;
    const scopeKey = storageScope;
    const returnedHearing: Hearing = {
      id,
      ownerId: wsId,
      caseId: d.caseId,
      date: d.date,
      time: d.time,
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

    const queueAddOffline = async () => {
      await queueMutation(scopeKey, {
        mutationId,
        kind: 'addHearing',
        targetId: id,
        caseId: d.caseId,
        payload: returnedHearing,
        createdAtIso: isoNow,
      });
      await enqueuePendingRecalc(scopeKey, d.caseId);
    };

    if (isOfflineBrowser()) {
      await queueAddOffline();
      return returnedHearing;
    }

    updateSyncStatus('syncing');
    setSyncError(null);
    try {
      const firestoreHearing: Record<string, unknown> = {
        ownerId: wsId,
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
      if (d.time)   firestoreHearing.time   = d.time;
      if (d.notes)  firestoreHearing.notes  = d.notes;
      if (d.result) firestoreHearing.result = d.result;

      await runTransaction(db, async (tx) => {
        const rRef = hearingReceiptDoc(wsId, mutationId);
        const hRef = workspaceHearingDoc(wsId, id);
        const rSnap = await tx.get(rRef);
        if (rSnap.exists()) return;
        tx.set(hRef, firestoreHearing);
        tx.set(rRef, buildReceiptDoc(wsId, mutationId, 'addHearing', d.caseId, id, actor.uid));
      });
      void recordCaseActivity(wsId, d.caseId, 'hearing_added', `Scheduled hearing on ${d.date}`);
      try {
        await enqueuePendingRecalc(scopeKey, d.caseId);
      } catch (queueErr) {
        setSyncError(`Hearing saved, but failed to persist next-date retry queue: ${formatSyncErrorMessage(queueErr)}`);
        updateSyncStatus('failed');
        return returnedHearing;
      }
      try {
        await recalcNextHearing(wsId, d.caseId);
        await removeAndVerifyPendingRecalcAsync(scopeKey, d.caseId);
        setSyncError(null);
        updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
      } catch (recalcErr) {
        setSyncError(`Hearing saved, but next-date update is queued for retry: ${formatSyncErrorMessage(recalcErr)}`);
        updateSyncStatus('pending');
      }
      return returnedHearing;
    } catch (error) {
      if (isNetworkUnavailableError(error)) {
        await queueAddOffline();
        return returnedHearing;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, storageScope, recalcNextHearing, enqueuePendingRecalc, queueMutation, updateSyncStatus, recordCaseActivity]);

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
    const onlineMutationId = genId();
    const parentCase = rawCases.find(c => c.id === hearing.caseId);

    const queueHearingOffline = async () => {
      await queueMutation(scopeKey, {
        mutationId: onlineMutationId,
        kind: 'updateHearing',
        targetId: id,
        caseId: hearing.caseId,
        baseUpdatedAtIso: hearing.updatedAt,
        patch: d,
        createdAtIso: isoNow,
      });
      if (d.completed !== undefined || d.date !== undefined) {
        await enqueuePendingRecalc(scopeKey, hearing.caseId);
      }
    };

    if (isOfflineBrowser()) {
      await queueHearingOffline();
      return;
    }

    updateSyncStatus('syncing');
    setSyncError(null);
    try {
      await runTransaction(db, async (tx) => {
        const rRef = hearingReceiptDoc(wsId, onlineMutationId);
        const hRef = workspaceHearingDoc(wsId, id);
        const [rSnap, snap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
        if (rSnap.exists()) return;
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
        tx.update(hRef, buildCleanHearingPatch(d, serverH, actor));
        tx.set(rRef, buildReceiptDoc(wsId, onlineMutationId, 'updateHearing', hearing.caseId, id, actor.uid));
      });
      void recordCaseActivity(
        wsId,
        hearing.caseId,
        'hearing_updated',
        d.completed ? `Marked hearing (${hearing.date}) completed` : `Updated hearing (${d.date || hearing.date})`
      );
      if (d.completed !== undefined || d.date !== undefined) {
        try {
          await enqueuePendingRecalc(scopeKey, hearing.caseId);
        } catch (queueErr) {
          setSyncError(`Hearing updated, but failed to persist next-date retry queue: ${formatSyncErrorMessage(queueErr)}`);
          updateSyncStatus('failed');
          return;
        }
        try {
          await recalcNextHearing(wsId, hearing.caseId);
          await removeAndVerifyPendingRecalcAsync(scopeKey, hearing.caseId);
          setSyncError(null);
          updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
        } catch (recalcErr) {
          setSyncError(`Hearing updated, but next-date update is queued for retry: ${formatSyncErrorMessage(recalcErr)}`);
          updateSyncStatus('pending');
        }
      } else {
        setSyncError(null);
        updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
      }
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
        await queueHearingOffline();
        return;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, storageScope, hearings, rawCases, recalcNextHearing, enqueuePendingRecalc, queueMutation, updateSyncStatus, recordCaseActivity, setConflicts]);

  const deleteHearing = useCallback(async (caseId: string, id: string): Promise<void> => {
    if (!user || !workspaceId || !storageScope) {
      throw new Error('Please sign in with Google to delete this hearing.');
    }
    const targetHearing = hearings.find(h => h.caseId === caseId && h.id === id);

    const wsId = workspaceId;
    const scopeKey = storageScope;
    const isoNow = nowISO();
    const onlineMutationId = genId();
    const parentCase = rawCases.find(c => c.id === caseId);
    const baseHearingUpdatedAt = targetHearing?.updatedAt || isoNow;

    const queueDeleteOffline = async () => {
      await queueMutation(scopeKey, {
        mutationId: onlineMutationId,
        kind: 'deleteHearing',
        targetId: id,
        caseId,
        baseUpdatedAtIso: baseHearingUpdatedAt,
        createdAtIso: isoNow,
      });
      await enqueuePendingRecalc(scopeKey, caseId);
    };

    if (isOfflineBrowser()) {
      await queueDeleteOffline();
      return;
    }

    updateSyncStatus('syncing');
    setSyncError(null);
    try {
      await runTransaction(db, async (tx) => {
        const rRef = hearingReceiptDoc(wsId, onlineMutationId);
        const hRef = workspaceHearingDoc(wsId, id);
        const [rSnap, snap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
        if (rSnap.exists()) return;
        if (!snap.exists()) return;
        const serverH = docToHearing(id, snap.data() as Record<string, unknown>);
        if (targetHearing && hasConflictingHearingChanges(serverH, {}, true, targetHearing.updatedAt)) {
          throw new HearingConflictDetectedError(serverH);
        }
        tx.delete(hRef);
        tx.set(rRef, buildReceiptDoc(wsId, onlineMutationId, 'deleteHearing', caseId, id, actorRef.current.uid));
      });
      void recordCaseActivity(wsId, caseId, 'hearing_deleted', `Deleted hearing (${targetHearing?.date || id})`);
      try {
        await enqueuePendingRecalc(scopeKey, caseId);
      } catch (queueErr) {
        setSyncError(`Hearing deleted, but failed to persist next-date retry queue: ${formatSyncErrorMessage(queueErr)}`);
        updateSyncStatus('failed');
        return;
      }
      try {
        await recalcNextHearing(wsId, caseId);
        await removeAndVerifyPendingRecalcAsync(scopeKey, caseId);
        setSyncError(null);
        updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
      } catch (recalcErr) {
        setSyncError(`Hearing deleted, but next-date update is queued for retry: ${formatSyncErrorMessage(recalcErr)}`);
        updateSyncStatus('pending');
      }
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
        await queueDeleteOffline();
        return;
      }
      setSyncError(formatSyncErrorMessage(error));
      updateSyncStatus('failed');
      throw error;
    }
  }, [user, workspaceId, storageScope, hearings, rawCases, recalcNextHearing, enqueuePendingRecalc, queueMutation, updateSyncStatus, recordCaseActivity, setConflicts]);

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
        updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
        toast.add({ type: 'success', title: 'Kept Server Fees', description: `${conflict.caseLabel} fees kept intact.` });
        return;
      }

      const chosenFinPatch =
        strategy === 'smart_merge'
          ? mergeConflictingFinances(conflict.serverFinance, conflict.localFinance, conflict.localPatch)
          : conflict.localPatch;

      if (isOfflineBrowser()) {
        await queueMutation(scopeKey, {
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
          updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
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
        updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
        toast.add({ type: 'success', title: 'Kept Server Hearing', description: `${conflict.caseLabel} hearing kept intact.` });
        return;
      }

      if (conflict.isDelete && strategy === 'keep_local') {
        const resMutationId = genId();
        if (isOfflineBrowser()) {
          await queueMutation(scopeKey, {
            mutationId: resMutationId,
            kind: 'deleteHearing',
            targetId: conflict.hearingId,
            caseId: conflict.caseId,
            baseUpdatedAtIso: conflict.serverHearing?.updatedAt || nowISO(),
            createdAtIso: nowISO(),
          });
        } else {
          await runTransaction(db, async (tx) => {
            const rRef = hearingReceiptDoc(wsId, resMutationId);
            const hRef = workspaceHearingDoc(wsId, conflict.hearingId);
            const [rSnap, snap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
            if (rSnap.exists()) return;
            if (snap.exists()) {
              tx.delete(hRef);
              tx.set(rRef, buildReceiptDoc(wsId, resMutationId, 'deleteHearing', conflict.caseId, conflict.hearingId, actor.uid));
            }
          });
          await enqueuePendingRecalc(scopeKey, conflict.caseId).then(async () => {
            await recalcNextHearing(wsId, conflict.caseId);
            await removeAndVerifyPendingRecalcAsync(scopeKey, conflict.caseId);
          }).catch(() => {});
          updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
        }
      } else {
        const resMutationId = genId();
        const baseServerH = conflict.serverHearing ?? conflict.localHearing;
        const chosenPatch =
          strategy === 'smart_merge' && conflict.serverHearing
            ? mergeConflictingHearings(conflict.serverHearing, conflict.localHearing, conflict.localPatch)
            : conflict.localPatch;

        if (isOfflineBrowser()) {
          if (conflict.serverHearing) {
            await queueMutation(scopeKey, {
              mutationId: resMutationId,
              kind: 'updateHearing',
              targetId: conflict.hearingId,
              caseId: conflict.caseId,
              baseUpdatedAtIso: conflict.serverHearing.updatedAt,
              patch: chosenPatch,
              createdAtIso: nowISO(),
            });
          } else {
            await queueMutation(scopeKey, {
              mutationId: resMutationId,
              kind: 'addHearing',
              targetId: conflict.hearingId,
              caseId: conflict.caseId,
              payload: { ...baseServerH, ownerId: wsId, ...chosenPatch, updatedAt: nowISO() },
              createdAtIso: nowISO(),
            });
          }
        } else {
          await runTransaction(db, async (tx) => {
            const rRef = hearingReceiptDoc(wsId, resMutationId);
            const ref = workspaceHearingDoc(wsId, conflict.hearingId);
            const [rSnap, snap] = await Promise.all([tx.get(rRef), tx.get(ref)]);
            if (rSnap.exists()) return;
            if (!snap.exists()) {
              const recreated: Hearing = { ...baseServerH, ...chosenPatch };
              const payload: Record<string, unknown> = {
                ownerId: wsId,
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
              if (recreated.time) payload.time = recreated.time;
              if (recreated.notes) payload.notes = recreated.notes;
              if (recreated.result) payload.result = recreated.result;
              tx.set(ref, payload);
              tx.set(rRef, buildReceiptDoc(wsId, resMutationId, 'addHearing', conflict.caseId, conflict.hearingId, actor.uid));
            } else {
              const latestServerH = docToHearing(conflict.hearingId, snap.data() as Record<string, unknown>);
              tx.update(ref, buildCleanHearingPatch(chosenPatch, latestServerH, actor));
              tx.set(rRef, buildReceiptDoc(wsId, resMutationId, 'updateHearing', conflict.caseId, conflict.hearingId, actor.uid));
            }
          });
          await enqueuePendingRecalc(scopeKey, conflict.caseId).then(async () => {
            await recalcNextHearing(wsId, conflict.caseId);
            await removeAndVerifyPendingRecalcAsync(scopeKey, conflict.caseId);
          }).catch(() => {});
          updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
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
      updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
      toast.add({ type: 'success', title: 'Kept Server Version', description: `${conflict.serverCase.clientName} kept intact.` });
      return;
    }

    const chosenPatch =
      strategy === 'smart_merge'
        ? mergeConflictingCases(conflict.serverCase, conflict.localCase, conflict.localPatch)
        : conflict.localPatch;
    const { sharedPatch } = splitCasePatch(chosenPatch);

    if (isOfflineBrowser()) {
      await queueMutation(scopeKey, {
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
      updateSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
    }

    const next = conflicts.filter(c => c.id !== conflictId);
    saveConflicts(scopeKey, next);
    setConflicts(next);
    toast.add({
      type: 'success',
      title: strategy === 'smart_merge' ? 'Conflict Merged Safely' : 'Local Changes Applied',
      description: `${conflict.serverCase.clientName} updated without losing payment history.`,
    });
  }, [user, conflicts, queueMutation, recalcNextHearing, enqueuePendingRecalc, updateSyncStatus, setConflicts]);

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
        await queueMutation(scopeKey, {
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
        await queueMutation(scopeKey, {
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
        await queueMutation(scopeKey, {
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
        await queueMutation(scopeKey, {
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

    // Recover any interrupted prior completion operations first.
    await recoverPendingCompletions(wsId, actor);

    // Fetch live server cases, finances, and workspace hearings once to separate new records from existing ones.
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

    const serverHearingsMap = new Map<string, Hearing>();
    const serverHearingSnap = await getDocs(workspaceHearingsCol(wsId));
    for (const d of serverHearingSnap.docs) {
      serverHearingsMap.set(d.id, docToHearing(d.id, d.data() as Record<string, unknown>));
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

    // 3) Chunked writeBatch for new hearings (8 per batch under Firestore Rules call budget) + transaction-protected updates
    const batchNewHearings: Hearing[] = [];
    const txHearings: Hearing[] = [];
    const pendingCompletions: PendingCompletionRecord[] = [];
    const pendingCompletionById = new Map<string, PendingCompletionRecord>();

    for (const rawH of [...plan.hearingsToAdd, ...plan.hearingsToUpdate]) {
      const norm = normalizeHearingId(rawH.caseId, rawH.id, rawH.date);
      if (!norm.ok) {
        failedCount += 1;
        completedItems += 1;
        continue;
      }
      const normalizedH: Hearing = { ...rawH, id: norm.canonicalId, ownerId: wsId };
      const existingServerH = serverHearingsMap.get(norm.canonicalId);
      if (!existingServerH && normalizedH.completed) {
        const key = makePendingCompletionKey(backup.checksumSha256, wsId, normalizedH.caseId, norm.canonicalId);
        const rec: PendingCompletionRecord = {
          key,
          backupChecksum: backup.checksumSha256,
          workspaceId: wsId,
          caseId: normalizedH.caseId,
          canonicalHearingId: norm.canonicalId,
          mutationId: `restore_cmp_${backup.checksumSha256.slice(0, 16)}_${norm.canonicalId}`.slice(0, 120),
          actorUid: actor.uid,
          expectedDate: normalizedH.date,
          expectedNotes: normalizedH.notes,
          result: normalizedH.result,
          backupUpdatedAtIso: normalizedH.updatedAt,
          createdAtIso: nowISO(),
        };
        pendingCompletions.push(rec);
        pendingCompletionById.set(norm.canonicalId, rec);
      }

      if (!existingServerH && !serverCasesMap.has(normalizedH.caseId)) {
        batchNewHearings.push(normalizedH);
      } else {
        txHearings.push(normalizedH);
      }
    }

    // Persist durable pending-completion records BEFORE creating any completed hearing; abort on failure.
    if (pendingCompletions.length > 0) {
      await savePendingCompletionsAsync(pendingCompletions);
    }

    const HEARING_BATCH_SIZE = 8;
    for (let i = 0; i < batchNewHearings.length; i += HEARING_BATCH_SIZE) {
      const chunk = batchNewHearings.slice(i, i + HEARING_BATCH_SIZE);
      try {
        const batch = writeBatch(db);
        const completedInChunk: Hearing[] = [];
        for (const h of chunk) {
          const hPayload: Record<string, unknown> = {
            ownerId: wsId,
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
          if (h.time) hPayload.time = h.time;
          if (h.notes) hPayload.notes = h.notes;
          if (h.result) hPayload.result = h.result;
          batch.set(workspaceHearingDoc(wsId, h.id), hPayload);
          if (h.completed) completedInChunk.push(h);
        }
        await batch.commit();
        for (const h of completedInChunk) {
          const pendingRec = pendingCompletionById.get(h.id);
          if (!pendingRec) continue;
          try {
            let shouldRetireRecord = false;
            await runTransaction(db, async (tx) => {
              const rRef = hearingReceiptDoc(wsId, pendingRec.mutationId);
              const hRef = workspaceHearingDoc(wsId, h.id);
              const [rSnap, hSnap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
              const rawData = hSnap.exists() ? (hSnap.data() as Record<string, unknown>) : null;
              const safety = canSafelyCompleteRestoredHearing(rawData, pendingRec, rSnap.exists());
              if (!safety.safe) {
                shouldRetireRecord = safety.retirePendingRecord;
                return;
              }
              tx.update(hRef, {
                completed: true,
                ...(pendingRec.result ? { result: pendingRec.result } : {}),
                updatedByUid: actor.uid,
                updatedByName: actor.name,
                updatedAt: serverTimestamp(),
              });
              tx.set(rRef, buildReceiptDoc(wsId, pendingRec.mutationId, 'restoreComplete', h.caseId, h.id, actor.uid));
              shouldRetireRecord = true;
            });
            if (shouldRetireRecord) {
              await removePendingCompletionAsync(pendingRec.key);
            }
          } catch {
            // Left in restorePendingCompletions for safe recovery on next restore/flush
          }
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
          const ref = workspaceHearingDoc(wsId, h.id);
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            const hPayload: Record<string, unknown> = {
              ownerId: wsId,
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
            if (h.time) hPayload.time = h.time;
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
            if (h.time) hUpdate.time = h.time;
            if (h.notes) hUpdate.notes = h.notes;
            if (h.result) hUpdate.result = h.result;
            tx.update(ref, hUpdate);
            hearingsUpdated += 1;
          } else {
            hearingsPreserved += 1;
          }
        });
        if (needsCompletedFollowup) {
          const pendingRec = pendingCompletionById.get(h.id);
          if (pendingRec) {
            let shouldRetireRecord = false;
            await runTransaction(db, async (tx) => {
              const rRef = hearingReceiptDoc(wsId, pendingRec.mutationId);
              const hRef = workspaceHearingDoc(wsId, h.id);
              const [rSnap, hSnap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
              const rawData = hSnap.exists() ? (hSnap.data() as Record<string, unknown>) : null;
              const safety = canSafelyCompleteRestoredHearing(rawData, pendingRec, rSnap.exists());
              if (!safety.safe) {
                shouldRetireRecord = safety.retirePendingRecord;
                return;
              }
              tx.update(hRef, {
                completed: true,
                ...(pendingRec.result ? { result: pendingRec.result } : {}),
                updatedByUid: actor.uid,
                updatedByName: actor.name,
                updatedAt: serverTimestamp(),
              });
              tx.set(rRef, buildReceiptDoc(wsId, pendingRec.mutationId, 'restoreComplete', h.caseId, h.id, actor.uid));
              shouldRetireRecord = true;
            });
            if (shouldRetireRecord) {
              await removePendingCompletionAsync(pendingRec.key);
            }
          }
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
  }, [user, workspaceId, storageScope, rawCases, hearings, baseFinances, queueMutation, recoverPendingCompletions]);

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

  const activeCases = useMemo(() => rawCases.filter(c => !c.deletedAt), [rawCases]);
  const activeHearings = useMemo(() => {
    const activeIds = new Set(activeCases.map(c => c.id));
    return hearings.filter(h => activeIds.has(h.caseId));
  }, [activeCases, hearings]);

  const exportCompleteWorkspaceBackup = useCallback(async (
    accountLabel: string
  ): Promise<{ json: string; filename: string; counts: { cases: number; hearings: number } }> => {
    if (!userUid || !workspaceId || !storageScope) {
      throw new Error('Please sign in with Google to export a backup.');
    }
    const wsId = workspaceId;
    const scopeKey = storageScope;
    const isSenior = workspaceRole === 'senior';
    const initialEpoch = syncMutationEpochRef.current;

    assertConsistentBackupCaptureWindow({
      expectedScopeKey: scopeKey,
      activeScopeKey: storageScopeRef.current,
      isFlushingBefore: flushingRef.current,
      isFlushingAfter: flushingRef.current,
      epochBefore: initialEpoch,
      epochAfter: syncMutationEpochRef.current,
    });

    if (isOfflineBrowser()) {
      if (!canExportOfflineCompleteBackup({
        workspaceRole,
        casesServerConfirmed,
        hearingsServerConfirmed,
        financesStatus,
        financesServerConfirmed,
      })) {
        throw new Error('A complete server-confirmed workspace backup is not available offline. Reconnect to the internet before exporting.');
      }
      const captureFlushingBefore = flushingRef.current;
      const freshOutbox = await loadOutboxAsync<OutboxMutation>(scopeKey);
      const freshConflicts = loadConflicts(scopeKey);
      assertConsistentBackupCaptureWindow({
        expectedScopeKey: scopeKey,
        activeScopeKey: storageScopeRef.current,
        isFlushingBefore: captureFlushingBefore,
        isFlushingAfter: flushingRef.current,
        epochBefore: initialEpoch,
        epochAfter: syncMutationEpochRef.current,
      });
      const payload = prepareCompleteWorkspaceBackupPayload({
        serverCases: baseCases,
        serverHearings: baseHearings,
        serverFinancesMap: isSenior ? baseFinances : {},
        outbox: freshOutbox,
        conflicts: freshConflicts,
        isSenior,
      });
      return buildBackupFile({
        cases: payload.cases,
        hearings: payload.hearings,
        accountLabel,
        workspaceId: wsId,
      });
    }

    const [caseSnap, hearingSnap, finSnap] = await Promise.all([
      getDocsFromServer(casesCol(wsId)),
      getDocsFromServer(workspaceHearingsCol(wsId)),
      isSenior ? getDocsFromServer(caseFinancesCol(wsId)) : Promise.resolve(null),
    ]);

    assertConsistentBackupCaptureWindow({
      expectedScopeKey: scopeKey,
      activeScopeKey: storageScopeRef.current,
      isFlushingBefore: flushingRef.current,
      isFlushingAfter: flushingRef.current,
      epochBefore: initialEpoch,
      epochAfter: syncMutationEpochRef.current,
    });

    const captureFlushingBefore = flushingRef.current;
    const freshOutbox = await loadOutboxAsync<OutboxMutation>(scopeKey);
    const freshConflicts = loadConflicts(scopeKey);

    assertConsistentBackupCaptureWindow({
      expectedScopeKey: scopeKey,
      activeScopeKey: storageScopeRef.current,
      isFlushingBefore: captureFlushingBefore,
      isFlushingAfter: flushingRef.current,
      epochBefore: initialEpoch,
      epochAfter: syncMutationEpochRef.current,
    });

    const serverCases = caseSnap.docs.map(d =>
      docToCase(d.id, d.data() as Record<string, unknown>, d.metadata.hasPendingWrites)
    );
    const serverHearings = hearingSnap.docs.map(d =>
      docToHearing(d.id, d.data() as Record<string, unknown>, d.metadata.hasPendingWrites)
    );
    const serverFinancesMap: Record<string, CaseFinanceRecord> = {};
    if (isSenior && finSnap) {
      for (const d of finSnap.docs) {
        serverFinancesMap[d.id] = docToCaseFinance(d.id, d.data() as Record<string, unknown>, d.metadata.hasPendingWrites);
      }
    }

    const payload = prepareCompleteWorkspaceBackupPayload({
      serverCases,
      serverHearings,
      serverFinancesMap,
      outbox: freshOutbox,
      conflicts: freshConflicts,
      isSenior,
    });
    return buildBackupFile({
      cases: payload.cases,
      hearings: payload.hearings,
      accountLabel,
      workspaceId: wsId,
    });
  }, [
    userUid,
    workspaceId,
    storageScope,
    workspaceRole,
    casesServerConfirmed,
    hearingsServerConfirmed,
    financesStatus,
    financesServerConfirmed,
    baseCases,
    baseHearings,
    baseFinances,
  ]);

  const getCasesPage = useCallback(async (options?: {
    pageSize?: number;
    cursor?: CasesPageCursor<QueryDocumentSnapshot<DocumentData>> | null;
  }): Promise<CasesPageResult<CasesPageCursor<QueryDocumentSnapshot<DocumentData>>>> => {
    if (!userUid || !workspaceId || !storageScope) {
      throw new Error('Workspace is not ready.');
    }

    const scopeKey = storageScope;
    const wsId = workspaceId;
    const expectedRole = workspaceRole;
    const pageSize = normalizeCasesPageSize(options?.pageSize);
    const casesCollectionRef = casesCol(wsId);

    if (options?.cursor) {
      assertCasesPageCursorScope(options.cursor, scopeKey);
      assertCasesPageCursorCollectionPath(options.cursor.snapshot, casesCollectionRef.path);
    }

    const constraints: QueryConstraint[] = [orderBy(documentId(), 'asc')];
    if (options?.cursor) {
      constraints.push(startAfter(options.cursor.snapshot));
    }
    constraints.push(limit(pageSize));

    const snap = await getDocs(query(casesCollectionRef, ...constraints));

    assertActiveScopeAndRole({
      expectedScopeKey: scopeKey,
      activeScopeKey: storageScopeRef.current,
      expectedRole,
      activeRole: workspaceRoleRef.current,
    });
    const currentIsSenior = workspaceRoleRef.current === 'senior';

    const rawCases = snap.docs.map(d => {
      const mapped = docToCase(d.id, d.data() as Record<string, unknown>, d.metadata.hasPendingWrites);
      return currentIsSenior ? mapped : stripLegacyCaseFees(mapped);
    });

    return buildCasesPageResult({
      cases: rawCases,
      docSnapshots: snap.docs,
      pageSize,
      fromCache: snap.metadata.fromCache,
      scopeKey,
    });
  }, [userUid, workspaceId, storageScope, workspaceRole]);

  const getCaseById = useCallback(async (caseId: string): Promise<CaseByIdResult> => {
    if (!userUid || !workspaceId || !storageScope) {
      throw new Error('Workspace is not ready.');
    }

    const cleanId = validateCaseLookupId(caseId);
    const scopeKey = storageScope;
    const wsId = workspaceId;
    const expectedRole = workspaceRole;

    const { caseData, fromCache } = await readConsistentCaseWithRetry({
      caseId: cleanId,
      baseHearings,
      expectedScopeKey: scopeKey,
      getActiveScopeKey: () => storageScopeRef.current,
      getEpoch: () => syncMutationEpochRef.current,
      isFlushing: () => flushingRef.current,
      readServerCase: async () => {
        const snap = await getDoc(caseDoc(wsId, cleanId));
        const serverCase = snap.exists()
          ? docToCase(snap.id, snap.data() as Record<string, unknown>, snap.metadata.hasPendingWrites)
          : null;
        return { serverCase, fromCache: snap.metadata.fromCache };
      },
      readOutbox: () => loadOutboxAsync<OutboxMutation>(scopeKey),
      assertScopeAndRole: () => {
        assertActiveScopeAndRole({
          expectedScopeKey: scopeKey,
          activeScopeKey: storageScopeRef.current,
          expectedRole,
          activeRole: workspaceRoleRef.current,
        });
        return { isSenior: workspaceRoleRef.current === 'senior' };
      },
    });

    return {
      caseData,
      fromCache,
      scopeKey,
    };
  }, [userUid, workspaceId, storageScope, workspaceRole, baseHearings]);

  // Loading screen
  if (!loaded) return (
    <div className="min-h-screen bg-[#0B2A5B] flex items-center justify-center">
      <div className="flex flex-col items-center gap-4">
        <div className="w-16 h-16 bg-white rounded-3xl flex items-center justify-center border border-white/25 p-1 shadow-xl overflow-hidden">
          <AppLogo className="size-full rounded-2xl" />
        </div>
        <div className="w-6 h-6 border-2 border-white/30 border-t-white rounded-full animate-spin" />
        <p className="text-white/50 text-xs">Loading your cases…</p>
      </div>
    </div>
  );

  const visibleStatus = denied && isOnline ? 'failed' : syncStatus;
  const diaryWarning = !workspaceId && !denied
    ? 'Workspace unconfirmed. Check your connection and workspace membership.'
    : scheduleWarning(isOnline, visibleStatus, casesServerConfirmed, hearingsServerConfirmed,
    sdkPendingWrites || outbox.length > 0, conflicts.length, recovering,
    queueReady?.scope === storageScope && queueReady?.generation === authRecoveryNonce);

  return (
    <Ctx.Provider value={{
      cases: activeCases,
      hearings: activeHearings,
      loaded,
      diaryVerified: diaryWarning === null,
      diaryWarning,
      canRetryDiary: isOnline && !recovering && !sdkPendingWrites && !outbox.length && !conflicts.length &&
        syncStatus !== 'pending' && syncStatus !== 'syncing',
      diaryCheckedAt: checked.scopeKey === storageScope ? checked.data : '',
      retryDiary: () => {
        if (flushingRef.current || outboxRef.current.length || pendingWriteSourcesRef.current.size) return;
        setCasesServerConfirmedState({ scopeKey: '', data: false });
        setHearingsServerConfirmedState({ scopeKey: '', data: false });
        setAuthRecoveryNonce(n => n + 1);
      },
      casesServerConfirmed,
      hearingsServerConfirmed,
      workspaceId,
      workspaceRole,
      workspaceName,
      incomingInvitations: effectiveInvitations,
      acceptInvitation,
      leaveWorkspace,
      getCaseActivity,
      isOnline,
      justCameOnline,
      syncStatus: visibleStatus,
      syncError: denied ? denied + ' · Access denied. Retry sync or sign in again.' : syncError,
      pendingCount: outbox.length,
      conflicts,
      retrySync,
      resolveConflict,
      acquireFinances,
      retryFinances,
      financesStatus,
      financesFromCache,
      financesServerConfirmed,
      financesError,
      exportCompleteWorkspaceBackup,
      getCasesPage,
      getCaseById,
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
