"use client";
import { useDiaryDisplay } from "@/lib/use-diary-display";

import { useMemo } from "react";
import Link from "next/link";
import { useDiaryDay } from "@/lib/use-diary-day";
import { useStore } from "@/lib/store";
import { buildDocketSummary } from "@/lib/docket";
import { CaseCard } from "@/components/case-card";
import { SummaryCard } from "@/components/summary-card";
import { Plus, CalendarCheck, ArrowRight } from "lucide-react";
import { format } from "date-fns";

export default function TodayPage() {
  const day = useDiaryDay();
  const { offline, count: displayCount } = useDiaryDisplay();
  const { diaryVerified, cases, hearings } = useStore();

  const docket = useMemo(
    () => buildDocketSummary(cases, hearings, day),
    [cases, hearings, day]
  );

  return (
    <div className="page-enter">
      {/* Desktop Sticky Top Header */}
      <div className="hidden lg:flex sticky top-3 z-30 mb-5 items-center justify-between gap-4 rounded-2xl border border-border bg-card/90 px-5 py-3.5 shadow-sm backdrop-blur-md">
        <div>
          <h1 className="text-xl font-bold text-foreground tracking-tight">Today&apos;s Hearings</h1>
          <div className="text-xs text-muted-foreground mt-0.5">
            {format(day, "EEEE, d MMMM yyyy")}
          </div>
        </div>
        <Link
          href="/new-case"
          className="inline-flex items-center gap-2 rounded-xl bg-navy-900 dark:bg-navy-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-navy-800 dark:hover:bg-navy-700 active:scale-[0.98]"
        >
          <Plus className="size-4" strokeWidth={2.5} />
          New Case
        </Link>
      </div>

      {/* Mobile Header */}
      <div className="px-4 pt-5 pb-4 lg:hidden">
        <h1 className="text-xl font-bold text-foreground tracking-tight">Today&apos;s Hearings</h1>
        <div className="text-[13px] text-muted-foreground mt-0.5">
          {format(day, "EEEE, d MMMM yyyy")}
        </div>
      </div>

      {/* Summary */}
      <SummaryCard
        verified={diaryVerified}
        todayCount={docket.today.length}
        tomorrowCount={docket.tomorrow.length}
        next7DaysCount={docket.next7Days.length}
      />

      {/* TODAY-Only Hearing Section */}
      <div className="px-4 pb-8 lg:px-0 no-scrollbar">
        <section id="today" aria-label="Today's hearings" className="scroll-mt-20 mt-2">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                <CalendarCheck className="size-3.5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-xs font-bold text-foreground uppercase tracking-[0.12em]">
                  Today
                </h2>
                <p className="text-[11px] text-muted-foreground truncate">
                  Hearings scheduled for {format(day, "d MMM yyyy")}
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-foreground">
              {displayCount(docket.today.length)}
            </span>
          </div>

          {docket.today.length > 0 ? (
            <div className="motion-stagger grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {docket.today.map(({ c, date }) => (
                <CaseCard key={`today-${c.id}-${date}`} caseData={c} hearingDate={date} />
              ))}
            </div>
          ) : (
            <div className="surface-card text-center py-12 px-6 text-muted-foreground">
              <div className="text-3xl mb-2.5">📋</div>
              <div className="text-sm font-semibold text-foreground">
                {diaryVerified ? "No hearings scheduled for today" : offline ? "No hearings saved for today" : "Today’s hearings are unconfirmed"}
              </div>
              <div className="text-xs mt-1">
                {diaryVerified ? "Check Tomorrow & Upcoming hearings from Home." : offline ? null : "Check your saved list or confirm with your chamber."}
              </div>
              <div className="mt-4 flex items-center justify-center gap-3">
                <Link
                  href="/new-case"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-navy-900 dark:bg-navy-600 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700"
                >
                  <Plus className="size-3.5" /> New Case
                </Link>
                <Link
                  href="/tomorrow"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  Tomorrow <ArrowRight className="size-3.5" />
                </Link>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
