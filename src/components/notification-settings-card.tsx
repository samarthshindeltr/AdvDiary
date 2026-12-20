"use client";

import { useState } from "react";
import { Bell, BellRing, AlertTriangle, Info, CalendarCheck, CalendarClock } from "lucide-react";
import { useSmartNotifications } from "@/components/smart-notification-context";
import { toast } from "@/components/ui/toast";

export function NotificationSettingsCard() {
  const {
    preferences,
    permission,
    enableBrowserNotifications,
    updatePreferences,
  } = useSmartNotifications();
  const [requesting, setRequesting] = useState(false);

  const handleEnableBrowser = async () => {
    if (requesting) return;
    setRequesting(true);
    try {
      const nextPerm = await enableBrowserNotifications();
      if (nextPerm === "granted") {
        toast.add({
          type: "success",
          title: "Browser Notifications Enabled",
          description: "You will receive daily court schedule alerts while AdvDiary is active.",
        });
      } else if (nextPerm === "denied") {
        toast.add({
          type: "error",
          title: "Notifications Blocked",
          description: "Allow notifications in your browser site settings to receive browser alerts.",
        });
      } else if (nextPerm === "unsupported") {
        toast.add({
          type: "error",
          title: "Not Supported",
          description: "This browser does not support desktop/web notifications.",
        });
      }
    } finally {
      setRequesting(false);
    }
  };

  const permissionBadge =
    permission === "granted"
      ? {
          label: "Allowed",
          cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
        }
      : permission === "denied"
        ? {
            label: "Blocked / Denied",
            cls: "bg-red-500/15 text-red-700 dark:text-red-300",
          }
        : permission === "unsupported"
          ? {
              label: "Unsupported",
              cls: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
            }
          : {
              label: "Not Requested",
              cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
            };

  return (
    <div id="notifications" className="surface-card p-5 space-y-4 scroll-mt-20">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-navy-900/10 text-navy-900 dark:bg-navy-600/30 dark:text-sky-300">
            {permission === "granted" ? (
              <BellRing className="size-4" />
            ) : (
              <Bell className="size-4" />
            )}
          </span>
          <div>
            <h2 className="text-sm font-bold text-card-foreground">Smart Court Notifications</h2>
            <p className="text-xs text-muted-foreground">
              Daily summary alerts for today&apos;s and tomorrow&apos;s cases
            </p>
          </div>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold shrink-0 ${permissionBadge.cls}`}>
          {permissionBadge.label}
        </span>
      </div>

      {/* Preference 1: Today's cases summary */}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-3.5 py-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <CalendarCheck className="size-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-foreground">Today&apos;s cases summary</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">
              First app open between 5:00 AM and 11:59 AM local time
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={preferences.todayCasesEnabled}
          aria-label="Today's cases summary"
          onClick={() => void updatePreferences({ todayCasesEnabled: !preferences.todayCasesEnabled })}
          className={`w-11 h-6 shrink-0 rounded-full transition-colors flex items-center px-0.5 ${
            preferences.todayCasesEnabled
              ? "bg-navy-900 dark:bg-navy-600 justify-end"
              : "bg-slate-300 dark:bg-slate-700 justify-start"
          }`}
        >
          <span className="w-5 h-5 bg-white rounded-full shadow-sm transition-transform" />
        </button>
      </div>

      {/* Preference 2: Tomorrow's cases at 7:00 PM */}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-3.5 py-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <CalendarClock className="size-4 mt-0.5 shrink-0 text-navy-700 dark:text-sky-400" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-foreground">Tomorrow&apos;s cases at 7:00 PM</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">
              Triggered at 7:00 PM local time (or when opened after 7:00 PM)
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={preferences.tomorrowCasesEnabled}
          aria-label="Tomorrow's cases at 7:00 PM"
          onClick={() =>
            void updatePreferences({ tomorrowCasesEnabled: !preferences.tomorrowCasesEnabled })
          }
          className={`w-11 h-6 shrink-0 rounded-full transition-colors flex items-center px-0.5 ${
            preferences.tomorrowCasesEnabled
              ? "bg-navy-900 dark:bg-navy-600 justify-end"
              : "bg-slate-300 dark:bg-slate-700 justify-start"
          }`}
        >
          <span className="w-5 h-5 bg-white rounded-full shadow-sm transition-transform" />
        </button>
      </div>

      {/* Explicit Browser Notification Permission Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-border bg-background px-3.5 py-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-foreground">Browser alerts</div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {permission === "granted"
              ? "Enabled · Aggregate case counts only (no client details)"
              : "In-app notifications are always active. Allow browser alerts optionally."}
          </div>
        </div>
        {permission !== "granted" && (
          <button
            type="button"
            onClick={handleEnableBrowser}
            disabled={requesting || permission === "unsupported"}
            className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-navy-900 dark:bg-navy-600 px-3.5 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors disabled:opacity-50"
          >
            <BellRing className="size-3.5" />
            {requesting ? "Requesting…" : "Enable browser notifications"}
          </button>
        )}
      </div>

      {/* Permission Denied Instructions */}
      {permission === "denied" && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-800 dark:text-red-200 space-y-1.5"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="size-4 shrink-0" />
            Browser notification permission is denied
          </div>
          <p className="text-[11px] leading-relaxed">
            In-app notifications still appear in the bell menu. To allow browser alerts: click the
            lock/tune icon next to the address bar → open <strong>Site Settings</strong> → set{" "}
            <strong>Notifications</strong> to <em>Allow</em>.
          </p>
        </div>
      )}

      {/* Honest Free-First Delivery Scope */}
      <div className="rounded-xl border border-border bg-muted/40 p-3 text-[11px] leading-relaxed text-muted-foreground space-y-1">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <Info className="size-3.5 shrink-0 text-navy-700 dark:text-sky-400" />
          Delivery Behavior (Free-First Client Mode)
        </div>
        <p>
          <strong className="text-foreground">In-app &amp; active browser:</strong> Notifications
          generate locally with zero paid infrastructure.{" "}
          <strong className="text-foreground">Closed browser:</strong> Browsers do not run
          background timers when completely closed; missed summaries appear automatically the next
          time you open AdvDiary within the window.
        </p>
      </div>
    </div>
  );
}
