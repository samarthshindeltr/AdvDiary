"use client";
import { useDiaryDisplay } from "@/lib/use-diary-display";
import { Calendar, CalendarClock, CalendarDays } from 'lucide-react';

export function SummaryCard({
  verified,
  todayCount,
  tomorrowCount,
  next7DaysCount,
}: {
  verified: boolean;
  todayCount: number;
  tomorrowCount: number;
  next7DaysCount: number;
}) {
  const { offline, count } = useDiaryDisplay();
  const stats = [
    {
      label: "Today's Hearings",
      value: todayCount,
      icon: Calendar,
      accent: 'text-amber-300',
    },
    {
      label: "Tomorrow's Hearings",
      value: tomorrowCount,
      icon: CalendarClock,
      accent: 'text-sky-300',
    },
    {
      label: 'Next 7 Days',
      value: next7DaysCount,
      icon: CalendarDays,
      accent: 'text-emerald-300',
    },
  ];

  return (
    <div className="summary-enter mx-4 mb-5 lg:mx-0">
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0B2A5B] via-[#0F3573] to-[#1649A0] p-4 sm:p-5 text-white shadow-[0_10px_28px_rgba(11,42,91,0.28)] dark:border dark:border-white/10">
        <div className="pointer-events-none absolute -right-10 -top-10 size-40 rounded-full bg-white/10 blur-2xl" />
        <div className="relative space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/85">
              <Calendar className="size-3.5 text-amber-300" />
              Today&apos;s Docket
            </div>
            <span className="text-[11px] font-medium text-white/75">
              {verified ? "Live case schedule" : offline ? "Saved schedule" : "Unconfirmed"}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {stats.map(stat => (
              <div
                key={stat.label}
                className="min-w-0 rounded-xl border border-white/15 bg-white/10 px-2.5 py-2.5 sm:px-3.5 sm:py-3 backdrop-blur-sm transition-colors hover:bg-white/15"
              >
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-1.5 text-[10px] sm:text-xs font-medium leading-tight text-white/90">
                  <stat.icon className={`size-3.5 shrink-0 ${stat.accent}`} />
                  <span className="break-words">{stat.label}</span>
                </div>
                <div className="mt-2 text-2xl sm:text-3xl font-bold leading-none tracking-tight text-white">
                  {count(stat.value)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
