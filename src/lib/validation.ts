import { sanitizeIndianPhoneDigits } from "./phone";

export const CASE_TYPES = [
  "Civil Writ",
  "Criminal",
  "Civil Suit",
  "Family",
  "Criminal Appeal",
  "Motor Accident",
  "Labour",
  "Consumer",
  "Revenue",
  "Service Matter",
  "Other",
] as const;

export const STAGES = [
  "Filing",
  "Admission",
  "Summons",
  "Evidence",
  "Arguments",
  "Judgment",
  "Mediation",
  "Disposed",
  "Other",
] as const;

export interface CaseFormValues {
  clientName: string;
  caseName: string;
  caseNumber: string;
  court: string;
  clientPhone: string;
  caseType: string;
  oppositeParty: string;
  cnrNumber: string;
  stage: string;
  nextHearingDate: string;
  notes: string;
}

export type CaseFieldKey = keyof CaseFormValues;
export type CaseFormErrors = Partial<Record<CaseFieldKey, string>>;

const CASE_NUMBER_PATTERN = /^[A-Za-z0-9\s/().:-]+$/;
const CNR_PATTERN = /^[A-Za-z0-9-]+$/;

/** Validate a case number allowing letters, numbers, spaces, and / or - separators without a 10-digit cap. */
export function validateCaseNumber(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Case number is required.";
  if (trimmed.length > 100) return "Case number must be 100 characters or fewer.";
  if (!CASE_NUMBER_PATTERN.test(trimmed)) {
    return "Use only letters, numbers, spaces, and / or - separators.";
  }
  return null;
}

/** Validate an optional 10-digit Indian mobile number (digits only, starting with 6-9). */
export function validateIndianPhoneField(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/\D/.test(trimmed)) {
    return "Phone number must contain digits only (0-9).";
  }
  if (trimmed.length !== 10 || !/^[6-9]\d{9}$/.test(trimmed)) {
    return "Enter a valid 10-digit Indian mobile number starting with 6-9.";
  }
  return null;
}

/** Validate an optional alphanumeric CNR number. */
export function validateCnrNumber(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 50) return "CNR number must be 50 characters or fewer.";
  if (!CNR_PATTERN.test(trimmed)) {
    return "CNR number may contain only letters, numbers, and hyphens.";
  }
  return null;
}

/** Validate Add/Edit case form fields while keeping Case Name, Case Note, Stage, Case Type, and Opposite Party optional. */
export function validateCaseForm(values: CaseFormValues): CaseFormErrors {
  const errors: CaseFormErrors = {};

  const clientName = values.clientName.trim();
  if (!clientName) {
    errors.clientName = "Client name is required.";
  } else if (clientName.length > 200) {
    errors.clientName = "Client name must be 200 characters or fewer.";
  }

  const caseName = values.caseName.trim();
  if (caseName.length > 200) {
    errors.caseName = "Case name must be 200 characters or fewer.";
  }

  const caseNumberError = validateCaseNumber(values.caseNumber);
  if (caseNumberError) errors.caseNumber = caseNumberError;

  const court = values.court.trim();
  if (!court) {
    errors.court = "Court name is required.";
  } else if (court.length > 200) {
    errors.court = "Court name must be 200 characters or fewer.";
  }

  const phoneError = validateIndianPhoneField(values.clientPhone);
  if (phoneError) errors.clientPhone = phoneError;

  const oppositeParty = values.oppositeParty.trim();
  if (oppositeParty.length > 200) {
    errors.oppositeParty = "Opposite party must be 200 characters or fewer.";
  }

  if (values.caseType.length > 100) {
    errors.caseType = "Case type must be 100 characters or fewer.";
  }

  if (values.stage.length > 100) {
    errors.stage = "Stage must be 100 characters or fewer.";
  }

  const cnrError = validateCnrNumber(values.cnrNumber);
  if (cnrError) errors.cnrNumber = cnrError;

  if (values.nextHearingDate && !/^\d{4}-\d{2}-\d{2}$/.test(values.nextHearingDate)) {
    errors.nextHearingDate = "Enter a valid hearing date.";
  }

  if (values.notes.trim().length > 5000) {
    errors.notes = "Case notes must be 5000 characters or fewer.";
  }

  return errors;
}

/** Validate a non-negative decimal numeric fee string, rejecting invalid characters like e, +, -. */
export function validateDecimalAmount(raw: string, label: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return `${label} must be a valid positive number (up to 2 decimal places).`;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 1_000_000_000) {
    return `${label} must be ₹1,000,000,000 or less.`;
  }
  return null;
}

export { sanitizeIndianPhoneDigits };
