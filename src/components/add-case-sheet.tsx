"use client";

import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { AddCaseForm } from "@/components/add-case-form";

export function AddCaseSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="rounded-t-[20px] max-h-[92vh] p-0 sm:max-w-xl sm:mx-auto"
        showCloseButton={false}
      >
        <div className="w-9 h-1 bg-border rounded-full mx-auto mt-3" />
        <SheetHeader className="px-5 pt-4 pb-3 border-b border-border">
          <SheetTitle className="text-[17px] font-bold">New Case</SheetTitle>
          <SheetDescription>Fill in the case and hearing details below</SheetDescription>
        </SheetHeader>

        <div className="overflow-y-auto max-h-[75vh] px-5 py-4 no-scrollbar">
          {open && (
            <AddCaseForm
              onSuccess={() => onOpenChange(false)}
              footerHint="Tap outside to dismiss"
              idPrefix="sheet-case"
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
