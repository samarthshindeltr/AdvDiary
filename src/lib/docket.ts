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
 * Dynamically group active cases into Today, Tomorrow, Upcoming (beyond tomorrow),
 * Next 7 Days, and Overdue while deduplicating by (caseId, date) so no date is mixed or counted twice.
 */
export function buildDocketSummary(cases: Case[], hearings: Hearing[]): DocketSummary {
  const todayStart = startOfDay(new Date());
  const tomorrowStart = addDays(todayStart, 1);
  const sevenDaysEnd = addDays(todayStart, 7);

  const datesByCase = new Map<string, Set<string>>();
  for (const hearing of hearings) {
    if (hearing.completed || !hearing.date) continue;
    const dates = datesByCase.get(hearing.caseId) ?? new Set<string>();
    dates.add(hearing.date);
    datesByCase.set(hearing.caseId, dates);
  }

  const today: DocketItem[] = [];
  const tomorrow: DocketItem[] = [];
  const upcoming: DocketItem[] = [];
  const next7Days: DocketItem[] = [];
  const laterIn7Days: DocketItem[] = [];
  const overdue: DocketItem[] = [];

  for (const c of cases) {
    if (c.deletedAt || c.status === "Closed") continue;
    const dates = new Set<string>(datesByCase.get(c.id));
    if (c.nextHearingDate) dates.add(c.nextHearingDate);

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
export function buildScheduledDateIndex(cases: Case[], hearings: Hearing[]): ScheduledDateIndex {
  const activeCasesById = new Map<string, Case>();
  for (const c of cases) {
    if (!c.deletedAt) activeCasesById.set(c.id, c);
  }

  const hearingsByDate = new Map<string, Hearing[]>();
  const caseIdsByDate = new Map<string, Set<string>>();
  const overdueDates = new Set<string>();
  const todayStart = startOfDay(new Date());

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
  dateKey: string
): ScheduledDateCase[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return [];
  const { caseIdsByDate, hearingsByDate } = buildScheduledDateIndex(cases, hearings);
  const activeCasesById = new Map<string, Case>();
  for (const c of cases) {
    if (!c.deletedAt) activeCasesById.set(c.id, c);
  }

  const caseIds = caseIdsByDate.get(dateKey);
  if (!caseIds || caseIds.size === 0) return [];

  const dateHearings = hearingsByDate.get(dateKey) ?? [];
  return [...caseIds]
    .flatMap((caseId) => {
      const caseData = activeCasesById.get(caseId);
      if (!caseData) return [];
      return [
        {
          caseData,
          hearings: dateHearings.filter((h) => h.caseId === caseId),
        },
      ];
    })
    .sort((a, b) => a.caseData.clientName.localeCompare(b.caseData.clientName));
}
