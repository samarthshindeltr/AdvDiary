/**
 * ADV-Diary — Verified Migration Rollback Engine (Step 4.9 Task B)
 *
 * Pure Node ESM with zero external dependencies (works with firebase-admin Firestore
 * or any compatible mock Firestore DB in tests).
 */

import fs from 'node:fs';
import crypto from 'node:crypto';

export const EXPECTED_PROJECT_ID = 'adv-diary-100ff';
export const EMULATOR_PROJECT_ID = 'adv-diary-rules-test';
export const MAX_ROLLBACK_BATCH_OPS = 250;

/**
 * Fail-closed project-selection guard for rollback.
 * Prevents accidental production execution while allowing explicit isolated Emulator
 * or explicitly configured staging verification.
 */
export function resolveRollbackTargetProject({
  project,
  targetEnv,
  allowStagingProject = '',
  allowProduction = false,
  emulatorHost = '',
}) {
  if (typeof project !== 'string' || !project.trim()) {
    throw new Error('Rollback blocked: explicit --project=<projectId> is required.');
  }
  const cleanProject = project.trim();
  const envMode = typeof targetEnv === 'string' ? targetEnv.trim() : '';
  if (!['emulator', 'staging', 'production'].includes(envMode)) {
    throw new Error(
      `Rollback blocked: explicit --target-env=<emulator|staging|production> is required (got "${envMode || '(empty)'}").`
    );
  }
  if (envMode === 'emulator') {
    if (cleanProject === EXPECTED_PROJECT_ID) {
      throw new Error('Rollback blocked: production project ID cannot be used with --target-env=emulator.');
    }
    if (cleanProject !== EMULATOR_PROJECT_ID && !cleanProject.startsWith('demo-')) {
      throw new Error(
        `Rollback blocked: --target-env=emulator only permits "${EMULATOR_PROJECT_ID}" or "demo-*", got "${cleanProject}".`
      );
    }
    if (!emulatorHost || !String(emulatorHost).trim()) {
      throw new Error('Rollback blocked: FIRESTORE_EMULATOR_HOST must be set when --target-env=emulator.');
    }
    return { projectId: cleanProject, targetEnv: 'emulator' };
  }
  if (envMode === 'staging') {
    if (cleanProject === EXPECTED_PROJECT_ID) {
      throw new Error('Rollback blocked: production project ID cannot be used with --target-env=staging.');
    }
    if (!allowStagingProject || allowStagingProject.trim() !== cleanProject) {
      throw new Error(
        `Rollback blocked: --target-env=staging requires --allow-staging-project=${cleanProject}.`
      );
    }
    return { projectId: cleanProject, targetEnv: 'staging' };
  }
  // production
  if (cleanProject !== EXPECTED_PROJECT_ID) {
    throw new Error(
      `Rollback blocked: --target-env=production requires --project=${EXPECTED_PROJECT_ID}, got "${cleanProject}".`
    );
  }
  if (!allowProduction) {
    throw new Error(
      'Rollback blocked: production execution requires explicit --allow-production authorization.'
    );
  }
  return { projectId: cleanProject, targetEnv: 'production' };
}
const LEGACY_INITIAL_ID_RE = /^initial-(\d{4}-\d{2}-\d{2})$/;
const ALLOWED_FORWARD_EVENT_TYPES = new Set([
  'SOURCE_OBSERVED',
  'INTENT',
  'COMMITTED',
  'ANOMALY',
]);
const ALLOWED_ROLLBACK_EVENT_TYPES = new Set([
  'ROLLBACK_INTENT',
  'ROLLBACK_COMMITTED',
  'ROLLBACK_ANOMALY',
]);

export function assertSafeIdentifier(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) {
    throw new Error(`Invalid ${label}: must be a non-empty string <= 128 chars.`);
  }
  if (value.includes('/') || value.includes('\\') || value.includes('..')) {
    throw new Error(`Security halt: disallowed path characters in ${label} "${value}".`);
  }
}

export function buildWorkspacePathRegexes(workspaceId) {
  assertSafeIdentifier(workspaceId, 'workspaceId');
  const esc = workspaceId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    sourceRe: new RegExp(`^users/${esc}/cases/[^/]+/hearings/[^/]+$`),
    destRe: new RegExp(`^users/${esc}/hearings/[^/]+$`),
    caseRe: new RegExp(`^users/${esc}/cases/[^/]+$`),
  };
}

export function assertAllowedPath(docPath, regex, label = 'document') {
  if (typeof docPath !== 'string' || docPath.includes('..') || docPath.includes('\\') || !regex.test(docPath)) {
    throw new Error(`Security halt: disallowed ${label} path "${docPath}".`);
  }
}

export function isValidCalendarDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function normalizeHearingId(caseId, rawDocId, date) {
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

export function toLegacyHearingId(caseId, canonicalId, date) {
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

export function extractTs(val) {
  if (!val || typeof val !== 'object') return null;
  const s = typeof val.seconds === 'number' ? val.seconds : val._seconds;
  const ns = typeof val.nanoseconds === 'number' ? val.nanoseconds : val._nanoseconds;
  if (Number.isInteger(s) && Number.isInteger(ns) && ns >= 0 && ns <= 999_999_999) {
    return { seconds: s, nanoseconds: ns };
  }
  return null;
}

export function compareTimestamps(a, b) {
  const ta = extractTs(a);
  const tb = extractTs(b);
  if (!ta || !tb) {
    return { comparable: false, reason: 'Missing or invalid Firestore Timestamp for updatedAt.' };
  }
  if (ta.seconds !== tb.seconds) {
    return { comparable: true, order: ta.seconds > tb.seconds ? 1 : -1 };
  }
  if (ta.nanoseconds !== tb.nanoseconds) {
    return { comparable: true, order: ta.nanoseconds > tb.nanoseconds ? 1 : -1 };
  }
  return { comparable: true, order: 0 };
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

export function computeCanonicalHash(data, ownerFallback) {
  const norm = { ...data };
  if (ownerFallback && norm.ownerId === undefined) norm.ownerId = ownerFallback;
  return crypto.createHash('sha256').update(JSON.stringify(canonicalize(norm))).digest('hex');
}

export function deterministicRollbackOpId(migrationId, workspaceId, action, targetPath, contentHash) {
  return crypto
    .createHash('sha256')
    .update(`${migrationId}|${workspaceId}|${action}|${targetPath}|${contentHash || 'delete'}`)
    .digest('hex')
    .slice(0, 24);
}

export function appendRollbackJournalEvent(journalPath, event) {
  const sanitized = {
    eventId: event.eventId,
    opId: event.opId,
    migrationId: event.migrationId,
    rollbackRunId: event.rollbackRunId,
    type: event.type,
    timestampIso: event.timestampIso,
    workspaceId: event.workspaceId,
    caseId: event.caseId,
    targetPath: event.targetPath,
    legacyDocId: event.legacyDocId,
    canonicalDocId: event.canonicalDocId,
    contentHash: event.contentHash ?? null,
    ...(event.batchId ? { batchId: event.batchId } : {}),
    ...(event.anomalyCode ? { anomalyCode: event.anomalyCode } : {}),
    ...(event.detail ? { detail: event.detail } : {}),
  };
  fs.appendFileSync(journalPath, `${JSON.stringify(sanitized)}\n`, 'utf8');
}

/**
 * B1. Verify forward-migration NDJSON journal and cutover manifest before any rollback planning.
 */
export function verifyJournalAndManifest({
  journalPath,
  manifestPath,
  workspaceId,
  expectedProjectId = EXPECTED_PROJECT_ID,
}) {
  assertSafeIdentifier(workspaceId, 'workspaceId');
  const { sourceRe } = buildWorkspacePathRegexes(workspaceId);

  if (!journalPath || !fs.existsSync(journalPath)) {
    throw new Error(`Rollback blocked: forward-migration journal not found at "${journalPath || '(empty)'}".`);
  }
  if (!manifestPath || !fs.existsSync(manifestPath)) {
    throw new Error(`Rollback blocked: cutover manifest not found at "${manifestPath || '(empty)'}".`);
  }

  const rawJournal = fs.readFileSync(journalPath, 'utf8');
  if (!rawJournal.trim()) {
    throw new Error('Rollback blocked: forward-migration journal is empty.');
  }

  const lines = rawJournal.split(/\r?\n/);
  // Trim trailing empty line after final newline; any mid-file empty line or bad JSON fails closed.
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  if (lines.length === 0) {
    throw new Error('Rollback blocked: forward-migration journal contains no events.');
  }

  const seenEventIds = new Map();
  const observedKeys = new Map();
  const committedHashesByKey = new Map();
  const runIds = new Set();
  const anomaliesInJournal = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      throw new Error(`Rollback blocked: corrupt or truncated NDJSON journal at line ${idx + 1}.`);
    }
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) {
      throw new Error(`Rollback blocked: invalid journal event object at line ${idx + 1}.`);
    }
    const isForward = ALLOWED_FORWARD_EVENT_TYPES.has(ev.type);
    const isRollback = ALLOWED_ROLLBACK_EVENT_TYPES.has(ev.type);
    if (!isForward && !isRollback) {
      throw new Error(`Rollback blocked: unknown journal event type "${ev.type}" at line ${idx + 1}.`);
    }
    for (const reqField of ['eventId', 'runId', 'timestampIso', 'workspaceId', 'caseId', 'sourcePath', 'originalDocId', 'canonicalDocId', 'contentHash']) {
      if (typeof ev[reqField] !== 'string' || ev[reqField].length === 0) {
        throw new Error(`Rollback blocked: missing required field "${reqField}" at journal line ${idx + 1}.`);
      }
    }
    if (ev.workspaceId !== workspaceId) {
      throw new Error(`Rollback blocked: journal event workspace "${ev.workspaceId}" != requested "${workspaceId}" at line ${idx + 1}.`);
    }
    if (ev.projectId !== undefined && ev.projectId !== expectedProjectId) {
      throw new Error(`Rollback blocked: journal event projectId "${ev.projectId}" != expected "${expectedProjectId}" at line ${idx + 1}.`);
    }
    assertAllowedPath(ev.sourcePath, sourceRe, 'journal sourcePath');
    assertSafeIdentifier(ev.caseId, 'journal caseId');
    assertSafeIdentifier(ev.canonicalDocId, 'journal canonicalDocId');

    const prevEv = seenEventIds.get(ev.eventId);
    if (prevEv) {
      if (prevEv !== line) {
        throw new Error(`Rollback blocked: contradictory duplicate eventId "${ev.eventId}" at line ${idx + 1}.`);
      }
      continue;
    }
    seenEventIds.set(ev.eventId, line);
    runIds.add(ev.runId);

    const key = `${ev.caseId}::${ev.canonicalDocId}`;
    if (ev.type === 'ANOMALY') {
      anomaliesInJournal.push({ key, line: idx + 1, code: ev.anomalyCode || 'ANOMALY' });
    } else if (ev.type === 'SOURCE_OBSERVED') {
      observedKeys.set(key, ev.contentHash);
    } else if (ev.type === 'COMMITTED') {
      const prevCommittedHash = committedHashesByKey.get(key);
      if (prevCommittedHash && prevCommittedHash !== ev.contentHash) {
        throw new Error(`Rollback blocked: contradictory COMMITTED hashes for "${key}" in journal.`);
      }
      committedHashesByKey.set(key, ev.contentHash);
    }
  }

  if (anomaliesInJournal.length > 0) {
    throw new Error(
      `Rollback blocked: forward-migration journal contains ${anomaliesInJournal.length} unresolved ANOMALY event(s).`
    );
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    throw new Error(`Rollback blocked: invalid cutover manifest JSON (${err?.message || err}).`);
  }

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Rollback blocked: cutover manifest must be a JSON object.');
  }
  if (manifest.projectId !== expectedProjectId) {
    throw new Error(`Rollback blocked: manifest projectId "${manifest.projectId}" != expected "${expectedProjectId}".`);
  }
  if (manifest.workspaceId !== workspaceId) {
    throw new Error(`Rollback blocked: manifest workspaceId "${manifest.workspaceId}" != requested "${workspaceId}".`);
  }
  if (typeof manifest.migrationId !== 'string' || !manifest.migrationId) {
    throw new Error('Rollback blocked: manifest missing migrationId.');
  }
  if (!runIds.has(manifest.migrationId)) {
    throw new Error(
      `Rollback blocked: manifest migrationId "${manifest.migrationId}" was not found in forward journal.`
    );
  }
  if (!Array.isArray(manifest.cutoverKeys)) {
    throw new Error('Rollback blocked: manifest missing cutoverKeys array.');
  }

  const cutoverManifestKeys = new Set();
  for (const k of manifest.cutoverKeys) {
    if (typeof k !== 'string' || !k.includes('::')) {
      throw new Error(`Rollback blocked: invalid cutoverKeys entry "${String(k)}" in manifest.`);
    }
    if (!observedKeys.has(k) && !committedHashesByKey.has(k)) {
      throw new Error(
        `Rollback blocked: manifest cutover key "${k}" has no backing SOURCE_OBSERVED/COMMITTED record in journal.`
      );
    }
    cutoverManifestKeys.add(k);
  }

  return {
    migrationId: manifest.migrationId,
    workspaceId,
    cutoverManifestKeys,
    journalEventCount: lines.length,
    observedCount: observedKeys.size,
  };
}

/**
 * B2. Plan reverse reconciliation against live Firestore source and destination records.
 */
export function planRollback({
  workspaceId,
  migrationId,
  liveDestination,
  currentOldSource,
  cutoverManifestKeys,
}) {
  const { sourceRe, destRe } = buildWorkspacePathRegexes(workspaceId);
  const anomalies = [];
  const sourceWrites = [];
  const sourceDeletes = [];
  let alreadyRestoredCount = 0;

  const oldByTargetPath = new Map();
  const oldByCompositeKey = new Map();
  for (const oldRec of currentOldSource) {
    assertAllowedPath(oldRec.path, sourceRe, 'old source');
    oldByTargetPath.set(oldRec.path, oldRec);
    const norm = normalizeHearingId(oldRec.caseId, oldRec.docId, typeof oldRec.data?.date === 'string' ? oldRec.data.date : '');
    if (norm.ok) {
      oldByCompositeKey.set(`${oldRec.caseId}::${norm.canonicalId}`, oldRec);
    }
  }

  const mappedTargetPaths = new Map();
  const liveDestCompositeKeys = new Set();

  for (const dest of liveDestination) {
    assertAllowedPath(dest.path, destRe, 'destination');
    const caseId = typeof dest.data?.caseId === 'string' ? dest.data.caseId : '';
    if (!caseId) {
      anomalies.push({
        code: 'UNVERIFIED_ORIGIN',
        caseId: '',
        canonicalDocId: dest.docId,
        destPath: dest.path,
        detail: 'Destination hearing is missing caseId.',
      });
      continue;
    }
    assertSafeIdentifier(caseId, 'destination caseId');
    if (dest.data?.ownerId !== undefined && dest.data.ownerId !== workspaceId) {
      anomalies.push({
        code: 'OWNERSHIP_CONFLICT',
        caseId,
        canonicalDocId: dest.docId,
        destPath: dest.path,
        detail: `Destination ownerId "${dest.data.ownerId}" != workspace "${workspaceId}".`,
      });
      continue;
    }

    const key = `${caseId}::${dest.docId}`;
    liveDestCompositeKeys.add(key);

    const legacyMap = toLegacyHearingId(
      caseId,
      dest.docId,
      typeof dest.data?.date === 'string' ? dest.data.date : ''
    );
    if (!legacyMap.ok) {
      anomalies.push({
        code: 'ROLLBACK_ID_COLLISION',
        caseId,
        canonicalDocId: dest.docId,
        destPath: dest.path,
        detail: legacyMap.detail,
      });
      continue;
    }

    const existingOldSameKey = oldByCompositeKey.get(key);
    const legacyDocId = existingOldSameKey ? existingOldSameKey.docId : legacyMap.legacyId;
    const targetPath = `users/${workspaceId}/cases/${caseId}/hearings/${legacyDocId}`;
    assertAllowedPath(targetPath, sourceRe, 'rollback target');

    const slotUsers = mappedTargetPaths.get(targetPath) ?? [];
    slotUsers.push({ dest, caseId, legacyDocId });
    mappedTargetPaths.set(targetPath, slotUsers);
  }

  for (const [targetPath, destGroup] of mappedTargetPaths.entries()) {
    if (destGroup.length > 1) {
      for (const item of destGroup) {
        anomalies.push({
          code: 'ROLLBACK_ID_COLLISION',
          caseId: item.caseId,
          canonicalDocId: item.dest.docId,
          sourcePath: targetPath,
          destPath: item.dest.path,
          detail: `Multiple destination hearings map to rollback target path "${targetPath}".`,
        });
      }
      continue;
    }

    const { dest, caseId, legacyDocId } = destGroup[0];
    const existingOld = oldByTargetPath.get(targetPath);
    const destHash = computeCanonicalHash(dest.data, workspaceId);

    if (existingOld) {
      const existingNorm = normalizeHearingId(
        existingOld.caseId,
        existingOld.docId,
        typeof existingOld.data?.date === 'string' ? existingOld.data.date : ''
      );
      if (!existingNorm.ok || existingNorm.canonicalId !== dest.docId) {
        anomalies.push({
          code: 'ROLLBACK_ID_COLLISION',
          caseId,
          canonicalDocId: dest.docId,
          sourcePath: targetPath,
          destPath: dest.path,
          detail: `Rollback slot "${targetPath}" is occupied by unrelated old document "${existingOld.docId}".`,
        });
        continue;
      }

      const oldHash = computeCanonicalHash(existingOld.data, workspaceId);
      if (destHash === oldHash) {
        alreadyRestoredCount += 1;
        continue;
      }

      const tsCmp = compareTimestamps(dest.data.updatedAt, existingOld.data.updatedAt);
      if (!tsCmp.comparable) {
        anomalies.push({
          code: 'INVALID_TIMESTAMP',
          caseId,
          canonicalDocId: dest.docId,
          sourcePath: targetPath,
          destPath: dest.path,
          detail: tsCmp.reason,
        });
        continue;
      }
      if (tsCmp.order === 0) {
        anomalies.push({
          code: 'SAME_TIMESTAMP_CONTENT_MISMATCH',
          caseId,
          canonicalDocId: dest.docId,
          sourcePath: targetPath,
          destPath: dest.path,
          detail: 'Rollback conflict: destination and old source share identical updatedAt with different content.',
        });
        continue;
      }
      if (tsCmp.order < 0) {
        anomalies.push({
          code: 'OLDER_DESTINATION_THAN_SOURCE',
          caseId,
          canonicalDocId: dest.docId,
          sourcePath: targetPath,
          destPath: dest.path,
          detail: 'Old source hearing has newer updatedAt than destination; preserving newer source record.',
        });
        continue;
      }
    }

    sourceWrites.push({
      opId: deterministicRollbackOpId(migrationId, workspaceId, 'rollback_write', targetPath, destHash),
      action: 'rollback_write',
      caseId,
      legacyDocId,
      canonicalDocId: dest.docId,
      destPath: dest.path,
      targetPath,
      contentHash: destHash,
      sourcePayload: { ...dest.data },
    });
  }

  for (const oldRec of currentOldSource) {
    const norm = normalizeHearingId(
      oldRec.caseId,
      oldRec.docId,
      typeof oldRec.data?.date === 'string' ? oldRec.data.date : ''
    );
    if (!norm.ok) continue;
    const key = `${oldRec.caseId}::${norm.canonicalId}`;
    if (cutoverManifestKeys.has(key) && !liveDestCompositeKeys.has(key)) {
      sourceDeletes.push({
        opId: deterministicRollbackOpId(migrationId, workspaceId, 'rollback_delete', oldRec.path, null),
        action: 'rollback_delete',
        caseId: oldRec.caseId,
        legacyDocId: oldRec.docId,
        canonicalDocId: norm.canonicalId,
        targetPath: oldRec.path,
        contentHash: null,
      });
    }
  }

  return {
    workspaceId,
    migrationId,
    sourceWrites,
    sourceDeletes,
    alreadyRestoredCount,
    anomalies,
    safeToExecute: anomalies.length === 0,
  };
}

/**
 * B5. Verify source-to-destination parity after rollback execution.
 */
export function verifyRollbackParity({
  workspaceId,
  liveDestination,
  currentOldSource,
  cutoverManifestKeys,
}) {
  const { sourceRe, destRe } = buildWorkspacePathRegexes(workspaceId);
  const oldByKey = new Map();
  for (const oldRec of currentOldSource) {
    assertAllowedPath(oldRec.path, sourceRe, 'parity source');
    const norm = normalizeHearingId(oldRec.caseId, oldRec.docId, typeof oldRec.data?.date === 'string' ? oldRec.data.date : '');
    if (norm.ok) {
      oldByKey.set(`${oldRec.caseId}::${norm.canonicalId}`, oldRec);
    }
  }

  const mismatches = [];
  const destKeys = new Set();
  for (const dest of liveDestination) {
    assertAllowedPath(dest.path, destRe, 'parity destination');
    const caseId = typeof dest.data?.caseId === 'string' ? dest.data.caseId : '';
    const key = `${caseId}::${dest.docId}`;
    destKeys.add(key);
    const oldMatch = oldByKey.get(key);
    if (!oldMatch) {
      mismatches.push({ code: 'MISSING_ROLLED_BACK_SOURCE', key, destPath: dest.path });
      continue;
    }
    const dHash = computeCanonicalHash(dest.data, workspaceId);
    const oHash = computeCanonicalHash(oldMatch.data, workspaceId);
    if (dHash !== oHash) {
      mismatches.push({ code: 'HASH_MISMATCH_AFTER_ROLLBACK', key, destPath: dest.path, sourcePath: oldMatch.path });
    }
  }

  for (const key of cutoverManifestKeys) {
    if (!destKeys.has(key) && oldByKey.has(key)) {
      mismatches.push({ code: 'DELETED_RECORD_STILL_IN_SOURCE', key, sourcePath: oldByKey.get(key).path });
    }
  }

  return {
    ok: mismatches.length === 0,
    destinationCount: liveDestination.length,
    sourceCount: currentOldSource.length,
    mismatches,
  };
}

async function readWorkspaceHearingsState(db, workspaceId) {
  const { sourceRe, destRe, caseRe } = buildWorkspacePathRegexes(workspaceId);
  const casesSnap = await db.collection(`users/${workspaceId}/cases`).get();
  const currentOldSource = [];
  for (const cDoc of casesSnap.docs) {
    assertAllowedPath(cDoc.ref.path, caseRe, 'case');
    const hSnap = await db.collection(`users/${workspaceId}/cases/${cDoc.id}/hearings`).get();
    for (const hDoc of hSnap.docs) {
      assertAllowedPath(hDoc.ref.path, sourceRe, 'old source');
      currentOldSource.push({ caseId: cDoc.id, docId: hDoc.id, path: hDoc.ref.path, data: hDoc.data() });
    }
  }
  const destSnap = await db.collection(`users/${workspaceId}/hearings`).get();
  const liveDestination = destSnap.docs.map((d) => {
    assertAllowedPath(d.ref.path, destRe, 'destination');
    return { docId: d.id, path: d.ref.path, data: d.data() };
  });
  return { casesCount: casesSnap.size, currentOldSource, liveDestination };
}

async function commitRollbackBatchWithRecovery(db, rollbackJournalPath, rollbackRunId, migrationId, workspaceId, actions) {
  const { sourceRe } = buildWorkspacePathRegexes(workspaceId);
  const batchId = `rb_batch_${crypto.randomUUID().slice(0, 8)}`;
  const verifiedActions = [];
  const runtimeAnomalies = [];

  // Re-verify live destination hasn't changed concurrently right before writing
  for (const act of actions) {
    assertAllowedPath(act.targetPath, sourceRe, 'rollback target');
    if (act.action === 'rollback_write') {
      const destSnap = await db.doc(act.destPath).get();
      if (!destSnap.exists) {
        runtimeAnomalies.push({
          code: 'CONCURRENT_CHANGE_DURING_ROLLBACK',
          caseId: act.caseId,
          canonicalDocId: act.canonicalDocId,
          targetPath: act.targetPath,
          detail: 'Destination hearing was deleted concurrently during rollback.',
        });
        continue;
      }
      const liveHash = computeCanonicalHash(destSnap.data() || {}, workspaceId);
      if (liveHash !== act.contentHash) {
        runtimeAnomalies.push({
          code: 'CONCURRENT_CHANGE_DURING_ROLLBACK',
          caseId: act.caseId,
          canonicalDocId: act.canonicalDocId,
          targetPath: act.targetPath,
          detail: 'Destination hearing changed concurrently during rollback; preserving newer destination record.',
        });
        continue;
      }
    }
    verifiedActions.push(act);
  }

  for (const anomaly of runtimeAnomalies) {
    appendRollbackJournalEvent(rollbackJournalPath, {
      eventId: crypto.randomUUID(),
      opId: deterministicRollbackOpId(migrationId, workspaceId, 'anomaly', anomaly.targetPath, null),
      migrationId,
      rollbackRunId,
      type: 'ROLLBACK_ANOMALY',
      timestampIso: new Date().toISOString(),
      workspaceId,
      caseId: anomaly.caseId,
      targetPath: anomaly.targetPath,
      legacyDocId: anomaly.targetPath.split('/').pop() || '',
      canonicalDocId: anomaly.canonicalDocId,
      anomalyCode: anomaly.code,
      detail: anomaly.detail,
    });
  }

  if (verifiedActions.length === 0) {
    return { committed: 0, retriedRemaining: [], runtimeAnomalies };
  }

  const batch = db.batch();
  for (const act of verifiedActions) {
    appendRollbackJournalEvent(rollbackJournalPath, {
      eventId: crypto.randomUUID(),
      opId: act.opId,
      migrationId,
      rollbackRunId,
      type: 'ROLLBACK_INTENT',
      timestampIso: new Date().toISOString(),
      workspaceId,
      caseId: act.caseId,
      targetPath: act.targetPath,
      legacyDocId: act.legacyDocId,
      canonicalDocId: act.canonicalDocId,
      contentHash: act.contentHash,
      batchId,
    });
    if (act.action === 'rollback_write') {
      batch.set(db.doc(act.targetPath), act.sourcePayload);
    } else if (act.action === 'rollback_delete') {
      batch.delete(db.doc(act.targetPath));
    }
  }

  try {
    await batch.commit();
    for (const act of verifiedActions) {
      appendRollbackJournalEvent(rollbackJournalPath, {
        eventId: crypto.randomUUID(),
        opId: act.opId,
        migrationId,
        rollbackRunId,
        type: 'ROLLBACK_COMMITTED',
        timestampIso: new Date().toISOString(),
        workspaceId,
        caseId: act.caseId,
        targetPath: act.targetPath,
        legacyDocId: act.legacyDocId,
        canonicalDocId: act.canonicalDocId,
        contentHash: act.contentHash,
        batchId,
      });
    }
    return { committed: verifiedActions.length, retriedRemaining: [], runtimeAnomalies };
  } catch {
    // Ambiguous commit outcome or partial failure: re-read every target before deciding retry
    const remaining = [];
    for (const act of verifiedActions) {
      const snap = await db.doc(act.targetPath).get();
      const alreadyApplied =
        act.action === 'rollback_write'
          ? snap.exists && computeCanonicalHash(snap.data() || {}, workspaceId) === act.contentHash
          : !snap.exists;
      if (alreadyApplied) {
        appendRollbackJournalEvent(rollbackJournalPath, {
          eventId: crypto.randomUUID(),
          opId: act.opId,
          migrationId,
          rollbackRunId,
          type: 'ROLLBACK_COMMITTED',
          timestampIso: new Date().toISOString(),
          workspaceId,
          caseId: act.caseId,
          targetPath: act.targetPath,
          legacyDocId: act.legacyDocId,
          canonicalDocId: act.canonicalDocId,
          contentHash: act.contentHash,
          batchId,
          detail: 'Verified committed via post-ambiguity target re-read.',
        });
      } else {
        remaining.push(act);
      }
    }
    return { committed: verifiedActions.length - remaining.length, retriedRemaining: remaining, runtimeAnomalies };
  }
}

/**
 * Full rollback orchestrator: verify journal+manifest -> read live state -> plan -> dry-run or execute -> verify parity.
 */
export async function runRollbackWorkflow({
  db,
  workspaceId,
  journalPath,
  manifestPath,
  rollbackJournalPath,
  dryRun = true,
  confirmWrite = false,
  batchSize = MAX_ROLLBACK_BATCH_OPS,
  expectedProjectId = EXPECTED_PROJECT_ID,
}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_ROLLBACK_BATCH_OPS) {
    throw new Error(`Invalid rollback batchSize "${batchSize}"; must be 1..${MAX_ROLLBACK_BATCH_OPS}.`);
  }

  const verifiedMeta = verifyJournalAndManifest({
    journalPath,
    manifestPath,
    workspaceId,
    expectedProjectId,
  });

  const initialState = await readWorkspaceHearingsState(db, workspaceId);
  const plan = planRollback({
    workspaceId,
    migrationId: verifiedMeta.migrationId,
    liveDestination: initialState.liveDestination,
    currentOldSource: initialState.currentOldSource,
    cutoverManifestKeys: verifiedMeta.cutoverManifestKeys,
  });

  const effectiveDryRun = dryRun || !confirmWrite;
  const summary = {
    workspaceId,
    migrationId: verifiedMeta.migrationId,
    sourceCollection: `users/${workspaceId}/cases/{caseId}/hearings`,
    destinationCollection: `users/${workspaceId}/hearings`,
    toRestore: plan.sourceWrites.length,
    toDelete: plan.sourceDeletes.length,
    alreadyRestored: plan.alreadyRestoredCount,
    noAction: plan.alreadyRestoredCount,
    anomalies: plan.anomalies,
    executionPermitted: plan.safeToExecute,
    dryRun: effectiveDryRun,
    committedOps: 0,
    parity: null,
  };

  if (effectiveDryRun) {
    return summary;
  }

  if (!plan.safeToExecute) {
    throw new Error(
      `Rollback aborted: ${plan.anomalies.length} anomaly(ies) detected (${plan.anomalies.map((a) => a.code).join(', ')}).`
    );
  }

  const rbJournal = rollbackJournalPath || `${journalPath}.rollback.ndjson`;
  const rollbackRunId = `rb_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  const allActions = [...plan.sourceWrites, ...plan.sourceDeletes];

  let queue = [...allActions];
  const allRuntimeAnomalies = [];
  while (queue.length > 0) {
    const chunk = queue.slice(0, batchSize);
    queue = queue.slice(batchSize);
    const res = await commitRollbackBatchWithRecovery(
      db,
      rbJournal,
      rollbackRunId,
      verifiedMeta.migrationId,
      workspaceId,
      chunk
    );
    summary.committedOps += res.committed;
    allRuntimeAnomalies.push(...res.runtimeAnomalies);
    if (res.retriedRemaining.length > 0) {
      const retryRes = await commitRollbackBatchWithRecovery(
        db,
        rbJournal,
        rollbackRunId,
        verifiedMeta.migrationId,
        workspaceId,
        res.retriedRemaining
      );
      summary.committedOps += retryRes.committed;
      allRuntimeAnomalies.push(...retryRes.runtimeAnomalies);
      if (retryRes.retriedRemaining.length > 0) {
        throw new Error(
          `Rollback halted: ${retryRes.retriedRemaining.length} operation(s) failed after post-ambiguity retry.`
        );
      }
    }
  }

  if (allRuntimeAnomalies.length > 0) {
    summary.anomalies.push(...allRuntimeAnomalies);
    summary.executionPermitted = false;
    throw new Error(
      `Rollback halted due to ${allRuntimeAnomalies.length} concurrent change(s) during execution.`
    );
  }

  const finalState = await readWorkspaceHearingsState(db, workspaceId);
  const parity = verifyRollbackParity({
    workspaceId,
    liveDestination: finalState.liveDestination,
    currentOldSource: finalState.currentOldSource,
    cutoverManifestKeys: verifiedMeta.cutoverManifestKeys,
  });
  summary.parity = parity;
  if (!parity.ok) {
    throw new Error(`Rollback parity verification failed: ${JSON.stringify(parity.mismatches)}`);
  }

  return summary;
}

function sanitizeAuthErrorMessage(rawMessage, secretToken = '') {
  let msg = typeof rawMessage === 'string' ? rawMessage : String(rawMessage || 'unknown error');
  if (secretToken) {
    msg = msg.split(secretToken).join('[REDACTED_TOKEN]');
  }
  msg = msg.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]');
  msg = msg.replace(/ya29\.[A-Za-z0-9\-._~+/]+/g, '[REDACTED_TOKEN]');
  msg = msg.replace(/access_token=[^&\s]+/gi, 'access_token=[REDACTED_TOKEN]');
  return msg;
}

/**
 * Verify the actual principal associated with the Firebase Admin credential instance
 * via HTTPS POST to Google's OAuth2 tokeninfo endpoint (never placing tokens in URLs or errors).
 */
export async function verifyAdminCredentialPrincipal({
  credential,
  targetEnv,
  expectedProjectId,
  expectedPrincipal = '',
  env = process.env,
  fetchFn = globalThis.fetch,
}) {
  if (!['emulator', 'staging', 'production'].includes(targetEnv)) {
    throw new Error(`Credential verification blocked: invalid targetEnv "${targetEnv}".`);
  }
  if (targetEnv !== 'emulator' && env.FIRESTORE_EMULATOR_HOST) {
    throw new Error(
      `Environment override blocked: FIRESTORE_EMULATOR_HOST is set while --target-env=${targetEnv}.`
    );
  }
  for (const envKey of ['GOOGLE_CLOUD_PROJECT', 'GCLOUD_PROJECT']) {
    const envVal = env[envKey];
    if (envVal && envVal.trim() !== expectedProjectId) {
      throw new Error(
        `Environment override blocked: ${envKey}="${envVal}" != expected project "${expectedProjectId}".`
      );
    }
  }
  if (targetEnv === 'production') {
    if (expectedProjectId !== EXPECTED_PROJECT_ID) {
      throw new Error(
        `Production project mismatch: expected "${EXPECTED_PROJECT_ID}", got "${expectedProjectId}".`
      );
    }
    if (typeof expectedPrincipal !== 'string' || !expectedPrincipal.trim()) {
      throw new Error(
        'Production execution blocked: --expected-principal=<email> is required.'
      );
    }
  }
  if (targetEnv === 'emulator') {
    return {
      verified: true,
      principal: 'emulator-local',
      email: null,
      sub: null,
      source: 'FIRESTORE_EMULATOR_HOST',
    };
  }
  if (!credential || typeof credential.getAccessToken !== 'function') {
    throw new Error('Missing or invalid Firebase Admin credential instance.');
  }

  let accessToken = '';
  try {
    const tok = await credential.getAccessToken();
    accessToken = typeof tok?.access_token === 'string' ? tok.access_token.trim() : '';
  } catch (err) {
    const safe = sanitizeAuthErrorMessage(err instanceof Error ? err.message : String(err), '');
    throw new Error(`Credential token acquisition failed: ${safe}`);
  }
  if (!accessToken) {
    throw new Error('Credential getAccessToken() returned an empty access token.');
  }
  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch implementation unavailable for token verification.');
  }

  let res;
  try {
    res = await fetchFn('https://oauth2.googleapis.com/tokeninfo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ access_token: accessToken }).toString(),
    });
  } catch (err) {
    const safe = sanitizeAuthErrorMessage(err instanceof Error ? err.message : String(err), accessToken);
    throw new Error(`Token verification network error: ${safe}`);
  }

  if (!res || !res.ok) {
    const status = res && typeof res.status === 'number' ? res.status : 'unknown';
    throw new Error(`Token verification failed with HTTP ${status}.`);
  }

  let info;
  try {
    info = await res.json();
  } catch {
    throw new Error('Token verification failed: invalid JSON response.');
  }

  const email = typeof info?.email === 'string' ? info.email.trim() : '';
  const sub = typeof info?.sub === 'string' ? info.sub.trim() : '';
  if (!email && !sub) {
    throw new Error('Unverifiable ADC identity: tokeninfo missing both email and sub.');
  }
  if (email && (info?.email_verified === false || info?.email_verified === 'false')) {
    throw new Error('Authenticated principal email is not verified.');
  }

  const cleanExpected = typeof expectedPrincipal === 'string' ? expectedPrincipal.trim() : '';
  if (cleanExpected) {
    if (!email) {
      throw new Error(
        'Unverifiable principal: tokeninfo response missing email for --expected-principal verification.'
      );
    }
    if (email.toLowerCase() !== cleanExpected.toLowerCase()) {
      throw new Error(
        `Principal mismatch: authenticated as "${email}", expected "${cleanExpected}".`
      );
    }
  }

  return {
    verified: true,
    principal: email || sub,
    email: email || null,
    sub: sub || null,
    source: 'firebase-admin-adc-tokeninfo',
  };
}

/**
 * Adapt google-auth-library's Impersonated client ({ token } + credentials.expiry_date)
 * to Firebase Admin SDK's Credential interface ({ access_token, expires_in }).
 * Fails closed on empty tokens or missing/invalid/expired expiry timestamps.
 */
export function createImpersonatedFirebaseCredential({
  sourceClient,
  targetPrincipal,
  lifetime = 3600,
  scopes = [
    'https://www.googleapis.com/auth/datastore',
    'https://www.googleapis.com/auth/userinfo.email',
  ],
  ImpersonatedCtor,
  nowFn = Date.now,
}) {
  if (!sourceClient) {
    throw new Error('Impersonation blocked: sourceClient is required.');
  }
  const cleanTarget = typeof targetPrincipal === 'string' ? targetPrincipal.trim() : '';
  if (!cleanTarget) {
    throw new Error('Impersonation blocked: targetPrincipal is required.');
  }
  if (typeof ImpersonatedCtor !== 'function') {
    throw new Error('Impersonation blocked: Impersonated constructor is required.');
  }

  const impersonated = new ImpersonatedCtor({
    sourceClient,
    targetPrincipal: cleanTarget,
    lifetime,
    delegates: [],
    targetScopes: scopes,
  });

  return {
    async getAccessToken() {
      const res = await impersonated.getAccessToken();
      const token = typeof res?.token === 'string' ? res.token.trim() : '';
      if (!token) {
        throw new Error('Impersonated credential getAccessToken() returned an empty token.');
      }
      const expiryMs = impersonated.credentials?.expiry_date;
      if (typeof expiryMs !== 'number' || !Number.isFinite(expiryMs)) {
        throw new Error('Impersonated credential is missing a valid numeric expiry_date.');
      }
      const expiresIn = Math.floor((expiryMs - nowFn()) / 1000);
      if (expiresIn <= 0) {
        throw new Error('Impersonated credential token is expired or has a non-future expiry.');
      }
      return {
        access_token: token,
        expires_in: expiresIn,
      };
    },
  };
}
