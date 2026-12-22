import type { SyncStatusKind } from "./sync";

export function diaryReady(online: boolean, status: SyncStatusKind, cases: boolean,
  hearings: boolean, pending: boolean, conflicts: number) {
  return online && (status === "online" || status === "synced")
    && cases && hearings && !pending && conflicts === 0;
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
