"use client";

import { useState, useMemo } from "react";
import {
  format,
  parseISO,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  getDay,
  addMonths,
  subMonths,
  isSameDay,
} from "date-fns";
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from "lucide-react";

function parseValidDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = parseISO(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function DateCalendarPicker({
  id,
  value,
  onChange,
  placeholder = "Select hearing date",
  allowClear = false,
  hasError = false,
  defaultOpen = false,
}: {
  id?: string;
  value: string;
  onChange: (nextDate: string) => void;
  placeholder?: string;
  allowClear?: boolean;
  hasError?: boolean;
  defaultOpen?: boolean;
}) {
  const selectedDate = useMemo(() => parseValidDate(value), [value]);
  const [open, setOpen] = useState(defaultOpen);
  const [viewMonth, setViewMonth] = useState<Date>(() => selectedDate ?? new Date());

  const monthStart = startOfMonth(viewMonth);
  const monthEnd = endOfMonth(viewMonth);
  const days = eachDayOfInterval({ start: monthStart, end: monthEnd });
  const startPadding = getDay(monthStart);

  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const activeYear = viewMonth.getFullYear();
  const minYear = Math.min(2015, activeYear);
  const maxYear = Math.max(2040, activeYear);
  const yearOptions = Array.from({ length: maxYear - minYear + 1 }, (_, i) => minYear + i);

  const handleMonthSelect = (monthIndex: number) => {
    setViewMonth(new Date(viewMonth.getFullYear(), monthIndex, 1));
  };

  const handleYearSelect = (year: number) => {
    setViewMonth(new Date(year, viewMonth.getMonth(), 1));
  };

  const toggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        setViewMonth(selectedDate ?? new Date());
      }
      return next;
    });
  };

  const handleSelectDay = (day: Date) => {
    onChange(format(day, "yyyy-MM-dd"));
    setViewMonth(startOfMonth(day));
    setOpen(false);
  };

  const displayLabel = selectedDate ? format(selectedDate, "EEE, d MMM yyyy") : placeholder;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <button
          id={id}
          type="button"
          onClick={toggleOpen}
          aria-expanded={open}
          aria-haspopup="dialog"
          className={`flex w-full items-center justify-between gap-2 px-3.5 py-2.5 border-[1.5px] rounded-[10px] text-[14px] bg-card outline-none transition-colors text-left focus:border-navy-700 ${
            hasError ? "border-red-status" : open ? "border-navy-700 dark:border-sky-400" : "border-border"
          }`}
        >
          <span className={selectedDate ? "text-card-foreground font-medium" : "text-muted-foreground"}>
            {displayLabel}
          </span>
          <CalendarIcon className="size-4 shrink-0 text-muted-foreground" />
        </button>

        {allowClear && value && (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label="Clear selected date"
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-[10px] border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            title="Clear date"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {open && (
        <div
          role="dialog"
          aria-label="Choose date"
          className="rounded-xl border border-border bg-card p-3 shadow-md"
        >
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setViewMonth(subMonths(viewMonth, 1))}
                aria-label="Previous month"
                className="flex size-8 items-center justify-center rounded-lg border border-border hover:bg-muted transition-colors"
              >
                <ChevronLeft className="size-4 text-foreground" />
              </button>
              <button
                type="button"
                onClick={() => setViewMonth(addMonths(viewMonth, 1))}
                aria-label="Next month"
                className="flex size-8 items-center justify-center rounded-lg border border-border hover:bg-muted transition-colors"
              >
                <ChevronRight className="size-4 text-foreground" />
              </button>
            </div>

            <div className="flex items-center gap-1 min-w-0">
              <select
                aria-label="Select calendar month"
                value={viewMonth.getMonth()}
                onChange={(e) => handleMonthSelect(Number(e.target.value))}
                className="h-8 rounded-lg border border-border bg-background px-1.5 text-xs font-bold text-foreground outline-none focus:border-navy-700"
              >
                {monthNames.map((m, idx) => (
                  <option key={m} value={idx}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                aria-label="Select calendar year"
                value={viewMonth.getFullYear()}
                onChange={(e) => handleYearSelect(Number(e.target.value))}
                className="h-8 rounded-lg border border-border bg-background px-1.5 text-xs font-bold text-foreground outline-none focus:border-navy-700"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => handleSelectDay(new Date())}
              className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted transition-colors"
            >
              Today
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {["S", "M", "T", "W", "T", "F", "S"].map((w, i) => (
              <div key={i} className="py-1 text-[10px] font-semibold text-muted-foreground">
                {w}
              </div>
            ))}
            {Array.from({ length: startPadding }).map((_, i) => (
              <div key={`pad-${i}`} />
            ))}
            {days.map((day) => {
              const key = format(day, "yyyy-MM-dd");
              const isSelected = Boolean(selectedDate && isSameDay(day, selectedDate));
              const isTodayDate = isSameDay(day, new Date());

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleSelectDay(day)}
                  aria-label={format(day, "d MMMM yyyy")}
                  aria-pressed={isSelected}
                  className={`flex h-9 w-full items-center justify-center rounded-lg text-xs font-medium transition-colors ${
                    isSelected
                      ? "bg-navy-900 text-white font-semibold shadow-sm dark:bg-navy-600 dark:text-white"
                      : isTodayDate
                        ? "border border-amber-500/40 bg-gold-400/15 text-amber-700 dark:text-amber-300 font-semibold"
                        : "text-card-foreground hover:bg-muted"
                  }`}
                >
                  {format(day, "d")}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
