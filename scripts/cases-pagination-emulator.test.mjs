/**
 * Firestore Emulator Integration Suite for Phase 3A.2 Cases Pagination API
 *
 * Strictly isolated from production/staging: uses demo project 'adv-diary-rules-test'.
 * Requires Java JDK (25+ in CI) and Firestore Emulator:
 *   npx firebase emulators:exec --only firestore --project adv-diary-rules-test "node --test scripts/cases-pagination-emulator.test.mjs"
 */

import { diaryCasesQuery } from '../src/lib/diary-queries.mjs';
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  startAfter,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'adv-diary-rules-test';
const PAGE_SIZE = 50;

const SENIOR_A = 'senior-ws-a';
const JUNIOR_A = 'junior-active-a';
const SENIOR_B = 'senior-ws-b';
const OUTSIDER = 'outsider-ws-c';

assert.notEqual(PROJECT_ID, 'adv-diary-100ff');
assert.notEqual(PROJECT_ID, 'adv-diary-staging');

function validateCaseLookupId(caseId) {
  if (typeof caseId !== 'string') {
    throw new Error('Invalid case ID.');
  }
  const trimmed = caseId.trim();
  if (!trimmed || trimmed.includes('/')) {
    throw new Error('Invalid case ID.');
  }
  return trimmed;
}

function assertCursorValid(cursor, expectedScopeKey, expectedCollectionPath) {
  if (!expectedScopeKey || !cursor || cursor.scopeKey !== expectedScopeKey) {
    throw new Error('Pagination cursor belongs to a different workspace. Restart from the first page.');
  }
  const snapshot = cursor.snapshot;
  if (!expectedCollectionPath || !snapshot || typeof snapshot !== 'object') {
    throw new Error('Invalid pagination cursor snapshot. Restart from the first page.');
  }
  if (typeof snapshot.exists === 'function' && !snapshot.exists()) {
    throw new Error('Invalid pagination cursor snapshot. Restart from the first page.');
  }
  const parentPath = snapshot.ref?.parent?.path;
  if (typeof parentPath !== 'string' || parentPath !== expectedCollectionPath) {
    throw new Error('Pagination cursor does not belong to the active workspace cases collection.');
  }
}

async function seedWorkspaceMembership(testEnv, seniorUid, juniorUid) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'casePrivacyAudits', seniorUid), { feeFieldsRemoved: true });
    await setDoc(doc(db, `workspaces/${seniorUid}/members/${juniorUid}`), {
      uid: juniorUid,
      workspaceId: seniorUid,
      role: 'junior',
      status: 'active',
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
  });
}

async function seedSyntheticCases(testEnv, workspaceId, count) {
  if (count === 0) return [];
  const seededIds = [];
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (let start = 0; start < count; start += 400) {
      const batch = writeBatch(db);
      const end = Math.min(start + 400, count);
      for (let i = start; i < end; i += 1) {
        const id = `case-${String(i + 1).padStart(4, '0')}`;
        seededIds.push(id);
        const payload = {
          clientName: `Client ${i + 1}`,
          caseNumber: `CN/${i + 1}/2026`,
          court: 'District Court Latur',
          status: i % 3 === 0 ? 'Closed' : 'Active',
          ownerId: workspaceId,
          members: { [workspaceId]: 'senior' },
          memberIds: [workspaceId],
        };
        // Mix missing optional fields and repeated timestamps to verify documentId() ordering never skips docs.
        if (i % 4 !== 0) {
          payload.createdAt = '2026-01-15T10:00:00.000Z';
        }
        if (i % 5 !== 0) {
          payload.deletedAt = null;
        }
        if (i % 2 === 0) {
          payload.nextHearingDate = '2026-12-28';
        }
        batch.set(doc(db, 'users', workspaceId, 'cases', id), payload);
      }
      await batch.commit();
    }
  });
  return seededIds;
}

async function traverseAllPages(db, workspaceId, scopeKey) {
  const casesCol = collection(db, 'users', workspaceId, 'cases');
  const pages = [];
  const seenIds = [];
  let cursor = null;

  while (true) {
    const constraints = [orderBy(documentId(), 'asc')];
    if (cursor) {
      assertCursorValid(cursor, scopeKey, casesCol.path);
      constraints.push(startAfter(cursor.snapshot));
    }
    constraints.push(limit(PAGE_SIZE));

    const snap = await getDocs(query(casesCol, ...constraints));
    assert.ok(snap.docs.length <= PAGE_SIZE, `Returned ${snap.docs.length} docs, exceeding limit ${PAGE_SIZE}`);
    pages.push(snap.docs.length);

    for (const d of snap.docs) {
      seenIds.push(d.id);
    }

    if (snap.docs.length < PAGE_SIZE) {
      break;
    }

    cursor = {
      scopeKey,
      snapshot: snap.docs[snap.docs.length - 1],
    };
  }

  return { pages, seenIds };
}

let testEnv;

before(async () => {
  const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

const DATASET_EXPECTATIONS = [
  { count: 0, expectedPages: [0] },
  { count: 1, expectedPages: [1] },
  { count: 49, expectedPages: [49] },
  { count: 50, expectedPages: [50, 0] },
  { count: 51, expectedPages: [50, 1] },
  { count: 100, expectedPages: [50, 50, 0] },
  { count: 101, expectedPages: [50, 50, 1] },
];

for (const { count, expectedPages } of DATASET_EXPECTATIONS) {
  test(`pagination: traverses ${count} cases with limit(50) and real QueryDocumentSnapshot cursors`, async () => {
    const seededIds = await seedSyntheticCases(testEnv, SENIOR_A, count);
    // Seed an unrelated workspace to verify isolation during collection traversal.
    await seedSyntheticCases(testEnv, SENIOR_B, 7);

    const seniorDb = testEnv.authenticatedContext(SENIOR_A, {
      email: 'senior-a@example.com',
      email_verified: true,
    }).firestore();

    const { pages, seenIds } = await traverseAllPages(seniorDb, SENIOR_A, `${SENIOR_A}:${SENIOR_A}`);

    assert.deepEqual(pages, expectedPages);
    assert.equal(seenIds.length, count);
    assert.equal(new Set(seenIds).size, count, 'Duplicate document IDs returned across pages');
    assert.deepEqual(seenIds, seededIds, 'Document IDs omitted or out of deterministic ascending order');
  });
}

test('direct lookup: fetches single case, handles missing/legacy docs, rejects invalid IDs, and isolates workspaces', async () => {
  await seedSyntheticCases(testEnv, SENIOR_A, 3);
  await seedSyntheticCases(testEnv, SENIOR_B, 2);

  const seniorADb = testEnv.authenticatedContext(SENIOR_A, {
    email: 'senior-a@example.com',
    email_verified: true,
  }).firestore();

  // Existing legacy-shaped case (case-0001 has omitted createdAt/deletedAt)
  const existingSnap = await getDoc(doc(seniorADb, 'users', SENIOR_A, 'cases', validateCaseLookupId('  case-0001  ')));
  assert.equal(existingSnap.exists(), true);
  assert.equal(existingSnap.id, 'case-0001');
  assert.equal(existingSnap.data().createdAt, undefined);

  // Missing case document
  const missingSnap = await getDoc(doc(seniorADb, 'users', SENIOR_A, 'cases', validateCaseLookupId('does-not-exist')));
  assert.equal(missingSnap.exists(), false);

  // Invalid case IDs rejected before issuing Firestore read
  for (const badId of ['', '   ', 'a/b', 'users/ws/cases/1']) {
    assert.throws(() => validateCaseLookupId(badId), /Invalid case ID/);
  }

  // Cross-workspace direct read denied by Firestore rules
  await assertFails(getDoc(doc(seniorADb, 'users', SENIOR_B, 'cases', 'case-0001')));
});

test('cursor validation: accepts active cases snapshot and rejects cross-workspace, wrong-collection, and malformed cursors', async () => {
  await seedSyntheticCases(testEnv, SENIOR_A, 2);
  await seedSyntheticCases(testEnv, SENIOR_B, 2);

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', SENIOR_A, 'hearings', 'h-1'), {
      caseId: 'case-0001',
      date: '2026-12-28',
      ownerId: SENIOR_A,
    });
  });

  const seniorADb = testEnv.authenticatedContext(SENIOR_A, {
    email: 'senior-a@example.com',
    email_verified: true,
  }).firestore();
  const seniorBDb = testEnv.authenticatedContext(SENIOR_B, {
    email: 'senior-b@example.com',
    email_verified: true,
  }).firestore();

  const expectedPath = `users/${SENIOR_A}/cases`;
  const scopeKeyA = `${SENIOR_A}:${SENIOR_A}`;

  const casesASnap = (await getDocs(query(collection(seniorADb, 'users', SENIOR_A, 'cases'), orderBy(documentId(), 'asc'), limit(1)))).docs[0];
  const casesBSnap = (await getDocs(query(collection(seniorBDb, 'users', SENIOR_B, 'cases'), orderBy(documentId(), 'asc'), limit(1)))).docs[0];
  const hearingASnap = (await getDocs(query(collection(seniorADb, 'users', SENIOR_A, 'hearings'), limit(1)))).docs[0];

  assert.doesNotThrow(() =>
    assertCursorValid({ scopeKey: scopeKeyA, snapshot: casesASnap }, scopeKeyA, expectedPath)
  );

  // Wrong workspace snapshot (even if scopeKey was spoofed to scopeKeyA)
  assert.throws(
    () => assertCursorValid({ scopeKey: scopeKeyA, snapshot: casesBSnap }, scopeKeyA, expectedPath),
    /does not belong to the active workspace cases collection/
  );

  // Wrong collection in the same workspace
  assert.throws(
    () => assertCursorValid({ scopeKey: scopeKeyA, snapshot: hearingASnap }, scopeKeyA, expectedPath),
    /does not belong to the active workspace cases collection/
  );

  // Malformed snapshots
  for (const badSnap of [
    null,
    {},
    { ref: null },
    { exists: () => false, ref: { parent: { path: expectedPath } } },
  ]) {
    assert.throws(
      () => assertCursorValid({ scopeKey: scopeKeyA, snapshot: badSnap }, scopeKeyA, expectedPath),
      /Invalid pagination cursor snapshot|does not belong to the active workspace cases collection/
    );
  }
});

test('security: Senior & Active Junior read permitted workspace cases, outsider denied, and caseFinances stays Senior-only', async () => {
  await seedWorkspaceMembership(testEnv, SENIOR_A, JUNIOR_A);
  await seedSyntheticCases(testEnv, SENIOR_A, 3);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', SENIOR_A, 'caseFinances', 'case-0001'), {
      fee: 15000,
      feesPaid: 5000,
      ownerId: SENIOR_A,
    });
  });

  const seniorDb = testEnv.authenticatedContext(SENIOR_A, {
    email: 'senior-a@example.com',
    email_verified: true,
  }).firestore();
  const juniorDb = testEnv.authenticatedContext(JUNIOR_A, {
    email: 'junior-a@example.com',
    email_verified: true,
  }).firestore();
  const outsiderDb = testEnv.authenticatedContext(OUTSIDER, {
    email: 'outsider@example.com',
    email_verified: true,
  }).firestore();

  // Senior can paginate & read caseFinances
  const seniorPage = await assertSucceeds(
    getDocs(query(collection(seniorDb, 'users', SENIOR_A, 'cases'), orderBy(documentId(), 'asc'), limit(PAGE_SIZE)))
  );
  assert.equal(seniorPage.docs.length, 3);
  await assertSucceeds(getDoc(doc(seniorDb, 'users', SENIOR_A, 'caseFinances', 'case-0001')));

  // Active Junior can paginate permitted workspace cases, but cannot read caseFinances
  const juniorPage = await assertSucceeds(
    getDocs(query(collection(juniorDb, 'users', SENIOR_A, 'cases'), orderBy(documentId(), 'asc'), limit(PAGE_SIZE)))
  );
  assert.equal(juniorPage.docs.length, 3);
  await assertFails(getDoc(doc(juniorDb, 'users', SENIOR_A, 'caseFinances', 'case-0001')));

  // Outsider denied both paginated query and direct lookup
  await assertFails(
    getDocs(query(collection(outsiderDb, 'users', SENIOR_A, 'cases'), orderBy(documentId(), 'asc'), limit(PAGE_SIZE)))
  );
  await assertFails(getDoc(doc(outsiderDb, 'users', SENIOR_A, 'cases', 'case-0001')));
});

test('live diary: keep parents without createdAt so their hearings remain visible', async () => {
  const expected = await seedSyntheticCases(testEnv, SENIOR_A, 9);
  await seedWorkspaceMembership(testEnv, SENIOR_A, JUNIOR_A);
  const parentId = expected[4]; // active and missing createdAt
  await testEnv.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), 'users', SENIOR_A, 'hearings', 'today'), {
      ownerId: SENIOR_A, caseId: parentId, date: '2027-01-01', completed: false,
    });
  });
  for (const uid of [SENIOR_A, JUNIOR_A]) {
    const db = testEnv.authenticatedContext(uid, { email_verified: true }).firestore();
    const cases = await getDocs(diaryCasesQuery(collection(db, 'users', SENIOR_A, 'cases')));
    const hearing = await getDoc(doc(db, 'users', SENIOR_A, 'hearings', 'today'));
    assert.deepEqual(cases.docs.map(d => d.id), expected);
    const parent = cases.docs.find(d => d.id === hearing.data().caseId);
    assert.ok(parent);
    assert.equal(parent.data().createdAt, undefined);
    assert.equal(parent.data().status, 'Active');
  }
});

test('privacy: block legacy fee fields until trusted cleanup, including both list queries', async () => {
  const ws = SENIOR_A;
  const junior = testEnv.authenticatedContext(JUNIOR_A).firestore();
  const senior = testEnv.authenticatedContext(ws).firestore();
  const cases = db => collection(db, 'users', ws, 'cases');
  const audit = db => doc(db, 'casePrivacyAudits', ws);
  const clean = { ownerId: ws, status: 'Active', clientName: 'Synthetic', court: 'Court', caseNumber: '1' };
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'workspaces', ws, 'members', JUNIOR_A), { role: 'junior', status: 'active' });
    await setDoc(doc(cases(db), 'old'), { ...clean, fee: 100 });
    await setDoc(doc(cases(db), 'dated'), { ...clean, createdAt: '2026-01-01', feesPaid: 0 });
  });
  for (const db of [junior, senior]) await assertFails(setDoc(audit(db), { feeFieldsRemoved: true }));
  await assertFails(getDoc(doc(cases(junior), 'old')));
  await assertFails(getDoc(doc(cases(junior), 'dated')));
  await assertFails(getDocs(diaryCasesQuery(cases(junior))));
  await assertFails(getDocs(query(cases(junior), orderBy('createdAt', 'desc'))));
  assert.equal((await getDocs(cases(senior))).size, 2);
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(cases(db), 'old'), clean);
    await setDoc(doc(cases(db), 'dated'), { ...clean, createdAt: '2026-01-01' });
    await setDoc(audit(db), { feeFieldsRemoved: true });
  });
  const rows = await getDocs(diaryCasesQuery(cases(junior)));
  assert.equal(rows.size, 2);
  for (const row of rows.docs) assert.ok(!('fee' in row.data()) && !('feesPaid' in row.data()));
  await assertSucceeds(getDoc(doc(cases(junior), 'old')));
});
