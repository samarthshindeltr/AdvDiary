import { addDays, isAfter, isBefore, isSameDay, parseISO, startOfDay } from "date-fns";
import type { Case, Hearing } from "./types";

export interface DocketItem {
  c: Case;
  date: string;
}

export interface DocketSummary {
  all: DocketItem[];
  today: DocketItem[];
  tomorrow: DocketItem[];
  upcoming: DocketItem[];
  next7Days: DocketItem[];
  laterIn7Days: DocketItem[];
  overdue: DocketItem[];
}

/**
 * Collect the deduplicated set of scheduled YYYY-MM-DD dates for an active,
 * non-deleted case from both incomplete canonical hearings and legacy nextHearingDate.
 */
function collectActiveCaseScheduledDates(
  cases: Case[],
  hearings: Hearing[]
): Map<Case, Set<string>> {
  const datesByCase = new Map<string, Set<string>>();
  for (const hearing of hearings) {
    if (hearing.completed || !hearing.date) continue;
    const dates = datesByCase.get(hearing.caseId) ?? new Set<string>();
    dates.add(hearing.date);
    datesByCase.set(hearing.caseId, dates);
  }

  const result = new Map<Case, Set<string>>();
  for (const c of cases) {
    if (c.deletedAt || c.status === "Closed") continue;
    const dates = new Set<string>(datesByCase.get(c.id));
    if (c.nextHearingDate) dates.add(c.nextHearingDate);
    result.set(c, dates);
  }
  return result;
}

/**
 * Count unique active, non-deleted cases scheduled for a specific YYYY-MM-DD date key.
 * Uses the exact same case eligibility and deduplication rules as /today and /tomorrow.
 */
export function countScheduledCasesForDateKey(
  cases: Case[],
  hearings: Hearing[],
  dateKey: string
): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return 0;
  const scheduledByCase = collectActiveCaseScheduledDates(cases, hearings);
  let count = 0;
  for (const dates of scheduledByCase.values()) {
    if (dates.has(dateKey)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Dynamically group active cases into Today, Tomorrow, Upcoming (beyond tomorrow),
 * Next 7 Days, and Overdue while deduplicating by (caseId, date) so no date is mixed or counted twice.
 */
export function buildDocketSummary(
  cases: Case[],
  hearings: Hearing[],
  referenceDate: Date = new Date()
): DocketSummary {
  const todayStart = startOfDay(referenceDate);
  const tomorrowStart = addDays(todayStart, 1);
  const sevenDaysEnd = addDays(todayStart, 7);

  const scheduledByCase = collectActiveCaseScheduledDates(cases, hearings);

  const today: DocketItem[] = [];
  const tomorrow: DocketItem[] = [];
  const upcoming: DocketItem[] = [];
  const next7Days: DocketItem[] = [];
  const laterIn7Days: DocketItem[] = [];
  const overdue: DocketItem[] = [];

  for (const [c, dates] of scheduledByCase.entries()) {
    for (const date of dates) {
      let parsed: Date;
      try {
        parsed = startOfDay(parseISO(date));
        if (Number.isNaN(parsed.getTime())) continue;
      } catch {
        continue;
      }

      const item: DocketItem = { c, date };
      if (isBefore(parsed, todayStart)) {
        overdue.push(item);
      } else if (isSameDay(parsed, todayStart)) {
        today.push(item);
      } else if (isSameDay(parsed, tomorrowStart)) {
        tomorrow.push(item);
        next7Days.push(item);
      } else if (isAfter(parsed, tomorrowStart)) {
        upcoming.push(item);
        if (!isAfter(parsed, sevenDaysEnd)) {
          laterIn7Days.push(item);
          next7Days.push(item);
        }
      }
    }
  }

  const sortByDateThenClient = (a: DocketItem, b: DocketItem) =>
    a.date.localeCompare(b.date) || a.c.clientName.localeCompare(b.c.clientName);

  today.sort(sortByDateThenClient);
  tomorrow.sort(sortByDateThenClient);
  upcoming.sort(sortByDateThenClient);
  next7Days.sort(sortByDateThenClient);
  laterIn7Days.sort(sortByDateThenClient);
  overdue.sort(sortByDateThenClient);

  const all = [...overdue, ...today, ...tomorrow, ...upcoming].sort(sortByDateThenClient);

  return { all, today, tomorrow, upcoming, next7Days, laterIn7Days, overdue };
}

export interface ScheduledDateCase {
  caseData: Case;
  hearings: Hearing[];
}

export interface ScheduledDateIndex {
  caseIdsByDate: Map<string, Set<string>>;
  hearingsByDate: Map<string, Hearing[]>;
  overdueDates: Set<string>;
}

/**
 * Index non-deleted cases and hearings by YYYY-MM-DD date string for calendar and PDF views,
 * ensuring each case is deduplicated per date and soft-deleted cases are excluded.
 */
export function buildScheduledDateIndex(cases: Case[], hearings: Hearing[], referenceDate = new Date()): ScheduledDateIndex {
  const activeCasesById = new Map<string, Case>();
  for (const c of cases) {
    if (!c.deletedAt) activeCasesById.set(c.id, c);
  }

  const hearingsByDate = new Map<string, Hearing[]>();
  const caseIdsByDate = new Map<string, Set<string>>();
  const overdueDates = new Set<string>();
  const todayStart = startOfDay(referenceDate);

  for (const h of hearings) {
    if (!h.date || !activeCasesById.has(h.caseId)) continue;
    const list = hearingsByDate.get(h.date) ?? [];
    list.push(h);
    hearingsByDate.set(h.date, list);

    const ids = caseIdsByDate.get(h.date) ?? new Set<string>();
    ids.add(h.caseId);
    caseIdsByDate.set(h.date, ids);

    if (!h.completed) {
      try {
        const parsed = startOfDay(parseISO(h.date));
        if (!Number.isNaN(parsed.getTime()) && isBefore(parsed, todayStart)) {
          overdueDates.add(h.date);
        }
      } catch {
        // Ignore malformed legacy date strings
      }
    }
  }

  for (const c of activeCasesById.values()) {
    if (!c.nextHearingDate) continue;
    const ids = caseIdsByDate.get(c.nextHearingDate) ?? new Set<string>();
    ids.add(c.id);
    caseIdsByDate.set(c.nextHearingDate, ids);

    if (c.status !== "Closed") {
      try {
        const parsed = startOfDay(parseISO(c.nextHearingDate));
        if (!Number.isNaN(parsed.getTime()) && isBefore(parsed, todayStart)) {
          overdueDates.add(c.nextHearingDate);
        }
      } catch {
        // Ignore malformed legacy date strings
      }
    }
  }

  return { caseIdsByDate, hearingsByDate, overdueDates };
}

/** Return all non-deleted cases scheduled on a specific YYYY-MM-DD date without mixing other dates. */
export function getScheduledCasesForDate(
  cases: Case[],
  hearings: Hearing[],
  dateKey: string,
  index?: ScheduledDateIndex
): ScheduledDateCase[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return [];
  const { caseIdsByDate, hearingsByDate } = index ?? buildScheduledDateIndex(cases, hearings);
  const activeCasesById = new Map<string, Case>();
  for (const c of cases) {
    if (!c.deletedAt) activeCasesById.set(c.id, c);
  }

  const caseIds = caseIdsByDate.get(dateKey);
  if (!caseIds || caseIds.size === 0) return [];

  const byCase = new Map<string, Hearing[]>();
  for (const hearing of hearingsByDate.get(dateKey) ?? []) {
    const group = byCase.get(hearing.caseId) ?? [];
    group.push(hearing);
    byCase.set(hearing.caseId, group);
  }
  return [...caseIds]
    .flatMap((caseId) => {
      const caseData = activeCasesById.get(caseId);
      if (!caseData) return [];
      return [
        {
          caseData,
          hearings: byCase.get(caseId) ?? [],
        },
      ];
    })
    .sort((a, b) => a.caseData.clientName.localeCompare(b.caseData.clientName));
}
