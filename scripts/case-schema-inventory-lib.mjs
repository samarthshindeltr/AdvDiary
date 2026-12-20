/**
 * Read-only Case Schema Inventory & Classification Library (Phase 3A.3 Gate 1)
 *
 * Classifies Firestore case documents into:
 *   - canonical
 *   - deterministic_backfill
 *   - ambiguous
 *
 * Strictly zero-PII: NDJSON output never includes client names, phone numbers,
 * case numbers, CNR numbers, court names, notes, or financial amounts.
 */

import {
  createImpersonatedFirebaseCredential,
  verifyAdminCredentialPrincipal,
} from './rollback-lib.mjs';

const PRODUCTION_PROJECT_ID = 'adv-diary-100ff';
const STAGING_PROJECT_ID = 'adv-diary-staging';
export const STAGING_INVENTORY_SERVICE_ACCOUNT =
  'advdiary-schema-inventory@adv-diary-staging.iam.gserviceaccount.com';
const ALLOWED_EMULATOR_PROJECT_IDS = new Set(['adv-diary-rules-test']);

export function validateExpectedSourcePrincipalEmail(value) {
  if (typeof value !== 'string') {
    throw new Error('Live staging inventory requires --expected-source-principal <email>.');
  }
  const clean = value.trim().toLowerCase();
  if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    throw new Error(
      'Invalid or missing --expected-source-principal <email>. Provide a valid email address.'
    );
  }
  return clean;
}

export function isAllowedEmulatorProjectId(projectId) {
  if (!projectId || typeof projectId !== 'string') return false;
  const trimmed = projectId.trim();
  if (!trimmed || trimmed === PRODUCTION_PROJECT_ID || trimmed === STAGING_PROJECT_ID) {
    return false;
  }
  return ALLOWED_EMULATOR_PROJECT_IDS.has(trimmed) || trimmed.startsWith('demo-');
}

export function assertInventoryProjectAllowed(projectId, { emulator = false } = {}) {
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw new Error('Missing --project argument.');
  }
  const trimmed = projectId.trim();
  if (trimmed === PRODUCTION_PROJECT_ID) {
    throw new Error(`Refusing to run Gate 1 inventory against production project '${PRODUCTION_PROJECT_ID}'.`);
  }
  if (emulator) {
    if (!isAllowedEmulatorProjectId(trimmed)) {
      throw new Error(
        `Emulator mode requires a dedicated test project ID ('adv-diary-rules-test' or 'demo-*'), got '${trimmed}'.`
      );
    }
    return trimmed;
  }
  if (trimmed !== STAGING_PROJECT_ID) {
    throw new Error(
      `Live Gate 1 inventory is strictly allowlisted to '${STAGING_PROJECT_ID}', got '${trimmed}'.`
    );
  }
  return trimmed;
}

export function parseAndValidateInventoryArgs(argv, env = process.env) {
  const opts = {
    dryRun: false,
    project: '',
    workspace: '',
    out: '',
    emulator: false,
    expectedPrincipal: '',
    impersonateServiceAccount: '',
    expectedSourcePrincipal: '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--project') {
      opts.project = argv[++i] || '';
    } else if (arg === '--workspace') {
      opts.workspace = argv[++i] || '';
    } else if (arg === '--out') {
      opts.out = argv[++i] || '';
    } else if (arg === '--emulator') {
      opts.emulator = true;
    } else if (arg === '--expected-principal') {
      opts.expectedPrincipal = (argv[++i] || '').trim().toLowerCase();
    } else if (arg === '--impersonate-service-account') {
      opts.impersonateServiceAccount = (argv[++i] || '').trim().toLowerCase();
    } else if (arg === '--expected-source-principal') {
      opts.expectedSourcePrincipal = (argv[++i] || '').trim().toLowerCase();
    } else {
      throw new Error(`Unsupported argument: ${arg}`);
    }
  }

  if (!opts.dryRun) {
    throw new Error('Explicit --dry-run flag is required before initializing Firebase or reading Firestore.');
  }

  const projectId = assertInventoryProjectAllowed(opts.project, { emulator: opts.emulator });

  const emulatorHost = typeof env?.FIRESTORE_EMULATOR_HOST === 'string'
    ? env.FIRESTORE_EMULATOR_HOST.trim()
    : '';

  if (opts.emulator) {
    if (!emulatorHost) {
      throw new Error('Emulator mode requires FIRESTORE_EMULATOR_HOST to be explicitly configured.');
    }
  } else {
    if (emulatorHost) {
      throw new Error(
        `Inconsistent configuration: FIRESTORE_EMULATOR_HOST="${emulatorHost}" is set without --emulator.`
      );
    }
    if (!opts.expectedPrincipal || opts.expectedPrincipal !== STAGING_INVENTORY_SERVICE_ACCOUNT) {
      throw new Error(
        `Live staging inventory requires --expected-principal "${STAGING_INVENTORY_SERVICE_ACCOUNT}".`
      );
    }
    opts.expectedSourcePrincipal = validateExpectedSourcePrincipalEmail(opts.expectedSourcePrincipal);
    if (
      opts.impersonateServiceAccount &&
      opts.impersonateServiceAccount !== STAGING_INVENTORY_SERVICE_ACCOUNT
    ) {
      throw new Error(
        `--impersonate-service-account ("${opts.impersonateServiceAccount}") must be "${STAGING_INVENTORY_SERVICE_ACCOUNT}".`
      );
    }
  }

  if (!opts.workspace || !opts.workspace.trim() || opts.workspace.includes('/')) {
    throw new Error('Missing or invalid --workspace UID.');
  }

  if (!opts.out || !opts.out.trim()) {
    throw new Error('Missing --out <path.ndjson> argument.');
  }

  return {
    dryRun: true,
    projectId,
    workspaceId: opts.workspace.trim(),
    outPath: opts.out.trim(),
    emulator: opts.emulator,
    emulatorHost,
    expectedPrincipal: opts.expectedPrincipal,
    impersonateServiceAccount: opts.impersonateServiceAccount || (opts.emulator ? '' : STAGING_INVENTORY_SERVICE_ACCOUNT),
    expectedSourcePrincipal: opts.expectedSourcePrincipal,
  };
}

/**
 * Resolve GoogleAuth ADC source client, verify source identity, build impersonated credential
 * using rollback-lib's { sourceClient, targetPrincipal, ImpersonatedCtor } contract,
 * and verify the target service-account principal before any Firebase Admin init or Firestore read.
 */
export async function resolveAndVerifyStagingInventoryCredential({
  projectId,
  expectedPrincipal,
  impersonateServiceAccount = STAGING_INVENTORY_SERVICE_ACCOUNT,
  expectedSourcePrincipal,
  GoogleAuthCtor,
  ImpersonatedCtor,
  env = process.env,
  fetchFn = globalThis.fetch,
}) {
  if (projectId !== STAGING_PROJECT_ID) {
    throw new Error(`Staging credential resolution blocked for project "${projectId}".`);
  }
  const cleanSourceExpected = validateExpectedSourcePrincipalEmail(expectedSourcePrincipal);
  const cleanTarget = (impersonateServiceAccount || '').trim().toLowerCase();
  const cleanExpected = (expectedPrincipal || '').trim().toLowerCase();
  if (cleanExpected !== STAGING_INVENTORY_SERVICE_ACCOUNT || cleanTarget !== STAGING_INVENTORY_SERVICE_ACCOUNT) {
    throw new Error(
      `Staging inventory target principal must be "${STAGING_INVENTORY_SERVICE_ACCOUNT}".`
    );
  }
  if (typeof GoogleAuthCtor !== 'function' || typeof ImpersonatedCtor !== 'function') {
    throw new Error('GoogleAuth and Impersonated constructors are required for staging impersonation.');
  }

  const auth = new GoogleAuthCtor({
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
  });
  const sourceClient = await auth.getClient();
  if (!sourceClient || typeof sourceClient.getAccessToken !== 'function') {
    throw new Error('Failed to acquire GoogleAuth ADC source client.');
  }

  const sourceCredentialAdapter = {
    async getAccessToken() {
      const res = await sourceClient.getAccessToken();
      const token = typeof res === 'string' ? res.trim() : (typeof res?.token === 'string' ? res.token.trim() : '');
      if (!token) {
        throw new Error('Source ADC client returned an empty access token.');
      }
      return { access_token: token, expires_in: 3600 };
    },
  };

  const sourceVerification = await verifyAdminCredentialPrincipal({
    credential: sourceCredentialAdapter,
    targetEnv: 'staging',
    expectedProjectId: projectId,
    expectedPrincipal: cleanSourceExpected,
    env,
    fetchFn,
  });

  const credential = createImpersonatedFirebaseCredential({
    sourceClient,
    targetPrincipal: cleanTarget,
    ImpersonatedCtor,
  });

  const targetVerification = await verifyAdminCredentialPrincipal({
    credential,
    targetEnv: 'staging',
    expectedProjectId: projectId,
    expectedPrincipal: cleanExpected,
    env,
    fetchFn,
  });

  return {
    credential,
    sourcePrincipal: sourceVerification.principal,
    targetPrincipal: targetVerification.principal,
  };
}

const ALLOWED_INVENTORY_COLLECTIONS = new Set(['cases', 'hearings']);

/** Decode a Firestore REST v1 Value object into a JS value, preserving Timestamp vs string distinction. */
export function decodeFirestoreRestValue(value) {
  if (!value || typeof value !== 'object') return undefined;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('stringValue' in value) return String(value.stringValue);
  if ('timestampValue' in value) {
    const iso = String(value.timestampValue);
    const ms = Date.parse(iso);
    const dt = new Date(Number.isFinite(ms) ? ms : 0);
    const seconds = Math.floor(dt.getTime() / 1000);
    const nanoseconds = (dt.getTime() % 1000) * 1_000_000;
    return {
      seconds,
      nanoseconds,
      toDate: () => new Date(dt.getTime()),
    };
  }
  if ('arrayValue' in value) {
    const vals = Array.isArray(value.arrayValue?.values) ? value.arrayValue.values : [];
    return vals.map((item) => decodeFirestoreRestValue(item));
  }
  if ('mapValue' in value) {
    const fields = value.mapValue?.fields || {};
    const out = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreRestValue(v);
    }
    return out;
  }
  return undefined;
}

export function decodeFirestoreRestDocument(docObj) {
  if (!docObj || typeof docObj !== 'object' || typeof docObj.name !== 'string') {
    throw new Error('Malformed Firestore REST document payload.');
  }
  const id = docObj.name.split('/').pop() || '';
  if (!id) {
    throw new Error('Firestore REST document is missing a document ID.');
  }
  const data = {};
  const fields = docObj.fields && typeof docObj.fields === 'object' ? docObj.fields : {};
  for (const [k, v] of Object.entries(fields)) {
    data[k] = decodeFirestoreRestValue(v);
  }
  return { id, data };
}

export function buildStagingFirestoreCollectionRestUrl({
  projectId,
  workspaceId,
  collectionName,
  pageSize = 300,
  pageToken = '',
}) {
  if (projectId !== STAGING_PROJECT_ID) {
    throw new Error(`REST Firestore access blocked for project "${projectId}". Only "${STAGING_PROJECT_ID}" is allowed.`);
  }
  if (!workspaceId || typeof workspaceId !== 'string' || !workspaceId.trim() || workspaceId.includes('/')) {
    throw new Error('Invalid workspaceId for Firestore REST query.');
  }
  if (!ALLOWED_INVENTORY_COLLECTIONS.has(collectionName)) {
    throw new Error(`Collection "${collectionName}" is not permitted. Only "cases" and "hearings" may be read.`);
  }
  const params = new URLSearchParams({ pageSize: String(pageSize) });
  if (pageToken) {
    params.set('pageToken', pageToken);
  }
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(workspaceId.trim())}/${collectionName}?${params.toString()}`;
}

export async function fetchStagingCollectionViaRest({
  projectId,
  workspaceId,
  collectionName,
  getAccessToken,
  fetchFn = globalThis.fetch,
  pageSize = 300,
}) {
  if (typeof getAccessToken !== 'function') {
    throw new Error('Missing verified getAccessToken provider for Firestore REST read.');
  }
  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch implementation unavailable for Firestore REST read.');
  }

  const docs = [];
  let pageToken = '';
  const seenPageTokens = new Set();

  while (true) {
    const url = buildStagingFirestoreCollectionRestUrl({
      projectId,
      workspaceId,
      collectionName,
      pageSize,
      pageToken,
    });

    const tok = await getAccessToken();
    const accessToken = typeof tok?.access_token === 'string' ? tok.access_token.trim() : '';
    if (!accessToken) {
      throw new Error('Verified credential returned an empty access token.');
    }

    const res = await fetchFn(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      throw new Error(`Firestore REST GET failed for ${collectionName} (HTTP ${res.status}).`);
    }

    const body = await res.json();
    const pageDocs = Array.isArray(body?.documents) ? body.documents : [];
    for (const d of pageDocs) {
      docs.push(decodeFirestoreRestDocument(d));
    }

    const nextToken = typeof body?.nextPageToken === 'string' ? body.nextPageToken : '';
    if (!nextToken) break;
    if (seenPageTokens.has(nextToken)) {
      throw new Error(`Firestore REST pagination stalled on repeated pageToken for ${collectionName}.`);
    }
    seenPageTokens.add(nextToken);
    pageToken = nextToken;
  }

  return docs;
}

export function isValidGregorianDate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isValidIsoUtcTimestampString(str) {
  if (typeof str !== 'string' || str.length > 40) return false;
  if (!/^\d{4}-\d{2}-\d{2}T.*Z$/.test(str)) return false;
  const ms = Date.parse(str);
  return Number.isFinite(ms);
}

function isFirestoreTimestampLike(val) {
  if (!val || typeof val !== 'object') return false;
  if (typeof val.toDate === 'function') {
    const dt = val.toDate();
    return dt instanceof Date && Number.isFinite(dt.getTime());
  }
  return (
    typeof val.seconds === 'number' &&
    Number.isFinite(val.seconds) &&
    typeof val.nanoseconds === 'number' &&
    Number.isFinite(val.nanoseconds)
  );
}

export function classifyCreatedAt(rawData) {
  if (!('createdAt' in rawData) || rawData.createdAt === undefined || rawData.createdAt === null) {
    return { category: 'ambiguous', format: 'missing', reason: 'createdAt_missing' };
  }
  if (isFirestoreTimestampLike(rawData.createdAt)) {
    return { category: 'canonical', format: 'timestamp', reason: null };
  }
  if (typeof rawData.createdAt === 'string') {
    const trimmed = rawData.createdAt.trim();
    const parsedMs = trimmed ? Date.parse(trimmed) : Number.NaN;
    if (Number.isFinite(parsedMs)) {
      return {
        category: 'deterministic_backfill',
        format: 'iso_string',
        reason: 'createdAt_string_to_timestamp',
        proposedIso: new Date(parsedMs).toISOString(),
      };
    }
    return { category: 'ambiguous', format: 'unparseable_string', reason: 'createdAt_invalid_string' };
  }
  return { category: 'ambiguous', format: typeof rawData.createdAt, reason: 'createdAt_unexpected_type' };
}

export function classifyDeletedAt(rawData) {
  if (!('deletedAt' in rawData) || rawData.deletedAt === undefined) {
    const hasOwner = typeof rawData.ownerId === 'string' && rawData.ownerId.trim().length > 0;
    const hasIdentity =
      (typeof rawData.clientName === 'string' && rawData.clientName.trim().length > 0) ||
      (typeof rawData.caseNumber === 'string' && rawData.caseNumber.trim().length > 0);
    if (hasOwner && hasIdentity) {
      return {
        category: 'deterministic_backfill',
        format: 'missing',
        reason: 'deletedAt_missing_active_case',
        proposedValue: null,
      };
    }
    return { category: 'ambiguous', format: 'missing', reason: 'deletedAt_missing_incomplete_doc' };
  }
  if (rawData.deletedAt === null) {
    return { category: 'canonical', format: 'null', reason: null };
  }
  if (isValidIsoUtcTimestampString(rawData.deletedAt)) {
    return { category: 'canonical', format: 'iso_utc_string', reason: null };
  }
  return {
    category: 'ambiguous',
    format: typeof rawData.deletedAt,
    reason: 'deletedAt_invalid_value',
  };
}

export function deriveEarliestUncompletedHearingDate(hearingsForCase) {
  if (!Array.isArray(hearingsForCase) || hearingsForCase.length === 0) {
    return { date: null, invalidHearingDates: 0 };
  }
  let earliest = null;
  let invalidHearingDates = 0;
  for (const h of hearingsForCase) {
    if (!h || h.completed) continue;
    if (!isValidGregorianDate(h.date)) {
      invalidHearingDates += 1;
      continue;
    }
    if (earliest === null || h.date < earliest) {
      earliest = h.date;
    }
  }
  return { date: earliest, invalidHearingDates };
}

export function classifyNextHearingDate(rawData, hearingsForCase = []) {
  const { date: canonicalDerivedDate, invalidHearingDates } =
    deriveEarliestUncompletedHearingDate(hearingsForCase);

  if (invalidHearingDates > 0) {
    return {
      category: 'ambiguous',
      format: !('nextHearingDate' in rawData) ? 'missing' : typeof rawData.nextHearingDate,
      reason: 'hearing_has_invalid_date',
    };
  }

  if (!('nextHearingDate' in rawData) || rawData.nextHearingDate === undefined) {
    return {
      category: 'deterministic_backfill',
      format: 'missing',
      reason: canonicalDerivedDate ? 'nextHearingDate_missing_from_hearings' : 'nextHearingDate_missing_no_open_hearings',
      proposedValue: canonicalDerivedDate,
    };
  }

  const val = rawData.nextHearingDate;
  if (val !== null && !isValidGregorianDate(val)) {
    return {
      category: 'ambiguous',
      format: typeof val,
      reason: 'nextHearingDate_invalid_format',
    };
  }

  if (val !== canonicalDerivedDate) {
    return {
      category: 'ambiguous',
      format: val === null ? 'null' : 'date_string',
      reason: 'nextHearingDate_drift_vs_hearings',
      expectedFromHearings: canonicalDerivedDate,
    };
  }

  return {
    category: 'canonical',
    format: val === null ? 'null' : 'date_string',
    reason: null,
  };
}

export function classifyStatus(rawData) {
  if (!('status' in rawData) || rawData.status === undefined || rawData.status === null) {
    return { category: 'ambiguous', format: 'missing', reason: 'status_missing' };
  }
  if (rawData.status === 'Active' || rawData.status === 'Closed') {
    return { category: 'canonical', format: rawData.status, reason: null };
  }
  if (typeof rawData.status === 'string') {
    const normalized = rawData.status.trim().toLowerCase();
    if (normalized === 'active') {
      return {
        category: 'deterministic_backfill',
        format: 'non_canonical_string',
        reason: 'status_case_normalization',
        proposedValue: 'Active',
      };
    }
    if (normalized === 'closed') {
      return {
        category: 'deterministic_backfill',
        format: 'non_canonical_string',
        reason: 'status_case_normalization',
        proposedValue: 'Closed',
      };
    }
  }
  return { category: 'ambiguous', format: typeof rawData.status, reason: 'status_unknown_value' };
}

/**
 * Classify a single case document into an overall status + per-field details.
 * Output is strictly PII-free.
 */
export function classifyCaseRecord({ id, data, hearings = [] }) {
  const createdAt = classifyCreatedAt(data);
  const deletedAt = classifyDeletedAt(data);
  const nextHearingDate = classifyNextHearingDate(data, hearings);
  const status = classifyStatus(data);

  const categories = [
    createdAt.category,
    deletedAt.category,
    nextHearingDate.category,
    status.category,
  ];

  let overall = 'canonical';
  if (categories.includes('ambiguous')) {
    overall = 'ambiguous';
  } else if (categories.includes('deterministic_backfill')) {
    overall = 'deterministic_backfill';
  }

  const reasons = [createdAt.reason, deletedAt.reason, nextHearingDate.reason, status.reason].filter(Boolean);

  return {
    recordType: 'case_inventory',
    docId: String(id),
    classification: overall,
    fields: {
      createdAt: { category: createdAt.category, format: createdAt.format },
      deletedAt: { category: deletedAt.category, format: deletedAt.format },
      nextHearingDate: { category: nextHearingDate.category, format: nextHearingDate.format },
      status: { category: status.category, format: status.format },
    },
    reasons,
  };
}

export function classifyHearingOwnerId(rawData, workspaceId) {
  if (!('ownerId' in rawData) || rawData.ownerId === undefined || rawData.ownerId === null) {
    return workspaceId
      ? { category: 'deterministic_backfill', format: 'missing', reason: 'hearing_ownerId_missing' }
      : { category: 'ambiguous', format: 'missing', reason: 'hearing_ownerId_missing_no_ws' };
  }
  if (typeof rawData.ownerId !== 'string' || !rawData.ownerId.trim()) {
    return { category: 'ambiguous', format: typeof rawData.ownerId, reason: 'hearing_ownerId_invalid' };
  }
  if (workspaceId && rawData.ownerId !== workspaceId) {
    return { category: 'ambiguous', format: 'mismatch', reason: 'hearing_ownerId_workspace_mismatch' };
  }
  return { category: 'canonical', format: 'string', reason: null };
}

export function classifyHearingCaseId(rawData, caseIndex) {
  if (typeof rawData.caseId !== 'string' || !rawData.caseId.trim() || rawData.caseId.length > 128 || rawData.caseId.includes('/')) {
    return { category: 'ambiguous', format: typeof rawData.caseId, reason: 'hearing_caseId_invalid', matched: false, softDeletedParent: false };
  }
  const parent = caseIndex?.get(rawData.caseId);
  if (!parent) {
    return { category: 'ambiguous', format: 'unmatched_ref', reason: 'hearing_unmatched_case_ref', matched: false, softDeletedParent: false };
  }
  const isSoftDeleted = Boolean(parent.deletedAt && parent.deletedAt !== null);
  if (isSoftDeleted) {
    return { category: 'ambiguous', format: 'soft_deleted_parent', reason: 'hearing_parent_case_soft_deleted', matched: true, softDeletedParent: true };
  }
  return { category: 'canonical', format: 'matched_ref', reason: null, matched: true, softDeletedParent: false };
}

export function classifyHearingDate(rawData) {
  if (!('date' in rawData) || rawData.date === undefined || rawData.date === null) {
    return { category: 'ambiguous', format: 'missing', reason: 'hearing_date_missing' };
  }
  if (isValidGregorianDate(rawData.date)) {
    return { category: 'canonical', format: 'date_string', reason: null };
  }
  return { category: 'ambiguous', format: typeof rawData.date, reason: 'hearing_date_invalid' };
}

export function classifyHearingCompleted(rawData) {
  if (!('completed' in rawData) || rawData.completed === undefined) {
    return { category: 'deterministic_backfill', format: 'missing', reason: 'hearing_completed_missing_default_false' };
  }
  if (typeof rawData.completed === 'boolean') {
    return { category: 'canonical', format: 'boolean', reason: null };
  }
  return { category: 'ambiguous', format: typeof rawData.completed, reason: 'hearing_completed_non_boolean' };
}

export function classifyHearingTimestampField(rawData, fieldName) {
  if (!(fieldName in rawData) || rawData[fieldName] === undefined || rawData[fieldName] === null) {
    return { category: 'ambiguous', format: 'missing', reason: `${fieldName}_missing` };
  }
  const val = rawData[fieldName];
  if (isFirestoreTimestampLike(val)) {
    return { category: 'canonical', format: 'timestamp', reason: null };
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const parsedMs = trimmed ? Date.parse(trimmed) : Number.NaN;
    if (Number.isFinite(parsedMs)) {
      return {
        category: 'deterministic_backfill',
        format: 'iso_string',
        reason: `${fieldName}_string_to_timestamp`,
      };
    }
    return { category: 'ambiguous', format: 'unparseable_string', reason: `${fieldName}_invalid_string` };
  }
  return { category: 'ambiguous', format: typeof val, reason: `${fieldName}_unexpected_type` };
}

/**
 * Classify a single hearing document into an overall status + per-field details.
 * Output is strictly PII-free (omits notes, result, time, actor names).
 */
export function classifyHearingRecord({ id, data, workspaceId = '', caseIndex = new Map() }) {
  const ownerId = classifyHearingOwnerId(data, workspaceId);
  const caseId = classifyHearingCaseId(data, caseIndex);
  const date = classifyHearingDate(data);
  const completed = classifyHearingCompleted(data);
  const createdAt = classifyHearingTimestampField(data, 'createdAt');
  const updatedAt = classifyHearingTimestampField(data, 'updatedAt');

  const categories = [
    ownerId.category,
    caseId.category,
    date.category,
    completed.category,
    createdAt.category,
    updatedAt.category,
  ];

  let overall = 'canonical';
  if (categories.includes('ambiguous')) {
    overall = 'ambiguous';
  } else if (categories.includes('deterministic_backfill')) {
    overall = 'deterministic_backfill';
  }

  const reasons = [
    ownerId.reason,
    caseId.reason,
    date.reason,
    completed.reason,
    createdAt.reason,
    updatedAt.reason,
  ].filter(Boolean);

  return {
    recordType: 'hearing_inventory',
    docId: String(id),
    caseId: typeof data.caseId === 'string' ? data.caseId : null,
    classification: overall,
    fields: {
      ownerId: { category: ownerId.category, format: ownerId.format },
      caseId: { category: caseId.category, format: caseId.format },
      date: { category: date.category, format: date.format },
      completed: { category: completed.category, format: completed.format },
      createdAt: { category: createdAt.category, format: createdAt.format },
      updatedAt: { category: updatedAt.category, format: updatedAt.format },
    },
    reasons,
    _linkage: {
      matched: caseId.matched,
      softDeletedParent: caseId.softDeletedParent,
    },
  };
}

/**
 * Run a pure in-memory inventory over a list of { id, data } cases and { id, data } hearings.
 * Produces summary counts (including totalHearings & linkage) + zero-PII NDJSON lines.
 */
export function buildInventoryReport({ projectId, emulator = false, workspaceId, cases, hearings = [] }) {
  const safeProject = assertInventoryProjectAllowed(projectId, { emulator });
  const hearingsByCase = new Map();
  for (const h of hearings) {
    const cid = h?.data?.caseId;
    if (typeof cid !== 'string' || !cid) continue;
    const list = hearingsByCase.get(cid) ?? [];
    list.push(h.data);
    hearingsByCase.set(cid, list);
  }

  const caseIndex = new Map(cases.map((c) => [c.id, c.data || {}]));

  const summary = {
    recordType: 'inventory_summary',
    projectId: safeProject,
    workspaceTag: workspaceId ? `ws_${String(workspaceId).slice(0, 6)}` : 'unknown',
    generatedAt: new Date().toISOString(),
    totalCases: cases.length,
    totalHearings: hearings.length,
    overall: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
    fields: {
      createdAt: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
      deletedAt: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
      nextHearingDate: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
      status: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
    },
    hearingsOverall: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
    hearingFields: {
      ownerId: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
      caseId: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
      date: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
      completed: { category: undefined, canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
      createdAt: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
      updatedAt: { canonical: 0, deterministic_backfill: 0, ambiguous: 0 },
    },
    linkage: {
      totalCases: cases.length,
      casesWithHearings: 0,
      casesWithoutHearings: 0,
      matchedHearings: 0,
      unmatchedHearings: 0,
      hearingsForSoftDeletedCases: 0,
    },
  };
  delete summary.hearingFields.completed.category;

  const records = [];
  for (const c of cases) {
    const linkedHearings = hearingsByCase.get(c.id) ?? [];
    if (linkedHearings.length > 0) {
      summary.linkage.casesWithHearings += 1;
    } else {
      summary.linkage.casesWithoutHearings += 1;
    }
    const entry = classifyCaseRecord({
      id: c.id,
      data: c.data || {},
      hearings: linkedHearings,
    });
    summary.overall[entry.classification] += 1;
    summary.fields.createdAt[entry.fields.createdAt.category] += 1;
    summary.fields.deletedAt[entry.fields.deletedAt.category] += 1;
    summary.fields.nextHearingDate[entry.fields.nextHearingDate.category] += 1;
    summary.fields.status[entry.fields.status.category] += 1;
    records.push(entry);
  }

  const hearingRecords = [];
  for (const h of hearings) {
    const hEntry = classifyHearingRecord({
      id: h.id,
      data: h.data || {},
      workspaceId,
      caseIndex,
    });
    const { _linkage, ...publicHearingEntry } = hEntry;
    summary.hearingsOverall[hEntry.classification] += 1;
    summary.hearingFields.ownerId[hEntry.fields.ownerId.category] += 1;
    summary.hearingFields.caseId[hEntry.fields.caseId.category] += 1;
    summary.hearingFields.date[hEntry.fields.date.category] += 1;
    summary.hearingFields.completed[hEntry.fields.completed.category] += 1;
    summary.hearingFields.createdAt[hEntry.fields.createdAt.category] += 1;
    summary.hearingFields.updatedAt[hEntry.fields.updatedAt.category] += 1;
    if (_linkage.matched) {
      summary.linkage.matchedHearings += 1;
      if (_linkage.softDeletedParent) {
        summary.linkage.hearingsForSoftDeletedCases += 1;
      }
    } else {
      summary.linkage.unmatchedHearings += 1;
    }
    hearingRecords.push(publicHearingEntry);
  }

  const ndjsonLines = [
    JSON.stringify(summary),
    ...records.map((r) => JSON.stringify(r)),
    ...hearingRecords.map((r) => JSON.stringify(r)),
  ];

  return {
    summary,
    records,
    hearingRecords,
    ndjson: `${ndjsonLines.join('\n')}\n`,
  };
}
