"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useStore } from "@/lib/store";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  clearScopedFeeDraft,
  clearWorkspaceFeeDrafts,
  getScopedFeeDraft,
  getWorkspaceFeeDraftList,
  setScopedFeeDraft,
  shouldInterceptLinkClick,
  shouldWarnBeforeUnload,
  type ScopedFeeDraft,
} from "@/lib/navigation-guard";

export interface NavigationGuardConfig {
  isDirty: () => boolean;
  title?: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onDiscard?: () => void;
}

interface UnsavedNavigationCtx {
  registerGuard: (config: NavigationGuardConfig) => () => void;
  requestNavigation: (navigateFn: () => void) => void;
  handleLinkClick: (e: MouseEvent<HTMLAnchorElement>, href: string) => void;
  getFeeDraft: (caseId: string) => ScopedFeeDraft | undefined;
  setFeeDraft: (
    caseId: string,
    draft: Omit<ScopedFeeDraft, "workspaceId" | "caseId" | "updatedAtMs">
  ) => void;
  clearFeeDraft: (caseId: string) => void;
  clearAllWorkspaceDrafts: () => void;
  workspaceDrafts: ScopedFeeDraft[];
}

const Ctx = createContext<UnsavedNavigationCtx | null>(null);

export function UnsavedNavigationProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { user } = useAuth();
  const { workspaceId } = useStore();
  const userUid = user?.uid || "";

  const guardRef = useRef<NavigationGuardConfig | null>(null);
  const pendingNavigateRef = useRef<(() => void) | null>(null);
  const [hasRegisteredGuard, setHasRegisteredGuard] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogConfig, setDialogConfig] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    cancelLabel: string;
  }>({
    title: "Discard unsaved fee changes?",
    description:
      "You have unsaved financial changes. Leaving this page will discard those edits without saving them.",
    confirmLabel: "Discard Changes",
    cancelLabel: "Keep Editing",
  });

  const [drafts, setDrafts] = useState<Record<string, ScopedFeeDraft>>({});

  // Clear all sensitive in-memory drafts on sign-out.
  useEffect(() => {
    if (!userUid || !workspaceId) {
      const timer = window.setTimeout(() => {
        setDrafts({});
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [userUid, workspaceId]);

  const registerGuard = useCallback((config: NavigationGuardConfig) => {
    guardRef.current = config;
    setHasRegisteredGuard(true);
    return () => {
      if (guardRef.current === config) {
        guardRef.current = null;
        setHasRegisteredGuard(false);
      }
    };
  }, []);

  const requestNavigation = useCallback((navigateFn: () => void) => {
    const guard = guardRef.current;
    if (!guard || !guard.isDirty()) {
      navigateFn();
      return;
    }
    if (pendingNavigateRef.current) return;
    pendingNavigateRef.current = navigateFn;
    setDialogConfig({
      title: guard.title ?? "Discard unsaved fee changes?",
      description:
        guard.description ??
        "You have unsaved financial changes. Leaving this page will discard those edits without saving them.",
      confirmLabel: guard.confirmLabel ?? "Discard Changes",
      cancelLabel: guard.cancelLabel ?? "Keep Editing",
    });
    setDialogOpen(true);
  }, []);

  const handleLinkClick = useCallback(
    (e: MouseEvent<HTMLAnchorElement>, href: string) => {
      const shouldIntercept = shouldInterceptLinkClick(
        {
          defaultPrevented: e.defaultPrevented,
          button: e.button,
          metaKey: e.metaKey,
          ctrlKey: e.ctrlKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          target: e.currentTarget.getAttribute("target"),
          hasDownload: e.currentTarget.hasAttribute("download"),
        },
        href
      );
      if (!shouldIntercept) return;
      const guard = guardRef.current;
      if (!guard || !guard.isDirty()) return;
      e.preventDefault();
      requestNavigation(() => router.push(href));
    },
    [requestNavigation, router]
  );

  const handleDialogOpenChange = useCallback((open: boolean) => {
    if (!open) {
      pendingNavigateRef.current = null;
    }
    setDialogOpen(open);
  }, []);

  const handleConfirmDiscard = useCallback(() => {
    const navigateFn = pendingNavigateRef.current;
    pendingNavigateRef.current = null;
    setDialogOpen(false);
    guardRef.current?.onDiscard?.();
    if (navigateFn) {
      navigateFn();
    }
  }, []);

  const getFeeDraft = useCallback(
    (caseId: string) => getScopedFeeDraft(drafts, workspaceId, caseId),
    [drafts, workspaceId]
  );

  const setFeeDraft = useCallback(
    (
      caseId: string,
      draft: Omit<ScopedFeeDraft, "workspaceId" | "caseId" | "updatedAtMs">
    ) => {
      if (!workspaceId || !caseId) return;
      setDrafts((prev) =>
        setScopedFeeDraft(prev, {
          ...draft,
          workspaceId,
          caseId,
          updatedAtMs: Date.now(),
        })
      );
    },
    [workspaceId]
  );

  const clearFeeDraft = useCallback(
    (caseId: string) => {
      if (!workspaceId || !caseId) return;
      setDrafts((prev) => clearScopedFeeDraft(prev, workspaceId, caseId));
    },
    [workspaceId]
  );

  const clearAllWorkspaceDrafts = useCallback(() => {
    if (!workspaceId) return;
    setDrafts((prev) => clearWorkspaceFeeDrafts(prev, workspaceId));
  }, [workspaceId]);

  const workspaceDrafts = useMemo(
    () => getWorkspaceFeeDraftList(drafts, workspaceId),
    [drafts, workspaceId]
  );

  const workspaceDraftCountRef = useRef(workspaceDrafts.length);
  useEffect(() => {
    workspaceDraftCountRef.current = workspaceDrafts.length;
  }, [workspaceDrafts.length]);

  const shouldAttachUnloadListener = workspaceDrafts.length > 0 || hasRegisteredGuard;

  useEffect(() => {
    if (!shouldAttachUnloadListener) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!shouldWarnBeforeUnload(workspaceDraftCountRef.current, Boolean(guardRef.current?.isDirty()))) {
        return;
      }
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [shouldAttachUnloadListener]);

  const value = useMemo<UnsavedNavigationCtx>(
    () => ({
      registerGuard,
      requestNavigation,
      handleLinkClick,
      getFeeDraft,
      setFeeDraft,
      clearFeeDraft,
      clearAllWorkspaceDrafts,
      workspaceDrafts,
    }),
    [
      registerGuard,
      requestNavigation,
      handleLinkClick,
      getFeeDraft,
      setFeeDraft,
      clearFeeDraft,
      clearAllWorkspaceDrafts,
      workspaceDrafts,
    ]
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <ConfirmDialog
        open={dialogOpen}
        onOpenChange={handleDialogOpenChange}
        title={dialogConfig.title}
        description={dialogConfig.description}
        confirmLabel={dialogConfig.confirmLabel}
        cancelLabel={dialogConfig.cancelLabel}
        destructive
        onConfirm={handleConfirmDiscard}
      />
    </Ctx.Provider>
  );
}

export function useUnsavedNavigation(): UnsavedNavigationCtx {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error("useUnsavedNavigation must be used within UnsavedNavigationProvider");
  }
  return ctx;
}
