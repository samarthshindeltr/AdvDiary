import { countScheduledCasesForDateKey } from "./docket";
import type { Case, Hearing } from "./types";
import type { SyncStatusKind } from "./sync";

export type SmartNotificationType = "today_cases" | "tomorrow_cases";

export interface SmartNotificationItem {
  id: string;
  scopeKey: string;
  workspaceId: string;
  userId: string;
  type: SmartNotificationType;
  localDate: string;
  targetDate: string;
  title: string;
  heading: string;
  message: string;
  count: number;
  destination: "/today" | "/tomorrow";
  createdAtIso: string;
  readAtIso: string | null;
  dismissedAtIso: string | null;
}

export interface SmartNotificationPreferences {
  todayCasesEnabled: boolean;
  tomorrowCasesEnabled: boolean;
  updatedAtIso?: string;
}

export interface LocalDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  localDate: string;
  timeZone: string;
}

export interface ScheduleReadinessInput {
  loaded: boolean;
  userId: string;
  workspaceId: string;
  isOnline: boolean;
  syncStatus: SyncStatusKind;
  casesServerConfirmed: boolean;
  hearingsServerConfirmed: boolean;
  casesCount: number;
  hearingsCount: number;
}

export const DEFAULT_TIME_ZONE = "Asia/Kolkata";
export const MAX_STORED_NOTIFICATIONS = 50;
export const SMART_NOTIFICATION_CHANNEL = "advdiary-smart-notifications-v1";

export const DEFAULT_SMART_NOTIFICATION_PREFERENCES: SmartNotificationPreferences = {
  todayCasesEnabled: true,
  tomorrowCasesEnabled: true,
};

const DB_NAME = "advdiary-smart-notifications-db";
const DB_VERSION = 1;
const NOTIFICATIONS_STORE = "notifications";
const PREFERENCES_STORE = "preferences";
const FALLBACK_NOTIFICATIONS_PREFIX = "advdiary-smart-notifications-v1";
const FALLBACK_PREFS_PREFIX = "advdiary-smart-notification-prefs-v1";

export function buildSmartNotificationScopeKey(workspaceId: string, userId: string): string {
  if (!workspaceId || !userId) return "";
  return `${workspaceId}:${userId}`;
}

export function buildSmartNotificationId(
  workspaceId: string,
  userId: string,
  type: SmartNotificationType,
  localDate: string
): string {
  return `${workspaceId}:${userId}:${type}:${localDate}`;
}

export function resolveLocalTimeZone(preferredTimeZone?: string): string {
  const candidates = [
    preferredTimeZone,
    typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined,
    DEFAULT_TIME_ZONE,
  ];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "string") continue;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date(0));
      return candidate;
    } catch {
      // Try next fallback
    }
  }
  return DEFAULT_TIME_ZONE;
}

export function getLocalDateTimeParts(
  date: Date = new Date(),
  preferredTimeZone?: string
): LocalDateTimeParts {
  const timeZone = resolveLocalTimeZone(preferredTimeZone);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const lookup = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type)?.value;
    return found ? Number.parseInt(found, 10) : 0;
  };

  const year = lookup("year");
  const month = lookup("month");
  const day = lookup("day");
  const rawHour = lookup("hour");
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = lookup("minute");
  const second = lookup("second");

  const localDate = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  return { year, month, day, hour, minute, second, localDate, timeZone };
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const utc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]) + days
  );
  const d = new Date(utc);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Compute milliseconds from `now` until the next occurrence of `targetHour:targetMinute:00`
 * in the resolved local timezone.
 */
export function msUntilLocalTime(
  now: Date,
  targetHour: number,
  targetMinute: number,
  preferredTimeZone?: string
): number {
  const parts = getLocalDateTimeParts(now, preferredTimeZone);
  const currentSec = parts.hour * 3600 + parts.minute * 60 + parts.second;
  const targetSec = targetHour * 3600 + targetMinute * 60;
  let diffSec = targetSec - currentSec;
  if (diffSec <= 0) {
    diffSec += 24 * 3600;
  }
  const msRemainder = now.getMilliseconds();
  return Math.max(250, diffSec * 1000 - msRemainder);
}

export interface FormattedSmartNotification {
  title: string;
  heading: string;
  message: string;
  destination: "/today" | "/tomorrow";
  browserBody: string;
}

export function formatSmartNotificationContent(
  type: SmartNotificationType,
  rawCount: number,
  unverified = false
): FormattedSmartNotification {
  if (unverified) {
    const today = type === "today_cases";
    const heading = today ? "Check today’s hearings" : "Check tomorrow’s hearings";
    const message = "Schedule unconfirmed. Verify against your saved list.";
    return {
      title: "Court reminder", heading, message,
      destination: today ? "/today" : "/tomorrow",
      browserBody: heading + ". " + message,
    };
  }
  const count = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0;

  if (type === "today_cases") {
    const heading =
      count === 0 ? "No cases today" : count === 1 ? "1 case today" : `${count} cases today`;
    const message = "Your court schedule is ready.";
    return {
      title: "Good morning!",
      heading,
      message,
      destination: "/today",
      browserBody: `${heading}. ${message}`,
    };
  }

  const heading =
    count === 0
      ? "No cases tomorrow"
      : count === 1
        ? "1 case tomorrow"
        : `${count} cases tomorrow`;
  const message = "Review your upcoming hearings.";
  return {
    title: "Tomorrow's cases",
    heading,
    message,
    destination: "/tomorrow",
    browserBody: `${heading}. ${message}`,
  };
}

export function isSmartScheduleDataReady(input: ScheduleReadinessInput): boolean {
  if (!input.loaded || !input.userId || !input.workspaceId) return false;
  if (input.syncStatus === "failed" && !input.casesServerConfirmed) return false;

  if (input.isOnline) {
    return input.casesServerConfirmed && input.hearingsServerConfirmed;
  }

  // Offline: allow notifications when real cached or previously confirmed data is present,
  // but never emit a false zero count when no schedule data has been loaded/confirmed yet.
  return input.casesServerConfirmed || input.casesCount > 0 || input.hearingsCount > 0;
}

export interface EvaluateSmartNotificationsInput {
  workspaceId: string;
  userId: string;
  cases: Case[];
  hearings: Hearing[];
  preferences: SmartNotificationPreferences;
  existingNotifications: SmartNotificationItem[];
  now?: Date;
  timeZone?: string;
  scheduleReady: boolean;
  unverified?: boolean;
}

export function evaluateDueSmartNotifications(
  input: EvaluateSmartNotificationsInput
): SmartNotificationItem[] {
  const {
    workspaceId,
    userId,
    cases,
    hearings,
    preferences,
    existingNotifications,
    now = new Date(),
    timeZone,
    scheduleReady,
  } = input;

  if (!scheduleReady || !workspaceId || !userId) return [];

  const scopeKey = buildSmartNotificationScopeKey(workspaceId, userId);
  const existingIds = new Set(existingNotifications.map((item) => item.id));
  const parts = getLocalDateTimeParts(now, timeZone);
  const nowIso = now.toISOString();
  const candidates: SmartNotificationItem[] = [];

  // 1. Today's cases: morning window 05:00 - 11:59 local time
  if (preferences.todayCasesEnabled && parts.hour >= 5 && parts.hour < 12) {
    const id = buildSmartNotificationId(workspaceId, userId, "today_cases", parts.localDate);
    if (!existingIds.has(id)) {
      const count = countScheduledCasesForDateKey(cases, hearings, parts.localDate);
      const formatted = formatSmartNotificationContent("today_cases", count, input.unverified);
      candidates.push({
        id,
        scopeKey,
        workspaceId,
        userId,
        type: "today_cases",
        localDate: parts.localDate,
        targetDate: parts.localDate,
        title: formatted.title,
        heading: formatted.heading,
        message: formatted.message,
        count,
        destination: formatted.destination,
        createdAtIso: nowIso,
        readAtIso: null,
        dismissedAtIso: null,
      });
    }
  }

  // 2. Tomorrow's cases: 19:00 (7:00 PM) through 23:59 local time
  if (preferences.tomorrowCasesEnabled && parts.hour >= 19) {
    const id = buildSmartNotificationId(workspaceId, userId, "tomorrow_cases", parts.localDate);
    if (!existingIds.has(id)) {
      const tomorrowDate = addDaysToDateKey(parts.localDate, 1);
      const count = countScheduledCasesForDateKey(cases, hearings, tomorrowDate);
      const formatted = formatSmartNotificationContent("tomorrow_cases", count, input.unverified);
      candidates.push({
        id,
        scopeKey,
        workspaceId,
        userId,
        type: "tomorrow_cases",
        localDate: parts.localDate,
        targetDate: tomorrowDate,
        title: formatted.title,
        heading: formatted.heading,
        message: formatted.message,
        count,
        destination: formatted.destination,
        createdAtIso: nowIso,
        readAtIso: null,
        dismissedAtIso: null,
      });
    }
  }

  return candidates;
}

// ── Persistence (IndexedDB + localStorage fallback) ───────────────────────────

function resolveIdb(customIdb?: IDBFactory | null): IDBFactory | null {
  if (customIdb !== undefined) return customIdb;
  return typeof indexedDB !== "undefined" ? indexedDB : null;
}

function sortNotificationsNewestFirst(items: SmartNotificationItem[]): SmartNotificationItem[] {
  return [...items].sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
}

function openNotificationsDb(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(NOTIFICATIONS_STORE)) {
        const store = db.createObjectStore(NOTIFICATIONS_STORE, { keyPath: "id" });
        store.createIndex("scopeKey", "scopeKey", { unique: false });
      }
      if (!db.objectStoreNames.contains(PREFERENCES_STORE)) {
        db.createObjectStore(PREFERENCES_STORE, { keyPath: "scopeKey" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open smart notifications DB."));
    req.onblocked = () => reject(new Error("Smart notifications DB is blocked."));
  });
}

function readFallbackNotifications(scopeKey: string): SmartNotificationItem[] {
  if (!scopeKey || typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${FALLBACK_NOTIFICATIONS_PREFIX}:${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? sortNotificationsNewestFirst(parsed) : [];
  } catch {
    return [];
  }
}

function writeFallbackNotifications(scopeKey: string, items: SmartNotificationItem[]): void {
  if (!scopeKey || typeof localStorage === "undefined") return;
  try {
    const trimmed = sortNotificationsNewestFirst(items).slice(0, MAX_STORED_NOTIFICATIONS);
    localStorage.setItem(`${FALLBACK_NOTIFICATIONS_PREFIX}:${scopeKey}`, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadSmartNotifications(
  scopeKey: string,
  customIdb?: IDBFactory | null
): Promise<SmartNotificationItem[]> {
  if (!scopeKey) return [];
  const idb = resolveIdb(customIdb);
  if (!idb) return readFallbackNotifications(scopeKey);

  try {
    const db = await openNotificationsDb(idb);
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(NOTIFICATIONS_STORE, "readonly");
      const index = tx.objectStore(NOTIFICATIONS_STORE).index("scopeKey");
      const req = index.getAll(scopeKey) as IDBRequest<SmartNotificationItem[]>;
      let result: SmartNotificationItem[] = [];
      req.onsuccess = () => {
        result = Array.isArray(req.result) ? sortNotificationsNewestFirst(req.result) : [];
      };
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Failed to read notifications."));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error("Read notifications aborted."));
      };
    });
  } catch {
    return readFallbackNotifications(scopeKey);
  }
}

/**
 * Atomically insert only non-duplicate notifications inside a single IndexedDB readwrite
 * transaction so concurrent tabs/reloads never emit duplicates, and enforce the 50-item cap.
 */
export async function createSmartNotificationsAtomically(
  scopeKey: string,
  candidates: SmartNotificationItem[],
  customIdb?: IDBFactory | null
): Promise<{ created: SmartNotificationItem[]; all: SmartNotificationItem[] }> {
  if (!scopeKey) return { created: [], all: [] };
  const scopedCandidates = candidates.filter((c) => c.scopeKey === scopeKey);
  const idb = resolveIdb(customIdb);

  if (!idb) {
    const existing = readFallbackNotifications(scopeKey);
    const existingIds = new Set(existing.map((i) => i.id));
    const created = scopedCandidates.filter((c) => !existingIds.has(c.id));
    if (created.length === 0) return { created: [], all: existing };
    const next = sortNotificationsNewestFirst([...created, ...existing]).slice(
      0,
      MAX_STORED_NOTIFICATIONS
    );
    writeFallbackNotifications(scopeKey, next);
    return { created, all: next };
  }

  try {
    const db = await openNotificationsDb(idb);
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(NOTIFICATIONS_STORE, "readwrite");
      const store = tx.objectStore(NOTIFICATIONS_STORE);
      const index = store.index("scopeKey");
      const getAllReq = index.getAll(scopeKey) as IDBRequest<SmartNotificationItem[]>;
      let created: SmartNotificationItem[] = [];
      let finalAll: SmartNotificationItem[] = [];

      getAllReq.onsuccess = () => {
        const existing = Array.isArray(getAllReq.result) ? getAllReq.result : [];
        const existingIds = new Set(existing.map((i) => i.id));
        created = scopedCandidates.filter((c) => !existingIds.has(c.id));

        for (const item of created) {
          store.put(item);
        }

        const combined = sortNotificationsNewestFirst([...created, ...existing]);
        finalAll = combined.slice(0, MAX_STORED_NOTIFICATIONS);

        if (combined.length > MAX_STORED_NOTIFICATIONS) {
          for (const stale of combined.slice(MAX_STORED_NOTIFICATIONS)) {
            store.delete(stale.id);
          }
        }
      };

      tx.oncomplete = () => {
        db.close();
        resolve({ created, all: finalAll });
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Failed to write notifications."));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error("Write notifications aborted."));
      };
    });
  } catch {
    const existing = readFallbackNotifications(scopeKey);
    const existingIds = new Set(existing.map((i) => i.id));
    const created = scopedCandidates.filter((c) => !existingIds.has(c.id));
    if (created.length === 0) return { created: [], all: existing };
    const next = sortNotificationsNewestFirst([...created, ...existing]).slice(
      0,
      MAX_STORED_NOTIFICATIONS
    );
    writeFallbackNotifications(scopeKey, next);
    return { created, all: next };
  }
}

export async function markSmartNotificationRead(
  scopeKey: string,
  id: string,
  nowIso: string = new Date().toISOString(),
  customIdb?: IDBFactory | null
): Promise<SmartNotificationItem[]> {
  if (!scopeKey || !id) return [];
  const idb = resolveIdb(customIdb);

  if (!idb) {
    const existing = readFallbackNotifications(scopeKey);
    const updated = existing.map((item) =>
      item.id === id && !item.readAtIso ? { ...item, readAtIso: nowIso } : item
    );
    writeFallbackNotifications(scopeKey, updated);
    return updated;
  }

  try {
    const db = await openNotificationsDb(idb);
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(NOTIFICATIONS_STORE, "readwrite");
      const store = tx.objectStore(NOTIFICATIONS_STORE);
      const index = store.index("scopeKey");
      const req = index.getAll(scopeKey) as IDBRequest<SmartNotificationItem[]>;
      let updated: SmartNotificationItem[] = [];

      req.onsuccess = () => {
        const existing = Array.isArray(req.result) ? req.result : [];
        updated = sortNotificationsNewestFirst(
          existing.map((item) => {
            if (item.id === id && !item.readAtIso) {
              const next = { ...item, readAtIso: nowIso };
              store.put(next);
              return next;
            }
            return item;
          })
        );
      };

      tx.oncomplete = () => {
        db.close();
        resolve(updated);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Failed to mark notification read."));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error("Mark read aborted."));
      };
    });
  } catch {
    return loadSmartNotifications(scopeKey, null);
  }
}

export async function markAllSmartNotificationsRead(
  scopeKey: string,
  nowIso: string = new Date().toISOString(),
  customIdb?: IDBFactory | null
): Promise<SmartNotificationItem[]> {
  if (!scopeKey) return [];
  const idb = resolveIdb(customIdb);

  if (!idb) {
    const existing = readFallbackNotifications(scopeKey);
    const updated = existing.map((item) =>
      !item.readAtIso ? { ...item, readAtIso: nowIso } : item
    );
    writeFallbackNotifications(scopeKey, updated);
    return updated;
  }

  try {
    const db = await openNotificationsDb(idb);
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(NOTIFICATIONS_STORE, "readwrite");
      const store = tx.objectStore(NOTIFICATIONS_STORE);
      const index = store.index("scopeKey");
      const req = index.getAll(scopeKey) as IDBRequest<SmartNotificationItem[]>;
      let updated: SmartNotificationItem[] = [];

      req.onsuccess = () => {
        const existing = Array.isArray(req.result) ? req.result : [];
        updated = sortNotificationsNewestFirst(
          existing.map((item) => {
            if (!item.readAtIso) {
              const next = { ...item, readAtIso: nowIso };
              store.put(next);
              return next;
            }
            return item;
          })
        );
      };

      tx.oncomplete = () => {
        db.close();
        resolve(updated);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Failed to mark all notifications read."));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error("Mark all read aborted."));
      };
    });
  } catch {
    return loadSmartNotifications(scopeKey, null);
  }
}

export async function dismissSmartNotification(
  scopeKey: string,
  id: string,
  nowIso: string = new Date().toISOString(),
  customIdb?: IDBFactory | null
): Promise<SmartNotificationItem[]> {
  if (!scopeKey || !id) return [];
  const idb = resolveIdb(customIdb);

  if (!idb) {
    const existing = readFallbackNotifications(scopeKey);
    const updated = existing.map((item) =>
      item.id === id
        ? { ...item, dismissedAtIso: nowIso, readAtIso: item.readAtIso ?? nowIso }
        : item
    );
    writeFallbackNotifications(scopeKey, updated);
    return updated;
  }

  try {
    const db = await openNotificationsDb(idb);
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(NOTIFICATIONS_STORE, "readwrite");
      const store = tx.objectStore(NOTIFICATIONS_STORE);
      const index = store.index("scopeKey");
      const req = index.getAll(scopeKey) as IDBRequest<SmartNotificationItem[]>;
      let updated: SmartNotificationItem[] = [];

      req.onsuccess = () => {
        const existing = Array.isArray(req.result) ? req.result : [];
        updated = sortNotificationsNewestFirst(
          existing.map((item) => {
            if (item.id === id) {
              const next = {
                ...item,
                dismissedAtIso: nowIso,
                readAtIso: item.readAtIso ?? nowIso,
              };
              store.put(next);
              return next;
            }
            return item;
          })
        );
      };

      tx.oncomplete = () => {
        db.close();
        resolve(updated);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Failed to dismiss notification."));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error("Dismiss notification aborted."));
      };
    });
  } catch {
    return loadSmartNotifications(scopeKey, null);
  }
}

function readFallbackPreferences(scopeKey: string): SmartNotificationPreferences {
  if (!scopeKey || typeof localStorage === "undefined") {
    return { ...DEFAULT_SMART_NOTIFICATION_PREFERENCES };
  }
  try {
    const raw = localStorage.getItem(`${FALLBACK_PREFS_PREFIX}:${scopeKey}`);
    if (!raw) return { ...DEFAULT_SMART_NOTIFICATION_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<SmartNotificationPreferences>;
    return {
      todayCasesEnabled:
        typeof parsed.todayCasesEnabled === "boolean" ? parsed.todayCasesEnabled : true,
      tomorrowCasesEnabled:
        typeof parsed.tomorrowCasesEnabled === "boolean" ? parsed.tomorrowCasesEnabled : true,
      updatedAtIso: typeof parsed.updatedAtIso === "string" ? parsed.updatedAtIso : undefined,
    };
  } catch {
    return { ...DEFAULT_SMART_NOTIFICATION_PREFERENCES };
  }
}

function writeFallbackPreferences(scopeKey: string, prefs: SmartNotificationPreferences): void {
  if (!scopeKey || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(`${FALLBACK_PREFS_PREFIX}:${scopeKey}`, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadSmartNotificationPreferences(
  scopeKey: string,
  customIdb?: IDBFactory | null
): Promise<SmartNotificationPreferences> {
  if (!scopeKey) return { ...DEFAULT_SMART_NOTIFICATION_PREFERENCES };
  const idb = resolveIdb(customIdb);
  if (!idb) return readFallbackPreferences(scopeKey);

  try {
    const db = await openNotificationsDb(idb);
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PREFERENCES_STORE, "readonly");
      const req = tx.objectStore(PREFERENCES_STORE).get(scopeKey) as IDBRequest<
        (SmartNotificationPreferences & { scopeKey: string }) | undefined
      >;
      let prefs: SmartNotificationPreferences = { ...DEFAULT_SMART_NOTIFICATION_PREFERENCES };
      req.onsuccess = () => {
        const rec = req.result;
        if (rec) {
          prefs = {
            todayCasesEnabled:
              typeof rec.todayCasesEnabled === "boolean" ? rec.todayCasesEnabled : true,
            tomorrowCasesEnabled:
              typeof rec.tomorrowCasesEnabled === "boolean" ? rec.tomorrowCasesEnabled : true,
            updatedAtIso: typeof rec.updatedAtIso === "string" ? rec.updatedAtIso : undefined,
          };
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(prefs);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Failed to read preferences."));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error("Read preferences aborted."));
      };
    });
  } catch {
    return readFallbackPreferences(scopeKey);
  }
}

export async function saveSmartNotificationPreferences(
  scopeKey: string,
  prefs: SmartNotificationPreferences,
  customIdb?: IDBFactory | null
): Promise<SmartNotificationPreferences> {
  const normalized: SmartNotificationPreferences = {
    todayCasesEnabled: prefs.todayCasesEnabled,
    tomorrowCasesEnabled: prefs.tomorrowCasesEnabled,
    updatedAtIso: prefs.updatedAtIso ?? new Date().toISOString(),
  };
  if (!scopeKey) return normalized;

  const idb = resolveIdb(customIdb);
  if (!idb) {
    writeFallbackPreferences(scopeKey, normalized);
    return normalized;
  }

  try {
    const db = await openNotificationsDb(idb);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PREFERENCES_STORE, "readwrite");
      tx.objectStore(PREFERENCES_STORE).put({ scopeKey, ...normalized });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Failed to save preferences."));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error("Save preferences aborted."));
      };
    });
    return normalized;
  } catch {
    writeFallbackPreferences(scopeKey, normalized);
    return normalized;
  }
}
