"use client";
import Link from 'next/link';
import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { format, parseISO } from 'date-fns';
import { useStore } from '@/lib/store';
import { CaseCard, getCardType } from '@/components/case-card';
import {
  Plus, Search, Phone, MessageCircle, ChevronLeft, ChevronRight,
} from 'lucide-react';

const PAGE_SIZE = 50;

function toWhatsAppDigits(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  return digits.length === 10 ? `91${digits}` : digits;
}

export default function CasesPage() {
  const { cases } = useStore();
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'closed'>('all');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    let list = cases;
    if (filter === 'active') list = list.filter(c => c.status === 'Active');
    if (filter === 'closed') list = list.filter(c => c.status === 'Closed');
    if (search.trim()) {
      const q = search.trim().toLocaleLowerCase();
      const phoneQuery = search.replace(/\D/g, '');
      list = list.filter(c => [
        c.clientName,
        c.caseName,
        c.caseNumber,
        c.court,
        c.oppositeParty,
        c.cnrNumber,
      ].some(value => value?.toLocaleLowerCase().includes(q)) ||
        Boolean(phoneQuery && c.clientPhone?.replace(/\D/g, '').includes(phoneQuery)));
    }
    const today = format(new Date(), 'yyyy-MM-dd');
    return [...list].sort((a, b) => {
      const aDate = a.nextHearingDate;
      const bDate = b.nextHearingDate;
      if (!aDate && !bDate) return b.createdAt.localeCompare(a.createdAt);
      if (!aDate) return 1;
      if (!bDate) return -1;

      const aUpcoming = aDate >= today;
      const bUpcoming = bDate >= today;
      if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
      return aUpcoming ? aDate.localeCompare(bDate) : bDate.localeCompare(aDate);
    });
  }, [cases, filter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * PAGE_SIZE;
  const visibleCases = useMemo(
    () => filtered.slice(startIndex, startIndex + PAGE_SIZE),
    [filtered, startIndex]
  );
  const hasPagination = filtered.length > PAGE_SIZE;

  const tabs: { key: typeof filter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: cases.length },
    { key: 'active', label: 'Active', count: cases.filter(c => c.status === 'Active').length },
    { key: 'closed', label: 'Closed', count: cases.filter(c => c.status === 'Closed').length },
  ];

  return (
    <div className="page-enter">
      {/* Header (sticky on desktop so New Case stays accessible while scrolling) */}
      <div className="px-4 pt-5 pb-4 lg:sticky lg:top-3 lg:z-30 lg:mb-5 lg:rounded-2xl lg:border lg:border-border lg:bg-card/90 lg:px-5 lg:py-3.5 lg:shadow-sm lg:backdrop-blur-md flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">Case Register</h1>
          <p className="text-[13px] text-muted-foreground mt-0.5">{cases.length} total client cases</p>
        </div>
        <Link
          href="/new-case"
          className="hidden lg:inline-flex items-center gap-2 rounded-xl bg-navy-900 dark:bg-navy-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-navy-800 dark:hover:bg-navy-700 active:scale-[0.98]"
        >
          <Plus className="size-4" strokeWidth={2.5} />
          New Case
        </Link>
      </div>

      {/* Search & Filters */}
      <div className="px-4 lg:px-0 mb-4">
        <div className="surface-card p-3 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <input
              className="w-full pl-9 pr-3 py-2 bg-background border border-border rounded-xl text-sm placeholder:text-muted-foreground outline-none focus:border-navy-700 transition-colors"
              placeholder="Search name, phone, case no., opposite party, CNR…"
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(1); }}
            />
          </div>

          <div className="flex gap-1.5">
            {tabs.map(t => (
              <button
                key={t.key}
                onClick={() => { setFilter(t.key); setPage(1); }}
                className={`min-h-9 px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  filter === t.key
                    ? 'bg-navy-900 text-white dark:bg-navy-600 dark:text-white'
                    : 'bg-muted text-muted-foreground hover:bg-border'
                }`}
              >
                {t.label} ({t.count})
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Desktop Case Table */}
      <div className="hidden md:block px-4 lg:px-0 pb-6">
        {filtered.length > 0 ? (
          <div className="surface-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-border bg-muted/50 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    <th className="py-3.5 pl-4 pr-3">Client</th>
                    <th className="px-3 py-3.5">Case &amp; Court</th>
                    <th className="hidden lg:table-cell px-3 py-3.5">Type / Stage</th>
                    <th className="px-3 py-3.5">Next Hearing</th>
                    <th className="px-3 py-3.5">Status</th>
                    <th className="py-3.5 pl-3 pr-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-sm">
                  {visibleCases.map(c => {
                    const cardType = getCardType(c);
                    const nextDateLabel = c.nextHearingDate
                      ? (() => {
                          try {
                            return format(parseISO(c.nextHearingDate), 'd MMM yyyy');
                          } catch {
                            return c.nextHearingDate;
                          }
                        })()
                      : 'Not scheduled';

                    return (
                      <tr
                        key={c.id}
                        onClick={() => router.push(`/case/?id=${encodeURIComponent(c.id)}`)}
                        className="table-row-interactive cursor-pointer hover:bg-muted/45"
                      >
                        <td className="py-3.5 pl-4 pr-3 align-middle">
                          <div className="font-semibold text-foreground">{c.clientName}</div>
                          {c.caseName && (
                            <div className="text-xs font-medium text-foreground/80 truncate max-w-[200px]">{c.caseName}</div>
                          )}
                          {c.oppositeParty && (
                            <div className="text-xs text-muted-foreground truncate max-w-[200px]">vs. {c.oppositeParty}</div>
                          )}
                        </td>
                        <td className="px-3 py-3.5 align-middle">
                          <div className="font-medium text-foreground">{c.caseNumber}</div>
                          <div className="text-xs text-muted-foreground truncate max-w-[220px]">{c.court}</div>
                        </td>
                        <td className="hidden lg:table-cell px-3 py-3.5 align-middle">
                          <div className="flex flex-wrap gap-1">
                            {c.caseType && (
                              <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                                {c.caseType}
                              </span>
                            )}
                            {c.stage && (
                              <span className="rounded-md border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                                {c.stage}
                              </span>
                            )}
                            {!c.caseType && !c.stage && (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3.5 align-middle whitespace-nowrap">
                          <div className={`text-xs font-semibold ${
                            cardType === 'overdue'
                              ? 'text-red-status'
                              : cardType === 'today'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-foreground'
                          }`}>
                            {nextDateLabel}
                          </div>
                        </td>
                        <td className="px-3 py-3.5 align-middle">
                          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            c.status === 'Closed'
                              ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                              : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                          }`}>
                            <span className="size-1.5 rounded-full bg-current" />
                            {c.status}
                          </span>
                        </td>
                        <td className="py-3.5 pl-3 pr-4 align-middle text-right">
                          <div className="inline-flex items-center gap-1" onClick={e => e.stopPropagation()}>
                            {c.clientPhone && (
                              <>
                                <a
                                  href={`tel:${c.clientPhone}`}
                                  title={`Call ${c.clientName}`}
                                  className="inline-flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:border-green-status hover:text-green-status"
                                >
                                  <Phone className="size-3.5" />
                                </a>
                                <a
                                  href={`https://wa.me/${toWhatsAppDigits(c.clientPhone)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`WhatsApp ${c.clientName}`}
                                  className="inline-flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:border-[#25D366] hover:text-[#25D366]"
                                >
                                  <MessageCircle className="size-3.5" />
                                </a>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => router.push(`/case/?id=${encodeURIComponent(c.id)}`)}
                              title="Open case"
                              className="inline-flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                            >
                              <ChevronRight className="size-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="surface-card text-center py-16 text-muted-foreground">
            <div className="text-4xl mb-3">🔍</div>
            <div className="text-sm font-medium text-foreground">No cases found</div>
            <div className="text-xs mt-1">{search ? 'Try a different search or filter' : 'Click "New Case" to add your first case'}</div>
          </div>
        )}
      </div>

      {/* Mobile Case List */}
      <div className="md:hidden motion-stagger space-y-2.5 px-4 pb-6">
        {visibleCases.length > 0 ? visibleCases.map(c => <CaseCard key={c.id} caseData={c} showActions={false} />) : (
          <div className="surface-card text-center py-16 text-muted-foreground">
            <div className="text-4xl mb-3">🔍</div>
            <div className="text-sm font-medium text-foreground">No cases found</div>
            <div className="text-xs mt-1">{search ? 'Try a different search or filter' : 'Tap + to add your first case'}</div>
          </div>
        )}
      </div>

      {hasPagination && (
        <nav
          aria-label="Case register pagination"
          className="px-4 lg:px-0 pb-6 flex flex-wrap items-center justify-between gap-3"
        >
          <span className="text-xs text-muted-foreground">
            Showing {startIndex + 1}–{Math.min(startIndex + PAGE_SIZE, filtered.length)} of {filtered.length} cases
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage(Math.max(1, currentPage - 1))}
              disabled={currentPage <= 1}
              aria-label="Previous page"
              className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors disabled:opacity-50 disabled:pointer-events-none"
            >
              <ChevronLeft className="size-4" />
              <span>Previous</span>
            </button>
            <span className="px-2 text-xs font-semibold text-foreground" aria-live="polite">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
              disabled={currentPage >= totalPages}
              aria-label="Next page"
              className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors disabled:opacity-50 disabled:pointer-events-none"
            >
              <span>Next</span>
              <ChevronRight className="size-4" />
            </button>
          </div>
        </nav>
      )}

    </div>
  );
}
