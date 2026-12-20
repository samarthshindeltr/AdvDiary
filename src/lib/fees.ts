import type { Case } from "./types";
import { isFirestorePermissionDeniedError } from "./sync";

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Format a numeric amount in Indian Rupees (e.g. ₹50,000). */
export function formatINR(amount: number): string {
  return inrFormatter.format(amount);
}

export type FeeStatus = "none" | "paid" | "partial" | "unpaid";

export interface CaseFeeSummary {
  hasFees: boolean;
  total: number;
  paid: number;
  balance: number;
  progress: number;
  status: FeeStatus;
}

/** Derive fee totals, remaining balance, and payment status for a case. */
export function getCaseFeeSummary(
  c: Pick<Case, "fee" | "feesPaid">
): CaseFeeSummary {
  const hasTotal = typeof c.fee === "number" && Number.isFinite(c.fee) && c.fee >= 0;
  const hasPaid = typeof c.feesPaid === "number" && Number.isFinite(c.feesPaid) && c.feesPaid >= 0;
  const hasFees = hasTotal || hasPaid;

  const total = hasTotal ? (c.fee as number) : 0;
  const paid = hasPaid ? (c.feesPaid as number) : 0;
  const balance = Math.max(0, total - paid);

  if (!hasFees) {
    return { hasFees: false, total: 0, paid: 0, balance: 0, progress: 0, status: "none" };
  }

  let status: FeeStatus = "unpaid";
  if (total === 0 && paid === 0) status = "paid";
  else if (paid >= total) status = "paid";
  else if (paid > 0) status = "partial";

  const progress =
    total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : paid > 0 ? 100 : 0;

  return { hasFees: true, total, paid, balance, progress, status };
}

/** Parse a fee input string into a validated non-negative number or undefined. */
export function parseFeeInput(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 1_000_000_000) return undefined;
  return Math.round(num * 100) / 100;
}

/** Return true when draft fee inputs differ from the case's saved fee values. */
export function isFeeDraftDirty(
  savedFee: number | undefined,
  savedFeesPaid: number | undefined,
  agreedDraft: string,
  paidDraft: string
): boolean {
  const origAgreed = savedFee?.toString() ?? "";
  const origPaid = savedFeesPaid?.toString() ?? "";
  return agreedDraft !== origAgreed || paidDraft !== origPaid;
}

export interface FeeDraftSnapshot {
  caseId: string;
  agreedDraft: string;
  paidDraft: string;
}

/** Return only workspace fee drafts that belong to active cases and genuinely differ from saved values. */
export function getActiveDirtyWorkspaceDrafts<T extends FeeDraftSnapshot>(
  workspaceDrafts: ReadonlyArray<T>,
  cases: ReadonlyArray<Pick<Case, "id" | "fee" | "feesPaid" | "deletedAt">>
): T[] {
  if (workspaceDrafts.length === 0 || cases.length === 0) return [];
  const activeCaseById = new Map<string, Pick<Case, "id" | "fee" | "feesPaid" | "deletedAt">>();
  for (const c of cases) {
    if (!c.deletedAt) {
      activeCaseById.set(c.id, c);
    }
  }
  return workspaceDrafts.filter((draft) => {
    const activeCase = activeCaseById.get(draft.caseId);
    if (!activeCase) return false;
    return isFeeDraftDirty(activeCase.fee, activeCase.feesPaid, draft.agreedDraft, draft.paidDraft);
  });
}

/** Return true when at least one active case has a genuinely dirty retained workspace fee draft. */
export function hasActiveDirtyWorkspaceDrafts(
  workspaceDrafts: ReadonlyArray<FeeDraftSnapshot>,
  cases: ReadonlyArray<Pick<Case, "id" | "fee" | "feesPaid" | "deletedAt">>
): boolean {
  return getActiveDirtyWorkspaceDrafts(workspaceDrafts, cases).length > 0;
}

/**
 * Determine whether opening a desktop fee row (Add/Edit) should prompt to discard unsaved edits.
 * Prompts only when the currently open desktop row, a mobile card, or another active case's draft is genuinely dirty.
 */
export function shouldWarnOnFeeRowOpen(params: {
  isDesktopDirty: boolean;
  mobileDirtyIds: Record<string, boolean>;
  workspaceDrafts: ReadonlyArray<FeeDraftSnapshot>;
  cases: ReadonlyArray<Pick<Case, "id" | "fee" | "feesPaid" | "deletedAt">>;
  targetCaseId: string;
}): boolean {
  if (params.isDesktopDirty) return true;
  if (Object.values(params.mobileDirtyIds).some(Boolean)) return true;
  return getActiveDirtyWorkspaceDrafts(params.workspaceDrafts, params.cases).some(
    (draft) => draft.caseId !== params.targetCaseId
  );
}

/** Format user-facing fee-save errors, normalizing all permission-denied variants. */
export function getFeeSaveErrorMessage(error: unknown): string {
  if (isFirestorePermissionDeniedError(error)) {
    return "Your account cannot update this case. Check the deployed Firestore rules and try again.";
  }
  const code =
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : null;
  if (error instanceof Error) return error.message;
  return code
    ? `The save failed (${code}). Check your connection and try again.`
    : "Check your connection and try again.";
}
