"use client";
import { useState, useMemo } from 'react';
import Link from 'next/link';
import { useStore } from '@/lib/store';
import { buildDocketSummary } from '@/lib/docket';
import { CaseCard } from '@/components/case-card';
import { SummaryCard } from '@/components/summary-card';
import { AddCaseSheet } from '@/components/add-case-sheet';
import { Plus, ArrowRight } from 'lucide-react';
import { format } from 'date-fns';

function SectionLabel({ id, text, count }: { id?: string; text: string; count: number }) {
  return (
    <div id={id} className="scroll-mt-20 flex items-center justify-between mt-6 mb-3">
      <div className="text-[11px] font-bold text-muted-foreground uppercase tracking-[0.12em]">
        {text}
      </div>
      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
        {count}
      </span>
    </div>
  );
}

export default function TodayPage() {
  const { cases, hearings } = useStore();
  const [addOpen, setAddOpen] = useState(false);

  const docket = useMemo(
    () => buildDocketSummary(cases, hearings),
    [cases, hearings]
  );

  const isEmpty =
    docket.today.length === 0 &&
    docket.tomorrow.length === 0 &&
    docket.laterIn7Days.length === 0;

  return (
    <div className="page-enter">
      {/* Desktop Sticky Top Header */}
      <div className="hidden lg:flex sticky top-3 z-30 mb-5 items-center justify-between gap-4 rounded-2xl border border-border bg-card/90 px-5 py-3.5 shadow-sm backdrop-blur-md">
        <div>
          <h1 className="text-xl font-bold text-foreground tracking-tight">Today&apos;s Hearings</h1>
          <div className="text-xs text-muted-foreground mt-0.5">{format(new Date(), 'EEEE, d MMMM yyyy')}</div>
        </div>
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-navy-900 dark:bg-navy-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-navy-800 dark:hover:bg-navy-700 active:scale-[0.98]"
        >
          <Plus className="size-4" strokeWidth={2.5} />
          New Case
        </button>
      </div>

      {/* Mobile Header */}
      <div className="px-4 pt-5 pb-4 lg:hidden">
        <h1 className="text-xl font-bold text-foreground tracking-tight">Today&apos;s Hearings</h1>
        <div className="text-[13px] text-muted-foreground mt-0.5">{format(new Date(), 'EEEE, d MMMM yyyy')}</div>
      </div>

      {/* Summary */}
      <SummaryCard
        todayCount={docket.today.length}
        tomorrowCount={docket.tomorrow.length}
        next7DaysCount={docket.next7Days.length}
      />

      {/* Hearing Lists */}
      <div className="px-4 pb-8 lg:px-0 no-scrollbar">
        {docket.today.length > 0 && (
          <section>
            <SectionLabel id="today" text="Today's Hearings" count={docket.today.length} />
            <div className="motion-stagger grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {docket.today.map(({ c, date }) => (
                <CaseCard key={`${c.id}-${date}`} caseData={c} hearingDate={date} />
              ))}
            </div>
          </section>
        )}

        {docket.tomorrow.length > 0 && (
          <section>
            <SectionLabel id="tomorrow" text="Tomorrow's Hearings" count={docket.tomorrow.length} />
            <div className="motion-stagger grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {docket.tomorrow.map(({ c, date }) => (
                <CaseCard key={`${c.id}-${date}`} caseData={c} hearingDate={date} />
              ))}
            </div>
          </section>
        )}

        {docket.laterIn7Days.length > 0 && (
          <section>
            <SectionLabel id="upcoming" text="Upcoming (Next 7 Days)" count={docket.laterIn7Days.length} />
            <div className="motion-stagger grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {docket.laterIn7Days.map(({ c, date }) => (
                <CaseCard key={`${c.id}-${date}`} caseData={c} hearingDate={date} />
              ))}
            </div>
          </section>
        )}

        {isEmpty && (
          <div className="surface-card text-center py-16 px-6 text-muted-foreground">
            <div className="text-4xl mb-3">📋</div>
            <div className="text-sm font-semibold text-foreground">No hearings scheduled for the next 7 days</div>
            <div className="text-xs mt-1">Add a new case or review your Case Register to schedule dates.</div>
            <div className="mt-5 flex items-center justify-center gap-3">
              <button
                onClick={() => setAddOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-navy-900 dark:bg-navy-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700"
              >
                <Plus className="size-4" /> Add Case
              </button>
              <Link
                href="/cases"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border px-4 py-2.5 text-xs font-semibold text-foreground hover:bg-muted"
              >
                All Cases <ArrowRight className="size-3.5" />
              </Link>
            </div>
          </div>
        )}
      </div>

      <AddCaseSheet open={addOpen} onOpenChange={setAddOpen} />
    </div>
  );
}
