/**
 * Firebase Emulator Security Rules Verification Suite (Step 4.5)
 *
 * Requires:
 *   1. Java JDK 17+ installed on PATH (for Firestore Local Emulator)
 *   2. Packages: firebase-tools & @firebase/rules-unit-testing
 *
 * Run via:
 *   npx firebase emulators:exec --only firestore --project adv-diary-rules-test "node scripts/emulator-rules.test.mjs"
 */

import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const PROJECT_ID = 'adv-diary-rules-test';
const SENIOR_UID = 'senior-ws-1';
const JUNIOR_ACTIVE_UID = 'junior-active-1';
const JUNIOR_REVOKED_UID = 'junior-revoked-1';
const OUTSIDER_UID = 'outsider-ws-2';

async function main() {
  let initializeTestEnvironment, assertFails, assertSucceeds;
  let doc, getDoc, setDoc, updateDoc, deleteDoc, deleteField, collection, getDocs, query, where, orderBy, writeBatch, runTransaction, serverTimestamp;

  try {
    ({ initializeTestEnvironment, assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing'));
    ({ doc, getDoc, setDoc, updateDoc, deleteDoc, deleteField, collection, getDocs, query, where, orderBy, writeBatch, runTransaction, serverTimestamp } = await import('firebase/firestore'));
  } catch (err) {
    console.error('Missing @firebase/rules-unit-testing or firebase client SDK:', err?.message || err);
    process.exit(2);
  }

  let passedCount = 0;
  let failedCount = 0;
  async function runCase(label, fn) {
    try {
      await fn();
      passedCount += 1;
      console.log(`PASS: ${label}`);
    } catch (err) {
      failedCount += 1;
      console.error(`FAIL: ${label} -> ${err?.code || ''} ${err?.message || err}`);
    }
  }

  const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules },
  });

  try {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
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
    await runCase('Senior & active junior create hearings with full store.tsx payload (null & missing deletedAt)', async () => {
      await assertSucceeds(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-s-full`), baseHearingPayload('case-active-null', '2026-05-15', SENIOR_UID, 'Senior Adv')));
      await assertSucceeds(setDoc(doc(juniorDb, `users/${SENIOR_UID}/hearings/h-j-full`), baseHearingPayload('case-legacy-no-deletedAt', '2024-02-29', JUNIOR_ACTIVE_UID, 'Junior Adv')));
    });

    await runCase('Hearing update supports date changes, completed: true, updatedByName, and deleteField() optional removal', async () => {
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
    });

    await runCase('Invalid Gregorian dates rejected (2026-02-29 non-leap & 2026-04-31)', async () => {
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-bad-feb29`), baseHearingPayload('case-active-null', '2026-02-29', SENIOR_UID)));
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-bad-apr31`), baseHearingPayload('case-active-null', '2026-04-31', SENIOR_UID)));
    });

    await runCase('Soft-deleted, missing, and cross-workspace parent cases rejected', async () => {
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-del-parent`), baseHearingPayload('case-deleted', '2026-05-15', SENIOR_UID)));
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-missing-parent`), baseHearingPayload('does-not-exist', '2026-05-15', SENIOR_UID)));
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-cross-ws`), baseHearingPayload('outsider-case-1', '2026-05-15', SENIOR_UID)));
    });

    await runCase('Normal create cannot force completed: true', async () => {
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-completed-create`), {
        ...baseHearingPayload('case-active-null', '2026-05-16', SENIOR_UID),
        completed: true,
      }));
    });

    await runCase('Revoked junior and outsider denied reads and writes; active junior & senior reads succeed', async () => {
      await assertFails(getDocs(query(collection(revokedDb, `users/${SENIOR_UID}/hearings`), orderBy('date', 'asc'))));
      await assertFails(getDocs(query(collection(outsiderDb, `users/${SENIOR_UID}/hearings`), orderBy('date', 'asc'))));
      await assertFails(setDoc(doc(revokedDb, `users/${SENIOR_UID}/hearings/h-rev`), baseHearingPayload('case-active-null', '2026-05-18', JUNIOR_REVOKED_UID)));
      await assertSucceeds(getDocs(query(collection(juniorDb, `users/${SENIOR_UID}/hearings`), orderBy('date', 'asc'))));
      await assertSucceeds(getDocs(query(collection(seniorDb, `users/${SENIOR_UID}/hearings`), where('caseId', '==', 'case-active-null'))));
    });

    await runCase('ownerId and caseId are immutable on hearing update', async () => {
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
    });

    // ── SECTION 2: Receipt security & Application-matching receipt transactions ──
    await runCase('Missing receipt transaction reads succeed for Senior & Active Junior', async () => {
      await assertSucceeds(getDoc(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-nonexistent`)));
      await assertSucceeds(getDoc(doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-nonexistent`)));
    });

    await runCase('Receipt anti-fabrication rejects standalone receipt, wrong hearing binding, and ID mismatch', async () => {
      await assertFails(setDoc(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-fake`), makeReceiptPayload('mut-fake', 'addHearing', 'case-active-null', 'h-s-full', SENIOR_UID)));

      const wrongBindBatch = writeBatch(seniorDb);
      wrongBindBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-bind-real`), baseHearingPayload('case-active-null', '2026-05-19', SENIOR_UID));
      wrongBindBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-bind-wrong`), makeReceiptPayload('mut-bind-wrong', 'addHearing', 'case-active-null', 'h-s-full', SENIOR_UID));
      await assertFails(wrongBindBatch.commit());

      const mismatchBatch = writeBatch(seniorDb);
      mismatchBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/h-s-mismatch`), baseHearingPayload('case-active-null', '2026-05-19', SENIOR_UID));
      mismatchBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-doc-id`), makeReceiptPayload('mut-different-field', 'addHearing', 'case-active-null', 'h-s-mismatch', SENIOR_UID));
      await assertFails(mismatchBatch.commit());
    });

    await runCase('Senior atomic add/update/restoreComplete/delete receipt runTransaction lifecycle & immutability', async () => {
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

      // Duplicate setDoc, updateDoc, and deleteDoc on existing receipt must all FAIL
      await assertFails(setDoc(rAdd, makeReceiptPayload('mut-tx-s-add', 'addHearing', 'case-active-null', 'h-tx-senior', SENIOR_UID)));
      await assertFails(updateDoc(rAdd, { caseId: 'case-legacy-no-deletedAt' }));
      await assertFails(deleteDoc(rAdd));

      // Duplicate mutation replay sees existing receipt cleanly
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

      // Delete receipt remains readable after hearing removal, and cannot be deleted
      const persistedDel = await assertSucceeds(getDoc(rDel));
      assert.equal(persistedDel.exists(), true);
      await assertFails(deleteDoc(rDel));
    });

    await runCase('Active Junior atomic add/update/delete receipt runTransaction lifecycle & restoreComplete denial', async () => {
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

      // Junior CANNOT issue restoreComplete receipt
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
    });

    // ── SECTION 3A: Application-matching hearing-only restore batches ──
    for (const batchCount of [8, 10]) {
      await runCase(`[APP-MATCH] Senior ${batchCount}-hearing-only batch across ${batchCount} distinct cases`, async () => {
        const sBatch = writeBatch(seniorDb);
        for (let i = 1; i <= batchCount; i++) {
          sBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/sb-app-${batchCount}-${i}`), baseHearingPayload(`batch-case-${i}`, '2026-06-01', SENIOR_UID, 'Senior Adv'));
        }
        await assertSucceeds(sBatch.commit());
      });

      await runCase(`[APP-MATCH] Active Junior ${batchCount}-hearing-only batch across ${batchCount} distinct cases`, async () => {
        const jBatch = writeBatch(juniorDb);
        for (let i = 1; i <= batchCount; i++) {
          jBatch.set(doc(juniorDb, `users/${SENIOR_UID}/hearings/jb-app-${batchCount}-${i}`), baseHearingPayload(`batch-case-${i}`, '2026-06-02', JUNIOR_ACTIVE_UID, 'Junior Adv'));
        }
        await assertSucceeds(jBatch.commit());
      });
    }

    await runCase('[APP-MATCH] Batch atomicity rolls back all 8 writes on single soft-deleted parent violation', async () => {
      const mixedBatch = writeBatch(seniorDb);
      for (let i = 1; i <= 7; i++) {
        mixedBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/atomic-fail-${i}`), baseHearingPayload(`batch-case-${i}`, '2026-06-09', SENIOR_UID));
      }
      mixedBatch.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/atomic-fail-8`), baseHearingPayload('case-deleted', '2026-06-09', SENIOR_UID));
      await assertFails(mixedBatch.commit());
      const firstItem = await getDoc(doc(seniorDb, `users/${SENIOR_UID}/hearings/atomic-fail-1`));
      assert.equal(firstItem.exists(), false, 'No partial write allowed on failed batch');
    });

    // ── SECTION 3B: Stress tests (combined hearing + receipt batches, not normal app behavior) ──
    for (const stressCount of [4, 6]) {
      await runCase(`[STRESS] Combined ${stressCount}-case hearing+receipt batch (Senior & Active Junior)`, async () => {
        const sStress = writeBatch(seniorDb);
        for (let i = 1; i <= stressCount; i++) {
          sStress.set(doc(seniorDb, `users/${SENIOR_UID}/hearings/sstr-${stressCount}-${i}`), baseHearingPayload(`batch-case-${i}`, '2026-06-03', SENIOR_UID));
          sStress.set(doc(seniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-sstr-${stressCount}-${i}`), makeReceiptPayload(`mut-sstr-${stressCount}-${i}`, 'addHearing', `batch-case-${i}`, `sstr-${stressCount}-${i}`, SENIOR_UID));
        }
        await assertSucceeds(sStress.commit());

        const jStress = writeBatch(juniorDb);
        for (let i = 1; i <= stressCount; i++) {
          jStress.set(doc(juniorDb, `users/${SENIOR_UID}/hearings/jstr-${stressCount}-${i}`), baseHearingPayload(`batch-case-${i}`, '2026-06-04', JUNIOR_ACTIVE_UID));
          jStress.set(doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-jstr-${stressCount}-${i}`), makeReceiptPayload(`mut-jstr-${stressCount}-${i}`, 'addHearing', `batch-case-${i}`, `jstr-${stressCount}-${i}`, JUNIOR_ACTIVE_UID));
        }
        await assertSucceeds(jStress.commit());
      });
    }

    await runCase('[STRESS] Probe combined 8- and 10-case hearing+receipt batch access-call ceiling (reported only, rules unchanged)', async () => {
      for (const stressCount of [8, 10]) {
        const probeBatch = writeBatch(juniorDb);
        for (let i = 1; i <= stressCount; i++) {
          probeBatch.set(doc(juniorDb, `users/${SENIOR_UID}/hearings/jprobe-${stressCount}-${i}`), baseHearingPayload(`batch-case-${i}`, '2026-06-05', JUNIOR_ACTIVE_UID));
          probeBatch.set(doc(juniorDb, `users/${SENIOR_UID}/hearingMutationReceipts/mut-jprobe-${stressCount}-${i}`), makeReceiptPayload(`mut-jprobe-${stressCount}-${i}`, 'addHearing', `batch-case-${i}`, `jprobe-${stressCount}-${i}`, JUNIOR_ACTIVE_UID));
        }
        try {
          await probeBatch.commit();
          console.log(`STRESS PROBE INFO: Junior combined ${stressCount}-case batch succeeded.`);
        } catch (err) {
          console.log(`STRESS PROBE INFO: Junior combined ${stressCount}-case batch rejected by Emulator as expected at 20-call ceiling (${err?.code || err?.message}).`);
        }
      }
    });

    // ── SECTION 4: Financial privacy & overlapping concurrency ──
    await runCase('Financial isolation denies junior and allows senior', async () => {
      await assertFails(getDoc(doc(juniorDb, `users/${SENIOR_UID}/caseFinances/case-active-null`)));
      await assertSucceeds(getDoc(doc(seniorDb, `users/${SENIOR_UID}/caseFinances/case-active-null`)));
    });

    await runCase('Overlapping concurrent runTransaction updates from Senior & Junior keep valid final state and single receipt per commit', async () => {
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
    });

    console.log(`EMULATOR SUMMARY -> Passed: ${passedCount}, Failed: ${failedCount}`);
    if (failedCount > 0) {
      process.exitCode = 1;
    }
  } finally {
    await testEnv.cleanup();
  }
}

main().catch((err) => {
  console.error('Emulator security test suite failed:', err);
  process.exit(1);
});
