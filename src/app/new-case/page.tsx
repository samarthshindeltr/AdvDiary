"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft, FilePlus2 } from "lucide-react";
import { AddCaseForm } from "@/components/add-case-form";

export default function NewCasePage() {
  const router = useRouter();

  const handleBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    router.push("/cases");
  };

  return (
    <div className="page-enter">
      <div className="px-4 pt-5 pb-4 lg:px-0 lg:pt-0">
        <button
          type="button"
          onClick={handleBack}
          className="mb-3 inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-sm transition-colors hover:bg-muted"
        >
          <ArrowLeft className="size-3.5" />
          Back
        </button>

        <div className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-xl bg-navy-900 dark:bg-navy-600 text-white shadow-sm">
            <FilePlus2 className="size-5" />
          </span>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">New Case</h1>
            <p className="text-[13px] text-muted-foreground mt-0.5">
              Enter client details, court information, and optional case metadata
            </p>
          </div>
        </div>
      </div>

      <div className="px-4 pb-8 lg:px-0">
        <div className="surface-card p-4 sm:p-6 max-w-2xl">
          <AddCaseForm
            showCancel
            onCancel={handleBack}
            onSuccess={() => router.push("/cases")}
            submitLabel="Save Case"
            idPrefix="page-case"
          />
        </div>
      </div>
    </div>
  );
}
