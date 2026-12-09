"use client";

import { useRef, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useStore } from "@/lib/store";
import { toast } from "@/components/ui/toast";
import { DateCalendarPicker } from "@/components/date-calendar-picker";
import { normalizeStoredIndianPhone } from "@/lib/phone";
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

export function EditCaseSheet({
  open,
  onOpenChange,
  caseData,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  caseData: Case;
}) {
  if (!open) return null;
  return <EditCaseForm onOpenChange={onOpenChange} caseData={caseData} />;
}

function EditCaseForm({
  onOpenChange,
  caseData,
}: {
  onOpenChange: (v: boolean) => void;
  caseData: Case;
}) {
  const { updateCase } = useStore();
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);

  const [values, setValues] = useState<CaseFormValues>({
    clientName: caseData.clientName || "",
    caseName: caseData.caseName || "",
    caseNumber: caseData.caseNumber || "",
    court: caseData.court || "",
    clientPhone: normalizeStoredIndianPhone(caseData.clientPhone),
    caseType: caseData.caseType || "",
    oppositeParty: caseData.oppositeParty || "",
    cnrNumber: caseData.cnrNumber || "",
    stage: caseData.stage || "",
    nextHearingDate: caseData.nextHearingDate || "",
    notes: caseData.notes || "",
  });
  const [errors, setErrors] = useState<CaseFormErrors>({});
  const [phoneNotice, setPhoneNotice] = useState("");
  const [validationMessage, setValidationMessage] = useState("");

  const updateField = <K extends CaseFieldKey>(key: K, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (validationMessage) setValidationMessage("");
  };

  const handlePhoneChange = (raw: string) => {
    const digitsOnly = sanitizeIndianPhoneDigits(raw);
    const hadNonDigits = /\D/.test(raw);
    setPhoneNotice(
      hadNonDigits ? "Only digits (0-9) are allowed; non-digit characters were removed." : ""
    );
    updateField("clientPhone", digitsOnly);
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || saving) return;

    const nextErrors = validateCaseForm(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setValidationMessage("Review the highlighted fields before saving.");
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    setValidationMessage("");

    try {
      await updateCase(caseData.id, {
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
      });
      toast.add({ type: "success", title: "Case Updated", description: "Changes saved successfully" });
      onOpenChange(false);
    } catch {
      toast.add({ type: "error", title: "Failed to save", description: "Please check your connection." });
      submittingRef.current = false;
    } finally {
      setSaving(false);
    }
  };

  const inputCls = (err?: string) =>
    `w-full px-3.5 py-2.5 border-[1.5px] rounded-[10px] text-[14px] bg-card text-card-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-navy-700 ${
      err ? "border-red-status" : "border-border"
    }`;

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="rounded-t-[20px] max-h-[92vh] p-0 sm:max-w-xl sm:mx-auto"
        showCloseButton={false}
      >
        <div className="w-9 h-1 bg-border rounded-full mx-auto mt-3" />
        <SheetHeader className="px-5 pt-4 pb-3 border-b border-border">
          <SheetTitle className="text-[17px] font-bold">Edit Case</SheetTitle>
          <SheetDescription>Update case information below</SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSave} noValidate>
          <div className="overflow-y-auto max-h-[68vh] px-5 py-4 no-scrollbar space-y-4">
            <Field id="edit-clientName" label="Client Name" required error={errors.clientName}>
              <input
                id="edit-clientName"
                className={inputCls(errors.clientName)}
                maxLength={200}
                placeholder="e.g. Rajesh Kumar Sharma"
                value={values.clientName}
                onChange={(e) => updateField("clientName", e.target.value)}
              />
            </Field>

            <Field id="edit-caseName" label="Case Name" optionalHint error={errors.caseName}>
              <input
                id="edit-caseName"
                className={inputCls(errors.caseName)}
                maxLength={200}
                placeholder="e.g. Sharma Property Title Dispute (optional)"
                value={values.caseName}
                onChange={(e) => updateField("caseName", e.target.value)}
              />
            </Field>

            <Field id="edit-clientPhone" label="Client Phone" optionalHint error={errors.clientPhone}>
              <input
                id="edit-clientPhone"
                className={inputCls(errors.clientPhone)}
                type="tel"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={10}
                placeholder="10-digit Indian mobile (e.g. 9876543210)"
                value={values.clientPhone}
                onChange={(e) => handlePhoneChange(e.target.value)}
              />
              {phoneNotice && !errors.clientPhone && (
                <p className="mt-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  {phoneNotice}
                </p>
              )}
            </Field>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="edit-caseNumber" label="Case Number" required error={errors.caseNumber}>
                <input
                  id="edit-caseNumber"
                  className={inputCls(errors.caseNumber)}
                  maxLength={100}
                  placeholder="e.g. CWP/4521/2024"
                  value={values.caseNumber}
                  onChange={(e) => updateField("caseNumber", e.target.value)}
                />
              </Field>

              <Field id="edit-court" label="Court Name" required error={errors.court}>
                <input
                  id="edit-court"
                  className={inputCls(errors.court)}
                  maxLength={200}
                  placeholder="e.g. High Court, Bombay"
                  value={values.court}
                  onChange={(e) => updateField("court", e.target.value)}
                />
              </Field>
            </div>

            <Field id="edit-oppositeParty" label="Opposite Party" optionalHint error={errors.oppositeParty}>
              <input
                id="edit-oppositeParty"
                className={inputCls(errors.oppositeParty)}
                maxLength={200}
                placeholder="e.g. State of Maharashtra"
                value={values.oppositeParty}
                onChange={(e) => updateField("oppositeParty", e.target.value)}
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field id="edit-caseType" label="Case Type" optionalHint error={errors.caseType}>
                <select
                  id="edit-caseType"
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
              <Field id="edit-stage" label="Stage" optionalHint error={errors.stage}>
                <select
                  id="edit-stage"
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

            <Field id="edit-cnrNumber" label="CNR Number" optionalHint error={errors.cnrNumber}>
              <input
                id="edit-cnrNumber"
                className={inputCls(errors.cnrNumber)}
                maxLength={50}
                placeholder="e.g. MHBM010004521024"
                value={values.cnrNumber}
                onChange={(e) => updateField("cnrNumber", e.target.value.toUpperCase())}
              />
            </Field>

            <Field
              id="edit-nextHearingDate"
              label="Next Hearing Date"
              optionalHint
              error={errors.nextHearingDate}
            >
              <DateCalendarPicker
                id="edit-nextHearingDate"
                value={values.nextHearingDate}
                onChange={(nextDate) => updateField("nextHearingDate", nextDate)}
                placeholder="Tap to open calendar & select date"
                allowClear
                hasError={Boolean(errors.nextHearingDate)}
              />
            </Field>

            <Field id="edit-notes" label="Case Note" optionalHint error={errors.notes}>
              <textarea
                id="edit-notes"
                className={`${inputCls(errors.notes)} resize-none`}
                rows={3}
                maxLength={5000}
                placeholder="Important details or reminders…"
                value={values.notes}
                onChange={(e) => updateField("notes", e.target.value)}
              />
            </Field>
          </div>

          <div className="px-5 py-3 border-t border-border">
            {validationMessage && (
              <p role="alert" className="text-sm text-red-status mb-2">
                {validationMessage}
              </p>
            )}
            <button
              type="submit"
              disabled={saving}
              className="w-full py-3.5 bg-navy-900 dark:bg-navy-600 text-white rounded-xl text-[15px] font-semibold hover:bg-navy-800 dark:hover:bg-navy-700 active:scale-[0.99] transition-all disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
