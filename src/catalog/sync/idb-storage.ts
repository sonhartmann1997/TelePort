import {
  CATALOG_IDB_NAME,
  CATALOG_IDB_STORES,
  CATALOG_IDB_VERSION,
  type DecryptedCatalogEntry,
  type SyncMetaRecord,
  type WatchProgressRecord,
  type WatchlistRecord,
} from './types-and-helpers';

// ============================================================================
// 5. IndexedDB Wrapper (with safe RAM fallback if IndexedDB is unavailable)
// ============================================================================

export class CatalogIdbError extends Error {
  public readonly isCatalogIdbError = true;
  public readonly operation: string;
  public readonly causeName: string;

  constructor(operation: string, cause?: unknown) {
    const causeName =
      cause && typeof cause === 'object' && 'name' in cause && typeof (cause as { name?: unknown }).name === 'string'
        ? (cause as { name: string }).name
        : 'UnknownError';
    const causeMsg =
      cause instanceof Error
        ? cause.message
        : cause && typeof cause === 'object' && 'message' in cause && typeof (cause as { message?: unknown }).message === 'string'
          ? (cause as { message: string }).message
          : String(cause || causeName);
    super(`CatalogIdbStorage.${operation} failed (${causeName}): ${causeMsg}`);
    this.name = causeName === 'QuotaExceededError' ? 'QuotaExceededError' : 'CatalogIdbError';
    this.operation = operation;
    this.causeName = causeName;
  }
}

export function isCatalogIdbError(err: unknown): err is CatalogIdbError {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { isCatalogIdbError?: unknown; name?: unknown; causeName?: unknown };
  return (
    rec.isCatalogIdbError === true ||
    rec.name === 'QuotaExceededError' ||
    rec.causeName === 'QuotaExceededError'
  );
}

export class CatalogIdbStorage {
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private ramCatalog = new Map<string, DecryptedCatalogEntry>();
  private ramProgress = new Map<string, WatchProgressRecord>();
  private ramWatchlist = new Map<string, WatchlistRecord>();
  private ramMeta = new Map<string, SyncMetaRecord>();

  private clearRamFallbackMaps(): void {
    this.ramCatalog.clear();
    this.ramProgress.clear();
    this.ramWatchlist.clear();
    this.ramMeta.clear();
  }

  public open(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(CATALOG_IDB_NAME, CATALOG_IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(CATALOG_IDB_STORES.MEDIA_CATALOG)) {
            const cat = db.createObjectStore(CATALOG_IDB_STORES.MEDIA_CATALOG, {
              keyPath: 'media_id',
            });
            cat.createIndex('tmdb_id', 'tmdb_id', { unique: false });
            cat.createIndex('media_type', 'media_type', { unique: false });
            cat.createIndex('revision_id', 'revision_id', { unique: false });
            cat.createIndex('updated_at', 'updated_at', { unique: false });
          }
          if (!db.objectStoreNames.contains(CATALOG_IDB_STORES.WATCH_PROGRESS)) {
            const prog = db.createObjectStore(CATALOG_IDB_STORES.WATCH_PROGRESS, {
              keyPath: 'progress_key',
            });
            prog.createIndex('media_id', 'media_id', { unique: false });
            prog.createIndex('updated_at', 'updated_at', { unique: false });
          }
          if (!db.objectStoreNames.contains(CATALOG_IDB_STORES.WATCHLIST)) {
            const wl = db.createObjectStore(CATALOG_IDB_STORES.WATCHLIST, {
              keyPath: 'watchlist_key',
            });
            wl.createIndex('media_id', 'media_id', { unique: false });
            wl.createIndex('updated_at', 'updated_at', { unique: false });
          }
          if (!db.objectStoreNames.contains(CATALOG_IDB_STORES.SYNC_META)) {
            db.createObjectStore(CATALOG_IDB_STORES.SYNC_META, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          // Once IndexedDB is open, never retain duplicate RAM copies (1-GB Fire TV / WebView protection)
          this.clearRamFallbackMaps();
          db.onclose = () => {
            this.dbPromise = null;
          };
          db.onversionchange = () => {
            try {
              db.close();
            } catch (_e) {}
            this.dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          this.dbPromise = null;
          resolve(null);
        };
        req.onblocked = () => {
          this.dbPromise = null;
          resolve(null);
        };
      } catch (_err) {
        this.dbPromise = null;
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  public async getAll<T>(storeName: string): Promise<T[]> {
    const db = await this.open();
    if (!db) {
      if (storeName === CATALOG_IDB_STORES.MEDIA_CATALOG) {
        return Array.from(this.ramCatalog.values()) as unknown as T[];
      }
      if (storeName === CATALOG_IDB_STORES.WATCH_PROGRESS) {
        return Array.from(this.ramProgress.values()) as unknown as T[];
      }
      if (storeName === CATALOG_IDB_STORES.WATCHLIST) {
        return Array.from(this.ramWatchlist.values()) as unknown as T[];
      }
      return Array.from(this.ramMeta.values()) as unknown as T[];
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (val: T[]) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      try {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => done(Array.isArray(req.result) ? (req.result as T[]) : []);
        req.onerror = () => done([]);
        tx.onerror = () => done([]);
        tx.onabort = () => done([]);
      } catch (_err) {
        done([]);
      }
    });
  }

  /**
   * Loads `media_catalog`, `watch_progress`, `watchlist`, and the requested `sync_meta` keys
   * in ONE single multi-store `readonly` IndexedDB transaction instead of 8 separate transactions
   * on app boot, providing an atomically consistent point-in-time snapshot.
   */
  public async loadHydrationSnapshot(metaKeys: string[]): Promise<{
    catalogRows: DecryptedCatalogEntry[];
    progressRows: WatchProgressRecord[];
    watchlistRows: WatchlistRecord[];
    metaValues: Record<string, unknown>;
  }> {
    const db = await this.open();
    if (!db) {
      const metaValues: Record<string, unknown> = {};
      for (const k of metaKeys) {
        const rec = this.ramMeta.get(k);
        if (rec && rec.value !== null && rec.value !== undefined) {
          metaValues[k] = rec.value;
        }
      }
      return {
        catalogRows: Array.from(this.ramCatalog.values()),
        progressRows: Array.from(this.ramProgress.values()),
        watchlistRows: Array.from(this.ramWatchlist.values()),
        metaValues,
      };
    }
    return new Promise((resolve) => {
      let settled = false;
      let catalogRows: DecryptedCatalogEntry[] = [];
      let progressRows: WatchProgressRecord[] = [];
      let watchlistRows: WatchlistRecord[] = [];
      const metaValues: Record<string, unknown> = {};
      const done = () => {
        if (settled) return;
        settled = true;
        resolve({ catalogRows, progressRows, watchlistRows, metaValues });
      };
      try {
        const storeNames = [
          CATALOG_IDB_STORES.MEDIA_CATALOG,
          CATALOG_IDB_STORES.WATCH_PROGRESS,
          CATALOG_IDB_STORES.WATCHLIST,
          CATALOG_IDB_STORES.SYNC_META,
        ];
        const tx = db.transaction(storeNames, 'readonly');
        const catReq = tx.objectStore(CATALOG_IDB_STORES.MEDIA_CATALOG).getAll();
        catReq.onsuccess = () => {
          if (Array.isArray(catReq.result)) {
            catalogRows = catReq.result as DecryptedCatalogEntry[];
          }
        };
        const progReq = tx.objectStore(CATALOG_IDB_STORES.WATCH_PROGRESS).getAll();
        progReq.onsuccess = () => {
          if (Array.isArray(progReq.result)) {
            progressRows = progReq.result as WatchProgressRecord[];
          }
        };
        const wlReq = tx.objectStore(CATALOG_IDB_STORES.WATCHLIST).getAll();
        wlReq.onsuccess = () => {
          if (Array.isArray(wlReq.result)) {
            watchlistRows = wlReq.result as WatchlistRecord[];
          }
        };
        const metaStore = tx.objectStore(CATALOG_IDB_STORES.SYNC_META);
        for (const key of metaKeys) {
          const req = metaStore.get(key);
          req.onsuccess = () => {
            const rec = req.result as SyncMetaRecord | undefined;
            if (rec && rec.value !== null && rec.value !== undefined) {
              metaValues[key] = rec.value;
            }
          };
        }
        tx.oncomplete = done;
        tx.onerror = done;
        tx.onabort = done;
      } catch (_err) {
        done();
      }
    });
  }

  public async get<T>(storeName: string, key: string): Promise<T | null> {
    const db = await this.open();
    if (!db) {
      if (storeName === CATALOG_IDB_STORES.MEDIA_CATALOG) {
        return (this.ramCatalog.get(key) as unknown as T) ?? null;
      }
      if (storeName === CATALOG_IDB_STORES.WATCH_PROGRESS) {
        return (this.ramProgress.get(key) as unknown as T) ?? null;
      }
      if (storeName === CATALOG_IDB_STORES.WATCHLIST) {
        return (this.ramWatchlist.get(key) as unknown as T) ?? null;
      }
      return (this.ramMeta.get(key) as unknown as T) ?? null;
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (val: T | null) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      try {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.get(key);
        req.onsuccess = () => done((req.result as T | undefined) ?? null);
        req.onerror = () => done(null);
        tx.onerror = () => done(null);
        tx.onabort = () => done(null);
      } catch (_err) {
        done(null);
      }
    });
  }

  public async put<T>(storeName: string, record: T): Promise<void> {
    const db = await this.open();
    if (!db) {
      if (storeName === CATALOG_IDB_STORES.MEDIA_CATALOG) {
        const r = record as unknown as DecryptedCatalogEntry;
        this.ramCatalog.set(r.media_id, r);
      } else if (storeName === CATALOG_IDB_STORES.WATCH_PROGRESS) {
        const r = record as unknown as WatchProgressRecord;
        this.ramProgress.set(r.progress_key, r);
      } else if (storeName === CATALOG_IDB_STORES.WATCHLIST) {
        const r = record as unknown as WatchlistRecord;
        this.ramWatchlist.set(r.watchlist_key, r);
      } else if (storeName === CATALOG_IDB_STORES.SYNC_META) {
        const r = record as unknown as SyncMetaRecord;
        this.ramMeta.set(r.key, r);
      }
      return;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (cause?: unknown) => {
        if (settled) return;
        settled = true;
        reject(new CatalogIdbError(`put(${storeName})`, cause));
      };
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(record);
        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error || new Error('TransactionAborted'));
      } catch (err) {
        fail(err);
      }
    });
  }

  public async putMetaBatch(records: SyncMetaRecord[]): Promise<void> {
    if (!records.length) return;
    const db = await this.open();
    if (!db) {
      for (const rec of records) {
        this.ramMeta.set(rec.key, rec);
      }
      return;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (cause?: unknown) => {
        if (settled) return;
        settled = true;
        reject(new CatalogIdbError('putMetaBatch', cause));
      };
      try {
        const tx = db.transaction(CATALOG_IDB_STORES.SYNC_META, 'readwrite');
        const store = tx.objectStore(CATALOG_IDB_STORES.SYNC_META);
        for (const rec of records) {
          store.put(rec);
        }
        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error || new Error('TransactionAborted'));
      } catch (err) {
        fail(err);
      }
    });
  }

  public async delete(storeName: string, key: string): Promise<void> {
    const db = await this.open();
    if (!db) {
      if (storeName === CATALOG_IDB_STORES.MEDIA_CATALOG) {
        this.ramCatalog.delete(key);
      } else if (storeName === CATALOG_IDB_STORES.WATCH_PROGRESS) {
        this.ramProgress.delete(key);
      } else if (storeName === CATALOG_IDB_STORES.WATCHLIST) {
        this.ramWatchlist.delete(key);
      } else if (storeName === CATALOG_IDB_STORES.SYNC_META) {
        this.ramMeta.delete(key);
      }
      return;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (cause?: unknown) => {
        if (settled) return;
        settled = true;
        reject(new CatalogIdbError(`delete(${storeName})`, cause));
      };
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error || new Error('TransactionAborted'));
      } catch (err) {
        fail(err);
      }
    });
  }

  public async applyCatalogBatch(
    upserts: DecryptedCatalogEntry[],
    deletes: string[],
    metaUpdates?: SyncMetaRecord[]
  ): Promise<void> {
    const hasMeta = Array.isArray(metaUpdates) && metaUpdates.length > 0;
    const db = await this.open();
    if (!db) {
      for (const item of upserts) {
        this.ramCatalog.set(item.media_id, item);
      }
      for (const id of deletes) {
        this.ramCatalog.delete(id);
      }
      if (hasMeta) {
        for (const rec of metaUpdates) {
          this.ramMeta.set(rec.key, rec);
        }
      }
      return;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (cause?: unknown) => {
        if (settled) return;
        settled = true;
        reject(new CatalogIdbError('applyCatalogBatch', cause));
      };
      try {
        const storeScope: string | string[] = hasMeta
          ? [CATALOG_IDB_STORES.MEDIA_CATALOG, CATALOG_IDB_STORES.SYNC_META]
          : CATALOG_IDB_STORES.MEDIA_CATALOG;
        const tx = db.transaction(storeScope, 'readwrite');
        const store = tx.objectStore(CATALOG_IDB_STORES.MEDIA_CATALOG);
        for (const item of upserts) {
          store.put(item);
        }
        for (const id of deletes) {
          store.delete(id);
        }
        if (hasMeta) {
          const metaStore = tx.objectStore(CATALOG_IDB_STORES.SYNC_META);
          for (const rec of metaUpdates) {
            metaStore.put(rec);
          }
        }
        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error || new Error('TransactionAborted'));
      } catch (err) {
        fail(err);
      }
    });
  }

  /**
   * Batches watch_progress & watchlist upserts/deletes into 1 single multi-store
   * IndexedDB transaction instead of N individual readwrite transactions per sync page.
   */
  public async applyUserStateBatch(
    progressUpserts: WatchProgressRecord[],
    progressDeletes: string[],
    watchlistUpserts: WatchlistRecord[],
    watchlistDeletes: string[]
  ): Promise<void> {
    if (
      progressUpserts.length === 0 &&
      progressDeletes.length === 0 &&
      watchlistUpserts.length === 0 &&
      watchlistDeletes.length === 0
    ) {
      return;
    }
    const db = await this.open();
    if (!db) {
      for (const rec of progressUpserts) {
        this.ramProgress.set(rec.progress_key, rec);
      }
      for (const key of progressDeletes) {
        this.ramProgress.delete(key);
      }
      for (const rec of watchlistUpserts) {
        this.ramWatchlist.set(rec.watchlist_key, rec);
      }
      for (const key of watchlistDeletes) {
        this.ramWatchlist.delete(key);
      }
      return;
    }
    const storeNames: string[] = [];
    if (progressUpserts.length > 0 || progressDeletes.length > 0) {
      storeNames.push(CATALOG_IDB_STORES.WATCH_PROGRESS);
    }
    if (watchlistUpserts.length > 0 || watchlistDeletes.length > 0) {
      storeNames.push(CATALOG_IDB_STORES.WATCHLIST);
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (cause?: unknown) => {
        if (settled) return;
        settled = true;
        reject(new CatalogIdbError('applyUserStateBatch', cause));
      };
      try {
        const tx = db.transaction(storeNames, 'readwrite');
        if (progressUpserts.length > 0 || progressDeletes.length > 0) {
          const pStore = tx.objectStore(CATALOG_IDB_STORES.WATCH_PROGRESS);
          for (const rec of progressUpserts) {
            pStore.put(rec);
          }
          for (const key of progressDeletes) {
            pStore.delete(key);
          }
        }
        if (watchlistUpserts.length > 0 || watchlistDeletes.length > 0) {
          const wStore = tx.objectStore(CATALOG_IDB_STORES.WATCHLIST);
          for (const rec of watchlistUpserts) {
            wStore.put(rec);
          }
          for (const key of watchlistDeletes) {
            wStore.delete(key);
          }
        }
        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error || new Error('TransactionAborted'));
      } catch (err) {
        fail(err);
      }
    });
  }

  /**
   * Epoch Protection: Clears ONLY the specified store (used exclusively for `media_catalog`).
   * Never touches `watch_progress` or `watchlist`.
   */
  public async clearMediaCatalogOnly(): Promise<void> {
    const db = await this.open();
    if (!db) {
      this.ramCatalog.clear();
      return;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (cause?: unknown) => {
        if (settled) return;
        settled = true;
        reject(new CatalogIdbError('clearMediaCatalogOnly', cause));
      };
      try {
        const tx = db.transaction(CATALOG_IDB_STORES.MEDIA_CATALOG, 'readwrite');
        tx.objectStore(CATALOG_IDB_STORES.MEDIA_CATALOG).clear();
        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error || new Error('TransactionAborted'));
      } catch (err) {
        fail(err);
      }
    });
  }

  /**
   * Account-Switch Protection: Clears ONLY `watch_progress` and `watchlist` (never touches `media_catalog`).
   */
  public async clearUserStateOnly(): Promise<void> {
    const db = await this.open();
    if (!db) {
      this.ramProgress.clear();
      this.ramWatchlist.clear();
      return;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (cause?: unknown) => {
        if (settled) return;
        settled = true;
        reject(new CatalogIdbError('clearUserStateOnly', cause));
      };
      try {
        const storeNames = [
          CATALOG_IDB_STORES.WATCH_PROGRESS,
          CATALOG_IDB_STORES.WATCHLIST,
        ];
        const tx = db.transaction(storeNames, 'readwrite');
        for (const name of storeNames) {
          tx.objectStore(name).clear();
        }
        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error || new Error('TransactionAborted'));
      } catch (err) {
        fail(err);
      }
    });
  }

  /**
   * Explicit Logout Wipe: Clears catalog, watch progress, watchlist, and sync cursors
   * so no decrypted titles or personal user state remain accessible after sign-out.
   */
  public async clearAllStores(): Promise<void> {
    this.clearRamFallbackMaps();
    const db = await this.open();
    if (!db) return;
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (cause?: unknown) => {
        if (settled) return;
        settled = true;
        reject(new CatalogIdbError('clearAllStores', cause));
      };
      try {
        const storeNames = [
          CATALOG_IDB_STORES.MEDIA_CATALOG,
          CATALOG_IDB_STORES.WATCH_PROGRESS,
          CATALOG_IDB_STORES.WATCHLIST,
          CATALOG_IDB_STORES.SYNC_META,
        ];
        const tx = db.transaction(storeNames, 'readwrite');
        for (const name of storeNames) {
          tx.objectStore(name).clear();
        }
        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error || new Error('TransactionAborted'));
      } catch (err) {
        fail(err);
      }
    });
  }

  public async close(): Promise<void> {
    const pending = this.dbPromise;
    this.dbPromise = null;
    if (!pending) return;
    try {
      const db = await pending;
      if (db) {
        db.close();
      }
    } catch (_err) {}
  }
}

