"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { useStore } from "@/lib/store";
import { buildDocketSummary, type DocketItem } from "@/lib/docket";
import { CaseCard } from "@/components/case-card";
import { SummaryCard } from "@/components/summary-card";
import { Plus, CalendarCheck, CalendarClock, CalendarRange } from "lucide-react";
import { format } from "date-fns";

type SectionFilter = "all" | "today" | "tomorrow" | "upcoming";

function HearingSection({
  id,
  title,
  subtitle,
  items,
  emptyText,
  icon: Icon,
}: {
  id: string;
  title: string;
  subtitle: string;
  items: DocketItem[];
  emptyText: string;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <section id={id} aria-label={title} className="scroll-mt-20 mt-6">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
            <Icon className="size-3.5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-xs font-bold text-foreground uppercase tracking-[0.12em]">
              {title}
            </h2>
            <p className="text-[11px] text-muted-foreground truncate">{subtitle}</p>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-foreground">
          {items.length}
        </span>
      </div>

      {items.length > 0 ? (
        <div className="motion-stagger grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {items.map(({ c, date }) => (
            <CaseCard key={`${id}-${c.id}-${date}`} caseData={c} hearingDate={date} />
          ))}
        </div>
      ) : (
        <div className="surface-card px-4 py-6 text-center text-xs text-muted-foreground">
          {emptyText}
        </div>
      )}
    </section>
  );
}

export default function TodayPage() {
  const { cases, hearings } = useStore();
  const [sectionFilter, setSectionFilter] = useState<SectionFilter>("all");

  const docket = useMemo(
    () => buildDocketSummary(cases, hearings),
    [cases, hearings]
  );

  const filterTabs: { key: SectionFilter; label: string; count: number }[] = [
    {
      key: "all",
      label: "All",
      count: docket.today.length + docket.tomorrow.length + docket.upcoming.length,
    },
    { key: "today", label: "Today", count: docket.today.length },
    { key: "tomorrow", label: "Tomorrow", count: docket.tomorrow.length },
    { key: "upcoming", label: "Upcoming", count: docket.upcoming.length },
  ];

  const showToday = sectionFilter === "all" || sectionFilter === "today";
  const showTomorrow = sectionFilter === "all" || sectionFilter === "tomorrow";
  const showUpcoming = sectionFilter === "all" || sectionFilter === "upcoming";

  return (
    <div className="page-enter">
      {/* Desktop Sticky Top Header */}
      <div className="hidden lg:flex sticky top-3 z-30 mb-5 items-center justify-between gap-4 rounded-2xl border border-border bg-card/90 px-5 py-3.5 shadow-sm backdrop-blur-md">
        <div>
          <h1 className="text-xl font-bold text-foreground tracking-tight">Hearings Schedule</h1>
          <div className="text-xs text-muted-foreground mt-0.5">
            {format(new Date(), "EEEE, d MMMM yyyy")}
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
        <h1 className="text-xl font-bold text-foreground tracking-tight">Hearings Schedule</h1>
        <div className="text-[13px] text-muted-foreground mt-0.5">
          {format(new Date(), "EEEE, d MMMM yyyy")}
        </div>
      </div>

      {/* Summary */}
      <SummaryCard
        todayCount={docket.today.length}
        tomorrowCount={docket.tomorrow.length}
        next7DaysCount={docket.next7Days.length}
      />

      {/* Section Filter Pills */}
      <div className="px-4 lg:px-0">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Hearing sections">
          {filterTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={sectionFilter === tab.key}
              onClick={() => setSectionFilter(tab.key)}
              className={`min-h-9 rounded-lg px-3 text-xs font-semibold transition-colors ${
                sectionFilter === tab.key
                  ? "bg-navy-900 text-white dark:bg-navy-600 dark:text-white"
                  : "bg-muted text-muted-foreground hover:bg-border"
              }`}
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>
      </div>

      {/* Strictly Separated Hearing Sections */}
      <div className="px-4 pb-8 lg:px-0 no-scrollbar">
        {showToday && (
          <HearingSection
            id="today"
            title="Today"
            subtitle={`Hearings scheduled for ${format(new Date(), "d MMM yyyy")}`}
            items={docket.today}
            emptyText="No hearings scheduled for today."
            icon={CalendarCheck}
          />
        )}

        {showTomorrow && (
          <HearingSection
            id="tomorrow"
            title="Tomorrow"
            subtitle="Hearings scheduled strictly for tomorrow"
            items={docket.tomorrow}
            emptyText="No hearings scheduled for tomorrow."
            icon={CalendarClock}
          />
        )}

        {showUpcoming && (
          <HearingSection
            id="upcoming"
            title="Upcoming"
            subtitle="Future hearings beyond tomorrow"
            items={docket.upcoming}
            emptyText="No future hearings beyond tomorrow."
            icon={CalendarRange}
          />
        )}
      </div>
    </div>
  );
}
