"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@/lib/auth";
import { useStore } from "@/lib/store";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showAppNotification,
  type BrowserPermissionState,
} from "@/lib/notifications";
import {
  buildSmartNotificationScopeKey,
  createSmartNotificationsAtomically,
  DEFAULT_SMART_NOTIFICATION_PREFERENCES,
  dismissSmartNotification,
  evaluateDueSmartNotifications,
  formatSmartNotificationContent,
  isSmartScheduleDataReady,
  loadSmartNotificationPreferences,
  loadSmartNotifications,
  markAllSmartNotificationsRead,
  markSmartNotificationRead,
  msUntilLocalTime,
  saveSmartNotificationPreferences,
  SMART_NOTIFICATION_CHANNEL,
  type SmartNotificationItem,
  type SmartNotificationPreferences,
} from "@/lib/smart-notifications";

interface SmartNotificationContextValue {
  notifications: SmartNotificationItem[];
  unreadCount: number;
  preferences: SmartNotificationPreferences;
  permission: BrowserPermissionState;
  scheduleReady: boolean;
  enableBrowserNotifications: () => Promise<BrowserPermissionState>;
  updatePreferences: (patch: Partial<SmartNotificationPreferences>) => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  dismissNotification: (id: string) => Promise<void>;
  refreshPermission: () => void;
}

const SmartNotificationContext = createContext<SmartNotificationContextValue | null>(null);

export function SmartNotificationProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const {
    cases,
    hearings,
    diaryVerified,
    loaded,
    casesServerConfirmed,
    hearingsServerConfirmed,
    workspaceId,
    isOnline,
    syncStatus,
  } = useStore();

  const userId = user?.uid ?? "";
  const scopeKey = useMemo(
    () => buildSmartNotificationScopeKey(workspaceId, userId),
    [workspaceId, userId]
  );

  const [hydratedState, setHydratedState] = useState<{
    scopeKey: string;
    notifications: SmartNotificationItem[];
    preferences: SmartNotificationPreferences;
  }>({
    scopeKey: "",
    notifications: [],
    preferences: { ...DEFAULT_SMART_NOTIFICATION_PREFERENCES },
  });
  const [permission, setPermission] = useState<BrowserPermissionState>(() =>
    getBrowserNotificationPermission()
  );

  const scopeHydrated = Boolean(scopeKey) && hydratedState.scopeKey === scopeKey;
  const notifications = useMemo(
    () => (scopeHydrated ? hydratedState.notifications : []),
    [scopeHydrated, hydratedState.notifications]
  );
  const preferences = useMemo(
    () =>
      scopeHydrated
        ? hydratedState.preferences
        : { ...DEFAULT_SMART_NOTIFICATION_PREFERENCES },
    [scopeHydrated, hydratedState.preferences]
  );

  const activeScopeRef = useRef(scopeKey);
  const evaluatingRef = useRef(false);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const scheduleReady = useMemo(
    () =>
      isSmartScheduleDataReady({
        loaded,
        userId,
        workspaceId,
        isOnline,
        syncStatus,
        casesServerConfirmed,
        hearingsServerConfirmed,
        casesCount: cases.length,
        hearingsCount: hearings.length,
      }),
    [
      loaded,
      userId,
      workspaceId,
      isOnline,
      syncStatus,
      casesServerConfirmed,
      hearingsServerConfirmed,
      cases.length,
      hearings.length,
    ]
  );

  const broadcastSync = useCallback((targetScope: string) => {
    if (!targetScope) return;
    try {
      channelRef.current?.postMessage({ scopeKey: targetScope });
    } catch {
      // Ignore BroadcastChannel errors
    }
  }, []);

  const refreshPermission = useCallback(() => {
    setPermission(getBrowserNotificationPermission());
  }, []);

  // Load scope-specific state; scope-keyed derivation clears user state immediately on sign-out/switch.
  useEffect(() => {
    activeScopeRef.current = scopeKey;
    if (!scopeKey) return;

    let cancelled = false;
    void (async () => {
      const [loadedItems, loadedPrefs] = await Promise.all([
        loadSmartNotifications(scopeKey),
        loadSmartNotificationPreferences(scopeKey),
      ]);
      if (cancelled || activeScopeRef.current !== scopeKey) return;
      setHydratedState({
        scopeKey,
        notifications: loadedItems,
        preferences: loadedPrefs,
      });
      setPermission(getBrowserNotificationPermission());
    })();

    return () => {
      cancelled = true;
    };
  }, [scopeKey]);

  // Keep cross-tab notifications & preferences synchronized via BroadcastChannel.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(SMART_NOTIFICATION_CHANNEL);
    channelRef.current = channel;
    channel.onmessage = (event) => {
      const msgScope =
        event?.data && typeof event.data.scopeKey === "string" ? event.data.scopeKey : "";
      if (!msgScope || msgScope !== activeScopeRef.current) return;
      void Promise.all([
        loadSmartNotifications(msgScope),
        loadSmartNotificationPreferences(msgScope),
      ]).then(([items, prefs]) => {
        if (activeScopeRef.current !== msgScope) return;
        setHydratedState({
          scopeKey: msgScope,
          notifications: items,
          preferences: prefs,
        });
      });
    };

    return () => {
      channelRef.current = null;
      channel.close();
    };
  }, []);

  // Evaluate due Smart Court Notifications when data is ready, on 7 PM / 5 AM boundaries, and on focus/visibility.
  const evaluateNow = useCallback(async () => {
    const currentScope = activeScopeRef.current;
    if (!currentScope || !scopeHydrated || !scheduleReady || evaluatingRef.current) return;
    evaluatingRef.current = true;

    try {
      const [existing, latestPrefs] = await Promise.all([
        loadSmartNotifications(currentScope),
        loadSmartNotificationPreferences(currentScope),
      ]);
      if (activeScopeRef.current !== currentScope) return;

      const candidates = evaluateDueSmartNotifications({
        workspaceId,
        userId,
        cases,
        hearings,
        preferences: latestPrefs,
        existingNotifications: existing,
        now: new Date(),
        scheduleReady,
        unverified: !diaryVerified,
      });

      if (candidates.length === 0) {
        setHydratedState((prev) =>
          prev.scopeKey === currentScope ? { ...prev, notifications: existing } : prev
        );
        return;
      }

      const { created, all } = await createSmartNotificationsAtomically(
        currentScope,
        candidates
      );
      if (activeScopeRef.current !== currentScope) return;

      setHydratedState((prev) =>
        prev.scopeKey === currentScope ? { ...prev, notifications: all } : prev
      );
      if (created.length > 0) {
        broadcastSync(currentScope);
        if (getBrowserNotificationPermission() === "granted") {
          for (const item of created) {
            const formatted = formatSmartNotificationContent(item.type, item.count, !diaryVerified);
            await showAppNotification({
              title: formatted.title,
              body: formatted.browserBody,
              tag: item.id,
              url: formatted.destination,
            });
          }
        }
      }
    } finally {
      evaluatingRef.current = false;
    }
  }, [
    scopeHydrated,
    diaryVerified,
    scheduleReady,
    workspaceId,
    userId,
    cases,
    hearings,
    broadcastSync,
  ]);

  useEffect(() => {
    if (!scopeKey || !scopeHydrated || !scheduleReady) return;

    void evaluateNow();

    const now = new Date();
    const eveningDelay = msUntilLocalTime(now, 19, 0);
    const morningDelay = msUntilLocalTime(now, 5, 0);

    const eveningTimer = window.setTimeout(() => {
      void evaluateNow();
    }, eveningDelay);
    const morningTimer = window.setTimeout(() => {
      void evaluateNow();
    }, morningDelay);
    const intervalId = window.setInterval(() => {
      void evaluateNow();
    }, 60_000);

    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      setPermission(getBrowserNotificationPermission());
      void evaluateNow();
    };

    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);

    return () => {
      window.clearTimeout(eveningTimer);
      window.clearTimeout(morningTimer);
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [scopeKey, scopeHydrated, scheduleReady, evaluateNow]);

  const enableBrowserNotifications = useCallback(async (): Promise<BrowserPermissionState> => {
    const nextPerm = await requestBrowserNotificationPermission();
    setPermission(nextPerm);
    return nextPerm;
  }, []);

  const updatePreferences = useCallback(
    async (patch: Partial<SmartNotificationPreferences>) => {
      const currentScope = activeScopeRef.current;
      if (!currentScope) return;
      const next: SmartNotificationPreferences = {
        ...preferences,
        ...patch,
        updatedAtIso: new Date().toISOString(),
      };
      setHydratedState((prev) =>
        prev.scopeKey === currentScope ? { ...prev, preferences: next } : prev
      );
      await saveSmartNotificationPreferences(currentScope, next);
      broadcastSync(currentScope);
      await evaluateNow();
    },
    [preferences, broadcastSync, evaluateNow]
  );

  const markAsRead = useCallback(
    async (id: string) => {
      const currentScope = activeScopeRef.current;
      if (!currentScope) return;
      const updated = await markSmartNotificationRead(currentScope, id);
      if (activeScopeRef.current === currentScope) {
        setHydratedState((prev) =>
          prev.scopeKey === currentScope ? { ...prev, notifications: updated } : prev
        );
        broadcastSync(currentScope);
      }
    },
    [broadcastSync]
  );

  const markAllAsRead = useCallback(async () => {
    const currentScope = activeScopeRef.current;
    if (!currentScope) return;
    const updated = await markAllSmartNotificationsRead(currentScope);
    if (activeScopeRef.current === currentScope) {
      setHydratedState((prev) =>
        prev.scopeKey === currentScope ? { ...prev, notifications: updated } : prev
      );
      broadcastSync(currentScope);
    }
  }, [broadcastSync]);

  const dismissNotification = useCallback(
    async (id: string) => {
      const currentScope = activeScopeRef.current;
      if (!currentScope) return;
      const updated = await dismissSmartNotification(currentScope, id);
      if (activeScopeRef.current === currentScope) {
        setHydratedState((prev) =>
          prev.scopeKey === currentScope ? { ...prev, notifications: updated } : prev
        );
        broadcastSync(currentScope);
      }
    },
    [broadcastSync]
  );

  const visibleNotifications = useMemo(
    () => notifications.filter((item) => !item.dismissedAtIso),
    [notifications]
  );

  const unreadCount = useMemo(
    () => visibleNotifications.filter((item) => !item.readAtIso).length,
    [visibleNotifications]
  );

  return (
    <SmartNotificationContext.Provider
      value={{
        notifications: visibleNotifications,
        unreadCount,
        preferences,
        permission,
        scheduleReady,
        enableBrowserNotifications,
        updatePreferences,
        markAsRead,
        markAllAsRead,
        dismissNotification,
        refreshPermission,
      }}
    >
      {children}
    </SmartNotificationContext.Provider>
  );
}

export function useSmartNotifications(): SmartNotificationContextValue {
  const ctx = useContext(SmartNotificationContext);
  if (!ctx) {
    throw new Error("useSmartNotifications must be used within SmartNotificationProvider");
  }
  return ctx;
}
