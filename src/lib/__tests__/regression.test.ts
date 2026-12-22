import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  validateCaseForm,
  validateCaseNumber,
  validateCnrNumber,
  validateDecimalAmount,
  validateIndianPhoneField,
} from "../validation";
import {
  formatINR,
  getActiveDirtyWorkspaceDrafts,
  getCaseFeeSummary,
  getFeeSaveErrorMessage,
  hasActiveDirtyWorkspaceDrafts,
  isFeeDraftDirty,
  parseFeeInput,
  shouldWarnOnFeeRowOpen,
} from "../fees";
import {
  clearScopedFeeDraft,
  clearWorkspaceFeeDrafts,
  getScopedFeeDraft,
  getWorkspaceFeeDraftList,
  hasRestoredFeeServerMismatch,
  isInternalAppHref,
  setScopedFeeDraft,
  shouldInterceptLinkClick,
  shouldWarnBeforeUnload,
} from "../navigation-guard";
import {
  applyOutboxOverlay,
  applyOutboxOverlayToCasesPage,
  areFirestoreTimestampsEqual,
  assertActiveScopeAndRole,
  assertCasesPageCursorCollectionPath,
  assertCasesPageCursorScope,
  assertConsistentBackupCaptureWindow,
  assertNoUnresolvedBackupConflicts,
  BACKUP_SYNC_CHANGED_ERROR,
  buildCasesPageResult,
  buildHearingUpdatedActivity,
  canExportOfflineCompleteBackup,
  canExportOfflineSeniorFinances,
  canSafelyCompleteRestoredHearing,
  CASE_READ_CONSISTENCY_ERROR,
  classifyFirestoreListenerError,
  commitOutboxRemovalAndEnqueueRecalcAsync,
  acknowledgeOutboxMutationAsync,
  prepareOutboxReplayAsync,
  saveConflicts,
  createOneShotAuthRefreshGuard,
  enqueueAndVerifyPendingRecalcAsync,
  enqueueOutboxMutation,
  enqueueOutboxMutationDurableAsync,
  getWriteSuccessToastContent,
  hasConflictingChanges,
  hasConflictingFinanceChanges,
  hasConflictingHearingChanges,
  isFirestorePermissionDeniedError,
  isOutboxMutationExpiredForAutoReplay,
  isReceiptEligibleForTrustedCleanup,
  isScopeCallbackValid,
  LISTENER_SYNC_ERROR_MESSAGE,
  loadOutboxAsync,
  MAX_AUTO_REPLAY_AGE_MS,
  mergeCasesWithFinancesForBackup,
  mergeConflictingCases,
  mergeConflictingFinances,
  mergeConflictingHearings,
  mergeScopedCacheArray,
  migrateLegacyCaseFinanceTransaction,
  normalizeCasesPageSize,
  PERMISSION_DENIED_SESSION_MESSAGE,
  prepareCompleteWorkspaceBackupPayload,
  runReadPermissionDeniedRecovery,
  readConsistentCaseWithRetry,
  reconcileCaseWithOutbox,
  RECEIPT_RETENTION_POLICY,
  removeAndVerifyPendingRecalcAsync,
  replayUpdateHearingTransaction,
  resolveCaseDetailState,
  resolveNextHearingDateFromServer,
  resolveScopedData,
  saveOutboxAsync,
  shouldRestoreFinanceRecord,
  stripLegacyCaseFees,
  validateCaseLookupId,
  type OutboxMutation,
} from "../sync";
import {
  getLegacyCloudCacheKey,
  LEGACY_OUTBOX_PREFIX,
  loadCloudCacheAsync,
  loadPendingCompletionsAsync,
  loadPendingRecalcAsync,
  makePendingCompletionKey,
  removePendingCompletionAsync,
  saveCloudCacheAsync,
  savePendingCompletionsAsync,
  savePendingRecalcAsync,
} from "../cloud-cache";
import {
  isValidCalendarDate,
  makeInitialHearingId,
  normalizeHearingId,
  toLegacyHearingId,
  verifyPerCaseParity,
} from "../hearing-id";
import {
  buildDestinationHearingPayload,
  compareFirestoreTimestamps,
  computeCanonicalHearingHash,
  formatJournalEventLine,
  parseMigrationJournalNdjson,
  planReverseReconciliation,
  reconcileFrozenSourceWithDestination,
  sha256HexSync,
} from "../migration";
import {
  RULE_PROPAGATION_WINDOW_MS,
  createInitialMigrationState,
  evaluateClientWriteGate,
  isFreezePropagationProven,
  markMigrationFailure,
  transitionMigrationState,
} from "../migration-state";
import {
  buildBackupFile,
  buildBackupFilename,
  parseAndVerifyBackupFile,
  planBackupRestore,
  validateBackupWorkspaceCompatibility,
} from "../backup";
import {
  buildReminderNotificationContent,
  evaluateDueReminders,
  generatePrevDayRandomTime,
  istDateTimeToEpochMs,
  reconcileReminders,
} from "../reminders";
import {
  addDaysToDateKey,
  buildSmartNotificationId,
  buildSmartNotificationScopeKey,
  createSmartNotificationsAtomically,
  DEFAULT_SMART_NOTIFICATION_PREFERENCES,
  dismissSmartNotification,
  evaluateDueSmartNotifications,
  formatSmartNotificationContent,
  getLocalDateTimeParts,
  isSmartScheduleDataReady,
  loadSmartNotificationPreferences,
  loadSmartNotifications,
  markAllSmartNotificationsRead,
  markSmartNotificationRead,
  MAX_STORED_NOTIFICATIONS,
  msUntilLocalTime,
  resolveLocalTimeZone,
  saveSmartNotificationPreferences,
} from "../smart-notifications";
import { canCreateInitialHearing, createDiaryTracker, diaryReady, displayDiaryCount, resolveDiaryWorkspace, scheduleWarning } from "../diary-status";
import { buildScheduledDateIndex, getScheduledCasesForDate } from "../docket";
import { buildDailyHearingsPdfBlob } from "../pdf";
import { buildDocketSummary, countScheduledCasesForDateKey } from "../docket";
import type { Case, Hearing } from "../types";

function makeCase(overrides: Partial<Case> = {}): Case {
  return {
    id: "case-1",
    clientName: "Rajesh Sharma",
    caseName: "Sharma Property Dispute",
    caseNumber: "CWP/4521/2024",
    court: "High Court, Bombay",
    status: "Active",
    ownerId: "user-1",
    members: {},
    memberIds: [],
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    deletedAt: null,
    nextHearingDate: "2026-12-20",
    ...overrides,
  };
}

function makeHearing(overrides: Partial<Hearing> = {}): Hearing {
  return {
    id: "hearing-1",
    caseId: "case-1",
    date: "2026-12-20",
    completed: false,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

test("validation: accepts valid case form with and without optional caseName", () => {
  const withCaseName = validateCaseForm({
    clientName: "Rajesh Sharma",
    caseName: "Property Title Dispute",
    caseNumber: "CWP/4521/2024",
    court: "High Court, Bombay",
    clientPhone: "9876543210",
    caseType: "Civil Writ",
    oppositeParty: "State of Maharashtra",
    cnrNumber: "MHBM010004521024",
    stage: "Arguments",
    nextHearingDate: "2026-12-20",
    notes: "Bring original deed",
  });
  assert.deepEqual(withCaseName, {});

  const minimal = validateCaseForm({
    clientName: "Rajesh Sharma",
    caseName: "",
    caseNumber: "CRL-12/2025",
    court: "District Court",
    clientPhone: "",
    caseType: "",
    oppositeParty: "",
    cnrNumber: "",
    stage: "",
    nextHearingDate: "",
    notes: "",
  });
  assert.deepEqual(minimal, {});
});

test("validation: rejects invalid phone, case number, CNR, and decimal fees", () => {
  assert.ok(validateIndianPhoneField("1234567890"));
  assert.ok(validateIndianPhoneField("98765"));
  assert.equal(validateIndianPhoneField("9876543210"), null);
  assert.ok(validateCaseNumber(""));
  assert.ok(validateCnrNumber("INVALID CNR!"));
  assert.ok(validateDecimalAmount("-100", "Agreed fees"));
  assert.ok(validateDecimalAmount("100.123", "Agreed fees"));
  assert.equal(validateDecimalAmount("5000.50", "Agreed fees"), null);
});

test("fees: calculates INR totals, balance, status, and rejects invalid inputs", () => {
  assert.equal(parseFeeInput(""), undefined);
  assert.equal(parseFeeInput("-10"), undefined);
  assert.equal(parseFeeInput("1000000001"), undefined);
  assert.equal(parseFeeInput("5000.456"), 5000.46);

  const partial = getCaseFeeSummary({ fee: 10000, feesPaid: 3500 });
  assert.equal(partial.status, "partial");
  assert.equal(partial.balance, 6500);
  assert.equal(partial.progress, 35);
  assert.match(formatINR(10000), /10,000/);

  const paid = getCaseFeeSummary({ fee: 5000, feesPaid: 5000 });
  assert.equal(paid.status, "paid");
  assert.equal(paid.balance, 0);
});

test("sync: coalesces offline mutations and overlays pending case/hearing state", () => {
  const baseCase = makeCase({ id: "c-off" });
  let queue: OutboxMutation[] = [];
  queue = enqueueOutboxMutation(queue, {
    mutationId: "m1",
    kind: "addCase",
    targetId: "c-off",
    payload: baseCase,
    hasInitialHearing: true,
    createdAtIso: "2026-12-09T10:00:00.000Z",
  });
  queue = enqueueOutboxMutation(queue, {
    mutationId: "m2",
    kind: "updateCase",
    targetId: "c-off",
    baseUpdatedAtIso: baseCase.updatedAt,
    patch: { fee: 15000, feesPaid: 5000 },
    createdAtIso: "2026-12-09T10:05:00.000Z",
  });

  assert.equal(queue.length, 1);
  assert.equal(queue[0].kind, "addCase");

  const overlaid = applyOutboxOverlay([], [], queue);
  assert.equal(overlaid.cases.length, 1);
  assert.equal(overlaid.cases[0].fee, 15000);
  assert.equal(overlaid.hearings.length, 1);
  assert.equal(overlaid.hearings[0].id, "initial-c-off-2026-12-20");
});

test("sync: detects conflicts and smart-merges feesPaid and notes without data loss", () => {
  const serverCase = makeCase({
    fee: 20000,
    feesPaid: 10000,
    notes: "Server note",
    updatedAt: "2026-12-09T12:00:00.000Z",
  });
  const localPatch: Partial<Case> = { feesPaid: 8000, notes: "Offline note" };
  assert.equal(
    hasConflictingChanges(serverCase, localPatch, "2026-12-09T11:00:00.000Z"),
    true
  );

  const merged = mergeConflictingCases(
    serverCase,
    { ...serverCase, ...localPatch },
    localPatch
  );
  assert.equal(merged.feesPaid, 10000);
  assert.match(merged.notes || "", /Server note/);
  assert.match(merged.notes || "", /\[Offline Edit\]: Offline note/);
  assert.match(merged.notes || "", /\[Payment Merge Check\]/);

  const serverHearing = makeHearing({
    completed: true,
    notes: "Adjourned",
    result: "Next date",
    updatedAt: "2026-12-09T12:00:00.000Z",
  });
  assert.equal(
    hasConflictingHearingChanges(
      serverHearing,
      { notes: "Offline hearing note" },
      false,
      "2026-12-09T11:00:00.000Z"
    ),
    true
  );
  const mergedH = mergeConflictingHearings(
    serverHearing,
    { ...serverHearing, completed: false, notes: "Offline hearing note" },
    { completed: false, notes: "Offline hearing note" }
  );
  assert.equal(mergedH.completed, true);
  assert.match(mergedH.notes || "", /Adjourned/);
  assert.match(mergedH.notes || "", /Offline hearing note/);
});

test("backup: builds SHA-256 verified backup, rejects tampered JSON, and preserves newer records", async () => {
  const c1 = makeCase({ id: "c1", updatedAt: "2026-12-09T10:00:00.000Z" });
  const h1 = makeHearing({ id: "h1", caseId: "c1" });
  const { json } = await buildBackupFile({
    cases: [c1],
    hearings: [h1],
    accountLabel: "Test Advocate",
  });

  const verified = await parseAndVerifyBackupFile(json);
  assert.equal(verified.checksumVerified, true);
  assert.equal(verified.cases.length, 1);
  assert.equal(verified.hearings.length, 1);

  const tampered = json.replace("Rajesh Sharma", "Tampered Name");
  await assert.rejects(() => parseAndVerifyBackupFile(tampered), /checksum mismatch/i);
  await assert.rejects(() => parseAndVerifyBackupFile("{not-json"), /not valid JSON/i);

  const newerExisting = makeCase({
    id: "c1",
    clientName: "Newer Local Name",
    updatedAt: "2026-12-09T12:00:00.000Z",
  });
  const plan = planBackupRestore({
    existingCases: [newerExisting],
    existingHearings: [h1],
    backupCases: verified.cases,
    backupHearings: verified.hearings,
  });
  assert.equal(plan.casesSkippedNewer, 1);
  assert.equal(plan.casesToUpdate.length, 0);
  assert.equal(plan.mergedCases[0].clientName, "Newer Local Name");
});

test("reminders: enforces IST 6:30-7:40 PM prev-day & 9:00 AM same-day, reschedules, and cancels", () => {
  const minTime = generatePrevDayRandomTime(() => 0);
  const maxTime = generatePrevDayRandomTime(() => 0.999999);
  assert.deepEqual(minTime, { hour: 18, minute: 30 });
  assert.deepEqual(maxTime, { hour: 19, minute: 40 });

  const c = makeCase({ id: "c-rem", nextHearingDate: "2026-12-20" });
  const h = makeHearing({ id: "h-rem", caseId: "c-rem", date: "2026-12-20" });
  const nowMs = istDateTimeToEpochMs("2026-12-18", 10, 0);

  const first = reconcileReminders({
    existing: [],
    cases: [c],
    hearings: [h],
    nowMs,
    rng: () => 0.5,
  });
  assert.equal(first.length, 2);
  assert.equal(first[0].type, "prev_day");
  assert.equal(first[0].reminderDate, "2026-12-19");
  assert.equal(first[1].type, "same_day");
  assert.equal(first[1].istHour, 9);
  assert.equal(first[1].istMinute, 0);

  // Persists same random time across refreshes
  const second = reconcileReminders({
    existing: first,
    cases: [c],
    hearings: [h],
    nowMs: nowMs + 60_000,
    rng: () => 0.1,
  });
  assert.equal(second[0].istMinute, first[0].istMinute);

  // Fires within grace window and marks sent
  const dueEval = evaluateDueReminders(second, first[0].scheduledAtMs + 1000);
  assert.equal(dueEval.due.length, 1);
  const content = buildReminderNotificationContent(dueEval.due[0]);
  assert.equal(content.title, "Your hearing is tomorrow!");

  // Cancels pending reminders when hearing is completed
  const completed = reconcileReminders({
    existing: dueEval.updated,
    cases: [c],
    hearings: [{ ...h, completed: true }],
    nowMs: first[0].scheduledAtMs + 2000,
  });
  const sameDayCancelled = completed.find((r) => r.type === "same_day");
  assert.equal(sameDayCancelled?.status, "cancelled");
});

test("security: firestore.rules enforces senior-only caseFinances and blocks financial fields on shared cases", () => {
  const rulesPath = path.resolve(process.cwd(), "firestore.rules");
  const rulesText = fs.readFileSync(rulesPath, "utf8");

  // Shared cases must reject fee and feesPaid
  assert.match(rulesText, /!\('fee' in request\.resource\.data\)/);
  assert.match(rulesText, /!\('feesPaid' in request\.resource\.data\)/);

  // Senior-only financial subcollection must be owner-only
  assert.match(rulesText, /match \/caseFinances\/\{caseId\}[\s\S]*allow read, delete: if isWorkspaceOwner\(workspaceId\)/);
  assert.match(rulesText, /match \/caseFinances\/\{caseId\}[\s\S]*allow create, update: if isWorkspaceOwner\(workspaceId\)/);

  // Membership must require active status and verified invitation email
  assert.match(rulesText, /function isActiveJunior\(workspaceId\)[\s\S]*\.data\.status == 'active'/);
  assert.match(rulesText, /inviteeEmail == request\.auth\.token\.email\.lower\(\)/);

  // Activity log is append-only and never exposes financial fields
  assert.match(rulesText, /match \/caseActivity\/\{activityId\}[\s\S]*allow update, delete: if false/);
});

test("backup: preserves newer hearing status and rejects orphaned hearings", async () => {
  const c1 = makeCase({ id: "c1", updatedAt: "2026-12-09T10:00:00.000Z" });
  const olderCompletedH = makeHearing({
    id: "h1",
    caseId: "c1",
    completed: true,
    updatedAt: "2026-12-09T10:00:00.000Z",
  });
  const newerOpenH = makeHearing({
    id: "h1",
    caseId: "c1",
    completed: false,
    updatedAt: "2026-12-09T12:00:00.000Z",
  });

  const plan = planBackupRestore({
    existingCases: [c1],
    existingHearings: [newerOpenH],
    backupCases: [c1],
    backupHearings: [olderCompletedH],
  });
  assert.equal(plan.hearingsSkippedNewer, 1);
  assert.equal(plan.hearingsToUpdate.length, 0);
  assert.equal(plan.mergedHearings[0].completed, false);

  const partialPayload = JSON.stringify({
    format: "advdiary-backup-v1",
    exportedAt: "2026-12-09T10:00:00.000Z",
    accountLabel: "Test",
    checksumSha256: "abc",
    cases: [],
    hearings: [olderCompletedH],
  });
  await assert.rejects(() => parseAndVerifyBackupFile(partialPayload), /missing case references/i);
});

function createMemoryLocalStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
}

function createMockIdbFactory(options: { failWrite?: boolean; failOnStore?: string } = {}): IDBFactory {
  const dbs = new Map<string, Map<string, Map<string, unknown>>>();
  const dbLocks = new Map<string, Promise<void>>();
  return {
    open(name: string) {
      const req: Record<string, unknown> = { result: null, error: null };
      queueMicrotask(() => {
        if (!dbs.has(name)) dbs.set(name, new Map());
        const storeMap = dbs.get(name)!;
        const getStore = (sName: string) => {
          if (!storeMap.has(sName)) storeMap.set(sName, new Map());
          return storeMap.get(sName)!;
        };
        const db = {
          objectStoreNames: { contains: (sName: string) => storeMap.has(sName) },
          createObjectStore: (sName: string) => {
            getStore(sName);
            return {};
          },
          close: () => {},
          transaction(storeNames: string | string[], mode?: IDBTransactionMode) {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            const tx: Record<string, unknown> = { error: null };
            let aborted = false;
            let pendingOps = 0;
            let settled = false;
            let releaseLock!: () => void;
            const prevLock = dbLocks.get(name) ?? Promise.resolve();
            const myTurn = prevLock;
            if (mode === "readwrite") {
              const nextLock = new Promise<void>((resolve) => {
                releaseLock = resolve;
              });
              dbLocks.set(name, nextLock);
            } else {
              releaseLock = () => {};
            }
            const finishTx = (cbKey: "oncomplete" | "onerror" | "onabort") => {
              if (settled) return;
              settled = true;
              const cb = tx[cbKey];
              if (typeof cb === "function") (cb as () => void)();
              releaseLock();
            };
            const scheduleComplete = () => {
              queueMicrotask(() => {
                if (!aborted && pendingOps === 0) finishTx("oncomplete");
              });
            };
            tx.abort = () => {
              aborted = true;
              tx.error = new Error("Transaction aborted");
              finishTx("onabort");
            };
            const makeObjStore = (sName: string) => {
              const map = getStore(sName);
              return {
                get(key: string) {
                  pendingOps += 1;
                  const getReq: Record<string, unknown> = { result: undefined };
                  void myTurn.then(() => {
                    queueMicrotask(() => {
                      getReq.result = map.get(key);
                      pendingOps -= 1;
                      if (!aborted && typeof getReq.onsuccess === "function") {
                        (getReq.onsuccess as () => void)();
                      }
                      scheduleComplete();
                    });
                  });
                  return getReq;
                },
                getAll() {
                  pendingOps += 1;
                  const allReq: Record<string, unknown> = { result: [] };
                  void myTurn.then(() => {
                    queueMicrotask(() => {
                      allReq.result = [...map.values()];
                      pendingOps -= 1;
                      if (!aborted && typeof allReq.onsuccess === "function") {
                        (allReq.onsuccess as () => void)();
                      }
                      scheduleComplete();
                    });
                  });
                  return allReq;
                },
                put(val: { scopeKey?: string; key?: string }) {
                  pendingOps += 1;
                  void myTurn.then(() => {
                    queueMicrotask(() => {
                      pendingOps -= 1;
                      if (options.failWrite || (options.failOnStore && options.failOnStore === sName)) {
                        aborted = true;
                        const err = new Error("QuotaExceededError");
                        err.name = "QuotaExceededError";
                        tx.error = err;
                        finishTx("onerror");
                        return;
                      }
                      const k = val.key ?? val.scopeKey ?? "";
                      map.set(k, val);
                      scheduleComplete();
                    });
                  });
                  return {};
                },
                delete(key: string) {
                  pendingOps += 1;
                  void myTurn.then(() => {
                    queueMicrotask(() => {
                      pendingOps -= 1;
                      map.delete(key);
                      scheduleComplete();
                    });
                  });
                  return {};
                },
              };
            };
            tx.objectStore = (sName?: string) => makeObjStore(sName || names[0]);
            return tx;
          },
        };
        req.result = db;
        if (typeof req.onupgradeneeded === "function") (req.onupgradeneeded as () => void)();
        if (typeof req.onsuccess === "function") (req.onsuccess as () => void)();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

test("cloud-cache: migrates localStorage to IndexedDB idempotently, handles 5,000 cases, and preserves legacy on failure", async () => {
  const prevStorage = (globalThis as Record<string, unknown>).localStorage;
  const memStorage = createMemoryLocalStorage();
  (globalThis as Record<string, unknown>).localStorage = memStorage;

  try {
    const mockIdb = createMockIdbFactory();
    const scope = "user1:ws1";

    // 1. Empty cache
    const empty = await loadCloudCacheAsync(scope, mockIdb);
    assert.equal(empty.source, "empty");
    assert.equal(empty.cache.cases.length, 0);

    // 2. Existing localStorage migration + duplicate migration idempotency + reload
    const legacyCase = makeCase({ id: "c-leg", cnrNumber: "MHBM010004521024" });
    const legacyHearing = makeHearing({ id: "h-leg", caseId: "c-leg" });
    memStorage.setItem(
      getLegacyCloudCacheKey(scope),
      JSON.stringify({ cases: [legacyCase], hearings: [legacyHearing], savedAtIso: "2026-12-10T10:00:00.000Z" })
    );

    const migrated = await loadCloudCacheAsync(scope, mockIdb);
    assert.equal(migrated.migrated, true);
    assert.equal(migrated.source, "indexeddb");
    assert.equal(migrated.cache.cases.length, 1);
    assert.equal(memStorage.getItem(getLegacyCloudCacheKey(scope)), null);

    // Reload after migration
    const reloaded = await loadCloudCacheAsync(scope, mockIdb);
    assert.equal(reloaded.migrated, false);
    assert.equal(reloaded.source, "indexeddb");
    assert.equal(reloaded.cache.cases[0].cnrNumber, "MHBM010004521024");

    // 3. Interrupted / failing IndexedDB write keeps legacy localStorage intact
    const failingIdb = createMockIdbFactory({ failWrite: true });
    memStorage.setItem(
      getLegacyCloudCacheKey("user2:ws2"),
      JSON.stringify({ cases: [legacyCase], hearings: [], savedAtIso: "2026-12-10T10:00:00.000Z" })
    );
    const failedMig = await loadCloudCacheAsync("user2:ws2", failingIdb);
    assert.equal(failedMig.migrated, false);
    assert.equal(failedMig.source, "localstorage");
    assert.ok(failedMig.warning);
    assert.ok(memStorage.getItem(getLegacyCloudCacheKey("user2:ws2")));

    // 4. IndexedDB unavailable returns explicit warning
    const noIdb = await loadCloudCacheAsync("user3:ws3", null);
    assert.equal(noIdb.source, "empty");
    assert.ok(noIdb.warning);

    // 5. Large dataset: 5,000 cases and 10,000 hearings
    const largeCases: Case[] = [];
    const largeHearings: Hearing[] = [];
    for (let i = 0; i < 5000; i++) {
      largeCases.push(makeCase({ id: `lc-${i}`, clientName: `Client ${i}` }));
      largeHearings.push(makeHearing({ id: `lh-${i}-1`, caseId: `lc-${i}` }));
      largeHearings.push(makeHearing({ id: `lh-${i}-2`, caseId: `lc-${i}` }));
    }
    const saveRes = await saveCloudCacheAsync("large:ws", largeCases, largeHearings, mockIdb);
    assert.equal(saveRes.saved, true);
    assert.equal(saveRes.backend, "indexeddb");
    const loadLarge = await loadCloudCacheAsync("large:ws", mockIdb);
    assert.equal(loadLarge.cache.cases.length, 5000);
    assert.equal(loadLarge.cache.hearings.length, 10000);
  } finally {
    (globalThis as Record<string, unknown>).localStorage = prevStorage;
  }
});

test("finances: detects concurrent financial conflicts and smart-merges higher amounts", () => {
  const serverFin = {
    caseId: "c1",
    fee: 25000,
    feesPaid: 15000,
    updatedAt: "2026-12-11T12:00:00.000Z",
  };

  // Single-device update (base matches server) -> no conflict
  assert.equal(
    hasConflictingFinanceChanges(serverFin, { feesPaid: 20000 }, "2026-12-11T12:00:00.000Z"),
    false
  );

  // Two-device concurrent update (server newer than base) -> conflict
  assert.equal(
    hasConflictingFinanceChanges(serverFin, { feesPaid: 10000 }, "2026-12-11T11:00:00.000Z"),
    true
  );

  // Client had no base timestamp yet while server already wrote finance doc -> conflict
  assert.equal(
    hasConflictingFinanceChanges(serverFin, { feesPaid: 10000 }, undefined),
    true
  );

  // Smart merge retains higher fee & feesPaid
  const merged = mergeConflictingFinances(
    serverFin,
    { caseId: "c1", fee: 30000, feesPaid: 10000, updatedAt: "2026-12-11T12:05:00.000Z" },
    { fee: 30000, feesPaid: 10000 }
  );
  assert.equal(merged.fee, 30000);
  assert.equal(merged.feesPaid, 15000);
});

test("backup: scales to 2,500 cases, preserves CNR, and enforces senior-only restore in store", async () => {
  const cases: Case[] = [];
  const hearings: Hearing[] = [];
  for (let i = 0; i < 2500; i++) {
    cases.push(makeCase({ id: `bc-${i}`, cnrNumber: `MHBM0100${String(i).padStart(8, "0")}` }));
    hearings.push(makeHearing({ id: `bh-${i}-1`, caseId: `bc-${i}` }));
    hearings.push(makeHearing({ id: `bh-${i}-2`, caseId: `bc-${i}`, completed: true }));
  }
  const { json, counts } = await buildBackupFile({ cases, hearings, accountLabel: "adv@example.com" });
  assert.equal(counts.cases, 2500);
  assert.equal(counts.hearings, 5000);

  const verified = await parseAndVerifyBackupFile(json);
  assert.equal(verified.checksumVerified, true);
  assert.equal(verified.cases[0].cnrNumber, "MHBM010000000000");

  // Repeated restore idempotency
  const plan = planBackupRestore({
    existingCases: cases,
    existingHearings: hearings,
    backupCases: verified.cases,
    backupHearings: verified.hearings,
  });
  assert.equal(plan.casesToAdd.length, 0);
  assert.equal(plan.casesToUpdate.length, 0);
  assert.equal(plan.casesSkippedNewer, 2500);

  // Verify restoreBackup enforces senior-only role check in store.tsx
  const storeSource = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.match(storeSource, /workspaceRoleRef\.current !== 'senior' \|\| workspaceId !== user\.uid/);
});

test("hearings: resolveNextHearingDateFromServer propagates query failures instead of returning null", async () => {
  await assert.rejects(
    () =>
      resolveNextHearingDateFromServer("case-1", async () => {
        throw new Error("unavailable");
      }),
    /unavailable/
  );

  const nextDate = await resolveNextHearingDateFromServer("case-1", async () => [
    makeHearing({ id: "h1", caseId: "case-1", date: "2026-12-15", completed: true }),
    makeHearing({ id: "h2", caseId: "case-1", date: "2026-12-25", completed: false }),
    makeHearing({ id: "h3", caseId: "case-1", date: "2026-12-20", completed: false }),
  ]);
  assert.equal(nextDate, "2026-12-20");
});

test("finances: protects newer server finances on restore, handles pending timestamps, and detects third updates on keep_local", () => {
  const newerServerFin = {
    caseId: "c1",
    fee: 50000,
    feesPaid: 35000,
    updatedAt: "2026-12-11T12:00:00.000Z",
  };

  // Older or equal backup must NOT overwrite newer server payment record
  assert.equal(shouldRestoreFinanceRecord(newerServerFin, "2026-12-10T10:00:00.000Z"), false);
  assert.equal(shouldRestoreFinanceRecord(newerServerFin, "2026-12-11T12:00:00.000Z"), false);
  assert.equal(shouldRestoreFinanceRecord(newerServerFin, "2026-12-11T12:05:00.000Z"), true);
  assert.equal(shouldRestoreFinanceRecord(null, "2026-12-10T10:00:00.000Z"), true);

  // Pending optimistic timestamp ("") with identical values -> no false conflict; differing values -> conflict
  assert.equal(hasConflictingFinanceChanges(newerServerFin, { feesPaid: 35000 }, ""), false);
  assert.equal(hasConflictingFinanceChanges(newerServerFin, { feesPaid: 20000 }, ""), true);

  // Third update arriving while ConflictDialog is open (server advanced from 12:00 to 12:05)
  const thirdUpdateServerFin = {
    ...newerServerFin,
    feesPaid: 40000,
    updatedAt: "2026-12-11T12:05:00.000Z",
  };
  assert.equal(
    hasConflictingFinanceChanges(thirdUpdateServerFin, { feesPaid: 20000 }, newerServerFin.updatedAt),
    true
  );

  // Verify store.tsx uses latestCasesRef instead of legacy loadCloudCache for conflict labels
  const storeSource = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.doesNotMatch(storeSource, /loadCloudCache\(/);
  assert.match(storeSource, /latestCasesRef\.current\.find/);
});

test("step4: hearing ID normalization handles legacy IDs, hyphenated caseIds, malformed IDs, and rollback collisions", () => {
  assert.equal(isValidCalendarDate("2024-02-29"), true);
  assert.equal(isValidCalendarDate("2026-02-29"), false);
  assert.equal(isValidCalendarDate("2026-04-31"), false);

  const hyphenCaseId = "case-bom-2026-0091";
  const normLegacy = normalizeHearingId(hyphenCaseId, "initial-2026-05-15", "2026-05-15");
  assert.deepEqual(normLegacy, {
    ok: true,
    canonicalId: `initial-${hyphenCaseId}-2026-05-15`,
    normalizedFromLegacy: true,
  });

  // Idempotent on already-normalized canonical initial ID and UUIDs
  assert.deepEqual(
    normalizeHearingId(hyphenCaseId, makeInitialHearingId(hyphenCaseId, "2026-05-15"), "2026-05-15"),
    { ok: true, canonicalId: `initial-${hyphenCaseId}-2026-05-15`, normalizedFromLegacy: false }
  );
  const uuid = "550e8400-e29b-41d4-a716-446655440000";
  assert.deepEqual(normalizeHearingId(hyphenCaseId, uuid, "2026-05-15"), {
    ok: true,
    canonicalId: uuid,
    normalizedFromLegacy: false,
  });

  // Rejects malformed dates and embedded-vs-field date mismatches
  const badCal = normalizeHearingId(hyphenCaseId, "initial-2026-02-29", "2026-02-29");
  assert.equal(badCal.ok, false);
  const mismatch = normalizeHearingId(hyphenCaseId, "initial-2026-05-15", "2026-05-16");
  assert.equal(mismatch.ok, false);

  // Reverse mapping back to legacy initial-YYYY-MM-DD and UUID preservation
  assert.deepEqual(toLegacyHearingId(hyphenCaseId, `initial-${hyphenCaseId}-2026-05-15`, "2026-05-15"), {
    ok: true,
    legacyId: "initial-2026-05-15",
  });
  assert.deepEqual(toLegacyHearingId(hyphenCaseId, uuid, "2026-05-15"), {
    ok: true,
    legacyId: uuid,
  });

  // Per-case set-equality parity
  const parityOk = verifyPerCaseParity(
    [{ caseId: "c1", id: "initial-c1-2026-05-01", canonicalHash: "h1" }, { caseId: "c2", id: uuid, canonicalHash: "h2" }],
    [{ caseId: "c2", id: uuid, canonicalHash: "h2" }, { caseId: "c1", id: "initial-c1-2026-05-01", canonicalHash: "h1" }]
  );
  assert.equal(parityOk.ok, true);

  const parityDiff = verifyPerCaseParity(
    [{ caseId: "c1", id: "h1", canonicalHash: "h1" }, { caseId: "c2", id: "h2", canonicalHash: "h2" }],
    [{ caseId: "c1", id: "h1", canonicalHash: "h1" }, { caseId: "c1", id: "h2", canonicalHash: "h2" }]
  );
  assert.equal(parityDiff.ok, false);
});

test("step4: canonical SHA-256 matches node:crypto, preserves unknown legacy fields and timestamp nanoseconds", () => {
  const sample = JSON.stringify({ b: 2, a: "advocate-test" });
  const nodeSha = crypto.createHash("sha256").update(sample).digest("hex");
  assert.equal(sha256HexSync(sample), nodeSha);

  const srcData = {
    caseId: "case-1",
    date: "2026-06-01",
    completed: false,
    legacyBenchCode: "HC-BOM-4",
    updatedAt: { seconds: 1780000000, nanoseconds: 123456789 },
  };
  const destPayload = buildDestinationHearingPayload(srcData, "ws-1");
  assert.equal(destPayload.ownerId, "ws-1");
  assert.equal(destPayload.legacyBenchCode, "HC-BOM-4");

  const hashA = computeCanonicalHearingHash(srcData, "ws-1");
  const hashB = computeCanonicalHearingHash(destPayload, "ws-1");
  const hashDiffNano = computeCanonicalHearingHash(
    { ...srcData, updatedAt: { seconds: 1780000000, nanoseconds: 123456790 } },
    "ws-1"
  );
  assert.equal(hashA, hashB);
  assert.notEqual(hashA, hashDiffNano);

  const cmp = compareFirestoreTimestamps(
    { seconds: 1780000000, nanoseconds: 100 },
    { seconds: 1780000000, nanoseconds: 200 }
  );
  assert.deepEqual(cmp, { comparable: true, order: -1 });
});

test("step4: NDJSON journal handles truncated tail, preserves multi-hash observations, and detects all reconciliation anomalies", () => {
  const ev1 = {
    eventId: "e1",
    runId: "r1",
    type: "SOURCE_OBSERVED" as const,
    timestampIso: "2026-06-01T10:00:00Z",
    workspaceId: "ws-1",
    caseId: "c1",
    sourcePath: "users/ws-1/cases/c1/hearings/initial-2026-06-01",
    originalDocId: "initial-2026-06-01",
    canonicalDocId: "initial-c1-2026-06-01",
    contentHash: "hash-1",
    action: "copy" as const,
  };
  const ev2 = { ...ev1, eventId: "e2", contentHash: "hash-2" };
  const rawWithTruncatedTail = formatJournalEventLine(ev1) + formatJournalEventLine(ev2) + '{"eventId":"partial-crash';

  const parsed = parseMigrationJournalNdjson(rawWithTruncatedTail);
  assert.equal(parsed.truncatedTailWarning, true);
  assert.equal(parsed.events.length, 2);
  assert.deepEqual(parsed.observedBySourcePath.get(ev1.sourcePath)?.hashes, ["hash-1", "hash-2"]);

  const parentCases = new Map([
    ["c1", { caseId: "c1", exists: true, ownerId: "ws-1", deletedAt: null }],
    ["c-dup", { caseId: "c-dup", exists: true, ownerId: "ws-1", deletedAt: null }],
    ["c-del", { caseId: "c-del", exists: true, ownerId: "ws-1", deletedAt: "2026-05-01T00:00:00Z" }],
  ]);

  const tsSame = { seconds: 1780000100, nanoseconds: 500 };
  const frozenSource = [
    // 1. Clean legacy initial hearing to copy
    {
      workspaceId: "ws-1",
      caseId: "c1",
      docId: "initial-2026-06-01",
      path: "users/ws-1/cases/c1/hearings/initial-2026-06-01",
      data: { caseId: "c1", date: "2026-06-01", completed: false, updatedAt: tsSame },
    },
    // 2. Identical record already in dest (soft-deleted parent case preserved)
    {
      workspaceId: "ws-1",
      caseId: "c-del",
      docId: "h-del-kept",
      path: "users/ws-1/cases/c-del/hearings/h-del-kept",
      data: { caseId: "c-del", date: "2026-04-10", completed: true, updatedAt: tsSame },
    },
    // 3. Same timestamp, different content
    {
      workspaceId: "ws-1",
      caseId: "c1",
      docId: "h-same-ts",
      path: "users/ws-1/cases/c1/hearings/h-same-ts",
      data: { caseId: "c1", date: "2026-06-05", completed: false, notes: "Source A", updatedAt: tsSame },
    },
    // 4. Duplicate normalized IDs (both legacy initial-2026-07-01 and initial-c-dup-2026-07-01 exist)
    {
      workspaceId: "ws-1",
      caseId: "c-dup",
      docId: "initial-2026-07-01",
      path: "users/ws-1/cases/c-dup/hearings/initial-2026-07-01",
      data: { caseId: "c-dup", date: "2026-07-01", completed: false, updatedAt: tsSame },
    },
    {
      workspaceId: "ws-1",
      caseId: "c-dup",
      docId: "initial-c-dup-2026-07-01",
      path: "users/ws-1/cases/c-dup/hearings/initial-c-dup-2026-07-01",
      data: { caseId: "c-dup", date: "2026-07-01", completed: false, updatedAt: tsSame },
    },
    // 5. Ownership conflict
    {
      workspaceId: "ws-1",
      caseId: "c1",
      docId: "h-bad-owner",
      path: "users/ws-1/cases/c1/hearings/h-bad-owner",
      data: { ownerId: "other-ws", caseId: "c1", date: "2026-06-09", completed: false, updatedAt: tsSame },
    },
    // 6. Orphaned hearing
    {
      workspaceId: "ws-1",
      caseId: "c-missing",
      docId: "h-orphan",
      path: "users/ws-1/cases/c-missing/hearings/h-orphan",
      data: { caseId: "c-missing", date: "2026-06-10", completed: false, updatedAt: tsSame },
    },
  ];

  const liveDestination = [
    {
      workspaceId: "ws-1",
      caseId: "c-del",
      docId: "h-del-kept",
      path: "users/ws-1/hearings/h-del-kept",
      data: { ownerId: "ws-1", caseId: "c-del", date: "2026-04-10", completed: true, updatedAt: tsSame },
    },
    {
      workspaceId: "ws-1",
      caseId: "c1",
      docId: "h-same-ts",
      path: "users/ws-1/hearings/h-same-ts",
      data: { ownerId: "ws-1", caseId: "c1", date: "2026-06-05", completed: false, notes: "Dest B", updatedAt: tsSame },
    },
    {
      workspaceId: "ws-1",
      caseId: "c1",
      docId: "h-dest-only",
      path: "users/ws-1/hearings/h-dest-only",
      data: { ownerId: "ws-1", caseId: "c1", date: "2026-08-01", completed: false, updatedAt: tsSame },
    },
  ];

  const report = reconcileFrozenSourceWithDestination({
    workspaceId: "ws-1",
    frozenSource,
    liveDestination,
    parentCases,
    priorObserved: new Map([
      ["users/ws-1/cases/c1/hearings/deleted-mid-scan", { hashes: ["h-old"], latestEvent: ev1 }],
    ]),
  });

  assert.equal(report.toCopy.length, 1);
  assert.equal(report.toCopy[0].canonicalDocId, "initial-c1-2026-06-01");
  assert.equal(report.skippedIdentical.length, 1);
  assert.equal(report.skippedIdentical[0].canonicalDocId, "h-del-kept");
  assert.deepEqual(report.deletedDuringInitialCopy, ["users/ws-1/cases/c1/hearings/deleted-mid-scan"]);

  const codes = new Set(report.anomalies.map((a) => a.code));
  assert.equal(codes.has("SAME_TIMESTAMP_CONTENT_MISMATCH"), true);
  assert.equal(codes.has("DUPLICATE_NORMALIZED_ID"), true);
  assert.equal(codes.has("OWNERSHIP_CONFLICT"), true);
  assert.equal(codes.has("ORPHANED_HEARING"), true);
  assert.equal(codes.has("DEST_ONLY"), true);
  assert.equal(report.safeToCutover, false);
  assert.equal(report.parity.ok, false);
});

test("step4: rollback detects collisions, propagates post-cutover deletions, and migration state enforces 10-minute freeze lock", () => {
  const ts = { seconds: 1780000200, nanoseconds: 0 };
  const rollbackPlan = planReverseReconciliation({
    workspaceId: "ws-1",
    liveDestination: [
      {
        workspaceId: "ws-1",
        caseId: "c1",
        docId: "initial-c1-2026-06-01",
        path: "users/ws-1/hearings/initial-c1-2026-06-01",
        data: { ownerId: "ws-1", caseId: "c1", date: "2026-06-01", completed: true, updatedAt: ts },
      },
    ],
    currentOldSource: [
      {
        workspaceId: "ws-1",
        caseId: "c1",
        docId: "initial-2026-06-01",
        path: "users/ws-1/cases/c1/hearings/initial-2026-06-01",
        data: { caseId: "c1", date: "2026-06-01", completed: false, updatedAt: { seconds: 1780000100, nanoseconds: 0 } },
      },
      // Deleted post-cutover in destination -> must be deleted on rollback
      {
        workspaceId: "ws-1",
        caseId: "c1",
        docId: "h-deleted-after-cutover",
        path: "users/ws-1/cases/c1/hearings/h-deleted-after-cutover",
        data: { caseId: "c1", date: "2026-06-02", completed: false, updatedAt: ts },
      },
    ],
    cutoverManifestKeys: new Set(["c1::initial-c1-2026-06-01", "c1::h-deleted-after-cutover"]),
  });

  assert.equal(rollbackPlan.safeToExecute, true);
  assert.equal(rollbackPlan.sourceWrites.length, 1);
  assert.equal(rollbackPlan.sourceWrites[0].legacyDocId, "initial-2026-06-01");
  assert.equal(rollbackPlan.sourceDeletes.length, 1);
  assert.equal(rollbackPlan.sourceDeletes[0].legacyDocId, "h-deleted-after-cutover");

  // Collision scenario: slot occupied by unrelated ID/date
  const collisionPlan = planReverseReconciliation({
    workspaceId: "ws-1",
    liveDestination: [
      {
        workspaceId: "ws-1",
        caseId: "c1",
        docId: "initial-c1-2026-06-01",
        path: "users/ws-1/hearings/initial-c1-2026-06-01",
        data: { ownerId: "ws-1", caseId: "c1", date: "2026-06-01", completed: false, updatedAt: ts },
      },
    ],
    currentOldSource: [
      {
        workspaceId: "ws-1",
        caseId: "c1",
        docId: "initial-2026-06-01",
        path: "users/ws-1/cases/c1/hearings/initial-2026-06-01",
        data: { caseId: "c1", date: "2099-01-01", completed: false, updatedAt: ts },
      },
    ],
    cutoverManifestKeys: new Set(),
  });
  assert.equal(collisionPlan.safeToExecute, false);
  assert.equal(collisionPlan.anomalies[0].code, "ROLLBACK_ID_COLLISION");

  // Freeze state machine + 10-minute rule propagation window + error lock
  const t0 = 1_780_000_000_000;
  let st = createInitialMigrationState("2026-06-01T00:00:00Z");
  st = transitionMigrationState(st, "SOURCE_COPY", t0, "2026-06-01T00:01:00Z");
  st = transitionMigrationState(st, "SOURCE_FREEZE", t0 + 1000, "2026-06-01T00:02:00Z");

  // Before 10 minutes: must fail
  assert.equal(isFreezePropagationProven(st, t0 + 1000 + 60_000).proven, false);
  assert.throws(() => transitionMigrationState(st, "DELTA_RECONCILIATION", t0 + 1000 + 60_000, "2026-06-01T00:03:00Z"));

  // After 10 minutes + verified probe with 0 writes: passes
  const afterWindow = t0 + 1000 + RULE_PROPAGATION_WINDOW_MS + 5000;
  st = { ...st, lastVerifiedFreezeProbeAtMs: afterWindow, observedSourceWritesDuringProbe: 0 };
  assert.equal(isFreezePropagationProven(st, afterWindow).proven, true);

  // Error locks state permanently until explicit manual clearance and preserves outbox
  const locked = markMigrationFailure(st, "Simulated batch checksum mismatch", "2026-06-01T00:15:00Z");
  const gate = evaluateClientWriteGate(locked, 4, 3);
  assert.equal(gate.allowed, false);
  assert.equal(gate.preserveOutbox, true);
});

test("step4: IndexedDB durable queues persist pendingRecalc and restorePendingCompletions and abort restore on failure", async () => {
  const prevStorage = (globalThis as Record<string, unknown>).localStorage;
  const mockIdb = createMockIdbFactory();
  delete (globalThis as Record<string, unknown>).localStorage;

  try {
    await savePendingRecalcAsync("uid-test-step4", ["c1", "c2", "c1"], mockIdb);
    const loadedRecalc = await loadPendingRecalcAsync("uid-test-step4", mockIdb);
    assert.deepEqual(loadedRecalc, ["c1", "c2"]);

    const compKey = makePendingCompletionKey("sha256-abc", "ws-1", "c1", "h-1");
    await savePendingCompletionsAsync(
      [
        {
          key: compKey,
          backupChecksum: "sha256-abc",
          workspaceId: "ws-1",
          caseId: "c1",
          canonicalHearingId: "h-1",
          mutationId: "mut-comp-1",
          actorUid: "ws-1",
          expectedDate: "2026-06-01",
          result: "Adjourned",
          backupUpdatedAtIso: "2026-06-01T00:00:00Z",
          createdAtIso: "2026-06-01T00:00:00Z",
        },
      ],
      mockIdb
    );
    const loadedComps = await loadPendingCompletionsAsync("ws-1", mockIdb);
    assert.equal(loadedComps.length, 1);
    assert.equal(loadedComps[0].key, compKey);

    await removePendingCompletionAsync(compKey, mockIdb);
    const afterRemove = await loadPendingCompletionsAsync("ws-1", mockIdb);
    assert.equal(afterRemove.length, 0);

    // Durable persistence failure when both IDB and localStorage fail must throw so restore aborts BEFORE DB writes
    const failingIdb = createMockIdbFactory({ failWrite: true });
    await assert.rejects(() =>
      savePendingCompletionsAsync(
        [
          {
            key: compKey,
            backupChecksum: "sha256-abc",
            workspaceId: "ws-1",
            caseId: "c1",
            canonicalHearingId: "h-1",
            mutationId: "mut-comp-1",
            actorUid: "ws-1",
            expectedDate: "2026-06-01",
            backupUpdatedAtIso: "2026-06-01T00:00:00Z",
            createdAtIso: "2026-06-01T00:00:00Z",
          },
        ],
        failingIdb
      )
    );
  } finally {
    (globalThis as Record<string, unknown>).localStorage = prevStorage;
  }

  // Offline overlay normalizes legacy initial-YYYY-MM-DD mutations and recomputes nextHearingDate without queueing stale updateCase
  const baseCase = makeCase({ id: "c-outbox", nextHearingDate: "2026-06-15" });
  const queuedAdd = applyOutboxOverlay([baseCase], [], [
    {
      mutationId: "mut-legacy-1",
      kind: "addHearing",
      targetId: "initial-2026-06-10",
      caseId: "c-outbox",
      payload: makeHearing({ id: "initial-2026-06-10", caseId: "c-outbox", date: "2026-06-10", completed: false }),
      createdAtIso: "2026-06-01T00:00:00Z",
    },
  ]);
  assert.equal(queuedAdd.hearings[0].id, "initial-c-outbox-2026-06-10");
  assert.equal(queuedAdd.cases[0].nextHearingDate, "2026-06-10");
});

test("step4: firestore.rules and store.tsx satisfy workspace-scoped hearings, receipt receipts, batch-8/10 budget, and no collectionGroup rules", () => {
  const rulesSource = fs.readFileSync(path.resolve(process.cwd(), "firestore.rules"), "utf8");
  const storeSource = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");

  // Physical path rules + single-get active junior helper + no collectionGroup rules
  assert.doesNotMatch(rulesSource, /match \/\{path=\*\*\/hearings/);
  assert.match(rulesSource, /match \/hearings\/\{hearingId\}/);
  assert.match(rulesSource, /match \/hearingMutationReceipts\/\{mutationId\}/);
  assert.match(rulesSource, /let member = get\(/);
  assert.match(rulesSource, /function validCalendarDate\(d\)/);
  assert.match(rulesSource, /function validActiveParentCase\(workspaceId, caseId\)/);
  assert.match(rulesSource, /getAfter\(\/databases\/\$\(database\)\/documents\/users\/\$\(workspaceId\)\/cases\/\$\(caseId\)\)\.data/);
  assert.match(rulesSource, /request\.resource\.data\.ownerId == workspaceId/);
  assert.match(rulesSource, /resource\.data\.ownerId == workspaceId/);

  // Store uses workspaceHearingsCol, hearingReceiptDoc transactions, pendingRecalc decoupling, and batch size 8
  assert.doesNotMatch(storeSource, /function hearingsCol\(|const hearingsCol =|const hearingDoc =/);
  assert.match(storeSource, /workspaceHearingsCol/);
  assert.match(storeSource, /hearingReceiptDoc/);
  assert.match(storeSource, /enqueuePendingRecalc/);
  assert.match(storeSource, /savePendingCompletionsAsync/);
  assert.match(storeSource, /HEARING_BATCH_SIZE = 8/);
});

test("step4.1: mutation receipt rules enforce docId/field match, anti-fabrication atomic binding, delete persistence, and retention", () => {
  const rulesSource = fs.readFileSync(path.resolve(process.cwd(), "firestore.rules"), "utf8");
  const emulatorTestSource = fs.readFileSync(path.resolve(process.cwd(), "scripts/emulator-rules.test.mjs"), "utf8");

  // Receipt create requires ownerId, docId == mutationId, actorUid == auth.uid, createdAt == request.time, and atomic kind bindings
  assert.match(rulesSource, /request\.resource\.data\.mutationId == mutationId/);
  assert.match(rulesSource, /validAddHearingReceipt\(workspaceId, request\.resource\.data\)/);
  assert.match(rulesSource, /validUpdateHearingReceipt\(workspaceId, request\.resource\.data\)/);
  assert.match(rulesSource, /validRestoreCompleteReceipt\(workspaceId, request\.resource\.data\)/);
  assert.match(rulesSource, /validDeleteHearingReceipt\(workspaceId, request\.resource\.data\)/);
  assert.match(rulesSource, /!existsAfter\(\/databases\/\$\(database\)\/documents\/users\/\$\(workspaceId\)\/hearings\/\$\(reqData\.hearingId\)\)/);
  assert.match(rulesSource, /allow update, delete: if false;/);

  // Emulator suite asserts mismatch denial, anti-fabrication, atomic add/update/delete, junior restoreComplete denial, and delete receipt readability
  assert.match(emulatorTestSource, /mut-fake/);
  assert.match(emulatorTestSource, /mut-different-field/);
  assert.match(emulatorTestSource, /mut-tx-s-add/);
  assert.match(emulatorTestSource, /mut-tx-s-upd/);
  assert.match(emulatorTestSource, /mut-tx-s-del/);
  assert.match(emulatorTestSource, /mut-tx-j-res/);

  // Two sequential mutations carry distinct mutationIds and older retries are preserved independently without overwriting newer state
  const h1 = makeHearing({ id: "h-seq", caseId: "c1", date: "2026-06-10", updatedAt: "2026-06-01T10:00:00.000Z" });
  const h1Updated = { ...h1, notes: "Second sequential edit", updatedAt: "2026-06-01T10:05:00.000Z" };
  assert.equal(hasConflictingHearingChanges(h1Updated, { notes: "Old first edit" }, false, "2026-06-01T10:00:00.000Z"), true);

  // Receipt retention policy: preserve indefinitely unless explicit bounded-replay policy approved AND zero offline/pending work
  assert.equal(RECEIPT_RETENTION_POLICY, "preserve_indefinitely_until_safe_cleanup");
  const nowMs = Date.parse("2026-08-01T00:00:00Z");
  const recentMs = nowMs - MAX_AUTO_REPLAY_AGE_MS + 60_000;
  const expiredMs = nowMs - MAX_AUTO_REPLAY_AGE_MS - 60_000;
  assert.equal(isReceiptEligibleForTrustedCleanup(new Date(recentMs).toISOString(), nowMs, false, true), false);
  assert.equal(isReceiptEligibleForTrustedCleanup(new Date(expiredMs).toISOString(), nowMs, false, false), false);
  assert.equal(isReceiptEligibleForTrustedCleanup(new Date(expiredMs).toISOString(), nowMs, true, true), false);
  assert.equal(
    isReceiptEligibleForTrustedCleanup({ seconds: Math.floor(expiredMs / 1000), nanoseconds: 0 }, nowMs, false, true),
    true
  );
  assert.equal(isOutboxMutationExpiredForAutoReplay(new Date(recentMs).toISOString(), nowMs), false);
  assert.equal(isOutboxMutationExpiredForAutoReplay(new Date(expiredMs).toISOString(), nowMs), true);
});

test("step4.1: completed-hearing restore recovery uses value-based Timestamp comparison and rejects independent edits/reopenings/other restores", async () => {
  // Two separate JS objects with identical Firestore Timestamp values
  const tsObj1 = {
    seconds: 1780000000,
    nanoseconds: 987654321,
    isEqual(other: { seconds: number; nanoseconds: number }) {
      return this.seconds === other.seconds && this.nanoseconds === other.nanoseconds;
    },
  };
  const tsObj2 = {
    seconds: 1780000000,
    nanoseconds: 987654321,
    isEqual(other: { seconds: number; nanoseconds: number }) {
      return this.seconds === other.seconds && this.nanoseconds === other.nanoseconds;
    },
  };
  assert.notEqual(tsObj1, tsObj2);
  assert.equal(areFirestoreTimestampsEqual(tsObj1, tsObj2), true);
  assert.equal(areFirestoreTimestampsEqual(tsObj1, { seconds: 1780000000, nanoseconds: 987654322 }), false);

  const pendingRec = {
    key: "chk1::ws-1::c1::h-1",
    backupChecksum: "chk1",
    workspaceId: "ws-1",
    caseId: "c1",
    canonicalHearingId: "h-1",
    mutationId: "restore_cmp_chk1_h-1",
    actorUid: "ws-1",
    expectedDate: "2026-06-15",
    expectedNotes: "Restored note",
    result: "Disposed",
    backupUpdatedAtIso: "2026-06-01T00:00:00Z",
    createdAtIso: "2026-06-15T10:00:00Z",
  };

  // 1. Crash after initial creation (completed: false, equal Timestamps across separate JS instances, no receipt yet) -> SAFE
  const untouchedRaw = {
    ownerId: "ws-1",
    caseId: "c1",
    date: "2026-06-15",
    notes: "Restored note",
    completed: false,
    createdByUid: "ws-1",
    updatedByUid: "ws-1",
    createdAt: tsObj1,
    updatedAt: tsObj2,
  };
  assert.deepEqual(canSafelyCompleteRestoredHearing(untouchedRaw, pendingRec, false), { safe: true });

  // 2. Crash after completion update BEFORE pending-record removal (receipt already exists) -> blocked & retired safely
  const alreadyReceipted = canSafelyCompleteRestoredHearing({ ...untouchedRaw, completed: true }, pendingRec, true);
  assert.equal(alreadyReceipted.safe, false);
  if (!alreadyReceipted.safe) assert.equal(alreadyReceipted.retirePendingRecord, true);

  // 3. Independent user edit or reopening (updatedAt advances past createdAt) -> blocked & retired safely
  const editedAfter = canSafelyCompleteRestoredHearing(
    { ...untouchedRaw, updatedAt: { seconds: 1780000005, nanoseconds: 0 } },
    pendingRec,
    false
  );
  assert.equal(editedAfter.safe, false);
  if (!editedAfter.safe) assert.equal(editedAfter.retirePendingRecord, true);

  // 4. Reopened hearing where receipt exists OR user changed notes/actor -> blocked
  const differentRestoreActor = canSafelyCompleteRestoredHearing(
    { ...untouchedRaw, notes: "Modified independently" },
    pendingRec,
    false
  );
  assert.equal(differentRestoreActor.safe, false);

  // 5. Saving a newer backup's pending completion record does NOT silently abandon an older incomplete restore
  const mockIdb = createMockIdbFactory();
  await savePendingCompletionsAsync([pendingRec], mockIdb);
  const newerRec = {
    ...pendingRec,
    key: "chk2::ws-1::c1::h-1",
    backupChecksum: "chk2",
    mutationId: "restore_cmp_chk2_h-1",
  };
  await savePendingCompletionsAsync([newerRec], mockIdb);
  const loaded = await loadPendingCompletionsAsync("ws-1", mockIdb);
  assert.equal(loaded.length, 2);
  assert.deepEqual(loaded.map((r) => r.backupChecksum).sort(), ["chk1", "chk2"]);
});

test("step4.1: pendingRecalc enforces persist -> verify -> remove outbox -> retry recalc -> verify removal ordering", async () => {
  const prevStorage = (globalThis as Record<string, unknown>).localStorage;
  delete (globalThis as Record<string, unknown>).localStorage;

  try {
    const mockIdb = createMockIdbFactory();
    const failingIdb = createMockIdbFactory({ failWrite: true });

    // Step 1 & 2: Enqueue & verify succeeds in IndexedDB
    const enqueued = await enqueueAndVerifyPendingRecalcAsync("scope-order", "case-1", mockIdb);
    assert.deepEqual(enqueued, ["case-1"]);

    // Atomic IDB commit of outbox removal + pendingRecalc enqueue succeeds cleanly
    const afterAtomic = await commitOutboxRemovalAndEnqueueRecalcAsync("scope-order", "case-2", [], mockIdb);
    assert.deepEqual(afterAtomic, ["case-1", "case-2"]);
    assert.deepEqual(await loadPendingRecalcAsync("scope-order", mockIdb), ["case-1", "case-2"]);

    // Persistence failure throws explicitly instead of silently discarding mutation or pending task
    await assert.rejects(() => enqueueAndVerifyPendingRecalcAsync("scope-order", "case-fail", failingIdb));
    await assert.rejects(() => commitOutboxRemovalAndEnqueueRecalcAsync("scope-order", "case-fail", [], failingIdb));

    // Step 5: Successful server verification removes ONLY the verified caseId, keeping other queued cases intact
    const remainingAfterCase1 = await removeAndVerifyPendingRecalcAsync("scope-order", "case-1", mockIdb);
    assert.deepEqual(remainingAfterCase1, ["case-2"]);
  } finally {
    (globalThis as Record<string, unknown>).localStorage = prevStorage;
  }
});

test("step4.2: IndexedDB outbox is authoritative, migrates and deduplicates legacy localStorage, and multi-tab pendingRecalc preserves concurrent cases", async () => {
  const prevStorage = (globalThis as Record<string, unknown>).localStorage;
  const memStorage = createMemoryLocalStorage();
  (globalThis as Record<string, unknown>).localStorage = memStorage;

  try {
    const scope = "u-outbox:ws-outbox";
    const legacyKey = `${LEGACY_OUTBOX_PREFIX}:${scope}`;
    const m1: OutboxMutation = {
      mutationId: "mut-legacy-1",
      kind: "addHearing",
      targetId: "h-1",
      caseId: "c1",
      payload: makeHearing({ id: "h-1", caseId: "c1" }),
      createdAtIso: "2026-07-01T10:00:00Z",
    };
    const m2: OutboxMutation = {
      mutationId: "mut-idb-2",
      kind: "deleteHearing",
      targetId: "h-2",
      caseId: "c1",
      baseUpdatedAtIso: "2026-07-01T09:00:00Z",
      createdAtIso: "2026-07-01T10:05:00Z",
    };

    // Seed legacy localStorage BEFORE IndexedDB failure test: failing IDB must NOT discard or clear legacy entries
    memStorage.setItem(legacyKey, JSON.stringify([m1]));
    const failingIdb = createMockIdbFactory({ failWrite: true });
    const loadedOnIdbFail = await loadOutboxAsync<OutboxMutation>(scope, failingIdb);
    assert.equal(loadedOnIdbFail.length, 1);
    assert.equal(loadedOnIdbFail[0].mutationId, "mut-legacy-1");
    assert.ok(memStorage.getItem(legacyKey), "Legacy localStorage outbox must stay intact when IDB fails");

    // Pre-populate IndexedDB with m1 (duplicate) + m2 (new); loadOutboxAsync must deduplicate & clear verified legacy key
    const workingIdb = createMockIdbFactory();
    await saveOutboxAsync(scope, [m1, m2], workingIdb);
    memStorage.setItem(legacyKey, JSON.stringify([m1])); // re-seed legacy duplicate to test migration deduplication

    const migrated = await loadOutboxAsync<OutboxMutation>(scope, workingIdb);
    assert.deepEqual(migrated.map((m) => m.mutationId), ["mut-legacy-1", "mut-idb-2"]);
    assert.equal(memStorage.getItem(legacyKey), null, "Legacy localStorage cleared only after verified IDB write");

    // Reload when localStorage is unavailable -> loads cleanly from IndexedDB alone
    const reloaded = await loadOutboxAsync<OutboxMutation>(scope, workingIdb);
    assert.deepEqual(reloaded.map((m) => m.mutationId), ["mut-legacy-1", "mut-idb-2"]);

    // Fallback to localStorage when IndexedDB is null/unavailable
    const savedFallback = await saveOutboxAsync(scope, [m1], null);
    assert.equal(savedFallback, true);
    const loadedFallback = await loadOutboxAsync<OutboxMutation>(scope, null);
    assert.deepEqual(loadedFallback.map((m) => m.mutationId), ["mut-legacy-1"]);

    // Multi-tab concurrent pendingRecalc updates preserve both cases across serialized IDB transactions
    const tabIdb = createMockIdbFactory();
    await Promise.all([
      enqueueAndVerifyPendingRecalcAsync("multi-tab-scope", "case-tab-1", tabIdb),
      enqueueAndVerifyPendingRecalcAsync("multi-tab-scope", "case-tab-2", tabIdb),
    ]);
    const bothTabs = await loadPendingRecalcAsync("multi-tab-scope", tabIdb);
    assert.deepEqual([...bothTabs].sort(), ["case-tab-1", "case-tab-2"]);
  } finally {
    (globalThis as Record<string, unknown>).localStorage = prevStorage;
  }
});

test("step4.6.7: emulator reporting system handles all 9 scenarios, reconciles counts, redacts secrets, and never masks failures", async () => {
  const { pathToFileURL } = await import("node:url");
  const os = await import("node:os");
  const { execFileSync } = await import("node:child_process");

  interface EmulatorReportLib {
    createStructuredCollector: (names: string[]) => {
      register: (name: string, category?: string) => void;
      recordResult: (e: { name: string; category: string; status: string; durationMs: number; error: string | null }) => void;
      recordAppMatchBatch: (o: Record<string, unknown>) => void;
      recordStressBatch: (o: Record<string, unknown>) => void;
      snapshot: (m: Record<string, unknown>) => Record<string, unknown>;
    };
    buildEmulatorReport: (opts: Record<string, unknown>) => {
      execution: { status: string; exitCode: number | null };
      summary: {
        registered: number | null;
        passed: number | null;
        failed: number | null;
        skipped: number | null;
        notExecuted: number | null;
        countsAvailable: boolean;
        reconciled?: boolean;
      };
      batchResults: { appMatch: Array<Record<string, unknown>>; stress: Array<Record<string, unknown>> };
    };
    renderEmulatorMarkdownReport: (rep: unknown) => string;
  }
  const dynamicImport = new Function("u", "return import(u)") as (u: string) => Promise<EmulatorReportLib>;
  const lib = await dynamicImport(pathToFileURL(path.resolve(process.cwd(), "scripts/emulator-report-lib.mjs")).href);

  // Scenario 1 & 8: Successful run with APP-MATCH assertions and STRESS probe observation
  const c1 = lib.createStructuredCollector(["t1", "t2", "stress-probe"]);
  c1.recordResult({ name: "t1", category: "security", status: "passed", durationMs: 12, error: null });
  c1.recordResult({ name: "t2", category: "app-match", status: "passed", durationMs: 25, error: null });
  c1.recordResult({ name: "stress-probe", category: "stress", status: "passed", durationMs: 18, error: null });
  c1.recordAppMatchBatch({ batchSize: 8, actor: "junior", operation: "hearing-only", outcome: "succeeded", passed: true, error: null });
  c1.recordStressBatch({ batchSize: 10, actor: "junior", operation: "combined probe", observationType: "probe", outcome: "denied_at_ceiling", accessCallLimitHit: true, error: "20-call limit" });
  const r1 = lib.buildEmulatorReport({
    rawResults: c1.snapshot({ exitCode: 0, runnerCompleted: true }),
    workflowMeta: { runId: "1001", runNumber: "1", commit: "abc", branch: "feature/test" },
    environmentMeta: { nodeVersion: "v22.0.0", javaVersion: "openjdk 25", firebaseProjectId: "adv-diary-rules-test" },
    stepOutcome: "success",
  });
  assert.equal(r1.summary.reconciled, true);
  assert.equal(r1.summary.passed, 3);
  assert.equal(r1.summary.failed, 0);
  assert.equal(r1.batchResults.stress[0].observationType, "probe");
  const md1 = lib.renderEmulatorMarkdownReport(r1);
  assert.match(md1, /## 1\. Execution Overview/);
  assert.match(md1, /## 4\. Batch-Budget Results/);
  assert.match(md1, /APP-MATCH Batches/);
  assert.match(md1, /STRESS Batches & Probes/);

  // Scenario 2, 3, 4 & 9: Failure, explicit skip, not_executed, and secret redaction
  const c2 = lib.createStructuredCollector(["t-pass", "t-fail", "t-skip", "t-unreached"]);
  c2.recordResult({ name: "t-pass", category: "security", status: "passed", durationMs: 5, error: null });
  c2.recordResult({
    name: "t-fail",
    category: "security",
    status: "failed",
    durationMs: 7,
    error: "PERMISSION_DENIED key=AIzaSyFakeSecretValue1234567890 token=ghp_1234567890abcdefghij",
  });
  c2.recordResult({ name: "t-skip", category: "security", status: "skipped", durationMs: 0, error: null });
  // t-unreached remains "not_executed"
  const r2 = lib.buildEmulatorReport({
    rawResults: c2.snapshot({ exitCode: 1, runnerCompleted: false }),
    stepOutcome: "failure",
  });
  assert.equal(r2.summary.registered, 4);
  assert.equal(r2.summary.passed, 1);
  assert.equal(r2.summary.failed, 1);
  assert.equal(r2.summary.skipped, 1);
  assert.equal(r2.summary.notExecuted, 1);
  assert.equal(r2.summary.reconciled, true);
  assert.equal(r2.execution.status, "failed");
  assert.equal(r2.execution.exitCode, 1);
  const json2 = JSON.stringify(r2);
  assert.doesNotMatch(json2, /AIzaSyFakeSecretValue/);
  assert.doesNotMatch(json2, /ghp_1234567890/);
  assert.match(json2, /\[REDACTED_API_KEY\]/);
  assert.match(json2, /token=\[REDACTED\]/);

  // Scenario 5, 6, 7: Missing/empty raw file / Emulator startup failure -> no fake 0 passed counts
  const rStartupFail = lib.buildEmulatorReport({
    rawResults: null,
    stepOutcome: "failure",
  });
  assert.equal(rStartupFail.summary.countsAvailable, false);
  assert.equal(rStartupFail.summary.passed, null);
  assert.equal(rStartupFail.execution.status, "startup_or_runner_failed");

  // End-to-end finalize-emulator-report.mjs execution on isolated temp directory
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "advdiary-rep-test-"));
  try {
    const summaryFile = path.join(tmpDir, "step-summary.md");
    execFileSync(process.execPath, [path.resolve(process.cwd(), "scripts/finalize-emulator-report.mjs")], {
      env: {
        ...process.env,
        EMULATOR_REPORT_DIR: tmpDir,
        EMULATOR_RAW_RESULTS_PATH: path.join(tmpDir, "missing-raw.json"),
        EMULATOR_STEP_OUTCOME: "failure",
        GITHUB_STEP_SUMMARY: summaryFile,
        NODE_VERSION_INFO: "v22.0.0",
        JAVA_VERSION_INFO: "openjdk 25",
      },
      stdio: "pipe",
    });
    const parsedOut = JSON.parse(fs.readFileSync(path.join(tmpDir, "emulator-results.json"), "utf8"));
    const mdOut = fs.readFileSync(path.join(tmpDir, "emulator-report.md"), "utf8");
    const summaryOut = fs.readFileSync(summaryFile, "utf8");
    assert.equal(parsedOut.summary.countsAvailable, false);
    assert.match(mdOut, /Unavailable/);
    assert.equal(summaryOut.trim(), mdOut.trim());
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Step 4.6.8 targeted guarantees:
  // 1. Duplicate registration / duplicate result recording throws instead of overwriting failures
  assert.throws(() => c2.register("t-fail"), /Duplicate test registration/);
  assert.throws(
    () => c2.recordResult({ name: "t-fail", category: "security", status: "passed", durationMs: 1, error: null }),
    /Duplicate test result recorded/
  );

  // 2. Skipped Emulator step due to earlier CI failure produces status: "not_run" without fake counts
  const rSkippedStep = lib.buildEmulatorReport({ rawResults: null, stepOutcome: "skipped" });
  assert.equal(rSkippedStep.execution.status, "not_run");
  assert.equal(rSkippedStep.summary.countsAvailable, false);

  // 3. Email PII redaction + probe observations kept out of REGISTERED_TESTS + valid workflow YAML
  const cPii = lib.createStructuredCollector(["pii-check"]);
  cPii.recordResult({ name: "pii-check", category: "security", status: "failed", durationMs: 1, error: "Denied user advocate.private@example.com" });
  const rPii = lib.buildEmulatorReport({ rawResults: cPii.snapshot({ exitCode: 1, runnerCompleted: true }), stepOutcome: "failure" });
  assert.doesNotMatch(JSON.stringify(rPii), /advocate\.private@example\.com/);
  assert.match(JSON.stringify(rPii), /\[REDACTED_EMAIL\]/);

  const emuScript = fs.readFileSync(path.resolve(process.cwd(), "scripts/emulator-rules.test.mjs"), "utf8");
  const regMatch = /const REGISTERED_TESTS = \[([\s\S]*?)\];/.exec(emuScript);
  assert.ok(regMatch);
  assert.doesNotMatch(regMatch[1], /Probe combined 8- and 10-case/, "Informational probe must not be in REGISTERED_TESTS");
});

test("step4.9 Task A: durable offline outbox serializes concurrent writes, verifies IDB, falls back to localStorage, and propagates total failure", async () => {
  const scopeKey = "senior-1:ws-1";
  const workingIdb = createMockIdbFactory();
  const failingIdb = createMockIdbFactory({ failWrite: true });

  // 1 & 2. IndexedDB persistence success + readback verification + reload recovery
  const m1: OutboxMutation = {
    mutationId: "mut-add-1",
    kind: "addHearing",
    targetId: "h-1",
    caseId: "c-1",
    payload: { id: "h-1", caseId: "c-1", date: "2026-06-15", completed: false, createdAt: "2026-06-01T00:00:00Z", updatedAt: "2026-06-01T00:00:00Z" },
    createdAtIso: "2026-06-01T00:00:00Z",
  };
  const m2: OutboxMutation = {
    mutationId: "mut-add-2",
    kind: "addHearing",
    targetId: "h-2",
    caseId: "c-2",
    payload: { id: "h-2", caseId: "c-2", date: "2026-06-16", completed: false, createdAt: "2026-06-01T00:00:01Z", updatedAt: "2026-06-01T00:00:01Z" },
    createdAtIso: "2026-06-01T00:00:01Z",
  };
  const mUpdate: OutboxMutation = {
    mutationId: "mut-upd-3",
    kind: "updateHearing",
    targetId: "h-3",
    caseId: "c-3",
    baseUpdatedAtIso: "2026-06-01T00:00:00Z",
    patch: { notes: "Concurrent edit" },
    createdAtIso: "2026-06-01T00:00:02Z",
  };
  const mDelete: OutboxMutation = {
    mutationId: "mut-del-4",
    kind: "deleteHearing",
    targetId: "h-4",
    caseId: "c-4",
    baseUpdatedAtIso: "2026-06-01T00:00:00Z",
    createdAtIso: "2026-06-01T00:00:03Z",
  };

  // Concurrent queue operations arriving before earlier IndexedDB transactions finish
  await Promise.all([
    enqueueOutboxMutationDurableAsync<OutboxMutation>(scopeKey, m1, { merge: enqueueOutboxMutation, customIdb: workingIdb }),
    enqueueOutboxMutationDurableAsync<OutboxMutation>(scopeKey, m2, { merge: enqueueOutboxMutation, customIdb: workingIdb }),
    enqueueOutboxMutationDurableAsync<OutboxMutation>(scopeKey, mUpdate, { merge: enqueueOutboxMutation, customIdb: workingIdb }),
    enqueueOutboxMutationDurableAsync<OutboxMutation>(scopeKey, mDelete, { merge: enqueueOutboxMutation, customIdb: workingIdb }),
    // Duplicate mutationId / repeated retry must coalesce cleanly
    enqueueOutboxMutationDurableAsync<OutboxMutation>(scopeKey, m1, { merge: enqueueOutboxMutation, customIdb: workingIdb }),
  ]);

  const reloaded = await loadOutboxAsync<OutboxMutation>(scopeKey, workingIdb);
  assert.equal(reloaded.length, 4, "All 4 concurrent mutations must survive without overwrite or duplication");
  assert.deepEqual(
    reloaded.map((m) => m.mutationId).sort(),
    ["mut-add-1", "mut-add-2", "mut-del-4", "mut-upd-3"]
  );

  // 3. IndexedDB failure with successful localStorage fallback
  const lsStore = new Map<string, string>();
  const origLs = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: Storage }).localStorage = {
    get length() { return lsStore.size; },
    clear() { lsStore.clear(); },
    key(idx: number) { return [...lsStore.keys()][idx] ?? null; },
    getItem(k: string) { return lsStore.get(k) ?? null; },
    setItem(k: string, v: string) { lsStore.set(k, v); },
    removeItem(k: string) { lsStore.delete(k); },
  } as Storage;

  try {
    const fallbackRes = await enqueueOutboxMutationDurableAsync<OutboxMutation>("senior-2:ws-2", m1, {
      merge: enqueueOutboxMutation,
      customIdb: failingIdb,
    });
    assert.equal(fallbackRes.length, 1);
    const lsReloaded = await loadOutboxAsync<OutboxMutation>("senior-2:ws-2", failingIdb);
    assert.equal(lsReloaded.length, 1);
    assert.equal(lsReloaded[0].mutationId, "mut-add-1");

    // 4 & 5 & 10. Failure of BOTH IndexedDB and localStorage propagates error (no false success)
    (globalThis as { localStorage?: Storage }).localStorage = {
      get length() { return 0; },
      clear() {},
      key() { return null; },
      getItem() { return null; },
      setItem() { throw new Error("QuotaExceededError"); },
      removeItem() {},
    } as Storage;

    await assert.rejects(
      () => enqueueOutboxMutationDurableAsync<OutboxMutation>("senior-3:ws-3", m1, {
        merge: enqueueOutboxMutation,
        customIdb: failingIdb,
      }),
      /Offline changes could not be saved/
    );

    // Pending recalculation persistence must also propagate error when all storage fails
    await assert.rejects(
      () => enqueueAndVerifyPendingRecalcAsync("senior-3:ws-3", "c-1", failingIdb),
      /QuotaExceededError|Could not persist/
    );

    // Verify per-scopeKey serialization lock releases cleanly after rejection (no deadlock)
    const recoveredAfterReject = await enqueueOutboxMutationDurableAsync<OutboxMutation>("senior-3:ws-3", m2, {
      merge: enqueueOutboxMutation,
      customIdb: workingIdb,
    });
    assert.equal(recoveredAfterReject.length, 1);
    assert.equal(recoveredAfterReject[0].mutationId, "mut-add-2");
  } finally {
    if (origLs === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage?: Storage }).localStorage = origLs;
    }
  }

  // Pending recalculation durability on working IDB
  const recalcIds = await enqueueAndVerifyPendingRecalcAsync(scopeKey, "c-1", workingIdb);
  assert.ok(recalcIds.includes("c-1"));
  const loadedRecalc = await loadPendingRecalcAsync(scopeKey, workingIdb);
  assert.ok(loadedRecalc.includes("c-1"));

  // Verify store.tsx no longer uses fire-and-forget void saveOutboxAsync in queueMutation or void enqueuePendingRecalc in offline hearing queues
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.doesNotMatch(storeSrc, /void saveOutboxAsync\(scopeKey, nextQueue\)/);
  assert.doesNotMatch(storeSrc, /void enqueuePendingRecalc\(scopeKey,[^\n]+\)\.catch\(\(\) => \{\}\)/);
});

test("replayUpdateHearingTransaction writes hearing, receipt, and junior hearing_updated activity atomically and idempotently", async () => {
  const baseHearing: Hearing = {
    id: "h-c29-test",
    caseId: "c-c29-test",
    date: "2026-12-20",
    notes: "SYNTHETIC-HEARING-C2-RETEST",
    completed: false,
    createdAt: "2026-12-11T19:19:42.940Z",
    updatedAt: "2026-12-12T22:40:35.989Z",
  };
  const juniorActor = { uid: "junior-uid-test", name: "Junior Advocate", role: "junior" as const };
  const fakeTs = { _serverTimestamp: true };

  // 1. Successful commit writes exactly 1 hearing update, 1 receipt, and 1 junior hearing_updated activity
  let receiptExists = false;
  let hearingUpdates = 0;
  let receiptWrites = 0;
  const activityWrites: Array<Record<string, unknown>> = [];

  const first = await replayUpdateHearingTransaction({
    caseId: baseHearing.caseId,
    patch: { notes: "SYNTHETIC-HEARING-C2-OFFLINE-SYNC" },
    baseUpdatedAtIso: baseHearing.updatedAt,
    actor: juniorActor,
    createdAt: fakeTs,
    getReceiptExists: async () => receiptExists,
    getServerHearing: async () => baseHearing,
    updateHearing: () => {
      hearingUpdates += 1;
    },
    setReceipt: () => {
      receiptWrites += 1;
      receiptExists = true;
    },
    setActivity: (payload) => {
      activityWrites.push(payload as unknown as Record<string, unknown>);
    },
    onConflict: () => new Error("CONFLICT"),
  });

  assert.equal(first, "committed");
  assert.equal(hearingUpdates, 1);
  assert.equal(receiptWrites, 1);
  assert.equal(activityWrites.length, 1);
  assert.equal(activityWrites[0].action, "hearing_updated");
  assert.equal(activityWrites[0].caseId, baseHearing.caseId);
  assert.equal(activityWrites[0].actorUid, juniorActor.uid);
  assert.equal(activityWrites[0].actorName, juniorActor.name);
  assert.equal(activityWrites[0].actorRole, "junior");
  assert.equal(activityWrites[0].summary, "Updated hearing (2026-12-20)");
  assert.equal(activityWrites[0].createdAt, fakeTs);

  // 2. Replaying the same mutation ID returns skipped_duplicate with zero additional writes
  const replay = await replayUpdateHearingTransaction({
    caseId: baseHearing.caseId,
    patch: { notes: "SYNTHETIC-HEARING-C2-OFFLINE-SYNC" },
    baseUpdatedAtIso: baseHearing.updatedAt,
    actor: juniorActor,
    createdAt: fakeTs,
    getReceiptExists: async () => receiptExists,
    getServerHearing: async () => baseHearing,
    updateHearing: () => {
      hearingUpdates += 1;
    },
    setReceipt: () => {
      receiptWrites += 1;
    },
    setActivity: (payload) => {
      activityWrites.push(payload as unknown as Record<string, unknown>);
    },
    onConflict: () => new Error("CONFLICT"),
  });

  assert.equal(replay, "skipped_duplicate");
  assert.equal(hearingUpdates, 1);
  assert.equal(receiptWrites, 1);
  assert.equal(activityWrites.length, 1);

  // 3. Conflict throws before any write (zero partial receipt or activity)
  let conflictWrites = 0;
  await assert.rejects(
    () =>
      replayUpdateHearingTransaction({
        caseId: baseHearing.caseId,
        patch: { notes: "LOCAL-CONFLICT-NOTE" },
        baseUpdatedAtIso: "2026-12-11T00:00:00.000Z",
        actor: juniorActor,
        createdAt: fakeTs,
        getReceiptExists: async () => false,
        getServerHearing: async () => ({
          ...baseHearing,
          notes: "SERVER-NEWER-NOTE",
          updatedAt: "2026-12-13T00:00:00.000Z",
        }),
        updateHearing: () => {
          conflictWrites += 1;
        },
        setReceipt: () => {
          conflictWrites += 1;
        },
        setActivity: () => {
          conflictWrites += 1;
        },
        onConflict: () => new Error("HEARING_CONFLICT"),
      }),
    /HEARING_CONFLICT/
  );
  assert.equal(conflictWrites, 0);

  // 4. Empty actor name falls back to "Advocate", and long summaries truncate to <= 300 chars
  const fallbackActivity = buildHearingUpdatedActivity(
    baseHearing.caseId,
    { completed: false, date: "D".repeat(400) },
    baseHearing.date,
    { uid: "junior-uid-test", name: "   ", role: "junior" },
    fakeTs
  );
  assert.equal(fallbackActivity.actorName, "Advocate");
  assert.equal(fallbackActivity.actorRole, "junior");
  assert.equal(fallbackActivity.summary.length, 300);

  // 5. Verify store.tsx flushOutbox delegates updateHearing replay to replayUpdateHearingTransaction
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.match(storeSrc, /replayUpdateHearingTransaction\(\{/);
  assert.match(storeSrc, /caseActivityDoc\(wsId,\s*item\.mutationId\)/);
});

test("migrateLegacyCaseFinanceTransaction handles A-G: atomic create, newer-value preservation, partial backfill, idempotency, rollback, concurrency, and Senior-only guard", async () => {
  // A. Legacy case with no finance document -> creates caseFinances and removes legacy fields
  {
    const caseDoc: Record<string, unknown> | null = { clientName: "A", fee: 5000, feesPaid: 2000 };
    let financeDoc: Record<string, unknown> | null = null;
    const res = await migrateLegacyCaseFinanceTransaction({
      getCaseDoc: async () => caseDoc,
      getFinanceDoc: async () => financeDoc,
      writeFinanceDoc: (patch, merge) => {
        assert.equal(merge, false);
        financeDoc = { ...patch };
      },
      clearLegacyCaseFields: () => {
        if (caseDoc) {
          delete caseDoc.fee;
          delete caseDoc.feesPaid;
        }
      },
    });
    assert.equal(res, "migrated");
    assert.deepEqual(financeDoc, { fee: 5000, feesPaid: 2000 });
    assert.equal("fee" in (caseDoc || {}), false);
    assert.equal("feesPaid" in (caseDoc || {}), false);
  }

  // B. Existing finance document with newer values -> never overwritten; legacy fields removed
  {
    const caseDoc: Record<string, unknown> | null = { clientName: "B", fee: 1000, feesPaid: 500 };
    const financeDoc: Record<string, unknown> = { caseId: "c-b", fee: 9000, feesPaid: 4500 };
    let financeWriteCount = 0;
    const res = await migrateLegacyCaseFinanceTransaction({
      getCaseDoc: async () => caseDoc,
      getFinanceDoc: async () => financeDoc,
      writeFinanceDoc: () => {
        financeWriteCount += 1;
      },
      clearLegacyCaseFields: () => {
        if (caseDoc) {
          delete caseDoc.fee;
          delete caseDoc.feesPaid;
        }
      },
    });
    assert.equal(res, "cleaned_stale_only");
    assert.equal(financeWriteCount, 0);
    assert.equal(financeDoc.fee, 9000);
    assert.equal(financeDoc.feesPaid, 4500);
    assert.equal("fee" in (caseDoc || {}), false);
    assert.equal("feesPaid" in (caseDoc || {}), false);
  }

  // C. Partial finance document (including 0) -> preserves existing field and backfills only missing field
  {
    const caseDoc: Record<string, unknown> | null = { clientName: "C", fee: 3000, feesPaid: 1200 };
    let financeDoc: Record<string, unknown> = { caseId: "c-c", fee: 0 };
    let mergeFlag: boolean | null = null;
    const res = await migrateLegacyCaseFinanceTransaction({
      getCaseDoc: async () => caseDoc,
      getFinanceDoc: async () => financeDoc,
      writeFinanceDoc: (patch, merge) => {
        mergeFlag = merge;
        financeDoc = { ...financeDoc, ...patch };
      },
      clearLegacyCaseFields: () => {
        if (caseDoc) {
          delete caseDoc.fee;
          delete caseDoc.feesPaid;
        }
      },
    });
    assert.equal(res, "backfilled");
    assert.equal(mergeFlag, true);
    assert.equal(financeDoc.fee, 0, "Existing fee: 0 must be preserved");
    assert.equal(financeDoc.feesPaid, 1200, "Missing feesPaid must be backfilled");
    assert.equal("fee" in (caseDoc || {}), false);
    assert.equal("feesPaid" in (caseDoc || {}), false);

    // D. Idempotency -> repeated run exits with zero writes
    let repeatedWrites = 0;
    const repeat = await migrateLegacyCaseFinanceTransaction({
      getCaseDoc: async () => caseDoc,
      getFinanceDoc: async () => financeDoc,
      writeFinanceDoc: () => { repeatedWrites += 1; },
      clearLegacyCaseFields: () => { repeatedWrites += 1; },
    });
    assert.equal(repeat, "no_legacy_fields");
    assert.equal(repeatedWrites, 0);
  }

  // E. Transaction failure -> neither source nor destination is partially modified
  {
    const committedCase: Record<string, unknown> = { clientName: "E", fee: 2000, feesPaid: 100 };
    const committedFinance: Record<string, unknown> | null = null;
    let stagedFinance: Record<string, unknown> | null = null;
    await assert.rejects(async () => {
      await migrateLegacyCaseFinanceTransaction({
        getCaseDoc: async () => committedCase,
        getFinanceDoc: async () => committedFinance,
        writeFinanceDoc: (patch) => {
          stagedFinance = { ...patch };
        },
        clearLegacyCaseFields: () => {
          throw new Error("SIMULATED_TX_ABORT");
        },
      });
    }, /SIMULATED_TX_ABORT/);
    assert.ok(stagedFinance !== null);
    assert.equal(committedFinance, null);
    assert.equal(committedCase.fee, 2000);
    assert.equal(committedCase.feesPaid, 100);
  }

  // F. Concurrent execution -> serialized transaction retries never overwrite newer financial values
  {
    const sharedCase: Record<string, unknown> = { clientName: "F", fee: 1500, feesPaid: 500 };
    const sharedFinance: Record<string, unknown> = { caseId: "c-f", fee: 8000, feesPaid: 6000 };
    const runAtomicAttempt = async () => {
      const cSnap = { ...sharedCase };
      const fSnap = { ...sharedFinance };
      return migrateLegacyCaseFinanceTransaction({
        getCaseDoc: async () => cSnap,
        getFinanceDoc: async () => fSnap,
        writeFinanceDoc: (patch) => {
          Object.assign(sharedFinance, patch);
        },
        clearLegacyCaseFields: () => {
          delete sharedCase.fee;
          delete sharedCase.feesPaid;
        },
      });
    };
    const [r1, r2] = await Promise.all([runAtomicAttempt(), runAtomicAttempt()]);
    assert.ok([r1, r2].includes("cleaned_stale_only"));
    assert.equal(sharedFinance.fee, 8000);
    assert.equal(sharedFinance.feesPaid, 6000);
    assert.equal("fee" in sharedCase, false);
    assert.equal("feesPaid" in sharedCase, false);
  }

  // G. Senior-only guard in store.tsx & firestore.rules
  {
    const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
    const rulesSrc = fs.readFileSync(path.resolve(process.cwd(), "firestore.rules"), "utf8");
    assert.match(storeSrc, /if\s*\(isSenior\s*&&\s*navigator\.onLine\)\s*\{[\s\S]*?migrateLegacyCaseFinanceTransaction\(/);
    assert.doesNotMatch(storeSrc, /setDoc\(\s*caseFinanceDoc\(wsId,\s*c\.id\)/);
    assert.match(rulesSrc, /match \/caseFinances\/\{caseId\}[\s\S]*?allow read, delete: if isWorkspaceOwner\(workspaceId\);/);
  }
});

test("backup hardening: workspace binding, duplicate IDs, checksum safety, unique filenames, legacy compat, and junior notice", async () => {
  const c1 = makeCase({ id: "c-bh-1", clientName: "Client One", caseNumber: "BH/1/2026" });
  const h1 = makeHearing({ id: "h-bh-1", caseId: "c-bh-1", date: "2026-12-20" });

  // 1. Matching workspace ID accepted & valid SHA-256 verified
  const exp1 = await buildBackupFile({
    cases: [c1],
    hearings: [h1],
    accountLabel: "senior@example.com",
    workspaceId: "ws-senior-123",
  });
  const parsed1 = await parseAndVerifyBackupFile(exp1.json);
  assert.equal(parsed1.checksumVerified, true);
  assert.equal(parsed1.workspaceId, "ws-senior-123");
  assert.equal(validateBackupWorkspaceCompatibility(parsed1.workspaceId, "ws-senior-123").status, "matched");

  // 2. Mismatched workspace ID blocked before writes
  const mismatch = validateBackupWorkspaceCompatibility(parsed1.workspaceId, "ws-other-999");
  assert.equal(mismatch.status, "mismatch");

  // 3. Legacy advdiary-backup-v1 without workspaceId remains compatible but requires explicit confirmation
  const legacyExp = await buildBackupFile({
    cases: [c1],
    hearings: [h1],
    accountLabel: "legacy@example.com",
  });
  const parsedLegacy = await parseAndVerifyBackupFile(legacyExp.json);
  assert.equal(parsedLegacy.workspaceId, undefined);
  assert.equal(parsedLegacy.checksumVerified, true);
  assert.equal(validateBackupWorkspaceCompatibility(parsedLegacy.workspaceId, "ws-senior-123").status, "legacy_unverified");

  // 4. Duplicate case IDs rejected
  const dupCasePayload = JSON.parse(exp1.json);
  dupCasePayload.cases.push({ ...dupCasePayload.cases[0] });
  await assert.rejects(() => parseAndVerifyBackupFile(JSON.stringify(dupCasePayload)), /duplicate case IDs/i);

  // 5. Duplicate hearing IDs rejected
  const dupHearingPayload = JSON.parse(exp1.json);
  dupHearingPayload.hearings.push({ ...dupHearingPayload.hearings[0] });
  await assert.rejects(() => parseAndVerifyBackupFile(JSON.stringify(dupHearingPayload)), /duplicate hearing IDs/i);

  // 6. Unavailable non-secure-context checksum rejected
  const insecurePayload = JSON.parse(exp1.json);
  insecurePayload.checksumSha256 = "unavailable-non-secure-context";
  await assert.rejects(() => parseAndVerifyBackupFile(JSON.stringify(insecurePayload)), /integrity could not be verified/i);

  // 7. Unique sanitized filenames for repeated same-millisecond exports (including .999 rollover boundary)
  const rolloverNow = new Date("2026-12-19T11:45:00.999Z");
  const fn1 = buildBackupFilename("ws/bad:id*1", rolloverNow);
  const fn2 = buildBackupFilename("ws/bad:id*1", rolloverNow);
  const fn3 = buildBackupFilename("ws/bad:id*1", rolloverNow);
  const fn4 = buildBackupFilename("ws/bad:id*1", new Date("2026-12-19T11:45:01.000Z"));
  assert.equal(new Set([fn1, fn2, fn3, fn4]).size, 4);
  assert.match(fn1, /^advdiary-backup-wsbadid1-\d{4}-\d{2}-\d{2}-\d{6}-999\.json$/);
  assert.match(fn2, /^advdiary-backup-wsbadid1-\d{4}-\d{2}-\d{2}-\d{6}-999-1\.json$/);
  assert.match(fn3, /^advdiary-backup-wsbadid1-\d{4}-\d{2}-\d{2}-\d{6}-999-2\.json$/);
  assert.match(fn4, /^advdiary-backup-wsbadid1-\d{4}-\d{2}-\d{2}-\d{6}-000\.json$/);

  // 8. Export aborts with actionable error when Web Crypto SHA-256 is unavailable
  const origCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
  try {
    await assert.rejects(
      () => buildBackupFile({ cases: [c1], hearings: [h1], accountLabel: "senior@example.com", workspaceId: "ws-senior-123" }),
      /insecure browser context/i
    );
  } finally {
    if (origCryptoDesc) {
      Object.defineProperty(globalThis, "crypto", origCryptoDesc);
    }
  }

  // 9. Profile page enforces workspace mismatch block, clears stale restore state, requires legacy confirmation, and shows junior export notice
  const profileSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/profile/page.tsx"), "utf8");
  assert.match(profileSrc, /validateBackupWorkspaceCompatibility\(backup\.workspaceId,\s*workspaceId\)/);
  assert.match(profileSrc, /wsCheck\.status === 'mismatch'\)[\s\S]*?setPendingRestore\(null\);\s*setLegacyWorkspaceConfirmed\(false\);/);
  assert.match(profileSrc, /requiresWorkspaceConfirm/);
  assert.match(profileSrc, /workspaceRole === 'junior'/);
  assert.match(profileSrc, /Senior-only financial records \(fee and feesPaid\) are excluded/);
});

test("phase1 safety: workspace scope isolation masks stale records, blocks old callbacks, and preserves prior cache", () => {
  const scopeA = "uid-1:ws-A";
  const scopeB = "uid-1:ws-B";
  const emptyCases: Array<{ id: string }> = [];

  // Switching A -> B immediately masks A's records before B's snapshot arrives
  const sliceA = { scopeKey: scopeA, data: [{ id: "case-from-A" }] };
  assert.deepEqual(resolveScopedData(sliceA, scopeA, emptyCases), [{ id: "case-from-A" }]);
  assert.deepEqual(resolveScopedData(sliceA, scopeB, emptyCases), emptyCases);
  assert.deepEqual(resolveScopedData(sliceA, "", emptyCases), emptyCases);

  // Old async callbacks / cache saves from A are rejected once B is active or effect is cancelled
  assert.equal(isScopeCallbackValid(scopeA, scopeB, false), false);
  assert.equal(isScopeCallbackValid(scopeB, scopeB, true), false);
  assert.equal(isScopeCallbackValid(scopeB, scopeB, false), true);

  // Old scope A records in prev state never block hydrating scope B's cache
  const hydratedB = mergeScopedCacheArray(sliceA, scopeB, [{ id: "cached-case-B" }]);
  assert.equal(hydratedB.scopeKey, scopeB);
  assert.deepEqual(hydratedB.data, [{ id: "cached-case-B" }]);

  // Live records already loaded for B are not overwritten by stale cache hydration
  const preservedLiveB = mergeScopedCacheArray(
    { scopeKey: scopeB, data: [{ id: "live-case-B" }] },
    scopeB,
    [{ id: "cached-case-B" }]
  );
  assert.deepEqual(preservedLiveB.data, [{ id: "live-case-B" }]);

  // Switching back to A can re-hydrate A's preserved cache
  const rehydratedA = mergeScopedCacheArray(preservedLiveB, scopeA, [{ id: "case-from-A" }]);
  assert.equal(rehydratedA.scopeKey, scopeA);
  assert.deepEqual(rehydratedA.data, [{ id: "case-from-A" }]);
});

test("phase1 safety: fees unsaved draft detection and guarded transition paths", () => {
  // Clean drafts match saved values
  assert.equal(isFeeDraftDirty(5000, 2000, "5000", "2000"), false);
  assert.equal(isFeeDraftDirty(undefined, undefined, "", ""), false);

  // Dirty drafts detected for either field, including clearing a saved value
  assert.equal(isFeeDraftDirty(5000, 2000, "5500", "2000"), true);
  assert.equal(isFeeDraftDirty(5000, 2000, "5000", "2500"), true);
  assert.equal(isFeeDraftDirty(5000, undefined, "", ""), true);
  assert.equal(isFeeDraftDirty(undefined, undefined, "1000", ""), true);

  // Verify FeesPage guards pagination, search, filter, row switching, and mobile FeeCaseCard dirty state
  const feesSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/fees/page.tsx"), "utf8");
  assert.match(feesSrc, /isFeeDraftDirty/);
  assert.match(feesSrc, /handleMobileDirtyChange/);
  assert.match(feesSrc, /guardTransition\(\(\)\s*=>\s*\{\s*setSearch\(nextValue\);\s*setPage\(1\);\s*\}\)/);
  assert.match(feesSrc, /guardTransition\(\(\)\s*=>\s*\{\s*setStatusFilter\(pill\.key\);\s*setPage\(1\);\s*\}\)/);
  assert.match(feesSrc, /aria-label="Previous page"/);
  assert.match(feesSrc, /aria-label="Next page"/);
  assert.match(feesSrc, /<ConfirmDialog[\s\S]*?onConfirm=\{handleConfirmDiscard\}/);
});

test("phase1 remediation: navigation guard link filtering, workspace-scoped drafts, and mobile close preservation", () => {
  // 1. Link interception preserves modifier keys, new tabs, downloads, prevented events, and external URLs
  const baseClick = {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    target: null,
    hasDownload: false,
  };
  assert.equal(isInternalAppHref("/cases"), true);
  assert.equal(isInternalAppHref("https://example.com"), false);
  assert.equal(isInternalAppHref("//evil.com"), false);
  assert.equal(shouldInterceptLinkClick(baseClick, "/cases"), true);
  assert.equal(shouldInterceptLinkClick({ ...baseClick, ctrlKey: true }, "/cases"), false);
  assert.equal(shouldInterceptLinkClick({ ...baseClick, metaKey: true }, "/cases"), false);
  assert.equal(shouldInterceptLinkClick({ ...baseClick, shiftKey: true }, "/cases"), false);
  assert.equal(shouldInterceptLinkClick({ ...baseClick, button: 1 }, "/cases"), false);
  assert.equal(shouldInterceptLinkClick({ ...baseClick, target: "_blank" }, "/cases"), false);
  assert.equal(shouldInterceptLinkClick({ ...baseClick, hasDownload: true }, "/cases"), false);
  assert.equal(shouldInterceptLinkClick({ ...baseClick, defaultPrevented: true }, "/cases"), false);
  assert.equal(shouldInterceptLinkClick(baseClick, "https://example.com"), false);

  // 2. Scoped draft store isolates workspaces, detects server changes, and clears only target drafts
  let drafts = setScopedFeeDraft({}, {
    workspaceId: "ws-A",
    caseId: "case-1",
    agreedDraft: "12000",
    paidDraft: "4000",
    baseFee: 10000,
    baseFeesPaid: 4000,
    updatedAtMs: 100,
  });
  drafts = setScopedFeeDraft(drafts, {
    workspaceId: "ws-A",
    caseId: "case-2",
    agreedDraft: "8000",
    paidDraft: "0",
    baseFee: 7000,
    baseFeesPaid: 0,
    updatedAtMs: 101,
  });

  // Workspace A draft is invisible in Workspace B
  assert.equal(getScopedFeeDraft(drafts, "ws-B", "case-1"), undefined);
  assert.equal(getWorkspaceFeeDraftList(drafts, "ws-B").length, 0);
  assert.equal(getWorkspaceFeeDraftList(drafts, "ws-A").length, 2);

  // Server mismatch detection flags concurrent server fee changes without overwriting
  const restoredA1 = getScopedFeeDraft(drafts, "ws-A", "case-1")!;
  assert.equal(hasRestoredFeeServerMismatch(restoredA1, 10000, 4000), false);
  assert.equal(hasRestoredFeeServerMismatch(restoredA1, 15000, 4000), true);

  // Saving case-1 clears only case-1 and preserves case-2
  drafts = clearScopedFeeDraft(drafts, "ws-A", "case-1");
  assert.equal(getScopedFeeDraft(drafts, "ws-A", "case-1"), undefined);
  assert.equal(getScopedFeeDraft(drafts, "ws-A", "case-2")?.agreedDraft, "8000");

  // Explicit workspace discard clears ws-A without affecting other workspaces
  drafts = setScopedFeeDraft(drafts, {
    workspaceId: "ws-B",
    caseId: "case-9",
    agreedDraft: "500",
    paidDraft: "0",
    updatedAtMs: 102,
  });
  drafts = clearWorkspaceFeeDrafts(drafts, "ws-A");
  assert.equal(getWorkspaceFeeDraftList(drafts, "ws-A").length, 0);
  assert.equal(getWorkspaceFeeDraftList(drafts, "ws-B").length, 1);

  // 3. Mobile FeeCaseCard dirty status is independent of `editing` (Close does not clear dirty state)
  const feesSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/fees/page.tsx"), "utf8");
  assert.match(feesSrc, /const isDirty = isFeeDraftDirty\(caseData\.fee, caseData\.feesPaid, effectiveAgreed, effectivePaid\);/);
  assert.match(feesSrc, /Unsaved draft/);

  // 4. BottomNav & RootLayout wire UnsavedNavigationProvider for links and router.push
  const navSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/bottom-nav.tsx"), "utf8");
  assert.match(navSrc, /useUnsavedNavigation/);
  assert.match(navSrc, /requestNavigation\(\(\) => router\.push\(item\.path\)\)/);
  assert.match(navSrc, /handleLinkClick\(e, item\.path\)/);
  const layoutSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/layout.tsx"), "utf8");
  assert.match(layoutSrc, /<UnsavedNavigationProvider>/);
});

test("phase1 remediation: flushOutbox uses explicit scopeKey and guards outboxRef against workspace switches", () => {
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.match(storeSrc, /const syncScopedOutboxState = useCallback\(\(nextQueue: OutboxMutation\[\], scopeKey: string\) => \{\s*if \(storageScopeRef\.current !== scopeKey\) return;\s*outboxRef\.current = nextQueue;\s*setOutbox\(nextQueue, scopeKey\);/);

  // No bare setOutbox(remaining) or setConflicts([...detectedConflicts]) inside flushOutbox
  const flushStart = storeSrc.indexOf("const replayOutbox = useCallback");
  const retryStart = storeSrc.indexOf("const retrySync = useCallback");
  assert.ok(flushStart > 0 && retryStart > flushStart);
  const flushBody = storeSrc.slice(flushStart, retryStart);
  assert.equal(/setOutbox\([^,)]+\)/.test(flushBody), false);
  assert.equal(/setConflicts\([^,)]+\)/.test(flushBody), false);
  assert.match(flushBody, /acknowledgeOutboxMutationAsync<OutboxMutation>\(scopeKey, id, recalcCaseId\);\s*syncScopedOutboxState\(next, scopeKey\)/);
  assert.match(flushBody, /if \(storageScopeRef\.current !== scopeKey\) return;\s*syncScopedOutboxState\(queue, scopeKey\)/);
  assert.doesNotMatch(flushBody, /saveOutboxAsync\(/);
  assert.match(flushBody, /setConflicts\(\[\.\.\.detectedConflicts\], scopeKey\)/);
});

test("phase1 final safety: provider-level beforeunload persists across routes and SyncStatusBanner invite link is guarded", () => {
  // 1. Unload warning triggers when active guard is dirty OR current workspace has retained drafts
  assert.equal(shouldWarnBeforeUnload(0, false), false);
  assert.equal(shouldWarnBeforeUnload(0, true), true);
  assert.equal(shouldWarnBeforeUnload(1, false), true);
  assert.equal(shouldWarnBeforeUnload(2, true), true);

  // 2. Workspace switching and clearing drafts removes unload warning for clean workspaces
  let drafts = setScopedFeeDraft({}, {
    workspaceId: "ws-A",
    caseId: "case-1",
    agreedDraft: "9000",
    paidDraft: "1000",
    baseFee: 8000,
    baseFeesPaid: 1000,
    updatedAtMs: 200,
  });
  assert.equal(shouldWarnBeforeUnload(getWorkspaceFeeDraftList(drafts, "ws-A").length, false), true);
  assert.equal(shouldWarnBeforeUnload(getWorkspaceFeeDraftList(drafts, "ws-B").length, false), false);

  drafts = clearScopedFeeDraft(drafts, "ws-A", "case-1");
  assert.equal(shouldWarnBeforeUnload(getWorkspaceFeeDraftList(drafts, "ws-A").length, false), false);

  // 3. UnsavedNavigationProvider owns beforeunload; FeesPage no longer registers its own beforeunload
  const providerSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/unsaved-navigation.tsx"), "utf8");
  assert.match(providerSrc, /window\.addEventListener\("beforeunload",\s*onBeforeUnload\)/);
  assert.match(providerSrc, /shouldWarnBeforeUnload\(workspaceDraftCountRef\.current,\s*Boolean\(guardRef\.current\?\.isDirty\(\)\)\)/);
  const feesSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/fees/page.tsx"), "utf8");
  assert.equal(/beforeunload/.test(feesSrc), false);

  // 4. SyncStatusBanner invitation link (/profile#team) uses shared handleLinkClick and is intercepted when dirty
  const bannerSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/sync-status-banner.tsx"), "utf8");
  assert.match(bannerSrc, /useUnsavedNavigation/);
  assert.match(bannerSrc, /href="\/profile#team"/);
  assert.match(bannerSrc, /handleLinkClick\(e,\s*"\/profile#team"\)/);
  assert.equal(
    shouldInterceptLinkClick(
      {
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        target: null,
        hasDownload: false,
      },
      "/profile#team"
    ),
    true
  );
});

test("phase2: lazy Senior finance listener, FeesPage loading/retry states, and complete backup finance merge", () => {
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  const feesSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/fees/page.tsx"), "utf8");
  const profileSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/profile/page.tsx"), "utf8");

  // 1. Root workspace subscription effect does NOT attach caseFinancesCol; dedicated lazy effect does
  const mainSubStart = storeSrc.indexOf("// Subscribe to Firestore workspace cases, hearings");
  const lazySubStart = storeSrc.indexOf("// Lazy Senior-only financial subscription");
  assert.ok(mainSubStart > 0 && lazySubStart > mainSubStart);
  const mainSubBody = storeSrc.slice(mainSubStart, lazySubStart);
  assert.equal(/caseFinancesCol\(/.test(mainSubBody), false);
  assert.match(mainSubBody, /unsubCases\(\);\s*unsubHearings\(\);\s*unsubActivity\(\);/);

  const lazySubBody = storeSrc.slice(lazySubStart, lazySubStart + 2500);
  assert.match(lazySubBody, /workspaceRole !== 'senior' \|\| !financesRequested/);
  assert.match(lazySubBody, /onSnapshot\(\s*caseFinancesCol\(wsId\)/);
  assert.match(lazySubBody, /isScopeCallbackValid\(scopeKey,\s*storageScopeRef\.current,\s*effectDisposed\)/);
  assert.match(storeSrc, /financesLeaseCountRef\.current/);

  // 2. FeesPage acquires lease only for Senior, masks loading KPI totals, and exposes retry/offline states
  assert.match(feesSrc, /if \(workspaceRole !== 'senior'\) return;\s*return acquireFinances\(\);/);
  assert.match(feesSrc, /isFinancesLoading \? '—' : formatINR\(totals\.agreed\)/);
  assert.match(feesSrc, /onClick=\{retryFinances\}/);
  assert.match(feesSrc, /financesStatus === 'ready' && financesFromCache && !isOnline/);

  // 3. ProfilePage uses exportCompleteWorkspaceBackup; store.tsx uses getDocsFromServer and fails closed offline
  assert.match(profileSrc, /await exportCompleteWorkspaceBackup\(accountLabel\)/);
  assert.match(storeSrc, /getDocsFromServer\(caseFinancesCol\(wsId\)\)/);
  assert.match(storeSrc, /A complete server-confirmed workspace backup is not available offline\./);

  // 4. Executable mergeCasesWithFinancesForBackup: server finances + legacy fallback + outbox overlay
  const baseCase1 = {
    id: "c1",
    clientName: "Migrated Client",
    caseNumber: "101/2026",
    court: "District Court",
    status: "Active" as const,
    ownerId: "ws-1",
    members: {},
    memberIds: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    fee: 1000, // stale legacy field should not overwrite newer caseFinances
    feesPaid: 100,
  };
  const baseCase2 = {
    ...baseCase1,
    id: "c2",
    clientName: "Unmigrated Legacy Client",
    caseNumber: "102/2026",
    fee: 15000,
    feesPaid: 5000,
  };
  const baseCase3 = {
    ...baseCase1,
    id: "c3",
    clientName: "Offline Edited Client",
    caseNumber: "103/2026",
    fee: undefined,
    feesPaid: undefined,
  };

  const serverFinances = {
    c1: { caseId: "c1", fee: 25000, feesPaid: 10000, updatedAt: "2026-02-01T00:00:00.000Z" },
    c3: { caseId: "c3", fee: 30000, feesPaid: 5000, updatedAt: "2026-02-01T00:00:00.000Z" },
  };
  const pendingOutbox: OutboxMutation[] = [
    {
      mutationId: "m-fee-1",
      kind: "updateCase",
      targetId: "c3",
      baseUpdatedAtIso: "2026-02-01T00:00:00.000Z",
      patch: { feesPaid: 12000 },
      createdAtIso: "2026-02-02T00:00:00.000Z",
    },
  ];

  const exported = mergeCasesWithFinancesForBackup(
    [baseCase1, baseCase2, baseCase3],
    serverFinances,
    pendingOutbox
  );
  const byId = new Map(exported.map(c => [c.id, c]));
  assert.equal(byId.get("c1")?.fee, 25000);
  assert.equal(byId.get("c1")?.feesPaid, 10000);
  assert.equal(byId.get("c2")?.fee, 15000);
  assert.equal(byId.get("c2")?.feesPaid, 5000);
  assert.equal(byId.get("c3")?.fee, 30000);
  assert.equal(byId.get("c3")?.feesPaid, 12000);
});

test("phase2 final safety: server-confirmed finance state gates offline backup export and isolates workspaces", () => {
  // 1. Offline export requires BOTH ready status and server confirmation
  assert.equal(canExportOfflineSeniorFinances("idle", false), false);
  assert.equal(canExportOfflineSeniorFinances("loading", false), false);
  assert.equal(canExportOfflineSeniorFinances("ready", false), false); // cached snapshot only
  assert.equal(canExportOfflineSeniorFinances("error", true), false);
  assert.equal(canExportOfflineSeniorFinances("ready", true), true);

  // 2. Scope isolation: workspace A server confirmation cannot authorize workspace B
  const scopeA = "uid-1:ws-A";
  const scopeB = "uid-1:ws-B";
  const confirmedA = { scopeKey: scopeA, data: true };
  assert.equal(resolveScopedData(confirmedA, scopeA, false), true);
  assert.equal(resolveScopedData(confirmedA, scopeB, false), false);
  assert.equal(resolveScopedData(confirmedA, "", false), false);

  // 3. Snapshot provenance in store.tsx: !fSnap.metadata.fromCache establishes & revokes confirmation; error revokes
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.match(storeSrc, /financesServerConfirmedState/);
  assert.match(storeSrc, /setFinancesServerConfirmedState\(\{\s*scopeKey,\s*data:\s*!fSnap\.metadata\.fromCache\s*\}\)/);
  assert.match(storeSrc, /setFinancesServerConfirmedState\(\{\s*scopeKey,\s*data:\s*false\s*\}\);\s*setFinancesErrorState/);
  assert.match(storeSrc, /canExportOfflineCompleteBackup\(\{/);
  assert.match(storeSrc, /workspaceRole === 'senior'\s*\?\s*resolveScopedData\(financesServerConfirmedState,\s*storageScope,\s*false\)\s*:\s*false/);
});

test("phase3A.1: independent complete workspace backup handles all mutations, conflicts, offline gates, Junior isolation, and roundtrip restore", async () => {
  // 1. Offline completeness gate fails closed unless all required collections are server-confirmed
  assert.equal(canExportOfflineCompleteBackup({
    workspaceRole: "senior",
    casesServerConfirmed: true,
    hearingsServerConfirmed: true,
    financesStatus: "ready",
    financesServerConfirmed: false,
  }), false);
  assert.equal(canExportOfflineCompleteBackup({
    workspaceRole: "senior",
    casesServerConfirmed: false,
    hearingsServerConfirmed: true,
    financesStatus: "ready",
    financesServerConfirmed: true,
  }), false);
  assert.equal(canExportOfflineCompleteBackup({
    workspaceRole: "senior",
    casesServerConfirmed: true,
    hearingsServerConfirmed: true,
    financesStatus: "ready",
    financesServerConfirmed: true,
  }), true);
  assert.equal(canExportOfflineCompleteBackup({
    workspaceRole: "junior",
    casesServerConfirmed: true,
    hearingsServerConfirmed: true,
    financesStatus: "idle",
    financesServerConfirmed: false,
  }), true);

  // 2. Unresolved conflicts reject export rather than silently discarding either version
  assert.throws(
    () => assertNoUnresolvedBackupConflicts([
      {
        entityKind: "finance",
        id: "conf-1",
        caseId: "c1",
        caseLabel: "Client 1",
        detectedAtIso: "2026-03-01T00:00:00.000Z",
        baseUpdatedAtIso: "2026-02-01T00:00:00.000Z",
        serverFinance: { caseId: "c1", fee: 10000, feesPaid: 5000, updatedAt: "2026-02-15T00:00:00.000Z" },
        localFinance: { caseId: "c1", fee: 12000, feesPaid: 5000, updatedAt: "2026-03-01T00:00:00.000Z" },
        localPatch: { fee: 12000 },
        mutationId: "m-conf-1",
      },
    ]),
    /Resolve 1 pending sync conflict/
  );

  // 3. prepareCompleteWorkspaceBackupPayload applies all outbox mutations, deletes, legacy fallback, and newer server finances
  const serverCases = [
    {
      id: "c1",
      clientName: "Case One",
      caseNumber: "1/2026",
      court: "HC",
      status: "Active" as const,
      ownerId: "ws-1",
      members: {},
      memberIds: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      deletedAt: null,
      fee: 100, // stale legacy field
      feesPaid: 50,
    },
    {
      id: "c-deleted",
      clientName: "Pending Delete",
      caseNumber: "2/2026",
      court: "DC",
      status: "Active" as const,
      ownerId: "ws-1",
      members: {},
      memberIds: [],
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      deletedAt: null,
    },
  ];
  const serverHearings = [
    {
      id: "h1",
      ownerId: "ws-1",
      caseId: "c1",
      date: "2026-04-01",
      completed: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "h-del",
      ownerId: "ws-1",
      caseId: "c1",
      date: "2026-04-02",
      completed: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "h-orphan",
      ownerId: "ws-1",
      caseId: "c-deleted",
      date: "2026-04-03",
      completed: false,
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    },
  ];
  const serverFinancesMap = {
    c1: { caseId: "c1", fee: 50000, feesPaid: 20000, updatedAt: "2026-02-01T00:00:00.000Z" },
  };
  const outbox: OutboxMutation[] = [
    {
      mutationId: "m1",
      kind: "addCase",
      targetId: "c-offline",
      payload: {
        id: "c-offline",
        clientName: "Offline New",
        caseNumber: "3/2026",
        court: "SC",
        status: "Active",
        ownerId: "ws-1",
        members: {},
        memberIds: [],
        createdAt: "2026-03-01T00:00:00.000Z",
        updatedAt: "2026-03-01T00:00:00.000Z",
        deletedAt: null,
        fee: 15000,
        feesPaid: 5000,
      },
      hasInitialHearing: false,
      createdAtIso: "2026-03-01T00:00:00.000Z",
    },
    {
      mutationId: "m2",
      kind: "updateCase",
      targetId: "c1",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      patch: { feesPaid: 30000, notes: "Updated offline" },
      createdAtIso: "2026-03-01T00:01:00.000Z",
    },
    {
      mutationId: "m3",
      kind: "deleteCase",
      targetId: "c-deleted",
      baseUpdatedAtIso: "2026-01-02T00:00:00.000Z",
      deletedAtIso: "2026-03-01T00:02:00.000Z",
      createdAtIso: "2026-03-01T00:02:00.000Z",
    },
    {
      mutationId: "m4",
      kind: "addHearing",
      targetId: "h-new",
      caseId: "c-offline",
      payload: {
        id: "h-new",
        ownerId: "ws-1",
        caseId: "c-offline",
        date: "2026-05-10",
        completed: false,
        createdAt: "2026-03-01T00:03:00.000Z",
        updatedAt: "2026-03-01T00:03:00.000Z",
      },
      createdAtIso: "2026-03-01T00:03:00.000Z",
    },
    {
      mutationId: "m5",
      kind: "updateHearing",
      targetId: "h1",
      caseId: "c1",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      patch: { notes: "Hearing note offline" },
      createdAtIso: "2026-03-01T00:04:00.000Z",
    },
    {
      mutationId: "m6",
      kind: "deleteHearing",
      targetId: "h-del",
      caseId: "c1",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      createdAtIso: "2026-03-01T00:05:00.000Z",
    },
  ];

  const seniorPayload = prepareCompleteWorkspaceBackupPayload({
    serverCases,
    serverHearings,
    serverFinancesMap,
    outbox,
    conflicts: [],
    isSenior: true,
  });
  const seniorCaseMap = new Map(seniorPayload.cases.map(c => [c.id, c]));
  assert.equal(seniorCaseMap.has("c-deleted"), false);
  assert.equal(seniorCaseMap.get("c1")?.fee, 50000);
  assert.equal(seniorCaseMap.get("c1")?.feesPaid, 30000);
  assert.equal(seniorCaseMap.get("c1")?.notes, "Updated offline");
  assert.equal(seniorCaseMap.get("c-offline")?.fee, 15000);
  assert.equal(seniorCaseMap.get("c-offline")?.feesPaid, 5000);
  const seniorHearingMap = new Map(seniorPayload.hearings.map(h => [h.id, h]));
  assert.equal(seniorHearingMap.has("h-del"), false);
  assert.equal(seniorHearingMap.has("h-orphan"), false);
  assert.equal(seniorHearingMap.get("h1")?.notes, "Hearing note offline");
  assert.equal(seniorHearingMap.get("h-new")?.date, "2026-05-10");

  // 4. Roundtrip through buildBackupFile and parseAndVerifyBackupFile
  const built = await buildBackupFile({
    cases: seniorPayload.cases,
    hearings: seniorPayload.hearings,
    accountLabel: "senior@example.com",
    workspaceId: "ws-1",
  });
  const verified = await parseAndVerifyBackupFile(built.json);
  assert.equal(verified.workspaceId, "ws-1");
  assert.equal(verified.cases.length, 2);
  assert.equal(verified.hearings.length, 2);

  // 5. Junior payload strips all finance fields even if outbox/cases had any
  const juniorPayload = prepareCompleteWorkspaceBackupPayload({
    serverCases,
    serverHearings,
    serverFinancesMap,
    outbox,
    conflicts: [],
    isSenior: false,
  });
  for (const jc of juniorPayload.cases) {
    assert.equal(jc.fee, undefined);
    assert.equal(jc.feesPaid, undefined);
  }

  // 6. Store source fetches cases/hearings/finances independently from server and never fetches finances for Junior
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.match(storeSrc, /getDocsFromServer\(casesCol\(wsId\)\)/);
  assert.match(storeSrc, /getDocsFromServer\(workspaceHearingsCol\(wsId\)\)/);
  assert.match(storeSrc, /isSenior \? getDocsFromServer\(caseFinancesCol\(wsId\)\) : Promise\.resolve\(null\)/);
});

test("phase3A.1 final safety: concurrent flush/epoch changes and workspace switches abort export safely", () => {
  // 1. Consistent capture window passes
  assert.doesNotThrow(() =>
    assertConsistentBackupCaptureWindow({
      expectedScopeKey: "uid-1:ws-A",
      activeScopeKey: "uid-1:ws-A",
      isFlushingBefore: false,
      isFlushingAfter: false,
      epochBefore: 5,
      epochAfter: 5,
    })
  );

  // 2. Active flush before or after capture aborts with BACKUP_SYNC_CHANGED_ERROR
  assert.throws(
    () =>
      assertConsistentBackupCaptureWindow({
        expectedScopeKey: "uid-1:ws-A",
        activeScopeKey: "uid-1:ws-A",
        isFlushingBefore: true,
        isFlushingAfter: false,
        epochBefore: 5,
        epochAfter: 5,
      }),
    new RegExp(BACKUP_SYNC_CHANGED_ERROR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  );
  assert.throws(
    () =>
      assertConsistentBackupCaptureWindow({
        expectedScopeKey: "uid-1:ws-A",
        activeScopeKey: "uid-1:ws-A",
        isFlushingBefore: false,
        isFlushingAfter: true,
        epochBefore: 5,
        epochAfter: 5,
      }),
    new RegExp(BACKUP_SYNC_CHANGED_ERROR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  );

  // 3. Flush starting and completing during async read/capture changes epoch -> aborts
  assert.throws(
    () =>
      assertConsistentBackupCaptureWindow({
        expectedScopeKey: "uid-1:ws-A",
        activeScopeKey: "uid-1:ws-A",
        isFlushingBefore: false,
        isFlushingAfter: false,
        epochBefore: 5,
        epochAfter: 7,
      }),
    new RegExp(BACKUP_SYNC_CHANGED_ERROR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  );

  // 4. Workspace switch during server reads aborts export
  assert.throws(
    () =>
      assertConsistentBackupCaptureWindow({
        expectedScopeKey: "uid-1:ws-A",
        activeScopeKey: "uid-1:ws-B",
        isFlushingBefore: false,
        isFlushingAfter: false,
        epochBefore: 5,
        epochAfter: 5,
      }),
    /Workspace changed while the backup was being prepared/
  );

  // 5. store.tsx uses syncMutationEpochRef, fresh loadOutboxAsync/loadConflicts after await, and post-await scope checks
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.match(storeSrc, /syncMutationEpochRef\.current \+= 1;/);
  assert.match(storeSrc, /const freshOutbox = await loadOutboxAsync<OutboxMutation>\(scopeKey\);\s*const freshConflicts = loadConflicts\(scopeKey\);/);
  assert.match(storeSrc, /outbox:\s*freshOutbox,\s*conflicts:\s*freshConflicts/);
  const exportStart = storeSrc.indexOf("const exportCompleteWorkspaceBackup = useCallback");
  const exportEnd = storeSrc.indexOf("// Loading screen");
  assert.ok(exportStart > 0 && exportEnd > exportStart);
  const exportBody = storeSrc.slice(exportStart, exportEnd);
  assert.equal(/\boutbox\b/.test(exportBody.replace(/outbox:\s*freshOutbox/g, "")), false);
  assert.equal(/\bconflicts\b/.test(exportBody.replace(/conflicts:\s*freshConflicts/g, "")), false);
});

test("phase3A.2: additive Firestore cases pagination helpers enforce bounds, cursor scope, and page metadata", () => {
  assert.equal(normalizeCasesPageSize(undefined), 50);
  assert.equal(normalizeCasesPageSize(1), 1);
  assert.equal(normalizeCasesPageSize(25), 25);
  assert.equal(normalizeCasesPageSize(50), 50);
  assert.equal(normalizeCasesPageSize(200), 50);

  for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => normalizeCasesPageSize(invalid), /positive integer/);
  }

  assert.equal(validateCaseLookupId("  case-123  "), "case-123");
  for (const invalidId of ["", "   ", "a/b", "users/ws/cases/1"]) {
    assert.throws(() => validateCaseLookupId(invalidId), /Invalid case ID/);
  }

  const validCursor = { snapshot: { id: "c-50" }, scopeKey: "uid-1:ws-A" };
  assert.doesNotThrow(() => assertCasesPageCursorScope(validCursor, "uid-1:ws-A"));
  assert.throws(
    () => assertCasesPageCursorScope(validCursor, "uid-1:ws-B"),
    /different workspace/
  );

  const emptyResult = buildCasesPageResult({
    cases: [],
    docSnapshots: [],
    pageSize: 50,
    fromCache: false,
    scopeKey: "uid-1:ws-A",
  });
  assert.deepEqual(emptyResult, {
    cases: [],
    nextCursor: null,
    hasMore: false,
    fromCache: false,
    scopeKey: "uid-1:ws-A",
  });

  const makeCase = (id: string) => ({
    id,
    clientName: `Client ${id}`,
    caseNumber: id,
    court: "District Court",
    status: "Active" as const,
    nextHearingDate: null,
    ownerId: "ws-A",
    members: { "ws-A": "senior" },
    memberIds: ["ws-A"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
  });

  const partialResult = buildCasesPageResult({
    cases: [makeCase("c-1"), makeCase("c-2")],
    docSnapshots: [{ id: "snap-1" }, { id: "snap-2" }],
    pageSize: 50,
    fromCache: true,
    scopeKey: "uid-1:ws-A",
  });
  assert.equal(partialResult.cases.length, 2);
  assert.equal(partialResult.hasMore, false);
  assert.equal(partialResult.nextCursor, null);
  assert.equal(partialResult.fromCache, true);

  const fullCases = Array.from({ length: 50 }, (_, i) => makeCase(`c-${i + 1}`));
  const fullSnaps = Array.from({ length: 50 }, (_, i) => ({ id: `snap-${i + 1}` }));
  const fullResult = buildCasesPageResult({
    cases: fullCases,
    docSnapshots: fullSnaps,
    pageSize: 50,
    fromCache: false,
    scopeKey: "uid-1:ws-A",
  });
  assert.equal(fullResult.cases.length, 50);
  assert.equal(fullResult.hasMore, true);
  assert.deepEqual(fullResult.nextCursor, {
    snapshot: { id: "snap-50" },
    scopeKey: "uid-1:ws-A",
  });
});

test("phase3A.2: store.tsx getCasesPage and getCaseById are workspace-scoped, read-only, and role-safe", () => {
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  const pageStart = storeSrc.indexOf("const getCasesPage = useCallback");
  const byIdStart = storeSrc.indexOf("const getCaseById = useCallback");
  const loadingScreenStart = storeSrc.indexOf("// Loading screen");
  assert.ok(pageStart > 0 && byIdStart > pageStart && loadingScreenStart > byIdStart);

  const pageBody = storeSrc.slice(pageStart, byIdStart);
  const byIdBody = storeSrc.slice(byIdStart, loadingScreenStart);

  // Query-level pagination with documentId ordering, startAfter cursor, and limit
  assert.match(pageBody, /orderBy\(documentId\(\), 'asc'\)/);
  assert.match(pageBody, /startAfter\(options\.cursor\.snapshot\)/);
  assert.match(pageBody, /limit\(pageSize\)/);
  assert.match(pageBody, /assertCasesPageCursorScope\(options\.cursor, scopeKey\)/);
  assert.match(pageBody, /assertCasesPageCursorCollectionPath\(options\.cursor\.snapshot, casesCollectionRef\.path\)/);
  assert.match(pageBody, /assertActiveScopeAndRole\(/);

  // Single-document lookup without collection fallback, returning null if missing and reconciling outbox consistently
  assert.match(byIdBody, /validateCaseLookupId\(caseId\)/);
  assert.match(byIdBody, /getDoc\(caseDoc\(wsId, cleanId\)\)/);
  assert.match(byIdBody, /loadOutboxAsync<OutboxMutation>\(scopeKey\)/);
  assert.match(byIdBody, /readConsistentCaseWithRetry\(/);
  assert.match(byIdBody, /syncMutationEpochRef\.current/);
  assert.match(byIdBody, /flushingRef\.current/);
  assert.match(byIdBody, /assertActiveScopeAndRole\(/);
  assert.equal(/getDocs\(/.test(byIdBody), false);

  // Junior fee stripping via stripLegacyCaseFees / reconcileCaseWithOutbox and zero mutation of global/offline state
  assert.match(pageBody, /workspaceRoleRef\.current === 'senior'/);
  assert.match(pageBody, /stripLegacyCaseFees\(mapped\)/);
  assert.match(byIdBody, /workspaceRoleRef\.current === 'senior'/);
  for (const body of [pageBody, byIdBody]) {
    assert.equal(/setBaseCases|setCasesServerConfirmedState|saveCloudCacheAsync|enqueueOutbox/.test(body), false);
  }

  // Exposed on StoreCtx and Ctx.Provider while preserving global cases/hearings listeners
  assert.match(storeSrc, /getCasesPage:\s*\(/);
  assert.match(storeSrc, /getCaseById:\s*\(caseId:\s*string\)/);
  assert.match(storeSrc, /unsubCases\s*=/);
  assert.match(storeSrc, /unsubHearings\s*=/);
});

test("phase3A.2 polish: cursor collection path, role revalidation, and immutable fee stripping", () => {
  const expectedPath = "users/ws-A/cases";

  // 1. Matching scope and correct cases collection path accepted
  const validSnap = {
    exists: () => true,
    ref: { parent: { path: "users/ws-A/cases" } },
  };
  assert.doesNotThrow(() => {
    assertCasesPageCursorScope({ scopeKey: "uid-1:ws-A", snapshot: validSnap }, "uid-1:ws-A");
    assertCasesPageCursorCollectionPath(validSnap, expectedPath);
  });

  // 2. Same scope but wrong collection path rejected
  const wrongCollectionSnap = {
    exists: () => true,
    ref: { parent: { path: "users/ws-A/hearings" } },
  };
  assert.throws(
    () => assertCasesPageCursorCollectionPath(wrongCollectionSnap, expectedPath),
    /does not belong to the active workspace cases collection/
  );

  // 3. Another workspace snapshot rejected
  const otherWorkspaceSnap = {
    exists: () => true,
    ref: { parent: { path: "users/ws-B/cases" } },
  };
  assert.throws(
    () => assertCasesPageCursorCollectionPath(otherWorkspaceSnap, expectedPath),
    /does not belong to the active workspace cases collection/
  );

  // 4. Malformed cursor snapshots rejected
  for (const badSnap of [
    null,
    undefined,
    "snap-1",
    42,
    {},
    { ref: null },
    { ref: { parent: null } },
    { exists: () => false, ref: { parent: { path: "users/ws-A/cases" } } },
  ]) {
    assert.throws(
      () => assertCasesPageCursorCollectionPath(badSnap, expectedPath),
      /Invalid pagination cursor snapshot|does not belong to the active workspace cases collection/
    );
  }

  // 5 & 6. Role revalidation: stale Senior request fails after role or scope change; matching Senior passes
  assert.doesNotThrow(() =>
    assertActiveScopeAndRole({
      expectedScopeKey: "uid-1:ws-A",
      activeScopeKey: "uid-1:ws-A",
      expectedRole: "senior",
      activeRole: "senior",
    })
  );
  assert.throws(
    () =>
      assertActiveScopeAndRole({
        expectedScopeKey: "uid-1:ws-A",
        activeScopeKey: "uid-1:ws-A",
        expectedRole: "senior",
        activeRole: "junior",
      }),
    /role changed/
  );
  assert.throws(
    () =>
      assertActiveScopeAndRole({
        expectedScopeKey: "uid-1:ws-A",
        activeScopeKey: "uid-1:ws-B",
        expectedRole: "senior",
        activeRole: "junior",
      }),
    /Workspace changed/
  );

  // 7 & 8. Fee-stripping helper preserves all non-financial fields and does not mutate input
  const originalCase = {
    id: "case-99",
    clientName: "Ramesh Kumar",
    caseName: "State vs Kumar",
    caseNumber: "CR/99/2026",
    court: "Sessions Court Latur",
    status: "Active" as const,
    clientPhone: "9876543210",
    caseType: "Criminal",
    oppositeParty: "State",
    cnrNumber: "MHLA010000992026",
    stage: "Evidence",
    fee: 25000,
    feesPaid: 10000,
    notes: "Keep original notes",
    nextHearingDate: "2026-12-25",
    ownerId: "ws-A",
    members: { "ws-A": "senior", "uid-2": "junior" },
    memberIds: ["ws-A", "uid-2"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    deletedAt: null,
  };
  const snapshotBefore = structuredClone(originalCase);

  const stripped = stripLegacyCaseFees(originalCase);
  assert.notEqual(stripped, originalCase);
  assert.deepEqual(originalCase, snapshotBefore);
  assert.equal("fee" in stripped, false);
  assert.equal("feesPaid" in stripped, false);
  assert.equal(stripped.id, originalCase.id);
  assert.equal(stripped.clientName, originalCase.clientName);
  assert.equal(stripped.caseNumber, originalCase.caseNumber);
  assert.equal(stripped.cnrNumber, originalCase.cnrNumber);
  assert.equal(stripped.notes, originalCase.notes);
  assert.equal(stripped.nextHearingDate, originalCase.nextHearingDate);
});

test("phase3A.3 step 1: reconcileCaseWithOutbox and applyOutboxOverlayToCasesPage handle all 6 mutations, ordering, deletion, roles, conflicts, and immutability", () => {
  const makeCase = (id: string, overrides: Partial<Parameters<typeof stripLegacyCaseFees>[0]> = {}) => ({
    id,
    clientName: `Client ${id}`,
    caseNumber: `CN/${id}/2026`,
    court: "District Court",
    status: "Active" as const,
    fee: 20000,
    feesPaid: 5000,
    nextHearingDate: "2026-12-20",
    ownerId: "ws-A",
    members: { "ws-A": "senior" },
    memberIds: ["ws-A"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    ...overrides,
  });

  const makeHearing = (id: string, caseId: string, date: string, completed = false) => ({
    id,
    ownerId: "ws-A",
    caseId,
    date,
    completed,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  const serverCase1 = makeCase("c-1", { clientName: "Server Name", nextHearingDate: "2026-12-20" });
  const serverCase2 = makeCase("c-2", { nextHearingDate: "2026-12-25" });
  const baseHearings = [
    makeHearing("h-1", "c-1", "2026-12-20", false),
    makeHearing("h-2", "c-2", "2026-12-25", false),
  ];

  const outbox: OutboxMutation[] = [
    // Offline addCase for c-new
    {
      mutationId: "m-1",
      kind: "addCase",
      targetId: "c-new",
      payload: makeCase("c-new", { clientName: "Offline New", nextHearingDate: "2026-12-30", fee: 9000, feesPaid: 1000 }),
      hasInitialHearing: true,
      createdAtIso: "2026-12-19T10:00:00.000Z",
    },
    // Multiple ordered updates on c-1 (last wins)
    {
      mutationId: "m-2",
      kind: "updateCase",
      targetId: "c-1",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      patch: { clientName: "First Patch", fee: 30000 },
      createdAtIso: "2026-12-19T10:01:00.000Z",
    },
    {
      mutationId: "m-3",
      kind: "updateCase",
      targetId: "c-1",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      patch: { clientName: "Final Patch" },
      createdAtIso: "2026-12-19T10:02:00.000Z",
    },
    // Hearing mutations on c-1: complete h-1, add h-3 (earlier), update h-3 date, delete h-2 on c-2
    {
      mutationId: "m-4",
      kind: "updateHearing",
      targetId: "h-1",
      caseId: "c-1",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      patch: { completed: true },
      createdAtIso: "2026-12-19T10:03:00.000Z",
    },
    {
      mutationId: "m-5",
      kind: "addHearing",
      targetId: "h-3",
      caseId: "c-1",
      payload: makeHearing("h-3", "c-1", "2026-12-22", false),
      createdAtIso: "2026-12-19T10:04:00.000Z",
    },
    {
      mutationId: "m-6",
      kind: "updateHearing",
      targetId: "h-3",
      caseId: "c-1",
      baseUpdatedAtIso: "2026-12-19T10:04:00.000Z",
      patch: { date: "2026-12-21" },
      createdAtIso: "2026-12-19T10:05:00.000Z",
    },
    {
      mutationId: "m-7",
      kind: "deleteHearing",
      targetId: "h-2",
      caseId: "c-2",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      createdAtIso: "2026-12-19T10:06:00.000Z",
    },
    // Missing target mutations should be safely ignored
    {
      mutationId: "m-8",
      kind: "updateCase",
      targetId: "missing-id",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      patch: { clientName: "Ghost" },
      createdAtIso: "2026-12-19T10:07:00.000Z",
    },
    {
      mutationId: "m-9",
      kind: "deleteCase",
      targetId: "missing-id-2",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      deletedAtIso: "2026-12-19T10:08:00.000Z",
      createdAtIso: "2026-12-19T10:08:00.000Z",
    },
  ];

  const conflicts = [
    {
      entityKind: "case" as const,
      id: "conf-1",
      caseId: "c-1",
      mutationId: "m-3",
      detectedAtIso: "2026-12-19T10:09:00.000Z",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      localPatch: { clientName: "Final Patch" },
      localCase: makeCase("c-1", { clientName: "Final Patch" }),
      serverCase: serverCase1,
    },
  ];

  const beforeServer1 = structuredClone(serverCase1);
  const beforeServer2 = structuredClone(serverCase2);
  const beforeHearings = structuredClone(baseHearings);
  const beforeOutbox = structuredClone(outbox);
  const beforeConflicts = structuredClone(conflicts);

  // 1. Single-case reconciliation (Senior): sees Final Patch, recalculated nextHearingDate, fee, and unresolvedConflicts
  const seniorC1 = reconcileCaseWithOutbox({
    caseId: "c-1",
    serverCase: serverCase1,
    baseHearings,
    outbox,
    conflicts,
    isSenior: true,
    expectedScopeKey: "uid-1:ws-A",
    activeScopeKey: "uid-1:ws-A",
  });
  assert.equal(seniorC1.isDeleted, false);
  assert.equal(seniorC1.caseData?.clientName, "Final Patch");
  assert.equal(seniorC1.caseData?.nextHearingDate, "2026-12-21");
  assert.equal(seniorC1.caseData?.fee, 30000);
  assert.equal(seniorC1.unresolvedConflicts.length, 1);

  // 2. Single-case reconciliation (Junior) on offline addCase: strips fee/feesPaid
  const juniorNew = reconcileCaseWithOutbox({
    caseId: "c-new",
    serverCase: null,
    baseHearings,
    outbox,
    conflicts,
    isSenior: false,
    expectedScopeKey: "uid-2:ws-A",
    activeScopeKey: "uid-2:ws-A",
  });
  assert.equal(juniorNew.caseData?.clientName, "Offline New");
  assert.equal("fee" in (juniorNew.caseData ?? {}), false);
  assert.equal("feesPaid" in (juniorNew.caseData ?? {}), false);

  // 3. Deleted case cannot be resurrected by non-restore updateCase, but explicit deletedAt: null restores it
  const deleteThenUpdateOutbox: OutboxMutation[] = [
    {
      mutationId: "d-1",
      kind: "deleteCase",
      targetId: "c-1",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      deletedAtIso: "2026-12-19T11:00:00.000Z",
      createdAtIso: "2026-12-19T11:00:00.000Z",
    },
    {
      mutationId: "d-2",
      kind: "updateCase",
      targetId: "c-1",
      baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
      patch: { clientName: "Should Not Resurrect" },
      createdAtIso: "2026-12-19T11:01:00.000Z",
    },
  ];
  const deletedRes = reconcileCaseWithOutbox({
    caseId: "c-1",
    serverCase: serverCase1,
    outbox: deleteThenUpdateOutbox,
    isSenior: true,
  });
  assert.equal(deletedRes.isDeleted, true);
  assert.equal(deletedRes.caseData, null);

  const restoredRes = reconcileCaseWithOutbox({
    caseId: "c-1",
    serverCase: serverCase1,
    outbox: [
      ...deleteThenUpdateOutbox,
      {
        mutationId: "d-3",
        kind: "updateCase",
        targetId: "c-1",
        baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
        patch: { deletedAt: null },
        createdAtIso: "2026-12-19T11:02:00.000Z",
      },
    ],
    isSenior: true,
  });
  assert.equal(restoredRes.isDeleted, false);
  assert.equal(restoredRes.caseData?.deletedAt, null);

  // 4. Paginated page overlay: does NOT insert c-new into arbitrary page, preserves order, strips fees for Junior, filters deleted
  const pageInput = [serverCase1, serverCase2];
  const pageRes = applyOutboxOverlayToCasesPage({
    pageCases: pageInput,
    baseHearings,
    outbox: [
      ...outbox,
      {
        mutationId: "m-10",
        kind: "deleteCase",
        targetId: "c-2",
        baseUpdatedAtIso: "2026-01-01T00:00:00.000Z",
        deletedAtIso: "2026-12-19T10:10:00.000Z",
        createdAtIso: "2026-12-19T10:10:00.000Z",
      },
    ],
    conflicts,
    isSenior: false,
    expectedScopeKey: "uid-2:ws-A",
    activeScopeKey: "uid-2:ws-A",
  });
  assert.deepEqual(pageRes.cases.map((c) => c.id), ["c-1"]);
  assert.deepEqual(pageRes.removedIds, ["c-2"]);
  assert.equal(pageRes.cases[0].clientName, "Final Patch");
  assert.equal(pageRes.cases[0].nextHearingDate, "2026-12-21");
  assert.equal("fee" in pageRes.cases[0], false);
  assert.equal("feesPaid" in pageRes.cases[0], false);
  assert.equal(pageRes.unresolvedConflicts.length, 1);

  // 5. Missing target returns null safely
  const missingRes = reconcileCaseWithOutbox({
    caseId: "missing-id",
    serverCase: null,
    outbox,
    isSenior: true,
  });
  assert.equal(missingRes.caseData, null);
  assert.equal(missingRes.isDeleted, false);

  // 6. Workspace isolation rejects scope mismatch
  assert.throws(
    () =>
      reconcileCaseWithOutbox({
        caseId: "c-1",
        serverCase: serverCase1,
        outbox,
        isSenior: true,
        expectedScopeKey: "uid-1:ws-A",
        activeScopeKey: "uid-1:ws-B",
      }),
    /Workspace changed/
  );
  assert.throws(
    () =>
      applyOutboxOverlayToCasesPage({
        pageCases: pageInput,
        outbox,
        isSenior: true,
        expectedScopeKey: "uid-1:ws-A",
        activeScopeKey: "uid-1:ws-B",
      }),
    /Workspace changed/
  );

  // 7. Input immutability verified
  assert.deepEqual(serverCase1, beforeServer1);
  assert.deepEqual(serverCase2, beforeServer2);
  assert.deepEqual(baseHearings, beforeHearings);
  assert.deepEqual(outbox, beforeOutbox);
  assert.deepEqual(conflicts, beforeConflicts);
});

test("phase3A.3 step 2: CaseDetailPage fallback resolution handles sync, async, missing/deleted, error/retry, races, Junior fees, and offline outbox", () => {
  const makeCase = (id: string, overrides: Partial<Parameters<typeof stripLegacyCaseFees>[0]> = {}) => ({
    id,
    clientName: `Client ${id}`,
    caseNumber: `CN/${id}/2026`,
    court: "District Court",
    status: "Active" as const,
    fee: 15000,
    feesPaid: 4000,
    nextHearingDate: "2026-12-28",
    ownerId: "ws-A",
    members: { "ws-A": "senior" },
    memberIds: ["ws-A"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    ...overrides,
  });

  const c1 = makeCase("c-1");

  // 1. Case found synchronously through getCase (storeCase)
  const syncRes = resolveCaseDetailState({
    caseId: "c-1",
    activeScopeKey: "uid-1:ws-A",
    retryNonce: 0,
    storeCase: c1,
    fallbackState: null,
    isSenior: true,
  });
  assert.equal(syncRes.phase, "ready");
  assert.equal(syncRes.shouldFetchFallback, false);
  assert.equal(syncRes.caseData?.id, "c-1");
  assert.equal(syncRes.caseData?.fee, 15000);

  // 2. Missing from store -> loading & triggers async getCaseById
  const loadingRes = resolveCaseDetailState({
    caseId: "c-1",
    activeScopeKey: "uid-1:ws-A",
    retryNonce: 0,
    storeCase: undefined,
    fallbackState: null,
    isSenior: true,
  });
  assert.equal(loadingRes.phase, "loading");
  assert.equal(loadingRes.shouldFetchFallback, true);

  // 3. Case found asynchronously through getCaseById
  const asyncReady = resolveCaseDetailState({
    caseId: "c-1",
    activeScopeKey: "uid-1:ws-A",
    retryNonce: 0,
    storeCase: undefined,
    fallbackState: { status: "ready", caseId: "c-1", scopeKey: "uid-1:ws-A", retryNonce: 0, caseData: c1 },
    isSenior: true,
  });
  assert.equal(asyncReady.phase, "ready");
  assert.equal(asyncReady.shouldFetchFallback, false);
  assert.equal(asyncReady.caseData?.id, "c-1");

  // 4. Missing case after successful lookup -> not_found
  const missingRes = resolveCaseDetailState({
    caseId: "c-missing",
    activeScopeKey: "uid-1:ws-A",
    retryNonce: 0,
    storeCase: undefined,
    fallbackState: { status: "ready", caseId: "c-missing", scopeKey: "uid-1:ws-A", retryNonce: 0, caseData: null },
    isSenior: true,
  });
  assert.equal(missingRes.phase, "not_found");
  assert.equal(missingRes.shouldFetchFallback, false);

  // 5. Deleted case -> not_found
  const deletedRes = resolveCaseDetailState({
    caseId: "c-del",
    activeScopeKey: "uid-1:ws-A",
    retryNonce: 0,
    storeCase: undefined,
    fallbackState: {
      status: "ready",
      caseId: "c-del",
      scopeKey: "uid-1:ws-A",
      retryNonce: 0,
      caseData: makeCase("c-del", { deletedAt: "2026-12-19T12:00:00.000Z" }),
    },
    isSenior: true,
  });
  assert.equal(deletedRes.phase, "not_found");

  // 6. Read error and retry
  const errRes = resolveCaseDetailState({
    caseId: "c-1",
    activeScopeKey: "uid-1:ws-A",
    retryNonce: 0,
    storeCase: undefined,
    fallbackState: { status: "error", caseId: "c-1", scopeKey: "uid-1:ws-A", retryNonce: 0, errorMessage: "Network offline" },
    isSenior: true,
  });
  assert.equal(errRes.phase, "error");
  assert.equal(errRes.errorMessage, "Network offline");
  assert.equal(errRes.shouldFetchFallback, false);

  const retryRes = resolveCaseDetailState({
    caseId: "c-1",
    activeScopeKey: "uid-1:ws-A",
    retryNonce: 1,
    storeCase: undefined,
    fallbackState: { status: "error", caseId: "c-1", scopeKey: "uid-1:ws-A", retryNonce: 0, errorMessage: "Network offline" },
    isSenior: true,
  });
  assert.equal(retryRes.phase, "loading");
  assert.equal(retryRes.shouldFetchFallback, true);

  // 7. Workspace switched while lookup is pending -> stale workspace fallback ignored
  const wsSwitchRes = resolveCaseDetailState({
    caseId: "c-1",
    activeScopeKey: "uid-1:ws-B",
    retryNonce: 0,
    storeCase: undefined,
    fallbackState: { status: "ready", caseId: "c-1", scopeKey: "uid-1:ws-A", retryNonce: 0, caseData: c1 },
    isSenior: false,
  });
  assert.equal(wsSwitchRes.phase, "loading");
  assert.equal(wsSwitchRes.caseData, null);
  assert.equal(wsSwitchRes.shouldFetchFallback, true);

  // 8. Case ID changed while lookup is pending -> previous caseId fallback ignored
  const idSwitchRes = resolveCaseDetailState({
    caseId: "c-2",
    activeScopeKey: "uid-1:ws-A",
    retryNonce: 0,
    storeCase: undefined,
    fallbackState: { status: "ready", caseId: "c-1", scopeKey: "uid-1:ws-A", retryNonce: 0, caseData: c1 },
    isSenior: true,
  });
  assert.equal(idSwitchRes.phase, "loading");
  assert.equal(idSwitchRes.caseData, null);
  assert.equal(idSwitchRes.shouldFetchFallback, true);

  // 9. Global listener supplies the case while fallback is pending -> prefers storeCase
  const storeUpdated = makeCase("c-1", { clientName: "Live Store Name" });
  const preferStoreRes = resolveCaseDetailState({
    caseId: "c-1",
    activeScopeKey: "uid-1:ws-A",
    retryNonce: 0,
    storeCase: storeUpdated,
    fallbackState: { status: "ready", caseId: "c-1", scopeKey: "uid-1:ws-A", retryNonce: 0, caseData: c1 },
    isSenior: true,
  });
  assert.equal(preferStoreRes.phase, "ready");
  assert.equal(preferStoreRes.caseData?.clientName, "Live Store Name");
  assert.equal(preferStoreRes.shouldFetchFallback, false);

  // 10. Junior financial-field isolation + offline-created case returned through outbox reconciliation
  const offlineOutbox: OutboxMutation[] = [
    {
      mutationId: "m-offline",
      kind: "addCase",
      targetId: "c-offline",
      payload: makeCase("c-offline", { clientName: "Offline Client", fee: 99000, feesPaid: 10000 }),
      hasInitialHearing: false,
      createdAtIso: "2026-12-19T12:00:00.000Z",
    },
  ];
  const reconciledOffline = reconcileCaseWithOutbox({
    caseId: "c-offline",
    serverCase: null,
    outbox: offlineOutbox,
    isSenior: false,
  });
  const juniorOfflineRes = resolveCaseDetailState({
    caseId: "c-offline",
    activeScopeKey: "uid-2:ws-A",
    retryNonce: 0,
    storeCase: undefined,
    fallbackState: {
      status: "ready",
      caseId: "c-offline",
      scopeKey: "uid-2:ws-A",
      retryNonce: 0,
      caseData: reconciledOffline.caseData,
    },
    isSenior: false,
  });
  assert.equal(juniorOfflineRes.phase, "ready");
  assert.equal(juniorOfflineRes.caseData?.clientName, "Offline Client");
  assert.equal("fee" in (juniorOfflineRes.caseData ?? {}), false);
  assert.equal("feesPaid" in (juniorOfflineRes.caseData ?? {}), false);

  // 11. Source verification of src/app/case/page.tsx cancellation, scope check, and Retry UI
  const casePageSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/case/page.tsx"), "utf8");
  assert.match(casePageSrc, /resolveCaseDetailState\(/);
  assert.match(casePageSrc, /getCaseById\(requestCaseId\)/);
  assert.match(casePageSrc, /if \(cancelled\) return;/);
  assert.match(casePageSrc, /if \(res\.scopeKey !== requestScopeKey\) return;/);
  assert.match(casePageSrc, /setRetryNonce\(n => n \+ 1\)/);
});

test("phase3A.3 hardening: readConsistentCaseWithRetry discards mid-read epoch changes, retries safely, and fails closed", async () => {
  const makeCase = (id: string, overrides: Partial<Parameters<typeof stripLegacyCaseFees>[0]> = {}) => ({
    id,
    clientName: `Client ${id}`,
    caseNumber: `CN/${id}/2026`,
    court: "District Court",
    status: "Active" as const,
    fee: 25000,
    feesPaid: 5000,
    nextHearingDate: "2026-12-28",
    ownerId: "ws-A",
    members: { "ws-A": "senior" },
    memberIds: ["ws-A"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    ...overrides,
  });

  // 1. Outbox epoch changes while attempt 1 is pending -> attempt 1 discarded, attempt 2 succeeds with flushed state
  let epoch = 10;
  let readCall = 0;
  const retrySuccess = await readConsistentCaseWithRetry({
    caseId: "c-1",
    expectedScopeKey: "uid-1:ws-A",
    getActiveScopeKey: () => "uid-1:ws-A",
    getEpoch: () => epoch,
    isFlushing: () => false,
    readServerCase: async () => {
      readCall += 1;
      if (readCall === 1) {
        // Attempt 1 sees stale server name, and flush bumps epoch while read is in flight
        epoch += 1;
        return { serverCase: makeCase("c-1", { clientName: "Stale Server" }), fromCache: false };
      }
      // Attempt 2 sees updated server state with stable epoch
      return { serverCase: makeCase("c-1", { clientName: "Flushed Name" }), fromCache: false };
    },
    readOutbox: async () => [],
    assertScopeAndRole: () => ({ isSenior: true }),
  });
  assert.equal(retrySuccess.attempts, 2);
  assert.equal(retrySuccess.caseData?.clientName, "Flushed Name");

  // 2. Repeated epoch changes exhaust bounded retries and fail closed (never returns stale result)
  let alwaysChangingEpoch = 1;
  await assert.rejects(
    () =>
      readConsistentCaseWithRetry({
        caseId: "c-1",
        expectedScopeKey: "uid-1:ws-A",
        getActiveScopeKey: () => "uid-1:ws-A",
        getEpoch: () => alwaysChangingEpoch,
        isFlushing: () => false,
        readServerCase: async () => {
          alwaysChangingEpoch += 1;
          return { serverCase: makeCase("c-1"), fromCache: false };
        },
        readOutbox: async () => [],
        assertScopeAndRole: () => ({ isSenior: true }),
        maxAttempts: 3,
      }),
    new RegExp(CASE_READ_CONSISTENCY_ERROR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  );

  // 3. Workspace switch during retry fails immediately with scope error
  let activeScope = "uid-1:ws-A";
  await assert.rejects(
    () =>
      readConsistentCaseWithRetry({
        caseId: "c-1",
        expectedScopeKey: "uid-1:ws-A",
        getActiveScopeKey: () => activeScope,
        getEpoch: () => 1,
        readServerCase: async () => {
          activeScope = "uid-1:ws-B";
          return { serverCase: makeCase("c-1"), fromCache: false };
        },
        readOutbox: async () => [],
        assertScopeAndRole: () => {
          assertActiveScopeAndRole({
            expectedScopeKey: "uid-1:ws-A",
            activeScopeKey: activeScope,
            expectedRole: "senior",
            activeRole: "junior",
          });
          return { isSenior: false };
        },
      }),
    /Workspace changed/
  );

  // 4. Junior financial-field isolation + offline-created case retrieval
  const offlineAdd: OutboxMutation[] = [
    {
      mutationId: "m-add",
      kind: "addCase",
      targetId: "c-off",
      payload: makeCase("c-off", { clientName: "Offline Case", fee: 50000, feesPaid: 10000 }),
      hasInitialHearing: false,
      createdAtIso: "2026-12-19T12:00:00.000Z",
    },
  ];
  const juniorOffline = await readConsistentCaseWithRetry({
    caseId: "c-off",
    expectedScopeKey: "uid-2:ws-A",
    getActiveScopeKey: () => "uid-2:ws-A",
    getEpoch: () => 5,
    readServerCase: async () => ({ serverCase: null, fromCache: true }),
    readOutbox: async () => offlineAdd,
    assertScopeAndRole: () => ({ isSenior: false }),
  });
  assert.equal(juniorOffline.attempts, 1);
  assert.equal(juniorOffline.fromCache, true);
  assert.equal(juniorOffline.caseData?.clientName, "Offline Case");
  assert.equal("fee" in (juniorOffline.caseData ?? {}), false);
  assert.equal("feesPaid" in (juniorOffline.caseData ?? {}), false);
});

test("auth recovery & listener safety: one-shot token refresh, no infinite loops, and listener error callbacks", async () => {
  // 1. Permission-denied classification never masks auth rejections as offline errors
  assert.equal(isFirestorePermissionDeniedError({ code: "permission-denied" }), true);
  assert.equal(isFirestorePermissionDeniedError({ code: "firestore/permission-denied" }), true);
  assert.equal(
    isFirestorePermissionDeniedError(new Error("Missing or insufficient permissions.")),
    true
  );
  assert.equal(isFirestorePermissionDeniedError({ code: "unavailable" }), false);

  const permClass = classifyFirestoreListenerError({ code: "permission-denied" });
  assert.equal(permClass.isPermissionDenied, true);
  assert.equal(permClass.message, PERMISSION_DENIED_SESSION_MESSAGE);

  const netClass = classifyFirestoreListenerError({ code: "unavailable" });
  assert.equal(netClass.isPermissionDenied, false);
  assert.equal(netClass.message, LISTENER_SYNC_ERROR_MESSAGE);

  // 2. One-shot token refresh guard executes getIdToken(true) at most once per auth cycle
  const guard = createOneShotAuthRefreshGuard();
  let refreshCalls = 0;
  const first = await guard.tryRefreshOnce(async () => {
    refreshCalls += 1;
  });
  assert.deepEqual(first, { attemptedNow: true, refreshed: true });
  assert.equal(refreshCalls, 1);
  assert.equal(guard.hasAttempted(), true);

  // Subsequent permission-denied after refresh does NOT trigger another refresh (no infinite loop)
  const second = await guard.tryRefreshOnce(async () => {
    refreshCalls += 1;
  });
  assert.deepEqual(second, { attemptedNow: false, refreshed: false });
  assert.equal(refreshCalls, 1);

  // Resetting on user change allows a fresh one-shot refresh for the new session
  guard.reset();
  assert.equal(guard.hasAttempted(), false);
  const failedRefresh = await guard.tryRefreshOnce(async () => {
    refreshCalls += 1;
    throw new Error("auth/network-request-failed");
  });
  assert.deepEqual(failedRefresh, { attemptedNow: true, refreshed: false });
  assert.equal(refreshCalls, 2);

  // 3. Verify AuthProvider & DataProvider wire onError callbacks and never retry writes on permission-denied
  const authSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/auth.tsx"), "utf8");
  assert.match(authSrc, /runReadPermissionDeniedRecovery/);
  assert.match(authSrc, /createOneShotAuthRefreshGuard/);
  assert.match(authSrc, /u\.getIdToken\(true\)/);

  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.match(storeSrc, /subscribeToUserWorkspaceLink\([\s\S]*?\(err\) => \{\s*handleReadPermissionDenied\(err, \{ source: 'Workspace', current: \(\) => !disposed \}\);/);
  assert.match(storeSrc, /subscribeToIncomingInvitations\([\s\S]*?\(err\) => \{\s*handleReadPermissionDenied\(err, \{ source: 'Invitations', current: \(\) => !disposed \}\);/);
  assert.match(storeSrc, /onSnapshot\(actQ,[\s\S]*?\(err\) => \{\s*if \(!isScopeCallbackValid/);
  assert.match(storeSrc, /handleReadPermissionDenied\(err,\s*\{/);
});

test("write notifications: accurate server-confirmed vs offline pending-sync toasts and delete existence guard", () => {
  // 1. Server-confirmed fee save
  assert.deepEqual(
    getWriteSuccessToastContent("fees", { queuedOffline: false }, "Rao"),
    {
      type: "success",
      title: "Fees saved",
      description: "Rao's fees were updated.",
    }
  );

  // 2. Offline queued fee save warns pending sync instead of claiming server confirmation
  assert.deepEqual(
    getWriteSuccessToastContent("fees", { queuedOffline: true }, "Rao"),
    {
      type: "warning",
      title: "Fees saved locally (pending sync)",
      description: "Rao's fee changes are queued locally and will sync when online.",
    }
  );

  // 3. Server-confirmed vs offline queued case deletion
  assert.deepEqual(
    getWriteSuccessToastContent("case_delete", { queuedOffline: false }),
    {
      type: "success",
      title: "Case Deleted",
    }
  );
  assert.deepEqual(
    getWriteSuccessToastContent("case_delete", { queuedOffline: true }),
    {
      type: "warning",
      title: "Case removed locally (pending sync)",
      description: "Case deletion is queued locally and will sync when online.",
    }
  );

  // 4. Verify store deleteCase throws if server doc does not exist, and pages use getWriteSuccessToastContent
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.match(storeSrc, /if \(!snap\.exists\(\)\)\s*\{\s*throw new Error\('This case could not be found on the server\.'\);\s*\}/);

  const feesSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/fees/page.tsx"), "utf8");
  assert.match(feesSrc, /getWriteSuccessToastContent\('fees',\s*outcome/);

  const caseSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/case/page.tsx"), "utf8");
  assert.match(caseSrc, /getWriteSuccessToastContent\('case_delete',\s*outcome\)/);
});

test("follow-up remediation: concurrent recovery, stale user switch, retry-after-refresh failure, fee error classification, and ambiguous ack conflict safety", async () => {
  // 1. Concurrent tryRefreshOnce calls share a single in-flight refresh
  const sharedGuard = createOneShotAuthRefreshGuard();
  let sharedRefreshCount = 0;
  let releaseRefresh!: () => void;
  const refreshGate = new Promise<void>((resolve) => {
    releaseRefresh = resolve;
  });

  const p1 = sharedGuard.tryRefreshOnce(async () => {
    sharedRefreshCount += 1;
    await refreshGate;
  });
  const p2 = sharedGuard.tryRefreshOnce(async () => {
    sharedRefreshCount += 1;
    await refreshGate;
  });
  const p3 = sharedGuard.tryRefreshOnce(async () => {
    sharedRefreshCount += 1;
    await refreshGate;
  });

  releaseRefresh();
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(sharedRefreshCount, 1);
  assert.deepEqual(r1, { attemptedNow: true, refreshed: true });
  assert.deepEqual(r2, { attemptedNow: false, refreshed: true });
  assert.deepEqual(r3, { attemptedNow: false, refreshed: true });

  // 2. Concurrent listener recovery: primary triggers authRecovery once, concurrent finance triggers financeRetry, ZERO false session errors
  const concurrentGuard = createOneShotAuthRefreshGuard();
  let concRefreshCount = 0;
  let authRecoveryCount = 0;
  let financeRetryCount = 0;
  const sessionErrors: string[] = [];
  let releaseConc!: () => void;
  const concGate = new Promise<void>((resolve) => {
    releaseConc = resolve;
  });

  const casesRec = runReadPermissionDeniedRecovery({
    error: { code: "permission-denied" },
    guard: concurrentGuard,
    initiatingUid: "uid-A",
    getCurrentUid: () => "uid-A",
    refreshToken: async () => {
      concRefreshCount += 1;
      await concGate;
    },
    onAuthRecovery: () => {
      authRecoveryCount += 1;
    },
    onFinanceRetry: () => {
      financeRetryCount += 1;
    },
    onSessionError: (msg) => {
      sessionErrors.push(msg);
    },
  });
  const financesRec = runReadPermissionDeniedRecovery({
    error: { code: "firestore/permission-denied" },
    guard: concurrentGuard,
    initiatingUid: "uid-A",
    getCurrentUid: () => "uid-A",
    isFinance: true,
    refreshToken: async () => {
      concRefreshCount += 1;
      await concGate;
    },
    onAuthRecovery: () => {
      authRecoveryCount += 1;
    },
    onFinanceRetry: () => {
      financeRetryCount += 1;
    },
    onSessionError: (msg) => {
      sessionErrors.push(msg);
    },
  });

  releaseConc();
  const [casesOutcome, financesOutcome] = await Promise.all([casesRec, financesRec]);
  assert.equal(concRefreshCount, 1);
  assert.equal(casesOutcome, "refreshed_primary");
  assert.equal(financesOutcome, "refreshed_concurrent");
  assert.equal(authRecoveryCount, 1);
  assert.equal(financeRetryCount, 1);
  assert.equal(sessionErrors.length, 0);

  // 3. Refresh succeeds, then re-subscribed listener fails again with permission-denied -> NO infinite loop, surfaces session error
  const secondCycleOutcome = await runReadPermissionDeniedRecovery({
    error: { code: "permission-denied" },
    guard: concurrentGuard,
    initiatingUid: "uid-A",
    getCurrentUid: () => "uid-A",
    isFinance: true,
    refreshToken: async () => {
      concRefreshCount += 1;
    },
    onAuthRecovery: () => {
      authRecoveryCount += 1;
    },
    onFinanceRetry: () => {
      financeRetryCount += 1;
    },
    onSessionError: (msg) => {
      sessionErrors.push(msg);
    },
  });
  assert.equal(concRefreshCount, 1);
  assert.equal(secondCycleOutcome, "session_error");
  assert.equal(authRecoveryCount, 1);
  assert.equal(financeRetryCount, 1);
  assert.deepEqual(sessionErrors, [PERMISSION_DENIED_SESSION_MESSAGE]);

  // 4. User switch / sign-out while refresh is pending: stale callback never mutates new user's session
  const switchGuard = createOneShotAuthRefreshGuard();
  let currentUid: string | null = "uid-A";
  let releaseSwitch!: () => void;
  const switchGate = new Promise<void>((resolve) => {
    releaseSwitch = resolve;
  });
  let newSessionSideEffects = 0;

  const stalePromise = runReadPermissionDeniedRecovery({
    error: { code: "permission-denied" },
    guard: switchGuard,
    initiatingUid: "uid-A",
    getCurrentUid: () => currentUid,
    isFinance: true,
    refreshToken: async () => {
      await switchGate;
      throw new Error("stale token refresh failed");
    },
    onAuthRecovery: () => {
      newSessionSideEffects += 1;
    },
    onFinanceRetry: () => {
      newSessionSideEffects += 1;
    },
    onSessionError: () => {
      newSessionSideEffects += 1;
    },
  });

  // Switch to uid-B (and reset guard as store.tsx does on userUid change) before uid-A refresh settles
  currentUid = "uid-B";
  switchGuard.reset();
  releaseSwitch();
  assert.equal(await stalePromise, "stale_user");
  assert.equal(newSessionSideEffects, 0);

  // Also verify sign-out (currentUid -> null) discards stale callback
  const signOutGuard = createOneShotAuthRefreshGuard();
  currentUid = "uid-B";
  let releaseSignOut!: () => void;
  const signOutGate = new Promise<void>((resolve) => {
    releaseSignOut = resolve;
  });
  const signOutPromise = runReadPermissionDeniedRecovery({
    error: { code: "permission-denied" },
    guard: signOutGuard,
    initiatingUid: "uid-B",
    getCurrentUid: () => currentUid,
    refreshToken: async () => {
      await signOutGate;
    },
    onAuthRecovery: () => {
      newSessionSideEffects += 1;
    },
    onSessionError: () => {
      newSessionSideEffects += 1;
    },
  });
  currentUid = null;
  signOutGuard.reset();
  releaseSignOut();
  assert.equal(await signOutPromise, "stale_user");
  assert.equal(newSessionSideEffects, 0);

  // 5. Membership listener wires handleReadPermissionDenied and authRecoveryNonce
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/store.tsx"), "utf8");
  assert.match(
    storeSrc,
    /subscribeToOwnMembership\([\s\S]*?handleReadPermissionDenied\(err,\s*\{[\s\S]*?onNonPermissionError:\s*\(\)\s*=>\s*\{\s*setActiveMembership\(null\);\s*\},?\s*\}\);[\s\S]*?\[userUid,\s*workspaceLinkRole,\s*workspaceLinkId,\s*authRecoveryNonce,\s*handleReadPermissionDenied,\s*confirmRead\]/
  );

  // 6. Fee error classification handles both permission-denied and firestore/permission-denied
  const expectedPermMsg =
    "Your account cannot update this case. Check the deployed Firestore rules and try again.";
  assert.equal(getFeeSaveErrorMessage({ code: "permission-denied" }), expectedPermMsg);
  assert.equal(getFeeSaveErrorMessage({ code: "firestore/permission-denied" }), expectedPermMsg);
  assert.equal(
    getFeeSaveErrorMessage(new Error("Missing or insufficient permissions.")),
    expectedPermMsg
  );
  assert.equal(getFeeSaveErrorMessage(new Error("Custom save failure")), "Custom save failure");
  assert.equal(
    getFeeSaveErrorMessage({ code: "unavailable" }),
    "The save failed (unavailable). Check your connection and try again."
  );

  // 7. Mobile & desktop fee-save handlers preserve draft/editor state on error and only clear on success
  const feesSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/fees/page.tsx"), "utf8");
  assert.match(
    feesSrc,
    /const outcome = await updateCase\(caseData\.id,\s*\{\s*fee,\s*feesPaid\s*\}\);\s*clearFeeDraft\(caseData\.id\);\s*setEditing\(false\);\s*toast\.add\(getWriteSuccessToastContent\('fees',\s*outcome,\s*caseData\.clientName\)\);\s*\}\s*catch\s*\(error:\s*unknown\)\s*\{\s*toast\.add\(\{\s*type:\s*'error',\s*title:\s*'Could not save fees',\s*description:\s*getFeeSaveError\(error\)\s*\}\);/
  );
  assert.match(
    feesSrc,
    /const outcome = await updateCase\(c\.id,\s*\{\s*fee,\s*feesPaid\s*\}\);\s*clearFeeDraft\(c\.id\);\s*setEditingId\(null\);\s*setAgreedDraft\(''\);\s*setPaidDraft\(''\);\s*toast\.add\(getWriteSuccessToastContent\('fees',\s*outcome,\s*c\.clientName\)\);\s*\}\s*catch\s*\(error:\s*unknown\)\s*\{\s*toast\.add\(\{\s*type:\s*'error',\s*title:\s*'Could not save fees',\s*description:\s*getFeeSaveError\(error\)\s*\}\);/
  );

  // 8. Ambiguous write acknowledgement queued to outbox detects conflict safely on replay when server already advanced
  const serverAfterLostAck = {
    id: "c-ambig",
    clientName: "Ambiguous Client",
    caseNumber: "90/2026",
    court: "High Court",
    status: "Active" as const,
    ownerId: "ws-1",
    members: {},
    memberIds: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T10:00:00.000Z",
    deletedAt: null,
    notes: "Original",
  };
  // Queued updateCase with older baseUpdatedAtIso flags conflict instead of blind overwrite
  assert.equal(
    hasConflictingChanges(
      serverAfterLostAck,
      { notes: "Edited offline after lost ack" },
      "2026-01-01T09:00:00.000Z"
    ),
    true
  );
  // Finance conflict detection when server finance updatedAt advanced after lost ack
  assert.equal(
    hasConflictingFinanceChanges(
      { caseId: "c-ambig", fee: 10000, feesPaid: 5000, updatedAt: "2026-01-02T10:00:00.000Z" },
      { feesPaid: 6000 },
      "2026-01-01T09:00:00.000Z"
    ),
    true
  );
});

test("demo ui polish: Fees Add/Edit dirty-draft detection ignores stale/matching drafts and preserves real unsaved edits", () => {
  const activeCase1 = { id: "c1", fee: 10000, feesPaid: 1000, deletedAt: null };
  const activeCase2 = { id: "c2", fee: undefined, feesPaid: undefined, deletedAt: null };
  const deletedCase = { id: "c-del", fee: 5000, feesPaid: 0, deletedAt: "2026-12-20T00:00:00.000Z" };
  const casesList = [activeCase1, activeCase2, deletedCase];

  // 1. Clicking Add with no unsaved edits does not warn
  assert.equal(
    shouldWarnOnFeeRowOpen({
      isDesktopDirty: false,
      mobileDirtyIds: {},
      workspaceDrafts: [],
      cases: casesList,
      targetCaseId: "c2",
    }),
    false
  );
  assert.equal(hasActiveDirtyWorkspaceDrafts([], casesList), false);

  // 2. Stale workspace drafts (nonexistent or soft-deleted case IDs) do not warn
  const staleDrafts = [
    { caseId: "c-nonexistent", agreedDraft: "9000", paidDraft: "0" },
    { caseId: "c-del", agreedDraft: "7000", paidDraft: "500" },
  ];
  assert.equal(hasActiveDirtyWorkspaceDrafts(staleDrafts, casesList), false);
  assert.equal(
    shouldWarnOnFeeRowOpen({
      isDesktopDirty: false,
      mobileDirtyIds: {},
      workspaceDrafts: staleDrafts,
      cases: casesList,
      targetCaseId: "c2",
    }),
    false
  );

  // 3. Drafts whose values already match saved case values do not warn
  const matchingDrafts = [
    { caseId: "c1", agreedDraft: "10000", paidDraft: "1000" },
    { caseId: "c2", agreedDraft: "", paidDraft: "" },
  ];
  assert.equal(hasActiveDirtyWorkspaceDrafts(matchingDrafts, casesList), false);
  assert.equal(
    shouldWarnOnFeeRowOpen({
      isDesktopDirty: false,
      mobileDirtyIds: {},
      workspaceDrafts: matchingDrafts,
      cases: casesList,
      targetCaseId: "c2",
    }),
    false
  );

  // 4. Genuine unsaved edits on another desktop row, mobile card, or other active workspace draft DO warn
  assert.equal(
    shouldWarnOnFeeRowOpen({
      isDesktopDirty: true,
      mobileDirtyIds: {},
      workspaceDrafts: [],
      cases: casesList,
      targetCaseId: "c2",
    }),
    true
  );
  assert.equal(
    shouldWarnOnFeeRowOpen({
      isDesktopDirty: false,
      mobileDirtyIds: { c1: true },
      workspaceDrafts: [],
      cases: casesList,
      targetCaseId: "c2",
    }),
    true
  );
  const dirtyOtherDraft = [{ caseId: "c1", agreedDraft: "12000", paidDraft: "1000" }];
  assert.equal(hasActiveDirtyWorkspaceDrafts(dirtyOtherDraft, casesList), true);
  assert.deepEqual(getActiveDirtyWorkspaceDrafts(dirtyOtherDraft, casesList), dirtyOtherDraft);
  assert.equal(
    shouldWarnOnFeeRowOpen({
      isDesktopDirty: false,
      mobileDirtyIds: {},
      workspaceDrafts: dirtyOtherDraft,
      cases: casesList,
      targetCaseId: "c2",
    }),
    true
  );

  // Reopening the same case that owns the retained draft does not warn to discard its own draft
  assert.equal(
    shouldWarnOnFeeRowOpen({
      isDesktopDirty: false,
      mobileDirtyIds: {},
      workspaceDrafts: dirtyOtherDraft,
      cases: casesList,
      targetCaseId: "c1",
    }),
    false
  );

  // 5. Verify FeesPage wires hasActiveDirtyWorkspaceDrafts, guardRowOpen, and preserves drafts on error
  const feesSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/fees/page.tsx"), "utf8");
  assert.match(feesSrc, /hasActiveDirtyWorkspaceDrafts\(workspaceDrafts,\s*cases\)/);
  assert.match(feesSrc, /guardRowOpen\(c\)/);
  assert.match(feesSrc, /const effectiveAgreed = editing \|\| activeDraft \? agreed : \(caseData\.fee\?\.toString\(\) \?\? ''\);/);
});

test("smart court notifications: scheduling windows, exact docket count parity, privacy, dedup, retention, and wiring", async () => {
  // Mock localStorage in Node test environment for fallback persistence tests
  const memStorage = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage: Storage }).localStorage = {
    get length() {
      return memStorage.size;
    },
    clear() {
      memStorage.clear();
    },
    getItem(k: string) {
      return memStorage.get(k) ?? null;
    },
    key(i: number) {
      return [...memStorage.keys()][i] ?? null;
    },
    removeItem(k: string) {
      memStorage.delete(k);
    },
    setItem(k: string, v: string) {
      memStorage.set(k, v);
    },
  };

  try {
    const wsId = "senior_ws_1";
    const seniorUid = "senior_ws_1";
    const juniorUid = "junior_uid_1";
    const tz = "Asia/Kolkata";
    const todayKey = "2026-12-21";
    const tomorrowKey = "2026-12-22";

    // 1. Timezone & date key helpers (never drift on UTC boundaries)
    const fallbackTz = resolveLocalTimeZone("Invalid/Zone");
    assert.ok(typeof fallbackTz === "string" && fallbackTz.length > 0);
    assert.equal(resolveLocalTimeZone("Asia/Kolkata"), "Asia/Kolkata");
    assert.equal(addDaysToDateKey("2026-12-31", 1), "2027-01-01");
    // 2026-12-21 00:30 IST = 2026-12-20 19:00 UTC
    const earlyMorningIst = new Date("2026-12-20T19:00:00.000Z");
    const earlyParts = getLocalDateTimeParts(earlyMorningIst, tz);
    assert.equal(earlyParts.localDate, "2026-12-21");
    assert.equal(earlyParts.hour, 0);
    assert.equal(earlyParts.minute, 30);

    // 2. Formatting & Privacy (0, 1, plural; zero PII)
    assert.deepEqual(formatSmartNotificationContent("today_cases", 0), {
      title: "Good morning!",
      heading: "No cases today",
      message: "Your court schedule is ready.",
      destination: "/today",
      browserBody: "No cases today. Your court schedule is ready.",
    });
    assert.deepEqual(formatSmartNotificationContent("today_cases", 1), {
      title: "Good morning!",
      heading: "1 case today",
      message: "Your court schedule is ready.",
      destination: "/today",
      browserBody: "1 case today. Your court schedule is ready.",
    });
    assert.deepEqual(formatSmartNotificationContent("tomorrow_cases", 3), {
      title: "Tomorrow's cases",
      heading: "3 cases tomorrow",
      message: "Review your upcoming hearings.",
      destination: "/tomorrow",
      browserBody: "3 cases tomorrow. Review your upcoming hearings.",
    });

    // 3. Exact parity with /today & /tomorrow docket rules
    const baseCaseFields = {
      court: "High Court",
      ownerId: wsId,
      members: { [wsId]: "senior" as const },
      memberIds: [wsId],
      deletedAt: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const baseHearingFields = {
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const cases: Case[] = [
      // Active legacy case for today (counted once)
      {
        ...baseCaseFields,
        id: "c_legacy_today",
        clientName: "PII Secret Client A",
        caseNumber: "WP/101/2026",
        status: "Active",
        nextHearingDate: todayKey,
      },
      // Active case with 2 incomplete canonical hearings today (counted ONCE, not twice)
      {
        ...baseCaseFields,
        id: "c_multi_today",
        clientName: "PII Secret Client B",
        caseNumber: "CRL/202/2026",
        status: "Active",
        nextHearingDate: tomorrowKey,
      },
      // Closed case with today's date (excluded)
      {
        ...baseCaseFields,
        id: "c_closed",
        clientName: "Closed Client",
        caseNumber: "CS/303/2026",
        status: "Closed",
        nextHearingDate: todayKey,
      },
      // Soft-deleted case with tomorrow's date (excluded)
      {
        ...baseCaseFields,
        id: "c_deleted",
        clientName: "Deleted Client",
        caseNumber: "CS/404/2026",
        status: "Active",
        nextHearingDate: tomorrowKey,
        deletedAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
      },
      // Active case with completed hearing today (excluded from today) and incomplete tomorrow
      {
        ...baseCaseFields,
        id: "c_tomorrow_only",
        clientName: "Tomorrow Client",
        caseNumber: "FA/505/2026",
        status: "Active",
        nextHearingDate: tomorrowKey,
      },
    ];
    const hearings: Hearing[] = [
      { ...baseHearingFields, id: "h1", caseId: "c_multi_today", date: todayKey, completed: false },
      { ...baseHearingFields, id: "h2", caseId: "c_multi_today", date: todayKey, completed: false },
      { ...baseHearingFields, id: "h3", caseId: "c_tomorrow_only", date: todayKey, completed: true },
      { ...baseHearingFields, id: "h4", caseId: "c_tomorrow_only", date: tomorrowKey, completed: false },
    ];

    // Verify countScheduledCasesForDateKey matches buildDocketSummary
    const refDate = new Date("2026-12-21T03:30:00.000Z"); // 09:00 IST on 2026-12-21
    assert.equal(countScheduledCasesForDateKey(cases, hearings, todayKey), 2);
    assert.equal(countScheduledCasesForDateKey(cases, hearings, tomorrowKey), 2);
    // buildDocketSummary uses local system clock, so verify parity with countScheduledCasesForDateKey using local today/tomorrow
    const localTodayParts = getLocalDateTimeParts(new Date());
    const localToday = localTodayParts.localDate;
    const localTomorrow = addDaysToDateKey(localToday, 1);
    const parityCases: Case[] = [
      { ...cases[0], nextHearingDate: localToday },
      { ...cases[1], nextHearingDate: localTomorrow },
      { ...cases[2], nextHearingDate: localToday },
    ];
    const parityHearings: Hearing[] = [
      { ...baseHearingFields, id: "ph1", caseId: "c_multi_today", date: localToday, completed: false },
      { ...baseHearingFields, id: "ph2", caseId: "c_multi_today", date: localToday, completed: false },
    ];
    const paritySummary = buildDocketSummary(parityCases, parityHearings);
    assert.equal(
      countScheduledCasesForDateKey(parityCases, parityHearings, localToday),
      paritySummary.today.length
    );
    assert.equal(
      countScheduledCasesForDateKey(parityCases, parityHearings, localTomorrow),
      paritySummary.tomorrow.length
    );

    // 4. Readiness guard prevents false zeros while loading / failed / unconfirmed
    assert.equal(
      isSmartScheduleDataReady({
        loaded: false,
        userId: seniorUid,
        workspaceId: wsId,
        isOnline: true,
        syncStatus: "online",
        casesServerConfirmed: true,
        hearingsServerConfirmed: true,
        casesCount: 0,
        hearingsCount: 0,
      }),
      false
    );
    assert.equal(
      isSmartScheduleDataReady({
        loaded: true,
        userId: seniorUid,
        workspaceId: wsId,
        isOnline: true,
        syncStatus: "online",
        casesServerConfirmed: false,
        hearingsServerConfirmed: false,
        casesCount: 0,
        hearingsCount: 0,
      }),
      false
    );
    assert.equal(
      isSmartScheduleDataReady({
        loaded: true,
        userId: seniorUid,
        workspaceId: wsId,
        isOnline: false,
        syncStatus: "offline",
        casesServerConfirmed: false,
        hearingsServerConfirmed: false,
        casesCount: 0,
        hearingsCount: 0,
      }),
      false
    );
    assert.equal(
      isSmartScheduleDataReady({
        loaded: true,
        userId: seniorUid,
        workspaceId: wsId,
        isOnline: false,
        syncStatus: "offline",
        casesServerConfirmed: false,
        hearingsServerConfirmed: false,
        casesCount: 2,
        hearingsCount: 1,
      }),
      true
    );

    // 5. Window checks: 04:59 (no), 09:00 (today_cases), 12:00 (no), 18:59 (no), 19:00 (tomorrow_cases), 21:30 (catch-up)
    const beforeMorning = new Date("2026-12-20T23:29:00.000Z"); // 04:59 IST
    assert.equal(
      evaluateDueSmartNotifications({
        workspaceId: wsId,
        userId: seniorUid,
        cases,
        hearings,
        preferences: DEFAULT_SMART_NOTIFICATION_PREFERENCES,
        existingNotifications: [],
        now: beforeMorning,
        timeZone: tz,
        scheduleReady: true,
      }).length,
      0
    );

    const morningDue = evaluateDueSmartNotifications({
      workspaceId: wsId,
      userId: seniorUid,
      cases,
      hearings,
      preferences: DEFAULT_SMART_NOTIFICATION_PREFERENCES,
      existingNotifications: [],
      now: refDate, // 09:00 IST
      timeZone: tz,
      scheduleReady: true,
    });
    assert.equal(morningDue.length, 1);
    assert.equal(morningDue[0].type, "today_cases");
    assert.equal(morningDue[0].title, "Good morning!");
    assert.equal(morningDue[0].heading, "2 cases today");
    assert.equal(morningDue[0].destination, "/today");
    assert.equal(
      morningDue[0].id,
      buildSmartNotificationId(wsId, seniorUid, "today_cases", todayKey)
    );
    // Ensure no client PII leaked into notification fields
    assert.equal(JSON.stringify(morningDue[0]).includes("PII Secret"), false);

    // 12:00 IST -> outside morning window, before 7 PM
    const noonIst = new Date("2026-12-21T06:30:00.000Z");
    assert.equal(
      evaluateDueSmartNotifications({
        workspaceId: wsId,
        userId: seniorUid,
        cases,
        hearings,
        preferences: DEFAULT_SMART_NOTIFICATION_PREFERENCES,
        existingNotifications: [],
        now: noonIst,
        timeZone: tz,
        scheduleReady: true,
      }).length,
      0
    );

    // 18:59 IST -> not yet 7:00 PM
    const beforeSevenPm = new Date("2026-12-21T13:29:00.000Z");
    assert.equal(
      evaluateDueSmartNotifications({
        workspaceId: wsId,
        userId: seniorUid,
        cases,
        hearings,
        preferences: DEFAULT_SMART_NOTIFICATION_PREFERENCES,
        existingNotifications: [],
        now: beforeSevenPm,
        timeZone: tz,
        scheduleReady: true,
      }).length,
      0
    );

    // 19:00 IST -> tomorrow_cases fires
    const atSevenPm = new Date("2026-12-21T13:30:00.000Z");
    const eveningDue = evaluateDueSmartNotifications({
      workspaceId: wsId,
      userId: seniorUid,
      cases,
      hearings,
      preferences: DEFAULT_SMART_NOTIFICATION_PREFERENCES,
      existingNotifications: morningDue,
      now: atSevenPm,
      timeZone: tz,
      scheduleReady: true,
    });
    assert.equal(eveningDue.length, 1);
    assert.equal(eveningDue[0].type, "tomorrow_cases");
    assert.equal(eveningDue[0].title, "Tomorrow's cases");
    assert.equal(eveningDue[0].heading, "2 cases tomorrow");
    assert.equal(eveningDue[0].destination, "/tomorrow");

    // 21:30 IST catch-up when not yet generated
    const nineThirtyPm = new Date("2026-12-21T16:00:00.000Z");
    assert.equal(
      evaluateDueSmartNotifications({
        workspaceId: wsId,
        userId: seniorUid,
        cases,
        hearings,
        preferences: DEFAULT_SMART_NOTIFICATION_PREFERENCES,
        existingNotifications: morningDue,
        now: nineThirtyPm,
        timeZone: tz,
        scheduleReady: true,
      }).length,
      1
    );

    // msUntilLocalTime computes exact delay to 19:00 IST from 18:59 IST (~60s)
    const delayMs = msUntilLocalTime(beforeSevenPm, 19, 0, tz);
    assert.ok(delayMs >= 59_000 && delayMs <= 61_000);

    // 6. Atomic persistence dedup, read/dismiss/markAllRead, retention cap, and scope isolation
    const seniorScope = buildSmartNotificationScopeKey(wsId, seniorUid);
    const juniorScope = buildSmartNotificationScopeKey(wsId, juniorUid);

    const firstWrite = await createSmartNotificationsAtomically(seniorScope, [
      ...morningDue,
      ...eveningDue,
    ]);
    assert.equal(firstWrite.created.length, 2);

    // Duplicate creation attempt (e.g., reload or second tab) produces zero duplicates
    const dupWrite = await createSmartNotificationsAtomically(seniorScope, [
      ...morningDue,
      ...eveningDue,
    ]);
    assert.equal(dupWrite.created.length, 0);
    assert.equal((await loadSmartNotifications(seniorScope)).length, 2);

    // Junior scope is completely isolated from Senior scope
    assert.equal((await loadSmartNotifications(juniorScope)).length, 0);

    // Read, dismiss, and markAllRead
    const afterRead = await markSmartNotificationRead(seniorScope, morningDue[0].id);
    assert.ok(afterRead.find((n) => n.id === morningDue[0].id)?.readAtIso);
    const afterDismiss = await dismissSmartNotification(seniorScope, morningDue[0].id);
    assert.ok(afterDismiss.find((n) => n.id === morningDue[0].id)?.dismissedAtIso);
    const afterAllRead = await markAllSmartNotificationsRead(seniorScope);
    assert.equal(afterAllRead.filter((n) => !n.readAtIso).length, 0);

    // Retention cap: inserting > 50 items retains at most MAX_STORED_NOTIFICATIONS (50)
    const bulkScope = buildSmartNotificationScopeKey(wsId, "retention_user");
    const bulkItems = Array.from({ length: 60 }, (_, idx) => ({
      ...morningDue[0],
      id: `${bulkScope}:today_cases:2026-01-${String(idx + 1).padStart(2, "0")}`,
      scopeKey: bulkScope,
      userId: "retention_user",
      createdAtIso: new Date(Date.UTC(2026, 0, idx + 1)).toISOString(),
    }));
    const bulkResult = await createSmartNotificationsAtomically(bulkScope, bulkItems);
    assert.equal(bulkResult.all.length, MAX_STORED_NOTIFICATIONS);

    // 7. Preference toggles suppress disabled types & persist per scope
    await saveSmartNotificationPreferences(seniorScope, {
      todayCasesEnabled: false,
      tomorrowCasesEnabled: true,
    });
    const loadedPrefs = await loadSmartNotificationPreferences(seniorScope);
    assert.equal(loadedPrefs.todayCasesEnabled, false);
    assert.equal(loadedPrefs.tomorrowCasesEnabled, true);
    assert.equal(
      evaluateDueSmartNotifications({
        workspaceId: wsId,
        userId: seniorUid,
        cases,
        hearings,
        preferences: loadedPrefs,
        existingNotifications: [],
        now: refDate,
        timeZone: tz,
        scheduleReady: true,
      }).length,
      0
    );

    // 8. Structural wiring checks
    const layoutSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/layout.tsx"), "utf8");
    assert.match(layoutSrc, /SmartNotificationProvider/);
    const navSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/bottom-nav.tsx"), "utf8");
    assert.match(navSrc, /NotificationBell/);
    const settingsSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/notification-settings-card.tsx"),
      "utf8"
    );
    assert.match(settingsSrc, /Enable browser notifications/);
    assert.match(settingsSrc, /Today&apos;s cases summary/);
    assert.match(settingsSrc, /Tomorrow&apos;s cases at 7:00 PM/);
    const swSrc = fs.readFileSync(path.resolve(process.cwd(), "src/sw.ts"), "utf8");
    assert.match(swSrc, /notificationclick/);
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage: Storage }).localStorage = prevStorage;
    }
  }
});

test("diary confirmation requires both listeners in either order and expires before a delayed save", () => {
  const server = { fromCache: false, hasPendingWrites: false };
  for (const first of ["cases", "hearings"] as const) {
    const last = first === "cases" ? "hearings" : "cases";
    const tracker = createDiaryTracker();
    tracker.update(first, server);
    assert.equal(tracker.complete(), false);
    assert.equal(tracker.update(last, { ...server, fromCache: true }).apply, false);
    assert.equal(tracker.received[last], false);
    assert.equal(tracker.complete(), false);
    assert.equal(tracker.update(last, server).apply, true);
    assert.equal(tracker.complete(), true);
    assert.equal(tracker.received[last], true, "late hydration cannot replace a confirmed empty result");
    tracker.update(first, { ...server, hasPendingWrites: true });
    assert.equal(tracker.complete(), false);
    tracker.update(first, server);
    assert.equal(tracker.complete(), true);
    tracker.fail(last);
    assert.equal(tracker.complete(), false);
    tracker.update(last, server);
    assert.equal(tracker.complete(), true);
    assert.equal(tracker.update(first, { ...server, fromCache: true }).apply, false);
    assert.equal(tracker.complete(), false);
    assert.equal(createDiaryTracker().complete(), false, "new workspace starts unconfirmed");
  }
});

test("unconfirmed diaries cannot claim a clear day, including in reminders", () => {
  for (const status of ["failed", "offline", "pending", "syncing"] as const) {
    assert.equal(diaryReady(true, status, true, true, false, 0), false);
  }
  assert.equal(diaryReady(false, "synced", true, true, false, 0), false);
  assert.equal(diaryReady(true, "online", true, false, false, 0), false);
  assert.equal(diaryReady(true, "online", false, true, false, 0), false);
  assert.equal(diaryReady(true, "online", true, true, true, 0), false);
  assert.equal(diaryReady(true, "online", true, true, false, 1), false);
  assert.equal(diaryReady(true, "synced", true, true, false, 0), true);
  for (const type of ["today_cases", "tomorrow_cases"] as const) {
    const reminder = formatSmartNotificationContent(type, 0, true);
    assert.match(reminder.browserBody, /review saved hearings/i);
    assert.doesNotMatch(reminder.heading, /no cases/i);
  }
});

test("1,000 cases and 5,000 hearings retain all 35 matters across midnight, calendar and PDF", async () => {
  const date = "2027-01-01";
  const cases = Array.from({ length: 1000 }, (_, i) =>
    makeCase({ id: String(i), clientName: "Test " + i, nextHearingDate: i < 35 ? date : null }));
  const hearings = Array.from({ length: 5000 }, (_, i) =>
    makeHearing({ id: String(i), caseId: String(i % 1000), date: i < 35 ? date : "2026-12-01", completed: i >= 35 }));
  const before = new Date(2026, 11, 31, 23, 59);
  const after = new Date(2027, 0, 1, 0, 1);
  const tomorrow = buildDocketSummary(cases, hearings, before).tomorrow;
  const today = buildDocketSummary(cases, hearings, after).today;
  assert.equal(today.length, 35);
  assert.deepEqual(today, tomorrow);
  const index = buildScheduledDateIndex(cases, hearings, after);
  const entries = getScheduledCasesForDate(cases, hearings, date, index);
  assert.deepEqual(new Set(entries.map(e => e.caseData.id)), new Set(today.map(t => t.c.id)));
  assert.ok(entries.every(e => e.hearings.length === 1 && e.hearings[0].caseId === e.caseData.id));
  const pdf = await buildDailyHearingsPdfBlob({ dateKey: date, entries, unverified: true });
  assert.ok(pdf.pageCount > 1);
  const content = await pdf.blob.text();
  assert.equal(content.split("UNVERIFIED").length - 1, pdf.pageCount);
  for (const entry of entries) assert.ok(content.includes(entry.caseData.clientName + ")"));
});

test("initial hearing creation skips deleted, missing, closed and rescheduled cases", () => {
  const date = "2027-01-01";
  const parent = { nextHearingDate: date, status: "Active" };
  assert.equal(canCreateInitialHearing(parent, date), true);
  assert.equal(canCreateInitialHearing(undefined, date), false);
  assert.equal(canCreateInitialHearing(parent, "2027-02-01"), false);
  assert.equal(canCreateInitialHearing({ ...parent, deletedAt: "2026-12-31" }, date), false);
  assert.equal(canCreateInitialHearing({ ...parent, status: "Closed" }, date), false);
});

test("legacy cases: unknown creation dates survive backup, docket and calendar lookup", async () => {
  const date = "2027-01-01";
  const { json } = await buildBackupFile({
    cases: [makeCase({ createdAt: "", nextHearingDate: null })],
    hearings: [makeHearing({ date })],
    accountLabel: "Synthetic test",
  });
  const backup = await parseAndVerifyBackupFile(json);
  assert.equal(backup.cases[0].createdAt, "");
  const docket = buildDocketSummary(backup.cases, backup.hearings, new Date(2027, 0, 1));
  assert.deepEqual(docket.today.map(item => item.c.id), ["case-1"]);
  assert.equal(getScheduledCasesForDate(backup.cases, backup.hearings, date).length, 1);
});

test("outbox: replay preserves a newer edit to the same hearing across a restart", async () => {
  const previous = (globalThis as Record<string, unknown>).localStorage;
  try {
    for (const customIdb of [createMockIdbFactory(), null]) {
      (globalThis as Record<string, unknown>).localStorage = createMemoryLocalStorage();
      const scope = "synthetic:hearing";
      const first: OutboxMutation = {
        kind: "addHearing", mutationId: "add", targetId: "h1", caseId: "case-1",
        payload: makeHearing({ id: "h1", date: "2027-01-01" }), createdAtIso: "2026-12-20T00:00:00Z",
      };
      const second: OutboxMutation = {
        kind: "updateHearing", mutationId: "move", targetId: "h1", caseId: "case-1",
        patch: { date: "2027-01-02" }, baseUpdatedAtIso: "", createdAtIso: "2026-12-20T00:01:00Z",
      };
      const options = { customIdb, merge: enqueueOutboxMutation };
      await enqueueOutboxMutationDurableAsync<OutboxMutation>(scope, first, options);
      await prepareOutboxReplayAsync<OutboxMutation>(scope, customIdb);
      await enqueueOutboxMutationDurableAsync<OutboxMutation>(scope, second, options);
      const reloaded = await loadOutboxAsync<OutboxMutation>(scope, customIdb);
      assert.deepEqual(reloaded.map(m => m.mutationId), ["add", "move"]);
      assert.ok(reloaded[0].kind === "addHearing");
      assert.equal(reloaded[0].payload.date, "2027-01-01");
      await acknowledgeOutboxMutationAsync(scope, "add", "case-1", customIdb);
      assert.deepEqual(await loadOutboxAsync(scope, customIdb), [second]);
      assert.deepEqual(await loadPendingRecalcAsync(scope, customIdb), ["case-1"]);
      await assert.rejects(acknowledgeOutboxMutationAsync(scope, "move", undefined, customIdb));
      assert.deepEqual(await loadOutboxAsync(scope, customIdb), [second]);
      await prepareOutboxReplayAsync(scope, customIdb);
      await acknowledgeOutboxMutationAsync(scope, "move", "case-1", customIdb);
      assert.deepEqual(await loadOutboxAsync(scope, customIdb), []);
    }
  } finally {
    (globalThis as Record<string, unknown>).localStorage = previous;
  }
});

test("outbox: acknowledging a case does not erase concurrent changes or resurrect completed edits", async () => {
  const scope = "synthetic:case";
  const idb = createMockIdbFactory();
  await enqueueOutboxMutationDurableAsync(scope, { mutationId: "old" }, { customIdb: idb });
  await prepareOutboxReplayAsync(scope, idb);
  const save = (mutationId: string) => enqueueOutboxMutationDurableAsync(scope, { mutationId }, { customIdb: idb });
  await Promise.all([
    save("before"),
    acknowledgeOutboxMutationAsync(scope, "old", undefined, idb),
    save("after"),
  ]);
  assert.deepEqual((await loadOutboxAsync(scope, idb)).map(m => m.mutationId).sort(), ["after", "before"]);
});

test("outbox: a full device retains the queued edit and reports failed conflict storage", async () => {
  const previous = (globalThis as Record<string, unknown>).localStorage;
  const storage = createMemoryLocalStorage();
  (globalThis as Record<string, unknown>).localStorage = storage;
  try {
    const scope = "synthetic:quota";
    await enqueueOutboxMutationDurableAsync(scope, { mutationId: "retain" }, { customIdb: null });
    await prepareOutboxReplayAsync(scope, null);
    storage.setItem = () => { throw new Error("QuotaExceededError"); };
    await assert.rejects(acknowledgeOutboxMutationAsync(scope, "retain", undefined, null));
    assert.equal(saveConflicts(scope, []), false);
    assert.deepEqual((await loadOutboxAsync(scope, null)).map(m => m.mutationId), ["retain"]);
  } finally {
    (globalThis as Record<string, unknown>).localStorage = previous;
  }
});

test("schedule warnings retain all verification gates and distinguish cache from recovery", () => {
  assert.equal(scheduleWarning(true, "online", true, true, false, 0, false, true), null);
  assert.match(scheduleWarning(true, "synced", true, true, false, 0, false, false)!, /unsent edits/);
  assert.match(scheduleWarning(true, "online", true, true, false, 0, true, true)!, /Recovering/);
  assert.match(scheduleWarning(true, "online", true, false, false, 0, false, true)!, /hearings/);
  assert.match(scheduleWarning(true, "online", false, true, false, 0, false, true)!, /cases/);
  assert.match(scheduleWarning(true, "online", true, true, true, 0, false, true)!, /saved changes/);
  assert.match(scheduleWarning(true, "online", true, true, false, 1, false, true)!, /conflict/);
  assert.match(scheduleWarning(false, "synced", true, true, false, 0, false, true)!, /Reconnect/);
});

test("workspace resolution waits for the matching account and active Junior membership", () => {
  const link = { role: "junior", workspaceId: "owner" };
  const member = { uid: "j", status: "active", workspaceId: "owner" };
  assert.equal(resolveDiaryWorkspace("j", null, null), "");
  assert.equal(resolveDiaryWorkspace("j", link, null), "");
  assert.equal(resolveDiaryWorkspace("j", link, { ...member, status: "inactive" }), "");
  assert.equal(resolveDiaryWorkspace("j", link, { ...member, workspaceId: "other" }), "");
  assert.equal(resolveDiaryWorkspace("other", link, member), "");
  assert.equal(resolveDiaryWorkspace("j", link, member), "owner");
  const senior = { ...link, role: "senior" };
  assert.equal(resolveDiaryWorkspace("j", senior, null), "");
  assert.equal(resolveDiaryWorkspace("owner", senior, null), "owner");
});

test("sign-in keeps the persistence selected by Firebase Auth at startup across tabs", () => {
  const auth = fs.readFileSync(path.resolve(process.cwd(), "src/lib/auth.tsx"), "utf8");
  const init = fs.readFileSync(path.resolve(process.cwd(), "src/lib/firebase.ts"), "utf8");
  assert.match(init, /initializeAuth\(app,\s*\{\s*persistence: \[browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence\]/);
  assert.match(init, /popupRedirectResolver: browserPopupRedirectResolver/);
  assert.doesNotMatch(auth, /\bsetPersistence\s*\(/);
  assert.match(auth, /signInWithPopup\(auth, googleProvider\)/);
  assert.match(auth, /signInWithRedirect\(auth, googleProvider\)/);
});

test("offline counts show saved totals without certifying an empty or unsynced diary", () => {
  assert.equal(displayDiaryCount(3, false, true, true), 3);
  assert.equal(displayDiaryCount(1, false, true, false), 1);
  assert.equal(displayDiaryCount(0, false, true, true), 0);
  assert.equal(displayDiaryCount(0, false, true, false), "—");
  assert.equal(displayDiaryCount(2, false, false, true), "—");
  assert.equal(displayDiaryCount(0, true, false, true), 0);
  assert.equal(diaryReady(false, "offline", true, true, false, 0), false);
});
