/**
 * Migration State Machine, Write-Freeze Controls, and Client Version Gate.
 *
 * Implements the 9-stage state machine for moving hearings from
 *   users/{workspaceId}/cases/{caseId}/hearings/{hearingId}
 * to
 *   users/{workspaceId}/hearings/{hearingId}
 *
 * Safety invariants:
 * - No automatic unlock after failures or failed verification.
 * - Propagation gate requires BOTH >= 10 minutes elapsed (Firebase documented
 *   active-listener rule propagation bound) AND an effective zero-write probe.
 */

export type MigrationStage =
  | 'PRECHECK'
  | 'SOURCE_COPY'
  | 'SOURCE_FREEZE'
  | 'DELTA_RECONCILIATION'
  | 'VERIFICATION'
  | 'DESTINATION_CUTOVER'
  | 'SOAK'
  | 'ROLLBACK'
  | 'COMPLETE';

export interface StageWritePolicy {
  oldHearingsWritable: boolean;
  newHearingsWritable: boolean;
  parentCasesWritable: boolean;
  maintenanceBannerActive: boolean;
  authoritativeCollection: 'source' | 'destination' | 'frozen';
}

export interface MigrationStateRecord {
  stage: MigrationStage;
  lockedDueToError: boolean;
  errorMessage?: string | null;
  minSupportedClientVersion: number;
  freezeStartedAtMs?: number | null;
  lastVerifiedFreezeProbeAtMs?: number | null;
  observedSourceWritesDuringProbe?: number;
  updatedAtIso: string;
}

/** Current client schema/build version stamped onto browser sessions. */
export const CURRENT_MIGRATION_CLIENT_VERSION = 4;

/** Firebase documents active listener rule propagation can take up to 10 minutes. */
export const RULE_PROPAGATION_WINDOW_MS = 10 * 60 * 1000;

export const STAGE_WRITE_POLICIES: Record<MigrationStage, StageWritePolicy> = {
  PRECHECK: {
    oldHearingsWritable: true,
    newHearingsWritable: false,
    parentCasesWritable: true,
    maintenanceBannerActive: false,
    authoritativeCollection: 'source',
  },
  SOURCE_COPY: {
    oldHearingsWritable: true,
    newHearingsWritable: false,
    parentCasesWritable: true,
    maintenanceBannerActive: false,
    authoritativeCollection: 'source',
  },
  SOURCE_FREEZE: {
    oldHearingsWritable: false,
    newHearingsWritable: false,
    parentCasesWritable: false,
    maintenanceBannerActive: true,
    authoritativeCollection: 'frozen',
  },
  DELTA_RECONCILIATION: {
    oldHearingsWritable: false,
    newHearingsWritable: false,
    parentCasesWritable: false,
    maintenanceBannerActive: true,
    authoritativeCollection: 'frozen',
  },
  VERIFICATION: {
    oldHearingsWritable: false,
    newHearingsWritable: false,
    parentCasesWritable: false,
    maintenanceBannerActive: true,
    authoritativeCollection: 'frozen',
  },
  DESTINATION_CUTOVER: {
    oldHearingsWritable: false,
    newHearingsWritable: true,
    parentCasesWritable: true,
    maintenanceBannerActive: false,
    authoritativeCollection: 'destination',
  },
  SOAK: {
    oldHearingsWritable: false,
    newHearingsWritable: true,
    parentCasesWritable: true,
    maintenanceBannerActive: false,
    authoritativeCollection: 'destination',
  },
  ROLLBACK: {
    oldHearingsWritable: false,
    newHearingsWritable: false,
    parentCasesWritable: false,
    maintenanceBannerActive: true,
    authoritativeCollection: 'frozen',
  },
  COMPLETE: {
    oldHearingsWritable: false,
    newHearingsWritable: true,
    parentCasesWritable: true,
    maintenanceBannerActive: false,
    authoritativeCollection: 'destination',
  },
};

const ALLOWED_TRANSITIONS: Record<MigrationStage, MigrationStage[]> = {
  PRECHECK: ['SOURCE_COPY'],
  SOURCE_COPY: ['SOURCE_FREEZE', 'ROLLBACK'],
  SOURCE_FREEZE: ['DELTA_RECONCILIATION', 'ROLLBACK'],
  DELTA_RECONCILIATION: ['VERIFICATION', 'ROLLBACK'],
  VERIFICATION: ['DESTINATION_CUTOVER', 'ROLLBACK'],
  DESTINATION_CUTOVER: ['SOAK', 'ROLLBACK'],
  SOAK: ['COMPLETE', 'ROLLBACK'],
  ROLLBACK: ['PRECHECK', 'SOURCE_FREEZE'],
  COMPLETE: [],
};

export function createInitialMigrationState(nowIso: string): MigrationStateRecord {
  return {
    stage: 'PRECHECK',
    lockedDueToError: false,
    errorMessage: null,
    minSupportedClientVersion: 1,
    freezeStartedAtMs: null,
    lastVerifiedFreezeProbeAtMs: null,
    observedSourceWritesDuringProbe: 0,
    updatedAtIso: nowIso,
  };
}

export function isFreezePropagationProven(
  state: MigrationStateRecord,
  nowMs: number
): { proven: boolean; reason?: string } {
  if (state.stage !== 'SOURCE_FREEZE') {
    return { proven: false, reason: `Stage is ${state.stage}, expected SOURCE_FREEZE.` };
  }
  if (!state.freezeStartedAtMs) {
    return { proven: false, reason: 'freezeStartedAtMs is missing.' };
  }
  const elapsed = nowMs - state.freezeStartedAtMs;
  if (elapsed < RULE_PROPAGATION_WINDOW_MS) {
    return {
      proven: false,
      reason: `Elapsed ${elapsed}ms is below required ${RULE_PROPAGATION_WINDOW_MS}ms rule propagation window.`,
    };
  }
  if (!state.lastVerifiedFreezeProbeAtMs || state.lastVerifiedFreezeProbeAtMs < state.freezeStartedAtMs + RULE_PROPAGATION_WINDOW_MS) {
    return {
      proven: false,
      reason: 'Post-window quiescence/freeze probe has not run after the 10-minute propagation window.',
    };
  }
  if ((state.observedSourceWritesDuringProbe ?? 0) > 0) {
    return {
      proven: false,
      reason: `Detected ${state.observedSourceWritesDuringProbe} source writes after freeze; writes are not quiet.`,
    };
  }
  return { proven: true };
}

export function transitionMigrationState(
  current: MigrationStateRecord,
  nextStage: MigrationStage,
  nowMs: number,
  nowIso: string,
  options?: { parityVerified?: boolean; rollbackVerified?: boolean }
): MigrationStateRecord {
  if (current.lockedDueToError) {
    throw new Error(
      `Migration state is error-locked (${current.errorMessage || 'unknown error'}); manual intervention required before transitioning to ${nextStage}.`
    );
  }
  if (!ALLOWED_TRANSITIONS[current.stage].includes(nextStage)) {
    throw new Error(`Invalid migration transition: ${current.stage} -> ${nextStage}`);
  }

  if (current.stage === 'SOURCE_FREEZE' && nextStage === 'DELTA_RECONCILIATION') {
    const check = isFreezePropagationProven(current, nowMs);
    if (!check.proven) {
      throw new Error(`Cannot leave SOURCE_FREEZE: ${check.reason}`);
    }
  }

  if (nextStage === 'DESTINATION_CUTOVER' && !options?.parityVerified) {
    throw new Error('Cannot enter DESTINATION_CUTOVER without verified per-case identity and content parity.');
  }

  if (current.stage === 'ROLLBACK' && nextStage === 'PRECHECK' && !options?.rollbackVerified) {
    throw new Error('Cannot unlock writes after ROLLBACK without verified reverse-reconciliation parity.');
  }

  return {
    ...current,
    stage: nextStage,
    freezeStartedAtMs: nextStage === 'SOURCE_FREEZE' ? nowMs : current.freezeStartedAtMs,
    minSupportedClientVersion:
      nextStage === 'DESTINATION_CUTOVER' || nextStage === 'COMPLETE'
        ? Math.max(current.minSupportedClientVersion, CURRENT_MIGRATION_CLIENT_VERSION)
        : current.minSupportedClientVersion,
    updatedAtIso: nowIso,
  };
}

export function markMigrationFailure(
  current: MigrationStateRecord,
  errorMessage: string,
  nowIso: string
): MigrationStateRecord {
  return {
    ...current,
    lockedDueToError: true,
    errorMessage,
    updatedAtIso: nowIso,
  };
}

export function evaluateClientWriteGate(
  state: MigrationStateRecord,
  clientVersion: number,
  outboxCount: number
): {
  allowed: boolean;
  reason?: string;
  preserveOutbox: boolean;
  targetCollection: 'source' | 'destination' | 'none';
} {
  if (state.lockedDueToError) {
    return {
      allowed: false,
      reason: 'Workspace migration is locked pending verification; offline outbox is preserved safely.',
      preserveOutbox: true,
      targetCollection: 'none',
    };
  }
  if (clientVersion < state.minSupportedClientVersion) {
    return {
      allowed: false,
      reason: `Client version ${clientVersion} is below minimum supported ${state.minSupportedClientVersion}; refresh app before syncing ${outboxCount} queued changes.`,
      preserveOutbox: true,
      targetCollection: 'none',
    };
  }
  const policy = STAGE_WRITE_POLICIES[state.stage];
  if (policy.authoritativeCollection === 'frozen' || (!policy.oldHearingsWritable && !policy.newHearingsWritable)) {
    return {
      allowed: false,
      reason: `Migration stage ${state.stage} has temporarily frozen writes; outbox preserved.`,
      preserveOutbox: true,
      targetCollection: 'none',
    };
  }
  return {
    allowed: true,
    preserveOutbox: true,
    targetCollection: policy.newHearingsWritable ? 'destination' : 'source',
  };
}
