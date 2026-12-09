"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useStore } from "@/lib/store";
import { toast } from "@/components/ui/toast";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  createJuniorInvitation,
  removeJuniorMember,
  revokeJuniorInvitation,
  setJuniorMemberStatus,
  subscribeToSentInvitations,
  subscribeToWorkspaceMembers,
} from "@/lib/workspace";
import type { WorkspaceInvitation, WorkspaceMember } from "@/lib/types";
import {
  Users,
  UserPlus,
  Mail,
  CheckCircle2,
  XCircle,
  Trash2,
  Shield,
  LogOut,
  PauseCircle,
  PlayCircle,
} from "lucide-react";

export function TeamManagementCard() {
  const { user, displayName } = useAuth();
  const {
    workspaceId,
    workspaceRole,
    workspaceName,
    incomingInvitations,
    acceptInvitation,
    leaveWorkspace,
  } = useStore();

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<WorkspaceMember | null>(null);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);

  useEffect(() => {
    if (!user || workspaceRole !== "senior" || !workspaceId) {
      return;
    }

    const unsubMembers = subscribeToWorkspaceMembers(workspaceId, setMembers);
    const unsubInvites = subscribeToSentInvitations(workspaceId, setInvitations);

    return () => {
      unsubMembers();
      unsubInvites();
    };
  }, [user, workspaceRole, workspaceId]);

  const visibleMembers = workspaceRole === "senior" ? members : [];
  const visibleInvitations = workspaceRole === "senior" ? invitations : [];

  const handleInvite = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user || sending) return;
    setSending(true);
    try {
      await createJuniorInvitation({
        seniorUser: user,
        seniorName: displayName,
        inviteeName: inviteName,
        inviteeEmail: inviteEmail,
      });
      setInviteName("");
      setInviteEmail("");
      toast.add({
        type: "success",
        title: "Invitation Sent",
        description: "The junior advocate can sign in with their Google account to accept.",
      });
    } catch (err: unknown) {
      toast.add({
        type: "error",
        title: "Could not send invitation",
        description: err instanceof Error ? err.message : "Please check the email and try again.",
      });
    } finally {
      setSending(false);
    }
  };

  const handleRevoke = async (inviteId: string) => {
    setBusyId(inviteId);
    try {
      await revokeJuniorInvitation(inviteId);
      toast.add({ type: "success", title: "Invitation Revoked" });
    } catch {
      toast.add({ type: "error", title: "Could not revoke invitation" });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleMember = async (member: WorkspaceMember) => {
    if (!workspaceId) return;
    const nextStatus = member.status === "active" ? "inactive" : "active";
    setBusyId(member.uid);
    try {
      await setJuniorMemberStatus(workspaceId, member.uid, nextStatus);
      toast.add({
        type: "success",
        title: nextStatus === "active" ? "Junior Activated" : "Junior Deactivated",
      });
    } catch {
      toast.add({ type: "error", title: "Could not update member status" });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!confirmRemove || !workspaceId) return;
    setBusyId(confirmRemove.uid);
    try {
      await removeJuniorMember(workspaceId, confirmRemove.uid);
      setConfirmRemove(null);
      toast.add({
        type: "success",
        title: "Junior Removed",
        description: "Workspace access was revoked immediately.",
      });
    } catch {
      toast.add({ type: "error", title: "Could not remove junior" });
    } finally {
      setBusyId(null);
    }
  };

  const handleAccept = async (invite: WorkspaceInvitation) => {
    setBusyId(invite.id);
    try {
      await acceptInvitation(invite);
    } catch (err: unknown) {
      toast.add({
        type: "error",
        title: "Could not accept invitation",
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleLeave = async () => {
    setBusyId("leave");
    try {
      await leaveWorkspace();
      setConfirmLeaveOpen(false);
    } catch {
      toast.add({ type: "error", title: "Could not switch workspace" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div id="team" className="surface-card p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-navy-900/10 text-navy-900 dark:bg-navy-600/30 dark:text-sky-300">
            <Users className="size-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-card-foreground">Team Management</h2>
            <p className="text-xs text-muted-foreground">
              {workspaceRole === "senior"
                ? "Invite junior advocates to manage cases & hearings (fees stay private)"
                : `Connected as Junior Advocate to ${workspaceName}`}
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-navy-900/10 dark:bg-navy-600/30 px-2.5 py-0.5 text-[11px] font-semibold text-navy-900 dark:text-sky-300">
          <Shield className="size-3" />
          {workspaceRole === "senior" ? "Senior Owner" : "Junior"}
        </span>
      </div>

      {/* Incoming invitations for this user's Google email */}
      {incomingInvitations.length > 0 && (
        <div className="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3">
          <div className="text-xs font-bold text-sky-900 dark:text-sky-200">
            Pending Workspace Invitation{incomingInvitations.length > 1 ? "s" : ""}
          </div>
          {incomingInvitations.map((inv) => (
            <div
              key={inv.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg bg-card p-2.5 border border-border"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground truncate">
                  {inv.seniorName} ({inv.seniorEmail})
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Invited as Junior Advocate · Cases &amp; hearings only (fees remain private)
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleAccept(inv)}
                disabled={busyId === inv.id}
                className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-navy-900 dark:bg-navy-600 px-3 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 disabled:opacity-60"
              >
                <CheckCircle2 className="size-3.5" />
                {busyId === inv.id ? "Joining…" : "Accept & Join"}
              </button>
            </div>
          ))}
        </div>
      )}

      {workspaceRole === "junior" ? (
        <div className="rounded-xl border border-border bg-background p-3.5 space-y-3">
          <p className="text-xs text-muted-foreground leading-relaxed">
            You are working in <strong className="text-foreground">{workspaceName}</strong>. You can add and update shared cases and hearings. Financial records, fees, and team settings remain restricted to the senior advocate.
          </p>
          <button
            type="button"
            onClick={() => setConfirmLeaveOpen(true)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-red-status hover:bg-muted"
          >
            <LogOut className="size-3.5" />
            Switch to My Own Workspace
          </button>
        </div>
      ) : (
        <>
          {/* Invite Junior Form */}
          <form onSubmit={handleInvite} className="space-y-2.5 rounded-xl border border-border bg-background p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <UserPlus className="size-3.5 text-navy-700 dark:text-sky-400" />
              Invite Junior Advocate
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                maxLength={100}
                placeholder="Junior full name"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                required
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-xs text-foreground outline-none focus:border-navy-700"
              />
              <input
                type="email"
                maxLength={200}
                placeholder="Junior Google email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                required
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-xs text-foreground outline-none focus:border-navy-700"
              />
            </div>
            <button
              type="submit"
              disabled={sending}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-navy-900 dark:bg-navy-600 px-3.5 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 disabled:opacity-60"
            >
              <Mail className="size-3.5" />
              {sending ? "Sending…" : "Send Invitation"}
            </button>
          </form>

          {/* Active / Inactive Juniors */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Connected Juniors ({visibleMembers.length})
            </div>
            {visibleMembers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                No junior advocates connected yet.
              </div>
            ) : (
              visibleMembers.map((m) => (
                <div
                  key={m.uid}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-border bg-background p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">{m.displayName}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          m.status === "active"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-slate-500/15 text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {m.status === "active" ? "Active" : "Inactive"}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {m.email} · Joined {new Date(m.joinedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleMember(m)}
                      disabled={busyId === m.uid}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[11px] font-semibold text-foreground hover:bg-muted disabled:opacity-60"
                    >
                      {m.status === "active" ? (
                        <>
                          <PauseCircle className="size-3" /> Pause
                        </>
                      ) : (
                        <>
                          <PlayCircle className="size-3" /> Activate
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(m)}
                      disabled={busyId === m.uid}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 text-[11px] font-semibold text-red-status hover:bg-red-500/20 disabled:opacity-60"
                    >
                      <Trash2 className="size-3" /> Remove
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Sent Invitations */}
          {visibleInvitations.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Invitations ({visibleInvitations.length})
              </div>
              {visibleInvitations.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-border bg-background p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">{inv.inviteeName}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
                          inv.status === "pending"
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : inv.status === "accepted"
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-slate-500/15 text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {inv.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground truncate">{inv.inviteeEmail}</div>
                  </div>
                  {inv.status === "pending" && (
                    <button
                      type="button"
                      onClick={() => void handleRevoke(inv.id)}
                      disabled={busyId === inv.id}
                      className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[11px] font-semibold text-red-status hover:bg-muted disabled:opacity-60"
                    >
                      <XCircle className="size-3" /> Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(confirmRemove)}
        onOpenChange={(open) => {
          if (!open) setConfirmRemove(null);
        }}
        title="Remove junior advocate?"
        description={
          confirmRemove
            ? `${confirmRemove.displayName} (${confirmRemove.email}) will immediately lose access to your workspace cases and hearings.`
            : ""
        }
        confirmLabel="Remove Junior"
        destructive
        loading={Boolean(confirmRemove && busyId === confirmRemove.uid)}
        onConfirm={handleConfirmRemove}
      />

      <ConfirmDialog
        open={confirmLeaveOpen}
        onOpenChange={setConfirmLeaveOpen}
        title="Switch back to personal workspace?"
        description="You will switch from the senior advocate's shared workspace back to your own personal workspace."
        confirmLabel="Switch Workspace"
        loading={busyId === "leave"}
        onConfirm={handleLeave}
      />
    </div>
  );
}
