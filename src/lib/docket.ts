import { addDays, isAfter, isBefore, isSameDay, parseISO, startOfDay } from "date-fns";
import type { Case, Hearing } from "./types";

export interface DocketItem {
  c: Case;
  date: string;
}

export interface DocketSummary {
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

  return { today, tomorrow, upcoming, next7Days, laterIn7Days, overdue };
}
