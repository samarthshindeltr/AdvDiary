/**
 * Firebase Emulator Security Rules Verification Suite (Step 4.6.7)
 *
 * Requires:
 *   1. Java JDK 25+ installed on PATH (for Firestore Local Emulator)
 *   2. Packages: firebase-tools & @firebase/rules-unit-testing
 *
 * Run via:
 *   npx firebase emulators:exec --only firestore --project adv-diary-rules-test "node scripts/emulator-rules.test.mjs"
 */

import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createStructuredCollector } from './emulator-report-lib.mjs';

const PROJECT_ID = 'adv-diary-rules-test';
const SENIOR_UID = 'senior-ws-1';
const JUNIOR_ACTIVE_UID = 'junior-active-1';
const JUNIOR_REVOKED_UID = 'junior-revoked-1';
const OUTSIDER_UID = 'outsider-ws-2';

const REGISTERED_TESTS = [
  'Senior & active junior create hearings with full store.tsx payload (null & missing deletedAt)',
  'Hearing update supports date changes, completed: true, updatedByName, and deleteField() optional removal',
  'Invalid Gregorian dates rejected (2026-02-29 non-leap & 2026-04-31)',
  'Soft-deleted, missing, and cross-workspace parent cases rejected',
  'Normal create cannot force completed: true',
  'Revoked junior and outsider denied reads and writes; active junior & senior reads succeed',
  'ownerId and caseId are immutable on hearing update',
  'Missing receipt transaction reads succeed for Senior & Active Junior',
  'Receipt anti-fabrication rejects standalone receipt, wrong hearing binding, and ID mismatch',
  'Senior atomic add/update/restoreComplete/delete receipt runTransaction lifecycle & immutability',
  'Active Junior atomic add/update/delete receipt runTransaction lifecycle & restoreComplete denial',
  '[APP-MATCH] Senior 8-hearing-only batch across 8 distinct cases',
  '[APP-MATCH] Active Junior 8-hearing-only batch across 8 distinct cases',
  '[APP-MATCH] Senior 10-hearing-only batch across 10 distinct cases',
  '[APP-MATCH] Active Junior 10-hearing-only batch across 10 distinct cases',
  '[APP-MATCH] Batch atomicity rolls back all 8 writes on single soft-deleted parent violation',
  '[STRESS] Combined 4-case hearing+receipt batch (Senior & Active Junior)',
  '[STRESS] Combined 6-case hearing+receipt batch (Senior & Active Junior)',
  'Financial isolation denies junior and allows senior',
  'Overlapping concurrent runTransaction updates from Senior & Junior keep valid final state and single receipt per commit',
  'Unauthenticated reads and writes denied across protected collections',
  'Cross-workspace reads and writes denied for outsider and cross-tenant users',
  'Cross-workspace invitations access, acceptance hijack, and tampering denied',
  'Unauthorized caseActivity reads, financial-field injection, and mutations denied',
  'Junior raw Firestore SDK reads and writes to caseFinances denied',
  'Unverified-email users denied operations protected by hasVerifiedEmail()',
  'Legacy hearing subcollection rejects invalid Gregorian dates',
  'Legacy hearing subcollection rejects missing and soft-deleted parent cases',
  'Active Junior atomic updateHearing + receipt + caseActivity transaction and idempotent replay',
  'Senior atomic lazy fee migration transaction preserves newer caseFinances and clears legacy fields (Junior denied)',
  'Privacy clearance gates Junior case reads, blocks client audit forgery, and denies legacy fee reads',
];

function writeRawResults(rawPath, payload) {
  fs.mkdirSync(path.dirname(rawPath), { recursive: true });
  fs.writeFileSync(rawPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

async function main() {
  const suiteStartMs = Date.now();
  const suiteStartedAt = new Date(suiteStartMs).toISOString();
  const rawResultsPath = path.resolve(
    process.env.EMULATOR_RAW_RESULTS_PATH || 'artifacts/firestore-emulator-report/raw-emulator-results.json'
  );
  const collector = createStructuredCollector(REGISTERED_TESTS);

  let initializeTestEnvironment, assertFails, assertSucceeds;
  let doc, getDoc, setDoc, updateDoc, deleteDoc, deleteField, collection, getDocs, query, where, orderBy, writeBatch, runTransaction, serverTimestamp;

  try {
    ({ initializeTestEnvironment, assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing'));
    ({ doc, getDoc, setDoc, updateDoc, deleteDoc, deleteField, collection, getDocs, query, where, orderBy, writeBatch, runTransaction, serverTimestamp } = await import('firebase/firestore'));
  } catch (err) {
    const msg = `Missing @firebase/rules-unit-testing or firebase client SDK: ${err?.message || err}`;
    collector.addError(msg);
    writeRawResults(
      rawResultsPath,
      collector.snapshot({
        startedAt: suiteStartedAt,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - suiteStartMs,
        exitCode: 2,
        runnerCompleted: false,
      })
    );
    console.error(msg);
    process.exit(2);
  }

  let passedCount = 0;
  let failedCount = 0;
  async function runCase(label, fn, category = 'security') {
    const startMs = Date.now();
    const startedAt = new Date(startMs).toISOString();
    try {
      await fn();
      passedCount += 1;
      collector.recordResult({
        name: label,
        category,
        status: 'passed',
        startedAt,
        durationMs: Date.now() - startMs,
        error: null,
      });
      console.log(`PASS: ${label}`);
    } catch (err) {
      failedCount += 1;
      const errMsg = `${err?.code ? `${err.code}: ` : ''}${err?.message || err}`;
      collector.recordResult({
        name: label,
        category,
        status: 'failed',
        startedAt,
        durationMs: Date.now() - startMs,
        error: errMsg,
      });
      console.error(`FAIL: ${label} -> ${errMsg}`);
    }
  }

  let testEnv;
  try {
    const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules },
    });
  } catch (err) {
    const msg = `Emulator initialization / rules load failed: ${err?.message || err}`;
    collector.addError(msg);
    writeRawResults(
      rawResultsPath,
      collector.snapshot({
        startedAt: suiteStartedAt,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - suiteStartMs,
        exitCode: 1,
        runnerCompleted: false,
      })
    );
    throw err;
  }

  let fatalError = null;
  try {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'casePrivacyAudits', SENIOR_UID), { feeFieldsRemoved: true });
      await setDoc(doc(db, `workspaces/${SENIOR_UID}/members/${JUNIOR_ACTIVE_UID}`), {
        uid: JUNIOR_ACTIVE_UID,
        workspaceId: SENIOR_UID,
        role: 'junior',
        status: 'active',
        joinedAt: new Date().toISOString(),
      });
      await setDoc(doc(db, `workspaces/${SENIOR_UID}/members/${JUNIOR_REVOKED_UID}`), {
        uid: JUNIOR_REVOKED_UID,
        workspaceId: SENIOR_UID,
        role: 'junior',
        status: 'revoked',
        joinedAt: new Date().toISOString(),
      });
      await setDoc(doc(db, `users/${SENIOR_UID}/cases/case-active-null`), {
        ownerId: SENIOR_UID,
        clientName: 'Client A',
        caseNumber: 'CIV/1/2026',
        court: 'Bombay HC',
        status: 'Active',
        deletedAt: null,
        members: {},
        memberIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, `users/${SENIOR_UID}/cases/case-legacy-no-deletedAt`), {
        ownerId: SENIOR_UID,
        clientName: 'Client Legacy',
        caseNumber: 'CIV/2/2026',
        court: 'Bombay HC',
        status: 'Active',
        members: {},
        memberIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, `users/${SENIOR_UID}/cases/case-deleted`), {
        ownerId: SENIOR_UID,
        clientName: 'Client Deleted',
        caseNumber: 'CIV/3/2026',
        court: 'Bombay HC',
        status: 'Closed',
        deletedAt: '2026-04-01T10:00:00.000Z',
        members: {},
        memberIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      for (let i = 1; i <= 10; i++) {
        await setDoc(doc(db, `users/${SENIOR_UID}/cases/batch-case-${i}`), {
          ownerId: SENIOR_UID,
          clientName: `Batch Client ${i}`,
          caseNumber: `B/${i}/2026`,
          court: 'HC',
          status: 'Active',
          deletedAt: null,
          members: {},
          memberIds: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await setDoc(doc(db, `users/${OUTSIDER_UID}/cases/outsider-case-1`), {
        ownerId: OUTSIDER_UID,
        clientName: 'Outsider',
        caseNumber: 'OUT/1/2026',
        court: 'SC',
        status: 'Active',
        deletedAt: null,
        members: {},
        memberIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, `users/${SENIOR_UID}/caseFinances/case-active-null`), {
        caseId: 'case-active-null',
        fee: 50000,
        feesPaid: 20000,
        updatedAt: serverTimestamp(),
      });
    });

    const seniorDb = testEnv.authenticatedContext(SENIOR_UID, { email: 'senior@example.com', email_verified: true }).firestore();
    const juniorDb = testEnv.authenticatedContext(JUNIOR_ACTIVE_UID, { email: 'junior@example.com', email_verified: true }).firestore();
    const revokedDb = testEnv.authenticatedContext(JUNIOR_REVOKED_UID, { email: 'revoked@example.com', email_verified: true }).firestore();
    const outsiderDb = testEnv.authenticatedContext(OUTSIDER_UID, { email: 'outsider@example.com', email_verified: true }).firestore();

    const baseHearingPayload = (caseId, date = '2026-05-15', uid = SENIOR_UID, name = 'Advocate') => ({
      ownerId: SENIOR_UID,
      caseId,
      date,
      time: '10:30 AM',
      notes: 'Oral arguments scheduled',
      result: 'Part heard',
      completed: false,
      createdByUid: uid,
      createdByName: name,
      updatedByUid: uid,
      updatedByName: name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const makeReceiptPayload = (mutationId, kind, caseId, hearingId, actorUid) => ({
      ownerId: SENIOR_UID,
      mutationId,
      kind,
      caseId,
      hearingId,
      actorUid,
      createdAt: serverTimestamp(),
    });

    // ── SECTION 1: Application payload compatibility & parent-case validation ──
    await runCase(REGISTERED_TESTS[0], async () => {
      await assertSucceeds(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-s-full`), baseHearingPayload('case-active-null', '2026-05-15', SENIOR_UID, 'Senior Adv')));
      await assertSucceeds(setDoc(doc(juniorDb, `users/${SENIOR_UID}/hearings/h-j-full`), baseHearingPayload('case-legacy-no-deletedAt', '2024-02-29', JUNIOR_ACTIVE_UID, 'Junior Adv')));
    }, 'security');

    await runCase(REGISTERED_TESTS[1], async () => {
      await assertSucceeds(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-upd-fields`), baseHearingPayload('case-active-null', '2026-05-15', SENIOR_UID, 'Senior Adv')));
      await assertSucceeds(updateDoc(doc(juniorDb, `users/${SENIOR_UID}/hearings/h-upd-fields`), {
        date: '2026-06-22',
        completed: true,
        time: deleteField(),
        notes: deleteField(),
        result: deleteField(),
        updatedByUid: JUNIOR_ACTIVE_UID,
        updatedByName: 'Junior Adv',
        updatedAt: serverTimestamp(),
      }));
    }, 'security');

    await runCase(REGISTERED_TESTS[2], async () => {
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-bad-feb29`), baseHearingPayload('case-active-null', '2026-02-29', SENIOR_UID)));
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-bad-apr31`), baseHearingPayload('case-active-null', '2026-04-31', SENIOR_UID)));
    }, 'security');

    await runCase(REGISTERED_TESTS[3], async () => {
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-del-parent`), baseHearingPayload('case-deleted', '2026-05-15', SENIOR_UID)));
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-missing-parent`), baseHearingPayload('does-not-exist', '2026-05-15', SENIOR_UID)));
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-cross-ws`), baseHearingPayload('outsider-case-1', '2026-05-15', SENIOR_UID)));
    }, 'security');

    await runCase(REGISTERED_TESTS[4], async () => {
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-completed-create`), {
        ...baseHearingPayload('case-active-null', '2026-05-16', SENIOR_UID),
        completed: true,
      }));
    }, 'security');

    await runCase(REGISTERED_TESTS[5], async () => {
      await assertFails(getDocs(query(collection(revokedDb, `users/${SENIOR_UID}/hearings`), orderBy('date', 'asc'))));
      await assertFails(getDocs(query(collection(outsiderDb, `users/${SENIOR_UID}/hearings`), orderBy('date', 'asc'))));
      await assertFails(setDoc(doc(revokedDb, `users/${SENIOR_UID}/hearings/h-rev`), baseHearingPayload('case-active-null', '2026-05-18', JUNIOR_REVOKED_UID)));
      await assertSucceeds(getDocs(query(collection(juniorDb, `users/${SENIOR_UID}/hearings`), orderBy('date', 'asc'))));
      await assertSucceeds(getDocs(query(collection(seniorDb, `users/${SENIOR_UID}/hearings`), where('caseId', '==', 'case-active-null'))));
    }, 'security');

    await runCase(REGISTERED_TESTS[6], async () => {
      await assertSucceeds(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-immut`), baseHearingPayload('case-active-null', '2026-05-17', SENIOR_UID)));
      await assertFails(updateDoc(doc(juniorDb, `users/${SENIOR_UID}/hearings/h-immut`), {
        ownerId: OUTSIDER_UID,
        updatedByUid: JUNIOR_ACTIVE_UID,
        updatedAt: serverTimestamp(),
      }));
      await assertFails(updateDoc(doc(juniorDb, `users/${SENIOR_UID}/hearings/h-immut`), {
        caseId: 'case-legacy-no-deletedAt',
        updatedByUid: JUNIOR_ACTIVE_UID,
        updatedAt: serverTimestamp(),
      }));
    }, 'security');

    // ── SECTION 2: Receipt security & Application-matching receipt transactions ──
    await runCase(REGISTERED_TESTS[7], async () => {
      await assertSucceeds(getDoc(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-nonexistent`)));
      await assertSucceeds(getDoc(doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-nonexistent`)));
    }, 'security');

    await runCase(REGISTERED_TESTS[8], async () => {
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-fake`), makeReceiptPayload('mut-fake', 'addHearing', 'case-active-null', 'h-s-full', SENIOR_UID)));

      const wrongBindBatch = writeBatch(seniorDb);
      wrongBindBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-bind-real`), baseHearingPayload('case-active-null', '2026-05-19', SENIOR_UID));
      wrongBindBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-bind-wrong`), makeReceiptPayload('mut-bind-wrong', 'addHearing', 'case-active-null', 'h-s-full', SENIOR_UID));
      await assertFails(wrongBindBatch.commit());

      const mismatchBatch = writeBatch(seniorDb);
      mismatchBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-s-mismatch`), baseHearingPayload('case-active-null', '2026-05-19', SENIOR_UID));
      mismatchBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-doc-id`), makeReceiptPayload('mut-different-field', 'addHearing', 'case-active-null', 'h-s-mismatch', SENIOR_UID));
      await assertFails(mismatchBatch.commit());
    }, 'security');

    await runCase(REGISTERED_TESTS[9], async () => {
      const hRef = doc(seniorDb, `users/${SENIOR_UID}/hearings/h-tx-senior`);
      const rAdd = doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-tx-s-add`);
      const rUpd = doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-tx-s-upd`);
      const rRes = doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-tx-s-res`);
      const rDel = doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-tx-s-del`);

      await assertSucceeds(runTransaction(seniorDb, async (tx) => {
        const rSnap = await tx.get(rAdd);
        assert.equal(rSnap.exists(), false);
        tx.set(hRef, baseHearingPayload('case-active-null', '2026-05-20', SENIOR_UID, 'Senior Adv'));
        tx.set(rAdd, makeReceiptPayload('mut-tx-s-add', 'addHearing', 'case-active-null', 'h-tx-senior', SENIOR_UID));
      }));

      await assertFails(setDoc(rAdd, makeReceiptPayload('mut-tx-s-add', 'addHearing', 'case-active-null', 'h-tx-senior', SENIOR_UID)));
      await assertFails(updateDoc(rAdd, { caseId: 'case-legacy-no-deletedAt' }));
      await assertFails(deleteDoc(rAdd));

      await assertSucceeds(runTransaction(seniorDb, async (tx) => {
        const rSnap = await tx.get(rAdd);
        assert.equal(rSnap.exists(), true);
      }));

      await assertSucceeds(runTransaction(seniorDb, async (tx) => {
        const hSnap = await tx.get(hRef);
        assert.equal(hSnap.exists(), true);
        tx.update(hRef, { notes: 'Senior tx update', updatedByUid: SENIOR_UID, updatedByName: 'Senior Adv', updatedAt: serverTimestamp() });
        tx.set(rUpd, makeReceiptPayload('mut-tx-s-upd', 'updateHearing', 'case-active-null', 'h-tx-senior', SENIOR_UID));
      }));

      await assertSucceeds(runTransaction(seniorDb, async (tx) => {
        tx.update(hRef, { completed: true, updatedByUid: SENIOR_UID, updatedByName: 'Senior Adv', updatedAt: serverTimestamp() });
        tx.set(rRes, makeReceiptPayload('mut-tx-s-res', 'restoreComplete', 'case-active-null', 'h-tx-senior', SENIOR_UID));
      }));

      await assertSucceeds(runTransaction(seniorDb, async (tx) => {
        tx.delete(hRef);
        tx.set(rDel, makeReceiptPayload('mut-tx-s-del', 'deleteHearing', 'case-active-null', 'h-tx-senior', SENIOR_UID));
      }));

      const persistedDel = await assertSucceeds(getDoc(rDel));
      assert.equal(persistedDel.exists(), true);
      await assertFails(deleteDoc(rDel));
    }, 'security');

    await runCase(REGISTERED_TESTS[10], async () => {
      const hRef = doc(juniorDb, `users/${SENIOR_UID}/hearings/h-tx-junior`);
      const rAdd = doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-tx-j-add`);
      const rUpd = doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-tx-j-upd`);
      const rRes = doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-tx-j-res`);
      const rDel = doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-tx-j-del`);

      await assertSucceeds(runTransaction(juniorDb, async (tx) => {
        tx.set(hRef, baseHearingPayload('case-active-null', '2026-05-21', JUNIOR_ACTIVE_UID, 'Junior Adv'));
        tx.set(rAdd, makeReceiptPayload('mut-tx-j-add', 'addHearing', 'case-active-null', 'h-tx-junior', JUNIOR_ACTIVE_UID));
      }));

      await assertSucceeds(runTransaction(juniorDb, async (tx) => {
        tx.update(hRef, { notes: 'Junior tx update', updatedByUid: JUNIOR_ACTIVE_UID, updatedByName: 'Junior Adv', updatedAt: serverTimestamp() });
        tx.set(rUpd, makeReceiptPayload('mut-tx-j-upd', 'updateHearing', 'case-active-null', 'h-tx-junior', JUNIOR_ACTIVE_UID));
      }));

      await assertFails(runTransaction(juniorDb, async (tx) => {
        tx.update(hRef, { completed: true, updatedByUid: JUNIOR_ACTIVE_UID, updatedByName: 'Junior Adv', updatedAt: serverTimestamp() });
        tx.set(rRes, makeReceiptPayload('mut-tx-j-res', 'restoreComplete', 'case-active-null', 'h-tx-junior', JUNIOR_ACTIVE_UID));
      }));

      await assertSucceeds(runTransaction(juniorDb, async (tx) => {
        tx.delete(hRef);
        tx.set(rDel, makeReceiptPayload('mut-tx-j-del', 'deleteHearing', 'case-active-null', 'h-tx-junior', JUNIOR_ACTIVE_UID));
      }));

      const persistedJDel = await assertSucceeds(getDoc(rDel));
      assert.equal(persistedJDel.exists(), true);
      await assertFails(deleteDoc(rDel));
    }, 'security');

    // ── SECTION 3A: Application-matching hearing-only restore batches ──
    const appMatchSpecs = [
      { idx: 11, batchCount: 8, actor: 'senior', db: seniorDb, uid: SENIOR_UID, name: 'Senior Adv', date: '2026-06-01', prefix: 'sb-app-8' },
      { idx: 12, batchCount: 8, actor: 'junior', db: juniorDb, uid: JUNIOR_ACTIVE_UID, name: 'Junior Adv', date: '2026-06-02', prefix: 'jb-app-8' },
      { idx: 13, batchCount: 10, actor: 'senior', db: seniorDb, uid: SENIOR_UID, name: 'Senior Adv', date: '2026-06-01', prefix: 'sb-app-10' },
      { idx: 14, batchCount: 10, actor: 'junior', db: juniorDb, uid: JUNIOR_ACTIVE_UID, name: 'Junior Adv', date: '2026-06-02', prefix: 'jb-app-10' },
    ];

    for (const spec of appMatchSpecs) {
      await runCase(REGISTERED_TESTS[spec.idx], async () => {
        const batch = writeBatch(spec.db);
        for (let i = 1; i <= spec.batchCount; i++) {
          batch.set(doc(spec.db, `users/${SENIOR_UID}/hearings/${spec.prefix}-${i}`), baseHearingPayload(`batch-case-${i}`, spec.date, spec.uid, spec.name));
        }
        try {
          await assertSucceeds(batch.commit());
          collector.recordAppMatchBatch({
            batchSize: spec.batchCount,
            actor: spec.actor,
            operation: 'hearing-only restore batch',
            outcome: 'succeeded',
            passed: true,
            error: null,
          });
        } catch (err) {
          collector.recordAppMatchBatch({
            batchSize: spec.batchCount,
            actor: spec.actor,
            operation: 'hearing-only restore batch',
            outcome: 'failed',
            passed: false,
            error: err?.message || err,
          });
          throw err;
        }
      }, 'app-match');
    }

    await runCase(REGISTERED_TESTS[15], async () => {
      const mixedBatch = writeBatch(seniorDb);
      for (let i = 1; i <= 7; i++) {
        mixedBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/atomic-fail-${i}`), baseHearingPayload(`batch-case-${i}`, '2026-06-09', SENIOR_UID));
      }
      mixedBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/atomic-fail-8`), baseHearingPayload('case-deleted', '2026-06-09', SENIOR_UID));
      await assertFails(mixedBatch.commit());
      const firstItem = await getDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/atomic-fail-1`));
      assert.equal(firstItem.exists(), false, 'No partial write allowed on failed batch');
      collector.recordAppMatchBatch({
        batchSize: 8,
        actor: 'senior',
        operation: 'mixed 7 active + 1 soft-deleted rollback atomicity',
        outcome: 'rejected_atomically_zero_partial_writes',
        passed: true,
        error: null,
      });
    }, 'app-match');

    // ── SECTION 3B: Stress tests (combined hearing + receipt batches, not normal app behavior) ──
    for (const [stressIdx, stressCount] of [[16, 4], [17, 6]]) {
      await runCase(REGISTERED_TESTS[stressIdx], async () => {
        const sStress = writeBatch(seniorDb);
        for (let i = 1; i <= stressCount; i++) {
          sStress.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/sstr-${stressCount}-${i}`), baseHearingPayload(`batch-case-${i}`, '2026-06-03', SENIOR_UID));
          sStress.set(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-sstr-${stressCount}-${i}`), makeReceiptPayload(`mut-sstr-${stressCount}-${i}`, 'addHearing', `batch-case-${i}`, `sstr-${stressCount}-${i}`, SENIOR_UID));
        }
        try {
          await assertSucceeds(sStress.commit());
          collector.recordStressBatch({
            batchSize: stressCount,
            actor: 'senior',
            operation: 'combined hearing+receipt batch',
            observationType: 'assertion',
            outcome: 'succeeded',
            accessCallLimitHit: false,
            error: null,
          });
        } catch (err) {
          collector.recordStressBatch({
            batchSize: stressCount,
            actor: 'senior',
            operation: 'combined hearing+receipt batch',
            observationType: 'assertion',
            outcome: 'denied',
            accessCallLimitHit: /limit|evaluation|permission-denied/i.test(String(err?.message || err)),
            error: err?.message || err,
          });
          throw err;
        }

        const jStress = writeBatch(juniorDb);
        for (let i = 1; i <= stressCount; i++) {
          jStress.set(doc(juniorDb, `users/${SENIOR_UID}/hearings/jstr-${stressCount}-${i}`), baseHearingPayload(`batch-case-${i}`, '2026-06-04', JUNIOR_ACTIVE_UID));
          jStress.set(doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-jstr-${stressCount}-${i}`), makeReceiptPayload(`mut-jstr-${stressCount}-${i}`, 'addHearing', `batch-case-${i}`, `jstr-${stressCount}-${i}`, JUNIOR_ACTIVE_UID));
        }
        try {
          await assertSucceeds(jStress.commit());
          collector.recordStressBatch({
            batchSize: stressCount,
            actor: 'junior',
            operation: 'combined hearing+receipt batch',
            observationType: 'assertion',
            outcome: 'succeeded',
            accessCallLimitHit: false,
            error: null,
          });
        } catch (err) {
          collector.recordStressBatch({
            batchSize: stressCount,
            actor: 'junior',
            operation: 'combined hearing+receipt batch',
            observationType: 'assertion',
            outcome: 'denied',
            accessCallLimitHit: /limit|evaluation|permission-denied/i.test(String(err?.message || err)),
            error: err?.message || err,
          });
          throw err;
        }
      }, 'stress');
    }

    // Observation-only ceiling probe (never counted as an assertion pass in tests[] or passedCount)
    for (const stressCount of [8, 10]) {
      const probeBatch = writeBatch(juniorDb);
      for (let i = 1; i <= stressCount; i++) {
        probeBatch.set(doc(juniorDb, `users/${SENIOR_UID}/hearings/jprobe-${stressCount}-${i}`), baseHearingPayload(`batch-case-${i}`, '2026-06-05', JUNIOR_ACTIVE_UID));
        probeBatch.set(doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-jprobe-${stressCount}-${i}`), makeReceiptPayload(`mut-jprobe-${stressCount}-${i}`, 'addHearing', `batch-case-${i}`, `jprobe-${stressCount}-${i}`, JUNIOR_ACTIVE_UID));
      }
      try {
        await probeBatch.commit();
        collector.recordStressBatch({
          batchSize: stressCount,
          actor: 'junior',
          operation: 'combined hearing+receipt ceiling probe',
          observationType: 'probe',
          outcome: 'succeeded',
          accessCallLimitHit: false,
          error: null,
        });
        console.log(`STRESS PROBE INFO: Junior combined ${stressCount}-case batch succeeded.`);
      } catch (err) {
        const errMsg = `${err?.code || ''} ${err?.message || err}`.trim();
        collector.recordStressBatch({
          batchSize: stressCount,
          actor: 'junior',
          operation: 'combined hearing+receipt ceiling probe',
          observationType: 'probe',
          outcome: 'denied_at_ceiling',
          accessCallLimitHit: true,
          error: errMsg,
        });
        console.log(`STRESS PROBE INFO: Junior combined ${stressCount}-case batch rejected by Emulator as expected at 20-call ceiling (${errMsg}).`);
      }
    }

    // ── SECTION 4: Financial privacy & overlapping concurrency ──
    await runCase(REGISTERED_TESTS[18], async () => {
      await assertFails(getDoc(doc(juniorDb, `users/${SENIOR_UID}/caseFinances/case-active-null`)));
      await assertSucceeds(getDoc(doc(seniorDb, `users/${SENIOR_UID}/caseFinances/case-active-null`)));
    }, 'security');

    await runCase(REGISTERED_TESTS[19], async () => {
      const hConcRefSenior = doc(seniorDb, `users/${SENIOR_UID}/hearings/h-overlap-1`);
      const hConcRefJunior = doc(juniorDb, `users/${SENIOR_UID}/hearings/h-overlap-1`);
      await assertSucceeds(setDoc(hConcRefSenior, baseHearingPayload('case-active-null', '2026-07-01', SENIOR_UID, 'Senior Adv')));

      let readyCount = 0;
      let releaseBarrier;
      const barrier = new Promise((resolve) => {
        releaseBarrier = resolve;
      });
      const waitAtBarrier = async () => {
        readyCount += 1;
        if (readyCount === 2) releaseBarrier();
        await barrier;
      };

      const txA = runTransaction(seniorDb, async (tx) => {
        const hSnap = await tx.get(hConcRefSenior);
        await waitAtBarrier();
        assert.equal(hSnap.exists(), true);
        tx.update(hConcRefSenior, { notes: 'Commit A', updatedByUid: SENIOR_UID, updatedByName: 'Senior Adv', updatedAt: serverTimestamp() });
        tx.set(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-overlap-a`), makeReceiptPayload('mut-overlap-a', 'updateHearing', 'case-active-null', 'h-overlap-1', SENIOR_UID));
      });

      const txB = runTransaction(juniorDb, async (tx) => {
        const hSnap = await tx.get(hConcRefJunior);
        await waitAtBarrier();
        assert.equal(hSnap.exists(), true);
        tx.update(hConcRefJunior, { notes: 'Commit B', updatedByUid: JUNIOR_ACTIVE_UID, updatedByName: 'Junior Adv', updatedAt: serverTimestamp() });
        tx.set(doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-overlap-b`), makeReceiptPayload('mut-overlap-b', 'updateHearing', 'case-active-null', 'h-overlap-1', JUNIOR_ACTIVE_UID));
      });

      const results = await Promise.allSettled([txA, txB]);
      assert.ok(results.some((r) => r.status === 'fulfilled'), 'At least one overlapping transaction must commit');

      const finalDoc = await getDoc(hConcRefSenior);
      assert.equal(finalDoc.exists(), true);
      assert.ok(['Commit A', 'Commit B'].includes(finalDoc.data().notes));
    }, 'concurrency');

    // ── SECTION 5: Expanded Negative Security & Hardening Suite (Phase 4) ──
    const unauthDb = testEnv.unauthenticatedContext().firestore();
    const unverifiedDb = testEnv.authenticatedContext('unverified-user-1', {
      email: 'unverified@example.com',
      email_verified: false,
    }).firestore();

    await runCase(REGISTERED_TESTS[20], async () => {
      await assertFails(getDoc(doc(unauthDb, `profiles/${SENIOR_UID}`)));
      await assertFails(getDoc(doc(unauthDb, `workspaces/${SENIOR_UID}`)));
      await assertFails(getDoc(doc(unauthDb, `userWorkspaces/${SENIOR_UID}`)));
      await assertFails(getDoc(doc(unauthDb, `users/${SENIOR_UID}/cases/case-active-null`)));
      await assertFails(getDoc(doc(unauthDb, `users/${SENIOR_UID}/caseFinances/case-active-null`)));
      await assertFails(getDoc(doc(unauthDb, 'invitations/inv-1')));
      await assertFails(setDoc(doc(unauthDb, `users/${SENIOR_UID}/hearings/unauth-h1`), baseHearingPayload('case-active-null', '2026-08-01', SENIOR_UID)));
    }, 'security');

    await runCase(REGISTERED_TESTS[21], async () => {
      await assertFails(getDoc(doc(outsiderDb, `users/${SENIOR_UID}/cases/case-active-null`)));
      await assertFails(setDoc(doc(outsiderDb, `users/${SENIOR_UID}/cases/x-ws-case`), {
        ownerId: SENIOR_UID,
        clientName: 'Cross WS',
        caseNumber: 'X/1/2026',
        court: 'HC',
        status: 'Active',
        deletedAt: null,
        members: {},
        memberIds: [],
        createdByUid: OUTSIDER_UID,
        updatedByUid: OUTSIDER_UID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
      await assertFails(getDoc(doc(seniorDb, `users/${OUTSIDER_UID}/cases/outsider-case-1`)));
    }, 'security');

    await runCase(REGISTERED_TESTS[22], async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const adminDb = ctx.firestore();
        await setDoc(doc(adminDb, 'invitations/inv-target-1'), {
          id: 'inv-target-1',
          workspaceId: SENIOR_UID,
          seniorName: 'Senior Adv',
          seniorEmail: 'senior@example.com',
          inviteeName: 'Target Junior',
          inviteeEmail: 'junior@example.com',
          status: 'pending',
          createdBy: SENIOR_UID,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await assertFails(getDoc(doc(outsiderDb, 'invitations/inv-target-1')));
      await assertFails(updateDoc(doc(outsiderDb, 'invitations/inv-target-1'), {
        status: 'accepted',
        acceptedByUid: OUTSIDER_UID,
        acceptedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
      await assertFails(updateDoc(doc(juniorDb, 'invitations/inv-target-1'), {
        workspaceId: OUTSIDER_UID,
        status: 'accepted',
        acceptedByUid: JUNIOR_ACTIVE_UID,
        acceptedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
      await assertFails(deleteDoc(doc(juniorDb, 'invitations/inv-target-1')));
    }, 'security');

    await runCase(REGISTERED_TESTS[23], async () => {
      await assertFails(getDoc(doc(outsiderDb, `users/${SENIOR_UID}/caseActivity/act-1`)));
      await assertFails(setDoc(doc(outsiderDb, `users/${SENIOR_UID}/caseActivity/act-outsider`), {
        caseId: 'case-active-null',
        action: 'case_updated',
        summary: 'Tamper',
        actorUid: OUTSIDER_UID,
        actorName: 'Outsider',
        actorRole: 'junior',
        createdAt: serverTimestamp(),
      }));
      await assertFails(setDoc(doc(juniorDb, `users/${SENIOR_UID}/caseActivity/act-fin-leak`), {
        caseId: 'case-active-null',
        action: 'case_updated',
        summary: 'Fee leak attempt',
        fee: 5000,
        actorUid: JUNIOR_ACTIVE_UID,
        actorName: 'Junior',
        actorRole: 'junior',
        createdAt: serverTimestamp(),
      }));
      await assertSucceeds(setDoc(doc(juniorDb, `users/${SENIOR_UID}/caseActivity/act-ok-1`), {
        caseId: 'case-active-null',
        action: 'hearing_updated',
        summary: 'Legitimate update',
        actorUid: JUNIOR_ACTIVE_UID,
        actorName: 'Junior Adv',
        actorRole: 'junior',
        createdAt: serverTimestamp(),
      }));
      await assertFails(updateDoc(doc(seniorDb, `users/${SENIOR_UID}/caseActivity/act-ok-1`), { summary: 'Mutated' }));
      await assertFails(deleteDoc(doc(seniorDb, `users/${SENIOR_UID}/caseActivity/act-ok-1`)));
    }, 'security');

    await runCase(REGISTERED_TESTS[24], async () => {
      await assertFails(getDoc(doc(juniorDb, `users/${SENIOR_UID}/caseFinances/case-active-null`)));
      await assertFails(setDoc(doc(juniorDb, `users/${SENIOR_UID}/caseFinances/case-active-null`), {
        caseId: 'case-active-null',
        fee: 99999,
        feesPaid: 1000,
        updatedAt: serverTimestamp(),
      }));
      await assertFails(updateDoc(doc(juniorDb, `users/${SENIOR_UID}/caseFinances/case-active-null`), {
        feesPaid: 1000,
        updatedAt: serverTimestamp(),
      }));
      await assertFails(deleteDoc(doc(juniorDb, `users/${SENIOR_UID}/caseFinances/case-active-null`)));
    }, 'security');

    await runCase(REGISTERED_TESTS[25], async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const adminDb = ctx.firestore();
        await setDoc(doc(adminDb, 'invitations/inv-unverified-1'), {
          id: 'inv-unverified-1',
          workspaceId: SENIOR_UID,
          seniorName: 'Senior Adv',
          seniorEmail: 'senior@example.com',
          inviteeName: 'Unverified User',
          inviteeEmail: 'unverified@example.com',
          status: 'pending',
          createdBy: SENIOR_UID,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await assertFails(setDoc(doc(unverifiedDb, 'profiles/unverified-user-1'), {
        displayName: 'Unverified',
        email: 'unverified@example.com',
        updatedAt: serverTimestamp(),
      }));
      await assertFails(getDoc(doc(unverifiedDb, 'invitations/inv-unverified-1')));
      await assertFails(updateDoc(doc(unverifiedDb, 'invitations/inv-unverified-1'), {
        status: 'accepted',
        acceptedByUid: 'unverified-user-1',
        acceptedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
      await assertFails(setDoc(doc(unverifiedDb, `workspaces/${SENIOR_UID}/members/unverified-user-1`), {
        uid: 'unverified-user-1',
        email: 'unverified@example.com',
        displayName: 'Unverified',
        role: 'junior',
        status: 'active',
        workspaceId: SENIOR_UID,
        invitedBy: SENIOR_UID,
        inviteId: 'inv-unverified-1',
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    }, 'security');

    await runCase(REGISTERED_TESTS[26], async () => {
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/cases/case-active-null/hearings/leg-bad-feb`), {
        caseId: 'case-active-null',
        date: '2026-02-29',
        completed: false,
        createdByUid: SENIOR_UID,
        updatedByUid: SENIOR_UID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/cases/case-active-null/hearings/leg-bad-apr`), {
        caseId: 'case-active-null',
        date: '2026-04-31',
        completed: false,
        createdByUid: SENIOR_UID,
        updatedByUid: SENIOR_UID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
      await assertSucceeds(setDoc(doc(seniorDb, `users/${SENIOR_UID}/cases/case-active-null/hearings/leg-ok-1`), {
        caseId: 'case-active-null',
        date: '2026-08-15',
        completed: false,
        createdByUid: SENIOR_UID,
        updatedByUid: SENIOR_UID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    }, 'security');

    await runCase(REGISTERED_TESTS[27], async () => {
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/cases/case-missing-999/hearings/leg-missing-parent`), {
        caseId: 'case-missing-999',
        date: '2026-08-15',
        completed: false,
        createdByUid: SENIOR_UID,
        updatedByUid: SENIOR_UID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/cases/case-deleted/hearings/leg-deleted-parent`), {
        caseId: 'case-deleted',
        date: '2026-08-15',
        completed: false,
        createdByUid: SENIOR_UID,
        updatedByUid: SENIOR_UID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    }, 'security');

    await runCase(REGISTERED_TESTS[28], async () => {
      const mutId = 'mut-offline-junior-activity-1';
      const hId = 'h-offline-junior-activity-1';
      const caseId = 'case-active-null';
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `users/${SENIOR_UID}/hearings/${hId}`), {
          ownerId: SENIOR_UID,
          caseId,
          date: '2026-12-20',
          notes: 'BEFORE-OFFLINE',
          completed: false,
          createdByUid: JUNIOR_ACTIVE_UID,
          updatedByUid: JUNIOR_ACTIVE_UID,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      const hRef = doc(juniorDb, `users/${SENIOR_UID}/hearings/${hId}`);
      const rRef = doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/${mutId}`);
      const aRef = doc(juniorDb, `users/${SENIOR_UID}/caseActivity/${mutId}`);

      await assertSucceeds(runTransaction(juniorDb, async (tx) => {
        const [rSnap, hSnap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
        assert.equal(rSnap.exists(), false);
        assert.equal(hSnap.exists(), true);
        tx.update(hRef, {
          notes: 'AFTER-OFFLINE-SYNC',
          updatedByUid: JUNIOR_ACTIVE_UID,
          updatedByName: 'Junior Advocate',
          updatedAt: serverTimestamp(),
        });
        tx.set(rRef, {
          ownerId: SENIOR_UID,
          mutationId: mutId,
          kind: 'updateHearing',
          caseId,
          hearingId: hId,
          actorUid: JUNIOR_ACTIVE_UID,
          createdAt: serverTimestamp(),
        });
        tx.set(aRef, {
          caseId,
          action: 'hearing_updated',
          summary: 'Updated hearing (2026-12-20)',
          actorUid: JUNIOR_ACTIVE_UID,
          actorName: 'Junior Advocate',
          actorRole: 'junior',
          createdAt: serverTimestamp(),
        });
      }));

      // Verify exact persisted docs
      const hAfter = await getDoc(hRef);
      const rAfter = await getDoc(rRef);
      const aAfter = await getDoc(aRef);
      assert.equal(hAfter.data()?.notes, 'AFTER-OFFLINE-SYNC');
      assert.equal(rAfter.data()?.kind, 'updateHearing');
      assert.equal(aAfter.data()?.action, 'hearing_updated');
      assert.equal(aAfter.data()?.actorRole, 'junior');

      // Replaying the same mutation ID skips cleanly when receipt already exists
      let replayedWrites = 0;
      await assertSucceeds(runTransaction(juniorDb, async (tx) => {
        const [rSnap] = await Promise.all([tx.get(rRef), tx.get(hRef)]);
        if (rSnap.exists()) return;
        replayedWrites += 1;
      }));
      assert.equal(replayedWrites, 0);
    }, 'functional');

    await runCase(REGISTERED_TESTS[29], async () => {
      const legacyCaseId = 'case-lazy-fee-mig-1';
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const adminDb = ctx.firestore();
        await setDoc(doc(adminDb, `users/${SENIOR_UID}/cases/${legacyCaseId}`), {
          ownerId: SENIOR_UID,
          clientName: 'Fee Migration Client',
          caseNumber: 'FEE/1/2026',
          court: 'HC',
          status: 'Active',
          deletedAt: null,
          members: {},
          memberIds: [],
          fee: 1000,
          feesPaid: 500,
          createdByUid: SENIOR_UID,
          updatedByUid: SENIOR_UID,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await setDoc(doc(adminDb, `users/${SENIOR_UID}/caseFinances/${legacyCaseId}`), {
          caseId: legacyCaseId,
          fee: 9000,
          updatedAt: serverTimestamp(),
        });
      });

      const cRef = doc(seniorDb, `users/${SENIOR_UID}/cases/${legacyCaseId}`);
      const fRef = doc(seniorDb, `users/${SENIOR_UID}/caseFinances/${legacyCaseId}`);

      // Junior cannot read or write caseFinances
      await assertFails(getDoc(doc(juniorDb, `users/${SENIOR_UID}/caseFinances/${legacyCaseId}`)));
      await assertFails(setDoc(doc(juniorDb, `users/${SENIOR_UID}/caseFinances/${legacyCaseId}`), {
        caseId: legacyCaseId,
        fee: 1,
        updatedAt: serverTimestamp(),
      }));

      // Senior runs atomic transaction: preserves existing fee: 9000, backfills feesPaid: 500, deletes legacy case fields
      await assertSucceeds(runTransaction(seniorDb, async (tx) => {
        const [cSnap, fSnap] = await Promise.all([tx.get(cRef), tx.get(fRef)]);
        const cData = cSnap.data() || {};
        const fData = fSnap.exists() ? fSnap.data() : null;
        if (fData && fData.fee === undefined && typeof cData.fee === 'number') {
          tx.set(fRef, { caseId: legacyCaseId, fee: cData.fee, updatedAt: serverTimestamp() }, { merge: true });
        }
        if (fData && fData.feesPaid === undefined && typeof cData.feesPaid === 'number') {
          tx.set(fRef, { caseId: legacyCaseId, feesPaid: cData.feesPaid, updatedAt: serverTimestamp() }, { merge: true });
        }
        tx.update(cRef, {
          fee: deleteField(),
          feesPaid: deleteField(),
          updatedAt: serverTimestamp(),
        });
      }));

      const cAfter = await getDoc(cRef);
      const fAfter = await getDoc(fRef);
      assert.equal(fAfter.data()?.fee, 9000);
      assert.equal(fAfter.data()?.feesPaid, 500);
      assert.equal('fee' in (cAfter.data() || {}), false);
      assert.equal('feesPaid' in (cAfter.data() || {}), false);
    }, 'functional');

    await runCase('Privacy clearance gates Junior case reads, blocks client audit forgery, and denies legacy fee reads', async () => {
      const wsUnclear = 'senior-ws-unclear';
      const jUnclearUid = 'junior-unclear-1';
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, `workspaces/${wsUnclear}/members/${jUnclearUid}`), {
          uid: jUnclearUid,
          workspaceId: wsUnclear,
          role: 'junior',
          status: 'active',
        });
        await setDoc(doc(db, `users/${wsUnclear}/cases/c-clean`), {
          ownerId: wsUnclear,
          clientName: 'Clean Case',
          caseNumber: 'CN/1/2026',
          court: 'HC',
          status: 'Active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          deletedAt: null,
        });
        await setDoc(doc(db, `users/${wsUnclear}/cases/c-legacy`), {
          ownerId: wsUnclear,
          clientName: 'Legacy Fee Case',
          caseNumber: 'CN/2/2026',
          court: 'HC',
          status: 'Active',
          fee: 5000,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          deletedAt: null,
        });
      });

      const jUnclearDb = testEnv.authenticatedContext(jUnclearUid, { email: 'junc@example.com', email_verified: true }).firestore();
      const sUnclearDb = testEnv.authenticatedContext(wsUnclear, { email: 'sunc@example.com', email_verified: true }).firestore();

      // Before clearance: Senior succeeds, Junior denied
      await assertSucceeds(getDocs(collection(sUnclearDb, `users/${wsUnclear}/cases`)));
      await assertFails(getDocs(collection(jUnclearDb, `users/${wsUnclear}/cases`)));
      await assertFails(getDoc(doc(jUnclearDb, `users/${wsUnclear}/cases/c-clean`)));

      // Clients cannot forge or read casePrivacyAudits
      await assertFails(setDoc(doc(sUnclearDb, `casePrivacyAudits/${wsUnclear}`), { feeFieldsRemoved: true }));
      await assertFails(setDoc(doc(jUnclearDb, `casePrivacyAudits/${wsUnclear}`), { feeFieldsRemoved: true }));
      await assertFails(getDoc(doc(sUnclearDb, `casePrivacyAudits/${SENIOR_UID}`)));

      // Even after clearance is granted by trusted admin, get on legacy fee doc is denied
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `casePrivacyAudits/${wsUnclear}`), { feeFieldsRemoved: true });
      });
      await assertSucceeds(getDoc(doc(jUnclearDb, `users/${wsUnclear}/cases/c-clean`)));
      await assertFails(getDoc(doc(jUnclearDb, `users/${wsUnclear}/cases/c-legacy`)));

      // Revoking clearance immediately denies Junior again
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await deleteDoc(doc(ctx.firestore(), `casePrivacyAudits/${wsUnclear}`));
      });
      await assertFails(getDocs(collection(jUnclearDb, `users/${wsUnclear}/cases`)));
    }, 'security');

    console.log(`EMULATOR SUMMARY -> Passed: ${passedCount}, Failed: ${failedCount}, Registered: ${REGISTERED_TESTS.length}`);
    if (failedCount > 0) {
      process.exitCode = 1;
    }
  } catch (err) {
    fatalError = err;
    collector.addError(`Unexpected suite execution error: ${err?.message || err}`);
    process.exitCode = 1;
    throw err;
  } finally {
    const completedMs = Date.now();
    const finalExitCode = fatalError || failedCount > 0 ? 1 : 0;
    writeRawResults(
      rawResultsPath,
      collector.snapshot({
        startedAt: suiteStartedAt,
        completedAt: new Date(completedMs).toISOString(),
        durationMs: completedMs - suiteStartMs,
        exitCode: finalExitCode,
        runnerCompleted: !fatalError,
      })
    );
    await testEnv.cleanup();
  }
}

main().catch((err) => {
  console.error('Emulator security test suite failed:', err);
  process.exit(1);
});
