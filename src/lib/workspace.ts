import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import type { User } from "firebase/auth";
import { db } from "./firebase";
import type {
  UserWorkspaceLink,
  WorkspaceInvitation,
  WorkspaceMember,
} from "./types";

function toIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === "string") return val;
  return new Date().toISOString();
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidInviteEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  return (
    normalized.length >= 5 &&
    normalized.length <= 200 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
  );
}

export function workspaceDoc(workspaceId: string) {
  return doc(db, "workspaces", workspaceId);
}

export function workspaceMembersCol(workspaceId: string) {
  return collection(db, "workspaces", workspaceId, "members");
}

export function workspaceMemberDoc(workspaceId: string, memberUid: string) {
  return doc(db, "workspaces", workspaceId, "members", memberUid);
}

export function userWorkspaceDoc(uid: string) {
  return doc(db, "userWorkspaces", uid);
}

export function invitationsCol() {
  return collection(db, "invitations");
}

export function invitationDoc(inviteId: string) {
  return doc(db, "invitations", inviteId);
}

/** Ensure the signed-in user has their own senior workspace doc and userWorkspaces link (non-destructive). */
export async function ensureOwnWorkspaceInitialized(
  user: User,
  displayName: string
): Promise<void> {
  const uid = user.uid;
  const email = normalizeEmail(user.email || "");
  const name = (displayName || user.displayName || "Advocate").trim().slice(0, 100);

  const wsRef = workspaceDoc(uid);
  const wsSnap = await getDoc(wsRef);
  if (!wsSnap.exists()) {
    await setDoc(wsRef, {
      ownerId: uid,
      ownerEmail: email,
      ownerName: name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const linkRef = userWorkspaceDoc(uid);
  const linkSnap = await getDoc(linkRef);
  if (!linkSnap.exists()) {
    await setDoc(linkRef, {
      workspaceId: uid,
      role: "senior",
      seniorName: name,
      seniorEmail: email,
      updatedAt: serverTimestamp(),
    });
  }
}

export function subscribeToUserWorkspaceLink(
  uid: string,
  onData: (link: UserWorkspaceLink | null, confirmed: boolean) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    userWorkspaceDoc(uid),
    { includeMetadataChanges: true },
    (snap) => {
      const confirmed = !snap.metadata.fromCache && !snap.metadata.hasPendingWrites;
      if (!snap.exists()) {
        onData(null, confirmed);
        return;
      }
      const d = snap.data() as Record<string, unknown>;
      onData({
        workspaceId: typeof d.workspaceId === "string" ? d.workspaceId : uid,
        role: d.role === "junior" ? "junior" : "senior",
        seniorName: typeof d.seniorName === "string" ? d.seniorName : undefined,
        seniorEmail: typeof d.seniorEmail === "string" ? d.seniorEmail : undefined,
        updatedAt: toIso(d.updatedAt),
      }, confirmed);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeToOwnMembership(
  workspaceId: string,
  memberUid: string,
  onData: (member: WorkspaceMember | null, confirmed: boolean) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    workspaceMemberDoc(workspaceId, memberUid),
    { includeMetadataChanges: true },
    (snap) => {
      const confirmed = !snap.metadata.fromCache && !snap.metadata.hasPendingWrites;
      if (!snap.exists()) {
        onData(null, confirmed);
        return;
      }
      onData(docToMember(snap.id, snap.data() as Record<string, unknown>), confirmed);
    },
    (err) => {
      onError?.(err);
    }
  );
}

function docToMember(id: string, d: Record<string, unknown>): WorkspaceMember {
  return {
    uid: typeof d.uid === "string" ? d.uid : id,
    email: typeof d.email === "string" ? d.email : "",
    displayName: typeof d.displayName === "string" ? d.displayName : "Junior Advocate",
    role: "junior",
    status: d.status === "inactive" ? "inactive" : "active",
    workspaceId: typeof d.workspaceId === "string" ? d.workspaceId : "",
    invitedBy: typeof d.invitedBy === "string" ? d.invitedBy : "",
    inviteId: typeof d.inviteId === "string" ? d.inviteId : "",
    joinedAt: toIso(d.joinedAt),
    updatedAt: toIso(d.updatedAt),
  };
}

function docToInvitation(id: string, d: Record<string, unknown>): WorkspaceInvitation {
  const status =
    d.status === "accepted" || d.status === "revoked" ? d.status : "pending";
  return {
    id,
    workspaceId: typeof d.workspaceId === "string" ? d.workspaceId : "",
    seniorName: typeof d.seniorName === "string" ? d.seniorName : "Senior Advocate",
    seniorEmail: typeof d.seniorEmail === "string" ? d.seniorEmail : "",
    inviteeName: typeof d.inviteeName === "string" ? d.inviteeName : "",
    inviteeEmail: typeof d.inviteeEmail === "string" ? d.inviteeEmail : "",
    status,
    createdBy: typeof d.createdBy === "string" ? d.createdBy : "",
    createdAt: toIso(d.createdAt),
    updatedAt: toIso(d.updatedAt),
    acceptedByUid: typeof d.acceptedByUid === "string" ? d.acceptedByUid : undefined,
    acceptedAt: d.acceptedAt ? toIso(d.acceptedAt) : undefined,
  };
}

export function subscribeToWorkspaceMembers(
  workspaceId: string,
  onData: (members: WorkspaceMember[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    workspaceMembersCol(workspaceId),
    (snap) => {
      const list = snap.docs
        .map((d) => docToMember(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.joinedAt.localeCompare(a.joinedAt));
      onData(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeToSentInvitations(
  workspaceId: string,
  onData: (invites: WorkspaceInvitation[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(invitationsCol(), where("workspaceId", "==", workspaceId));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => docToInvitation(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeToIncomingInvitations(
  email: string,
  onData: (invites: WorkspaceInvitation[], confirmed: boolean) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const normalized = normalizeEmail(email);
  if (!normalized) {
    onData([], false);
    return () => {};
  }
  const q = query(
    invitationsCol(),
    where("inviteeEmail", "==", normalized),
    where("status", "==", "pending")
  );
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      const confirmed = !snap.metadata.fromCache && !snap.metadata.hasPendingWrites;
      const list = snap.docs
        .map((d) => docToInvitation(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(list, confirmed);
    },
    (err) => {
      onError?.(err);
    }
  );
}

function generateSecureToken(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
  }
  return `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

export async function createJuniorInvitation({
  seniorUser,
  seniorName,
  inviteeName,
  inviteeEmail,
}: {
  seniorUser: User;
  seniorName: string;
  inviteeName: string;
  inviteeEmail: string;
}): Promise<WorkspaceInvitation> {
  const normalizedEmail = normalizeEmail(inviteeEmail);
  const trimmedName = inviteeName.trim().slice(0, 100);
  if (!trimmedName) {
    throw new Error("Junior advocate name is required.");
  }
  if (!isValidInviteEmail(normalizedEmail)) {
    throw new Error("Enter a valid Google email address.");
  }
  if (seniorUser.email && normalizeEmail(seniorUser.email) === normalizedEmail) {
    throw new Error("You cannot invite your own senior account email.");
  }

  const inviteId = generateSecureToken();
  const sEmail = normalizeEmail(seniorUser.email || "");
  const sName = (seniorName || seniorUser.displayName || "Senior Advocate")
    .trim()
    .slice(0, 100);

  await setDoc(invitationDoc(inviteId), {
    id: inviteId,
    workspaceId: seniorUser.uid,
    seniorName: sName,
    seniorEmail: sEmail,
    inviteeName: trimmedName,
    inviteeEmail: normalizedEmail,
    status: "pending",
    createdBy: seniorUser.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const nowIso = new Date().toISOString();
  return {
    id: inviteId,
    workspaceId: seniorUser.uid,
    seniorName: sName,
    seniorEmail: sEmail,
    inviteeName: trimmedName,
    inviteeEmail: normalizedEmail,
    status: "pending",
    createdBy: seniorUser.uid,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function revokeJuniorInvitation(inviteId: string): Promise<void> {
  await updateDoc(invitationDoc(inviteId), {
    status: "revoked",
    updatedAt: serverTimestamp(),
  });
}

export async function setJuniorMemberStatus(
  workspaceId: string,
  memberUid: string,
  status: "active" | "inactive"
): Promise<void> {
  await updateDoc(workspaceMemberDoc(workspaceId, memberUid), {
    status,
    updatedAt: serverTimestamp(),
  });
}

export async function removeJuniorMember(
  workspaceId: string,
  memberUid: string
): Promise<void> {
  await deleteDoc(workspaceMemberDoc(workspaceId, memberUid));
}

/**
 * Accept a pending invitation as the signed-in junior user.
 * Enforced by Firestore rules: email must match `request.auth.token.email`,
 * invitation must be `pending`, and member doc is created atomically.
 */
export async function acceptJuniorInvitation(
  user: User,
  displayName: string,
  invite: WorkspaceInvitation
): Promise<void> {
  const userEmail = normalizeEmail(user.email || "");
  if (!userEmail || userEmail !== normalizeEmail(invite.inviteeEmail)) {
    throw new Error("This invitation is addressed to a different email account.");
  }
  if (invite.workspaceId === user.uid) {
    throw new Error("You cannot join your own workspace as a junior.");
  }
  if (invite.status !== "pending") {
    throw new Error("This invitation is no longer pending.");
  }

  const batch = writeBatch(db);
  batch.set(workspaceMemberDoc(invite.workspaceId, user.uid), {
    uid: user.uid,
    email: userEmail,
    displayName: (displayName || user.displayName || invite.inviteeName || "Junior Advocate")
      .trim()
      .slice(0, 100),
    role: "junior",
    status: "active",
    workspaceId: invite.workspaceId,
    invitedBy: invite.createdBy,
    inviteId: invite.id,
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(invitationDoc(invite.id), {
    status: "accepted",
    acceptedByUid: user.uid,
    acceptedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(userWorkspaceDoc(user.uid), {
    workspaceId: invite.workspaceId,
    role: "junior",
    seniorName: invite.seniorName,
    seniorEmail: invite.seniorEmail,
    updatedAt: serverTimestamp(),
  });

  await batch.commit();
}

export async function switchToOwnSeniorWorkspace(
  user: User,
  displayName: string
): Promise<void> {
  await setDoc(userWorkspaceDoc(user.uid), {
    workspaceId: user.uid,
    role: "senior",
    seniorName: (displayName || user.displayName || "Advocate").trim().slice(0, 100),
    seniorEmail: normalizeEmail(user.email || ""),
    updatedAt: serverTimestamp(),
  });
}
