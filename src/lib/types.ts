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
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Hearing {
  id: string;
  caseId: string;
  date: string;
  notes?: string;
  result?: string;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}
