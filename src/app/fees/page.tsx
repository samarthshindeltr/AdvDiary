"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useStore } from '@/lib/store';
import {
  formatINR,
  getCaseFeeSummary,
  getFeeSaveErrorMessage,
  hasActiveDirtyWorkspaceDrafts,
  isFeeDraftDirty,
  parseFeeInput,
  shouldWarnOnFeeRowOpen,
} from '@/lib/fees';
import { validateDecimalAmount } from '@/lib/validation';
import { hasRestoredFeeServerMismatch } from '@/lib/navigation-guard';
import { getWriteSuccessToastContent } from '@/lib/sync';
import { toast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useUnsavedNavigation } from '@/components/unsaved-navigation';
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, IndianRupee, Pencil, Search } from 'lucide-react';
import type { Case } from '@/lib/types';

const PAGE_SIZE = 50;

function getFeeSaveError(error: unknown): string {
  return getFeeSaveErrorMessage(error);
}

function FeeCaseCard({
  caseData,
  onOpen,
  onDirtyChange,
}: {
  caseData: Case;
  onOpen: () => void;
  onDirtyChange: (caseId: string, dirty: boolean) => void;
}) {
  const { updateCase } = useStore();
  const { getFeeDraft, setFeeDraft, clearFeeDraft } = useUnsavedNavigation();
  const [restoredDraft] = useState(() => getFeeDraft(caseData.id));
  const [agreed, setAgreed] = useState(() =>
    restoredDraft ? restoredDraft.agreedDraft : (caseData.fee?.toString() ?? '')
  );
  const [paid, setPaid] = useState(() =>
    restoredDraft ? restoredDraft.paidDraft : (caseData.feesPaid?.toString() ?? '')
  );
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(() => Boolean(restoredDraft));
  const [feeError, setFeeError] = useState('');
  const savingRef = useRef(false);
  const summary = getCaseFeeSummary(caseData);
  const activeDraft = getFeeDraft(caseData.id);
  const effectiveAgreed = editing || activeDraft ? agreed : (caseData.fee?.toString() ?? '');
  const effectivePaid = editing || activeDraft ? paid : (caseData.feesPaid?.toString() ?? '');
  const isDirty = isFeeDraftDirty(caseData.fee, caseData.feesPaid, effectiveAgreed, effectivePaid);
  const serverChangedSinceDraft = Boolean(
    isDirty &&
    activeDraft &&
    hasRestoredFeeServerMismatch(activeDraft, caseData.fee, caseData.feesPaid)
  );
  const inputClass = 'min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base text-foreground outline-none focus:border-navy-700';

  const syncDraft = (nextAgreed: string, nextPaid: string) => {
    if (isFeeDraftDirty(caseData.fee, caseData.feesPaid, nextAgreed, nextPaid)) {
      setFeeDraft(caseData.id, {
        agreedDraft: nextAgreed,
        paidDraft: nextPaid,
        baseFee: caseData.fee,
        baseFeesPaid: caseData.feesPaid,
      });
    } else {
      clearFeeDraft(caseData.id);
    }
  };

  useEffect(() => {
    onDirtyChange(caseData.id, isDirty);
  }, [caseData.id, isDirty, onDirtyChange]);

  useEffect(() => {
    return () => onDirtyChange(caseData.id, false);
  }, [caseData.id, onDirtyChange]);

  const save = async () => {
    if (savingRef.current || saving) return;
    const agreedErr = validateDecimalAmount(agreed, 'Agreed fees');
    const paidErr = validateDecimalAmount(paid, 'Fees paid');
    if (agreedErr || paidErr) {
      setFeeError(agreedErr || paidErr || 'Enter valid numeric amounts.');
      return;
    }
    const fee = parseFeeInput(agreed);
    const feesPaid = parseFeeInput(paid);
    if ((agreed.trim() && fee === undefined) || (paid.trim() && feesPaid === undefined)) {
      setFeeError('Enter valid amounts of ₹1,000,000,000 or less.');
      return;
    }
    setFeeError('');
    savingRef.current = true;
    setSaving(true);
    try {
      const outcome = await updateCase(caseData.id, { fee, feesPaid });
      clearFeeDraft(caseData.id);
      setEditing(false);
      toast.add(getWriteSuccessToastContent('fees', outcome, caseData.clientName));
    } catch (error: unknown) {
      toast.add({ type: 'error', title: 'Could not save fees', description: getFeeSaveError(error) });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <article className="surface-card case-card-hover min-w-0 p-4 sm:p-5">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <button type="button" onClick={onOpen} className="group flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 text-left">
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-foreground">{caseData.clientName}</span>
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">{caseData.caseNumber} · {caseData.court}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-right">
            {isDirty && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                Unsaved draft
              </span>
            )}
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              !summary.hasFees
                ? 'bg-muted text-muted-foreground'
                : summary.status === 'paid'
                  ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300'
            }`}>
              {!summary.hasFees ? 'Not set' : summary.status === 'paid' ? 'Paid' : `${formatINR(summary.balance)} due`}
            </span>
            <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (editing) {
              setEditing(false);
              return;
            }
            const saved = getFeeDraft(caseData.id);
            setAgreed(saved ? saved.agreedDraft : (caseData.fee?.toString() ?? ''));
            setPaid(saved ? saved.paidDraft : (caseData.feesPaid?.toString() ?? ''));
            setEditing(true);
          }}
          aria-expanded={editing}
          className="ml-2 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl border border-border px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
        >
          <Pencil className="size-3" />
          {editing ? 'Close' : summary.hasFees ? 'Edit' : 'Add'}
        </button>
      </div>

      {!editing ? (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
            <span>Agreed: <strong className="text-foreground">{summary.hasFees ? formatINR(summary.total) : '—'}</strong></span>
            <span>Paid: <strong className="text-emerald-600 dark:text-emerald-400">{summary.hasFees ? formatINR(summary.paid) : '—'}</strong></span>
            <span>Balance: <strong className="text-amber-600 dark:text-amber-400">{summary.hasFees ? formatINR(summary.balance) : '—'}</strong></span>
          </div>
          {summary.hasFees && summary.total > 0 && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={`bar-fill h-full rounded-full ${summary.status === 'paid' ? 'bg-emerald-500' : 'bg-amber-500'}`}
                style={{ width: `${summary.progress}%` }}
              />
            </div>
          )}
        </div>
      ) : (
        <>
          {serverChangedSinceDraft && (
            <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              Saved fees changed on the server since this draft was started. Review before saving.
            </p>
          )}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="min-w-0 text-xs font-semibold text-muted-foreground">
              Agreed fees (₹)
              <input aria-label={`Agreed fees for ${caseData.clientName}`} type="text" inputMode="decimal" placeholder="Not set" value={agreed} onChange={event => { const next = event.target.value; setAgreed(next); setFeeError(''); syncDraft(next, paid); }} className={`${inputClass} mt-1.5`} />
            </label>
            <label className="min-w-0 text-xs font-semibold text-muted-foreground">
              Fees paid (₹)
              <input aria-label={`Fees paid for ${caseData.clientName}`} type="text" inputMode="decimal" placeholder="Not set" value={paid} onChange={event => { const next = event.target.value; setPaid(next); setFeeError(''); syncDraft(agreed, next); }} className={`${inputClass} mt-1.5`} />
            </label>
          </div>
          {feeError && <p role="alert" className="mt-2 text-xs font-medium text-red-status">{feeError}</p>}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">
              {summary.hasFees ? `Balance due: ${formatINR(summary.balance)}` : 'No fees recorded yet'}
            </span>
            <div className="flex w-full gap-2 sm:w-auto">
              <button type="button" onClick={() => { clearFeeDraft(caseData.id); setAgreed(caseData.fee?.toString() ?? ''); setPaid(caseData.feesPaid?.toString() ?? ''); setFeeError(''); setEditing(false); }} disabled={saving} className="min-h-11 flex-1 rounded-xl border border-border px-4 text-sm font-semibold text-foreground disabled:opacity-60 sm:flex-none">Cancel</button>
              <button type="button" onClick={save} disabled={saving} className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-navy-900 dark:bg-navy-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-navy-800 dark:hover:bg-navy-700 active:scale-[0.98] disabled:opacity-60 sm:flex-none">
                <Check className="size-4" />{saving ? 'Saving…' : 'Save fees'}
              </button>
            </div>
          </div>
        </>
      )}
    </article>
  );
}

export default function FeesPage() {
  const {
    cases,
    updateCase,
    workspaceRole,
    acquireFinances,
    retryFinances,
    financesStatus,
    financesFromCache,
    financesError,
    isOnline,
  } = useStore();
  const {
    registerGuard,
    getFeeDraft,
    setFeeDraft,
    clearFeeDraft,
    clearAllWorkspaceDrafts,
    workspaceDrafts,
  } = useUnsavedNavigation();
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'due' | 'paid' | 'unset'>('all');
  const [page, setPage] = useState(1);
  const [editingId, setEditingId] = useState<string | null>(() => workspaceDrafts[0]?.caseId ?? null);
  const [agreedDraft, setAgreedDraft] = useState(() => workspaceDrafts[0]?.agreedDraft ?? '');
  const [paidDraft, setPaidDraft] = useState(() => workspaceDrafts[0]?.paidDraft ?? '');
  const [rowFeeError, setRowFeeError] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [mobileDirtyIds, setMobileDirtyIds] = useState<Record<string, boolean>>({});
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [discardSignal, setDiscardSignal] = useState(0);
  const pendingActionRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (workspaceRole !== 'senior') return;
    return acquireFinances();
  }, [workspaceRole, acquireFinances]);

  const isFinancesLoading = financesStatus === 'idle' || financesStatus === 'loading';

  const handleMobileDirtyChange = useCallback((caseId: string, dirty: boolean) => {
    setMobileDirtyIds(prev => {
      if (Boolean(prev[caseId]) === dirty) return prev;
      if (!dirty) {
        const next = { ...prev };
        delete next[caseId];
        return next;
      }
      return { ...prev, [caseId]: true };
    });
  }, []);

  const editingCase = useMemo(
    () => (editingId ? cases.find(c => c.id === editingId) : undefined),
    [cases, editingId]
  );
  const isDesktopDirty = Boolean(
    editingCase && isFeeDraftDirty(editingCase.fee, editingCase.feesPaid, agreedDraft, paidDraft)
  );
  const hasUnsavedEdits = useMemo(
    () =>
      isDesktopDirty ||
      Object.values(mobileDirtyIds).some(Boolean) ||
      hasActiveDirtyWorkspaceDrafts(workspaceDrafts, cases),
    [isDesktopDirty, mobileDirtyIds, workspaceDrafts, cases]
  );
  const hasUnsavedEditsRef = useRef(hasUnsavedEdits);

  const discardAllDrafts = useCallback(() => {
    setEditingId(null);
    setAgreedDraft('');
    setPaidDraft('');
    setRowFeeError('');
    setMobileDirtyIds({});
    clearAllWorkspaceDrafts();
    setDiscardSignal(s => s + 1);
  }, [clearAllWorkspaceDrafts]);

  const discardAllDraftsRef = useRef(discardAllDrafts);

  useEffect(() => {
    hasUnsavedEditsRef.current = hasUnsavedEdits;
    discardAllDraftsRef.current = discardAllDrafts;
  }, [hasUnsavedEdits, discardAllDrafts]);

  useEffect(() => {
    return registerGuard({
      isDirty: () => hasUnsavedEditsRef.current,
      onDiscard: () => discardAllDraftsRef.current(),
    });
  }, [registerGuard]);

  const guardTransition = useCallback((action: () => void) => {
    if (!hasUnsavedEdits) {
      action();
      return;
    }
    pendingActionRef.current = action;
    setDiscardDialogOpen(true);
  }, [hasUnsavedEdits]);

  const handleConfirmDiscard = useCallback(() => {
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    setDiscardDialogOpen(false);
    discardAllDrafts();
    if (action) action();
  }, [discardAllDrafts]);

  const handleDiscardDialogOpenChange = useCallback((open: boolean) => {
    if (!open) {
      pendingActionRef.current = null;
    }
    setDiscardDialogOpen(open);
  }, []);

  const totals = useMemo(() => {
    const res = cases.reduce((result, caseData) => {
      const fee = getCaseFeeSummary(caseData);
      result.agreed += fee.total;
      result.paid += fee.paid;
      result.due += fee.balance;
      return result;
    }, { agreed: 0, paid: 0, due: 0 });
    const pct = res.agreed > 0 ? Math.min(100, Math.round((res.paid / res.agreed) * 100)) : 0;
    return { ...res, pct };
  }, [cases]);

  const filtered = useMemo(() => {
    let list = cases;
    if (statusFilter === 'due') list = list.filter(c => { const f = getCaseFeeSummary(c); return f.hasFees && f.balance > 0; });
    if (statusFilter === 'paid') list = list.filter(c => { const f = getCaseFeeSummary(c); return f.hasFees && f.status === 'paid'; });
    if (statusFilter === 'unset') list = list.filter(c => !getCaseFeeSummary(c).hasFees);

    const query = search.trim().toLocaleLowerCase();
    if (!query) return list;
    return list.filter(caseData => [caseData.clientName, caseData.caseNumber, caseData.court, caseData.clientPhone]
      .some(value => value?.toLocaleLowerCase().includes(query)));
  }, [cases, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * PAGE_SIZE;
  const visibleCases = useMemo(
    () => filtered.slice(startIndex, startIndex + PAGE_SIZE),
    [filtered, startIndex]
  );
  const hasPagination = filtered.length > PAGE_SIZE;

  const syncDesktopDraft = (c: Case, nextAgreed: string, nextPaid: string) => {
    if (isFeeDraftDirty(c.fee, c.feesPaid, nextAgreed, nextPaid)) {
      setFeeDraft(c.id, {
        agreedDraft: nextAgreed,
        paidDraft: nextPaid,
        baseFee: c.fee,
        baseFeesPaid: c.feesPaid,
      });
    } else {
      clearFeeDraft(c.id);
    }
  };

  const startRowEdit = useCallback((c: Case) => {
    const saved = getFeeDraft(c.id);
    setEditingId(c.id);
    setAgreedDraft(saved ? saved.agreedDraft : (c.fee?.toString() ?? ''));
    setPaidDraft(saved ? saved.paidDraft : (c.feesPaid?.toString() ?? ''));
    setRowFeeError('');
  }, [getFeeDraft]);

  const guardRowOpen = useCallback((c: Case) => {
    const shouldWarn = shouldWarnOnFeeRowOpen({
      isDesktopDirty,
      mobileDirtyIds,
      workspaceDrafts,
      cases,
      targetCaseId: c.id,
    });
    if (!shouldWarn) {
      startRowEdit(c);
      return;
    }
    pendingActionRef.current = () => startRowEdit(c);
    setDiscardDialogOpen(true);
  }, [isDesktopDirty, mobileDirtyIds, workspaceDrafts, cases, startRowEdit]);

  const saveRowEdit = async (c: Case) => {
    if (workspaceRole === 'junior') return;
    if (savingId) return;
    const agreedErr = validateDecimalAmount(agreedDraft, 'Agreed fees');
    const paidErr = validateDecimalAmount(paidDraft, 'Fees paid');
    if (agreedErr || paidErr) {
      setRowFeeError(agreedErr || paidErr || 'Enter valid numeric amounts.');
      return;
    }
    const fee = parseFeeInput(agreedDraft);
    const feesPaid = parseFeeInput(paidDraft);
    if ((agreedDraft.trim() && fee === undefined) || (paidDraft.trim() && feesPaid === undefined)) {
      setRowFeeError('Enter valid amounts of ₹1,000,000,000 or less.');
      return;
    }
    setRowFeeError('');
    setSavingId(c.id);
    try {
      const outcome = await updateCase(c.id, { fee, feesPaid });
      clearFeeDraft(c.id);
      setEditingId(null);
      setAgreedDraft('');
      setPaidDraft('');
      toast.add(getWriteSuccessToastContent('fees', outcome, c.clientName));
    } catch (error: unknown) {
      toast.add({ type: 'error', title: 'Could not save fees', description: getFeeSaveError(error) });
    } finally {
      setSavingId(null);
    }
  };

  if (workspaceRole === 'junior') {
    return (
      <div className="page-enter px-4 py-8 lg:px-0">
        <div className="surface-card max-w-lg mx-auto p-6 text-center space-y-2">
          <div className="mx-auto flex size-11 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <IndianRupee className="size-5" />
          </div>
          <h1 className="text-lg font-bold text-foreground">Financial Records Restricted</h1>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Only the senior workspace owner can view or manage client fees and payment history.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="page-enter min-w-0">
      <header className="px-4 pb-4 pt-5 lg:px-0 lg:pt-0">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-xl bg-gold-400/15 text-gold-500">
            <IndianRupee className="size-5" />
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">Client Fees</h1>
            <p className="text-[13px] text-muted-foreground">Track agreed fees, payments received, and pending balances for every client.</p>
          </div>
        </div>
      </header>

      {/* KPI Summary Cards */}
      <section aria-label="Fee totals" className="motion-stagger grid grid-cols-1 gap-3 px-4 pb-5 sm:grid-cols-3 lg:px-0">
        <div className="surface-card kpi-card p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Total Agreed</div>
            <div className="mt-1 text-xl font-bold text-foreground">{isFinancesLoading ? '—' : formatINR(totals.agreed)}</div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">{isFinancesLoading ? 'Loading fee records…' : `${totals.pct}% collected overall`}</div>
          </div>
          <div className="flex size-10 items-center justify-center rounded-xl bg-navy-900/10 text-navy-900 dark:bg-navy-600/30 dark:text-sky-300">
            <IndianRupee className="size-5" />
          </div>
        </div>

        <div className="surface-card kpi-card p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Collected</div>
            <div className="mt-1 text-xl font-bold text-emerald-600 dark:text-emerald-400">{isFinancesLoading ? '—' : formatINR(totals.paid)}</div>
            <div className="mt-1.5 h-1.5 w-28 overflow-hidden rounded-full bg-muted">
              <div className="bar-fill h-full rounded-full bg-emerald-500" style={{ width: `${isFinancesLoading ? 0 : totals.pct}%` }} />
            </div>
          </div>
          <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="size-5" />
          </div>
        </div>

        <div className="surface-card kpi-card p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Balance Due</div>
            <div className="mt-1 text-xl font-bold text-amber-600 dark:text-amber-400">{isFinancesLoading ? '—' : formatINR(totals.due)}</div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">{isFinancesLoading ? 'Loading balances…' : 'Pending across client cases'}</div>
          </div>
          <div className="flex size-10 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Clock className="size-5" />
          </div>
        </div>
      </section>

      {financesStatus === 'error' && (
        <div role="alert" className="mx-4 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-status/40 bg-red-500/10 px-4 py-3 text-xs text-red-status lg:mx-0">
          <span>{financesError || 'Could not load client fee records. Check your connection and retry.'}</span>
          <button
            type="button"
            onClick={retryFinances}
            className="min-h-8 rounded-lg border border-red-status/40 bg-card px-3 font-semibold text-foreground hover:bg-muted transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {financesStatus === 'ready' && financesFromCache && !isOnline && (
        <div className="mx-4 mb-4 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-200 lg:mx-0">
          Showing cached fee records while offline. Totals reflect the last synced device snapshot plus pending offline edits.
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="px-4 pb-4 lg:px-0">
        <div className="surface-card p-3 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <label className="relative block flex-1">
            <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              className="min-h-10 w-full rounded-xl border border-border bg-background pl-9 pr-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-navy-700"
              placeholder="Search client name, case number, or court…"
              value={search}
              onChange={event => {
                const nextValue = event.target.value;
                guardTransition(() => { setSearch(nextValue); setPage(1); });
              }}
              aria-label="Search clients or cases"
            />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {([
              { key: 'all', label: 'All' },
              { key: 'due', label: 'Balance Due' },
              { key: 'paid', label: 'Paid' },
              { key: 'unset', label: 'Not Set' },
            ] as const).map(pill => (
              <button
                key={pill.key}
                type="button"
                onClick={() => guardTransition(() => { setStatusFilter(pill.key); setPage(1); })}
                className={`min-h-9 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  statusFilter === pill.key
                    ? 'bg-navy-900 text-white dark:bg-navy-600 dark:text-white'
                    : 'bg-muted text-muted-foreground hover:bg-border'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Desktop Fees Register Table */}
      <div className="hidden md:block px-4 pb-6 lg:px-0">
        {filtered.length > 0 ? (
          <div className="surface-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-border bg-muted/50 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    <th className="py-3.5 pl-4 pr-3">Client</th>
                    <th className="px-3 py-3.5">Case &amp; Court</th>
                    <th className="px-3 py-3.5">Agreed Fees</th>
                    <th className="px-3 py-3.5">Paid</th>
                    <th className="px-3 py-3.5">Balance Due</th>
                    <th className="px-3 py-3.5">Status</th>
                    <th className="py-3.5 pl-3 pr-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-sm">
                  {visibleCases.map(c => {
                    const f = getCaseFeeSummary(c);
                    const isEditing = editingId === c.id;
                    return (
                      <Fragment key={c.id}>
                        <tr className="table-row-interactive hover:bg-muted/40">
                          <td className="py-3.5 pl-4 pr-3 align-middle">
                            <button
                              type="button"
                              onClick={() => guardTransition(() => router.push(`/case/?id=${encodeURIComponent(c.id)}`))}
                              className="text-left font-semibold text-foreground hover:underline"
                            >
                              {c.clientName}
                            </button>
                          </td>
                          <td className="px-3 py-3.5 align-middle">
                            <div className="font-medium text-foreground">{c.caseNumber}</div>
                            <div className="text-xs text-muted-foreground truncate max-w-[210px]">{c.court}</div>
                          </td>
                          <td className="px-3 py-3.5 align-middle font-semibold text-foreground whitespace-nowrap">
                            {f.hasFees ? formatINR(f.total) : '—'}
                          </td>
                          <td className="px-3 py-3.5 align-middle font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                            {f.hasFees ? formatINR(f.paid) : '—'}
                          </td>
                          <td className="px-3 py-3.5 align-middle font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                            {f.hasFees ? formatINR(f.balance) : '—'}
                          </td>
                          <td className="px-3 py-3.5 align-middle">
                            {!f.hasFees ? (
                              <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
                                Not set
                              </span>
                            ) : (
                              <div className="w-24">
                                <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  f.status === 'paid'
                                    ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                                    : f.status === 'partial'
                                      ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300'
                                      : 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300'
                                }`}>
                                  {f.status === 'paid' ? 'Paid' : f.status === 'partial' ? `${f.progress}% Paid` : 'Unpaid'}
                                </span>
                                {f.total > 0 && (
                                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
                                    <div className={`bar-fill h-full rounded-full ${f.status === 'paid' ? 'bg-emerald-500' : 'bg-amber-500'}`} style={{ width: `${f.progress}%` }} />
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 pl-3 pr-4 align-middle text-right">
                            <button
                              type="button"
                              onClick={() => {
                                if (isEditing) {
                                  guardTransition(() => { setEditingId(null); setAgreedDraft(''); setPaidDraft(''); setRowFeeError(''); });
                                } else {
                                  guardRowOpen(c);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                            >
                              <Pencil className="size-3" />
                              {isEditing ? 'Close' : f.hasFees ? 'Edit' : 'Add'}
                            </button>
                          </td>
                        </tr>
                        {isEditing && (() => {
                          const desktopSavedDraft = getFeeDraft(c.id);
                          const desktopMismatch = Boolean(
                            desktopSavedDraft &&
                            hasRestoredFeeServerMismatch(desktopSavedDraft, c.fee, c.feesPaid)
                          );
                          return (
                            <tr className="bg-muted/35">
                              <td colSpan={7} className="px-4 py-3">
                                {desktopMismatch && (
                                  <p className="mb-2 rounded-lg bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                    Saved fees changed on the server since this draft was started. Review before saving.
                                  </p>
                                )}
                                <div className="flex flex-wrap items-end gap-3">
                                  <label className="text-xs font-semibold text-muted-foreground">
                                    Agreed fees (₹)
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      value={agreedDraft}
                                      onChange={e => { const next = e.target.value; setAgreedDraft(next); setRowFeeError(''); syncDesktopDraft(c, next, paidDraft); }}
                                      className="mt-1 block w-40 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-navy-700"
                                      placeholder="e.g. 50000"
                                    />
                                  </label>
                                  <label className="text-xs font-semibold text-muted-foreground">
                                    Fees paid (₹)
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      value={paidDraft}
                                      onChange={e => { const next = e.target.value; setPaidDraft(next); setRowFeeError(''); syncDesktopDraft(c, agreedDraft, next); }}
                                      className="mt-1 block w-40 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-navy-700"
                                      placeholder="e.g. 20000"
                                    />
                                  </label>
                                  <div className="flex gap-2">
                                    <button
                                      type="button"
                                      onClick={() => saveRowEdit(c)}
                                      disabled={savingId === c.id}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 dark:bg-navy-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 disabled:opacity-60"
                                    >
                                      <Check className="size-3.5" />
                                      {savingId === c.id ? 'Saving…' : 'Save Fees'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => { clearFeeDraft(c.id); setEditingId(null); setAgreedDraft(''); setPaidDraft(''); setRowFeeError(''); }}
                                      className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                                {rowFeeError && <p role="alert" className="mt-2 text-xs font-medium text-red-status">{rowFeeError}</p>}
                              </td>
                            </tr>
                          );
                        })()}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="surface-card px-4 py-12 text-center">
            <div className="text-sm font-semibold text-foreground">{cases.length ? 'No matching clients' : 'No cases yet'}</div>
            <p className="mt-1 text-xs text-muted-foreground">{cases.length ? 'Try another search or filter.' : 'Add a case first, then record its fees here.'}</p>
          </div>
        )}
      </div>

      {/* Mobile Fee Cards */}
      <div className="md:hidden motion-stagger space-y-3 px-4 pb-6">
        {visibleCases.length ? visibleCases.map(caseData => (
          <FeeCaseCard
            key={`${caseData.id}-${discardSignal}`}
            caseData={caseData}
            onOpen={() => guardTransition(() => router.push(`/case/?id=${encodeURIComponent(caseData.id)}`))}
            onDirtyChange={handleMobileDirtyChange}
          />
        )) : (
          <div className="surface-card px-4 py-12 text-center">
            <div className="text-sm font-semibold text-foreground">{cases.length ? 'No matching clients' : 'No cases yet'}</div>
            <p className="mt-1 text-xs text-muted-foreground">{cases.length ? 'Try another search or filter.' : 'Add a case first, then record its fees here.'}</p>
          </div>
        )}
      </div>

      {hasPagination && (
        <nav
          aria-label="Fees register pagination"
          className="px-4 lg:px-0 pb-6 flex flex-wrap items-center justify-between gap-3"
        >
          <span className="text-xs text-muted-foreground">
            Showing {startIndex + 1}–{Math.min(startIndex + PAGE_SIZE, filtered.length)} of {filtered.length} cases
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => guardTransition(() => { setEditingId(null); setAgreedDraft(''); setPaidDraft(''); setRowFeeError(''); setPage(Math.max(1, currentPage - 1)); })}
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
              onClick={() => guardTransition(() => { setEditingId(null); setAgreedDraft(''); setPaidDraft(''); setRowFeeError(''); setPage(Math.min(totalPages, currentPage + 1)); })}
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

      <ConfirmDialog
        open={discardDialogOpen}
        onOpenChange={handleDiscardDialogOpenChange}
        title="Discard unsaved fee changes?"
        description="You have unsaved financial changes. Continuing will discard those edits without saving them."
        confirmLabel="Discard Changes"
        cancelLabel="Keep Editing"
        destructive
        onConfirm={handleConfirmDiscard}
      />
    </div>
  );
}
