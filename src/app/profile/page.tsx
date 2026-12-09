"use client";
import Image from 'next/image';
import Link from 'next/link';
import { useState, useEffect, useRef } from 'react';
import { useStore } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/components/theme-watcher';
import {
  User, Moon, Sun, LogOut, LogIn, ShieldCheck, Pencil, Check, X,
  Camera, Trash2, RotateCcw, ArrowLeft, Download, Upload, Database, AlertTriangle,
} from 'lucide-react';
import { toast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { NotificationSettingsCard } from '@/components/notification-settings-card';
import {
  buildBackupFile,
  getBackupReminderInfo,
  parseAndVerifyBackupFile,
  planBackupRestore,
  recordBackupCompleted,
  type BackupReminderInfo,
  type RestorePlan,
  type VerifiedBackup,
} from '@/lib/backup';
import { downloadBlobFile } from '@/lib/pdf';

export default function ProfilePage() {
  const { cases, hearings, isGuestMode, resetGuestSampleData, restoreBackup } = useStore();
  const { user, isGuest, displayName, photoURL, profileError, authError, signInWithGoogle, updateDisplayName, updateProfilePhoto, logout } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const [loggingOut, setLoggingOut] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{ backup: VerifiedBackup; plan: RestorePlan } | null>(null);
  const [backupReminder, setBackupReminder] = useState<BackupReminderInfo>(() => getBackupReminderInfo());
  const photoInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  const toggleDark = toggleTheme;

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } catch {
      toast.add({ type: 'error', title: 'Logout failed', description: 'Please try again.' });
      setLoggingOut(false);
    }
  };

  const handleSaveName = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = nameDraft.trim();
    if (!trimmedName || trimmedName.length > 100) {
      toast.add({ type: 'error', title: 'Invalid name', description: 'Enter a name between 1 and 100 characters.' });
      return;
    }

    setSavingName(true);
    try {
      await updateDisplayName(trimmedName);
      setEditingName(false);
      toast.add({ type: 'success', title: 'Name updated' });
    } catch (error: unknown) {
      const code = error && typeof error === 'object' && 'code' in error &&
        typeof error.code === 'string' ? error.code : null;
      toast.add({
        type: 'error',
        title: 'Could not update name',
        description: code ? `Please try again (${code}).` : error instanceof Error ? error.message : 'Please try again.',
      });
    } finally {
      setSavingName(false);
    }
  };

  const handlePhotoSelection = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.add({ type: 'error', title: 'Unsupported image', description: 'Choose a JPG, PNG, or WebP image.' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.add({ type: 'error', title: 'Image is too large', description: 'Choose an image smaller than 5 MB.' });
      return;
    }
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  };

  const handleSavePhoto = async () => {
    if (!photoFile) return;
    setSavingPhoto(true);
    try {
      await updateProfilePhoto(photoFile);
      setPhotoFile(null);
      setPhotoPreview(null);
      toast.add({ type: 'success', title: 'Profile photo updated' });
    } catch (error: unknown) {
      const code = error && typeof error === 'object' && 'code' in error &&
        typeof error.code === 'string' ? error.code : null;
      toast.add({
        type: 'error',
        title: 'Could not update photo',
        description: code ? `Please try again (${code}).` : error instanceof Error ? error.message : 'Please try again.',
      });
    } finally {
      setSavingPhoto(false);
    }
  };

  const handleRemovePhoto = async () => {
    setSavingPhoto(true);
    try {
      await updateProfilePhoto(null);
      setPhotoFile(null);
      setPhotoPreview(null);
      toast.add({ type: 'success', title: 'Profile photo removed' });
    } catch (error: unknown) {
      const code = error && typeof error === 'object' && 'code' in error &&
        typeof error.code === 'string' ? error.code : null;
      toast.add({
        type: 'error',
        title: 'Could not remove photo',
        description: code ? `Please try again (${code}).` : error instanceof Error ? error.message : 'Please try again.',
      });
    } finally {
      setSavingPhoto(false);
    }
  };

  const handleExportBackup = async () => {
    if (exportingBackup) return;
    setExportingBackup(true);
    try {
      const accountLabel = user?.email || displayName || 'Local Guest Mode';
      const { json, filename, counts } = await buildBackupFile({ cases, hearings, accountLabel });
      const blob = new Blob([json], { type: 'application/json' });
      downloadBlobFile(blob, filename);
      setBackupReminder(recordBackupCompleted(counts.cases));
      toast.add({
        type: 'success',
        title: 'Backup Downloaded',
        description: `${filename} (${counts.cases} cases, ${counts.hearings} hearings)`,
      });
    } catch (error: unknown) {
      toast.add({
        type: 'error',
        title: 'Backup failed',
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    } finally {
      setExportingBackup(false);
    }
  };

  const handleBackupFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const backup = await parseAndVerifyBackupFile(text);
      const plan = planBackupRestore({
        existingCases: cases,
        existingHearings: hearings,
        backupCases: backup.cases,
        backupHearings: backup.hearings,
      });
      setPendingRestore({ backup, plan });
    } catch (error: unknown) {
      toast.add({
        type: 'error',
        title: 'Invalid backup file',
        description: error instanceof Error ? error.message : 'Could not parse backup JSON.',
      });
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore || restoringBackup) return;
    setRestoringBackup(true);
    try {
      const summary = await restoreBackup(pendingRestore.backup);
      setPendingRestore(null);
      toast.add({
        type: 'success',
        title: 'Backup Restored Safely',
        description: `${summary.casesAdded} added, ${summary.casesUpdated} updated, ${summary.casesPreserved} newer existing preserved.`,
      });
    } catch (error: unknown) {
      toast.add({
        type: 'error',
        title: 'Restore failed',
        description: error instanceof Error ? error.message : 'Could not restore records.',
      });
    } finally {
      setRestoringBackup(false);
    }
  };

  const activeCases = cases.filter(c => c.status === 'Active').length;
  const closedCases = cases.filter(c => c.status === 'Closed').length;
  const totalHearings = hearings.length;
  const completedHearings = hearings.filter(h => h.completed).length;

  return (
    <div className="page-enter">
      <div className="px-4 pt-5 pb-4 lg:px-0 lg:pt-0">
        <Link href="/" className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors">
          <ArrowLeft className="size-3.5" /> Back to Home
        </Link>
        <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">Profile &amp; Settings</h1>
        <p className="text-[13px] text-muted-foreground mt-0.5">Manage your account, appearance &amp; practice metrics</p>
      </div>

      <div className="px-4 pb-8 lg:px-0 lg:grid lg:grid-cols-[1.1fr_0.9fr] lg:gap-6 lg:items-start space-y-4 lg:space-y-0">
        <div className="space-y-4">
          {/* User Info */}
          <div className="surface-card p-5">
            <div className="flex items-start gap-4">
              {photoPreview || photoURL ? (
                <Image src={photoPreview || photoURL || ''} alt="Profile" width={64} height={64} unoptimized className="w-16 h-16 rounded-full object-cover border-2 border-border shrink-0" />
              ) : (
                <div className="w-16 h-16 bg-navy-900/10 dark:bg-navy-700/40 rounded-full flex items-center justify-center shrink-0">
                  <User className="w-7 h-7 text-navy-900 dark:text-sky-300" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                {editingName ? (
                  <form onSubmit={handleSaveName} className="space-y-2">
                    <label htmlFor="profile-name" className="text-xs font-medium text-muted-foreground">Display name</label>
                    <input
                      id="profile-name"
                      value={nameDraft}
                      onChange={event => setNameDraft(event.target.value)}
                      maxLength={100}
                      autoComplete="name"
                      className="w-full rounded-lg border border-border bg-card px-3 py-2 text-base text-card-foreground outline-none focus:border-navy-700"
                      required
                    />
                    <div className="flex gap-2">
                      <button type="submit" disabled={savingName} className="flex min-h-10 items-center gap-1.5 rounded-lg bg-navy-900 dark:bg-navy-600 px-3 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 disabled:opacity-60">
                        <Check className="size-3.5" />{savingName ? 'Saving…' : 'Save'}
                      </button>
                      <button type="button" onClick={() => setEditingName(false)} disabled={savingName} className="flex min-h-10 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-muted-foreground disabled:opacity-60">
                        <X className="size-3.5" />Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="text-lg font-bold text-card-foreground break-words">{displayName || user?.displayName || 'Advocate'}</div>
                    <button
                      type="button"
                      onClick={() => { setNameDraft(displayName || user?.displayName || ''); setEditingName(true); }}
                      className="mt-1 inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-navy-700 hover:underline dark:text-sky-400"
                    >
                      <Pencil className="size-3.5" />Edit name
                    </button>
                  </>
                )}
                <div className="text-sm text-muted-foreground truncate">{user?.email || 'Stored locally in this browser'}</div>
                {isGuest ? (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                      Local Guest Mode
                    </span>
                    <button
                      type="button"
                      onClick={signInWithGoogle}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 dark:bg-navy-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors"
                    >
                      <LogIn className="size-3.5" />
                      Sign in with Google
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400 font-medium mt-0.5">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Signed in with Google
                  </div>
                )}
                {authError && <p role="alert" className="mt-2 text-xs text-red-status">{authError}</p>}
                <div className="mt-4 border-t border-border pt-3">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handlePhotoSelection}
                    className="sr-only"
                    aria-label="Choose a profile photo"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      disabled={savingPhoto}
                      className="flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold text-card-foreground hover:bg-muted disabled:opacity-60"
                    >
                      <Camera className="size-4" />{photoFile ? 'Choose another photo' : photoURL ? 'Change photo' : 'Add profile photo'}
                    </button>
                    {photoFile && (
                      <button
                        type="button"
                        onClick={handleSavePhoto}
                        disabled={savingPhoto}
                        className="flex min-h-10 items-center gap-1.5 rounded-lg bg-navy-900 dark:bg-navy-600 px-3 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 disabled:opacity-60"
                      >
                        <Check className="size-3.5" />{savingPhoto ? 'Saving…' : 'Save photo'}
                      </button>
                    )}
                    {photoURL && !photoFile && (
                      <button
                        type="button"
                        onClick={handleRemovePhoto}
                        disabled={savingPhoto}
                        className="flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-red-status hover:bg-red-50 disabled:opacity-60 dark:hover:bg-red-900/20"
                      >
                        <Trash2 className="size-3.5" />Remove
                      </button>
                    )}
                  </div>
                  <p className="mt-2 text-[11px] text-muted-foreground">Saved only on this device · JPG, PNG, or WebP · up to 5 MB</p>
                </div>
              </div>
            </div>
            {profileError && <p role="alert" className="mt-3 text-xs text-red-status">{profileError}</p>}
          </div>

          {/* Settings */}
          <div id="settings" className="surface-card overflow-hidden scroll-mt-20">
            <button
              onClick={toggleDark}
              className="flex items-center justify-between w-full px-4 py-3.5 hover:bg-muted/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                {isDark ? <Moon className="w-5 h-5 text-sky-400" /> : <Sun className="w-5 h-5 text-amber-500" />}
                <div className="text-left">
                  <span className="block text-sm font-medium text-card-foreground">{isDark ? 'Night Mode' : 'Day Mode'}</span>
                  <span className="block text-[11px] text-muted-foreground">Switch light or dark appearance across all pages</span>
                </div>
              </div>
              <div className={`w-11 h-6 rounded-full transition-colors flex items-center px-0.5 ${isDark ? 'bg-navy-600 justify-end' : 'bg-slate-300 justify-start'}`}>
                <div className="w-5 h-5 bg-white rounded-full shadow-sm transition-transform" />
              </div>
            </button>

            <div className="h-px bg-border mx-4" />

            {isGuestMode ? (
              <button
                onClick={() => setConfirmResetOpen(true)}
                className="flex items-center gap-3 w-full px-4 py-3.5 hover:bg-muted/50 transition-colors"
              >
                <RotateCcw className="w-5 h-5 text-navy-700 dark:text-slate-300" />
                <span className="text-sm font-medium text-card-foreground">
                  Reset Sample Cases
                </span>
              </button>
            ) : (
              <button
                onClick={handleLogout}
                disabled={loggingOut}
                className="flex items-center gap-3 w-full px-4 py-3.5 hover:bg-muted/50 transition-colors disabled:opacity-60"
              >
                <LogOut className="w-5 h-5 text-red-status" />
                <span className="text-sm font-medium text-red-status">
                  {loggingOut ? 'Signing out…' : 'Sign Out'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Stats Column */}
        <div className="space-y-4">
          <div className="motion-stagger grid grid-cols-2 gap-3">
            <StatCard label="Active Cases" value={activeCases} />
            <StatCard label="Closed Cases" value={closedCases} />
            <StatCard label="Total Hearings" value={totalHearings} />
            <StatCard label="Completed Hearings" value={completedHearings} />
          </div>

          <NotificationSettingsCard />

          {/* Data Protection & Verified Backup/Restore */}
          <div id="backup" className="surface-card p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-navy-900/10 text-navy-900 dark:bg-navy-600/30 dark:text-sky-300">
                  <Database className="size-4" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-card-foreground">Data Protection &amp; Backups</h2>
                  <p className="text-xs text-muted-foreground">
                    {isGuest
                      ? 'Currently using local browser storage'
                      : 'Cloud Firestore database — independent of website hosting'}
                  </p>
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                  backupReminder.isDue
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {backupReminder.isDue ? 'Backup Due' : 'Up to Date'}
              </span>
            </div>

            {isGuest && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                <span>
                  Local Guest Mode records live only in this browser. Sign in with Google for automatic Firebase synchronization across devices, or download regular JSON backups below.
                </span>
              </div>
            )}

            <div className="rounded-xl border border-border bg-background p-3 text-xs space-y-1">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Last verified export</span>
                <span className="font-semibold text-foreground">
                  {backupReminder.lastBackupAt
                    ? new Date(backupReminder.lastBackupAt).toLocaleDateString()
                    : 'Not yet exported'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Protected records</span>
                <span className="font-semibold text-foreground">
                  {cases.length} cases · {hearings.length} hearings
                </span>
              </div>
            </div>

            <input
              ref={backupInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleBackupFileSelected}
              className="sr-only"
              aria-label="Choose AdvDiary backup JSON file"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleExportBackup}
                disabled={exportingBackup}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-navy-900 dark:bg-navy-600 px-3.5 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors disabled:opacity-60"
              >
                <Download className="size-3.5" />
                {exportingBackup ? 'Exporting…' : 'Export Verified Backup'}
              </button>

              <button
                type="button"
                onClick={() => backupInputRef.current?.click()}
                disabled={restoringBackup}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-background px-3.5 text-xs font-semibold text-foreground hover:bg-muted transition-colors disabled:opacity-60"
              >
                <Upload className="size-3.5" />
                Restore Backup (.json)
              </button>
            </div>

            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Exports include client details, case notes, fee history, and hearings with a SHA-256 checksum. Restoring performs a conflict-safe merge that preserves newer existing records. Server-side automated Cloud Firestore scheduled backups require upgrading Firebase to the paid Blaze plan.
            </p>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmResetOpen}
        onOpenChange={setConfirmResetOpen}
        title="Reset local sample cases?"
        description="This replaces only the local Guest Mode cases stored in this browser with the default sample dataset. Cloud Firestore data is untouched."
        confirmLabel="Reset Sample Cases"
        destructive
        onConfirm={() => {
          resetGuestSampleData();
          setConfirmResetOpen(false);
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingRestore)}
        onOpenChange={(open) => { if (!open && !restoringBackup) setPendingRestore(null); }}
        title="Confirm Safe Backup Restore"
        description={
          pendingRestore
            ? `Review before merging backup exported on ${new Date(pendingRestore.backup.exportedAt).toLocaleString()} (${
                pendingRestore.backup.checksumVerified ? 'SHA-256 checksum verified' : 'schema verified'
              }). Newer existing records will NOT be overwritten.`
            : ''
        }
        confirmLabel="Merge & Restore"
        loading={restoringBackup}
        onConfirm={handleConfirmRestore}
      >
        {pendingRestore && (
          <div className="rounded-xl border border-border bg-background p-3 text-xs space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">New cases to add</span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                +{pendingRestore.plan.casesToAdd.length}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Older/deleted cases to restore</span>
              <span className="font-semibold text-foreground">
                {pendingRestore.plan.casesToUpdate.length}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Newer existing cases preserved</span>
              <span className="font-semibold text-navy-700 dark:text-sky-400">
                {pendingRestore.plan.casesSkippedNewer}
              </span>
            </div>
            <div className="flex justify-between border-t border-border pt-1.5">
              <span className="text-muted-foreground">Hearings to add / update</span>
              <span className="font-semibold text-foreground">
                +{pendingRestore.plan.hearingsToAdd.length} / {pendingRestore.plan.hearingsToUpdate.length}
              </span>
            </div>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="surface-card kpi-card p-4 text-center">
      <div className="text-2xl font-bold text-card-foreground">{value}</div>
      <div className="text-[11px] text-muted-foreground font-medium mt-0.5">{label}</div>
    </div>
  );
}
