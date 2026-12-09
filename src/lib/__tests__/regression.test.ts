import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  validateCaseForm,
  validateCaseNumber,
  validateCnrNumber,
  validateDecimalAmount,
  validateIndianPhoneField,
} from "../validation";
import { formatINR, getCaseFeeSummary, parseFeeInput } from "../fees";
import {
  applyOutboxOverlay,
  enqueueOutboxMutation,
  hasConflictingChanges,
  hasConflictingHearingChanges,
  mergeConflictingCases,
  mergeConflictingHearings,
  type OutboxMutation,
} from "../sync";
import {
  buildBackupFile,
  parseAndVerifyBackupFile,
  planBackupRestore,
} from "../backup";
import {
  buildReminderNotificationContent,
  evaluateDueReminders,
  generatePrevDayRandomTime,
  istDateTimeToEpochMs,
  reconcileReminders,
} from "../reminders";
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
  assert.equal(overlaid.hearings[0].id, "initial-2026-12-20");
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
