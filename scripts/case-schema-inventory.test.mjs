/**
 * Focused Tests for Phase 3A.3 Gate 1 Read-Only Case Schema Inventory
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  assertInventoryProjectAllowed,
  buildInventoryReport,
  buildStagingFirestoreCollectionRestUrl,
  classifyCaseRecord,
  classifyHearingRecord,
  decodeFirestoreRestDocument,
  fetchStagingCollectionViaRest,
  parseAndValidateInventoryArgs,
  resolveAndVerifyStagingInventoryCredential,
  STAGING_INVENTORY_SERVICE_ACCOUNT,
} from './case-schema-inventory-lib.mjs';
import { fetchWorkspaceDocsViaStagingAdmin } from './case-schema-inventory.mjs';
import { verifyAdminCredentialPrincipal } from './rollback-lib.mjs';

function makeTimestampLike(iso) {
  const dt = new Date(iso);
  return {
    seconds: Math.floor(dt.getTime() / 1000),
    nanoseconds: 0,
    toDate: () => dt,
  };
}

test('gate1: blocks production project adv-diary-100ff and allows staging/demo projects', () => {
  assert.throws(() => assertInventoryProjectAllowed('adv-diary-100ff'), /Refusing to run Gate 1/);
  assert.throws(() => assertInventoryProjectAllowed('adv-diary-100ff', { emulator: true }), /Refusing to run Gate 1/);
  assert.throws(() => assertInventoryProjectAllowed('unknown-project'), /strictly allowlisted to 'adv-diary-staging'/);
  assert.throws(() => assertInventoryProjectAllowed(''), /Missing --project/);
  assert.equal(assertInventoryProjectAllowed('adv-diary-staging'), 'adv-diary-staging');
  assert.equal(assertInventoryProjectAllowed('adv-diary-rules-test', { emulator: true }), 'adv-diary-rules-test');
  assert.equal(assertInventoryProjectAllowed('demo-advdiary', { emulator: true }), 'demo-advdiary');
});

test('gate1.1: enforces --dry-run, strict staging/emulator isolation, and principal requirements', () => {
  // Missing --dry-run rejected
  assert.throws(
    () =>
      parseAndValidateInventoryArgs(
        ['--project', 'adv-diary-staging', '--workspace', 'ws-1', '--expected-principal', 'reader@adv-diary-staging.iam.gserviceaccount.com', '--out', 'out.ndjson'],
        {}
      ),
    /--dry-run flag is required/
  );

  // Unknown project rejected
  assert.throws(
    () =>
      parseAndValidateInventoryArgs(
        ['--dry-run', '--project', 'random-project', '--workspace', 'ws-1', '--expected-principal', 'reader@example.com', '--out', 'out.ndjson'],
        {}
      ),
    /strictly allowlisted to 'adv-diary-staging'/
  );

  // Staging without --expected-principal rejected
  assert.throws(
    () =>
      parseAndValidateInventoryArgs(
        ['--dry-run', '--project', 'adv-diary-staging', '--workspace', 'ws-1', '--out', 'out.ndjson'],
        {}
      ),
    /--expected-principal/
  );

  // Emulator mode rejects missing FIRESTORE_EMULATOR_HOST and rejects staging/prod projects
  assert.throws(
    () =>
      parseAndValidateInventoryArgs(
        ['--dry-run', '--emulator', '--project', 'adv-diary-rules-test', '--workspace', 'ws-1', '--out', 'out.ndjson'],
        {}
      ),
    /FIRESTORE_EMULATOR_HOST/
  );
  assert.throws(
    () =>
      parseAndValidateInventoryArgs(
        ['--dry-run', '--emulator', '--project', 'adv-diary-staging', '--workspace', 'ws-1', '--out', 'out.ndjson'],
        { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }
      ),
    /dedicated test project ID/
  );

  // Live staging rejects FIRESTORE_EMULATOR_HOST being set
  assert.throws(
    () =>
      parseAndValidateInventoryArgs(
        ['--dry-run', '--project', 'adv-diary-staging', '--workspace', 'ws-1', '--expected-principal', 'reader@adv-diary-staging.iam.gserviceaccount.com', '--out', 'out.ndjson'],
        { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }
      ),
    /Inconsistent configuration/
  );

  // Valid staging & emulator configs succeed
  const stagingOpts = parseAndValidateInventoryArgs(
    [
      '--dry-run',
      '--project',
      'adv-diary-staging',
      '--workspace',
      'ws-1',
      '--expected-principal',
      STAGING_INVENTORY_SERVICE_ACCOUNT.toUpperCase(),
      '--expected-source-principal',
      'Operator@example.com',
      '--out',
      'out.ndjson',
    ],
    {}
  );
  assert.equal(stagingOpts.projectId, 'adv-diary-staging');
  assert.equal(stagingOpts.expectedPrincipal, STAGING_INVENTORY_SERVICE_ACCOUNT);
  assert.equal(stagingOpts.impersonateServiceAccount, STAGING_INVENTORY_SERVICE_ACCOUNT);
  assert.equal(stagingOpts.expectedSourcePrincipal, 'operator@example.com');

  // Non-inventory principal rejected for live staging
  assert.throws(
    () =>
      parseAndValidateInventoryArgs(
        [
          '--dry-run',
          '--project',
          'adv-diary-staging',
          '--workspace',
          'ws-1',
          '--expected-principal',
          'other-sa@adv-diary-staging.iam.gserviceaccount.com',
          '--expected-source-principal',
          'operator@example.com',
          '--out',
          'out.ndjson',
        ],
        {}
      ),
    /advdiary-schema-inventory@adv-diary-staging\.iam\.gserviceaccount\.com/
  );

  // Missing, empty, whitespace, or malformed --expected-source-principal rejected for live staging
  for (const extraArgs of [
    [],
    ['--expected-source-principal', ''],
    ['--expected-source-principal', '   '],
    ['--expected-source-principal', 'not-an-email'],
    ['--expected-source-principal', 'bad@domain'],
  ]) {
    assert.throws(
      () =>
        parseAndValidateInventoryArgs(
          [
            '--dry-run',
            '--project',
            'adv-diary-staging',
            '--workspace',
            'ws-1',
            '--expected-principal',
            STAGING_INVENTORY_SERVICE_ACCOUNT,
            ...extraArgs,
            '--out',
            'out.ndjson',
          ],
          {}
        ),
      /Invalid or missing --expected-source-principal/
    );
  }

  const emuOpts = parseAndValidateInventoryArgs(
    ['--dry-run', '--emulator', '--project', 'adv-diary-rules-test', '--workspace', 'ws-1', '--out', 'out.ndjson'],
    { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }
  );
  assert.equal(emuOpts.emulator, true);
  assert.equal(emuOpts.emulatorHost, '127.0.0.1:8080');
});

test('gate1.1: verifies staging principal via tokeninfo and rejects mismatches before Firestore reads', async () => {
  const fakeCred = {
    getAccessToken: async () => ({ access_token: 'fake-token', expires_in: 3600 }),
  };
  const okFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      email: 'staging-reader@adv-diary-staging.iam.gserviceaccount.com',
      email_verified: true,
      sub: '12345',
    }),
  });

  const verified = await verifyAdminCredentialPrincipal({
    credential: fakeCred,
    targetEnv: 'staging',
    expectedProjectId: 'adv-diary-staging',
    expectedPrincipal: 'staging-reader@adv-diary-staging.iam.gserviceaccount.com',
    env: {},
    fetchFn: okFetch,
  });
  assert.equal(verified.verified, true);
  assert.equal(verified.principal, 'staging-reader@adv-diary-staging.iam.gserviceaccount.com');

  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: fakeCred,
        targetEnv: 'staging',
        expectedProjectId: 'adv-diary-staging',
        expectedPrincipal: 'other-account@adv-diary-staging.iam.gserviceaccount.com',
        env: {},
        fetchFn: okFetch,
      }),
    /principal mismatch/i
  );
});

test('gate1.1+: fetchWorkspaceDocsViaStagingAdmin wires sourceClient -> Impersonated and blocks bad source/target/permissions before Firestore reads', async () => {
  function makeDeps({
    sourceToken = 'src-tok',
    sourceEmail = 'operator@example.com',
    sourceEmailVerified = true,
    targetToken = 'imp-tok',
    targetEmail = STAGING_INVENTORY_SERVICE_ACCOUNT,
    impersonationError = null,
  } = {}) {
    let googleAuthCalls = 0;
    let firestoreReads = 0;
    let capturedImpersonatedOpts = null;

    class FakeGoogleAuth {
      constructor() {
        googleAuthCalls += 1;
      }
      async getClient() {
        return {
          async getAccessToken() {
            return { token: sourceToken };
          },
        };
      }
    }

    class FakeImpersonated {
      constructor(opts) {
        capturedImpersonatedOpts = opts;
        this.credentials = { expiry_date: Date.now() + 3600_000 };
      }
      async getAccessToken() {
        if (impersonationError) throw impersonationError;
        return { token: targetToken };
      }
    }

    const fetchFn = async (url, init) => {
      if (String(url).includes('oauth2.googleapis.com/tokeninfo')) {
        const params = new URLSearchParams(init?.body || '');
        const tok = params.get('access_token');
        if (tok === sourceToken) {
          const body = { email_verified: sourceEmailVerified, sub: 'src-sub' };
          if (sourceEmail !== null) body.email = sourceEmail;
          return {
            ok: true,
            status: 200,
            json: async () => body,
          };
        }
        if (tok === targetToken) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ email: targetEmail, email_verified: true, sub: 'tgt-sub' }),
          };
        }
        return { ok: false, status: 400, json: async () => ({ error: 'invalid_token' }) };
      }

      if (String(url).startsWith('https://firestore.googleapis.com/v1/')) {
        firestoreReads += 1;
        assert.equal(init?.method, 'GET');
        assert.equal(init?.headers?.Authorization, `Bearer ${targetToken}`);
        const parsed = new URL(String(url));
        if (parsed.pathname.endsWith('/cases')) {
          if (!parsed.searchParams.get('pageToken')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                documents: [
                  {
                    name: 'projects/adv-diary-staging/databases/(default)/documents/users/ws-test/cases/c-1',
                    fields: {
                      ownerId: { stringValue: 'ws-test' },
                      status: { stringValue: 'Active' },
                      deletedAt: { nullValue: null },
                      nextHearingDate: { nullValue: null },
                      createdAt: { timestampValue: '2026-01-01T00:00:00.000Z' },
                    },
                  },
                ],
                nextPageToken: 'page-2',
              }),
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              documents: [
                {
                  name: 'projects/adv-diary-staging/databases/(default)/documents/users/ws-test/cases/c-2',
                  fields: {
                    ownerId: { stringValue: 'ws-test' },
                    status: { stringValue: 'Active' },
                    createdAt: { stringValue: '2026-02-01T00:00:00.000Z' },
                  },
                },
              ],
            }),
          };
        }
        if (parsed.pathname.endsWith('/hearings')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              documents: [
                {
                  name: 'projects/adv-diary-staging/databases/(default)/documents/users/ws-test/hearings/h-1',
                  fields: {
                    caseId: { stringValue: 'c-2' },
                    date: { stringValue: '2026-12-30' },
                    completed: { booleanValue: false },
                  },
                },
              ],
            }),
          };
        }
      }

      throw new Error(`Unexpected URL in mock fetchFn: ${url}`);
    };

    return {
      deps: { GoogleAuth: FakeGoogleAuth, Impersonated: FakeImpersonated, fetchFn, env: {} },
      getStats: () => ({ googleAuthCalls, firestoreReads, capturedImpersonatedOpts }),
    };
  }

  // 1. Happy path: exact sourceClient + targetPrincipal + ImpersonatedCtor -> paginated REST GET reads
  const ok = makeDeps();
  const res = await fetchWorkspaceDocsViaStagingAdmin({
    projectId: 'adv-diary-staging',
    workspaceId: 'ws-test',
    expectedPrincipal: STAGING_INVENTORY_SERVICE_ACCOUNT,
    impersonateServiceAccount: STAGING_INVENTORY_SERVICE_ACCOUNT,
    expectedSourcePrincipal: 'operator@example.com',
    deps: ok.deps,
  });
  assert.equal(res.cases.length, 2);
  assert.equal(res.hearings.length, 1);
  assert.equal(res.cases[0].id, 'c-1');
  assert.equal(typeof res.cases[0].data.createdAt.toDate, 'function');
  assert.equal(typeof res.cases[1].data.createdAt, 'string');
  assert.equal(ok.getStats().firestoreReads, 3);
  assert.equal(ok.getStats().capturedImpersonatedOpts.targetPrincipal, STAGING_INVENTORY_SERVICE_ACCOUNT);

  // 2. Incorrect source identity (e.g., VM default SA instead of operator) fails BEFORE Firestore read
  const badSrc = makeDeps({ sourceEmail: 'vm-default@developer.gserviceaccount.com' });
  await assert.rejects(
    () =>
      fetchWorkspaceDocsViaStagingAdmin({
        projectId: 'adv-diary-staging',
        workspaceId: 'ws-test',
        expectedPrincipal: STAGING_INVENTORY_SERVICE_ACCOUNT,
        impersonateServiceAccount: STAGING_INVENTORY_SERVICE_ACCOUNT,
        expectedSourcePrincipal: 'operator@example.com',
        deps: badSrc.deps,
      }),
    /principal mismatch/i
  );
  assert.equal(badSrc.getStats().firestoreReads, 0);

  // 3. Incorrect target identity returned by tokeninfo fails BEFORE Firestore read
  const badTgt = makeDeps({ targetEmail: 'wrong-sa@adv-diary-staging.iam.gserviceaccount.com' });
  await assert.rejects(
    () =>
      fetchWorkspaceDocsViaStagingAdmin({
        projectId: 'adv-diary-staging',
        workspaceId: 'ws-test',
        expectedPrincipal: STAGING_INVENTORY_SERVICE_ACCOUNT,
        impersonateServiceAccount: STAGING_INVENTORY_SERVICE_ACCOUNT,
        expectedSourcePrincipal: 'operator@example.com',
        deps: badTgt.deps,
      }),
    /principal mismatch/i
  );
  assert.equal(badTgt.getStats().firestoreReads, 0);

  // 4. Missing impersonation permissions (403 PERMISSION_DENIED) fails BEFORE Firestore read
  const noPerm = makeDeps({
    impersonationError: new Error("Permission 'iam.serviceAccounts.getAccessToken' denied on resource"),
  });
  await assert.rejects(
    () =>
      fetchWorkspaceDocsViaStagingAdmin({
        projectId: 'adv-diary-staging',
        workspaceId: 'ws-test',
        expectedPrincipal: STAGING_INVENTORY_SERVICE_ACCOUNT,
        impersonateServiceAccount: STAGING_INVENTORY_SERVICE_ACCOUNT,
        expectedSourcePrincipal: 'operator@example.com',
        deps: noPerm.deps,
      }),
    /iam\.serviceAccounts\.getAccessToken/
  );
  assert.equal(noPerm.getStats().firestoreReads, 0);

  // 5. Missing/empty/malformed expectedSourcePrincipal fails inside resolveAndVerifyStagingInventoryCredential BEFORE GoogleAuth
  for (const badSource of [undefined, '', '   ', 'operator']) {
    const preAuth = makeDeps();
    await assert.rejects(
      () =>
        resolveAndVerifyStagingInventoryCredential({
          projectId: 'adv-diary-staging',
          expectedPrincipal: STAGING_INVENTORY_SERVICE_ACCOUNT,
          expectedSourcePrincipal: badSource,
          GoogleAuthCtor: preAuth.deps.GoogleAuth,
          ImpersonatedCtor: preAuth.deps.Impersonated,
          fetchFn: preAuth.deps.fetchFn,
          env: {},
        }),
      /Invalid or missing --expected-source-principal|Live staging inventory requires --expected-source-principal/
    );
    assert.equal(preAuth.getStats().googleAuthCalls, 0);
  }

  // 6. Missing tokeninfo email on source ADC fails BEFORE Firestore read
  const missingEmail = makeDeps({ sourceEmail: null });
  await assert.rejects(
    () =>
      fetchWorkspaceDocsViaStagingAdmin({
        projectId: 'adv-diary-staging',
        workspaceId: 'ws-test',
        expectedPrincipal: STAGING_INVENTORY_SERVICE_ACCOUNT,
        expectedSourcePrincipal: 'operator@example.com',
        deps: missingEmail.deps,
      }),
    /email/i
  );
  assert.equal(missingEmail.getStats().firestoreReads, 0);

  // 7. Unverified email on source ADC fails BEFORE Firestore read
  const unverifiedEmail = makeDeps({ sourceEmailVerified: false });
  await assert.rejects(
    () =>
      fetchWorkspaceDocsViaStagingAdmin({
        projectId: 'adv-diary-staging',
        workspaceId: 'ws-test',
        expectedPrincipal: STAGING_INVENTORY_SERVICE_ACCOUNT,
        expectedSourcePrincipal: 'operator@example.com',
        deps: unverifiedEmail.deps,
      }),
    /verified|email_verified/i
  );
  assert.equal(unverifiedEmail.getStats().firestoreReads, 0);
});

test('gate1: REST URL allowlist permits only cases/hearings on adv-diary-staging and rejects writes/other paths', async () => {
  assert.match(
    buildStagingFirestoreCollectionRestUrl({
      projectId: 'adv-diary-staging',
      workspaceId: 'ws-1',
      collectionName: 'cases',
    }),
    /^https:\/\/firestore\.googleapis\.com\/v1\/projects\/adv-diary-staging\/databases\/\(default\)\/documents\/users\/ws-1\/cases\?/
  );
  assert.throws(
    () =>
      buildStagingFirestoreCollectionRestUrl({
        projectId: 'adv-diary-100ff',
        workspaceId: 'ws-1',
        collectionName: 'cases',
      }),
    /REST Firestore access blocked/
  );
  for (const disallowedCol of ['caseFinances', 'caseActivity', 'members', 'workspaces']) {
    assert.throws(
      () =>
        buildStagingFirestoreCollectionRestUrl({
          projectId: 'adv-diary-staging',
          workspaceId: 'ws-1',
          collectionName: disallowedCol,
        }),
      /not permitted/
    );
  }

  // Repeated nextPageToken guard prevents infinite pagination loops
  await assert.rejects(
    () =>
      fetchStagingCollectionViaRest({
        projectId: 'adv-diary-staging',
        workspaceId: 'ws-1',
        collectionName: 'cases',
        getAccessToken: async () => ({ access_token: 'tok' }),
        fetchFn: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ documents: [], nextPageToken: 'stuck-token' }),
        }),
      }),
    /stalled on repeated pageToken/
  );

  // REST decoder preserves nested map/array/numeric/null/Timestamp values
  const decoded = decodeFirestoreRestDocument({
    name: 'projects/adv-diary-staging/databases/(default)/documents/users/ws-1/cases/doc-1',
    fields: {
      fee: { integerValue: '15000' },
      deletedAt: { nullValue: null },
      memberIds: { arrayValue: { values: [{ stringValue: 'ws-1' }] } },
      createdAt: { timestampValue: '2026-01-01T00:00:00.000Z' },
    },
  });
  assert.equal(decoded.id, 'doc-1');
  assert.equal(decoded.data.fee, 15000);
  assert.equal(decoded.data.deletedAt, null);
  assert.deepEqual(decoded.data.memberIds, ['ws-1']);
  assert.equal(typeof decoded.data.createdAt.toDate, 'function');
});

test('gate1.1: CLI fails closed immediately when --dry-run is omitted', () => {
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        ['scripts/case-schema-inventory.mjs', '--project', 'adv-diary-staging', '--workspace', 'ws-1', '--out', 'out.ndjson'],
        { encoding: 'utf8', stdio: 'pipe' }
      ),
    /--dry-run flag is required/
  );
});

test('gate1: classifies canonical, deterministic-backfill, and ambiguous cases without leaking PII', () => {
  const syntheticCases = [
    {
      id: 'case-canonical-active',
      data: {
        clientName: 'SECRET CLIENT A',
        caseNumber: 'SECRET/01/2026',
        clientPhone: '9876543210',
        notes: 'SECRET NOTES',
        fee: 50000,
        feesPaid: 10000,
        cnrNumber: 'MHLA010000012026',
        ownerId: 'ws-test-1',
        status: 'Active',
        deletedAt: null,
        nextHearingDate: '2026-12-28',
        createdAt: makeTimestampLike('2026-01-01T00:00:00.000Z'),
      },
    },
    {
      id: 'case-canonical-deleted',
      data: {
        clientName: 'SECRET CLIENT B',
        caseNumber: 'SECRET/02/2026',
        ownerId: 'ws-test-1',
        status: 'Closed',
        deletedAt: '2026-06-01T10:00:00.000Z',
        nextHearingDate: null,
        createdAt: makeTimestampLike('2026-01-02T00:00:00.000Z'),
      },
    },
    {
      id: 'case-backfill-legacy',
      data: {
        clientName: 'SECRET CLIENT C',
        caseNumber: 'SECRET/03/2026',
        ownerId: 'ws-test-1',
        status: 'active',
        // deletedAt omitted, nextHearingDate omitted, createdAt is ISO string
        createdAt: '2026-02-01T12:00:00.000Z',
      },
    },
    {
      id: 'case-ambiguous-missing-created-and-drift',
      data: {
        clientName: 'SECRET CLIENT D',
        caseNumber: 'SECRET/04/2026',
        ownerId: 'ws-test-1',
        status: 'Pending',
        deletedAt: null,
        nextHearingDate: null,
        // createdAt omitted + nextHearingDate drifts from open hearing
      },
    },
    {
      id: 'case-ambiguous-invalid-dates',
      data: {
        clientName: 'SECRET CLIENT E',
        caseNumber: 'SECRET/05/2026',
        ownerId: 'ws-test-1',
        status: 'Active',
        deletedAt: 'not-an-iso-z',
        nextHearingDate: '2026-02-29',
        createdAt: 'bad-date',
      },
    },
  ];

  const syntheticHearings = [
    {
      id: 'h-c-1',
      data: { caseId: 'case-canonical-active', date: '2026-12-28', completed: false },
    },
    {
      id: 'h-backfill-1',
      data: { caseId: 'case-backfill-legacy', date: '2026-12-30', completed: false },
    },
    {
      id: 'h-backfill-2',
      data: { caseId: 'case-backfill-legacy', date: '2026-12-25', completed: true },
    },
    {
      id: 'h-drift-1',
      data: { caseId: 'case-ambiguous-missing-created-and-drift', date: '2026-12-29', completed: false },
    },
  ];

  const report = buildInventoryReport({
    projectId: 'adv-diary-rules-test',
    emulator: true,
    workspaceId: 'ws-test-1',
    cases: syntheticCases,
    hearings: syntheticHearings,
  });

  assert.equal(report.summary.totalCases, 5);
  assert.equal(report.summary.totalHearings, 4);
  assert.deepEqual(report.summary.overall, {
    canonical: 2,
    deterministic_backfill: 1,
    ambiguous: 2,
  });
  assert.deepEqual(report.summary.fields.createdAt, {
    canonical: 2,
    deterministic_backfill: 1,
    ambiguous: 2,
  });
  assert.deepEqual(report.summary.fields.deletedAt, {
    canonical: 3,
    deterministic_backfill: 1,
    ambiguous: 1,
  });
  assert.deepEqual(report.summary.fields.nextHearingDate, {
    canonical: 2,
    deterministic_backfill: 1,
    ambiguous: 2,
  });
  assert.deepEqual(report.summary.fields.status, {
    canonical: 3,
    deterministic_backfill: 1,
    ambiguous: 1,
  });

  // Verify nextHearingDate backfill resolves from earliest uncompleted hearing (ignoring completed 2026-12-25)
  const backfillRec = classifyCaseRecord({
    id: 'case-backfill-legacy',
    data: syntheticCases[2].data,
    hearings: [syntheticHearings[1].data, syntheticHearings[2].data],
  });
  assert.equal(backfillRec.classification, 'deterministic_backfill');
  assert.ok(backfillRec.reasons.includes('nextHearingDate_missing_from_hearings'));

  // Verify NDJSON format and strict zero-PII guarantee (1 summary + 5 cases + 4 hearings = 10 lines)
  const lines = report.ndjson.trim().split('\n');
  assert.equal(lines.length, 10);
  for (const line of lines) {
    assert.doesNotThrow(() => JSON.parse(line));
  }
  for (const piiToken of ['SECRET CLIENT', 'SECRET/01', '9876543210', 'SECRET NOTES', 'MHLA010000012026', '50000']) {
    assert.equal(report.ndjson.includes(piiToken), false, `NDJSON leaked PII token: ${piiToken}`);
  }

  // Write local NDJSON report to temp file and verify readability
  const tmpFile = path.join(os.tmpdir(), `gate1-inventory-${Date.now()}.ndjson`);
  fs.writeFileSync(tmpFile, report.ndjson, 'utf8');
  assert.equal(fs.readFileSync(tmpFile, 'utf8'), report.ndjson);
  fs.unlinkSync(tmpFile);
});

test('gate1: inventory script contains zero Firestore write calls', () => {
  const scriptSrc = fs.readFileSync(path.resolve('scripts/case-schema-inventory.mjs'), 'utf8');
  assert.equal(/\b(setDoc|updateDoc|deleteDoc|addDoc|writeBatch|runTransaction|\.set\(|\.update\(|\.delete\()\b/.test(scriptSrc), false);
});

test('gate1: classifies hearing records (canonical, backfill, ambiguous), linkage stats, and excludes hearing PII', () => {
  const cases = [
    {
      id: 'case-active-1',
      data: {
        ownerId: 'ws-h-1',
        status: 'Active',
        deletedAt: null,
        nextHearingDate: '2026-12-28',
        createdAt: makeTimestampLike('2026-01-01T00:00:00.000Z'),
      },
    },
    {
      id: 'case-active-no-hearings',
      data: {
        ownerId: 'ws-h-1',
        status: 'Active',
        deletedAt: null,
        nextHearingDate: null,
        createdAt: makeTimestampLike('2026-01-02T00:00:00.000Z'),
      },
    },
    {
      id: 'case-soft-deleted',
      data: {
        ownerId: 'ws-h-1',
        status: 'Closed',
        deletedAt: '2026-05-01T00:00:00.000Z',
        nextHearingDate: null,
        createdAt: makeTimestampLike('2026-01-03T00:00:00.000Z'),
      },
    },
  ];

  const hearings = [
    {
      id: 'h-canonical',
      data: {
        ownerId: 'ws-h-1',
        caseId: 'case-active-1',
        date: '2026-12-28',
        completed: false,
        notes: 'SECRET HEARING NOTE',
        result: 'SECRET RESULT',
        time: '11:30 AM',
        createdByName: 'SECRET ADVOCATE',
        createdAt: makeTimestampLike('2026-01-01T00:00:00.000Z'),
        updatedAt: makeTimestampLike('2026-01-01T00:00:00.000Z'),
      },
    },
    {
      id: 'h-backfill',
      data: {
        // missing ownerId, missing completed, ISO string createdAt/updatedAt
        caseId: 'case-active-1',
        date: '2026-12-30',
        createdAt: '2026-02-01T00:00:00.000Z',
        updatedAt: '2026-02-02T00:00:00.000Z',
      },
    },
    {
      id: 'h-ambig-orphan',
      data: {
        ownerId: 'ws-other',
        caseId: 'case-missing',
        date: '2026-02-29',
        completed: 'yes',
        // missing createdAt & updatedAt
      },
    },
    {
      id: 'h-ambig-deleted-parent',
      data: {
        ownerId: 'ws-h-1',
        caseId: 'case-soft-deleted',
        date: '2026-12-20',
        completed: true,
        createdAt: makeTimestampLike('2026-01-03T00:00:00.000Z'),
        updatedAt: makeTimestampLike('2026-01-03T00:00:00.000Z'),
      },
    },
  ];

  const report = buildInventoryReport({
    projectId: 'adv-diary-rules-test',
    emulator: true,
    workspaceId: 'ws-h-1',
    cases,
    hearings,
  });

  assert.equal(report.summary.totalCases, 3);
  assert.equal(report.summary.totalHearings, 4);
  assert.deepEqual(report.summary.hearingsOverall, {
    canonical: 1,
    deterministic_backfill: 1,
    ambiguous: 2,
  });
  assert.deepEqual(report.summary.hearingFields.ownerId, {
    canonical: 2,
    deterministic_backfill: 1,
    ambiguous: 1,
  });
  assert.deepEqual(report.summary.hearingFields.caseId, {
    canonical: 2,
    deterministic_backfill: 0,
    ambiguous: 2,
  });
  assert.deepEqual(report.summary.hearingFields.date, {
    canonical: 3,
    deterministic_backfill: 0,
    ambiguous: 1,
  });
  assert.deepEqual(report.summary.hearingFields.completed, {
    canonical: 2,
    deterministic_backfill: 1,
    ambiguous: 1,
  });
  assert.deepEqual(report.summary.hearingFields.createdAt, {
    canonical: 2,
    deterministic_backfill: 1,
    ambiguous: 1,
  });
  assert.deepEqual(report.summary.hearingFields.updatedAt, {
    canonical: 2,
    deterministic_backfill: 1,
    ambiguous: 1,
  });
  assert.deepEqual(report.summary.linkage, {
    totalCases: 3,
    casesWithHearings: 2,
    casesWithoutHearings: 1,
    matchedHearings: 3,
    unmatchedHearings: 1,
    hearingsForSoftDeletedCases: 1,
  });

  const orphanRec = classifyHearingRecord({
    id: 'h-ambig-orphan',
    data: hearings[2].data,
    workspaceId: 'ws-h-1',
    caseIndex: new Map(cases.map((c) => [c.id, c.data])),
  });
  assert.equal(orphanRec.classification, 'ambiguous');
  assert.ok(orphanRec.reasons.includes('hearing_unmatched_case_ref'));
  assert.ok(orphanRec.reasons.includes('hearing_date_invalid'));
  assert.ok(orphanRec.reasons.includes('hearing_completed_non_boolean'));

  for (const pii of ['SECRET HEARING NOTE', 'SECRET RESULT', '11:30 AM', 'SECRET ADVOCATE']) {
    assert.equal(report.ndjson.includes(pii), false, `NDJSON leaked hearing PII: ${pii}`);
  }
});
