"use client";
import { useDiaryDisplay } from "@/lib/use-diary-display";

import { useState, useMemo } from "react";
import Link from "next/link";
import { useDiaryDay } from "@/lib/use-diary-day";
import { useStore } from "@/lib/store";
import { buildDocketSummary } from "@/lib/docket";
import { CaseCard } from "@/components/case-card";
import { ArrowLeft, CalendarClock, CalendarRange, CalendarDays, Plus } from "lucide-react";
import { format, addDays } from "date-fns";

type TomorrowTab = "all" | "tomorrow" | "upcoming";

export default function TomorrowPage() {
  const day = useDiaryDay();
  const { offline, count: displayCount } = useDiaryDisplay();
  const { diaryVerified, cases, hearings } = useStore();
  const [activeTab, setActiveTab] = useState<TomorrowTab>("tomorrow");

  const docket = useMemo(
    () => buildDocketSummary(cases, hearings, day),
    [cases, hearings, day]
  );

  const tabs: {
    key: TomorrowTab;
    label: string;
    count: number;
    subtitle: string;
    emptyText: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      key: "all",
      label: "All",
      count: docket.all.length,
      subtitle: "All active scheduled hearings",
      emptyText: "No active scheduled hearings found.",
      icon: CalendarDays,
    },
    {
      key: "tomorrow",
      label: "Tomorrow",
      count: docket.tomorrow.length,
      subtitle: `Hearings scheduled for ${format(addDays(day, 1), "EEEE, d MMM yyyy")}`,
      emptyText: "No hearings scheduled for tomorrow.",
      icon: CalendarClock,
    },
    {
      key: "upcoming",
      label: "Upcoming",
      count: docket.upcoming.length,
      subtitle: "Hearings scheduled after tomorrow",
      emptyText: "No upcoming hearings scheduled after tomorrow.",
      icon: CalendarRange,
    },
  ];

  const currentTab = tabs.find((t) => t.key === activeTab) ?? tabs[1];
  const visibleItems =
    activeTab === "all"
      ? docket.all
      : activeTab === "tomorrow"
        ? docket.tomorrow
        : docket.upcoming;

  const ActiveIcon = currentTab.icon;

  return (
    <div className="page-enter">
      {/* Desktop Sticky Header */}
      <div className="hidden lg:flex sticky top-3 z-30 mb-5 items-center justify-between gap-4 rounded-2xl border border-border bg-card/90 px-5 py-3.5 shadow-sm backdrop-blur-md">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
          >
            <ArrowLeft className="size-3.5" />
            Back
          </Link>
          <div>
            <h1 className="text-xl font-bold text-foreground tracking-tight">
              Tomorrow &amp; Upcoming Hearings
            </h1>
            <div className="text-xs text-muted-foreground mt-0.5">{currentTab.subtitle}</div>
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
        <Link
          href="/"
          className="mb-2.5 inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
        >
          <ArrowLeft className="size-3.5" />
          Back to Home
        </Link>
        <h1 className="text-xl font-bold text-foreground tracking-tight">
          Tomorrow &amp; Upcoming Hearings
        </h1>
        <div className="text-[13px] text-muted-foreground mt-0.5">{currentTab.subtitle}</div>
      </div>

      {/* Three Filter Options: All, Tomorrow, Upcoming */}
      <div className="px-4 lg:px-0 mb-5">
        <div className="surface-card p-2.5 flex flex-wrap gap-2" role="tablist" aria-label="Tomorrow hearing filters">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`min-h-10 flex-1 sm:flex-none rounded-xl px-4 text-xs font-semibold transition-all ${
                activeTab === tab.key
                  ? "bg-navy-900 text-white shadow-sm dark:bg-navy-600 dark:text-white"
                  : "bg-muted text-muted-foreground hover:bg-border hover:text-foreground"
              }`}
            >
              {tab.label} ({displayCount(tab.count)})
            </button>
          ))}
        </div>
      </div>

      {/* Filtered Hearing List */}
      <div className="px-4 pb-8 lg:px-0 no-scrollbar">
        <section aria-label={currentTab.label}>
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                <ActiveIcon className="size-3.5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-xs font-bold text-foreground uppercase tracking-[0.12em]">
                  {currentTab.label}
                </h2>
                <p className="text-[11px] text-muted-foreground truncate">{currentTab.subtitle}</p>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-foreground">
              {displayCount(visibleItems.length)}
            </span>
          </div>

          {visibleItems.length > 0 ? (
            <div className="motion-stagger grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {visibleItems.map(({ c, date }) => (
                <CaseCard
                  key={`${activeTab}-${c.id}-${date}`}
                  caseData={c}
                  hearingDate={date}
                  todayKey={format(day, "yyyy-MM-dd")}
                />
              ))}
            </div>
          ) : (
            <div className="surface-card text-center py-12 px-6 text-muted-foreground">
              <div className="text-3xl mb-2.5">📅</div>
              <div className="text-sm font-semibold text-foreground">{diaryVerified ? currentTab.emptyText : offline ? "No saved hearings in this view" : "Schedule unconfirmed. Check your saved list."}</div>
              <p className="text-xs mt-1">
                {diaryVerified ? "Switch filters or add a new case." : offline ? null : "Confirm the date with your chamber."}
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
