export interface LinkClickLike {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  target?: string | null;
  hasDownload?: boolean;
}

/** Return true when href is an app-internal relative path. */
export function isInternalAppHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed.startsWith("/")) return false;
  if (trimmed.startsWith("//")) return false;
  return true;
}

/**
 * Determine whether a link click should be intercepted by the in-app unsaved-changes guard.
 * Preserves modifier keys, non-primary clicks, new-tab targets, downloads, external links,
 * and already-prevented events.
 */
export function shouldInterceptLinkClick(click: LinkClickLike, href: string): boolean {
  if (click.defaultPrevented) return false;
  if (click.button !== 0) return false;
  if (click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return false;
  if (click.target && click.target !== "_self") return false;
  if (click.hasDownload) return false;
  return isInternalAppHref(href);
}

export interface ScopedFeeDraft {
  workspaceId: string;
  caseId: string;
  agreedDraft: string;
  paidDraft: string;
  baseFee?: number;
  baseFeesPaid?: number;
  updatedAtMs: number;
}

export function makeFeeDraftKey(workspaceId: string, caseId: string): string {
  return `${workspaceId}:${caseId}`;
}

export function setScopedFeeDraft(
  drafts: Record<string, ScopedFeeDraft>,
  draft: ScopedFeeDraft
): Record<string, ScopedFeeDraft> {
  if (!draft.workspaceId || !draft.caseId) return drafts;
  const key = makeFeeDraftKey(draft.workspaceId, draft.caseId);
  return { ...drafts, [key]: draft };
}

export function getScopedFeeDraft(
  drafts: Record<string, ScopedFeeDraft>,
  workspaceId: string,
  caseId: string
): ScopedFeeDraft | undefined {
  if (!workspaceId || !caseId) return undefined;
  return drafts[makeFeeDraftKey(workspaceId, caseId)];
}

export function clearScopedFeeDraft(
  drafts: Record<string, ScopedFeeDraft>,
  workspaceId: string,
  caseId: string
): Record<string, ScopedFeeDraft> {
  if (!workspaceId || !caseId) return drafts;
  const key = makeFeeDraftKey(workspaceId, caseId);
  if (!(key in drafts)) return drafts;
  const next = { ...drafts };
  delete next[key];
  return next;
}

export function clearWorkspaceFeeDrafts(
  drafts: Record<string, ScopedFeeDraft>,
  workspaceId: string
): Record<string, ScopedFeeDraft> {
  if (!workspaceId) return {};
  const prefix = `${workspaceId}:`;
  let changed = false;
  const next: Record<string, ScopedFeeDraft> = {};
  for (const [key, value] of Object.entries(drafts)) {
    if (key.startsWith(prefix)) {
      changed = true;
    } else {
      next[key] = value;
    }
  }
  return changed ? next : drafts;
}

export function getWorkspaceFeeDraftList(
  drafts: Record<string, ScopedFeeDraft>,
  workspaceId: string
): ScopedFeeDraft[] {
  if (!workspaceId) return [];
  const prefix = `${workspaceId}:`;
  return Object.entries(drafts)
    .filter(([key]) => key.startsWith(prefix))
    .map(([, value]) => value);
}

/** Return true if saved server values changed after the unsaved draft was captured. */
export function hasRestoredFeeServerMismatch(
  draft: ScopedFeeDraft,
  currentFee: number | undefined,
  currentFeesPaid: number | undefined
): boolean {
  return draft.baseFee !== currentFee || draft.baseFeesPaid !== currentFeesPaid;
}

/** Return true when document unload should be guarded due to unsaved drafts or a dirty page guard. */
export function shouldWarnBeforeUnload(
  workspaceDraftCount: number,
  isGuardDirty: boolean
): boolean {
  return workspaceDraftCount > 0 || isGuardDirty;
}
