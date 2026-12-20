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
