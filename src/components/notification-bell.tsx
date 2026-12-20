"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CalendarCheck, CalendarClock, CheckCheck, X } from "lucide-react";
import { format, parseISO } from "date-fns";
import { useSmartNotifications } from "@/components/smart-notification-context";
import { useUnsavedNavigation } from "@/components/unsaved-navigation";
import type { SmartNotificationItem } from "@/lib/smart-notifications";

function formatNotificationTimestamp(iso: string): string {
  try {
    return format(parseISO(iso), "d MMM, h:mm a");
  } catch {
    return "";
  }
}

export function NotificationBell({ placement = "mobile" }: { placement?: "mobile" | "sidebar" }) {
  const router = useRouter();
  const { requestNavigation } = useUnsavedNavigation();
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    dismissNotification,
  } = useSmartNotifications();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleOpenItem = async (item: SmartNotificationItem) => {
    await markAsRead(item.id);
    setOpen(false);
    requestNavigation(() => router.push(item.destination));
  };

  const panelPositionClass =
    placement === "sidebar"
      ? "fixed left-64 top-6 ml-3 w-96 max-w-[calc(100vw-18rem)]"
      : "fixed inset-x-3 top-16 sm:left-auto sm:right-4 sm:w-96";

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="relative flex size-9 items-center justify-center rounded-xl border border-border bg-background text-foreground transition-colors hover:bg-muted active:scale-95"
      >
        <Bell className="size-[18px]" strokeWidth={1.9} />
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white shadow-sm"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Court notifications"
          className={`${panelPositionClass} z-50 rounded-2xl border border-border bg-card shadow-xl ring-1 ring-black/5 dark:ring-white/10 overflow-hidden`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-sm font-bold text-foreground truncate">Notifications</h2>
              {unreadCount > 0 && (
                <span className="rounded-full bg-navy-900/10 px-2 py-0.5 text-[10px] font-bold text-navy-900 dark:bg-sky-500/20 dark:text-sky-300">
                  {unreadCount} new
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllAsRead()}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-navy-900 hover:bg-muted dark:text-sky-300 transition-colors"
                >
                  <CheckCheck className="size-3.5" />
                  Mark all as read
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          {notifications.length === 0 ? (
            <div className="px-6 py-10 text-center">
              <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <Bell className="size-5" />
              </div>
              <p className="text-sm font-semibold text-foreground">No notifications yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Daily summaries for today&apos;s and tomorrow&apos;s cases will appear here.
              </p>
            </div>
          ) : (
            <ul className="max-h-[65vh] overflow-y-auto divide-y divide-border/70">
              {notifications.map((item) => {
                const isUnread = !item.readAtIso;
                const Icon = item.type === "today_cases" ? CalendarCheck : CalendarClock;
                return (
                  <li
                    key={item.id}
                    className={`group relative transition-colors ${
                      isUnread ? "bg-navy-900/[0.04] dark:bg-sky-500/[0.08]" : "bg-card"
                    }`}
                  >
                    <div className="flex items-start gap-3 px-4 py-3.5">
                      <button
                        type="button"
                        onClick={() => void handleOpenItem(item)}
                        className="flex flex-1 items-start gap-3 text-left min-w-0"
                      >
                        <span
                          className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl ${
                            item.type === "today_cases"
                              ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              : "bg-navy-900/10 text-navy-900 dark:bg-sky-500/20 dark:text-sky-300"
                          }`}
                        >
                          <Icon className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {isUnread && (
                              <span
                                aria-label="Unread"
                                className="size-2 shrink-0 rounded-full bg-navy-900 dark:bg-sky-400"
                              />
                            )}
                            <span className="text-xs font-bold text-foreground truncate">
                              {item.title}
                            </span>
                          </div>
                          <div className="mt-0.5 text-sm font-semibold text-foreground">
                            {item.heading}
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {item.message}
                          </div>
                          <div className="mt-1.5 text-[10px] font-medium text-muted-foreground">
                            {formatNotificationTimestamp(item.createdAtIso)}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void dismissNotification(item.id);
                        }}
                        aria-label={`Dismiss ${item.title}`}
                        className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
