"use client";

import { useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { toast } from "@/components/ui/toast";
import {
  CASE_TYPES,
  STAGES,
  sanitizeIndianPhoneDigits,
  validateCaseForm,
  type CaseFieldKey,
  type CaseFormErrors,
  type CaseFormValues,
} from "@/lib/validation";
import type { Case } from "@/lib/types";

function Field({
  id,
  label,
  required,
  optionalHint,
  error,
  children,
}: {
  id?: string;
  label: string;
  required?: boolean;
  optionalHint?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground mb-1.5"
      >
        <span className="inline-flex items-center gap-1.5">
          {required && <span className="w-[5px] h-[5px] bg-red-status rounded-full" />}
          <span>{label}</span>
        </span>
        {optionalHint && (
          <span className="text-[10px] font-medium text-muted-foreground/80">Optional</span>
        )}
      </label>
      {children}
      {error && (
        <p role="alert" className="mt-1 text-xs font-medium text-red-status">
          {error}
        </p>
      )}
    </div>
  );
}

const INITIAL_VALUES: CaseFormValues = {
  clientName: "",
  caseName: "",
  caseNumber: "",
  court: "",
  clientPhone: "",
  caseType: "",
  oppositeParty: "",
  cnrNumber: "",
  stage: "",
  nextHearingDate: "",
  notes: "",
};

export function AddCaseForm({
  onSuccess,
  onCancel,
  submitLabel = "Save Case",
  showCancel = false,
  footerHint,
  idPrefix = "add-case",
}: {
  onSuccess?: (created: Case) => void;
  onCancel?: () => void;
  submitLabel?: string;
  showCancel?: boolean;
  footerHint?: string;
  idPrefix?: string;
}) {
  const { addCase } = useStore();
  const [values, setValues] = useState<CaseFormValues>(INITIAL_VALUES);
  const [errors, setErrors] = useState<CaseFormErrors>({});
  const [phoneNotice, setPhoneNotice] = useState("");
  const [formBannerError, setFormBannerError] = useState("");
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);

  const updateField = <K extends CaseFieldKey>(key: K, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (formBannerError) setFormBannerError("");
  };

  const handlePhoneChange = (raw: string) => {
    const digitsOnly = sanitizeIndianPhoneDigits(raw);
    const hadNonDigits = /\D/.test(raw);
    setPhoneNotice(
      hadNonDigits ? "Only digits (0-9) are allowed; non-digit characters were removed." : ""
    );
    updateField("clientPhone", digitsOnly);
  };

  const resetForm = () => {
    setValues(INITIAL_VALUES);
    setErrors({});
    setPhoneNotice("");
    setFormBannerError("");
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || saving) return;

    const nextErrors = validateCaseForm(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setFormBannerError("Please fix the highlighted fields before saving.");
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    setFormBannerError("");

    let succeeded = false;
    try {
      const created = await addCase({
        clientName: values.clientName.trim(),
        caseName: values.caseName.trim() || undefined,
        caseNumber: values.caseNumber.trim(),
        court: values.court.trim(),
        clientPhone: values.clientPhone.trim() || undefined,
        caseType: values.caseType || undefined,
        oppositeParty: values.oppositeParty.trim() || undefined,
        cnrNumber: values.cnrNumber.trim() || undefined,
        stage: values.stage || undefined,
        nextHearingDate: values.nextHearingDate || null,
        notes: values.notes.trim() || undefined,
        status: "Active",
      });
      succeeded = true;
      toast.add({
        type: "success",
        title: "Case Created",
        description: `${created.clientName}'s case was saved successfully.`,
      });
      resetForm();
      onSuccess?.(created);
    } catch (error: unknown) {
      const code =
        error && typeof error === "object" && "code" in error && typeof error.code === "string"
          ? error.code
          : null;
      const description =
        code === "permission-denied"
          ? "Firestore rejected the write. Verify the signed-in account and deployed Firestore rules."
          : code === "unavailable"
            ? "Firestore is unavailable. Check your connection and try again."
            : code
              ? `Could not save this case (${code}). Please try again.`
              : "An unexpected error occurred. Please try again.";
      toast.add({ type: "error", title: "Failed to save", description });
      setFormBannerError(description);
    } finally {
      setSaving(false);
      if (!succeeded || !onSuccess) {
        submittingRef.current = false;
      }
    }
  };

  const inputCls = (err?: string) =>
    `w-full px-3.5 py-2.5 border-[1.5px] rounded-[10px] text-[14px] bg-card text-card-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-navy-700 ${
      err ? "border-red-status" : "border-border"
    }`;

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col">
      <div className="space-y-4">
        <Field id={`${idPrefix}-clientName`} label="Client Name" required error={errors.clientName}>
          <input
            id={`${idPrefix}-clientName`}
            className={inputCls(errors.clientName)}
            maxLength={200}
            placeholder="e.g. Rajesh Kumar Sharma"
            value={values.clientName}
            onChange={(e) => updateField("clientName", e.target.value)}
            aria-invalid={Boolean(errors.clientName)}
          />
        </Field>

        <Field id={`${idPrefix}-caseName`} label="Case Name" optionalHint error={errors.caseName}>
          <input
            id={`${idPrefix}-caseName`}
            className={inputCls(errors.caseName)}
            maxLength={200}
            placeholder="e.g. Sharma Property Title Dispute (optional)"
            value={values.caseName}
            onChange={(e) => updateField("caseName", e.target.value)}
            aria-invalid={Boolean(errors.caseName)}
          />
        </Field>

        <Field id={`${idPrefix}-clientPhone`} label="Client Phone" optionalHint error={errors.clientPhone}>
          <input
            id={`${idPrefix}-clientPhone`}
            className={inputCls(errors.clientPhone)}
            type="tel"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={10}
            placeholder="10-digit Indian mobile (e.g. 9876543210)"
            value={values.clientPhone}
            onChange={(e) => handlePhoneChange(e.target.value)}
            aria-invalid={Boolean(errors.clientPhone)}
          />
          {phoneNotice && !errors.clientPhone && (
            <p className="mt-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
              {phoneNotice}
            </p>
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field id={`${idPrefix}-caseNumber`} label="Case Number" required error={errors.caseNumber}>
            <input
              id={`${idPrefix}-caseNumber`}
              className={inputCls(errors.caseNumber)}
              maxLength={100}
              placeholder="e.g. CWP/4521/2024 or CRL-12/2025"
              value={values.caseNumber}
              onChange={(e) => updateField("caseNumber", e.target.value)}
              aria-invalid={Boolean(errors.caseNumber)}
            />
          </Field>

          <Field id={`${idPrefix}-court`} label="Court Name" required error={errors.court}>
            <input
              id={`${idPrefix}-court`}
              className={inputCls(errors.court)}
              maxLength={200}
              placeholder="e.g. High Court, Bombay"
              value={values.court}
              onChange={(e) => updateField("court", e.target.value)}
              aria-invalid={Boolean(errors.court)}
            />
          </Field>
        </div>

        <Field
          id={`${idPrefix}-oppositeParty`}
          label="Opposite Party"
          optionalHint
          error={errors.oppositeParty}
        >
          <input
            id={`${idPrefix}-oppositeParty`}
            className={inputCls(errors.oppositeParty)}
            maxLength={200}
            placeholder="e.g. State of Maharashtra"
            value={values.oppositeParty}
            onChange={(e) => updateField("oppositeParty", e.target.value)}
            aria-invalid={Boolean(errors.oppositeParty)}
          />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field id={`${idPrefix}-caseType`} label="Case Type" optionalHint error={errors.caseType}>
            <select
              id={`${idPrefix}-caseType`}
              className={inputCls(errors.caseType)}
              value={values.caseType}
              onChange={(e) => updateField("caseType", e.target.value)}
            >
              <option value="">Select…</option>
              {CASE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </Field>

          <Field id={`${idPrefix}-stage`} label="Stage" optionalHint error={errors.stage}>
            <select
              id={`${idPrefix}-stage`}
              className={inputCls(errors.stage)}
              value={values.stage}
              onChange={(e) => updateField("stage", e.target.value)}
            >
              <option value="">Select…</option>
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field id={`${idPrefix}-cnrNumber`} label="CNR Number" optionalHint error={errors.cnrNumber}>
            <input
              id={`${idPrefix}-cnrNumber`}
              className={inputCls(errors.cnrNumber)}
              maxLength={50}
              placeholder="e.g. MHBM010004521024"
              value={values.cnrNumber}
              onChange={(e) => updateField("cnrNumber", e.target.value.toUpperCase())}
              aria-invalid={Boolean(errors.cnrNumber)}
            />
          </Field>

          <Field
            id={`${idPrefix}-nextHearingDate`}
            label="Next Hearing Date"
            optionalHint
            error={errors.nextHearingDate}
          >
            <input
              id={`${idPrefix}-nextHearingDate`}
              type="date"
              className={inputCls(errors.nextHearingDate)}
              value={values.nextHearingDate}
              onChange={(e) => updateField("nextHearingDate", e.target.value)}
              aria-invalid={Boolean(errors.nextHearingDate)}
            />
          </Field>
        </div>

        <Field id={`${idPrefix}-notes`} label="Case Note" optionalHint error={errors.notes}>
          <textarea
            id={`${idPrefix}-notes`}
            className={`${inputCls(errors.notes)} resize-none`}
            rows={3}
            maxLength={5000}
            placeholder="Add important details or reminders about this case..."
            value={values.notes}
            onChange={(e) => updateField("notes", e.target.value)}
            aria-invalid={Boolean(errors.notes)}
          />
        </Field>
      </div>

      {formBannerError && (
        <p role="alert" className="mt-4 text-xs font-medium text-red-status">
          {formBannerError}
        </p>
      )}

      <div className="mt-5 flex flex-col sm:flex-row gap-2.5">
        {showCancel && onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="sm:w-36 py-3.5 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-muted transition-colors disabled:opacity-60"
          >
            Back
          </button>
        )}
        <button
          type="submit"
          disabled={saving}
          className="flex-1 py-3.5 bg-navy-900 dark:bg-navy-600 text-white rounded-xl text-[15px] font-semibold hover:bg-navy-800 dark:hover:bg-navy-700 active:scale-[0.99] transition-all disabled:opacity-60"
        >
          {saving ? "Saving…" : submitLabel}
        </button>
      </div>

      {footerHint && (
        <p className="text-center text-[11px] text-muted-foreground mt-2">{footerHint}</p>
      )}
    </form>
  );
}
