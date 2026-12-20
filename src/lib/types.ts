export type WorkspaceRole = 'senior' | 'junior';

export interface Workspace {
  id: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMember {
  uid: string;
  email: string;
  displayName: string;
  role: 'junior';
  status: 'active' | 'inactive';
  workspaceId: string;
  invitedBy: string;
  inviteId: string;
  joinedAt: string;
  updatedAt: string;
}

export interface WorkspaceInvitation {
  id: string;
  workspaceId: string;
  seniorName: string;
  seniorEmail: string;
  inviteeName: string;
  inviteeEmail: string;
  status: 'pending' | 'accepted' | 'revoked';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  acceptedByUid?: string;
  acceptedAt?: string;
}

export interface UserWorkspaceLink {
  workspaceId: string;
  role: WorkspaceRole;
  seniorName?: string;
  seniorEmail?: string;
  updatedAt: string;
}

export interface CaseFinanceRecord {
  caseId: string;
  fee?: number;
  feesPaid?: number;
  updatedAt: string;
}

export interface CaseActivityEntry {
  id: string;
  caseId: string;
  action: 'case_created' | 'case_updated' | 'case_deleted' | 'hearing_added' | 'hearing_updated' | 'hearing_deleted';
  summary: string;
  actorUid: string;
  actorName: string;
  actorRole: WorkspaceRole;
  createdAt: string;
}

export interface Case {
  id: string;
  clientName: string;
  caseName?: string;
  caseNumber: string;
  court: string;
  status: 'Active' | 'Closed';
  clientPhone?: string;
  caseType?: string;
  oppositeParty?: string;
  cnrNumber?: string;
  stage?: string;
  fee?: number;
  feesPaid?: number;
  notes?: string;
  nextHearingDate?: string | null;
  ownerId: string;
  members: Record<string, string>;
  memberIds: string[];
  createdByUid?: string;
  createdByName?: string;
  createdByRole?: WorkspaceRole;
  updatedByUid?: string;
  updatedByName?: string;
  updatedByRole?: WorkspaceRole;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Hearing {
  id: string;
  ownerId?: string;
  caseId: string;
  date: string;
  time?: string;
  notes?: string;
  result?: string;
  completed: boolean;
  createdByUid?: string;
  createdByName?: string;
  updatedByUid?: string;
  updatedByName?: string;
  createdAt: string;
  updatedAt: string;
}

export type HearingMutationKind = "addHearing" | "updateHearing" | "deleteHearing" | "restoreComplete";

export interface HearingMutationReceipt {
  ownerId: string;
  mutationId: string;
  kind: HearingMutationKind;
  caseId: string;
  hearingId: string;
  actorUid: string;
  createdAt: string;
}
