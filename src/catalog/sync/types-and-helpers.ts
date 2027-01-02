import {
  bytesToBase64Url,
  randomBytes,
} from '../../crypto/teleport-crypto';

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
export const IOS_BANNER_DISMISSED_KEY = 'tp_v1_ios_7d_hint_dismissed';
export const LAST_FOCUS_STORAGE_KEY = 'tp_v1_last_focus_hint';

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
  getLocalCatalogSortedPage?: (
    mediaType: string,
    sortMode: string,
    limit: number,
    offset: number
  ) => string;
  getLocalCatalogCount?: (mediaType: string) => number;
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

export type CatalogSourceKind =
  | 'local_fresh'
  | 'r2_snapshot'
  | 'kv_snapshot'
  | 'static_assets'
  | 'd1_delta'
  | 'local_offline';

export interface TmdbSyncConfig {
  session_id: string;
  account_id: number;
  username: string;
  last_sync_at?: number;
}

export interface TelegramSyncPostConfig {
  enabled: boolean;
  mode: 'bot_chat' | 'custom_chat';
  target_chat_id: string;
  message_id?: number;
  rev?: number;
  last_sync_at?: number;
  format?: 'text' | 'document';
  last_state_digest?: string;
}

export interface CatalogSyncResult {
  ok: boolean;
  offline: boolean;
  notModified: boolean;
  epochReset: boolean;
  dbEpochId: string;
  upserted: number;
  newlyAdded?: number;
  updatedExisting?: number;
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
  catalogSource?: CatalogSourceKind;
  d1Reads?: number;
  upToDateLocal?: boolean;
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

export interface FocusHintSnapshot {
  id: string;
  cardKey: string;
  streamRowKey: string;
  detailKey: string;
  ts: number;
}

// ============================================================================
// 1. 0-Request Umlaut & Diacritics Normalization + Quality Badge Extraction
// ============================================================================

const NON_ASCII_RE = /[^\x00-\x7f]/;
const HAS_GERMAN_UMLAUT_RE = /[äöüßÄÖÜẞ]/;

/**
 * Normalizes text for 0-request local search using canonical NFKD decomposition:
 * `.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()`
 * Matches "Shōgun" <-> "shogun", "Für" <-> "fur", "Ärzte" <-> "arzte".
 */
export function normalizeSearchText(input: string): string {
  const s = String(input || '');
  if (!NON_ASCII_RE.test(s)) {
    return s.toLowerCase().replace(/\s+/g, ' ').trim();
  }
  return s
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
  const s = String(input || '');
  if (!HAS_GERMAN_UMLAUT_RE.test(s)) {
    return normalizeSearchText(s);
  }
  return s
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

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'idk_' + bytesToBase64Url(randomBytes(16));
}

export function makeProgressKey(
  profileId: string,
  mediaId: string,
  season: number,
  episode: number
): string {
  return `${profileId}:${mediaId}:${season}:${episode}`;
}

export function makeWatchlistKey(profileId: string, mediaId: string): string {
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

