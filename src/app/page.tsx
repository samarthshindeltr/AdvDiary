"use client";
import Image from 'next/image';
import Link from 'next/link';
import { useState, useMemo } from 'react';
import { useStore } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { buildDocketSummary } from '@/lib/docket';
import { CaseCard } from '@/components/case-card';
import { SummaryCard } from '@/components/summary-card';
import { AddCaseSheet } from '@/components/add-case-sheet';
import { useTheme } from '@/components/theme-watcher';
import {
  Plus, ArrowRight, CalendarClock, User, Settings,
  Sun, Moon, LogIn, LogOut, RotateCcw, ShieldCheck,
} from 'lucide-react';
import { format } from 'date-fns';

export default function HomePage() {
  const { cases, hearings, isGuestMode, resetGuestSampleData } = useStore();
  const { user, isGuest, displayName, photoURL, signInWithGoogle, logout } = useAuth();
  const { isDark, setDark } = useTheme();
  const [addOpen, setAddOpen] = useState(false);

  const docket = useMemo(
    () => buildDocketSummary(cases, hearings),
    [cases, hearings]
  );

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning,';
    if (h < 17) return 'Good afternoon,';
    return 'Good evening,';
  })();

  const userName = displayName || user?.displayName || 'Advocate';
  const initials = userName
    .split(/\s+/)
    .map(part => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'AD';

  return (
    <div className="page-enter">
      {/* Desktop Sticky Top Header with New Case */}
      <div className="hidden lg:flex sticky top-3 z-30 mb-5 items-center justify-between gap-4 rounded-2xl border border-border bg-card/90 px-5 py-3.5 shadow-sm backdrop-blur-md">
        <div>
          <div className="text-xs font-medium text-muted-foreground">{greeting}</div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold text-foreground tracking-tight">{userName}</h1>
            <span className="text-xs text-muted-foreground">· {format(new Date(), 'EEEE, d MMMM yyyy')}</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-navy-900 dark:bg-navy-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-navy-800 dark:hover:bg-navy-700 active:scale-[0.98]"
          >
            <Plus className="size-4" strokeWidth={2.5} />
            New Case
          </button>
          <Link
            href="/profile"
            aria-label="Open profile"
            className="flex size-10 items-center justify-center overflow-hidden rounded-full border-2 border-border bg-muted transition-transform hover:scale-105"
          >
            {photoURL ? (
              <Image src={photoURL} alt="Profile Photo" width={40} height={40} unoptimized className="size-full object-cover" />
            ) : (
              <span className="text-xs font-bold text-foreground">{initials}</span>
            )}
          </Link>
        </div>
      </div>

      {/* Mobile Header */}
      <div className="px-4 pt-5 pb-4 lg:hidden flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-muted-foreground">{greeting}</div>
          <h1 className="text-xl font-bold text-foreground tracking-tight">{userName}</h1>
          <div className="text-[13px] text-muted-foreground mt-0.5">{format(new Date(), 'EEEE, d MMMM yyyy')}</div>
        </div>
        <Link
          href="/profile"
          aria-label="Open profile"
          className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-border bg-muted shadow-sm"
        >
          {photoURL ? (
            <Image src={photoURL} alt="Profile Photo" width={44} height={44} unoptimized className="size-full object-cover" />
          ) : (
            <span className="text-sm font-bold text-foreground">{initials}</span>
          )}
        </Link>
      </div>

      {/* Today's Docket — 3 Statistics */}
      <SummaryCard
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
          <div className="motion-stagger grid grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="surface-card kpi-card p-4 text-left flex items-center gap-3 hover:border-navy-700/40"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-navy-900 dark:bg-navy-600 text-white">
                <Plus className="size-5" strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-card-foreground truncate">Add Case</div>
                <div className="text-[11px] text-muted-foreground truncate">Create client diary</div>
              </div>
            </button>

            <Link
              href="/today#tomorrow"
              className="surface-card kpi-card p-4 flex items-center gap-3 hover:border-navy-700/40"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
                <CalendarClock className="size-5" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-card-foreground truncate">Tomorrow</div>
                <div className="text-[11px] text-muted-foreground truncate">
                  {docket.tomorrow.length} {docket.tomorrow.length === 1 ? 'hearing' : 'hearings'}
                </div>
              </div>
            </Link>

            <Link
              href="/profile"
              className="surface-card kpi-card p-4 flex items-center gap-3 hover:border-navy-700/40"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <User className="size-5" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-card-foreground truncate">Profile</div>
                <div className="text-[11px] text-muted-foreground truncate">Advocate details</div>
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
                <div className="text-[11px] text-muted-foreground truncate">Theme &amp; account</div>
              </div>
            </Link>
          </div>
        </section>

        {/* Next 7 Days Hearings */}
        <section aria-label="Next 7 days hearings">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <h2 className="text-[11px] font-bold text-muted-foreground uppercase tracking-[0.12em]">
                Next 7 Days Hearings
              </h2>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                {docket.next7Days.length}
              </span>
            </div>
            <Link
              href="/today"
              className="inline-flex items-center gap-1 text-xs font-semibold text-navy-700 dark:text-sky-400 hover:underline"
            >
              Open Today <ArrowRight className="size-3.5" />
            </Link>
          </div>

          {docket.next7Days.length > 0 ? (
            <div className="motion-stagger grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {docket.next7Days.slice(0, 6).map(({ c, date }) => (
                <CaseCard key={`${c.id}-${date}`} caseData={c} hearingDate={date} />
              ))}
            </div>
          ) : (
            <div className="surface-card p-8 text-center text-muted-foreground">
              <div className="text-sm font-semibold text-foreground">No hearings in the next 7 days</div>
              <p className="mt-1 text-xs">Add a case or schedule a hearing date to see upcoming appearances here.</p>
            </div>
          )}
        </section>

        {/* Secondary Workspace Controls: Theme Selection & Account */}
        <section aria-label="Preferences and account" className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Theme Selection */}
          <div className="surface-card p-4 flex flex-col justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-card-foreground">Theme Selection</h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Switch immediately between Day Mode and Night Mode across all screens.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDark(false)}
                aria-pressed={!isDark}
                className={`flex min-h-10 items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-all ${
                  !isDark
                    ? 'border-navy-900 bg-navy-900 text-white shadow-sm'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                }`}
              >
                <Sun className="size-4" />
                Day Mode
              </button>
              <button
                type="button"
                onClick={() => setDark(true)}
                aria-pressed={isDark}
                className={`flex min-h-10 items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-all ${
                  isDark
                    ? 'border-navy-600 bg-navy-600 text-white shadow-sm'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                }`}
              >
                <Moon className="size-4" />
                Night Mode
              </button>
            </div>
          </div>

          {/* Account & Secondary Options */}
          <div className="surface-card p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-card-foreground">Account &amp; Sync</h2>
                {isGuest ? (
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    Local Guest Mode
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="size-3" /> Cloud Synced
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {isGuest
                  ? 'Cases are saved locally on this device. Sign in with Google to sync across devices.'
                  : `Signed in as ${user?.email || userName}.`}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {isGuest ? (
                <>
                  <button
                    type="button"
                    onClick={signInWithGoogle}
                    className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-navy-900 dark:bg-navy-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-navy-800 dark:hover:bg-navy-700"
                  >
                    <LogIn className="size-3.5" />
                    Sign in with Google
                  </button>
                  {isGuestMode && (
                    <button
                      type="button"
                      onClick={resetGuestSampleData}
                      className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                    >
                      <RotateCcw className="size-3.5" />
                      Reset Demo
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-background px-3.5 text-xs font-semibold text-red-status transition-colors hover:bg-muted"
                >
                  <LogOut className="size-3.5" />
                  Sign Out
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

      <AddCaseSheet open={addOpen} onOpenChange={setAddOpen} />
    </div>
  );
}
