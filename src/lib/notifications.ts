"use client";

export type BrowserPermissionState = NotificationPermission | "unsupported";

export function isNotificationSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function getBrowserNotificationPermission(): BrowserPermissionState {
  if (!isNotificationSupported()) return "unsupported";
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserPermissionState> {
  if (!isNotificationSupported()) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return getBrowserNotificationPermission();
  }
}

export interface ShowNotificationOptions {
  title: string;
  body: string;
  tag: string;
  url?: string;
}

/**
 * Deliver a browser notification via the active Serwist Service Worker when registered
 * (supporting background tabs & click navigation), falling back to window.Notification
 * when no active service worker registration is available (e.g. next dev).
 */
export async function showAppNotification({
  title,
  body,
  tag,
  url = "/today",
}: ShowNotificationOptions): Promise<"service-worker" | "window" | "blocked"> {
  if (getBrowserNotificationPermission() !== "granted") {
    return "blocked";
  }

  if ("serviceWorker" in navigator) {
    try {
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1200)),
      ]);
      if (registration && typeof registration.showNotification === "function") {
        await registration.showNotification(title, {
          body,
          tag,
          icon: "/icons/advdiary-192.png",
          data: { url },
        });
        return "service-worker";
      }
    } catch {
      // Fall back to direct Notification constructor below
    }
  }

  try {
    const notification = new Notification(title, {
      body,
      tag,
      icon: "/icons/advdiary-192.png",
    });
    notification.onclick = () => {
      window.focus();
      if (url && window.location.pathname + window.location.search !== url) {
        window.location.assign(url);
      }
      notification.close();
    };
    return "window";
  } catch {
    return "blocked";
  }
}
