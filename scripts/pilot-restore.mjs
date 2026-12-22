/**
 * Isolated Firestore Emulator Recovery Utility for `scripts/pilot-backup.py` snapshots.
 *
 * Strictly enforces:
 * - Loopback emulator host only (127.0.0.1:<port> or localhost:<port>)
 * - Demo-only project ID (demo-*)
 * - Rejects production (adv-diary-100ff) and staging (adv-diary-staging)
 * - Path & collection allowlist matching `scripts/pilot-backup.py` GROUPS
 * - Cross-workspace isolation (--workspace-id)
 * - Non-destructive by default (skips existing docs unless --overwrite is explicitly set)
 * - Dry-run mode (--dry-run)
 * - Aggregate-only reporting (zero PII, zero credentials)
 */
import fs from 'node:fs';

export const ALLOWED_COLLECTION_GROUPS = new Set([
  'cases',
  'hearings',
  'caseFinances',
  'caseActivity',
  'hearingMutationReceipts',
  'workspaces',
  'members',
  'profiles',
  'userWorkspaces',
  'invitations',
  'casePrivacyAudits',
]);

export const COLLECTION_ORDER = [
  'workspaces',
  'userWorkspaces',
  'profiles',
  'invitations',
  'casePrivacyAudits',
  'members',
  'cases',
  'hearings',
  'caseFinances',
  'caseActivity',
  'hearingMutationReceipts',
];

export function validateEmulatorTarget({ projectId, emulatorHost }) {
  if (!projectId || typeof projectId !== 'string') {
    throw new Error('Missing projectId.');
  }
  if (projectId === 'adv-diary-100ff' || projectId === 'adv-diary-staging') {
    throw new Error(`Refusing non-emulator target project "${projectId}".`);
  }
  if (!/^demo-[a-z0-9-]+$/.test(projectId)) {
    throw new Error(`Target project "${projectId}" must use a demo-* identifier.`);
  }
  if (!emulatorHost || !/^(127\.0\.0\.1|localhost):\d+$/.test(emulatorHost)) {
    throw new Error(`FIRESTORE_EMULATOR_HOST must be a loopback address (got "${emulatorHost || ''}").`);
  }
}

export function validateFirestoreRestValue(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new Error('Malformed Firestore REST field value.');
  }
  const keys = Object.keys(val);
  if (keys.length !== 1) {
    throw new Error('Firestore REST field value must have exactly one type key.');
  }
  const typeKey = keys[0];
  const allowed = new Set([
    'stringValue',
    'integerValue',
    'doubleValue',
    'booleanValue',
    'nullValue',
    'timestampValue',
    'mapValue',
    'arrayValue',
    'referenceValue',
  ]);
  if (!allowed.has(typeKey)) {
    throw new Error(`Unsupported Firestore REST value type "${typeKey}".`);
  }
  if (typeKey === 'mapValue') {
    const fields = val.mapValue?.fields ?? {};
    for (const nested of Object.values(fields)) {
      validateFirestoreRestValue(nested);
    }
  } else if (typeKey === 'arrayValue') {
    const values = val.arrayValue?.values ?? [];
    for (const item of values) {
      validateFirestoreRestValue(item);
    }
  }
}

export function parseRelativeDocPath(docName, sourceProject) {
  if (typeof docName !== 'string' || !docName.trim()) {
    throw new Error('Document name must be a non-empty string.');
  }
  const expectedPrefix = `projects/${sourceProject}/databases/(default)/documents/`;
  if (!docName.startsWith(expectedPrefix)) {
    throw new Error(`Document path "${docName}" does not match source project "${sourceProject}".`);
  }
  const rel = docName.slice(expectedPrefix.length);
  if (!rel || rel.includes('..') || rel.startsWith('/') || rel.endsWith('/')) {
    throw new Error(`Invalid relative document path "${rel}".`);
  }
  const segments = rel.split('/');
  if (segments.length < 2 || segments.length % 2 !== 0) {
    throw new Error(`Invalid Firestore document path "${rel}" (expected even segment count).`);
  }
  const collectionId = segments[segments.length - 2];
  if (!ALLOWED_COLLECTION_GROUPS.has(collectionId)) {
    throw new Error(`Disallowed collection "${collectionId}" in path "${rel}".`);
  }
  return { rel, segments, collectionId, docId: segments[segments.length - 1] };
}

export function validateBackupArchive(rawText, options = {}) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Corrupted or truncated backup JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Malformed backup archive root.');
  }
  if (!parsed.project || typeof parsed.project !== 'string') {
    throw new Error('Backup archive missing source project.');
  }
  if (!parsed.readTime || typeof parsed.readTime !== 'string') {
    throw new Error('Backup archive missing readTime.');
  }
  if (!parsed.counts || typeof parsed.counts !== 'object') {
    throw new Error('Backup archive missing counts.');
  }
  if (!parsed.documents || typeof parsed.documents !== 'object' || Array.isArray(parsed.documents)) {
    throw new Error('Backup archive missing documents map.');
  }

  const seenPaths = new Set();
  const entries = [];
  const computedCounts = {};
  for (const group of ALLOWED_COLLECTION_GROUPS) computedCounts[group] = 0;

  for (const [docName, doc] of Object.entries(parsed.documents)) {
    if (!doc || typeof doc !== 'object' || doc.name !== docName) {
      throw new Error(`Malformed document entry for "${docName}".`);
    }
    const pathInfo = parseRelativeDocPath(docName, parsed.project);
    if (seenPaths.has(pathInfo.rel)) {
      throw new Error(`Duplicate document path "${pathInfo.rel}".`);
    }
    seenPaths.add(pathInfo.rel);

    const fields = doc.fields ?? {};
    if (typeof fields !== 'object' || Array.isArray(fields)) {
      throw new Error(`Malformed fields object on "${pathInfo.rel}".`);
    }
    for (const val of Object.values(fields)) {
      validateFirestoreRestValue(val);
    }

    if (options.workspaceId) {
      const top = pathInfo.segments[0];
      const topId = pathInfo.segments[1];
      const inWorkspace =
        ((top === 'users' || top === 'workspaces' || top === 'casePrivacyAudits') &&
          topId === options.workspaceId) ||
        (top === 'userWorkspaces' &&
          doc.fields?.workspaceId?.stringValue === options.workspaceId);
      if (!inWorkspace) continue;
    }

    computedCounts[pathInfo.collectionId] += 1;
    entries.push({ ...pathInfo, doc });
  }

  if (!options.workspaceId && parsed.counts.cases !== undefined) {
    if (computedCounts.cases !== parsed.counts.cases) {
      throw new Error(
        `Archive case count mismatch: counts.cases=${parsed.counts.cases}, actual=${computedCounts.cases}.`
      );
    }
  }

  entries.sort(
    (a, b) =>
      COLLECTION_ORDER.indexOf(a.collectionId) - COLLECTION_ORDER.indexOf(b.collectionId) ||
      a.rel.localeCompare(b.rel)
  );

  return {
    sourceProject: parsed.project,
    readTime: parsed.readTime,
    computedCounts,
    entries,
  };
}

export async function restoreSnapshotToEmulator({
  rawJson,
  targetProject = 'demo-advdiary',
  emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '',
  workspaceId = '',
  dryRun = false,
  overwrite = false,
  fetchImpl = globalThis.fetch,
}) {
  validateEmulatorTarget({ projectId: targetProject, emulatorHost });
  const archive = validateBackupArchive(rawJson, { workspaceId: workspaceId || undefined });
  const baseUrl = `http://${emulatorHost}/v1/projects/${targetProject}/databases/(default)/documents/`;

  const report = {
    sourceProject: archive.sourceProject,
    targetProject,
    readTime: archive.readTime,
    dryRun,
    overwrite,
    workspaceFilter: workspaceId || 'all',
    totalCandidates: archive.entries.length,
    restored: 0,
    skippedExisting: 0,
    failed: 0,
    countsByCollection: archive.computedCounts,
  };

  for (const entry of archive.entries) {
    const docUrl = `${baseUrl}${entry.rel}`;
    if (dryRun) {
      report.restored += 1;
      continue;
    }
    if (!overwrite) {
      const checkRes = await fetchImpl(docUrl, {
        method: 'GET',
        headers: { Authorization: 'Bearer owner' },
      });
      if (checkRes.status === 200) {
        report.skippedExisting += 1;
        continue;
      }
      if (checkRes.status !== 404) {
        report.failed += 1;
        throw new Error(`Unexpected pre-check HTTP ${checkRes.status} for "${entry.rel}".`);
      }
    }
    const writeRes = await fetchImpl(docUrl, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields: entry.doc.fields ?? {} }),
    });
    if (!writeRes.ok) {
      report.failed += 1;
      throw new Error(`Restore failed with HTTP ${writeRes.status} for "${entry.rel}".`);
    }
    report.restored += 1;
  }

  return report;
}

const isCli =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());

if (isCli && process.argv.length >= 3) {
  const args = process.argv.slice(2);
  const fileArg = args.find((a) => !a.startsWith('--'));
  const dryRun = args.includes('--dry-run');
  const overwrite = args.includes('--overwrite');
  const projectArg = args.find((a) => a.startsWith('--project='))?.split('=')[1] || 'demo-advdiary';
  const wsArg = args.find((a) => a.startsWith('--workspace='))?.split('=')[1] || '';
  if (!fileArg) {
    console.error('Usage: node scripts/pilot-restore.mjs <decrypted-snapshot.json> [--dry-run] [--overwrite] [--project=demo-advdiary] [--workspace=<id>]');
    process.exit(1);
  }
  const rawJson = fs.readFileSync(fileArg, 'utf8');
  restoreSnapshotToEmulator({
    rawJson,
    targetProject: projectArg,
    workspaceId: wsArg,
    dryRun,
    overwrite,
  })
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error('Restore aborted:', err.message);
      process.exit(1);
    });
}
