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
const DB_NAME = "advdiary-cloud-cache-db";
const DB_VERSION = 1;
const STORE_NAME = "snapshots";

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
