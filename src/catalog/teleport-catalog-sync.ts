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
  randomBytes,
} from '../crypto/teleport-crypto';
import {
  decryptGcmV2Envelope,
  deriveR2SnapshotPaths,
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

// ============================================================================
// Constants & Types
// ============================================================================

export const CATALOG_IDB_NAME = 'teleport_v1_catalog_db';
export const CATALOG_IDB_VERSION = 1;

export const CATALOG_IDB_STORES = {
  MEDIA_CATALOG: 'media_catalog',
  WATCH_PROGRESS: 'watch_progress',
  WATCHLIST: 'watchlist',
  SYNC_META: 'sync_meta',
} as const;

export const LOCAL_PROGRESS_SAVE_INTERVAL_MS = 5000;
export const DEFAULT_CATALOG_SYNC_LIMIT = 200;
const IOS_BANNER_DISMISSED_KEY = 'tp_v1_ios_7d_hint_dismissed';
const LAST_FOCUS_STORAGE_KEY = 'tp_v1_last_focus_hint';

export type MediaType = 'movie' | 'tv';

export interface CatalogMetaPayload {
  title: string;
  original_title?: string;
  alt_titles?: string[];
  year?: string | number;
  release_date?: string;
  first_air_date?: string;
  overview?: string;
  genres?: string[] | string;
  poster_path?: string;
  backdrop_path?: string;
  external_poster_url?: string;
  vote_average?: number;
  fsk?: string;
  runtime?: string | number;
  number_of_seasons?: number;
  number_of_episodes?: number;
  episodes_index?: Record<string, number[]>;
  // Anti-Scraping: Quality badges strictly from media_catalog metadata
  resolution?: string;
  resolutions?: string[];
  qualities?: string[];
  hdr?: string | null;
  hdr_formats?: string[];
  codec?: string;
  languages?: string[];
  audio_languages?: string[];
  badges?: string[];
  is_4k?: boolean;
  has_hdr?: boolean;
  [extra: string]: unknown;
}

export interface TelePortNativeAuthStatus {
  ok: boolean;
  platform?: string;
  app_version?: string;
  device_id?: string;
  paired: boolean;
  user_hash?: string;
  current_key_version?: number;
  has_app_key?: boolean;
  has_user_key?: boolean;
  tdlib_authorized: boolean;
  tdlib_state?: string;
  catalog_count: number;
  db_epoch_id?: string;
  last_revision_id?: number;
  server_origin?: string;
  server_time_offset_ms?: number;
}

export interface TelePortNativeBridgeApi {
  getNativeAuthStatus?: () => string;
  isPaired?: () => boolean;
  isTdlibAuthorized?: () => boolean;
  getLocalCatalogPage?: (mediaType: string, limit: number, offset: number) => string;
  getLocalMediaDetail?: (mediaId: string) => string;
  getLocalMediaSources?: (mediaId: string, season: number, episode: number) => string;
  searchLocalCatalog?: (query: string, limit: number) => string;
  searchLocalCatalogFiltered?: (
    query: string,
    mediaType: string,
    genre: string,
    limit: number,
    offset: number
  ) => string;
  submitEncryptedWish?: (title: string, mediaType: string) => string;
  triggerCatalogDeltaSync?: () => void;
  clearWebViewUiCache?: () => boolean;
  openNativeSasPairingOverlay?: () => void;
  openNativeTdlibQrLogin?: () => void;
  openServerSettings?: () => void;
  getTgApiCredentialStatus?: () => string;
  setCustomTgApiCredentials?: (apiId: string, apiHash: string) => string;
  clearCustomTgApiCredentials?: () => string;
}

/**
 * Central TMDB image URL normalizer shared across Web & WebView.
 * Handles full URLs (enforcing memory-friendly size), relative paths (`/abc.jpg` or `abc.jpg`),
 * and invalid tokens (`null`, `"null"`, `""`, `"undefined"`, `"none"`).
 */
const SAFE_TMDB_SIZE_RE = /^(?:w\d+|h\d+|original)$/i;
const SAFE_DATA_RASTER_IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[A-Za-z0-9+/=]{8,680000}$/i;
const UNSAFE_IMAGE_URL_CHARS_RE = /[\s"'()<>\\\u0000-\u001F\u007F]/;
const SAFE_TMDB_REL_PATH_RE = /^\/[A-Za-z0-9._/-]{3,240}$/;

function isBlockedPrivateOrLocalImageHost(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === 'ip6-localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    !host.includes('.')
  ) {
    return true;
  }
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    const c = Number(v4[3]);
    const d = Number(v4[4]);
    if (a > 255 || b > 255 || c > 255 || d > 255) return true;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
    return false;
  }
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true;
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('::ffff:')
    ) {
      return true;
    }
  }
  return false;
}

function normalizeSafePublicHttpsImageUrl(rawHttpsOrHttp: string): string {
  if (!rawHttpsOrHttp || rawHttpsOrHttp.length > 2048 || UNSAFE_IMAGE_URL_CHARS_RE.test(rawHttpsOrHttp)) {
    return '';
  }
  let candidate = rawHttpsOrHttp;
  if (candidate.startsWith('http://')) {
    candidate = `https://${candidate.slice(7)}`;
  } else if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  }
  if (!candidate.startsWith('https://')) return '';
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    if (parsed.port && parsed.port !== '443') return '';
    if (isBlockedPrivateOrLocalImageHost(parsed.hostname)) return '';
    const serialized = parsed.toString();
    if (UNSAFE_IMAGE_URL_CHARS_RE.test(serialized)) return '';
    return serialized;
  } catch {
    return '';
  }
}

export function resolveTmdbImageUrl(raw: unknown, size = 'w342'): string {
  const val = String(raw ?? '').trim();
  if (!val || val.length > 700_000) return '';
  const low = val.toLowerCase();
  if (
    low === 'null' ||
    low === 'undefined' ||
    low === 'n/a' ||
    low === 'none' ||
    low === 'false' ||
    low.includes('via.placeholder.com') ||
    low.includes('placehold.co')
  ) {
    return '';
  }
  const rawSz = String(size || 'w342').trim();
  const sz = SAFE_TMDB_SIZE_RE.test(rawSz) ? rawSz : 'w342';

  if (low.startsWith('data:image/')) {
    return SAFE_DATA_RASTER_IMAGE_RE.test(val) ? val : '';
  }
  if (UNSAFE_IMAGE_URL_CHARS_RE.test(val)) return '';

  const tmdbFull = val.match(/^https?:\/\/image\.tmdb\.org\/t\/p\/(?:w\d+|h\d+|original)(\/[A-Za-z0-9._/-]+)$/i);
  if (tmdbFull) {
    const tmdbPath = tmdbFull[1];
    if (tmdbPath.includes('..') || tmdbPath.includes('//')) return '';
    return `https://image.tmdb.org/t/p/${sz}${tmdbPath}`;
  }
  if (low.startsWith('https://') || low.startsWith('http://') || val.startsWith('//')) {
    return normalizeSafePublicHttpsImageUrl(val);
  }

  const stripped = val.replace(/^\/?t\/p\/(?:w\d+|h\d+|original)\/?/i, '');
  if (!stripped || /^[a-z][a-z0-9+.-]*:/i.test(stripped)) return '';
  const cleanPath = stripped.startsWith('/') ? stripped : `/${stripped}`;
  if (
    cleanPath.length < 4 ||
    cleanPath.includes('..') ||
    cleanPath.includes('//') ||
    !SAFE_TMDB_REL_PATH_RE.test(cleanPath)
  ) {
    return '';
  }
  return `https://image.tmdb.org/t/p/${sz}${cleanPath}`;
}

export function pickMediaPosterUrl(item: Record<string, unknown> | null | undefined, size = 'w342'): string {
  if (!item || typeof item !== 'object') return '';
  const cands = [item.poster_path, item.poster, item.poster_url, item.external_poster_url];
  for (const c of cands) {
    const resolved = resolveTmdbImageUrl(c, size);
    if (resolved) return resolved;
  }
  return '';
}

export function pickMediaBackdropUrl(item: Record<string, unknown> | null | undefined, size = 'w780'): string {
  if (!item || typeof item !== 'object') return '';
  const cands = [item.backdrop_path, item.backdrop, item.backdrop_url];
  for (const c of cands) {
    const resolved = resolveTmdbImageUrl(c, size);
    if (resolved) return resolved;
  }
  return '';
}

export interface DecryptedCatalogEntry {
  media_id: string;
  tmdb_id: number;
  media_type: MediaType;
  revision_id: number;
  key_version: number;
  updated_at: number;
  meta: CatalogMetaPayload;
  quality_badges: CatalogQualityBadges;
  search_norm: string;
  search_de_norm: string;
  title_norm?: string;
  orig_title_norm?: string;
  genres_norm?: string;
  year_str?: string;
}

export interface CatalogQualityBadges {
  is4k: boolean;
  hdr: string | null;
  resolution: string | null;
  languages: string[];
  badges: string[];
}

export interface CatalogSyncRow {
  media_id: string;
  tmdb_id: number;
  media_type: MediaType;
  revision_id: number;
  key_version: number;
  is_deleted: number | boolean;
  deleted_at?: number | null;
  encrypted_meta_b64u?: string;
  updated_at: number;
}

export interface CatalogSyncProgressState {
  active: boolean;
  phase: 'idle' | 'starting' | 'decrypting' | 'waiting_key' | 'done' | 'error' | 'offline';
  mode?: 'r2_turbo' | 'snapshot' | 'delta';
  chunkIndex?: number;
  chunkTotal?: number;
  loadedCount: number;
  upsertedInRun: number;
  currentRev: number;
  headRev: number;
  totalEstimate?: number;
  percent: number;
  isInitialSync: boolean;
  errorCode?: string | null;
  kcommitMismatchCount?: number;
  errorMessage?: string;
}

export interface CatalogSyncResult {
  ok: boolean;
  offline: boolean;
  notModified: boolean;
  epochReset: boolean;
  dbEpochId: string;
  upserted: number;
  deleted: number;
  deletedMediaIds?: string[];
  totalLocal: number;
  cursorRev: number;
  cursorId: string;
  blockedByMissingKey?: boolean;
  missingKeyVersion?: number;
  incomplete?: boolean;
  headRev?: number;
  error?: string;
  errorCode?: string;
  kcommitMismatch?: boolean;
  kcommitMismatchCount?: number;
}

export interface StreamChunkManifest {
  uri: string;
  size: number;
  offset: number;
  sha256: string;
}

export interface StreamSourceManifestItem {
  source_id: string;
  zone: string;
  account_slot: number;
  delivery_mode: 'bot_bridge' | string;
  resolution: string;
  hdr?: string | null;
  codec?: string;
  languages?: string[];
  dc_id?: number;
  target_replicas?: number;
  stream_enc: 'aes-256-ctr' | null;
  stream_key: string | null;
  stream_iv: string | null;
  orig_mime_type?: string;
  total_size: number;
  chunks: StreamChunkManifest[];
  [extra: string]: unknown;
}

export interface DecryptedSourcesManifest {
  schema_version: number;
  tmdb_id: number;
  season: number;
  episode: number;
  sources: StreamSourceManifestItem[];
}

export interface PreferredSourceSelection {
  preferred: StreamSourceManifestItem | null;
  ordered: StreamSourceManifestItem[];
  hasCryptedMirror: boolean;
  fallbackToUnencrypted: boolean;
}

export interface WatchProgressPayload {
  position_sec: number;
  duration_sec: number;
  completed?: boolean;
  title?: string;
  episode_title?: string;
  media_type?: MediaType;
  tmdb_id?: number;
  updated_at: number;
}

export interface WatchProgressRecord {
  progress_key: string; // `${profile_id}:${media_id}:${season}:${episode}`
  profile_id: string;
  media_id: string;
  season: number;
  episode: number;
  revision_id: number;
  key_version: number;
  updated_at: number;
  state: WatchProgressPayload;
  dirty: boolean;
  idempotency_key: string;
  // Pre-encrypted cache for synchronous keepalive flushes on pagehide/visibilitychange
  pending_encrypted_b64u?: string;
  pending_key_version?: number;
  pending_revision_id?: number;
}

export interface WatchlistItemPayload {
  title: string;
  media_type: MediaType;
  tmdb_id?: number;
  year?: string;
  poster_path?: string;
  vote_average?: number;
  genres?: string;
  added_at: number;
  updated_at: number;
}

export interface WatchlistRecord {
  watchlist_key: string; // `${profile_id}:${media_id}`
  profile_id: string;
  media_id: string;
  revision_id: number;
  key_version: number;
  is_deleted: 0 | 1;
  updated_at: number;
  item: WatchlistItemPayload;
  dirty: boolean;
  idempotency_key: string;
  pending_encrypted_b64u?: string;
  pending_key_version?: number;
  pending_revision_id?: number;
}

export interface SyncMetaRecord {
  key: string;
  value: string | number | boolean | null;
  updated_at: number;
}

export interface FeatureDetectionReport {
  indexedDB: boolean;
  webCryptoSubtle: boolean;
  webSocket: boolean;
  isSecureContext: boolean;
  isIos: boolean;
  isStandalonePwa: boolean;
  isTelegramMiniApp: boolean;
  shouldShowIos7DayHint: boolean;
  missingCritical: string[];
}

export interface LocalSearchOptions {
  mediaType?: 'all' | MediaType;
  genre?: string;
  limit?: number;
  offset?: number;
}

export interface ExponentialBackoffOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
}

export interface SourcePreferenceOptions {
  preferredSourceId?: string;
  preferredResolution?: string;
  preferredLanguage?: string;
  excludeSourceIds?: string[];
}

export interface BootstrapCatalogResult {
  ok: boolean;
  mode: 'online' | 'local_offline';
  workerReachable: boolean;
  features: FeatureDetectionReport;
  catalogCount: number;
  progressCount: number;
  watchlistCount: number;
  syncResult?: CatalogSyncResult;
}

interface FocusHintSnapshot {
  id: string;
  cardKey: string;
  streamRowKey: string;
  detailKey: string;
  ts: number;
}

// ============================================================================
// 1. 0-Request Umlaut & Diacritics Normalization + Quality Badge Extraction
// ============================================================================

/**
 * Normalizes text for 0-request local search using canonical NFKD decomposition:
 * `.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()`
 * Matches "Shōgun" <-> "shogun", "Für" <-> "fur", "Ärzte" <-> "arzte".
 */
export function normalizeSearchText(input: string): string {
  return String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Secondary German digraph transliteration so queries like "fuer" or "aerzte"
 * also match "Für" / "Ärzte" alongside NFKD matching.
 */
export function normalizeGermanTranslit(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractQualityBadgesFromCatalogMeta(
  meta: CatalogMetaPayload | null | undefined
): CatalogQualityBadges {
  const badges: string[] = [];
  const seen = new Set<string>();
  const addBadge = (val: string) => {
    const clean = String(val || '').trim();
    if (!clean) return;
    const upper = clean.toUpperCase();
    if (seen.has(upper)) return;
    seen.add(upper);
    badges.push(clean);
  };

  if (!meta || typeof meta !== 'object') {
    return { is4k: false, hdr: null, resolution: null, languages: [], badges: [] };
  }

  const resPool: string[] = [];
  if (typeof meta.resolution === 'string') resPool.push(meta.resolution);
  if (Array.isArray(meta.resolutions)) resPool.push(...meta.resolutions.map(String));
  if (Array.isArray(meta.qualities)) resPool.push(...meta.qualities.map(String));
  if (Array.isArray(meta.badges)) resPool.push(...meta.badges.map(String));

  const joinedRes = resPool.join(' ');
  const is4k = Boolean(
    meta.is_4k ||
      /\b(2160p|4k|uhd)\b/i.test(joinedRes)
  );
  let resolution: string | null = null;
  if (is4k) {
    resolution = '4K';
    addBadge('4K');
  } else if (/\b1080p\b/i.test(joinedRes)) {
    resolution = '1080p';
    addBadge('1080p');
  } else if (/\b720p\b/i.test(joinedRes)) {
    resolution = '720p';
    addBadge('720p');
  } else if (typeof meta.resolution === 'string' && meta.resolution.trim()) {
    resolution = meta.resolution.trim();
    addBadge(resolution);
  }

  let hdr: string | null = null;
  const hdrRaw = [
    typeof meta.hdr === 'string' ? meta.hdr : '',
    ...(Array.isArray(meta.hdr_formats) ? meta.hdr_formats.map(String) : []),
    joinedRes,
  ]
    .filter(Boolean)
    .join(' ');

  if (meta.has_hdr || hdrRaw) {
    if (/dv|dolby[\s._-]*vision/i.test(hdrRaw)) {
      hdr = 'DV / HDR';
      addBadge('HDR');
      addBadge('DV');
    } else if (/hdr10\+/i.test(hdrRaw)) {
      hdr = 'HDR10+';
      addBadge('HDR10+');
    } else if (/hdr/i.test(hdrRaw) || meta.has_hdr) {
      hdr = 'HDR';
      addBadge('HDR');
    }
  }

  const langPoolRaw = [
    ...(Array.isArray(meta.languages) ? meta.languages : []),
    ...(Array.isArray(meta.audio_languages) ? meta.audio_languages : []),
  ];
  const languages: string[] = [];
  const seenLang = new Set<string>();
  for (const rawLang of langPoolRaw) {
    const code = String(rawLang || '').trim().toUpperCase();
    if (!code || seenLang.has(code)) continue;
    seenLang.add(code);
    languages.push(code);
    addBadge(code);
  }

  return { is4k, hdr, resolution, languages, badges };
}

// ============================================================================
// 2. Crypted-Mirror Preference & Stream Source Ranking
// ============================================================================

function parseResolutionScore(res: string | undefined): number {
  const s = String(res || '').toLowerCase();
  if (s.includes('2160') || s.includes('4k') || s.includes('uhd')) return 400;
  if (s.includes('1440')) return 300;
  if (s.includes('1080')) return 200;
  if (s.includes('720')) return 100;
  if (s.includes('576') || s.includes('480')) return 50;
  return 10;
}

/**
 * Selects the optimal playback source from decrypted `sources[]`:
 * - Automatically prefers `stream_enc === "aes-256-ctr"` over unencrypted `stream_enc === null`
 *   whenever both exist!
 * - Keeps `stream_enc === null` as seamless fallback when no crypted mirror exists or all crypted
 *   mirrors are excluded after a runtime error.
 */
export function selectPreferredStreamSource(
  sources: StreamSourceManifestItem[],
  opts: SourcePreferenceOptions = {}
): PreferredSourceSelection {
  const list = Array.isArray(sources) ? sources.filter(Boolean) : [];
  const excluded = new Set((opts.excludeSourceIds || []).map((id) => String(id)));
  const candidates = list.filter((src) => !excluded.has(String(src.source_id || '')));

  if (candidates.length === 0) {
    return {
      preferred: null,
      ordered: [],
      hasCryptedMirror: false,
      fallbackToUnencrypted: false,
    };
  }

  const hasCryptedMirror = candidates.some((s) => s.stream_enc === 'aes-256-ctr');
  const prefId = String(opts.preferredSourceId || '').trim();
  const prefRes = String(opts.preferredResolution || '').trim().toLowerCase();
  const prefLang = String(opts.preferredLanguage || '').trim().toLowerCase();

  const isBrowserWebPlayer =
    typeof window !== 'undefined' && !(window as unknown as { TelePortNative?: unknown }).TelePortNative;

  const scoreBrowserCodecCompatibility = (src: StreamSourceManifestItem): number => {
    const mime = String(src.orig_mime_type || '').toLowerCase();
    const codec = String(src.codec || '').toLowerCase();
    const combined = `${mime} ${codec}`;
    let bonus = 0;
    const isMp4 = mime.includes('video/mp4') || /\bmp4\b/i.test(combined);
    const isH264 = /\b(?:h\.?264|avc1?|x264)\b/i.test(combined);
    const isAac = /\b(?:aac|mp4a)\b/i.test(combined);
    const isMkv = mime.includes('matroska') || /\bmkv\b/i.test(combined);
    const isHevc = /\b(?:hevc|h\.?265|x265|hev1|hvc1)\b/i.test(combined);
    const isIncompatibleAudio = /\b(?:ac-?3|e-?ac-?3|eac3|dts|truehd|atmos)\b/i.test(combined);

    if (isMp4) bonus += 4_000;
    if (isH264) bonus += 3_000;
    if (isAac) bonus += 1_500;
    if (isMkv) bonus -= 14_000;
    if (isHevc) bonus -= 6_000;
    if (isIncompatibleAudio) bonus -= 14_000;
    return bonus;
  };

  const scoreSource = (src: StreamSourceManifestItem): number => {
    let score = 0;
    if (prefId && src.source_id === prefId) {
      score += 100_000;
    }
    if (prefRes) {
      const srcRes = String(src.resolution || '').toLowerCase();
      const prefResScore = parseResolutionScore(prefRes);
      if (
        srcRes === prefRes ||
        (prefResScore >= 50 && parseResolutionScore(srcRes) === prefResScore)
      ) {
        score += 20_000;
      }
    }
    // Strict Crypted-Mirror preference: aes-256-ctr always beats stream_enc === null
    if (src.stream_enc === 'aes-256-ctr') {
      score += 10_000;
    }
    // Im Browser/PWA: mp4/h264/aac automatisch vor mkv/hevc/ac3/dts bevorzugen
    if (isBrowserWebPlayer) {
      score += scoreBrowserCodecCompatibility(src);
    }
    if (prefLang && Array.isArray(src.languages)) {
      if (src.languages.some((l) => String(l).toLowerCase() === prefLang)) {
        score += 1_500;
      }
    } else if (Array.isArray(src.languages)) {
      if (src.languages.some((l) => String(l).toLowerCase() === 'de')) {
        score += 500;
      }
    }
    score += parseResolutionScore(src.resolution);
    if (src.hdr) score += 25;
    if (Array.isArray(src.chunks) && src.chunks.length > 0) score += 10;
    return score;
  };

  const ordered = [...candidates].sort((a, b) => scoreSource(b) - scoreSource(a));
  const preferred = ordered[0] || null;

  return {
    preferred,
    ordered,
    hasCryptedMirror,
    fallbackToUnencrypted: Boolean(preferred && preferred.stream_enc === null),
  };
}

// ============================================================================
// 3. Exponential Backoff with Jitter & Retry-After Support
// ============================================================================

export function parseRetryAfterMs(retryAfterHeader: string | null): number | null {
  if (!retryAfterHeader) return null;
  const trimmed = String(retryAfterHeader).trim();
  if (!trimmed) return null;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export async function executeWithExponentialBackoff(
  requestFn: (attempt: number) => Promise<Response>,
  opts: ExponentialBackoffOptions = {}
): Promise<Response> {
  const maxRetries = Math.max(0, opts.maxRetries ?? 4);
  const baseDelayMs = Math.max(100, opts.baseDelayMs ?? 450);
  const maxDelayMs = Math.max(baseDelayMs, opts.maxDelayMs ?? 20_000);

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await requestFn(attempt);
      const isRetryableStatus =
        res.status === 429 ||
        res.status === 502 ||
        res.status === 503 ||
        res.status === 504;

      if (!isRetryableStatus || attempt >= maxRetries) {
        return res;
      }

      let delayMs = parseRetryAfterMs(res.headers.get('Retry-After'));
      if (delayMs === null && res.status === 429) {
        const cloned = res.clone();
        const body = (await cloned.json().catch(() => null)) as {
          retry_after_ms?: number;
        } | null;
        if (body && typeof body.retry_after_ms === 'number' && body.retry_after_ms >= 0) {
          delayMs = body.retry_after_ms;
        }
      }
      if (delayMs === null) {
        const expCap = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
        // Full jitter in [0.5 * expCap, 1.0 * expCap] + small random spread
        const jitterFactor = 0.5 + Math.random() * 0.5;
        delayMs = Math.round(expCap * jitterFactor);
      } else {
        // Respect Retry-After strictly, adding slight positive jitter (50..350ms) to avoid thundering herd
        delayMs = Math.min(maxDelayMs * 2, delayMs + Math.round(50 + Math.random() * 300));
      }

      await sleepWithAbort(delayMs, opts.signal);
    } catch (err) {
      lastError = err;
      if (opts.signal?.aborted || attempt >= maxRetries) {
        throw err;
      }
      const expCap = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
      const delayMs = Math.round(expCap * (0.5 + Math.random() * 0.5));
      await sleepWithAbort(delayMs, opts.signal);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Request failed after retries');
}

// ============================================================================
// 4. Feature Detection, iOS 7-Day Storage Hint, TMDb no-referrer & TV D-Pad
// ============================================================================

export function detectClientFeatures(): FeatureDetectionReport {
  const hasWindow = typeof window !== 'undefined';
  const hasNav = typeof navigator !== 'undefined';
  const indexedDBAvail = typeof indexedDB !== 'undefined';
  const webCryptoSubtle = Boolean(typeof crypto !== 'undefined' && crypto.subtle);
  const webSocketAvail = typeof WebSocket !== 'undefined';
  const isSecureContext = hasWindow ? Boolean(window.isSecureContext) : true;

  const ua = hasNav ? String(navigator.userAgent || '') : '';
  const maxTouchPoints = hasNav ? Number(navigator.maxTouchPoints || 0) : 0;
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && maxTouchPoints > 1);

  const tgWin = hasWindow
    ? (window as unknown as { Telegram?: { WebApp?: { initData?: string; platform?: string } } })
    : null;
  const tgPlat = String(tgWin?.Telegram?.WebApp?.platform || '').toLowerCase();
  const isTelegramMiniApp = Boolean(
    tgWin?.Telegram?.WebApp &&
      (Boolean(tgWin.Telegram.WebApp.initData) || (tgPlat && tgPlat !== 'unknown'))
  );

  const navStandalone = hasNav
    ? Boolean((navigator as unknown as { standalone?: boolean }).standalone)
    : false;
  const mqlStandalone =
    hasWindow && typeof window.matchMedia === 'function'
      ? Boolean(window.matchMedia('(display-mode: standalone)').matches)
      : false;
  const isStandalonePwa = navStandalone || mqlStandalone;

  const missingCritical: string[] = [];
  if (!indexedDBAvail) missingCritical.push('IndexedDB');
  if (!webCryptoSubtle) missingCritical.push('WebCrypto (crypto.subtle)');
  if (!webSocketAvail) missingCritical.push('WebSocket');

  let dismissed = false;
  try {
    dismissed = localStorage.getItem(IOS_BANNER_DISMISSED_KEY) === '1';
  } catch (_e) {}

  const shouldShowIos7DayHint = Boolean(
    isIos && !isStandalonePwa && !isTelegramMiniApp && !dismissed
  );

  return {
    indexedDB: indexedDBAvail,
    webCryptoSubtle,
    webSocket: webSocketAvail,
    isSecureContext,
    isIos,
    isStandalonePwa,
    isTelegramMiniApp,
    shouldShowIos7DayHint,
    missingCritical,
  };
}

export function enforceNoReferrerOnTmdbImages(root?: ParentNode | null): number {
  if (typeof document === 'undefined') return 0;
  const scope: ParentNode = root || document;
  const imgs = scope.querySelectorAll('img');
  let patched = 0;
  for (let i = 0; i < imgs.length; i++) {
    const img = imgs[i];
    const src = String(img.getAttribute('src') || '');
    const lazySrc = String(img.getAttribute('data-lazy-src') || '');
    const isTmdbOrPoster =
      src.includes('image.tmdb.org') ||
      lazySrc.includes('image.tmdb.org') ||
      img.classList.contains('lazy-cover-img') ||
      img.classList.contains('detail-cast-photo') ||
      Boolean(img.closest && img.closest('.card-poster-wrap'));

    if (isTmdbOrPoster && img.getAttribute('referrerpolicy') !== 'no-referrer') {
      img.referrerPolicy = 'no-referrer';
      img.setAttribute('referrerpolicy', 'no-referrer');
      patched++;
    }
  }
  return patched;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'idk_' + bytesToBase64Url(randomBytes(16));
}

function makeProgressKey(
  profileId: string,
  mediaId: string,
  season: number,
  episode: number
): string {
  return `${profileId}:${mediaId}:${season}:${episode}`;
}

function makeWatchlistKey(profileId: string, mediaId: string): string {
  return `${profileId}:${mediaId}`;
}

export function canonicalizeMediaId(mediaId: string): string {
  const raw = String(mediaId || '').trim();
  const seriesMatch = raw.match(/^(?:s|tv)_(\d+)$/i);
  if (seriesMatch) return `tv_${seriesMatch[1]}`;
  const movieMatch = raw.match(/^m_(\d+)$/i);
  if (movieMatch) return `m_${movieMatch[1]}`;
  return raw;
}

export function getLegacySeriesAliasMediaId(mediaId: string): string | null {
  const canonical = canonicalizeMediaId(mediaId);
  const tvMatch = canonical.match(/^tv_(\d+)$/i);
  return tvMatch ? `s_${tvMatch[1]}` : null;
}

export function buildMediaId(mediaType: MediaType | 'm' | 's', tmdbId: number | string): string {
  const prefix = mediaType === 'tv' || mediaType === 's' ? 'tv' : 'm';
  const cleanId = String(tmdbId || '').trim();
  if (/^(?:m|s|tv)_\d+$/i.test(cleanId)) return canonicalizeMediaId(cleanId);
  return `${prefix}_${cleanId}`;
}

// ============================================================================
// 5. IndexedDB Wrapper (with safe RAM fallback if IndexedDB is unavailable)
// ============================================================================

class CatalogIdbStorage {
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private ramCatalog = new Map<string, DecryptedCatalogEntry>();
  private ramProgress = new Map<string, WatchProgressRecord>();
  private ramWatchlist = new Map<string, WatchlistRecord>();
  private ramMeta = new Map<string, SyncMetaRecord>();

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
      try {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
        req.onerror = () => resolve([]);
      } catch (_err) {
        resolve([]);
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
      try {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.get(key);
        req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch (_err) {
        resolve(null);
      }
    });
  }

  public async put<T>(storeName: string, record: T): Promise<void> {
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

    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_err) {
        resolve();
      }
    });
  }

  public async delete(storeName: string, key: string): Promise<void> {
    if (storeName === CATALOG_IDB_STORES.MEDIA_CATALOG) {
      this.ramCatalog.delete(key);
    } else if (storeName === CATALOG_IDB_STORES.WATCH_PROGRESS) {
      this.ramProgress.delete(key);
    } else if (storeName === CATALOG_IDB_STORES.WATCHLIST) {
      this.ramWatchlist.delete(key);
    } else if (storeName === CATALOG_IDB_STORES.SYNC_META) {
      this.ramMeta.delete(key);
    }

    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_err) {
        resolve();
      }
    });
  }

  public async applyCatalogBatch(
    upserts: DecryptedCatalogEntry[],
    deletes: string[]
  ): Promise<void> {
    for (const item of upserts) {
      this.ramCatalog.set(item.media_id, item);
    }
    for (const id of deletes) {
      this.ramCatalog.delete(id);
    }

    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(CATALOG_IDB_STORES.MEDIA_CATALOG, 'readwrite');
        const store = tx.objectStore(CATALOG_IDB_STORES.MEDIA_CATALOG);
        for (const item of upserts) {
          store.put(item);
        }
        for (const id of deletes) {
          store.delete(id);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_err) {
        resolve();
      }
    });
  }

  /**
   * Epoch Protection: Clears ONLY the specified store (used exclusively for `media_catalog`).
   * Never touches `watch_progress` or `watchlist`.
   */
  public async clearMediaCatalogOnly(): Promise<void> {
    this.ramCatalog.clear();
    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(CATALOG_IDB_STORES.MEDIA_CATALOG, 'readwrite');
        tx.objectStore(CATALOG_IDB_STORES.MEDIA_CATALOG).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_err) {
        resolve();
      }
    });
  }

  /**
   * Account-Switch Protection: Clears ONLY `watch_progress` and `watchlist` (never touches `media_catalog`).
   */
  public async clearUserStateOnly(): Promise<void> {
    this.ramProgress.clear();
    this.ramWatchlist.clear();
    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const storeNames = [
          CATALOG_IDB_STORES.WATCH_PROGRESS,
          CATALOG_IDB_STORES.WATCHLIST,
        ];
        const tx = db.transaction(storeNames, 'readwrite');
        for (const name of storeNames) {
          tx.objectStore(name).clear();
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_err) {
        resolve();
      }
    });
  }

  /**
   * Explicit Logout Wipe: Clears catalog, watch progress, watchlist, and sync cursors
   * so no decrypted titles or personal user state remain accessible after sign-out.
   */
  public async clearAllStores(): Promise<void> {
    this.ramCatalog.clear();
    this.ramProgress.clear();
    this.ramWatchlist.clear();
    this.ramMeta.clear();
    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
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
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_err) {
        resolve();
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
  private userStateSyncedOnce = false;

  // TV D-Pad Focus Restore State
  private lastFocusedElement: HTMLElement | null = null;
  private lastFocusHint: FocusHintSnapshot | null = null;
  private focusTrackingBound = false;
  private cachedCatalogCursorRev = 0;
  private cachedDbEpochId = '';

  constructor(keyring: TelePortClientKeyring = TelePortKeyring) {
    this.keyring = keyring;
    if (typeof this.keyring.onLiveAppKeyAvailable === 'function') {
      this.keyring.onLiveAppKeyAvailable((ev) => {
        void this.handleLiveAppKeyAvailable(ev).catch(() => null);
      });
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('tp:v1-db-epoch-changed', (ev: Event) => {
        const detail = (ev as CustomEvent<{ newEpoch?: string; previousEpoch?: string }>)?.detail;
        const nextEpoch = String(detail?.newEpoch || '').trim();
        if (!nextEpoch) return;
        void this.handleEpochChangeIfNeeded(nextEpoch)
          .then((didReset) => {
            if (didReset && this.hasDecryptableLiveAppKey()) {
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
    this.catalogMap.clear();
    this.progressMap.clear();
    this.watchlistMap.clear();
    this.lastLocalProgressWriteMs.clear();
    this.progressSyncInFlight.clear();
    this.watchlistSyncInFlight.clear();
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
    const maxPages = 50;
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
    const [catalogRows, progressRows, watchlistRows, savedCursorRev, savedDbEpochId] = await Promise.all([
      this.storage.getAll<DecryptedCatalogEntry>(CATALOG_IDB_STORES.MEDIA_CATALOG),
      this.storage.getAll<WatchProgressRecord>(CATALOG_IDB_STORES.WATCH_PROGRESS),
      this.storage.getAll<WatchlistRecord>(CATALOG_IDB_STORES.WATCHLIST),
      this.getMetaValue<number>('catalog_cursor_rev', 0),
      this.getMetaValue<string>('db_epoch_id', ''),
    ]);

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

    this.progressMap.clear();
    for (const p of progressRows) {
      if (p && p.progress_key) {
        this.progressMap.set(p.progress_key, p);
      }
    }

    this.watchlistMap.clear();
    for (const w of watchlistRows) {
      if (w && w.watchlist_key) {
        this.watchlistMap.set(w.watchlist_key, w);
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
    if (this.isNativeBridgeActive() && nativeStatus?.paired) {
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
    const DELTA_SYNC_BOOT_COOLDOWN_MS = 120_000;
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
    if (key === 'catalog_cursor_rev') {
      const revNum = Number(value || 0);
      this.cachedCatalogCursorRev = Number.isFinite(revNum) && revNum >= 0 ? revNum : 0;
    } else if (key === 'db_epoch_id') {
      this.cachedDbEpochId = String(value || '').trim();
    }
    await this.storage.put<SyncMetaRecord>(CATALOG_IDB_STORES.SYNC_META, {
      key,
      value,
      updated_at: Date.now(),
    });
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
    return {
      norm: normalizeSearchText(joined),
      deNorm: normalizeGermanTranslit(joined),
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
      await Promise.all([
        this.setMetaValue('db_epoch_id', cleanServerEpoch),
        this.setMetaValue('catalog_cursor_rev', 0),
        this.setMetaValue('catalog_cursor_id', ''),
        this.setMetaValue('catalog_etag', ''),
        this.setMetaValue('catalog_sync_incomplete', true),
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
    await Promise.all([
      this.setMetaValue('catalog_cursor_rev', 0),
      this.setMetaValue('catalog_cursor_id', ''),
      this.setMetaValue('catalog_etag', ''),
      this.setMetaValue('catalog_sync_incomplete', true),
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
      await Promise.all([
        this.setMetaValue('catalog_cursor_rev', 0),
        this.setMetaValue('catalog_cursor_id', ''),
        this.setMetaValue('catalog_etag', ''),
        this.setMetaValue('catalog_sync_incomplete', true),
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

    // 3-Stage 0-Worker-R2 & 0-D1 Snapshot Loader:
    // Priority 1: Direct 0-Worker R2 fetch (credentials: 'omit', mode: 'cors') with HKDF obfuscated paths,
    //             Ed25519 manifest signature check against TOFU key, anti-rollback (snapshot_rev > cursorRev),
    //             per-chunk SHA-256 verification, and KeyringMap (v1..vN) 0x02 AES-256-GCM decryption.
    // Priority 2: Silent fallback to existing Workers Static-Assets (/assets/tp-snap-manifest.json) / KV snapshot.
    // Priority 3: Standard D1 Delta-Sync (always runs afterwards from snapshot_rev, or from cursorRev on fallback).
    let snapshotApplied = false;
    const r2BaseOrigin = await resolveR2SnapshotPublicOrigin();
    const isColdStartOrEmpty = cursorRev === 0 || Boolean(opts.forceFull) || this.catalogMap.size === 0;
    const R2_LARGE_LAG_MIN_DELTA = 250;
    const shouldCheckR2Snapshot =
      Boolean(r2BaseOrigin) &&
      this.hasDecryptableLiveAppKey() &&
      typeof fetch === 'function';

    // --- Priority 1: 0-Worker R2 Direct Fetch (0 Worker CPU, 0 D1 Reads) ---
    if (shouldCheckR2Snapshot && r2BaseOrigin) {
      try {
        const pinnedAdminPubKey = this.keyring.getPinnedAdminPubKey();
        const keyringMap =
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
              const revDelta = snapRev - cursorRev;
              const meetsRevThreshold = isR2EpochChange
                ? snapRev > 0
                : isColdStartOrEmpty
                  ? snapRev > cursorRev
                  : revDelta >= R2_LARGE_LAG_MIN_DELTA;
              // Strict Ed25519 verification + Anti-Rollback (snapshot_rev > local cursorRev, or full reset on epoch change)
              if (
                sigValid &&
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
                  if (isR2EpochChange) {
                    await this.handleEpochChangeIfNeeded(r2EpochId);
                    epochResetOccurred = true;
                    cursorRev = 0;
                    cursorId = '';
                    dbEpochId = r2EpochId;
                  }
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
                    const envB64u =
                      rawBytes.byteLength > 0 && rawBytes[0] === 0x02
                        ? bytesToBase64Url(rawBytes)
                        : new TextDecoder().decode(rawBytes).trim();
                    const aadV2 = `v2|catalog_snapshot|part:${cIdx + 1}|${snapKv}|${snapRev}`;
                    const itemsJson = await decryptGcmV2Envelope(
                      envB64u,
                      manifestKeyUsed,
                      aadV2,
                      4096,
                      32 * 1024 * 1024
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
                      this.catalogMap.set(item.media_id, entry);
                      totalUpserted++;
                    }
                    if (chunkUpserts.length > 0) {
                      await this.storage.applyCatalogBatch(chunkUpserts, []);
                    }
                    loadedChunks++;
                    const pct = Math.min(96, Math.round((loadedChunks / chunks.length) * 92));
                    this.emitSyncProgress({
                      active: true,
                      phase: 'decrypting',
                      mode: 'r2_turbo',
                      chunkIndex: loadedChunks,
                      chunkTotal: chunks.length,
                      loadedCount: this.catalogMap.size,
                      upsertedInRun: totalUpserted,
                      currentRev: snapRev,
                      headRev: snapRev,
                      totalEstimate: Number(r2Manifest.total_items || this.catalogMap.size),
                      percent: pct,
                      isInitialSync: true,
                      errorCode: null,
                      kcommitMismatchCount: 0,
                      errorMessage: '',
                    });
                    emitCatalogChunkReady({
                      mode: 'r2_turbo',
                      chunkIndex: loadedChunks,
                      chunkTotal: chunks.length,
                      catalogCount: this.catalogMap.size,
                      upsertedInChunk: chunkUpserts.length,
                      snapshotRev: snapRev,
                    });
                  }
                  // Advance local_catalog_rev ONLY after all chunks are verified & written!
                  cursorRev = snapRev;
                  cursorId = '';
                  if (r2Manifest.db_epoch_id) dbEpochId = String(r2Manifest.db_epoch_id);
                  await Promise.all([
                    this.setMetaValue('catalog_cursor_rev', cursorRev),
                    this.setMetaValue('catalog_cursor_id', ''),
                    dbEpochId ? this.setMetaValue('db_epoch_id', dbEpochId) : Promise.resolve(),
                  ]);
                  snapshotApplied = true;
                }
              }
            }
          } finally {
            manifestKeyUsed?.fill(0);
          }
        }
      } catch (_r2SnapErr) {
        // Silent fallback to Priority 2 (Static Assets / KV) -> Priority 3 (D1 Delta-Sync)
      }
    }

    // --- Priority 2: Silent Static-Assets / KV Snapshot Fallback ---
    if (!snapshotApplied && cursorRev === 0 && this.hasDecryptableLiveAppKey() && typeof fetch === 'function') {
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
            key_version?: number;
            snapshot_revision_id?: number;
            db_epoch_id?: string;
            total_items?: number;
            parts?: Array<{ file: string; sha256: string; item_count: number }>;
          };
          const snapKv = Number(snapManifest?.key_version || 1);
          const snapRev = Number(snapManifest?.snapshot_revision_id || 0);
          const snapParts = Array.isArray(snapManifest?.parts) ? snapManifest.parts : [];
          if (snapManifest?.version === 1 && snapRev > cursorRev && snapParts.length > 0) {
            const snapKeyEntry = this.keyring.getLiveAppKey(snapKv);
            if (snapKeyEntry && snapKeyEntry.keyBytes) {
              const snapKeyCopy = new Uint8Array(snapKeyEntry.keyBytes);
              try {
                let loadedParts = 0;
                for (let pIdx = 0; pIdx < snapParts.length; pIdx++) {
                  const part = snapParts[pIdx];
                  if (!part || !/^tp-snap-\d{4}\.bin$/.test(String(part.file || ''))) {
                    throw new Error('INVALID_SNAPSHOT_PART_FILE');
                  }
                  const partRes =
                    snapSource === 'kv'
                      ? await this.keyring.fetchWithKeyringAuth(
                          `/api/v1/catalog/snapshot/${encodeURIComponent(part.file)}`,
                          { method: 'GET', signal: opts.signal }
                        )
                      : await fetch(`/assets/${encodeURIComponent(part.file)}`, {
                          cache: 'force-cache',
                          signal: opts.signal,
                        });
                  if (!partRes.ok) throw new Error(`SNAPSHOT_PART_HTTP_${partRes.status}`);
                  const rawPartBytes = new Uint8Array(await partRes.arrayBuffer());
                  const expectedSha = String(part.sha256 || '').trim();
                  if (expectedSha) {
                    const digestBytes = await sha256(rawPartBytes);
                    const actualHex = Array.from(digestBytes)
                      .map((b) => b.toString(16).padStart(2, '0'))
                      .join('');
                    const actualB64u = bytesToBase64Url(digestBytes);
                    if (
                      expectedSha.toLowerCase() !== actualHex &&
                      expectedSha !== actualB64u
                    ) {
                      throw new Error(`SNAPSHOT_PART_SHA256_MISMATCH:${part.file}`);
                    }
                  }
                  const envB64u =
                    rawPartBytes.byteLength > 0 && rawPartBytes[0] === 0x02
                      ? bytesToBase64Url(rawPartBytes)
                      : new TextDecoder().decode(rawPartBytes).trim();
                  const aadV2 = `v2|catalog_snapshot|part:${pIdx + 1}|${snapKv}|${snapRev}`;
                  const itemsJson = await decryptGcmV2Envelope(
                    envB64u,
                    snapKeyCopy,
                    aadV2,
                    4096,
                    32 * 1024 * 1024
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
                    snapUpserts.push(entry);
                    this.catalogMap.set(item.media_id, entry);
                    totalUpserted++;
                  }
                  if (snapUpserts.length > 0) {
                    await this.storage.applyCatalogBatch(snapUpserts, []);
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
                cursorRev = snapRev;
                cursorId = '';
                if (snapManifest.db_epoch_id) dbEpochId = String(snapManifest.db_epoch_id);
                await Promise.all([
                  this.setMetaValue('catalog_cursor_rev', cursorRev),
                  this.setMetaValue('catalog_cursor_id', ''),
                  dbEpochId ? this.setMetaValue('db_epoch_id', dbEpochId) : Promise.resolve(),
                ]);
                snapshotApplied = true;
              } finally {
                snapKeyCopy.fill(0);
              }
            }
          }
        }
      } catch (_snapErr) {
        // Snapshot optional — fall back seamlessly to normal D1 Delta-Sync
      }
    }

    const KCOMMIT_MISMATCH_ABORT_THRESHOLD = 5;
    const KCOMMIT_MISMATCH_USER_MESSAGE =
      'Der gelieferte Schlüssel passt nicht zur verschlüsselten Datenbank — bitte im Setup Studio das passende Key-Backup prüfen';
    let finalBlockedByMissingKey = false;
    let finalMissingKeyVersion = 0;
    let kcommitMismatchCount = 0;
    let lastTotalEstimate = 0;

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
            await Promise.all([
              ...(mustResetToZero
                ? [
                    this.setMetaValue('catalog_cursor_rev', 0),
                    this.setMetaValue('catalog_cursor_id', ''),
                  ]
                : []),
              this.setMetaValue('catalog_etag', ''),
            ]);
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
        const serverTotalHint = Number(payload.total_count ?? payload.catalog_total ?? 0);
        if (Number.isFinite(serverTotalHint) && serverTotalHint > 0) {
          lastTotalEstimate = Math.max(lastTotalEstimate, Math.round(serverTotalHint));
        } else if (lastHeadRev > 0) {
          lastTotalEstimate = Math.max(lastTotalEstimate, lastHeadRev);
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

        for (const row of rows) {
          if (!row || !row.media_id) continue;
          const mediaId = String(row.media_id);
          const revId = Number(row.revision_id || 0);
          const kv = Number(row.key_version || 1);
          const isDeleted =
            Number(row.is_deleted) === 1 ||
            row.is_deleted === true ||
            Number(row.deleted_at || 0) > 0;

          // Sync-Cursor-Schutz: Für JEDE Zeile (auch Tombstones) zuerst prüfen, ob ein entschlüsselbarer
          // Live-App-Key für row.key_version vorliegt — sonst Cursor NIEMALS vorrücken!
          const keyBytes = await resolveRowKeyBytes(kv);
          if (!keyBytes) {
            blockedByMissingKey = true;
            missingKeyVersion = kv;
            break;
          }

          let rowProcessedSafely = false;
          if (isDeleted) {
            // Tombstone handling (is_deleted / deleted_at): immediately purge from IndexedDB & RAM
            deletes.push(mediaId);
            allDeletedMediaIds.push(mediaId);
            this.catalogMap.delete(mediaId);
            totalDeleted++;
            rowProcessedSafely = true;
          } else if (typeof row.encrypted_meta_b64u === 'string' && row.encrypted_meta_b64u) {
            nonDeletedEncryptedRows++;
            const rowKeyCopy = keyBytes.slice();
            try {
              const aadV1 = buildCatalogAad(mediaId, kv);
              const aadV2 = buildCatalogAadV2(mediaId, kv, revId);
              const meta = await decryptGcmJsonAuto<CatalogMetaPayload>({
                masterKey: rowKeyCopy,
                envelopeB64u: row.encrypted_meta_b64u,
                aadV2,
                aadV1,
                bucketSize: BUCKET_SIZE_CATALOG,
                maxInflateBytes: INFLATE_MAX_CATALOG_BYTES,
              });
              const quality_badges = extractQualityBadgesFromCatalogMeta(meta);
              const resolvedRowType: MediaType = row.media_type === 'tv' ? 'tv' : 'movie';
              const searchable = this.buildSearchableStrings(meta, resolvedRowType);
              const entry: DecryptedCatalogEntry = {
                media_id: mediaId,
                tmdb_id: Number(row.tmdb_id || 0),
                media_type: resolvedRowType,
                revision_id: revId,
                key_version: kv,
                updated_at: Number(row.updated_at || Date.now()),
                meta,
                quality_badges,
                search_norm: searchable.norm,
                search_de_norm: searchable.deNorm,
                title_norm: searchable.titleNorm,
                orig_title_norm: searchable.origTitleNorm,
                genres_norm: searchable.genresNorm,
                year_str: searchable.yearStr,
              };
              upserts.push(entry);
              this.catalogMap.set(mediaId, entry);
              totalUpserted++;
              rowProcessedSafely = true;
            } catch (decryptErr) {
              decryptFailureCount++;
              const errMsg = String(
                decryptErr instanceof Error ? decryptErr.message : decryptErr || ''
              );
              if (errMsg.includes('GCM_V2_KCOMMIT_MISMATCH')) {
                kcommitMismatchCount++;
                if (kcommitMismatchCount >= KCOMMIT_MISMATCH_ABORT_THRESHOLD) {
                  abortedByKcommitMismatch = true;
                  break;
                }
              }
            } finally {
              rowKeyCopy.fill(0);
            }
          }

          if (
            rowProcessedSafely &&
            (revId > pageCursorRev || (revId === pageCursorRev && mediaId > pageCursorId))
          ) {
            pageCursorRev = revId;
            pageCursorId = mediaId;
          }

          processedInPage++;
          if (processedInPage % 40 === 0 && !abortedByKcommitMismatch) {
            const effectiveTotal = Math.max(this.catalogMap.size, lastTotalEstimate, lastHeadRev);
            const livePct =
              lastHeadRev > 0
                ? Math.min(99, Math.max(2, Math.round((pageCursorRev / lastHeadRev) * 100)))
                : effectiveTotal > 0
                  ? Math.min(99, Math.max(2, Math.round((this.catalogMap.size / effectiveTotal) * 100)))
                  : Math.min(95, Math.max(5, pageIndex * 15));
            this.emitSyncProgress({
              active: true,
              phase: 'decrypting',
              loadedCount: this.catalogMap.size,
              upsertedInRun: totalUpserted,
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

        if (abortedByKcommitMismatch) {
          await Promise.all([
            this.setMetaValue('catalog_etag', ''),
            this.setMetaValue('catalog_sync_incomplete', true),
          ]);
          this.emitSyncProgress({
            active: false,
            phase: 'error',
            loadedCount: this.catalogMap.size,
            upsertedInRun: totalUpserted,
            currentRev: cursorRev,
            headRev: lastHeadRev,
            totalEstimate: Math.max(this.catalogMap.size, lastTotalEstimate, lastHeadRev),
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

        if (upserts.length > 0 || deletes.length > 0) {
          await this.storage.applyCatalogBatch(upserts, deletes);
        }

        cursorRev = pageCursorRev;
        cursorId = pageCursorId;

        if (blockedByMissingKey) {
          finalBlockedByMissingKey = true;
          finalMissingKeyVersion = missingKeyVersion;
          // Nur bis zur letzten erfolgreich entschlüsselten Zeile speichern; Head-ETag verwerfen & als unvollständig markieren!
          await Promise.all([
            this.setMetaValue('catalog_cursor_rev', cursorRev),
            this.setMetaValue('catalog_cursor_id', cursorId),
            this.setMetaValue('catalog_etag', ''),
            this.setMetaValue('catalog_sync_incomplete', true),
          ]);
          this.emitSyncProgress({
            active: false,
            phase: 'waiting_key',
            loadedCount: this.catalogMap.size,
            upsertedInRun: totalUpserted,
            currentRev: cursorRev,
            headRev: lastHeadRev,
            totalEstimate: Math.max(this.catalogMap.size, lastTotalEstimate, lastHeadRev),
            percent: lastHeadRev > 0 ? Math.min(99, Math.round((cursorRev / lastHeadRev) * 100)) : 0,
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

        await Promise.all([
          this.setMetaValue('catalog_cursor_rev', cursorRev),
          this.setMetaValue('catalog_cursor_id', cursorId),
        ]);

        const nextEtag = String(headerEtag || payload.etag || '').trim();
        if (nextEtag && decryptFailureCount === 0) {
          savedEtag = nextEtag;
        }

        pageIndex++;
        const doneNow = !hasMore || rows.length === 0;
        const computedPercent = doneNow
          ? 100
          : lastHeadRev > 0
            ? Math.min(99, Math.max(5, Math.round((cursorRev / lastHeadRev) * 100)))
            : Math.min(95, Math.max(10, pageIndex * 15));

        if (!doneNow) {
          const effectiveTotal = Math.max(this.catalogMap.size, lastTotalEstimate, lastHeadRev);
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
          const finalizeTasks: Promise<void>[] = [
            this.setMetaValue('catalog_sync_incomplete', decryptFailureCount > 0),
          ];
          if (decryptFailureCount === 0) {
            finalizeTasks.push(this.setMetaValue('last_delta_sync_at', Date.now()));
          }
          if (canonicalHeadEtag && decryptFailureCount === 0) {
            savedEtag = canonicalHeadEtag;
            finalizeTasks.push(this.setMetaValue('catalog_etag', canonicalHeadEtag));
          }
          this.workerReachable = true;
          await Promise.all(finalizeTasks);
          break;
        }
      }

      if (!finalBlockedByMissingKey) {
        this.emitSyncProgress({
          active: false,
          phase: 'done',
          loadedCount: this.catalogMap.size,
          upsertedInRun: totalUpserted,
          currentRev: cursorRev,
          headRev: Math.max(lastHeadRev, cursorRev),
          totalEstimate: Math.max(this.catalogMap.size, lastTotalEstimate, lastHeadRev, cursorRev),
          percent: 100,
          isInitialSync,
          errorCode: null,
          kcommitMismatchCount: 0,
          errorMessage: '',
        });
      }

      const finalResult: CatalogSyncResult = {
        ok: true,
        offline: false,
        notModified: false,
        epochReset: epochResetOccurred,
        dbEpochId,
        upserted: totalUpserted,
        deleted: totalDeleted,
        deletedMediaIds: allDeletedMediaIds,
        totalLocal: this.catalogMap.size,
        cursorRev,
        cursorId,
        blockedByMissingKey: finalBlockedByMissingKey || undefined,
        missingKeyVersion: finalMissingKeyVersion || undefined,
        incomplete: finalBlockedByMissingKey || undefined,
        headRev: lastHeadRev || cursorRev,
      };
      if (
        totalUpserted > 0 ||
        totalDeleted > 0 ||
        epochResetOccurred ||
        opts.forceFull ||
        finalBlockedByMissingKey
      ) {
        this.dispatchCatalogSyncedEvent(finalResult);
      }
      return finalResult;
    } catch (err) {
      this.workerReachable = false;
      const r2AppliedOffline = snapshotApplied && totalUpserted > 0;
      this.emitSyncProgress({
        active: false,
        phase: r2AppliedOffline ? 'done' : 'offline',
        loadedCount: this.catalogMap.size,
        upsertedInRun: totalUpserted,
        currentRev: cursorRev,
        headRev: Math.max(lastHeadRev, cursorRev),
        percent: r2AppliedOffline ? 100 : 0,
        isInitialSync,
      });
      const offlineResult: CatalogSyncResult = {
        ok: true,
        offline: true,
        notModified: false,
        epochReset: epochResetOccurred,
        dbEpochId,
        upserted: totalUpserted,
        deleted: totalDeleted,
        totalLocal: this.catalogMap.size,
        cursorRev,
        cursorId,
        headRev: Math.max(lastHeadRev, cursorRev),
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

    const scored: Array<{ entry: DecryptedCatalogEntry; score: number }> = [];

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
        scored.push({ entry, score: Number(entry.updated_at || 0) });
        continue;
      }

      const yearStr = entry.year_str || '';
      const titleNorm = entry.title_norm || '';
      const origTitleNorm = entry.orig_title_norm || '';
      const typeToken = entry.media_type === 'tv' ? ' serie serien tv show' : ' film filme movie spielfilm';
      const searchBase = entry.search_norm || '';
      const searchDeBase = entry.search_de_norm || '';

      let matchesNfkd = true;
      for (let i = 0; i < qTokens.length; i++) {
        const t = qTokens[i];
        if (!searchBase.includes(t) && !(yearStr && yearStr === t) && !typeToken.includes(t)) {
          matchesNfkd = false;
          break;
        }
      }

      let matchesDe = false;
      if (!matchesNfkd && qDeTokens.length > 0) {
        matchesDe = true;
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

      let score = 10;
      if (titleNorm === qNorm || (origTitleNorm && origTitleNorm === qNorm)) score += 1000;
      else if (titleNorm.startsWith(qNorm) || (origTitleNorm && origTitleNorm.startsWith(qNorm))) score += 500;
      else if (titleNorm.includes(qNorm) || (origTitleNorm && origTitleNorm.includes(qNorm))) score += 250;
      else if (yearStr && yearStr === qNorm) score += 200;
      else if (entry.genres_norm && entry.genres_norm.includes(qNorm)) score += 160;
      else if (searchBase.includes(qNorm)) score += 120;
      else if (matchesDe) score += 80;
      score += Math.min(10, Number(entry.meta.vote_average || 0));

      scored.push({ entry, score });
    }

    scored.sort((a, b) => b.score - a.score);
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

    const qs = new URLSearchParams({
      season: String(normSeason),
      episode: String(normEpisode),
    });
    const url = `/api/media/${encodeURIComponent(cleanMediaId)}/sources?${qs.toString()}`;

    const res = await executeWithExponentialBackoff(() =>
      this.keyring.fetchWithKeyringAuth(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      })
    );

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

    for (const row of candidateRows) {
      const encryptedB64u = String(row.encrypted_sources_b64u || '').trim();
      if (!encryptedB64u) continue;
      const kv = Number(row.key_version || this.keyring.getHighestSeenKeyVersion() || 1);
      const revId = Number(row.revision_id || 0);
      const rowMediaId = String(row.media_id || cleanMediaId);
      const rowSeason = Number(row.season ?? normSeason);
      const rowEpisode = Number(row.episode ?? normEpisode);

      try {
        let keyBytes: Uint8Array;
        try {
          keyBytes = this.keyring.getLiveAppKey(kv).keyBytes;
        } catch (_missingKey) {
          await this.keyring.refreshSelfEnvelopes({ force: true });
          keyBytes = this.keyring.getLiveAppKey(kv).keyBytes;
        }

        const aadIdCandidates: string[] = [rowMediaId];
        const canonicalRowId = canonicalizeMediaId(rowMediaId);
        const legacyRowId = getLegacySeriesAliasMediaId(canonicalRowId);
        if (canonicalRowId && !aadIdCandidates.includes(canonicalRowId)) aadIdCandidates.push(canonicalRowId);
        if (legacyRowId && !aadIdCandidates.includes(legacyRowId)) aadIdCandidates.push(legacyRowId);
        if (cleanMediaId && !aadIdCandidates.includes(cleanMediaId)) aadIdCandidates.push(cleanMediaId);

        let manifest: DecryptedSourcesManifest | null = null;
        let decryptErr: unknown = null;
        for (const aadMediaId of aadIdCandidates) {
          try {
            const aadV1 = buildSourcesAad(aadMediaId, rowSeason, rowEpisode, kv);
            const aadV2 = buildSourcesAadV2(aadMediaId, rowSeason, rowEpisode, kv, revId);
            manifest = await decryptGcmJsonAuto<DecryptedSourcesManifest>({
              masterKey: keyBytes,
              envelopeB64u: encryptedB64u,
              aadV2,
              aadV1,
              bucketSize: BUCKET_SIZE_CATALOG,
              maxInflateBytes: INFLATE_MAX_CATALOG_BYTES,
            });
            break;
          } catch (e) {
            decryptErr = e;
          }
        }
        if (!manifest) {
          throw decryptErr || new Error('Entschlüsselung fehlgeschlagen.');
        }

        if (!firstManifest) {
          firstManifest = manifest;
          primaryMediaId = rowMediaId;
          primarySeason = rowSeason;
          primaryEpisode = rowEpisode;
          primaryRevId = revId;
          primaryKv = kv;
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
      } catch (decErr) {
        lastDecErr = decErr;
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
    await this.init();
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

    // Pre-encrypt envelope in background for instant keepalive flushes on pagehide/visibilitychange
    if (this.keyring.hasUserPrivateKey() && this.keyring.getMeta().user_hash) {
      try {
        const kv = this.keyring.getHighestSeenKeyVersion() || 1;
        const nextRev = Number(record.revision_id || 0) + 1;
        const aadV2 = buildProgressAadV2(
          this.keyring.getMeta().user_hash,
          profileId,
          mediaId,
          season,
          episode,
          kv,
          nextRev
        );
        record.pending_encrypted_b64u = await encryptGcmJsonV2(
          this.keyring.getUserPrivateKey(),
          statePayload,
          aadV2,
          BUCKET_SIZE_USER_STATE
        );
        record.pending_key_version = kv;
        record.pending_revision_id = nextRev;
      } catch (_encErr) {
        // Will encrypt on demand during sync
      }
    }

    this.progressMap.set(progressKey, record);
    await this.storage.put<WatchProgressRecord>(CATALOG_IDB_STORES.WATCH_PROGRESS, record);
    if (existingLegacy && legacyKey && existingLegacy.revision_id === 0) {
      this.progressMap.delete(legacyKey);
      await this.storage.delete(CATALOG_IDB_STORES.WATCH_PROGRESS, legacyKey);
    }
    this.emitProgressUpdatedEvent();
    return record;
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
    if (this.workerReachable === false || this.isLocalZeroWorkerEnvironment()) return;
    if (!this.keyring.hasUserPrivateKey() || !this.keyring.getMeta().user_hash) return;

    for (const rec of this.progressMap.values()) {
      if (!rec.dirty) continue;
      const expectedNextRev = Number(rec.revision_id || 0) + 1;
      if (
        rec.pending_encrypted_b64u &&
        rec.pending_key_version &&
        rec.pending_revision_id === expectedNextRev
      ) {
        const body = JSON.stringify({
          profile_id: rec.profile_id,
          media_id: rec.media_id,
          season: rec.season,
          episode: rec.episode,
          base_revision_id: rec.revision_id,
          expected_revision_id: rec.revision_id,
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
          void fetch('/api/user/progress', {
            method: 'POST',
            headers: progressHeaders,
            body,
            keepalive: true,
          }).catch(() => {});
        } catch (_e) {}
      } else {
        void this.syncSingleWatchProgressRecord(rec, { keepalive: true }).catch(() => {});
      }
    }

    for (const wl of this.watchlistMap.values()) {
      if (!wl.dirty) continue;
      const expectedNextRev = Number(wl.revision_id || 0) + 1;
      if (
        wl.pending_encrypted_b64u &&
        wl.pending_key_version &&
        wl.pending_revision_id === expectedNextRev
      ) {
        const body = JSON.stringify({
          profile_id: wl.profile_id,
          media_id: wl.media_id,
          base_revision_id: wl.revision_id,
          expected_revision_id: wl.revision_id,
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
          void fetch('/api/user/watchlist', {
            method: 'POST',
            headers: watchlistHeaders,
            body,
            keepalive: true,
          }).catch(() => {});
        } catch (_e) {}
      } else {
        void this.syncSingleWatchlistRecord(wl, { keepalive: true }).catch(() => {});
      }
    }
  }

  public async flushDirtyWatchProgress(opts: { keepalive?: boolean } = {}): Promise<void> {
    await this.init();
    if (this.workerReachable === false || this.isLocalZeroWorkerEnvironment()) return;
    if (!this.keyring.hasUserPrivateKey() || !this.keyring.getMeta().user_hash) return;

    const dirtyList = Array.from(this.progressMap.values()).filter((r) => r.dirty);
    for (const rec of dirtyList) {
      await this.syncSingleWatchProgressRecord(rec, opts).catch(() => {});
    }
  }

  private async syncSingleWatchProgressRecord(
    record: WatchProgressRecord,
    opts: { keepalive?: boolean } = {},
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
      const runPromise = this._executeSingleWatchProgressSync(record, opts, 0);
      this.progressSyncInFlight.set(record.progress_key, runPromise);
      try {
        return await runPromise;
      } finally {
        if (this.progressSyncInFlight.get(record.progress_key) === runPromise) {
          this.progressSyncInFlight.delete(record.progress_key);
        }
      }
    }
    return this._executeSingleWatchProgressSync(record, opts, conflictDepth);
  }

  private async _executeSingleWatchProgressSync(
    record: WatchProgressRecord,
    opts: { keepalive?: boolean } = {},
    conflictDepth = 0
  ): Promise<boolean> {
    const userHash = this.keyring.getMeta().user_hash;
    if (!userHash || !this.keyring.hasUserPrivateKey()) return false;

    const currentRecord = this.progressMap.get(record.progress_key) || record;
    const sentUpdatedAt = Number(currentRecord.updated_at || currentRecord.state.updated_at || 0);
    const sentRevisionId = Number(currentRecord.revision_id || 0);
    const sentStateSnapshot: WatchProgressPayload = { ...currentRecord.state };

    const userKey = this.keyring.getUserPrivateKey();
    const kv = Math.max(this.keyring.getHighestSeenKeyVersion() || 1, currentRecord.key_version || 1);
    const nextRevisionId = sentRevisionId + 1;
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
      server_row?: {
        revision_id: number;
        key_version: number;
        encrypted_state_b64u: string;
        updated_at: number;
      };
    } | null;

    if (res.ok && data && data.ok !== false) {
      const newRevisionId = Number(data.revision_id ?? sentRevisionId + 1);
      const latest = this.progressMap.get(currentRecord.progress_key);
      if (latest && Number(latest.updated_at || 0) > sentUpdatedAt) {
        // Während des Netzwerklaufs wurde lokal ein neuerer Fortschritt gespeichert -> niemals überschreiben!
        latest.revision_id = Math.max(latest.revision_id, newRevisionId);
        latest.dirty = true;
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        this.progressMap.set(latest.progress_key, latest);
        await this.storage.put(CATALOG_IDB_STORES.WATCH_PROGRESS, latest);
        if (!opts.keepalive && conflictDepth < 2) {
          latest.idempotency_key = generateIdempotencyKey();
          return this._executeSingleWatchProgressSync(latest, opts, conflictDepth + 1);
        }
        return true;
      }
      const target = latest || currentRecord;
      target.revision_id = Math.max(target.revision_id, newRevisionId);
      target.key_version = kv;
      target.dirty = false;
      target.pending_encrypted_b64u = undefined;
      target.pending_key_version = undefined;
      target.pending_revision_id = undefined;
      this.progressMap.set(target.progress_key, target);
      await this.storage.put(CATALOG_IDB_STORES.WATCH_PROGRESS, target);
      return true;
    }

    // 409 KEY_VERSION_STALE -> Refresh envelopes and re-encrypt with updated key_version + AAD
    if (res.status === 409 && data?.error === 'KEY_VERSION_STALE' && conflictDepth < 2) {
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
    if (res.status === 409 && data?.error === 'VERSION_CONFLICT' && conflictDepth < 2) {
      const latest = this.progressMap.get(currentRecord.progress_key) || currentRecord;
      const serverRow = data.server_row;
      if (serverRow && serverRow.encrypted_state_b64u) {
        try {
          const srvKv = Number(serverRow.key_version || 1);
          const srvRev = Number(serverRow.revision_id || 0);
          const srvAadV1 = buildProgressAad(
            userHash,
            latest.profile_id,
            latest.media_id,
            latest.season,
            latest.episode,
            srvKv
          );
          const srvAadV2 = buildProgressAadV2(
            userHash,
            latest.profile_id,
            latest.media_id,
            latest.season,
            latest.episode,
            srvKv,
            srvRev
          );
          const serverState = await decryptGcmJsonAuto<WatchProgressPayload>({
            masterKey: userKey,
            envelopeB64u: serverRow.encrypted_state_b64u,
            aadV2: srvAadV2,
            aadV1: srvAadV1,
            bucketSize: BUCKET_SIZE_USER_STATE,
            maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
          });
          const serverTs = Number(serverState.updated_at || serverRow.updated_at || 0);
          const latestAfterDecrypt = this.progressMap.get(currentRecord.progress_key) || latest;
          const localTs = Math.max(
            sentUpdatedAt,
            Number(latestAfterDecrypt.state.updated_at || latestAfterDecrypt.updated_at || 0)
          );

          if (serverTs >= localTs) {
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
          return this._executeSingleWatchProgressSync(latestAfterDecrypt, opts, conflictDepth + 1);
        } catch (_mergeErr) {
          return false;
        }
      } else if (typeof data.server_revision_id === 'number') {
        latest.revision_id = data.server_revision_id;
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        latest.idempotency_key = generateIdempotencyKey();
        return this._executeSingleWatchProgressSync(latest, opts, conflictDepth + 1);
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
    await this.init();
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

    if (this.keyring.hasUserPrivateKey() && this.keyring.getMeta().user_hash) {
      try {
        const kv = this.keyring.getHighestSeenKeyVersion() || 1;
        const nextRev = Number(record.revision_id || 0) + 1;
        const aadV2 = buildWatchlistAadV2(
          this.keyring.getMeta().user_hash,
          profileId,
          mediaId,
          kv,
          nextRev
        );
        record.pending_encrypted_b64u = await encryptGcmJsonV2(
          this.keyring.getUserPrivateKey(),
          mergedItem,
          aadV2,
          BUCKET_SIZE_USER_STATE
        );
        record.pending_key_version = kv;
        record.pending_revision_id = nextRev;
      } catch (_encErr) {}
    }

    this.watchlistMap.set(key, record);
    await this.storage.put<WatchlistRecord>(CATALOG_IDB_STORES.WATCHLIST, record);

    if (existingLegacy && legacyKey && existingLegacy.revision_id === 0) {
      this.watchlistMap.delete(legacyKey);
      await this.storage.delete(CATALOG_IDB_STORES.WATCHLIST, legacyKey);
    }

    this.emitWatchlistUpdatedEvent();

    if (syncNow && this.workerReachable !== false && !this.isLocalZeroWorkerEnvironment()) {
      void this.syncSingleWatchlistRecord(record).catch(() => {});
    }
    return record;
  }

  public async toggleWatchlistItem(
    mediaId: string,
    itemMeta: Partial<WatchlistItemPayload> = {},
    profileId = 'default'
  ): Promise<{ saved: boolean; record: WatchlistRecord }> {
    await this.init();
    const canonicalId = canonicalizeMediaId(mediaId);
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
    opts: { keepalive?: boolean } = {},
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
      const runPromise = this._executeSingleWatchlistSync(record, opts, 0);
      this.watchlistSyncInFlight.set(record.watchlist_key, runPromise);
      try {
        return await runPromise;
      } finally {
        if (this.watchlistSyncInFlight.get(record.watchlist_key) === runPromise) {
          this.watchlistSyncInFlight.delete(record.watchlist_key);
        }
      }
    }
    return this._executeSingleWatchlistSync(record, opts, conflictDepth);
  }

  private async _executeSingleWatchlistSync(
    record: WatchlistRecord,
    opts: { keepalive?: boolean } = {},
    conflictDepth = 0
  ): Promise<boolean> {
    const userHash = this.keyring.getMeta().user_hash;
    if (!userHash || !this.keyring.hasUserPrivateKey()) return false;

    const currentRecord = this.watchlistMap.get(record.watchlist_key) || record;
    const sentUpdatedAt = Number(currentRecord.updated_at || currentRecord.item.updated_at || 0);
    const sentRevisionId = Number(currentRecord.revision_id || 0);
    const sentIsDeleted = currentRecord.is_deleted;
    const sentItemSnapshot: WatchlistItemPayload = { ...currentRecord.item };

    const userKey = this.keyring.getUserPrivateKey();
    const kv = Math.max(this.keyring.getHighestSeenKeyVersion() || 1, currentRecord.key_version || 1);
    const nextRevisionId = sentRevisionId + 1;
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
      server_row?: {
        revision_id: number;
        key_version: number;
        is_deleted: number | boolean;
        encrypted_item_b64u: string;
        updated_at: number;
      };
    } | null;

    if (res.ok && data && data.ok !== false) {
      const newRevisionId = Number(data.revision_id ?? sentRevisionId + 1);
      const latest = this.watchlistMap.get(currentRecord.watchlist_key);
      if (latest && Number(latest.updated_at || 0) > sentUpdatedAt) {
        // Während des Netzwerklaufs wurde lokal ein neuerer Watchlist-Stand gespeichert -> niemals überschreiben!
        latest.revision_id = Math.max(latest.revision_id, newRevisionId);
        latest.dirty = true;
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        this.watchlistMap.set(latest.watchlist_key, latest);
        await this.storage.put(CATALOG_IDB_STORES.WATCHLIST, latest);
        if (!opts.keepalive && conflictDepth < 2) {
          latest.idempotency_key = generateIdempotencyKey();
          return this._executeSingleWatchlistSync(latest, opts, conflictDepth + 1);
        }
        return true;
      }
      const target = latest || currentRecord;
      target.revision_id = Math.max(target.revision_id, newRevisionId);
      target.key_version = kv;
      target.dirty = false;
      target.pending_encrypted_b64u = undefined;
      target.pending_key_version = undefined;
      target.pending_revision_id = undefined;
      this.watchlistMap.set(target.watchlist_key, target);
      await this.storage.put(CATALOG_IDB_STORES.WATCHLIST, target);
      return true;
    }

    // 409 KEY_VERSION_STALE -> Refresh envelopes and re-encrypt with updated key_version + AAD
    if (res.status === 409 && data?.error === 'KEY_VERSION_STALE' && conflictDepth < 2) {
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
    if (res.status === 409 && data?.error === 'VERSION_CONFLICT' && conflictDepth < 2) {
      const latest = this.watchlistMap.get(currentRecord.watchlist_key) || currentRecord;
      const serverRow = data.server_row;
      if (serverRow && serverRow.encrypted_item_b64u) {
        try {
          const srvKv = Number(serverRow.key_version || 1);
          const srvRev = Number(serverRow.revision_id || 0);
          const srvAadV1 = buildWatchlistAad(
            userHash,
            latest.profile_id,
            latest.media_id,
            srvKv
          );
          const srvAadV2 = buildWatchlistAadV2(
            userHash,
            latest.profile_id,
            latest.media_id,
            srvKv,
            srvRev
          );
          const serverItem = await decryptGcmJsonAuto<WatchlistItemPayload>({
            masterKey: userKey,
            envelopeB64u: serverRow.encrypted_item_b64u,
            aadV2: srvAadV2,
            aadV1: srvAadV1,
            bucketSize: BUCKET_SIZE_USER_STATE,
            maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
          });
          const serverTs = Number(serverItem.updated_at || serverRow.updated_at || 0);
          const latestAfterDecrypt = this.watchlistMap.get(currentRecord.watchlist_key) || latest;
          const localTs = Math.max(
            sentUpdatedAt,
            Number(latestAfterDecrypt.item.updated_at || latestAfterDecrypt.updated_at || 0)
          );

          if (serverTs >= localTs) {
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
          return this._executeSingleWatchlistSync(latestAfterDecrypt, opts, conflictDepth + 1);
        } catch (_mergeErr) {
          return false;
        }
      } else if (typeof data.server_revision_id === 'number') {
        latest.revision_id = data.server_revision_id;
        latest.pending_encrypted_b64u = undefined;
        latest.pending_key_version = undefined;
        latest.pending_revision_id = undefined;
        latest.idempotency_key = generateIdempotencyKey();
        return this._executeSingleWatchlistSync(latest, opts, conflictDepth + 1);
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
    if (this.userStateSyncedOnce && !force) {
      return { ok: true, progressMerged: 0, watchlistMerged: 0 };
    }
    const userHash = this.keyring.getMeta().user_hash;
    if (!userHash || !this.keyring.hasUserPrivateKey()) {
      return { ok: false, progressMerged: 0, watchlistMerged: 0 };
    }

    const savedStateUserHash = String(await this.getMetaValue<string>('user_state_user_hash', '')).trim();
    let cursorRev = Number(await this.getMetaValue<number>('user_state_cursor_rev', 0));
    let savedEtag = String(await this.getMetaValue<string>('user_state_etag', ''));

    // Account switch guard: never bleed watch_progress/watchlist or cursors across different user_hash accounts.
    if (savedStateUserHash && savedStateUserHash !== userHash) {
      this.progressMap.clear();
      this.watchlistMap.clear();
      this.lastLocalProgressWriteMs.clear();
      await this.storage.clearUserStateOnly();
      cursorRev = 0;
      savedEtag = '';
      await this.setMetaValue('user_state_cursor_rev', 0);
      await this.setMetaValue('user_state_etag', '');
      await this.setMetaValue('user_state_user_hash', userHash);
      this.emitProgressUpdatedEvent();
      this.emitWatchlistUpdatedEvent();
    } else if (!savedStateUserHash) {
      await this.setMetaValue('user_state_user_hash', userHash);
    }

    // Fresh pairing / empty local state guard: if forced while local progress & watchlist are empty,
    // bypass any stale cursor/ETag so the complete Android/server state is guaranteed to be downloaded.
    if (force && this.progressMap.size === 0 && this.watchlistMap.size === 0) {
      cursorRev = 0;
      savedEtag = '';
    }

    const res = await executeWithExponentialBackoff(() =>
      this.keyring.fetchWithKeyringAuth(
        `/api/user/state?since_revision=${encodeURIComponent(String(cursorRev))}&cursor_rev=${encodeURIComponent(String(cursorRev))}`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            ...(savedEtag ? { 'If-None-Match': savedEtag } : {}),
          },
        }
      )
    );

    if (res.status === 304) {
      this.userStateSyncedOnce = true;
      return { ok: true, progressMerged: 0, watchlistMerged: 0 };
    }
    if (!res.ok) {
      return { ok: false, progressMerged: 0, watchlistMerged: 0 };
    }

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      latest_revision_id?: number;
      cursor_rev?: number;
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
      return { ok: false, progressMerged: 0, watchlistMerged: 0 };
    }

    const userKey = this.keyring.getUserPrivateKey();
    let maxRev = cursorRev;
    let progressMerged = 0;
    let watchlistMerged = 0;

    const progressRows = Array.isArray(data.watch_progress)
      ? data.watch_progress
      : Array.isArray(data.progress)
        ? data.progress
        : [];

    for (const row of progressRows) {
      if (!row || !row.media_id || !row.encrypted_state_b64u) continue;
      const profileId = String(row.profile_id || 'default');
      const season = Number(row.season || 0);
      const episode = Number(row.episode || 0);
      const kv = Number(row.key_version || 1);
      const revId = Number(row.revision_id || 0);
      if (revId > maxRev) maxRev = revId;

      try {
        const aadV1 = buildProgressAad(userHash, profileId, row.media_id, season, episode, kv);
        const aadV2 = buildProgressAadV2(
          userHash,
          profileId,
          row.media_id,
          season,
          episode,
          kv,
          revId
        );
        const decrypted = await decryptGcmJsonAuto<WatchProgressPayload>({
          masterKey: userKey,
          envelopeB64u: row.encrypted_state_b64u,
          aadV2,
          aadV1,
          bucketSize: BUCKET_SIZE_USER_STATE,
          maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
        });
        const key = makeProgressKey(profileId, row.media_id, season, episode);
        const local = this.progressMap.get(key);
        const srvTs = Number(decrypted.updated_at || row.updated_at || 0);

        const shouldApplyServerProgress =
          !local ||
          (local.dirty
            ? srvTs >= local.updated_at
            : srvTs > local.updated_at || revId > local.revision_id);

        if (shouldApplyServerProgress) {
          const merged: WatchProgressRecord = {
            progress_key: key,
            profile_id: profileId,
            media_id: row.media_id,
            season,
            episode,
            revision_id: revId,
            key_version: kv,
            updated_at: srvTs,
            state: decrypted,
            dirty: false,
            idempotency_key: '',
          };
          this.progressMap.set(key, merged);
          await this.storage.put(CATALOG_IDB_STORES.WATCH_PROGRESS, merged);
          progressMerged++;
        } else if (local && local.dirty) {
          // Local dirty record is newer: rebase its revision_id for next flush
          local.revision_id = Math.max(local.revision_id, revId);
          await this.storage.put(CATALOG_IDB_STORES.WATCH_PROGRESS, local);
        }
      } catch (_decErr) {}
    }

    const watchlistRows = Array.isArray(data.watchlist) ? data.watchlist : [];
    for (const row of watchlistRows) {
      if (!row || !row.media_id) continue;
      const isDel: 0 | 1 = Number(row.is_deleted) === 1 || row.is_deleted === true ? 1 : 0;
      if (!row.encrypted_item_b64u && isDel !== 1) continue;
      const profileId = String(row.profile_id || 'default');
      const kv = Number(row.key_version || 1);
      const revId = Number(row.revision_id || 0);
      if (revId > maxRev) maxRev = revId;

      try {
        const key = makeWatchlistKey(profileId, row.media_id);
        const local = this.watchlistMap.get(key);
        let decrypted: WatchlistItemPayload;
        if (row.encrypted_item_b64u) {
          const aadV1 = buildWatchlistAad(userHash, profileId, row.media_id, kv);
          const aadV2 = buildWatchlistAadV2(userHash, profileId, row.media_id, kv, revId);
          decrypted = await decryptGcmJsonAuto<WatchlistItemPayload>({
            masterKey: userKey,
            envelopeB64u: row.encrypted_item_b64u,
            aadV2,
            aadV1,
            bucketSize: BUCKET_SIZE_USER_STATE,
            maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
          });
        } else {
          const fallbackTs = Number(row.updated_at || Date.now());
          const parsedTmdbId = Number(String(row.media_id).replace(/^(?:m|s|tv)_/i, '') || 0);
          decrypted = local?.item
            ? { ...local.item, updated_at: fallbackTs }
            : {
                title: '',
                media_type:
                  String(row.media_id).startsWith('tv_') || String(row.media_id).startsWith('s_')
                    ? 'tv'
                    : 'movie',
                tmdb_id: parsedTmdbId > 0 ? parsedTmdbId : undefined,
                added_at: fallbackTs,
                updated_at: fallbackTs,
              };
        }
        const srvTs = Number(decrypted.updated_at || row.updated_at || 0);

        const shouldApplyServerWatchlist =
          !local ||
          (local.dirty
            ? srvTs >= local.updated_at
            : srvTs > local.updated_at || revId > local.revision_id);

        if (shouldApplyServerWatchlist) {
          const merged: WatchlistRecord = {
            watchlist_key: key,
            profile_id: profileId,
            media_id: row.media_id,
            revision_id: revId,
            key_version: kv,
            is_deleted: isDel,
            updated_at: srvTs,
            item: decrypted,
            dirty: false,
            idempotency_key: '',
          };
          this.watchlistMap.set(key, merged);
          await this.storage.put(CATALOG_IDB_STORES.WATCHLIST, merged);
          watchlistMerged++;
        } else if (local && local.dirty) {
          local.revision_id = Math.max(local.revision_id, revId);
          await this.storage.put(CATALOG_IDB_STORES.WATCHLIST, local);
        }
      } catch (_decErr) {}
    }

    const nextCursor = Number(data.latest_revision_id ?? data.cursor_rev ?? maxRev);
    await this.setMetaValue('user_state_user_hash', userHash);
    await this.setMetaValue('user_state_cursor_rev', Math.max(cursorRev, nextCursor));
    const etag = res.headers.get('ETag');
    if (etag) {
      await this.setMetaValue('user_state_etag', etag);
    }

    this.userStateSyncedOnce = true;
    if (progressMerged > 0) {
      this.emitProgressUpdatedEvent();
    }
    if (watchlistMerged > 0) {
      this.emitWatchlistUpdatedEvent();
    }
    return { ok: true, progressMerged, watchlistMerged };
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
