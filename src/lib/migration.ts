/**
 * Pure Workspace-Scoped Hearings Migration, Reconciliation & Rollback Engine.
 *
 * Security & Correctness Invariants:
 * - Preserves every raw source field (including unknown legacy fields) when building destination payloads.
 * - Preserves exact Firestore Timestamp (seconds, nanoseconds) granularity in comparisons & SHA-256 hashing.
 * - Never prints PII (notes, result, client names, phone numbers, fees) in journal/audit outputs.
 * - Handles equal timestamps with different content as explicit conflicts (never silent overwrite).
 * - Requires per-case composite identity (caseId, canonicalId) and canonical content parity.
 * - Detects rollback ID collisions and propagates post-cutover deletions on reverse reconciliation.
 */

import {
  makeHearingCompositeKey,
  normalizeHearingId,
  toLegacyHearingId,
  verifyPerCaseParity,
  type PerCaseParityResult,
} from './hearing-id';

export const ALLOWED_MIGRATION_PROJECT_ID = 'adv-diary-100ff';

export interface FirestoreTimestampLike {
  seconds: number;
  nanoseconds: number;
}

export interface StoredHearingRecord {
  workspaceId: string;
  path: string;
  caseId: string;
  docId: string;
  data: Record<string, unknown>;
}

export interface ParentCaseSummary {
  caseId: string;
  exists: boolean;
  ownerId?: string;
  deletedAt?: string | null;
}

export type AnomalyCode =
  | 'MALFORMED_INITIAL_ID'
  | 'CASE_ID_MISMATCH'
  | 'OWNERSHIP_CONFLICT'
  | 'ORPHANED_HEARING'
  | 'DUPLICATE_NORMALIZED_ID'
  | 'DEST_ONLY'
  | 'INVALID_DATE'
  | 'INVALID_TIMESTAMP'
  | 'SAME_TIMESTAMP_CONTENT_MISMATCH'
  | 'SOURCE_CONFLICT_NEWER_DEST'
  | 'ROLLBACK_ID_COLLISION';

export interface MigrationAnomaly {
  code: AnomalyCode;
  workspaceId: string;
  caseId: string;
  originalDocId: string;
  canonicalDocId: string;
  sourcePath?: string;
  destPath?: string;
  detail: string;
}

export type JournalEventType = 'SOURCE_OBSERVED' | 'INTENT' | 'COMMITTED' | 'ANOMALY';

export interface JournalEvent {
  eventId: string;
  runId: string;
  type: JournalEventType;
  timestampIso: string;
  workspaceId: string;
  caseId: string;
  sourcePath: string;
  originalDocId: string;
  canonicalDocId: string;
  contentHash: string;
  action?: 'copy' | 'skip_identical' | 'update_from_source' | 'anomaly' | 'rollback_write' | 'rollback_delete';
  batchId?: string;
  anomalyCode?: AnomalyCode;
  detail?: string;
}

export interface ParsedJournalResult {
  events: JournalEvent[];
  truncatedTailWarning: boolean;
  observedBySourcePath: Map<string, { hashes: string[]; latestEvent: JournalEvent }>;
  committedByCompositeKey: Map<string, JournalEvent>;
}

// ── Pure TypeScript SHA-256 (identical output to Web Crypto / node:crypto) ───

const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256HexSync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

// ── Timestamp Precision & Canonical Serialization ───────────────────────────

export function extractFirestoreTimestamp(value: unknown): FirestoreTimestampLike | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  if (typeof obj.seconds === 'number' && typeof obj.nanoseconds === 'number') {
    if (!Number.isInteger(obj.seconds) || !Number.isInteger(obj.nanoseconds) || obj.nanoseconds < 0 || obj.nanoseconds > 999_999_999) {
      return null;
    }
    return { seconds: obj.seconds, nanoseconds: obj.nanoseconds };
  }
  if (typeof obj._seconds === 'number' && typeof obj._nanoseconds === 'number') {
    if (!Number.isInteger(obj._seconds) || !Number.isInteger(obj._nanoseconds) || obj._nanoseconds < 0 || obj._nanoseconds > 999_999_999) {
      return null;
    }
    return { seconds: obj._seconds, nanoseconds: obj._nanoseconds };
  }
  if (typeof (obj as { toDate?: unknown }).toDate === 'function') {
    const d = (obj as { toDate: () => Date }).toDate();
    if (d instanceof Date && !Number.isNaN(d.getTime())) {
      const ms = d.getTime();
      const seconds = Math.floor(ms / 1000);
      const nanoseconds = (ms - seconds * 1000) * 1_000_000;
      return { seconds, nanoseconds };
    }
  }
  return null;
}

export function compareFirestoreTimestamps(
  aRaw: unknown,
  bRaw: unknown
): { comparable: true; order: -1 | 0 | 1 } | { comparable: false; reason: string } {
  const aTs = extractFirestoreTimestamp(aRaw);
  const bTs = extractFirestoreTimestamp(bRaw);
  if (aTs && bTs) {
    if (aTs.seconds !== bTs.seconds) {
      return { comparable: true, order: aTs.seconds < bTs.seconds ? -1 : 1 };
    }
    if (aTs.nanoseconds !== bTs.nanoseconds) {
      return { comparable: true, order: aTs.nanoseconds < bTs.nanoseconds ? -1 : 1 };
    }
    return { comparable: true, order: 0 };
  }
  if (typeof aRaw === 'string' && typeof bRaw === 'string') {
    const aMs = Date.parse(aRaw);
    const bMs = Date.parse(bRaw);
    if (!Number.isNaN(aMs) && !Number.isNaN(bMs)) {
      if (aMs !== bMs) return { comparable: true, order: aMs < bMs ? -1 : 1 };
      return { comparable: true, order: 0 };
    }
  }
  return { comparable: false, reason: 'Missing or heterogeneous updatedAt timestamp format.' };
}

function canonicalizeValue(val: unknown): unknown {
  if (val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  const ts = extractFirestoreTimestamp(val);
  if (ts) {
    return { __fsTs: true, s: ts.seconds, ns: ts.nanoseconds };
  }
  if (val instanceof Date) {
    return { __dateIso: val.toISOString() };
  }
  if (Array.isArray(val)) {
    return val.map(canonicalizeValue);
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, canonicalizeValue(v)]);
    return Object.fromEntries(entries);
  }
  return String(val);
}

/**
 * Compute deterministic canonical SHA-256 over ALL persisted hearing fields,
 * preserving Firestore Timestamp nanoseconds and unknown legacy fields.
 */
export function computeCanonicalHearingHash(data: Record<string, unknown>, ownerFallback?: string): string {
  const normalized: Record<string, unknown> = { ...data };
  if (ownerFallback && normalized.ownerId === undefined) {
    normalized.ownerId = ownerFallback;
  }
  return sha256HexSync(JSON.stringify(canonicalizeValue(normalized)));
}

/** Preserve EVERY persisted source field; inject ownerId only if absent. */
export function buildDestinationHearingPayload(
  sourceData: Record<string, unknown>,
  workspaceId: string
): Record<string, unknown> {
  return {
    ...sourceData,
    ownerId: sourceData.ownerId ?? workspaceId,
  };
}

// ── Append-Only NDJSON Journal Engine ────────────────────────────────────────

export function formatJournalEventLine(event: JournalEvent): string {
  return `${JSON.stringify(event)}\n`;
}

export function parseMigrationJournalNdjson(rawNdjson: string): ParsedJournalResult {
  const lines = rawNdjson.split(/\r?\n/);
  const events: JournalEvent[] = [];
  const observedBySourcePath = new Map<string, { hashes: string[]; latestEvent: JournalEvent }>();
  const committedByCompositeKey = new Map<string, JournalEvent>();
  let truncatedTailWarning = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as JournalEvent;
      if (!parsed || typeof parsed.type !== 'string' || typeof parsed.eventId !== 'string') {
        if (i === lines.length - 1 || (i === lines.length - 2 && lines[lines.length - 1] === '')) {
          truncatedTailWarning = true;
          continue;
        }
        throw new Error(`Malformed journal object at line ${i + 1}`);
      }
      events.push(parsed);
      if (parsed.type === 'SOURCE_OBSERVED') {
        const prev = observedBySourcePath.get(parsed.sourcePath);
        if (!prev) {
          observedBySourcePath.set(parsed.sourcePath, { hashes: [parsed.contentHash], latestEvent: parsed });
        } else {
          const hashes = prev.hashes.includes(parsed.contentHash)
            ? prev.hashes
            : [...prev.hashes, parsed.contentHash];
          observedBySourcePath.set(parsed.sourcePath, { hashes, latestEvent: parsed });
        }
      }
      if (parsed.type === 'COMMITTED') {
        committedByCompositeKey.set(
          makeHearingCompositeKey(parsed.caseId, parsed.canonicalDocId),
          parsed
        );
      }
    } catch {
      const isLastNonEmpty = lines.slice(i + 1).every((tail) => tail.trim() === '');
      if (isLastNonEmpty) {
        truncatedTailWarning = true;
        break;
      }
      throw new Error(`Corrupt mid-file NDJSON journal line at line ${i + 1}`);
    }
  }

  return {
    events,
    truncatedTailWarning,
    observedBySourcePath,
    committedByCompositeKey,
  };
}

// ── Reconciliation Engine (Frozen Source vs Live Destination) ───────────────

export interface ReconciliationAction {
  workspaceId: string;
  caseId: string;
  originalDocId: string;
  canonicalDocId: string;
  sourcePath: string;
  destPath: string;
  contentHash: string;
  destPayload: Record<string, unknown>;
}

export interface ReconciliationReport {
  workspaceId: string;
  sourceObservedCount: number;
  toCopy: ReconciliationAction[];
  toUpdateFromSource: ReconciliationAction[];
  skippedIdentical: Array<{ caseId: string; originalDocId: string; canonicalDocId: string; sourcePath: string; contentHash: string }>;
  deletedDuringInitialCopy: string[];
  anomalies: MigrationAnomaly[];
  parity: PerCaseParityResult & { fieldParityOk: boolean };
  safeToCutover: boolean;
}

export function reconcileFrozenSourceWithDestination(params: {
  workspaceId: string;
  frozenSource: StoredHearingRecord[];
  liveDestination: StoredHearingRecord[];
  parentCases: Map<string, ParentCaseSummary>;
  priorObserved?: Map<string, { hashes: string[]; latestEvent: JournalEvent }>;
}): ReconciliationReport {
  const { workspaceId, frozenSource, liveDestination, parentCases, priorObserved } = params;

  const anomalies: MigrationAnomaly[] = [];
  const toCopy: ReconciliationAction[] = [];
  const toUpdateFromSource: ReconciliationAction[] = [];
  const skippedIdentical: ReconciliationReport['skippedIdentical'] = [];

  const sourceCompositeMap = new Map<string, StoredHearingRecord[]>();
  const sourceNormalizedList: Array<{
    record: StoredHearingRecord;
    canonicalDocId: string;
    sourceHash: string;
  }> = [];

  const frozenSourcePaths = new Set(frozenSource.map((r) => r.path));
  const deletedDuringInitialCopy: string[] = [];
  if (priorObserved) {
    for (const [obsPath] of priorObserved.entries()) {
      if (!frozenSourcePaths.has(obsPath)) {
        deletedDuringInitialCopy.push(obsPath);
      }
    }
  }

  for (const src of frozenSource) {
    const fieldCaseId = typeof src.data.caseId === 'string' ? src.data.caseId : '';
    const effectiveCaseId = fieldCaseId || src.caseId;
    const rawDate = typeof src.data.date === 'string' ? src.data.date : '';
    const norm = normalizeHearingId(effectiveCaseId, src.docId, rawDate);
    const sourceHash = computeCanonicalHearingHash(src.data, workspaceId);

    if (fieldCaseId && fieldCaseId !== src.caseId) {
      anomalies.push({
        code: 'CASE_ID_MISMATCH',
        workspaceId,
        caseId: src.caseId,
        originalDocId: src.docId,
        canonicalDocId: norm.ok ? norm.canonicalId : src.docId,
        sourcePath: src.path,
        detail: `Document field caseId "${fieldCaseId}" differs from parent path caseId "${src.caseId}".`,
      });
      continue;
    }

    if (src.data.ownerId !== undefined && src.data.ownerId !== workspaceId) {
      anomalies.push({
        code: 'OWNERSHIP_CONFLICT',
        workspaceId,
        caseId: effectiveCaseId,
        originalDocId: src.docId,
        canonicalDocId: norm.ok ? norm.canonicalId : src.docId,
        sourcePath: src.path,
        detail: `Source document carries conflicting ownerId "${String(src.data.ownerId)}" != "${workspaceId}".`,
      });
      continue;
    }

    const parentCase = parentCases.get(effectiveCaseId);
    if (!parentCase || !parentCase.exists || (parentCase.ownerId && parentCase.ownerId !== workspaceId)) {
      anomalies.push({
        code: 'ORPHANED_HEARING',
        workspaceId,
        caseId: effectiveCaseId,
        originalDocId: src.docId,
        canonicalDocId: norm.ok ? norm.canonicalId : src.docId,
        sourcePath: src.path,
        detail: `Parent case "${effectiveCaseId}" does not exist or belongs to another workspace.`,
      });
      continue;
    }

    if (norm.ok === false) {
      anomalies.push({
        code: 'MALFORMED_INITIAL_ID',
        workspaceId,
        caseId: effectiveCaseId,
        originalDocId: src.docId,
        canonicalDocId: src.docId,
        sourcePath: src.path,
        detail: norm.detail,
      });
      continue;
    }

    const key = makeHearingCompositeKey(effectiveCaseId, norm.canonicalId);
    const group = sourceCompositeMap.get(key) ?? [];
    group.push(src);
    sourceCompositeMap.set(key, group);
    sourceNormalizedList.push({ record: src, canonicalDocId: norm.canonicalId, sourceHash });
  }

  const collidingKeys = new Set<string>();
  for (const [key, group] of sourceCompositeMap.entries()) {
    if (group.length > 1) {
      collidingKeys.add(key);
      for (const src of group) {
        anomalies.push({
          code: 'DUPLICATE_NORMALIZED_ID',
          workspaceId,
          caseId: src.caseId,
          originalDocId: src.docId,
          canonicalDocId: key.split('::')[1] || src.docId,
          sourcePath: src.path,
          detail: `${group.length} source documents normalize to composite identity "${key}".`,
        });
      }
    }
  }

  const destByCompositeKey = new Map<string, StoredHearingRecord>();
  const matchedDestKeys = new Set<string>();
  for (const dest of liveDestination) {
    const destCaseId = typeof dest.data.caseId === 'string' ? dest.data.caseId : dest.caseId;
    destByCompositeKey.set(makeHearingCompositeKey(destCaseId, dest.docId), dest);
  }

  let fieldParityOk = true;
  const paritySourceEntries: Array<{ caseId: string; id: string; canonicalHash: string }> = [];
  const parityDestEntries: Array<{ caseId: string; id: string; canonicalHash: string }> = [];

  for (const item of sourceNormalizedList) {
    const { record: src, canonicalDocId, sourceHash } = item;
    const key = makeHearingCompositeKey(src.caseId, canonicalDocId);
    if (collidingKeys.has(key)) {
      fieldParityOk = false;
      continue;
    }

    paritySourceEntries.push({ caseId: src.caseId, id: canonicalDocId, canonicalHash: sourceHash });
    const destPath = `users/${workspaceId}/hearings/${canonicalDocId}`;
    const dest = destByCompositeKey.get(key);
    if (!dest) {
      fieldParityOk = false;
      toCopy.push({
        workspaceId,
        caseId: src.caseId,
        originalDocId: src.docId,
        canonicalDocId,
        sourcePath: src.path,
        destPath,
        contentHash: sourceHash,
        destPayload: buildDestinationHearingPayload(src.data, workspaceId),
      });
      continue;
    }

    matchedDestKeys.add(key);
    const destHash = computeCanonicalHearingHash(dest.data, workspaceId);
    parityDestEntries.push({ caseId: src.caseId, id: dest.docId, canonicalHash: destHash });
    if (sourceHash === destHash) {
      skippedIdentical.push({
        caseId: src.caseId,
        originalDocId: src.docId,
        canonicalDocId,
        sourcePath: src.path,
        contentHash: sourceHash,
      });
      continue;
    }

    fieldParityOk = false;
    const tsCmp = compareFirestoreTimestamps(src.data.updatedAt, dest.data.updatedAt);
    if (tsCmp.comparable === false) {
      anomalies.push({
        code: 'INVALID_TIMESTAMP',
        workspaceId,
        caseId: src.caseId,
        originalDocId: src.docId,
        canonicalDocId,
        sourcePath: src.path,
        destPath: dest.path,
        detail: tsCmp.reason,
      });
      continue;
    }
    if (tsCmp.order === 0) {
      anomalies.push({
        code: 'SAME_TIMESTAMP_CONTENT_MISMATCH',
        workspaceId,
        caseId: src.caseId,
        originalDocId: src.docId,
        canonicalDocId,
        sourcePath: src.path,
        destPath: dest.path,
        detail: 'Destination differs from source despite identical updatedAt timestamp.',
      });
      continue;
    }
    if (tsCmp.order > 0) {
      toUpdateFromSource.push({
        workspaceId,
        caseId: src.caseId,
        originalDocId: src.docId,
        canonicalDocId,
        sourcePath: src.path,
        destPath: dest.path,
        contentHash: sourceHash,
        destPayload: buildDestinationHearingPayload(src.data, workspaceId),
      });
    } else {
      anomalies.push({
        code: 'SOURCE_CONFLICT_NEWER_DEST',
        workspaceId,
        caseId: src.caseId,
        originalDocId: src.docId,
        canonicalDocId,
        sourcePath: src.path,
        destPath: dest.path,
        detail: 'Destination has a strictly newer updatedAt timestamp than source.',
      });
    }
  }

  for (const dest of liveDestination) {
    const destCaseId = typeof dest.data.caseId === 'string' ? dest.data.caseId : dest.caseId;
    const key = makeHearingCompositeKey(destCaseId, dest.docId);
    if (!matchedDestKeys.has(key)) {
      parityDestEntries.push({
        caseId: destCaseId,
        id: dest.docId,
        canonicalHash: computeCanonicalHearingHash(dest.data, workspaceId),
      });
      fieldParityOk = false;
      anomalies.push({
        code: 'DEST_ONLY',
        workspaceId,
        caseId: destCaseId,
        originalDocId: dest.docId,
        canonicalDocId: dest.docId,
        destPath: dest.path,
        detail: 'Destination document does not correspond to any frozen source document.',
      });
    }
  }

  const parity = verifyPerCaseParity(paritySourceEntries, parityDestEntries);
  const safeToCutover =
    anomalies.length === 0 &&
    toCopy.length === 0 &&
    toUpdateFromSource.length === 0 &&
    parity.ok &&
    fieldParityOk;

  return {
    workspaceId,
    sourceObservedCount: frozenSource.length,
    toCopy,
    toUpdateFromSource,
    skippedIdentical,
    deletedDuringInitialCopy,
    anomalies,
    parity: { ...parity, fieldParityOk },
    safeToCutover,
  };
}

// ── Rollback Reverse-Reconciliation Engine ──────────────────────────────────

export interface RollbackWriteAction {
  caseId: string;
  legacyDocId: string;
  canonicalDocId: string;
  targetPath: string;
  contentHash: string;
  sourcePayload: Record<string, unknown>;
}

export interface RollbackDeleteAction {
  caseId: string;
  legacyDocId: string;
  canonicalDocId: string;
  targetPath: string;
}

export interface RollbackPlan {
  workspaceId: string;
  sourceWrites: RollbackWriteAction[];
  sourceDeletes: RollbackDeleteAction[];
  anomalies: MigrationAnomaly[];
  safeToExecute: boolean;
}

export function planReverseReconciliation(params: {
  workspaceId: string;
  liveDestination: StoredHearingRecord[];
  currentOldSource: StoredHearingRecord[];
  cutoverManifestKeys: Set<string>;
}): RollbackPlan {
  const { workspaceId, liveDestination, currentOldSource, cutoverManifestKeys } = params;
  const anomalies: MigrationAnomaly[] = [];
  const sourceWrites: RollbackWriteAction[] = [];
  const sourceDeletes: RollbackDeleteAction[] = [];

  const oldByTargetPath = new Map<string, StoredHearingRecord>();
  const oldByCompositeKey = new Map<string, StoredHearingRecord>();
  for (const oldRec of currentOldSource) {
    oldByTargetPath.set(oldRec.path, oldRec);
    const norm = normalizeHearingId(oldRec.caseId, oldRec.docId, typeof oldRec.data.date === 'string' ? oldRec.data.date : '');
    if (norm.ok) {
      oldByCompositeKey.set(makeHearingCompositeKey(oldRec.caseId, norm.canonicalId), oldRec);
    }
  }

  const mappedTargetPaths = new Map<string, StoredHearingRecord[]>();
  const liveDestCompositeKeys = new Set<string>();

  for (const dest of liveDestination) {
    const caseId = typeof dest.data.caseId === 'string' ? dest.data.caseId : dest.caseId;
    const key = makeHearingCompositeKey(caseId, dest.docId);
    liveDestCompositeKeys.add(key);

    const legacyMap = toLegacyHearingId(
      caseId,
      dest.docId,
      typeof dest.data.date === 'string' ? dest.data.date : ''
    );
    if (legacyMap.ok === false) {
      anomalies.push({
        code: 'ROLLBACK_ID_COLLISION',
        workspaceId,
        caseId,
        originalDocId: dest.docId,
        canonicalDocId: dest.docId,
        destPath: dest.path,
        detail: legacyMap.detail,
      });
      continue;
    }

    // Preserve pre-existing legacy docId if one existed under this case with matching canonical identity
    const existingOldSameKey = oldByCompositeKey.get(key);
    const legacyDocId = existingOldSameKey ? existingOldSameKey.docId : legacyMap.legacyId;
    const targetPath = `users/${workspaceId}/cases/${caseId}/hearings/${legacyDocId}`;

    const slotUsers = mappedTargetPaths.get(targetPath) ?? [];
    slotUsers.push(dest);
    mappedTargetPaths.set(targetPath, slotUsers);
  }

  for (const [targetPath, destGroup] of mappedTargetPaths.entries()) {
    if (destGroup.length > 1) {
      for (const dest of destGroup) {
        const caseId = typeof dest.data.caseId === 'string' ? dest.data.caseId : dest.caseId;
        anomalies.push({
          code: 'ROLLBACK_ID_COLLISION',
          workspaceId,
          caseId,
          originalDocId: dest.docId,
          canonicalDocId: dest.docId,
          sourcePath: targetPath,
          destPath: dest.path,
          detail: `Multiple destination hearings map to the same rollback target path "${targetPath}".`,
        });
      }
      continue;
    }

    const dest = destGroup[0];
    const caseId = typeof dest.data.caseId === 'string' ? dest.data.caseId : dest.caseId;
    const legacyDocId = targetPath.split('/').pop()!;
    const existingOld = oldByTargetPath.get(targetPath);

    if (existingOld) {
      const existingNorm = normalizeHearingId(
        existingOld.caseId,
        existingOld.docId,
        typeof existingOld.data.date === 'string' ? existingOld.data.date : ''
      );
      if (!existingNorm.ok || existingNorm.canonicalId !== dest.docId) {
        anomalies.push({
          code: 'ROLLBACK_ID_COLLISION',
          workspaceId,
          caseId,
          originalDocId: existingOld.docId,
          canonicalDocId: dest.docId,
          sourcePath: targetPath,
          destPath: dest.path,
          detail: `Rollback slot "${targetPath}" is occupied by unrelated old document "${existingOld.docId}".`,
        });
        continue;
      }

      const destHash = computeCanonicalHearingHash(dest.data, workspaceId);
      const oldHash = computeCanonicalHearingHash(existingOld.data, workspaceId);
      if (destHash === oldHash) {
        continue;
      }
      const tsCmp = compareFirestoreTimestamps(dest.data.updatedAt, existingOld.data.updatedAt);
      if (tsCmp.comparable === false) {
        anomalies.push({
          code: 'INVALID_TIMESTAMP',
          workspaceId,
          caseId,
          originalDocId: existingOld.docId,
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
          workspaceId,
          caseId,
          originalDocId: existingOld.docId,
          canonicalDocId: dest.docId,
          sourcePath: targetPath,
          destPath: dest.path,
          detail: 'Rollback conflict: destination and old source share identical updatedAt with different content.',
        });
        continue;
      }
    }

    // Write destination record back to old subcollection path (preserving raw fields)
    sourceWrites.push({
      caseId,
      legacyDocId,
      canonicalDocId: dest.docId,
      targetPath,
      contentHash: computeCanonicalHearingHash(dest.data, workspaceId),
      sourcePayload: { ...dest.data },
    });
  }

  // Propagate post-cutover deletions so deleted destination hearings do not reappear on rollback
  for (const oldRec of currentOldSource) {
    const norm = normalizeHearingId(
      oldRec.caseId,
      oldRec.docId,
      typeof oldRec.data.date === 'string' ? oldRec.data.date : ''
    );
    if (!norm.ok) continue;
    const key = makeHearingCompositeKey(oldRec.caseId, norm.canonicalId);
    if (cutoverManifestKeys.has(key) && !liveDestCompositeKeys.has(key)) {
      sourceDeletes.push({
        caseId: oldRec.caseId,
        legacyDocId: oldRec.docId,
        canonicalDocId: norm.canonicalId,
        targetPath: oldRec.path,
      });
    }
  }

  return {
    workspaceId,
    sourceWrites,
    sourceDeletes,
    anomalies,
    safeToExecute: anomalies.length === 0,
  };
}
