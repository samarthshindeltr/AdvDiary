/**
 * Shared hearing ID normalization, real calendar date validation,
 * and composite (caseId, canonicalDocumentId) parity utilities.
 */

const LEGACY_INITIAL_RE = /^initial-(\d{4}-\d{2}-\d{2})$/;
const CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type HearingIdNormalizationResult =
  | {
      ok: true;
      canonicalId: string;
      normalizedFromLegacy: boolean;
    }
  | {
      ok: false;
      reason:
        | "invalid_case_id"
        | "invalid_hearing_date"
        | "malformed_initial_id"
        | "date_mismatch";
      detail: string;
    };

export type RollbackHearingIdResult =
  | {
      ok: true;
      legacyId: string;
    }
  | {
      ok: false;
      reason: "invalid_case_id" | "invalid_hearing_date" | "malformed_initial_id";
      detail: string;
    };

export function isValidCalendarDate(dateStr: string): boolean {
  const m = CALENDAR_DATE_RE.exec(dateStr);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1900 || year > 2199) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1) return false;

  if (month === 2) {
    const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return day <= (isLeap ? 29 : 28);
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return day <= 30;
  }
  return day <= 31;
}

export function makeInitialHearingId(caseId: string, date: string): string {
  return `initial-${caseId}-${date}`;
}

export function makeHearingCompositeKey(caseId: string, canonicalId: string): string {
  return `${caseId}::${canonicalId}`;
}

/**
 * Normalize ONLY exact legacy `initial-YYYY-MM-DD` IDs to `initial-${caseId}-${date}`,
 * verifying embedded date equals hearingDate and is a valid Gregorian calendar date.
 * Preserves UUIDs and legitimate non-legacy IDs (including case IDs containing hyphens).
 */
export function normalizeHearingId(
  caseId: string,
  rawId: string,
  hearingDate: string
): HearingIdNormalizationResult {
  const trimmedCaseId = typeof caseId === "string" ? caseId.trim() : "";
  const trimmedRawId = typeof rawId === "string" ? rawId.trim() : "";

  if (!trimmedCaseId) {
    return { ok: false, reason: "invalid_case_id", detail: "Missing parent caseId." };
  }
  if (!isValidCalendarDate(hearingDate)) {
    return {
      ok: false,
      reason: "invalid_hearing_date",
      detail: `Hearing date "${hearingDate}" is not a valid calendar date.`,
    };
  }
  if (!trimmedRawId) {
    return {
      ok: false,
      reason: "malformed_initial_id",
      detail: "Hearing ID is empty.",
    };
  }

  // Exact legacy initial-YYYY-MM-DD check
  const legacyMatch = LEGACY_INITIAL_RE.exec(trimmedRawId);
  if (legacyMatch) {
    const embeddedDate = legacyMatch[1];
    if (embeddedDate !== hearingDate) {
      return {
        ok: false,
        reason: "date_mismatch",
        detail: `Legacy ID "${trimmedRawId}" embedded date (${embeddedDate}) does not match hearing date (${hearingDate}).`,
      };
    }
    return {
      ok: true,
      canonicalId: makeInitialHearingId(trimmedCaseId, hearingDate),
      normalizedFromLegacy: true,
    };
  }

  // Already normalized `initial-${caseId}-${hearingDate}` (handles hyphens in caseId cleanly)
  const expectedNewId = makeInitialHearingId(trimmedCaseId, hearingDate);
  if (trimmedRawId === expectedNewId) {
    return {
      ok: true,
      canonicalId: trimmedRawId,
      normalizedFromLegacy: false,
    };
  }

  // Detect `initial-${caseId}-${otherDate}` where date mismatches, or other malformed `initial-*`
  if (trimmedRawId.startsWith("initial-")) {
    const prefix = `initial-${trimmedCaseId}-`;
    if (trimmedRawId.startsWith(prefix)) {
      const suffix = trimmedRawId.slice(prefix.length);
      if (CALENDAR_DATE_RE.test(suffix) && suffix !== hearingDate) {
        return {
          ok: false,
          reason: "date_mismatch",
          detail: `Initial ID "${trimmedRawId}" embedded date (${suffix}) does not match hearing date (${hearingDate}).`,
        };
      }
    }
    return {
      ok: false,
      reason: "malformed_initial_id",
      detail: `Malformed initial hearing ID "${trimmedRawId}" for case "${trimmedCaseId}".`,
    };
  }

  // UUID or other legitimate custom ID -> preserve unchanged
  return {
    ok: true,
    canonicalId: trimmedRawId,
    normalizedFromLegacy: false,
  };
}

/**
 * Reverse-map a workspace hearing ID back to legacy nested subcollection ID for rollback.
 * Maps ONLY exact `initial-${caseId}-${date}` -> `initial-${date}`; preserves UUIDs unchanged.
 */
export function toLegacyHearingId(
  caseId: string,
  canonicalId: string,
  hearingDate: string
): RollbackHearingIdResult {
  const trimmedCaseId = typeof caseId === "string" ? caseId.trim() : "";
  const trimmedId = typeof canonicalId === "string" ? canonicalId.trim() : "";

  if (!trimmedCaseId) {
    return { ok: false, reason: "invalid_case_id", detail: "Missing parent caseId." };
  }
  if (!isValidCalendarDate(hearingDate)) {
    return {
      ok: false,
      reason: "invalid_hearing_date",
      detail: `Invalid hearing date "${hearingDate}".`,
    };
  }

  const expectedNewId = makeInitialHearingId(trimmedCaseId, hearingDate);
  if (trimmedId === expectedNewId) {
    return { ok: true, legacyId: `initial-${hearingDate}` };
  }
  if (trimmedId.startsWith("initial-")) {
    return {
      ok: false,
      reason: "malformed_initial_id",
      detail: `Cannot reverse-map unexpected initial ID "${trimmedId}" for case "${trimmedCaseId}".`,
    };
  }
  return { ok: true, legacyId: trimmedId };
}

export interface ParityDocEntry {
  caseId: string;
  id: string;
  canonicalHash: string;
}

export interface PerCaseParityResult {
  ok: boolean;
  sourceTotal: number;
  destTotal: number;
  missingInDest: string[];
  extraInDest: string[];
  hashMismatches: string[];
  duplicateSourceKeys: string[];
  duplicateDestKeys: string[];
}

/**
 * Verify strict per-case normalized ID-set parity and canonical field-hash parity
 * using composite (caseId, canonicalId) identity.
 */
export function verifyPerCaseParity(
  sourceEntries: ParityDocEntry[],
  destEntries: ParityDocEntry[]
): PerCaseParityResult {
  const sourceMap = new Map<string, string>();
  const destMap = new Map<string, string>();
  const duplicateSourceKeys: string[] = [];
  const duplicateDestKeys: string[] = [];

  for (const s of sourceEntries) {
    const key = makeHearingCompositeKey(s.caseId, s.id);
    if (sourceMap.has(key)) {
      duplicateSourceKeys.push(key);
    } else {
      sourceMap.set(key, s.canonicalHash);
    }
  }

  for (const d of destEntries) {
    const key = makeHearingCompositeKey(d.caseId, d.id);
    if (destMap.has(key)) {
      duplicateDestKeys.push(key);
    } else {
      destMap.set(key, d.canonicalHash);
    }
  }

  const missingInDest: string[] = [];
  const extraInDest: string[] = [];
  const hashMismatches: string[] = [];

  for (const [key, srcHash] of sourceMap) {
    if (!destMap.has(key)) {
      missingInDest.push(key);
    } else if (destMap.get(key) !== srcHash) {
      hashMismatches.push(key);
    }
  }

  for (const key of destMap.keys()) {
    if (!sourceMap.has(key)) {
      extraInDest.push(key);
    }
  }

  const ok =
    duplicateSourceKeys.length === 0 &&
    duplicateDestKeys.length === 0 &&
    missingInDest.length === 0 &&
    extraInDest.length === 0 &&
    hashMismatches.length === 0;

  return {
    ok,
    sourceTotal: sourceEntries.length,
    destTotal: destEntries.length,
    missingInDest,
    extraInDest,
    hashMismatches,
    duplicateSourceKeys,
    duplicateDestKeys,
  };
}
