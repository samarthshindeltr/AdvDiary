"use client";

import { useState } from "react";
import { Bell, BellOff, BellRing, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { useReminders } from "@/components/reminder-context";
import { useAuth } from "@/lib/auth";
import { toast } from "@/components/ui/toast";
import { formatHearingDateReadable } from "@/lib/reminders";

export function NotificationSettingsCard() {
  const {
    settings,
    permission,
    reminders,
    enableReminders,
    disableReminders,
    sendTestNotification,
  } = useReminders();
  const { isGuest } = useAuth();
  const [testing, setTesting] = useState(false);
  const [toggling, setToggling] = useState(false);

  const pendingReminders = reminders.filter((r) => r.status === "pending");
  const sentCount = reminders.filter((r) => r.status === "sent").length;

  const handleToggle = async () => {
    if (toggling) return;
    if (settings.enabled) {
      disableReminders();
      toast.add({ type: "success", title: "Reminders Disabled" });
      return;
    }

    setToggling(true);
    try {
      const nextPerm = await enableReminders();
      if (nextPerm === "granted") {
        toast.add({
          type: "success",
          title: "Hearing Reminders Enabled",
          description: `${pendingReminders.length} upcoming reminder(s) scheduled.`,
        });
      } else if (nextPerm === "denied") {
        toast.add({
          type: "error",
          title: "Notifications Blocked",
          description: "Allow notifications in your browser site settings to receive reminders.",
        });
      } else if (nextPerm === "unsupported") {
        toast.add({
          type: "error",
          title: "Not Supported",
          description: "This browser does not support desktop/web notifications.",
        });
      }
    } finally {
      setToggling(false);
    }
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const result = await sendTestNotification();
      if (result === "blocked") {
        toast.add({
          type: "error",
          title: "Permission Required",
          description:
            permission === "denied"
              ? "Notifications are blocked in your browser settings."
              : "Allow browser notifications to send a test alert.",
        });
      } else {
        toast.add({
          type: "success",
          title: "Test Notification Sent",
          description:
            result === "service-worker"
              ? "Delivered through Serwist service worker."
              : "Delivered via browser notifications.",
        });
      }
    } finally {
      setTesting(false);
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
            {settings.enabled && permission === "granted" ? (
              <BellRing className="size-4" />
            ) : settings.enabled ? (
              <Bell className="size-4" />
            ) : (
              <BellOff className="size-4" />
            )}
          </span>
          <div>
            <h2 className="text-sm font-bold text-card-foreground">Notification Settings</h2>
            <p className="text-xs text-muted-foreground">
              Two automated reminders per scheduled hearing (IST)
            </p>
          </div>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold shrink-0 ${permissionBadge.cls}`}>
          {permissionBadge.label}
        </span>
      </div>

      {/* Hearing Reminder Schedule Info */}
      <div className="rounded-xl border border-border bg-background p-3.5 space-y-1.5">
        <div className="text-xs font-bold text-foreground">Hearing Reminder Schedule</div>
        <ul className="text-xs text-muted-foreground space-y-1">
          <li>
            • <strong className="text-foreground">Previous day:</strong> Random time between{" "}
            <strong className="text-foreground">6:30 PM and 7:40 PM</strong> IST
          </li>
          <li>
            • <strong className="text-foreground">Hearing day:</strong> Exactly{" "}
            <strong className="text-foreground">9:00 AM</strong> IST
          </li>
        </ul>
      </div>

      {/* Enable/Disable Switch */}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-3.5 py-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-foreground">Enable Hearing Reminders</div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {settings.enabled && permission === "granted"
              ? `Active · ${pendingReminders.length} pending, ${sentCount} sent`
              : "Off · Turn on to schedule reminders and grant browser permission"}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled && permission === "granted"}
          aria-label="Enable Hearing Reminders"
          disabled={toggling || permission === "unsupported"}
          onClick={handleToggle}
          className={`w-11 h-6 shrink-0 rounded-full transition-colors flex items-center px-0.5 disabled:opacity-50 ${
            settings.enabled && permission === "granted"
              ? "bg-navy-900 dark:bg-navy-600 justify-end"
              : "bg-slate-300 dark:bg-slate-700 justify-start"
          }`}
        >
          <span className="w-5 h-5 bg-white rounded-full shadow-sm transition-transform" />
        </button>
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
            To enable reminders: click the lock/tune icon next to the website address bar → open{" "}
            <strong>Site Settings</strong> → change <strong>Notifications</strong> from{" "}
            <em>Block</em> to <em>Allow</em>, then reload or toggle reminders on again.
          </p>
        </div>
      )}

      {/* Test Notification + Last Reminder Status */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={handleTest}
          disabled={testing || permission === "unsupported"}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 text-xs font-semibold text-foreground hover:bg-muted transition-colors disabled:opacity-50"
        >
          <CheckCircle2 className="size-3.5 text-navy-700 dark:text-sky-400" />
          {testing ? "Sending…" : "Test Notification"}
        </button>

        {settings.lastReminderStatus && (
          <div className="text-[11px] text-muted-foreground sm:text-right break-words">
            <span className="font-semibold text-foreground">Last status:</span>{" "}
            {settings.lastReminderStatus}
          </div>
        )}
      </div>

      {/* Next Scheduled Reminders Preview */}
      {pendingReminders.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Scheduled Reminders ({pendingReminders.length})
          </div>
          <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
            {pendingReminders.slice(0, 6).map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-[11px]"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-foreground truncate">
                    {r.clientName} · {r.caseNumber}
                  </div>
                  <div className="text-muted-foreground truncate">
                    {r.type === "prev_day" ? "Day before" : "Hearing day"} ({formatHearingDateReadable(r.reminderDate)}) · {r.istTimeLabel}
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  Pending
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Honest Delivery Scope & Guest Mode Note */}
      <div className="rounded-xl border border-border bg-muted/40 p-3 text-[11px] leading-relaxed text-muted-foreground space-y-1">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <Info className="size-3.5 shrink-0 text-navy-700 dark:text-sky-400" />
          Delivery Behavior (100% Free Client Mode)
        </div>
        <p>
          <strong className="text-foreground">Open / background tab:</strong> Reminders fire automatically via the browser &amp; Serwist service worker.{" "}
          <strong className="text-foreground">Completely closed browser/app:</strong> Browsers terminate background timers when closed; unattended closed-app push notifications require server-side Firebase Cloud Functions on a paid Blaze plan.
        </p>
        {isGuest && (
          <p className="text-amber-700 dark:text-amber-300">
            Local Guest Mode: reminder schedules stay isolated on this device only.
          </p>
        )}
      </div>
    </div>
  );
}
