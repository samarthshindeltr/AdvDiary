import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  computeCanonicalHash,
  resolveRollbackTargetProject,
  runRollbackWorkflow,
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

test('forward migration CLI: --target-env=staging fail-closed guards, credential check, and non-secret preflight', () => {
  const dir = makeTempDir();
  try {
    const runCli = (cliArgs, extraEnv = {}) =>
      spawnSync('node', ['scripts/migrate-workspace-hearings.mjs', ...cliArgs], {
        encoding: 'utf8',
        env: { ...process.env, ...extraEnv },
      });

    // 1. Production project rejected in staging mode
    const prodInStaging = runCli([
      '--target-env=staging',
      '--project=adv-diary-100ff',
      '--allow-staging-project=adv-diary-100ff',
      '--workspace=ws-1',
    ]);
    assert.equal(prodInStaging.status, 1);
    assert.match(prodInStaging.stderr, /production project ID cannot be used/);

    // 2. Staging without matching --allow-staging-project rejected
    const missingAllow = runCli([
      '--target-env=staging',
      '--project=adv-diary-staging-test',
      '--workspace=ws-1',
    ]);
    assert.equal(missingAllow.status, 1);
    assert.match(missingAllow.stderr, /requires --allow-staging-project=adv-diary-staging-test/);

    // 3. Production target-env without --allow-production rejected
    const missingProdFlag = runCli([
      '--target-env=production',
      '--project=adv-diary-100ff',
      '--workspace=ws-1',
    ]);
    assert.equal(missingProdFlag.status, 1);
    assert.match(missingProdFlag.stderr, /requires explicit --allow-production/);

    // 4. Production credential rejected when targeting staging
    const fakeProdCred = path.join(dir, 'prod-cred.json');
    fs.writeFileSync(
      fakeProdCred,
      JSON.stringify({ project_id: 'adv-diary-100ff', client_email: 'test@example.iam.gserviceaccount.com' }),
      'utf8'
    );
    const mismatchedCred = runCli(
      [
        '--target-env=staging',
        '--project=adv-diary-staging-test',
        '--allow-staging-project=adv-diary-staging-test',
        '--workspace=ws-1',
      ],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeProdCred }
    );
    assert.equal(mismatchedCred.status, 1);
    assert.match(mismatchedCred.stderr, /Credential project_id "adv-diary-100ff" != expected "adv-diary-staging-test"/);

    // 5. Valid staging args print non-secret preflight before firebase-admin check
    const fakeStagingCred = path.join(dir, 'staging-cred.json');
    fs.writeFileSync(
      fakeStagingCred,
      JSON.stringify({ project_id: 'adv-diary-staging-test', client_email: 'staging@example.iam.gserviceaccount.com' }),
      'utf8'
    );
    const validPreflight = runCli(
      [
        '--target-env=staging',
        '--project=adv-diary-staging-test',
        '--allow-staging-project=adv-diary-staging-test',
        '--workspace=ws-1',
      ],
      { GOOGLE_APPLICATION_CREDENTIALS: fakeStagingCred }
    );
    assert.ok(validPreflight.status === 0 || validPreflight.status === 2);
    assert.match(validPreflight.stdout, /=== MIGRATION PREFLIGHT \(NON-SECRET\) ===/);
    assert.match(validPreflight.stdout, /Selected environment\s*:\s*staging/);
    assert.match(validPreflight.stdout, /Selected Firebase project\s*:\s*adv-diary-staging-test/);
    assert.match(validPreflight.stdout, /Production ID comparison\s*:\s*ISOLATED_FROM_PRODUCTION/);
    assert.match(validPreflight.stdout, /Dry-run\/write mode\s*:\s*DRY-RUN/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
