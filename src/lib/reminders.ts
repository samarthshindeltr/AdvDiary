import { format, parseISO } from "date-fns";
import type { Case, Hearing } from "./types";

export type ReminderType = "prev_day" | "same_day";
export type ReminderStatus = "pending" | "sent" | "missed" | "cancelled";

export interface ScheduledReminder {
  id: string;
  hearingId: string;
  caseId: string;
  type: ReminderType;
  hearingDate: string;
  reminderDate: string;
  istHour: number;
  istMinute: number;
  istTimeLabel: string;
  scheduledAtMs: number;
  scheduledAtIso: string;
  clientName: string;
  caseNumber: string;
  court: string;
  status: ReminderStatus;
  sentAtIso?: string;
  updatedAtIso: string;
}

export interface ReminderSettings {
  enabled: boolean;
  lastReminderStatus?: string;
  lastReminderAtIso?: string;
}

export interface EffectiveHearing {
  id: string;
  caseId: string;
  date: string;
  clientName: string;
  caseNumber: string;
  court: string;
}

export const REMINDER_DELIVERY_GRACE_MS = 2 * 60 * 1000;
const IST_OFFSET_MINUTES = 5 * 60 + 30;
const STORAGE_PREFIX = "advdiary-reminders-v2";
const SETTINGS_PREFIX = "advdiary-reminder-settings-v2";

export function makeReminderId(hearingId: string, type: ReminderType): string {
  return `${hearingId}::${type}`;
}

/** Convert YYYY-MM-DD + IST clock time (Asia/Kolkata, permanently UTC+05:30) into UTC epoch ms. */
export function istDateTimeToEpochMs(dateKey: string, istHour: number, istMinute: number): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return Number.NaN;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return Date.UTC(year, month - 1, day, istHour, istMinute, 0, 0) - IST_OFFSET_MINUTES * 60 * 1000;
}

/** Return the previous calendar date string (YYYY-MM-DD) cleanly using pure UTC date arithmetic. */
export function getPreviousDateKey(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const utcMidnight = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) - 1);
  const d = new Date(utcMidnight);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Format IST 24h hour/minute into human-readable 12h string (e.g. "6:45 PM IST", "9:00 AM IST"). */
export function formatIstTimeLabel(istHour: number, istMinute: number): string {
  const period = istHour >= 12 ? "PM" : "AM";
  const hour12 = istHour % 12 === 0 ? 12 : istHour % 12;
  const minStr = String(istMinute).padStart(2, "0");
  return `${hour12}:${minStr} ${period} IST`;
}

/** Format a YYYY-MM-DD date string safely without any time-of-day. */
export function formatHearingDateReadable(dateKey: string): string {
  try {
    return format(parseISO(dateKey), "d MMM yyyy");
  } catch {
    return dateKey;
  }
}

/** Pick a random IST time strictly within 6:30 PM (18:30) to 7:40 PM (19:40) inclusive (0..70 min offset). */
export function generatePrevDayRandomTime(rng: () => number = Math.random): { hour: number; minute: number } {
  const clamped = Math.min(0.999999999, Math.max(0, rng()));
  const totalOffsetMinutes = Math.floor(clamped * 71); // 0..70 inclusive -> 18:30..19:40
  const minutesFromMidnight = 18 * 60 + 30 + totalOffsetMinutes;
  return {
    hour: Math.floor(minutesFromMidnight / 60),
    minute: minutesFromMidnight % 60,
  };
}

/**
 * Extract active, non-completed hearings tied to active non-deleted cases.
 * Each distinct hearing keeps its own independent identity so multiple hearings
 * on the same day or same case generate independent reminder pairs.
 */
export function collectEffectiveActiveHearings(cases: Case[], hearings: Hearing[]): EffectiveHearing[] {
  const activeCases = new Map<string, Case>();
  for (const c of cases) {
    if (!c.deletedAt && c.status !== "Closed") {
      activeCases.set(c.id, c);
    }
  }

  const results: EffectiveHearing[] = [];
  const coveredCaseDates = new Set<string>();

  for (const h of hearings) {
    const c = activeCases.get(h.caseId);
    if (!c || !/^\d{4}-\d{2}-\d{2}$/.test(h.date)) continue;
    // Mark this (caseId, date) covered even if completed so nextHearingDate fallback won't resurrect completed hearings.
    coveredCaseDates.add(`${c.id}::${h.date}`);
    if (h.completed) continue;
    results.push({
      id: h.id,
      caseId: c.id,
      date: h.date,
      clientName: c.clientName,
      caseNumber: c.caseNumber,
      court: c.court,
    });
  }

  // Fallback for legacy cases holding nextHearingDate without an explicit hearing record yet.
  for (const c of activeCases.values()) {
    if (!c.nextHearingDate || !/^\d{4}-\d{2}-\d{2}$/.test(c.nextHearingDate)) continue;
    const key = `${c.id}::${c.nextHearingDate}`;
    if (coveredCaseDates.has(key)) continue;
    results.push({
      id: `case-next-${c.id}`,
      caseId: c.id,
      date: c.nextHearingDate,
      clientName: c.clientName,
      caseNumber: c.caseNumber,
      court: c.court,
    });
  }

  return results;
}

/**
 * Reconcile persisted reminders with the latest active hearings:
 * - Preserves generated random 6:30-7:40 PM time and 'sent' status across refreshes/restarts.
 * - Reschedules both reminders cleanly when hearingDate changes.
 * - Marks reminders whose scheduled time has already passed on creation as 'missed' (never sent late).
 * - Cancels pending reminders when a hearing is completed or deleted.
 */
export function reconcileReminders({
  existing,
  cases,
  hearings,
  nowMs = Date.now(),
  rng = Math.random,
}: {
  existing: ScheduledReminder[];
  cases: Case[];
  hearings: Hearing[];
  nowMs?: number;
  rng?: () => number;
}): ScheduledReminder[] {
  const activeHearings = collectEffectiveActiveHearings(cases, hearings);
  const existingMap = new Map(existing.map((r) => [r.id, r]));
  const activeReminderIds = new Set<string>();
  const next: ScheduledReminder[] = [];
  const nowIso = new Date(nowMs).toISOString();

  for (const h of activeHearings) {
    const prevDate = getPreviousDateKey(h.date);

    const buildOrKeep = (type: ReminderType): ScheduledReminder => {
      const id = makeReminderId(h.id, type);
      activeReminderIds.add(id);
      const prev = existingMap.get(id);
      const targetReminderDate = type === "prev_day" ? prevDate : h.date;

      // Preserve existing reminder for the same hearing & date (never re-randomize or duplicate sent alerts).
      if (prev && prev.hearingDate === h.date && prev.status !== "cancelled") {
        // Keep metadata fresh in case clientName/caseNumber/court was edited, without changing scheduled time/status.
        const updatedStatus: ReminderStatus =
          prev.status === "pending" && nowMs > prev.scheduledAtMs + REMINDER_DELIVERY_GRACE_MS
            ? "missed"
            : prev.status;
        return {
          ...prev,
          clientName: h.clientName,
          caseNumber: h.caseNumber,
          court: h.court,
          status: updatedStatus,
          updatedAtIso: updatedStatus !== prev.status ? nowIso : prev.updatedAtIso,
        };
      }

      const clock =
        type === "prev_day"
          ? generatePrevDayRandomTime(rng)
          : { hour: 9, minute: 0 };

      const scheduledAtMs = istDateTimeToEpochMs(targetReminderDate, clock.hour, clock.minute);
      const alreadyPassed = Number.isNaN(scheduledAtMs) || nowMs > scheduledAtMs + REMINDER_DELIVERY_GRACE_MS;

      return {
        id,
        hearingId: h.id,
        caseId: h.caseId,
        type,
        hearingDate: h.date,
        reminderDate: targetReminderDate,
        istHour: clock.hour,
        istMinute: clock.minute,
        istTimeLabel: formatIstTimeLabel(clock.hour, clock.minute),
        scheduledAtMs,
        scheduledAtIso: Number.isNaN(scheduledAtMs) ? nowIso : new Date(scheduledAtMs).toISOString(),
        clientName: h.clientName,
        caseNumber: h.caseNumber,
        court: h.court,
        status: alreadyPassed ? "missed" : "pending",
        updatedAtIso: nowIso,
      };
    };

    next.push(buildOrKeep("prev_day"), buildOrKeep("same_day"));
  }

  // Keep recently cancelled/sent markers for deleted/completed hearings so stale events never re-trigger,
  // while marking deleted/completed pending reminders cleanly as 'cancelled'.
  for (const prev of existing) {
    if (activeReminderIds.has(prev.id)) continue;
    if (prev.status === "pending") {
      next.push({
        ...prev,
        status: "cancelled",
        updatedAtIso: nowIso,
      });
    } else if (prev.status === "sent") {
      // Keep sent history for up to 30 days to guard against any race/replay without bloating storage.
      const sentMs = prev.sentAtIso ? Date.parse(prev.sentAtIso) : nowMs;
      if (nowMs - sentMs < 30 * 24 * 60 * 60 * 1000) {
        next.push(prev);
      }
    }
  }

  return next.sort((a, b) => a.scheduledAtMs - b.scheduledAtMs || a.id.localeCompare(b.id));
}

/**
 * Evaluate which reminders should fire right now (`pending` and within [scheduledAtMs, scheduledAtMs + grace]),
 * and mark any past-grace pending reminders as `missed` so missed reminders are never fired late.
 */
export function evaluateDueReminders(
  reminders: ScheduledReminder[],
  nowMs = Date.now(),
  graceWindowMs = REMINDER_DELIVERY_GRACE_MS
): {
  due: ScheduledReminder[];
  updated: ScheduledReminder[];
  changed: boolean;
} {
  const due: ScheduledReminder[] = [];
  let changed = false;
  const nowIso = new Date(nowMs).toISOString();

  const updated = reminders.map((r) => {
    if (r.status !== "pending") return r;
    if (nowMs > r.scheduledAtMs + graceWindowMs) {
      changed = true;
      return { ...r, status: "missed" as const, updatedAtIso: nowIso };
    }
    if (nowMs >= r.scheduledAtMs) {
      changed = true;
      const sentItem: ScheduledReminder = {
        ...r,
        status: "sent",
        sentAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      due.push(sentItem);
      return sentItem;
    }
    return r;
  });

  return { due, updated, changed };
}

/** Build the user-facing notification title and body for Reminder 1 or Reminder 2. */
export function buildReminderNotificationContent(
  reminder: Pick<ScheduledReminder, "caseId" | "type" | "clientName" | "caseNumber" | "court" | "hearingDate">
): { title: string; body: string; url: string } {
  const dateLabel = formatHearingDateReadable(reminder.hearingDate);
  const courtPart = reminder.court?.trim() ? ` · ${reminder.court.trim()}` : "";
  const url = `/case/?id=${encodeURIComponent(reminder.caseId)}`;

  if (reminder.type === "prev_day") {
    return {
      title: "Your hearing is tomorrow!",
      body: `${reminder.clientName} · ${reminder.caseNumber}${courtPart} — Hearing on ${dateLabel}. Prepare case file and documents.`,
      url,
    };
  }

  return {
    title: "Your hearing is today!",
    body: `${reminder.clientName} · ${reminder.caseNumber}${courtPart} — Hearing today (${dateLabel}). Please attend the hearing on time.`,
    url,
  };
}

export function getUserReminderStorageKey(userScope: string): string {
  return `${STORAGE_PREFIX}:${userScope || "guest"}`;
}

export function getUserReminderSettingsKey(userScope: string): string {
  return `${SETTINGS_PREFIX}:${userScope || "guest"}`;
}

export function loadPersistedReminders(userScope: string): ScheduledReminder[] {
  try {
    const raw = localStorage.getItem(getUserReminderStorageKey(userScope));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ScheduledReminder[]) : [];
  } catch {
    return [];
  }
}

export function savePersistedReminders(userScope: string, list: ScheduledReminder[]): void {
  try {
    localStorage.setItem(getUserReminderStorageKey(userScope), JSON.stringify(list));
  } catch {
    // Ignore restricted browser storage
  }
}

export function loadReminderSettings(userScope: string): ReminderSettings {
  try {
    const raw = localStorage.getItem(getUserReminderSettingsKey(userScope));
    if (!raw) return { enabled: false };
    const parsed = JSON.parse(raw) as Partial<ReminderSettings>;
    return {
      enabled: Boolean(parsed.enabled),
      lastReminderStatus: typeof parsed.lastReminderStatus === "string" ? parsed.lastReminderStatus : undefined,
      lastReminderAtIso: typeof parsed.lastReminderAtIso === "string" ? parsed.lastReminderAtIso : undefined,
    };
  } catch {
    return { enabled: false };
  }
}

export function saveReminderSettings(userScope: string, settings: ReminderSettings): void {
  try {
    localStorage.setItem(getUserReminderSettingsKey(userScope), JSON.stringify(settings));
  } catch {
    // Ignore restricted browser storage
  }
}
