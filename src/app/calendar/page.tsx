"use client";
import { useState, useMemo } from 'react';
import { useStore } from '@/lib/store';
import { useRouter } from 'next/navigation';
import { format, startOfMonth, endOfMonth, eachDayOfInterval, getDay, addMonths, subMonths, isSameDay } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export default function CalendarPage() {
  const { hearings, cases } = useStore();
  const router = useRouter();
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(new Date());

  const monthStart = startOfMonth(currentMonth);
  const monthEnd = endOfMonth(currentMonth);
  const days = eachDayOfInterval({ start: monthStart, end: monthEnd });
  const startPadding = getDay(monthStart);

  const hearingsByDate = useMemo(() => {
    const map = new Map<string, typeof hearings>();
    hearings.forEach(h => {
      const key = h.date;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(h);
    });
    return map;
  }, [hearings]);

  const scheduledCasesByDate = useMemo(() => {
    const map = new Map<string, Set<string>>();
    hearings.forEach(hearing => {
      const ids = map.get(hearing.date) ?? new Set<string>();
      ids.add(hearing.caseId);
      map.set(hearing.date, ids);
    });
    cases.forEach(caseData => {
      if (!caseData.nextHearingDate) return;
      const ids = map.get(caseData.nextHearingDate) ?? new Set<string>();
      ids.add(caseData.id);
      map.set(caseData.nextHearingDate, ids);
    });
    return map;
  }, [hearings, cases]);

  const overdueDates = useMemo(() => {
    const today = format(new Date(), 'yyyy-MM-dd');
    const dates = new Set<string>();
    hearings.forEach(hearing => {
      if (!hearing.completed && hearing.date < today) dates.add(hearing.date);
    });
    cases.forEach(caseData => {
      if (caseData.status !== 'Closed' && caseData.nextHearingDate && caseData.nextHearingDate < today) {
        dates.add(caseData.nextHearingDate);
      }
    });
    return dates;
  }, [hearings, cases]);

  const casesById = useMemo(() => {
    const map = new Map<string, (typeof cases)[number]>();
    cases.forEach(caseData => map.set(caseData.id, caseData));
    return map;
  }, [cases]);

  const selectedCases = useMemo(() => {
    if (!selectedDate) return [];
    const key = format(selectedDate, 'yyyy-MM-dd');
    const dateHearings = hearingsByDate.get(key) || [];
    const caseIds = scheduledCasesByDate.get(key) ?? new Set<string>();

    return [...caseIds].flatMap(caseId => {
      const caseData = casesById.get(caseId);
      return caseData
        ? [{ caseData, hearings: dateHearings.filter(hearing => hearing.caseId === caseId) }]
        : [];
    }).sort((a, b) => a.caseData.clientName.localeCompare(b.caseData.clientName));
  }, [selectedDate, hearingsByDate, scheduledCasesByDate, casesById]);

  const weekdays = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  return (
    <div className="page-enter">
      <div className="px-4 pt-5 pb-4 lg:px-0 lg:pt-0">
        <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">Calendar</h1>
        <p className="text-[13px] text-muted-foreground mt-0.5">Monthly court hearing schedule</p>
      </div>

      <div className="px-4 lg:px-0 pb-6 lg:grid lg:grid-cols-[1.15fr_0.85fr] lg:gap-6 lg:items-start space-y-5 lg:space-y-0">
        {/* Calendar Card */}
        <div className="surface-card p-4">
          {/* Month Navigation */}
          <div className="flex items-center justify-between mb-4">
            <button
              onClick={() => { setCurrentMonth(subMonths(currentMonth, 1)); setSelectedDate(null); }}
              aria-label="Previous month"
              className="flex size-10 items-center justify-center rounded-xl border border-border hover:bg-muted transition-colors"
            >
              <ChevronLeft className="w-5 h-5 text-foreground" />
            </button>
            <h2 className="text-[15px] font-bold text-foreground">{format(currentMonth, 'MMMM yyyy')}</h2>
            <button
              onClick={() => { setCurrentMonth(addMonths(currentMonth, 1)); setSelectedDate(null); }}
              aria-label="Next month"
              className="flex size-10 items-center justify-center rounded-xl border border-border hover:bg-muted transition-colors"
            >
              <ChevronRight className="w-5 h-5 text-foreground" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1">
            {weekdays.map((d, i) => (
              <div key={i} className="text-center text-[11px] font-semibold text-muted-foreground py-1.5">{d}</div>
            ))}
            {Array.from({ length: startPadding }).map((_, i) => <div key={`pad-${i}`} />)}
            {days.map(day => {
              const key = format(day, 'yyyy-MM-dd');
              const count = scheduledCasesByDate.get(key)?.size ?? 0;
              const isSelected = selectedDate && isSameDay(day, selectedDate);
              const isToday = isSameDay(day, new Date());
              const hasOverdue = overdueDates.has(key);
              return (
                <button
                  key={key}
                  onClick={() => setSelectedDate(day)}
                  className={`flex min-h-11 flex-col items-center justify-center py-1.5 rounded-xl transition-all ${
                    isSelected
                      ? 'bg-navy-900 text-white shadow-sm dark:bg-navy-600 dark:text-white'
                      : isToday
                        ? 'bg-gold-400/15 text-amber-600 dark:text-amber-400 font-semibold'
                        : 'hover:bg-muted'
                  }`}
                >
                  <span className={`text-[13px] font-medium ${!isSelected && !isToday ? 'text-card-foreground' : ''}`}>
                    {format(day, 'd')}
                  </span>
                  {count > 0 && (
                    <div className="flex gap-0.5 mt-0.5">
                      {Array.from({ length: Math.min(count, 3) }).map((_, i) => (
                        <span
                          key={i}
                          className={`w-1.5 h-1.5 rounded-full ${
                            isSelected
                              ? 'bg-white/85'
                              : hasOverdue
                                ? 'bg-red-status'
                                : 'bg-navy-700 dark:bg-sky-400'
                          }`}
                        />
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Date Cases */}
        <div className="surface-card p-4">
          {selectedDate ? (
            <>
              <div className="flex items-center justify-between mb-3 pb-2.5 border-b border-border">
                <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  {format(selectedDate, 'EEEE, d MMMM')}
                </div>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                  {selectedCases.length}
                </span>
              </div>
              {selectedCases.length === 0 ? (
                <div className="text-center py-10 text-muted-foreground text-sm">
                  No cases or hearings on this date
                </div>
              ) : (
                <div className="motion-stagger space-y-2.5">
                  {selectedCases.map(({ caseData: c, hearings: caseHearings }) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => router.push(`/case/?id=${encodeURIComponent(c.id)}`)}
                      className="w-full text-left surface-card p-3.5 cursor-pointer case-card-hover block"
                    >
                      <div className="flex justify-between items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-[14px] font-semibold text-card-foreground truncate">{c.clientName}</div>
                          <div className="text-xs text-muted-foreground truncate">{c.caseNumber} · {c.court}</div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold flex-shrink-0 ${
                          c.status === 'Closed'
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                        }`}>
                          {c.status}
                        </span>
                      </div>
                      <div className="mt-2 text-xs text-muted-foreground truncate">
                        {caseHearings.length > 0
                          ? (caseHearings.every(h => h.completed) ? 'Hearing completed' : 'Hearing scheduled')
                          : 'Next hearing date'}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-10 text-muted-foreground text-sm">
              Select a date on the calendar to inspect scheduled hearings.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
