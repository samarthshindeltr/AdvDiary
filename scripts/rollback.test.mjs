import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  computeCanonicalHash,
  createImpersonatedFirebaseCredential,
  resolveRollbackTargetProject,
  runRollbackWorkflow,
  verifyAdminCredentialPrincipal,
  verifyJournalAndManifest,
  verifyRollbackParity,
} from './rollback-lib.mjs';

function createMockFirestore(initialDocs = {}, options = {}) {
  const docs = new Map(Object.entries(initialDocs).map(([k, v]) => [k, structuredClone(v)]));
  let batchCommitCount = 0;
  let totalWrites = 0;

  const makeSnap = (docPath) => {
    const data = docs.get(docPath);
    return {
      id: docPath.split('/').pop(),
      exists: data !== undefined,
      ref: { path: docPath },
      data: () => (data !== undefined ? structuredClone(data) : undefined),
    };
  };

  return {
    get stats() {
      return { batchCommitCount, totalWrites, docCount: docs.size };
    },
    dump(docPath) {
      return docs.get(docPath);
    },
    setDocDirect(docPath, data) {
      docs.set(docPath, structuredClone(data));
    },
    doc(docPath) {
      return {
        path: docPath,
        get: async () => makeSnap(docPath),
      };
    },
    collection(colPath) {
      return {
        get: async () => {
          const prefix = `${colPath}/`;
          const matching = [];
          for (const [k] of docs.entries()) {
            if (!k.startsWith(prefix)) continue;
            const rest = k.slice(prefix.length);
            if (rest.includes('/')) continue; // direct children only
            matching.push(makeSnap(k));
          }
          return { size: matching.length, docs: matching };
        },
      };
    },
    batch() {
      const ops = [];
      return {
        set(ref, payload) {
          ops.push({ type: 'set', path: ref.path, payload: structuredClone(payload) });
        },
        delete(ref) {
          ops.push({ type: 'delete', path: ref.path });
        },
        async commit() {
          batchCommitCount += 1;
          if (options.onBeforeCommit) {
            await options.onBeforeCommit({ batchCommitCount, ops, docs });
          }
          if (options.ambiguousOnBatch === batchCommitCount) {
            // Simulate server actually committing all ops, then client receiving ambiguous network error
            for (const op of ops) {
              totalWrites += 1;
              if (op.type === 'set') docs.set(op.path, op.payload);
              else docs.delete(op.path);
            }
            throw new Error('DEADLINE_EXCEEDED: ambiguous commit outcome');
          }
          if (options.failPartialOnBatch === batchCommitCount) {
            // Only first op succeeds, second fails
            if (ops[0]) {
              totalWrites += 1;
              if (ops[0].type === 'set') docs.set(ops[0].path, ops[0].payload);
              else docs.delete(ops[0].path);
            }
            throw new Error('ABORTED: simulated partial batch failure');
          }
          for (const op of ops) {
            totalWrites += 1;
            if (op.type === 'set') docs.set(op.path, op.payload);
            else docs.delete(op.path);
          }
        },
      };
    },
  };
}

function ts(seconds, nanoseconds = 0) {
  return { seconds, nanoseconds };
}

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'advdiary-rb-test-'));
}

function writeValidJournalAndManifest(dir, workspaceId = 'ws-1', migrationId = 'run-1', keys = []) {
  const journalPath = path.join(dir, 'migration.ndjson');
  const manifestPath = path.join(dir, 'manifest.json');
  const lines = keys.map((k, idx) => {
    const [caseId, canonicalDocId] = k.split('::');
    return JSON.stringify({
      eventId: `ev-${idx}`,
      runId: migrationId,
      type: 'SOURCE_OBSERVED',
      timestampIso: '2026-06-01T00:00:00Z',
      workspaceId,
      caseId,
      sourcePath: `users/${workspaceId}/cases/${caseId}/hearings/${canonicalDocId}`,
      originalDocId: canonicalDocId,
      canonicalDocId,
      contentHash: `hash-${idx}`,
      action: 'copy',
    });
  });
  fs.writeFileSync(journalPath, `${lines.join('\n')}\n`, 'utf8');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({
      projectId: 'adv-diary-100ff',
      workspaceId,
      migrationId,
      cutoverKeys: keys,
    }),
    'utf8'
  );
  return { journalPath, manifestPath };
}

test('rollback: 1-2. clean rollback & dry-run performs zero writes', async () => {
  const dir = makeTempDir();
  try {
    const ws = 'ws-1';
    const { journalPath, manifestPath } = writeValidJournalAndManifest(dir, ws, 'run-1', [
      'c1::initial-c1-2026-07-01',
      'c1::h-deleted',
    ]);
    const h1 = { ownerId: ws, caseId: 'c1', date: '2026-07-01', completed: false, updatedAt: ts(200) };
    const hDeletedOld = { ownerId: ws, caseId: 'c1', date: '2026-07-05', completed: false, updatedAt: ts(100) };
    const hOutOfScope = { ownerId: ws, caseId: 'c1', date: '2026-08-01', completed: false, updatedAt: ts(100) };

    const db = createMockFirestore({
      [`users/${ws}/cases/c1`]: { ownerId: ws },
      [`users/${ws}/hearings/initial-c1-2026-07-01`]: h1,
      [`users/${ws}/cases/c1/hearings/h-deleted`]: hDeletedOld,
      [`users/${ws}/cases/c1/hearings/h-out-of-scope`]: hOutOfScope,
    });

    // 2. Dry-run performs zero writes
    const dry = await runRollbackWorkflow({
      db,
      workspaceId: ws,
      journalPath,
      manifestPath,
      dryRun: true,
      confirmWrite: false,
    });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.toRestore, 1);
    assert.equal(dry.toDelete, 1);
    assert.equal(db.stats.totalWrites, 0);

    // 1. Clean execution restores initial-2026-07-01, deletes h-deleted, and preserves h-out-of-scope (18)
    const res = await runRollbackWorkflow({
      db,
      workspaceId: ws,
      journalPath,
      manifestPath,
      dryRun: false,
      confirmWrite: true,
    });
    assert.equal(res.dryRun, false);
    assert.equal(res.committedOps, 2);
    assert.equal(res.parity.ok, true);
    assert.ok(db.dump(`users/${ws}/cases/c1/hearings/initial-2026-07-01`));
    assert.equal(db.dump(`users/${ws}/cases/c1/hearings/h-deleted`), undefined);
    assert.ok(db.dump(`users/${ws}/cases/c1/hearings/h-out-of-scope`), 'Out-of-scope record must never be deleted');

    // 14. Repeated rollback execution is idempotent (0 new writes, alreadyRestored === 1)
    const writesBefore = db.stats.totalWrites;
    const repeat = await runRollbackWorkflow({
      db,
      workspaceId: ws,
      journalPath,
      manifestPath,
      dryRun: false,
      confirmWrite: true,
    });
    assert.equal(repeat.toRestore, 0);
    assert.equal(repeat.toDelete, 0);
    assert.equal(repeat.alreadyRestored, 1);
    assert.equal(db.stats.totalWrites, writesBefore);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rollback: 3-8. missing/corrupt journal, invalid manifest, wrong project/workspace, and path traversal', async () => {
  const dir = makeTempDir();
  try {
    const ws = 'ws-1';
    const { journalPath, manifestPath } = writeValidJournalAndManifest(dir, ws, 'run-1', ['c1::h1']);

    // 3. Missing journal
    assert.throws(
      () => verifyJournalAndManifest({ journalPath: path.join(dir, 'nope.ndjson'), manifestPath, workspaceId: ws }),
      /journal not found/
    );

    // 4. Corrupt/truncated journal
    const badJournal = path.join(dir, 'bad.ndjson');
    fs.writeFileSync(badJournal, '{"eventId":"e1","type":"SOURCE_OBSERVED"\n', 'utf8');
    assert.throws(
      () => verifyJournalAndManifest({ journalPath: badJournal, manifestPath, workspaceId: ws }),
      /corrupt or truncated/
    );

    // 5. Invalid manifest (unbacked key)
    const badManifest = path.join(dir, 'bad-manifest.json');
    fs.writeFileSync(
      badManifest,
      JSON.stringify({ projectId: 'adv-diary-100ff', workspaceId: ws, migrationId: 'run-1', cutoverKeys: ['c1::unbacked'] }),
      'utf8'
    );
    assert.throws(
      () => verifyJournalAndManifest({ journalPath, manifestPath: badManifest, workspaceId: ws }),
      /no backing SOURCE_OBSERVED/
    );

    // 6. Wrong project in manifest & CLI
    const wrongProjManifest = path.join(dir, 'wrong-proj.json');
    fs.writeFileSync(
      wrongProjManifest,
      JSON.stringify({ projectId: 'other-proj', workspaceId: ws, migrationId: 'run-1', cutoverKeys: ['c1::h1'] }),
      'utf8'
    );
    assert.throws(
      () => verifyJournalAndManifest({ journalPath, manifestPath: wrongProjManifest, workspaceId: ws }),
      /projectId/
    );

    assert.throws(
      () => execFileSync('node', ['scripts/migrate-workspace-hearings.mjs', '--rollback', '--project=wrong-project', `--workspace=${ws}`], { stdio: 'pipe' }),
      /Command failed/
    );

    // 7. Wrong workspace
    assert.throws(
      () => verifyJournalAndManifest({ journalPath, manifestPath, workspaceId: 'ws-other' }),
      /workspace/
    );

    // 8. Path traversal
    assert.throws(
      () => verifyJournalAndManifest({ journalPath, manifestPath, workspaceId: '../escape' }),
      /disallowed path characters/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rollback: 9-11 & 17. collision, same-ts mismatch, invalid ts, and newer source preservation', async () => {
  const dir = makeTempDir();
  try {
    const ws = 'ws-1';
    const { journalPath, manifestPath } = writeValidJournalAndManifest(dir, ws, 'run-1', ['c1::h-col']);

    // 9. Collision: two dest docs map to same initial-YYYY-MM-DD slot
    const dbCollision = createMockFirestore({
      [`users/${ws}/cases/c1`]: { ownerId: ws },
      [`users/${ws}/hearings/initial-c1-2026-07-01`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', updatedAt: ts(100) },
      [`users/${ws}/hearings/initial-2026-07-01`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', updatedAt: ts(100) },
    });
    await assert.rejects(
      () => runRollbackWorkflow({ db: dbCollision, workspaceId: ws, journalPath, manifestPath, dryRun: false, confirmWrite: true }),
      /ROLLBACK_ID_COLLISION/
    );

    // 10. Same-timestamp content mismatch
    const dbSameTs = createMockFirestore({
      [`users/${ws}/cases/c1`]: { ownerId: ws },
      [`users/${ws}/hearings/h-col`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', notes: 'dest', updatedAt: ts(100) },
      [`users/${ws}/cases/c1/hearings/h-col`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', notes: 'old', updatedAt: ts(100) },
    });
    await assert.rejects(
      () => runRollbackWorkflow({ db: dbSameTs, workspaceId: ws, journalPath, manifestPath, dryRun: false, confirmWrite: true }),
      /SAME_TIMESTAMP_CONTENT_MISMATCH/
    );

    // 11. Invalid timestamp
    const dbBadTs = createMockFirestore({
      [`users/${ws}/cases/c1`]: { ownerId: ws },
      [`users/${ws}/hearings/h-col`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', notes: 'dest', updatedAt: 'not-a-ts' },
      [`users/${ws}/cases/c1/hearings/h-col`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', notes: 'old', updatedAt: ts(100) },
    });
    await assert.rejects(
      () => runRollbackWorkflow({ db: dbBadTs, workspaceId: ws, journalPath, manifestPath, dryRun: false, confirmWrite: true }),
      /INVALID_TIMESTAMP/
    );

    // 17. Newer old source is preserved (OLDER_DESTINATION_THAN_SOURCE)
    const dbNewerOld = createMockFirestore({
      [`users/${ws}/cases/c1`]: { ownerId: ws },
      [`users/${ws}/hearings/h-col`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', notes: 'older-dest', updatedAt: ts(100) },
      [`users/${ws}/cases/c1/hearings/h-col`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', notes: 'newer-old', updatedAt: ts(200) },
    });
    await assert.rejects(
      () => runRollbackWorkflow({ db: dbNewerOld, workspaceId: ws, journalPath, manifestPath, dryRun: false, confirmWrite: true }),
      /OLDER_DESTINATION_THAN_SOURCE/
    );
    assert.equal(dbNewerOld.dump(`users/${ws}/cases/c1/hearings/h-col`).notes, 'newer-old');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rollback: 12, 13, 15, 16, 17b. partial batch, interrupted resume, ambiguous commit recovery, concurrent change halt, and parity check', async () => {
  const dir = makeTempDir();
  try {
    const ws = 'ws-1';
    const { journalPath, manifestPath } = writeValidJournalAndManifest(dir, ws, 'run-1', ['c1::h1', 'c1::h2']);

    // 12 & 13. Partial batch failure on batch 1, then interrupted resume completes h2
    const dbPartial = createMockFirestore(
      {
        [`users/${ws}/cases/c1`]: { ownerId: ws },
        [`users/${ws}/hearings/h1`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', updatedAt: ts(200) },
        [`users/${ws}/hearings/h2`]: { ownerId: ws, caseId: 'c1', date: '2026-07-02', updatedAt: ts(200) },
      },
      { failPartialOnBatch: 1 }
    );
    const resRecovered = await runRollbackWorkflow({
      db: dbPartial,
      workspaceId: ws,
      journalPath,
      manifestPath,
      dryRun: false,
      confirmWrite: true,
    });
    assert.equal(resRecovered.parity.ok, true);
    assert.ok(dbPartial.dump(`users/${ws}/cases/c1/hearings/h1`));
    assert.ok(dbPartial.dump(`users/${ws}/cases/c1/hearings/h2`));

    // 15. Ambiguous commit recovery (server commits, throws ambiguous error -> re-read verifies & succeeds without double retry)
    const dbAmbiguous = createMockFirestore(
      {
        [`users/${ws}/cases/c1`]: { ownerId: ws },
        [`users/${ws}/hearings/h1`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', updatedAt: ts(200) },
      },
      { ambiguousOnBatch: 1 }
    );
    const rbJournalAmb = path.join(dir, 'amb.rollback.ndjson');
    const resAmb = await runRollbackWorkflow({
      db: dbAmbiguous,
      workspaceId: ws,
      journalPath,
      manifestPath,
      rollbackJournalPath: rbJournalAmb,
      dryRun: false,
      confirmWrite: true,
    });
    assert.equal(resAmb.committedOps, 1);
    assert.equal(resAmb.parity.ok, true);
    assert.match(fs.readFileSync(rbJournalAmb, 'utf8'), /ROLLBACK_COMMITTED/);

    // 17b. Concurrent destination update during rollback preserves newer record & halts
    const dbConcurrent = createMockFirestore({
      [`users/${ws}/cases/c1`]: { ownerId: ws },
      [`users/${ws}/hearings/h1`]: { ownerId: ws, caseId: 'c1', date: '2026-07-01', notes: 'v1', updatedAt: ts(200) },
    });
    // Intercept db.doc(destPath).get() on the pre-batch re-read to simulate a concurrent edit after planning
    const origDocFn = dbConcurrent.doc.bind(dbConcurrent);
    let destReadCount = 0;
    dbConcurrent.doc = (docPath) => {
      const handle = origDocFn(docPath);
      if (docPath === `users/${ws}/hearings/h1`) {
        return {
          path: docPath,
          async get() {
            destReadCount += 1;
            if (destReadCount >= 1) {
              dbConcurrent.setDocDirect(docPath, {
                ownerId: ws,
                caseId: 'c1',
                date: '2026-07-01',
                notes: 'v2-newer',
                updatedAt: ts(300),
              });
            }
            return origDocFn(docPath).get();
          },
        };
      }
      return handle;
    };
    const rbJournalConc = path.join(dir, 'conc.rollback.ndjson');
    await assert.rejects(
      () =>
        runRollbackWorkflow({
          db: dbConcurrent,
          workspaceId: ws,
          journalPath,
          manifestPath,
          rollbackJournalPath: rbJournalConc,
          dryRun: false,
          confirmWrite: true,
        }),
      /CONCURRENT_CHANGE_DURING_ROLLBACK|concurrent change/
    );
    assert.equal(dbConcurrent.dump(`users/${ws}/hearings/h1`).notes, 'v2-newer');
    assert.equal(dbConcurrent.dump(`users/${ws}/cases/c1/hearings/h1`), undefined);
    assert.match(fs.readFileSync(rbJournalConc, 'utf8'), /CONCURRENT_CHANGE_DURING_ROLLBACK/);

    // 16. Parity verification detects mismatch explicitly
    const badParity = verifyRollbackParity({
      workspaceId: ws,
      liveDestination: [{ docId: 'h1', path: `users/${ws}/hearings/h1`, data: { ownerId: ws, caseId: 'c1', date: '2026-07-01', notes: 'v2' } }],
      currentOldSource: [{ caseId: 'c1', docId: 'h1', path: `users/${ws}/cases/c1/hearings/h1`, data: { ownerId: ws, caseId: 'c1', date: '2026-07-01', notes: 'v1' } }],
      cutoverManifestKeys: new Set(['c1::h1']),
    });
    assert.equal(badParity.ok, false);
    assert.equal(badParity.mismatches[0].code, 'HASH_MISMATCH_AFTER_ROLLBACK');

    // Verify canonical hash helper consistency
    assert.equal(
      computeCanonicalHash({ ownerId: ws, caseId: 'c1', date: '2026-07-01' }, ws),
      computeCanonicalHash({ caseId: 'c1', date: '2026-07-01' }, ws)
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rollback project-selection safety: emulator/staging explicit selection, missing/wrong project rejection, production block, and cross-project journal rejection', () => {
  const dir = makeTempDir();
  try {
    // 1. Isolated Emulator project can be selected explicitly when FIRESTORE_EMULATOR_HOST is set
    const emu = resolveRollbackTargetProject({
      project: 'adv-diary-rules-test',
      targetEnv: 'emulator',
      emulatorHost: '127.0.0.1:8080',
    });
    assert.deepEqual(emu, { projectId: 'adv-diary-rules-test', targetEnv: 'emulator' });

    // Explicit staging project also works when explicitly allowlisted
    const stg = resolveRollbackTargetProject({
      project: 'adv-diary-staging-test',
      targetEnv: 'staging',
      allowStagingProject: 'adv-diary-staging-test',
    });
    assert.deepEqual(stg, { projectId: 'adv-diary-staging-test', targetEnv: 'staging' });

    // 2. Incorrect project rejected
    assert.throws(
      () => resolveRollbackTargetProject({ project: 'wrong-proj', targetEnv: 'emulator', emulatorHost: '127.0.0.1:8080' }),
      /only permits/
    );
    assert.throws(
      () => resolveRollbackTargetProject({ project: 'adv-diary-staging-test', targetEnv: 'staging', allowStagingProject: 'other-staging' }),
      /requires --allow-staging-project/
    );

    // 3. Missing project or missing targetEnv rejected
    assert.throws(
      () => resolveRollbackTargetProject({ project: '', targetEnv: 'emulator', emulatorHost: '127.0.0.1:8080' }),
      /explicit --project/
    );
    assert.throws(
      () => resolveRollbackTargetProject({ project: 'adv-diary-rules-test', targetEnv: '' }),
      /explicit --target-env/
    );

    // 4. Production blocked unless explicit --allow-production is supplied (and blocked in emulator/staging modes)
    assert.throws(
      () => resolveRollbackTargetProject({ project: 'adv-diary-100ff', targetEnv: 'production', allowProduction: false }),
      /requires explicit --allow-production/
    );
    assert.throws(
      () => resolveRollbackTargetProject({ project: 'adv-diary-100ff', targetEnv: 'emulator', emulatorHost: '127.0.0.1:8080' }),
      /production project ID cannot be used/
    );
    assert.throws(
      () => resolveRollbackTargetProject({ project: 'adv-diary-100ff', targetEnv: 'staging', allowStagingProject: 'adv-diary-100ff' }),
      /production project ID cannot be used/
    );

    // 5. Journal/manifest from one project cannot be reused against another project
    const { journalPath, manifestPath } = writeValidJournalAndManifest(dir, 'ws-1', 'run-1', ['c1::h1']);
    assert.throws(
      () =>
        verifyJournalAndManifest({
          journalPath,
          manifestPath,
          workspaceId: 'ws-1',
          expectedProjectId: 'adv-diary-rules-test',
        }),
      /projectId/
    );

    // 6. Workspace mismatches rejected
    assert.throws(
      () =>
        verifyJournalAndManifest({
          journalPath,
          manifestPath,
          workspaceId: 'ws-2',
          expectedProjectId: 'adv-diary-100ff',
        }),
      /workspace/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('forward migration CLI: all 17 staging/prod/emulator fail-closed guards, credential checks, and preflight', () => {
  const dir = makeTempDir();
  try {
    const runCli = (cliArgs, extraEnv = {}) => {
      const env = { ...process.env };
      delete env.FIRESTORE_EMULATOR_HOST;
      delete env.GOOGLE_CLOUD_PROJECT;
      delete env.GCLOUD_PROJECT;
      delete env.GOOGLE_APPLICATION_CREDENTIALS;
      return spawnSync('node', ['scripts/migrate-workspace-hearings.mjs', ...cliArgs], {
        encoding: 'utf8',
        env: { ...env, ...extraEnv },
      });
    };

    const fakeProdCred = path.join(dir, 'prod-cred.json');
    fs.writeFileSync(
      fakeProdCred,
      JSON.stringify({ project_id: 'adv-diary-100ff', client_email: 'prod-sa@example.iam.gserviceaccount.com', private_key: 'SECRET_KEY_MUST_NOT_PRINT' }),
      'utf8'
    );
    const fakeStagingCred = path.join(dir, 'staging-cred.json');
    fs.writeFileSync(
      fakeStagingCred,
      JSON.stringify({ project_id: 'adv-diary-staging-test', client_email: 'staging-sa@example.iam.gserviceaccount.com', private_key: 'SECRET_KEY_MUST_NOT_PRINT' }),
      'utf8'
    );
    const fakeOtherCred = path.join(dir, 'other-cred.json');
    fs.writeFileSync(
      fakeOtherCred,
      JSON.stringify({ project_id: 'other-project', client_email: 'other-sa@example.iam.gserviceaccount.com' }),
      'utf8'
    );
    const malformedCred = path.join(dir, 'bad-cred.json');
    fs.writeFileSync(malformedCred, '{bad json', 'utf8');

    // 1 & 13 & 14. Valid staging target with matching allowlist -> preflight printed before Firebase init, dry-run default, no secret leaked
    const validStaging = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--workspace=ws-1'],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeStagingCred }
    );
    assert.ok(validStaging.status === 0 || validStaging.status === 2);
    assert.match(validStaging.stdout, /=== MIGRATION PREFLIGHT \(NON-SECRET\) ===/);
    assert.match(validStaging.stdout, /Selected environment\s*:\s*staging/);
    assert.match(validStaging.stdout, /Selected Firebase project\s*:\s*adv-diary-staging-test/);
    assert.match(validStaging.stdout, /Expected project\s*:\s*adv-diary-staging-test/);
    assert.match(validStaging.stdout, /Production ID comparison\s*:\s*ISOLATED_FROM_PRODUCTION/);
    assert.match(validStaging.stdout, /Credential project check\s*:\s*MATCHED \(adv-diary-staging-test\)/);
    assert.match(validStaging.stdout, /Dry-run\/write mode\s*:\s*DRY-RUN/);
    assert.match(validStaging.stdout, /Confirmation status\s*:\s*NOT_CONFIRMED/);
    assert.doesNotMatch(validStaging.stdout, /SECRET_KEY_MUST_NOT_PRINT/);

    // 2. Staging without allowlist
    const missingAllow = runCli(['--target-env=staging', '--project=adv-diary-staging-test', '--workspace=ws-1']);
    assert.equal(missingAllow.status, 1);
    assert.match(missingAllow.stderr, /requires --allow-staging-project=adv-diary-staging-test/);

    // 3. Staging with mismatched allowlist
    const mismatchedAllow = runCli([
      '--target-env=staging',
      '--project=adv-diary-staging-test',
      '--allow-staging-project=other-staging',
      '--workspace=ws-1',
    ]);
    assert.equal(mismatchedAllow.status, 1);
    assert.match(mismatchedAllow.stderr, /requires --allow-staging-project=adv-diary-staging-test/);

    // 4. Staging targeting production project ID
    const prodInStaging = runCli([
      '--target-env=staging',
      '--project=adv-diary-100ff',
      '--allow-staging-project=adv-diary-100ff',
      '--workspace=ws-1',
    ]);
    assert.equal(prodInStaging.status, 1);
    assert.match(prodInStaging.stderr, /production project ID cannot be used/);

    // 5. Emulator targeting production project ID
    const prodInEmulator = runCli(
      ['--target-env=emulator', '--project=adv-diary-100ff', '--workspace=ws-1'],
      { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }
    );
    assert.equal(prodInEmulator.status, 1);
    assert.match(prodInEmulator.stderr, /production project ID cannot be used/);

    // 6. Production without explicit authorization
    const prodWithoutAuth = runCli(['--target-env=production', '--project=adv-diary-100ff', '--workspace=ws-1']);
    assert.equal(prodWithoutAuth.status, 1);
    assert.match(prodWithoutAuth.stderr, /requires explicit --allow-production/);

    // 7. Production with explicit authorization & expected principal
    const prodWithoutExpectedPrincipal = runCli(
      ['--target-env=production', '--project=adv-diary-100ff', '--allow-production', '--workspace=ws-1'],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeProdCred }
    );
    assert.equal(prodWithoutExpectedPrincipal.status, 1);
    assert.match(prodWithoutExpectedPrincipal.stderr, /--expected-principal=<email> is required/);

    const prodWithoutImpersonation = runCli(
      ['--target-env=production', '--project=adv-diary-100ff', '--allow-production', '--expected-principal=migrator@adv-diary-100ff.iam.gserviceaccount.com', '--workspace=ws-1'],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeProdCred }
    );
    assert.equal(prodWithoutImpersonation.status, 1);
    assert.match(prodWithoutImpersonation.stderr, /--impersonate-service-account=<email> is required/);

    const prodWithMismatchedImpersonation = runCli(
      ['--target-env=production', '--project=adv-diary-100ff', '--allow-production', '--expected-principal=migrator@adv-diary-100ff.iam.gserviceaccount.com', '--impersonate-service-account=other@adv-diary-100ff.iam.gserviceaccount.com', '--workspace=ws-1'],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeProdCred }
    );
    assert.equal(prodWithMismatchedImpersonation.status, 1);
    assert.match(prodWithMismatchedImpersonation.stderr, /--impersonate-service-account must match --expected-principal/);

    const prodWithAuth = runCli(
      ['--target-env=production', '--project=adv-diary-100ff', '--allow-production', '--expected-principal=migrator@adv-diary-100ff.iam.gserviceaccount.com', '--impersonate-service-account=migrator@adv-diary-100ff.iam.gserviceaccount.com', '--workspace=ws-1'],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeProdCred }
    );
    assert.ok(prodWithAuth.status === 0 || prodWithAuth.status === 2);
    assert.match(prodWithAuth.stdout, /Selected environment\s*:\s*production/);
    assert.match(prodWithAuth.stdout, /Production ID comparison\s*:\s*MATCHES_PRODUCTION/);
    assert.match(prodWithAuth.stdout, /Safety warnings\s*:\s*TARGETING_PRODUCTION/);

    // 8. Invalid target environment (and missing target-env)
    const invalidEnv = runCli(['--target-env=invalid', '--project=adv-diary-staging-test', '--workspace=ws-1']);
    assert.equal(invalidEnv.status, 1);
    assert.match(invalidEnv.stderr, /explicit --target-env=/);
    const missingEnv = runCli(['--project=adv-diary-100ff', '--workspace=ws-1']);
    assert.equal(missingEnv.status, 1);
    assert.match(missingEnv.stderr, /explicit --target-env=/);

    // 9. Missing project ID
    const missingProject = runCli(['--target-env=staging', '--workspace=ws-1']);
    assert.equal(missingProject.status, 1);
    assert.match(missingProject.stderr, /explicit --project=/);

    // 10. Service-account project ID mismatch + missing/malformed credentials
    const mismatchedOtherCred = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--workspace=ws-1'],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeOtherCred }
    );
    assert.equal(mismatchedOtherCred.status, 1);
    assert.match(mismatchedOtherCred.stderr, /Credential project_id "other-project" != expected "adv-diary-staging-test"/);

    const missingCredFile = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--workspace=ws-1'],
      { GOOGLE_APPLICATION_CREDENTIALS: path.join(dir, 'does-not-exist.json') }
    );
    assert.equal(missingCredFile.status, 1);
    assert.match(missingCredFile.stderr, /file not found/);

    const badJsonCred = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--workspace=ws-1'],
      { GOOGLE_APPLICATION_CREDENTIALS: malformedCred }
    );
    assert.equal(badJsonCred.status, 1);
    assert.match(badJsonCred.stderr, /malformed JSON/);

    // 11. Production credentials used for staging
    const prodCredForStaging = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--workspace=ws-1'],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeProdCred }
    );
    assert.equal(prodCredForStaging.status, 1);
    assert.match(prodCredForStaging.stderr, /Credential project_id "adv-diary-100ff" != expected "adv-diary-staging-test"/);

    // 12. Staging credentials used for production
    const stagingCredForProd = runCli(
      ['--target-env=production', '--project=adv-diary-100ff', '--allow-production', '--expected-principal=migrator@adv-diary-100ff.iam.gserviceaccount.com', '--impersonate-service-account=migrator@adv-diary-100ff.iam.gserviceaccount.com', '--workspace=ws-1'],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeStagingCred }
    );
    assert.equal(stagingCredForProd.status, 1);
    assert.match(stagingCredForProd.stderr, /Credential project_id "adv-diary-staging-test" != expected "adv-diary-100ff"/);

    // 15. Write attempt without confirmation
    const writeNoConfirm = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--workspace=ws-1', '--execute'],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeStagingCred }
    );
    assert.equal(writeNoConfirm.status, 1);
    assert.match(writeNoConfirm.stderr, /--execute requires explicit --confirm-write/);

    // 16. Explicitly confirmed staging write (preflight confirms WRITE_MODE_ENABLED before firebase-admin init)
    const confirmedWrite = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--workspace=ws-1', '--execute', '--confirm-write'],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeStagingCred }
    );
    assert.ok(confirmedWrite.status === 0 || confirmedWrite.status === 2);
    assert.match(confirmedWrite.stdout, /Dry-run\/write mode\s*:\s*WRITE CONFIRMED/);
    assert.match(confirmedWrite.stdout, /Confirmation status\s*:\s*CONFIRMED/);
    assert.match(confirmedWrite.stdout, /WRITE_MODE_ENABLED/);

    // 17. Invalid or ambiguous command-line combinations & env overrides
    const dryAndExec = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--workspace=ws-1', '--dry-run', '--execute', '--confirm-write']
    );
    assert.equal(dryAndExec.status, 1);
    assert.match(dryAndExec.stderr, /Ambiguous CLI flags/);

    const stagingWithAllowProd = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--allow-production', '--workspace=ws-1']
    );
    assert.equal(stagingWithAllowProd.status, 1);
    assert.match(stagingWithAllowProd.stderr, /--allow-production cannot be combined/);

    const stagingWithEmulatorEnv = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--workspace=ws-1'],
      { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }
    );
    assert.equal(stagingWithEmulatorEnv.status, 1);
    assert.match(stagingWithEmulatorEnv.stderr, /Environment override blocked: FIRESTORE_EMULATOR_HOST/);

    const badWorkspace = runCli(
      ['--target-env=staging', '--project=adv-diary-staging-test', '--allow-staging-project=adv-diary-staging-test', '--workspace=../escape']
    );
    assert.equal(badWorkspace.status, 1);
    assert.match(badWorkspace.stderr, /disallowed path characters/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyAdminCredentialPrincipal: all 17 security, tokeninfo, sanitization, and fail-closed checks', async () => {
  const secretToken = 'ya29.secret-test-access-token-XYZ987';
  const expectedEmail = 'viewer-sa@adv-diary-100ff.iam.gserviceaccount.com';
  const makeCred = (token = secretToken) => ({
    getAccessToken: async () => ({ access_token: token }),
  });
  const makeFetch = (status, jsonBody, shouldThrow = null) => async (url, init) => {
    assert.equal(url, 'https://oauth2.googleapis.com/tokeninfo');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.match(init.body, /access_token=/);
    if (shouldThrow) throw shouldThrow;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => jsonBody,
    };
  };

  // 1 & 3. Correct expected principal (exact & case-insensitive) passes
  const ok1 = await verifyAdminCredentialPrincipal({
    credential: makeCred(),
    targetEnv: 'production',
    expectedProjectId: 'adv-diary-100ff',
    expectedPrincipal: expectedEmail,
    env: {},
    fetchFn: makeFetch(200, { email: expectedEmail, sub: '12345', email_verified: 'true' }),
  });
  assert.equal(ok1.verified, true);
  assert.equal(ok1.principal, expectedEmail);

  const ok3 = await verifyAdminCredentialPrincipal({
    credential: makeCred(),
    targetEnv: 'production',
    expectedProjectId: 'adv-diary-100ff',
    expectedPrincipal: 'VIEWER-SA@ADV-DIARY-100FF.IAM.GSERVICEACCOUNT.COM',
    env: {},
    fetchFn: makeFetch(200, { email: expectedEmail, sub: '12345' }),
  });
  assert.equal(ok3.verified, true);

  // 2. Unexpected principal fails closed
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: expectedEmail,
        env: {},
        fetchFn: makeFetch(200, { email: 'attacker@example.com', sub: '999' }),
      }),
    /Principal mismatch/
  );

  // 4. Missing expected principal fails closed for production
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: '',
        env: {},
        fetchFn: makeFetch(200, { email: expectedEmail }),
      }),
    /--expected-principal=<email> is required/
  );

  // 5. Missing credentials fails closed
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: null,
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: expectedEmail,
        env: {},
        fetchFn: makeFetch(200, { email: expectedEmail }),
      }),
    /Missing or invalid Firebase Admin credential/
  );

  // 6 & 16. getAccessToken() failure fails closed and never leaks token
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: {
          getAccessToken: async () => {
            throw new Error(`OAuth failed for Bearer ${secretToken}`);
          },
        },
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: expectedEmail,
        env: {},
        fetchFn: makeFetch(200, { email: expectedEmail }),
      }),
    (err) => {
      assert.match(err.message, /Credential token acquisition failed/);
      assert.equal(err.message.includes(secretToken), false);
      return true;
    }
  );

  // 7. Tokeninfo HTTP 400 fails closed
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: expectedEmail,
        env: {},
        fetchFn: makeFetch(400, { error: 'invalid_token' }),
      }),
    /HTTP 400/
  );

  // 8. Tokeninfo HTTP 500 fails closed
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: expectedEmail,
        env: {},
        fetchFn: makeFetch(500, { error: 'server_error' }),
      }),
    /HTTP 500/
  );

  // 9 & 16. Network rejection fails closed and sanitizes token from error message
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: expectedEmail,
        env: {},
        fetchFn: makeFetch(0, null, new Error(`fetch failed with access_token=${secretToken}`)),
      }),
    (err) => {
      assert.match(err.message, /Token verification network error/);
      assert.equal(err.message.includes(secretToken), false);
      return true;
    }
  );

  // 10. Tokeninfo response missing both email and sub fails closed
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'staging',
        expectedProjectId: 'adv-diary-staging',
        expectedPrincipal: '',
        env: {},
        fetchFn: makeFetch(200, { scope: 'cloud-platform' }),
      }),
    /missing both email and sub/
  );

  // 11. Missing email when expected principal is supplied fails closed (sub alone insufficient)
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: expectedEmail,
        env: {},
        fetchFn: makeFetch(200, { sub: '100000000001' }),
      }),
    /missing email for --expected-principal/
  );

  // 12. Wrong project fails closed
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-staging',
        expectedPrincipal: expectedEmail,
        env: {},
        fetchFn: makeFetch(200, { email: expectedEmail }),
      }),
    /Production project mismatch/
  );

  // 13. GOOGLE_CLOUD_PROJECT mismatch fails closed
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: expectedEmail,
        env: { GOOGLE_CLOUD_PROJECT: 'other-project' },
        fetchFn: makeFetch(200, { email: expectedEmail }),
      }),
    /GOOGLE_CLOUD_PROJECT="other-project"/
  );

  // 14. GCLOUD_PROJECT mismatch fails closed
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: expectedEmail,
        env: { GCLOUD_PROJECT: 'other-project' },
        fetchFn: makeFetch(200, { email: expectedEmail }),
      }),
    /GCLOUD_PROJECT="other-project"/
  );

  // 15. Accidental FIRESTORE_EMULATOR_HOST on production target fails closed
  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: makeCred(),
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: expectedEmail,
        env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' },
        fetchFn: makeFetch(200, { email: expectedEmail }),
      }),
    /FIRESTORE_EMULATOR_HOST/
  );

  // 17. Verify migrate-workspace-hearings.mjs runs verifyAdminCredentialPrincipal before getFirestore(app)
  const migSrc = fs.readFileSync(path.resolve(process.cwd(), 'scripts/migrate-workspace-hearings.mjs'), 'utf8');
  const verifyIdx = migSrc.indexOf('await verifyAdminCredentialPrincipal(');
  const firestoreIdx = migSrc.indexOf('const db = getFirestore(app);');
  assert.ok(verifyIdx !== -1 && firestoreIdx !== -1);
  assert.ok(verifyIdx < firestoreIdx, 'verifyAdminCredentialPrincipal must run before getFirestore(app)');
  assert.doesNotMatch(migSrc, /gcloud.*get-value.*account/);
});

test('createImpersonatedFirebaseCredential: validates token, expiry, refresh, and principal verification', async () => {
  const saEmail = 'advdiary-migration-reader@adv-diary-100ff.iam.gserviceaccount.com';
  const fakeSourceClient = { request: async () => ({}) };

  // 1. Missing inputs fail closed
  assert.throws(
    () => createImpersonatedFirebaseCredential({ sourceClient: null, targetPrincipal: saEmail, ImpersonatedCtor: class {} }),
    /sourceClient is required/
  );
  assert.throws(
    () => createImpersonatedFirebaseCredential({ sourceClient: fakeSourceClient, targetPrincipal: '  ', ImpersonatedCtor: class {} }),
    /targetPrincipal is required/
  );
  assert.throws(
    () => createImpersonatedFirebaseCredential({ sourceClient: fakeSourceClient, targetPrincipal: saEmail, ImpersonatedCtor: null }),
    /Impersonated constructor is required/
  );

  // 2. Valid token + future expiry returns { access_token, expires_in } and refreshes through underlying client
  let nowMs = 1_700_000_000_000;
  let callCount = 0;
  class FakeImpersonatedValid {
    constructor(opts) {
      this.opts = opts;
      this.credentials = {};
    }
    async getAccessToken() {
      callCount += 1;
      const token = callCount === 1 ? 'ya29.imp-token-1' : 'ya29.imp-token-2';
      this.credentials.expiry_date = nowMs + (callCount === 1 ? 3600_000 : 1800_000);
      return { token };
    }
  }
  const cred = createImpersonatedFirebaseCredential({
    sourceClient: fakeSourceClient,
    targetPrincipal: saEmail,
    ImpersonatedCtor: FakeImpersonatedValid,
    nowFn: () => nowMs,
  });
  const firstTok = await cred.getAccessToken();
  assert.deepEqual(firstTok, { access_token: 'ya29.imp-token-1', expires_in: 3600 });
  nowMs += 3500_000;
  const refreshedTok = await cred.getAccessToken();
  assert.deepEqual(refreshedTok, { access_token: 'ya29.imp-token-2', expires_in: 1800 });

  // 3. Empty token fails closed
  class FakeImpersonatedEmptyToken {
    constructor() { this.credentials = { expiry_date: nowMs + 60_000 }; }
    async getAccessToken() { return { token: '   ' }; }
  }
  const emptyCred = createImpersonatedFirebaseCredential({
    sourceClient: fakeSourceClient,
    targetPrincipal: saEmail,
    ImpersonatedCtor: FakeImpersonatedEmptyToken,
    nowFn: () => nowMs,
  });
  await assert.rejects(() => emptyCred.getAccessToken(), /empty token/);

  // 4. Missing or invalid expiry fails closed (no fallback expiry)
  for (const badExpiry of [undefined, null, NaN, '2026-12-14T00:00:00Z']) {
    class FakeImpersonatedBadExpiry {
      constructor() { this.credentials = { expiry_date: badExpiry }; }
      async getAccessToken() { return { token: 'ya29.valid-shape' }; }
    }
    const badExpCred = createImpersonatedFirebaseCredential({
      sourceClient: fakeSourceClient,
      targetPrincipal: saEmail,
      ImpersonatedCtor: FakeImpersonatedBadExpiry,
      nowFn: () => nowMs,
    });
    await assert.rejects(() => badExpCred.getAccessToken(), /missing a valid numeric expiry_date/);
  }

  // 5. Expired / non-future expiry fails closed
  class FakeImpersonatedExpired {
    constructor() { this.credentials = { expiry_date: nowMs }; }
    async getAccessToken() { return { token: 'ya29.expired-token' }; }
  }
  const expCred = createImpersonatedFirebaseCredential({
    sourceClient: fakeSourceClient,
    targetPrincipal: saEmail,
    ImpersonatedCtor: FakeImpersonatedExpired,
    nowFn: () => nowMs,
  });
  await assert.rejects(() => expCred.getAccessToken(), /expired or has a non-future expiry/);

  // 6. Adapted credential integrates with verifyAdminCredentialPrincipal (pass & mismatch)
  const verified = await verifyAdminCredentialPrincipal({
    credential: cred,
    targetEnv: 'production',
    expectedProjectId: 'adv-diary-100ff',
    expectedPrincipal: saEmail,
    env: {},
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ email: saEmail, email_verified: 'true' }),
    }),
  });
  assert.equal(verified.verified, true);
  assert.equal(verified.principal, saEmail);

  await assert.rejects(
    () =>
      verifyAdminCredentialPrincipal({
        credential: cred,
        targetEnv: 'production',
        expectedProjectId: 'adv-diary-100ff',
        expectedPrincipal: 'wrong@adv-diary-100ff.iam.gserviceaccount.com',
        env: {},
        fetchFn: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ email: saEmail, email_verified: 'true' }),
        }),
      }),
    /Principal mismatch/
  );
});
