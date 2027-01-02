import {
  BUCKET_SIZE_CATALOG,
  BUCKET_SIZE_USER_STATE,
  INFLATE_MAX_CATALOG_BYTES,
  INFLATE_MAX_USER_STATE_BYTES,
  buildCatalogAad,
  buildCatalogAadV2,
  buildProgressAad,
  buildProgressAadV2,
  buildSourcesAad,
  buildSourcesAadV2,
  buildWatchlistAad,
  buildWatchlistAadV2,
  bytesToBase64Url,
  decryptGcmJsonAuto,
  encryptGcmJsonV2,
  hkdfSha256Bytes,
  randomBytes,
} from '../crypto/teleport-crypto';
import {
  bytesToHex,
  decryptGcmV2Envelope,
  deriveR2SnapshotPaths,
  importGcmV2HkdfBaseKey,
  normalizePublicHttpsOriginUrl,
  sha256,
  verifyR2SnapshotManifest,
  type R2SnapshotManifestSigned,
} from '../crypto/teleport-crypto-v2';
import {
  TelePortClientKeyring,
  TelePortKeyring,
  translateDeviceErrorToGerman,
} from '../crypto/teleport-keyring';

import {
  CATALOG_IDB_STORES,
  LOCAL_PROGRESS_SAVE_INTERVAL_MS,
  DEFAULT_CATALOG_SYNC_LIMIT,
  IOS_BANNER_DISMISSED_KEY,
  LAST_FOCUS_STORAGE_KEY,
  normalizeSearchText,
  normalizeGermanTranslit,
  extractQualityBadgesFromCatalogMeta,
  selectPreferredStreamSource,
  executeWithExponentialBackoff,
  detectClientFeatures,
  enforceNoReferrerOnTmdbImages,
  generateIdempotencyKey,
  makeProgressKey,
  makeWatchlistKey,
  canonicalizeMediaId,
  getLegacySeriesAliasMediaId,
  buildMediaId,
  type MediaType,
  type CatalogMetaPayload,
  type TelePortNativeAuthStatus,
  type TelePortNativeBridgeApi,
  type DecryptedCatalogEntry,
  type CatalogSyncRow,
  type CatalogSyncProgressState,
  type CatalogSyncResult,
  type CatalogSourceKind,
  type TmdbSyncConfig,
  type TelegramSyncPostConfig,
  type StreamSourceManifestItem,
  type DecryptedSourcesManifest,
  type PreferredSourceSelection,
  type WatchProgressPayload,
  type WatchProgressRecord,
  type WatchlistItemPayload,
  type WatchlistRecord,
  type SyncMetaRecord,
  type FeatureDetectionReport,
  type LocalSearchOptions,
  type SourcePreferenceOptions,
  type BootstrapCatalogResult,
  type FocusHintSnapshot,
} from './sync/types-and-helpers';
import { CatalogIdbStorage, isCatalogIdbError } from './sync/idb-storage';

export * from './sync/types-and-helpers';

// ============================================================================
// 6. Main TelePortCatalogSyncEngine Class
// ============================================================================

export class TelePortCatalogSyncEngine {
  private readonly storage = new CatalogIdbStorage();
  private readonly keyring: TelePortClientKeyring;

  private catalogMap = new Map<string, DecryptedCatalogEntry>();
  private progressMap = new Map<string, WatchProgressRecord>();
  private watchlistMap = new Map<string, WatchlistRecord>();
  private lastLocalProgressWriteMs = new Map<string, number>();

  private hydrated = false;
  private lifecycleBound = false;
  private tmdbImageObserver: MutationObserver | null = null;
  private workerReachable: boolean | null = null;
  private syncInFlight: Promise<CatalogSyncResult> | null = null;
  private pendingAutoResyncAfterInFlight = false;
  private autoResyncInFlight: Promise<CatalogSyncResult | null> | null = null;
  private initInFlight: Promise<void> | null = null;
  private syncProgress: CatalogSyncProgressState = {
    active: false,
    phase: 'idle',
    loadedCount: 0,
    upsertedInRun: 0,
    currentRev: 0,
    headRev: 0,
    totalEstimate: 0,
    percent: 0,
    isInitialSync: false,
    errorCode: null,
    kcommitMismatchCount: 0,
    errorMessage: '',
  };
  private userStatePullInFlight: Promise<{
    ok: boolean;
    progressMerged: number;
    watchlistMerged: number;
  }> | null = null;
  private progressSyncInFlight = new Map<string, Promise<boolean>>();
  private watchlistSyncInFlight = new Map<string, Promise<boolean>>();
  private progressWriteSeq = new Map<string, number>();
  private watchlistWriteSeq = new Map<string, number>();
  private watchlistToggleChain = new Map<string, Promise<unknown>>();
  private userStateSyncedOnce = false;

  // TV D-Pad Focus Restore State
  private lastFocusedElement: HTMLElement | null = null;
  private lastFocusHint: FocusHintSnapshot | null = null;
  private focusTrackingBound = false;
  private cachedCatalogCursorRev = 0;
  private cachedDbEpochId = '';
  private cachedUserStateUserHash = '';
  private profileHeadRevisionMap = new Map<string, number>();
  private authoritativeProfileHeadSet = new Set<string>();
  private lazySourcesCache = new Map<
    string,
    {
      expiresAt: number;
      etag: string;
      dbEpochId: string;
      media_id: string;
      season: number;
      episode: number;
      revision_id: number;
      key_version: number;
      manifest: DecryptedSourcesManifest;
      storageChannelsEmpty: boolean;
    }
  >();
  private lazySourcesInFlight = new Map<
    string,
    Promise<{
      ok: boolean;
      media_id: string;
      season: number;
      episode: number;
      revision_id: number;
      key_version: number;
      manifest: DecryptedSourcesManifest | null;
      selection: PreferredSourceSelection;
      error?: string;
      errorCode?: string;
      httpStatus?: number;
      retryAfterSec?: number;
      storageChannelsEmpty?: boolean;
    }>
  >();

  private migratedFromUserHash = '';
  private lastCatalogSource: CatalogSourceKind = 'local_offline';
  private serverStateSyncOptOut = false;
  private tgSyncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private tgSyncPushInFlight: Promise<{
    ok: boolean;
    message_id?: number;
    edited?: boolean;
    skippedUnchanged?: boolean;
    format?: 'text' | 'document';
    error?: string;
  }> | null = null;
  private persistedLazySourcesLoaded = false;

  constructor(keyring: TelePortClientKeyring = TelePortKeyring) {
    this.keyring = keyring;
    if (typeof this.keyring.onLiveAppKeyAvailable === 'function') {
      this.keyring.onLiveAppKeyAvailable((ev) => {
        void this.handleLiveAppKeyAvailable(ev).catch(() => null);
      });
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('tp:v1-account-switched', (ev: Event) => {
        const detail = (ev as CustomEvent<{ nextUserHash?: string }>)?.detail;
        const nextUh = String(detail?.nextUserHash || '').trim();
        this.migratedFromUserHash = '';
        void this.clearUserSessionState()
          .then(() => {
            this.cachedUserStateUserHash = nextUh;
            if (nextUh) return this.setMetaValue('user_state_user_hash', nextUh);
            return null;
          })
          .catch(() => null);
      });
      window.addEventListener('tp:account-linked-telegram', (ev: Event) => {
        const detail = (
          ev as CustomEvent<{ previous_user_hash?: string; user_hash?: string }>
        )?.detail;
        const prevUh = String(detail?.previous_user_hash || '').trim();
        const nextUh = String(detail?.user_hash || '').trim();
        if (prevUh && nextUh && prevUh !== nextUh) {
          void this.handleAccountLinkedTelegramMigration(prevUh, nextUh).catch(() => null);
        }
      });
      window.addEventListener('tp:v1-db-epoch-changed', (ev: Event) => {
        const detail = (ev as CustomEvent<{ newEpoch?: string; previousEpoch?: string }>)?.detail;
        const nextEpoch = String(detail?.newEpoch || '').trim();
        if (!nextEpoch) return;
        void this.handleEpochChangeIfNeeded(nextEpoch)
          .then((didReset) => {
            if (didReset && this.hasDecryptableLiveAppKey()) {
              if (this.syncInFlight) {
                this.pendingAutoResyncAfterInFlight = true;
                return null;
              }
              return this.syncCatalogDelta({ forceFull: false });
            }
            return null;
          })
          .catch(() => null);
      });
    }
  }

  public getSyncProgressState(): CatalogSyncProgressState {
    return { ...this.syncProgress };
  }

  private hasDecryptableLiveAppKey(keyVersion?: number): boolean {
    if (typeof this.keyring.hasLiveAppKey === 'function') {
      return this.keyring.hasLiveAppKey(keyVersion);
    }
    const allKeys = this.keyring.getAllLiveAppKeysMap();
    if (typeof keyVersion === 'number' && Number.isSafeInteger(keyVersion) && keyVersion >= 1) {
      const k = allKeys.get(keyVersion);
      return Boolean(k && k.byteLength === 32);
    }
    for (const k of allKeys.values()) {
      if (k && k.byteLength === 32) return true;
    }
    return false;
  }

  private emitSyncProgress(patch: Partial<CatalogSyncProgressState>): void {
    this.syncProgress = {
      ...this.syncProgress,
      ...patch,
    };
    if (typeof window !== 'undefined') {
      try {
        // Zero-Leak: payload contains ONLY counts, revisions, percent and phase (no titles/keys)
        window.dispatchEvent(
          new CustomEvent('tp:v1-catalog-sync-progress', {
            detail: { ...this.syncProgress },
          })
        );
      } catch (_e) {}
    }
  }

  private dispatchCatalogSyncedEvent(syncResult: CatalogSyncResult): void {
    if (typeof window === 'undefined') return;
    const detail = {
      ok: syncResult.ok,
      mode: syncResult.offline ? 'local_offline' : 'online',
      catalogCount: this.catalogMap.size,
      upserted: syncResult.upserted,
      deleted: syncResult.deleted,
      deletedMediaIds: Array.isArray(syncResult.deletedMediaIds) ? syncResult.deletedMediaIds : [],
      epochReset: Boolean(syncResult.epochReset),
      dbEpochId: syncResult.dbEpochId,
      blockedByMissingKey: Boolean(syncResult.blockedByMissingKey),
      syncResult,
    };
    try {
      window.dispatchEvent(new CustomEvent('tp:v1-catalog-synced', { detail }));
      const w = window as unknown as {
        __onTelePortV1CatalogSynced?: (res: unknown) => void;
      };
      if (typeof w.__onTelePortV1CatalogSynced === 'function') {
        w.__onTelePortV1CatalogSynced(detail);
      }
    } catch (_e) {}
  }

  public async clearUserSessionState(opts: { closeDb?: boolean } = {}): Promise<void> {
    this.cachedUserStateUserHash = '';
    this.catalogMap.clear();
    this.progressMap.clear();
    this.watchlistMap.clear();
    this.lastLocalProgressWriteMs.clear();
    this.progressSyncInFlight.clear();
    this.watchlistSyncInFlight.clear();
    this.progressWriteSeq.clear();
    this.watchlistWriteSeq.clear();
    this.watchlistToggleChain.clear();
    this.profileHeadRevisionMap.clear();
    this.authoritativeProfileHeadSet.clear();
    this.lazySourcesCache.clear();
    this.lazySourcesInFlight.clear();
    this.persistedLazySourcesLoaded = false;
    this.tgSyncPushInFlight = null;
    this.userStatePullInFlight = null;
    this.userStateSyncedOnce = false;
    this.syncProgress = {
      active: false,
      phase: 'idle',
      loadedCount: 0,
      upsertedInRun: 0,
      currentRev: 0,
      headRev: 0,
      totalEstimate: 0,
      percent: 0,
      isInitialSync: false,
      errorCode: null,
      kcommitMismatchCount: 0,
      errorMessage: '',
    };
    this.cachedCatalogCursorRev = 0;
    this.cachedDbEpochId = '';
    await this.storage.clearAllStores();
    if (opts.closeDb) {
      this.hydrated = false;
      await this.storage.close();
    }
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('tp:v1-watchlist-updated', { detail: { watchlistCount: 0 } }));
      } catch (_e) {}
    }
  }

  // --------------------------------------------------------------------------
  // Initialization, Feature Detection, Local 0-Worker Start & UI Resilience
  // --------------------------------------------------------------------------

  public getNativeBridge(): TelePortNativeBridgeApi | null {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as { TelePortNative?: TelePortNativeBridgeApi };
    return w.TelePortNative && typeof w.TelePortNative === 'object' ? w.TelePortNative : null;
  }

  public isNativeBridgeActive(): boolean {
    const bridge = this.getNativeBridge();
    return Boolean(bridge && typeof bridge.getLocalCatalogPage === 'function');
  }

  public getNativeConnectionStatus(): TelePortNativeAuthStatus | null {
    const bridge = this.getNativeBridge();
    if (!bridge || typeof bridge.getNativeAuthStatus !== 'function') return null;
    try {
      const raw = bridge.getNativeAuthStatus();
      const parsed = JSON.parse(raw || '{}') as TelePortNativeAuthStatus;
      if (parsed && typeof parsed === 'object') {
        return {
          ...parsed,
          ok: Boolean(parsed.ok),
          paired: Boolean(parsed.paired),
          tdlib_authorized: Boolean(parsed.tdlib_authorized),
          catalog_count: Number(parsed.catalog_count || 0),
        };
      }
    } catch (_e) {}
    return null;
  }

  private convertNativeRowToCatalogEntry(rawRow: Record<string, unknown>): DecryptedCatalogEntry | null {
    const mediaId = String(rawRow.media_id || '').trim();
    if (!mediaId) return null;
    const rawMeta = (rawRow.meta && typeof rawRow.meta === 'object' ? rawRow.meta : {}) as Record<string, unknown>;
    const mediaType: MediaType = String(rawRow.media_type || rawMeta.media_type || 'movie').toLowerCase() === 'tv' ? 'tv' : 'movie';
    const tmdbId = Number(rawRow.tmdb_id || rawMeta.tmdb_id || mediaId.replace(/^(?:m|s|tv)_/i, '') || 0);
    const posterRaw =
      String(rawMeta.poster_path || rawMeta.poster || rawMeta.poster_url || rawRow.poster_path || rawRow.poster_url || '').trim();
    const backdropRaw =
      String(rawMeta.backdrop_path || rawMeta.backdrop || rawMeta.backdrop_url || rawRow.backdrop_path || rawRow.backdrop_url || '').trim();
    const meta: CatalogMetaPayload = {
      ...rawMeta,
      title: String(rawMeta.title || rawMeta.name || rawRow.title || rawRow.original_title || mediaId).trim(),
      original_title: String(rawMeta.original_title || rawRow.original_title || '').trim() || undefined,
      overview: String(rawMeta.overview || rawRow.overview || '').trim() || undefined,
      genres: (rawMeta.genres as string[] | string | undefined) || (String(rawRow.genres_text || '').trim() || undefined),
      year: (rawMeta.year as string | number | undefined) || (Number(rawRow.release_year || 0) > 0 ? Number(rawRow.release_year) : undefined),
      poster_path: posterRaw || undefined,
      backdrop_path: backdropRaw || undefined,
      vote_average: Number(rawMeta.vote_average ?? rawRow.rating ?? 0) || undefined,
    };
    const searchFields = this.buildSearchableStrings(meta, mediaType);
    return {
      media_id: mediaId,
      tmdb_id: Number.isFinite(tmdbId) ? tmdbId : 0,
      media_type: mediaType,
      revision_id: Number(rawRow.revision_id || 0),
      key_version: Number(rawRow.key_version || 1),
      updated_at: Number(rawRow.updated_at || Date.now()),
      meta,
      quality_badges: extractQualityBadgesFromCatalogMeta(meta),
      search_norm: searchFields.norm,
      search_de_norm: searchFields.deNorm,
      title_norm: searchFields.titleNorm,
      orig_title_norm: searchFields.origTitleNorm,
      genres_norm: searchFields.genresNorm,
      year_str: searchFields.yearStr,
    };
  }

  /**
   * Hydrates `catalogMap` primarily from Android `TeleportLocalCatalogDb` via `window.TelePortNative`
   * to prevent Split-Brain between native KeystoreVault/SQLite and WebView IndexedDB.
   */
  public hydrateFromNativeBridge(): number {
    const bridge = this.getNativeBridge();
    if (!bridge || typeof bridge.getLocalCatalogPage !== 'function') return 0;
    const loadedMap = new Map<string, DecryptedCatalogEntry>();
    const pageSize = 200;
    let offset = 0;
    // When native SQLCipher pagination is available, hydrate a lean recent window into JS RAM
    // (1-GB Fire TV RAM safety + fast boot) while discover/search query all 34k+ rows directly from SQLCipher.
    const hasNativePagedBrowse =
      typeof bridge.getLocalCatalogSortedPage === 'function' &&
      typeof bridge.getLocalCatalogCount === 'function';
    const maxPages = hasNativePagedBrowse ? 10 : 50;
    let readSucceeded = false;
    for (let page = 0; page < maxPages; page++) {
      let arr: unknown[] = [];
      try {
        const rawJson = bridge.getLocalCatalogPage('', pageSize, offset);
        const parsed = JSON.parse(rawJson || '[]');
        if (!Array.isArray(parsed)) break;
        arr = parsed;
        if (page === 0) readSucceeded = true;
      } catch (_err) {
        break;
      }
      if (arr.length === 0) break;
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const entry = this.convertNativeRowToCatalogEntry(item as Record<string, unknown>);
        if (entry) {
          loadedMap.set(entry.media_id, entry);
        }
      }
      if (arr.length < pageSize) break;
      offset += pageSize;
    }
    if (readSucceeded) {
      this.catalogMap = loadedMap;
    }
    return loadedMap.size;
  }

  private bindNativeBridgeRefreshHooks(): void {
    if (typeof window === 'undefined' || !this.isNativeBridgeActive()) return;
    const w = window as unknown as {
      __tpOnCatalogSynced?: (totalCatalogCount?: number) => void;
      __tpOnNativePaired?: () => void;
      __tpOnNativeTdlibReady?: (tgUserId?: unknown) => void;
      __tpOnNativeStatusChanged?: () => void;
      __tpOnNativeProgressUpdated?: (payload?: unknown) => void;
      __tpCatalogBridgeHooksBound?: boolean;
    };
    if (w.__tpCatalogBridgeHooksBound) return;
    w.__tpCatalogBridgeHooksBound = true;

    const refreshFromNativeAndNotify = (reportedTotal?: number) => {
      const count = this.hydrateFromNativeBridge();
      const status = this.getNativeConnectionStatus();
      const effectiveCount = Math.max(
        count || this.catalogMap.size,
        Number.isFinite(Number(reportedTotal)) && Number(reportedTotal) > 0 ? Number(reportedTotal) : 0,
        Number(status?.catalog_count || 0)
      );
      try {
        window.dispatchEvent(
          new CustomEvent('tp:v1-catalog-synced', {
            detail: {
              ok: true,
              mode: 'native_bridge',
              catalogCount: effectiveCount,
              nativeStatus: status,
            },
          })
        );
      } catch (_e) {}
    };

    const prevOnSynced = w.__tpOnCatalogSynced;
    w.__tpOnCatalogSynced = (totalCatalogCount?: number) => {
      refreshFromNativeAndNotify(totalCatalogCount);
      if (typeof prevOnSynced === 'function') {
        try { prevOnSynced(totalCatalogCount); } catch (_e) {}
      }
    };

    const prevOnPaired = w.__tpOnNativePaired;
    w.__tpOnNativePaired = () => {
      refreshFromNativeAndNotify();
      if (typeof prevOnPaired === 'function') {
        try { prevOnPaired(); } catch (_e) {}
      }
    };

    const prevOnTdlibReady = w.__tpOnNativeTdlibReady;
    w.__tpOnNativeTdlibReady = (tgUserId?: unknown) => {
      refreshFromNativeAndNotify();
      if (typeof prevOnTdlibReady === 'function') {
        try { prevOnTdlibReady(tgUserId); } catch (_e) {}
      }
    };

    const prevOnNativeStatusChanged = w.__tpOnNativeStatusChanged;
    w.__tpOnNativeStatusChanged = () => {
      refreshFromNativeAndNotify();
      if (typeof prevOnNativeStatusChanged === 'function') {
        try { prevOnNativeStatusChanged(); } catch (_e) {}
      }
    };

    const prevOnProgressUpdated = w.__tpOnNativeProgressUpdated;
    w.__tpOnNativeProgressUpdated = (payload?: unknown) => {
      try {
        void this.applyNativeWatchProgressUpdate(payload);
      } catch (_e) {}
      if (typeof prevOnProgressUpdated === 'function') {
        try { prevOnProgressUpdated(payload); } catch (_e) {}
      }
    };
  }

  public async applyNativeWatchProgressUpdate(rawPayload: unknown): Promise<WatchProgressRecord | null> {
    let parsed: Record<string, unknown> | null = null;
    if (rawPayload && typeof rawPayload === 'object') {
      parsed = rawPayload as Record<string, unknown>;
    } else if (typeof rawPayload === 'string' && rawPayload.trim()) {
      try {
        const obj = JSON.parse(rawPayload);
        if (obj && typeof obj === 'object') parsed = obj as Record<string, unknown>;
      } catch (_e) {
        return null;
      }
    }
    if (!parsed) return null;
    const mediaId = canonicalizeMediaId(String(parsed.media_id || ''));
    if (!mediaId) return null;
    const profileId = String(parsed.profile_id || 'default').trim() || 'default';
    const season = Number.isFinite(Number(parsed.season)) ? Math.max(0, Math.floor(Number(parsed.season))) : 0;
    const episode = Number.isFinite(Number(parsed.episode)) ? Math.max(0, Math.floor(Number(parsed.episode))) : 0;
    const positionSec = Math.max(0, Number(parsed.position_sec || 0));
    const durationSec = Math.max(0, Number(parsed.duration_sec || 0));
    const updatedAt = Math.max(Date.now(), Number(parsed.updated_at || 0));
    const completed = durationSec > 30 && positionSec / durationSec >= 0.92;
    const progressKey = makeProgressKey(profileId, mediaId, season, episode);
    const existing = this.progressMap.get(progressKey);
    const catItem = this.catalogMap.get(mediaId);
    const record: WatchProgressRecord = {
      progress_key: progressKey,
      profile_id: profileId,
      media_id: mediaId,
      season,
      episode,
      revision_id: existing?.revision_id ?? 0,
      key_version: existing?.key_version ?? (this.keyring.getHighestSeenKeyVersion() || 1),
      updated_at: updatedAt,
      state: {
        position_sec: Math.round(positionSec * 10) / 10,
        duration_sec: Math.round(durationSec * 10) / 10,
        completed,
        title:
          existing?.state.title ??
          (typeof catItem?.meta.title === 'string' ? catItem.meta.title : undefined) ??
          (typeof catItem?.meta.name === 'string' ? catItem.meta.name : undefined),
        episode_title: existing?.state.episode_title,
        media_type: existing?.state.media_type ?? catItem?.media_type,
        tmdb_id: existing?.state.tmdb_id ?? catItem?.tmdb_id,
        updated_at: updatedAt,
      },
      // Native Android WatchProgressSyncWorker owns the server push — avoid duplicate OCC writes.
      dirty: false,
      idempotency_key: existing?.idempotency_key || generateIdempotencyKey(),
    };
    this.progressMap.set(progressKey, record);
    try {
      await this.storage.put<WatchProgressRecord>(CATALOG_IDB_STORES.WATCH_PROGRESS, record);
    } catch (_e) {}
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent('tp:v1-progress-updated', {
            detail: {
              media_id: mediaId,
              profile_id: profileId,
              season,
              episode,
              position_sec: record.state.position_sec,
              duration_sec: record.state.duration_sec,
              completed,
              updated_at: updatedAt,
              source: 'native',
            },
          })
        );
      } catch (_e) {}
    }
    return record;
  }

  public async init(): Promise<void> {
    if (this.hydrated) return;
    if (this.initInFlight) {
      return this.initInFlight;
    }
    const task = (async () => {
      await this.keyring.init();
      await this.hydrateFromIndexedDb();
      if (this.isNativeBridgeActive()) {
        // Native Android SQLite/Keystore is authoritative inside APK (no Split-Brain!)
        this.hydrateFromNativeBridge();
        this.bindNativeBridgeRefreshHooks();
      }
      this.bindLifecycleAndResilienceHooks();
      this.hydrated = true;
    })();
    this.initInFlight = task;
    try {
      await task;
    } finally {
      if (this.initInFlight === task) {
        this.initInFlight = null;
      }
    }
  }

  public async hydrateFromIndexedDb(): Promise<void> {
    const {
      catalogRows,
      progressRows,
      watchlistRows,
      metaValues,
    } = await this.storage.loadHydrationSnapshot([
      'catalog_cursor_rev',
      'db_epoch_id',
      'user_state_head_revisions',
      'user_state_user_hash',
      'tp_server_state_opt_out',
    ]);
    const savedCursorRev = (metaValues.catalog_cursor_rev as number | undefined) ?? 0;
    const savedDbEpochId = (metaValues.db_epoch_id as string | undefined) ?? '';
    const savedProfileHeadRevsJson = (metaValues.user_state_head_revisions as string | undefined) ?? '';
    const savedUserStateUserHash = (metaValues.user_state_user_hash as string | undefined) ?? '';
    const savedServerOptOut = (metaValues.tp_server_state_opt_out as boolean | undefined) ?? false;
    this.serverStateSyncOptOut = Boolean(savedServerOptOut);

    let maxRowRev = 0;
    this.catalogMap.clear();
    for (const row of catalogRows) {
      if (!row || !row.media_id) continue;
      const rowRev = Number(row.revision_id || 0);
      if (Number.isFinite(rowRev) && rowRev > maxRowRev) maxRowRev = rowRev;
      if (!row.search_norm || !row.quality_badges || row.title_norm === undefined) {
        row.quality_badges = row.quality_badges || extractQualityBadgesFromCatalogMeta(row.meta);
        const searchFields = this.buildSearchableStrings(row.meta, row.media_type);
        row.search_norm = searchFields.norm;
        row.search_de_norm = searchFields.deNorm;
        row.title_norm = searchFields.titleNorm;
        row.orig_title_norm = searchFields.origTitleNorm;
        row.genres_norm = searchFields.genresNorm;
        row.year_str = searchFields.yearStr;
      }
      this.catalogMap.set(row.media_id, row);
    }

    const numericSavedRev = Number(savedCursorRev || 0);
    this.cachedCatalogCursorRev = Math.max(
      Number.isFinite(numericSavedRev) && numericSavedRev > 0 ? numericSavedRev : 0,
      maxRowRev
    );
    this.cachedDbEpochId = String(savedDbEpochId || '').trim();

    const activeKeyringUh = String(this.keyring.getMeta().user_hash || '').trim();
    const migratedFromUh = this.getEffectiveMigratedFromUserHash(activeKeyringUh);
    const savedUhTrimmed = String(savedUserStateUserHash || '').trim();
    const isMigratedOwner = Boolean(
      activeKeyringUh && savedUhTrimmed && migratedFromUh && savedUhTrimmed === migratedFromUh
    );
    const userStateMatchesActive =
      !activeKeyringUh ||
      !savedUhTrimmed ||
      savedUhTrimmed === activeKeyringUh ||
      isMigratedOwner;
    this.profileHeadRevisionMap.clear();
    this.authoritativeProfileHeadSet.clear();
    if (userStateMatchesActive && savedProfileHeadRevsJson) {
      try {
        const parsed = JSON.parse(savedProfileHeadRevsJson) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object') {
          for (const [pid, rawRev] of Object.entries(parsed)) {
            const revNum = Number(rawRev);
            if (pid && Number.isSafeInteger(revNum) && revNum >= 0) {
              this.profileHeadRevisionMap.set(pid, revNum);
              this.authoritativeProfileHeadSet.add(pid);
            }
          }
        }
      } catch (_parseErr) {}
    }

    this.progressMap.clear();
    for (const p of progressRows) {
      if (p && p.progress_key) {
        this.progressMap.set(p.progress_key, p);
        const pid = String(p.profile_id || 'default').trim() || 'default';
        if (userStateMatchesActive && !this.authoritativeProfileHeadSet.has(pid)) {
          this.recordProfileHeadRevision(pid, Number(p.revision_id || 0));
        }
      }
    }

    this.watchlistMap.clear();
    for (const w of watchlistRows) {
      if (w && w.watchlist_key) {
        this.watchlistMap.set(w.watchlist_key, w);
        const pid = String(w.profile_id || 'default').trim() || 'default';
        if (userStateMatchesActive && !this.authoritativeProfileHeadSet.has(pid)) {
          this.recordProfileHeadRevision(pid, Number(w.revision_id || 0));
        }
      }
    }
  }

  public getFeatureDetection(): FeatureDetectionReport {
    return detectClientFeatures();
  }

  public isLocalZeroWorkerEnvironment(): boolean {
    if (typeof window === 'undefined') return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    const proto = String(window.location?.protocol || '').toLowerCase();
    if (proto === 'file:' || proto === 'capacitor:' || proto === 'app:') return true;
    return false;
  }

  public async probeWorkerReachability(timeoutMs = 2200): Promise<boolean> {
    if (this.isLocalZeroWorkerEnvironment()) {
      this.workerReachable = false;
      return false;
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => {
      try {
        ctrl?.abort();
      } catch (_e) {}
    }, timeoutMs);
    try {
      const res = await fetch('/health', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: ctrl?.signal,
      });
      if (!res.ok) {
        this.workerReachable = false;
        return false;
      }
      const ct = String(res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('json')) {
        this.workerReachable = false;
        return false;
      }
      const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      this.workerReachable = Boolean(data && data.ok);
      return this.workerReachable;
    } catch (_err) {
      this.workerReachable = false;
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Bootstraps the local keyring + IndexedDB catalog with 0-Worker support:
   * - If no Worker is reachable (localhost/dist/offline PWA), unlocks local Keyring & IndexedDB
   *   immediately without blocking on any login gate!
   * - If Worker is reachable and keys are available, performs delta catalog sync + one-time user state pull.
   */
  public async bootstrap(): Promise<BootstrapCatalogResult> {
    const features = detectClientFeatures();
    await this.init();
    this.mountResilienceUiBanners(features);

    const nativeStatus = this.getNativeConnectionStatus();
    if (this.isNativeBridgeActive() && nativeStatus?.paired && this.catalogMap.size === 0) {
      this.hydrateFromNativeBridge();
    }

    // 0-ms Stale-While-Revalidate: sofort UI über lokal entschlüsselten IndexedDB-Bestand informieren,
    // noch BEVOR probeWorkerReachability() oder syncCatalogDelta() im Hintergrund starten.
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent('tp:v1-catalog-hydrated', {
            detail: {
              ok: true,
              catalogCount: this.catalogMap.size,
              progressCount: this.progressMap.size,
              watchlistCount: this.getActiveWatchlist().length,
            },
          })
        );
      } catch (_hydrEvErr) {}
    }

    const hasLocalKey = this.hasDecryptableLiveAppKey();
    const wasIncomplete = Boolean(await this.getMetaValue<boolean>('catalog_sync_incomplete', false));
    const savedCursorRev = Number(await this.getMetaValue<number>('catalog_cursor_rev', 0));
    const lastDeltaSyncAt = Number(await this.getMetaValue<number>('last_delta_sync_at', 0));
    const hasNativePaired = Boolean(this.isNativeBridgeActive() && nativeStatus?.paired);
    const hasSyncAuth = Boolean(hasNativePaired || hasLocalKey || this.keyring.getSessionToken());
    const DELTA_SYNC_BOOT_COOLDOWN_MS = 30_000;
    const isFreshWithinCooldown = Boolean(
      this.catalogMap.size > 0 &&
        !wasIncomplete &&
        lastDeltaSyncAt > 0 &&
        Date.now() - lastDeltaSyncAt < DELTA_SYNC_BOOT_COOLDOWN_MS
    );

    if (this.isLocalZeroWorkerEnvironment()) {
      this.workerReachable = false;
      let r2OfflineSync: CatalogSyncResult | undefined;
      if (hasLocalKey && !isFreshWithinCooldown) {
        try {
          r2OfflineSync = await this.syncCatalogDelta({ forceFull: this.catalogMap.size === 0 });
        } catch (_r2Err) {}
      }
      return {
        ok: true,
        mode: 'local_offline',
        workerReachable: false,
        features,
        catalogCount: this.catalogMap.size,
        progressCount: this.progressMap.size,
        watchlistCount: this.getActiveWatchlist().length,
        syncResult: r2OfflineSync,
      };
    }

    // Cloudflare Worker Free Schutz: Bei frischem lokalem IndexedDB-Katalog innerhalb des
    // 2-Minuten-SWR-Cooldowns weder /health noch /api/catalog/sync erneut aufrufen (0 Worker-Hits).
    if (isFreshWithinCooldown) {
      this.workerReachable = true;
      if (this.keyring.hasUserPrivateKey() && this.keyring.getMeta().user_hash && !this.userStateSyncedOnce) {
        void this.pullUserStateOnce().catch(() => {});
      }
      const cooldownResult: BootstrapCatalogResult = {
        ok: true,
        mode: 'online',
        workerReachable: true,
        features,
        catalogCount: this.catalogMap.size,
        progressCount: this.progressMap.size,
        watchlistCount: this.getActiveWatchlist().length,
      };
      return cooldownResult;
    }

    let syncResult: CatalogSyncResult | undefined;
    if (hasSyncAuth) {
      // Direkt Delta-Sync ausführen statt vorab ein separates GET /health zu verbrennen (spart 1 Worker-Request pro Start).
      try {
        const shouldForceFull =
          !this.isNativeBridgeActive() &&
          hasLocalKey &&
          ((this.catalogMap.size === 0 && savedCursorRev > 0) || (this.catalogMap.size === 0 && wasIncomplete));
        syncResult = await this.syncCatalogDelta({ forceFull: shouldForceFull });
      } catch (_err) {
        // Non-fatal: local catalog remains usable
      }
      if (syncResult && syncResult.offline) {
        this.workerReachable = false;
        return {
          ok: true,
          mode: 'local_offline',
          workerReachable: false,
          features,
          catalogCount: this.catalogMap.size,
          progressCount: this.progressMap.size,
          watchlistCount: this.getActiveWatchlist().length,
          syncResult,
        };
      }
      this.workerReachable = true;
    } else {
      const reachable = await this.probeWorkerReachability();
      if (!reachable) {
        let r2FallbackSync: CatalogSyncResult | undefined;
        if (hasLocalKey) {
          try {
            r2FallbackSync = await this.syncCatalogDelta({ forceFull: this.catalogMap.size === 0 });
          } catch (_r2Err) {}
        }
        return {
          ok: true,
          mode: 'local_offline',
          workerReachable: false,
          features,
          catalogCount: this.catalogMap.size,
          progressCount: this.progressMap.size,
          watchlistCount: this.getActiveWatchlist().length,
          syncResult: r2FallbackSync,
        };
      }
    }

    if (this.keyring.hasUserPrivateKey() && this.keyring.getMeta().user_hash) {
      void this.pullUserStateOnce().catch(() => {});
    }

    const result: BootstrapCatalogResult = {
      ok: true,
      mode: 'online',
      workerReachable: true,
      features,
      catalogCount: this.catalogMap.size,
      progressCount: this.progressMap.size,
      watchlistCount: this.getActiveWatchlist().length,
      syncResult,
    };
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('tp:v1-catalog-synced', { detail: result }));
        const w = window as unknown as {
          __onTelePortV1CatalogSynced?: (res: BootstrapCatalogResult) => void;
        };
        if (typeof w.__onTelePortV1CatalogSynced === 'function') {
          w.__onTelePortV1CatalogSynced(result);
        }
      } catch (_e) {}
    }
    return result;
  }

  // --------------------------------------------------------------------------
  // 1. Cursor-Paginated Delta Catalog Sync, Tombstones & Epoch Protection
  // --------------------------------------------------------------------------

  private async getMetaValue<T extends string | number | boolean>(
    key: string,
    fallback: T
  ): Promise<T> {
    const rec = await this.storage.get<SyncMetaRecord>(CATALOG_IDB_STORES.SYNC_META, key);
    if (!rec || rec.value === null || rec.value === undefined) return fallback;
    return rec.value as T;
  }

  private async setMetaValue(
    key: string,
    value: string | number | boolean | null
  ): Promise<void> {
    await this.storage.put<SyncMetaRecord>(CATALOG_IDB_STORES.SYNC_META, {
      key,
      value,
      updated_at: Date.now(),
    });
    if (key === 'catalog_cursor_rev') {
      const revNum = Number(value || 0);
      this.cachedCatalogCursorRev = Number.isFinite(revNum) && revNum >= 0 ? revNum : 0;
    } else if (key === 'db_epoch_id') {
      this.cachedDbEpochId = String(value || '').trim();
    }
  }

  private syncCachedMetaValues(
    entries: Array<[string, string | number | boolean | null]>
  ): void {
    for (const [key, value] of entries) {
      if (key === 'catalog_cursor_rev') {
        const revNum = Number(value || 0);
        this.cachedCatalogCursorRev = Number.isFinite(revNum) && revNum >= 0 ? revNum : 0;
      } else if (key === 'db_epoch_id') {
        this.cachedDbEpochId = String(value || '').trim();
      }
    }
  }

  /**
   * Atomically persists multiple `sync_meta` keys in a SINGLE IndexedDB `readwrite` transaction,
   * preventing torn cursor/epoch/etag metadata on crash or pagehide.
   */
  private async setMetaValuesAtomic(
    entries: Array<[string, string | number | boolean | null]>
  ): Promise<void> {
    if (!entries.length) return;
    const now = Date.now();
    const records: SyncMetaRecord[] = entries.map(([key, value]) => ({
      key,
      value,
      updated_at: now,
    }));
    await this.storage.putMetaBatch(records);
    this.syncCachedMetaValues(entries);
  }

  private recordProfileHeadRevision(
    profileId: string,
    revisionId: number,
    opts: { allowStepDown?: boolean } = {}
  ): boolean {
    const cleanProfile = String(profileId || 'default').trim() || 'default';
    const revNum = Number(revisionId);
    const allowStepDown = Boolean(opts.allowStepDown);
    if (!Number.isSafeInteger(revNum) || revNum < 0) return false;
    if (!allowStepDown && revNum <= 0) return false;

    const hadEntry = this.profileHeadRevisionMap.has(cleanProfile);
    const prev = this.profileHeadRevisionMap.get(cleanProfile) ?? 0;

    if (allowStepDown) {
      const wasAuthoritative = this.authoritativeProfileHeadSet.has(cleanProfile);
      this.authoritativeProfileHeadSet.add(cleanProfile);
      if (!hadEntry || revNum !== prev || !wasAuthoritative) {
        this.profileHeadRevisionMap.set(cleanProfile, revNum);
        return true;
      }
      return false;
    }

    if (this.authoritativeProfileHeadSet.has(cleanProfile)) {
      if (revNum > prev) {
        this.profileHeadRevisionMap.set(cleanProfile, revNum);
        return true;
      }
      return false;
    }

    if (!hadEntry || revNum > prev) {
      this.profileHeadRevisionMap.set(cleanProfile, revNum);
      return true;
    }
    return false;
  }

  private getProfileHeadRevision(profileId: string): number {
    const cleanProfile = String(profileId || 'default').trim() || 'default';
    let head = this.profileHeadRevisionMap.get(cleanProfile) ?? 0;
    if (this.authoritativeProfileHeadSet.has(cleanProfile)) {
      return head;
    }
    for (const p of this.progressMap.values()) {
      if ((p.profile_id || 'default') === cleanProfile && Number(p.revision_id || 0) > head) {
        head = Number(p.revision_id || 0);
      }
    }
    for (const w of this.watchlistMap.values()) {
      if ((w.profile_id || 'default') === cleanProfile && Number(w.revision_id || 0) > head) {
        head = Number(w.revision_id || 0);
      }
    }
    if (head > (this.profileHeadRevisionMap.get(cleanProfile) ?? 0)) {
      this.profileHeadRevisionMap.set(cleanProfile, head);
    }
    return head;
  }

  private getExpectedNextAadRevision(profileId: string, itemRevisionId: number): number {
    const cleanProfile = String(profileId || 'default').trim() || 'default';
    const head = this.getProfileHeadRevision(cleanProfile);
    if (this.authoritativeProfileHeadSet.has(cleanProfile)) {
      return head + 1;
    }
    const itemRev = Number(itemRevisionId || 0);
    const baseRev = Math.max(
      head,
      Number.isSafeInteger(itemRev) && itemRev > 0 ? itemRev : 0
    );
    return baseRev + 1;
  }

  private serializeProfileHeadRevisions(): string {
    const obj: Record<string, number> = {};
    for (const [pid, rev] of this.profileHeadRevisionMap.entries()) {
      if (pid && Number.isSafeInteger(rev) && rev >= 0) {
        obj[pid] = rev;
      }
    }
    return JSON.stringify(obj);
  }

  private getEffectiveMigratedFromUserHash(currentUserHash?: string): string {
    const activeUh = String(currentUserHash ?? this.keyring.getMeta().user_hash ?? '').trim();
    const fromKeyring =
      typeof this.keyring.getMigratedFromUserHash === 'function'
        ? String(this.keyring.getMigratedFromUserHash() || '').trim()
        : String(this.keyring.getMeta().migrated_from_user_hash || '').trim();
    const candidate = String(this.migratedFromUserHash || fromKeyring || '').trim();
    if (!candidate || (activeUh && candidate === activeUh)) return '';
    return candidate;
  }

  private async markAllLocalUserStateDirtyForAadRebind(): Promise<number> {
    const dirtyProgress: WatchProgressRecord[] = [];
    for (const rec of this.progressMap.values()) {
      rec.dirty = true;
      rec.pending_encrypted_b64u = undefined;
      rec.pending_key_version = undefined;
      rec.pending_revision_id = undefined;
      if (!rec.idempotency_key) {
        rec.idempotency_key = generateIdempotencyKey();
      }
      dirtyProgress.push(rec);
    }
    const dirtyWatchlist: WatchlistRecord[] = [];
    for (const rec of this.watchlistMap.values()) {
      rec.dirty = true;
      rec.pending_encrypted_b64u = undefined;
      rec.pending_key_version = undefined;
      rec.pending_revision_id = undefined;
      if (!rec.idempotency_key) {
        rec.idempotency_key = generateIdempotencyKey();
      }
      dirtyWatchlist.push(rec);
    }
    if (dirtyProgress.length > 0 || dirtyWatchlist.length > 0) {
      await this.storage.applyUserStateBatch(dirtyProgress, [], dirtyWatchlist, []);
    }
    return dirtyProgress.length + dirtyWatchlist.length;
  }

  private async flushDirtyUserState(): Promise<void> {
    await this.flushDirtyWatchProgress({ keepalive: false });
    if (this.workerReachable === false || this.isLocalZeroWorkerEnvironment()) return;
    if (!this.keyring.hasUserPrivateKey() || !this.keyring.getMeta().user_hash) return;
    const dirtyWatchlist = Array.from(this.watchlistMap.values()).filter((r) => r.dirty);
    for (const wl of dirtyWatchlist) {
      await this.syncSingleWatchlistRecord(wl, { keepalive: false }).catch(() => {});
    }
  }

  private async handleAccountLinkedTelegramMigration(
    previousUserHash: string,
    nextUserHash: string
  ): Promise<void> {
    this.migratedFromUserHash = previousUserHash;
    const savedUh = String(await this.getMetaValue<string>('user_state_user_hash', '')).trim();
    if (!savedUh || savedUh === previousUserHash || savedUh === nextUserHash) {
      this.cachedUserStateUserHash = nextUserHash;
      await this.setMetaValuesAtomic([
        ['user_state_user_hash', nextUserHash],
        ['user_state_cursor_rev', 0],
        ['user_state_etag', ''],
      ]);
      const marked = await this.markAllLocalUserStateDirtyForAadRebind();
      if (marked > 0 && this.keyring.hasUserPrivateKey()) {
        void this.flushDirtyUserState().catch(() => null);
      }
    }
  }

  private async decryptWatchProgressEnvelopeWithMigrationFallback(params: {
    userKey: Uint8Array;
    envelopeB64u: string;
    userHash: string;
    profileId: string;
    rawMediaId: string;
    season: number;
    episode: number;
    keyVersion: number;
    revisionId: number;
    hkdfBaseKey?: CryptoKey;
  }): Promise<{ payload: WatchProgressPayload; usedMigratedAad: boolean }> {
    const aadV1 = buildProgressAad(
      params.userHash,
      params.profileId,
      params.rawMediaId,
      params.season,
      params.episode,
      params.keyVersion
    );
    const aadV2 = buildProgressAadV2(
      params.userHash,
      params.profileId,
      params.rawMediaId,
      params.season,
      params.episode,
      params.keyVersion,
      params.revisionId
    );
    try {
      const payload = await decryptGcmJsonAuto<WatchProgressPayload>({
        masterKey: params.userKey,
        envelopeB64u: params.envelopeB64u,
        aadV2,
        aadV1,
        bucketSize: BUCKET_SIZE_USER_STATE,
        maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
        hkdfBaseKey: params.hkdfBaseKey,
      });
      return { payload, usedMigratedAad: false };
    } catch (primaryErr) {
      const prevUh = this.getEffectiveMigratedFromUserHash(params.userHash);
      if (!prevUh) throw primaryErr;
      const prevAadV1 = buildProgressAad(
        prevUh,
        params.profileId,
        params.rawMediaId,
        params.season,
        params.episode,
        params.keyVersion
      );
      const prevAadV2 = buildProgressAadV2(
        prevUh,
        params.profileId,
        params.rawMediaId,
        params.season,
        params.episode,
        params.keyVersion,
        params.revisionId
      );
      const payload = await decryptGcmJsonAuto<WatchProgressPayload>({
        masterKey: params.userKey,
        envelopeB64u: params.envelopeB64u,
        aadV2: prevAadV2,
        aadV1: prevAadV1,
        bucketSize: BUCKET_SIZE_USER_STATE,
        maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
        hkdfBaseKey: params.hkdfBaseKey,
      });
      return { payload, usedMigratedAad: true };
    }
  }

  private async decryptWatchlistEnvelopeWithMigrationFallback(params: {
    userKey: Uint8Array;
    envelopeB64u: string;
    userHash: string;
    profileId: string;
    rawMediaId: string;
    keyVersion: number;
    revisionId: number;
    hkdfBaseKey?: CryptoKey;
  }): Promise<{ payload: WatchlistItemPayload; usedMigratedAad: boolean }> {
    const aadV1 = buildWatchlistAad(
      params.userHash,
      params.profileId,
      params.rawMediaId,
      params.keyVersion
    );
    const aadV2 = buildWatchlistAadV2(
      params.userHash,
      params.profileId,
      params.rawMediaId,
      params.keyVersion,
      params.revisionId
    );
    try {
      const payload = await decryptGcmJsonAuto<WatchlistItemPayload>({
        masterKey: params.userKey,
        envelopeB64u: params.envelopeB64u,
        aadV2,
        aadV1,
        bucketSize: BUCKET_SIZE_USER_STATE,
        maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
        hkdfBaseKey: params.hkdfBaseKey,
      });
      return { payload, usedMigratedAad: false };
    } catch (primaryErr) {
      const prevUh = this.getEffectiveMigratedFromUserHash(params.userHash);
      if (!prevUh) throw primaryErr;
      const prevAadV1 = buildWatchlistAad(
        prevUh,
        params.profileId,
        params.rawMediaId,
        params.keyVersion
      );
      const prevAadV2 = buildWatchlistAadV2(
        prevUh,
        params.profileId,
        params.rawMediaId,
        params.keyVersion,
        params.revisionId
      );
      const payload = await decryptGcmJsonAuto<WatchlistItemPayload>({
        masterKey: params.userKey,
        envelopeB64u: params.envelopeB64u,
        aadV2: prevAadV2,
        aadV1: prevAadV1,
        bucketSize: BUCKET_SIZE_USER_STATE,
        maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
        hkdfBaseKey: params.hkdfBaseKey,
      });
      return { payload, usedMigratedAad: true };
    }
  }

  private async persistProfileHeadRevisions(expectedUserHash?: string): Promise<boolean> {
    try {
      const activeUh = String(this.keyring.getMeta().user_hash || '').trim();
      const targetUh = String(expectedUserHash || activeUh).trim();
      if (!targetUh || !activeUh || activeUh !== targetUh) return false;
      const savedUh = String(await this.getMetaValue<string>('user_state_user_hash', '')).trim();
      const migratedFromUh = this.getEffectiveMigratedFromUserHash(targetUh);
      if (savedUh && savedUh !== targetUh && savedUh !== migratedFromUh) return false;
      if (savedUh && savedUh === migratedFromUh) {
        this.cachedUserStateUserHash = targetUh;
        await this.setMetaValue('user_state_user_hash', targetUh);
      }
      await this.setMetaValue('user_state_head_revisions', this.serializeProfileHeadRevisions());
      return true;
    } catch (_e) {
      return false;
    }
  }

  /**
   * Anti-Old-Epoch-Rollback-Wipe Guard:
   * Before a signed R2 snapshot manifest can wipe an existing local catalog on epoch change,
   * confirm the authoritative `db_epoch_id` directly against the Worker (`X-DB-Epoch-Id` / JSON).
   * Fails closed if the Worker is unreachable or reports a different epoch.
   */
  private async verifyExpectedWorkerDbEpoch(
    expectedEpoch: string,
    localEpoch: string,
    cursorRev: number,
    signal?: AbortSignal
  ): Promise<boolean> {
    const cleanExpected = String(expectedEpoch || '').trim();
    const cleanLocal = String(localEpoch || '').trim();
    if (!cleanExpected || !cleanLocal || cleanExpected === cleanLocal) return true;
    if (this.workerReachable === false || this.isLocalZeroWorkerEnvironment()) {
      return false;
    }
    try {
      const params = new URLSearchParams({
        cursor_rev: String(Math.max(0, Number(cursorRev || 0))),
        limit: '1',
        db_epoch_id: cleanLocal,
      });
      const res = await this.keyring.fetchWithKeyringAuth(`/api/catalog/sync?${params.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal,
      });
      const headerEpoch = String(res.headers.get('X-DB-Epoch-Id') || '').trim();
      if (headerEpoch) {
        return headerEpoch === cleanExpected;
      }
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as { db_epoch_id?: string } | null;
        const bodyEpoch = String(body?.db_epoch_id || '').trim();
        return Boolean(bodyEpoch && bodyEpoch === cleanExpected);
      }
      return false;
    } catch (_err) {
      return false;
    }
  }

  private buildSearchableStrings(
    meta: CatalogMetaPayload,
    mediaType?: MediaType
  ): {
    norm: string;
    deNorm: string;
    titleNorm: string;
    origTitleNorm: string;
    genresNorm: string;
    yearStr: string;
  } {
    const parts: string[] = [];
    const titleStr = String(meta.title || (meta as Record<string, unknown>).name || '').trim();
    const origTitleStr = String(
      meta.original_title || (meta as Record<string, unknown>).original_name || ''
    ).trim();
    if (titleStr) parts.push(titleStr);
    if (origTitleStr) parts.push(origTitleStr);
    if (Array.isArray(meta.alt_titles)) parts.push(...meta.alt_titles.map(String));
    const rawMeta = meta as Record<string, unknown>;
    const resolvedYear = String(
      meta.year ||
        rawMeta.release_year ||
        String(rawMeta.release_date || rawMeta.first_air_date || '').slice(0, 4) ||
        ''
    ).trim();
    const yearStr = /^\d{4}$/.test(resolvedYear)
      ? resolvedYear
      : meta.year
        ? String(meta.year).trim()
        : '';
    if (yearStr) {
      parts.push(yearStr);
    }
    let genresRaw = '';
    if (typeof meta.genres === 'string') {
      genresRaw = meta.genres;
    } else if (Array.isArray(meta.genres)) {
      genresRaw = meta.genres
        .map((g) => (g && typeof g === 'object' ? String((g as Record<string, unknown>).name || '') : String(g || '')))
        .filter(Boolean)
        .join(' ');
    }
    if (genresRaw) parts.push(genresRaw);
    const resolvedMediaType =
      mediaType || (String(rawMeta.media_type || '').toLowerCase() === 'tv' ? 'tv' : 'movie');
    parts.push(resolvedMediaType === 'tv' ? 'serie serien tv show' : 'film filme movie spielfilm');
    const joined = parts.join(' ');
    const norm = normalizeSearchText(joined);
    // Reuse the exact same string reference when no German umlauts/eszett exist (saves ~45% RAM & enables O(1) === skip in searchLocalCatalog)
    const deNorm = /[äöüßÄÖÜẞ]/.test(joined) ? normalizeGermanTranslit(joined) : norm;
    return {
      norm,
      deNorm,
      titleNorm: normalizeSearchText(titleStr),
      origTitleNorm: normalizeSearchText(origTitleStr),
      genresNorm: normalizeSearchText(genresRaw),
      yearStr,
    };
  }

  /**
   * Epoch Protection:
   * If `db_epoch_id` changed, clears ONLY `media_catalog` in IndexedDB + RAM and resets
   * catalog sync cursor to (0, ""). Local `watch_progress` and `watchlist` remain 100% intact!
   */
  public async handleEpochChangeIfNeeded(serverEpochId: string): Promise<boolean> {
    const cleanServerEpoch = String(serverEpochId || '').trim();
    if (!cleanServerEpoch) return false;
    await this.init();
    const localEpoch = await this.getMetaValue<string>('db_epoch_id', '');
    if (localEpoch && localEpoch !== cleanServerEpoch) {
      await this.storage.clearMediaCatalogOnly();
      this.catalogMap.clear();
      this.lazySourcesCache.clear();
      this.lazySourcesInFlight.clear();
      this.persistedLazySourcesLoaded = true;
      await this.setMetaValuesAtomic([
        ['db_epoch_id', cleanServerEpoch],
        ['catalog_cursor_rev', 0],
        ['catalog_cursor_id', ''],
        ['catalog_etag', ''],
        ['catalog_head_etag', ''],
        ['tp_lazy_sources_lru_v1', ''],
        ['catalog_sync_incomplete', true],
      ]);
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        try {
          window.dispatchEvent(
            new CustomEvent('tp:v1-catalog-epoch-reset', {
              detail: {
                previousEpoch: localEpoch,
                newEpoch: cleanServerEpoch,
                timestamp: Date.now(),
              },
            })
          );
        } catch (_evErr) {}
      }
      return true;
    }
    if (!localEpoch) {
      await this.setMetaValue('db_epoch_id', cleanServerEpoch);
    }
    return false;
  }

  /**
   * Resets ONLY the local catalog sync cursor & ETag back to revision 0 so the next
   * sync decrypts the complete catalog from scratch. Watch progress, watchlist, and keys stay intact!
   */
  public async resetCatalogCursor(): Promise<void> {
    await this.init();
    await this.setMetaValuesAtomic([
      ['catalog_cursor_rev', 0],
      ['catalog_cursor_id', ''],
      ['catalog_etag', ''],
      ['catalog_sync_incomplete', true],
    ]);
  }

  /**
   * 1-Click Full Resync: resets cursor to 0 and runs a full delta sync from revision 0.
   */
  public async fullResyncCatalog(opts: {
    limit?: number;
    signal?: AbortSignal;
  } = {}): Promise<CatalogSyncResult> {
    await this.init();
    if (this.syncInFlight) {
      await this.syncInFlight.catch(() => null);
    }
    await this.resetCatalogCursor();
    return this.syncCatalogDelta({ ...opts, forceFull: true });
  }

  /**
   * Compatibility alias used by Web/TMA login handlers.
   */
  public async syncCatalog(opts: {
    force?: boolean;
    forceFull?: boolean;
    limit?: number;
    signal?: AbortSignal;
  } = {}): Promise<CatalogSyncResult> {
    await this.init();
    const forceFull = Boolean(opts.forceFull || (opts.force && this.catalogMap.size === 0));
    return this.syncCatalogDelta({
      limit: opts.limit,
      signal: opts.signal,
      forceFull,
    });
  }

  /**
   * Automatic Self-Resync triggered whenever a valid Live-App-Key is stored locally
   * (manual import, recovery backup, key-envelope unwrap, pairing, or bootstrap).
   * If local decrypted catalog is empty or incomplete, resets cursor_rev to 0 and syncs immediately.
   */
  public async handleLiveAppKeyAvailable(info?: {
    keyVersions: number[];
    highestKeyVersion: number;
    source: string;
  }): Promise<CatalogSyncResult | null> {
    if (this.autoResyncInFlight) {
      return this.autoResyncInFlight;
    }
    const task = (async (): Promise<CatalogSyncResult | null> => {
      const nativeStatus = this.getNativeConnectionStatus();
      if (this.isNativeBridgeActive() && nativeStatus?.paired) {
        return null;
      }
      await this.init();
      if (!this.hasDecryptableLiveAppKey()) {
        return null;
      }
      const isIncomplete = Boolean(await this.getMetaValue<boolean>('catalog_sync_incomplete', false));
      const savedCursorRev = Number(await this.getMetaValue<number>('catalog_cursor_rev', 0));
      const isExplicitKeyImport =
        info?.source === 'manual_import' || info?.source === 'recovery_import';
      const needsResync = this.catalogMap.size === 0 || isIncomplete || isExplicitKeyImport;
      if (!needsResync) {
        return null;
      }
      if (this.syncInFlight) {
        this.pendingAutoResyncAfterInFlight = true;
        return this.syncInFlight;
      }
      if (this.catalogMap.size === 0 || savedCursorRev > 0) {
        if (this.catalogMap.size === 0) {
          await this.resetCatalogCursor();
        } else {
          await this.setMetaValue('catalog_etag', '');
        }
      }
      return this.syncCatalogDelta({ forceFull: this.catalogMap.size === 0 });
    })();
    this.autoResyncInFlight = task;
    try {
      return await task;
    } finally {
      if (this.autoResyncInFlight === task) {
        this.autoResyncInFlight = null;
      }
    }
  }

  public async syncCatalogDelta(opts: {
    limit?: number;
    signal?: AbortSignal;
    forceFull?: boolean;
  } = {}): Promise<CatalogSyncResult> {
    if (this.syncInFlight) return this.syncInFlight;
    const runPromise = this._runCatalogDeltaSync(opts, 0).finally(() => {
      if (this.syncInFlight === runPromise) {
        this.syncInFlight = null;
      }
      if (this.pendingAutoResyncAfterInFlight) {
        this.pendingAutoResyncAfterInFlight = false;
        void this.handleLiveAppKeyAvailable({
          keyVersions: Array.from(this.keyring.getAllLiveAppKeysMap().keys()),
          highestKeyVersion: this.keyring.getHighestSeenKeyVersion(),
          source: 'queued_after_inflight',
        }).catch(() => null);
      }
    });
    this.syncInFlight = runPromise;
    return runPromise;
  }

  private async _runCatalogDeltaSync(
    opts: { limit?: number; signal?: AbortSignal; forceFull?: boolean },
    epochRestartDepth: number
  ): Promise<CatalogSyncResult> {
    await this.init();

    // Android APK Native Bridge: delegate delta sync to native TeleportLocalCatalogDb/KeystoreVault
    // so zero duplicate WebView pairing is required!
    const nativeBridge = this.getNativeBridge();
    const nativeStatus = this.getNativeConnectionStatus();
    if (nativeBridge && nativeStatus?.paired) {
      try {
        if (typeof nativeBridge.triggerCatalogDeltaSync === 'function') {
          nativeBridge.triggerCatalogDeltaSync();
        }
      } catch (_e) {}
      const count = this.hydrateFromNativeBridge();
      const freshStatus = this.getNativeConnectionStatus() || nativeStatus;
      return {
        ok: true,
        offline: typeof navigator !== 'undefined' && navigator.onLine === false,
        notModified: false,
        epochReset: false,
        dbEpochId: String(freshStatus.db_epoch_id || ''),
        upserted: count,
        deleted: 0,
        totalLocal: this.catalogMap.size,
        cursorRev: Number(freshStatus.last_revision_id || 0),
        cursorId: '',
      };
    }

    const limit = Math.max(10, Math.min(500, Number(opts.limit || DEFAULT_CATALOG_SYNC_LIMIT)));
    let cursorRev = opts.forceFull
      ? 0
      : Number(await this.getMetaValue<number>('catalog_cursor_rev', 0));
    let cursorId = opts.forceFull
      ? ''
      : String(await this.getMetaValue<string>('catalog_cursor_id', ''));
    let savedEtag = opts.forceFull
      ? ''
      : String(await this.getMetaValue<string>('catalog_etag', ''));
    let dbEpochId = String(await this.getMetaValue<string>('db_epoch_id', ''));

    let totalUpserted = 0;
    let totalDeleted = 0;
    const allDeletedMediaIds: string[] = [];
    let epochResetOccurred = epochRestartDepth > 0;
    let envelopeRefreshAttempted = false;
    let pageIndex = 0;
    let lastHeadRev = 0;
    const MAX_PAGES = 500;

    // Sync-Cursor-Schutz (V1.4): Wenn lokal noch kein entschlüsselbarer Live-App-Key vorliegt,
    // einmalig Key-Envelopes vom Server anfordern; bleibt der Key weiter abwesend, darf cursor_rev
    // NIEMALS vorrücken und kein Head-ETag gespeichert werden!
    if (!this.hasDecryptableLiveAppKey()) {
      envelopeRefreshAttempted = true;
      await this.keyring
        .refreshMyEnvelopes(opts.forceFull ? { force: true } : { ttlMs: 12_000 })
        .catch(() => false);
      if (!this.hasDecryptableLiveAppKey()) {
        await this.setMetaValue('catalog_sync_incomplete', true);
        this.emitSyncProgress({
          active: false,
          phase: 'waiting_key',
          loadedCount: this.catalogMap.size,
          upsertedInRun: 0,
          currentRev: cursorRev,
          headRev: 0,
          percent: 0,
          isInitialSync: this.catalogMap.size === 0,
        });
        const waitingRes: CatalogSyncResult = {
          ok: true,
          offline: false,
          notModified: false,
          epochReset: epochResetOccurred,
          dbEpochId,
          upserted: 0,
          deleted: 0,
          totalLocal: this.catalogMap.size,
          cursorRev,
          cursorId,
          blockedByMissingKey: true,
          incomplete: true,
        };
        this.dispatchCatalogSyncedEvent(waitingRes);
        return waitingRes;
      }
    }

    // Self-Heal: Falls cursor_rev aus einer früheren Session ohne Key vorgerückt war, lokal aber
    // 0 Titel entschlüsselt sind und jetzt ein gültiger Live-App-Key vorliegt -> automatisch ab 0 starten!
    if (!opts.forceFull && cursorRev > 0 && this.catalogMap.size === 0 && this.hasDecryptableLiveAppKey()) {
      cursorRev = 0;
      cursorId = '';
      savedEtag = '';
      await this.setMetaValuesAtomic([
        ['catalog_cursor_rev', 0],
        ['catalog_cursor_id', ''],
        ['catalog_etag', ''],
        ['catalog_sync_incomplete', true],
      ]);
    }

    const isInitialSync = Boolean(opts.forceFull || cursorRev === 0 || this.catalogMap.size === 0);
    if (isInitialSync) {
      this.emitSyncProgress({
        active: true,
        phase: 'starting',
        loadedCount: this.catalogMap.size,
        upsertedInRun: 0,
        currentRev: cursorRev,
        headRev: 0,
        totalEstimate: 0,
        percent: 2,
        isInitialSync: true,
        errorCode: null,
        kcommitMismatchCount: 0,
        errorMessage: '',
      });
    }

    const resolveR2SnapshotPublicOrigin = async (): Promise<string | null> => {
      let liveOrigin: string | null = null;
      if (typeof this.keyring.getR2SnapshotPublicUrl === 'function') {
        const fromKeyring = this.keyring.getR2SnapshotPublicUrl();
        if (fromKeyring) liveOrigin = fromKeyring;
      }
      if (!liveOrigin && typeof window !== 'undefined') {
        try {
          const st = (
            window as unknown as {
              _tpServerTgApiConfigState?: { r2_snapshot_public_url?: string | null };
            }
          )._tpServerTgApiConfigState;
          if (st?.r2_snapshot_public_url) {
            liveOrigin = normalizePublicHttpsOriginUrl(st.r2_snapshot_public_url);
          }
        } catch (_e) {}
      }
      if (liveOrigin) {
        // Persist R2 origin in IndexedDB meta so cold 0-Worker offline restarts can still fetch signed R2 snapshots
        void this.setMetaValue('tp_r2_snapshot_public_url', liveOrigin).catch(() => {});
        return liveOrigin;
      }
      try {
        const persisted = await this.getMetaValue<string>('tp_r2_snapshot_public_url', '');
        const normPersisted = persisted ? normalizePublicHttpsOriginUrl(persisted) : null;
        if (normPersisted) return normPersisted;
      } catch (_mErr) {}
      return null;
    };

    const emitCatalogChunkReady = (detail: {
      mode: 'r2_turbo' | 'snapshot';
      chunkIndex: number;
      chunkTotal: number;
      catalogCount: number;
      upsertedInChunk: number;
      snapshotRev: number;
    }): void => {
      if (typeof window === 'undefined') return;
      try {
        window.dispatchEvent(new CustomEvent('tp:v1-catalog-chunk-ready', { detail }));
      } catch (_e) {}
    };

    // Stage 0: Ultra-Lightweight 0-D1 Freshness Check (GET /api/v1/catalog/head)
    // If local IndexedDB catalog is already at or above head rev -> 0 D1 reads, stay 100% local!
    let knownHeadRevFromHead = 0;
    let knownSnapshotRevFromHead = 0;
    let headCheckReachable = false;
    let kvSnapshotAdvertised = false;
    const wasIncompleteBeforeHead = Boolean(
      await this.getMetaValue<boolean>('catalog_sync_incomplete', false)
    );
    if (
      !opts.forceFull &&
      !this.isLocalZeroWorkerEnvironment() &&
      typeof fetch === 'function' &&
      this.hasDecryptableLiveAppKey()
    ) {
      try {
        const savedHeadEtag = String(await this.getMetaValue<string>('catalog_head_etag', ''));
        const headQs = new URLSearchParams();
        if (cursorRev > 0) headQs.set('since_revision', String(cursorRev));
        if (dbEpochId) headQs.set('db_epoch_id', dbEpochId);
        const headHeaders: Record<string, string> = { Accept: 'application/json' };
        if (savedHeadEtag && this.catalogMap.size > 0 && !wasIncompleteBeforeHead) {
          headHeaders['If-None-Match'] = savedHeadEtag;
        }
        const headRes = await this.keyring.fetchWithKeyringAuth(
          `/api/v1/catalog/head${headQs.toString() ? `?${headQs.toString()}` : ''}`,
          {
            method: 'GET',
            headers: headHeaders,
            signal: opts.signal,
          }
        );
        if (headRes.status === 304 && this.catalogMap.size > 0 && cursorRev > 0 && !wasIncompleteBeforeHead) {
          headCheckReachable = true;
          this.workerReachable = true;
          this.lastCatalogSource = 'local_fresh';
          const freshEtag = String(headRes.headers.get('ETag') || '').trim();
          if (freshEtag && freshEtag !== savedHeadEtag) {
            await this.setMetaValue('catalog_head_etag', freshEtag).catch(() => {});
          }
          this.emitSyncProgress({
            active: false,
            phase: 'done',
            loadedCount: this.catalogMap.size,
            upsertedInRun: 0,
            currentRev: cursorRev,
            headRev: cursorRev,
            percent: 100,
            isInitialSync: false,
            errorCode: null,
            kcommitMismatchCount: 0,
            errorMessage: '',
          });
          const localFreshResult: CatalogSyncResult = {
            ok: true,
            offline: false,
            notModified: true,
            upToDateLocal: true,
            epochReset: epochResetOccurred,
            dbEpochId,
            upserted: 0,
            deleted: 0,
            totalLocal: this.catalogMap.size,
            cursorRev,
            cursorId,
            headRev: cursorRev,
            catalogSource: 'local_fresh',
            d1Reads: Number(headRes.headers.get('X-TP-D1-Reads') || 0),
          };
          return localFreshResult;
        }
        if (headRes.ok) {
          headCheckReachable = true;
          this.workerReachable = true;
          const freshHeadEtag = String(headRes.headers.get('ETag') || '').trim();
          const headJson = (await headRes.json().catch(() => null)) as {
            ok?: boolean;
            db_epoch_id?: string;
            catalog_head_rev?: number;
            snapshot_rev?: number;
            kv_snapshot_available?: boolean;
            r2_snapshot_public_url?: string;
            d1_reads?: number;
          } | null;
          if (headJson && headJson.ok) {
            knownHeadRevFromHead = Math.max(0, Number(headJson.catalog_head_rev || 0));
            knownSnapshotRevFromHead = Math.max(0, Number(headJson.snapshot_rev || 0));
            kvSnapshotAdvertised = Boolean(headJson.kv_snapshot_available);
            const advR2 = headJson.r2_snapshot_public_url
              ? normalizePublicHttpsOriginUrl(headJson.r2_snapshot_public_url)
              : null;
            if (advR2) {
              void this.setMetaValue('tp_r2_snapshot_public_url', advR2).catch(() => {});
            }
            const headEpoch = String(headJson.db_epoch_id || '').trim();
            const epochSame = !dbEpochId || !headEpoch || dbEpochId === headEpoch;
            if (
              epochSame &&
              knownHeadRevFromHead > 0 &&
              cursorRev >= knownHeadRevFromHead &&
              this.catalogMap.size > 0 &&
              !wasIncompleteBeforeHead
            ) {
              if (freshHeadEtag) {
                await this.setMetaValue('catalog_head_etag', freshHeadEtag).catch(() => {});
              }
              this.lastCatalogSource = 'local_fresh';
              this.emitSyncProgress({
                active: false,
                phase: 'done',
                loadedCount: this.catalogMap.size,
                upsertedInRun: 0,
                currentRev: cursorRev,
                headRev: knownHeadRevFromHead,
                percent: 100,
                isInitialSync: false,
                errorCode: null,
                kcommitMismatchCount: 0,
                errorMessage: '',
              });
              return {
                ok: true,
                offline: false,
                notModified: true,
                upToDateLocal: true,
                epochReset: epochResetOccurred,
                dbEpochId: headEpoch || dbEpochId,
                upserted: 0,
                deleted: 0,
                totalLocal: this.catalogMap.size,
                cursorRev,
                cursorId,
                headRev: knownHeadRevFromHead,
                catalogSource: 'local_fresh',
                d1Reads: Number(headJson.d1_reads || 0),
              };
            } else if (!epochSame || (knownHeadRevFromHead > 0 && cursorRev < knownHeadRevFromHead)) {
              // Local catalog is behind or epoch changed: clear stale head ETag until sync actually finishes
              if (savedHeadEtag) {
                await this.setMetaValue('catalog_head_etag', '').catch(() => {});
              }
            }
          }
        }
      } catch (_headErr) {
        // Proceed smoothly to R2 / KV / Static / D1 fallback chain
      }
    }

    // 3-Stage 0-Worker-R2 & 0-D1 Snapshot Loader:
    // Priority 1: Direct 0-Worker R2 fetch (credentials: 'omit', mode: 'cors') with HKDF obfuscated paths,
    //             Ed25519 manifest signature check against TOFU key, anti-rollback (snapshot_rev > cursorRev),
    //             per-chunk SHA-256 verification, and KeyringMap (v1..vN) 0x02 AES-256-GCM decryption.
    // Priority 2: Silent fallback to Workers Static-Assets (/assets/tp-snap-manifest.json) / 0-D1 KV snapshot.
    // Priority 3: Standard D1 Delta-Sync (SKIPPED with 0 D1 reads when snapshot already matches headRev!).
    let snapshotApplied = false;
    let appliedSnapshotSource: CatalogSourceKind | null = null;
    const r2BaseOrigin = await resolveR2SnapshotPublicOrigin();
    const isColdStartOrEmpty = cursorRev === 0 || Boolean(opts.forceFull) || this.catalogMap.size === 0;
    const R2_LARGE_LAG_MIN_DELTA = 250;
    const shouldCheckR2Snapshot =
      Boolean(r2BaseOrigin) &&
      this.hasDecryptableLiveAppKey() &&
      typeof fetch === 'function';

    // --- Priority 1: 0-Worker R2 Direct Fetch (0 Worker CPU, 0 D1 Reads) ---
    if (shouldCheckR2Snapshot && r2BaseOrigin) {
      let keyringMap: ReturnType<TelePortClientKeyring['getKeyringMap']> = null;
      try {
        const pinnedAdminPubKey = this.keyring.getPinnedAdminPubKey();
        keyringMap =
          typeof this.keyring.getKeyringMap === 'function' ? this.keyring.getKeyringMap() : null;
        if (pinnedAdminPubKey && keyringMap && keyringMap.size > 0) {
          const activeVer = keyringMap.activeVersion;
          const candidateVersions: number[] = [
            activeVer,
            ...keyringMap
              .listVersions()
              .filter((v) => v !== activeVer)
              .sort((a, b) => b - a),
          ].slice(0, 5);
          let manifestKeyUsed: Uint8Array | null = null;
          try {
            let manifestRes: Response | null = null;
            for (const candVer of candidateVersions) {
              const candKeyCopy = new Uint8Array(keyringMap.getKey(candVer));
              try {
                const manifestPaths = await deriveR2SnapshotPaths(candKeyCopy, 0);
                const manifestUrl = `${r2BaseOrigin}/${manifestPaths.manifestPath}`;
                const probeRes = await fetch(manifestUrl, {
                  method: 'GET',
                  credentials: 'omit',
                  mode: 'cors',
                  cache: 'no-cache',
                  signal: opts.signal,
                });
                if (probeRes.ok) {
                  manifestRes = probeRes;
                  break;
                }
              } finally {
                candKeyCopy.fill(0);
              }
            }
            if (manifestRes && manifestRes.ok) {
              const r2Manifest = (await manifestRes.json()) as R2SnapshotManifestSigned;
              const sigValid = verifyR2SnapshotManifest(r2Manifest, pinnedAdminPubKey);
              const snapRev = Number(r2Manifest?.snapshot_rev || 0);
              const snapKv = Number(r2Manifest?.key_version || 0);
              const chunks = Array.isArray(r2Manifest?.chunks) ? r2Manifest.chunks : [];
              const r2EpochId = String(r2Manifest?.db_epoch_id || '').trim();
              const isR2EpochChange = Boolean(r2EpochId && dbEpochId && r2EpochId !== dbEpochId);
              const epochMissingMismatch = Boolean(dbEpochId && !r2EpochId);
              const revDelta = snapRev - cursorRev;
              const meetsRevThreshold = isR2EpochChange
                ? snapRev > 0
                : isColdStartOrEmpty
                  ? snapRev > cursorRev
                  : revDelta >= R2_LARGE_LAG_MIN_DELTA;
              const workerEpochConfirmed = isR2EpochChange
                ? await this.verifyExpectedWorkerDbEpoch(r2EpochId, dbEpochId, cursorRev, opts.signal)
                : true;
              // Strict Ed25519 verification + Anti-Rollback (snapshot_rev > local cursorRev, or Worker-confirmed epoch change)
              if (
                sigValid &&
                !epochMissingMismatch &&
                workerEpochConfirmed &&
                Number.isSafeInteger(snapRev) &&
                meetsRevThreshold &&
                Number.isSafeInteger(snapKv) &&
                snapKv >= 1 &&
                chunks.length > 0 &&
                keyringMap.hasVersion(snapKv)
              ) {
                manifestKeyUsed = new Uint8Array(keyringMap.getKey(snapKv));
                const expectedChunkPaths = await deriveR2SnapshotPaths(manifestKeyUsed, snapRev);
                if (expectedChunkPaths.chunkPrefix === r2Manifest.chunk_prefix) {
                  // Stage & verify 100% of chunks BEFORE wiping on epoch change or reconciling tombstones on non-empty catalog!
                  const needsAtomicStaging = isR2EpochChange || this.catalogMap.size > 0;
                  const stagedChunks: DecryptedCatalogEntry[][] = [];
                  const seenSnapshotMediaIds = new Set<string>();
                  const r2HkdfBaseKey = await importGcmV2HkdfBaseKey(manifestKeyUsed);
                  let loadedChunks = 0;

                  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
                    const chunk = chunks[cIdx];
                    if (!chunk || !/^tp-snap-\d{4}\.bin$/.test(String(chunk.file || ''))) {
                      throw new Error('R2_SNAPSHOT_INVALID_CHUNK_FILE');
                    }
                    const chunkUrl = `${r2BaseOrigin}/${r2Manifest.chunk_prefix}${encodeURIComponent(chunk.file)}`;
                    const chunkRes = await fetch(chunkUrl, {
                      method: 'GET',
                      credentials: 'omit',
                      mode: 'cors',
                      cache: 'force-cache',
                      signal: opts.signal,
                    });
                    if (!chunkRes.ok) {
                      throw new Error(`R2_SNAPSHOT_CHUNK_HTTP_${chunkRes.status}`);
                    }
                    const rawBytes = new Uint8Array(await chunkRes.arrayBuffer());
                    const actualSha256B64u = bytesToBase64Url(await sha256(rawBytes));
                    if (actualSha256B64u !== String(chunk.sha256_b64u || '').trim()) {
                      throw new Error(`R2_SNAPSHOT_CHUNK_SHA256_MISMATCH:${chunk.file}`);
                    }
                    // Zero-copy binary 0x02 decryption: avoid multi-MB Uint8Array -> Base64URL -> Uint8Array round-trip
                    const envInput: string | Uint8Array =
                      rawBytes.byteLength > 0 && rawBytes[0] === 0x02
                        ? rawBytes
                        : new TextDecoder().decode(rawBytes).trim();
                    const aadV2 = `v2|catalog_snapshot|part:${cIdx + 1}|${snapKv}|${snapRev}`;
                    const itemsJson = await decryptGcmV2Envelope(
                      envInput,
                      manifestKeyUsed,
                      aadV2,
                      4096,
                      32 * 1024 * 1024,
                      { hkdfBaseKey: r2HkdfBaseKey }
                    );
                    const items = JSON.parse(itemsJson) as Array<{
                      media_id: string;
                      tmdb_id: number;
                      media_type: 'movie' | 'tv';
                      revision_id: number;
                      key_version: number;
                      updated_at: number;
                      meta: CatalogMetaPayload;
                    }>;
                    const chunkUpserts: DecryptedCatalogEntry[] = [];
                    for (const item of items || []) {
                      if (!item || !item.media_id || !item.meta) continue;
                      const resolvedType: 'movie' | 'tv' = item.media_type === 'tv' ? 'tv' : 'movie';
                      const searchable = this.buildSearchableStrings(item.meta, resolvedType);
                      const quality_badges = extractQualityBadgesFromCatalogMeta(item.meta);
                      const entry: DecryptedCatalogEntry = {
                        media_id: item.media_id,
                        tmdb_id: Number(item.tmdb_id || 0),
                        media_type: resolvedType,
                        revision_id: Number(item.revision_id || snapRev),
                        key_version: Number(item.key_version || snapKv),
                        updated_at: Number(item.updated_at || Date.now()),
                        meta: item.meta,
                        quality_badges,
                        search_norm: searchable.norm,
                        search_de_norm: searchable.deNorm,
                        title_norm: searchable.titleNorm,
                        orig_title_norm: searchable.origTitleNorm,
                        genres_norm: searchable.genresNorm,
                        year_str: searchable.yearStr,
                      };
                      chunkUpserts.push(entry);
                      seenSnapshotMediaIds.add(entry.media_id);
                    }

                    if (needsAtomicStaging) {
                      stagedChunks.push(chunkUpserts);
                    } else {
                      // Cold-start empty catalog: stream chunk-by-chunk into IDB first, then RAM
                      if (chunkUpserts.length > 0) {
                        await this.storage.applyCatalogBatch(chunkUpserts, []);
                        for (const entry of chunkUpserts) {
                          this.catalogMap.set(entry.media_id, entry);
                          totalUpserted++;
                        }
                      }
                    }

                    loadedChunks++;
                    const pct = Math.min(96, Math.round((loadedChunks / chunks.length) * 92));
                    this.emitSyncProgress({
                      active: true,
                      phase: 'decrypting',
                      mode: 'r2_turbo',
                      chunkIndex: loadedChunks,
                      chunkTotal: chunks.length,
                      loadedCount: needsAtomicStaging ? seenSnapshotMediaIds.size : this.catalogMap.size,
                      upsertedInRun: needsAtomicStaging ? seenSnapshotMediaIds.size : totalUpserted,
                      currentRev: snapRev,
                      headRev: snapRev,
                      totalEstimate: Number(r2Manifest.total_items || seenSnapshotMediaIds.size || this.catalogMap.size),
                      percent: pct,
                      isInitialSync: true,
                      errorCode: null,
                      kcommitMismatchCount: 0,
                      errorMessage: '',
                    });
                    if (!needsAtomicStaging) {
                      emitCatalogChunkReady({
                        mode: 'r2_turbo',
                        chunkIndex: loadedChunks,
                        chunkTotal: chunks.length,
                        catalogCount: this.catalogMap.size,
                        upsertedInChunk: chunkUpserts.length,
                        snapshotRev: snapRev,
                      });
                    }
                  }

                  // All chunks verified & decrypted: now apply atomic epoch wipe or non-epoch tombstone reconciliation
                  if (needsAtomicStaging) {
                    if (isR2EpochChange) {
                      await this.handleEpochChangeIfNeeded(r2EpochId);
                      epochResetOccurred = true;
                      cursorRev = 0;
                      cursorId = '';
                      dbEpochId = r2EpochId;
                    }
                    const staleDeleteIds: string[] = [];
                    if (!isR2EpochChange) {
                      for (const existingId of this.catalogMap.keys()) {
                        if (!seenSnapshotMediaIds.has(existingId)) {
                          staleDeleteIds.push(existingId);
                        }
                      }
                    }
                    for (let sIdx = 0; sIdx < stagedChunks.length; sIdx++) {
                      const batchUpserts = stagedChunks[sIdx];
                      const batchDeletes = sIdx === 0 ? staleDeleteIds : [];
                      if (batchUpserts.length > 0 || batchDeletes.length > 0) {
                        await this.storage.applyCatalogBatch(batchUpserts, batchDeletes);
                        for (const delId of batchDeletes) {
                          if (this.catalogMap.delete(delId)) {
                            totalDeleted++;
                            allDeletedMediaIds.push(delId);
                          }
                        }
                        for (const entry of batchUpserts) {
                          this.catalogMap.set(entry.media_id, entry);
                          totalUpserted++;
                        }
                      }
                      emitCatalogChunkReady({
                        mode: 'r2_turbo',
                        chunkIndex: sIdx + 1,
                        chunkTotal: stagedChunks.length,
                        catalogCount: this.catalogMap.size,
                        upsertedInChunk: batchUpserts.length,
                        snapshotRev: snapRev,
                      });
                    }
                  }

                  // Advance local_catalog_rev & clear stale ETag ONLY after all chunks are verified & written!
                  cursorRev = snapRev;
                  cursorId = '';
                  savedEtag = '';
                  if (r2Manifest.db_epoch_id) dbEpochId = String(r2Manifest.db_epoch_id);
                  const r2MetaUpdates: Array<[string, string | number | boolean | null]> = [
                    ['catalog_cursor_rev', cursorRev],
                    ['catalog_cursor_id', ''],
                    ['catalog_etag', ''],
                  ];
                  if (dbEpochId) {
                    r2MetaUpdates.push(['db_epoch_id', dbEpochId]);
                  }
                  await this.setMetaValuesAtomic(r2MetaUpdates);
                  snapshotApplied = true;
                }
              }
            }
          } finally {
            manifestKeyUsed?.fill(0);
          }
        }
      } catch (r2SnapErr) {
        if (isCatalogIdbError(r2SnapErr)) {
          throw r2SnapErr;
        }
        // Silent fallback to Priority 2 (Static Assets / KV) -> Priority 3 (D1 Delta-Sync)
      } finally {
        keyringMap?.destroy();
      }
    }

    // --- Priority 2: Silent Static-Assets / 0-D1 KV Snapshot Fallback ---
    const shouldTryKvOrAssetSnapshot =
      !snapshotApplied &&
      (cursorRev === 0 ||
        opts.forceFull === true ||
        this.catalogMap.size === 0 ||
        (kvSnapshotAdvertised && knownSnapshotRevFromHead > cursorRev)) &&
      this.hasDecryptableLiveAppKey() &&
      typeof fetch === 'function';
    if (shouldTryKvOrAssetSnapshot) {
      try {
        let snapSource: 'asset' | 'kv' | null = null;
        let snapRes: Response | null = null;
        try {
          const assetRes = await fetch('/assets/tp-snap-manifest.json', {
            cache: 'no-cache',
            signal: opts.signal,
          });
          if (assetRes.ok) {
            snapRes = assetRes;
            snapSource = 'asset';
          }
        } catch (_assetErr) {
          // Fall back to KV snapshot endpoint
        }
        if (!snapRes) {
          try {
            const kvRes = await this.keyring.fetchWithKeyringAuth('/api/v1/catalog/snapshot', {
              method: 'GET',
              headers: { Accept: 'application/json' },
              signal: opts.signal,
            });
            if (kvRes.ok) {
              snapRes = kvRes;
              snapSource = 'kv';
            }
          } catch (_kvSnapErr) {
            // Fall back seamlessly to D1 Delta-Sync
          }
        }
        if (snapRes && snapRes.ok && snapSource) {
          const snapManifest = (await snapRes.json()) as {
            version?: number;
            schema?: number;
            key_version?: number;
            snapshot_revision_id?: number;
            snapshot_rev?: number;
            chunk_prefix?: string;
            db_epoch_id?: string;
            total_items?: number;
            admin_sig_b64u?: string;
            parts?: Array<{ file: string; sha256?: string; sha256_b64u?: string; item_count?: number }>;
            chunks?: Array<{ file: string; sha256_b64u: string; bytes: number; count: number }>;
          };
          const pinnedAdminPubKey = this.keyring.getPinnedAdminPubKey();
          const sigValid = Boolean(
            pinnedAdminPubKey && verifyR2SnapshotManifest(snapManifest, pinnedAdminPubKey)
          );
          if (!sigValid) {
            throw new Error('SNAPSHOT_MANIFEST_SIGNATURE_INVALID');
          }
          const snapKv = Number(snapManifest?.key_version || 1);
          const snapRev = Number(snapManifest?.snapshot_rev ?? snapManifest?.snapshot_revision_id ?? 0);
          const snapEpochId = String(snapManifest?.db_epoch_id || '').trim();
          const isSnapEpochChange = Boolean(snapEpochId && dbEpochId && snapEpochId !== dbEpochId);
          const snapParts: Array<{ file: string; sha256: string; item_count: number }> =
            Array.isArray(snapManifest?.chunks) && snapManifest.chunks.length > 0
              ? snapManifest.chunks.map((c) => ({
                  file: String(c.file || ''),
                  sha256: String(c.sha256_b64u || '').trim(),
                  item_count: Number(c.count || 0),
                }))
              : Array.isArray(snapManifest?.parts) && snapManifest.parts.length > 0
                ? snapManifest.parts.map((p) => ({
                    file: String(p.file || ''),
                    sha256: String(p.sha256_b64u || p.sha256 || '').trim(),
                    item_count: Number(p.item_count || 0),
                  }))
                : [];
          if ((snapManifest?.schema === 1 || snapManifest?.version === 1) && (isSnapEpochChange || snapRev > cursorRev || opts.forceFull === true) && snapParts.length > 0) {
            const snapEpochConfirmed = isSnapEpochChange
              ? await this.verifyExpectedWorkerDbEpoch(snapEpochId, dbEpochId, cursorRev, opts.signal)
              : true;
            if (!snapEpochConfirmed) {
              throw new Error('SNAPSHOT_EPOCH_NOT_CONFIRMED_BY_WORKER');
            }
            const snapKeyEntry = this.keyring.getLiveAppKey(snapKv);
            if (snapKeyEntry && snapKeyEntry.keyBytes) {
              const snapKeyCopy = new Uint8Array(snapKeyEntry.keyBytes);
              try {
                const stagedSnapBatches: DecryptedCatalogEntry[][] = [];
                const seenSnapIds = new Set<string>();
                const snapHkdfBaseKey = await importGcmV2HkdfBaseKey(snapKeyCopy);
                for (let pIdx = 0; pIdx < snapParts.length; pIdx++) {
                  const part = snapParts[pIdx];
                  if (!part || !/^tp-snap-\d{4}\.bin$/.test(String(part.file || ''))) {
                    throw new Error('INVALID_SNAPSHOT_PART_FILE');
                  }
                  const expectedSha = String(part.sha256 || '').trim();
                  if (!expectedSha) {
                    throw new Error(`SNAPSHOT_PART_SHA256_MISSING:${part.file}`);
                  }
                  const kvPartQuery =
                    snapRev > 0 && snapEpochId
                      ? `?rev=${encodeURIComponent(String(snapRev))}&epoch=${encodeURIComponent(snapEpochId)}`
                      : '';
                  const partRes =
                    snapSource === 'kv'
                      ? await this.keyring.fetchWithKeyringAuth(
                          `/api/v1/catalog/snapshot/${encodeURIComponent(part.file)}${kvPartQuery}`,
                          { method: 'GET', signal: opts.signal }
                        )
                      : await fetch(`/assets/${encodeURIComponent(part.file)}`, {
                          cache: 'force-cache',
                          signal: opts.signal,
                        });
                  if (!partRes.ok) throw new Error(`SNAPSHOT_PART_HTTP_${partRes.status}`);
                  const rawPartBytes = new Uint8Array(await partRes.arrayBuffer());
                  const digestBytes = await sha256(rawPartBytes);
                  const actualHex = bytesToHex(digestBytes);
                  const actualB64u = bytesToBase64Url(digestBytes);
                  if (
                    expectedSha.toLowerCase() !== actualHex &&
                    expectedSha !== actualB64u
                  ) {
                    throw new Error(`SNAPSHOT_PART_SHA256_MISMATCH:${part.file}`);
                  }
                  // Zero-copy binary 0x02 decryption: avoid multi-MB Uint8Array -> Base64URL -> Uint8Array round-trip
                  const envInput: string | Uint8Array =
                    rawPartBytes.byteLength > 0 && rawPartBytes[0] === 0x02
                      ? rawPartBytes
                      : new TextDecoder().decode(rawPartBytes).trim();
                  const aadV2 = `v2|catalog_snapshot|part:${pIdx + 1}|${snapKv}|${snapRev}`;
                  const itemsJson = await decryptGcmV2Envelope(
                    envInput,
                    snapKeyCopy,
                    aadV2,
                    4096,
                    32 * 1024 * 1024,
                    { hkdfBaseKey: snapHkdfBaseKey }
                  );
                  const items = JSON.parse(itemsJson) as Array<{
                    media_id: string;
                    tmdb_id: number;
                    media_type: 'movie' | 'tv';
                    revision_id: number;
                    key_version: number;
                    updated_at: number;
                    meta: CatalogMetaPayload;
                  }>;
                  const snapUpserts: DecryptedCatalogEntry[] = [];
                  for (const item of items || []) {
                    if (!item || !item.media_id || !item.meta) continue;
                    const resolvedType: 'movie' | 'tv' = item.media_type === 'tv' ? 'tv' : 'movie';
                    const searchable = this.buildSearchableStrings(item.meta, resolvedType);
                    const quality_badges = extractQualityBadgesFromCatalogMeta(item.meta);
                    const entry: DecryptedCatalogEntry = {
                      media_id: item.media_id,
                      tmdb_id: Number(item.tmdb_id || 0),
                      media_type: resolvedType,
                      revision_id: Number(item.revision_id || snapRev),
                      key_version: Number(item.key_version || snapKv),
                      updated_at: Number(item.updated_at || Date.now()),
                      meta: item.meta,
                      quality_badges,
                      search_norm: searchable.norm,
                      search_de_norm: searchable.deNorm,
                      title_norm: searchable.titleNorm,
                      orig_title_norm: searchable.origTitleNorm,
                      genres_norm: searchable.genresNorm,
                      year_str: searchable.yearStr,
                    };
                    seenSnapIds.add(entry.media_id);
                    snapUpserts.push(entry);
                  }
                  stagedSnapBatches.push(snapUpserts);
                }
                if (isSnapEpochChange && snapEpochId) {
                  const didReset = await this.handleEpochChangeIfNeeded(snapEpochId);
                  if (didReset) epochResetOccurred = true;
                }
                let loadedParts = 0;
                for (const snapUpserts of stagedSnapBatches) {
                  if (snapUpserts.length > 0) {
                    await this.storage.applyCatalogBatch(snapUpserts, []);
                    for (const entry of snapUpserts) {
                      this.catalogMap.set(entry.media_id, entry);
                      totalUpserted++;
                    }
                  }
                  loadedParts++;
                  this.emitSyncProgress({
                    active: true,
                    phase: 'decrypting',
                    mode: 'snapshot',
                    chunkIndex: loadedParts,
                    chunkTotal: snapParts.length,
                    loadedCount: this.catalogMap.size,
                    upsertedInRun: totalUpserted,
                    currentRev: snapRev,
                    headRev: snapRev,
                    totalEstimate: Number(snapManifest.total_items || this.catalogMap.size),
                    percent: Math.min(95, Math.round((loadedParts / snapParts.length) * 90)),
                    isInitialSync: true,
                    errorCode: null,
                    kcommitMismatchCount: 0,
                    errorMessage: '',
                  });
                  emitCatalogChunkReady({
                    mode: 'snapshot',
                    chunkIndex: loadedParts,
                    chunkTotal: snapParts.length,
                    catalogCount: this.catalogMap.size,
                    upsertedInChunk: snapUpserts.length,
                    snapshotRev: snapRev,
                  });
                }
                if (!isSnapEpochChange && seenSnapIds.size > 0 && this.catalogMap.size > seenSnapIds.size) {
                  const staleDeleteIds: string[] = [];
                  for (const [localId, localEntry] of this.catalogMap.entries()) {
                    if (!seenSnapIds.has(localId) && Number(localEntry?.revision_id || 0) <= snapRev) {
                      staleDeleteIds.push(localId);
                    }
                  }
                  if (staleDeleteIds.length > 0) {
                    await this.storage.applyCatalogBatch([], staleDeleteIds);
                    for (const delId of staleDeleteIds) this.catalogMap.delete(delId);
                    totalDeleted += staleDeleteIds.length;
                  }
                }
                cursorRev = snapRev;
                cursorId = '';
                savedEtag = '';
                if (snapEpochId) dbEpochId = snapEpochId;
                const snapMetaUpdates: Array<[string, string | number | boolean | null]> = [
                  ['catalog_cursor_rev', cursorRev],
                  ['catalog_cursor_id', ''],
                  ['catalog_etag', ''],
                ];
                if (dbEpochId) {
                  snapMetaUpdates.push(['db_epoch_id', dbEpochId]);
                }
                await this.setMetaValuesAtomic(snapMetaUpdates);
                snapshotApplied = true;
                appliedSnapshotSource = snapSource === 'kv' ? 'kv_snapshot' : 'static_assets';
              } finally {
                snapKeyCopy.fill(0);
              }
            }
          }
        }
      } catch (snapErr) {
        if (isCatalogIdbError(snapErr)) {
          throw snapErr;
        }
        // Snapshot optional — fall back seamlessly to normal D1 Delta-Sync
      }
    }

    // 0-D1 Short-Circuit: If R2/KV/Asset snapshot already reached known head revision, skip D1 completely!
    if (
      snapshotApplied &&
      knownHeadRevFromHead > 0 &&
      cursorRev >= knownHeadRevFromHead &&
      this.catalogMap.size > 0
    ) {
      const resolvedSrc: CatalogSourceKind = appliedSnapshotSource || 'r2_snapshot';
      this.lastCatalogSource = resolvedSrc;
      this.workerReachable = true;
      await this.setMetaValuesAtomic([
        ['catalog_sync_incomplete', false],
        ['last_delta_sync_at', Date.now()],
      ]);
      this.emitSyncProgress({
        active: false,
        phase: 'done',
        loadedCount: this.catalogMap.size,
        upsertedInRun: totalUpserted,
        currentRev: cursorRev,
        headRev: Math.max(knownHeadRevFromHead, cursorRev),
        percent: 100,
        isInitialSync,
        errorCode: null,
        kcommitMismatchCount: 0,
        errorMessage: '',
      });
      const snapDoneRes: CatalogSyncResult = {
        ok: true,
        offline: false,
        notModified: false,
        upToDateLocal: true,
        epochReset: epochResetOccurred,
        dbEpochId,
        upserted: totalUpserted,
        deleted: totalDeleted,
        totalLocal: this.catalogMap.size,
        cursorRev,
        cursorId,
        headRev: Math.max(knownHeadRevFromHead, cursorRev),
        catalogSource: resolvedSrc,
        d1Reads: 0,
      };
      this.dispatchCatalogSyncedEvent(snapDoneRes);
      return snapDoneRes;
    }

    const KCOMMIT_MISMATCH_ABORT_THRESHOLD = 5;
    const KCOMMIT_MISMATCH_USER_MESSAGE =
      'Der gelieferte Schlüssel passt nicht zur verschlüsselten Datenbank — bitte im Setup Studio das passende Key-Backup prüfen';
    let finalBlockedByMissingKey = false;
    let finalMissingKeyVersion = 0;
    let anyDecryptFailure = false;
    let kcommitMismatchCount = 0;
    let lastTotalEstimate = 0;
    let completedAllDeltaPages = false;
    let hitMaxPages = false;
    const runStartCursorRev = cursorRev;
    let totalNewlyAdded = 0;
    let totalUpdatedExisting = 0;

    const computeSyncPct = (curRevVal: number, curLoadedVal: number): number => {
      if (isInitialSync) {
        if (lastTotalEstimate > 0) {
          return Math.min(99, Math.max(1, Math.round((curLoadedVal / lastTotalEstimate) * 100)));
        }
        if (lastHeadRev > 0) {
          return Math.min(99, Math.max(1, Math.round((curRevVal / lastHeadRev) * 100)));
        }
        return Math.min(95, Math.max(5, pageIndex * 15));
      }
      if (lastHeadRev > runStartCursorRev) {
        const span = Math.max(1, lastHeadRev - runStartCursorRev);
        const done = Math.max(0, curRevVal - runStartCursorRev);
        return Math.min(99, Math.max(1, Math.round((done / span) * 100)));
      }
      return Math.min(95, Math.max(5, pageIndex * 15));
    };

    try {
      while (pageIndex < MAX_PAGES) {
        const qs = new URLSearchParams({
          cursor_rev: String(cursorRev),
          cursor_id: cursorId,
          limit: String(limit),
        });
        if (dbEpochId) {
          qs.set('db_epoch_id', dbEpochId);
        }
        const url = `/api/catalog/sync?${qs.toString()}`;

        const res = await executeWithExponentialBackoff(
          () => {
            const headers: Record<string, string> = {
              Accept: 'application/json',
            };
            if (pageIndex === 0 && savedEtag) {
              headers['If-None-Match'] = savedEtag;
            }
            return this.keyring.fetchWithKeyringAuth(url, {
              method: 'GET',
              headers,
              signal: opts.signal,
            });
          },
          { signal: opts.signal }
        );

        if (res.status === 304) {
          const headerEpoch304 = String(res.headers.get('X-DB-Epoch-Id') || '').trim();
          if (headerEpoch304 && dbEpochId && headerEpoch304 !== dbEpochId) {
            const didReset = await this.handleEpochChangeIfNeeded(headerEpoch304);
            if (didReset && epochRestartDepth < 1) {
              return this._runCatalogDeltaSync({ ...opts, forceFull: false }, epochRestartDepth + 1);
            }
          }
          const wasIncomplete = Boolean(await this.getMetaValue<boolean>('catalog_sync_incomplete', false));
          if (
            this.hasDecryptableLiveAppKey() &&
            epochRestartDepth < 1 &&
            ((cursorRev > 0 && this.catalogMap.size === 0) || wasIncomplete)
          ) {
            const mustResetToZero = this.catalogMap.size === 0;
            const resetEntries: Array<[string, string | number | boolean | null]> = mustResetToZero
              ? [
                  ['catalog_cursor_rev', 0],
                  ['catalog_cursor_id', ''],
                  ['catalog_etag', ''],
                ]
              : [['catalog_etag', '']];
            await this.setMetaValuesAtomic(resetEntries);
            return this._runCatalogDeltaSync(
              { ...opts, forceFull: mustResetToZero },
              epochRestartDepth + 1
            );
          }
          await this.setMetaValue('last_delta_sync_at', Date.now());
          this.workerReachable = true;
          this.emitSyncProgress({
            active: false,
            phase: 'done',
            loadedCount: this.catalogMap.size,
            upsertedInRun: totalUpserted,
            currentRev: cursorRev,
            headRev: cursorRev,
            percent: 100,
            isInitialSync,
          });
          return {
            ok: true,
            offline: false,
            notModified: true,
            epochReset: epochResetOccurred,
            dbEpochId,
            upserted: totalUpserted,
            deleted: totalDeleted,
            totalLocal: this.catalogMap.size,
            cursorRev,
            cursorId,
          };
        }

        if (!res.ok) {
          const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
          this.emitSyncProgress({
            active: false,
            phase: 'error',
            loadedCount: this.catalogMap.size,
            upsertedInRun: totalUpserted,
            currentRev: cursorRev,
            headRev: lastHeadRev,
            percent: 0,
            isInitialSync,
          });
          return {
            ok: false,
            offline: false,
            notModified: false,
            epochReset: epochResetOccurred,
            dbEpochId,
            upserted: totalUpserted,
            deleted: totalDeleted,
            totalLocal: this.catalogMap.size,
            cursorRev,
            cursorId,
            error: translateDeviceErrorToGerman(errJson?.error || `HTTP ${res.status}`),
          };
        }

        const headerEtag = res.headers.get('ETag') || '';
        const headerEpoch = res.headers.get('X-DB-Epoch-Id') || '';
        const payload = (await res.json().catch(() => null)) as {
          ok?: boolean;
          db_epoch_id?: string;
          catalog_head_rev?: number;
          total_count?: number;
          catalog_total?: number;
          head_etag?: string;
          current_key_version?: number;
          rows?: CatalogSyncRow[];
          items?: CatalogSyncRow[];
          entries?: CatalogSyncRow[];
          has_more?: boolean;
          next_cursor_rev?: number;
          next_cursor_id?: string;
          next_cursor?: {
            revision_id?: number;
            media_id?: string;
            cursor_rev?: number;
            cursor_id?: string;
            cursor_revision_id?: number;
            cursor_media_id?: string;
          };
          etag?: string;
        } | null;

        if (!payload) {
          break;
        }

        if (typeof payload.catalog_head_rev === 'number' && Number.isFinite(payload.catalog_head_rev) && payload.catalog_head_rev > 0) {
          lastHeadRev = Math.max(lastHeadRev, payload.catalog_head_rev);
        }
        // NIEMALS lastHeadRev (Revisionsnummer inkl. 80k+ Quellen-Revisionen!) als Titel-Anzahl verwenden!
        const serverTotalHint = Number(payload.total_count ?? payload.catalog_total ?? 0);
        if (Number.isFinite(serverTotalHint) && serverTotalHint > 0) {
          lastTotalEstimate = Math.round(serverTotalHint);
        }

        const serverEpoch = String(payload.db_epoch_id || headerEpoch || '').trim();
        if (serverEpoch) {
          const didReset = await this.handleEpochChangeIfNeeded(serverEpoch);
          dbEpochId = serverEpoch;
          if (didReset && epochRestartDepth < 1) {
            // Restart cleanly from revision 0 after clearing ONLY media_catalog
            return this._runCatalogDeltaSync({ ...opts, forceFull: false }, epochRestartDepth + 1);
          }
          if (didReset) {
            epochResetOccurred = true;
          }
        }

        const rows = Array.isArray(payload.rows)
          ? payload.rows
          : Array.isArray(payload.items)
            ? payload.items
            : Array.isArray(payload.entries)
              ? payload.entries
              : [];

        const upserts: DecryptedCatalogEntry[] = [];
        const deletes: string[] = [];
        const latestDeleteRevById = new Map<string, number>();
        let blockedByMissingKey = false;
        let missingKeyVersion = 0;
        let decryptFailureCount = 0;
        let abortedByKcommitMismatch = false;
        let nonDeletedEncryptedRows = 0;
        let pageCursorRev = cursorRev;
        let pageCursorId = cursorId;
        let processedInPage = 0;

        const resolveRowKeyBytes = async (kv: number): Promise<Uint8Array | null> => {
          try {
            return this.keyring.getLiveAppKey(kv).keyBytes;
          } catch (_missingKeyErr) {
            if (!envelopeRefreshAttempted) {
              envelopeRefreshAttempted = true;
              await this.keyring.refreshMyEnvelopes().catch(() => false);
              try {
                return this.keyring.getLiveAppKey(kv).keyBytes;
              } catch (_stillMissing) {
                return null;
              }
            }
            return null;
          }
        };

        const pageDeletedIds: string[] = [];
        const CATALOG_DECRYPT_CHUNK_SIZE = 16;
        // Page-scoped non-extractable HKDF CryptoKey handles (zero global persistence)
        const hkdfBaseKeyByKv = new Map<number, CryptoKey>();
        const resolveRowHkdfBaseKey = async (kv: number, keyBytes: Uint8Array): Promise<CryptoKey> => {
          let cached = hkdfBaseKeyByKv.get(kv);
          if (!cached) {
            cached = await importGcmV2HkdfBaseKey(keyBytes);
            hkdfBaseKeyByKv.set(kv, cached);
          }
          return cached;
        };

        type PreparedCatalogRow = {
          mediaId: string;
          tmdbId: number;
          mediaType: MediaType;
          revId: number;
          kv: number;
          updatedAt: number;
          isDeleted: boolean;
          encryptedMetaB64u: string;
          keyBytes: Uint8Array;
          hkdfBaseKey?: CryptoKey;
        };

        type DecryptedCatalogChunkOutcome =
          | { kind: 'deleted'; prep: PreparedCatalogRow }
          | { kind: 'empty'; prep: PreparedCatalogRow }
          | { kind: 'ok'; prep: PreparedCatalogRow; entry: DecryptedCatalogEntry }
          | { kind: 'error'; prep: PreparedCatalogRow; isKcommitMismatch: boolean };

        for (let chunkStart = 0; chunkStart < rows.length; chunkStart += CATALOG_DECRYPT_CHUNK_SIZE) {
          if (blockedByMissingKey || abortedByKcommitMismatch) break;
          const rawChunk = rows.slice(chunkStart, chunkStart + CATALOG_DECRYPT_CHUNK_SIZE);

          // 1. Pre-resolve Live-App-Key sequentially in strict row order so a missing key_version
          // stops at the exact offending row and NEVER advances the sync cursor past it.
          const preparedChunk: PreparedCatalogRow[] = [];
          let chunkBlockedMissingKv: number | null = null;
          for (const row of rawChunk) {
            if (!row || !row.media_id) continue;
            const mediaId = String(row.media_id);
            const revId = Number(row.revision_id || 0);
            const kv = Number(row.key_version || 1);
            const isDeleted =
              Number(row.is_deleted) === 1 ||
              row.is_deleted === true ||
              Number(row.deleted_at || 0) > 0;

            const keyBytes = await resolveRowKeyBytes(kv);
            if (!keyBytes) {
              chunkBlockedMissingKv = kv;
              break;
            }
            const encryptedMetaB64u =
              typeof row.encrypted_meta_b64u === 'string' ? row.encrypted_meta_b64u : '';
            const hkdfBaseKey =
              !isDeleted && encryptedMetaB64u
                ? await resolveRowHkdfBaseKey(kv, keyBytes)
                : undefined;
            preparedChunk.push({
              mediaId,
              tmdbId: Number(row.tmdb_id || 0),
              mediaType: row.media_type === 'tv' ? 'tv' : 'movie',
              revId,
              kv,
              updatedAt: Number(row.updated_at || Date.now()),
              isDeleted,
              encryptedMetaB64u,
              keyBytes,
              hkdfBaseKey,
            });
          }

          // 2. Decrypt all encrypted rows in the micro-batch concurrently (off-thread WebCrypto pool)
          const chunkOutcomes: DecryptedCatalogChunkOutcome[] = await Promise.all(
            preparedChunk.map(async (prep): Promise<DecryptedCatalogChunkOutcome> => {
              if (prep.isDeleted) {
                return { kind: 'deleted', prep };
              }
              if (!prep.encryptedMetaB64u) {
                return { kind: 'empty', prep };
              }
              const rowKeyCopy = prep.keyBytes.slice();
              try {
                const aadV1 = buildCatalogAad(prep.mediaId, prep.kv);
                const aadV2 = buildCatalogAadV2(prep.mediaId, prep.kv, prep.revId);
                const meta = await decryptGcmJsonAuto<CatalogMetaPayload>({
                  masterKey: rowKeyCopy,
                  envelopeB64u: prep.encryptedMetaB64u,
                  aadV2,
                  aadV1,
                  bucketSize: BUCKET_SIZE_CATALOG,
                  maxInflateBytes: INFLATE_MAX_CATALOG_BYTES,
                  hkdfBaseKey: prep.hkdfBaseKey,
                });
                const quality_badges = extractQualityBadgesFromCatalogMeta(meta);
                const searchable = this.buildSearchableStrings(meta, prep.mediaType);
                const entry: DecryptedCatalogEntry = {
                  media_id: prep.mediaId,
                  tmdb_id: prep.tmdbId,
                  media_type: prep.mediaType,
                  revision_id: prep.revId,
                  key_version: prep.kv,
                  updated_at: prep.updatedAt,
                  meta,
                  quality_badges,
                  search_norm: searchable.norm,
                  search_de_norm: searchable.deNorm,
                  title_norm: searchable.titleNorm,
                  orig_title_norm: searchable.origTitleNorm,
                  genres_norm: searchable.genresNorm,
                  year_str: searchable.yearStr,
                };
                return { kind: 'ok', prep, entry };
              } catch (decryptErr) {
                const errMsg = String(
                  decryptErr instanceof Error ? decryptErr.message : decryptErr || ''
                );
                return {
                  kind: 'error',
                  prep,
                  isKcommitMismatch: errMsg.includes('GCM_V2_KCOMMIT_MISMATCH'),
                };
              } finally {
                rowKeyCopy.fill(0);
              }
            })
          );

          // 3. Fold results in exact deterministic page order
          for (const outcome of chunkOutcomes) {
            const { mediaId, revId } = outcome.prep;
            let rowProcessedSafely = false;
            if (outcome.kind === 'deleted') {
              // Tombstone handling (is_deleted / deleted_at): stage for batch purge (incl. legacy s_* alias);
              // RAM (catalogMap) is mutated ONLY after storage.applyCatalogBatch succeeds!
              deletes.push(mediaId);
              pageDeletedIds.push(mediaId);
              if (revId >= (latestDeleteRevById.get(mediaId) ?? -1)) {
                latestDeleteRevById.set(mediaId, revId);
              }
              const legacyAliasId = getLegacySeriesAliasMediaId(mediaId);
              if (legacyAliasId && legacyAliasId !== mediaId) {
                deletes.push(legacyAliasId);
                if (revId >= (latestDeleteRevById.get(legacyAliasId) ?? -1)) {
                  latestDeleteRevById.set(legacyAliasId, revId);
                }
                if (this.catalogMap.has(legacyAliasId)) {
                  pageDeletedIds.push(legacyAliasId);
                }
              }
              rowProcessedSafely = true;
            } else if (outcome.kind === 'ok') {
              nonDeletedEncryptedRows++;
              upserts.push(outcome.entry);
              const legacyAliasId = getLegacySeriesAliasMediaId(mediaId);
              if (legacyAliasId && legacyAliasId !== mediaId && this.catalogMap.has(legacyAliasId)) {
                deletes.push(legacyAliasId);
                if (revId >= (latestDeleteRevById.get(legacyAliasId) ?? -1)) {
                  latestDeleteRevById.set(legacyAliasId, revId);
                }
              }
              rowProcessedSafely = true;
            } else if (outcome.kind === 'error') {
              nonDeletedEncryptedRows++;
              decryptFailureCount++;
              if (outcome.isKcommitMismatch) {
                kcommitMismatchCount++;
                if (kcommitMismatchCount >= KCOMMIT_MISMATCH_ABORT_THRESHOLD) {
                  abortedByKcommitMismatch = true;
                  break;
                }
              }
            }

            if (
              decryptFailureCount === 0 &&
              rowProcessedSafely &&
              (revId > pageCursorRev || (revId === pageCursorRev && mediaId > pageCursorId))
            ) {
              pageCursorRev = revId;
              pageCursorId = mediaId;
            }

            processedInPage++;
            if (processedInPage % 40 === 0 && !abortedByKcommitMismatch) {
              const estimatedLoaded = isInitialSync ? (this.catalogMap.size + upserts.length) : this.catalogMap.size;
              const liveUpserted = totalUpserted + upserts.length;
              const effectiveTotal = lastTotalEstimate > 0 ? Math.max(estimatedLoaded, lastTotalEstimate) : 0;
              const livePct = computeSyncPct(pageCursorRev, estimatedLoaded);
              this.emitSyncProgress({
                active: true,
                phase: 'decrypting',
                loadedCount: estimatedLoaded,
                upsertedInRun: liveUpserted,
                currentRev: pageCursorRev,
                headRev: lastHeadRev,
                totalEstimate: effectiveTotal,
                percent: livePct,
                isInitialSync,
                errorCode: null,
                kcommitMismatchCount: 0,
                errorMessage: '',
              });
            }
          }

          if (!abortedByKcommitMismatch && chunkBlockedMissingKv !== null) {
            blockedByMissingKey = true;
            missingKeyVersion = chunkBlockedMissingKv;
            break;
          }
        }

        if (abortedByKcommitMismatch) {
          await this.setMetaValuesAtomic([
            ['catalog_etag', ''],
            ['catalog_sync_incomplete', true],
          ]);
          this.emitSyncProgress({
            active: false,
            phase: 'error',
            loadedCount: this.catalogMap.size,
            upsertedInRun: totalUpserted,
            currentRev: cursorRev,
            headRev: lastHeadRev,
            totalEstimate: lastTotalEstimate > 0 ? Math.max(this.catalogMap.size, lastTotalEstimate) : 0,
            percent: 0,
            isInitialSync,
            errorCode: 'GCM_V2_KCOMMIT_MISMATCH',
            kcommitMismatchCount,
            errorMessage: KCOMMIT_MISMATCH_USER_MESSAGE,
          });
          const mismatchResult: CatalogSyncResult = {
            ok: false,
            offline: false,
            notModified: false,
            epochReset: epochResetOccurred,
            dbEpochId,
            upserted: totalUpserted,
            deleted: totalDeleted,
            totalLocal: this.catalogMap.size,
            cursorRev,
            cursorId,
            incomplete: true,
            headRev: lastHeadRev || cursorRev,
            error: KCOMMIT_MISMATCH_USER_MESSAGE,
            errorCode: 'GCM_V2_KCOMMIT_MISMATCH',
            kcommitMismatch: true,
            kcommitMismatchCount,
          };
          this.dispatchCatalogSyncedEvent(mismatchResult);
          return mismatchResult;
        }

        // Wenn sämtliche verschlüsselten Zeilen einer Seite nicht entschlüsselt werden konnten (z. B. falscher Key),
        // Cursor NIEMALS über diese Seite vorschieben!
        if (
          !blockedByMissingKey &&
          nonDeletedEncryptedRows > 0 &&
          upserts.length === 0 &&
          deletes.length === 0 &&
          decryptFailureCount === nonDeletedEncryptedRows
        ) {
          blockedByMissingKey = true;
          missingKeyVersion = Number(rows[0]?.key_version || payload.current_key_version || 1);
        }

        // Server meldet neuere current_key_version als lokal vorhanden: selbst bei 0 Zeilen Cursor nicht blind auf Head springen!
        const serverCurrentKv = Number(payload.current_key_version || 0);
        if (!blockedByMissingKey && serverCurrentKv >= 1 && !this.hasDecryptableLiveAppKey(serverCurrentKv)) {
          const refreshedForCurrentKv = await resolveRowKeyBytes(serverCurrentKv);
          if (!refreshedForCurrentKv) {
            blockedByMissingKey = true;
            missingKeyVersion = serverCurrentKv;
          }
        }

        // Prepare deduplicated upserts/deletes and cursor/meta updates so both MEDIA_CATALOG
        // and SYNC_META commit atomically in ONE single IndexedDB `readwrite` transaction per page!
        const safeUpserts: DecryptedCatalogEntry[] = [];
        let finalUpsertIds = new Set<string>();
        const appliedDeletes: string[] = [];
        if (upserts.length > 0 || deletes.length > 0) {
          // Ensure RAM mutation matches CatalogIdbStorage.applyCatalogBatch ordering identically (upserts then deletes)
          // and resolve any ID present in both arrays on the same page by latest revision_id (tombstone wins ties).
          const latestUpsertById = new Map<string, DecryptedCatalogEntry>();
          for (const entry of upserts) {
            const prev = latestUpsertById.get(entry.media_id);
            if (!prev || entry.revision_id >= prev.revision_id) {
              latestUpsertById.set(entry.media_id, entry);
            }
          }
          for (const [id, entry] of latestUpsertById.entries()) {
            const delRev = latestDeleteRevById.get(id);
            if (delRev === undefined || entry.revision_id > delRev) {
              safeUpserts.push(entry);
            }
          }
          finalUpsertIds = new Set(safeUpserts.map((e) => e.media_id));
          for (const delId of new Set(deletes)) {
            if (!finalUpsertIds.has(delId)) {
              appliedDeletes.push(delId);
            }
          }
        }

        const commitCatalogAndMetaAtomic = async (
          metaEntries: Array<[string, string | number | boolean | null]>
        ): Promise<void> => {
          const hasCatalogChanges = safeUpserts.length > 0 || appliedDeletes.length > 0;
          if (hasCatalogChanges) {
            const now = Date.now();
            const metaRecords: SyncMetaRecord[] = metaEntries.map(([key, value]) => ({
              key,
              value,
              updated_at: now,
            }));
            await this.storage.applyCatalogBatch(safeUpserts, appliedDeletes, metaRecords);
            // Mutate in-memory catalogMap & cached cursors ONLY after IndexedDB persistence succeeded!
            for (const entry of safeUpserts) {
              if (this.catalogMap.has(entry.media_id)) totalUpdatedExisting++;
              else totalNewlyAdded++;
              this.catalogMap.set(entry.media_id, entry);
              totalUpserted++;
            }
            for (const delId of appliedDeletes) {
              this.catalogMap.delete(delId);
            }
            for (const delId of pageDeletedIds) {
              if (!finalUpsertIds.has(delId)) {
                allDeletedMediaIds.push(delId);
                totalDeleted++;
              }
            }
            this.syncCachedMetaValues(metaEntries);
          } else if (metaEntries.length > 0) {
            await this.setMetaValuesAtomic(metaEntries);
          }
        };

        cursorRev = pageCursorRev;
        cursorId = pageCursorId;

        if (blockedByMissingKey) {
          finalBlockedByMissingKey = true;
          finalMissingKeyVersion = missingKeyVersion;
          // Nur bis zur letzten erfolgreich entschlüsselten Zeile speichern; Head-ETag verwerfen & als unvollständig markieren!
          await commitCatalogAndMetaAtomic([
            ['catalog_cursor_rev', cursorRev],
            ['catalog_cursor_id', cursorId],
            ['catalog_etag', ''],
            ['catalog_sync_incomplete', true],
          ]);
          this.emitSyncProgress({
            active: false,
            phase: 'waiting_key',
            loadedCount: this.catalogMap.size,
            upsertedInRun: totalUpserted,
            currentRev: cursorRev,
            headRev: lastHeadRev,
            totalEstimate: lastTotalEstimate > 0 ? Math.max(this.catalogMap.size, lastTotalEstimate) : 0,
            percent: computeSyncPct(cursorRev, this.catalogMap.size),
            isInitialSync,
            errorCode: 'KEY_ROTATION_PENDING',
            kcommitMismatchCount: 0,
            errorMessage: `Warte auf neue Freigabe (Key v${missingKeyVersion || 1}) im Setup Studio`,
          });
          if (typeof window !== 'undefined' && typeof CustomEvent === 'function' && missingKeyVersion >= 1) {
            try {
              window.dispatchEvent(
                new CustomEvent('tp:v1-key-rotation-pending', {
                  detail: {
                    requiredKeyVersion: missingKeyVersion,
                    currentLocalKeyVersion: Number(this.keyring.getHighestSeenKeyVersion() || 0),
                    source: 'catalog_sync',
                    timestamp: Date.now(),
                  },
                })
              );
            } catch (_evErr) {}
          }
          break;
        }

        const nextRevFromServer =
          payload.next_cursor_rev ??
          payload.next_cursor?.revision_id ??
          payload.next_cursor?.cursor_revision_id ??
          payload.next_cursor?.cursor_rev;
        const nextIdFromServer =
          payload.next_cursor_id ??
          payload.next_cursor?.media_id ??
          payload.next_cursor?.cursor_media_id ??
          payload.next_cursor?.cursor_id;

        if (
          decryptFailureCount === 0 &&
          typeof nextRevFromServer === 'number' &&
          Number.isSafeInteger(nextRevFromServer)
        ) {
          cursorRev = nextRevFromServer;
        }
        if (decryptFailureCount === 0 && typeof nextIdFromServer === 'string') {
          cursorId = nextIdFromServer;
        }

        const hasMore =
          typeof payload.has_more === 'boolean'
            ? payload.has_more
            : rows.length >= limit;

        if (
          !hasMore &&
          decryptFailureCount === 0 &&
          typeof payload.catalog_head_rev === 'number' &&
          Number.isFinite(payload.catalog_head_rev)
        ) {
          if (payload.catalog_head_rev > cursorRev) {
            cursorRev = payload.catalog_head_rev;
            cursorId = '';
          }
        }

        if (decryptFailureCount > 0) {
          anyDecryptFailure = true;
          savedEtag = '';
          await commitCatalogAndMetaAtomic([
            ['catalog_cursor_rev', cursorRev],
            ['catalog_cursor_id', cursorId],
            ['catalog_etag', ''],
            ['catalog_sync_incomplete', true],
          ]);
          this.workerReachable = true;
          break;
        }

        const nextEtag = String(headerEtag || payload.etag || '').trim();
        if (nextEtag && decryptFailureCount === 0) {
          savedEtag = nextEtag;
        }

        pageIndex++;
        const doneNow = !hasMore || rows.length === 0;

        if (!doneNow) {
          await commitCatalogAndMetaAtomic([
            ['catalog_cursor_rev', cursorRev],
            ['catalog_cursor_id', cursorId],
            ['catalog_etag', ''],
            ...(dbEpochId ? ([['db_epoch_id', dbEpochId]] as Array<[string, string]>) : []),
          ]);
          const computedPercent = computeSyncPct(cursorRev, this.catalogMap.size);
          const effectiveTotal = lastTotalEstimate > 0 ? Math.max(this.catalogMap.size, lastTotalEstimate) : 0;
          this.emitSyncProgress({
            active: true,
            phase: 'decrypting',
            loadedCount: this.catalogMap.size,
            upsertedInRun: totalUpserted,
            currentRev: cursorRev,
            headRev: lastHeadRev,
            totalEstimate: effectiveTotal,
            percent: computedPercent,
            isInitialSync,
            errorCode: null,
            kcommitMismatchCount: 0,
            errorMessage: '',
          });
        } else {
          const headRev =
            typeof payload.catalog_head_rev === 'number' && Number.isFinite(payload.catalog_head_rev)
              ? Math.max(cursorRev, payload.catalog_head_rev)
              : cursorRev;
          lastHeadRev = Math.max(lastHeadRev, headRev);
          const canonicalHeadEtag = String(
            payload.head_etag ||
              (dbEpochId ? `W/"tp1-${dbEpochId}-${headRev}-head"` : '') ||
              savedEtag
          ).trim();
          const hasIncompleteDecrypt = anyDecryptFailure || decryptFailureCount > 0;
          const finalizeEntries: Array<[string, string | number | boolean | null]> = [
            ['catalog_cursor_rev', cursorRev],
            ['catalog_cursor_id', cursorId],
            ['catalog_sync_incomplete', hasIncompleteDecrypt],
          ];
          if (dbEpochId) {
            finalizeEntries.push(['db_epoch_id', dbEpochId]);
          }
          if (!hasIncompleteDecrypt) {
            finalizeEntries.push(['last_delta_sync_at', Date.now()]);
          }
          if (canonicalHeadEtag && !hasIncompleteDecrypt) {
            savedEtag = canonicalHeadEtag;
            finalizeEntries.push(['catalog_etag', canonicalHeadEtag]);
          }
          await commitCatalogAndMetaAtomic(finalizeEntries);
          this.workerReachable = true;
          completedAllDeltaPages = !hasIncompleteDecrypt;
          break;
        }
      }

      if (!finalBlockedByMissingKey && !anyDecryptFailure && !completedAllDeltaPages && pageIndex >= MAX_PAGES) {
        hitMaxPages = true;
        savedEtag = '';
        await this.setMetaValuesAtomic([
          ['catalog_etag', ''],
          ['catalog_sync_incomplete', true],
        ]);
      }

      const isIncompleteRun = Boolean(
        finalBlockedByMissingKey || anyDecryptFailure || hitMaxPages || !completedAllDeltaPages
      );

      if (!finalBlockedByMissingKey) {
        if (isIncompleteRun) {
          this.emitSyncProgress({
            active: false,
            phase: 'error',
            loadedCount: this.catalogMap.size,
            upsertedInRun: totalUpserted,
            currentRev: cursorRev,
            headRev: Math.max(lastHeadRev, cursorRev),
            totalEstimate: lastTotalEstimate > 0 ? Math.max(this.catalogMap.size, lastTotalEstimate) : 0,
            percent: computeSyncPct(cursorRev, this.catalogMap.size),
            isInitialSync,
            errorCode: hitMaxPages ? 'SYNC_MAX_PAGES_REACHED' : 'DECRYPT_INCOMPLETE',
            kcommitMismatchCount: 0,
            errorMessage: hitMaxPages
              ? 'Synchronisation unvollständig (Seitenlimit erreicht) — wird fortgesetzt.'
              : 'Einzelne Einträge konnten nicht entschlüsselt werden.',
          });
        } else {
          this.emitSyncProgress({
            active: false,
            phase: 'done',
            loadedCount: this.catalogMap.size,
            upsertedInRun: totalUpserted,
            currentRev: cursorRev,
            headRev: Math.max(lastHeadRev, cursorRev),
            totalEstimate: this.catalogMap.size,
            percent: 100,
            isInitialSync,
            errorCode: null,
            kcommitMismatchCount: 0,
            errorMessage: '',
          });
        }
      }

      const finalResult: CatalogSyncResult = {
        ok: true,
        offline: false,
        notModified: false,
        epochReset: epochResetOccurred,
        dbEpochId,
        upserted: totalUpserted,
        newlyAdded: totalNewlyAdded,
        updatedExisting: totalUpdatedExisting,
        deleted: totalDeleted,
        deletedMediaIds: allDeletedMediaIds,
        totalLocal: this.catalogMap.size,
        cursorRev,
        cursorId,
        blockedByMissingKey: finalBlockedByMissingKey || undefined,
        missingKeyVersion: finalMissingKeyVersion || undefined,
        incomplete: isIncompleteRun || undefined,
        headRev: lastHeadRev || cursorRev,
        catalogSource: 'd1_delta',
      };
      this.lastCatalogSource = 'd1_delta';
      if (
        totalUpserted > 0 ||
        totalDeleted > 0 ||
        epochResetOccurred ||
        opts.forceFull ||
        finalBlockedByMissingKey ||
        hitMaxPages
      ) {
        this.dispatchCatalogSyncedEvent(finalResult);
      }
      return finalResult;
    } catch (err) {
      if (isCatalogIdbError(err)) {
        const storageErrCode = err.causeName || 'STORAGE_WRITE_FAILED';
        this.emitSyncProgress({
          active: false,
          phase: 'error',
          loadedCount: this.catalogMap.size,
          upsertedInRun: totalUpserted,
          currentRev: cursorRev,
          headRev: Math.max(lastHeadRev, cursorRev),
          percent: 0,
          isInitialSync,
          errorCode: storageErrCode,
          kcommitMismatchCount: 0,
          errorMessage:
            storageErrCode === 'QuotaExceededError'
              ? 'Lokaler Speicher ist voll — bitte Speicherplatz freigeben.'
              : 'Lokaler Speicherfehler beim Katalog-Sync.',
        });
        const storageFailResult: CatalogSyncResult = {
          ok: false,
          offline: false,
          notModified: false,
          epochReset: epochResetOccurred,
          dbEpochId,
          upserted: totalUpserted,
          deleted: totalDeleted,
          totalLocal: this.catalogMap.size,
          cursorRev,
          cursorId,
          incomplete: true,
          headRev: Math.max(lastHeadRev, cursorRev),
          error: err.message,
          errorCode: storageErrCode,
        };
        this.dispatchCatalogSyncedEvent(storageFailResult);
        return storageFailResult;
      }

      // If /api/v1/catalog/head or KV/R2 succeeded while D1 Delta failed (e.g. D1 quota exhausted),
      // keep workerReachable = true so stateless Bot Delivery & KV/R2 continue seamlessly!
      if (!headCheckReachable && !snapshotApplied) {
        this.workerReachable = false;
      }
      const r2AppliedOffline = snapshotApplied && totalUpserted > 0;
      const fallbackSource: CatalogSourceKind = r2AppliedOffline
        ? appliedSnapshotSource || 'r2_snapshot'
        : headCheckReachable
          ? 'local_fresh'
          : 'local_offline';
      this.lastCatalogSource = fallbackSource;
      this.emitSyncProgress({
        active: false,
        phase: r2AppliedOffline || headCheckReachable ? 'done' : 'offline',
        loadedCount: this.catalogMap.size,
        upsertedInRun: totalUpserted,
        currentRev: cursorRev,
        headRev: Math.max(lastHeadRev, knownHeadRevFromHead, cursorRev),
        percent: r2AppliedOffline || headCheckReachable ? 100 : 0,
        isInitialSync,
      });
      const offlineResult: CatalogSyncResult = {
        ok: true,
        offline: !headCheckReachable && !r2AppliedOffline,
        notModified: false,
        epochReset: epochResetOccurred,
        dbEpochId,
        upserted: totalUpserted,
        deleted: totalDeleted,
        totalLocal: this.catalogMap.size,
        cursorRev,
        cursorId,
        headRev: Math.max(lastHeadRev, knownHeadRevFromHead, cursorRev),
        catalogSource: fallbackSource,
        d1Reads: 0,
        error: err instanceof Error ? err.message : 'Offline',
      };
      if (r2AppliedOffline) {
        this.dispatchCatalogSyncedEvent(offlineResult);
      }
      return offlineResult;
    }
  }

  // --------------------------------------------------------------------------
  // 2. 0-Request Local Search (NFKD Diacritics / Umlaut Folding)
  // --------------------------------------------------------------------------

  public getLocalCatalogTotalCount(): number {
    const mapCount = this.catalogMap.size;
    const nativeStatus = this.getNativeConnectionStatus();
    const nativeCount = Number(nativeStatus?.catalog_count || 0);
    return Math.max(mapCount, Number.isFinite(nativeCount) && nativeCount > 0 ? nativeCount : 0);
  }

  public getCatalogCount(): number {
    return this.getLocalCatalogTotalCount();
  }

  public getStatus(): {
    last_revision_id: number;
    head_revision_id: number;
    db_epoch_id: string;
    catalog_count: number;
    syncing: boolean;
    phase: CatalogSyncProgressState['phase'];
    is_native_bridge: boolean;
    worker_reachable: boolean | null;
  } {
    const nativeStatus = this.getNativeConnectionStatus();
    const nativeRev = Number(nativeStatus?.last_revision_id || 0);
    const lastRev = Math.max(
      this.cachedCatalogCursorRev,
      Number(this.syncProgress.currentRev || 0),
      Number.isFinite(nativeRev) && nativeRev > 0 ? nativeRev : 0
    );
    const headRev = Math.max(lastRev, Number(this.syncProgress.headRev || 0));
    const dbEpochId = String(this.cachedDbEpochId || nativeStatus?.db_epoch_id || '').trim();
    return {
      last_revision_id: lastRev,
      head_revision_id: headRev,
      db_epoch_id: dbEpochId,
      catalog_count: this.getLocalCatalogTotalCount(),
      syncing: Boolean(this.syncProgress.active),
      phase: this.syncProgress.phase,
      is_native_bridge: this.isNativeBridgeActive(),
      worker_reachable: this.workerReachable,
    };
  }

  public searchLocalCatalog(
    query: string,
    opts: LocalSearchOptions = {}
  ): DecryptedCatalogEntry[] {
    const mediaTypeFilter = opts.mediaType || 'all';
    const genreFilterNorm = opts.genre ? normalizeSearchText(opts.genre) : '';
    const limit = Math.max(1, Math.min(50000, Number(opts.limit || 40)));
    const offset = Math.max(0, Number(opts.offset || 0));

    // On Android/Fire TV WebView, prefer native SQLCipher FTS5 directly whenever the local SQLCipher DB
    // holds titles beyond the bounded WebView RAM subset (e.g. 32.757 titles on 1-GB Fire TV sticks).
    const bridge = this.getNativeBridge();
    if (bridge && (typeof bridge.searchLocalCatalogFiltered === 'function' || typeof bridge.searchLocalCatalog === 'function')) {
      const nativeStatus = this.getNativeConnectionStatus();
      const nativeCount = Number(nativeStatus?.catalog_count || 0);
      const shouldUseNativeFts =
        (this.catalogMap.size === 0 && nativeCount > 0) ||
        nativeCount > this.catalogMap.size;
      if (shouldUseNativeFts && String(query || '').trim().length > 0) {
        try {
          const nativeMediaType = mediaTypeFilter === 'all' ? '' : mediaTypeFilter;
          const rawJson =
            typeof bridge.searchLocalCatalogFiltered === 'function'
              ? bridge.searchLocalCatalogFiltered(
                  String(query || '').trim(),
                  nativeMediaType,
                  opts.genre ? String(opts.genre).trim() : '',
                  Math.min(200, limit),
                  offset
                )
              : bridge.searchLocalCatalog!(
                  String(query || '').trim(),
                  Math.min(200, offset + limit)
                );
          const parsed = JSON.parse(rawJson || '[]');
          if (Array.isArray(parsed)) {
            const mapped: DecryptedCatalogEntry[] = [];
            for (const row of parsed) {
              if (!row || typeof row !== 'object') continue;
              const entry = this.convertNativeRowToCatalogEntry(row as Record<string, unknown>);
              if (!entry) continue;
              if (mediaTypeFilter !== 'all' && entry.media_type !== mediaTypeFilter) continue;
              if (genreFilterNorm) {
                const gNorm = entry.genres_norm ?? normalizeSearchText(
                  Array.isArray(entry.meta.genres) ? entry.meta.genres.join(' ') : String(entry.meta.genres || '')
                );
                if (!gNorm.includes(genreFilterNorm)) continue;
              }
              mapped.push(entry);
            }
            if (typeof bridge.searchLocalCatalogFiltered === 'function') {
              return mapped.slice(0, limit);
            }
            return mapped.slice(offset, offset + limit);
          }
        } catch (_nativeSearchErr) {}
      }
    }

    const qNorm = normalizeSearchText(query);
    const qDeNorm = normalizeGermanTranslit(query);
    const qTokens = qNorm ? qNorm.split(' ').filter(Boolean) : [];
    const qDeTokens = qDeNorm ? qDeNorm.split(' ').filter(Boolean) : [];
    const qDeSameAsNorm = qDeNorm === qNorm;
    const TYPE_KEYWORDS_ALL = ' serie serien tv show film filme movie spielfilm';
    const qTokenNeedsFallback = qTokens.map(
      (t) => /^\d{4}$/.test(t) || TYPE_KEYWORDS_ALL.includes(t)
    );

    const topK = offset + limit;
    const useTopKHeap = topK > 0 && topK <= 256;
    type ScoredCatalogItem = { entry: DecryptedCatalogEntry; score: number; seq: number };
    const scored: ScoredCatalogItem[] = [];
    let matchSeq = 0;

    // Stable min-heap where heap[0] is the WORST of the kept topK items:
    // item A is worse than B iff A.score < B.score || (A.score === B.score && A.seq > B.seq).
    const heapPush = (entry: DecryptedCatalogEntry, score: number): void => {
      const seq = matchSeq++;
      if (!useTopKHeap) {
        scored.push({ entry, score, seq });
        return;
      }
      if (scored.length < topK) {
        let idx = scored.length;
        scored.push({ entry, score, seq });
        while (idx > 0) {
          const parent = (idx - 1) >>> 1;
          const p = scored[parent];
          const c = scored[idx];
          if (c.score < p.score || (c.score === p.score && c.seq > p.seq)) {
            scored[parent] = c;
            scored[idx] = p;
            idx = parent;
          } else {
            break;
          }
        }
        return;
      }
      // Because seq strictly increases, any new item with score <= heap[0].score is guaranteed worse.
      const root = scored[0];
      if (score <= root.score) return;
      root.entry = entry;
      root.score = score;
      root.seq = seq;
      let idx = 0;
      const len = scored.length;
      while (true) {
        const left = (idx << 1) + 1;
        if (left >= len) break;
        let worst = left;
        const right = left + 1;
        if (right < len) {
          const l = scored[left];
          const r = scored[right];
          if (r.score < l.score || (r.score === l.score && r.seq > l.seq)) {
            worst = right;
          }
        }
        const cur = scored[idx];
        const w = scored[worst];
        if (w.score < cur.score || (w.score === cur.score && w.seq > cur.seq)) {
          scored[idx] = w;
          scored[worst] = cur;
          idx = worst;
        } else {
          break;
        }
      }
    };

    for (const entry of this.catalogMap.values()) {
      if (mediaTypeFilter !== 'all' && entry.media_type !== mediaTypeFilter) {
        continue;
      }

      // Lazily populate pre-normalized fields once per entry (avoids 65k+ NFKD allocations on 32k+ catalogs)
      if (
        entry.title_norm === undefined ||
        entry.genres_norm === undefined ||
        entry.year_str === undefined ||
        !entry.search_norm ||
        !entry.search_de_norm
      ) {
        const rebuilt = this.buildSearchableStrings(entry.meta, entry.media_type);
        entry.title_norm = rebuilt.titleNorm;
        entry.orig_title_norm = rebuilt.origTitleNorm;
        entry.genres_norm = rebuilt.genresNorm;
        entry.year_str = rebuilt.yearStr;
        if (!entry.search_norm) entry.search_norm = rebuilt.norm;
        if (!entry.search_de_norm) entry.search_de_norm = rebuilt.deNorm;
      }

      if (genreFilterNorm && !entry.genres_norm.includes(genreFilterNorm)) {
        continue;
      }

      if (qTokens.length === 0) {
        const ts = Number(entry.updated_at || 0);
        heapPush(entry, Number.isFinite(ts) ? ts : 0);
        continue;
      }

      const yearStr = entry.year_str || '';
      const searchBase = entry.search_norm || '';
      const searchDeBase = entry.search_de_norm || '';
      let typeToken: string | null = null;

      let matchesNfkd = true;
      for (let i = 0; i < qTokens.length; i++) {
        const t = qTokens[i];
        if (!searchBase.includes(t)) {
          if (!qTokenNeedsFallback[i]) {
            matchesNfkd = false;
            break;
          }
          if (typeToken === null) {
            typeToken = entry.media_type === 'tv' ? ' serie serien tv show' : ' film filme movie spielfilm';
          }
          if (!(yearStr && yearStr === t) && !typeToken.includes(t)) {
            matchesNfkd = false;
            break;
          }
        }
      }

      let matchesDe = false;
      if (!matchesNfkd && qDeTokens.length > 0 && (!qDeSameAsNorm || searchDeBase !== searchBase)) {
        matchesDe = true;
        if (typeToken === null) {
          typeToken = entry.media_type === 'tv' ? ' serie serien tv show' : ' film filme movie spielfilm';
        }
        for (let i = 0; i < qDeTokens.length; i++) {
          const tDe = qDeTokens[i];
          const tRaw = qTokens[i] || tDe;
          const hitDe = searchDeBase.includes(tDe) || searchBase.includes(tDe) || searchBase.includes(tRaw);
          if (!hitDe && !(yearStr && (yearStr === tDe || yearStr === tRaw)) && !typeToken.includes(tDe)) {
            matchesDe = false;
            break;
          }
        }
      }

      if (!matchesNfkd && !matchesDe) continue;

      const titleNorm = entry.title_norm || '';
      const origTitleNorm = entry.orig_title_norm || '';
      let score = 10;
      if (titleNorm === qNorm || (origTitleNorm && origTitleNorm === qNorm)) score += 1000;
      else if (titleNorm.startsWith(qNorm) || (origTitleNorm && origTitleNorm.startsWith(qNorm))) score += 500;
      else if (titleNorm.includes(qNorm) || (origTitleNorm && origTitleNorm.includes(qNorm))) score += 250;
      else if (yearStr && yearStr === qNorm) score += 200;
      else if (entry.genres_norm && entry.genres_norm.includes(qNorm)) score += 160;
      else if (searchBase.includes(qNorm)) score += 120;
      else if (matchesDe) score += 80;
      const voteAvg = Number(entry.meta.vote_average || 0);
      if (Number.isFinite(voteAvg)) score += Math.min(10, voteAvg);

      heapPush(entry, score);
    }

    scored.sort((a, b) => (b.score - a.score) || (a.seq - b.seq));
    return scored.slice(offset, offset + limit).map((s) => s.entry);
  }

  public getAllLocalCatalogItems(): DecryptedCatalogEntry[] {
    return Array.from(this.catalogMap.values());
  }

  public getAllCatalogItems(): DecryptedCatalogEntry[] {
    return this.getAllLocalCatalogItems();
  }

  public getLocalCatalogEntry(mediaId: string): DecryptedCatalogEntry | null {
    const cleanId = String(mediaId || '').trim();
    if (!cleanId) return null;
    const direct = this.catalogMap.get(cleanId);
    if (direct) return direct;
    if (cleanId.startsWith('tv_')) {
      const alt = this.catalogMap.get(`s_${cleanId.slice(3)}`);
      if (alt) return alt;
    }
    if (cleanId.startsWith('s_')) {
      const alt = this.catalogMap.get(`tv_${cleanId.slice(2)}`);
      if (alt) return alt;
    }
    // Live fallback to native Android SQLite catalog if not yet hydrated in RAM
    const bridge = this.getNativeBridge();
    if (bridge && typeof bridge.getLocalMediaDetail === 'function') {
      const candidates = [cleanId];
      if (cleanId.startsWith('s_')) candidates.push(`tv_${cleanId.slice(2)}`);
      else if (cleanId.startsWith('tv_')) candidates.push(`s_${cleanId.slice(3)}`);
      for (const cand of candidates) {
        try {
          const parsed = JSON.parse(bridge.getLocalMediaDetail(cand) || '{}') as Record<string, unknown>;
          if (parsed && parsed.ok) {
            const entry = this.convertNativeRowToCatalogEntry(parsed);
            if (entry) {
              this.catalogMap.set(entry.media_id, entry);
              return entry;
            }
          }
        } catch (_e) {}
      }
    }
    return null;
  }

  public getCatalogItem(mediaId: string): DecryptedCatalogEntry | null {
    return this.getLocalCatalogEntry(mediaId);
  }

  public getLocalCatalogEntryByTmdb(
    tmdbId: number | string,
    mediaType: MediaType | 'm' | 's'
  ): DecryptedCatalogEntry | null {
    const mediaId = buildMediaId(mediaType, tmdbId);
    const direct = this.catalogMap.get(mediaId);
    if (direct) return direct;
    const cleanNum = String(tmdbId || '').replace(/^(?:m|s|tv)_/i, '').trim();
    if (mediaType === 'tv' || mediaType === 's') {
      const altTv = this.catalogMap.get(`tv_${cleanNum}`) || this.catalogMap.get(`s_${cleanNum}`);
      if (altTv) return altTv;
    }
    const targetTmdb = Number(cleanNum || tmdbId);
    const normType: MediaType = mediaType === 'tv' || mediaType === 's' ? 'tv' : 'movie';
    for (const entry of this.catalogMap.values()) {
      if (entry.tmdb_id === targetTmdb && entry.media_type === normType) {
        return entry;
      }
    }
    return null;
  }

  // --------------------------------------------------------------------------
  // 3. Anti-Scraping On-Play Sources Fetch & Crypted-Mirror Preference
  // --------------------------------------------------------------------------

  /**
   * STRICTLY called ONLY on Play click or manual quality switch (never during catalog browsing).
   * Calls `GET /api/media/:media_id/sources?season=S&episode=E`, decrypts with `buildSourcesAad`,
   * and prefers `stream_enc === "aes-256-ctr"` with seamless fallback to `stream_enc === null`.
   */
  public async fetchMediaSourcesOnPlay(
    mediaId: string,
    season = 0,
    episode = 0,
    prefs: SourcePreferenceOptions = {}
  ): Promise<{
    ok: boolean;
    media_id: string;
    season: number;
    episode: number;
    revision_id: number;
    key_version: number;
    manifest: DecryptedSourcesManifest | null;
    selection: PreferredSourceSelection;
    error?: string;
    errorCode?: string;
    httpStatus?: number;
    retryAfterSec?: number;
    storageChannelsEmpty?: boolean;
  }> {
    await this.init();

    const cleanMediaId = String(mediaId || '').trim();
    const normSeason = Number.isFinite(Number(season)) && Number(season) >= 0 ? Math.floor(Number(season)) : 0;
    const normEpisode = Number.isFinite(Number(episode)) && Number(episode) >= 0 ? Math.floor(Number(episode)) : 0;

    if (!cleanMediaId) {
      return {
        ok: false,
        media_id: cleanMediaId,
        season: normSeason,
        episode: normEpisode,
        revision_id: 0,
        key_version: 0,
        manifest: null,
        selection: { preferred: null, ordered: [], hasCryptedMirror: false, fallbackToUnencrypted: false },
        error: 'Ungültige media_id.',
      };
    }

    // Native Bridge First (Android APK): read decrypted `media_sources` from TeleportLocalCatalogDb/KeystoreVault
    // without requiring duplicate WebView pairing!
    const nativeBridge = this.getNativeBridge();
    if (nativeBridge) {
      const idCandidates = [cleanMediaId];
      if (cleanMediaId.startsWith('s_')) idCandidates.push(`tv_${cleanMediaId.slice(2)}`);
      else if (cleanMediaId.startsWith('tv_')) idCandidates.push(`s_${cleanMediaId.slice(3)}`);

      for (const candId of idCandidates) {
        try {
          let nativeSources: StreamSourceManifestItem[] = [];
          let nativeRev = 0;
          let nativeKv = 1;

          if (typeof nativeBridge.getLocalMediaSources === 'function') {
            const rawSrc = JSON.parse(
              nativeBridge.getLocalMediaSources(candId, normSeason, normEpisode) || '{}'
            ) as { ok?: boolean; revision_id?: number; key_version?: number; sources?: StreamSourceManifestItem[] };
            if (rawSrc && Array.isArray(rawSrc.sources) && rawSrc.sources.length > 0) {
              nativeSources = rawSrc.sources;
              nativeRev = Number(rawSrc.revision_id || 0);
              nativeKv = Number(rawSrc.key_version || 1);
            }
          }
          if (nativeSources.length === 0 && typeof nativeBridge.getLocalMediaDetail === 'function') {
            const rawDetail = JSON.parse(nativeBridge.getLocalMediaDetail(candId) || '{}') as {
              ok?: boolean;
              episodes_sources?: Array<{
                season?: number;
                episode?: number;
                revision_id?: number;
                key_version?: number;
                sources?: StreamSourceManifestItem[];
              }>;
            };
            const epList = Array.isArray(rawDetail?.episodes_sources) ? rawDetail.episodes_sources : [];
            const match =
              epList.find(
                (ep) => Number(ep.season || 0) === normSeason && Number(ep.episode || 0) === normEpisode
              ) || (normSeason === 0 && normEpisode === 0 ? epList[0] : undefined);
            if (match && Array.isArray(match.sources) && match.sources.length > 0) {
              nativeSources = match.sources;
              nativeRev = Number(match.revision_id || 0);
              nativeKv = Number(match.key_version || 1);
            }
          }

          if (nativeSources.length > 0) {
            const parsedTmdbId = Number(candId.replace(/^[a-z]+_/i, '')) || 0;
            const manifest: DecryptedSourcesManifest = {
              schema_version: 1,
              tmdb_id: parsedTmdbId,
              season: normSeason,
              episode: normEpisode,
              sources: nativeSources,
            };
            const selection = selectPreferredStreamSource(nativeSources, prefs);
            return {
              ok: true,
              media_id: candId,
              season: normSeason,
              episode: normEpisode,
              revision_id: nativeRev,
              key_version: nativeKv,
              manifest,
              selection,
            };
          }
        } catch (_nativeErr) {
          // Fall through to network fetch if native DB has no cached source for this episode
        }
      }
    }

    const LAZY_SOURCES_TTL_MS = 30 * 60 * 1000;
    const LAZY_SOURCES_MAX_ENTRIES = 48;
    if (!this.persistedLazySourcesLoaded) {
      this.persistedLazySourcesLoaded = true;
      try {
        const rawLru = await this.getMetaValue<string>('tp_lazy_sources_lru_v1', '');
        if (rawLru) {
          const parsedLru = JSON.parse(rawLru) as Array<
            [
              string,
              {
                expiresAt: number;
                etag: string;
                dbEpochId: string;
                media_id: string;
                season: number;
                episode: number;
                revision_id: number;
                key_version: number;
                manifest: DecryptedSourcesManifest;
                storageChannelsEmpty: boolean;
              }
            ]
          >;
          if (Array.isArray(parsedLru)) {
            for (const pair of parsedLru.slice(-LAZY_SOURCES_MAX_ENTRIES)) {
              if (
                Array.isArray(pair) &&
                typeof pair[0] === 'string' &&
                pair[1] &&
                pair[1].manifest &&
                Array.isArray(pair[1].manifest.sources) &&
                (!this.cachedDbEpochId || !pair[1].dbEpochId || pair[1].dbEpochId === this.cachedDbEpochId)
              ) {
                if (!this.lazySourcesCache.has(pair[0])) {
                  this.lazySourcesCache.set(pair[0], pair[1]);
                }
              }
            }
          }
        }
      } catch (_lruErr) {}
    }
    const cacheKey = `${cleanMediaId}:${normSeason}:${normEpisode}`;
    const existingCache = this.lazySourcesCache.get(cacheKey);
    const nowMs = Date.now();
    if (
      existingCache &&
      existingCache.expiresAt > nowMs &&
      (!this.cachedDbEpochId || !existingCache.dbEpochId || existingCache.dbEpochId === this.cachedDbEpochId)
    ) {
      const selection = selectPreferredStreamSource(existingCache.manifest.sources, prefs);
      return {
        ok: true,
        media_id: existingCache.media_id,
        season: existingCache.season,
        episode: existingCache.episode,
        revision_id: existingCache.revision_id,
        key_version: existingCache.key_version,
        manifest: existingCache.manifest,
        selection,
        storageChannelsEmpty: existingCache.storageChannelsEmpty,
      };
    }

    const existingInFlight = this.lazySourcesInFlight.get(cacheKey);
    if (existingInFlight) {
      const sharedRes = await existingInFlight;
      if (sharedRes.ok && sharedRes.manifest) {
        return {
          ...sharedRes,
          selection: selectPreferredStreamSource(sharedRes.manifest.sources, prefs),
        };
      }
      return sharedRes;
    }

    const fetchPromise = (async () => {
    const qs = new URLSearchParams({
      season: String(normSeason),
      episode: String(normEpisode),
    });
    const url = `/api/media/${encodeURIComponent(cleanMediaId)}/sources?${qs.toString()}`;
    const reqHeaders: Record<string, string> = { Accept: 'application/json' };
    if (existingCache?.etag) {
      reqHeaders['If-None-Match'] = existingCache.etag;
    }

    let res: Response;
    try {
      res = await executeWithExponentialBackoff(() =>
        this.keyring.fetchWithKeyringAuth(url, {
          method: 'GET',
          headers: reqHeaders,
        })
      );
    } catch (netErr) {
      if (
        existingCache &&
        existingCache.manifest &&
        existingCache.manifest.sources.length > 0 &&
        (!this.cachedDbEpochId || !existingCache.dbEpochId || existingCache.dbEpochId === this.cachedDbEpochId)
      ) {
        return {
          ok: true,
          media_id: existingCache.media_id,
          season: existingCache.season,
          episode: existingCache.episode,
          revision_id: existingCache.revision_id,
          key_version: existingCache.key_version,
          manifest: existingCache.manifest,
          selection: selectPreferredStreamSource(existingCache.manifest.sources, prefs),
          storageChannelsEmpty: existingCache.storageChannelsEmpty,
        };
      }
      throw netErr;
    }

    if (res.status === 304 && existingCache) {
      const refreshedEpoch = String(res.headers.get('X-DB-Epoch-Id') || existingCache.dbEpochId || '').trim();
      const refreshedEtag = String(res.headers.get('ETag') || existingCache.etag || '').trim();
      const updatedEntry = {
        ...existingCache,
        etag: refreshedEtag,
        dbEpochId: refreshedEpoch,
        expiresAt: Date.now() + LAZY_SOURCES_TTL_MS,
      };
      this.lazySourcesCache.set(cacheKey, updatedEntry);
      return {
        ok: true,
        media_id: updatedEntry.media_id,
        season: updatedEntry.season,
        episode: updatedEntry.episode,
        revision_id: updatedEntry.revision_id,
        key_version: updatedEntry.key_version,
        manifest: updatedEntry.manifest,
        selection: selectPreferredStreamSource(updatedEntry.manifest.sources, prefs),
        storageChannelsEmpty: updatedEntry.storageChannelsEmpty,
      };
    }

    type RawEncryptedSourceRow = {
      media_id?: string;
      season?: number;
      episode?: number;
      revision_id?: number;
      key_version?: number;
      encrypted_sources_b64u?: string;
    };

    const raw = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      detail?: string;
      retry_after_ms?: number;
      retry_after_sec?: number;
      storage_channels_empty?: boolean;
      media_id?: string;
      season?: number;
      episode?: number;
      revision_id?: number;
      key_version?: number;
      encrypted_sources_b64u?: string;
      row?: RawEncryptedSourceRow;
      items?: RawEncryptedSourceRow[];
      sources?: RawEncryptedSourceRow[];
    } | null;

    if (!res.ok || !raw) {
      // D1-outage / 5xx offline resilience: serve persisted local source manifest so KV-fallback bot delivery still plays!
      if (
        res.status >= 500 &&
        existingCache &&
        existingCache.manifest &&
        existingCache.manifest.sources.length > 0 &&
        (!this.cachedDbEpochId || !existingCache.dbEpochId || existingCache.dbEpochId === this.cachedDbEpochId)
      ) {
        return {
          ok: true,
          media_id: existingCache.media_id,
          season: existingCache.season,
          episode: existingCache.episode,
          revision_id: existingCache.revision_id,
          key_version: existingCache.key_version,
          manifest: existingCache.manifest,
          selection: selectPreferredStreamSource(existingCache.manifest.sources, prefs),
          storageChannelsEmpty: existingCache.storageChannelsEmpty,
        };
      }
      const retryHeader = Number(res.headers.get('Retry-After') || 0);
      const retrySec =
        Number(raw?.retry_after_sec || 0) ||
        (Number(raw?.retry_after_ms || 0) > 0 ? Math.ceil(Number(raw?.retry_after_ms) / 1000) : 0) ||
        (Number.isFinite(retryHeader) && retryHeader > 0 ? Math.ceil(retryHeader) : 0);
      const rawErrCode = String(raw?.error || (res.status === 429 ? 'RATE_LIMITED' : `HTTP_${res.status}`)).trim();
      return {
        ok: false,
        media_id: cleanMediaId,
        season: normSeason,
        episode: normEpisode,
        revision_id: 0,
        key_version: 0,
        manifest: null,
        selection: { preferred: null, ordered: [], hasCryptedMirror: false, fallbackToUnencrypted: false },
        error: translateDeviceErrorToGerman(raw?.error || `Quellen konnten nicht geladen werden (HTTP ${res.status}).`),
        errorCode: rawErrCode,
        httpStatus: res.status,
        retryAfterSec: retrySec > 0 ? retrySec : undefined,
      };
    }

    const storageChannelsEmpty = Boolean(raw.storage_channels_empty);
    const candidateRows: RawEncryptedSourceRow[] = [];
    const listField = Array.isArray(raw.items)
      ? raw.items
      : Array.isArray(raw.sources)
        ? raw.sources
        : [];
    for (const item of listField) {
      if (item && typeof item === 'object' && String(item.encrypted_sources_b64u || '').trim()) {
        candidateRows.push(item);
      }
    }
    if (candidateRows.length === 0) {
      const single = raw.row || raw;
      if (single && String(single.encrypted_sources_b64u || '').trim()) {
        candidateRows.push(single);
      }
    }

    if (candidateRows.length === 0) {
      return {
        ok: false,
        media_id: String((raw.row || raw).media_id || cleanMediaId),
        season: Number((raw.row || raw).season ?? normSeason),
        episode: Number((raw.row || raw).episode ?? normEpisode),
        revision_id: Number((raw.row || raw).revision_id || 0),
        key_version: Number((raw.row || raw).key_version || this.keyring.getHighestSeenKeyVersion() || 1),
        manifest: null,
        selection: { preferred: null, ordered: [], hasCryptedMirror: false, fallbackToUnencrypted: false },
        error: storageChannelsEmpty
          ? translateDeviceErrorToGerman('STORAGE_CHANNELS_EMPTY')
          : 'Keine verschlüsselten Stream-Quellen für diesen Titel gefunden.',
        errorCode: storageChannelsEmpty ? 'STORAGE_CHANNELS_EMPTY' : 'NO_SOURCES_FOUND',
        storageChannelsEmpty,
      };
    }

    const mergedSources: StreamSourceManifestItem[] = [];
    const seenSourceIds = new Set<string>();
    let firstManifest: DecryptedSourcesManifest | null = null;
    let primaryMediaId = cleanMediaId;
    let primarySeason = normSeason;
    let primaryEpisode = normEpisode;
    let primaryRevId = 0;
    let primaryKv = 1;
    let lastDecErr: unknown = null;

    const preparedSourceRows: Array<{
      encryptedB64u: string;
      kv: number;
      revId: number;
      rowMediaId: string;
      rowSeason: number;
      rowEpisode: number;
      keyBytes: Uint8Array | null;
      hkdfBaseKey?: CryptoKey;
      keyErr: unknown;
    }> = [];
    const sourceHkdfKeyByKv = new Map<number, CryptoKey>();
    let sourceKeyRefreshAttempted = false;
    for (const row of candidateRows) {
      const encryptedB64u = String(row.encrypted_sources_b64u || '').trim();
      if (!encryptedB64u) continue;
      const kv = Number(row.key_version || this.keyring.getHighestSeenKeyVersion() || 1);
      const revId = Number(row.revision_id || 0);
      const rowMediaId = String(row.media_id || cleanMediaId);
      const rowSeason = Number(row.season ?? normSeason);
      const rowEpisode = Number(row.episode ?? normEpisode);
      let keyBytes: Uint8Array | null = null;
      let hkdfBaseKey: CryptoKey | undefined;
      let keyErr: unknown = null;
      try {
        try {
          keyBytes = this.keyring.getLiveAppKey(kv).keyBytes;
        } catch (_missingKey) {
          if (!sourceKeyRefreshAttempted) {
            sourceKeyRefreshAttempted = true;
            await this.keyring.refreshSelfEnvelopes({ force: true });
          }
          keyBytes = this.keyring.getLiveAppKey(kv).keyBytes;
        }
        if (keyBytes) {
          hkdfBaseKey = sourceHkdfKeyByKv.get(kv);
          if (!hkdfBaseKey) {
            hkdfBaseKey = await importGcmV2HkdfBaseKey(keyBytes);
            sourceHkdfKeyByKv.set(kv, hkdfBaseKey);
          }
        }
      } catch (e) {
        keyErr = e;
      }
      preparedSourceRows.push({
        encryptedB64u,
        kv,
        revId,
        rowMediaId,
        rowSeason,
        rowEpisode,
        keyBytes,
        hkdfBaseKey,
        keyErr,
      });
    }

    const decryptedSourceRows = await Promise.all(
      preparedSourceRows.map(async (item) => {
        if (!item.keyBytes) {
          return { item, manifest: null as DecryptedSourcesManifest | null, err: item.keyErr };
        }
        const aadIdCandidates: string[] = [item.rowMediaId];
        const canonicalRowId = canonicalizeMediaId(item.rowMediaId);
        const legacyRowId = getLegacySeriesAliasMediaId(canonicalRowId);
        if (canonicalRowId && !aadIdCandidates.includes(canonicalRowId)) aadIdCandidates.push(canonicalRowId);
        if (legacyRowId && !aadIdCandidates.includes(legacyRowId)) aadIdCandidates.push(legacyRowId);
        if (cleanMediaId && !aadIdCandidates.includes(cleanMediaId)) aadIdCandidates.push(cleanMediaId);

        let manifest: DecryptedSourcesManifest | null = null;
        let decryptErr: unknown = null;
        for (const aadMediaId of aadIdCandidates) {
          try {
            const aadV1 = buildSourcesAad(aadMediaId, item.rowSeason, item.rowEpisode, item.kv);
            const aadV2 = buildSourcesAadV2(aadMediaId, item.rowSeason, item.rowEpisode, item.kv, item.revId);
            manifest = await decryptGcmJsonAuto<DecryptedSourcesManifest>({
              masterKey: item.keyBytes,
              envelopeB64u: item.encryptedB64u,
              aadV2,
              aadV1,
              bucketSize: BUCKET_SIZE_CATALOG,
              maxInflateBytes: INFLATE_MAX_CATALOG_BYTES,
              hkdfBaseKey: item.hkdfBaseKey,
            });
            break;
          } catch (e) {
            decryptErr = e;
          }
        }
        if (!manifest) {
          return {
            item,
            manifest: null as DecryptedSourcesManifest | null,
            err: decryptErr || new Error('Entschlüsselung fehlgeschlagen.'),
          };
        }
        return { item, manifest, err: null as unknown };
      })
    );

    for (const outcome of decryptedSourceRows) {
      if (!outcome.manifest) {
        if (outcome.err) lastDecErr = outcome.err;
        continue;
      }
      const { item, manifest } = outcome;
      if (!firstManifest) {
        firstManifest = manifest;
        primaryMediaId = item.rowMediaId;
        primarySeason = item.rowSeason;
        primaryEpisode = item.rowEpisode;
        primaryRevId = item.revId;
        primaryKv = item.kv;
      }
      const packedMap = (
        manifest as unknown as { packed_episodes?: Record<string, StreamSourceManifestItem[]> }
      ).packed_episodes;
      const rowSources: StreamSourceManifestItem[] =
        packedMap && typeof packedMap === 'object' && normEpisode > 0
          ? Array.isArray(packedMap[String(normEpisode)])
            ? packedMap[String(normEpisode)]
            : []
          : Array.isArray(manifest.sources)
            ? manifest.sources
            : [];
      for (const src of rowSources) {
        if (!src) continue;
        const sid = String(src.source_id || '').trim();
        if (sid) {
          if (seenSourceIds.has(sid)) continue;
          seenSourceIds.add(sid);
        }
        mergedSources.push(src);
      }
    }

    if (!firstManifest) {
      const msg =
        lastDecErr instanceof Error
          ? lastDecErr.message
          : String(lastDecErr || 'Entschlüsselung fehlgeschlagen.');
      return {
        ok: false,
        media_id: primaryMediaId,
        season: primarySeason,
        episode: primaryEpisode,
        revision_id: primaryRevId,
        key_version: primaryKv,
        manifest: null,
        selection: { preferred: null, ordered: [], hasCryptedMirror: false, fallbackToUnencrypted: false },
        error: translateDeviceErrorToGerman(msg),
      };
    }

    const combinedManifest: DecryptedSourcesManifest = {
      ...firstManifest,
      sources: mergedSources,
    };
    const selection = selectPreferredStreamSource(mergedSources, prefs);
    const respEtag = String(res.headers.get('ETag') || '').trim();
    const respEpoch = String(res.headers.get('X-DB-Epoch-Id') || this.cachedDbEpochId || '').trim();
    if (this.lazySourcesCache.size >= LAZY_SOURCES_MAX_ENTRIES && !this.lazySourcesCache.has(cacheKey)) {
      const oldestKey = this.lazySourcesCache.keys().next().value;
      if (oldestKey !== undefined) this.lazySourcesCache.delete(oldestKey);
    }
    this.lazySourcesCache.set(cacheKey, {
      expiresAt: Date.now() + LAZY_SOURCES_TTL_MS,
      etag: respEtag,
      dbEpochId: respEpoch,
      media_id: primaryMediaId,
      season: primarySeason,
      episode: primaryEpisode,
      revision_id: primaryRevId,
      key_version: primaryKv,
      manifest: combinedManifest,
      storageChannelsEmpty,
    });
    // Persist bounded LRU asynchronously in IndexedDB so reloads & D1 outages keep playback alive (0 D1 reads!)
    try {
      const serializedLru = JSON.stringify(Array.from(this.lazySourcesCache.entries()).slice(-LAZY_SOURCES_MAX_ENTRIES));
      if (serializedLru.length <= 262_144) {
        void this.setMetaValue('tp_lazy_sources_lru_v1', serializedLru).catch(() => {});
      }
    } catch (_serErr) {}

    return {
      ok: true,
      media_id: primaryMediaId,
      season: primarySeason,
      episode: primaryEpisode,
      revision_id: primaryRevId,
      key_version: primaryKv,
      manifest: combinedManifest,
      selection,
      storageChannelsEmpty,
    };
    })();

    this.lazySourcesInFlight.set(cacheKey, fetchPromise);
    try {
      return await fetchPromise;
    } finally {
      if (this.lazySourcesInFlight.get(cacheKey) === fetchPromise) {
        this.lazySourcesInFlight.delete(cacheKey);
      }
    }
  }

  // --------------------------------------------------------------------------
  // 4. Event-Only Watch Progress & Watchlist (E2E + OCC + 409 LWW-Merge)
  // --------------------------------------------------------------------------

  private buildSyncAuthHeaders(
    extra: Record<string, string> = {},
    method?: string,
    pathname?: string,
    body?: string | Uint8Array
  ): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...extra,
    };
    if (
      typeof this.keyring.isExplicitLogoutActive === 'function' &&
      this.keyring.isExplicitLogoutActive()
    ) {
      return headers;
    }
    const token = this.keyring.getSessionToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
      headers['X-Teleport-Session'] = token;
    }
    const devId = this.keyring.getDeviceId();
    if (devId) {
      headers['X-Device-Id'] = devId;
    }
    if (method && pathname) {
      const devAuthHdrs = this.keyring.buildPureBrowserDeviceAuthHeaders(method, pathname, body);
      if (devAuthHdrs) {
        headers['X-Device-Id'] = devAuthHdrs['X-Device-Id'];
        headers['X-TP-Timestamp'] = devAuthHdrs['X-TP-Timestamp'];
        headers['X-TP-Signature'] = devAuthHdrs['X-TP-Signature'];
        if (devAuthHdrs['X-TP-Body-Sha256']) {
          headers['X-TP-Body-Sha256'] = devAuthHdrs['X-TP-Body-Sha256'];
        }
        if (devAuthHdrs['X-TP-User-Hash']) {
          headers['X-TP-User-Hash'] = devAuthHdrs['X-TP-User-Hash'];
        }
      }
    }
    if (!token && !headers['X-Telegram-Init-Data'] && typeof window !== 'undefined') {
      const tgWin = window as unknown as { Telegram?: { WebApp?: { initData?: string } } };
      const initData = tgWin.Telegram?.WebApp?.initData;
      if (initData) {
        headers['X-Telegram-Init-Data'] = initData;
      }
    }
    return headers;
  }

  /**
   * Saves playback position strictly LOCALLY in IndexedDB (throttled to every 5s unless forced).
   * Performs ZERO network requests during active playback!
   * Also pre-encrypts the E2E envelope in the background so `pagehide`/`visibilitychange`
   * can flush synchronously via `fetch(..., { keepalive: true })`.
   */
  private resolveWatchProgressRecordWithAlias(
    mediaId: string,
    season = 0,
    episode = 0,
    profileId = 'default'
  ): WatchProgressRecord | null {
    const canonicalId = canonicalizeMediaId(mediaId);
    const canonicalRec =
      this.progressMap.get(makeProgressKey(profileId, canonicalId, season, episode)) || null;
    const legacyAliasId = getLegacySeriesAliasMediaId(canonicalId);
    const legacyRec = legacyAliasId
      ? this.progressMap.get(makeProgressKey(profileId, legacyAliasId, season, episode)) || null
      : null;

    if (canonicalRec && legacyRec) {
      return Number(legacyRec.updated_at || 0) > Number(canonicalRec.updated_at || 0)
        ? legacyRec
        : canonicalRec;
    }
    return canonicalRec || legacyRec;
  }

  public async saveLocalWatchProgress(
    params: {
      media_id: string;
      season?: number;
      episode?: number;
      position_sec: number;
      duration_sec: number;
      completed?: boolean;
      title?: string;
      episode_title?: string;
      media_type?: MediaType;
      tmdb_id?: number;
      profile_id?: string;
    },
    forceImmediate = false
  ): Promise<WatchProgressRecord | null> {
    if (!this.hydrated) {
      await this.init();
    }
    const profileId = String(params.profile_id || 'default');
    const mediaId = canonicalizeMediaId(params.media_id);
    if (!mediaId) return null;

    const season = Number.isFinite(Number(params.season)) ? Math.max(0, Math.floor(Number(params.season))) : 0;
    const episode = Number.isFinite(Number(params.episode)) ? Math.max(0, Math.floor(Number(params.episode))) : 0;
    const progressKey = makeProgressKey(profileId, mediaId, season, episode);

    const nowMs = Date.now();
    const lastWrite = this.lastLocalProgressWriteMs.get(progressKey) || 0;
    if (!forceImmediate && nowMs - lastWrite < LOCAL_PROGRESS_SAVE_INTERVAL_MS) {
      return this.resolveWatchProgressRecordWithAlias(mediaId, season, episode, profileId);
    }
    this.lastLocalProgressWriteMs.set(progressKey, nowMs);

    const existingCanonical = this.progressMap.get(progressKey);
    const legacyAliasId = getLegacySeriesAliasMediaId(mediaId);
    const legacyKey = legacyAliasId ? makeProgressKey(profileId, legacyAliasId, season, episode) : '';
    const existingLegacy = legacyKey ? this.progressMap.get(legacyKey) : undefined;
    const existing = existingCanonical || existingLegacy;
    const updatedAt = Math.max(
      this.keyring.getServerNowMs(),
      Number(existingCanonical?.updated_at || 0) + 1,
      Number(existingLegacy?.updated_at || 0) + 1
    );
    const durationSec = Math.max(0, Number(params.duration_sec || 0));
    const positionSec = Math.max(0, Number(params.position_sec || 0));
    const computedCompleted =
      typeof params.completed === 'boolean'
        ? params.completed
        : durationSec > 30 && positionSec / durationSec >= 0.92;

    const statePayload: WatchProgressPayload = {
      position_sec: Math.round(positionSec * 10) / 10,
      duration_sec: Math.round(durationSec * 10) / 10,
      completed: computedCompleted,
      title: params.title ?? existing?.state.title,
      episode_title: params.episode_title ?? existing?.state.episode_title,
      media_type: params.media_type ?? existing?.state.media_type,
      tmdb_id: params.tmdb_id ?? existing?.state.tmdb_id,
      updated_at: updatedAt,
    };

    const record: WatchProgressRecord = {
      progress_key: progressKey,
      profile_id: profileId,
      media_id: mediaId,
      season,
      episode,
      revision_id: existingCanonical?.revision_id ?? 0,
      key_version: this.keyring.getHighestSeenKeyVersion() || existingCanonical?.key_version || 1,
      updated_at: updatedAt,
      state: statePayload,
      dirty: true,
      idempotency_key: generateIdempotencyKey(),
    };

    // Monotonic per-key sequence guard: publish synchronously BEFORE awaiting async encryption
    // so an older slower encryption can NEVER overwrite a newer write in RAM or IndexedDB.
    const writeSeq = (this.progressWriteSeq.get(progressKey) || 0) + 1;
    this.progressWriteSeq.set(progressKey, writeSeq);
    this.progressMap.set(progressKey, record);
    const shouldDeleteLegacy = Boolean(existingLegacy && legacyKey && existingLegacy.revision_id === 0);
    if (shouldDeleteLegacy) {
      this.progressMap.delete(legacyKey);
    }

    // Pre-encrypt envelope in background for instant keepalive flushes on pagehide/visibilitychange
    if (this.keyring.hasUserPrivateKey() && this.keyring.getMeta().user_hash) {
      try {
        const kv = this.keyring.getHighestSeenKeyVersion() || 1;
        const nextRev = this.getExpectedNextAadRevision(profileId, record.revision_id);
        const aadV2 = buildProgressAadV2(
          this.keyring.getMeta().user_hash,
          profileId,
          mediaId,
          season,
          episode,
          kv,
          nextRev
        );
        const enc = await encryptGcmJsonV2(
          this.keyring.getUserPrivateKey(),
          statePayload,
          aadV2,
          BUCKET_SIZE_USER_STATE
        );
        if (this.progressWriteSeq.get(progressKey) !== writeSeq) {
          if (shouldDeleteLegacy) {
            await this.storage.delete(CATALOG_IDB_STORES.WATCH_PROGRESS, legacyKey);
          }
          return this.progressMap.get(progressKey) || record;
        }
        record.pending_encrypted_b64u = enc;
        record.pending_key_version = kv;
        record.pending_revision_id = nextRev;
      } catch (_encErr) {
        // Will encrypt on demand during sync
      }
    }

    if (this.progressWriteSeq.get(progressKey) !== writeSeq) {
      if (shouldDeleteLegacy) {
        await this.storage.delete(CATALOG_IDB_STORES.WATCH_PROGRESS, legacyKey);
      }
      return this.progressMap.get(progressKey) || record;
    }

    this.progressMap.set(progressKey, record);
    await this.storage.put<WatchProgressRecord>(CATALOG_IDB_STORES.WATCH_PROGRESS, record);
    if (shouldDeleteLegacy) {
      await this.storage.delete(CATALOG_IDB_STORES.WATCH_PROGRESS, legacyKey);
    }
    if (this.progressWriteSeq.get(progressKey) === writeSeq) {
      this.emitProgressUpdatedEvent();
    }
    return this.progressMap.get(progressKey) || record;
  }

  public getWatchProgress(
    mediaId: string,
    season = 0,
    episode = 0,
    profileId = 'default'
  ): WatchProgressRecord | null {
    return this.resolveWatchProgressRecordWithAlias(mediaId, season, episode, profileId);
  }

  public getAllWatchProgress(): WatchProgressRecord[] {
    const dedupByCanonical = new Map<string, WatchProgressRecord>();
    for (const rec of this.progressMap.values()) {
      if (!rec) continue;
      const canonicalId = canonicalizeMediaId(rec.media_id);
      const dedupKey = makeProgressKey(rec.profile_id, canonicalId, rec.season, rec.episode);
      const prev = dedupByCanonical.get(dedupKey);
      if (!prev) {
        dedupByCanonical.set(dedupKey, rec);
        continue;
      }
      const rTs = Number(rec.updated_at || 0);
      const pTs = Number(prev.updated_at || 0);
      if (rTs > pTs || (rTs === pTs && rec.media_id === canonicalId && prev.media_id !== canonicalId)) {
        dedupByCanonical.set(dedupKey, rec);
      }
    }
    return Array.from(dedupByCanonical.values())
      .map((rec) => {
        const canonicalId = canonicalizeMediaId(rec.media_id);
        return rec.media_id === canonicalId ? rec : { ...rec, media_id: canonicalId };
      })
      .sort((a, b) => b.updated_at - a.updated_at);
  }

  /**
   * Event-Only Sync Triggers for Watch Progress:
   * Called strictly on Pause, Stop, Episode Switch, visibilitychange (hidden), and pagehide.
   */
  public async onPlaybackPause(
    params?: {
      media_id: string;
      season?: number;
      episode?: number;
      position_sec: number;
      duration_sec: number;
      title?: string;
      episode_title?: string;
      media_type?: MediaType;
      tmdb_id?: number;
    }
  ): Promise<void> {
    if (params) {
      await this.saveLocalWatchProgress(params, true);
    }
    await this.flushDirtyWatchProgress({ keepalive: false });
  }

  public async onPlaybackStop(
    params?: {
      media_id: string;
      season?: number;
      episode?: number;
      position_sec: number;
      duration_sec: number;
      completed?: boolean;
      title?: string;
      episode_title?: string;
      media_type?: MediaType;
      tmdb_id?: number;
    }
  ): Promise<void> {
    if (params) {
      await this.saveLocalWatchProgress(params, true);
    }
    await this.flushDirtyWatchProgress({ keepalive: false });
  }

  public async onPlayerCloseOrPause(
    params?: {
      media_id: string;
      season?: number;
      episode?: number;
      position_sec: number;
      duration_sec: number;
      completed?: boolean;
      title?: string;
      episode_title?: string;
      media_type?: MediaType;
      tmdb_id?: number;
    }
  ): Promise<void> {
    await this.onPlaybackStop(params);
  }

  public async onEpisodeSwitch(
    previousEpisode: {
      media_id: string;
      season: number;
      episode: number;
      position_sec: number;
      duration_sec: number;
      completed?: boolean;
      title?: string;
      episode_title?: string;
      media_type?: MediaType;
      tmdb_id?: number;
    },
    nextEpisode?: {
      media_id: string;
      season: number;
      episode: number;
      title?: string;
      episode_title?: string;
      media_type?: MediaType;
      tmdb_id?: number;
    }
  ): Promise<void> {
    await this.saveLocalWatchProgress(previousEpisode, true);
    if (nextEpisode) {
      await this.saveLocalWatchProgress(
        {
          media_id: nextEpisode.media_id,
          season: nextEpisode.season,
          episode: nextEpisode.episode,
          position_sec: 0,
          duration_sec: 0,
          title: nextEpisode.title,
          episode_title: nextEpisode.episode_title,
        },
        true
      );
    }
    await this.flushDirtyWatchProgress({ keepalive: false });
  }

  /**
   * Attaches local 5s progress saving + Event-Only sync on `pause` & `ended` to any HTMLVideoElement.
   */
  public attachVideoElementTracking(
    videoEl: HTMLMediaElement,
    meta: {
      media_id: string;
      season?: number;
      episode?: number;
      title?: string;
      episode_title?: string;
      media_type?: MediaType;
      tmdb_id?: number;
    }
  ): () => void {
    const buildPayload = (completed?: boolean) => ({
      ...meta,
      position_sec: Number(videoEl.currentTime || 0),
      duration_sec: Number.isFinite(videoEl.duration) ? Number(videoEl.duration) : 0,
      completed,
    });

    const onTimeUpdate = () => {
      if (videoEl.paused || videoEl.ended) return;
      void this.saveLocalWatchProgress(buildPayload(), false);
    };
    const onPause = () => {
      void this.onPlaybackPause(buildPayload());
    };
    const onEnded = () => {
      void this.onPlaybackStop(buildPayload(true));
    };

    videoEl.addEventListener('timeupdate', onTimeUpdate);
    videoEl.addEventListener('pause', onPause);
    videoEl.addEventListener('ended', onEnded);

    return () => {
      videoEl.removeEventListener('timeupdate', onTimeUpdate);
      videoEl.removeEventListener('pause', onPause);
      videoEl.removeEventListener('ended', onEnded);
    };
  }

  /**
   * Synchronous-friendly keepalive flush for `visibilitychange` (hidden) and `pagehide`.
   */
  public flushPendingOnPageHideOrHidden(): void {
    if (this.serverStateSyncOptOut) return;
    if (this.workerReachable === false || this.isLocalZeroWorkerEnvironment()) return;
    const activeUh = String(this.keyring.getMeta().user_hash || '').trim();
    if (!this.keyring.hasUserPrivateKey() || !activeUh) return;
    if (this.cachedUserStateUserHash && this.cachedUserStateUserHash !== activeUh) return;

    const resolveKeepaliveUrl = (relPath: string): { url: string; crossOrigin: boolean } | null => {
      if (typeof window === 'undefined' || window.location?.origin !== 'https://appassets.androidplatform.net') {
        return { url: relPath, crossOrigin: false };
      }
      const w = window as unknown as {
        __TMA_BOOTSTRAP__?: { workerOrigin?: string };
        __TMA_BOOT?: { workerOrigin?: string };
      };
      const rawOrigin = String(w.__TMA_BOOTSTRAP__?.workerOrigin || w.__TMA_BOOT?.workerOrigin || '').trim();
      if (!rawOrigin || rawOrigin.includes('__TP_WORKER_ORIGIN__') || rawOrigin.includes('tp-export.invalid')) {
        return null;
      }
      try {
        const parsed = new URL(rawOrigin);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hostname === 'appassets.androidplatform.net') {
          return null;
        }
        const pinnedOrigins = Array.isArray(this.keyring.getMeta().origins)
          ? this.keyring.getMeta().origins.filter(
              (o) => typeof o === 'string' && o.startsWith('https://') && o !== 'https://appassets.androidplatform.net'
            )
          : [];
        if (pinnedOrigins.length > 0 && !pinnedOrigins.includes(parsed.origin)) {
          return null;
        }
        return { url: `${parsed.origin}${relPath}`, crossOrigin: true };
      } catch {
        return null;
      }
    };

    const nextRevByProfile = new Map<string, number>();

    for (const rec of this.progressMap.values()) {
      if (!rec.dirty) continue;
      const profileId = rec.profile_id || 'default';
      const baseNextRev =
        nextRevByProfile.get(profileId) ??
        this.getExpectedNextAadRevision(profileId, rec.revision_id);
      const expectedNextRev = Math.max(baseNextRev, Number(rec.revision_id || 0) + 1);
      const target = resolveKeepaliveUrl('/api/user/progress');
      if (
        target &&
        rec.pending_encrypted_b64u &&
        rec.pending_key_version &&
        rec.pending_revision_id === expectedNextRev
      ) {
        nextRevByProfile.set(profileId, expectedNextRev + 1);
        const body = JSON.stringify({
          profile_id: rec.profile_id,
          media_id: rec.media_id,
          season: rec.season,
          episode: rec.episode,
          base_revision_id: rec.revision_id,
          expected_revision_id: rec.revision_id,
          aad_revision_id: rec.pending_revision_id,
          key_version: rec.pending_key_version,
          encrypted_state_b64u: rec.pending_encrypted_b64u,
          updated_at: rec.updated_at,
        });
        const progressHeaders = this.buildSyncAuthHeaders(
          { 'X-Idempotency-Key': rec.idempotency_key || generateIdempotencyKey() },
          'POST',
          '/api/user/progress',
          body
        );
        try {
          void fetch(target.url, {
            method: 'POST',
            headers: progressHeaders,
            body,
            keepalive: true,
            ...(target.crossOrigin ? { credentials: 'omit' as RequestCredentials } : {}),
          }).catch(() => {});
        } catch (_e) {}
      } else {
        nextRevByProfile.set(profileId, expectedNextRev + 1);
        void this.syncSingleWatchProgressRecord(rec, { keepalive: true, overrideAadRevisionId: expectedNextRev }).catch(() => {});
      }
    }

    for (const wl of this.watchlistMap.values()) {
      if (!wl.dirty) continue;
      const profileId = wl.profile_id || 'default';
      const baseNextRev =
        nextRevByProfile.get(profileId) ??
        this.getExpectedNextAadRevision(profileId, wl.revision_id);
      const expectedNextRev = Math.max(baseNextRev, Number(wl.revision_id || 0) + 1);
      const target = resolveKeepaliveUrl('/api/user/watchlist');
      if (
        target &&
        wl.pending_encrypted_b64u &&
        wl.pending_key_version &&
        wl.pending_revision_id === expectedNextRev
      ) {
        nextRevByProfile.set(profileId, expectedNextRev + 1);
        const body = JSON.stringify({
          profile_id: wl.profile_id,
          media_id: wl.media_id,
          base_revision_id: wl.revision_id,
          expected_revision_id: wl.revision_id,
          aad_revision_id: expectedNextRev,
          key_version: wl.pending_key_version,
          is_deleted: wl.is_deleted,
          encrypted_item_b64u: wl.pending_encrypted_b64u,
          updated_at: wl.updated_at,
        });
        const watchlistHeaders = this.buildSyncAuthHeaders(
          { 'X-Idempotency-Key': wl.idempotency_key || generateIdempotencyKey() },
          'POST',
          '/api/user/watchlist',
          body
        );
        try {
          void fetch(target.url, {
            method: 'POST',
            headers: watchlistHeaders,
            body,
            keepalive: true,
            ...(target.crossOrigin ? { credentials: 'omit' as RequestCredentials } : {}),
          }).catch(() => {});
        } catch (_e) {}
      } else {
        nextRevByProfile.set(profileId, expectedNextRev + 1);
        void this.syncSingleWatchlistRecord(wl, { keepalive: true, overrideAadRevisionId: expectedNextRev }).catch(() => {});
      }
    }
  }

  public async flushDirtyWatchProgress(opts: { keepalive?: boolean } = {}): Promise<void> {
    await this.init();
    this.scheduleTelegramSyncPostPush();
    if (this.serverStateSyncOptOut) return;
    if (this.workerReachable === false || this.isLocalZeroWorkerEnvironment()) return;
    if (!this.keyring.hasUserPrivateKey() || !this.keyring.getMeta().user_hash) return;

    const dirtyList = Array.from(this.progressMap.values()).filter((r) => r.dirty);
    for (const rec of dirtyList) {
      await this.syncSingleWatchProgressRecord(rec, opts).catch(() => {});
    }
  }

  private async syncSingleWatchProgressRecord(
    record: WatchProgressRecord,
    opts: { keepalive?: boolean; overrideAadRevisionId?: number } = {},
    conflictDepth = 0
  ): Promise<boolean> {
    if (conflictDepth === 0) {
      const existingInFlight = this.progressSyncInFlight.get(record.progress_key);
      if (existingInFlight) {
        await existingInFlight.catch(() => false);
        const latestAfterWait = this.progressMap.get(record.progress_key);
        if (!latestAfterWait || !latestAfterWait.dirty) {
          return true;
        }
        record = latestAfterWait;
      }
      const runPromise = this._executeSingleWatchProgressSync(record, opts, 0, opts.overrideAadRevisionId);
      this.progressSyncInFlight.set(record.progress_key, runPromise);
      try {
        return await runPromise;
      } finally {
        if (this.progressSyncInFlight.get(record.progress_key) === runPromise) {
          this.progressSyncInFlight.delete(record.progress_key);
        }
      }
    }
    return this._executeSingleWatchProgressSync(record, opts, conflictDepth, opts.overrideAadRevisionId);
  }

  private async _executeSingleWatchProgressSync(
    record: WatchProgressRecord,
    opts: { keepalive?: boolean } = {},
    conflictDepth = 0,
    overrideAadRevisionId?: number
  ): Promise<boolean> {
    if (this.serverStateSyncOptOut) return false;
    const userHash = this.keyring.getMeta().user_hash;
    if (!userHash || !this.keyring.hasUserPrivateKey()) return false;
    const ownerUhProg = String(await this.getMetaValue<string>('user_state_user_hash', '')).trim();
    const migratedFromProg = this.getEffectiveMigratedFromUserHash(userHash);
    if (ownerUhProg && ownerUhProg !== userHash) {
      if (migratedFromProg && ownerUhProg === migratedFromProg) {
        this.cachedUserStateUserHash = userHash;
        await this.setMetaValue('user_state_user_hash', userHash);
      } else {
        return false;
      }
    }

    const currentRecord = this.progressMap.get(record.progress_key) || record;
    const sentUpdatedAt = Number(currentRecord.updated_at || currentRecord.state.updated_at || 0);
    const sentRevisionId = Number(currentRecord.revision_id || 0);
    const sentStateSnapshot: WatchProgressPayload = { ...currentRecord.state };

    const userKey = this.keyring.getUserPrivateKey();
    const kv = Math.max(this.keyring.getHighestSeenKeyVersion() || 1, currentRecord.key_version || 1);
    const nextRevisionId =
      typeof overrideAadRevisionId === 'number' &&
      Number.isSafeInteger(overrideAadRevisionId) &&
      overrideAadRevisionId >= 1
        ? overrideAadRevisionId
        : this.getExpectedNextAadRevision(currentRecord.profile_id, sentRevisionId);
    const aadV2 = buildProgressAadV2(
      userHash,
      currentRecord.profile_id,
      currentRecord.media_id,
      currentRecord.season,
      currentRecord.episode,
      kv,
      nextRevisionId
    );
    const encrypted_state_b64u = await encryptGcmJsonV2(
      userKey,
      sentStateSnapshot,
      aadV2,
      BUCKET_SIZE_USER_STATE
    );
    const idempotencyKey = currentRecord.idempotency_key || generateIdempotencyKey();
    currentRecord.idempotency_key = idempotencyKey;

    const bodyJson = JSON.stringify({
      profile_id: currentRecord.profile_id,
      media_id: currentRecord.media_id,
      season: currentRecord.season,
      episode: currentRecord.episode,
      base_revision_id: sentRevisionId,
      expected_revision_id: sentRevisionId,
      aad_revision_id: nextRevisionId,
      key_version: kv,
      encrypted_state_b64u,
      updated_at: sentUpdatedAt,
    });

    const res = await executeWithExponentialBackoff(
      () =>
        this.keyring.fetchWithKeyringAuth('/api/user/progress', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Idempotency-Key': idempotencyKey,
          },
          body: bodyJson,
          keepalive: Boolean(opts.keepalive),
        }),
      { maxRetries: opts.keepalive ? 0 : 3 }
    );

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      revision_id?: number;
      server_revision_id?: number;
      next_revision_id?: number;
      server_row?: {
        revision_id: number;
        key_version: number;
        encrypted_state_b64u: string;
        updated_at: number;
      };
    } | null;

    if (res.ok && data && data.ok !== false) {
      const hasValidNewRev =
        data.revision_id !== undefined &&
        data.revision_id !== null &&
        typeof data.revision_id === 'number' &&
        Number.isSafeInteger(data.revision_id) &&
        data.revision_id >= 1;
      const newRevisionId: number = hasValidNewRev ? (data.revision_id as number) : nextRevisionId;
      if (Number.isSafeInteger(newRevisionId) && newRevisionId >= 1) {
        if (this.recordProfileHeadRevision(currentRecord.profile_id, newRevisionId)) {
          await this.persistProfileHeadRevisions(userHash);
        }
      }
      const latest = this.progressMap.get(currentRecord.progress_key);
      if (latest && Number(latest.updated_at || 0) > sentUpdatedAt) {
        // Während des Netzwerklaufs wurde lokal ein neuerer Fortschritt gespeichert -> niemals überschreiben!
        latest.revision_id =
          Number.isSafeInteger(newRevisionId) && newRevisionId >= 1
            ? Math.max(latest.revision_id || 0, newRevisionId)
            : latest.revision_id;
        latest.dirty = true;
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        this.progressMap.set(latest.progress_key, latest);
        await this.storage.put(CATALOG_IDB_STORES.WATCH_PROGRESS, latest);
        if (!opts.keepalive && conflictDepth < 5) {
          latest.idempotency_key = generateIdempotencyKey();
          return this._executeSingleWatchProgressSync(latest, opts, conflictDepth + 1);
        }
        return true;
      }
      const target = latest || currentRecord;
      target.revision_id =
        Number.isSafeInteger(newRevisionId) && newRevisionId >= 1
          ? Math.max(target.revision_id || 0, newRevisionId)
          : target.revision_id;
      target.key_version = kv;
      target.dirty = false;
      target.pending_encrypted_b64u = undefined;
      target.pending_key_version = undefined;
      target.pending_revision_id = undefined;
      this.progressMap.set(target.progress_key, target);
      await this.storage.put(CATALOG_IDB_STORES.WATCH_PROGRESS, target);
      return true;
    }

    // 409 AAD_REVISION_MISMATCH -> Authoritative head sync (incl. step-down after restore) + bounded retry
    if (res.status === 409 && data?.error === 'AAD_REVISION_MISMATCH' && conflictDepth < 5) {
      const latest = this.progressMap.get(currentRecord.progress_key) || currentRecord;
      const serverNextRev = Number(data.next_revision_id || 0);
      if (Number.isSafeInteger(serverNextRev) && serverNextRev >= 1) {
        if (this.recordProfileHeadRevision(latest.profile_id, serverNextRev - 1, { allowStepDown: true })) {
          await this.persistProfileHeadRevisions(userHash);
        }
        const serverItemRev =
          typeof data.server_revision_id === 'number' &&
          Number.isSafeInteger(data.server_revision_id) &&
          data.server_revision_id >= 0
            ? data.server_revision_id
            : undefined;
        let revisionSteppedDown = false;
        if (serverItemRev !== undefined && serverItemRev < latest.revision_id) {
          latest.revision_id = serverItemRev;
          revisionSteppedDown = true;
        }
        if (revisionSteppedDown) {
          latest.pending_encrypted_b64u = undefined;
          latest.pending_key_version = undefined;
          latest.pending_revision_id = undefined;
          this.progressMap.set(latest.progress_key, latest);
          await this.storage.put(CATALOG_IDB_STORES.WATCH_PROGRESS, latest);
        }
        // Anti-endless-retry guard: never resend identical (aad_revision_id, base_revision_id) pair
        if (serverNextRev === nextRevisionId && latest.revision_id === sentRevisionId) {
          return false;
        }
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        latest.idempotency_key = generateIdempotencyKey();
        return this._executeSingleWatchProgressSync(latest, opts, conflictDepth + 1, serverNextRev);
      }
    }

    // 409 KEY_VERSION_STALE -> Refresh envelopes and re-encrypt with updated key_version + AAD
    if (res.status === 409 && data?.error === 'KEY_VERSION_STALE' && conflictDepth < 5) {
      await this.keyring.refreshSelfEnvelopes({ force: true }).catch(() => false);
      const latest = this.progressMap.get(currentRecord.progress_key) || currentRecord;
      const minServerKv = Number(
        (data as { min_write_key_version?: number; current_key_version?: number })
          ?.min_write_key_version ??
          (data as { current_key_version?: number })?.current_key_version ??
          0
      );
      if (Number.isInteger(minServerKv) && minServerKv > latest.key_version) {
        latest.key_version = minServerKv;
      }
      latest.pending_encrypted_b64u = undefined;
      latest.pending_key_version = undefined;
      latest.pending_revision_id = undefined;
      latest.idempotency_key = generateIdempotencyKey();
      return this._executeSingleWatchProgressSync(latest, opts, conflictDepth + 1);
    }

    // OCC 409 VERSION_CONFLICT -> Automatic LWW-Merge over server_row
    if (res.status === 409 && data?.error === 'VERSION_CONFLICT' && conflictDepth < 5) {
      const latest = this.progressMap.get(currentRecord.progress_key) || currentRecord;
      const serverNextRev =
        typeof data.next_revision_id === 'number' &&
        Number.isSafeInteger(data.next_revision_id) &&
        data.next_revision_id >= 1
          ? data.next_revision_id
          : undefined;
      if (
        serverNextRev &&
        this.recordProfileHeadRevision(latest.profile_id, serverNextRev - 1, { allowStepDown: true })
      ) {
        await this.persistProfileHeadRevisions(userHash);
      }
      const serverRow = data.server_row;
      if (serverRow && Number(serverRow.revision_id || 0) > 0) {
        if (this.recordProfileHeadRevision(latest.profile_id, Number(serverRow.revision_id))) {
          await this.persistProfileHeadRevisions(userHash);
        }
      }
      if (serverRow && serverRow.encrypted_state_b64u) {
        try {
          const srvKv = Number(serverRow.key_version || 1);
          const srvRev = Number(serverRow.revision_id || 0);
          const { payload: serverState, usedMigratedAad } =
            await this.decryptWatchProgressEnvelopeWithMigrationFallback({
              userKey,
              envelopeB64u: serverRow.encrypted_state_b64u,
              userHash,
              profileId: latest.profile_id,
              rawMediaId: latest.media_id,
              season: latest.season,
              episode: latest.episode,
              keyVersion: srvKv,
              revisionId: srvRev,
            });
          const serverTs = Number(serverState.updated_at || serverRow.updated_at || 0);
          const latestAfterDecrypt = this.progressMap.get(currentRecord.progress_key) || latest;
          const localTs = Math.max(
            sentUpdatedAt,
            Number(latestAfterDecrypt.state.updated_at || latestAfterDecrypt.updated_at || 0)
          );

          if (serverTs >= localTs && !usedMigratedAad) {
            // Server wins LWW (auch gegenüber eventuellen lokalen Updates während des Requests)
            latestAfterDecrypt.state = serverState;
            latestAfterDecrypt.updated_at = serverTs;
            latestAfterDecrypt.revision_id = Number(serverRow.revision_id);
            latestAfterDecrypt.key_version = Number(serverRow.key_version || kv);
            latestAfterDecrypt.dirty = false;
            latestAfterDecrypt.pending_encrypted_b64u = undefined;
            latestAfterDecrypt.pending_key_version = undefined;
            latestAfterDecrypt.pending_revision_id = undefined;
            this.progressMap.set(latestAfterDecrypt.progress_key, latestAfterDecrypt);
            await this.storage.put(CATALOG_IDB_STORES.WATCH_PROGRESS, latestAfterDecrypt);
            return true;
          }

          // Local wins LWW -> rebase base_revision_id onto serverRow.revision_id and retry
          latestAfterDecrypt.revision_id = Number(serverRow.revision_id);
          latestAfterDecrypt.pending_encrypted_b64u = undefined;
          latestAfterDecrypt.pending_key_version = undefined;
          latestAfterDecrypt.pending_revision_id = undefined;
          latestAfterDecrypt.idempotency_key = generateIdempotencyKey();
          return this._executeSingleWatchProgressSync(
            latestAfterDecrypt,
            opts,
            conflictDepth + 1,
            serverNextRev
          );
        } catch (_mergeErr) {
          return false;
        }
      } else if (typeof data.server_revision_id === 'number') {
        if (
          data.server_revision_id === sentRevisionId &&
          (!serverNextRev || serverNextRev === nextRevisionId)
        ) {
          return false;
        }
        latest.revision_id = data.server_revision_id;
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        latest.idempotency_key = generateIdempotencyKey();
        return this._executeSingleWatchProgressSync(
          latest,
          opts,
          conflictDepth + 1,
          serverNextRev
        );
      }
    }

    return false;
  }

  // --------------------------------------------------------------------------
  // Watchlist (Local IndexedDB + E2E Sync + OCC LWW-Merge)
  // --------------------------------------------------------------------------

  private resolveWatchlistRecordWithAlias(
    mediaId: string,
    profileId = 'default'
  ): WatchlistRecord | null {
    const canonicalId = canonicalizeMediaId(mediaId);
    const canonicalRec = this.watchlistMap.get(makeWatchlistKey(profileId, canonicalId)) || null;
    const legacyAliasId = getLegacySeriesAliasMediaId(canonicalId);
    const legacyRec = legacyAliasId
      ? this.watchlistMap.get(makeWatchlistKey(profileId, legacyAliasId)) || null
      : null;

    if (canonicalRec && legacyRec) {
      return Number(legacyRec.updated_at || 0) > Number(canonicalRec.updated_at || 0)
        ? legacyRec
        : canonicalRec;
    }
    return canonicalRec || legacyRec;
  }

  private emitProgressUpdatedEvent(): void {
    if (typeof window === 'undefined') return;
    try {
      window.dispatchEvent(
        new CustomEvent('tp:v1-progress-updated', {
          detail: { progressCount: this.progressMap.size },
        })
      );
    } catch (_e) {}
  }

  private emitWatchlistUpdatedEvent(): void {
    if (typeof window === 'undefined') return;
    try {
      window.dispatchEvent(
        new CustomEvent('tp:v1-watchlist-updated', {
          detail: { watchlistCount: this.getActiveWatchlist().length },
        })
      );
    } catch (_e) {}
  }

  public async setWatchlistItem(
    params: {
      media_id: string;
      is_deleted: 0 | 1;
      item: Partial<WatchlistItemPayload>;
      profile_id?: string;
    },
    syncNow = true
  ): Promise<WatchlistRecord> {
    if (!this.hydrated) {
      await this.init();
    }
    const profileId = String(params.profile_id || 'default');
    const mediaId = canonicalizeMediaId(params.media_id);
    const key = makeWatchlistKey(profileId, mediaId);
    const existingCanonical = this.watchlistMap.get(key);
    const legacyAliasId = getLegacySeriesAliasMediaId(mediaId);
    const legacyKey = legacyAliasId ? makeWatchlistKey(profileId, legacyAliasId) : '';
    const existingLegacy = legacyKey ? this.watchlistMap.get(legacyKey) : undefined;
    const existing = existingCanonical || existingLegacy;
    const nowMs = Math.max(
      this.keyring.getServerNowMs(),
      Number(existingCanonical?.updated_at || 0) + 1,
      Number(existingLegacy?.updated_at || 0) + 1
    );

    const parsedTmdbId = Number(mediaId.replace(/^(?:m|s|tv)_/i, '') || 0);
    const mergedItem: WatchlistItemPayload = {
      title: String(params.item.title || existing?.item.title || ''),
      media_type:
        params.item.media_type ||
        existing?.item.media_type ||
        (mediaId.startsWith('tv_') || mediaId.startsWith('s_') ? 'tv' : 'movie'),
      tmdb_id: params.item.tmdb_id ?? existing?.item.tmdb_id ?? (parsedTmdbId > 0 ? parsedTmdbId : undefined),
      year: params.item.year ?? existing?.item.year,
      poster_path: params.item.poster_path ?? existing?.item.poster_path,
      vote_average: params.item.vote_average ?? existing?.item.vote_average,
      genres: params.item.genres ?? existing?.item.genres,
      added_at: existing?.item.added_at || nowMs,
      updated_at: nowMs,
    };

    const record: WatchlistRecord = {
      watchlist_key: key,
      profile_id: profileId,
      media_id: mediaId,
      revision_id: existingCanonical?.revision_id ?? 0,
      key_version: this.keyring.getHighestSeenKeyVersion() || existingCanonical?.key_version || 1,
      is_deleted: params.is_deleted,
      updated_at: nowMs,
      item: mergedItem,
      dirty: true,
      idempotency_key: generateIdempotencyKey(),
    };

    // Monotonic per-key sequence guard: publish synchronously BEFORE awaiting async encryption
    // so an older write can NEVER overwrite a newer state in RAM or IndexedDB.
    const writeSeq = (this.watchlistWriteSeq.get(key) || 0) + 1;
    this.watchlistWriteSeq.set(key, writeSeq);
    this.watchlistMap.set(key, record);
    const shouldDeleteLegacy = Boolean(existingLegacy && legacyKey && existingLegacy.revision_id === 0);
    if (shouldDeleteLegacy) {
      this.watchlistMap.delete(legacyKey);
    }

    if (this.keyring.hasUserPrivateKey() && this.keyring.getMeta().user_hash) {
      try {
        const kv = this.keyring.getHighestSeenKeyVersion() || 1;
        const nextRev = this.getExpectedNextAadRevision(profileId, record.revision_id);
        const aadV2 = buildWatchlistAadV2(
          this.keyring.getMeta().user_hash,
          profileId,
          mediaId,
          kv,
          nextRev
        );
        const enc = await encryptGcmJsonV2(
          this.keyring.getUserPrivateKey(),
          mergedItem,
          aadV2,
          BUCKET_SIZE_USER_STATE
        );
        if (this.watchlistWriteSeq.get(key) !== writeSeq) {
          if (shouldDeleteLegacy) {
            await this.storage.delete(CATALOG_IDB_STORES.WATCHLIST, legacyKey);
          }
          return this.watchlistMap.get(key) || record;
        }
        record.pending_encrypted_b64u = enc;
        record.pending_key_version = kv;
        record.pending_revision_id = nextRev;
      } catch (_encErr) {}
    }

    if (this.watchlistWriteSeq.get(key) !== writeSeq) {
      if (shouldDeleteLegacy) {
        await this.storage.delete(CATALOG_IDB_STORES.WATCHLIST, legacyKey);
      }
      return this.watchlistMap.get(key) || record;
    }

    this.watchlistMap.set(key, record);
    await this.storage.put<WatchlistRecord>(CATALOG_IDB_STORES.WATCHLIST, record);

    if (shouldDeleteLegacy) {
      await this.storage.delete(CATALOG_IDB_STORES.WATCHLIST, legacyKey);
    }

    if (this.watchlistWriteSeq.get(key) !== writeSeq) {
      return this.watchlistMap.get(key) || record;
    }

    this.emitWatchlistUpdatedEvent();
    this.scheduleTelegramSyncPostPush();

    if (
      !this.serverStateSyncOptOut &&
      syncNow &&
      this.workerReachable !== false &&
      !this.isLocalZeroWorkerEnvironment()
    ) {
      void this.syncSingleWatchlistRecord(record).catch(() => {});
    }
    return this.watchlistMap.get(key) || record;
  }

  public async toggleWatchlistItem(
    mediaId: string,
    itemMeta: Partial<WatchlistItemPayload> = {},
    profileId = 'default'
  ): Promise<{ saved: boolean; record: WatchlistRecord }> {
    const canonicalId = canonicalizeMediaId(mediaId);
    const chainKey = makeWatchlistKey(profileId, canonicalId);
    const prevChain = this.watchlistToggleChain.get(chainKey) || Promise.resolve();
    const nextTask = prevChain
      .catch(() => {})
      .then(async (): Promise<{ saved: boolean; record: WatchlistRecord }> => {
        if (!this.hydrated) {
          await this.init();
        }
        const currentlySaved = this.isInWatchlist(canonicalId, profileId);
        const nextDeleted: 0 | 1 = currentlySaved ? 1 : 0;
        const record = await this.setWatchlistItem(
          {
            media_id: canonicalId,
            is_deleted: nextDeleted,
            item: itemMeta,
            profile_id: profileId,
          },
          true
        );
        return { saved: nextDeleted === 0, record };
      });
    const tracked = nextTask.finally(() => {
      if (this.watchlistToggleChain.get(chainKey) === tracked) {
        this.watchlistToggleChain.delete(chainKey);
      }
    });
    this.watchlistToggleChain.set(chainKey, tracked);
    return nextTask;
  }

  public isInWatchlist(mediaId: string, profileId = 'default'): boolean {
    const rec = this.resolveWatchlistRecordWithAlias(mediaId, profileId);
    return Boolean(rec && rec.is_deleted === 0);
  }

  public getActiveWatchlist(profileId = 'default'): WatchlistRecord[] {
    const dedupByCanonical = new Map<string, WatchlistRecord>();
    for (const w of this.watchlistMap.values()) {
      if (!w || w.profile_id !== profileId) continue;
      const canonicalId = canonicalizeMediaId(w.media_id);
      const prev = dedupByCanonical.get(canonicalId);
      if (!prev) {
        dedupByCanonical.set(canonicalId, w);
        continue;
      }
      const wTs = Number(w.updated_at || 0);
      const prevTs = Number(prev.updated_at || 0);
      if (wTs > prevTs || (wTs === prevTs && w.media_id === canonicalId && prev.media_id !== canonicalId)) {
        dedupByCanonical.set(canonicalId, w);
      }
    }
    return Array.from(dedupByCanonical.values())
      .filter((w) => w.is_deleted === 0)
      .map((w) => {
        const canonicalId = canonicalizeMediaId(w.media_id);
        return w.media_id === canonicalId ? w : { ...w, media_id: canonicalId };
      })
      .sort((a, b) => b.updated_at - a.updated_at);
  }

  private async syncSingleWatchlistRecord(
    record: WatchlistRecord,
    opts: { keepalive?: boolean; overrideAadRevisionId?: number } = {},
    conflictDepth = 0
  ): Promise<boolean> {
    if (conflictDepth === 0) {
      const existingInFlight = this.watchlistSyncInFlight.get(record.watchlist_key);
      if (existingInFlight) {
        await existingInFlight.catch(() => false);
        const latestAfterWait = this.watchlistMap.get(record.watchlist_key);
        if (!latestAfterWait || !latestAfterWait.dirty) {
          return true;
        }
        record = latestAfterWait;
      }
      const runPromise = this._executeSingleWatchlistSync(record, opts, 0, opts.overrideAadRevisionId);
      this.watchlistSyncInFlight.set(record.watchlist_key, runPromise);
      try {
        return await runPromise;
      } finally {
        if (this.watchlistSyncInFlight.get(record.watchlist_key) === runPromise) {
          this.watchlistSyncInFlight.delete(record.watchlist_key);
        }
      }
    }
    return this._executeSingleWatchlistSync(record, opts, conflictDepth, opts.overrideAadRevisionId);
  }

  private async _executeSingleWatchlistSync(
    record: WatchlistRecord,
    opts: { keepalive?: boolean } = {},
    conflictDepth = 0,
    overrideAadRevisionId?: number
  ): Promise<boolean> {
    const userHash = this.keyring.getMeta().user_hash;
    if (!userHash || !this.keyring.hasUserPrivateKey()) return false;
    const ownerUhWl = String(await this.getMetaValue<string>('user_state_user_hash', '')).trim();
    const migratedFromWl = this.getEffectiveMigratedFromUserHash(userHash);
    if (ownerUhWl && ownerUhWl !== userHash) {
      if (migratedFromWl && ownerUhWl === migratedFromWl) {
        this.cachedUserStateUserHash = userHash;
        await this.setMetaValue('user_state_user_hash', userHash);
      } else {
        return false;
      }
    }

    const currentRecord = this.watchlistMap.get(record.watchlist_key) || record;
    const sentUpdatedAt = Number(currentRecord.updated_at || currentRecord.item.updated_at || 0);
    const sentRevisionId = Number(currentRecord.revision_id || 0);
    const sentIsDeleted = currentRecord.is_deleted;
    const sentItemSnapshot: WatchlistItemPayload = { ...currentRecord.item };

    const userKey = this.keyring.getUserPrivateKey();
    const kv = Math.max(this.keyring.getHighestSeenKeyVersion() || 1, currentRecord.key_version || 1);
    const nextRevisionId =
      typeof overrideAadRevisionId === 'number' &&
      Number.isSafeInteger(overrideAadRevisionId) &&
      overrideAadRevisionId >= 1
        ? overrideAadRevisionId
        : this.getExpectedNextAadRevision(currentRecord.profile_id, sentRevisionId);
    const aadV2 = buildWatchlistAadV2(
      userHash,
      currentRecord.profile_id,
      currentRecord.media_id,
      kv,
      nextRevisionId
    );
    const encrypted_item_b64u = await encryptGcmJsonV2(
      userKey,
      sentItemSnapshot,
      aadV2,
      BUCKET_SIZE_USER_STATE
    );
    const idempotencyKey = currentRecord.idempotency_key || generateIdempotencyKey();
    currentRecord.idempotency_key = idempotencyKey;

    const bodyJson = JSON.stringify({
      profile_id: currentRecord.profile_id,
      media_id: currentRecord.media_id,
      base_revision_id: sentRevisionId,
      expected_revision_id: sentRevisionId,
      aad_revision_id: nextRevisionId,
      key_version: kv,
      is_deleted: sentIsDeleted,
      encrypted_item_b64u,
      updated_at: sentUpdatedAt,
    });

    const res = await executeWithExponentialBackoff(
      () =>
        this.keyring.fetchWithKeyringAuth('/api/user/watchlist', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Idempotency-Key': idempotencyKey,
          },
          body: bodyJson,
          keepalive: Boolean(opts.keepalive),
        }),
      { maxRetries: opts.keepalive ? 0 : 3 }
    );

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      revision_id?: number;
      server_revision_id?: number;
      next_revision_id?: number;
      server_row?: {
        revision_id: number;
        key_version: number;
        is_deleted: number | boolean;
        encrypted_item_b64u: string;
        updated_at: number;
      };
    } | null;

    if (res.ok && data && data.ok !== false) {
      const hasValidNewRev =
        data.revision_id !== undefined &&
        data.revision_id !== null &&
        typeof data.revision_id === 'number' &&
        Number.isSafeInteger(data.revision_id) &&
        data.revision_id >= 1;
      const newRevisionId: number = hasValidNewRev ? (data.revision_id as number) : nextRevisionId;
      if (Number.isSafeInteger(newRevisionId) && newRevisionId >= 1) {
        if (this.recordProfileHeadRevision(currentRecord.profile_id, newRevisionId)) {
          await this.persistProfileHeadRevisions(userHash);
        }
      }
      const latest = this.watchlistMap.get(currentRecord.watchlist_key);
      if (latest && Number(latest.updated_at || 0) > sentUpdatedAt) {
        // Während des Netzwerklaufs wurde lokal ein neuerer Watchlist-Stand gespeichert -> niemals überschreiben!
        latest.revision_id =
          Number.isSafeInteger(newRevisionId) && newRevisionId >= 1
            ? Math.max(latest.revision_id || 0, newRevisionId)
            : latest.revision_id;
        latest.dirty = true;
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        this.watchlistMap.set(latest.watchlist_key, latest);
        await this.storage.put(CATALOG_IDB_STORES.WATCHLIST, latest);
        if (!opts.keepalive && conflictDepth < 5) {
          latest.idempotency_key = generateIdempotencyKey();
          return this._executeSingleWatchlistSync(latest, opts, conflictDepth + 1);
        }
        return true;
      }
      const target = latest || currentRecord;
      target.revision_id =
        Number.isSafeInteger(newRevisionId) && newRevisionId >= 1
          ? Math.max(target.revision_id || 0, newRevisionId)
          : target.revision_id;
      target.key_version = kv;
      target.dirty = false;
      target.pending_encrypted_b64u = undefined;
      target.pending_key_version = undefined;
      target.pending_revision_id = undefined;
      this.watchlistMap.set(target.watchlist_key, target);
      await this.storage.put(CATALOG_IDB_STORES.WATCHLIST, target);
      return true;
    }

    // 409 AAD_REVISION_MISMATCH -> Authoritative head sync (incl. step-down after restore) + bounded retry
    if (res.status === 409 && data?.error === 'AAD_REVISION_MISMATCH' && conflictDepth < 5) {
      const latest = this.watchlistMap.get(currentRecord.watchlist_key) || currentRecord;
      const serverNextRev = Number(data.next_revision_id || 0);
      if (Number.isSafeInteger(serverNextRev) && serverNextRev >= 1) {
        if (this.recordProfileHeadRevision(latest.profile_id, serverNextRev - 1, { allowStepDown: true })) {
          await this.persistProfileHeadRevisions(userHash);
        }
        const serverItemRev =
          typeof data.server_revision_id === 'number' &&
          Number.isSafeInteger(data.server_revision_id) &&
          data.server_revision_id >= 0
            ? data.server_revision_id
            : undefined;
        let revisionSteppedDown = false;
        if (serverItemRev !== undefined && serverItemRev < latest.revision_id) {
          latest.revision_id = serverItemRev;
          revisionSteppedDown = true;
        }
        if (revisionSteppedDown) {
          latest.pending_encrypted_b64u = undefined;
          latest.pending_key_version = undefined;
          latest.pending_revision_id = undefined;
          this.watchlistMap.set(latest.watchlist_key, latest);
          await this.storage.put(CATALOG_IDB_STORES.WATCHLIST, latest);
        }
        // Anti-endless-retry guard: never resend identical (aad_revision_id, base_revision_id) pair
        if (serverNextRev === nextRevisionId && latest.revision_id === sentRevisionId) {
          return false;
        }
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        latest.idempotency_key = generateIdempotencyKey();
        return this._executeSingleWatchlistSync(latest, opts, conflictDepth + 1, serverNextRev);
      }
    }

    // 409 KEY_VERSION_STALE -> Refresh envelopes and re-encrypt with updated key_version + AAD
    if (res.status === 409 && data?.error === 'KEY_VERSION_STALE' && conflictDepth < 5) {
      await this.keyring.refreshSelfEnvelopes({ force: true }).catch(() => false);
      const latest = this.watchlistMap.get(currentRecord.watchlist_key) || currentRecord;
      const minServerKv = Number(
        (data as { min_write_key_version?: number; current_key_version?: number })
          ?.min_write_key_version ??
          (data as { current_key_version?: number })?.current_key_version ??
          0
      );
      if (Number.isInteger(minServerKv) && minServerKv > latest.key_version) {
        latest.key_version = minServerKv;
      }
      latest.pending_encrypted_b64u = undefined;
      latest.pending_key_version = undefined;
      latest.pending_revision_id = undefined;
      latest.idempotency_key = generateIdempotencyKey();
      return this._executeSingleWatchlistSync(latest, opts, conflictDepth + 1);
    }

    // OCC 409 VERSION_CONFLICT -> Automatic LWW-Merge over server_row
    if (res.status === 409 && data?.error === 'VERSION_CONFLICT' && conflictDepth < 5) {
      const latest = this.watchlistMap.get(currentRecord.watchlist_key) || currentRecord;
      const serverNextRev =
        typeof data.next_revision_id === 'number' &&
        Number.isSafeInteger(data.next_revision_id) &&
        data.next_revision_id >= 1
          ? data.next_revision_id
          : undefined;
      if (
        serverNextRev &&
        this.recordProfileHeadRevision(latest.profile_id, serverNextRev - 1, { allowStepDown: true })
      ) {
        await this.persistProfileHeadRevisions(userHash);
      }
      const serverRow = data.server_row;
      if (serverRow && Number(serverRow.revision_id || 0) > 0) {
        if (this.recordProfileHeadRevision(latest.profile_id, Number(serverRow.revision_id))) {
          await this.persistProfileHeadRevisions(userHash);
        }
      }
      if (serverRow && serverRow.encrypted_item_b64u) {
        try {
          const srvKv = Number(serverRow.key_version || 1);
          const srvRev = Number(serverRow.revision_id || 0);
          const { payload: serverItem, usedMigratedAad } =
            await this.decryptWatchlistEnvelopeWithMigrationFallback({
              userKey,
              envelopeB64u: serverRow.encrypted_item_b64u,
              userHash,
              profileId: latest.profile_id,
              rawMediaId: latest.media_id,
              keyVersion: srvKv,
              revisionId: srvRev,
            });
          const serverTs = Number(serverItem.updated_at || serverRow.updated_at || 0);
          const latestAfterDecrypt = this.watchlistMap.get(currentRecord.watchlist_key) || latest;
          const localTs = Math.max(
            sentUpdatedAt,
            Number(latestAfterDecrypt.item.updated_at || latestAfterDecrypt.updated_at || 0)
          );

          if (serverTs >= localTs && !usedMigratedAad) {
            latestAfterDecrypt.item = serverItem;
            latestAfterDecrypt.is_deleted = Number(serverRow.is_deleted) === 1 || serverRow.is_deleted === true ? 1 : 0;
            latestAfterDecrypt.updated_at = serverTs;
            latestAfterDecrypt.revision_id = Number(serverRow.revision_id);
            latestAfterDecrypt.key_version = Number(serverRow.key_version || kv);
            latestAfterDecrypt.dirty = false;
            latestAfterDecrypt.pending_encrypted_b64u = undefined;
            latestAfterDecrypt.pending_key_version = undefined;
            latestAfterDecrypt.pending_revision_id = undefined;
            this.watchlistMap.set(latestAfterDecrypt.watchlist_key, latestAfterDecrypt);
            await this.storage.put(CATALOG_IDB_STORES.WATCHLIST, latestAfterDecrypt);
            this.emitWatchlistUpdatedEvent();
            return true;
          }

          latestAfterDecrypt.revision_id = Number(serverRow.revision_id);
          latestAfterDecrypt.pending_encrypted_b64u = undefined;
          latestAfterDecrypt.pending_key_version = undefined;
          latestAfterDecrypt.pending_revision_id = undefined;
          latestAfterDecrypt.idempotency_key = generateIdempotencyKey();
          return this._executeSingleWatchlistSync(
            latestAfterDecrypt,
            opts,
            conflictDepth + 1,
            serverNextRev
          );
        } catch (_mergeErr) {
          return false;
        }
      } else if (
        serverRow &&
        (Number(serverRow.is_deleted) === 1 || serverRow.is_deleted === true) &&
        !serverRow.encrypted_item_b64u &&
        Number(serverRow.updated_at || 0) >= Number(latest.item.updated_at || latest.updated_at || 0)
      ) {
        latest.is_deleted = 1;
        latest.updated_at = Number(serverRow.updated_at || latest.updated_at || Date.now());
        latest.revision_id = Number(serverRow.revision_id || data.server_revision_id || latest.revision_id);
        latest.dirty = false;
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        this.watchlistMap.set(latest.watchlist_key, latest);
        await this.storage.put(CATALOG_IDB_STORES.WATCHLIST, latest);
        this.emitWatchlistUpdatedEvent();
        return true;
      } else if (typeof data.server_revision_id === 'number') {
        if (
          data.server_revision_id === sentRevisionId &&
          (!serverNextRev || serverNextRev === nextRevisionId)
        ) {
          return false;
        }
        latest.revision_id = data.server_revision_id;
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        latest.idempotency_key = generateIdempotencyKey();
        return this._executeSingleWatchlistSync(
          latest,
          opts,
          conflictDepth + 1,
          serverNextRev
        );
      }
    }

    return false;
  }

  // --------------------------------------------------------------------------
  // Startup One-Time Delta-Pull: GET /api/user/state
  // --------------------------------------------------------------------------

  public async pullUserStateOnce(force = false): Promise<{
    ok: boolean;
    progressMerged: number;
    watchlistMerged: number;
  }> {
    if (this.userStatePullInFlight) {
      return this.userStatePullInFlight;
    }
    const task = this._runPullUserStateOnce(force);
    this.userStatePullInFlight = task;
    try {
      return await task;
    } finally {
      if (this.userStatePullInFlight === task) {
        this.userStatePullInFlight = null;
      }
    }
  }

  private async _runPullUserStateOnce(force = false): Promise<{
    ok: boolean;
    progressMerged: number;
    watchlistMerged: number;
  }> {
    await this.init();
    if (this.serverStateSyncOptOut) {
      return { ok: true, progressMerged: 0, watchlistMerged: 0 };
    }
    if (this.userStateSyncedOnce && !force) {
      return { ok: true, progressMerged: 0, watchlistMerged: 0 };
    }
    const userHash = this.keyring.getMeta().user_hash;
    if (!userHash || !this.keyring.hasUserPrivateKey()) {
      return { ok: false, progressMerged: 0, watchlistMerged: 0 };
    }

    const savedStateUserHash = String(await this.getMetaValue<string>('user_state_user_hash', '')).trim();
    this.cachedUserStateUserHash = savedStateUserHash || userHash;
    let cursorRev = Number(await this.getMetaValue<number>('user_state_cursor_rev', 0));
    let savedEtag = String(await this.getMetaValue<string>('user_state_etag', ''));

    // Account switch guard: never bleed watch_progress/watchlist or cursors across different user_hash accounts.
    // Exception: atomic br_... -> Telegram migration preserves the user's own local state and re-binds AAD to tgUserHash.
    const migratedFromUh = this.getEffectiveMigratedFromUserHash(userHash);
    let needsPostPullAadFlush = false;
    if (savedStateUserHash && savedStateUserHash !== userHash) {
      if (migratedFromUh && savedStateUserHash === migratedFromUh) {
        this.cachedUserStateUserHash = userHash;
        cursorRev = 0;
        savedEtag = '';
        await this.setMetaValuesAtomic([
          ['user_state_cursor_rev', 0],
          ['user_state_etag', ''],
          ['user_state_user_hash', userHash],
        ]);
        const markedCount = await this.markAllLocalUserStateDirtyForAadRebind();
        if (markedCount > 0) {
          needsPostPullAadFlush = true;
        }
      } else {
        this.progressMap.clear();
        this.watchlistMap.clear();
        this.lastLocalProgressWriteMs.clear();
        this.profileHeadRevisionMap.clear();
        this.authoritativeProfileHeadSet.clear();
        await this.storage.clearUserStateOnly();
        cursorRev = 0;
        savedEtag = '';
        await this.setMetaValuesAtomic([
          ['user_state_cursor_rev', 0],
          ['user_state_etag', ''],
          ['user_state_user_hash', userHash],
          ['user_state_head_revisions', ''],
        ]);
        this.emitProgressUpdatedEvent();
        this.emitWatchlistUpdatedEvent();
      }
    } else if (!savedStateUserHash) {
      await this.setMetaValue('user_state_user_hash', userHash);
    }

    // Fresh pairing / empty local state guard: if forced while local progress & watchlist are empty,
    // bypass any stale cursor/ETag so the complete Android/server state is guaranteed to be downloaded.
    if (force && this.progressMap.size === 0 && this.watchlistMap.size === 0) {
      cursorRev = 0;
      savedEtag = '';
    }

    const userKey = this.keyring.getUserPrivateKey();
    const MAX_USER_STATE_PAGES = 200;
    let maxRev = cursorRev;
    let latestServerRev = cursorRev;
    let serverHeadSteppedDown = false;
    let decryptFailureCount = 0;
    let minFailedRev = Number.POSITIVE_INFINITY;
    let progressMerged = 0;
    let watchlistMerged = 0;
    let lastEtag = '';
    let completedAllPages = false;
    let lastProgressHasMore = false;
    let lastWatchlistHasMore = false;
    let page = 0;

    let progCursor: {
      cursor_rev: number;
      cursor_media_id: string;
      cursor_season: number;
      cursor_episode: number;
    } | null = null;
    let wlCursor: {
      cursor_rev: number;
      cursor_media_id: string;
    } | null = null;

    while (page < MAX_USER_STATE_PAGES) {
      const qs = new URLSearchParams({
        since_revision: String(cursorRev),
      });
      if (page === 0) {
        qs.set('cursor_rev', String(cursorRev));
      } else {
        if (progCursor) {
          qs.set('progress_cursor_rev', String(progCursor.cursor_rev));
          qs.set('progress_cursor_media_id', progCursor.cursor_media_id);
          qs.set('progress_cursor_season', String(progCursor.cursor_season));
          qs.set('progress_cursor_episode', String(progCursor.cursor_episode));
        }
        if (wlCursor) {
          qs.set('watchlist_cursor_rev', String(wlCursor.cursor_rev));
          qs.set('watchlist_cursor_media_id', wlCursor.cursor_media_id);
        }
      }

      const res = await executeWithExponentialBackoff(() =>
        this.keyring.fetchWithKeyringAuth(`/api/user/state?${qs.toString()}`, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            ...(page === 0 && savedEtag ? { 'If-None-Match': savedEtag } : {}),
          },
        })
      );

      if (page === 0 && res.status === 304) {
        this.userStateSyncedOnce = true;
        return { ok: true, progressMerged: 0, watchlistMerged: 0 };
      }
      if (!res.ok) {
        if (progressMerged > 0) this.emitProgressUpdatedEvent();
        if (watchlistMerged > 0) this.emitWatchlistUpdatedEvent();
        return { ok: false, progressMerged, watchlistMerged };
      }

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        profile_id?: string;
        head_revision_id?: number;
        latest_revision_id?: number;
        cursor_rev?: number;
        has_more?: boolean;
        progress_has_more?: boolean;
        watchlist_has_more?: boolean;
        next_cursor?: {
          progress?: {
            cursor_rev: number;
            cursor_media_id: string;
            cursor_season?: number;
            cursor_episode?: number;
          } | null;
          watchlist?: {
            cursor_rev: number;
            cursor_media_id: string;
          } | null;
        } | null;
        watch_progress?: Array<{
          profile_id?: string;
          media_id: string;
          season?: number;
          episode?: number;
          revision_id: number;
          key_version: number;
          encrypted_state_b64u: string;
          updated_at: number;
        }>;
        progress?: Array<{
          profile_id?: string;
          media_id: string;
          season?: number;
          episode?: number;
          revision_id: number;
          key_version: number;
          encrypted_state_b64u: string;
          updated_at: number;
        }>;
        watchlist?: Array<{
          profile_id?: string;
          media_id: string;
          revision_id: number;
          key_version: number;
          is_deleted: number | boolean;
          encrypted_item_b64u: string;
          updated_at: number;
        }>;
      } | null;

      if (!data) {
        if (progressMerged > 0) this.emitProgressUpdatedEvent();
        if (watchlistMerged > 0) this.emitWatchlistUpdatedEvent();
        return { ok: false, progressMerged, watchlistMerged };
      }

      const pageEtag = res.headers.get('ETag');
      if (pageEtag) {
        lastEtag = pageEtag;
      }

      const progressRows = Array.isArray(data.watch_progress)
        ? data.watch_progress
        : Array.isArray(data.progress)
          ? data.progress
          : [];

      const USER_STATE_DECRYPT_CHUNK_SIZE = 16;
      const progressBatchUpserts = new Map<string, WatchProgressRecord>();
      const progressBatchDeletes = new Set<string>();
      const watchlistBatchUpserts = new Map<string, WatchlistRecord>();
      const watchlistBatchDeletes = new Set<string>();
      const watchlistRows = Array.isArray(data.watchlist) ? data.watchlist : [];
      const userHkdfBaseKey =
        progressRows.length > 0 || watchlistRows.length > 0
          ? await importGcmV2HkdfBaseKey(userKey)
          : undefined;

      for (let i = 0; i < progressRows.length; i += USER_STATE_DECRYPT_CHUNK_SIZE) {
        const chunk = progressRows.slice(i, i + USER_STATE_DECRYPT_CHUNK_SIZE);
        const decryptedChunk = await Promise.all(
          chunk.map(async (row) => {
            if (!row || !row.media_id || !row.encrypted_state_b64u) {
              return { skip: true as const };
            }
            const profileId = String(row.profile_id || 'default');
            const rawMediaId = String(row.media_id);
            const canonicalMediaId = canonicalizeMediaId(rawMediaId) || rawMediaId;
            const season = Number(row.season || 0);
            const episode = Number(row.episode || 0);
            const kv = Number(row.key_version || 1);
            const revId = Number(row.revision_id || 0);
            try {
              // AAD strictly uses raw row.media_id (preserves legacy s_* decryptability) and supports br_ -> Telegram migration fallback
              const { payload: decrypted, usedMigratedAad: progMigratedAad } =
                await this.decryptWatchProgressEnvelopeWithMigrationFallback({
                  userKey,
                  envelopeB64u: row.encrypted_state_b64u,
                  userHash,
                  profileId,
                  rawMediaId,
                  season,
                  episode,
                  keyVersion: kv,
                  revisionId: revId,
                  hkdfBaseKey: userHkdfBaseKey,
                });
              return {
                skip: false as const,
                ok: true as const,
                profileId,
                canonicalMediaId,
                season,
                episode,
                kv,
                revId,
                rowUpdatedAt: Number(row.updated_at || 0),
                decrypted,
                progMigratedAad,
              };
            } catch (_decErr) {
              return { skip: false as const, ok: false as const, revId };
            }
          })
        );

        for (const item of decryptedChunk) {
          if (item.skip) continue;
          if (!item.ok) {
            decryptFailureCount++;
            if (item.revId > 0 && item.revId < minFailedRev) minFailedRev = item.revId;
            continue;
          }
          const { profileId, canonicalMediaId, season, episode, kv, revId, decrypted, progMigratedAad } = item;
          if (revId > maxRev) maxRev = revId;
          this.recordProfileHeadRevision(profileId, revId);
          // Canonicalize Map & IDB key to tv_* (eliminating s_* / tv_* Split-Brain)
          const key = makeProgressKey(profileId, canonicalMediaId, season, episode);
          const legacyAliasId = getLegacySeriesAliasMediaId(canonicalMediaId);
          const legacyKey = legacyAliasId ? makeProgressKey(profileId, legacyAliasId, season, episode) : '';
          const localCanonical = this.progressMap.get(key);
          const localLegacy = legacyKey && legacyKey !== key ? this.progressMap.get(legacyKey) : undefined;
          const local =
            localCanonical && localLegacy
              ? Number(localLegacy.updated_at || 0) > Number(localCanonical.updated_at || 0)
                ? localLegacy
                : localCanonical
              : localCanonical || localLegacy;
          const srvTs = Number(decrypted.updated_at || item.rowUpdatedAt || 0);

          const shouldApplyServerProgress =
            !local ||
            (local.dirty
              ? srvTs >= local.updated_at
              : srvTs > local.updated_at || revId > local.revision_id);

          if (shouldApplyServerProgress) {
            const merged: WatchProgressRecord = {
              progress_key: key,
              profile_id: profileId,
              media_id: canonicalMediaId,
              season,
              episode,
              revision_id: revId,
              key_version: kv,
              updated_at: srvTs,
              state: decrypted,
              dirty: progMigratedAad,
              idempotency_key: progMigratedAad ? generateIdempotencyKey() : '',
            };
            if (progMigratedAad) {
              needsPostPullAadFlush = true;
            }
            this.progressMap.set(key, merged);
            progressBatchDeletes.delete(key);
            progressBatchUpserts.set(key, merged);
            if (legacyKey && legacyKey !== key && this.progressMap.has(legacyKey)) {
              this.progressMap.delete(legacyKey);
              progressBatchUpserts.delete(legacyKey);
              progressBatchDeletes.add(legacyKey);
            }
            progressMerged++;
          } else if (local && local.dirty) {
            // Local dirty record is newer: rebase its revision_id for next flush
            local.revision_id = Math.max(local.revision_id, revId);
            progressBatchDeletes.delete(local.progress_key);
            progressBatchUpserts.set(local.progress_key, local);
          }
        }
      }

      for (let i = 0; i < watchlistRows.length; i += USER_STATE_DECRYPT_CHUNK_SIZE) {
        const chunk = watchlistRows.slice(i, i + USER_STATE_DECRYPT_CHUNK_SIZE);
        const decryptedChunk = await Promise.all(
          chunk.map(async (row) => {
            if (!row || !row.media_id) return { skip: true as const };
            const isDel: 0 | 1 = Number(row.is_deleted) === 1 || row.is_deleted === true ? 1 : 0;
            if (!row.encrypted_item_b64u && isDel !== 1) return { skip: true as const };
            const profileId = String(row.profile_id || 'default');
            const rawMediaId = String(row.media_id);
            const canonicalMediaId = canonicalizeMediaId(rawMediaId) || rawMediaId;
            const kv = Number(row.key_version || 1);
            const revId = Number(row.revision_id || 0);
            const key = makeWatchlistKey(profileId, canonicalMediaId);
            const legacyAliasId = getLegacySeriesAliasMediaId(canonicalMediaId);
            const legacyKey = legacyAliasId ? makeWatchlistKey(profileId, legacyAliasId) : '';
            const preLocal =
              this.watchlistMap.get(key) ||
              (legacyKey && legacyKey !== key ? this.watchlistMap.get(legacyKey) : undefined);

            try {
              let decrypted: WatchlistItemPayload;
              let wlMigratedAad = false;
              if (row.encrypted_item_b64u) {
                // AAD strictly uses raw row.media_id (preserves legacy s_* decryptability) and supports br_ -> Telegram migration fallback
                const decWl = await this.decryptWatchlistEnvelopeWithMigrationFallback({
                  userKey,
                  envelopeB64u: row.encrypted_item_b64u,
                  userHash,
                  profileId,
                  rawMediaId,
                  keyVersion: kv,
                  revisionId: revId,
                  hkdfBaseKey: userHkdfBaseKey,
                });
                decrypted = decWl.payload;
                wlMigratedAad = decWl.usedMigratedAad;
              } else {
                const fallbackTs = Number(row.updated_at || Date.now());
                const parsedTmdbId = Number(canonicalMediaId.replace(/^(?:m|s|tv)_/i, '') || 0);
                decrypted = preLocal?.item
                  ? { ...preLocal.item, updated_at: fallbackTs }
                  : {
                      title: '',
                      media_type:
                        canonicalMediaId.startsWith('tv_') || canonicalMediaId.startsWith('s_')
                          ? 'tv'
                          : 'movie',
                      tmdb_id: parsedTmdbId > 0 ? parsedTmdbId : undefined,
                      added_at: fallbackTs,
                      updated_at: fallbackTs,
                    };
              }
              return {
                skip: false as const,
                ok: true as const,
                profileId,
                canonicalMediaId,
                key,
                legacyKey,
                kv,
                revId,
                isDel,
                rowUpdatedAt: Number(row.updated_at || 0),
                decrypted,
                wlMigratedAad,
              };
            } catch (_decErr) {
              return { skip: false as const, ok: false as const, revId };
            }
          })
        );

        for (const item of decryptedChunk) {
          if (item.skip) continue;
          if (!item.ok) {
            decryptFailureCount++;
            if (item.revId > 0 && item.revId < minFailedRev) minFailedRev = item.revId;
            continue;
          }
          const { profileId, canonicalMediaId, key, legacyKey, kv, revId, isDel, decrypted, wlMigratedAad } = item;
          if (revId > maxRev) maxRev = revId;
          this.recordProfileHeadRevision(profileId, revId);
          // Re-read after await decrypt to avoid clobbering concurrent local writes
          const localCanonical = this.watchlistMap.get(key);
          const localLegacy = legacyKey && legacyKey !== key ? this.watchlistMap.get(legacyKey) : undefined;
          const local =
            localCanonical && localLegacy
              ? Number(localLegacy.updated_at || 0) > Number(localCanonical.updated_at || 0)
                ? localLegacy
                : localCanonical
              : localCanonical || localLegacy;
          const srvTs = Number(decrypted.updated_at || item.rowUpdatedAt || 0);

          const shouldApplyServerWatchlist =
            !local ||
            (local.dirty
              ? srvTs >= local.updated_at
              : srvTs > local.updated_at || revId > local.revision_id);

          if (shouldApplyServerWatchlist) {
            const merged: WatchlistRecord = {
              watchlist_key: key,
              profile_id: profileId,
              media_id: canonicalMediaId,
              revision_id: revId,
              key_version: kv,
              is_deleted: isDel,
              updated_at: srvTs,
              item: decrypted,
              dirty: wlMigratedAad,
              idempotency_key: wlMigratedAad ? generateIdempotencyKey() : '',
            };
            if (wlMigratedAad) {
              needsPostPullAadFlush = true;
            }
            this.watchlistMap.set(key, merged);
            watchlistBatchDeletes.delete(key);
            watchlistBatchUpserts.set(key, merged);
            if (legacyKey && legacyKey !== key && this.watchlistMap.has(legacyKey)) {
              this.watchlistMap.delete(legacyKey);
              watchlistBatchUpserts.delete(legacyKey);
              watchlistBatchDeletes.add(legacyKey);
            }
            watchlistMerged++;
          } else if (local && local.dirty) {
            local.revision_id = Math.max(local.revision_id, revId);
            watchlistBatchDeletes.delete(local.watchlist_key);
            watchlistBatchUpserts.set(local.watchlist_key, local);
          }
        }
      }

      // Flush all merged progress & watchlist writes/deletes for this page in 1 single atomic IDB transaction
      if (
        progressBatchUpserts.size > 0 ||
        progressBatchDeletes.size > 0 ||
        watchlistBatchUpserts.size > 0 ||
        watchlistBatchDeletes.size > 0
      ) {
        await this.storage.applyUserStateBatch(
          Array.from(progressBatchUpserts.values()),
          Array.from(progressBatchDeletes),
          Array.from(watchlistBatchUpserts.values()),
          Array.from(watchlistBatchDeletes)
        );
      }

      const pageProfileId = String(data.profile_id || 'default').trim() || 'default';
      const hasAuthoritativeHead =
        typeof data.head_revision_id === 'number' &&
        Number.isSafeInteger(data.head_revision_id) &&
        data.head_revision_id >= 0;
      if (hasAuthoritativeHead) {
        const pageHeadRev = data.head_revision_id as number;
        const prevHead = this.profileHeadRevisionMap.get(pageProfileId) ?? 0;
        this.recordProfileHeadRevision(pageProfileId, pageHeadRev, { allowStepDown: true });
        if (pageHeadRev < prevHead || pageHeadRev < cursorRev) {
          serverHeadSteppedDown = true;
          cursorRev = Math.min(cursorRev, pageHeadRev);
          latestServerRev = pageHeadRev;
          maxRev = Math.min(maxRev, pageHeadRev);
        } else if (pageHeadRev > latestServerRev) {
          latestServerRev = pageHeadRev;
        }
      }
      const pageLatestRev = Number(data.latest_revision_id ?? data.cursor_rev ?? 0);
      if (Number.isFinite(pageLatestRev) && pageLatestRev > latestServerRev) {
        latestServerRev = hasAuthoritativeHead
          ? Math.min(pageLatestRev, data.head_revision_id as number)
          : pageLatestRev;
      }
      if (Number.isSafeInteger(pageLatestRev) && pageLatestRev > 0) {
        const cappedLatest = hasAuthoritativeHead
          ? Math.min(pageLatestRev, data.head_revision_id as number)
          : pageLatestRev;
        if (cappedLatest > 0) {
          this.recordProfileHeadRevision(pageProfileId, cappedLatest);
        }
      }
      if (maxRev > latestServerRev) {
        latestServerRev = maxRev;
      }

      lastProgressHasMore = Boolean(data.progress_has_more);
      lastWatchlistHasMore = Boolean(data.watchlist_has_more);

      if (!lastProgressHasMore && !lastWatchlistHasMore) {
        completedAllPages = true;
        break;
      }

      const prevCursorSig = JSON.stringify({ p: progCursor, w: wlCursor });
      const nextProg = data.next_cursor?.progress;
      if (nextProg && typeof nextProg.cursor_rev === 'number' && typeof nextProg.cursor_media_id === 'string') {
        progCursor = {
          cursor_rev: nextProg.cursor_rev,
          cursor_media_id: nextProg.cursor_media_id,
          cursor_season: Number(nextProg.cursor_season || 0),
          cursor_episode: Number(nextProg.cursor_episode || 0),
        };
      }
      const nextWl = data.next_cursor?.watchlist;
      if (nextWl && typeof nextWl.cursor_rev === 'number' && typeof nextWl.cursor_media_id === 'string') {
        wlCursor = {
          cursor_rev: nextWl.cursor_rev,
          cursor_media_id: nextWl.cursor_media_id,
        };
      }
      const nextCursorSig = JSON.stringify({ p: progCursor, w: wlCursor });
      if (nextCursorSig === prevCursorSig) {
        // Stalled cursor guard: never infinite-loop or falsely advance head cursor
        completedAllPages = false;
        break;
      }

      page++;
    }

    // Re-verify active & stored user_state_user_hash before persisting head revisions / cursors to IDB
    const activeUhNow = String(this.keyring.getMeta().user_hash || '').trim();
    const persistedUhNow = String(await this.getMetaValue<string>('user_state_user_hash', '')).trim();
    const canPersistForUser =
      Boolean(userHash) &&
      activeUhNow === userHash &&
      (!persistedUhNow || persistedUhNow === userHash);

    if (canPersistForUser) {
      const headRevsSerialized = this.serializeProfileHeadRevisions();
      if (completedAllPages && !lastProgressHasMore && !lastWatchlistHasMore && decryptFailureCount === 0) {
        const nextCursorToPersist = serverHeadSteppedDown
          ? latestServerRev
          : Math.max(cursorRev, latestServerRev);
        const entries: Array<[string, string | number | boolean | null]> = [
          ['user_state_user_hash', userHash],
          ['user_state_cursor_rev', nextCursorToPersist],
          ['user_state_head_revisions', headRevsSerialized],
        ];
        if (lastEtag) {
          entries.push(['user_state_etag', lastEtag]);
        }
        await this.setMetaValuesAtomic(entries);
        this.userStateSyncedOnce = true;
      } else if (decryptFailureCount > 0) {
        const safeCursorRev = Number.isFinite(minFailedRev)
          ? Math.max(cursorRev, Math.min(maxRev, Math.max(0, minFailedRev - 1)))
          : cursorRev;
        await this.setMetaValuesAtomic([
          ['user_state_user_hash', userHash],
          ['user_state_cursor_rev', safeCursorRev],
          ['user_state_etag', ''],
          ['user_state_head_revisions', headRevsSerialized],
        ]);
      } else {
        // Incomplete pagination (has_more still true or stalled cursor): keep cursorRev & clear ETag!
        await this.setMetaValuesAtomic([
          ['user_state_user_hash', userHash],
          ['user_state_etag', ''],
          ['user_state_head_revisions', headRevsSerialized],
        ]);
      }
    }

    if (progressMerged > 0) {
      this.emitProgressUpdatedEvent();
    }
    if (watchlistMerged > 0) {
      this.emitWatchlistUpdatedEvent();
    }
    if (needsPostPullAadFlush) {
      void this.flushDirtyUserState().catch(() => null);
    }
    return { ok: completedAllPages && decryptFailureCount === 0, progressMerged, watchlistMerged };
  }

  // --------------------------------------------------------------------------
  // 5. Fire-TV D-Pad Focus Tracking, :focus-visible & window.__restoreLastFocus()
  // --------------------------------------------------------------------------

  public rememberFocusedElement(el: Element | null): void {
    if (!el || !(el instanceof HTMLElement)) return;
    if (el === document.body || el === document.documentElement) return;
    this.lastFocusedElement = el;
    const hint: FocusHintSnapshot = {
      id: el.id || '',
      cardKey: el.getAttribute('data-card-key') || '',
      streamRowKey: el.getAttribute('data-stream-row-key') || '',
      detailKey: el.getAttribute('data-detail-key') || '',
      ts: Date.now(),
    };
    this.lastFocusHint = hint;
    try {
      sessionStorage.setItem(LAST_FOCUS_STORAGE_KEY, JSON.stringify(hint));
    } catch (_e) {}
  }

  public restoreLastFocus(): boolean {
    if (typeof document === 'undefined') return false;

    const isVisibleFocusable = (el: HTMLElement | null): el is HTMLElement => {
      if (!el || !document.body?.contains(el)) return false;
      if ((el as HTMLButtonElement).disabled) return false;
      if (el.closest('[aria-hidden="true"], [inert]')) return false;
      const rects = typeof el.getClientRects === 'function' ? el.getClientRects() : null;
      if (!rects || rects.length === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    let target: HTMLElement | null = isVisibleFocusable(this.lastFocusedElement)
      ? this.lastFocusedElement
      : null;

    if (!target) {
      let hint = this.lastFocusHint;
      if (!hint) {
        try {
          const raw = sessionStorage.getItem(LAST_FOCUS_STORAGE_KEY);
          if (raw) hint = JSON.parse(raw) as FocusHintSnapshot;
        } catch (_e) {}
      }
      if (hint) {
        if (hint.id) {
          const byId = document.getElementById(hint.id);
          if (isVisibleFocusable(byId)) target = byId;
        }
        if (!target && hint.cardKey) {
          const cardEl = document.querySelector<HTMLElement>(
            `.card[data-card-key="${CSS.escape ? CSS.escape(hint.cardKey) : hint.cardKey}"]`
          );
          if (isVisibleFocusable(cardEl)) target = cardEl;
        }
        if (!target && hint.streamRowKey) {
          const rowBtn = document.querySelector<HTMLElement>(
            `[data-stream-row-key="${CSS.escape ? CSS.escape(hint.streamRowKey) : hint.streamRowKey}"] button`
          );
          if (isVisibleFocusable(rowBtn)) target = rowBtn;
        }
      }
    }

    if (!target) {
      const fallbackCandidates = [
        document.querySelector<HTMLElement>('#modalRoot #detailPrimaryPlayBtn'),
        document.querySelector<HTMLElement>('#resultsGridContainer .card[tabindex="0"]'),
        document.querySelector<HTMLElement>('#resultsGridContainer .card'),
        document.querySelector<HTMLElement>('button:not([disabled]), [tabindex="0"]'),
      ];
      for (const cand of fallbackCandidates) {
        if (isVisibleFocusable(cand)) {
          target = cand;
          break;
        }
      }
    }

    if (!target) return false;

    const w = window as unknown as {
      jumpSpatialFocus?: (el: Element, scroll?: boolean) => void;
      shouldUseAutoSpatialFocusClient?: () => boolean;
    };
    const allowAutoSpatial =
      typeof w.shouldUseAutoSpatialFocusClient === 'function'
        ? Boolean(w.shouldUseAutoSpatialFocusClient())
        : true;
    if (allowAutoSpatial && typeof w.jumpSpatialFocus === 'function') {
      try {
        w.jumpSpatialFocus(target, true);
      } catch (_e) {}
    }
    try {
      if (!target.hasAttribute('tabindex') && target.tagName !== 'BUTTON' && target.tagName !== 'A' && target.tagName !== 'INPUT') {
        target.setAttribute('tabindex', '0');
      }
      target.focus({ preventScroll: false });
    } catch (_e) {}

    this.lastFocusedElement = target;
    return true;
  }

  private injectTvFocusVisibleStyles(): void {
    if (typeof document === 'undefined') return;
    if (document.getElementById('tp-v1-dpad-focus-style')) return;
    const style = document.createElement('style');
    style.id = 'tp-v1-dpad-focus-style';
    style.textContent = [
      '.card:focus-visible, button:focus-visible, [tabindex="0"]:focus-visible, .btn:focus-visible, .detail-btn-play-white:focus-visible, .detail-btn-glass:focus-visible {',
      '  outline: 3px solid #38bdf8 !important;',
      '  outline-offset: 2px !important;',
      '  box-shadow: 0 0 0 5px rgba(56, 189, 248, 0.35) !important;',
      '}',
      '#tpV1ResilienceBanner {',
      '  position: fixed; left: 12px; right: 12px; bottom: 14px; z-index: 9999;',
      '  max-width: 560px; margin: 0 auto; padding: 11px 14px; border-radius: 12px;',
      '  background: rgba(15, 23, 42, 0.94); color: #e2e8f0; border: 1px solid rgba(56, 189, 248, 0.42);',
      '  box-shadow: 0 12px 32px rgba(0,0,0,0.45); display: flex; align-items: flex-start; gap: 10px;',
      '  font-size: 12.5px; line-height: 1.45; backdrop-filter: blur(10px);',
      '}',
      '#tpV1ResilienceBanner button.tp-banner-close {',
      '  margin-left: auto; flex-shrink: 0; background: rgba(148,163,184,0.18); color: #f8fafc;',
      '  border: 1px solid rgba(148,163,184,0.35); border-radius: 8px; padding: 4px 9px; cursor: pointer; font-size: 12px;',
      '}',
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  private mountResilienceUiBanners(features: FeatureDetectionReport): void {
    if (typeof document === 'undefined' || !document.body) return;
    if (document.getElementById('tpV1ResilienceBanner')) return;

    let message = '';
    let dismissKey = '';

    if (features.missingCritical.length > 0) {
      message = `Eingeschränkter Browser-Modus: ${features.missingCritical.join(', ')} nicht verfügbar. Einige Offline- oder E2E-Funktionen können eingeschränkt sein.`;
    } else if (features.shouldShowIos7DayHint) {
      message =
        'Tippe unten auf Teilen → „Zum Home-Bildschirm“, damit dein Zugang dauerhaft gespeichert bleibt.';
      dismissKey = IOS_BANNER_DISMISSED_KEY;
    }

    if (!message) return;

    const banner = document.createElement('aside');
    banner.id = 'tpV1ResilienceBanner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');

    const textSpan = document.createElement('span');
    textSpan.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tp-banner-close';
    closeBtn.setAttribute('aria-label', 'Hinweis schließen');
    closeBtn.textContent = 'OK';
    closeBtn.addEventListener('click', () => {
      if (dismissKey) {
        try {
          localStorage.setItem(dismissKey, '1');
        } catch (_e) {}
      }
      banner.remove();
    });

    banner.appendChild(textSpan);
    banner.appendChild(closeBtn);
    document.body.appendChild(banner);
  }

  private bindLifecycleAndResilienceHooks(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (this.lifecycleBound) return;
    this.lifecycleBound = true;

    this.injectTvFocusVisibleStyles();

    // Event-Only Flush on visibilitychange (hidden) & pagehide with fetch(..., { keepalive: true })
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.flushPendingOnPageHideOrHidden();
      }
    });
    window.addEventListener('pagehide', () => {
      this.flushPendingOnPageHideOrHidden();
    });

    // Enforce referrerpolicy="no-referrer" on all TMDb posters
    enforceNoReferrerOnTmdbImages(document);
    if (typeof MutationObserver !== 'undefined' && document.body) {
      this.tmdbImageObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (let i = 0; i < m.addedNodes.length; i++) {
            const node = m.addedNodes[i];
            if (node instanceof Element) {
              if (node.tagName === 'IMG') {
                enforceNoReferrerOnTmdbImages(node.parentNode || document);
              } else if (node.querySelector && node.querySelector('img')) {
                enforceNoReferrerOnTmdbImages(node);
              }
            }
          }
        }
      });
      this.tmdbImageObserver.observe(document.body, { childList: true, subtree: true });
    }

    // Track last focused element & ensure tabindex="0" tiles respond to Enter on Fire TV / Android TV D-Pad
    if (!this.focusTrackingBound) {
      this.focusTrackingBound = true;
      document.addEventListener(
        'focusin',
        (ev) => {
          if (ev.target instanceof Element) {
            this.rememberFocusedElement(ev.target);
          }
        },
        true
      );
      document.addEventListener('keydown', (ev) => {
        if (ev.defaultPrevented || ev.repeat || ev.isComposing || ev.keyCode === 229) return;
        const isDpadEnter = ev.key === 'Enter' || ev.keyCode === 23;
        if (!isDpadEnter) return;
        const active = document.activeElement;
        if (!active || !(active instanceof HTMLElement)) return;
        if (active.isContentEditable) return;
        const tag = active.tagName.toUpperCase();
        if (
          tag === 'BUTTON' ||
          tag === 'A' ||
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          tag === 'SUMMARY'
        ) {
          return;
        }
        // Only activate non-native focusable tiles (tabindex="0") if not already handled by 08k spatial nav
        if (active.getAttribute('tabindex') === '0' && !active.classList.contains('card')) {
          ev.preventDefault();
          active.click();
        }
      });
    }

    // Expose global window.__restoreLastFocus() for native Android / Fire TV player return
    const w = window as unknown as { __restoreLastFocus?: () => boolean };
    w.__restoreLastFocus = () => this.restoreLastFocus();
  }

  // ==========================================================================
  // Privacy Opt-Out, Server State Purge, Bidirectional TMDB & Encrypted Telegram Sync Post
  // ==========================================================================

  public getLastCatalogSource(): CatalogSourceKind {
    return this.lastCatalogSource;
  }

  public getServerStateSyncOptOut(): boolean {
    return this.serverStateSyncOptOut;
  }

  public async setServerStateSyncOptOut(optOut: boolean): Promise<boolean> {
    await this.init();
    this.serverStateSyncOptOut = Boolean(optOut);
    await this.setMetaValue('tp_server_state_opt_out', this.serverStateSyncOptOut);
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent('tp:privacy-sync-changed', {
            detail: { serverStateSyncOptOut: this.serverStateSyncOptOut },
          })
        );
      } catch (_e) {}
    }
    return this.serverStateSyncOptOut;
  }

  public async purgeServerUserState(enableOptOutAfter = true): Promise<{
    ok: boolean;
    deleted_counts?: Record<string, number>;
    error?: string;
  }> {
    await this.init();
    const res = await this.keyring.fetchWithKeyringAuth('/api/v1/user/state/purge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ confirm: 'DELETE_MY_SERVER_DATA' }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      deleted_counts?: Record<string, number>;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: String(data?.error || `HTTP_${res.status}`) };
    }
    // Reset remote sync cursors locally while keeping local watch history + watchlist intact
    await this.setMetaValuesAtomic([
      ['user_state_cursor_rev', 0],
      ['user_state_etag', ''],
      ['user_state_head_revisions', ''],
    ]);
    this.profileHeadRevisionMap.clear();
    this.authoritativeProfileHeadSet.clear();
    if (enableOptOutAfter) {
      await this.setServerStateSyncOptOut(true);
    }
    return { ok: true, deleted_counts: data.deleted_counts };
  }

  private async deriveLocalConfigKey(purpose: string): Promise<Uint8Array> {
    if (!this.keyring.hasUserPrivateKey()) {
      throw new Error('USER_STATE_KEY_MISSING');
    }
    // Leaf-0x01 TV-compatible: derived from shared User-State Key, NEVER user_psk!
    const userKey = this.keyring.getUserPrivateKey();
    const salt = new TextEncoder().encode('teleport:v1:user-state-subkey');
    const info = new TextEncoder().encode(purpose);
    return hkdfSha256Bytes(userKey, salt, info, 32);
  }

  private async saveEncryptedUserMeta<T>(metaKey: string, purpose: string, payload: T): Promise<void> {
    const subKey = await this.deriveLocalConfigKey(purpose);
    try {
      const uh = String(this.keyring.getMeta().user_hash || 'local');
      const enc = await encryptGcmJsonV2(subKey, payload, `v2|${purpose}|${uh}`, 1024);
      await this.setMetaValue(metaKey, enc);
    } finally {
      subKey.fill(0);
    }
  }

  private async loadEncryptedUserMeta<T>(metaKey: string, purpose: string): Promise<T | null> {
    const raw = String(await this.getMetaValue<string>(metaKey, '')).trim();
    if (!raw || !this.keyring.hasUserPrivateKey()) return null;
    const subKey = await this.deriveLocalConfigKey(purpose);
    try {
      const uh = String(this.keyring.getMeta().user_hash || 'local');
      return await decryptGcmJsonAuto<T>({
        masterKey: subKey,
        envelopeB64u: raw,
        aadV2: `v2|${purpose}|${uh}`,
        aadV1: '',
        bucketSize: 1024,
        maxInflateBytes: 128 * 1024,
      });
    } catch {
      return null;
    } finally {
      subKey.fill(0);
    }
  }

  // --- Bidirectional TMDB Sync (Watchlist + Watched/Rated; works with Server Opt-Out!) ---

  public async getTmdbSyncConfig(): Promise<TmdbSyncConfig | null> {
    await this.init();
    return this.loadEncryptedUserMeta<TmdbSyncConfig>('tp_tmdb_cfg_enc_v1', 'tmdb-sync-cfg');
  }

  public async startTmdbAuth(): Promise<{
    ok: boolean;
    request_token?: string;
    approve_url?: string;
    error?: string;
  }> {
    await this.init();
    const res = await this.keyring.fetchWithKeyringAuth('/api/v1/user/tmdb-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ action: 'create_token' }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      request_token?: string;
      approve_url?: string;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: String(data?.error || `HTTP_${res.status}`) };
    }
    return { ok: true, request_token: data.request_token, approve_url: data.approve_url };
  }

  public async completeTmdbAuth(requestToken: string): Promise<{
    ok: boolean;
    username?: string;
    account_id?: number;
    error?: string;
  }> {
    await this.init();
    const res = await this.keyring.fetchWithKeyringAuth('/api/v1/user/tmdb-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ action: 'create_session', request_token: String(requestToken || '').trim() }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      session_id?: string;
      account_id?: number;
      username?: string;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok || !data.session_id || !data.account_id) {
      return { ok: false, error: String(data?.error || `HTTP_${res.status}`) };
    }
    const cfg: TmdbSyncConfig = {
      session_id: data.session_id,
      account_id: Number(data.account_id),
      username: String(data.username || ''),
      last_sync_at: 0,
    };
    await this.saveEncryptedUserMeta('tp_tmdb_cfg_enc_v1', 'tmdb-sync-cfg', cfg);
    return { ok: true, username: cfg.username, account_id: cfg.account_id };
  }

  public async disconnectTmdbSync(): Promise<void> {
    await this.init();
    await this.setMetaValue('tp_tmdb_cfg_enc_v1', '');
  }

  public async syncWithTmdbBidirectional(profileId = 'default'): Promise<{
    ok: boolean;
    pulledWatchlist: number;
    pulledWatched: number;
    pushedWatchlist: number;
    pushedWatched: number;
    error?: string;
  }> {
    await this.init();
    const cfg = await this.getTmdbSyncConfig();
    if (!cfg || !cfg.session_id || !cfg.account_id) {
      return {
        ok: false,
        pulledWatchlist: 0,
        pulledWatched: 0,
        pushedWatchlist: 0,
        pushedWatched: 0,
        error: 'TMDB_NOT_CONNECTED',
      };
    }

    const remoteWatchlist = new Map<string, { tmdb_id: number; media_type: 'movie' | 'tv' }>();
    const remoteWatched = new Map<string, { tmdb_id: number; media_type: 'movie' | 'tv'; rating?: number }>();

    for (let page = 1; page <= 5; page++) {
      const res = await this.keyring.fetchWithKeyringAuth('/api/v1/user/tmdb-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          action: 'get_lists',
          session_id: cfg.session_id,
          account_id: cfg.account_id,
          page,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        watchlist?: Array<{ tmdb_id: number; media_type: 'movie' | 'tv'; media_id: string }>;
        watched?: Array<{ tmdb_id: number; media_type: 'movie' | 'tv'; media_id: string; rating?: number }>;
        total_pages?: number;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        return {
          ok: false,
          pulledWatchlist: 0,
          pulledWatched: 0,
          pushedWatchlist: 0,
          pushedWatched: 0,
          error: String(data?.error || `HTTP_${res.status}`),
        };
      }
      for (const it of data.watchlist || []) {
        remoteWatchlist.set(canonicalizeMediaId(it.media_id), {
          tmdb_id: it.tmdb_id,
          media_type: it.media_type,
        });
      }
      for (const it of data.watched || []) {
        remoteWatched.set(canonicalizeMediaId(it.media_id), {
          tmdb_id: it.tmdb_id,
          media_type: it.media_type,
          rating: it.rating,
        });
      }
      if (page >= Number(data.total_pages || 1)) break;
    }

    // 1. Pull TMDB -> Local IndexedDB (works 100% locally even with Server Opt-Out!)
    let pulledWatchlist = 0;
    for (const [mediaId, ref] of remoteWatchlist.entries()) {
      if (!this.isInWatchlist(mediaId, profileId)) {
        const cat = this.catalogMap.get(mediaId);
        await this.setWatchlistItem(
          {
            media_id: mediaId,
            is_deleted: 0,
            profile_id: profileId,
            item: {
              tmdb_id: ref.tmdb_id,
              media_type: ref.media_type,
              title: cat?.meta?.title || '',
              poster_path: cat?.meta?.poster_path || '',
            },
          },
          !this.serverStateSyncOptOut
        );
        pulledWatchlist++;
      }
    }

    let pulledWatched = 0;
    for (const [mediaId, ref] of remoteWatched.entries()) {
      const existingProg = this.getWatchProgress(mediaId, 0, 0, profileId);
      const existingPct =
        existingProg && Number(existingProg.state?.duration_sec || 0) > 0
          ? (Number(existingProg.state?.position_sec || 0) / Number(existingProg.state?.duration_sec || 1)) * 100
          : 0;
      if (!existingProg || (!existingProg.state?.completed && existingPct < 90)) {
        const cat = this.catalogMap.get(mediaId);
        await this.saveLocalWatchProgress(
          {
            media_id: mediaId,
            tmdb_id: ref.tmdb_id,
            media_type: ref.media_type,
            season: 0,
            episode: 0,
            position_sec: 100,
            duration_sec: 100,
            completed: true,
            title: cat?.meta?.title || '',
            profile_id: profileId,
          },
          true
        );
        pulledWatched++;
      }
    }

    // 2. Push Local -> TMDB (capped per run to stay well within TMDB rate limits)
    let pushedWatchlist = 0;
    const localWl = this.getActiveWatchlist(profileId);
    for (const wl of localWl) {
      if (pushedWatchlist >= 25) break;
      const cid = canonicalizeMediaId(wl.media_id);
      if (remoteWatchlist.has(cid)) continue;
      const m = cid.match(/^(m|tv)_(\d+)$/);
      if (!m) continue;
      const mediaType = m[1] === 'tv' ? 'tv' : 'movie';
      const tmdbId = Number(m[2]);
      const pushRes = await this.keyring.fetchWithKeyringAuth('/api/v1/user/tmdb-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          action: 'set_watchlist',
          session_id: cfg.session_id,
          account_id: cfg.account_id,
          media_type: mediaType,
          tmdb_id: tmdbId,
          watchlist: true,
        }),
      });
      if (pushRes.ok) pushedWatchlist++;
    }

    let pushedWatched = 0;
    const localHistory = this.getAllWatchProgress().filter(
      (p) => (p.profile_id || 'default') === profileId
    );
    for (const prog of localHistory) {
      if (pushedWatched >= 25) break;
      const progPct =
        Number(prog.state?.duration_sec || 0) > 0
          ? (Number(prog.state?.position_sec || 0) / Number(prog.state?.duration_sec || 1)) * 100
          : 0;
      if (!prog.state?.completed && progPct < 90) continue;
      const cid = canonicalizeMediaId(prog.media_id);
      if (remoteWatched.has(cid)) continue;
      const m = cid.match(/^(m|tv)_(\d+)$/);
      if (!m) continue;
      const mediaType = m[1] === 'tv' ? 'tv' : 'movie';
      const tmdbId = Number(m[2]);
      const pushRes = await this.keyring.fetchWithKeyringAuth('/api/v1/user/tmdb-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          action: 'set_watched_rating',
          session_id: cfg.session_id,
          account_id: cfg.account_id,
          media_type: mediaType,
          tmdb_id: tmdbId,
          watched: true,
          rating: 8.0,
        }),
      });
      if (pushRes.ok) pushedWatched++;
    }

    cfg.last_sync_at = Date.now();
    await this.saveEncryptedUserMeta('tp_tmdb_cfg_enc_v1', 'tmdb-sync-cfg', cfg);
    return { ok: true, pulledWatchlist, pulledWatched, pushedWatchlist, pushedWatched };
  }

  // --- Encrypted Editable Telegram Sync Post (1:1 Bot-Chat or Private Channel/Group) ---

  public async getTelegramSyncPostConfig(): Promise<TelegramSyncPostConfig | null> {
    await this.init();
    return this.loadEncryptedUserMeta<TelegramSyncPostConfig>(
      'tp_tg_sync_post_cfg_enc_v1',
      'tg-sync-post-cfg'
    );
  }

  public async saveTelegramSyncPostConfig(cfg: TelegramSyncPostConfig): Promise<TelegramSyncPostConfig> {
    await this.init();
    const clean: TelegramSyncPostConfig = {
      enabled: Boolean(cfg.enabled),
      mode: cfg.mode === 'custom_chat' ? 'custom_chat' : 'bot_chat',
      target_chat_id: String(cfg.target_chat_id || '').trim(),
      message_id: Number(cfg.message_id || 0) || 0,
      rev: Number(cfg.rev || 0) || 0,
      last_sync_at: Number(cfg.last_sync_at || 0) || 0,
      format: cfg.format === 'document' ? 'document' : 'text',
      ...(typeof cfg.last_state_digest === 'string' && cfg.last_state_digest
        ? { last_state_digest: cfg.last_state_digest }
        : {}),
    };
    await this.saveEncryptedUserMeta('tp_tg_sync_post_cfg_enc_v1', 'tg-sync-post-cfg', clean);
    return clean;
  }

  public async testTelegramSyncPost(
    mode: 'bot_chat' | 'custom_chat',
    targetChatId: string
  ): Promise<{ ok: boolean; chat_type?: string; has_pinned_sync_post?: boolean; error?: string }> {
    await this.init();
    const res = await this.keyring.fetchWithKeyringAuth('/api/v1/user/tg-sync-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        action: 'test',
        mode,
        target_chat_id: String(targetChatId || '').trim(),
      }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      chat_type?: string;
      has_pinned_sync_post?: boolean;
      error?: string;
      description?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: String(data?.description || data?.error || `HTTP_${res.status}`) };
    }
    return {
      ok: true,
      chat_type: data.chat_type,
      has_pinned_sync_post: Boolean(data.has_pinned_sync_post),
    };
  }

  public scheduleTelegramSyncPostPush(): void {
    if (this.tgSyncDebounceTimer) {
      clearTimeout(this.tgSyncDebounceTimer);
    }
    this.tgSyncDebounceTimer = setTimeout(() => {
      this.tgSyncDebounceTimer = null;
      void this.pushTelegramSyncPostNow().catch(() => {});
    }, 8000);
  }

  public async pushTelegramSyncPostNow(
    profileId = 'default',
    opts: { force?: boolean } = {}
  ): Promise<{
    ok: boolean;
    message_id?: number;
    edited?: boolean;
    skippedUnchanged?: boolean;
    format?: 'text' | 'document';
    error?: string;
  }> {
    if (this.tgSyncPushInFlight) {
      return this.tgSyncPushInFlight;
    }
    const run = (async () => {
      await this.init();
      const cfg = await this.getTelegramSyncPostConfig();
      if (!cfg || !cfg.enabled || !cfg.target_chat_id) {
        return { ok: false, error: 'TG_SYNC_POST_DISABLED' };
      }
      const wlCompact = this.getActiveWatchlist(profileId)
        .slice(0, 300)
        .map((w) => ({
          id: canonicalizeMediaId(w.media_id),
          t: Number(w.updated_at || 0),
          mt: w.item?.media_type === 'tv' ? 'tv' : 'm',
        }));
      const progCompact = Array.from(this.progressMap.values())
        .filter((p) => p && (p.profile_id || 'default') === profileId)
        .sort((a, b) => Number(b.updated_at || 0) - Number(a.updated_at || 0))
        .slice(0, 200)
        .map((p) => {
          const pos = Math.round(Number(p.state?.position_sec || 0));
          const dur = Math.round(Number(p.state?.duration_sec || 0));
          const pct = dur > 0 ? Math.min(100, Math.max(0, Math.round((pos / dur) * 100))) : p.state?.completed ? 100 : 0;
          return {
            id: canonicalizeMediaId(p.media_id),
            s: Number(p.season || 0),
            e: Number(p.episode || 0),
            pos,
            dur,
            pct,
            c: p.state?.completed ? 1 : 0,
            t: Number(p.updated_at || 0),
          };
        });
      // Deterministic content fingerprint -> skip Worker & Telegram edit calls when state is identical (0 FloodWait risk)
      let stateDigestHex = '';
      try {
        const digestBytes = new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(JSON.stringify({ profile_id: profileId, wl: wlCompact, wp: progCompact }))
          )
        );
        stateDigestHex = Array.from(digestBytes)
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      } catch (_dErr) {}
      if (
        !opts.force &&
        stateDigestHex &&
        Number(cfg.message_id || 0) > 0 &&
        cfg.last_state_digest === stateDigestHex
      ) {
        const fmt: 'text' | 'document' = cfg.format === 'document' ? 'document' : 'text';
        return {
          ok: true,
          message_id: Number(cfg.message_id || 0),
          edited: false,
          skippedUnchanged: true,
          format: fmt,
        };
      }

      const syncKey = await this.deriveLocalConfigKey('teleport:v1:tg-sync-post:v1');
      try {
        const nextRev = Math.max(1, Number(cfg.rev || 0) + 1);
        const nowMs = Date.now();
        const stateBlob = {
          v: 1,
          rev: nextRev,
          updated_at: nowMs,
          profile_id: profileId,
          wl: wlCompact,
          wp: progCompact,
        };
        const uh = String(this.keyring.getMeta().user_hash || 'local');
        const aad = `v2|tg_sync_post|${uh}|${profileId}`;
        const encB64u = await encryptGcmJsonV2(syncKey, stateBlob, aad, 1024);
        const textCandidate = `TP-SYNC-V1:${nextRev}:${nowMs}:${encB64u}`;
        const useDocument = textCandidate.length > 3850;
        const bodyPayload = useDocument
          ? {
              action: 'upsert',
              mode: cfg.mode,
              target_chat_id: cfg.target_chat_id,
              message_id: cfg.format === 'document' ? Number(cfg.message_id || 0) : 0,
              ciphertext_doc_b64u: encB64u,
              pin_message: true,
            }
          : {
              action: 'upsert',
              mode: cfg.mode,
              target_chat_id: cfg.target_chat_id,
              message_id: cfg.format !== 'document' ? Number(cfg.message_id || 0) : 0,
              ciphertext_text: textCandidate,
              pin_message: true,
            };
        const res = await this.keyring.fetchWithKeyringAuth('/api/v1/user/tg-sync-post', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(bodyPayload),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          message_id?: number;
          edited?: boolean;
          format?: 'text' | 'document';
          error?: string;
          description?: string;
        } | null;
        if (!res.ok || !data?.ok) {
          return { ok: false, error: String(data?.description || data?.error || `HTTP_${res.status}`) };
        }
        await this.saveTelegramSyncPostConfig({
          ...cfg,
          message_id: Number(data.message_id || cfg.message_id || 0),
          rev: nextRev,
          last_sync_at: nowMs,
          format: data.format === 'document' ? 'document' : 'text',
          ...(stateDigestHex ? { last_state_digest: stateDigestHex } : {}),
        });
        return {
          ok: true,
          message_id: Number(data.message_id || 0),
          edited: Boolean(data.edited),
          format: data.format,
        };
      } finally {
        syncKey.fill(0);
      }
    })();
    this.tgSyncPushInFlight = run;
    try {
      return await run;
    } finally {
      if (this.tgSyncPushInFlight === run) {
        this.tgSyncPushInFlight = null;
      }
    }
  }

  public async restoreFromTelegramSyncPost(profileId = 'default'): Promise<{
    ok: boolean;
    watchlistRestored: number;
    progressRestored: number;
    error?: string;
  }> {
    await this.init();
    const cfg = await this.getTelegramSyncPostConfig();
    if (!cfg || !cfg.target_chat_id) {
      return { ok: false, watchlistRestored: 0, progressRestored: 0, error: 'TG_SYNC_POST_NOT_CONFIGURED' };
    }
    const res = await this.keyring.fetchWithKeyringAuth('/api/v1/user/tg-sync-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        action: 'fetch_pinned',
        mode: cfg.mode,
        target_chat_id: cfg.target_chat_id,
      }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      found?: boolean;
      format?: 'text' | 'document';
      message_id?: number;
      ciphertext_text?: string;
      ciphertext_doc_b64u?: string;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, watchlistRestored: 0, progressRestored: 0, error: String(data?.error || `HTTP_${res.status}`) };
    }
    if (!data.found) {
      return { ok: false, watchlistRestored: 0, progressRestored: 0, error: 'NO_PINNED_SYNC_POST_FOUND' };
    }
    let envB64u = '';
    if (data.ciphertext_text) {
      const parts = String(data.ciphertext_text).split(':');
      envB64u = parts.length >= 4 ? parts.slice(3).join(':') : '';
    } else if (data.ciphertext_doc_b64u) {
      envB64u = String(data.ciphertext_doc_b64u).trim();
    }
    if (!envB64u) {
      return { ok: false, watchlistRestored: 0, progressRestored: 0, error: 'EMPTY_CIPHERTEXT' };
    }
    const syncKey = await this.deriveLocalConfigKey('teleport:v1:tg-sync-post:v1');
    try {
      const uh = String(this.keyring.getMeta().user_hash || 'local');
      const aad = `v2|tg_sync_post|${uh}|${profileId}`;
      const decoded = await decryptGcmJsonAuto<{
        v: number;
        rev: number;
        updated_at: number;
        wl?: Array<{ id: string; t: number; mt?: string }>;
        wp?: Array<{ id: string; s: number; e: number; pos: number; dur: number; pct: number; c: number; t: number }>;
      }>({
        masterKey: syncKey,
        envelopeB64u: envB64u,
        aadV2: aad,
        aadV1: '',
        bucketSize: 1024,
        maxInflateBytes: 512 * 1024,
      });

      let watchlistRestored = 0;
      for (const w of decoded.wl || []) {
        if (!w?.id) continue;
        const cid = canonicalizeMediaId(w.id);
        const existing = this.resolveWatchlistRecordWithAlias(cid, profileId);
        if (!existing || Number(w.t || 0) > Number(existing.updated_at || 0)) {
          await this.setWatchlistItem(
            {
              media_id: cid,
              is_deleted: 0,
              profile_id: profileId,
              item: { media_type: w.mt === 'tv' ? 'tv' : 'movie' },
            },
            !this.serverStateSyncOptOut
          );
          watchlistRestored++;
        }
      }

      let progressRestored = 0;
      for (const p of decoded.wp || []) {
        if (!p?.id) continue;
        const cid = canonicalizeMediaId(p.id);
        const existing = this.getWatchProgress(cid, p.s || 0, p.e || 0, profileId);
        if (!existing || Number(p.t || 0) > Number(existing.updated_at || 0)) {
          await this.saveLocalWatchProgress(
            {
              media_id: cid,
              season: Number(p.s || 0),
              episode: Number(p.e || 0),
              position_sec: Number(p.pos || 0),
              duration_sec: Number(p.dur || 0),
              completed: p.c === 1,
              profile_id: profileId,
            },
            true
          );
          progressRestored++;
        }
      }

      if (data.message_id) {
        await this.saveTelegramSyncPostConfig({
          ...cfg,
          message_id: Number(data.message_id),
          rev: Math.max(Number(cfg.rev || 0), Number(decoded.rev || 0)),
          format: data.format === 'document' ? 'document' : 'text',
        });
      }
      return { ok: true, watchlistRestored, progressRestored };
    } catch (decErr) {
      return {
        ok: false,
        watchlistRestored: 0,
        progressRestored: 0,
        error: decErr instanceof Error ? decErr.message : 'DECRYPT_FAILED',
      };
    } finally {
      syncKey.fill(0);
    }
  }
}

export function ensureSecureContextBootGuard(): boolean {
  if (typeof window === 'undefined') return true;
  const hasSecureWebCrypto = Boolean(window.isSecureContext && window.crypto && window.crypto.subtle);
  if (hasSecureWebCrypto) return true;

  if (typeof document !== 'undefined' && !document.getElementById('tpSecureContextGuardModal')) {
    const mountGuard = () => {
      if (!document.body || document.getElementById('tpSecureContextGuardModal')) return;
      const backdrop = document.createElement('div');
      backdrop.id = 'tpSecureContextGuardModal';
      backdrop.setAttribute('role', 'alertdialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.setAttribute('aria-label', 'HTTPS-Verbindung erforderlich');
      backdrop.style.cssText =
        'position:fixed;inset:0;z-index:999999;background:rgba(2,6,23,0.92);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:20px;';

      const card = document.createElement('div');
      card.style.cssText =
        'max-width:460px;width:100%;background:#0f172a;color:#f8fafc;border:1px solid rgba(248,113,113,0.55);border-radius:16px;padding:24px;box-shadow:0 24px 60px rgba(0,0,0,0.7);font-family:system-ui,-apple-system,sans-serif;';

      const title = document.createElement('div');
      title.style.cssText = 'font-size:18px;font-weight:800;margin-bottom:10px;color:#f87171;';
      title.textContent = 'HTTPS-Verbindung erforderlich';

      const msg = document.createElement('p');
      msg.style.cssText = 'font-size:14px;line-height:1.55;color:#cbd5e1;margin:0 0 18px 0;';
      msg.textContent =
        'TelePort nutzt Ende-zu-Ende-Verschlüsselung (WebCrypto / crypto.subtle), die Browser aus Sicherheitsgründen nur über HTTPS (oder localhost) freigeben. Bitte öffne diese Seite über https:// statt über unverschlüsseltes HTTP.';

      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;';

      const w = window as unknown as {
        invalidateSpatialVisibleFocusablesCache?: () => void;
        syncTelegramBackButtonClient?: () => void;
      };
      const onGuardKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          dismissGuard();
        }
      };
      const dismissGuard = () => {
        window.removeEventListener('keydown', onGuardKeyDown, true);
        backdrop.remove();
        if (typeof w.invalidateSpatialVisibleFocusablesCache === 'function') {
          try { w.invalidateSpatialVisibleFocusablesCache(); } catch (_e) {}
        }
        if (typeof w.syncTelegramBackButtonClient === 'function') {
          try { w.syncTelegramBackButtonClient(); } catch (_e) {}
        }
      };

      if (window.location && window.location.protocol === 'http:' && window.location.host) {
        const httpsLink = document.createElement('a');
        httpsLink.href =
          'https://' + window.location.host + window.location.pathname + window.location.search + window.location.hash;
        httpsLink.textContent = 'Mit HTTPS öffnen';
        httpsLink.style.cssText =
          'display:inline-flex;align-items:center;text-decoration:none;background:#0ea5e9;color:#082f49;border-radius:10px;padding:10px 16px;font-weight:800;font-size:13.5px;';
        actions.appendChild(httpsLink);
      }

      const dismissBtn = document.createElement('button');
      dismissBtn.id = 'tpSecureCtxDismissBtn';
      dismissBtn.type = 'button';
      dismissBtn.textContent = 'Verstanden';
      dismissBtn.style.cssText =
        'background:rgba(148,163,184,0.18);color:#e2e8f0;border:1px solid rgba(148,163,184,0.35);border-radius:10px;padding:10px 14px;font-weight:700;font-size:13px;cursor:pointer;';
      dismissBtn.addEventListener('click', dismissGuard);
      actions.appendChild(dismissBtn);

      card.appendChild(title);
      card.appendChild(msg);
      card.appendChild(actions);
      backdrop.appendChild(card);
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) dismissGuard();
      });
      window.addEventListener('keydown', onGuardKeyDown, true);
      document.body.appendChild(backdrop);
      if (typeof w.invalidateSpatialVisibleFocusablesCache === 'function') {
        try { w.invalidateSpatialVisibleFocusablesCache(); } catch (_e) {}
      }
      if (typeof w.syncTelegramBackButtonClient === 'function') {
        try { w.syncTelegramBackButtonClient(); } catch (_e) {}
      }
    };

    if (document.body) {
      mountGuard();
    } else {
      document.addEventListener('DOMContentLoaded', mountGuard, { once: true });
    }
  }
  return false;
}

export const TelePortCatalog = new TelePortCatalogSyncEngine(TelePortKeyring);
export default TelePortCatalog;
