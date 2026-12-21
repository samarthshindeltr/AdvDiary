"use client";

import { useState } from "react";
import Link from "next/link";
import { Wifi, WifiOff, RefreshCw, CheckCircle2, AlertTriangle, Cloud, Users } from "lucide-react";
import { useStore } from "@/lib/store";
import { useUnsavedNavigation } from "@/components/unsaved-navigation";
import { ConflictDialog } from "@/components/conflict-dialog";

export function SyncStatusBanner() {
  const {
    diaryVerified, diaryCheckedAt, retryDiary,
    workspaceRole,
    workspaceName,
    incomingInvitations,
    isOnline,
    justCameOnline,
    syncStatus,
    syncError,
    pendingCount,
    conflicts,
    retrySync,
    resolveConflict,
  } = useStore();
  const { handleLinkClick } = useUnsavedNavigation();
  const [conflictOpen, setConflictOpen] = useState(false);

  const activeConflict = conflicts[0] ?? null;

  const badgeConfig = (() => {
    if (!isOnline || syncStatus === "offline") {
      return {
        label: pendingCount > 0 ? `Offline · ${pendingCount} pending` : "Offline",
        icon: WifiOff,
        cls: "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200",
      };
    }
    if (syncStatus === "syncing") {
      return {
        label: justCameOnline ? "Back Online · Syncing…" : "Syncing…",
        icon: RefreshCw,
        cls: "border-sky-500/40 bg-sky-500/15 text-sky-800 dark:text-sky-200",
        spin: true,
      };
    }
    if (syncStatus === "failed" || conflicts.length > 0) {
      return {
        label: conflicts.length > 0 ? `Sync conflict (${conflicts.length})` : "Sync failed",
        icon: AlertTriangle,
        cls: "border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300",
      };
    }
    if (syncStatus === "pending" || pendingCount > 0) {
      return {
        label: pendingCount > 0 ? `Changes pending (${pendingCount})` : "Syncing pending changes…",
        icon: Cloud,
        cls: "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200",
      };
    }
    if (diaryVerified && (syncStatus === "synced" || justCameOnline)) {
      return {
        label: justCameOnline ? "Back Online · All changes synced" : "All changes synced",
        icon: CheckCircle2,
        cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
      };
    }
    return {
      label: "Online",
      icon: Wifi,
      cls: "border-border bg-card text-muted-foreground",
    };
  })();

  const Icon = badgeConfig.icon;

  return (
    <div className="px-4 pt-2 lg:px-0 lg:pt-0 lg:mb-4 space-y-2">
      {!diaryVerified && (
        <div role="status" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
          <strong>Schedule unconfirmed.</strong> Some hearings may be missing. Check your saved list.
          {diaryCheckedAt && Number.isFinite(Date.parse(diaryCheckedAt)) && (
            <span className="block text-xs">Last snapshot · {new Date(diaryCheckedAt).toLocaleString()}</span>
          )}
          {isOnline && !pendingCount && !conflicts.length && syncStatus !== "pending" && syncStatus !== "syncing" && (
            <button type="button" onClick={retryDiary} className="mt-1 block font-semibold underline">Recheck schedule</button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${badgeConfig.cls}`}
          >
            <Icon className={`size-3.5 shrink-0 ${badgeConfig.spin ? "animate-spin" : ""}`} />
            <span>{badgeConfig.label}</span>
          </div>
          {workspaceRole === "junior" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-800 dark:text-sky-200">
              <Users className="size-3" />
              Junior · {workspaceName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {incomingInvitations.length > 0 && (
            <Link
              href="/profile#team"
              onClick={(e) => handleLinkClick(e, "/profile#team")}
              className="rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-700 transition-colors"
            >
              Workspace Invite ({incomingInvitations.length})
            </Link>
          )}
          {conflicts.length > 0 && (
            <button
              type="button"
              onClick={() => setConflictOpen(true)}
              className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 transition-colors"
            >
              Resolve Conflict
            </button>
          )}
          {isOnline && (syncStatus === "failed" || (pendingCount > 0 && syncStatus !== "syncing")) && (
            <button
              type="button"
              onClick={() => void retrySync()}
              className="rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted transition-colors"
            >
              Retry Sync
            </button>
          )}
        </div>
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-200 flex items-center gap-2"
        >
          <WifiOff className="size-4 shrink-0" />
          <span>
            You are offline. Your changes will be saved and synchronized when internet returns.
          </span>
        </div>
      )}

      {/* Sync Error Banner */}
      {isOnline && syncStatus === "failed" && syncError && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:text-red-200 flex items-center justify-between gap-2"
        >
          <span className="truncate">{syncError}</span>
          <button
            type="button"
            onClick={() => void retrySync()}
            className="shrink-0 underline font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      <ConflictDialog
        conflict={activeConflict}
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        onResolve={resolveConflict}
      />
    </div>
  );
}
