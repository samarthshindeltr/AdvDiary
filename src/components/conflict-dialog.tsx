"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle } from "lucide-react";
import { formatINR } from "@/lib/fees";
import type { ConflictStrategy, SyncConflict } from "@/lib/sync";

export function ConflictDialog({
  conflict,
  open,
  onOpenChange,
  onResolve,
}: {
  conflict: SyncConflict | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onResolve: (conflictId: string, strategy: ConflictStrategy) => Promise<void>;
}) {
  const [resolving, setResolving] = useState(false);

  if (!conflict) return null;

  const choose = async (strategy: ConflictStrategy) => {
    if (resolving) return;
    setResolving(true);
    try {
      await onResolve(conflict.id, strategy);
      onOpenChange(false);
    } finally {
      setResolving(false);
    }
  };

  if (conflict.entityKind === "finance") {
    const sf = conflict.serverFinance;
    const lf = conflict.localFinance;

    return (
      <Dialog open={open} onOpenChange={(next) => { if (!resolving) onOpenChange(next); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto bg-card text-card-foreground border border-border">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
              <AlertTriangle className="size-4 text-amber-500" />
              Resolve Financial Sync Conflict
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
              Fee records for <strong>{conflict.caseLabel}</strong> were updated on another device while this device had pending changes. Choose safely without losing payment history.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs mt-2">
            <div className="rounded-xl border border-border bg-background p-3 space-y-1">
              <div className="font-bold text-sky-600 dark:text-sky-400">Server Fees (Newer)</div>
              <div className="text-[11px] text-muted-foreground">
                Updated: {new Date(sf.updatedAt).toLocaleString()}
              </div>
              <div>Agreed Fee: <strong>{typeof sf.fee === "number" ? formatINR(sf.fee) : "Not set"}</strong></div>
              <div>Fees Paid: <strong>{typeof sf.feesPaid === "number" ? formatINR(sf.feesPaid) : "Not set"}</strong></div>
            </div>

            <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 space-y-1">
              <div className="font-bold text-amber-700 dark:text-amber-300">Your Edit</div>
              <div className="text-[11px] text-muted-foreground">
                Edited: {new Date(lf.updatedAt).toLocaleString()}
              </div>
              <div>Agreed Fee: <strong>{typeof lf.fee === "number" ? formatINR(lf.fee) : "Not set"}</strong></div>
              <div>Fees Paid: <strong>{typeof lf.feesPaid === "number" ? formatINR(lf.feesPaid) : "Not set"}</strong></div>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              disabled={resolving}
              onClick={() => void choose("smart_merge")}
              className="min-h-10 w-full rounded-xl bg-navy-900 dark:bg-navy-600 px-4 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors disabled:opacity-60"
            >
              Smart Merge (Keep Higher Agreed Fee &amp; Fees Paid)
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={resolving}
                onClick={() => void choose("keep_server")}
                className="min-h-10 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors disabled:opacity-60"
              >
                Keep Server
              </button>
              <button
                type="button"
                disabled={resolving}
                onClick={() => void choose("keep_local")}
                className="min-h-10 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors disabled:opacity-60"
              >
                Apply My Edit
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  if (conflict.entityKind === "hearing") {
    const sh = conflict.serverHearing;
    const lh = conflict.localHearing;

    return (
      <Dialog open={open} onOpenChange={(next) => { if (!resolving) onOpenChange(next); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto bg-card text-card-foreground border border-border">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
              <AlertTriangle className="size-4 text-amber-500" />
              Resolve Hearing Sync Conflict
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
              A hearing for <strong>{conflict.caseLabel}</strong> was updated on another device while this device had an offline {conflict.isDelete ? "deletion" : "edit"}. Choose safely how to resolve without losing records.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs mt-2">
            <div className="rounded-xl border border-border bg-background p-3 space-y-1">
              <div className="font-bold text-sky-600 dark:text-sky-400">
                {sh ? "Server Hearing (Newer)" : "Server Status (Deleted)"}
              </div>
              {sh ? (
                <>
                  <div className="text-[11px] text-muted-foreground">
                    Updated: {new Date(sh.updatedAt).toLocaleString()}
                  </div>
                  <div>Date: <strong>{sh.date}</strong></div>
                  <div>Status: {sh.completed ? "Completed" : "Scheduled"}</div>
                  {sh.notes && <div className="text-muted-foreground line-clamp-3">Notes: {sh.notes}</div>}
                  {sh.result && <div className="text-muted-foreground line-clamp-2">Outcome: {sh.result}</div>}
                </>
              ) : (
                <div className="text-muted-foreground">This hearing was deleted on another device.</div>
              )}
            </div>

            <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 space-y-1">
              <div className="font-bold text-amber-700 dark:text-amber-300">
                {conflict.isDelete ? "Your Offline Deletion" : "Your Offline Edit"}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Edited: {new Date(lh.updatedAt).toLocaleString()}
              </div>
              <div>Date: <strong>{lh.date || "—"}</strong></div>
              <div>Status: {conflict.isDelete ? "Requested Delete" : lh.completed ? "Completed" : "Scheduled"}</div>
              {lh.notes && <div className="text-muted-foreground line-clamp-3">Notes: {lh.notes}</div>}
              {lh.result && <div className="text-muted-foreground line-clamp-2">Outcome: {lh.result}</div>}
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            {!conflict.isDelete && sh && (
              <button
                type="button"
                disabled={resolving}
                onClick={() => void choose("smart_merge")}
                className="min-h-10 w-full rounded-xl bg-navy-900 dark:bg-navy-600 px-4 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors disabled:opacity-60"
              >
                Smart Merge (Preserve Progress &amp; Combine Notes)
              </button>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={resolving}
                onClick={() => void choose("keep_server")}
                className="min-h-10 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors disabled:opacity-60"
              >
                {sh ? "Keep Server Hearing" : "Accept Server Delete"}
              </button>
              <button
                type="button"
                disabled={resolving}
                onClick={() => void choose("keep_local")}
                className={`min-h-10 rounded-xl px-3 text-xs font-semibold transition-colors disabled:opacity-60 ${
                  conflict.isDelete
                    ? "bg-red-600 text-white hover:bg-red-700"
                    : "border border-border bg-background text-foreground hover:bg-muted"
                }`}
              >
                {conflict.isDelete ? "Delete Hearing Anyway" : "Apply My Edit"}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  const s = conflict.serverCase;
  const l = conflict.localCase;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!resolving) onOpenChange(next); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto bg-card text-card-foreground border border-border">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
            <AlertTriangle className="size-4 text-amber-500" />
            Resolve Sync Conflict
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
            <strong>{s.clientName}</strong> ({s.caseNumber}) was updated on another device while this device had offline changes. Choose which version to keep or merge both safely.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs mt-2">
          <div className="rounded-xl border border-border bg-background p-3 space-y-1">
            <div className="font-bold text-sky-600 dark:text-sky-400">Server Version (Newer)</div>
            <div className="text-[11px] text-muted-foreground">
              Updated: {new Date(s.updatedAt).toLocaleString()}
            </div>
            <div>Client: <strong>{s.clientName}</strong></div>
            {s.stage && <div>Stage: {s.stage}</div>}
            {typeof s.fee === "number" && <div>Agreed Fee: {formatINR(s.fee)}</div>}
            {typeof s.feesPaid === "number" && <div>Paid: {formatINR(s.feesPaid)}</div>}
            {s.notes && <div className="text-muted-foreground line-clamp-3">Notes: {s.notes}</div>}
          </div>

          <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 space-y-1">
            <div className="font-bold text-amber-700 dark:text-amber-300">Your Offline Edit</div>
            <div className="text-[11px] text-muted-foreground">
              Edited: {new Date(l.updatedAt).toLocaleString()}
            </div>
            <div>Client: <strong>{l.clientName}</strong></div>
            {l.stage && <div>Stage: {l.stage}</div>}
            {typeof l.fee === "number" && <div>Agreed Fee: {formatINR(l.fee)}</div>}
            {typeof l.feesPaid === "number" && <div>Paid: {formatINR(l.feesPaid)}</div>}
            {l.notes && <div className="text-muted-foreground line-clamp-3">Notes: {l.notes}</div>}
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            disabled={resolving}
            onClick={() => void choose("smart_merge")}
            className="min-h-10 w-full rounded-xl bg-navy-900 dark:bg-navy-600 px-4 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors disabled:opacity-60"
          >
            Smart Merge (Keep Higher Fees Paid &amp; Combine Notes)
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={resolving}
              onClick={() => void choose("keep_server")}
              className="min-h-10 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors disabled:opacity-60"
            >
              Keep Server
            </button>
            <button
              type="button"
              disabled={resolving}
              onClick={() => void choose("keep_local")}
              className="min-h-10 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors disabled:opacity-60"
            >
              Apply My Edit
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
