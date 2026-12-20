#!/usr/bin/env node
/**
 * ADV-Diary — Local Admin SDK Migration & Rollback Utility (Step 4)
 *
 * Moves workspace hearings from:
 *   users/{workspaceId}/cases/{caseId}/hearings/{hearingId}
 * to canonical workspace-scoped collection:
 *   users/{workspaceId}/hearings/{hearingId}
 *
 * SAFETY CONTROLS:
 * 1. Project ID MUST be explicitly verified as "adv-diary-100ff".
 * 2. Active IAM principal is verified and logged before any read/write.
 * 3. Defaults to --dry-run (read-only). Writes require BOTH
 *    --confirm-write AND --project=adv-diary-100ff.
 * 4. Strict path allowlist rejects any unexpected Firestore document path.
 * 5. Never stores or commits credentials; reads ADC/GOOGLE_APPLICATION_CREDENTIALS at runtime.
 * 6. Append-only NDJSON journal logs structural IDs, hashes, and timestamps ONLY (zero PII).
 * 7. Uses WriteBatch chunks <= 250 operations and re-reads every destination doc hash on ambiguous commit errors.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  assertSafeIdentifier,
  createImpersonatedFirebaseCredential,
  resolveRollbackTargetProject,
  runRollbackWorkflow,
  verifyAdminCredentialPrincipal,
} from './rollback-lib.mjs';

const EXPECTED_PROJECT_ID = 'adv-diary-100ff';
const MAX_BATCH_OPS = 250;
const ALLOWED_SOURCE_PATH_RE = /^users\/[^/]+\/cases\/[^/]+\/hearings\/[^/]+$/;
const ALLOWED_DEST_PATH_RE = /^users\/[^/]+\/hearings\/[^/]+$/;
const ALLOWED_CASE_PATH_RE = /^users\/[^/]+\/cases\/[^/]+$/;
const LEGACY_INITIAL_ID_RE = /^initial-(\d{4}-\d{2}-\d{2})$/;

function parseArgs(argv) {
  const args = {
    project: '',
    workspace: '',
    journal: '',
    manifest: '',
    rollbackJournal: '',
    targetEnv: '',
    allowStagingProject: '',
    allowProduction: false,
    expectedPrincipal: '',
    impersonateServiceAccount: '',
    confirmWrite: false,
    dryRunFlag: false,
    executeFlag: false,
    dryRun: true,
    rollback: false,
    batchSize: 250,
  };
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--confirm-write') args.confirmWrite = true;
    else if (token === '--dry-run') args.dryRunFlag = true;
    else if (token === '--execute') args.executeFlag = true;
    else if (token === '--rollback') args.rollback = true;
    else if (token.startsWith('--project=')) args.project = token.slice('--project='.length);
    else if (token === '--project' && argv[i + 1]) args.project = argv[++i];
    else if (token.startsWith('--workspace=')) args.workspace = token.slice('--workspace='.length);
    else if (token === '--workspace' && argv[i + 1]) args.workspace = argv[++i];
    else if (token.startsWith('--journal=')) args.journal = token.slice('--journal='.length);
    else if (token === '--journal' && argv[i + 1]) args.journal = argv[++i];
    else if (token.startsWith('--manifest=')) args.manifest = token.slice('--manifest='.length);
    else if (token === '--manifest' && argv[i + 1]) args.manifest = argv[++i];
    else if (token.startsWith('--rollback-journal=')) args.rollbackJournal = token.slice('--rollback-journal='.length);
    else if (token === '--rollback-journal' && argv[i + 1]) args.rollbackJournal = argv[++i];
    else if (token.startsWith('--target-env=')) args.targetEnv = token.slice('--target-env='.length);
    else if (token === '--target-env' && argv[i + 1]) args.targetEnv = argv[++i];
    else if (token.startsWith('--allow-staging-project=')) args.allowStagingProject = token.slice('--allow-staging-project='.length);
    else if (token === '--allow-staging-project' && argv[i + 1]) args.allowStagingProject = argv[++i];
    else if (token === '--allow-production') args.allowProduction = true;
    else if (token.startsWith('--expected-principal=')) args.expectedPrincipal = token.slice('--expected-principal='.length);
    else if (token === '--expected-principal' && argv[i + 1]) args.expectedPrincipal = argv[++i];
    else if (token.startsWith('--impersonate-service-account=')) args.impersonateServiceAccount = token.slice('--impersonate-service-account='.length);
    else if (token === '--impersonate-service-account' && argv[i + 1]) args.impersonateServiceAccount = argv[++i];
    else if (token.startsWith('--batch-size=')) args.batchSize = Number(token.slice('--batch-size='.length));
    else if (token === '--batch-size' && argv[i + 1]) args.batchSize = Number(argv[++i]);
  }
  if (!args.rollback && !args.journal) {
    args.journal = './migration-journal.ndjson';
  }
  if (args.dryRunFlag && args.executeFlag) {
    throw new Error('Ambiguous CLI flags: cannot combine --dry-run and --execute.');
  }
  if (args.executeFlag && !args.confirmWrite) {
    throw new Error('Write attempt blocked: --execute requires explicit --confirm-write.');
  }
  args.dryRun = !(args.executeFlag && args.confirmWrite);
  return args;
}

function assertAllowedPath(docPath, regex) {
  if (!regex.test(docPath)) {
    throw new Error(`Security halt: disallowed Firestore document path "${docPath}"`);
  }
}

function isValidCalendarDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function normalizeHearingId(caseId, rawDocId, date) {
  const legacyMatch = LEGACY_INITIAL_ID_RE.exec(rawDocId);
  if (!legacyMatch) {
    return { ok: true, canonicalId: rawDocId };
  }
  const embeddedDate = legacyMatch[1];
  if (!isValidCalendarDate(embeddedDate)) {
    return { ok: false, reason: 'malformed_legacy_id', detail: `Invalid embedded date "${embeddedDate}".` };
  }
  if (date && date !== embeddedDate) {
    return { ok: false, reason: 'legacy_date_mismatch', detail: `Embedded "${embeddedDate}" != field date "${date}".` };
  }
  return { ok: true, canonicalId: `initial-${caseId}-${embeddedDate}` };
}

function toLegacyHearingId(caseId, canonicalId, date) {
  const prefix = `initial-${caseId}-`;
  if (!canonicalId.startsWith(prefix)) {
    return { ok: true, legacyId: canonicalId };
  }
  const embeddedDate = canonicalId.slice(prefix.length);
  if (!isValidCalendarDate(embeddedDate)) {
    return { ok: false, detail: `Malformed canonical initial date "${embeddedDate}".` };
  }
  if (date && date !== embeddedDate) {
    return { ok: false, detail: `Canonical initial date "${embeddedDate}" != hearing date "${date}".` };
  }
  return { ok: true, legacyId: `initial-${embeddedDate}` };
}

function extractTs(val) {
  if (!val || typeof val !== 'object') return null;
  const s = typeof val.seconds === 'number' ? val.seconds : val._seconds;
  const ns = typeof val.nanoseconds === 'number' ? val.nanoseconds : val._nanoseconds;
  if (Number.isInteger(s) && Number.isInteger(ns) && ns >= 0 && ns <= 999_999_999) {
    return { seconds: s, nanoseconds: ns };
  }
  return null;
}

function canonicalize(val) {
  if (val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return val;
  const ts = extractTs(val);
  if (ts) return { __fsTs: true, s: ts.seconds, ns: ts.nanoseconds };
  if (val instanceof Date) return { __dateIso: val.toISOString() };
  if (Array.isArray(val)) return val.map(canonicalize);
  if (typeof val === 'object') {
    return Object.fromEntries(
      Object.entries(val)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonicalize(v)])
    );
  }
  return String(val);
}

function computeCanonicalHash(data, ownerFallback) {
  const norm = { ...data };
  if (ownerFallback && norm.ownerId === undefined) norm.ownerId = ownerFallback;
  return crypto.createHash('sha256').update(JSON.stringify(canonicalize(norm))).digest('hex');
}

function appendJournalEvent(journalPath, event) {
  // Strictly allow only non-PII structural keys in audit log
  const sanitized = {
    eventId: event.eventId,
    runId: event.runId,
    type: event.type,
    timestampIso: event.timestampIso,
    workspaceId: event.workspaceId,
    caseId: event.caseId,
    sourcePath: event.sourcePath,
    originalDocId: event.originalDocId,
    canonicalDocId: event.canonicalDocId,
    contentHash: event.contentHash,
    ...(event.action ? { action: event.action } : {}),
    ...(event.batchId ? { batchId: event.batchId } : {}),
    ...(event.anomalyCode ? { anomalyCode: event.anomalyCode } : {}),
    ...(event.detail ? { detail: event.detail } : {}),
  };
  fs.appendFileSync(journalPath, `${JSON.stringify(sanitized)}\n`, 'utf8');
}

function detectActivePrincipal(expectedProjectId, targetEnv, impersonateServiceAccount = '') {
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credPath !== undefined && credPath !== '') {
    if (!fs.existsSync(credPath)) {
      throw new Error(`GOOGLE_APPLICATION_CREDENTIALS file not found: "${credPath}".`);
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(credPath, 'utf8'));
    } catch {
      throw new Error('GOOGLE_APPLICATION_CREDENTIALS contains malformed JSON.');
    }
    if (!parsed || typeof parsed.project_id !== 'string' || !parsed.project_id.trim()) {
      throw new Error('GOOGLE_APPLICATION_CREDENTIALS is missing required "project_id".');
    }
    if (parsed.project_id !== expectedProjectId) {
      throw new Error(`Credential project_id "${parsed.project_id}" != expected "${expectedProjectId}".`);
    }
    if (!parsed.client_email || typeof parsed.client_email !== 'string') {
      throw new Error('GOOGLE_APPLICATION_CREDENTIALS is missing required "client_email".');
    }
    return {
      principal: parsed.client_email,
      source: 'GOOGLE_APPLICATION_CREDENTIALS',
      credentialCheck: `MATCHED (${parsed.project_id})`,
    };
  }
  if (targetEnv === 'emulator') {
    return {
      principal: 'emulator-local',
      source: 'FIRESTORE_EMULATOR_HOST',
      credentialCheck: 'EMULATOR_MODE (no service account required)',
    };
  }
  if (impersonateServiceAccount && impersonateServiceAccount.trim()) {
    return {
      principal: `${impersonateServiceAccount.trim()} (pending impersonated token verification)`,
      source: 'impersonated_service_account',
      credentialCheck: 'IMPERSONATION_PENDING_TOKEN_VERIFICATION',
    };
  }
  return {
    principal: '(pending ADC token verification)',
    source: 'ADC',
    credentialCheck: 'ADC_PENDING_TOKEN_VERIFICATION',
  };
}

async function commitBatchWithAmbiguityRecovery(db, journalPath, runId, actions, workspaceId) {
  const batchId = `batch_${crypto.randomUUID()}`;
  const batch = db.batch();
  for (const act of actions) {
    assertAllowedPath(act.destPath, ALLOWED_DEST_PATH_RE);
    appendJournalEvent(journalPath, {
      eventId: crypto.randomUUID(),
      runId,
      type: 'INTENT',
      timestampIso: new Date().toISOString(),
      workspaceId,
      caseId: act.caseId,
      sourcePath: act.sourcePath,
      originalDocId: act.originalDocId,
      canonicalDocId: act.canonicalDocId,
      contentHash: act.contentHash,
      action: 'copy',
      batchId,
    });
    batch.set(db.doc(act.destPath), act.destPayload);
  }

  try {
    await batch.commit();
    for (const act of actions) {
      appendJournalEvent(journalPath, {
        eventId: crypto.randomUUID(),
        runId,
        type: 'COMMITTED',
        timestampIso: new Date().toISOString(),
        workspaceId,
        caseId: act.caseId,
        sourcePath: act.sourcePath,
        originalDocId: act.originalDocId,
        canonicalDocId: act.canonicalDocId,
        contentHash: act.contentHash,
        action: 'copy',
        batchId,
      });
    }
    return { committed: actions.length, retriedRemaining: [] };
  } catch (err) {
    // Ambiguous commit outcome: NEVER blindly retry without re-reading every doc hash from live Firestore.
    console.warn(`[${batchId}] Ambiguous batch commit outcome (${err?.message || err}); verifying destination hashes...`);
    const remaining = [];
    for (const act of actions) {
      const snap = await db.doc(act.destPath).get();
      if (snap.exists) {
        const liveHash = computeCanonicalHash(snap.data() || {}, workspaceId);
        if (liveHash === act.contentHash) {
          appendJournalEvent(journalPath, {
            eventId: crypto.randomUUID(),
            runId,
            type: 'COMMITTED',
            timestampIso: new Date().toISOString(),
            workspaceId,
            caseId: act.caseId,
            sourcePath: act.sourcePath,
            originalDocId: act.originalDocId,
            canonicalDocId: act.canonicalDocId,
            contentHash: act.contentHash,
            action: 'copy',
            batchId,
            detail: 'Verified committed via post-ambiguity destination re-read.',
          });
          continue;
        }
      }
      remaining.push(act);
    }
    return { committed: actions.length - remaining.length, retriedRemaining: remaining };
  }
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv);
  } catch (err) {
    console.error(`ERROR: ${err?.message || err}`);
    process.exit(1);
  }

  let activeProjectId = '';
  let activeTargetEnv = '';
  try {
    const resolved = resolveRollbackTargetProject({
      project: args.project,
      targetEnv: args.targetEnv,
      allowStagingProject: args.allowStagingProject,
      allowProduction: args.allowProduction,
      emulatorHost: process.env.FIRESTORE_EMULATOR_HOST || '',
    });
    activeProjectId = resolved.projectId;
    activeTargetEnv = resolved.targetEnv;
  } catch (err) {
    console.error(`ERROR: ${err?.message || err}`);
    process.exit(1);
  }

  if (activeTargetEnv !== 'staging' && args.allowStagingProject) {
    console.error(`ERROR: Ambiguous CLI flags: --allow-staging-project cannot be combined with --target-env=${activeTargetEnv}.`);
    process.exit(1);
  }
  if (activeTargetEnv !== 'production' && args.allowProduction) {
    console.error(`ERROR: Ambiguous CLI flags: --allow-production cannot be combined with --target-env=${activeTargetEnv}.`);
    process.exit(1);
  }
  if (activeTargetEnv !== 'emulator' && process.env.FIRESTORE_EMULATOR_HOST) {
    console.error(`ERROR: Environment override blocked: FIRESTORE_EMULATOR_HOST is set while --target-env=${activeTargetEnv}.`);
    process.exit(1);
  }
  for (const envKey of ['GOOGLE_CLOUD_PROJECT', 'GCLOUD_PROJECT']) {
    const envVal = process.env[envKey];
    if (envVal && envVal.trim() !== activeProjectId) {
      console.error(`ERROR: Environment override blocked: ${envKey}="${envVal}" != selected project "${activeProjectId}".`);
      process.exit(1);
    }
  }
  if (!Number.isInteger(args.batchSize) || args.batchSize < 1 || args.batchSize > MAX_BATCH_OPS) {
    console.error(`ERROR: --batch-size must be between 1 and ${MAX_BATCH_OPS}.`);
    process.exit(1);
  }
  try {
    assertSafeIdentifier(args.workspace, 'workspaceId');
  } catch (err) {
    console.error(`ERROR: ${err?.message || err}`);
    process.exit(1);
  }
  if (activeTargetEnv === 'production') {
    if (!args.expectedPrincipal || !args.expectedPrincipal.trim()) {
      console.error('ERROR: Production execution blocked: --expected-principal=<email> is required.');
      process.exit(1);
    }
    if (!args.impersonateServiceAccount || !args.impersonateServiceAccount.trim()) {
      console.error('ERROR: Production execution blocked: --impersonate-service-account=<email> is required.');
      process.exit(1);
    }
    if (args.impersonateServiceAccount.trim().toLowerCase() !== args.expectedPrincipal.trim().toLowerCase()) {
      console.error('ERROR: Production execution blocked: --impersonate-service-account must match --expected-principal.');
      process.exit(1);
    }
  }

  let identity;
  try {
    identity = detectActivePrincipal(activeProjectId, activeTargetEnv, args.impersonateServiceAccount);
  } catch (err) {
    console.error(`ERROR: ${err?.message || err}`);
    process.exit(1);
  }

  const prodComparison =
    activeProjectId === EXPECTED_PROJECT_ID ? 'MATCHES_PRODUCTION' : 'ISOLATED_FROM_PRODUCTION';
  const expectedProjectDisplay =
    activeTargetEnv === 'staging'
      ? args.allowStagingProject
      : activeTargetEnv === 'production'
        ? EXPECTED_PROJECT_ID
        : activeProjectId;
  const warnings = [];
  if (activeTargetEnv === 'production') {
    warnings.push('TARGETING_PRODUCTION (explicit --allow-production supplied)');
  }
  if (!args.dryRun && args.confirmWrite) {
    warnings.push('WRITE_MODE_ENABLED (Firestore mutations permitted)');
  }
  console.log('=== MIGRATION PREFLIGHT (NON-SECRET) ===');
  console.log(`Selected environment       : ${activeTargetEnv}`);
  console.log(`Selected Firebase project  : ${activeProjectId}`);
  console.log(`Expected project           : ${expectedProjectDisplay}`);
  console.log(`Production ID comparison   : ${prodComparison} (production=${EXPECTED_PROJECT_ID})`);
  console.log(`Credential project check   : ${identity.credentialCheck}`);
  console.log(`Authentication mode        : ${identity.source} (${identity.principal})`);
  console.log(`Target workspace identity  : ${args.workspace}`);
  console.log(`Dry-run/write mode         : ${args.dryRun ? 'DRY-RUN (no writes permitted)' : 'WRITE CONFIRMED'}`);
  console.log(`Confirmation status        : ${args.confirmWrite ? 'CONFIRMED' : 'NOT_CONFIRMED'}`);
  console.log(`Safety warnings            : ${warnings.length > 0 ? warnings.join('; ') : 'NONE'}`);
  console.log(`Direction                  : ${args.rollback ? 'ROLLBACK (dest -> source)' : 'MIGRATE (source -> dest)'}`);
  console.log(`Journal file               : ${path.resolve(args.journal)}`);

  let applicationDefault, initializeApp, getFirestore;
  try {
    ({ applicationDefault, initializeApp } = await import('firebase-admin/app'));
    ({ getFirestore } = await import('firebase-admin/firestore'));
  } catch {
    console.error('ERROR: firebase-admin is not installed in this environment. Install it only in an isolated admin runner.');
    process.exit(2);
  }

  let credential;
  if (activeTargetEnv !== 'emulator') {
    if (activeTargetEnv === 'production' || (args.impersonateServiceAccount && args.impersonateServiceAccount.trim())) {
      if (!args.impersonateServiceAccount || !args.impersonateServiceAccount.trim()) {
        throw new Error('Production execution blocked: --impersonate-service-account=<email> is required.');
      }
      let GoogleAuth, Impersonated;
      try {
        ({ GoogleAuth, Impersonated } = await import('google-auth-library'));
      } catch {
        console.error('ERROR: google-auth-library is not installed in this environment. Install it only in an isolated admin runner.');
        process.exit(2);
      }
      const sourceClient = await new GoogleAuth().getClient();
      credential = createImpersonatedFirebaseCredential({
        sourceClient,
        targetPrincipal: args.impersonateServiceAccount.trim(),
        ImpersonatedCtor: Impersonated,
      });
    } else {
      credential = applicationDefault();
    }
  }
  const app = credential
    ? initializeApp({ credential, projectId: activeProjectId })
    : initializeApp({ projectId: activeProjectId });
  if (app.options.projectId !== activeProjectId) {
    throw new Error(`Initialized Firebase App projectId "${app.options.projectId}" mismatch.`);
  }
  const verifiedIdentity = await verifyAdminCredentialPrincipal({
    credential,
    targetEnv: activeTargetEnv,
    expectedProjectId: activeProjectId,
    expectedPrincipal: args.expectedPrincipal,
    env: process.env,
  });
  console.log(`Verified Firebase Admin principal: ${verifiedIdentity.principal} (${verifiedIdentity.source})`);
  const db = getFirestore(app);
  const runId = `run_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;

  const casesSnap = await db.collection(`users/${args.workspace}/cases`).get();
  const sourceHearings = [];
  for (const cDoc of casesSnap.docs) {
    assertAllowedPath(cDoc.ref.path, ALLOWED_CASE_PATH_RE);
    const hSnap = await db.collection(`users/${args.workspace}/cases/${cDoc.id}/hearings`).get();
    for (const hDoc of hSnap.docs) {
      assertAllowedPath(hDoc.ref.path, ALLOWED_SOURCE_PATH_RE);
      sourceHearings.push({ caseId: cDoc.id, docId: hDoc.id, path: hDoc.ref.path, data: hDoc.data() });
    }
  }

  const destSnap = await db.collection(`users/${args.workspace}/hearings`).get();
  const destHearings = destSnap.docs.map((d) => {
    assertAllowedPath(d.ref.path, ALLOWED_DEST_PATH_RE);
    return { docId: d.id, path: d.ref.path, data: d.data() };
  });
  const destById = new Map(destHearings.map((d) => [d.docId, d]));

  console.log(`Cases scanned: ${casesSnap.size} | Source hearings: ${sourceHearings.length} | Dest hearings: ${destHearings.length}`);

  if (args.rollback) {
    if (!args.journal || !args.manifest) {
      console.error('ERROR: --rollback requires explicit --journal=<path> and --manifest=<path>.');
      process.exit(1);
    }
    const rbSummary = await runRollbackWorkflow({
      db,
      workspaceId: args.workspace,
      journalPath: path.resolve(args.journal),
      manifestPath: path.resolve(args.manifest),
      rollbackJournalPath: args.rollbackJournal
        ? path.resolve(args.rollbackJournal)
        : `${path.resolve(args.journal)}.rollback.ndjson`,
      dryRun: args.dryRun,
      confirmWrite: args.confirmWrite,
      batchSize: args.batchSize,
      expectedProjectId: activeProjectId,
    });
    console.log('Rollback summary:', JSON.stringify({
      workspaceId: rbSummary.workspaceId,
      migrationId: rbSummary.migrationId,
      sourceCollection: rbSummary.sourceCollection,
      destinationCollection: rbSummary.destinationCollection,
      toRestore: rbSummary.toRestore,
      toDelete: rbSummary.toDelete,
      alreadyRestored: rbSummary.alreadyRestored,
      noAction: rbSummary.noAction,
      anomalies: rbSummary.anomalies.length,
      executionPermitted: rbSummary.executionPermitted,
      dryRun: rbSummary.dryRun,
      committedOps: rbSummary.committedOps,
      parityOk: rbSummary.parity?.ok ?? null,
    }, null, 2));
    if (rbSummary.dryRun) {
      console.log('Rollback dry-run complete (zero writes performed).');
    } else {
      console.log(`Rollback complete: ${rbSummary.committedOps} operation(s) committed and parity verified.`);
    }
    return;
  }

  const actions = [];
  const anomalies = [];
  let identicalSkipped = 0;

  for (const src of sourceHearings) {
    const data = src.data;
    const hash = computeCanonicalHash(data, args.workspace);
    const norm = normalizeHearingId(src.caseId, src.docId, typeof data.date === 'string' ? data.date : undefined);
    const canonicalDocId = norm.ok ? norm.canonicalId : src.docId;

    if (!norm.ok || (data.ownerId !== undefined && data.ownerId !== args.workspace) || (data.caseId && data.caseId !== src.caseId)) {
      const code = !norm.ok ? 'MALFORMED_INITIAL_ID' : data.caseId && data.caseId !== src.caseId ? 'CASE_ID_MISMATCH' : 'OWNERSHIP_CONFLICT';
      anomalies.push({ code, path: src.path });
      appendJournalEvent(args.journal, {
        eventId: crypto.randomUUID(),
        runId,
        type: 'ANOMALY',
        timestampIso: new Date().toISOString(),
        workspaceId: args.workspace,
        caseId: src.caseId,
        sourcePath: src.path,
        originalDocId: src.docId,
        canonicalDocId,
        contentHash: hash,
        action: 'anomaly',
        anomalyCode: code,
        detail: norm.ok ? 'Ownership or caseId mismatch' : norm.detail,
      });
      continue;
    }

    const existingDest = destById.get(canonicalDocId);
    const existingHash = existingDest ? computeCanonicalHash(existingDest.data, args.workspace) : null;
    const isIdentical = existingHash === hash;

    appendJournalEvent(args.journal, {
      eventId: crypto.randomUUID(),
      runId,
      type: 'SOURCE_OBSERVED',
      timestampIso: new Date().toISOString(),
      workspaceId: args.workspace,
      caseId: src.caseId,
      sourcePath: src.path,
      originalDocId: src.docId,
      canonicalDocId,
      contentHash: hash,
      action: isIdentical ? 'skip_identical' : 'copy',
    });

    if (isIdentical) {
      identicalSkipped += 1;
      continue;
    }

    if (!existingDest) {
      actions.push({
        caseId: src.caseId,
        originalDocId: src.docId,
        canonicalDocId,
        sourcePath: src.path,
        destPath: `users/${args.workspace}/hearings/${canonicalDocId}`,
        contentHash: hash,
        destPayload: { ...data, ownerId: data.ownerId ?? args.workspace },
      });
    } else {
      anomalies.push({ code: 'SAME_TIMESTAMP_CONTENT_MISMATCH', path: src.path });
    }
  }

  console.log(`Dry-run summary -> toCopy: ${actions.length}, skippedIdentical: ${identicalSkipped}, anomalies: ${anomalies.length}`);
  if (args.dryRun) {
    const stagingFlag = activeTargetEnv === 'staging' ? ` --allow-staging-project=${activeProjectId}` : '';
    const prodFlag = activeTargetEnv === 'production' ? ' --allow-production' : '';
    console.log(
      `Dry-run complete. Re-run with --execute --confirm-write --target-env=${activeTargetEnv} --project=${activeProjectId}${stagingFlag}${prodFlag} to apply approved writes.`
    );
    return;
  }
  if (anomalies.length > 0) {
    console.error(`Aborted: ${anomalies.length} anomalies detected. Resolve anomalies before executing writes.`);
    process.exit(3);
  }

  let totalCommitted = 0;
  let queue = [...actions];
  while (queue.length > 0) {
    const chunk = queue.slice(0, args.batchSize);
    queue = queue.slice(args.batchSize);
    const res = await commitBatchWithAmbiguityRecovery(db, args.journal, runId, chunk, args.workspace);
    totalCommitted += res.committed;
    if (res.retriedRemaining.length > 0) {
      const retryRes = await commitBatchWithAmbiguityRecovery(db, args.journal, runId, res.retriedRemaining, args.workspace);
      totalCommitted += retryRes.committed;
      if (retryRes.retriedRemaining.length > 0) {
        throw new Error(`${retryRes.retriedRemaining.length} documents still failed after post-ambiguity verification.`);
      }
    }
  }
  console.log(`Committed ${totalCommitted} workspace hearings safely.`);
}

main().catch((err) => {
  console.error('Migration script failed:', err?.message || err);
  process.exit(1);
});
