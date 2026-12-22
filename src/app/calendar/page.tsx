"use client";
import { useDiaryDisplay } from "@/lib/use-diary-display";

import { useState, useMemo } from "react";
import { useDiaryDay } from "@/lib/use-diary-day";
import { useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { useOpenCase } from "@/components/case-navigation";
import { buildScheduledDateIndex, getScheduledCasesForDate } from "@/lib/docket";
import { downloadDailyHearingsPdf } from "@/lib/pdf";
import { toast } from "@/components/ui/toast";
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  getDay,
  addMonths,
  subMonths,
  addDays,
  subDays,
  isSameDay,
  parseISO,
} from "date-fns";
import {
  ChevronLeft,
  ChevronRight,
  Calendar as CalendarIcon,
  FileDown,
  Phone,
  MessageCircle,
  ExternalLink,
} from "lucide-react";

function toWhatsAppDigits(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}

export default function CalendarPage() {
  const diaryDay = useDiaryDay();
  const { offline, count: displayCount } = useDiaryDisplay();
  const { diaryVerified, hearings, cases } = useStore();
  const { displayName, user } = useAuth();
  const openCaseDetail = useOpenCase();

  const [currentMonth, setCurrentMonth] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [generatingPdf, setGeneratingPdf] = useState(false);

  const monthStart = startOfMonth(currentMonth);
  const monthEnd = endOfMonth(currentMonth);
  const days = eachDayOfInterval({ start: monthStart, end: monthEnd });
  const startPadding = getDay(monthStart);

  const selectedDateKey = format(selectedDate, "yyyy-MM-dd");

  const dateIndex = useMemo(
    () => buildScheduledDateIndex(cases, hearings, diaryDay),
    [cases, hearings, diaryDay]
  );

  const { caseIdsByDate, overdueDates } = dateIndex;
  const selectedCases = useMemo(
    () => getScheduledCasesForDate(cases, hearings, selectedDateKey, dateIndex),
    [cases, hearings, selectedDateKey, dateIndex]
  );

  const selectDateAndSyncMonth = (nextDate: Date) => {
    setSelectedDate(nextDate);
    if (
      nextDate.getFullYear() !== currentMonth.getFullYear() ||
      nextDate.getMonth() !== currentMonth.getMonth()
    ) {
      setCurrentMonth(startOfMonth(nextDate));
    }
  };

  const handleDatePickerChange = (raw: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return;
    const parsed = parseISO(raw);
    if (Number.isNaN(parsed.getTime())) return;
    selectDateAndSyncMonth(parsed);
  };

  const stepSelectedDay = (delta: -1 | 1) => {
    const next = delta < 0 ? subDays(selectedDate, 1) : addDays(selectedDate, 1);
    selectDateAndSyncMonth(next);
  };

  const handleDownloadPdf = async () => {
    if (generatingPdf) return;
    if (selectedCases.length === 0) {
      toast.add({
        type: "error",
        title: "No hearings to export",
        description: diaryVerified ? "No hearings scheduled for this date." : offline ? "No saved hearings for this date." : "Schedule incomplete. Verify this date before exporting.",
      });
      return;
    }

    setGeneratingPdf(true);
    try {
      const { filename, pageCount } = await downloadDailyHearingsPdf({
        dateKey: selectedDateKey,
        entries: selectedCases,
        unverified: !diaryVerified,
        advocateName: displayName || user?.displayName || undefined,
      });
      toast.add({
        type: "success",
        title: "PDF Downloaded",
        description: `${filename} (${selectedCases.length} ${
          selectedCases.length === 1 ? "hearing" : "hearings"
        }, ${pageCount} ${pageCount === 1 ? "page" : "pages"})`,
      });
    } catch (error: unknown) {
      toast.add({
        type: "error",
        title: "Could not generate PDF",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setGeneratingPdf(false);
    }
  };

  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const currentYear = currentMonth.getFullYear();
  const minYear = Math.min(2015, currentYear);
  const maxYear = Math.max(2040, currentYear);
  const yearOptions = Array.from({ length: maxYear - minYear + 1 }, (_, i) => minYear + i);
  const selectedDateFormatted = format(selectedDate, "EEEE, d MMMM yyyy");

  return (
    <div className="page-enter">
      {/* Header + Date Picker & PDF Export Controls */}
      <div className="px-4 pt-5 pb-4 lg:px-0 lg:pt-0 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">Calendar</h1>
          <p className="text-[13px] text-muted-foreground mt-0.5">
            Select any date to inspect scheduled hearings or download a court cause list PDF
          </p>
        </div>

        <div className="surface-card p-2.5 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground px-1">
            <CalendarIcon className="size-3.5 text-navy-700 dark:text-sky-400" />
            <span className="sr-only sm:not-sr-only">Report Date</span>
            <input
              type="date"
              aria-label="Select date for calendar and PDF report"
              value={selectedDateKey}
              onChange={(e) => handleDatePickerChange(e.target.value)}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none focus:border-navy-700"
            />
          </label>

          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={generatingPdf}
            aria-label="Download PDF"
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-all active:scale-[0.98] disabled:opacity-60 ${
              selectedCases.length > 0
                ? "bg-navy-900 dark:bg-navy-600 text-white shadow-sm hover:bg-navy-800 dark:hover:bg-navy-700"
                : "border border-border bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            <FileDown className="size-3.5" />
            <span>{generatingPdf ? "Generating PDF…" : "Download PDF"}</span>
          </button>
        </div>
      </div>

      <div className="px-4 lg:px-0 pb-8 lg:grid lg:grid-cols-[1.15fr_0.85fr] lg:gap-6 lg:items-start space-y-5 lg:space-y-0">
        {/* Monthly Calendar Card */}
        <div className="surface-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentMonth(subMonths(currentMonth, 1))}
                aria-label="Previous month"
                className="flex size-9 items-center justify-center rounded-xl border border-border hover:bg-muted transition-colors"
              >
                <ChevronLeft className="w-4 h-4 text-foreground" />
              </button>
              <button
                type="button"
                onClick={() => setCurrentMonth(addMonths(currentMonth, 1))}
                aria-label="Next month"
                className="flex size-9 items-center justify-center rounded-xl border border-border hover:bg-muted transition-colors"
              >
                <ChevronRight className="w-4 h-4 text-foreground" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <select
                aria-label="Select month"
                value={currentMonth.getMonth()}
                onChange={(e) => setCurrentMonth(new Date(currentMonth.getFullYear(), Number(e.target.value), 1))}
                className="h-9 rounded-xl border border-border bg-background px-2 text-xs sm:text-sm font-bold text-foreground outline-none focus:border-navy-700"
              >
                {monthNames.map((m, idx) => (
                  <option key={m} value={idx}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                aria-label="Select year"
                value={currentMonth.getFullYear()}
                onChange={(e) => setCurrentMonth(new Date(Number(e.target.value), currentMonth.getMonth(), 1))}
                className="h-9 rounded-xl border border-border bg-background px-2 text-xs sm:text-sm font-bold text-foreground outline-none focus:border-navy-700"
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
              onClick={() => selectDateAndSyncMonth(new Date())}
              className="rounded-xl border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
            >
              Today
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1">
            {weekdays.map((d) => (
              <div
                key={d}
                className="text-center text-[11px] font-semibold text-muted-foreground py-1.5"
              >
                {d}
              </div>
            ))}
            {Array.from({ length: startPadding }).map((_, i) => (
              <div key={`pad-${i}`} />
            ))}
            {days.map((day) => {
              const key = format(day, "yyyy-MM-dd");
              const count = caseIdsByDate.get(key)?.size ?? 0;
              const isSelected = isSameDay(day, selectedDate);
              const isTodayDate = isSameDay(day, diaryDay);
              const hasOverdue = overdueDates.has(key);

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => selectDateAndSyncMonth(day)}
                  aria-label={`${format(day, "d MMMM yyyy")}${
                    count > 0 ? `, ${count} scheduled` : ""
                  }`}
                  aria-pressed={isSelected}
                  className={`relative flex min-h-12 flex-col items-center justify-between py-1.5 px-1 rounded-xl border transition-all ${
                    isSelected
                      ? "border-navy-900 bg-navy-900 text-white shadow-sm dark:border-sky-400 dark:bg-navy-600 dark:text-white ring-2 ring-navy-900/20 dark:ring-sky-400/25"
                      : isTodayDate
                        ? "border-amber-500/40 bg-gold-400/15 text-amber-700 dark:text-amber-300 font-semibold"
                        : "border-transparent hover:bg-muted"
                  }`}
                >
                  <span
                    className={`text-[13px] font-medium ${
                      !isSelected && !isTodayDate ? "text-card-foreground" : ""
                    }`}
                  >
                    {format(day, "d")}
                  </span>

                  {count > 0 ? (
                    <span
                      className={`mt-0.5 inline-flex min-w-5 h-4 items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none ${
                        isSelected
                          ? "bg-white text-navy-900"
                          : hasOverdue
                            ? "bg-red-500/15 text-red-700 dark:text-red-300"
                            : "bg-navy-900/10 text-navy-900 dark:bg-sky-400/20 dark:text-sky-300"
                      }`}
                    >
                      {count}
                    </span>
                  ) : (
                    <span className="mt-0.5 h-4" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Date Cases & Daily Report Panel */}
        <div className="surface-card p-4 space-y-3.5">
          {/* Date Header + Prev/Next Date Navigation */}
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
            <button
              type="button"
              onClick={() => stepSelectedDay(-1)}
              aria-label="Previous day"
              className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border hover:bg-muted transition-colors"
            >
              <ChevronLeft className="size-4 text-foreground" />
            </button>

            <div className="min-w-0 text-center">
              <div className="text-xs font-bold text-foreground uppercase tracking-wider truncate">
                {selectedDateFormatted}
              </div>
              <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-semibold text-foreground">
                {diaryVerified ? "Total Hearings" : offline ? "Saved hearings" : "Hearings shown (schedule unconfirmed)"}: {displayCount(selectedCases.length)}
              </div>
            </div>

            <button
              type="button"
              onClick={() => stepSelectedDay(1)}
              aria-label="Next day"
              className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border hover:bg-muted transition-colors"
            >
              <ChevronRight className="size-4 text-foreground" />
            </button>
          </div>

          {selectedCases.length === 0 ? (
            <div className="text-center py-10 px-4 text-muted-foreground space-y-2">
              <div className="text-3xl">📅</div>
              <div className="text-sm font-semibold text-foreground">
                {diaryVerified ? "No hearings scheduled for this date." : offline ? "No hearings saved for this date." : "Unable to confirm this date. Check your saved list."}
              </div>
              <p className="text-xs">
                Use the arrows or date picker above to inspect another date.
              </p>
            </div>
          ) : (
            <div className="motion-stagger space-y-3">
              {selectedCases.map(({ caseData: c, hearings: caseHearings }) => {
                const isCompleted =
                  caseHearings.length > 0 && caseHearings.every((h) => h.completed);
                const noteText =
                  caseHearings.map((h) => h.notes?.trim()).find(Boolean) || c.notes?.trim();

                return (
                  <div
                    key={c.id}
                    onClick={() => openCaseDetail(c.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openCaseDetail(c.id);
                      }
                    }}
                    className="surface-card case-card-hover p-3.5 cursor-pointer space-y-2"
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-semibold text-card-foreground truncate">
                          {c.clientName}
                        </div>
                        {c.caseName && (
                          <div className="text-xs font-medium text-foreground/80 truncate">
                            {c.caseName}
                          </div>
                        )}
                        <div className="text-xs text-muted-foreground truncate mt-0.5">
                          {c.caseNumber} · {c.court}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold flex-shrink-0 ${
                          c.status === "Closed" || isCompleted
                            ? "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                            : "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        {isCompleted ? "Completed" : c.status}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      <span>Hearing: {format(selectedDate, "d MMM yyyy")}</span>
                      {c.caseType && <span>· {c.caseType}</span>}
                      {c.stage && <span>· {c.stage}</span>}
                    </div>

                    {c.oppositeParty && (
                      <div className="text-xs text-muted-foreground truncate">
                        vs. {c.oppositeParty}
                      </div>
                    )}

                    {noteText && (
                      <div className="text-xs text-muted-foreground line-clamp-2 border-t border-border/60 pt-2">
                        {noteText}
                      </div>
                    )}

                    <div
                      className="flex flex-wrap items-center gap-1.5 pt-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {c.clientPhone && (
                        <>
                          <a
                            href={`tel:${c.clientPhone}`}
                            aria-label={`Call ${c.clientName}`}
                            className="inline-flex min-h-8 items-center gap-1 rounded-full border border-border bg-background px-2.5 text-[11px] font-medium text-muted-foreground hover:border-green-status hover:text-green-status transition-colors"
                          >
                            <Phone className="size-3" />
                            {c.clientPhone}
                          </a>
                          <a
                            href={`https://wa.me/${toWhatsAppDigits(c.clientPhone)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`WhatsApp ${c.clientName}`}
                            className="inline-flex min-h-8 items-center gap-1 rounded-full border border-border bg-background px-2.5 text-[11px] font-medium text-muted-foreground hover:border-[#25D366] hover:text-[#25D366] transition-colors"
                          >
                            <MessageCircle className="size-3" />
                            WhatsApp
                          </a>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => openCaseDetail(c.id)}
                        className="ml-auto inline-flex min-h-8 items-center gap-1 rounded-full border border-border bg-background px-2.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                      >
                        Details <ExternalLink className="size-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
