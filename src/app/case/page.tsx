"use client";
import { useState, useMemo, useEffect, useRef, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useDiaryDay } from '@/lib/use-diary-day';
import { useStore } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import {
  getWriteSuccessToastContent,
  resolveCaseDetailState,
  type CaseFallbackResultState,
} from '@/lib/sync';
import { AddHearingDialog } from '@/components/add-hearing-dialog';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EditCaseSheet } from '@/components/edit-case-sheet';
import { toast } from '@/components/ui/toast';
import {
  ArrowLeft, Phone, MessageCircle, Check, Plus, Edit3,
  Trash2, RotateCcw, CheckCircle, Pencil,
} from 'lucide-react';
import { format, parseISO, isSameDay, isBefore, isValid } from 'date-fns';
import type { Hearing } from '@/lib/types';

type Tab = 'hearings' | 'notes' | 'info';

function subscribeToLocation(callback: () => void) {
  window.addEventListener('popstate', callback);
  return () => window.removeEventListener('popstate', callback);
}

function getCaseIdFromLocation() {
  return new URLSearchParams(window.location.search).get('id') ?? '';
}

function getServerCaseId() {
  return '';
}

function toWhatsAppDigits(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  return digits.length === 10 ? `91${digits}` : digits;
}

export default function CaseDetailPage() {
  const id = useSyncExternalStore(subscribeToLocation, getCaseIdFromLocation, getServerCaseId);
  const router = useRouter();
  const day = useDiaryDay();
  const { isOnline, diaryCheckedAt, diaryVerified, getCase, getCaseById, getCaseHearings, getCaseActivity, ensureInitialHearing, updateHearing, updateCase, deleteCase, deleteHearing, workspaceId, workspaceRole } = useStore();
  const { user, displayName } = useAuth();

  const [tab, setTab] = useState<Tab>('hearings');
  const [addHearingOpen, setAddHearingOpen] = useState(false);
  const [editHearing, setEditHearing] = useState<Hearing | undefined>(undefined);
  const [editCaseOpen, setEditCaseOpen] = useState(false);
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesText, setNotesText] = useState('');
  const [markDoneId, setMarkDoneId] = useState<string | null>(null);
  const [markDoneResult, setMarkDoneResult] = useState('');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [confirmDeleteCaseOpen, setConfirmDeleteCaseOpen] = useState(false);
  const [confirmDeleteHearingId, setConfirmDeleteHearingId] = useState<string | null>(null);
  const [fallbackState, setFallbackState] = useState<CaseFallbackResultState | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const initialHearingAttempts = useRef(new Set<string>());

  const activeScopeKey = user?.uid && workspaceId ? `${user.uid}:${workspaceId}` : '';
  const storeCase = getCase(id);
  const detailState = useMemo(
    () =>
      resolveCaseDetailState({
        caseId: id,
        activeScopeKey,
        retryNonce,
        storeCase,
        fallbackState: isOnline ? fallbackState : null,
        isSenior: workspaceRole === 'senior',
      }),
    [id, activeScopeKey, retryNonce, storeCase, fallbackState, workspaceRole, isOnline]
  );
  const caseData = detailState.caseData;
  const created = parseISO(caseData?.createdAt || '');
  const createdLabel = isValid(created) ? format(created, 'd MMM yyyy') : 'Unknown';
  const caseHearings = useMemo(() => getCaseHearings(id), [id, getCaseHearings]);
  const caseActivity = useMemo(() => getCaseActivity(id), [id, getCaseActivity]);

  useEffect(() => {
    if (!isOnline || !detailState.shouldFetchFallback || !id || !activeScopeKey) return;

    let cancelled = false;
    const requestCaseId = id;
    const requestScopeKey = activeScopeKey;
    const requestNonce = retryNonce;

    void getCaseById(requestCaseId)
      .then((res) => {
        if (cancelled) return;
        if (res.scopeKey !== requestScopeKey) return;
        setFallbackState({
          status: 'ready',
          caseId: requestCaseId,
          scopeKey: requestScopeKey,
          retryNonce: requestNonce,
          caseData: res.caseData,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message =
          error instanceof Error && error.message
            ? error.message
            : 'Unable to load case details.';
        setFallbackState({
          status: 'error',
          caseId: requestCaseId,
          scopeKey: requestScopeKey,
          retryNonce: requestNonce,
          errorMessage: message,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [isOnline, detailState.shouldFetchFallback, id, activeScopeKey, retryNonce, getCaseById]);

  useEffect(() => {
    const nextDate = caseData?.nextHearingDate;
    if (!diaryVerified || caseData?.status === "Closed" || !nextDate || caseHearings.some(hearing => hearing.date === nextDate)) return;
    const attemptKey = JSON.stringify([activeScopeKey, id, nextDate]);
    if (initialHearingAttempts.current.has(attemptKey)) return;
    initialHearingAttempts.current.add(attemptKey);
    void ensureInitialHearing(id, nextDate).catch((error: unknown) => {
      const code = error && typeof error === 'object' && 'code' in error &&
        typeof error.code === 'string' ? error.code : null;
      if (code === 'already-exists') return;
      toast.add({
        type: 'error',
        title: 'Could not add the next hearing',
        description: code ? `Please check your connection and try again (${code}).` : 'Please check your connection and try again.',
      });
    });
  }, [activeScopeKey, diaryVerified, id, caseData?.status, caseData?.nextHearingDate, caseHearings, ensureInitialHearing]);

  // The store hydrates the signed-in workspace and overlays pending offline edits.
  // Never query the server or claim a missing case while that copy is unavailable.
  if (id && !isOnline && !caseData) {
    return (
      <div role="status" className="mx-auto max-w-sm px-4 py-12 text-center text-sm">
        <p className="font-medium">Case details unavailable offline</p>
        <p className="mt-2 text-muted-foreground">Waiting for a saved copy on this device. Reconnect to check the latest details automatically.</p>
        <button type="button" onClick={() => router.back()} className="mt-4 underline">Go back</button>
      </div>
    );
  }

  if (!id || detailState.phase === 'loading') {
    return (
      <div className="flex items-center justify-center min-h-screen text-muted-foreground">
        <div className="text-sm">Loading case…</div>
      </div>
    );
  }

  if (detailState.phase === 'error') {
    return (
      <div className="flex items-center justify-center min-h-screen text-muted-foreground px-4">
        <div className="text-center max-w-sm">
          <div className="text-4xl mb-3">⚠️</div>
          <div className="text-sm font-medium text-foreground">Unable to load case</div>
          <p className="text-xs text-muted-foreground mt-1">{detailState.errorMessage || 'Please check your connection and try again.'}</p>
          <div className="mt-4 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setRetryNonce(n => n + 1)}
              className="px-4 py-2 rounded-xl bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800 transition-colors"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => router.back()}
              className="text-navy-700 dark:text-sky-400 text-xs font-medium underline"
            >
              Go back
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (detailState.phase === 'not_found' || !caseData) {
    return (
      <div className="flex items-center justify-center min-h-screen text-muted-foreground">
        <div className="text-center">
          <div className="text-4xl mb-3">📁</div>
          <div className="text-sm font-medium">{diaryVerified ? 'Case not found' : 'Unable to verify this case'}</div>
            <button
              onClick={() => router.back()}
              className="mt-3 text-navy-700 dark:text-sky-400 text-sm font-medium underline"
            >
              Go back
            </button>
        </div>
      </div>
    );
  }

  // ── Handlers ──────────────────────────────────────────────────────────────
  const handleMarkDone = async (hId: string) => {
    setActionLoading(hId);
    try {
      await updateHearing(hId, { completed: true, result: markDoneResult.trim() || 'Completed' });
      toast.add({ type: 'success', title: 'Hearing Marked Done' });
      setMarkDoneId(null);
      setMarkDoneResult('');
    } catch {
      toast.add({ type: 'error', title: 'Failed to update' });
    } finally {
      setActionLoading(null);
    }
  };

  const handleDeleteHearing = async (hId: string) => {
    setActionLoading(hId + '_del');
    try {
      await deleteHearing(id, hId);
      setConfirmDeleteHearingId(null);
      toast.add({ type: 'success', title: 'Hearing Deleted' });
    } catch {
      toast.add({ type: 'error', title: 'Failed to delete' });
    } finally {
      setActionLoading(null);
    }
  };

  const handleToggleStatus = async () => {
    const next = caseData.status === 'Active' ? 'Closed' : 'Active';
    setActionLoading('status');
    try {
      await updateCase(id, { status: next });
      if (!storeCase) setRetryNonce(n => n + 1);
      toast.add({ type: 'success', title: `Case ${next === 'Closed' ? 'Closed' : 'Reopened'}` });
    } catch {
      toast.add({ type: 'error', title: 'Failed to update status' });
    } finally {
      setActionLoading(null);
    }
  };

  const handleDeleteCase = async () => {
    setActionLoading('delete');
    try {
      const outcome = await deleteCase(id);
      setConfirmDeleteCaseOpen(false);
      toast.add(getWriteSuccessToastContent('case_delete', outcome));
      router.replace('/cases');
    } catch (error) {
      toast.add({
        type: 'error',
        title: 'Failed to delete case',
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setActionLoading(null);
    }
  };

  const handleSaveNotes = async () => {
    setActionLoading('notes');
    try {
      await updateCase(id, { notes: notesText });
      if (!storeCase) setRetryNonce(n => n + 1);
      setEditingNotes(false);
      toast.add({ type: 'success', title: 'Notes Saved' });
    } catch {
      toast.add({ type: 'error', title: 'Failed to save notes' });
    } finally {
      setActionLoading(null);
    }
  };

  const startEditNotes = () => { setNotesText(caseData.notes || ''); setEditingNotes(true); };

  const tags = [
    caseData.caseType,
    caseData.stage,
    caseData.cnrNumber ? `CNR: ${caseData.cnrNumber}` : null,
  ].filter(Boolean) as string[];

  const inputCls = `w-full px-3.5 py-2.5 border-[1.5px] border-border rounded-[10px] text-[14px] bg-card text-card-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-navy-700`;

  return (
    <div className="page-enter pb-8">
      {!isOnline && (
        <div role="status" className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          Offline · Showing saved details. Verify hearing dates when you reconnect.
          {diaryCheckedAt && Number.isFinite(Date.parse(diaryCheckedAt)) && (
            <span className="block text-xs">Last snapshot · {new Date(diaryCheckedAt).toLocaleString()}</span>
          )}
        </div>
      )}
      {/* Header */}
      <div className="bg-gradient-to-br from-[#0B2A5B] via-[#0F3573] to-[#1649A0] px-4 pt-5 pb-6 text-white lg:rounded-2xl lg:px-6 lg:shadow-[0_12px_30px_rgba(11,42,91,0.25)]">
        <div className="flex items-center justify-between mb-4">
          <button
            onClick={() => router.back()}
            className="flex items-center gap-1.5 text-[13px] text-white/75 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />Back
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setEditCaseOpen(true)}
              className="flex items-center gap-1 px-3 py-1.5 bg-white/15 rounded-full text-xs font-medium hover:bg-white/25 transition-colors"
            >
              <Edit3 className="w-3.5 h-3.5" />Edit
            </button>
            <button
              onClick={() => setConfirmDeleteCaseOpen(true)}
              disabled={actionLoading === 'delete'}
              className="flex items-center gap-1 px-3 py-1.5 bg-red-600/35 rounded-full text-xs font-medium text-red-100 hover:bg-red-600/55 transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />Delete
            </button>
          </div>
        </div>

        <div className="inline-flex items-center gap-1.5 bg-white/15 px-2.5 py-1 rounded-full text-[11px] font-semibold mb-2.5">
          <span className={`w-1.5 h-1.5 rounded-full ${caseData.status === 'Active' ? 'bg-amber-400' : 'bg-slate-300'}`} />
          {caseData.status}
        </div>

        <h1 className="text-[22px] sm:text-2xl font-bold mb-1">{caseData.clientName}</h1>
        {caseData.caseName && (
          <div className="text-sm font-medium text-white/90 mb-1">{caseData.caseName}</div>
        )}
        <div className="text-[13px] text-white/75 leading-relaxed">
          {caseData.caseNumber}&nbsp;·&nbsp;{caseData.court}
          {caseData.oppositeParty && <><br />vs. {caseData.oppositeParty}</>}
        </div>

        {tags.length > 0 && (
          <div className="flex gap-2 mt-3 flex-wrap">
            {tags.map((t, i) => (
              <span key={i} className="bg-white/12 px-2.5 py-1 rounded-full text-[11px] text-white/85">{t}</span>
            ))}
          </div>
        )}

        {/* Actions row */}
        <div className="flex gap-2 mt-4 flex-wrap">
          {caseData.clientPhone && (
            <>
              <a href={`tel:${caseData.clientPhone}`}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white/15 rounded-full text-xs font-medium hover:bg-white/25 transition-colors">
                <Phone className="w-3 h-3" />Call
              </a>
              <a href={`https://wa.me/${toWhatsAppDigits(caseData.clientPhone)}`} target="_blank" rel="noopener noreferrer"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white/15 rounded-full text-xs font-medium hover:bg-white/25 transition-colors">
                <MessageCircle className="w-3 h-3" />WhatsApp
              </a>
            </>
          )}
          <button
            onClick={handleToggleStatus}
            disabled={actionLoading === 'status'}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors disabled:opacity-50 ${
              caseData.status === 'Active'
                ? 'bg-white/15 text-white hover:bg-white/25'
                : 'bg-green-600/35 text-green-100 hover:bg-green-600/55'
            }`}
          >
            {caseData.status === 'Active'
              ? <><CheckCircle className="w-3 h-3" />Close Case</>
              : <><RotateCcw className="w-3 h-3" />Reopen Case</>
            }
          </button>
        </div>
      </div>

      {/* Main Content Grid */}
      <div className="lg:mt-6 lg:grid lg:grid-cols-[1fr_320px] lg:gap-6 lg:items-start">
        <div>
          {/* Tabs */}
          <div className="flex bg-card border-b border-border px-4 mt-3 lg:mt-0 lg:rounded-t-2xl lg:border lg:border-b-0 gap-1">
            {(['hearings', 'notes', 'info'] as Tab[]).map(t => (
              <button key={t} onClick={() => setTab(t)}
                className={`px-3.5 py-3 text-[13px] font-medium border-b-2 transition-colors capitalize ${
                  tab === t
                    ? 'text-navy-900 dark:text-sky-400 border-navy-900 dark:border-sky-400 font-semibold'
                    : 'text-muted-foreground border-transparent hover:text-foreground'
                }`}>
                {t === 'info' ? 'Info' : t}
              </button>
            ))}
          </div>

          {/* Tab Content */}
          <div className="px-4 py-4 pb-4 lg:surface-card lg:rounded-t-none lg:border-t-0">
            {/* ── HEARINGS TAB ── */}
            {tab === 'hearings' && (
              <>
                <button
                  onClick={() => setAddHearingOpen(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-navy-900 dark:bg-navy-600 text-white rounded-full text-xs font-semibold mb-4 hover:bg-navy-800 dark:hover:bg-navy-700 active:scale-[0.98] transition-all"
                >
                  <Plus className="w-3.5 h-3.5" />Add Hearing
                </button>

                {caseHearings.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    <div className="text-3xl mb-2">📅</div>
                    <div className="text-sm font-medium text-foreground">{diaryVerified ? 'No hearings yet' : 'Hearing list unconfirmed'}</div>
                    <div className="text-xs mt-1">{diaryVerified ? 'Tap Add Hearing to schedule one' : 'Verify existing dates before adding a hearing.'}</div>
                  </div>
                ) : <div className="motion-stagger space-y-2.5">{caseHearings.map(h => {
                  const hDate = parseISO(h.date);
                  const isOverdue = !h.completed && isBefore(hDate, day);
                  const isTodayH = isSameDay(hDate, day);
                  const chipColor = h.completed
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    : isTodayH
                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                      : isOverdue
                        ? 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                        : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300';
                  const chipLabel = h.completed ? 'Completed'
                    : isTodayH ? 'Due today'
                    : isOverdue ? 'Overdue'
                    : 'Upcoming';

                  return (
                    <div key={h.id}
                      className={`surface-card p-3.5 ${
                        !h.completed && (isTodayH || isOverdue) ? 'border-l-[3px] border-l-amber-status pl-3' : ''
                      }`}>
                      <div className="flex justify-between items-start mb-2">
                        <div>
                          <div className="text-[13px] font-semibold text-card-foreground">
                            {isTodayH ? 'Today — ' : ''}{format(hDate, 'd MMM yyyy')}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${chipColor}`}>
                            {chipLabel}
                          </span>
                          <button
                            onClick={() => { setEditHearing(h); setAddHearingOpen(true); }}
                            className="p-1 rounded-full hover:bg-muted transition-colors text-muted-foreground"
                            title="Edit hearing"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setConfirmDeleteHearingId(h.id)}
                            disabled={actionLoading === h.id + '_del'}
                            className="p-1 rounded-full hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors text-red-status disabled:opacity-50"
                            title="Delete hearing"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {h.notes && <div className="text-[13px] text-muted-foreground leading-relaxed">{h.notes}</div>}
                      {h.result && (
                        <div className="mt-2 pt-2 border-t border-border text-xs text-muted-foreground">
                          Result: {h.result}
                        </div>
                      )}

                      {!h.completed && (
                        <div className="mt-2.5">
                          {markDoneId === h.id ? (
                            <div className="space-y-2">
                              <input
                                className={`${inputCls} text-xs py-2`}
                                placeholder="Result / outcome (optional)"
                                value={markDoneResult}
                                onChange={e => setMarkDoneResult(e.target.value)}
                                autoFocus
                              />
                              <div className="flex gap-2">
                                <button
                                  onClick={() => handleMarkDone(h.id)}
                                  disabled={actionLoading === h.id}
                                  className="flex items-center gap-1.5 px-3 py-1.5 bg-navy-900 dark:bg-navy-600 text-white rounded-full text-xs font-semibold hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors disabled:opacity-60"
                                >
                                  <Check className="w-3 h-3" />
                                  {actionLoading === h.id ? 'Saving…' : 'Confirm Done'}
                                </button>
                                <button
                                  onClick={() => { setMarkDoneId(null); setMarkDoneResult(''); }}
                                  className="px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              onClick={() => setMarkDoneId(h.id)}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-navy-900 dark:bg-navy-600 text-white rounded-full text-xs font-semibold hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors"
                            >
                              <Check className="w-3.5 h-3.5" />Mark Done
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}</div>}
              </>
            )}

            {/* ── NOTES TAB ── */}
            {tab === 'notes' && (
              <div>
                {editingNotes ? (
                  <div>
                    <textarea
                      className="w-full px-3.5 py-2.5 border-[1.5px] border-border rounded-[10px] text-[14px] bg-card text-card-foreground outline-none focus:border-navy-700 resize-none min-h-[200px]"
                      value={notesText}
                      onChange={e => setNotesText(e.target.value)}
                      autoFocus
                      placeholder="Write case notes here…"
                    />
                    <div className="flex gap-2 mt-3">
                      <button
                        onClick={handleSaveNotes}
                        disabled={actionLoading === 'notes'}
                        className="flex items-center gap-1.5 px-4 py-2 bg-navy-900 dark:bg-navy-600 text-white rounded-full text-xs font-semibold hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors disabled:opacity-60"
                      >
                        {actionLoading === 'notes' ? 'Saving…' : 'Save Notes'}
                      </button>
                      <button
                        onClick={() => setEditingNotes(false)}
                        className="px-4 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <button
                      onClick={startEditNotes}
                      className="flex items-center gap-1.5 px-3.5 py-2 bg-navy-900 dark:bg-navy-600 text-white rounded-full text-xs font-semibold mb-4 hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5" />Edit Notes
                    </button>
                    {caseData.notes ? (
                      <div className="surface-card p-4 text-[14px] text-card-foreground leading-relaxed whitespace-pre-wrap">
                        {caseData.notes}
                      </div>
                    ) : (
                      <div className="text-center py-12 text-muted-foreground">
                        <div className="text-3xl mb-2">📝</div>
                        <div className="text-sm font-medium text-foreground">No notes yet</div>
                        <div className="text-xs mt-1">Tap &quot;Edit Notes&quot; to add some</div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* ── INFO TAB ── */}
            {tab === 'info' && (
              <div className="space-y-2.5">
                <InfoRow label="Status" value={caseData.status} />
                {caseData.caseName && <InfoRow label="Case Name" value={caseData.caseName} />}
                <InfoRow label="Case Number" value={caseData.caseNumber} />
                <InfoRow label="Court" value={caseData.court} />
                {caseData.oppositeParty && <InfoRow label="Opposite Party" value={caseData.oppositeParty} />}
                {caseData.caseType && <InfoRow label="Case Type" value={caseData.caseType} />}
                {caseData.stage && <InfoRow label="Stage" value={caseData.stage} />}
                {caseData.cnrNumber && <InfoRow label="CNR Number" value={caseData.cnrNumber} />}
                {caseData.clientPhone && <InfoRow label="Client Phone" value={caseData.clientPhone} />}
                {caseData.nextHearingDate && (
                  <InfoRow label="Next Hearing"
                    value={format(parseISO(caseData.nextHearingDate), 'd MMM yyyy')} />
                )}
                <InfoRow
                  label="Created By"
                  value={
                    caseData.createdByName
                      ? `${caseData.createdByName} (${caseData.createdByRole === 'junior' ? 'Junior' : 'Senior'})`
                      : displayName || user?.displayName || 'Senior Advocate'
                  }
                />
                {caseData.updatedByName && (
                  <InfoRow
                    label="Last Modified By"
                    value={`${caseData.updatedByName} (${caseData.updatedByRole === 'junior' ? 'Junior' : 'Senior'})`}
                  />
                )}
                <InfoRow label="Created" value={createdLabel} />
                {caseActivity.length > 0 && (
                  <div className="surface-card p-4 space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Recent Activity
                    </div>
                    <div className="space-y-1.5">
                      {caseActivity.slice(0, 8).map((entry) => (
                        <div key={entry.id} className="flex items-start justify-between gap-2 text-xs border-b border-border/50 pb-1.5 last:border-b-0 last:pb-0">
                          <span className="text-card-foreground">{entry.summary}</span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {entry.actorName} ({entry.actorRole})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Desktop Sidebar */}
        <aside className="hidden lg:block space-y-4">
          <div className="surface-card p-4 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Quick Summary</h3>
            <div className="flex justify-between text-xs py-1 border-b border-border/60">
              <span className="text-muted-foreground">Hearings</span>
              <span className="font-semibold text-foreground">{diaryVerified ? caseHearings.length : '?'}</span>
            </div>
            <div className="flex justify-between text-xs py-1 border-b border-border/60">
              <span className="text-muted-foreground">Next Date</span>
              <span className="font-semibold text-foreground">
                {caseData.nextHearingDate ? format(parseISO(caseData.nextHearingDate), 'd MMM yyyy') : diaryVerified ? 'Not scheduled' : 'Unconfirmed'}
              </span>
            </div>
            <div className="flex justify-between text-xs py-1">
              <span className="text-muted-foreground">Created</span>
              <span className="font-semibold text-foreground">{createdLabel}</span>
            </div>
          </div>
        </aside>
      </div>

      {/* Dialogs */}
      <AddHearingDialog
        open={addHearingOpen}
        onOpenChange={(v) => { if (!v) setEditHearing(undefined); setAddHearingOpen(v); }}
        caseId={id}
        existingHearing={editHearing}
      />
      <EditCaseSheet
        open={editCaseOpen}
        onOpenChange={setEditCaseOpen}
        caseData={caseData}
      />
      <ConfirmDialog
        open={confirmDeleteCaseOpen}
        onOpenChange={setConfirmDeleteCaseOpen}
        title="Delete this case?"
        description={`Are you sure you want to remove "${caseData.clientName}" (${caseData.caseNumber}) and its scheduled hearings from your active docket?`}
        confirmLabel="Delete Case"
        destructive
        loading={actionLoading === 'delete'}
        onConfirm={handleDeleteCase}
      />
      <ConfirmDialog
        open={Boolean(confirmDeleteHearingId)}
        onOpenChange={(open) => { if (!open) setConfirmDeleteHearingId(null); }}
        title="Delete this hearing?"
        description="This permanently removes the selected hearing entry from this case."
        confirmLabel="Delete Hearing"
        destructive
        loading={Boolean(confirmDeleteHearingId && actionLoading === confirmDeleteHearingId + '_del')}
        onConfirm={() => { if (confirmDeleteHearingId) return handleDeleteHearing(confirmDeleteHearingId); }}
      />
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="surface-card px-4 py-3 flex justify-between items-center">
      <span className="text-xs font-semibold text-muted-foreground">{label}</span>
      <span className="text-sm text-card-foreground font-medium text-right max-w-[60%] break-words">{value}</span>
    </div>
  );
}
