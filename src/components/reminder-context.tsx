"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@/lib/auth";
import { useStore } from "@/lib/store";
import {
  buildReminderNotificationContent,
  evaluateDueReminders,
  loadPersistedReminders,
  loadReminderSettings,
  reconcileReminders,
  savePersistedReminders,
  saveReminderSettings,
  type ReminderSettings,
  type ScheduledReminder,
} from "@/lib/reminders";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showAppNotification,
  type BrowserPermissionState,
} from "@/lib/notifications";

interface ReminderContextValue {
  settings: ReminderSettings;
  permission: BrowserPermissionState;
  reminders: ScheduledReminder[];
  enableReminders: () => Promise<BrowserPermissionState>;
  disableReminders: () => void;
  sendTestNotification: () => Promise<"service-worker" | "window" | "blocked">;
  refreshPermission: () => void;
}

const ReminderContext = createContext<ReminderContextValue | null>(null);
const MAX_TIMEOUT_MS = 2_000_000_000;

export function ReminderProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { cases, hearings, loaded } = useStore();
  const userScope = user ? user.uid : "guest";

  const [settings, setSettings] = useState<ReminderSettings>(() =>
    loadReminderSettings(userScope)
  );
  const [permission, setPermission] = useState<BrowserPermissionState>(() =>
    getBrowserNotificationPermission()
  );
  const [reminders, setReminders] = useState<ScheduledReminder[]>(() =>
    loadPersistedReminders(userScope)
  );
  const activeScopeRef = useRef(userScope);

  const refreshPermission = useCallback(() => {
    setPermission(getBrowserNotificationPermission());
  }, []);

  // Re-load scope-isolated settings & reconcile persisted reminders when user/cases/hearings change.
  useEffect(() => {
    if (!loaded) return;

    const timer = window.setTimeout(() => {
      activeScopeRef.current = userScope;
      const scopedSettings = loadReminderSettings(userScope);
      const currentPerm = getBrowserNotificationPermission();
      setSettings(scopedSettings);
      setPermission(currentPerm);

      const persisted = loadPersistedReminders(userScope);
      const reconciled = reconcileReminders({
        existing: persisted,
        cases,
        hearings,
      });
      savePersistedReminders(userScope, reconciled);
      setReminders(reconciled);
    }, 0);

    return () => window.clearTimeout(timer);
  }, [userScope, cases, hearings, loaded]);

  // Keep permission and multi-tab reminder state synced.
  useEffect(() => {
    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      setPermission(getBrowserNotificationPermission());
      setReminders(loadPersistedReminders(activeScopeRef.current));
      setSettings(loadReminderSettings(activeScopeRef.current));
    };

    const onStorage = (event: StorageEvent) => {
      if (!event.key) return;
      if (event.key.endsWith(`:${activeScopeRef.current}`)) {
        setReminders(loadPersistedReminders(activeScopeRef.current));
        setSettings(loadReminderSettings(activeScopeRef.current));
      }
    };

    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Periodic & next-event timer delivery loop (only fires while enabled + granted).
  useEffect(() => {
    if (!loaded) return;

    let nextTimer: number | undefined;

    const processQueue = async () => {
      const scope = activeScopeRef.current;
      const latestSettings = loadReminderSettings(scope);
      const latestPerm = getBrowserNotificationPermission();
      if (!latestSettings.enabled || latestPerm !== "granted") {
        // Still retire any overdue reminders as 'missed' so turning reminders ON later won't flood old alerts.
        const latest = loadPersistedReminders(scope);
        const { updated, changed } = evaluateDueReminders(latest);
        const withoutFalseSent = updated.map((item) =>
          item.status === "sent" && !latest.some((o) => o.id === item.id && o.status === "sent")
            ? { ...item, status: "missed" as const, sentAtIso: undefined }
            : item
        );
        if (changed) {
          savePersistedReminders(scope, withoutFalseSent);
          setReminders(withoutFalseSent);
        }
        return;
      }

      const latest = loadPersistedReminders(scope);
      const { due, updated, changed } = evaluateDueReminders(latest);
      if (changed) {
        // Persist 'sent' / 'missed' BEFORE dispatching so page refresh or sibling tabs never duplicate.
        savePersistedReminders(scope, updated);
        setReminders(updated);
      }

      if (due.length > 0) {
        for (const item of due) {
          const payload = buildReminderNotificationContent(item);
          const channel = await showAppNotification({
            title: payload.title,
            body: payload.body,
            tag: `advdiary-${scope}-${item.id}-${item.hearingDate}`,
            url: payload.url,
          });
          const statusMsg = `${payload.title} (${item.clientName}) — delivered via ${channel}`;
          const nextSettings: ReminderSettings = {
            ...loadReminderSettings(scope),
            lastReminderStatus: statusMsg,
            lastReminderAtIso: new Date().toISOString(),
          };
          saveReminderSettings(scope, nextSettings);
          setSettings(nextSettings);
        }
      }
    };

    const scheduleNext = () => {
      if (nextTimer) window.clearTimeout(nextTimer);
      const nextPending = reminders.find((r) => r.status === "pending");
      if (!nextPending) return;
      const delay = Math.max(250, nextPending.scheduledAtMs - Date.now());
      if (delay <= MAX_TIMEOUT_MS) {
        nextTimer = window.setTimeout(() => {
          void processQueue();
        }, delay);
      }
    };

    void processQueue();
    scheduleNext();
    const intervalId = window.setInterval(() => {
      void processQueue();
    }, 15_000);

    return () => {
      if (nextTimer) window.clearTimeout(nextTimer);
      window.clearInterval(intervalId);
    };
  }, [loaded, userScope, reminders, settings.enabled, permission]);

  const enableReminders = useCallback(async (): Promise<BrowserPermissionState> => {
    const scope = activeScopeRef.current;
    const perm = await requestBrowserNotificationPermission();
    setPermission(perm);

    if (perm === "granted") {
      const reconciled = reconcileReminders({
        existing: loadPersistedReminders(scope),
        cases,
        hearings,
      });
      savePersistedReminders(scope, reconciled);
      setReminders(reconciled);

      const nextSettings: ReminderSettings = {
        ...loadReminderSettings(scope),
        enabled: true,
        lastReminderStatus: "Hearing reminders enabled",
        lastReminderAtIso: new Date().toISOString(),
      };
      saveReminderSettings(scope, nextSettings);
      setSettings(nextSettings);
    } else {
      const nextSettings: ReminderSettings = {
        ...loadReminderSettings(scope),
        enabled: false,
      };
      saveReminderSettings(scope, nextSettings);
      setSettings(nextSettings);
    }
    return perm;
  }, [cases, hearings]);

  const disableReminders = useCallback(() => {
    const scope = activeScopeRef.current;
    const nextSettings: ReminderSettings = {
      ...loadReminderSettings(scope),
      enabled: false,
      lastReminderStatus: "Hearing reminders paused",
      lastReminderAtIso: new Date().toISOString(),
    };
    saveReminderSettings(scope, nextSettings);
    setSettings(nextSettings);
  }, []);

  const sendTestNotification = useCallback(async (): Promise<"service-worker" | "window" | "blocked"> => {
    const scope = activeScopeRef.current;
    let currentPerm = getBrowserNotificationPermission();
    if (currentPerm === "default") {
      currentPerm = await requestBrowserNotificationPermission();
    }
    setPermission(currentPerm);

    if (currentPerm !== "granted") {
      return "blocked";
    }

    const channel = await showAppNotification({
      title: "Your hearing is tomorrow!",
      body: "ADV-Diary Test Reminder · Sample Case (WP/101/2026) — Hearing reminder alerts are active.",
      tag: `advdiary-test-${Date.now()}`,
      url: "/today",
    });

    if (channel === "blocked") return "blocked";

    const nextSettings: ReminderSettings = {
      ...loadReminderSettings(scope),
      lastReminderStatus: `Test notification delivered via ${
        channel === "service-worker" ? "Service Worker" : "Browser Notification"
      }`,
      lastReminderAtIso: new Date().toISOString(),
    };
    saveReminderSettings(scope, nextSettings);
    setSettings(nextSettings);
    return channel;
  }, []);

  return (
    <ReminderContext.Provider
      value={{
        settings,
        permission,
        reminders,
        enableReminders,
        disableReminders,
        sendTestNotification,
        refreshPermission,
      }}
    >
      {children}
    </ReminderContext.Provider>
  );
}

export function useReminders() {
  const ctx = useContext(ReminderContext);
  if (!ctx) throw new Error("useReminders must be used within ReminderProvider");
  return ctx;
}
