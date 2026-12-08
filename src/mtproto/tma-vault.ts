import * as MTKruto from "@mtkruto/browser";

// ============================================================================
// TELEPORT V1 – LAZY MTPROTO BUNDLE (`src/mtproto/tma-vault.ts`)
// Reines Browser-Bundle via @mtkruto/browser (WebSocket + WebCrypto + IndexedDB,
// 0 WASM, 0 Node-Polyfills). NIEMALS statische api_id / api_hash im Bundle!
// ============================================================================

export interface TelePortChunkDescriptor {
  uri: string;
  size: number;
  offset: number;
  sha256?: string;
}

export interface TelePortStreamSource {
  source_id: string;
  zone?: string;
  account_slot?: number;
  delivery_mode?: "bot_bridge" | "direct_mtproto" | string;
  resolution?: string;
  hdr?: string;
  codec?: string;
  languages?: string[];
  dc_id?: number;
  target_replicas?: number;
  stream_enc: "aes-256-ctr" | null;
  stream_key: string | null;
  stream_iv: string | null;
  orig_mime_type: string;
  total_size: number;
  chunks: TelePortChunkDescriptor[];
}

export interface TelePortVaultConfig {
  api_id: number;
  api_hash: string;
  active_bot_username: string;
  serverless_direct_mode?: boolean;
}

export interface RingBufferEntry {
  correlationTag: string;
  localMsgId: number;
  chatId: string | number;
  message: any;
  rawMessage: any;
  fileLocation: InputDocumentLocationInfo | null;
  receivedAt: number;
}

export interface InputDocumentLocationInfo {
  id: bigint | string | number;
  accessHash: bigint | string | number;
  fileReference: Uint8Array;
  dcId: number;
  size: number;
  mimeType: string;
}

interface ResolvedChunkHandle {
  sourceId: string;
  chunkIndex: number;
  uri: string;
  sourceChatId: string;
  sourceMessageId: number;
  mode: "bot_bridge" | "direct_mtproto";
  correlationTag: string | null;
  localMsgId: number;
  peerChatId: string | number;
  location: InputDocumentLocationInfo;
  preloadingNextTriggered: boolean;
  resolvedAt: number;
}

const RING_BUFFER_TTL_MS = 60_000; // 60-Sekunden-Ringpuffer im RAM
const ONE_MB = 1_048_576; // 1 MB harte MTProto-Grenze
const ALIGN_4K = 4096;
const ALLOWED_GETFILE_LIMITS = [524288, 262144, 131072, 65536, 32768, 16384, 8192, 4096] as const;
const DEFAULT_SLICE_LIMIT = 524288; // 512 KB (Teiler von 1048576)
const BLOCK_CACHE_MAX_ENTRIES = 24; // ~12 MB RAM-Block-Cache für nahtlose SW-Range-Probes
const EMERGENCY_PROFILE_STORAGE_KEY = "tp_v1_emergency_vault_profile_enc";
const BOT_PEER_CACHE_STORAGE_KEY = "tp_v1_delivery_bot_peer_cache";

// RAM-Zustand
let _vaultConfig: TelePortVaultConfig | null = null;
let _vaultConfigLoadedAt = 0;
let _mtClient: any = null;
let _mtClientApiSig: string = "";
let _myMtprotoUserId: string = "";
let _connectAuthInFlight: Promise<{
  client: any;
  myMtprotoUserId: string;
  config: TelePortVaultConfig;
}> | null = null;
let _cachedBotPeer: {
  ownerUserId?: string;
  username: string;
  id: number | string;
  accessHash?: string;
  inputPeer?: any;
} | null = null;
let _activeTabLockHeld = false;
let _releaseTabLockFn: (() => void) | null = null;
let _tabLockAcquireInFlight: Promise<{ ok: boolean; notice?: string }> | null = null;
let _swBridgeBound = false;
let _activeOverlayCleanupFn: ((releaseLock?: boolean) => Promise<void>) | null = null;
let _playWebStreamSeq = 0;

function normalizeMtkrutoChatId(chatId: string | number | bigint | null | undefined): number | string {
  if (typeof chatId === "bigint") return Number(chatId);
  if (typeof chatId === "number") return chatId;
  const trimmed = String(chatId ?? "").trim();
  if (!trimmed) return "";
  if (/^-?\d+$/.test(trimmed)) {
    const asNum = Number(trimmed);
    if (Number.isSafeInteger(asNum)) return asNum;
  }
  return trimmed.replace(/^@/, "");
}

function resolveMtkrutoDc(dcId: number): string {
  const cleanDc = Number.isInteger(dcId) && dcId >= 1 && dcId <= 5 ? dcId : 2;
  if (typeof (MTKruto as any).getDc === "function") {
    try {
      return (MTKruto as any).getDc(cleanDc);
    } catch (_e) {}
  }
  return String(cleanDc);
}

// 60s-Ringpuffer: Map<correlationTag, Map<chatKey, RingBufferEntry>> (Chat-isoliert gegen Überschreibung)
const _botMessageRingBuffer = new Map<string, Map<string, RingBufferEntry>>();
const _ringBufferWaiters = new Map<string, Array<(entry: RingBufferEntry) => void>>();

// Aktive Streams & aufgelöste Chunks
const _activeStreamSources = new Map<string, TelePortStreamSource>();
const _resolvedChunksMap = new Map<string, Promise<ResolvedChunkHandle>>();
const _resolvedChunksSync = new Map<string, ResolvedChunkHandle>();
const _chunkRefreshInFlight = new Map<string, Promise<ResolvedChunkHandle>>();
const _activeRangeAbortControllers = new Map<string, { ctrl: AbortController; sourceId: string }>();

// Kleiner LRU-Cache für 1-MB-aligned MTProto-Blöcke + In-Flight-Deduplizierung
const _alignedBlockCache = new Map<string, Uint8Array>();
const _inFlightBlockDownloads = new Map<string, Promise<Uint8Array>>();

function putBlockCache(key: string, data: Uint8Array): void {
  if (_alignedBlockCache.has(key)) {
    _alignedBlockCache.delete(key);
  } else if (_alignedBlockCache.size >= BLOCK_CACHE_MAX_ENTRIES) {
    const oldestKey = _alignedBlockCache.keys().next().value;
    if (oldestKey !== undefined) _alignedBlockCache.delete(oldestKey);
  }
  _alignedBlockCache.set(key, data);
}

// ============================================================================
// 1. VORAB-FORMAT-CHECK (`HTMLVideoElement.prototype.canPlayType`)
// ============================================================================
export function checkBrowserCanPlaySource(source: Partial<TelePortStreamSource> | null | undefined): {
  playable: boolean;
  reason?: string;
  notice?: string;
} {
  const REQUIRED_APK_NOTICE =
    "Dieses Audio-/Container-Format (z. B. Dolby AC3/DTS/MKV) benötigt die TelePort Android- / Fire-TV-App";

  if (!source || typeof document === "undefined") {
    return { playable: true };
  }

  const rawMime = String(source.orig_mime_type || "").trim();
  const rawCodec = String(source.codec || "").trim().toLowerCase();
  const lowerMime = rawMime.toLowerCase();

  const probeVideo = document.createElement("video");
  const canPlay = (mimeStr: string): string => {
    try {
      return HTMLVideoElement.prototype.canPlayType.call(probeVideo, mimeStr) || "";
    } catch (_e) {
      return "";
    }
  };

  // Prüfe auf MKV-Container oder explizite AC-3 / E-AC-3 / DTS / HEVC Codecs
  const hasMkv =
    lowerMime.includes("video/x-matroska") ||
    lowerMime.includes("application/x-matroska") ||
    /\bmkv\b/.test(rawCodec);
  if (hasMkv) {
    const mkvSupport = canPlay(rawMime || 'video/x-matroska; codecs="avc1.42E01E, mp4a.40.2"');
    if (!mkvSupport) {
      return { playable: false, reason: "mkv", notice: REQUIRED_APK_NOTICE };
    }
  }

  const hasDts = /\bdts(?:c|e|h|l|-hd|-ma)?\b/i.test( lowerMime + " " + rawCodec );
  if (hasDts) {
    const dtsSupport = canPlay('video/mp4; codecs="dts"') || canPlay('video/mp4; codecs="mp4a.a9"');
    if (!dtsSupport) {
      return { playable: false, reason: "dts", notice: REQUIRED_APK_NOTICE };
    }
  }

  const hasEc3 = /\bec-3\b|\beac3\b|\bdolby\s*digital\s*plus\b/i.test(lowerMime + " " + rawCodec);
  if (hasEc3) {
    const ec3Support = canPlay('video/mp4; codecs="ec-3"');
    if (!ec3Support) {
      return { playable: false, reason: "ec-3", notice: REQUIRED_APK_NOTICE };
    }
  }

  const hasAc3 =
    !hasEc3 && /\bac-3\b|\bac3\b|\bdolby\s+digital\b(?!\s*plus)|\bdolby\s+audio\b/i.test(lowerMime + " " + rawCodec);
  if (hasAc3) {
    const ac3Support = canPlay('video/mp4; codecs="ac-3"');
    if (!ac3Support) {
      return { playable: false, reason: "ac-3", notice: REQUIRED_APK_NOTICE };
    }
  }

  const hasHevc = /\b(?:hevc|h\.?265|x265|hev1|hvc1)\b/i.test(lowerMime + " " + rawCodec);
  if (hasHevc) {
    const hevcMimeToTest =
      lowerMime.includes("hev1") || lowerMime.includes("hvc1")
        ? rawMime
        : 'video/mp4; codecs="hev1.1.6.L93.B0, mp4a.40.2"';
    const hevcAlt = 'video/mp4; codecs="hvc1.1.6.L93.B0, mp4a.40.2"';
    if (!canPlay(hevcMimeToTest) && !canPlay(hevcAlt)) {
      return { playable: false, reason: "hevc", notice: REQUIRED_APK_NOTICE };
    }
  }

  if (rawMime && lowerMime !== "application/octet-stream") {
    const directRes = canPlay(rawMime);
    if (!directRes) {
      return { playable: false, reason: "mime", notice: REQUIRED_APK_NOTICE };
    }
  }

  return { playable: true };
}

// ============================================================================
// 2. 2-TAB-SPERRE (`navigator.locks`) & PERSISTENT STORAGE
// ============================================================================
export async function acquireSingleTabStreamLock(): Promise<{ ok: boolean; notice?: string }> {
  const TAB_CONFLICT_BANNER = "TelePort streamt bereits in einem anderen Browser-Tab";

  try {
    if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.persist === "function") {
      navigator.storage.persist().catch(() => {});
    }
  } catch (_e) {}

  if (_activeTabLockHeld) {
    return { ok: true };
  }

  if (_tabLockAcquireInFlight) {
    return _tabLockAcquireInFlight;
  }

  if (typeof navigator === "undefined" || !navigator.locks || typeof navigator.locks.request !== "function") {
    _activeTabLockHeld = true;
    return { ok: true };
  }

  const acquirePromise = new Promise<{ ok: boolean; notice?: string }>((resolve) => {
    let resolved = false;
    navigator.locks
      .request("teleport-mtproto-active", { ifAvailable: true }, async (lock) => {
        if (lock === null) {
          if (!resolved) {
            resolved = true;
            showTelePortBanner(TAB_CONFLICT_BANNER, "warn");
            resolve({ ok: false, notice: TAB_CONFLICT_BANNER });
          }
          return;
        }
        _activeTabLockHeld = true;
        await new Promise<void>((releaseResolve) => {
          _releaseTabLockFn = () => {
            _activeTabLockHeld = false;
            _releaseTabLockFn = null;
            releaseResolve();
          };
          if (!resolved) {
            resolved = true;
            resolve({ ok: true });
          }
        });
      })
      .catch(() => {
        if (!resolved) {
          resolved = true;
          _activeTabLockHeld = true;
          resolve({ ok: true });
        }
      });
  });

  _tabLockAcquireInFlight = acquirePromise;
  try {
    return await acquirePromise;
  } finally {
    if (_tabLockAcquireInFlight === acquirePromise) {
      _tabLockAcquireInFlight = null;
    }
  }
}

export function releaseSingleTabStreamLock(): void {
  if (_releaseTabLockFn) {
    _releaseTabLockFn();
  }
  _activeTabLockHeld = false;
}

// ============================================================================
// 3. VAULT-CONFIG LADEN (`GET /api/tma/vault/config` + LOKALES NOTFALL-PROFIL)
// ============================================================================
const EMERGENCY_SEED_STORAGE_KEY = "tp_v1_emergency_vault_seed";

function getOrCreateStableEmergencySeed(): string {
  try {
    // 1. Zuerst bereits persistierten Seed laden, damit sich der AES-Key nicht nachträglich ändert,
    //    wenn TelePortKeyring erst später initialisiert wird (Seed-Drift-Schutz).
    const persisted = localStorage.getItem(EMERGENCY_SEED_STORAGE_KEY);
    if (persisted && persisted.trim()) return persisted.trim();

    const win = window as any;
    const keyringDeviceId =
      win.TelePortKeyring && typeof win.TelePortKeyring.getDeviceId === "function"
        ? String(win.TelePortKeyring.getDeviceId() || "").trim()
        : "";
    const existingDeviceId = keyringDeviceId || String(localStorage.getItem("tp_v1_device_id") || "").trim();
    if (existingDeviceId) {
      localStorage.setItem(EMERGENCY_SEED_STORAGE_KEY, existingDeviceId);
      return existingDeviceId;
    }

    const rand = new Uint8Array(24);
    crypto.getRandomValues(rand);
    let hex = "";
    for (let i = 0; i < rand.length; i++) hex += rand[i].toString(16).padStart(2, "0");
    localStorage.setItem(EMERGENCY_SEED_STORAGE_KEY, hex);
    return hex;
  } catch (_e) {
    return "teleport-v1-local-vault";
  }
}

async function deriveLocalEmergencyAesKey(legacySeedOverride?: string): Promise<CryptoKey | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  try {
    const rawSeed = legacySeedOverride ?? getOrCreateStableEmergencySeed();
    const seedBytes = new TextEncoder().encode(String(rawSeed) + "|tp-v1-emergency-vault-config");
    const hashBuf = await crypto.subtle.digest("SHA-256", seedBytes as BufferSource);
    return await crypto.subtle.importKey("raw", hashBuf, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  } catch (_e) {
    return null;
  }
}

export async function saveEmergencyVaultProfileEncrypted(cfg: TelePortVaultConfig): Promise<void> {
  try {
    const key = await deriveLocalEmergencyAesKey();
    if (!key) return;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify(cfg));
    const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, plain as BufferSource);
    const combined = new Uint8Array(12 + cipherBuf.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(cipherBuf), 12);
    let bin = "";
    for (let i = 0; i < combined.length; i++) bin += String.fromCharCode(combined[i]);
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    localStorage.setItem(EMERGENCY_PROFILE_STORAGE_KEY, b64);
  } catch (_e) {}
}

export async function loadEmergencyVaultProfileDecrypted(): Promise<TelePortVaultConfig | null> {
  try {
    const rawB64 = localStorage.getItem(EMERGENCY_PROFILE_STORAGE_KEY);
    if (!rawB64) return null;
    const stdB64 = rawB64.replace(/-/g, "+").replace(/_/g, "/");
    const pad = (4 - (stdB64.length % 4)) % 4;
    const bin = atob(stdB64 + "=".repeat(pad));
    if (bin.length <= 12) return null;
    const raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i) & 0xff;
    const iv = raw.subarray(0, 12);
    const cipher = raw.subarray(12);

    const tryDecryptWith = async (legacySeed?: string): Promise<TelePortVaultConfig | null> => {
      const key = await deriveLocalEmergencyAesKey(legacySeed);
      if (!key) return null;
      const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, cipher as BufferSource);
      const parsed = JSON.parse(new TextDecoder().decode(plainBuf));
      if (parsed && Number(parsed.api_id) > 0 && String(parsed.api_hash || "").trim()) {
        return {
          api_id: Number(parsed.api_id),
          api_hash: String(parsed.api_hash).trim(),
          active_bot_username: String(parsed.active_bot_username || "").replace(/^@/, "").trim(),
          serverless_direct_mode: true
        };
      }
      return null;
    };

    try {
      const primary = await tryDecryptWith();
      if (primary) return primary;
    } catch (_primaryErr) {
      // Abwärtskompatibilität: Ältere Profile wurden ggf. mit Keyring-Device-ID, tp_v1_device_id oder navigator.userAgent verschlüsselt -> migrieren
      const win = window as any;
      const fallbackSeeds: string[] = [];
      const keyringDeviceId =
        win.TelePortKeyring && typeof win.TelePortKeyring.getDeviceId === "function"
          ? String(win.TelePortKeyring.getDeviceId() || "").trim()
          : "";
      if (keyringDeviceId) fallbackSeeds.push(keyringDeviceId);
      const legacyDevId = String(localStorage.getItem("tp_v1_device_id") || "").trim();
      if (legacyDevId && !fallbackSeeds.includes(legacyDevId)) fallbackSeeds.push(legacyDevId);
      if (typeof navigator !== "undefined" && navigator.userAgent && !fallbackSeeds.includes(navigator.userAgent)) {
        fallbackSeeds.push(navigator.userAgent);
      }

      for (const seed of fallbackSeeds) {
        try {
          const migrated = await tryDecryptWith(seed);
          if (migrated) {
            void saveEmergencyVaultProfileEncrypted(migrated);
            return migrated;
          }
        } catch (_fallbackErr) {}
      }
    }
  } catch (_e) {}
  return null;
}

function buildAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  try {
    const win = window as any;
    const token =
      win.__TMA_SESSION_TOKEN__ ||
      localStorage.getItem("tp_v1_session") ||
      localStorage.getItem("tp_v1_session_token") ||
      localStorage.getItem("tma_session_token") ||
      "";
    if (token) headers["Authorization"] = "Bearer " + token;
    const initData = win.Telegram?.WebApp?.initData || "";
    if (initData) headers["X-Telegram-Init-Data"] = initData;
  } catch (_e) {}
  return headers;
}

async function normalizeWorkerHttpResponse(res: Response): Promise<any> {
  const parsed = await res.json().catch(() => null);
  if (res.status === 429) {
    const retrySec = Number(res.headers?.get?.("Retry-After") || 2);
    const retryAfterMs = Number(parsed?.retry_after_ms || Math.max(1000, retrySec * 1000));
    return {
      ...(parsed && typeof parsed === "object" ? parsed : {}),
      ok: false,
      error: parsed?.error || "RATE_LIMITED",
      retry_after_ms: retryAfterMs,
      _httpStatus: 429
    };
  }
  if (parsed && typeof parsed === "object") {
    return { ...parsed, _httpStatus: res.status };
  }
  return res.ok ? { _httpStatus: res.status } : { ok: false, error: `HTTP_${res.status}`, _httpStatus: res.status };
}

async function fetchWorkerJsonWithAuth(
  path: string,
  init: RequestInit = {}
): Promise<any> {
  const win = window as any;
  const mergedHeaders: Record<string, string> = {
    ...buildAuthHeaders(),
    ...((init.headers as Record<string, string>) || {})
  };

  // Bevorzuge TelePortKeyring.fetchWithKeyringAuth (Ed25519 + Session-Refresh + X-Device-Id)
  if (win.TelePortKeyring && typeof win.TelePortKeyring.fetchWithKeyringAuth === "function") {
    try {
      const krRes: Response = await win.TelePortKeyring.fetchWithKeyringAuth(path, {
        ...init,
        headers: mergedHeaders
      });
      return await normalizeWorkerHttpResponse(krRes);
    } catch (krErr: any) {
      // Bei echtem Netzwerk-/Offline- oder Abort-Fehler nicht doppelt über Fallback-Fetch anfragen
      if (krErr instanceof TypeError || krErr?.name === "AbortError") {
        throw krErr;
      }
      // Nur bei Keyring-Laufzeitfehler auf Standard-Fetch zurückfallen
    }
  }

  if (typeof win.apiFetchJson === "function") {
    try {
      return await win.apiFetchJson(path, { ...init, headers: mergedHeaders });
    } catch (apiErr: any) {
      if (apiErr?.httpStatus === 429) {
        return {
          ok: false,
          error: "RATE_LIMITED",
          retry_after_ms: Math.max(1000, Number(apiErr?.retryAfterMs || 2000)),
          _httpStatus: 429
        };
      }
      throw apiErr;
    }
  }

  const httpRes = await fetch(path, {
    ...init,
    headers: mergedHeaders,
    credentials: "same-origin"
  });
  return await normalizeWorkerHttpResponse(httpRes);
}

export async function fetchTelePortVaultConfig(): Promise<TelePortVaultConfig> {
  const EMERGENCY_CONFIG_RETRY_TTL_MS = 30_000;
  if (_vaultConfig && _vaultConfig.api_id > 0 && _vaultConfig.api_hash) {
    if (
      !_vaultConfig.serverless_direct_mode ||
      Date.now() - _vaultConfigLoadedAt < EMERGENCY_CONFIG_RETRY_TTL_MS
    ) {
      return _vaultConfig;
    }
  }

  // 1. Primär: Nach Auth dynamisch von GET /api/tma/vault/config abrufen
  let authRejectionMsg = "";
  try {
    const res = await fetchWorkerJsonWithAuth("/api/tma/vault/config", { method: "GET" });

    if (
      res?._httpStatus === 401 ||
      res?._httpStatus === 403 ||
      res?.error === "UNAUTHORIZED" ||
      res?.error === "FORBIDDEN"
    ) {
      authRejectionMsg = "Sitzung abgelaufen oder nicht angemeldet – bitte Mini-App kurz neu laden.";
    } else {
      const apiId = Number(res?.api_id || res?.apiId || 0);
      const apiHash = String(res?.api_hash || res?.apiHash || "").trim();
      const botUser = String(res?.active_bot_username || res?.activeBotUsername || res?.bot_username || "")
        .replace(/^@/, "")
        .trim();

      if (apiId > 0 && apiHash.length >= 16) {
        _vaultConfig = {
          api_id: apiId,
          api_hash: apiHash,
          active_bot_username: botUser,
          serverless_direct_mode: false
        };
        _vaultConfigLoadedAt = Date.now();
        await saveEmergencyVaultProfileEncrypted(_vaultConfig);
        return _vaultConfig;
      }
    }
  } catch (_netErr) {
    // Worker offline oder lokaler 0-Worker-Betrieb -> Weiter zu Notfall-Profil
  }

  if (authRejectionMsg) {
    showTelePortBanner(authRejectionMsg, "warn");
    throw new Error(authRejectionMsg);
  }

  // 2. Fallback: Lokal verschlüsselt hinterlegtes Notfall-Profil (0-Worker-Direktmodus)
  const emergencyCfg = await loadEmergencyVaultProfileDecrypted();
  if (emergencyCfg && emergencyCfg.api_id > 0 && emergencyCfg.api_hash) {
    _vaultConfig = emergencyCfg;
    _vaultConfigLoadedAt = Date.now();
    return _vaultConfig;
  }

  // 3. Interaktive Notfall-Eingabe falls GUI komplett lokal ohne Worker & ohne gespeichertes Profil gestartet wird
  const manualCfg = await promptEmergencyVaultConfigModalIfNeeded();
  if (manualCfg) {
    _vaultConfig = manualCfg;
    _vaultConfigLoadedAt = Date.now();
    await saveEmergencyVaultProfileEncrypted(manualCfg);
    return _vaultConfig;
  }

  throw new Error("MTProto Vault-Konfiguration (/api/tma/vault/config) nicht erreichbar.");
}

// ============================================================================
// 4. 60-SEKUNDEN-RINGPUFFER IM RAM (`msg.caption` + `rawMessage.message` -> `"tp:"`)
// ============================================================================
function pruneRingBuffer(): void {
  const cutoff = Date.now() - RING_BUFFER_TTL_MS;
  for (const [tag, byChat] of _botMessageRingBuffer.entries()) {
    for (const [chatKey, entry] of byChat.entries()) {
      if (entry.receivedAt < cutoff) {
        byChat.delete(chatKey);
      }
    }
    if (byChat.size === 0) {
      _botMessageRingBuffer.delete(tag);
    }
  }
}

function getRingBufferEntryForTag(
  correlationTag: string,
  expectedBotChatId?: number | string
): RingBufferEntry | null {
  const byChat = _botMessageRingBuffer.get(correlationTag);
  if (!byChat || byChat.size === 0) return null;

  const expectedStr =
    expectedBotChatId !== undefined && expectedBotChatId !== null ? String(expectedBotChatId).trim() : "";
  if (/^-?\d+$/.test(expectedStr) && expectedStr !== "0") {
    const normExpectedKey = String(normalizeMtkrutoChatId(expectedStr));
    const exact = byChat.get(normExpectedKey);
    if (exact) return exact;
    const unknown = byChat.get("__unknown__");
    return unknown || null;
  }

  let best: RingBufferEntry | null = null;
  for (const entry of byChat.values()) {
    if (!best) {
      best = entry;
    } else if (!best.fileLocation && entry.fileLocation) {
      best = entry;
    } else if (Boolean(best.fileLocation) === Boolean(entry.fileLocation) && entry.receivedAt > best.receivedAt) {
      best = entry;
    }
  }
  return best;
}

function extractCorrelationTagFromMessage(msg: any, rawMsg?: any): string | null {
  const candidates: string[] = [];
  if (msg && typeof msg === "object") {
    if (typeof msg.caption === "string") candidates.push(msg.caption);
    if (typeof msg.text === "string") candidates.push(msg.text);
    if (typeof msg.message === "string") candidates.push(msg.message);
    if (msg._raw && typeof msg._raw.message === "string") candidates.push(msg._raw.message);
  }
  if (rawMsg && typeof rawMsg === "object") {
    if (typeof rawMsg.message === "string") candidates.push(rawMsg.message);
    if (typeof rawMsg.caption === "string") candidates.push(rawMsg.caption);
  }

  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("tp:")) {
      const token = trimmed.split(/\s+/)[0].trim();
      if (token.length > 3) return token;
    }
    const match = trimmed.match(/\b(tp:[0-9a-fA-F]{6,40})\b/);
    if (match && match[1]) {
      return match[1];
    }
  }
  return null;
}

function toBytesUint8(val: any): Uint8Array {
  if (val instanceof Uint8Array) return val;
  if (val instanceof ArrayBuffer) return new Uint8Array(val);
  if (ArrayBuffer.isView(val)) return new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
  if (Array.isArray(val)) return new Uint8Array(val);
  if (typeof val === "string") {
    const b64 = val.replace(/-/g, "+").replace(/_/g, "/");
    const pad = (4 - (b64.length % 4)) % 4;
    try {
      const bin = atob(b64 + "=".repeat(pad));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 0xff;
      return out;
    } catch (_e) {
      return new Uint8Array(0);
    }
  }
  return new Uint8Array(0);
}

function extractDocumentLocationFromMessage(msg: any, rawMsg?: any): InputDocumentLocationInfo | null {
  const raw = rawMsg || msg?._raw || msg?.raw || msg;
  const media = raw?.media || msg?.media || msg?.document || msg?.video || msg?.animation || msg?.audio;
  const doc =
    media?.document ||
    raw?.document ||
    msg?.document ||
    msg?.video?.document ||
    (media?._ === "messageMediaDocument" ? media.document : null) ||
    (media?.id !== undefined && media?.access_hash !== undefined ? media : null);

  if (doc && doc.id !== undefined && (doc.access_hash !== undefined || doc.accessHash !== undefined)) {
    const id = doc.id ?? doc.documentId;
    const accessHash = doc.access_hash ?? doc.accessHash;
    const fileRef = toBytesUint8(doc.file_reference ?? doc.fileReference ?? new Uint8Array(0));
    const dcId = Number(doc.dc_id ?? doc.dcId ?? 2) || 2;
    const size = Number(doc.size ?? doc.fileSize ?? 0) || 0;
    const mimeType = String(doc.mime_type ?? doc.mimeType ?? "video/mp4");
    return { id, accessHash, fileReference: fileRef, dcId, size, mimeType };
  }

  // High-Level MTKruto Message Objekte tragen camelCase `fileId` auf document/video/animation/audio
  const highLevelMedia =
    msg?.document || msg?.video || msg?.animation || msg?.audio || msg?.voice || msg?.videoNote || null;
  const fileIdStr =
    typeof highLevelMedia?.fileId === "string"
      ? highLevelMedia.fileId
      : typeof highLevelMedia?.file_id === "string"
        ? highLevelMedia.file_id
        : "";
  if (fileIdStr && typeof (MTKruto as any).deserializeFileId === "function") {
    try {
      const parsed = (MTKruto as any).deserializeFileId(fileIdStr);
      if (parsed && parsed.location && parsed.location.type === "common") {
        return {
          id: parsed.location.id,
          accessHash: parsed.location.accessHash,
          fileReference: toBytesUint8(parsed.fileReference ?? new Uint8Array(0)),
          dcId: Number(parsed.dcId || 2) || 2,
          size: Number(highLevelMedia?.fileSize ?? highLevelMedia?.size ?? 0) || 0,
          mimeType: String(highLevelMedia?.mimeType ?? highLevelMedia?.mime_type ?? "video/mp4")
        };
      }
    } catch (_e) {}
  }

  return null;
}

function ringBufferEntryMatchesExpectedBot(
  entry: RingBufferEntry | null,
  expectedBotChatId?: number | string
): boolean {
  if (!entry) return false;
  const expectedStr = expectedBotChatId !== undefined && expectedBotChatId !== null ? String(expectedBotChatId).trim() : "";
  const actualStr = entry.chatId !== undefined && entry.chatId !== null ? String(entry.chatId).trim() : "";
  if (/^-?\d+$/.test(expectedStr) && expectedStr !== "0" && /^-?\d+$/.test(actualStr) && actualStr !== "0") {
    return String(normalizeMtkrutoChatId(actualStr)) === String(normalizeMtkrutoChatId(expectedStr));
  }
  return true;
}

function extractNormalizedChatIdFromMessage(msg: any, rawMsg?: any): string | number {
  if (msg?.chat?.id !== undefined && msg?.chat?.id !== null && msg?.chat?.id !== "") {
    return normalizeMtkrutoChatId(msg.chat.id);
  }
  if (msg?.chatId !== undefined && msg?.chatId !== null && msg?.chatId !== "") {
    return normalizeMtkrutoChatId(msg.chatId);
  }
  const peer = rawMsg?.peer_id || msg?.peer_id;
  if (peer && typeof peer === "object") {
    if (peer.user_id !== undefined && peer.user_id !== null) {
      return normalizeMtkrutoChatId(peer.user_id);
    }
    if (peer.channel_id !== undefined && peer.channel_id !== null) {
      const clean = String(peer.channel_id).replace(/^-100/, "");
      return normalizeMtkrutoChatId(`-100${clean}`);
    }
    if (peer.chat_id !== undefined && peer.chat_id !== null) {
      const clean = String(peer.chat_id).replace(/^-/, "");
      return normalizeMtkrutoChatId(`-${clean}`);
    }
  }
  if (rawMsg?.user_id !== undefined && rawMsg?.user_id !== null) {
    return normalizeMtkrutoChatId(rawMsg.user_id);
  }
  return "";
}

function recordIncomingMessageInRingBuffer(msg: any, rawMsg?: any): RingBufferEntry | null {
  pruneRingBuffer();
  const correlationTag = extractCorrelationTagFromMessage(msg, rawMsg);
  if (!correlationTag) return null;

  const localMsgId = Number(msg?.id ?? msg?.messageId ?? rawMsg?.id ?? 0);
  if (!(localMsgId > 0)) return null;

  const chatId = extractNormalizedChatIdFromMessage(msg, rawMsg);
  const chatKey = chatId !== "" ? String(chatId) : "__unknown__";

  let byChat = _botMessageRingBuffer.get(correlationTag);
  if (!byChat) {
    byChat = new Map<string, RingBufferEntry>();
    _botMessageRingBuffer.set(correlationTag, byChat);
  }
  const prev = byChat.get(chatKey);
  const extractedLoc = extractDocumentLocationFromMessage(msg, rawMsg);
  // Bestehende gültige fileLocation niemals durch ein nachfolgendes High-Level-Event mit null überschreiben
  const fileLocation = extractedLoc || (prev && prev.localMsgId === localMsgId ? prev.fileLocation : null);
  const entry: RingBufferEntry = {
    correlationTag,
    localMsgId,
    chatId: chatId !== "" ? chatId : prev?.chatId ?? "",
    message: msg,
    rawMessage: rawMsg || (prev && prev.localMsgId === localMsgId ? prev.rawMessage : msg),
    fileLocation,
    receivedAt: Date.now()
  };

  byChat.set(chatKey, entry);

  const waiters = _ringBufferWaiters.get(correlationTag);
  if (waiters && waiters.length > 0) {
    const remaining: Array<(entry: RingBufferEntry) => void> = [];
    for (const notify of waiters) {
      try {
        const matched = (notify as any)(entry);
        if (matched === false) {
          remaining.push(notify);
        }
      } catch (_e) {}
    }
    if (remaining.length > 0) {
      _ringBufferWaiters.set(correlationTag, remaining);
    } else {
      _ringBufferWaiters.delete(correlationTag);
    }
  }
  return entry;
}

function waitForCorrelationTagInRingBuffer(
  correlationTag: string,
  timeoutMs = 2400,
  expectedBotChatId?: number | string
): Promise<RingBufferEntry | null> {
  pruneRingBuffer();
  const existing = getRingBufferEntryForTag(correlationTag, expectedBotChatId);
  if (existing && ringBufferEntryMatchesExpectedBot(existing, expectedBotChatId)) {
    return Promise.resolve(existing);
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      const list = _ringBufferWaiters.get(correlationTag);
      if (list) {
        const idx = list.indexOf(onHit);
        if (idx !== -1) list.splice(idx, 1);
        if (list.length === 0) _ringBufferWaiters.delete(correlationTag);
      }
      const fallback = getRingBufferEntryForTag(correlationTag, expectedBotChatId);
      resolve(ringBufferEntryMatchesExpectedBot(fallback, expectedBotChatId) ? fallback : null);
    }, timeoutMs);

    const onHit = (entry: RingBufferEntry): boolean => {
      if (!ringBufferEntryMatchesExpectedBot(entry, expectedBotChatId)) {
        return false;
      }
      clearTimeout(timer);
      resolve(entry);
      return true;
    };

    const list = _ringBufferWaiters.get(correlationTag) || [];
    list.push(onHit);
    _ringBufferWaiters.set(correlationTag, list);
  });
}

// ============================================================================
// 5. `@mtkruto/browser` CLIENT-INITIALISIERUNG & EINMALIGER LOGIN-DIALOG
// ============================================================================
function createMtkrutoClientInstance(apiId: number, apiHash: string, dcKeySuffix = "main"): any {
  const ClientCtor = (MTKruto as any).Client;
  if (!ClientCtor) {
    throw new Error("@mtkruto/browser Client-Klasse nicht verfügbar.");
  }
  const StorageIdbCtor = (MTKruto as any).StorageIndexedDB;
  const storage = StorageIdbCtor ? new StorageIdbCtor(`teleport_mtproto_v1_${dcKeySuffix}`) : undefined;

  return new ClientCtor({
    storage,
    apiId: Number(apiId),
    apiHash: String(apiHash)
  });
}

function bindRingBufferListenersToClient(client: any): void {
  if (!client || client.__tpRingListenersBound) return;
  client.__tpRingListenersBound = true;

  try {
    if (typeof client.on === "function") {
      // High-Level Message Listener (prüft msg.caption / msg.text)
      client.on("message", async (ctx: any, next?: () => Promise<void>) => {
        const msg = ctx?.message || ctx?.msg || ctx;
        recordIncomingMessageInRingBuffer(msg, msg?._raw || ctx?.update?.message);
        if (typeof next === "function") await next();
      });

      // Raw Update Listener: In @mtkruto/browser liegt das rohe TL-Update unter ctx.update.update
      client.on("update", async (ctx: any, next?: () => Promise<void>) => {
        const rawUpdate = ctx?.update?.update || ctx?.update || ctx;
        const rawCandidate =
          rawUpdate?.message ||
          (rawUpdate?._ === "updateShortMessage" ? rawUpdate : null);
        if (rawCandidate) {
          recordIncomingMessageInRingBuffer(rawCandidate, rawCandidate);
        }
        if (typeof next === "function") await next();
      });
    }
  } catch (_e) {}
}

async function persistQrLoginAuthorizationState(client: any, authResult: any): Promise<string> {
  const rawUserId =
    authResult?.authorization?.user?.id ??
    authResult?.user?.id ??
    authResult?.userId ??
    null;
  const numericUserId = rawUserId != null ? Number(rawUserId) : 0;
  if (numericUserId > 0 && Number.isSafeInteger(numericUserId)) {
    try {
      if (client?.storage?.auth && typeof client.storage.auth.update === "function") {
        await client.storage.auth.update((v: any) => {
          v.userId = numericUserId;
          v.isBot = false;
        });
        if (typeof client.storage.commit === "function") {
          await client.storage.commit(true);
        }
      }
    } catch (_e) {}
    return String(numericUserId);
  }
  return "";
}

async function migrateMainClientToDcForQrLogin(client: any, targetDcId: number): Promise<void> {
  const newDc = resolveMtkrutoDc(targetDcId);
  if (typeof client.disconnect === "function") {
    await client.disconnect();
  }
  if (client?.storage?.auth && typeof client.storage.auth.update === "function") {
    await client.storage.auth.update((v: any) => {
      v.authKey = null;
      v.dc = newDc;
    });
  }
  if (typeof client.connect === "function") {
    await client.connect();
  }
}

async function checkMtkrutoAuthorized(client: any): Promise<{ authorized: boolean; userId: string }> {
  if (typeof client.getMe === "function") {
    try {
      const me = await client.getMe();
      if (me && me.id) {
        return { authorized: true, userId: String(me.id) };
      }
    } catch (_e) {}
  }

  if (typeof client.invoke === "function") {
    try {
      const users = await client.invoke({
        _: "users.getUsers",
        id: [{ _: "inputUserSelf" }]
      });
      const selfUser = Array.isArray(users) ? users[0] : users;
      if (selfUser && selfUser.id) {
        const persistedId = await persistQrLoginAuthorizationState(client, { user: selfUser });
        // Nach Persistierung von storage.auth noch einmal getMe() anstoßen, damit MTKruto Update-State initialisiert
        if (typeof client.getMe === "function") {
          try {
            await client.getMe();
          } catch (_e) {}
        }
        return { authorized: true, userId: persistedId || String(selfUser.id) };
      }
    } catch (_e) {}
  }

  return { authorized: false, userId: "" };
}

export async function ensureMtprotoClientConnectedAndAuthorized(): Promise<{
  client: any;
  myMtprotoUserId: string;
  config: TelePortVaultConfig;
}> {
  // Fastpath für laufende 512-KB-Range-Downloads: kein redundantes getMe()-RPC pro Block!
  if (
    !_connectAuthInFlight &&
    _mtClient &&
    _mtClient.isConnected &&
    !_mtClient.isDisconnected &&
    _myMtprotoUserId &&
    /^\d+$/.test(_myMtprotoUserId) &&
    _vaultConfig &&
    _vaultConfig.api_id > 0 &&
    _vaultConfig.api_hash &&
    (!_vaultConfig.serverless_direct_mode || Date.now() - _vaultConfigLoadedAt < 30_000)
  ) {
    return { client: _mtClient, myMtprotoUserId: _myMtprotoUserId, config: _vaultConfig };
  }

  if (_connectAuthInFlight) {
    return _connectAuthInFlight;
  }

  const task = (async () => {
    const cfg = await fetchTelePortVaultConfig();
    const apiSig = `${cfg.api_id}:${cfg.api_hash}`;

    if (_mtClient && _mtClientApiSig && _mtClientApiSig !== apiSig) {
      try {
        if (typeof _mtClient.disconnect === "function") {
          await _mtClient.disconnect();
        }
      } catch (_e) {}
      _mtClient = null;
      _myMtprotoUserId = "";
      _cachedBotPeer = null;
    }

    if (!_mtClient) {
      _mtClient = createMtkrutoClientInstance(cfg.api_id, cfg.api_hash, "main");
      _mtClientApiSig = apiSig;
      bindRingBufferListenersToClient(_mtClient);
    }

    const isAlreadyConnected = Boolean(_mtClient.isConnected && !_mtClient.isDisconnected);
    if (typeof _mtClient.connect === "function" && !isAlreadyConnected) {
      await _mtClient.connect();
    }

    if (isAlreadyConnected && _myMtprotoUserId && /^\d+$/.test(_myMtprotoUserId)) {
      return { client: _mtClient, myMtprotoUserId: _myMtprotoUserId, config: cfg };
    }

    const authState = await checkMtkrutoAuthorized(_mtClient);
    if (authState.authorized && authState.userId) {
      if (_myMtprotoUserId && _myMtprotoUserId !== authState.userId) {
        _cachedBotPeer = null;
      }
      _myMtprotoUserId = authState.userId;
      return { client: _mtClient, myMtprotoUserId: _myMtprotoUserId, config: cfg };
    }

    // Noch nicht eingeloggt -> Schlanken, einmaligen MTProto-User-Login-Dialog öffnen
    const loggedInUserId = await runInteractiveMtprotoLoginDialog(_mtClient, cfg);
    if (_myMtprotoUserId && _myMtprotoUserId !== loggedInUserId) {
      _cachedBotPeer = null;
    }
    _myMtprotoUserId = loggedInUserId;
    return { client: _mtClient, myMtprotoUserId: _myMtprotoUserId, config: cfg };
  })();

  _connectAuthInFlight = task;
  try {
    return await task;
  } finally {
    if (_connectAuthInFlight === task) {
      _connectAuthInFlight = null;
    }
  }
}

// ============================================================================
// 6. DELIVERY-BOT PEER AUFLÖSEN & LOKAL CACHEN + 10-NACHRICHTEN-FALLBACK
// ============================================================================
async function resolveAndCacheDeliveryBotPeer(client: any, botUsername: string): Promise<any> {
  const cleanUser = String(botUsername || "").replace(/^@/, "").trim();
  if (!cleanUser) {
    throw new Error("Kein active_bot_username für Bot-Bridge konfiguriert.");
  }
  const ownerUserId = String(_myMtprotoUserId || "").trim();

  if (
    _cachedBotPeer &&
    _cachedBotPeer.username.toLowerCase() === cleanUser.toLowerCase() &&
    (!ownerUserId || _cachedBotPeer.ownerUserId === ownerUserId) &&
    typeof _cachedBotPeer.id === "number" &&
    _cachedBotPeer.id > 0 &&
    Boolean(_cachedBotPeer.accessHash)
  ) {
    return _cachedBotPeer;
  }

  try {
    const rawCached = localStorage.getItem(BOT_PEER_CACHE_STORAGE_KEY);
    if (rawCached && ownerUserId) {
      const parsed = JSON.parse(rawCached);
      if (
        parsed &&
        String(parsed.ownerUserId || "").trim() === ownerUserId &&
        String(parsed.username || "").toLowerCase() === cleanUser.toLowerCase() &&
        parsed.id
      ) {
        const normId = normalizeMtkrutoChatId(parsed.id);
        const accessHash = String(parsed.accessHash || "").trim();
        if (typeof normId === "number" && normId > 0 && accessHash) {
          _cachedBotPeer = {
            ownerUserId,
            username: cleanUser,
            id: normId,
            accessHash,
            inputPeer: {
              _: "inputPeerUser",
              user_id: BigInt(normId),
              access_hash: BigInt(accessHash)
            }
          };
          return _cachedBotPeer;
        }
      }
    }
  } catch (_e) {}

  // Einmalige Auflösung über @mtkruto/browser
  let resolvedId: string | number = cleanUser;
  let resolvedAccessHash = "";
  let inputPeer: any = null;

  try {
    if (typeof client.invoke === "function") {
      const res = await client.invoke({
        _: "contacts.resolveUsername",
        username: cleanUser
      });
      const users = Array.isArray(res?.users) ? res.users : [];
      const targetUserId = res?.peer?.user_id !== undefined && res?.peer?.user_id !== null ? String(res.peer.user_id) : "";
      const userObj =
        (targetUserId ? users.find((u: any) => String(u?.id ?? "") === targetUserId) : null) ||
        users[0] ||
        null;
      if (userObj && userObj.id) {
        resolvedId = normalizeMtkrutoChatId(userObj.id);
        resolvedAccessHash = String(userObj.access_hash ?? "");
        if (typeof resolvedId === "number" && resolvedId > 0 && resolvedAccessHash) {
          inputPeer = {
            _: "inputPeerUser",
            user_id: BigInt(resolvedId),
            access_hash: BigInt(resolvedAccessHash)
          };
        }
      }
    }
  } catch (_e) {}

  if (!(typeof resolvedId === "number" && resolvedId > 0) && typeof client.getChat === "function") {
    try {
      const chat = await client.getChat(cleanUser);
      if (chat && chat.id) {
        resolvedId = normalizeMtkrutoChatId(chat.id);
      }
    } catch (_e) {}
  }

  const peerEntry = {
    ownerUserId,
    username: cleanUser,
    id: resolvedId,
    accessHash: resolvedAccessHash,
    inputPeer
  };

  // Nur vollständig aufgelösten Bot-Peer (numerische ID + accessHash) account-gebunden cachen!
  if (typeof resolvedId === "number" && resolvedId > 0 && resolvedAccessHash) {
    _cachedBotPeer = peerEntry;
    if (ownerUserId) {
      try {
        localStorage.setItem(
          BOT_PEER_CACHE_STORAGE_KEY,
          JSON.stringify({
            ownerUserId,
            username: cleanUser,
            id: resolvedId,
            accessHash: resolvedAccessHash
          })
        );
      } catch (_e) {}
    }
  }

  return peerEntry;
}

async function scanLast10BotMessagesForTag(
  client: any,
  botPeer: { username: string; id: number | string; accessHash?: string; inputPeer?: any },
  correlationTag: string
): Promise<RingBufferEntry | null> {
  const normalizedBotChatId = normalizeMtkrutoChatId(botPeer.id || botPeer.username);

  // Fallback laut Vertrag: letzte 10 Nachrichten im Bot-Chat abrufen
  try {
    if (typeof client.getHistory === "function") {
      const history = await client.getHistory(normalizedBotChatId, { limit: 10 });
      const list = Array.isArray(history) ? history : [];
      for (const msg of list) {
        const entry = recordIncomingMessageInRingBuffer(msg, msg?._raw);
        if (entry && entry.correlationTag === correlationTag) {
          return entry;
        }
      }
    }
  } catch (_e) {}

  try {
    if (typeof client.invoke === "function") {
      let peer = botPeer.inputPeer;
      if (!peer && typeof normalizedBotChatId === "number" && botPeer.accessHash) {
        peer = {
          _: "inputPeerUser",
          user_id: BigInt(normalizedBotChatId),
          access_hash: BigInt(botPeer.accessHash)
        };
      }
      if (!peer && typeof client.getInputPeer === "function") {
        peer = await client.getInputPeer(normalizedBotChatId);
      }
      if (peer) {
        const res = await client.invoke({
          _: "messages.getHistory",
          peer,
          offset_id: 0,
          offset_date: 0,
          add_offset: 0,
          limit: 10,
          max_id: 0,
          min_id: 0,
          hash: 0n
        });
        const rawMessages = Array.isArray(res?.messages) ? res.messages : [];
        for (const rawMsg of rawMessages) {
          const entry = recordIncomingMessageInRingBuffer(rawMsg, rawMsg);
          if (entry && entry.correlationTag === correlationTag) {
            return entry;
          }
        }
      }
    }
  } catch (_e) {}

  const fallback = getRingBufferEntryForTag(correlationTag, normalizedBotChatId);
  return ringBufferEntryMatchesExpectedBot(fallback, normalizedBotChatId) ? fallback : null;
}

async function reloadMessageByLocalMsgId(
  client: any,
  mode: "bot_bridge" | "direct_mtproto",
  peerChatId: string | number,
  localMsgId: number
): Promise<{ message: any; rawMessage: any; location: InputDocumentLocationInfo }> {
  const normalizedPeer = normalizeMtkrutoChatId(peerChatId);

  // Ausschließlich über die eigene localMsgId (bzw. Kanal-Message-ID bei direct_mtproto) nachladen!
  if (typeof client.getMessages === "function") {
    try {
      const msgs = await client.getMessages(normalizedPeer, [localMsgId]);
      const msg = Array.isArray(msgs) ? msgs[0] : msgs;
      const loc = extractDocumentLocationFromMessage(msg, msg?._raw);
      if (loc) {
        return { message: msg, rawMessage: msg?._raw || msg, location: loc };
      }
    } catch (_e) {}
  }

  if (typeof client.invoke === "function") {
    const peerStr = String(peerChatId || "");
    if (mode === "direct_mtproto" || peerStr.startsWith("-100")) {
      const cleanChannelId = peerStr.replace(/^-100/, "");
      let inputChannel: any = { _: "inputChannel", channel_id: BigInt(cleanChannelId || "0"), access_hash: 0n };
      try {
        if (typeof client.getInputChannel === "function") {
          const ic = await client.getInputChannel(normalizedPeer);
          if (ic) inputChannel = ic;
        } else if (typeof client.getInputPeer === "function") {
          const ip = await client.getInputPeer(normalizedPeer);
          if (ip && ip._ === "inputPeerChannel") {
            inputChannel = {
              _: "inputChannel",
              channel_id: ip.channel_id,
              access_hash: ip.access_hash
            };
          }
        }
      } catch (_e) {}
      const res = await client.invoke({
        _: "channels.getMessages",
        channel: inputChannel,
        id: [{ _: "inputMessageID", id: Number(localMsgId) }]
      });
      const rawMsg = Array.isArray(res?.messages) ? res.messages[0] : null;
      const loc = extractDocumentLocationFromMessage(rawMsg, rawMsg);
      if (loc) {
        return { message: rawMsg, rawMessage: rawMsg, location: loc };
      }
    } else {
      const res = await client.invoke({
        _: "messages.getMessages",
        id: [{ _: "inputMessageID", id: Number(localMsgId) }]
      });
      const rawMsg = Array.isArray(res?.messages) ? res.messages[0] : null;
      const loc = extractDocumentLocationFromMessage(rawMsg, rawMsg);
      if (loc) {
        return { message: rawMsg, rawMessage: rawMsg, location: loc };
      }
    }
  }

  throw new Error(`Nachricht localMsgId=${localMsgId} konnte nicht frisch geladen werden.`);
}

// ============================================================================
// 7. CHUNK-AUFLÖSUNG: BOT-CHAT-BRÜCKE + 0-WORKER-DIREKT-FALLBACK (`direct_mtproto`)
// ============================================================================
export function parseTelegramChunkUri(uri: string): { sourceChatId: string; sourceMessageId: number } {
  const raw = String(uri || "").trim();
  const m = raw.match(/^tg:\/\/(-?\d+)\/(\d+)$/i);
  if (!m) {
    throw new Error(`Ungültige Chunk-URI: ${raw}`);
  }
  return {
    sourceChatId: m[1],
    sourceMessageId: parseInt(m[2], 10)
  };
}

async function resolveChunkViaDirectMtprotoChannel(
  client: any,
  sourceId: string,
  chunkIndex: number,
  uri: string,
  sourceChatId: string,
  sourceMessageId: number
): Promise<ResolvedChunkHandle> {
  // 0-Worker-Direkt-Fallback (direct_mtproto): Lädt direkt aus dem -100... Kanal per source_message_id (getMessages)
  const loaded = await reloadMessageByLocalMsgId(client, "direct_mtproto", sourceChatId, sourceMessageId);
  const handle: ResolvedChunkHandle = {
    sourceId,
    chunkIndex,
    uri,
    sourceChatId,
    sourceMessageId,
    mode: "direct_mtproto",
    correlationTag: null,
    localMsgId: sourceMessageId,
    peerChatId: sourceChatId,
    location: loaded.location,
    preloadingNextTriggered: false,
    resolvedAt: Date.now()
  };
  return handle;
}

async function requestWorkerChunkDeliveryWithRetry(bodyPayload: Record<string, any>): Promise<any> {
  let lastResponse: any = null;
  let deliveryTargetSynced = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      lastResponse = await fetchWorkerJsonWithAuth("/api/stream/request-chunk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload)
      });
    } catch (_workerOfflineErr) {
      return null;
    }

    if (lastResponse && lastResponse.ok && lastResponse.correlation_tag) {
      return lastResponse;
    }

    // Zweitaccount-Delivery automatisch beim Worker für dieses Gerät registrieren & 1x wiederholen
    if (
      lastResponse?.error === "TARGET_CHAT_MISMATCH" &&
      !deliveryTargetSynced &&
      bodyPayload.target_chat_id
    ) {
      deliveryTargetSynced = true;
      try {
        const regRes = await fetchWorkerJsonWithAuth("/api/devices/self/delivery-target", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ delivery_tg_id: String(bodyPayload.target_chat_id) })
        });
        if (regRes && regRes.ok) {
          continue;
        }
      } catch (_syncErr) {}
    }

    if (lastResponse?.error === "RATE_LIMITED" && attempt < 2) {
      const waitMs = Math.min(10_000, Math.max(500, Number(lastResponse.retry_after_ms || 1500)));
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }

    break;
  }
  return lastResponse;
}

export async function ensureChunkMessageResolved(
  sourceId: string,
  chunkIndex: number,
  uri: string,
  opts?: { forceRedeliver?: boolean; isPreload?: boolean }
): Promise<ResolvedChunkHandle> {
  const cacheKey = `${sourceId}::${chunkIndex}`;
  const cachedSync = _resolvedChunksSync.get(cacheKey);
  if (opts?.forceRedeliver || (cachedSync && cachedSync.uri !== uri)) {
    _resolvedChunksMap.delete(cacheKey);
    _resolvedChunksSync.delete(cacheKey);
  } else {
    const existingPromise = _resolvedChunksMap.get(cacheKey);
    if (existingPromise) return existingPromise;
  }

  const promise = (async (): Promise<ResolvedChunkHandle> => {
    if (opts?.isPreload && !_activeStreamSources.has(sourceId)) {
      throw new DOMException("Aborted", "AbortError");
    }
    const { client, myMtprotoUserId, config } = await ensureMtprotoClientConnectedAndAuthorized();
    const { sourceChatId, sourceMessageId } = parseTelegramChunkUri(uri);
    const streamSource = _activeStreamSources.get(sourceId);
    const preferDirectMode =
      Boolean(config.serverless_direct_mode) || streamSource?.delivery_mode === "direct_mtproto";

    // Falls GUI lokal im 0-Worker-Direktmodus läuft -> erst direkt versuchen, bei fehlendem Kanalzugriff aber auf Bot-Bridge zurückfallen!
    if (preferDirectMode && sourceChatId.startsWith("-100")) {
      try {
        const directHandle = await resolveChunkViaDirectMtprotoChannel(
          client,
          sourceId,
          chunkIndex,
          uri,
          sourceChatId,
          sourceMessageId
        );
        if (opts?.isPreload && !_activeStreamSources.has(sourceId)) {
          throw new DOMException("Aborted", "AbortError");
        }
        _resolvedChunksSync.set(cacheKey, directHandle);
        return directHandle;
      } catch (_directErr) {
        if ((_directErr as any)?.name === "AbortError") throw _directErr;
        // Fallback auf Bot-Bridge, falls Nutzer keinen direkten Kanalzugriff hat und Worker erreichbar ist
      }
    }

    // Normalbetrieb: POST /api/stream/request-chunk an Worker senden (mit Keyring-Ed25519-Auth + 429-Retry)
    const baseBodyPayload = {
      source_id: sourceId,
      chunk_index: chunkIndex,
      source_chat_id: sourceChatId,
      source_message_id: sourceMessageId,
      target_chat_id: myMtprotoUserId
    };
    let workerResponse = await requestWorkerChunkDeliveryWithRetry(
      opts?.forceRedeliver ? { ...baseBodyPayload, force_redeliver: true } : baseBodyPayload
    );

    // 0-Worker-Direkt-Fallback, falls Worker offline / nicht erreichbar ist und Kanal -100... lesbar ist
    if ((!workerResponse || !workerResponse.ok || !workerResponse.correlation_tag) && sourceChatId.startsWith("-100")) {
      try {
        const directHandle = await resolveChunkViaDirectMtprotoChannel(
          client,
          sourceId,
          chunkIndex,
          uri,
          sourceChatId,
          sourceMessageId
        );
        if (opts?.isPreload && !_activeStreamSources.has(sourceId)) {
          throw new DOMException("Aborted", "AbortError");
        }
        _resolvedChunksSync.set(cacheKey, directHandle);
        return directHandle;
      } catch (_directErr) {
        if ((_directErr as any)?.name === "AbortError") throw _directErr;
        // Falls kein direkter Kanal-Lesezugriff besteht, ursprünglichen Fehler werfen
      }
    }

    if (!workerResponse || !workerResponse.ok || !workerResponse.correlation_tag) {
      throw new Error(workerResponse?.error || "POST /api/stream/request-chunk fehlgeschlagen.");
    }

    const resolveDeliveredMessage = async (resp: any): Promise<{
      correlationTag: string;
      botPeer: any;
      ringHit: RingBufferEntry | null;
    }> => {
      const tag = String(resp.correlation_tag).trim();
      const botUsername = String(resp.bot_username || config.active_bot_username || "")
        .replace(/^@/, "")
        .trim();
      const peer = await resolveAndCacheDeliveryBotPeer(client, botUsername);

      let hit: RingBufferEntry | null = null;
      const expectedBotChatId = peer?.id;
      if (resp.reused === true) {
        // Bei reused=true kommt kein neues Push-Event -> erst RAM-Ringpuffer (mit Bot-Chat-Prüfung), dann sofort Bot-Chat-Scan (keine 2,2s Wartezeit!)
        pruneRingBuffer();
        const cachedHit = getRingBufferEntryForTag(tag, expectedBotChatId);
        hit = ringBufferEntryMatchesExpectedBot(cachedHit, expectedBotChatId) ? cachedHit : null;
        if (!hit) {
          hit = await scanLast10BotMessagesForTag(client, peer, tag);
        }
      } else {
        // 1. ZUERST im 60-Sekunden-Ringpuffer nach correlation_tag schauen (mit Absender-Validierung)!
        hit = await waitForCorrelationTagInRingBuffer(tag, 2200, expectedBotChatId);
        // 2. Fallback: letzte 10 Nachrichten im Bot-Chat abrufen
        if (!hit) {
          hit = await scanLast10BotMessagesForTag(client, peer, tag);
        }
      }
      return { correlationTag: tag, botPeer: peer, ringHit: hit };
    };

    let { correlationTag, botPeer, ringHit } = await resolveDeliveredMessage(workerResponse);

    // Selbstheilung: Falls Worker reused=true lieferte, die Bot-Nachricht aber lokal/manuell gelöscht wurde -> 1x force_redeliver!
    if ((!ringHit || !(ringHit.localMsgId > 0)) && workerResponse.reused === true && !opts?.forceRedeliver) {
      const redelivered = await requestWorkerChunkDeliveryWithRetry({
        ...baseBodyPayload,
        force_redeliver: true
      });
      if (redelivered && redelivered.ok && redelivered.correlation_tag) {
        workerResponse = redelivered;
        const retryRes = await resolveDeliveredMessage(redelivered);
        correlationTag = retryRes.correlationTag;
        botPeer = retryRes.botPeer;
        ringHit = retryRes.ringHit;
      }
    }

    if (!ringHit || !(ringHit.localMsgId > 0)) {
      throw new Error(`Bot-Bridge Nachricht mit Tag ${correlationTag} nicht im Bot-Chat gefunden.`);
    }

    // Falls fileLocation noch nicht in der Ringpuffer-Nachricht extrahiert war, frisch über eigene localMsgId laden
    let location = ringHit.fileLocation;
    if (!location) {
      const reloaded = await reloadMessageByLocalMsgId(
        client,
        "bot_bridge",
        botPeer.id || botPeer.username,
        ringHit.localMsgId
      );
      location = reloaded.location;
    }

    if (opts?.isPreload && !_activeStreamSources.has(sourceId)) {
      throw new DOMException("Aborted", "AbortError");
    }

    const handle: ResolvedChunkHandle = {
      sourceId,
      chunkIndex,
      uri,
      sourceChatId,
      sourceMessageId,
      mode: "bot_bridge",
      correlationTag,
      localMsgId: ringHit.localMsgId, // AUSSCHLIESSLICH eigene localMsgId!
      peerChatId: botPeer.id || botPeer.username,
      location,
      preloadingNextTriggered: false,
      resolvedAt: Date.now()
    };
    _resolvedChunksSync.set(cacheKey, handle);
    return handle;
  })();

  _resolvedChunksMap.set(cacheKey, promise);
  promise.catch(() => {
    if (_resolvedChunksMap.get(cacheKey) === promise) {
      _resolvedChunksMap.delete(cacheKey);
    }
  });
  return promise;
}

// ============================================================================
// 8. STRIKTES 1-MB-BOUNDARY-ALIGNMENT FÜR `upload.getFile` & FEHLER-HEILUNG
// ============================================================================
export interface AlignedGetFilePartPlan {
  alignedOffset: number;
  limit: number;
  sliceStartInPart: number;
  sliceEndInPart: number;
  destOffset: number;
}

export function plan1MbAlignedGetFileCalls(
  byteOffset: number,
  byteLength: number
): AlignedGetFilePartPlan[] {
  if (!(byteLength > 0) || byteOffset < 0) return [];

  const plans: AlignedGetFilePartPlan[] = [];
  const requestedEnd = byteOffset + byteLength;
  let cursor = byteOffset;

  while (cursor < requestedEnd) {
    // Abrunden auf 4096-Byte-Grenze
    const alignedOffset = cursor - (cursor % ALIGN_4K);
    const currentMbIndex = Math.floor(alignedOffset / ONE_MB);
    const nextMbBoundary = (currentMbIndex + 1) * ONE_MB;
    const maxBytesBefore1MbBoundary = nextMbBoundary - alignedOffset;

    const neededFromAligned = requestedEnd - alignedOffset;

    // Wähle einen Teiler von 1048576 (max 512 KB), der:
    // 1. alignedOffset % limit === 0 erfüllt (oder die 1-MB-Grenze niemals überschreitet)
    // 2. limit <= maxBytesBefore1MbBoundary erfüllt
    let chosenLimit = ALIGN_4K;
    for (const candidateLimit of ALLOWED_GETFILE_LIMITS) {
      if (candidateLimit > maxBytesBefore1MbBoundary) continue;
      if (Math.floor(alignedOffset / ONE_MB) !== Math.floor((alignedOffset + candidateLimit - 1) / ONE_MB)) {
        continue;
      }
      // Bevorzuge 512 KB / 256 KB für hohen Durchsatz, oder kleineren Teiler bei kleinen Probes
      if (candidateLimit <= DEFAULT_SLICE_LIMIT) {
        if (neededFromAligned >= candidateLimit / 2 || candidateLimit <= 65536) {
          chosenLimit = candidateLimit;
          break;
        }
      }
    }

    // Harte Invarianten-Prüfung gemäß Anforderung #4:
    // 1. offset durch 4096 teilbar
    // 2. limit Teiler von 1048576
    // 3. Math.floor(offset / 1048576) === Math.floor((offset + limit - 1) / 1048576)
    if (
      alignedOffset % ALIGN_4K !== 0 ||
      ONE_MB % chosenLimit !== 0 ||
      Math.floor(alignedOffset / ONE_MB) !== Math.floor((alignedOffset + chosenLimit - 1) / ONE_MB)
    ) {
      throw new Error(
        `MTProto 1-MB-Alignment-Verletzung: offset=${alignedOffset}, limit=${chosenLimit}`
      );
    }

    const partEnd = alignedOffset + chosenLimit;
    const validEnd = Math.min(requestedEnd, partEnd);
    const sliceStartInPart = cursor - alignedOffset;
    const sliceEndInPart = validEnd - alignedOffset;
    const destOffset = cursor - byteOffset;

    plans.push({
      alignedOffset,
      limit: chosenLimit,
      sliceStartInPart,
      sliceEndInPart,
      destOffset
    });

    cursor = validEnd;
  }

  return plans;
}

function awaitWithAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

async function executeSingleAlignedUploadGetFile(
  handle: ResolvedChunkHandle,
  alignedOffset: number,
  limit: number,
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  // Harte Invarianten-Prüfung vor JEDEM upload.getFile Call
  if (
    alignedOffset % 4096 !== 0 ||
    1048576 % limit !== 0 ||
    Math.floor(alignedOffset / 1048576) !== Math.floor((alignedOffset + limit - 1) / 1048576)
  ) {
    throw new Error(`Ungültiges upload.getFile Alignment: offset=${alignedOffset}, limit=${limit}`);
  }

  const blockCacheKey = `${handle.sourceId}:${handle.chunkIndex}:${alignedOffset}:${limit}`;
  const cachedBlock = _alignedBlockCache.get(blockCacheKey);
  if (cachedBlock) {
    return cachedBlock;
  }

  // In-Flight-Deduplizierung: Parallele Range-Requests & 80%-Preload teilen denselben 512-KB-RPC
  const existingInFlight = _inFlightBlockDownloads.get(blockCacheKey);
  if (existingInFlight) {
    return awaitWithAbortSignal(existingInFlight, signal);
  }

  const downloadPromise = (async (): Promise<Uint8Array> => {
    const { client } = await ensureMtprotoClientConnectedAndAuthorized();

    const MAX_ATTEMPTS = 5;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (!_activeStreamSources.has(handle.sourceId)) {
        throw new DOMException("Aborted", "AbortError");
      }

    try {
      const inputLocation = {
        _: "inputDocumentFileLocation",
        id: BigInt(handle.location.id),
        access_hash: BigInt(handle.location.accessHash),
        file_reference: handle.location.fileReference,
        thumb_size: ""
      };

      // Natives @mtkruto/browser DC-Routing inkl. Download-Pool & auto export/importAuthorization
      const invokeOpts = {
        dc: resolveMtkrutoDc(handle.location.dcId || 2),
        type: "download" as const
      };
      const res = await client.invoke(
        {
          _: "upload.getFile",
          location: inputLocation,
          offset: BigInt(alignedOffset),
          limit: Number(limit),
          precise: true,
          cdn_supported: false
        },
        invokeOpts
      );

      if (!res || (res._ && res._ !== "upload.file") || res.bytes == null) {
        throw new Error(`Unerwartete upload.getFile Antwort: ${String(res?._ || "empty")}`);
      }
      const rawBytes = toBytesUint8(res.bytes);
      if (rawBytes.byteLength > 0 && _activeStreamSources.has(handle.sourceId)) {
        putBlockCache(blockCacheKey, rawBytes);
      }
      return rawBytes;
    } catch (err: any) {
      if (!_activeStreamSources.has(handle.sourceId) || err?.name === "AbortError") {
        throw err?.name === "AbortError" ? err : new DOMException("Aborted", "AbortError");
      }

      const errMsg = String(err?.errorMessage || err?.error_message || err?.message || err || "");

      // Widerrufene Telegram-Session sofort zurücksetzen, damit nächster Start sauber neu einloggt
      if (/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|USER_DEACTIVATED/i.test(errMsg)) {
        _myMtprotoUserId = "";
        if (typeof client?.disconnect === "function") {
          void Promise.resolve(client.disconnect()).catch(() => {});
        }
        throw err;
      }

      // Automatische Heilung #1: FILE_REFERENCE_EXPIRED -> Nachricht frisch über eigene localMsgId nachladen;
      // falls sie per Worker-LRU-3 gelöscht wurde, Chunk-Handle invalidieren und per force_redeliver neu zustellen!
      // In-Flight-Deduplizierung verhindert parallele doppelte force_redeliver-Aufrufe bei gleichzeitigen Range-Requests.
      if (/FILE_REFERENCE_(?:EXPIRED|INVALID|EMPTY)/i.test(errMsg)) {
        const refreshKey = `${handle.sourceId}::${handle.chunkIndex}`;
        let refreshPromise = _chunkRefreshInFlight.get(refreshKey);
        if (!refreshPromise) {
          refreshPromise = (async (): Promise<ResolvedChunkHandle> => {
            try {
              const refreshed = await reloadMessageByLocalMsgId(
                client,
                handle.mode,
                handle.peerChatId,
                handle.localMsgId
              );
              handle.location = refreshed.location;
              return handle;
            } catch (reloadErr) {
              if (handle.mode === "bot_bridge") {
                const redelivered = await ensureChunkMessageResolved(
                  handle.sourceId,
                  handle.chunkIndex,
                  handle.uri,
                  { forceRedeliver: true }
                );
                handle.localMsgId = redelivered.localMsgId;
                handle.peerChatId = redelivered.peerChatId;
                handle.correlationTag = redelivered.correlationTag;
                handle.location = redelivered.location;
                return redelivered;
              }
              throw reloadErr;
            }
          })();
          _chunkRefreshInFlight.set(refreshKey, refreshPromise);
          void refreshPromise.finally(() => {
            if (_chunkRefreshInFlight.get(refreshKey) === refreshPromise) {
              _chunkRefreshInFlight.delete(refreshKey);
            }
          });
        }
        const healed = await refreshPromise;
        handle.localMsgId = healed.localMsgId;
        handle.peerChatId = healed.peerChatId;
        handle.correlationTag = healed.correlationTag;
        handle.location = healed.location;
        continue;
      }

      // Automatische Heilung #2: DC-Wechsel (FILE_MIGRATE_X) über MTKrutos natives invoke({ dc, type: "download" })
      const migrateDcFromProp =
        typeof err?.dc === "number" && err.dc > 0 && /MIGRATE/i.test(errMsg) ? err.dc : 0;
      const migrateMatch = errMsg.match(/FILE_MIGRATE_(\d+)/i);
      const newDcId = migrateDcFromProp || (migrateMatch && migrateMatch[1] ? parseInt(migrateMatch[1], 10) : 0);
      if (newDcId > 0) {
        handle.location.dcId = newDcId;
        continue;
      }

      // Flood-Wait-Behandlung (FLOOD_WAIT_X)
      const floodSecFromProp = typeof err?.seconds === "number" && err.seconds > 0 ? err.seconds : 0;
      const floodMatch = errMsg.match(/FLOOD_WAIT_(\d+)/i);
      const rawWaitSec = floodSecFromProp || (floodMatch && floodMatch[1] ? parseInt(floodMatch[1], 10) : 0);
      if (rawWaitSec > 0) {
        const waitMs = Math.min(15, Math.max(1, rawWaitSec)) * 1000;
        const deadline = Date.now() + waitMs;
        while (Date.now() < deadline) {
          if (!_activeStreamSources.has(handle.sourceId)) {
            throw new DOMException("Aborted", "AbortError");
          }
          const stepMs = Math.min(250, Math.max(10, deadline - Date.now()));
          await new Promise<void>((resolve) => setTimeout(resolve, stepMs));
        }
        continue;
      }

      // Nicht-heilbare permanente Fehler sofort abbrechen (keine sinnlosen Retries)
      if (
        /LOCATION_INVALID|OFFSET_INVALID|LIMIT_INVALID|CHANNEL_PRIVATE|Unerwartete upload\.getFile Antwort/i.test(
          errMsg
        )
      ) {
        throw err;
      }

      if (attempt === MAX_ATTEMPTS - 1) throw err;
    }
  }

  throw new Error(`upload.getFile nach ${MAX_ATTEMPTS} Versuchen fehlgeschlagen.`);
  })();

  _inFlightBlockDownloads.set(blockCacheKey, downloadPromise);
  void downloadPromise.finally(() => {
    if (_inFlightBlockDownloads.get(blockCacheKey) === downloadPromise) {
      _inFlightBlockDownloads.delete(blockCacheKey);
    }
  });
  return awaitWithAbortSignal(downloadPromise, signal);
}

// ============================================================================
// 9. 80-%-PRELOADING & RANGE-DOWNLOAD FÜR `sw.js` (`TP_FETCH_CHUNK_RANGE`)
// ============================================================================
function maybeTrigger80PercentNextChunkPreload(
  sourceId: string,
  chunkIndex: number,
  byteOffset: number,
  byteLength: number,
  chunkSize: number
): void {
  const effectiveSize = Number(chunkSize) || 209_715_200;
  if (!(effectiveSize > 0)) return;

  const progressRatio = (byteOffset + byteLength) / effectiveSize;
  if (progressRatio < 0.8) return; // Erst ab >= 80 % von Chunk k

  const currentKey = `${sourceId}::${chunkIndex}`;
  const currentHandle = _resolvedChunksSync.get(currentKey);
  if (currentHandle && currentHandle.preloadingNextTriggered) return;
  if (currentHandle) currentHandle.preloadingNextTriggered = true;

  const streamMeta = _activeStreamSources.get(sourceId);
  if (!streamMeta || !Array.isArray(streamMeta.chunks)) return;

  const nextChunkIndex = chunkIndex + 1;
  const nextChunk = streamMeta.chunks[nextChunkIndex];
  if (!nextChunk || !nextChunk.uri) return;

  // Hintergrund-Preload von Chunk k+1 (Nachricht auflösen + ersten 512 KB Block vorwärmen, abbrechbar beim Player-Schließen)
  const preloadReqId = `preload_${sourceId}_${nextChunkIndex}_${Date.now()}`;
  const preloadAbortCtrl = new AbortController();
  _activeRangeAbortControllers.set(preloadReqId, { ctrl: preloadAbortCtrl, sourceId });

  ensureChunkMessageResolved(sourceId, nextChunkIndex, nextChunk.uri, { isPreload: true })
    .then((nextHandle) => {
      if (preloadAbortCtrl.signal.aborted || !_activeStreamSources.has(sourceId)) return;
      const preloadLen = Math.min(DEFAULT_SLICE_LIMIT, Number(nextChunk.size) || DEFAULT_SLICE_LIMIT);
      if (preloadLen >= ALIGN_4K && nextChunk.size >= DEFAULT_SLICE_LIMIT) {
        return executeSingleAlignedUploadGetFile(
          nextHandle,
          0,
          DEFAULT_SLICE_LIMIT,
          preloadAbortCtrl.signal
        ).catch(() => {});
      }
    })
    .catch(() => {})
    .finally(() => {
      _activeRangeAbortControllers.delete(preloadReqId);
    });
}

export async function downloadChunkByteRange(params: {
  requestId: string;
  sourceId: string;
  chunkIndex: number;
  uri: string;
  chunkSize: number;
  byteOffset: number;
  byteLength: number;
}): Promise<Uint8Array> {
  const { requestId, sourceId, chunkIndex, uri, chunkSize, byteOffset, byteLength } = params;
  if (!(byteLength > 0)) return new Uint8Array(0);
  if (!_activeStreamSources.has(sourceId)) {
    throw new DOMException("Stream beendet", "AbortError");
  }

  const abortCtrl = new AbortController();
  _activeRangeAbortControllers.set(requestId, { ctrl: abortCtrl, sourceId });

  try {
    const handle = await ensureChunkMessageResolved(sourceId, chunkIndex, uri);
    if (abortCtrl.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    // Prüfe 80-%-Schwelle für Preloading von Chunk k+1
    maybeTrigger80PercentNextChunkPreload(sourceId, chunkIndex, byteOffset, byteLength, chunkSize);

    const plans = plan1MbAlignedGetFileCalls(byteOffset, byteLength);
    if (plans.length === 1) {
      const p = plans[0];
      const rawPart = await executeSingleAlignedUploadGetFile(
        handle,
        p.alignedOffset,
        p.limit,
        abortCtrl.signal
      );
      const end = Math.min(rawPart.byteLength, p.sliceEndInPart);
      return rawPart.subarray(p.sliceStartInPart, end);
    }

    const out = new Uint8Array(byteLength);
    let written = 0;
    for (const p of plans) {
      const rawPart = await executeSingleAlignedUploadGetFile(
        handle,
        p.alignedOffset,
        p.limit,
        abortCtrl.signal
      );
      const sliceEnd = Math.min(rawPart.byteLength, p.sliceEndInPart);
      if (sliceEnd > p.sliceStartInPart) {
        const sub = rawPart.subarray(p.sliceStartInPart, sliceEnd);
        out.set(sub, p.destOffset);
        written += sub.byteLength;
      }
      if (rawPart.byteLength < p.limit) {
        // EOF des Chunks erreicht — keine weiteren RPCs hinter Dateiende feuern
        break;
      }
    }
    return written === byteLength ? out : out.subarray(0, written);
  } finally {
    _activeRangeAbortControllers.delete(requestId);
  }
}

// ============================================================================
// 10. SERVICE-WORKER MESSAGE-BRIDGE (`sw.js` <-> `tma-vault.ts`)
// ============================================================================
export function bindServiceWorkerStreamBridge(): void {
  if (_swBridgeBound || typeof navigator === "undefined" || !navigator.serviceWorker) return;
  _swBridgeBound = true;

  navigator.serviceWorker.addEventListener("message", async (event: MessageEvent) => {
    const data = event?.data;
    if (!data || typeof data !== "object") return;
    const replyPort = event.ports && event.ports[0];

    // 1. Stateless Meta-Recovery nach 30s SW-Sleep (Safari / Chrome MV3)
    if (data.type === "TP_GET_STREAM_META") {
      const streamId = String(data.streamId || "").trim();
      const source = _activeStreamSources.get(streamId) || null;
      if (replyPort) {
        try {
          replyPort.postMessage(source ? { ok: true, source } : { error: "Stream meta not found" });
        } finally {
          try {
            replyPort.close();
          } catch (_e) {}
        }
      }
      return;
    }

    // 2. Abbruch eines laufenden Chunk-Range-Downloads
    if (data.type === "TP_ABORT_CHUNK_RANGE") {
      const reqId = String(data.requestId || "").trim();
      const activeEntry = _activeRangeAbortControllers.get(reqId);
      if (activeEntry) {
        _activeRangeAbortControllers.delete(reqId);
        try {
          activeEntry.ctrl.abort();
        } catch (_e) {}
      }
      return;
    }

    // 3. Range-Slice aus einem Chunk über MTProto anfordern
    if (data.type === "TP_FETCH_CHUNK_RANGE") {
      if (!replyPort) return;
      const requestId = String(data.requestId || "req_" + Date.now());
      try {
        const slice = await downloadChunkByteRange({
          requestId,
          sourceId: String(data.sourceId || data.streamId || ""),
          chunkIndex: Number(data.chunkIndex || 0),
          uri: String(data.uri || ""),
          chunkSize: Number(data.chunkSize || 209_715_200),
          byteOffset: Number(data.byteOffset || 0),
          byteLength: Number(data.byteLength || 0)
        });
        // Copy into standalone transferable ArrayBuffer (auch sicher bei SharedArrayBuffer unter COOP/COEP)
        const copyBuf = new Uint8Array(slice).buffer;
        try {
          replyPort.postMessage({ ok: true, buffer: copyBuf }, [copyBuf]);
        } catch (_postErr) {}
      } catch (err: any) {
        const isAborted = err && err.name === "AbortError";
        try {
          replyPort.postMessage({
            ok: false,
            aborted: isAborted,
            error: String(err?.message || "MTProto Chunk-Download fehlgeschlagen")
          });
        } catch (_postErr) {}
      } finally {
        try {
          replyPort.close();
        } catch (_e) {}
      }
    }
  });
}

async function waitForServiceWorkerReadyWithTimeout(timeoutMs = 3500): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !navigator.serviceWorker) return null;
  try {
    const existingReg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
    if (!existingReg) {
      await navigator.serviceWorker.register("/sw.js").catch(() => null);
    }
  } catch (_e) {}

  let timer: any = null;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready.catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function registerStreamWithServiceWorker(source: TelePortStreamSource): Promise<void> {
  _activeStreamSources.set(source.source_id, source);
  bindServiceWorkerStreamBridge();

  if (typeof navigator === "undefined" || !navigator.serviceWorker) {
    const msg = "Dieser Browser unterstützt keinen Service Worker für verschlüsselte Web-Streams.";
    showTelePortBanner(msg, "error");
    throw new Error(msg);
  }

  const reg = await waitForServiceWorkerReadyWithTimeout(3500);
  const sw = navigator.serviceWorker.controller || reg?.active;
  if (!sw) {
    const msg = "Streaming-Service-Worker ist nicht aktiv – bitte Seite einmal neu laden.";
    showTelePortBanner(msg, "warn");
    throw new Error(msg);
  }

  // Falls Tab nach Hard-Reload noch nicht vom Service Worker kontrolliert wird, kurz auf controllerchange warten
  if (!navigator.serviceWorker.controller) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(t);
        navigator.serviceWorker.removeEventListener("controllerchange", done);
        resolve();
      };
      const t = setTimeout(done, 1200);
      navigator.serviceWorker.addEventListener("controllerchange", done, { once: true });
    });
    if (!navigator.serviceWorker.controller) {
      const msg = "Streaming-Service-Worker kontrolliert diesen Tab noch nicht (Hard-Reload?) – bitte Seite einmal normal neu laden.";
      showTelePortBanner(msg, "warn");
      throw new Error(msg);
    }
  }

  // Nach controllerchange stets den aktuell kontrollierenden Service Worker ansprechen
  const activeSw = navigator.serviceWorker.controller || sw;

  await new Promise<void>((resolve, reject) => {
    const chan = new MessageChannel();
    const timer = setTimeout(() => {
      try {
        chan.port1.close();
      } catch (_e) {}
      resolve();
    }, 1500);
    chan.port1.onmessage = (msgEvent: MessageEvent) => {
      clearTimeout(timer);
      try {
        chan.port1.close();
      } catch (_e) {}
      const ack = msgEvent?.data;
      if (ack && ack.ok === false) {
        const msg = String(ack.error || "Service-Worker Stream-Registrierung fehlgeschlagen.");
        showTelePortBanner(msg, "error");
        reject(new Error(msg));
        return;
      }
      resolve();
    };
    try {
      activeSw.postMessage(
        {
          type: "TP_REGISTER_STREAM",
          streamId: source.source_id,
          source
        },
        [chan.port2]
      );
    } catch (postErr) {
      clearTimeout(timer);
      try {
        chan.port1.close();
      } catch (_e) {}
      reject(postErr);
    }
  });
}

export async function unregisterStreamAndCleanupBotMessages(sourceId: string): Promise<void> {
  _activeStreamSources.delete(sourceId);

  // Alle laufenden MTProto-Range-Downloads dieser Quelle sofort abbrechen
  for (const [reqId, activeEntry] of _activeRangeAbortControllers.entries()) {
    if (activeEntry.sourceId === sourceId) {
      _activeRangeAbortControllers.delete(reqId);
      try {
        activeEntry.ctrl.abort();
      } catch (_e) {}
    }
  }

  const blockPrefix = `${sourceId}:`;
  for (const key of _alignedBlockCache.keys()) {
    if (key.startsWith(blockPrefix)) {
      _alignedBlockCache.delete(key);
    }
  }
  for (const key of _inFlightBlockDownloads.keys()) {
    if (key.startsWith(blockPrefix)) {
      _inFlightBlockDownloads.delete(key);
    }
  }

  // Lokalen Chunk-Cache des Streams bereinigen; Bot-DM-Nachrichten bleiben für Worker-LRU-3-Idempotency erhalten
  // (der Worker löscht automatisch per LRU-3-Eviction; clientseitiges revoke würde 6h-Replay-Lockout verursachen).
  for (const [key, handle] of _resolvedChunksSync.entries()) {
    if (handle.sourceId === sourceId) {
      _resolvedChunksSync.delete(key);
      _resolvedChunksMap.delete(key);
    }
  }
  for (const key of _resolvedChunksMap.keys()) {
    if (key.startsWith(`${sourceId}::`)) {
      _resolvedChunksMap.delete(key);
    }
  }
  for (const key of _chunkRefreshInFlight.keys()) {
    if (key.startsWith(`${sourceId}::`)) {
      _chunkRefreshInFlight.delete(key);
    }
  }

  try {
    const reg =
      typeof navigator !== "undefined" && navigator.serviceWorker
        ? await navigator.serviceWorker.getRegistration().catch(() => undefined)
        : undefined;
    const sw = navigator.serviceWorker?.controller || reg?.active;
    if (sw) {
      sw.postMessage({ type: "TP_UNREGISTER_STREAM", streamId: sourceId });
    }
  } catch (_e) {}
}

// ============================================================================
// 11. UI: BANNER, SCHLANKER MTPROTO-LOGIN-DIALOG & WEB-VIDEO-PLAYER
// ============================================================================
export function showTelePortBanner(message: string, level: "warn" | "error" | "info" = "warn"): void {
  const win = window as any;
  const icon = level === "error" ? "❌" : level === "info" ? "ℹ️" : "⚠️";
  if (typeof win.showHudToast === "function") {
    win.showHudToast(`${icon} ${message}`);
  }
  if (typeof document === "undefined") return;

  const borderColor =
    level === "error"
      ? "rgba(244,63,94,0.85)"
      : level === "info"
        ? "rgba(56,189,248,0.75)"
        : "rgba(245,158,11,0.75)";

  let banner = document.getElementById("tpVaultGlobalBanner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "tpVaultGlobalBanner";
    banner.style.cssText =
      "position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:999999;max-width:92vw;width:540px;" +
      "background:rgba(15,23,42,0.97);border:1px solid " +
      borderColor +
      ";color:#f8fafc;padding:12px 16px;" +
      "border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:13px;font-weight:700;";
    document.body.appendChild(banner);
  } else {
    banner.style.borderColor = borderColor;
  }
  banner.innerHTML =
    `<span>${icon} ${escapeHtml(message)}</span>` +
    `<button type="button" id="tpVaultBannerDismissBtn" style="background:rgba(255,255,255,0.12);border:none;color:#fff;padding:4px 10px;border-radius:8px;cursor:pointer;font-weight:700">OK</button>`;
  banner.querySelector("#tpVaultBannerDismissBtn")?.addEventListener("click", () => {
    banner?.remove();
  });
}

function escapeHtml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function promptEmergencyVaultConfigModalIfNeeded(): Promise<TelePortVaultConfig | null> {
  if (typeof document === "undefined") return null;
  document.getElementById("tpEmergencyVaultConfigOverlay")?.remove();
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.id = "tpEmergencyVaultConfigOverlay";
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:999998;background:rgba(2,6,23,0.88);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:16px;";
    overlay.innerHTML = `
      <div style="background:#0f172a;border:1px solid rgba(56,189,248,0.45);border-radius:14px;max-width:420px;width:100%;padding:18px;color:#f8fafc;box-shadow:0 20px 50px rgba(0,0,0,0.8)">
        <div style="font-size:15px;font-weight:800;margin-bottom:6px;color:#38bdf8">🛡️ Lokales 0-Worker Notfall-Profil</div>
        <div style="font-size:12px;color:#94a3b8;margin-bottom:12px">
          Kein Cloudflare-Worker erreichbar. Für den direkten serverlosen MTProto-Modus (<code>direct_mtproto</code>) wird dein lokales Telegram-API-Profil verschlüsselt im Browser hinterlegt.
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px">
          <input id="tpEmergApiIdInp" type="number" placeholder="Telegram api_id" style="background:#1e293b;border:1px solid #334155;color:#fff;padding:8px 10px;border-radius:8px;font-size:13px" />
          <input id="tpEmergApiHashInp" type="password" placeholder="Telegram api_hash" style="background:#1e293b;border:1px solid #334155;color:#fff;padding:8px 10px;border-radius:8px;font-size:13px" />
          <input id="tpEmergBotUserInp" type="text" placeholder="Delivery-Bot @username (optional bei Direkt-Kanal)" style="background:#1e293b;border:1px solid #334155;color:#fff;padding:8px 10px;border-radius:8px;font-size:13px" />
        </div>
        <div id="tpEmergErrMsg" style="font-size:12px;color:#fb7185;min-height:16px;margin-bottom:8px"></div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" id="tpEmergCancelBtn" style="background:#1e293b;border:1px solid #475569;color:#cbd5e1;padding:7px 14px;border-radius:8px;cursor:pointer;font-size:12.5px">Abbrechen</button>
          <button type="button" id="tpEmergSaveBtn" style="background:#0284c7;border:none;color:#fff;padding:7px 14px;border-radius:8px;cursor:pointer;font-weight:700;font-size:12.5px">Verschlüsselt speichern</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const errEl = overlay.querySelector("#tpEmergErrMsg") as HTMLElement | null;
    const finish = (val: TelePortVaultConfig | null) => {
      window.removeEventListener("keydown", onEsc);
      overlay.remove();
      resolve(val);
    };
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        finish(null);
      }
    };
    window.addEventListener("keydown", onEsc);

    overlay.querySelector("#tpEmergCancelBtn")?.addEventListener("click", () => {
      finish(null);
    });
    const saveBtn = overlay.querySelector("#tpEmergSaveBtn") as HTMLButtonElement | null;
    saveBtn?.addEventListener("click", () => {
      const apiId = Number((overlay.querySelector("#tpEmergApiIdInp") as HTMLInputElement)?.value || 0);
      const apiHash = String((overlay.querySelector("#tpEmergApiHashInp") as HTMLInputElement)?.value || "").trim();
      const botUser = String((overlay.querySelector("#tpEmergBotUserInp") as HTMLInputElement)?.value || "")
        .replace(/^@/, "")
        .trim();
      if (!(apiId > 0) || apiHash.length < 16) {
        if (errEl) {
          errEl.textContent = "Bitte gültige numerische api_id und api_hash (mind. 16 Zeichen) eingeben.";
        }
        return;
      }
      finish({
        api_id: apiId,
        api_hash: apiHash,
        active_bot_username: botUser,
        serverless_direct_mode: true
      });
    });
    ["#tpEmergApiIdInp", "#tpEmergApiHashInp", "#tpEmergBotUserInp"].forEach((sel) => {
      overlay.querySelector(sel)?.addEventListener("keydown", (ev: Event) => {
        if ((ev as KeyboardEvent).key === "Enter") {
          ev.preventDefault();
          saveBtn?.click();
        }
      });
    });
  });
}

async function runInteractiveMtprotoLoginDialog(client: any, cfg: TelePortVaultConfig): Promise<string> {
  if (typeof document === "undefined") {
    throw new Error("MTProto-Login benötigt eine Browser-Umgebung.");
  }
  document.getElementById("tpMtprotoLoginModalOverlay")?.remove();

  return new Promise<string>((resolve, reject) => {
    let qrPollTimer: any = null;
    let onLoginEsc: ((ev: KeyboardEvent) => void) | null = null;
    const cleanupModal = () => {
      if (qrPollTimer) {
        clearInterval(qrPollTimer);
        qrPollTimer = null;
      }
      if (onLoginEsc) {
        window.removeEventListener("keydown", onLoginEsc);
        onLoginEsc = null;
      }
      document.getElementById("tpMtprotoLoginModalOverlay")?.remove();
    };

    const overlay = document.createElement("div");
    overlay.id = "tpMtprotoLoginModalOverlay";
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:999998;background:rgba(2,6,23,0.9);backdrop-filter:blur(12px);display:flex;align-items:center;justify-content:center;padding:16px;";

    overlay.innerHTML = `
      <div style="background:#0f172a;border:1px solid rgba(56,189,248,0.45);border-radius:16px;max-width:430px;width:100%;padding:20px;color:#f8fafc;box-shadow:0 24px 60px rgba(0,0,0,0.85)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div style="font-size:16px;font-weight:800;color:#f8fafc">🔐 Einmaliger TelePort MTProto-Login</div>
          <button type="button" id="tpLoginCloseBtn" style="background:transparent;border:none;color:#94a3b8;font-size:18px;cursor:pointer">✕</button>
        </div>
        <div style="font-size:12px;color:#94a3b8;margin-bottom:14px">
          Für 200-MB-Direktstreams im Browser verbindet sich dein Tab direkt per WebSocket + WebCrypto mit Telegram. Die Session bleibt lokal in IndexedDB gespeichert.
        </div>

        <div style="display:flex;gap:6px;margin-bottom:14px">
          <button type="button" id="tpTabPhoneBtn" style="flex:1;background:#0284c7;border:none;color:#fff;padding:7px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer">📱 Telefonnummer</button>
          <button type="button" id="tpTabQrBtn" style="flex:1;background:#1e293b;border:1px solid #334155;color:#cbd5e1;padding:7px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer">📷 QR-Login</button>
        </div>

        <div id="tpLoginStepPhoneBox">
          <label style="display:block;font-size:11.5px;color:#cbd5e1;margin-bottom:4px">Telefonnummer (internationales Format):</label>
          <input id="tpLoginPhoneInp" type="tel" placeholder="+49 170 1234567" style="width:100%;box-sizing:border-box;background:#1e293b;border:1px solid #334155;color:#fff;padding:9px 11px;border-radius:8px;font-size:13.5px;margin-bottom:10px" />
          <button type="button" id="tpSendCodeBtn" style="width:100%;background:#0284c7;border:none;color:#fff;padding:9px;border-radius:8px;font-weight:700;font-size:13px;cursor:pointer">Telegram-Code anfordern</button>
        </div>

        <div id="tpLoginStepQrBox" style="display:none;text-align:center;padding:10px 0">
          <div id="tpQrTokenLinkBox" style="background:#1e293b;border:1px dashed #38bdf8;border-radius:12px;padding:14px;margin-bottom:8px;font-size:12px;color:#e2e8f0">
            Erzeuge Telegram-Login-Token...
          </div>
          <div style="font-size:11px;color:#94a3b8">In Telegram unter <b>Einstellungen → Geräte → Desktop-Gerät koppeln</b> bestätigen.</div>
        </div>

        <div id="tpLoginStepCodeBox" style="display:none">
          <label style="display:block;font-size:11.5px;color:#cbd5e1;margin-bottom:4px">5-stelliger Telegram-Code:</label>
          <input id="tpLoginCodeInp" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="12345" style="width:100%;box-sizing:border-box;background:#1e293b;border:1px solid #334155;color:#fff;padding:9px 11px;border-radius:8px;font-size:14px;letter-spacing:2px;margin-bottom:10px" />
          <button type="button" id="tpVerifyCodeBtn" style="width:100%;background:#059669;border:none;color:#fff;padding:9px;border-radius:8px;font-weight:700;font-size:13px;cursor:pointer">Code bestätigen</button>
        </div>

        <div id="tpLoginStep2faBox" style="display:none">
          <label id="tp2faHintLabel" style="display:block;font-size:11.5px;color:#cbd5e1;margin-bottom:4px">2FA Cloud-Passwort (optional):</label>
          <input id="tpLogin2faInp" type="password" placeholder="Telegram 2FA-Passwort" style="width:100%;box-sizing:border-box;background:#1e293b;border:1px solid #334155;color:#fff;padding:9px 11px;border-radius:8px;font-size:13.5px;margin-bottom:10px" />
          <button type="button" id="tpVerify2faBtn" style="width:100%;background:#059669;border:none;color:#fff;padding:9px;border-radius:8px;font-weight:700;font-size:13px;cursor:pointer">2FA-Passwort bestätigen</button>
        </div>

        <div id="tpLoginStatusMsg" style="margin-top:10px;font-size:12px;color:#38bdf8;min-height:18px"></div>
      </div>
    `;
    document.body.appendChild(overlay);

    const statusEl = overlay.querySelector("#tpLoginStatusMsg") as HTMLElement;
    const phoneBox = overlay.querySelector("#tpLoginStepPhoneBox") as HTMLElement;
    const qrBox = overlay.querySelector("#tpLoginStepQrBox") as HTMLElement;
    const codeBox = overlay.querySelector("#tpLoginStepCodeBox") as HTMLElement;
    const twoFaBox = overlay.querySelector("#tpLoginStep2faBox") as HTMLElement;
    const tabPhoneBtn = overlay.querySelector("#tpTabPhoneBtn") as HTMLButtonElement;
    const tabQrBtn = overlay.querySelector("#tpTabQrBtn") as HTMLButtonElement;

    let modalClosed = false;
    let authActionInFlight = false;

    const setStatus = (msg: string, isErr = false) => {
      if (statusEl) {
        statusEl.style.color = isErr ? "#fb7185" : "#38bdf8";
        statusEl.textContent = msg;
      }
    };

    const show2faStepWithHint = async () => {
      phoneBox.style.display = "none";
      qrBox.style.display = "none";
      codeBox.style.display = "none";
      twoFaBox.style.display = "block";
      const hintLbl = overlay.querySelector("#tp2faHintLabel");
      if (hintLbl && typeof client.getPasswordHint === "function") {
        try {
          const hint = await client.getPasswordHint();
          if (hint) {
            hintLbl.textContent = `2FA-Passwort (Hinweis: ${hint}):`;
          }
        } catch (_e) {}
      }
      setStatus("🔒 2FA-Passwort erforderlich.");
    };

    const finishSuccess = async (authResult?: any) => {
      if (modalClosed) return;
      modalClosed = true;
      if (qrPollTimer) {
        clearInterval(qrPollTimer);
        qrPollTimer = null;
      }

      if (authResult) {
        await persistQrLoginAuthorizationState(client, authResult);
      }

      const check = await checkMtkrutoAuthorized(client);
      if (check.authorized && check.userId && /^\d+$/.test(check.userId)) {
        cleanupModal();
        resolve(check.userId);
      } else {
        modalClosed = false;
        setStatus(
          "Autorisierung konnte nicht verifiziert werden – bitte Login erneut abschließen.",
          true
        );
      }
    };

    const cancelLoginModal = () => {
      if (modalClosed) return;
      modalClosed = true;
      cleanupModal();
      reject(new Error("MTProto-Login vom Nutzer abgebrochen."));
    };
    onLoginEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        cancelLoginModal();
      }
    };
    window.addEventListener("keydown", onLoginEsc);

    overlay.querySelector("#tpLoginCloseBtn")?.addEventListener("click", cancelLoginModal);

    tabPhoneBtn?.addEventListener("click", () => {
      if (qrPollTimer) {
        clearInterval(qrPollTimer);
        qrPollTimer = null;
      }
      tabPhoneBtn.style.background = "#0284c7";
      tabQrBtn.style.background = "#1e293b";
      qrBox.style.display = "none";
      codeBox.style.display = "none";
      twoFaBox.style.display = "none";
      phoneBox.style.display = "block";
    });

    let qrPollInFlight = false;
    tabQrBtn?.addEventListener("click", async () => {
      if (qrPollTimer) {
        clearInterval(qrPollTimer);
        qrPollTimer = null;
      }
      tabQrBtn.style.background = "#0284c7";
      tabPhoneBtn.style.background = "#1e293b";
      phoneBox.style.display = "none";
      codeBox.style.display = "none";
      twoFaBox.style.display = "none";
      qrBox.style.display = "block";
      setStatus("");

      let qrFatalStop = false;
      let qrBackoffUntil = 0;

      const pollQrToken = async () => {
        if (modalClosed || qrPollInFlight || qrFatalStop || qrBox.style.display === "none") return;
        if (Date.now() < qrBackoffUntil) return;
        qrPollInFlight = true;
        try {
          const res = await client.invoke({
            _: "auth.exportLoginToken",
            api_id: Number(cfg.api_id),
            api_hash: String(cfg.api_hash),
            except_ids: []
          });
          if (res?._ === "auth.loginTokenSuccess") {
            await finishSuccess(res);
            return;
          }
          if (res?._ === "auth.loginTokenMigrateTo" && Number(res?.dc_id) > 0 && res?.token) {
            // Haupt-Client zuerst auf Ziel-DC migrieren, bevor auth.importLoginToken ausgeführt wird
            await migrateMainClientToDcForQrLogin(client, Number(res.dc_id));
            const migrated = await client.invoke({
              _: "auth.importLoginToken",
              token: toBytesUint8(res.token)
            });
            if (migrated?._ === "auth.loginTokenSuccess") {
              await finishSuccess(migrated);
              return;
            }
          }
          const tokenBytes = toBytesUint8(res?.token);
          if (tokenBytes.byteLength > 0) {
            const tgLoginUri = "tg://login?token=" + base64UrlEncodeBytes(tokenBytes);
            const qrContainer = overlay.querySelector("#tpQrTokenLinkBox");
            if (qrContainer) {
              qrContainer.innerHTML =
                `<div style="margin-bottom:8px;font-weight:700;color:#38bdf8">QR-Token aktiv</div>` +
                `<a href="${escapeHtml(tgLoginUri)}" style="display:inline-block;background:#0284c7;color:#fff;text-decoration:none;padding:8px 14px;border-radius:8px;font-weight:700;margin-bottom:6px">🔗 Direkt in Telegram-App bestätigen</a>` +
                `<div style="font-family:monospace;font-size:10.5px;word-break:break-all;color:#94a3b8">${escapeHtml(tgLoginUri)}</div>`;
            }
          }
        } catch (err: any) {
          const msg = String(err?.errorMessage || err?.error_message || err?.message || "");
          if (msg.includes("SESSION_PASSWORD_NEEDED")) {
            qrFatalStop = true;
            if (qrPollTimer) {
              clearInterval(qrPollTimer);
              qrPollTimer = null;
            }
            await show2faStepWithHint();
            return;
          }
          const floodSecProp = typeof err?.seconds === "number" && err.seconds > 0 ? err.seconds : 0;
          const floodMatch = msg.match(/FLOOD_WAIT_(\d+)/i);
          const floodSec = floodSecProp || (floodMatch && floodMatch[1] ? parseInt(floodMatch[1], 10) : 0);
          if (floodSec > 0) {
            const waitSec = Math.min(60, Math.max(3, floodSec));
            qrBackoffUntil = Date.now() + waitSec * 1000;
            setStatus(`⏳ Telegram Flood-Wait: nächster QR-Abruf in ${waitSec}s...`, true);
            return;
          }
          if (/AUTH_TOKEN_EXPIRED/i.test(msg)) {
            setStatus("🔄 QR-Token abgelaufen – erzeuge neuen Token...");
            return;
          }
          qrFatalStop = true;
          if (qrPollTimer) {
            clearInterval(qrPollTimer);
            qrPollTimer = null;
          }
          const qrContainer = overlay.querySelector("#tpQrTokenLinkBox");
          if (qrContainer) {
            qrContainer.textContent = "QR-Login derzeit nicht verfügbar – bitte nutze den Telefonnummer-Login.";
          }
          setStatus(`QR-Login fehlgeschlagen: ${msg || "Unbekannter Fehler"}`, true);
        } finally {
          qrPollInFlight = false;
        }
      };

      await pollQrToken();
      if (!modalClosed && !qrFatalStop && qrBox.style.display !== "none") {
        if (qrPollTimer) clearInterval(qrPollTimer);
        qrPollTimer = setInterval(pollQrToken, 3000);
      }
    });

    overlay.querySelector("#tpSendCodeBtn")?.addEventListener("click", async () => {
      if (authActionInFlight || modalClosed) return;
      const phone = String((overlay.querySelector("#tpLoginPhoneInp") as HTMLInputElement)?.value || "").trim();
      if (!phone) {
        setStatus("Bitte gib deine Telefonnummer ein.", true);
        return;
      }
      if (typeof client.sendCode !== "function") {
        setStatus("MTProto sendCode wird von diesem Client nicht unterstützt.", true);
        return;
      }
      authActionInFlight = true;
      setStatus("⏳ Sende Code-Anfrage an Telegram...");
      try {
        await client.sendCode(phone);
        phoneBox.style.display = "none";
        qrBox.style.display = "none";
        codeBox.style.display = "block";
        setStatus("📩 Code wurde an deine Telegram-App gesendet.");
      } catch (e: any) {
        setStatus(String(e?.errorMessage || e?.message || "Code-Versand fehlgeschlagen."), true);
      } finally {
        authActionInFlight = false;
      }
    });

    overlay.querySelector("#tpVerifyCodeBtn")?.addEventListener("click", async () => {
      if (authActionInFlight || modalClosed) return;
      const code = String((overlay.querySelector("#tpLoginCodeInp") as HTMLInputElement)?.value || "").trim();
      if (!code) {
        setStatus("Bitte gib den Telegram-Code ein.", true);
        return;
      }
      if (typeof client.checkCode !== "function") {
        setStatus("MTProto checkCode wird von diesem Client nicht unterstützt.", true);
        return;
      }
      authActionInFlight = true;
      setStatus("⏳ Prüfe Code...");
      try {
        const checkRes = await client.checkCode(code);
        if (checkRes?.type === "passwordRequired") {
          await show2faStepWithHint();
        } else if (checkRes?.type === "invalidCode") {
          setStatus("Ungültiger Telegram-Code – bitte erneut versuchen.", true);
        } else if (checkRes?.type === "signUpRequired") {
          setStatus("Dieses Telegram-Konto ist noch nicht registriert.", true);
        } else {
          await finishSuccess();
        }
      } catch (e: any) {
        if (String(e?.errorMessage || e?.message || "").includes("PASSWORD")) {
          await show2faStepWithHint();
        } else {
          setStatus(String(e?.errorMessage || e?.message || "Ungültiger Code."), true);
        }
      } finally {
        authActionInFlight = false;
      }
    });

    overlay.querySelector("#tpVerify2faBtn")?.addEventListener("click", async () => {
      if (authActionInFlight || modalClosed) return;
      const pw = String((overlay.querySelector("#tpLogin2faInp") as HTMLInputElement)?.value || "");
      if (!pw) {
        setStatus("Bitte gib dein 2FA-Passwort ein.", true);
        return;
      }
      if (typeof client.checkPassword !== "function") {
        setStatus("MTProto checkPassword wird von diesem Client nicht unterstützt.", true);
        return;
      }
      authActionInFlight = true;
      setStatus("⏳ Prüfe 2FA-Passwort...");
      try {
        const pwRes = await client.checkPassword(pw);
        if (pwRes?.type === "invalidPassword") {
          setStatus("Falsches 2FA-Passwort – bitte erneut versuchen.", true);
        } else {
          await finishSuccess();
        }
      } catch (e: any) {
        setStatus(String(e?.errorMessage || e?.message || "Falsches 2FA-Passwort."), true);
      } finally {
        authActionInFlight = false;
      }
    });

    const wireEnterSubmit = (inputSelector: string, btnSelector: string) => {
      overlay.querySelector(inputSelector)?.addEventListener("keydown", (ev: Event) => {
        if ((ev as KeyboardEvent).key === "Enter") {
          ev.preventDefault();
          (overlay.querySelector(btnSelector) as HTMLButtonElement | null)?.click();
        }
      });
    };
    wireEnterSubmit("#tpLoginPhoneInp", "#tpSendCodeBtn");
    wireEnterSubmit("#tpLoginCodeInp", "#tpVerifyCodeBtn");
    wireEnterSubmit("#tpLogin2faInp", "#tpVerify2faBtn");
  });
}

// ============================================================================
// 12. HAUPT-EINSTIEGSPUNKT FÜR BROWSER-STREAM-START (`playWebStream`)
// ============================================================================
function normalizeSourceChunksOrdered(source: TelePortStreamSource): TelePortStreamSource {
  let runningOffset = 0;
  const normalizedChunks = source.chunks
    .map((c) => {
      const size = Number(c?.size);
      const offset = Number.isFinite(Number(c?.offset)) ? Number(c.offset) : runningOffset;
      runningOffset = offset + (Number.isFinite(size) && size > 0 ? size : 0);
      return {
        ...c,
        uri: String(c?.uri || ""),
        size: Number.isFinite(size) && size >= 0 ? size : 0,
        offset
      };
    })
    .sort((a, b) => a.offset - b.offset);
  return {
    ...source,
    chunks: normalizedChunks
  };
}

export async function playWebStream(payload: {
  source: TelePortStreamSource;
  title?: string;
  episode_title?: string;
  media_id?: string;
  media_type?: "movie" | "tv" | string;
  tmdb_id?: number;
  season?: number;
  episode?: number;
  resume_position_sec?: number;
}): Promise<{ ok: boolean; error?: string }> {
  const win = window as any;

  // Sicherheits-Weiche: In der Android/Fire-TV-APK ist dieses Bundle komplett deaktiviert!
  if (Boolean(win.TelePortNative)) {
    if (typeof win.TelePortNative.playSource === "function") {
      win.TelePortNative.playSource(JSON.stringify(payload));
    }
    return { ok: true };
  }

  const rawSource = payload?.source;
  if (!rawSource || !rawSource.source_id || !Array.isArray(rawSource.chunks) || rawSource.chunks.length === 0) {
    return { ok: false, error: "Ungültiges Stream-Source-Manifest." };
  }
  // Chunks identisch zu sw.js nach offset sortieren, damit chunkIndex=0 garantiert Offset 0 entspricht
  const source = normalizeSourceChunksOrdered(rawSource);
  const normalizedPayload = { ...payload, source };

  // 1. Vorab-Format-Check per HTMLVideoElement.prototype.canPlayType
  const formatCheck = checkBrowserCanPlaySource(source);
  if (!formatCheck.playable) {
    showTelePortBanner(
      formatCheck.notice ||
        "Dieses Audio-/Container-Format (z. B. Dolby AC3/DTS/MKV) benötigt die TelePort Android- / Fire-TV-App",
      "warn"
    );
    return { ok: false, error: formatCheck.notice };
  }

  // 2. 2-Tab-Sperre per navigator.locks + navigator.storage.persist()
  const lockCheck = await acquireSingleTabStreamLock();
  if (!lockCheck.ok) {
    return { ok: false, error: lockCheck.notice };
  }

  const myPlaySeq = ++_playWebStreamSeq;

  try {
    // Vorherigen aktiven Stream/Overlay sauber abbauen BEVOR der neue Stream (ggf. mit gleicher source_id!) registriert wird
    if (_activeOverlayCleanupFn) {
      const prevCleanup = _activeOverlayCleanupFn;
      _activeOverlayCleanupFn = null;
      await prevCleanup(false).catch(() => {});
    }
    if (myPlaySeq !== _playWebStreamSeq) {
      return { ok: false, error: "Durch neueren Stream-Start ersetzt." };
    }

    // 3. MTProto-Client verbinden & ggf. einmaligen Login-Dialog öffnen
    await ensureMtprotoClientConnectedAndAuthorized();
    if (myPlaySeq !== _playWebStreamSeq) {
      return { ok: false, error: "Durch neueren Stream-Start ersetzt." };
    }

    // 4. Stream-Metadaten bei sw.js registrieren (/__tp_stream/<source_id>)
    await registerStreamWithServiceWorker(source);
    if (myPlaySeq !== _playWebStreamSeq) {
      return { ok: false, error: "Durch neueren Stream-Start ersetzt." };
    }

    // 5. Ersten Chunk (Chunk 0, Offset 0) vorab auflösen und In-App-<video>-Player öffnen
    await ensureChunkMessageResolved(source.source_id, 0, source.chunks[0].uri);
    if (myPlaySeq !== _playWebStreamSeq) {
      return { ok: false, error: "Durch neueren Stream-Start ersetzt." };
    }
    openInAppWebStreamPlayerOverlay(normalizedPayload);

    return { ok: true };
  } catch (err: any) {
    if (myPlaySeq === _playWebStreamSeq) {
      await unregisterStreamAndCleanupBotMessages(source.source_id).catch(() => {});
      releaseSingleTabStreamLock();
    }
    throw err;
  }
}

function openInAppWebStreamPlayerOverlay(payload: {
  source: TelePortStreamSource;
  title?: string;
  episode_title?: string;
  media_id?: string;
  media_type?: "movie" | "tv" | string;
  tmdb_id?: number;
  season?: number;
  episode?: number;
  resume_position_sec?: number;
}): void {
  if (typeof document === "undefined") return;
  const win = window as any;
  const source = payload.source;
  const streamUrl = `/__tp_stream/${encodeURIComponent(source.source_id)}`;

  document.getElementById("tpWebStreamPlayerOverlay")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "tpWebStreamPlayerOverlay";
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:999995;background:#000;display:flex;flex-direction:column;";

  const headerTitle = [payload.title || "TelePort Stream", payload.episode_title || ""]
    .filter(Boolean)
    .join(" · ");

  overlay.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 18px;background:linear-gradient(180deg,rgba(2,6,23,0.92),transparent);color:#f8fafc;z-index:2">
      <div style="font-size:14.5px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
        🎬 ${escapeHtml(headerTitle)} <span style="font-size:11.5px;color:#38bdf8;margin-left:8px">${escapeHtml(source.resolution || "1080p")}</span>
      </div>
      <button type="button" id="tpWebStreamCloseBtn" style="background:rgba(15,23,42,0.85);border:1px solid rgba(148,163,184,0.35);color:#fff;padding:6px 14px;border-radius:8px;cursor:pointer;font-weight:700;font-size:12.5px">✕ Schließen</button>
    </div>
    <video id="tpWebStreamVideoEl" controls autoplay playsinline style="flex:1;width:100%;height:100%;max-height:calc(100vh - 56px);background:#000;outline:none" src="${escapeHtml(streamUrl)}"></video>
  `;

  document.body.appendChild(overlay);
  const videoEl = overlay.querySelector("#tpWebStreamVideoEl") as HTMLVideoElement;
  const closeBtn = overlay.querySelector("#tpWebStreamCloseBtn") as HTMLButtonElement;

  if (videoEl && Number(payload.resume_position_sec) > 2) {
    videoEl.addEventListener(
      "loadedmetadata",
      () => {
        try {
          const reqResume = Number(payload.resume_position_sec);
          const dur = videoEl.duration;
          if (Number.isFinite(dur) && dur > 10) {
            // Nicht direkt ans Dateiende springen, falls Film bereits fast zu Ende war
            const clamped = reqResume >= dur - 5 ? 0 : Math.max(0, Math.min(reqResume, dur - 5));
            if (clamped > 2) videoEl.currentTime = clamped;
          } else {
            videoEl.currentTime = reqResume;
          }
        } catch (_e) {}
      },
      { once: true }
    );
  }

  let cleanedUp = false;

  const onVideoError = () => {
    if (cleanedUp) return;
    const mediaErrCode = videoEl?.error?.code || 0;
    const reason =
      mediaErrCode === 3 || mediaErrCode === 4
        ? "Video-Format oder Stream-Quelle konnte vom Browser nicht dekodiert werden."
        : "Stream-Wiedergabe wurde unterbrochen (Netzwerk/Service-Worker-Fehler).";
    showTelePortBanner(reason, "error");
  };
  videoEl?.addEventListener("error", onVideoError);

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      void closeAndCleanup(true);
    }
  };
  window.addEventListener("keydown", onKeyDown);

  const onPageHide = () => {
    // Synchrones Cleanup beim Tab-Schließen/Reload, damit kein stream_key/stream_iv im SW-RAM verbleibt
    _activeStreamSources.delete(source.source_id);
    for (const [reqId, activeEntry] of _activeRangeAbortControllers.entries()) {
      if (activeEntry.sourceId === source.source_id) {
        _activeRangeAbortControllers.delete(reqId);
        try {
          activeEntry.ctrl.abort();
        } catch (_e) {}
      }
    }
    try {
      navigator.serviceWorker?.controller?.postMessage({
        type: "TP_UNREGISTER_STREAM",
        streamId: source.source_id
      });
    } catch (_e) {}
    // Overlay & Tab-Lock zusätzlich schließen, damit nach bfcache-Rückkehr kein toter Player verbleibt
    void closeAndCleanup(true);
  };
  window.addEventListener("pagehide", onPageHide);

  let detachTracking: (() => void) | null = null;
  if (
    videoEl &&
    win.TelePortCatalog &&
    typeof win.TelePortCatalog.attachVideoElementTracking === "function"
  ) {
    try {
      detachTracking = win.TelePortCatalog.attachVideoElementTracking(videoEl, {
        media_id: String(payload.media_id || ""),
        media_type: payload.media_type === "tv" ? "tv" : payload.media_type === "movie" ? "movie" : undefined,
        tmdb_id: Number(payload.tmdb_id) > 0 ? Number(payload.tmdb_id) : undefined,
        season: Number(payload.season || 0),
        episode: Number(payload.episode || 0),
        title: String(payload.title || ""),
        episode_title: String(payload.episode_title || "")
      });
    } catch (_e) {}
  }

  const closeAndCleanup = async (shouldReleaseLock = true): Promise<void> => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("pagehide", onPageHide);
    videoEl?.removeEventListener("error", onVideoError);
    if (_activeOverlayCleanupFn === closeAndCleanup) {
      _activeOverlayCleanupFn = null;
    }
    try {
      if (detachTracking) {
        detachTracking();
        detachTracking = null;
      }
      if (videoEl) {
        const pos = Number.isFinite(videoEl.currentTime) ? Math.floor(videoEl.currentTime) : 0;
        const dur = Number.isFinite(videoEl.duration) ? Math.floor(videoEl.duration) : 0;
        const closeSyncFn =
          win.TelePortCatalog &&
          (typeof win.TelePortCatalog.onPlaybackStop === "function"
            ? win.TelePortCatalog.onPlaybackStop.bind(win.TelePortCatalog)
            : typeof win.TelePortCatalog.onPlayerCloseOrPause === "function"
              ? win.TelePortCatalog.onPlayerCloseOrPause.bind(win.TelePortCatalog)
              : null);
        if (pos > 5 && closeSyncFn) {
          closeSyncFn({
            media_id: String(payload.media_id || ""),
            media_type:
              payload.media_type === "tv" ? "tv" : payload.media_type === "movie" ? "movie" : undefined,
            tmdb_id: Number(payload.tmdb_id) > 0 ? Number(payload.tmdb_id) : undefined,
            season: Number(payload.season || 0),
            episode: Number(payload.episode || 0),
            position_sec: pos,
            duration_sec: dur,
            title: String(payload.title || ""),
            episode_title: String(payload.episode_title || "")
          }).catch(() => {});
        }
        videoEl.pause();
        videoEl.removeAttribute("src");
        videoEl.load();
      }
    } catch (_e) {}

    overlay.remove();
    await unregisterStreamAndCleanupBotMessages(source.source_id).catch(() => {});
    if (shouldReleaseLock) {
      releaseSingleTabStreamLock();
    }

    if (typeof win.__restoreLastFocus === "function") {
      try {
        win.__restoreLastFocus();
      } catch (_e) {}
    }
  };

  _activeOverlayCleanupFn = closeAndCleanup;
  closeBtn?.addEventListener("click", () => {
    void closeAndCleanup(true);
  });
}

// Global exportieren für IIFE (`window.TelePortVault`)
const TelePortVaultApi = {
  checkBrowserCanPlaySource,
  acquireSingleTabStreamLock,
  releaseSingleTabStreamLock,
  fetchTelePortVaultConfig,
  saveEmergencyVaultProfileEncrypted,
  loadEmergencyVaultProfileDecrypted,
  ensureMtprotoClientConnectedAndAuthorized,
  ensureChunkMessageResolved,
  plan1MbAlignedGetFileCalls,
  downloadChunkByteRange,
  bindServiceWorkerStreamBridge,
  unregisterStreamAndCleanupBotMessages,
  playWebStream
};

if (typeof window !== "undefined") {
  (window as any).TelePortVault = TelePortVaultApi;
  bindServiceWorkerStreamBridge();
}

export default TelePortVaultApi;
