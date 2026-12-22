import type { SyncStatusKind } from "./sync";

export function diaryReady(online: boolean, status: SyncStatusKind, cases: boolean,
  hearings: boolean, pending: boolean, conflicts: number) {
  return online && (status === "online" || status === "synced")
    && cases && hearings && !pending && conflicts === 0;
}

export function scheduleWarning(online: boolean, status: SyncStatusKind, cases: boolean,
  hearings: boolean, pending: boolean, conflicts: number, recovering: boolean, queueReady: boolean) {
  if (!online || status === "offline") return "Reconnect to verify your schedule.";
  if (conflicts) return "Resolve the sync conflict to verify your schedule.";
  if (status === "failed") return "Sync failed. Check the sync error and retry.";
  if (pending) return "Waiting for saved changes to sync.";
  if (recovering) return "Recovering saved changes. Keep this tab open.";
  if (!queueReady) return "Checking this device for unsent edits.";
  if (!cases && !hearings) return "Waiting for cases and hearings from the server.";
  if (!cases) return "Waiting for cases from the server.";
  if (!hearings) return "Waiting for hearings from the server.";
  if (!diaryReady(online, status, cases, hearings, pending, conflicts)) return "Waiting for sync to finish.";
  return null;
}

// One instance per subscription lifetime. A server-confirmed empty result is
// authoritative. An empty SDK cache cannot erase the last known diary.
export function createDiaryTracker() {
  const confirmed = { cases: false, hearings: false };
  const received = { cases: false, hearings: false };
  const complete = () => confirmed.cases && confirmed.hearings;
  return {
    complete,
    received,
    update(source: keyof typeof confirmed, metadata: { fromCache: boolean; hasPendingWrites: boolean }) {
      confirmed[source] = !metadata.fromCache && !metadata.hasPendingWrites;
      const apply = !metadata.fromCache || metadata.hasPendingWrites;
      if (apply) received[source] = true;
      return { confirmed: confirmed[source], apply };
    },
    fail(source: keyof typeof confirmed) {
      confirmed[source] = false;
    },
  };
}

// Re-read the parent inside the transaction. A different device may have
// changed the next date after this tab rendered the detail page.
export function canCreateInitialHearing(parent: Record<string, unknown> | undefined, date: string) {
  return Boolean(parent && !parent.deletedAt && parent.status !== "Closed" && parent.nextHearingDate === date);
}

// Never start personal listeners or replay writes while a Junior link is resolving.
export function resolveDiaryWorkspace(uid: string,
  link: { role: string; workspaceId: string } | null,
  member: { uid: string; workspaceId: string; status: string } | null) {
  if (!uid || !link) return "";
  if (link.role === "senior") return link.workspaceId === uid ? uid : "";
  if (link.role !== "junior" || link.workspaceId === uid || member?.uid !== uid ||
      member.status !== "active" || member.workspaceId !== link.workspaceId) return "";
  return link.workspaceId;
}

// Counts describe the saved view only. Never infer an empty day from a missing cache.
export function displayDiaryCount(count: number, verified: boolean, offline: boolean, saved: boolean) {
  return verified || (offline && (saved || count > 0)) ? count : "—";
}
