"use client";
import { useDiaryDisplay } from "@/lib/use-diary-display";
import Link from 'next/link';
import { useMemo } from 'react';
import { useDiaryDay } from "@/lib/use-diary-day";
import { useStore } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { buildDocketSummary } from '@/lib/docket';
import { SummaryCard } from '@/components/summary-card';
import { useTheme } from '@/components/theme-watcher';
import {
  Plus, CalendarClock, Settings,
  Sun, Moon, LogOut, ShieldCheck, Users,
} from 'lucide-react';
import { format } from 'date-fns';

export default function HomePage() {
  const day = useDiaryDay();
  const { offline, count: displayCount } = useDiaryDisplay();
  const { diaryVerified, cases, hearings, workspaceRole, workspaceName, syncStatus, pendingCount } = useStore();
  const { user, displayName, logout } = useAuth();
  const { isDark, toggleTheme } = useTheme();

  const docket = useMemo(
    () => buildDocketSummary(cases, hearings, day),
    [cases, hearings, day]
  );

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning,';
    if (h < 17) return 'Good afternoon,';
    return 'Good evening,';
  })();

  const userName = displayName || user?.displayName || 'Advocate';

  const themeToggleBtn = (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to Day Mode' : 'Switch to Night Mode'}
      aria-pressed={isDark}
      title={isDark ? 'Night Mode (On)' : 'Day Mode (Off)'}
      className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm transition-colors hover:bg-muted active:scale-95"
    >
      {isDark ? (
        <Moon className="size-[18px] text-sky-400" />
      ) : (
        <Sun className="size-[18px] text-amber-500" />
      )}
    </button>
  );

  return (
    <div className="page-enter">
      {/* Desktop Sticky Top Header with New Case & Theme Toggle */}
      <div className="hidden lg:flex sticky top-3 z-30 mb-5 items-center justify-between gap-4 rounded-2xl border border-border bg-card/90 px-5 py-3.5 shadow-sm backdrop-blur-md">
        <div>
          <div className="text-xs font-medium text-muted-foreground">{greeting}</div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold text-foreground tracking-tight">{userName}</h1>
            <span className="text-xs text-muted-foreground">· {format(day, 'EEEE, d MMMM yyyy')}</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/new-case"
            className="inline-flex items-center gap-2 rounded-xl bg-navy-900 dark:bg-navy-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-navy-800 dark:hover:bg-navy-700 active:scale-[0.98]"
          >
            <Plus className="size-4" strokeWidth={2.5} />
            New Case
          </Link>
          {themeToggleBtn}
        </div>
      </div>

      {/* Mobile Header */}
      <div className="px-4 pt-5 pb-4 lg:hidden flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-muted-foreground">{greeting}</div>
          <h1 className="text-xl font-bold text-foreground tracking-tight">{userName}</h1>
          <div className="text-[13px] text-muted-foreground mt-0.5">{format(day, 'EEEE, d MMMM yyyy')}</div>
        </div>
        {themeToggleBtn}
      </div>

      {/* Today's Docket — 3 Statistics */}
      <SummaryCard
        verified={diaryVerified}
        todayCount={docket.today.length}
        tomorrowCount={docket.tomorrow.length}
        next7DaysCount={docket.next7Days.length}
      />

      <div className="px-4 pb-8 lg:px-0 space-y-6">
        {/* Quick Shortcuts */}
        <section aria-label="Quick shortcuts">
          <div className="text-[11px] font-bold text-muted-foreground uppercase tracking-[0.12em] mb-3">
            Quick Actions
          </div>
          <div className="motion-stagger grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Link
              href="/new-case"
              className="surface-card kpi-card p-4 text-left flex items-center gap-3 hover:border-navy-700/40"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-navy-900 dark:bg-navy-600 text-white">
                <Plus className="size-5" strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-card-foreground truncate">New Case</div>
                <div className="text-[11px] text-muted-foreground truncate">Add client diary</div>
              </div>
            </Link>

            <Link
              href="/tomorrow"
              className="surface-card kpi-card p-4 flex items-center gap-3 hover:border-navy-700/40"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
                <CalendarClock className="size-5" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-card-foreground truncate">Tomorrow</div>
                <div className="text-[11px] text-muted-foreground truncate">
                  {diaryVerified ? `${docket.tomorrow.length} ${docket.tomorrow.length === 1 ? 'hearing' : 'hearings'}` : offline ? `${displayCount(docket.tomorrow.length)} saved` : 'Schedule unconfirmed'}
                </div>
              </div>
            </Link>

            <Link
              href="/profile#settings"
              className="surface-card kpi-card p-4 flex items-center gap-3 hover:border-navy-700/40"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Settings className="size-5" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-card-foreground truncate">Settings</div>
                <div className="text-[11px] text-muted-foreground truncate">Account &amp; backups</div>
              </div>
            </Link>
          </div>
        </section>

        {/* Account & Sync */}
        <section aria-label="Account and sync">
          <div className="surface-card p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-card-foreground">Account &amp; Sync</h2>
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  syncStatus === 'failed'
                    ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                    : offline || syncStatus === 'pending' || pendingCount > 0
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                }`}>
                  <ShieldCheck className="size-3" />
                  {syncStatus === 'failed'
                    ? 'Sync Issue'
                    : offline
                      ? 'Offline'
                      : pendingCount > 0 || syncStatus === 'pending' || syncStatus === 'syncing'
                        ? 'Syncing…'
                        : diaryVerified ? 'Cloud Synced' : 'Schedule unconfirmed'}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {workspaceRole === 'junior'
                  ? `Signed in as ${user?.email || userName} · Junior in ${workspaceName}`
                  : `Signed in as ${user?.email || userName}.`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              {workspaceRole === 'senior' && (
                <Link
                  href="/profile#team"
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-background px-3.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                >
                  <Users className="size-3.5" />
                  Team Management
                </Link>
              )}
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-background px-3.5 text-xs font-semibold text-red-status transition-colors hover:bg-muted"
              >
                <LogOut className="size-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
