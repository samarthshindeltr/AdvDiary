"use client";
import { memo, useCallback } from 'react';
import { useOpenCase } from "@/components/case-navigation";
import { Phone, MessageCircle, ChevronRight } from 'lucide-react';
import type { Case } from '@/lib/types';
import { format, parseISO, isToday, isBefore, startOfDay } from 'date-fns';

export type CardType = 'overdue' | 'today' | 'active' | 'closed';

export function getCardType(
  c: Case,
  hearingDate = c.nextHearingDate,
  todayKey?: string
): CardType {
  if (c.status === 'Closed') return 'closed';
  if (!hearingDate) return 'active';
  if (todayKey && /^\d{4}-\d{2}-\d{2}$/.test(hearingDate)) {
    if (hearingDate === todayKey) return 'today';
    if (hearingDate < todayKey) return 'overdue';
    return 'active';
  }
  try {
    const d = parseISO(hearingDate);
    if (isToday(d)) return 'today';
    if (isBefore(d, startOfDay(new Date()))) return 'overdue';
  } catch {
    return 'active';
  }
  return 'active';
}

function toWhatsAppDigits(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

const borderColors: Record<CardType, string> = {
  overdue: 'bg-red-status',
  today: 'bg-amber-status',
  active: 'bg-green-status',
  closed: 'bg-slate-400',
};
const chipStyles: Record<CardType, string> = {
  overdue: 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300',
  today: 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
  active: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
  closed: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
};
const chipLabels: Record<CardType, string> = {
  overdue: 'Overdue',
  today: 'Today',
  active: 'Active',
  closed: 'Closed',
};

function CaseCardInner({
  caseData,
  hearingDate,
  showActions = true,
  todayKey,
  onOpen,
}: {
  caseData: Case;
  hearingDate?: string;
  showActions?: boolean;
  todayKey?: string;
  onOpen?: (id: string) => void;
}) {
  const openCaseDetail = useOpenCase();
  const effectiveHearingDate = hearingDate ?? caseData.nextHearingDate;
  const type = getCardType(caseData, effectiveHearingDate, todayKey);
  const dateLabel = effectiveHearingDate
    ? (() => {
        try {
          return format(parseISO(effectiveHearingDate), 'd MMM');
        } catch {
          return '';
        }
      })()
    : '';

  const openCase = useCallback(() => {
    if (onOpen) {
      onOpen(caseData.id);
    } else {
      openCaseDetail(caseData.id);
    }
  }, [onOpen, openCaseDetail, caseData.id]);

  const handleCall = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (caseData.clientPhone) window.open(`tel:${caseData.clientPhone}`);
  };
  const handleWA = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (caseData.clientPhone) {
      window.open(`https://wa.me/${toWhatsAppDigits(caseData.clientPhone)}`, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      onClick={openCase}
      className="surface-card case-card-hover flex overflow-hidden cursor-pointer"
    >
      <div className={`w-1.5 flex-shrink-0 ${borderColors[type]}`} />
      <div className="flex-1 min-w-0 p-3.5 pl-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[15px] font-semibold text-card-foreground truncate">{caseData.clientName}</div>
            {caseData.caseName && (
              <div className="text-xs font-medium text-foreground/80 truncate">{caseData.caseName}</div>
            )}
            <div className="text-xs text-muted-foreground mt-0.5 truncate">{caseData.caseNumber} · {caseData.court}</div>
          </div>
          {dateLabel && (
            <span className="shrink-0 text-[11px] text-muted-foreground font-medium">
              {type === 'overdue' ? `Was ${dateLabel}` : dateLabel}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between mt-3">
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${chipStyles[type]}`}>
            <span className={`w-1.5 h-1.5 rounded-full bg-current ${type === 'overdue' || type === 'today' ? 'status-dot-pulse' : ''}`} />
            {chipLabels[type]}
          </span>
          {caseData.stage && (
            <span className="text-[11px] text-muted-foreground truncate max-w-[120px]">{caseData.stage}</span>
          )}
        </div>

        {showActions && caseData.clientPhone && (
          <div className="flex gap-1.5 mt-3 pt-2.5 border-t border-border/60">
            <button onClick={handleCall} aria-label={`Call ${caseData.clientName}`} className="flex min-h-9 items-center gap-1.5 px-3 rounded-full border border-border bg-background text-xs font-medium text-muted-foreground hover:border-green-status hover:text-green-status transition-colors">
              <Phone className="w-[11px] h-[11px]" />Call
            </button>
            <button onClick={handleWA} aria-label={`WhatsApp ${caseData.clientName}`} className="flex min-h-9 items-center gap-1.5 px-3 rounded-full border border-border bg-background text-xs font-medium text-muted-foreground hover:border-[#25D366] hover:text-[#25D366] transition-colors">
              <MessageCircle className="w-[11px] h-[11px]" />WhatsApp
            </button>
            <button onClick={(e) => { e.stopPropagation(); openCase(); }} className="ml-auto flex min-h-9 items-center gap-1 px-3 rounded-full border border-border bg-background text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
              Open <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export const CaseCard = memo(CaseCardInner);
