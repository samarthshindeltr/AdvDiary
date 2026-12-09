import type { Case, Hearing } from './types';
import { format, addDays, subDays } from 'date-fns';

export const GUEST_CASES_KEY = 'advdiary-guest-cases-v1';
export const GUEST_HEARINGS_KEY = 'advdiary-guest-hearings-v1';
export const GUEST_INIT_KEY = 'advdiary-guest-initialized-v1';

/** Build realistic sample cases and hearings relative to today's date for first-time Guest Mode. */
export function createSampleGuestData(): { cases: Case[]; hearings: Hearing[] } {
  const now = new Date();
  const isoNow = now.toISOString();
  const fmt = (d: Date) => format(d, 'yyyy-MM-dd');

  const dTomorrow = fmt(addDays(now, 1));
  const dToday = fmt(now);
  const dUpcoming1 = fmt(addDays(now, 3));
  const dUpcoming2 = fmt(addDays(now, 6));
  const dPastClosed = fmt(subDays(now, 14));

  const cases: Case[] = [
    {
      id: 'demo-case-1',
      clientName: 'Rajesh Kumar Sharma',
      caseNumber: 'CWP/4521/2024',
      court: 'High Court, Bombay',
      status: 'Active',
      clientPhone: '+91 98765 43210',
      caseType: 'Civil Writ',
      oppositeParty: 'State of Maharashtra',
      cnrNumber: 'MHBM010004521024',
      stage: 'Arguments',
      fee: 75000,
      feesPaid: 45000,
      notes: 'Written submissions prepared. Verify annexure pagination before final hearing.',
      nextHearingDate: dToday,
      ownerId: 'guest',
      members: {},
      memberIds: [],
      createdAt: isoNow,
      updatedAt: isoNow,
      deletedAt: null,
    },
    {
      id: 'demo-case-2',
      clientName: 'Sunil Patil Contractors',
      caseNumber: 'CS/1102/2024',
      court: 'District Court, Nagpur',
      status: 'Active',
      clientPhone: '+91 98220 11450',
      caseType: 'Civil Suit',
      oppositeParty: 'Municipal Corporation, Nagpur',
      cnrNumber: 'MHNG010001102024',
      stage: 'Evidence',
      fee: 50000,
      feesPaid: 20000,
      notes: 'Examine witness PW-2 and produce certified contract copy.',
      nextHearingDate: dTomorrow,
      ownerId: 'guest',
      members: {},
      memberIds: [],
      createdAt: isoNow,
      updatedAt: isoNow,
      deletedAt: null,
    },
    {
      id: 'demo-case-3',
      clientName: 'Anita Deshmukh',
      caseNumber: 'FA/209/2025',
      court: 'Family Court, Pune',
      status: 'Active',
      clientPhone: '+91 97654 88210',
      caseType: 'Family',
      oppositeParty: 'Vikram Deshmukh',
      cnrNumber: 'MHPU030002092025',
      stage: 'Mediation',
      fee: 35000,
      feesPaid: 35000,
      notes: 'Mediation settlement draft shared with opposing counsel.',
      nextHearingDate: dUpcoming1,
      ownerId: 'guest',
      members: {},
      memberIds: [],
      createdAt: isoNow,
      updatedAt: isoNow,
      deletedAt: null,
    },
    {
      id: 'demo-case-4',
      clientName: 'Meera Logistics Pvt. Ltd.',
      caseNumber: 'CC/881/2025',
      court: 'Sessions Court, Thane',
      status: 'Active',
      clientPhone: '+91 99201 33412',
      caseType: 'Consumer',
      oppositeParty: 'Apex Freight Carriers',
      stage: 'Summons',
      fee: 40000,
      feesPaid: 0,
      notes: 'Track summons service report.',
      nextHearingDate: dUpcoming2,
      ownerId: 'guest',
      members: {},
      memberIds: [],
      createdAt: isoNow,
      updatedAt: isoNow,
      deletedAt: null,
    },
    {
      id: 'demo-case-5',
      clientName: 'Prakash Kulkarni',
      caseNumber: 'CRA/144/2023',
      court: 'District Court, Nashik',
      status: 'Closed',
      clientPhone: '+91 94222 77890',
      caseType: 'Criminal Appeal',
      oppositeParty: 'State of Maharashtra',
      stage: 'Disposed',
      fee: 60000,
      feesPaid: 60000,
      notes: 'Appeal allowed; certified copy of final order delivered to client.',
      nextHearingDate: null,
      ownerId: 'guest',
      members: {},
      memberIds: [],
      createdAt: isoNow,
      updatedAt: isoNow,
      deletedAt: null,
    },
  ];

  const hearings: Hearing[] = [
    {
      id: 'demo-h-1',
      caseId: 'demo-case-1',
      date: dToday,
      notes: 'Final arguments before Division Bench.',
      completed: false,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: 'demo-h-2',
      caseId: 'demo-case-2',
      date: dTomorrow,
      notes: 'Cross-examination of plaintiff witness.',
      completed: false,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: 'demo-h-3',
      caseId: 'demo-case-3',
      date: dUpcoming1,
      notes: 'Joint mediation appearance.',
      completed: false,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: 'demo-h-4',
      caseId: 'demo-case-4',
      date: dUpcoming2,
      notes: 'Return of summons.',
      completed: false,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: 'demo-h-5',
      caseId: 'demo-case-5',
      date: dPastClosed,
      notes: 'Judgment pronounced.',
      result: 'Appeal allowed',
      completed: true,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
  ];

  return { cases, hearings };
}
