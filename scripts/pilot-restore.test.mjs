import test from 'node:test';
import assert from 'node:assert/strict';
import {
  restoreSnapshotToEmulator,
  validateBackupArchive,
  validateEmulatorTarget,
} from './pilot-restore.mjs';

function makeSyntheticArchive() {
  const src = 'adv-diary-100ff';
  const prefix = `projects/${src}/databases/(default)/documents/`;
  const documents = {
    [`${prefix}workspaces/ws-1`]: {
      name: `${prefix}workspaces/ws-1`,
      fields: { ownerId: { stringValue: 'ws-1' }, ownerName: { stringValue: 'Senior' } },
    },
    [`${prefix}userWorkspaces/ws-1`]: {
      name: `${prefix}userWorkspaces/ws-1`,
      fields: { workspaceId: { stringValue: 'ws-1' }, role: { stringValue: 'senior' } },
    },
    [`${prefix}users/ws-1/cases/c-1`]: {
      name: `${prefix}users/ws-1/cases/c-1`,
      fields: {
        clientName: { stringValue: 'Synthetic Client' },
        status: { stringValue: 'Active' },
        deletedAt: { nullValue: null },
        createdAt: { timestampValue: '2026-12-20T00:00:00.000Z' },
      },
    },
    [`${prefix}users/ws-1/hearings/h-1`]: {
      name: `${prefix}users/ws-1/hearings/h-1`,
      fields: {
        caseId: { stringValue: 'c-1' },
        date: { stringValue: '2026-12-22' },
        completed: { booleanValue: false },
      },
    },
    [`${prefix}users/ws-1/caseFinances/c-1`]: {
      name: `${prefix}users/ws-1/caseFinances/c-1`,
      fields: {
        fee: { integerValue: '15000' },
        feesPaid: { doubleValue: 5000.5 },
      },
    },
    [`${prefix}users/ws-2/cases/c-2`]: {
      name: `${prefix}users/ws-2/cases/c-2`,
      fields: {
        clientName: { stringValue: 'Other Workspace Client' },
        status: { stringValue: 'Closed' },
      },
    },
  };
  return JSON.stringify({
    project: src,
    readTime: '2026-12-21T19:21:36Z',
    counts: { cases: 2, hearings: 1, caseFinances: 1 },
    documents,
  });
}

test('pilot-restore: enforces loopback emulator, demo-* project, and blocks prod/staging', () => {
  assert.throws(
    () => validateEmulatorTarget({ projectId: 'adv-diary-100ff', emulatorHost: '127.0.0.1:8080' }),
    /Refusing non-emulator/
  );
  assert.throws(
    () => validateEmulatorTarget({ projectId: 'adv-diary-staging', emulatorHost: '127.0.0.1:8080' }),
    /Refusing non-emulator/
  );
  assert.throws(
    () => validateEmulatorTarget({ projectId: 'demo-advdiary', emulatorHost: 'firestore.googleapis.com:443' }),
    /loopback/
  );
  assert.doesNotThrow(() =>
    validateEmulatorTarget({ projectId: 'demo-advdiary', emulatorHost: '127.0.0.1:8080' })
  );
});

test('pilot-restore: rejects corrupted, truncated, malformed, and unknown-collection archives', () => {
  assert.throws(() => validateBackupArchive('{"project":'), /Corrupted or truncated/);
  assert.throws(() => validateBackupArchive('{}'), /missing source project/);
  assert.throws(
    () =>
      validateBackupArchive(
        JSON.stringify({
          project: 'adv-diary-100ff',
          readTime: '2026-12-21T00:00:00Z',
          counts: { cases: 0 },
          documents: {
            'projects/adv-diary-100ff/databases/(default)/documents/unknownCol/doc1': {
              name: 'projects/adv-diary-100ff/databases/(default)/documents/unknownCol/doc1',
              fields: {},
            },
          },
        })
      ),
    /Disallowed collection/
  );
});

test('pilot-restore: preserves types, enforces workspace isolation, dry-run, and idempotency', async () => {
  const rawJson = makeSyntheticArchive();

  // Dry-run performs zero writes
  let fetchCalls = 0;
  const dryReport = await restoreSnapshotToEmulator({
    rawJson,
    targetProject: 'demo-advdiary',
    emulatorHost: '127.0.0.1:8080',
    dryRun: true,
    fetchImpl: async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(fetchCalls, 0);
  assert.equal(dryReport.restored, 6);

  // Stateful mock emulator store to test restore + workspace isolation + idempotent re-run
  const store = new Map();
  const mockFetch = async (url, init = {}) => {
    const key = String(url);
    if (init.method === 'GET') {
      return store.has(key)
        ? new Response(JSON.stringify({ fields: store.get(key) }), { status: 200 })
        : new Response('{}', { status: 404 });
    }
    if (init.method === 'PATCH') {
      const body = JSON.parse(init.body);
      store.set(key, body.fields);
      return new Response(JSON.stringify({ fields: body.fields }), { status: 200 });
    }
    return new Response('{}', { status: 400 });
  };

  // Restore only ws-1 (ws-2 must be excluded)
  const firstRun = await restoreSnapshotToEmulator({
    rawJson,
    targetProject: 'demo-advdiary',
    emulatorHost: '127.0.0.1:8080',
    workspaceId: 'ws-1',
    fetchImpl: mockFetch,
  });
  assert.equal(firstRun.totalCandidates, 5);
  assert.equal(firstRun.restored, 5);
  assert.equal(firstRun.skippedExisting, 0);
  assert.equal(store.size, 5);
  assert.equal(
    store.get('http://127.0.0.1:8080/v1/projects/demo-advdiary/databases/(default)/documents/users/ws-1/caseFinances/c-1')
      .feesPaid.doubleValue,
    5000.5
  );

  // Idempotent second run skips all 5 existing docs without overwriting
  const secondRun = await restoreSnapshotToEmulator({
    rawJson,
    targetProject: 'demo-advdiary',
    emulatorHost: '127.0.0.1:8080',
    workspaceId: 'ws-1',
    fetchImpl: mockFetch,
  });
  assert.equal(secondRun.restored, 0);
  assert.equal(secondRun.skippedExisting, 5);
});
