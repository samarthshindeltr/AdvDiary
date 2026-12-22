import type { Case, Hearing } from "./types";

export interface CloudSnapshotCache {
  cases: Case[];
  hearings: Hearing[];
  savedAtIso: string;
}

export interface CloudCacheLoadResult {
  cache: CloudSnapshotCache;
  migrated: boolean;
  source: "indexeddb" | "localstorage" | "empty";
  warning: string | null;
}

export interface CloudCacheSaveResult {
  saved: boolean;
  backend: "indexeddb" | "localstorage" | "none";
  warning: string | null;
}

export const CLOUD_CACHE_PREFIX = "advdiary-cloud-cache-v1";
export const LEGACY_OUTBOX_PREFIX = "advdiary-outbox-v1";
const PENDING_RECALC_PREFIX = "advdiary-pending-recalc-v1";
const RESTORE_PENDING_COMPLETIONS_KEY = "advdiary-restore-pending-completions-v1";
const DB_NAME = "advdiary-cloud-cache-db";
const DB_VERSION = 3;
const STORE_NAME = "snapshots";
const RECALC_STORE = "pendingRecalc";
const OUTBOX_STORE = "outbox";
const RESTORE_COMPLETIONS_STORE = "restorePendingCompletions";

export interface PendingCompletionRecord {
  key: string;
  backupChecksum: string;
  workspaceId: string;
  caseId: string;
  canonicalHearingId: string;
  mutationId: string;
  actorUid: string;
  expectedDate: string;
  expectedNotes?: string;
  result?: string;
  backupUpdatedAtIso: string;
  createdAtIso: string;
}

interface OutboxStoreRecord {
  scopeKey: string;
  queue: unknown[];
  updatedAtIso: string;
}

interface PendingRecalcRecord {
  scopeKey: string;
  caseIds: string[];
  updatedAtIso: string;
}

interface StoredSnapshotRecord extends CloudSnapshotCache {
  scopeKey: string;
}

function emptyCache(): CloudSnapshotCache {
  return { cases: [], hearings: [], savedAtIso: "" };
}

export function getLegacyCloudCacheKey(scopeKey: string): string {
  return `${CLOUD_CACHE_PREFIX}:${scopeKey}`;
}

export function readLegacyLocalStorageCache(scopeKey: string): CloudSnapshotCache | null {
  if (!scopeKey || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(getLegacyCloudCacheKey(scopeKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloudSnapshotCache>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      cases: Array.isArray(parsed.cases) ? parsed.cases : [],
      hearings: Array.isArray(parsed.hearings) ? parsed.hearings : [],
      savedAtIso: typeof parsed.savedAtIso === "string" ? parsed.savedAtIso : "",
    };
  } catch {
    return null;
  }
}

function removeLegacyLocalStorageCache(scopeKey: string): void {
  if (!scopeKey || typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(getLegacyCloudCacheKey(scopeKey));
  } catch {
    // Ignore storage removal errors
  }
}

function formatStorageError(err: unknown): string {
  if (err && typeof err === "object" && "name" in err && err.name === "QuotaExceededError") {
    return "Device storage is full. Offline cache could not be updated.";
  }
  return err instanceof Error && err.message
    ? err.message
    : "Local offline cache storage is unavailable in this browser.";
}

function openCacheDb(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "scopeKey" });
      }
      if (!database.objectStoreNames.contains(RECALC_STORE)) {
        database.createObjectStore(RECALC_STORE, { keyPath: "scopeKey" });
      }
      if (!database.objectStoreNames.contains(OUTBOX_STORE)) {
        database.createObjectStore(OUTBOX_STORE, { keyPath: "scopeKey" });
      }
      if (!database.objectStoreNames.contains(RESTORE_COMPLETIONS_STORE)) {
        database.createObjectStore(RESTORE_COMPLETIONS_STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open IndexedDB cloud cache."));
    req.onblocked = () => reject(new Error("IndexedDB cloud cache is blocked by another tab."));
  });
}

async function idbGetSnapshot(
  idb: IDBFactory,
  scopeKey: string
): Promise<StoredSnapshotRecord | null> {
  const database = await openCacheDb(idb);
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(scopeKey) as IDBRequest<StoredSnapshotRecord | undefined>;
    let result: StoredSnapshotRecord | null = null;
    req.onsuccess = () => {
      const rec = req.result;
      if (rec && Array.isArray(rec.cases) && Array.isArray(rec.hearings)) {
        result = {
          scopeKey,
          cases: rec.cases,
          hearings: rec.hearings,
          savedAtIso: typeof rec.savedAtIso === "string" ? rec.savedAtIso : "",
        };
      }
    };
    tx.oncomplete = () => {
      database.close();
      resolve(result);
    };
    tx.onerror = () => {
      database.close();
      reject(tx.error ?? new Error("Failed to read IndexedDB cloud cache."));
    };
    tx.onabort = () => {
      database.close();
      reject(tx.error ?? new Error("IndexedDB cloud cache read aborted."));
    };
  });
}

async function idbPutSnapshot(
  idb: IDBFactory,
  record: StoredSnapshotRecord
): Promise<void> {
  const database = await openCacheDb(idb);
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => {
      database.close();
      resolve();
    };
    tx.onerror = () => {
      database.close();
      reject(tx.error ?? new Error("Failed to write IndexedDB cloud cache."));
    };
    tx.onabort = () => {
      database.close();
      reject(tx.error ?? new Error("IndexedDB cloud cache write aborted."));
    };
  });
}

function resolveIdb(customIdb?: IDBFactory | null): IDBFactory | null {
  if (customIdb !== undefined) return customIdb;
  return typeof indexedDB !== "undefined" ? indexedDB : null;
}

/**
 * Load cloud cache from IndexedDB, idempotently migrating any legacy localStorage
 * snapshot without deleting the original until the IndexedDB copy is read-verified.
 */
export async function loadCloudCacheAsync(
  scopeKey: string,
  customIdb?: IDBFactory | null
): Promise<CloudCacheLoadResult> {
  if (!scopeKey) {
    return { cache: emptyCache(), migrated: false, source: "empty", warning: null };
  }

  const idb = resolveIdb(customIdb);
  const legacy = readLegacyLocalStorageCache(scopeKey);

  if (!idb) {
    if (legacy) {
      return {
        cache: legacy,
        migrated: false,
        source: "localstorage",
        warning: "IndexedDB is unavailable; using legacy browser storage.",
      };
    }
    return {
      cache: emptyCache(),
      migrated: false,
      source: "empty",
      warning: "IndexedDB is unavailable; offline cache is disabled in this browser.",
    };
  }

  try {
    const existing = await idbGetSnapshot(idb, scopeKey);
    if (existing) {
      // Safe cleanup if an earlier interrupted migration already verified IndexedDB
      if (legacy) removeLegacyLocalStorageCache(scopeKey);
      return {
        cache: {
          cases: existing.cases,
          hearings: existing.hearings,
          savedAtIso: existing.savedAtIso,
        },
        migrated: false,
        source: "indexeddb",
        warning: null,
      };
    }

    if (legacy) {
      const record: StoredSnapshotRecord = {
        scopeKey,
        cases: legacy.cases,
        hearings: legacy.hearings,
        savedAtIso: legacy.savedAtIso || new Date().toISOString(),
      };
      await idbPutSnapshot(idb, record);
      const verified = await idbGetSnapshot(idb, scopeKey);
      if (
        !verified ||
        verified.cases.length !== legacy.cases.length ||
        verified.hearings.length !== legacy.hearings.length
      ) {
        return {
          cache: legacy,
          migrated: false,
          source: "localstorage",
          warning: "Offline cache migration could not be verified; keeping legacy cache intact.",
        };
      }
      removeLegacyLocalStorageCache(scopeKey);
      return {
        cache: {
          cases: verified.cases,
          hearings: verified.hearings,
          savedAtIso: verified.savedAtIso,
        },
        migrated: true,
        source: "indexeddb",
        warning: null,
      };
    }

    return { cache: emptyCache(), migrated: false, source: "empty", warning: null };
  } catch (err) {
    const warning = formatStorageError(err);
    if (legacy) {
      return { cache: legacy, migrated: false, source: "localstorage", warning };
    }
    return { cache: emptyCache(), migrated: false, source: "empty", warning };
  }
}

/**
 * Persist cloud snapshot cache to IndexedDB with explicit error reporting.
 * Falls back to localStorage only when IndexedDB is unavailable, never silently dropping errors.
 */
export async function saveCloudCacheAsync(
  scopeKey: string,
  cases: Case[],
  hearings: Hearing[],
  customIdb?: IDBFactory | null
): Promise<CloudCacheSaveResult> {
  if (!scopeKey) {
    return { saved: false, backend: "none", warning: null };
  }

  const record: StoredSnapshotRecord = {
    scopeKey,
    cases,
    hearings,
    savedAtIso: new Date().toISOString(),
  };

  const idb = resolveIdb(customIdb);
  if (idb) {
    try {
      await idbPutSnapshot(idb, record);
      return { saved: true, backend: "indexeddb", warning: null };
    } catch (err) {
      return {
        saved: false,
        backend: "none",
        warning: formatStorageError(err),
      };
    }
  }

  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(
        getLegacyCloudCacheKey(scopeKey),
        JSON.stringify({
          cases,
          hearings,
          savedAtIso: record.savedAtIso,
        })
      );
      return {
        saved: true,
        backend: "localstorage",
        warning: "IndexedDB unavailable; saved offline cache to localStorage.",
      };
    } catch (err) {
      return {
        saved: false,
        backend: "none",
        warning: formatStorageError(err),
      };
    }
  }

  return {
    saved: false,
    backend: "none",
    warning: "Offline cache storage is unavailable in this browser.",
  };
}

function getPendingRecalcLsKey(scopeKey: string): string {
  return `${PENDING_RECALC_PREFIX}:${scopeKey}`;
}

export async function loadPendingRecalcAsync(
  scopeKey: string,
  customIdb?: IDBFactory | null
): Promise<string[]> {
  if (!scopeKey) return [];
  const idb = resolveIdb(customIdb);
  if (idb) {
    try {
      const database = await openCacheDb(idb);
      const list = await new Promise<string[]>((resolve, reject) => {
        const tx = database.transaction(RECALC_STORE, "readonly");
        const req = tx.objectStore(RECALC_STORE).get(scopeKey) as IDBRequest<PendingRecalcRecord | undefined>;
        let ids: string[] = [];
        req.onsuccess = () => {
          if (req.result && Array.isArray(req.result.caseIds)) {
            ids = req.result.caseIds.filter((x): x is string => typeof x === "string" && x.length > 0);
          }
        };
        tx.oncomplete = () => {
          database.close();
          resolve(ids);
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Failed to read pending recalculation queue."));
        };
        tx.onabort = () => {
          database.close();
          reject(tx.error ?? new Error("Pending recalculation read aborted."));
        };
      });
      return list;
    } catch {
      // Fall through to localStorage
    }
  }
  if (typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(getPendingRecalcLsKey(scopeKey));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }
  return [];
}

export async function savePendingRecalcAsync(
  scopeKey: string,
  caseIds: string[],
  customIdb?: IDBFactory | null
): Promise<void> {
  if (!scopeKey) return;
  const unique = [...new Set(caseIds.filter(Boolean))];
  const idb = resolveIdb(customIdb);
  if (idb) {
    try {
      const database = await openCacheDb(idb);
      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction(RECALC_STORE, "readwrite");
        tx.objectStore(RECALC_STORE).put({
          scopeKey,
          caseIds: unique,
          updatedAtIso: new Date().toISOString(),
        } satisfies PendingRecalcRecord);
        tx.oncomplete = () => {
          database.close();
          resolve();
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Failed to persist pending recalculation queue."));
        };
        tx.onabort = () => {
          database.close();
          reject(tx.error ?? new Error("Pending recalculation write aborted."));
        };
      });
      return;
    } catch {
      // Fallback to localStorage below
    }
  }
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(getPendingRecalcLsKey(scopeKey), JSON.stringify(unique));
    return;
  }
  throw new Error("Could not persist pending next-hearing recalculation queue.");
}

export function makePendingCompletionKey(
  backupChecksum: string,
  workspaceId: string,
  caseId: string,
  canonicalHearingId: string
): string {
  return `${backupChecksum}::${workspaceId}::${caseId}::${canonicalHearingId}`;
}

function readPendingCompletionsFromLs(): PendingCompletionRecord[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(RESTORE_PENDING_COMPLETIONS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as PendingCompletionRecord[]) : [];
  } catch {
    return [];
  }
}

function writePendingCompletionsToLs(records: PendingCompletionRecord[]): void {
  if (typeof localStorage === "undefined") {
    throw new Error("Durable local storage is unavailable for restore pending completions.");
  }
  localStorage.setItem(RESTORE_PENDING_COMPLETIONS_KEY, JSON.stringify(records));
}

export async function loadPendingCompletionsAsync(
  workspaceId: string,
  customIdb?: IDBFactory | null
): Promise<PendingCompletionRecord[]> {
  if (!workspaceId) return [];
  const idb = resolveIdb(customIdb);
  if (idb) {
    try {
      const database = await openCacheDb(idb);
      const records = await new Promise<PendingCompletionRecord[]>((resolve, reject) => {
        const tx = database.transaction(RESTORE_COMPLETIONS_STORE, "readonly");
        const store = tx.objectStore(RESTORE_COMPLETIONS_STORE);
        const req = store.getAll() as IDBRequest<PendingCompletionRecord[]>;
        let list: PendingCompletionRecord[] = [];
        req.onsuccess = () => {
          if (Array.isArray(req.result)) {
            list = req.result.filter((r) => r && r.workspaceId === workspaceId);
          }
        };
        tx.oncomplete = () => {
          database.close();
          resolve(list);
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Failed to read pending restore completions."));
        };
        tx.onabort = () => {
          database.close();
          reject(tx.error ?? new Error("Pending restore completions read aborted."));
        };
      });
      return records;
    } catch {
      // Fallback to localStorage
    }
  }
  return readPendingCompletionsFromLs().filter((r) => r.workspaceId === workspaceId);
}

/**
 * Durably persist pending completion records BEFORE creating completed hearings.
 * Throws explicitly if persistence fails so restoreBackup aborts without partial DB writes.
 */
export async function savePendingCompletionsAsync(
  records: PendingCompletionRecord[],
  customIdb?: IDBFactory | null
): Promise<void> {
  if (records.length === 0) return;
  const idb = resolveIdb(customIdb);
  if (idb) {
    try {
      const database = await openCacheDb(idb);
      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction(RESTORE_COMPLETIONS_STORE, "readwrite");
        const store = tx.objectStore(RESTORE_COMPLETIONS_STORE);
        for (const rec of records) {
          store.put(rec);
        }
        tx.oncomplete = () => {
          database.close();
          resolve();
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Failed to persist pending restore completions."));
        };
        tx.onabort = () => {
          database.close();
          reject(tx.error ?? new Error("Pending restore completions write aborted."));
        };
      });
      return;
    } catch (err) {
      // Try localStorage fallback; if that fails too, throw so restore aborts safely
      try {
        const existing = readPendingCompletionsFromLs();
        const byKey = new Map(existing.map((r) => [r.key, r]));
        for (const rec of records) byKey.set(rec.key, rec);
        writePendingCompletionsToLs([...byKey.values()]);
        return;
      } catch {
        throw err instanceof Error ? err : new Error("Could not durably persist restore pending state.");
      }
    }
  }
  const existing = readPendingCompletionsFromLs();
  const byKey = new Map(existing.map((r) => [r.key, r]));
  for (const rec of records) byKey.set(rec.key, rec);
  writePendingCompletionsToLs([...byKey.values()]);
}

function getLegacyOutboxLsKey(scopeKey: string): string {
  return `${LEGACY_OUTBOX_PREFIX}:${scopeKey}`;
}

function readLegacyOutboxFromLs<T extends { mutationId: string }>(scopeKey: string): T[] {
  if (typeof localStorage === "undefined" || !scopeKey) return [];
  try {
    const raw = localStorage.getItem(getLegacyOutboxLsKey(scopeKey));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? (parsed.filter((x) => x && typeof x.mutationId === "string") as T[])
      : [];
  } catch {
    return [];
  }
}

function deduplicateByMutationId<T extends { mutationId: string }>(...lists: T[][]): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (!item || typeof item.mutationId !== "string" || seen.has(item.mutationId)) continue;
      seen.add(item.mutationId);
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Load outbox with IndexedDB as the primary source of truth.
 * Idempotently migrates any legacy localStorage outbox entries into IndexedDB,
 * verifies every mutationId is stored before clearing the legacy localStorage key,
 * and falls back to localStorage only if IndexedDB is unavailable/fails.
 */
export async function loadOutboxAsync<T extends { mutationId: string }>(
  scopeKey: string,
  customIdb?: IDBFactory | null
): Promise<T[]> {
  if (!scopeKey) return [];
  // The read may migrate a legacy queue, so serialize it with edits and acknowledgements.
  return runWithOutboxLock(scopeKey, () => readOutboxUnlocked<T>(scopeKey, customIdb));
}

async function readOutboxUnlocked<T extends { mutationId: string }>(
  scopeKey: string,
  customIdb?: IDBFactory | null
): Promise<T[]> {
  const legacyItems = readLegacyOutboxFromLs<T>(scopeKey);
  const idb = resolveIdb(customIdb);

  if (idb) {
    try {
      const database = await openCacheDb(idb);
      const idbItems = await new Promise<T[]>((resolve, reject) => {
        const tx = database.transaction(OUTBOX_STORE, "readonly");
        const req = tx.objectStore(OUTBOX_STORE).get(scopeKey) as IDBRequest<OutboxStoreRecord | undefined>;
        let found: T[] = [];
        req.onsuccess = () => {
          if (req.result && Array.isArray(req.result.queue)) {
            found = req.result.queue.filter(
              (x): x is T => Boolean(x && typeof (x as { mutationId?: unknown }).mutationId === "string")
            );
          }
        };
        tx.oncomplete = () => {
          database.close();
          resolve(found);
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Failed to read IndexedDB outbox."));
        };
        tx.onabort = () => {
          database.close();
          reject(tx.error ?? new Error("IndexedDB outbox read aborted."));
        };
      });

      const merged = deduplicateByMutationId(idbItems, legacyItems);
      if (legacyItems.length > 0) {
        // saveOutboxAsync clears legacy localStorage ONLY if IndexedDB write + readback succeeds.
        await saveOutboxAsync(scopeKey, merged, customIdb);
      }
      return merged;
    } catch {
      // IndexedDB unavailable or failed -> fall through safely to legacy localStorage without clearing
    }
  }

  return legacyItems;
}

/**
 * Persist outbox queue to IndexedDB (primary) and verify every mutationId before
 * clearing legacy localStorage; falls back to localStorage only if IndexedDB fails.
 */
export async function saveOutboxAsync<T extends { mutationId: string }>(
  scopeKey: string,
  queue: T[],
  customIdb?: IDBFactory | null
): Promise<boolean> {
  if (!scopeKey) return false;
  const deduped = deduplicateByMutationId(queue);
  const expectedIds = deduped.map((m) => m.mutationId);
  const idb = resolveIdb(customIdb);

  if (idb) {
    try {
      const database = await openCacheDb(idb);
      const verified = await new Promise<boolean>((resolve, reject) => {
        const tx = database.transaction(OUTBOX_STORE, "readwrite");
        const store = tx.objectStore(OUTBOX_STORE);
        store.put({
          scopeKey,
          queue: deduped,
          updatedAtIso: new Date().toISOString(),
        } satisfies OutboxStoreRecord);
        let allIdsVerified = false;
        const verifyReq = store.get(scopeKey) as IDBRequest<OutboxStoreRecord | undefined>;
        verifyReq.onsuccess = () => {
          const savedQueue = Array.isArray(verifyReq.result?.queue) ? verifyReq.result.queue : [];
          const savedIdSet = new Set(
            savedQueue
              .map((x) => (x && typeof (x as { mutationId?: unknown }).mutationId === "string" ? (x as { mutationId: string }).mutationId : ""))
              .filter(Boolean)
          );
          allIdsVerified =
            savedIdSet.size === expectedIds.length && expectedIds.every((id) => savedIdSet.has(id));
        };
        tx.oncomplete = () => {
          database.close();
          resolve(allIdsVerified);
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Failed to write IndexedDB outbox."));
        };
        tx.onabort = () => {
          database.close();
          reject(tx.error ?? new Error("IndexedDB outbox write aborted."));
        };
      });
      if (verified) {
        if (typeof localStorage !== "undefined") {
          try {
            localStorage.removeItem(getLegacyOutboxLsKey(scopeKey));
          } catch {
            // Ignore cleanup failure; IDB is authoritative
          }
        }
        return true;
      }
    } catch {
      // Fallback to localStorage only when IndexedDB is unavailable or fails
    }
  }

  if (typeof localStorage !== "undefined") {
    try {
      const key = getLegacyOutboxLsKey(scopeKey);
      const encoded = JSON.stringify(deduped);
      localStorage.setItem(key, encoded);
      return localStorage.getItem(key) === encoded;
    } catch {
      return false;
    }
  }
  return false;
}

const outboxLockChains = new Map<string, Promise<void>>();

/**
 * Serialize outbox read-modify-write operations per workspace scopeKey so
 * rapid concurrent offline actions never overwrite each other's mutations.
 */
export async function runWithOutboxLock<R>(scopeKey: string, task: () => Promise<R>): Promise<R> {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return await navigator.locks.request("advdiary-outbox:" + scopeKey, task);
  }
  const prev = outboxLockChains.get(scopeKey) ?? Promise.resolve();
  const next = prev.then(task, task);
  const settled = next.then(
    () => undefined,
    () => undefined
  );
  outboxLockChains.set(scopeKey, settled);
  return next;
}

/**
 * Concurrency-safe, durable outbox enqueue:
 * 1. Acquires per-scopeKey serialization lock.
 * 2. Loads latest persisted outbox (IndexedDB primary, localStorage fallback).
 * 3. Deduplicates / coalesces using caller-provided merger (or appends by mutationId).
 * 4. Persists via saveOutboxAsync (IndexedDB + readback verification, localStorage fallback).
 * 5. Throws if both IndexedDB and localStorage fail — never reports false success.
 */
export async function enqueueOutboxMutationDurableAsync<T extends { mutationId: string }>(
  scopeKey: string,
  mutation: T,
  options?: {
    merge?: (current: T[], incoming: T) => T[];
    customIdb?: IDBFactory | null;
  }
): Promise<T[]> {
  if (!scopeKey) {
    throw new Error("Missing workspace scopeKey for offline queue persistence.");
  }
  const customIdb = options?.customIdb;
  return runWithOutboxLock(scopeKey, async () => {
    const persisted = await readOutboxUnlocked<T & ReplayState>(scopeKey, customIdb);
    if (persisted.some(item => item.mutationId === mutation.mutationId)) return persisted;
    // A previous network request may already have committed. Never fold another
    // change into its payload or reuse its receipt ID, even after restarting.
    const started = persisted.filter(item => item.replayStarted);
    const editable = persisted.filter(item => !item.replayStarted);
    const nextQueue = [...started, ...(options?.merge
      ? options.merge(editable, mutation)
      : [...editable, mutation])];
    const saved = await saveOutboxAsync(scopeKey, nextQueue, customIdb);
    if (!saved) {
      throw new Error(
        "Offline changes could not be saved to device storage (IndexedDB and localStorage both failed)."
      );
    }
    return nextQueue;
  });
}

type ReplayState = { replayStarted?: boolean };

// Keep the device lock only for the local transaction. A slow network must
// never prevent a new offline edit from being durably saved.
export function prepareOutboxReplayAsync<T extends { mutationId: string }>(
  scopeKey: string, customIdb?: IDBFactory | null
): Promise<T[]> {
  return runWithOutboxLock(scopeKey, async () => {
    const queue = await readOutboxUnlocked<T & ReplayState>(scopeKey, customIdb);
    if (queue.every(item => item.replayStarted)) return queue;
    const prepared = queue.map(item => ({ ...item, replayStarted: true }));
    if (!await saveOutboxAsync(scopeKey, prepared, customIdb)) {
      throw new Error("Could not secure pending changes on this device. Retry sync.");
    }
    const verified = await readOutboxUnlocked<T & ReplayState>(scopeKey, customIdb);
    if (verified.length !== prepared.length || !verified.every((item, i) =>
      item.replayStarted && item.mutationId === prepared[i].mutationId)) {
      throw new Error("Could not verify the pending changes. Retry sync.");
    }
    return verified;
  });
}

// Acknowledge just one mutation against the latest durable queue. Other edits
// may have arrived during the server request, including edits to this matter.
export function acknowledgeOutboxMutationAsync<T extends { mutationId: string }>(
  scopeKey: string, mutationId: string, recalcCaseId?: string, customIdb?: IDBFactory | null
): Promise<T[]> {
  return runWithOutboxLock(scopeKey, async () => {
    const current = await readOutboxUnlocked<T & ReplayState>(scopeKey, customIdb);
    if (!current.some(item => item.mutationId === mutationId && item.replayStarted)) {
      throw new Error("The pending edit could not be verified. Recheck this diary.");
    }
    const next = current.filter(item => item.mutationId !== mutationId);
    if (recalcCaseId) {
      await commitOutboxRemovalAndEnqueueRecalcAsync(scopeKey, recalcCaseId, next, customIdb);
    } else if (!await saveOutboxAsync(scopeKey, next, customIdb)) {
      throw new Error("Could not save sync progress on this device. Retry sync.");
    }
    const verified = await readOutboxUnlocked<T>(scopeKey, customIdb);
    if (verified.length !== next.length || !verified.every((item, i) => item.mutationId === next[i].mutationId)) {
      throw new Error("Could not verify sync progress on this device. Retry sync.");
    }
    return verified;
  });
}

/**
 * 1. Persist caseId into pendingRecalc.
 * 2. Re-read and verify queue persistence inside the SAME transaction (or storage readback).
 * 3. Only after verification succeeds does the caller (or multi-store IDB tx) remove the committed mutation from outbox.
 */
export async function enqueueAndVerifyPendingRecalcAsync(
  scopeKey: string,
  caseId: string,
  customIdb?: IDBFactory | null
): Promise<string[]> {
  if (!scopeKey || !caseId) throw new Error("Missing scopeKey or caseId for pending recalculation.");
  const idb = resolveIdb(customIdb);
  if (idb) {
    try {
      const database = await openCacheDb(idb);
      const verified = await new Promise<string[]>((resolve, reject) => {
        const tx = database.transaction(RECALC_STORE, "readwrite");
        const store = tx.objectStore(RECALC_STORE);
        const readReq = store.get(scopeKey) as IDBRequest<PendingRecalcRecord | undefined>;
        let targetList: string[] = [caseId];
        let verifiedPresent = false;
        readReq.onsuccess = () => {
          const prev = Array.isArray(readReq.result?.caseIds) ? readReq.result.caseIds : [];
          targetList = [...new Set([...prev.filter((x): x is string => typeof x === "string" && x.length > 0), caseId])];
          store.put({
            scopeKey,
            caseIds: targetList,
            updatedAtIso: new Date().toISOString(),
          } satisfies PendingRecalcRecord);
          const verifyReq = store.get(scopeKey) as IDBRequest<PendingRecalcRecord | undefined>;
          verifyReq.onsuccess = () => {
            verifiedPresent = Boolean(verifyReq.result?.caseIds?.includes(caseId));
          };
        };
        tx.oncomplete = () => {
          database.close();
          if (!verifiedPresent) {
            reject(new Error("Pending recalculation queue persistence verification failed."));
            return;
          }
          resolve(targetList);
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Failed to enqueue pending recalculation."));
        };
        tx.onabort = () => {
          database.close();
          reject(tx.error ?? new Error("Pending recalculation enqueue aborted."));
        };
      });
      return verified;
    } catch {
      // Fallback to verified localStorage write below
    }
  }
  if (typeof localStorage !== "undefined") {
    const key = getPendingRecalcLsKey(scopeKey);
    const prevRaw = localStorage.getItem(key);
    const prevParsed = prevRaw ? JSON.parse(prevRaw) : [];
    const nextList = [
      ...new Set([
        ...(Array.isArray(prevParsed) ? prevParsed.filter((x): x is string => typeof x === "string" && x.length > 0) : []),
        caseId,
      ]),
    ];
    localStorage.setItem(key, JSON.stringify(nextList));
    const checkRaw = localStorage.getItem(key);
    const checkParsed = checkRaw ? JSON.parse(checkRaw) : [];
    if (!Array.isArray(checkParsed) || !checkParsed.includes(caseId)) {
      throw new Error("LocalStorage pending recalculation persistence verification failed.");
    }
    return nextList;
  }
  throw new Error("Could not persist pending next-hearing recalculation queue.");
}

/**
 * Atomically persist caseId in pendingRecalc, verify persistence, and update the IndexedDB
 * outbox store within a single multi-store IndexedDB transaction (when IndexedDB is available).
 */
export async function commitOutboxRemovalAndEnqueueRecalcAsync(
  scopeKey: string,
  caseId: string,
  nextOutboxQueue: { mutationId: string }[],
  customIdb?: IDBFactory | null
): Promise<string[]> {
  if (!scopeKey || !caseId) throw new Error("Missing scopeKey or caseId.");
  const idb = resolveIdb(customIdb);
  if (idb) {
    try {
      const database = await openCacheDb(idb);
      const result = await new Promise<string[]>((resolve, reject) => {
        const tx = database.transaction([RECALC_STORE, OUTBOX_STORE], "readwrite");
        const recalcStore = tx.objectStore(RECALC_STORE);
        const outboxStore = tx.objectStore(OUTBOX_STORE);
        const readReq = recalcStore.get(scopeKey) as IDBRequest<PendingRecalcRecord | undefined>;
        let targetList: string[] = [caseId];
        let verifiedPresent = false;
        readReq.onsuccess = () => {
          const prev = Array.isArray(readReq.result?.caseIds) ? readReq.result.caseIds : [];
          targetList = [...new Set([...prev.filter((x): x is string => typeof x === "string" && x.length > 0), caseId])];
          recalcStore.put({
            scopeKey,
            caseIds: targetList,
            updatedAtIso: new Date().toISOString(),
          } satisfies PendingRecalcRecord);
          const verifyReq = recalcStore.get(scopeKey) as IDBRequest<PendingRecalcRecord | undefined>;
          verifyReq.onsuccess = () => {
            verifiedPresent = Boolean(verifyReq.result?.caseIds?.includes(caseId));
            if (!verifiedPresent) {
              try {
                tx.abort();
              } catch {
                // ignore abort error
              }
              return;
            }
            outboxStore.put({
              scopeKey,
              queue: nextOutboxQueue,
              updatedAtIso: new Date().toISOString(),
            } satisfies OutboxStoreRecord);
          };
        };
        tx.oncomplete = () => {
          database.close();
          if (!verifiedPresent) {
            reject(new Error("Pending recalculation verification failed before outbox removal."));
            return;
          }
          resolve(targetList);
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Atomic pendingRecalc + outbox update failed."));
        };
        tx.onabort = () => {
          database.close();
          reject(tx.error ?? new Error("Atomic pendingRecalc + outbox update aborted."));
        };
      });
      return result;
    } catch {
      // Persist the recalculation first so a crash can only cause a retry.
    }
  }
  const pending = await enqueueAndVerifyPendingRecalcAsync(scopeKey, caseId, customIdb);
  if (!await saveOutboxAsync(scopeKey, nextOutboxQueue, customIdb)) {
    throw new Error("Could not save hearing sync progress on this device. Retry sync.");
  }
  return pending;
}

/**
 * Remove caseId from pendingRecalc ONLY after server recalculation verification succeeds.
 */
export async function removeAndVerifyPendingRecalcAsync(
  scopeKey: string,
  caseId: string,
  customIdb?: IDBFactory | null
): Promise<string[]> {
  if (!scopeKey || !caseId) return [];
  const idb = resolveIdb(customIdb);
  if (idb) {
    try {
      const database = await openCacheDb(idb);
      const remaining = await new Promise<string[]>((resolve, reject) => {
        const tx = database.transaction(RECALC_STORE, "readwrite");
        const store = tx.objectStore(RECALC_STORE);
        const readReq = store.get(scopeKey) as IDBRequest<PendingRecalcRecord | undefined>;
        let nextList: string[] = [];
        let verifiedRemoved = false;
        readReq.onsuccess = () => {
          const prev = Array.isArray(readReq.result?.caseIds) ? readReq.result.caseIds : [];
          nextList = prev.filter((x): x is string => typeof x === "string" && x.length > 0 && x !== caseId);
          store.put({
            scopeKey,
            caseIds: nextList,
            updatedAtIso: new Date().toISOString(),
          } satisfies PendingRecalcRecord);
          const verifyReq = store.get(scopeKey) as IDBRequest<PendingRecalcRecord | undefined>;
          verifyReq.onsuccess = () => {
            verifiedRemoved = !verifyReq.result?.caseIds?.includes(caseId);
          };
        };
        tx.oncomplete = () => {
          database.close();
          if (!verifiedRemoved) {
            reject(new Error("Pending recalculation removal verification failed."));
            return;
          }
          resolve(nextList);
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Failed to remove pending recalculation entry."));
        };
        tx.onabort = () => {
          database.close();
          reject(tx.error ?? new Error("Pending recalculation removal aborted."));
        };
      });
      return remaining;
    } catch {
      // Fallback to localStorage cleanup below
    }
  }
  if (typeof localStorage !== "undefined") {
    const key = getPendingRecalcLsKey(scopeKey);
    const prevRaw = localStorage.getItem(key);
    const prevParsed = prevRaw ? JSON.parse(prevRaw) : [];
    const nextList = Array.isArray(prevParsed)
      ? prevParsed.filter((x): x is string => typeof x === "string" && x.length > 0 && x !== caseId)
      : [];
    localStorage.setItem(key, JSON.stringify(nextList));
    return nextList;
  }
  throw new Error("Could not update pending recalculation queue after server verification.");
}

export async function removePendingCompletionAsync(
  key: string,
  customIdb?: IDBFactory | null
): Promise<void> {
  if (!key) return;
  const idb = resolveIdb(customIdb);
  if (idb) {
    try {
      const database = await openCacheDb(idb);
      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction(RESTORE_COMPLETIONS_STORE, "readwrite");
        tx.objectStore(RESTORE_COMPLETIONS_STORE).delete(key);
        tx.oncomplete = () => {
          database.close();
          resolve();
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Failed to remove pending restore completion."));
        };
        tx.onabort = () => {
          database.close();
          reject(tx.error ?? new Error("Pending restore completion delete aborted."));
        };
      });
      return;
    } catch {
      // Fallback to localStorage cleanup
    }
  }
  if (typeof localStorage !== "undefined") {
    try {
      const filtered = readPendingCompletionsFromLs().filter((r) => r.key !== key);
      writePendingCompletionsToLs(filtered);
    } catch {
      // Ignore cleanup error on fallback
    }
  }
}

