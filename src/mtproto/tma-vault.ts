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
  credential_source?: "custom" | "server" | "emergency";
  server_tg_api_configured?: boolean;
}

export interface CustomTgApiCredentials {
  custom_tg_api_id: number;
  custom_tg_api_hash: string;
  updated_at?: number;
}

export interface CustomTgApiCredentialMetadata {
  has_custom: boolean;
  custom_tg_api_id: number;
  masked_hash: string;
  updated_at?: number;
}

export interface TgApiCredentialStatus {
  source: "custom" | "server" | "none";
  has_custom: boolean;
  custom_tg_api_id: number | null;
  custom_api_id: number | null;
  custom_api_hash_masked: string;
  server_loaded: boolean;
  server_configured: boolean;
  server_api_id: number | null;
  active_api_id: number | null;
  active_bot_username: string;
  mtproto_logged_in: boolean;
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
  botUsername: string;
  botUserId: string;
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
const CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY = "tp_v1_custom_tg_api_credentials_v1";
const CUSTOM_TG_API_SECURE_STORAGE_KEY = "tp_v1_custom_tg_api_hash_enc_v2";
const LAST_MTPROTO_API_ID_STORAGE_KEY = "tp_v1_mtproto_session_api_id";
const BOT_PEER_CACHE_STORAGE_KEY = "tp_v1_delivery_bot_peer_cache";
const LAST_ACTIVE_BOT_USERNAME_STORAGE_KEY = "tp_v1_last_active_bot_username";
const MTPROTO_LOCK_NAME = "teleport-mtproto-lock";
const MTPROTO_BROADCAST_CHANNEL_NAME = "teleport-mtproto-session";
const TG_API_ID_REGEX = /^\d{4,12}$/;
const TG_API_HASH_REGEX = /^[a-fA-F0-9]{32}$/;

let _lastActiveBotUsername = "";
let _mtprotoTabId = "";
let _mtprotoBroadcastChannel: BroadcastChannel | null = null;

function normalizeBotUsernameKey(raw: string | null | undefined): string {
  return String(raw ?? "")
    .trim()
    .replace(/^@+/, "")
    .replace(/[^A-Za-z0-9_]/g, "")
    .toLowerCase();
}

function getOrCreateMtprotoTabId(): string {
  if (_mtprotoTabId) return _mtprotoTabId;
  _mtprotoTabId = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return _mtprotoTabId;
}

function disconnectIdleMtprotoClientIfUnlocked(): void {
  if (_activeTabLockHeld || _activeStreamSources.size > 0 || _connectAuthInFlight) return;
  const activeClient = _mtClient;
  if (!activeClient) return;
  _mtClient = null;
  _mtClientApiSig = "";
  _dcAuthCache.clear();
  if (typeof activeClient.disconnect === "function") {
    try {
      void Promise.resolve(activeClient.disconnect()).catch(() => {});
    } catch (_e) {}
  }
}

function ensureMtprotoBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (_mtprotoBroadcastChannel) return _mtprotoBroadcastChannel;
  try {
    const ch = new BroadcastChannel(MTPROTO_BROADCAST_CHANNEL_NAME);
    const myId = getOrCreateMtprotoTabId();
    ch.onmessage = (ev: MessageEvent) => {
      const msg = ev?.data;
      if (!msg || typeof msg !== "object" || msg.tabId === myId) return;
      if (msg.type === "PING" && _activeTabLockHeld) {
        try {
          ch.postMessage({ type: "LOCK_HELD", tabId: myId });
        } catch (_e) {}
      } else if (msg.type === "LOCK_ACQUIRED" && !_activeTabLockHeld) {
        disconnectIdleMtprotoClientIfUnlocked();
      }
    };
    _mtprotoBroadcastChannel = ch;
    return ch;
  } catch (_e) {
    return null;
  }
}

export function invalidateDeliveryCacheOnBotSwitch(
  nextBotUsername: string | null | undefined,
  nextBotUserId?: string | number | null
): boolean {
  const nextNorm = normalizeBotUsernameKey(nextBotUsername);
  if (!nextNorm) return false;

  if (!_lastActiveBotUsername) {
    try {
      _lastActiveBotUsername = normalizeBotUsernameKey(
        localStorage.getItem(LAST_ACTIVE_BOT_USERNAME_STORAGE_KEY)
      );
    } catch (_e) {}
  }

  const cachedPeerUserNorm = _cachedBotPeer ? normalizeBotUsernameKey(_cachedBotPeer.username) : "";
  const nextUserIdStr =
    nextBotUserId !== undefined && nextBotUserId !== null && String(nextBotUserId).trim() !== ""
      ? String(nextBotUserId).trim()
      : "";
  const cachedPeerIdStr =
    _cachedBotPeer && _cachedBotPeer.id !== undefined && _cachedBotPeer.id !== null
      ? String(_cachedBotPeer.id).trim()
      : "";

  const botUsernameChanged =
    (Boolean(_lastActiveBotUsername) && _lastActiveBotUsername !== nextNorm) ||
    (Boolean(cachedPeerUserNorm) && cachedPeerUserNorm !== nextNorm);
  const botUserIdChanged =
    Boolean(nextUserIdStr) && Boolean(cachedPeerIdStr) && cachedPeerIdStr !== nextUserIdStr;

  _lastActiveBotUsername = nextNorm;
  try {
    localStorage.setItem(LAST_ACTIVE_BOT_USERNAME_STORAGE_KEY, nextNorm);
  } catch (_e) {}

  if (!botUsernameChanged && !botUserIdChanged) {
    return false;
  }

  _resolvedChunksMap.clear();
  _resolvedChunksSync.clear();
  _chunkRefreshInFlight.clear();
  _botMessageRingBuffer.clear();
  _cachedBotPeer = null;
  try {
    localStorage.removeItem(BOT_PEER_CACHE_STORAGE_KEY);
  } catch (_e) {}
  return true;
}

function requestPersistentStorageBestEffort(): void {
  try {
    if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.persist === "function") {
      navigator.storage.persist().catch(() => {});
    }
  } catch (_e) {}
}

// RAM-Zustand
let _vaultConfig: TelePortVaultConfig | null = null;
let _vaultConfigLoadedAt = 0;
let _serverVaultConfigSnapshot: {
  loaded: boolean;
  tg_api_configured: boolean;
  api_id: number | null;
  api_hash: string | null;
  active_bot_username: string;
  loadedAt: number;
} = {
  loaded: false,
  tg_api_configured: false,
  api_id: null,
  api_hash: null,
  active_bot_username: "",
  loadedAt: 0
};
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
let _tabLockReleaseRequested = false;
let _mtReconnectInFlight: Promise<boolean> | null = null;
let _swBridgeBound = false;
let _activeOverlayCleanupFn: ((releaseLock?: boolean) => Promise<void>) | null = null;
let _activeBotNotStartedCleanup: (() => void) | null = null;
let _activeEmergencyCfgCleanup: (() => void) | null = null;
let _activeMtprotoLoginCleanup: (() => void) | null = null;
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
const _chunkRefreshInFlight = new Map<
  string,
  { promise: Promise<ResolvedChunkHandle>; triggeredBotRedeliver: boolean }
>();
const _activeRangeAbortControllers = new Map<
  string,
  { ctrl: AbortController; sourceId: string; isPreload?: boolean; preloadChunkIndex?: number }
>();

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
// 1. VORAB-FORMAT-CHECK (`HTMLVideoElement.prototype.canPlayType`) & WORKER-FEHLER
// ============================================================================
export type TelePortKnownWorkerErrorCode =
  | "D1_DAILY_WRITE_LIMIT_EXCEEDED"
  | "PROTECT_CONTENT_ENABLED"
  | "BOT_MISSING_CHANNEL_ADMIN"
  | "BOT_CHAT_NOT_STARTED"
  | "STORAGE_CHANNELS_EMPTY"
  | "CHUNK_SOURCE_MISSING"
  | "MESSAGE_NOT_FOUND"
  | "RATE_LIMITED"
  | "DEVICE_REVOKED"
  | "DEVICE_OR_USER_REVOKED"
  | "USER_NOT_AUTHORIZED"
  | "UNAUTHORIZED"
  | "FORBIDDEN";

const TELEPORT_MKV_DTS_IOS_NOTICE =
  "Dieses Format (MKV/HEVC/AC3/DTS) wird im Web-Browser nicht nativ unterstützt. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.";

const TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE =
  "Dieses Video-/Audio-Format (MKV, HEVC/H.265 oder AC3/DTS) wird von diesem Browser nicht nativ unterstützt. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.";

export function isIosSafariOrTmaBrowser(): boolean {
  try {
    if (typeof window !== "undefined") {
      const tgPlat = String((window as any).Telegram?.WebApp?.platform || "").toLowerCase();
      if (tgPlat === "ios") return true;
    }
    if (typeof navigator !== "undefined") {
      const ua = String(navigator.userAgent || "");
      if (/iP(?:hone|ad|od)/i.test(ua)) return true;
      if (navigator.platform === "MacIntel" && Number(navigator.maxTouchPoints || 0) > 1) return true;
    }
  } catch (_e) {}
  return false;
}

export function extractKnownWorkerErrorCode(
  respOrErr: any
): TelePortKnownWorkerErrorCode | "" {
  const candidates = [
    respOrErr?.errorCode,
    respOrErr?.code,
    respOrErr?.error,
    respOrErr?.rawError,
    respOrErr?.message,
    typeof respOrErr === "string" ? respOrErr : ""
  ];
  for (const raw of candidates) {
    const upper = String(raw || "").trim().toUpperCase();
    if (!upper) continue;
    if (upper.includes("D1_DAILY_WRITE_LIMIT_EXCEEDED")) return "D1_DAILY_WRITE_LIMIT_EXCEEDED";
    if (upper.includes("PROTECT_CONTENT_ENABLED")) return "PROTECT_CONTENT_ENABLED";
    if (upper.includes("STORAGE_CHANNELS_EMPTY") || upper.includes("NO_ACTIVE_STORAGE_CHANNELS")) return "STORAGE_CHANNELS_EMPTY";
    if (upper.includes("BOT_MISSING_CHANNEL_ADMIN")) return "BOT_MISSING_CHANNEL_ADMIN";
    if (upper.includes("BOT_CHAT_NOT_STARTED")) return "BOT_CHAT_NOT_STARTED";
    if (upper.includes("CHUNK_SOURCE_MISSING")) return "CHUNK_SOURCE_MISSING";
    if (upper.includes("MESSAGE_NOT_FOUND")) return "MESSAGE_NOT_FOUND";
    if (upper.includes("RATE_LIMITED") || upper.includes("FLOOD_WAIT") || upper.includes("HTTP_429")) return "RATE_LIMITED";
    if (upper === "DEVICE_REVOKED") return "DEVICE_REVOKED";
    if (upper.includes("DEVICE_OR_USER_REVOKED") || upper.includes("DEVICE_NOT_REGISTERED")) return "DEVICE_OR_USER_REVOKED";
    if (upper.includes("USER_NOT_AUTHORIZED")) return "USER_NOT_AUTHORIZED";
    if (upper === "UNAUTHORIZED" || upper.includes("HTTP_401")) return "UNAUTHORIZED";
    if (upper === "FORBIDDEN" || upper.includes("HTTP_403")) return "FORBIDDEN";
  }
  return "";
}

export function formatTelePortWorkerErrorMessage(
  codeOrResp: any,
  fallbackDetail?: string,
  extra?: { botUsername?: string }
): string {
  const knownCode = extractKnownWorkerErrorCode(codeOrResp);
  const cleanBotUser = String(
    extra?.botUsername ||
      (codeOrResp && typeof codeOrResp === "object" ? codeOrResp.bot_username : "") ||
      ""
  )
    .replace(/^@+/, "")
    .replace(/[^A-Za-z0-9_]/g, "")
    .trim();

  switch (knownCode) {
    case "D1_DAILY_WRITE_LIMIT_EXCEEDED":
      return "Das tägliche Datenbank-Schreiblimit (Cloudflare D1 Free Tier) wurde erreicht. Der Zähler wird um 00:00 UTC (01:00 MEZ) automatisch zurückgesetzt – Lesezugriffe bleiben verfügbar, bitte Schreibvorgänge oder neue Lieferungen danach erneut versuchen.";
    case "PROTECT_CONTENT_ENABLED":
      return "Im Telegram-Speicherkanal ist „Inhalt schützen“ (protect_content) aktiviert, sodass der Bot den Stream nicht kopieren darf. Bitte im Kanal unter „Kanal verwalten → Kanaltyp“ den Inhaltsschutz deaktivieren.";
    case "STORAGE_CHANNELS_EMPTY":
      return "Es sind aktuell keine aktiven Speicherkanäle (storage_channels) konfiguriert. Bitte im Setup Studio mindestens einen Speicherkanal aktivieren.";
    case "BOT_MISSING_CHANNEL_ADMIN":
      return "Dem Liefer-Bot fehlen Administrator-Rechte im Telegram-Speicherkanal. Bitte den Bot im Speicherkanal als Admin hinzufügen (ohne Recht zum Löschen von Nachrichten) und erneut versuchen.";
    case "BOT_CHAT_NOT_STARTED":
      return cleanBotUser
        ? `Der Bot-Chat mit @${cleanBotUser} wurde noch nicht gestartet. Bitte öffne @${cleanBotUser} in Telegram, tippe einmalig auf „Starten“ (/start) und starte die Wiedergabe erneut.`
        : "Der TelePort-Bot-Chat wurde noch nicht gestartet. Bitte öffne den Bot in Telegram, tippe einmalig auf „Starten“ (/start) und starte die Wiedergabe erneut.";
    case "CHUNK_SOURCE_MISSING":
    case "MESSAGE_NOT_FOUND":
      return "Diese Stream-Datei wurde im Speicherkanal nicht gefunden. Bitte eine alternative Quelle wählen oder das Problem melden.";
    case "RATE_LIMITED":
      return "Telegram bremst Anfragen kurzzeitig aus (429 FloodWait). Bitte warte den Countdown ab und versuche es erneut.";
    case "DEVICE_REVOKED":
      return "Dieses Gerät wurde abgemeldet. Bitte kopple das Gerät neu.";
    case "DEVICE_OR_USER_REVOKED":
      return "Dieses Gerät hat noch keinen freigegebenen Film-Schlüssel. Verbinde es oben in der Startkarte mit deinem Hauptgerät oder importiere deinen Schlüssel lokal.";
    case "USER_NOT_AUTHORIZED":
      return "Dein Telegram-Konto ist für diese Mediathek noch nicht freigeschaltet. Bitte wende dich kurz an den Administrator.";
    case "UNAUTHORIZED":
      return "Deine Sitzung ist abgelaufen oder noch nicht vollständig eingerichtet. Bitte kurz neu anmelden oder oben den Film-Schlüssel einrichten.";
    case "FORBIDDEN":
      return "Für diese Aktion fehlt diesem Gerät noch die Freigabe. Bitte prüfe oben die Startkarte oder deinen Gerätestatus.";
    default: {
      const detailStr = String(
        fallbackDetail ||
          (codeOrResp && typeof codeOrResp === "object" ? codeOrResp.detail || codeOrResp.error || codeOrResp.message : "") ||
          (typeof codeOrResp === "string" ? codeOrResp : "")
      ).trim();
      return detailStr || "Unbekannter Server-Fehler. Bitte kurz warten und erneut versuchen.";
    }
  }
}

export function checkBrowserCanPlaySource(source: Partial<TelePortStreamSource> | null | undefined): {
  playable: boolean;
  reason?: string;
  notice?: string;
} {
  if (!source) {
    return { playable: true };
  }

  const rawMime = String(source.orig_mime_type || "").trim();
  const rawCodec = String(source.codec || "").trim().toLowerCase();
  const srcAny = source as any;
  const extraHint = [
    srcAny?.filename,
    srcAny?.raw_filename,
    srcAny?.label,
    srcAny?.container,
    srcAny?.video_codec,
    srcAny?.audio_codec,
  ]
    .filter(Boolean)
    .join(" ")
    .trim()
    .toLowerCase();
  const combinedCodecHint = `${rawMime.toLowerCase()} ${rawCodec} ${extraHint}`;
  const lowerMime = rawMime.toLowerCase();
  const techMaskLo = Number((source as any)?.tech_mask_lo || 0);
  const hasDtsBit = Number.isFinite(techMaskLo) && (techMaskLo & 32) !== 0;
  const isIosBrowser = isIosSafariOrTmaBrowser();

  const hasMkv =
    lowerMime.includes("video/x-matroska") ||
    lowerMime.includes("application/x-matroska") ||
    /\b(?:mkv|matroska)\b|\.mkv\b/i.test(combinedCodecHint);

  const hasDts = hasDtsBit || /\bdts(?:c|e|h|l|-hd|-ma)?\b/i.test(combinedCodecHint);

  // iOS Safari / Telegram iOS WKWebView unterstützt MKV und DTS niemals nativ
  if (isIosBrowser && (hasMkv || hasDts)) {
    return {
      playable: false,
      reason: hasMkv ? "mkv" : "dts",
      notice: TELEPORT_MKV_DTS_IOS_NOTICE
    };
  }

  if (typeof document === "undefined") {
    return { playable: true };
  }

  const probeVideo = document.createElement("video");
  const canPlay = (mimeStr: string): string => {
    try {
      return HTMLVideoElement.prototype.canPlayType.call(probeVideo, mimeStr) || "";
    } catch (_e) {
      return "";
    }
  };

  if (hasMkv) {
    const mkvSupport = canPlay(rawMime || 'video/x-matroska; codecs="avc1.42E01E, mp4a.40.2"');
    if (!mkvSupport) {
      return { playable: false, reason: "mkv", notice: TELEPORT_MKV_DTS_IOS_NOTICE };
    }
  }

  if (hasDts) {
    const dtsSupport = canPlay('video/mp4; codecs="dts"') || canPlay('video/mp4; codecs="mp4a.a9"');
    if (!dtsSupport) {
      return { playable: false, reason: "dts", notice: TELEPORT_MKV_DTS_IOS_NOTICE };
    }
  }

  const hasEc3 = /\bec-3\b|\beac3\b|\bddp(?:5\.?1|7\.?1|2\.?0)?\b|\bdd\+\b|\bdolby\s*digital\s*plus\b/i.test(combinedCodecHint);
  if (hasEc3) {
    const ec3Support = canPlay('video/mp4; codecs="ec-3"');
    if (!ec3Support) {
      return { playable: false, reason: "ec-3", notice: TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE };
    }
  }

  const hasAc3 =
    !hasEc3 && /\bac-3\b|\bac3\b|\bdd5\.?1\b|\bdolby\s+digital\b(?!\s*plus)|\bdolby\s+audio\b/i.test(combinedCodecHint);
  if (hasAc3) {
    const ac3Support = canPlay('video/mp4; codecs="ac-3"');
    if (!ac3Support) {
      return { playable: false, reason: "ac-3", notice: TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE };
    }
  }

  const hasHevc = /\b(?:hevc|h\.?265|x265|hev1|hvc1)\b/i.test(combinedCodecHint);
  if (hasHevc) {
    const hevcMimeToTest =
      lowerMime.includes("hev1") || lowerMime.includes("hvc1")
        ? rawMime
        : 'video/mp4; codecs="hev1.1.6.L93.B0, mp4a.40.2"';
    const hevcAlt = 'video/mp4; codecs="hvc1.1.6.L93.B0, mp4a.40.2"';
    if (!canPlay(hevcMimeToTest) && !canPlay(hevcAlt)) {
      return { playable: false, reason: "hevc", notice: TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE };
    }
  }

  if (rawMime && lowerMime !== "application/octet-stream") {
    const directRes = canPlay(rawMime);
    if (!directRes) {
      return { playable: false, reason: "mime", notice: TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE };
    }
  }

  return { playable: true };
}

// ============================================================================
// 2. 2-TAB-SPERRE (`navigator.locks` + `BroadcastChannel`) & PERSISTENT STORAGE
// ============================================================================
async function probeOtherTabViaBroadcastChannel(timeoutMs = 180): Promise<boolean> {
  const ch = ensureMtprotoBroadcastChannel();
  if (!ch) return false;
  const myId = getOrCreateMtprotoTabId();
  return await new Promise<boolean>((resolve) => {
    let settled = false;
    const onMessage = (ev: MessageEvent) => {
      const msg = ev?.data;
      if (!msg || typeof msg !== "object" || msg.tabId === myId) return;
      if (msg.type === "LOCK_HELD" || msg.type === "LOCK_ACQUIRED") {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          ch.removeEventListener("message", onMessage);
          resolve(true);
        }
      }
    };
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        ch.removeEventListener("message", onMessage);
        resolve(false);
      }
    }, timeoutMs);
    ch.addEventListener("message", onMessage);
    try {
      ch.postMessage({ type: "PING", tabId: myId });
    } catch (_e) {
      clearTimeout(timer);
      ch.removeEventListener("message", onMessage);
      resolve(false);
    }
  });
}

export async function acquireSingleTabStreamLock(): Promise<{ ok: boolean; notice?: string }> {
  const TAB_CONFLICT_BANNER =
    "TelePort ist bereits in einem anderen Browser-Tab aktiv. Bitte schließe den anderen Tab, um deine Telegram-Sitzung (AUTH_KEY_DUPLICATED) zu schützen.";

  requestPersistentStorageBestEffort();
  const bc = ensureMtprotoBroadcastChannel();

  if (_activeTabLockHeld) {
    return { ok: true };
  }

  if (_tabLockAcquireInFlight) {
    return _tabLockAcquireInFlight;
  }

  _tabLockReleaseRequested = false;

  const acquirePromise: Promise<{ ok: boolean; notice?: string }> =
    typeof navigator === "undefined" || !navigator.locks || typeof navigator.locks.request !== "function"
      ? (async () => {
          const otherTabActive = await probeOtherTabViaBroadcastChannel(180);
          if (otherTabActive) {
            showTelePortBanner(TAB_CONFLICT_BANNER, "warn");
            return { ok: false, notice: TAB_CONFLICT_BANNER };
          }
          if (_tabLockReleaseRequested) {
            _tabLockReleaseRequested = false;
            _activeTabLockHeld = false;
            return { ok: false, notice: "Stream-Sperre vor Abschluss freigegeben." };
          }
          _activeTabLockHeld = true;
          try {
            bc?.postMessage({ type: "LOCK_ACQUIRED", tabId: getOrCreateMtprotoTabId() });
          } catch (_e) {}
          return { ok: true };
        })()
      : new Promise<{ ok: boolean; notice?: string }>((resolve) => {
          let resolved = false;
          navigator.locks
            .request(MTPROTO_LOCK_NAME, { ifAvailable: true }, async (lock) => {
              if (lock === null) {
                if (!resolved) {
                  resolved = true;
                  showTelePortBanner(TAB_CONFLICT_BANNER, "warn");
                  resolve({ ok: false, notice: TAB_CONFLICT_BANNER });
                }
                return;
              }
              if (_tabLockReleaseRequested) {
                _tabLockReleaseRequested = false;
                _activeTabLockHeld = false;
                _releaseTabLockFn = null;
                if (!resolved) {
                  resolved = true;
                  resolve({ ok: false, notice: "Stream-Sperre vor Abschluss freigegeben." });
                }
                return;
              }
              _activeTabLockHeld = true;
              try {
                bc?.postMessage({ type: "LOCK_ACQUIRED", tabId: getOrCreateMtprotoTabId() });
              } catch (_e) {}
              await new Promise<void>((releaseResolve) => {
                _releaseTabLockFn = () => {
                  _activeTabLockHeld = false;
                  _releaseTabLockFn = null;
                  try {
                    bc?.postMessage({ type: "LOCK_RELEASED", tabId: getOrCreateMtprotoTabId() });
                  } catch (_e) {}
                  releaseResolve();
                };
                if (_tabLockReleaseRequested) {
                  _tabLockReleaseRequested = false;
                  if (!resolved) {
                    resolved = true;
                    resolve({ ok: false, notice: "Stream-Sperre vor Abschluss freigegeben." });
                  }
                  _releaseTabLockFn();
                  return;
                }
                if (!resolved) {
                  resolved = true;
                  resolve({ ok: true });
                }
              });
            })
            .catch(async () => {
              if (!resolved) {
                resolved = true;
                const otherTabActive = await probeOtherTabViaBroadcastChannel(180);
                if (otherTabActive) {
                  showTelePortBanner(TAB_CONFLICT_BANNER, "warn");
                  resolve({ ok: false, notice: TAB_CONFLICT_BANNER });
                  return;
                }
                if (_tabLockReleaseRequested) {
                  _tabLockReleaseRequested = false;
                  _activeTabLockHeld = false;
                  resolve({ ok: false, notice: "Stream-Sperre vor Abschluss freigegeben." });
                  return;
                }
                _activeTabLockHeld = true;
                try {
                  bc?.postMessage({ type: "LOCK_ACQUIRED", tabId: getOrCreateMtprotoTabId() });
                } catch (_e) {}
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
  if (_tabLockAcquireInFlight && !_releaseTabLockFn) {
    _tabLockReleaseRequested = true;
  }
  if (_releaseTabLockFn) {
    _releaseTabLockFn();
  } else if (_activeTabLockHeld) {
    _activeTabLockHeld = false;
    try {
      _mtprotoBroadcastChannel?.postMessage({
        type: "LOCK_RELEASED",
        tabId: getOrCreateMtprotoTabId()
      });
    } catch (_e) {}
  }
  _activeTabLockHeld = false;
  disconnectIdleMtprotoClientIfUnlocked();
}

// ============================================================================
// 3. VAULT-CONFIG LADEN (`GET /api/tma/vault/config` + LOKALES NOTFALL-PROFIL)
// ============================================================================
const EMERGENCY_SEED_STORAGE_KEY = "tp_v1_emergency_vault_seed";
const DEVICE_WRAP_KEY_IDB_NAME = "teleport_v1_device_wrap_keys";
const DEVICE_WRAP_KEY_IDB_STORE = "keys";
const DEVICE_WRAP_KEY_IDB_SLOT = "byo_wrap_v1";

let _deviceWrapKeyIdbPromise: Promise<IDBDatabase | null> | null = null;
let _cachedNonExtractableWrapKey: CryptoKey | null = null;

function openDeviceWrapKeyIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (_deviceWrapKeyIdbPromise) return _deviceWrapKeyIdbPromise;
  _deviceWrapKeyIdbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DEVICE_WRAP_KEY_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DEVICE_WRAP_KEY_IDB_STORE)) {
          db.createObjectStore(DEVICE_WRAP_KEY_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        _deviceWrapKeyIdbPromise = null;
        resolve(null);
      };
    } catch (_e) {
      _deviceWrapKeyIdbPromise = null;
      resolve(null);
    }
  });
  return _deviceWrapKeyIdbPromise;
}

async function readExistingNonExtractableWrapKey(): Promise<CryptoKey | null> {
  if (_cachedNonExtractableWrapKey) return _cachedNonExtractableWrapKey;
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  const db = await openDeviceWrapKeyIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DEVICE_WRAP_KEY_IDB_STORE, "readonly");
      const store = tx.objectStore(DEVICE_WRAP_KEY_IDB_STORE);
      const req = store.get(DEVICE_WRAP_KEY_IDB_SLOT);
      req.onsuccess = () => {
        const val = req.result;
        if (val && typeof val === "object" && "type" in val && "algorithm" in val) {
          _cachedNonExtractableWrapKey = val as CryptoKey;
          resolve(val as CryptoKey);
          return;
        }
        resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch (_e) {
      resolve(null);
    }
  });
}

async function getOrCreateNonExtractableWrapKey(): Promise<CryptoKey | null> {
  const existing = await readExistingNonExtractableWrapKey();
  if (existing) return existing;
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  const db = await openDeviceWrapKeyIdb();
  if (!db) return null;
  try {
    const freshKey = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    const stored = await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(DEVICE_WRAP_KEY_IDB_STORE, "readwrite");
        const store = tx.objectStore(DEVICE_WRAP_KEY_IDB_STORE);
        store.put(freshKey, DEVICE_WRAP_KEY_IDB_SLOT);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_e) {
        resolve(false);
      }
    });
    if (!stored) return null;
    _cachedNonExtractableWrapKey = freshKey;
    return freshKey;
  } catch (_e) {
    return null;
  }
}

function getOrCreateStableEmergencySeed(): string | null {
  try {
    const persisted = localStorage.getItem(EMERGENCY_SEED_STORAGE_KEY);
    if (persisted && persisted.trim()) return persisted.trim();

    if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") {
      return null;
    }
    const rand = new Uint8Array(24);
    try {
      crypto.getRandomValues(rand);
      let hex = "";
      for (let i = 0; i < rand.length; i++) hex += rand[i].toString(16).padStart(2, "0");
      localStorage.setItem(EMERGENCY_SEED_STORAGE_KEY, hex);
      return hex;
    } finally {
      rand.fill(0);
    }
  } catch (_e) {
    return null;
  }
}

async function deriveLegacySeedEmergencyAesKey(legacySeedOverride?: string): Promise<CryptoKey | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  let seedBytes: Uint8Array | null = null;
  let hashView: Uint8Array | null = null;
  try {
    const rawSeed = legacySeedOverride !== undefined ? legacySeedOverride : getOrCreateStableEmergencySeed();
    if (!rawSeed || !String(rawSeed).trim()) return null;
    seedBytes = new TextEncoder().encode(String(rawSeed) + "|tp-v1-emergency-vault-config");
    const hashBuf = await crypto.subtle.digest("SHA-256", seedBytes as BufferSource);
    hashView = new Uint8Array(hashBuf);
    return await crypto.subtle.importKey("raw", hashBuf, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  } catch (_e) {
    return null;
  } finally {
    if (seedBytes) seedBytes.fill(0);
    if (hashView) hashView.fill(0);
  }
}

async function resolvePrimaryLocalWrapKey(): Promise<{ key: CryptoKey; mode: "idb_non_extractable" | "seed_fallback" } | null> {
  const idbKey = await getOrCreateNonExtractableWrapKey();
  if (idbKey) {
    return { key: idbKey, mode: "idb_non_extractable" };
  }
  const seedKey = await deriveLegacySeedEmergencyAesKey();
  if (seedKey) {
    return { key: seedKey, mode: "seed_fallback" };
  }
  return null;
}

function cleanupLegacyEmergencySeedIfSafe(): void {
  try {
    const rawCustom = localStorage.getItem(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY);
    if (rawCustom) {
      const parsed = JSON.parse(rawCustom);
      if (parsed && parsed.key_mode !== "idb_non_extractable") {
        return;
      }
    }
    const rawEmergency = localStorage.getItem(EMERGENCY_PROFILE_STORAGE_KEY);
    if (rawEmergency && !rawEmergency.startsWith("idb1:")) {
      return;
    }
    localStorage.removeItem(EMERGENCY_SEED_STORAGE_KEY);
  } catch (_e) {}
}

export async function saveEmergencyVaultProfileEncrypted(cfg: TelePortVaultConfig): Promise<void> {
  try {
    const resolved = await resolvePrimaryLocalWrapKey();
    if (!resolved) return;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify(cfg));
    let cipherBuf: ArrayBuffer;
    try {
      cipherBuf = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: iv as BufferSource },
        resolved.key,
        plain as BufferSource
      );
    } finally {
      plain.fill(0);
    }
    const combined = new Uint8Array(12 + cipherBuf.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(cipherBuf), 12);
    let bin = "";
    for (let i = 0; i < combined.length; i++) bin += String.fromCharCode(combined[i]);
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const storedValue = resolved.mode === "idb_non_extractable" ? `idb1:${b64}` : b64;
    try {
      localStorage.setItem(EMERGENCY_PROFILE_STORAGE_KEY, storedValue);
    } catch (_lsErr) {}
    await tgDeviceStorageSet(EMERGENCY_PROFILE_STORAGE_KEY, storedValue);
    if (resolved.mode === "idb_non_extractable") {
      cleanupLegacyEmergencySeedIfSafe();
    }
  } catch (_e) {}
}

export async function loadEmergencyVaultProfileDecrypted(): Promise<TelePortVaultConfig | null> {
  try {
    let rawStored: string | null = null;
    try {
      rawStored = localStorage.getItem(EMERGENCY_PROFILE_STORAGE_KEY);
    } catch (_lsErr) {}
    if (!rawStored) {
      rawStored = await tgDeviceStorageGet(EMERGENCY_PROFILE_STORAGE_KEY);
    }
    if (!rawStored) return null;
    const isIdbTagged = rawStored.startsWith("idb1:");
    const rawB64 = isIdbTagged ? rawStored.slice(5) : rawStored;
    const stdB64 = rawB64.replace(/-/g, "+").replace(/_/g, "/");
    const pad = (4 - (stdB64.length % 4)) % 4;
    const bin = atob(stdB64 + "=".repeat(pad));
    if (bin.length <= 12) return null;
    const raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i) & 0xff;
    const iv = raw.subarray(0, 12);
    const cipher = raw.subarray(12);

    const decryptWithKey = async (key: CryptoKey | null): Promise<TelePortVaultConfig | null> => {
      if (!key) return null;
      const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, cipher as BufferSource);
      const plainView = new Uint8Array(plainBuf);
      try {
        const parsed = JSON.parse(new TextDecoder().decode(plainView));
        if (parsed && Number(parsed.api_id) > 0 && String(parsed.api_hash || "").trim()) {
          return {
            api_id: Number(parsed.api_id),
            api_hash: String(parsed.api_hash).trim(),
            active_bot_username: String(parsed.active_bot_username || "").replace(/^@/, "").trim(),
            serverless_direct_mode: true
          };
        }
        return null;
      } finally {
        plainView.fill(0);
      }
    };

    // 1. Primary path: non-extractable IndexedDB CryptoKey
    const idbKey = await readExistingNonExtractableWrapKey();
    if (idbKey) {
      try {
        const fromIdb = await decryptWithKey(idbKey);
        if (fromIdb) return fromIdb;
      } catch (_idbErr) {}
    }

    // 2. Legacy seed fallback & transparent migration to non-extractable IDB key
    const persistedSeed = String(localStorage.getItem(EMERGENCY_SEED_STORAGE_KEY) || "").trim();
    const fallbackSeeds: string[] = [];
    if (persistedSeed) fallbackSeeds.push(persistedSeed);
    const win = typeof window !== "undefined" ? (window as any) : {};
    const keyringDeviceId =
      win.TelePortKeyring && typeof win.TelePortKeyring.getDeviceId === "function"
        ? String(win.TelePortKeyring.getDeviceId() || "").trim()
        : "";
    if (keyringDeviceId && !fallbackSeeds.includes(keyringDeviceId)) fallbackSeeds.push(keyringDeviceId);
    const legacyDevId = String(localStorage.getItem("tp_v1_device_id") || "").trim();
    if (legacyDevId && !fallbackSeeds.includes(legacyDevId)) fallbackSeeds.push(legacyDevId);
    if (typeof navigator !== "undefined" && navigator.userAgent && !fallbackSeeds.includes(navigator.userAgent)) {
      fallbackSeeds.push(navigator.userAgent);
    }

    for (const seed of fallbackSeeds) {
      try {
        const legacyKey = await deriveLegacySeedEmergencyAesKey(seed);
        const migrated = await decryptWithKey(legacyKey);
        if (migrated) {
          void saveEmergencyVaultProfileEncrypted(migrated);
          return migrated;
        }
      } catch (_fallbackErr) {}
    }
  } catch (_e) {}
  return null;
}

function isLoggedInWithoutFilmKeyVaultGuard(): boolean {
  try {
    const win = window as any;
    if (typeof win.isDeviceLoggedInWithoutFilmKeyClient === "function") {
      return Boolean(win.isDeviceLoggedInWithoutFilmKeyClient());
    }
    if (win.TelePortKeyring && typeof win.TelePortKeyring.isLoggedInWithoutFilmKey === "function") {
      return Boolean(win.TelePortKeyring.isLoggedInWithoutFilmKey());
    }
  } catch (_e) {}
  return false;
}

function assertSameOriginWorkerUrl(path: string): void {
  const raw = String(path || "").trim();
  if (!raw) {
    const err: any = new Error("CROSS_ORIGIN_FORBIDDEN: Leere Worker-URL.");
    err.code = "CROSS_ORIGIN_FORBIDDEN";
    throw err;
  }
  if (raw.startsWith("//")) {
    const err: any = new Error("CROSS_ORIGIN_FORBIDDEN: Protokoll-relative Fremd-URL blockiert.");
    err.code = "CROSS_ORIGIN_FORBIDDEN";
    throw err;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    const baseOrigin =
      typeof window !== "undefined" && window.location && window.location.origin
        ? window.location.origin
        : "";
    if (!baseOrigin) {
      const err: any = new Error("CROSS_ORIGIN_FORBIDDEN: Absolute Worker-URL ohne Origin blockiert.");
      err.code = "CROSS_ORIGIN_FORBIDDEN";
      throw err;
    }
    let parsedOrigin = "";
    try {
      parsedOrigin = new URL(raw).origin;
    } catch (_urlErr) {
      const err: any = new Error("CROSS_ORIGIN_FORBIDDEN: Ungültige Worker-URL.");
      err.code = "CROSS_ORIGIN_FORBIDDEN";
      throw err;
    }
    if (parsedOrigin !== baseOrigin) {
      const err: any = new Error(`CROSS_ORIGIN_FORBIDDEN: Fremde Origin blockiert (${parsedOrigin}).`);
      err.code = "CROSS_ORIGIN_FORBIDDEN";
      throw err;
    }
  }
}

function isVaultExplicitLogoutActive(): boolean {
  try {
    const win = window as any;
    if (win.TelePortKeyring && typeof win.TelePortKeyring.isExplicitLogoutActive === "function") {
      if (win.TelePortKeyring.isExplicitLogoutActive()) return true;
    }
    if (typeof win.isExplicitLogoutActiveClient === "function" && win.isExplicitLogoutActiveClient()) {
      return true;
    }
  } catch (_e) {}
  return false;
}

function buildAuthHeaders(
  path = "",
  opts: { omitInitDataIfKeyringManaged?: boolean } = {}
): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (isVaultExplicitLogoutActive()) {
    return headers;
  }
  try {
    const win = window as any;
    const isLegacyTmaRoute = String(path || "").startsWith("/api/tma/") && !String(path || "").startsWith("/api/tma/vault/");
    const legacyTokRaw = String(win.__TMA_SESSION_TOKEN__ || localStorage.getItem("tma_session_token") || "").trim();
    const legacyTok = legacyTokRaw && !legacyTokRaw.startsWith("tp1s.") ? legacyTokRaw : "";
    const keyringTok =
      win.TelePortKeyring && typeof win.TelePortKeyring.getSessionToken === "function"
        ? String(win.TelePortKeyring.getSessionToken() || "").trim()
        : "";
    const v1Tok = String(
      keyringTok ||
      localStorage.getItem("tp_v1_session_token") ||
      localStorage.getItem("tp_v1_session") ||
      ""
    ).trim();
    const token = isLegacyTmaRoute ? (legacyTok || v1Tok) : (v1Tok || legacyTok);
    if (token) headers["Authorization"] = "Bearer " + token;
    if (v1Tok && v1Tok.startsWith("tp1s.")) {
      headers["X-Teleport-Session"] = v1Tok;
    }
    if (!opts.omitInitDataIfKeyringManaged && !v1Tok) {
      const initData = win.Telegram?.WebApp?.initData || "";
      if (initData) headers["X-Telegram-Init-Data"] = initData;
    }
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

const WORKER_FETCH_TIMEOUT_MS = 12_000;
const MTPROTO_CONNECT_TIMEOUT_MS = 12_000;
const MTPROTO_RPC_TIMEOUT_MS = 15_000;
const MTPROTO_META_RPC_TIMEOUT_MS = 10_000;

function withTimeoutAndAbort<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
  timeoutMessage = "Netzwerk-Timeout"
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    let timer: ReturnType<typeof setTimeout> | null =
      timeoutMs > 0
        ? setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            const err: any = new Error(timeoutMessage);
            err.name = "TimeoutError";
            err.code = "NETWORK_TIMEOUT";
            reject(err);
          }, timeoutMs)
        : null;
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

function isLikelyTelegramAuthRejectedError(err: any): boolean {
  const code = Number(err?.code ?? err?.errorCode ?? 0);
  const msg = String(err?.errorMessage || err?.error_message || err?.message || err || "").toUpperCase();
  if (code === 401) return true;
  return (
    msg.includes("AUTH_KEY_UNREGISTERED") ||
    msg.includes("AUTH_KEY_INVALID") ||
    msg.includes("AUTH_KEY_EMPTY") ||
    msg.includes("SESSION_REVOKED") ||
    msg.includes("SESSION_EXPIRED") ||
    msg.includes("USER_DEACTIVATED") ||
    msg.includes("UNAUTHORIZED") ||
    msg.includes("NOT AUTHORIZED")
  );
}

function isLikelyNetworkOrTransportError(err: any): boolean {
  if (!err) return false;
  if (err.name === "AbortError") return false;
  if (err.name === "TimeoutError" || err.code === "NETWORK_TIMEOUT") return true;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const msg = String(err?.errorMessage || err?.error_message || err?.message || err || "").toLowerCase();
  return (
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("network") ||
    msg.includes("offline") ||
    msg.includes("connection") ||
    msg.includes("websocket") ||
    msg.includes("not connected") ||
    msg.includes("disconnected") ||
    msg.includes("socket") ||
    msg.includes("econnreset") ||
    msg.includes("econnrefused") ||
    msg.includes("failed to fetch") ||
    msg.includes("transport")
  );
}

function waitForBrowserOnlineAndDelay(delayMs: number, signal?: AbortSignal, maxOfflineWaitMs = 12_000): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    let offlineCapTimer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (delayTimer !== null) {
        clearTimeout(delayTimer);
        delayTimer = null;
      }
      if (offlineCapTimer !== null) {
        clearTimeout(offlineCapTimer);
        offlineCapTimer = null;
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
      }
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    const scheduleDelay = () => {
      if (settled) return;
      if (delayMs <= 0) {
        finish();
        return;
      }
      delayTimer = setTimeout(finish, delayMs);
    };
    const onOnline = () => {
      if (offlineCapTimer !== null) {
        clearTimeout(offlineCapTimer);
        offlineCapTimer = null;
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
      }
      scheduleDelay();
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false && typeof window !== "undefined") {
      window.addEventListener("online", onOnline, { once: true });
      offlineCapTimer = setTimeout(finish, maxOfflineWaitMs);
    } else {
      scheduleDelay();
    }
  });
}

async function fetchWorkerJsonWithAuth(
  path: string,
  init: RequestInit = {},
  timeoutMs = WORKER_FETCH_TIMEOUT_MS
): Promise<any> {
  assertSameOriginWorkerUrl(path);
  const win = window as any;
  const hasKeyringFetch = Boolean(
    win.TelePortKeyring && typeof win.TelePortKeyring.fetchWithKeyringAuth === "function"
  );
  const callerHeaders = (init.headers as Record<string, string>) || {};
  const keyringManagedHeaders: Record<string, string> = {
    ...buildAuthHeaders(path, { omitInitDataIfKeyringManaged: hasKeyringFetch }),
    ...callerHeaders
  };

  const callerSignal = init.signal;
  if (callerSignal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const timeoutCtrl = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => {
    try {
      timeoutCtrl.abort();
    } catch (_e) {}
  };
  if (callerSignal) {
    callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          try {
            timeoutCtrl.abort();
          } catch (_e) {}
        }, timeoutMs)
      : null;

  const keyringInit: RequestInit = {
    ...init,
    headers: keyringManagedHeaders,
    signal: timeoutCtrl.signal
  };

  try {
    // Bevorzuge TelePortKeyring.fetchWithKeyringAuth (Ed25519 + Session-Refresh + X-Device-Id)
    if (hasKeyringFetch) {
      try {
        const krRes: Response = await win.TelePortKeyring.fetchWithKeyringAuth(path, keyringInit);
        return await normalizeWorkerHttpResponse(krRes);
      } catch (krErr: any) {
        if (timedOut) {
          const timeoutErr: any = new Error(`Worker-Anfrage Timeout (${path})`);
          timeoutErr.name = "TimeoutError";
          timeoutErr.code = "NETWORK_TIMEOUT";
          throw timeoutErr;
        }
        // Bei Sicherheits-/Origin-, Netzwerk-/Offline- oder Abort-Fehler niemals auf Fallback-Fetch durchfallen
        const errMsg = String(krErr?.message || "").toUpperCase();
        if (
          krErr instanceof TypeError ||
          krErr?.name === "AbortError" ||
          krErr?.name === "TeleportSecurityError" ||
          krErr?.code === "CROSS_ORIGIN_FORBIDDEN" ||
          errMsg.includes("CROSS_ORIGIN") ||
          errMsg.includes("SECURITY")
        ) {
          throw krErr;
        }
        // Nur bei Keyring-Laufzeitfehler auf Standard-Fetch zurückfallen
      }
    }

    let fallbackDeviceAuthHeaders: Record<string, string> = {};
    if (
      !isVaultExplicitLogoutActive() &&
      win.TelePortKeyring &&
      typeof win.TelePortKeyring.buildPureBrowserDeviceAuthHeaders === "function"
    ) {
      try {
        const reqMethod = String(init.method || "GET").toUpperCase();
        const urlPath = new URL(path, window.location.origin).pathname;
        const bodyForSig =
          typeof init.body === "string" || init.body instanceof Uint8Array
            ? init.body
            : undefined;
        const signedHdrs = win.TelePortKeyring.buildPureBrowserDeviceAuthHeaders(
          reqMethod,
          urlPath,
          bodyForSig
        );
        if (signedHdrs && typeof signedHdrs === "object") {
          fallbackDeviceAuthHeaders = signedHdrs;
        }
      } catch (_devAuthErr) {}
    }

    const fallbackInit: RequestInit = {
      ...init,
      headers: {
        ...buildAuthHeaders(path),
        ...fallbackDeviceAuthHeaders,
        ...callerHeaders
      },
      signal: timeoutCtrl.signal
    };

    if (typeof win.apiFetchJson === "function") {
      try {
        return await win.apiFetchJson(path, fallbackInit);
      } catch (apiErr: any) {
        if (timedOut) {
          const timeoutErr: any = new Error(`Worker-Anfrage Timeout (${path})`);
          timeoutErr.name = "TimeoutError";
          timeoutErr.code = "NETWORK_TIMEOUT";
          throw timeoutErr;
        }
        if (apiErr?.httpStatus === 429) {
          return {
            ok: false,
            error: "RATE_LIMITED",
            retry_after_ms: Math.max(1000, Number(apiErr?.retryAfterMs || 2000)),
            _httpStatus: 429
          };
        }
        const knownCode = extractKnownWorkerErrorCode(apiErr);
        if (knownCode) {
          return {
            ok: false,
            error: knownCode,
            errorCode: knownCode,
            detail: String(apiErr?.detail || apiErr?.message || ""),
            _httpStatus: Number(apiErr?.httpStatus || 503)
          };
        }
        throw apiErr;
      }
    }

    const httpRes = await fetch(path, {
      ...fallbackInit,
      credentials: "same-origin"
    });
    return await normalizeWorkerHttpResponse(httpRes);
  } catch (err: any) {
    if (timedOut) {
      const timeoutErr: any = new Error(`Worker-Anfrage Timeout (${path})`);
      timeoutErr.name = "TimeoutError";
      timeoutErr.code = "NETWORK_TIMEOUT";
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

export function validateCustomTgApiCredentials(
  rawApiId: string | number | null | undefined,
  rawApiHash: string | null | undefined
): { ok: boolean; apiId?: number; apiHash?: string; error?: string } {
  const idStr = String(rawApiId ?? "").trim();
  const hashStr = String(rawApiHash ?? "").trim();
  if (!TG_API_ID_REGEX.test(idStr)) {
    return {
      ok: false,
      error: "Bitte eine gültige numerische API-ID (4–12 Ziffern) eingeben."
    };
  }
  const parsedId = Number(idStr);
  if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
    return {
      ok: false,
      error: "API-ID muss eine gültige positive Ganzzahl sein."
    };
  }
  if (!TG_API_HASH_REGEX.test(hashStr)) {
    return {
      ok: false,
      error: "Bitte einen gültigen API-Hash (exakt 32 Hex-Zeichen 0–9, a–f) eingeben."
    };
  }
  return { ok: true, apiId: parsedId, apiHash: hashStr };
}

let _cachedCustomTgApiCreds: CustomTgApiCredentials | null = null;
let _cachedCustomTgApiCipherKey = "";
let _customTgApiMutationGen = 0;
let _legacyCustomTgApiMigrationPromise: Promise<void> | null = null;

function maskTgApiHash(hash: string | null | undefined): string {
  const s = String(hash || "").trim();
  if (s.length < 10) return "";
  return s.slice(0, 4) + "••••••••••••••••••••••••" + s.slice(-4);
}

function isTgBotApi90SecureStorageAvailable(): boolean {
  try {
    if (typeof window === "undefined") return false;
    const tg = (window as any).Telegram?.WebApp;
    if (!tg || !tg.SecureStorage || typeof tg.isVersionAtLeast !== "function") return false;
    return Boolean(tg.isVersionAtLeast("9.0"));
  } catch (_e) {
    return false;
  }
}

const TG_STORAGE_CALLBACK_TIMEOUT_MS = 2500;

function runTgStorageOpWithTimeout<T>(executor: (done: (val: T) => void) => void, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const finish = (val: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => finish(fallback), TG_STORAGE_CALLBACK_TIMEOUT_MS);
    try {
      executor(finish);
    } catch (_e) {
      finish(fallback);
    }
  });
}

async function tgSecureStorageSet(key: string, value: string): Promise<boolean> {
  if (!isTgBotApi90SecureStorageAvailable()) return false;
  try {
    const ss = (window as any).Telegram.WebApp.SecureStorage;
    return await runTgStorageOpWithTimeout<boolean>((done) => {
      ss.setItem(key, value, (err: any) => done(!err));
    }, false);
  } catch (_e) {
    return false;
  }
}

async function tgSecureStorageGet(key: string): Promise<string | null> {
  if (!isTgBotApi90SecureStorageAvailable()) return null;
  try {
    const ss = (window as any).Telegram.WebApp.SecureStorage;
    const direct = await runTgStorageOpWithTimeout<string | null>((done) => {
      ss.getItem(key, (err: any, res: any) => done(err || !res ? null : String(res)));
    }, null);
    if (direct) return direct;
    if (typeof ss.restoreItem === "function") {
      const restored = await runTgStorageOpWithTimeout<boolean>((done) => {
        ss.restoreItem(key, (err: any, ok: any) => done(!err && Boolean(ok)));
      }, false);
      if (restored) {
        return await runTgStorageOpWithTimeout<string | null>((done) => {
          ss.getItem(key, (err: any, res: any) => done(err || !res ? null : String(res)));
        }, null);
      }
    }
  } catch (_e) {}
  return null;
}

async function tgSecureStorageRemove(key: string): Promise<void> {
  if (!isTgBotApi90SecureStorageAvailable()) return;
  try {
    const ss = (window as any).Telegram.WebApp.SecureStorage;
    await runTgStorageOpWithTimeout<void>((done) => {
      ss.removeItem(key, () => done(undefined));
    }, undefined);
  } catch (_e) {}
}

function isTgBotApi90DeviceStorageAvailable(): boolean {
  try {
    if (typeof window === "undefined") return false;
    const tg = (window as any).Telegram?.WebApp;
    if (!tg || !tg.DeviceStorage) return false;
    if (typeof tg.isVersionAtLeast === "function") {
      return Boolean(tg.isVersionAtLeast("9.0"));
    }
    return typeof tg.DeviceStorage.getItem === "function" && typeof tg.DeviceStorage.setItem === "function";
  } catch (_e) {
    return false;
  }
}

async function tgDeviceStorageSet(key: string, value: string): Promise<boolean> {
  if (!isTgBotApi90DeviceStorageAvailable()) return false;
  try {
    const ds = (window as any).Telegram.WebApp.DeviceStorage;
    return await runTgStorageOpWithTimeout<boolean>((done) => {
      ds.setItem(key, value, (err: any) => done(!err));
    }, false);
  } catch (_e) {
    return false;
  }
}

async function tgDeviceStorageGet(key: string): Promise<string | null> {
  if (!isTgBotApi90DeviceStorageAvailable()) return null;
  try {
    const ds = (window as any).Telegram.WebApp.DeviceStorage;
    return await runTgStorageOpWithTimeout<string | null>((done) => {
      ds.getItem(key, (err: any, res: any) => done(err || !res ? null : String(res)));
    }, null);
  } catch (_e) {
    return null;
  }
}

async function tgDeviceStorageRemove(key: string): Promise<void> {
  if (!isTgBotApi90DeviceStorageAvailable()) return;
  try {
    const ds = (window as any).Telegram.WebApp.DeviceStorage;
    await runTgStorageOpWithTimeout<void>((done) => {
      ds.removeItem(key, () => done(undefined));
    }, undefined);
  } catch (_e) {}
}

function buildCustomTgApiAad(apiId: number): Uint8Array {
  return new TextEncoder().encode(`tp-v1-custom-tg-api-creds:${String(apiId)}`);
}

async function encryptCustomTgApiHashEnvelope(
  apiId: number,
  apiHash: string
): Promise<{ cipherB64u: string; keyMode: "idb_non_extractable" | "seed_fallback" } | null> {
  const resolved = await resolvePrimaryLocalWrapKey();
  if (!resolved || typeof crypto === "undefined" || !crypto.subtle) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(
    JSON.stringify({
      custom_tg_api_id: apiId,
      custom_tg_api_hash: apiHash
    })
  );
  const aad = buildCustomTgApiAad(apiId);
  let cipherBuf: ArrayBuffer;
  try {
    cipherBuf = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource },
      resolved.key,
      plain as BufferSource
    );
  } finally {
    plain.fill(0);
  }
  const combined = new Uint8Array(12 + cipherBuf.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipherBuf), 12);
  let bin = "";
  for (let i = 0; i < combined.length; i++) bin += String.fromCharCode(combined[i]);
  return {
    cipherB64u: btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
    keyMode: resolved.mode
  };
}

async function decryptCustomTgApiHashEnvelope(
  rawB64: string,
  expectedApiId: number
): Promise<{ apiId: number; apiHash: string; migratedSeed: boolean } | null> {
  if (!rawB64 || typeof crypto === "undefined" || !crypto.subtle) return null;
  try {
    const stdB64 = rawB64.replace(/-/g, "+").replace(/_/g, "/");
    const pad = (4 - (stdB64.length % 4)) % 4;
    const bin = atob(stdB64 + "=".repeat(pad));
    if (bin.length <= 12) return null;
    const raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i) & 0xff;
    const iv = raw.subarray(0, 12);
    const cipher = raw.subarray(12);
    const aad = buildCustomTgApiAad(expectedApiId);

    const decryptWithKey = async (key: CryptoKey | null): Promise<{ apiId: number; apiHash: string } | null> => {
      if (!key) return null;
      const plainBuf = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource },
        key,
        cipher as BufferSource
      );
      const plainView = new Uint8Array(plainBuf);
      try {
        const parsed = JSON.parse(new TextDecoder().decode(plainView));
        const v = validateCustomTgApiCredentials(parsed?.custom_tg_api_id ?? expectedApiId, parsed?.custom_tg_api_hash);
        if (!v.ok || !v.apiId || !v.apiHash || v.apiId !== expectedApiId) return null;
        return { apiId: v.apiId, apiHash: v.apiHash };
      } finally {
        plainView.fill(0);
      }
    };

    // 1. Primary: non-extractable IndexedDB CryptoKey
    const idbKey = await readExistingNonExtractableWrapKey();
    if (idbKey) {
      try {
        const fromIdb = await decryptWithKey(idbKey);
        if (fromIdb) return { ...fromIdb, migratedSeed: false };
      } catch (_idbErr) {}
    }

    // 2. Fallback: legacy seed-based keys (auto-migrates to non-extractable IDB key when available)
    const fallbackSeeds: string[] = [];
    let persistedSeed = "";
    try {
      persistedSeed = String(localStorage.getItem(EMERGENCY_SEED_STORAGE_KEY) || "").trim();
      if (persistedSeed) fallbackSeeds.push(persistedSeed);
    } catch (_e) {}
    const win = typeof window !== "undefined" ? (window as any) : {};
    const keyringDeviceId =
      win.TelePortKeyring && typeof win.TelePortKeyring.getDeviceId === "function"
        ? String(win.TelePortKeyring.getDeviceId() || "").trim()
        : "";
    if (keyringDeviceId && !fallbackSeeds.includes(keyringDeviceId)) fallbackSeeds.push(keyringDeviceId);
    try {
      const legacyDevId = String(localStorage.getItem("tp_v1_device_id") || "").trim();
      if (legacyDevId && !fallbackSeeds.includes(legacyDevId)) fallbackSeeds.push(legacyDevId);
    } catch (_e) {}
    if (typeof navigator !== "undefined" && navigator.userAgent && !fallbackSeeds.includes(navigator.userAgent)) {
      fallbackSeeds.push(navigator.userAgent);
    }

    const canUpgradeToIdb = typeof indexedDB !== "undefined";
    for (const seed of fallbackSeeds) {
      try {
        const legacyKey = await deriveLegacySeedEmergencyAesKey(seed);
        const recovered = await decryptWithKey(legacyKey);
        if (recovered) {
          const shouldMigrate = canUpgradeToIdb || seed !== persistedSeed;
          return { ...recovered, migratedSeed: shouldMigrate };
        }
      } catch (_fallbackErr) {}
    }
  } catch (_e) {}
  return null;
}

async function persistEncryptedCustomTgApiCredentials(
  apiId: number,
  apiHash: string,
  updatedAt?: number,
  options?: { onlyIfLegacyUnchanged?: boolean; expectedMutationGen?: number }
): Promise<{ ok: boolean; error?: string; aborted?: boolean }> {
  const encRes = await encryptCustomTgApiHashEnvelope(apiId, apiHash);
  if (!encRes) {
    return {
      ok: false,
      error: "Sichere Verschlüsselung (HTTPS / WebCrypto) erforderlich, um API-Zugangsdaten lokal zu speichern."
    };
  }
  const { cipherB64u, keyMode } = encRes;

  const isLegacyRecordStillPresent = (): boolean => {
    try {
      const currentRaw = localStorage.getItem(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY);
      if (!currentRaw) return false;
      const currentParsed = JSON.parse(currentRaw);
      return Boolean(
        currentParsed &&
          typeof currentParsed === "object" &&
          currentParsed.v !== 2 &&
          typeof currentParsed.custom_tg_api_hash === "string" &&
          currentParsed.custom_tg_api_hash.trim()
      );
    } catch (_e) {
      return false;
    }
  };

  if (options?.expectedMutationGen !== undefined && _customTgApiMutationGen !== options.expectedMutationGen) {
    return { ok: false, aborted: true };
  }
  if (options?.onlyIfLegacyUnchanged && !isLegacyRecordStillPresent()) {
    return { ok: false, aborted: true };
  }

  const ts = Number(updatedAt || 0) || Date.now();
  const storedInSecureStorage = await tgSecureStorageSet(CUSTOM_TG_API_SECURE_STORAGE_KEY, cipherB64u);
  // iOS/TMA-Fallback: Falls SecureStorage (Keychain/Biometrie) fehlschlägt oder nicht verfügbar ist,
  // AES-256-GCM-Ciphertext (niemals Klartext!) in Bot API 9.0 DeviceStorage ablegen (überlebt iOS 7-Tage-ITP-Eviction).
  const storedInDeviceStorage = storedInSecureStorage
    ? false
    : await tgDeviceStorageSet(CUSTOM_TG_API_SECURE_STORAGE_KEY, cipherB64u);

  if (
    (options?.expectedMutationGen !== undefined && _customTgApiMutationGen !== options.expectedMutationGen) ||
    (options?.onlyIfLegacyUnchanged && !isLegacyRecordStillPresent())
  ) {
    // Niemals SecureStorage/DeviceStorage pauschal löschen, da ein konkurrierendes setCustomTgApiCredentials dort bereits neu geschrieben haben kann
    return { ok: false, aborted: true };
  }

  const record: Record<string, any> = {
    v: 2,
    has_custom: true,
    custom_tg_api_id: apiId,
    masked_hash: maskTgApiHash(apiHash),
    enc_alg: "AES-256-GCM",
    key_mode: keyMode,
    updated_at: ts
  };
  if (storedInSecureStorage) {
    record.secure_storage = true;
    await tgDeviceStorageRemove(CUSTOM_TG_API_SECURE_STORAGE_KEY);
  } else if (storedInDeviceStorage) {
    record.device_storage = true;
  } else {
    record.encrypted_api_hash_b64u = cipherB64u;
  }

  const serializedRecord = JSON.stringify(record);
  let lsSaved = false;
  try {
    localStorage.setItem(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY, serializedRecord);
    lsSaved = true;
    if (keyMode === "idb_non_extractable") {
      cleanupLegacyEmergencySeedIfSafe();
    }
  } catch (_e) {}

  // Unkritische Metainfo (enthält keinen Klartext-api_hash) zusätzlich in DeviceStorage spiegeln (iOS-ITP-Schutz)
  const dsMetaSaved = await tgDeviceStorageSet(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY, serializedRecord);
  if (!lsSaved && !dsMetaSaved) {
    return { ok: false, error: "Lokaler Browser-Speicher ist nicht verfügbar." };
  }

  _cachedCustomTgApiCreds = {
    custom_tg_api_id: apiId,
    custom_tg_api_hash: apiHash,
    updated_at: ts
  };
  _cachedCustomTgApiCipherKey = `${storedInSecureStorage ? "sec" : storedInDeviceStorage ? "dev" : "ls"}:${cipherB64u}`;
  return { ok: true };
}

function scheduleLegacyPlaintextCustomTgApiMigration(apiId: number, apiHash: string, updatedAt?: number): void {
  if (_legacyCustomTgApiMigrationPromise) return;
  const startGen = _customTgApiMutationGen;
  _legacyCustomTgApiMigrationPromise = persistEncryptedCustomTgApiCredentials(apiId, apiHash, updatedAt, {
    onlyIfLegacyUnchanged: true,
    expectedMutationGen: startGen
  })
    .then(() => {})
    .catch(() => {})
    .finally(() => {
      _legacyCustomTgApiMigrationPromise = null;
    });
}

export function getCustomTgApiCredentialMetadata(options?: {
  skipMigration?: boolean;
}): CustomTgApiCredentialMetadata | null {
  try {
    const raw = localStorage.getItem(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;

    // 1. Neues verschlüsseltes Format (v2): nur unkritische Metainfo + Ciphertext-Envelope / SecureStorage-/DeviceStorage-Verweis
    const hasEncryptedBacking = Boolean(
      (typeof parsed.encrypted_api_hash_b64u === "string" && parsed.encrypted_api_hash_b64u.trim().length > 16) ||
        parsed.secure_storage === true ||
        parsed.device_storage === true
    );
    const rawIdStr = String(parsed.custom_tg_api_id ?? "").trim();
    if (parsed.v === 2 && parsed.has_custom === true && hasEncryptedBacking && TG_API_ID_REGEX.test(rawIdStr)) {
      const parsedId = Number(rawIdStr);
      if (!Number.isSafeInteger(parsedId) || parsedId <= 0) return null;
      // Falls unerwartet noch ein altes Klartextfeld am v2-Objekt hängt, sofort entfernen
      if (Object.prototype.hasOwnProperty.call(parsed, "custom_tg_api_hash")) {
        try {
          const sanitized = { ...parsed };
          delete sanitized.custom_tg_api_hash;
          localStorage.setItem(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY, JSON.stringify(sanitized));
        } catch (_e) {}
      }
      return {
        has_custom: true,
        custom_tg_api_id: parsedId,
        masked_hash: String(parsed.masked_hash || "").trim(),
        updated_at: Number(parsed.updated_at || 0) || undefined
      };
    }

    // 2. Legacy-Klartext-Eintrag (v1): erkennen und einmalig automatisch ins verschlüsselte v2-Format migrieren
    const v = validateCustomTgApiCredentials(parsed?.custom_tg_api_id, parsed?.custom_tg_api_hash);
    if (!v.ok || !v.apiId || !v.apiHash) return null;
    const updatedAt = Number(parsed?.updated_at || 0) || Date.now();
    if (!options?.skipMigration) {
      scheduleLegacyPlaintextCustomTgApiMigration(v.apiId, v.apiHash, updatedAt);
    }
    return {
      has_custom: true,
      custom_tg_api_id: v.apiId,
      masked_hash: maskTgApiHash(v.apiHash),
      updated_at: updatedAt
    };
  } catch (_e) {
    return null;
  }
}

export async function getCustomTgApiCredentials(): Promise<CustomTgApiCredentials | null> {
  try {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY);
    } catch (_lsErr) {}
    if (!raw) {
      raw = await tgDeviceStorageGet(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY);
    }
    if (!raw) {
      _cachedCustomTgApiCreds = null;
      _cachedCustomTgApiCipherKey = "";
      return null;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;

    // 1. Legacy-Klartext-Eintrag (v1) einmalig beim Lesen in verschlüsseltes v2-Format migrieren & Klartextfeld löschen
    if (parsed.v !== 2 && typeof parsed.custom_tg_api_hash === "string" && parsed.custom_tg_api_hash.trim()) {
      const v = validateCustomTgApiCredentials(parsed?.custom_tg_api_id, parsed?.custom_tg_api_hash);
      if (!v.ok || !v.apiId || !v.apiHash) return null;
      const updatedAt = Number(parsed?.updated_at || 0) || Date.now();
      const startGen = _customTgApiMutationGen;
      await persistEncryptedCustomTgApiCredentials(v.apiId, v.apiHash, updatedAt, {
        onlyIfLegacyUnchanged: true,
        expectedMutationGen: startGen
      });
      return {
        custom_tg_api_id: v.apiId,
        custom_tg_api_hash: v.apiHash,
        updated_at: updatedAt
      };
    }

    // 2. Verschlüsseltes v2-Envelope (AES-256-GCM über lokalen Geräteschlüssel / Telegram SecureStorage + DeviceStorage-Fallback)
    const rawIdStr = String(parsed.custom_tg_api_id ?? "").trim();
    if (parsed.v !== 2 || parsed.has_custom !== true || !TG_API_ID_REGEX.test(rawIdStr)) {
      _cachedCustomTgApiCreds = null;
      _cachedCustomTgApiCipherKey = "";
      return null;
    }
    if (Object.prototype.hasOwnProperty.call(parsed, "custom_tg_api_hash")) {
      try {
        const sanitized = { ...parsed };
        delete sanitized.custom_tg_api_hash;
        localStorage.setItem(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY, JSON.stringify(sanitized));
      } catch (_e) {}
    }
    const parsedId = Number(rawIdStr);
    if (!Number.isSafeInteger(parsedId) || parsedId <= 0) return null;
    const updatedAt = Number(parsed.updated_at || 0) || undefined;

    let cipherB64u = "";
    let backingPrefix = "ls";
    if (parsed.secure_storage === true) {
      cipherB64u = (await tgSecureStorageGet(CUSTOM_TG_API_SECURE_STORAGE_KEY)) || "";
      if (cipherB64u) backingPrefix = "sec";
    }
    if (!cipherB64u && parsed.device_storage === true) {
      cipherB64u = (await tgDeviceStorageGet(CUSTOM_TG_API_SECURE_STORAGE_KEY)) || "";
      if (cipherB64u) backingPrefix = "dev";
    }
    if (!cipherB64u && typeof parsed.encrypted_api_hash_b64u === "string") {
      cipherB64u = parsed.encrypted_api_hash_b64u.trim();
      backingPrefix = "ls";
    }
    if (!cipherB64u) {
      _cachedCustomTgApiCreds = null;
      _cachedCustomTgApiCipherKey = "";
      return null;
    }

    const cipherKey = `${backingPrefix}:${cipherB64u}`;
    if (
      _cachedCustomTgApiCreds &&
      _cachedCustomTgApiCipherKey === cipherKey &&
      _cachedCustomTgApiCreds.custom_tg_api_id === parsedId &&
      _cachedCustomTgApiCreds.updated_at === updatedAt
    ) {
      return _cachedCustomTgApiCreds;
    }

    const seedMigGen = _customTgApiMutationGen;
    const decrypted = await decryptCustomTgApiHashEnvelope(cipherB64u, parsedId);
    if (!decrypted) {
      _cachedCustomTgApiCreds = null;
      _cachedCustomTgApiCipherKey = "";
      return null;
    }
    if (decrypted.migratedSeed) {
      void persistEncryptedCustomTgApiCredentials(decrypted.apiId, decrypted.apiHash, updatedAt, {
        expectedMutationGen: seedMigGen
      });
    }

    const result: CustomTgApiCredentials = {
      custom_tg_api_id: decrypted.apiId,
      custom_tg_api_hash: decrypted.apiHash,
      updated_at: updatedAt
    };
    _cachedCustomTgApiCreds = result;
    _cachedCustomTgApiCipherKey = cipherKey;
    return result;
  } catch (_e) {
    return null;
  }
}

async function deleteMtkrutoIndexedDbDatabases(): Promise<void> {
  if (typeof indexedDB === "undefined" || typeof indexedDB.deleteDatabase !== "function") return;
  const dbNames = [
    "teleport_mtproto_v1_main",
    "teleport_mtproto_v1_dc1",
    "teleport_mtproto_v1_dc2",
    "teleport_mtproto_v1_dc3",
    "teleport_mtproto_v1_dc4",
    "teleport_mtproto_v1_dc5"
  ];
  await Promise.all(
    dbNames.map(
      (name) =>
        new Promise<void>((resolve) => {
          let settled = false;
          const done = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          const timer = setTimeout(done, 1200);
          try {
            const req = indexedDB.deleteDatabase(name);
            req.onsuccess = () => {
              clearTimeout(timer);
              done();
            };
            req.onerror = () => {
              clearTimeout(timer);
              done();
            };
            req.onblocked = () => {
              clearTimeout(timer);
              done();
            };
          } catch (_e) {
            clearTimeout(timer);
            done();
          }
        })
    )
  );
}

export async function resetMtprotoSessionForApiCredentialChange(): Promise<void> {
  const activeClient = _mtClient;
  _mtClient = null;
  _mtClientApiSig = "";
  _myMtprotoUserId = "";
  _cachedBotPeer = null;
  _vaultConfig = null;
  _vaultConfigLoadedAt = 0;
  _resolvedChunksMap.clear();
  _resolvedChunksSync.clear();
  _chunkRefreshInFlight.clear();
  _botMessageRingBuffer.clear();
  _dcAuthCache.clear();
  _alignedBlockCache.clear();

  if (activeClient) {
    try {
      if (typeof activeClient.invoke === "function") {
        await Promise.race([
          activeClient.invoke({ _: "auth.logOut" }).catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 2500))
        ]);
      }
    } catch (_e) {}
    try {
      if (typeof activeClient.disconnect === "function") {
        await Promise.race([
          activeClient.disconnect().catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 1500))
        ]);
      }
    } catch (_e) {}
  }

  try {
    localStorage.removeItem(BOT_PEER_CACHE_STORAGE_KEY);
    localStorage.removeItem(LAST_MTPROTO_API_ID_STORAGE_KEY);
  } catch (_e) {}

  await deleteMtkrutoIndexedDbDatabases();
}

function getLastUsedOrActiveApiId(): number {
  if (_vaultConfig && _vaultConfig.api_id > 0) return _vaultConfig.api_id;
  if (_mtClientApiSig) {
    const idPart = Number(_mtClientApiSig.split(":")[0] || 0);
    if (idPart > 0) return idPart;
  }
  try {
    const saved = Number(localStorage.getItem(LAST_MTPROTO_API_ID_STORAGE_KEY) || 0);
    if (saved > 0) return saved;
  } catch (_e) {}
  const customMeta = getCustomTgApiCredentialMetadata({ skipMigration: true });
  if (customMeta) return customMeta.custom_tg_api_id;
  if (_serverVaultConfigSnapshot.api_id && _serverVaultConfigSnapshot.api_id > 0) {
    return _serverVaultConfigSnapshot.api_id;
  }
  return 0;
}

function notifyTgApiCredentialsChanged(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("tp:v1-tg-api-creds-changed"));
  } catch (_e) {}
  try {
    const w = window as any;
    if (typeof w.rerenderMountedTgApiCredsCardsClient === "function") {
      w.rerenderMountedTgApiCredsCardsClient();
    }
    if (typeof w.refreshTeleportStatusAmpelBannerClient === "function") {
      w.refreshTeleportStatusAmpelBannerClient();
    }
  } catch (_e) {}
}

export function clearServerVaultConfigCache(): void {
  _serverVaultConfigSnapshot = {
    loaded: false,
    tg_api_configured: false,
    api_id: null,
    api_hash: null,
    active_bot_username: "",
    loadedAt: 0
  };
  if (_vaultConfig && _vaultConfig.credential_source !== "custom") {
    _vaultConfig = null;
    _vaultConfigLoadedAt = 0;
  }
}

export async function setCustomTgApiCredentials(
  rawApiId: string | number,
  rawApiHash: string
): Promise<{ ok: boolean; error?: string; sessionReset?: boolean; custom_tg_api_id?: number }> {
  const valid = validateCustomTgApiCredentials(rawApiId, rawApiHash);
  if (!valid.ok || !valid.apiId || !valid.apiHash) {
    return { ok: false, error: valid.error || "Ungültige Telegram API-Zugangsdaten." };
  }

  _customTgApiMutationGen++;
  const prevApiId = getLastUsedOrActiveApiId();
  const sessionReset = prevApiId > 0 && prevApiId !== valid.apiId;

  if (sessionReset) {
    await resetMtprotoSessionForApiCredentialChange();
  } else {
    _vaultConfig = null;
    _vaultConfigLoadedAt = 0;
  }

  const persistRes = await persistEncryptedCustomTgApiCredentials(valid.apiId, valid.apiHash, Date.now());
  if (!persistRes.ok) {
    return { ok: false, error: persistRes.error || "Lokaler Browser-Speicher ist nicht verfügbar." };
  }

  notifyTgApiCredentialsChanged();
  return { ok: true, sessionReset, custom_tg_api_id: valid.apiId };
}

export async function clearCustomTgApiCredentials(): Promise<{
  ok: boolean;
  sessionReset?: boolean;
}> {
  _customTgApiMutationGen++;
  const prevApiId = getLastUsedOrActiveApiId();
  _cachedCustomTgApiCreds = null;
  _cachedCustomTgApiCipherKey = "";
  try {
    localStorage.removeItem(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY);
  } catch (_e) {}
  await tgSecureStorageRemove(CUSTOM_TG_API_SECURE_STORAGE_KEY);
  await tgDeviceStorageRemove(CUSTOM_TG_API_SECURE_STORAGE_KEY);
  await tgDeviceStorageRemove(CUSTOM_TG_API_CREDENTIALS_STORAGE_KEY);

  const nextServerApiId = _serverVaultConfigSnapshot.tg_api_configured
    ? Number(_serverVaultConfigSnapshot.api_id || 0)
    : 0;
  const sessionReset = prevApiId > 0 && prevApiId !== nextServerApiId;

  if (sessionReset) {
    await resetMtprotoSessionForApiCredentialChange();
  } else {
    _vaultConfig = null;
    _vaultConfigLoadedAt = 0;
  }

  notifyTgApiCredentialsChanged();
  return { ok: true, sessionReset };
}

export function getTgApiCredentialStatus(): TgApiCredentialStatus {
  const customMeta = getCustomTgApiCredentialMetadata();
  const serverConfigured = Boolean(
    _serverVaultConfigSnapshot.tg_api_configured &&
      _serverVaultConfigSnapshot.api_id &&
      _serverVaultConfigSnapshot.api_hash
  );
  const source: "custom" | "server" | "none" = customMeta
    ? "custom"
    : serverConfigured
      ? "server"
      : "none";
  const activeApiId = customMeta
    ? customMeta.custom_tg_api_id
    : serverConfigured
      ? _serverVaultConfigSnapshot.api_id
      : null;

  return {
    source,
    has_custom: Boolean(customMeta),
    custom_tg_api_id: customMeta ? customMeta.custom_tg_api_id : null,
    custom_api_id: customMeta ? customMeta.custom_tg_api_id : null,
    custom_api_hash_masked: customMeta ? customMeta.masked_hash : "",
    server_loaded: Boolean(_serverVaultConfigSnapshot.loaded),
    server_configured: serverConfigured,
    server_api_id: serverConfigured ? _serverVaultConfigSnapshot.api_id : null,
    active_api_id: activeApiId,
    active_bot_username: _serverVaultConfigSnapshot.active_bot_username || _vaultConfig?.active_bot_username || "",
    mtproto_logged_in: Boolean(_myMtprotoUserId && /^\d+$/.test(_myMtprotoUserId))
  };
}

async function refreshServerVaultConfigSnapshot(force = false): Promise<{
  reachable: boolean;
  authRejectionMsg: string;
}> {
  const SERVER_CONFIG_TTL_MS = 60_000;
  if (
    !force &&
    _serverVaultConfigSnapshot.loaded &&
    Date.now() - _serverVaultConfigSnapshot.loadedAt < SERVER_CONFIG_TTL_MS
  ) {
    return { reachable: true, authRejectionMsg: "" };
  }

  if (!force && isLoggedInWithoutFilmKeyVaultGuard()) {
    return { reachable: true, authRejectionMsg: "" };
  }

  try {
    const res = await fetchWorkerJsonWithAuth("/api/tma/vault/config", { method: "GET" });

    if (
      res?._httpStatus === 401 ||
      res?._httpStatus === 403 ||
      res?.error === "UNAUTHORIZED" ||
      res?.error === "FORBIDDEN" ||
      res?.error === "DEVICE_OR_USER_REVOKED"
    ) {
      return {
        reachable: true,
        authRejectionMsg: isLoggedInWithoutFilmKeyVaultGuard()
          ? "Dieses Gerät wartet noch auf deinen Film-Schlüssel. Verbinde es oben in der Startkarte mit deinem Hauptgerät oder importiere deinen Schlüssel lokal."
          : "Sitzung abgelaufen oder noch nicht angemeldet – bitte kurz neu anmelden."
      };
    }

    if (res && (res.ok === true || res._httpStatus === 200)) {
      const botUser = String(res?.active_bot_username || res?.activeBotUsername || res?.bot_username || "")
        .replace(/^@/, "")
        .trim();
      const rawId = res?.api_id ?? res?.apiId ?? null;
      const rawHash = res?.api_hash ?? res?.apiHash ?? null;
      const validServer =
        res?.tg_api_configured !== false && rawId != null && rawHash != null
          ? validateCustomTgApiCredentials(rawId, rawHash)
          : { ok: false as const };

      const serverConfigured = Boolean(validServer.ok && validServer.apiId && validServer.apiHash);
      _serverVaultConfigSnapshot = {
        loaded: true,
        tg_api_configured: serverConfigured,
        api_id: serverConfigured ? validServer.apiId! : null,
        api_hash: serverConfigured ? validServer.apiHash! : null,
        active_bot_username: botUser || _serverVaultConfigSnapshot.active_bot_username,
        loadedAt: Date.now()
      };

      if (serverConfigured) {
        await saveEmergencyVaultProfileEncrypted({
          api_id: validServer.apiId!,
          api_hash: validServer.apiHash!,
          active_bot_username: botUser,
          serverless_direct_mode: false,
          credential_source: "server",
          server_tg_api_configured: true
        });
      } else {
        // Server meldet explizit tg_api_configured: false -> keinen veralteten Server-Cache vorziehen
        try {
          localStorage.removeItem(EMERGENCY_PROFILE_STORAGE_KEY);
        } catch (_e) {}
      }
      return { reachable: true, authRejectionMsg: "" };
    }
  } catch (_netErr) {
    // Worker offline oder lokaler 0-Worker-Betrieb
  }

  return { reachable: false, authRejectionMsg: "" };
}

export async function fetchTelePortVaultConfig(options?: {
  interactive?: boolean;
  forceRefreshServer?: boolean;
}): Promise<TelePortVaultConfig> {
  const interactive = options?.interactive !== false;
  const EMERGENCY_CONFIG_RETRY_TTL_MS = 30_000;

  // Prüfe vorab, ob lokal eigene BYO-Zugangsdaten gesetzt wurden (Priorität 1)
  const customCredsNow = await getCustomTgApiCredentials();
  if (
    !options?.forceRefreshServer &&
    _vaultConfig &&
    _vaultConfig.api_id > 0 &&
    _vaultConfig.api_hash &&
    (!customCredsNow ||
      (_vaultConfig.api_id === customCredsNow.custom_tg_api_id &&
        _vaultConfig.api_hash === customCredsNow.custom_tg_api_hash)) &&
    (customCredsNow || _vaultConfig.credential_source !== "custom") &&
    (!_vaultConfig.serverless_direct_mode || Date.now() - _vaultConfigLoadedAt < EMERGENCY_CONFIG_RETRY_TTL_MS)
  ) {
    return _vaultConfig;
  }

  // Server-Config (für active_bot_username & Server-api_id/api_hash) abrufen — überschreibt NIEMALS custom!
  const serverFetch = await refreshServerVaultConfigSnapshot(Boolean(options?.forceRefreshServer));
  const botUsername = _serverVaultConfigSnapshot.active_bot_username || "";

  // Priorität 1: Nutzer-eigene lokal gespeicherte custom_tg_api_id & custom_tg_api_hash
  const customCreds = await getCustomTgApiCredentials();
  if (customCreds) {
    _vaultConfig = {
      api_id: customCreds.custom_tg_api_id,
      api_hash: customCreds.custom_tg_api_hash,
      active_bot_username: botUsername,
      serverless_direct_mode: !serverFetch.reachable,
      credential_source: "custom",
      server_tg_api_configured: _serverVaultConfigSnapshot.tg_api_configured
    };
    _vaultConfigLoadedAt = Date.now();
    return _vaultConfig;
  }

  if (serverFetch.authRejectionMsg) {
    showTelePortBanner(serverFetch.authRejectionMsg, "warn");
    throw new Error(serverFetch.authRejectionMsg);
  }

  // Priorität 2: Server-api_id & Server-api_hash (falls tg_api_configured === true)
  if (
    _serverVaultConfigSnapshot.tg_api_configured &&
    _serverVaultConfigSnapshot.api_id &&
    _serverVaultConfigSnapshot.api_hash
  ) {
    _vaultConfig = {
      api_id: _serverVaultConfigSnapshot.api_id,
      api_hash: _serverVaultConfigSnapshot.api_hash,
      active_bot_username: botUsername,
      serverless_direct_mode: false,
      credential_source: "server",
      server_tg_api_configured: true
    };
    _vaultConfigLoadedAt = Date.now();
    return _vaultConfig;
  }

  // Offline-Fallback (nur wenn Worker nicht erreichbar war und zuvor Server-Config verschlüsselt gecacht wurde)
  if (!serverFetch.reachable) {
    const emergencyCfg = await loadEmergencyVaultProfileDecrypted();
    if (emergencyCfg && emergencyCfg.api_id > 0 && emergencyCfg.api_hash) {
      _vaultConfig = {
        ...emergencyCfg,
        credential_source: "emergency",
        server_tg_api_configured: false
      };
      _vaultConfigLoadedAt = Date.now();
      return _vaultConfig;
    }
  }

  // Priorität 3: Beides fehlt -> keinen harten Fehler werfen, sondern direkt Eingabemaske für eigene API-Daten zeigen
  if (interactive) {
    const manualCfg = await promptCustomTgApiCredentialsModal({
      botUsernameHint: botUsername,
      workerReachable: serverFetch.reachable
    });
    if (manualCfg) {
      _vaultConfig = manualCfg;
      _vaultConfigLoadedAt = Date.now();
      return _vaultConfig;
    }
  }

  throw new Error("Eigene Telegram API-ID & API-Hash erforderlich (vom Nutzer abgebrochen).");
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
  let sawExplicitAuthRejection = false;
  let lastTransportErr: any = null;

  if (typeof client.getMe === "function") {
    try {
      const me = await withTimeoutAndAbort(
        Promise.resolve(client.getMe()),
        MTPROTO_META_RPC_TIMEOUT_MS,
        undefined,
        "MTProto getMe Timeout"
      );
      if (me && me.id) {
        return { authorized: true, userId: String(me.id) };
      }
    } catch (e: any) {
      if (isLikelyTelegramAuthRejectedError(e)) {
        sawExplicitAuthRejection = true;
      } else if (isLikelyNetworkOrTransportError(e)) {
        lastTransportErr = e;
      }
    }
  }

  if (typeof client.invoke === "function") {
    try {
      const users = await withTimeoutAndAbort(
        Promise.resolve(
          client.invoke({
            _: "users.getUsers",
            id: [{ _: "inputUserSelf" }]
          })
        ),
        MTPROTO_META_RPC_TIMEOUT_MS,
        undefined,
        "MTProto users.getUsers Timeout"
      );
      const selfUser = Array.isArray(users) ? users[0] : users;
      if (selfUser && selfUser.id) {
        const persistedId = await persistQrLoginAuthorizationState(client, { user: selfUser });
        // Nach Persistierung von storage.auth noch einmal getMe() anstoßen, damit MTKruto Update-State initialisiert
        if (typeof client.getMe === "function") {
          try {
            await withTimeoutAndAbort(
              Promise.resolve(client.getMe()),
              MTPROTO_META_RPC_TIMEOUT_MS,
              undefined,
              "MTProto getMe Post-Sync Timeout"
            );
          } catch (_e) {}
        }
        return { authorized: true, userId: persistedId || String(selfUser.id) };
      }
    } catch (e: any) {
      if (isLikelyTelegramAuthRejectedError(e)) {
        sawExplicitAuthRejection = true;
      } else if (isLikelyNetworkOrTransportError(e)) {
        lastTransportErr = e;
      }
    }
  }

  // Bei reinem Netzwerk-/Timeout-Fehler NIEMALS fälschlich den Login-Dialog öffnen!
  if (!sawExplicitAuthRejection && lastTransportErr) {
    throw lastTransportErr;
  }

  return { authorized: false, userId: "" };
}

async function reconnectMtprotoClientForTransportRecovery(signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  if (_mtReconnectInFlight) {
    return awaitWithAbortSignal(_mtReconnectInFlight, signal);
  }
  const client = _mtClient;
  if (!client || !_activeTabLockHeld) {
    return false;
  }

  const task = (async (): Promise<boolean> => {
    _dcAuthCache.clear();
    try {
      if (typeof client.disconnect === "function") {
        await withTimeoutAndAbort(
          Promise.resolve(client.disconnect()).catch(() => {}),
          2_500
        ).catch(() => {});
      }
    } catch (_e) {}

    // Falls Browser aktuell offline ist, kurz auf "online" warten statt ins Leere zu verbinden
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await waitForBrowserOnlineAndDelay(200, undefined, 10_000).catch(() => {});
    }

    if (!_activeTabLockHeld || _mtClient !== client) {
      return false;
    }
    if (typeof client.connect === "function") {
      await withTimeoutAndAbort(
        Promise.resolve(client.connect()),
        MTPROTO_CONNECT_TIMEOUT_MS,
        undefined,
        "MTProto Reconnect Timeout"
      );
      return true;
    }
    return false;
  })();

  _mtReconnectInFlight = task;
  try {
    return await awaitWithAbortSignal(task, signal);
  } finally {
    if (_mtReconnectInFlight === task) {
      _mtReconnectInFlight = null;
    }
  }
}

export async function ensureMtprotoClientConnectedAndAuthorized(): Promise<{
  client: any;
  myMtprotoUserId: string;
  config: TelePortVaultConfig;
}> {
  // Fastpath für laufende 512-KB-Range-Downloads: kein redundantes getMe()-RPC pro Block!
  if (
    _activeTabLockHeld &&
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

  const heldLockBefore = _activeTabLockHeld;
  const task = (async () => {
    // Multi-Tab-Schutz gegen AUTH_KEY_DUPLICATED VOR dem Verbinden der MTProto-Session erzwingen!
    const tabLock = await acquireSingleTabStreamLock();
    if (!tabLock.ok) {
      throw new Error(
        tabLock.notice ||
          "TelePort ist bereits in einem anderen Browser-Tab aktiv. Bitte schließe den anderen Tab zuerst."
      );
    }

    const cfg = await fetchTelePortVaultConfig({ interactive: true });
    if (cfg.active_bot_username) {
      invalidateDeliveryCacheOnBotSwitch(cfg.active_bot_username);
    }
    const apiSig = `${cfg.api_id}:${cfg.api_hash}`;

    let persistedSessionApiId = 0;
    try {
      persistedSessionApiId = Number(localStorage.getItem(LAST_MTPROTO_API_ID_STORAGE_KEY) || 0);
    } catch (_e) {}

    if (
      (_mtClient && _mtClientApiSig && _mtClientApiSig !== apiSig) ||
      (persistedSessionApiId > 0 && persistedSessionApiId !== cfg.api_id)
    ) {
      await resetMtprotoSessionForApiCredentialChange();
      _vaultConfig = cfg;
      _vaultConfigLoadedAt = Date.now();
    }

    if (!_mtClient) {
      _mtClient = createMtkrutoClientInstance(cfg.api_id, cfg.api_hash, "main");
      _mtClientApiSig = apiSig;
      try {
        localStorage.setItem(LAST_MTPROTO_API_ID_STORAGE_KEY, String(cfg.api_id));
      } catch (_e) {}
      bindRingBufferListenersToClient(_mtClient);
    }

    const isAlreadyConnected = Boolean(_mtClient.isConnected && !_mtClient.isDisconnected);
    if (typeof _mtClient.connect === "function" && !isAlreadyConnected) {
      await withTimeoutAndAbort(
        Promise.resolve(_mtClient.connect()),
        MTPROTO_CONNECT_TIMEOUT_MS,
        undefined,
        "MTProto-Verbindung zu Telegram hat das Zeitlimit überschritten."
      );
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
      requestPersistentStorageBestEffort();
      return { client: _mtClient, myMtprotoUserId: _myMtprotoUserId, config: cfg };
    }

    // Noch nicht eingeloggt -> Schlanken, einmaligen MTProto-User-Login-Dialog öffnen
    const loggedInResult = await runInteractiveMtprotoLoginDialog(_mtClient, cfg);
    if (loggedInResult === "__TP_REINIT_API_CREDENTIALS__") {
      // Nutzer hat im Login-Dialog seine API-Credentials gewechselt -> sauber neu verbinden
      _connectAuthInFlight = null;
      return await ensureMtprotoClientConnectedAndAuthorized();
    }
    if (_myMtprotoUserId && _myMtprotoUserId !== loggedInResult) {
      _cachedBotPeer = null;
    }
    _myMtprotoUserId = loggedInResult;
    // PWA-IndexedDB direkt nach erfolgreichem Login vor Browser-Eviction schützen
    requestPersistentStorageBestEffort();
    return { client: _mtClient, myMtprotoUserId: _myMtprotoUserId, config: cfg };
  })();

  _connectAuthInFlight = task;
  try {
    return await task;
  } catch (err) {
    if (!heldLockBefore && _activeStreamSources.size === 0) {
      releaseSingleTabStreamLock();
    }
    throw err;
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
  let anyHistoryReadSucceeded = false;
  let lastTransportErr: any = null;

  // Fallback laut Vertrag: letzte 10 Nachrichten im Bot-Chat abrufen
  try {
    if (typeof client.getHistory === "function") {
      const history = await withTimeoutAndAbort(
        Promise.resolve(client.getHistory(normalizedBotChatId, { limit: 10 })),
        MTPROTO_META_RPC_TIMEOUT_MS,
        undefined,
        "MTProto getHistory Timeout"
      );
      anyHistoryReadSucceeded = true;
      const list = Array.isArray(history) ? history : [];
      for (const msg of list) {
        const entry = recordIncomingMessageInRingBuffer(msg, msg?._raw);
        if (entry && entry.correlationTag === correlationTag) {
          return entry;
        }
      }
    }
  } catch (e: any) {
    if (e?.name === "AbortError") throw e;
    if (isLikelyNetworkOrTransportError(e)) {
      lastTransportErr = e;
    }
  }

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
        peer = await withTimeoutAndAbort(
          Promise.resolve(client.getInputPeer(normalizedBotChatId)),
          MTPROTO_META_RPC_TIMEOUT_MS,
          undefined,
          "MTProto getInputPeer Timeout"
        );
      }
      if (peer) {
        const res = await withTimeoutAndAbort(
          Promise.resolve(
            client.invoke({
              _: "messages.getHistory",
              peer,
              offset_id: 0,
              offset_date: 0,
              add_offset: 0,
              limit: 10,
              max_id: 0,
              min_id: 0,
              hash: 0n
            })
          ),
          MTPROTO_META_RPC_TIMEOUT_MS,
          undefined,
          "MTProto messages.getHistory Timeout"
        );
        anyHistoryReadSucceeded = true;
        const rawMessages = Array.isArray(res?.messages) ? res.messages : [];
        for (const rawMsg of rawMessages) {
          const entry = recordIncomingMessageInRingBuffer(rawMsg, rawMsg);
          if (entry && entry.correlationTag === correlationTag) {
            return entry;
          }
        }
      }
    }
  } catch (e: any) {
    if (e?.name === "AbortError") throw e;
    if (isLikelyNetworkOrTransportError(e)) {
      lastTransportErr = e;
    }
  }

  const fallback = getRingBufferEntryForTag(correlationTag, normalizedBotChatId);
  if (ringBufferEntryMatchesExpectedBot(fallback, normalizedBotChatId)) {
    return fallback;
  }
  // Transport-/Timeout-Fehler niemals stillschweigend als "Nachricht nicht vorhanden" tarnen,
  // sonst lösen Aufrufer fälschlich force_redeliver oder MESSAGE_NOT_FOUND aus!
  if (!anyHistoryReadSucceeded && lastTransportErr) {
    throw lastTransportErr;
  }
  return null;
}

const PROPAGATION_RETRY_DELAYS_MS = [250, 600, 1200] as const;
const MAX_CONCURRENT_FETCHES_PER_DC = 3;
const DC_AUTH_CACHE_TTL_MS = 15 * 60 * 1000;

const _dcAuthCache = new Map<number, { dcId: number; authorizedAt: number }>();
const _dcAuthInFlight = new Map<number, Promise<void>>();
const _dcDownloadInFlightCount = new Map<number, number>();
const _dcDownloadWaitQueues = new Map<number, Array<() => void>>();

function isTelegramMessageNotFoundError(err: any): boolean {
  const msg = String(err?.errorMessage || err?.error_message || err?.message || err || "").toUpperCase();
  return (
    msg.includes("MESSAGE_NOT_FOUND") ||
    msg.includes("MESSAGE_ID_INVALID") ||
    msg.includes("MSG_ID_INVALID") ||
    msg.includes("MESSAGE_EMPTY") ||
    msg.includes("404") ||
    msg.includes("NICHT FRISCH GELADEN")
  );
}

function sanitizeTelegramBotStartUrl(rawUrl: string | undefined, botUsername?: string): string {
  const candidate = String(rawUrl || "").trim();
  if (/^https:\/\/t\.me\/[A-Za-z0-9_]{3,64}(?:\?start=[A-Za-z0-9_-]{1,64})?$/.test(candidate)) {
    return candidate;
  }
  const cleanUser = String(botUsername || "")
    .replace(/^@/, "")
    .replace(/[^A-Za-z0-9_]/g, "")
    .trim();
  if (cleanUser.length >= 3 && cleanUser.length <= 64) {
    return `https://t.me/${cleanUser}?start=play`;
  }
  return "";
}

let _pendingBotStartedProbeUntilMs = 0;

function armBotStartedProbeWindow(windowMs = 90_000): void {
  _pendingBotStartedProbeUntilMs = Math.max(_pendingBotStartedProbeUntilMs, Date.now() + windowMs);
}

function showBotChatNotStartedDialog(
  botStartUrl: string,
  botUsername?: string,
  onRetryPlay?: () => void
): void {
  const safeUrl = sanitizeTelegramBotStartUrl(botStartUrl, botUsername);
  const cleanUser = String(botUsername || "")
    .replace(/^@/, "")
    .replace(/[^A-Za-z0-9_]/g, "")
    .trim();

  if (typeof document === "undefined" || !document.body) {
    showTelePortBanner(
      "Bitte starte zuerst den TelePort-Bot mit /start in Telegram, damit der Stream zugestellt werden kann.",
      "error"
    );
    return;
  }

  setWebStreamLoadingStatus(null);
  if (_activeBotNotStartedCleanup) {
    try { _activeBotNotStartedCleanup(); } catch (_e) {}
  }
  document.getElementById("tpBotNotStartedModal")?.remove();
  const backdrop = document.createElement("div");
  backdrop.id = "tpBotNotStartedModal";
  backdrop.className = "tp-overlay-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-label", "Bot-Chat einmalig starten");

  const card = document.createElement("div");
  card.className = "tp-overlay-card";

  const header = document.createElement("div");
  header.className = "tp-overlay-header";

  const title = document.createElement("div");
  title.className = "tp-overlay-title";
  title.textContent = "Bot-Chat einmalig starten";

  const headerCloseBtn = document.createElement("button");
  headerCloseBtn.type = "button";
  headerCloseBtn.className = "btn close-slate tp-close-btn";
  headerCloseBtn.title = "Schließen (Esc)";
  headerCloseBtn.appendChild(createCloseIconSvg());
  headerCloseBtn.setAttribute("aria-label", "Dialog schließen");

  header.appendChild(title);
  header.appendChild(headerCloseBtn);

  const body = document.createElement("p");
  body.className = "tp-overlay-desc";
  body.textContent = cleanUser
    ? `Telegram erlaubt dem Bot @${cleanUser} erst dann die sichere Stream-Zustellung, nachdem du den Chat einmalig geöffnet und auf „Starten“ (/start) getippt hast.`
    : "Telegram erlaubt dem TelePort-Bot erst dann die sichere Stream-Zustellung, nachdem du den Bot-Chat einmalig geöffnet und /start gesendet hast.";

  const actions = document.createElement("div");
  actions.className = "tp-overlay-actions";

  let modalClosed = false;
  let waitingForReturn = false;
  let returnTriggered = false;

  const onEsc = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeModal();
    }
  };

  const cleanupListeners = () => {
    document.removeEventListener("visibilitychange", onReturnToApp);
    window.removeEventListener("focus", onReturnToApp);
    window.removeEventListener("keydown", onEsc);
  };

  const closeModal = () => {
    if (modalClosed) return;
    modalClosed = true;
    cleanupListeners();
    if (_activeBotNotStartedCleanup === closeModal) {
      _activeBotNotStartedCleanup = null;
    }
    backdrop.remove();
    const w = window as any;
    if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") {
      w.invalidateSpatialVisibleFocusablesCache();
    }
    if (typeof w.syncTelegramBackButtonClient === "function") {
      w.syncTelegramBackButtonClient();
    }
  };
  _activeBotNotStartedCleanup = closeModal;

  headerCloseBtn.addEventListener("click", closeModal);
  window.addEventListener("keydown", onEsc);

  const triggerRetry = () => {
    if (returnTriggered) return;
    returnTriggered = true;
    armBotStartedProbeWindow(90_000);
    closeModal();
    if (typeof onRetryPlay === "function") {
      onRetryPlay();
    }
  };

  const onReturnToApp = () => {
    if (modalClosed || !waitingForReturn || returnTriggered) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    setTimeout(() => {
      if (!modalClosed && !returnTriggered) {
        triggerRetry();
      }
    }, 350);
  };

  const armAutoResumeOnReturn = () => {
    armBotStartedProbeWindow(90_000);
    if (typeof onRetryPlay !== "function") {
      setTimeout(closeModal, 120);
      return;
    }
    waitingForReturn = true;
    body.textContent = cleanUser
      ? `Tippe in Telegram bei @${cleanUser} auf „Starten“ (/start). Sobald du zu TelePort zurückkehrst, startet die Wiedergabe automatisch (oder klicke auf „Weiter abspielen“).`
      : "Tippe in Telegram auf „Starten“ (/start). Sobald du zu TelePort zurückkehrst, startet die Wiedergabe automatisch (oder klicke auf „Weiter abspielen“).";
    document.addEventListener("visibilitychange", onReturnToApp);
    window.addEventListener("focus", onReturnToApp);
  };

  let primaryFocusEl: HTMLElement | null = null;
  if (safeUrl) {
    const win = window as any;
    const tgWebApp = win?.Telegram?.WebApp;
    if (tgWebApp && typeof tgWebApp.openTelegramLink === "function") {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "btn blue";
      openBtn.textContent = "Bot öffnen & /start senden";
      openBtn.addEventListener("click", () => {
        try {
          tgWebApp.openTelegramLink(safeUrl);
        } catch (_e) {}
        armAutoResumeOnReturn();
      });
      actions.appendChild(openBtn);
      primaryFocusEl = openBtn;
    } else {
      const openLink = document.createElement("a");
      openLink.href = safeUrl;
      openLink.target = "_blank";
      openLink.rel = "noopener noreferrer";
      openLink.className = "btn blue";
      openLink.style.textDecoration = "none";
      openLink.textContent = "Bot öffnen & /start senden";
      openLink.addEventListener("click", () => {
        armAutoResumeOnReturn();
      });
      actions.appendChild(openLink);
      primaryFocusEl = openLink;
    }
  }

  if (typeof onRetryPlay === "function") {
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn green";
    retryBtn.textContent = "▶ Weiter abspielen";
    retryBtn.addEventListener("click", triggerRetry);
    actions.appendChild(retryBtn);
    if (!primaryFocusEl) primaryFocusEl = retryBtn;
  }

  card.appendChild(header);
  card.appendChild(body);
  card.appendChild(actions);
  backdrop.appendChild(card);
  backdrop.addEventListener("click", (ev) => {
    if (ev.target === backdrop) closeModal();
  });
  document.body.appendChild(backdrop);
  const wOpen = window as any;
  if (typeof wOpen.invalidateSpatialVisibleFocusablesCache === "function") {
    wOpen.invalidateSpatialVisibleFocusablesCache();
  }
  if (typeof wOpen.syncTelegramBackButtonClient === "function") {
    wOpen.syncTelegramBackButtonClient();
  }
  setTimeout(() => {
    const target = primaryFocusEl || headerCloseBtn;
    if (!target || !target.isConnected) return;
    if (typeof wOpen.shouldUseAutoSpatialFocusClient === "function" && wOpen.shouldUseAutoSpatialFocusClient() && typeof wOpen.jumpSpatialFocus === "function") {
      wOpen.jumpSpatialFocus(target, false);
    }
    try { target.focus({ preventScroll: true }); } catch (_e) {}
  }, 30);
}

async function acquireDcDownloadSlot(dcId: number, signal?: AbortSignal): Promise<() => void> {
  const key = Number(dcId) > 0 ? Number(dcId) : 2;
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const wakeNextWaiter = (): void => {
    const q = _dcDownloadWaitQueues.get(key);
    if (q && q.length > 0) {
      const wake = q.shift();
      if (q.length === 0) _dcDownloadWaitQueues.delete(key);
      if (wake) wake();
    }
  };

  const release = (() => {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const cur = _dcDownloadInFlightCount.get(key) || 0;
      const next = Math.max(0, cur - 1);
      if (next === 0) {
        _dcDownloadInFlightCount.delete(key);
      } else {
        _dcDownloadInFlightCount.set(key, next);
      }
      wakeNextWaiter();
    };
  })();

  while ((_dcDownloadInFlightCount.get(key) || 0) >= MAX_CONCURRENT_FETCHES_PER_DC) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    await new Promise<void>((resolve, reject) => {
      let q = _dcDownloadWaitQueues.get(key);
      if (!q) {
        q = [];
        _dcDownloadWaitQueues.set(key, q);
      }
      const onWake = () => {
        if (signal) signal.removeEventListener("abort", onAbort);
        resolve();
      };
      const onAbort = () => {
        const list = _dcDownloadWaitQueues.get(key);
        if (list) {
          const idx = list.indexOf(onWake);
          if (idx >= 0) list.splice(idx, 1);
          if (list.length === 0) _dcDownloadWaitQueues.delete(key);
        }
        reject(new DOMException("Aborted", "AbortError"));
      };
      q.push(onWake);
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  // Abort-Race nach onWake(): Falls signal zwischen onWake() und Microtask-Resume abbrach,
  // Slot nicht belegen und stattdessen den nächsten Waiter wecken, damit die Queue nie stallt.
  if (signal?.aborted) {
    if ((_dcDownloadInFlightCount.get(key) || 0) < MAX_CONCURRENT_FETCHES_PER_DC) {
      wakeNextWaiter();
    }
    throw new DOMException("Aborted", "AbortError");
  }

  _dcDownloadInFlightCount.set(key, (_dcDownloadInFlightCount.get(key) || 0) + 1);
  return release;
}

async function ensureDcAuthorizedAndCached(client: any, targetDcId: number): Promise<void> {
  const dcNum = Number(targetDcId);
  if (!(dcNum > 0) || typeof client?.invoke !== "function") return;

  const cached = _dcAuthCache.get(dcNum);
  if (cached && Date.now() - cached.authorizedAt < DC_AUTH_CACHE_TTL_MS) {
    return;
  }

  const inFlight = _dcAuthInFlight.get(dcNum);
  if (inFlight) {
    return inFlight;
  }

  const authTask = (async () => {
    try {
      const exported = await withTimeoutAndAbort(
        Promise.resolve(
          client.invoke({
            _: "auth.exportAuthorization",
            dc_id: dcNum
          })
        ),
        MTPROTO_META_RPC_TIMEOUT_MS,
        undefined,
        "MTProto auth.exportAuthorization Timeout"
      );
      if (exported && exported.id !== undefined && exported.bytes) {
        await withTimeoutAndAbort(
          Promise.resolve(
            client.invoke(
              {
                _: "auth.importAuthorization",
                id: exported.id,
                bytes: exported.bytes
              },
              {
                dc: resolveMtkrutoDc(dcNum),
                type: "download" as const
              }
            )
          ),
          MTPROTO_META_RPC_TIMEOUT_MS,
          undefined,
          "MTProto auth.importAuthorization Timeout"
        );
      }
      _dcAuthCache.set(dcNum, { dcId: dcNum, authorizedAt: Date.now() });
    } catch (authErr: any) {
      const msg = String(authErr?.errorMessage || authErr?.message || authErr || "");
      // Falls wir bereits auf dem Ziel-DC sind oder MTKruto die DC-Verbindung intern bereits autorisiert hat
      if (/DC_ID_INVALID|USER_ALREADY_AUTHORIZED|AUTH_BYTES_INVALID/i.test(msg)) {
        _dcAuthCache.set(dcNum, { dcId: dcNum, authorizedAt: Date.now() });
        return;
      }
      // Best-effort: MTKrutos nativer Download-Pool darf trotzdem versuchen, die Verbindung aufzubauen
    }
  })();

  _dcAuthInFlight.set(dcNum, authTask);
  try {
    await authTask;
  } finally {
    if (_dcAuthInFlight.get(dcNum) === authTask) {
      _dcAuthInFlight.delete(dcNum);
    }
  }
}

async function reloadMessageByLocalMsgIdOnce(
  client: any,
  mode: "bot_bridge" | "direct_mtproto",
  peerChatId: string | number,
  localMsgId: number
): Promise<{ message: any; rawMessage: any; location: InputDocumentLocationInfo }> {
  const normalizedPeer = normalizeMtkrutoChatId(peerChatId);

  // Ausschließlich über die eigene localMsgId (bzw. Kanal-Message-ID bei direct_mtproto) nachladen!
  if (typeof client.getMessages === "function") {
    try {
      const msgs = await withTimeoutAndAbort(
        Promise.resolve(client.getMessages(normalizedPeer, [localMsgId])),
        MTPROTO_META_RPC_TIMEOUT_MS,
        undefined,
        "MTProto getMessages Timeout"
      );
      const msg = Array.isArray(msgs) ? msgs[0] : msgs;
      const loc = extractDocumentLocationFromMessage(msg, msg?._raw);
      if (loc) {
        return { message: msg, rawMessage: msg?._raw || msg, location: loc };
      }
    } catch (e: any) {
      const msg = String(e?.errorMessage || e?.message || "");
      if (/MESSAGE_ID_INVALID/i.test(msg)) {
        throw e;
      }
    }
  }

  if (typeof client.invoke === "function") {
    const peerStr = String(peerChatId || "");
    if (mode === "direct_mtproto" || peerStr.startsWith("-100")) {
      const cleanChannelId = peerStr.replace(/^-100/, "");
      let inputChannel: any = { _: "inputChannel", channel_id: BigInt(cleanChannelId || "0"), access_hash: 0n };
      try {
        if (typeof client.getInputChannel === "function") {
          const ic = await withTimeoutAndAbort(
            Promise.resolve(client.getInputChannel(normalizedPeer)),
            MTPROTO_META_RPC_TIMEOUT_MS
          );
          if (ic) inputChannel = ic;
        } else if (typeof client.getInputPeer === "function") {
          const ip = await withTimeoutAndAbort(
            Promise.resolve(client.getInputPeer(normalizedPeer)),
            MTPROTO_META_RPC_TIMEOUT_MS
          );
          if (ip && ip._ === "inputPeerChannel") {
            inputChannel = {
              _: "inputChannel",
              channel_id: ip.channel_id,
              access_hash: ip.access_hash
            };
          }
        }
      } catch (_e) {}
      const res = await withTimeoutAndAbort(
        Promise.resolve(
          client.invoke({
            _: "channels.getMessages",
            channel: inputChannel,
            id: [{ _: "inputMessageID", id: Number(localMsgId) }]
          })
        ),
        MTPROTO_META_RPC_TIMEOUT_MS,
        undefined,
        "MTProto channels.getMessages Timeout"
      );
      const rawMsg = Array.isArray(res?.messages) ? res.messages[0] : null;
      if (rawMsg && rawMsg._ === "messageEmpty") {
        const emptyErr: any = new Error(`MESSAGE_NOT_FOUND (localMsgId=${localMsgId})`);
        emptyErr.errorMessage = "MESSAGE_NOT_FOUND";
        throw emptyErr;
      }
      const loc = extractDocumentLocationFromMessage(rawMsg, rawMsg);
      if (loc) {
        return { message: rawMsg, rawMessage: rawMsg, location: loc };
      }
    } else {
      const res = await withTimeoutAndAbort(
        Promise.resolve(
          client.invoke({
            _: "messages.getMessages",
            id: [{ _: "inputMessageID", id: Number(localMsgId) }]
          })
        ),
        MTPROTO_META_RPC_TIMEOUT_MS,
        undefined,
        "MTProto messages.getMessages Timeout"
      );
      const rawMsg = Array.isArray(res?.messages) ? res.messages[0] : null;
      if (rawMsg && rawMsg._ === "messageEmpty") {
        const emptyErr: any = new Error(`MESSAGE_NOT_FOUND (localMsgId=${localMsgId})`);
        emptyErr.errorMessage = "MESSAGE_NOT_FOUND";
        throw emptyErr;
      }
      const loc = extractDocumentLocationFromMessage(rawMsg, rawMsg);
      if (loc) {
        return { message: rawMsg, rawMessage: rawMsg, location: loc };
      }
    }
  }

  const notFoundErr: any = new Error(`MESSAGE_NOT_FOUND: Nachricht localMsgId=${localMsgId} konnte nicht frisch geladen werden.`);
  notFoundErr.errorMessage = "MESSAGE_NOT_FOUND";
  throw notFoundErr;
}

async function reloadMessageByLocalMsgId(
  client: any,
  mode: "bot_bridge" | "direct_mtproto",
  peerChatId: string | number,
  localMsgId: number,
  opts?: { propagationRetry?: boolean }
): Promise<{ message: any; rawMessage: any; location: InputDocumentLocationInfo }> {
  const retryDelays = opts?.propagationRetry ? PROPAGATION_RETRY_DELAYS_MS : [];
  let lastErr: any = null;
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      return await reloadMessageByLocalMsgIdOnce(client, mode, peerChatId, localMsgId);
    } catch (err: any) {
      lastErr = err;
      if (attempt < retryDelays.length && isTelegramMessageNotFoundError(err)) {
        await new Promise<void>((resolve) => setTimeout(resolve, retryDelays[attempt]));
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error(`MESSAGE_NOT_FOUND: localMsgId=${localMsgId}`);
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

function isTelegramChannelAccessError(err: any): boolean {
  const msg = String(err?.errorMessage || err?.message || err || "").toUpperCase();
  return (
    msg.includes("CHANNEL_PRIVATE") ||
    msg.includes("CHAT_NOT_FOUND") ||
    msg.includes("CHAT NOT FOUND") ||
    msg.includes("PEER_ID_INVALID") ||
    msg.includes("CHANNEL_INVALID") ||
    msg.includes("CHAT_ID_INVALID") ||
    msg.includes("USER_NOT_PARTICIPANT")
  );
}

async function warmDirectChannelAccess(client: any, sourceChatId: string): Promise<void> {
  const normalizedPeer = normalizeMtkrutoChatId(sourceChatId);
  try {
    if (typeof client.getChats === "function") {
      await client.getChats({ limit: 100 });
    } else if (typeof client.invoke === "function") {
      await client.invoke({
        _: "messages.getDialogs",
        offset_date: 0,
        offset_id: 0,
        offset_peer: { _: "inputPeerEmpty" },
        limit: 100,
        hash: 0n
      });
    }
  } catch (_loadChatsErr) {}
  try {
    if (typeof client.getChat === "function") {
      await client.getChat(normalizedPeer);
    }
  } catch (_getChatErr) {}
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
  let loaded: { message: any; rawMessage: any; location: InputDocumentLocationInfo };
  try {
    loaded = await reloadMessageByLocalMsgId(client, "direct_mtproto", sourceChatId, sourceMessageId);
  } catch (firstErr: any) {
    // Bei CHANNEL_PRIVATE / Chat not found / fehlendem Access-Hash: automatisch Chat-Liste + getChat() nachladen und 1x wiederholen
    await warmDirectChannelAccess(client, sourceChatId);
    try {
      loaded = await reloadMessageByLocalMsgId(client, "direct_mtproto", sourceChatId, sourceMessageId);
    } catch (retryErr: any) {
      if (isTelegramChannelAccessError(retryErr) || isTelegramChannelAccessError(firstErr)) {
        const accessErr: any = new Error(
          `Kein Zugriff auf den privaten Telegram-Speicherkanal (${sourceChatId}) im 0-Worker-Notfallmodus (CHANNEL_PRIVATE / Chat nicht gefunden). Bitte prüfe, ob dein Telegram-Konto Mitglied des Speicherkanals ist.`
        );
        accessErr.code = "CHANNEL_PRIVATE";
        throw accessErr;
      }
      throw retryErr;
    }
  }

  const handle: ResolvedChunkHandle = {
    sourceId,
    chunkIndex,
    uri,
    sourceChatId,
    sourceMessageId,
    mode: "direct_mtproto",
    botUsername: "",
    botUserId: "",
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
    const effectiveBody =
      Date.now() < _pendingBotStartedProbeUntilMs && bodyPayload.probe_started !== true
        ? { ...bodyPayload, probe_started: true }
        : bodyPayload;
    try {
      lastResponse = await fetchWorkerJsonWithAuth("/api/stream/request-chunk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(effectiveBody)
      });
    } catch (_workerOfflineErr) {
      return null;
    }

    if (lastResponse && lastResponse.ok && lastResponse.correlation_tag) {
      _pendingBotStartedProbeUntilMs = 0;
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
        let regRes = await fetchWorkerJsonWithAuth("/api/devices/self/delivery-target", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ delivery_tg_id: String(bodyPayload.target_chat_id) })
        });
        if (regRes?.error === "GUEST_ACCESS_FORBIDDEN") {
          regRes = await fetchWorkerJsonWithAuth("/api/guest-pass/self/delivery-target", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ delivery_tg_id: String(bodyPayload.target_chat_id) })
          });
        }
        if (regRes && regRes.ok) {
          continue;
        }
      } catch (_syncErr) {}
    }

    const knownRespCode = extractKnownWorkerErrorCode(lastResponse);
    if (
      knownRespCode === "BOT_CHAT_NOT_STARTED" ||
      knownRespCode === "D1_DAILY_WRITE_LIMIT_EXCEEDED" ||
      knownRespCode === "PROTECT_CONTENT_ENABLED" ||
      knownRespCode === "BOT_MISSING_CHANNEL_ADMIN"
    ) {
      return lastResponse;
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
  opts?: { forceRedeliver?: boolean; isPreload?: boolean; suppressBotNotStartedDialog?: boolean }
): Promise<ResolvedChunkHandle> {
  const currentActiveBotKey = normalizeBotUsernameKey(
    _vaultConfig?.active_bot_username || _lastActiveBotUsername
  );
  if (currentActiveBotKey) {
    invalidateDeliveryCacheOnBotSwitch(currentActiveBotKey);
  }
  const cacheKey = `${sourceId}::${chunkIndex}`;
  const cachedSync = _resolvedChunksSync.get(cacheKey);
  const botMismatch = Boolean(
    cachedSync &&
      cachedSync.mode === "bot_bridge" &&
      currentActiveBotKey &&
      normalizeBotUsernameKey(cachedSync.botUsername) !== currentActiveBotKey
  );
  if (opts?.forceRedeliver || botMismatch || (cachedSync && cachedSync.uri !== uri)) {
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

    let lastDirectErr: any = null;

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
        lastDirectErr = _directErr;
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

    const workerKnownCode = extractKnownWorkerErrorCode(workerResponse);

    // 403 Forbidden: Bot-Chat wurde noch nicht mit /start geöffnet -> alten Bot-Cache invalidieren & 1-Klick-Dialog für neuen Bot anzeigen!
    if (workerKnownCode === "BOT_CHAT_NOT_STARTED" || workerResponse?._httpStatus === 403) {
      const botUser = String(workerResponse?.bot_username || config.active_bot_username || "")
        .replace(/^@/, "")
        .trim();
      if (botUser) {
        invalidateDeliveryCacheOnBotSwitch(botUser);
        if (_vaultConfig) {
          _vaultConfig.active_bot_username = botUser;
        }
      }
      if (workerKnownCode === "BOT_CHAT_NOT_STARTED") {
        const safeStartUrl = sanitizeTelegramBotStartUrl(workerResponse.bot_start_url, botUser);
        if (!opts?.isPreload && !opts?.suppressBotNotStartedDialog) {
          showBotChatNotStartedDialog(safeStartUrl, botUser);
        }
        const botStartErr: any = new Error(
          formatTelePortWorkerErrorMessage("BOT_CHAT_NOT_STARTED", workerResponse?.detail, { botUsername: botUser })
        );
        botStartErr.code = "BOT_CHAT_NOT_STARTED";
        botStartErr.bot_start_url = safeStartUrl;
        botStartErr.bot_username = botUser;
        throw botStartErr;
      }
      const raw403Code = String(workerResponse?.error || "").trim().toUpperCase();
      if (raw403Code === "DEVICE_REVOKED" || raw403Code === "SHADOW_QUARANTINE") {
        const revokedErr: any = new Error(
          raw403Code === "DEVICE_REVOKED"
            ? "Dieses Gerät wurde gesperrt oder entfernt. Bitte kopple das Gerät in deinem Konto neu."
            : "Dieser Zugang befindet sich in Quarantäne. Bitte wende dich an den Administrator."
        );
        revokedErr.code = raw403Code;
        revokedErr.httpStatus = 403;
        throw revokedErr;
      }
    }

    // 409 PROTECT_CONTENT_ENABLED & 503 D1_DAILY_WRITE_LIMIT_EXCEEDED: sofort mit klarem deutschen Handlungs-Hinweis abbrechen!
    if (workerKnownCode === "PROTECT_CONTENT_ENABLED" || workerKnownCode === "D1_DAILY_WRITE_LIMIT_EXCEEDED") {
      const typedErr: any = new Error(formatTelePortWorkerErrorMessage(workerResponse, workerResponse?.detail));
      typedErr.code = workerKnownCode;
      typedErr.httpStatus = Number(workerResponse?._httpStatus || (workerKnownCode === "PROTECT_CONTENT_ENABLED" ? 409 : 503));
      throw typedErr;
    }

    // 0-Worker-Direkt-Fallback, falls Worker offline / nicht erreichbar (oder 5xx/404, inkl. BOT_MISSING_CHANNEL_ADMIN) ist und Kanal -100... lesbar ist
    const workerHttpStatus = Number(workerResponse?._httpStatus || 0);
    const shouldTryDirectFallback =
      !workerResponse || workerHttpStatus === 0 || workerHttpStatus >= 500 || workerHttpStatus === 404;
    if (
      shouldTryDirectFallback &&
      (!workerResponse || !workerResponse.ok || !workerResponse.correlation_tag) &&
      sourceChatId.startsWith("-100")
    ) {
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
        lastDirectErr = _directErr;
        // Falls kein direkter Kanal-Lesezugriff besteht, klare deutsche Fehlermeldung weiterreichen
      }
    }

    if (!workerResponse || !workerResponse.ok || !workerResponse.correlation_tag) {
      if (workerKnownCode === "BOT_MISSING_CHANNEL_ADMIN") {
        const adminErr: any = new Error(formatTelePortWorkerErrorMessage("BOT_MISSING_CHANNEL_ADMIN", workerResponse?.detail));
        adminErr.code = "BOT_MISSING_CHANNEL_ADMIN";
        adminErr.httpStatus = Number(workerResponse?._httpStatus || 502);
        throw adminErr;
      }
      if (!workerResponse && lastDirectErr) {
        throw lastDirectErr;
      }
      if (workerResponse && workerResponse.error) {
        const knownFromResp = extractKnownWorkerErrorCode(workerResponse);
        if (knownFromResp) {
          const typedErr: any = new Error(formatTelePortWorkerErrorMessage(workerResponse, workerResponse.detail));
          typedErr.code = knownFromResp;
          throw typedErr;
        }
        const statusPrefix = workerHttpStatus > 0 ? `HTTP ${workerHttpStatus}: ` : "";
        throw new Error(`${statusPrefix}${String(workerResponse.error)}`);
      }
      if (lastDirectErr) {
        throw lastDirectErr;
      }
      throw new Error("POST /api/stream/request-chunk fehlgeschlagen.");
    }

    const resolveDeliveredMessage = async (resp: any): Promise<{
      correlationTag: string;
      botUsername: string;
      botPeer: any;
      ringHit: RingBufferEntry | null;
    }> => {
      const tag = String(resp.correlation_tag).trim();
      const botUsername = String(resp.bot_username || config.active_bot_username || "")
        .replace(/^@/, "")
        .trim();
      if (botUsername) {
        invalidateDeliveryCacheOnBotSwitch(botUsername);
        if (_vaultConfig) {
          _vaultConfig.active_bot_username = botUsername;
        }
      }
      const peer = await resolveAndCacheDeliveryBotPeer(client, botUsername);
      if (botUsername && peer?.id) {
        invalidateDeliveryCacheOnBotSwitch(botUsername, peer.id);
      }

      const expectedBotChatId = peer?.id;
      const scanBotHistoryWithTransportRecovery = async (): Promise<RingBufferEntry | null> => {
        for (let transportAttempt = 0; transportAttempt <= 2; transportAttempt++) {
          const activeClient = _mtClient || client;
          try {
            return await scanLast10BotMessagesForTag(activeClient, peer, tag);
          } catch (scanErr: any) {
            if (scanErr?.name === "AbortError") throw scanErr;
            if (!isLikelyNetworkOrTransportError(scanErr) || transportAttempt >= 2) {
              throw scanErr;
            }
            await waitForBrowserOnlineAndDelay(1000 * (transportAttempt + 1), undefined, 10_000);
            await reconnectMtprotoClientForTransportRecovery().catch(() => false);
            pruneRingBuffer();
            const postReconnectHit = getRingBufferEntryForTag(tag, expectedBotChatId);
            if (ringBufferEntryMatchesExpectedBot(postReconnectHit, expectedBotChatId)) {
              return postReconnectHit;
            }
          }
        }
        return null;
      };

      let hit: RingBufferEntry | null = null;
      if (resp.reused === true) {
        // Bei reused=true kommt kein neues Push-Event -> erst RAM-Ringpuffer (mit Bot-Chat-Prüfung), dann sofort Bot-Chat-Scan (keine 2,2s Wartezeit!)
        pruneRingBuffer();
        const cachedHit = getRingBufferEntryForTag(tag, expectedBotChatId);
        hit = ringBufferEntryMatchesExpectedBot(cachedHit, expectedBotChatId) ? cachedHit : null;
        if (!hit) {
          hit = await scanBotHistoryWithTransportRecovery();
        }
      } else {
        // 1. ZUERST im 60-Sekunden-Ringpuffer nach correlation_tag schauen (mit Absender-Validierung)!
        hit = await waitForCorrelationTagInRingBuffer(tag, 2200, expectedBotChatId);
        // 2. Fallback: letzte 10 Nachrichten im Bot-Chat abrufen (inkl. Transport-Reconnect bei kurzem Netzabbruch)
        if (!hit) {
          hit = await scanBotHistoryWithTransportRecovery();
        }
        // 3. Kurzer DC-Propagation-Backoff-Retry (250ms -> 600ms -> 1200ms, online-aware) direkt nach frischem copyMessage
        if (!hit) {
          for (const delayMs of PROPAGATION_RETRY_DELAYS_MS) {
            await waitForBrowserOnlineAndDelay(delayMs, undefined, 10_000);
            pruneRingBuffer();
            const delayedCached = getRingBufferEntryForTag(tag, expectedBotChatId);
            if (ringBufferEntryMatchesExpectedBot(delayedCached, expectedBotChatId)) {
              hit = delayedCached;
              break;
            }
            hit = await scanBotHistoryWithTransportRecovery();
            if (hit) break;
          }
        }
      }
      return { correlationTag: tag, botUsername, botPeer: peer, ringHit: hit };
    };

    let { correlationTag, botUsername, botPeer, ringHit } = await resolveDeliveredMessage(workerResponse);

    // Selbstheilung: Falls Worker reused=true lieferte, die Bot-Nachricht aber lokal/manuell gelöscht wurde -> 1x force_redeliver!
    if ((!ringHit || !(ringHit.localMsgId > 0)) && workerResponse.reused === true && !opts?.forceRedeliver) {
      const redelivered = await requestWorkerChunkDeliveryWithRetry({
        ...baseBodyPayload,
        force_redeliver: true
      });
      const redeliverKnownCode = extractKnownWorkerErrorCode(redelivered);
      if (redeliverKnownCode === "BOT_CHAT_NOT_STARTED") {
        const botUser = String(redelivered.bot_username || config.active_bot_username || "")
          .replace(/^@/, "")
          .trim();
        if (botUser) {
          invalidateDeliveryCacheOnBotSwitch(botUser);
          if (_vaultConfig) {
            _vaultConfig.active_bot_username = botUser;
          }
        }
        const safeStartUrl = sanitizeTelegramBotStartUrl(redelivered.bot_start_url, botUser);
        if (!opts?.isPreload && !opts?.suppressBotNotStartedDialog) {
          showBotChatNotStartedDialog(safeStartUrl, botUser);
        }
        const botStartErr: any = new Error(
          formatTelePortWorkerErrorMessage("BOT_CHAT_NOT_STARTED", redelivered?.detail, { botUsername: botUser })
        );
        botStartErr.code = "BOT_CHAT_NOT_STARTED";
        botStartErr.bot_start_url = safeStartUrl;
        botStartErr.bot_username = botUser;
        throw botStartErr;
      }
      if (
        redeliverKnownCode === "D1_DAILY_WRITE_LIMIT_EXCEEDED" ||
        redeliverKnownCode === "PROTECT_CONTENT_ENABLED" ||
        redeliverKnownCode === "BOT_MISSING_CHANNEL_ADMIN"
      ) {
        const typedErr: any = new Error(formatTelePortWorkerErrorMessage(redelivered, redelivered?.detail));
        typedErr.code = redeliverKnownCode;
        throw typedErr;
      }
      if (redelivered && redelivered.ok && redelivered.correlation_tag) {
        workerResponse = redelivered;
        const retryRes = await resolveDeliveredMessage(redelivered);
        correlationTag = retryRes.correlationTag;
        botUsername = retryRes.botUsername;
        botPeer = retryRes.botPeer;
        ringHit = retryRes.ringHit;
      }
    }

    if (!ringHit || !(ringHit.localMsgId > 0)) {
      throw new Error(`MESSAGE_NOT_FOUND: Bot-Bridge Nachricht mit Tag ${correlationTag} nicht im Bot-Chat gefunden.`);
    }

    // Falls fileLocation noch nicht in der Ringpuffer-Nachricht extrahiert war, frisch über eigene localMsgId laden
    let location = ringHit.fileLocation;
    if (!location) {
      const reloaded = await reloadMessageByLocalMsgId(
        _mtClient || client,
        "bot_bridge",
        botPeer.id || botPeer.username,
        ringHit.localMsgId,
        { propagationRetry: workerResponse.reused !== true }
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
      botUsername: normalizeBotUsernameKey(botUsername || botPeer?.username || config.active_bot_username),
      botUserId: String(botPeer?.id || ""),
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

type InFlightBlockSignalState = {
  hasUnconstrainedCaller: boolean;
  signals: Set<AbortSignal>;
  abortCtrl: AbortController;
  cleanupListeners: Array<() => void>;
};

const _inFlightBlockSignalStates = new Map<string, InFlightBlockSignalState>();

function areAllInFlightSignalsAborted(state: InFlightBlockSignalState): boolean {
  if (state.hasUnconstrainedCaller) {
    return false;
  }
  if (state.signals.size === 0) {
    return false;
  }
  for (const s of state.signals) {
    if (!s.aborted) {
      return false;
    }
  }
  return true;
}

function cleanupInFlightSignalState(state: InFlightBlockSignalState): void {
  const listeners = state.cleanupListeners.splice(0, state.cleanupListeners.length);
  for (const remove of listeners) {
    try {
      remove();
    } catch (_e) {}
  }
}

function attachCallerSignalToInFlightState(
  state: InFlightBlockSignalState,
  callerSignal?: AbortSignal
): void {
  if (!callerSignal) {
    state.hasUnconstrainedCaller = true;
    return;
  }
  if (state.signals.has(callerSignal)) {
    return;
  }
  state.signals.add(callerSignal);
  const onAbort = (): void => {
    if (areAllInFlightSignalsAborted(state) && !state.abortCtrl.signal.aborted) {
      try {
        state.abortCtrl.abort();
      } catch (_e) {}
    }
  };
  if (callerSignal.aborted) {
    onAbort();
    return;
  }
  callerSignal.addEventListener("abort", onAbort, { once: true });
  state.cleanupListeners.push(() => {
    callerSignal.removeEventListener("abort", onAbort);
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

  // In-Flight-Deduplizierung: Parallele Range-Requests & 80%-Preload teilen denselben 512-KB-RPC.
  // Ein bereits abgebrochener In-Flight-Download darf nicht mehr geteilt werden.
  const existingInFlight = _inFlightBlockDownloads.get(blockCacheKey);
  const existingSignalState = _inFlightBlockSignalStates.get(blockCacheKey);
  if (existingInFlight && existingSignalState && !existingSignalState.abortCtrl.signal.aborted) {
    attachCallerSignalToInFlightState(existingSignalState, signal);
    return awaitWithAbortSignal(existingInFlight, signal);
  }

  const signalState: InFlightBlockSignalState = {
    hasUnconstrainedCaller: false,
    signals: new Set<AbortSignal>(),
    abortCtrl: new AbortController(),
    cleanupListeners: []
  };
  attachCallerSignalToInFlightState(signalState, signal);
  _inFlightBlockSignalStates.set(blockCacheKey, signalState);

  const areAllRequestingSignalsAborted = (): boolean =>
    signalState.abortCtrl.signal.aborted || areAllInFlightSignalsAborted(signalState);

  const downloadPromise = (async (): Promise<Uint8Array> => {
    let { client } = await awaitWithAbortSignal(
      ensureMtprotoClientConnectedAndAuthorized(),
      signalState.abortCtrl.signal
    );

    const MAX_ATTEMPTS = 6;
    let botRedeliverAttempted = false;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (!_activeStreamSources.has(handle.sourceId) || areAllRequestingSignalsAborted()) {
        throw new DOMException("Aborted", "AbortError");
      }

      const targetDcId = handle.location.dcId || 2;
      const usedFileRef = handle.location.fileReference;
      const usedLocalMsgId = handle.localMsgId;
      let releaseDcSlot: (() => void) | null = null;
      try {
        const inputLocation = {
          _: "inputDocumentFileLocation",
          id: BigInt(handle.location.id),
          access_hash: BigInt(handle.location.accessHash),
          file_reference: usedFileRef,
          thumb_size: ""
        };

        // Pro-DC Concurrency-Limit (max. 3 parallele Fetches je DC) + DC-Routing:
        // Aggregiertes Signal verwenden, damit der Abort eines einzelnen Callers keinen geteilten Download killt.
        releaseDcSlot = await acquireDcDownloadSlot(targetDcId, signalState.abortCtrl.signal);
        const invokeOpts = {
          dc: resolveMtkrutoDc(targetDcId),
          type: "download" as const
        };
        // Harter RPC-Timeout + Abort-Kopplung: verhindert dauerhafte DC-Slot-Leaks bei Half-Open-WebSockets!
        const res = await withTimeoutAndAbort(
          Promise.resolve(
            client.invoke(
              {
                _: "upload.getFile",
                location: inputLocation,
                offset: BigInt(alignedOffset),
                limit: Number(limit),
                precise: true,
                cdn_supported: false
              },
              invokeOpts
            )
          ),
          MTPROTO_RPC_TIMEOUT_MS,
          signalState.abortCtrl.signal,
          "MTProto upload.getFile Timeout"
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
        if (releaseDcSlot) {
          releaseDcSlot();
          releaseDcSlot = null;
        }
        if (
          !_activeStreamSources.has(handle.sourceId) ||
          areAllRequestingSignalsAborted()
        ) {
          throw err?.name === "AbortError" ? err : new DOMException("Aborted", "AbortError");
        }

        const errMsg = String(err?.errorMessage || err?.error_message || err?.message || err || "");

        // Widerrufene Telegram-Session sofort zurücksetzen, damit nächster Start sauber neu einloggt
        if (/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|USER_DEACTIVATED/i.test(errMsg)) {
          _myMtprotoUserId = "";
          _dcAuthCache.clear();
          if (typeof client?.disconnect === "function") {
            void Promise.resolve(client.disconnect()).catch(() => {});
          }
          throw err;
        }

        // Automatische Heilung #1: FILE_REFERENCE_EXPIRED / MESSAGE_ID_INVALID -> frische file_reference
        // über messages.getMessages nachladen; bei MESSAGE_ID_INVALID einmalig neu beim Bot anfordern!
        const isFileRefExpired = /FILE_REFERENCE_(?:EXPIRED|INVALID|EMPTY)/i.test(errMsg);
        const isMessageIdInvalid = /MESSAGE_ID_INVALID|MSG_ID_INVALID/i.test(errMsg);
        if (isFileRefExpired || (isMessageIdInvalid && handle.mode === "bot_bridge" && !botRedeliverAttempted)) {
          // Falls ein paralleler 512-KB-Block den Handle bereits aktualisiert hat, während dieser RPC lief,
          // sofort mit dem neuen Handle wiederholen (kein redundanter getMessages/force_redeliver).
          if (
            handle.location.fileReference !== usedFileRef ||
            (handle.localMsgId > 0 && handle.localMsgId !== usedLocalMsgId)
          ) {
            continue;
          }

          const refreshKey = `${handle.sourceId}::${handle.chunkIndex}`;
          const prevLocalMsgId = handle.localMsgId;
          let refreshEntry = _chunkRefreshInFlight.get(refreshKey);
          if (!refreshEntry) {
            const newEntry: {
              promise: Promise<ResolvedChunkHandle>;
              triggeredBotRedeliver: boolean;
            } = {
              promise: Promise.resolve(handle),
              triggeredBotRedeliver: false
            };
            newEntry.promise = (async (): Promise<ResolvedChunkHandle> => {
              if (!isMessageIdInvalid) {
                try {
                  const refreshed = await reloadMessageByLocalMsgId(
                    client,
                    handle.mode,
                    handle.peerChatId,
                    handle.localMsgId,
                    { propagationRetry: false }
                  );
                  handle.location = refreshed.location;
                  return handle;
                } catch (reloadErr: any) {
                  if (handle.mode !== "bot_bridge" || botRedeliverAttempted) {
                    throw reloadErr;
                  }
                }
              }
              // Einmaliger Bot-Redeliver (z. B. nach MESSAGE_ID_INVALID oder gelöschter Bot-Nachricht)
              newEntry.triggeredBotRedeliver = true;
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
            })();
            refreshEntry = newEntry;
            _chunkRefreshInFlight.set(refreshKey, newEntry);
            void newEntry.promise
              .finally(() => {
                if (_chunkRefreshInFlight.get(refreshKey) === newEntry) {
                  _chunkRefreshInFlight.delete(refreshKey);
                }
              })
              .catch(() => {});
          }
          try {
            const healed = await awaitWithAbortSignal(refreshEntry.promise, signalState.abortCtrl.signal);
            if (
              refreshEntry.triggeredBotRedeliver ||
              (healed.localMsgId > 0 && healed.localMsgId !== prevLocalMsgId)
            ) {
              botRedeliverAttempted = true;
            }
            handle.localMsgId = healed.localMsgId;
            handle.peerChatId = healed.peerChatId;
            handle.correlationTag = healed.correlationTag;
            handle.location = healed.location;
            continue;
          } catch (refreshErr: any) {
            if (
              !_activeStreamSources.has(handle.sourceId) ||
              areAllRequestingSignalsAborted() ||
              refreshErr?.name === "AbortError"
            ) {
              throw refreshErr?.name === "AbortError"
                ? refreshErr
                : new DOMException("Aborted", "AbortError");
            }
            if (
              refreshErr?.code === "BOT_CHAT_NOT_STARTED" ||
              refreshErr?.code === "CHANNEL_PRIVATE" ||
              attempt === MAX_ATTEMPTS - 1
            ) {
              throw refreshErr;
            }
            await new Promise<void>((resolve) => setTimeout(resolve, 250));
            continue;
          }
        }

        // Automatische Heilung #2: DC-Wechsel (FILE_MIGRATE_X) via auth.exportAuthorization / auth.importAuthorization + DC-Cache
        const migrateDcFromProp =
          typeof err?.dc === "number" && err.dc > 0 && /MIGRATE/i.test(errMsg) ? err.dc : 0;
        const migrateMatch = errMsg.match(/FILE_MIGRATE_(\d+)/i);
        const newDcId = migrateDcFromProp || (migrateMatch && migrateMatch[1] ? parseInt(migrateMatch[1], 10) : 0);
        if (newDcId > 0) {
          handle.location.dcId = newDcId;
          await ensureDcAuthorizedAndCached(client, newDcId);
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
            if (!_activeStreamSources.has(handle.sourceId) || areAllRequestingSignalsAborted()) {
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

        // Transport-/Netzwerk-/Timeout-Fehler: Backoff + ggf. Online-Wait & serialisierter MTProto-Reconnect
        const backoffMs = Math.min(4_000, 350 * Math.pow(2, attempt));
        await waitForBrowserOnlineAndDelay(backoffMs, signalState.abortCtrl.signal, 12_000);
        if (!_activeStreamSources.has(handle.sourceId) || areAllRequestingSignalsAborted()) {
          throw new DOMException("Aborted", "AbortError");
        }
        if (isLikelyNetworkOrTransportError(err) || !client?.isConnected || client?.isDisconnected) {
          try {
            await reconnectMtprotoClientForTransportRecovery(signalState.abortCtrl.signal);
            if (_mtClient) {
              client = _mtClient;
            }
          } catch (_reconnectErr: any) {
            if (_reconnectErr?.name === "AbortError") throw _reconnectErr;
          }
        }
      } finally {
        if (releaseDcSlot) {
          releaseDcSlot();
          releaseDcSlot = null;
        }
      }
    }

    throw new Error(`upload.getFile nach ${MAX_ATTEMPTS} Versuchen fehlgeschlagen.`);
  })();

  _inFlightBlockDownloads.set(blockCacheKey, downloadPromise);
  void downloadPromise
    .finally(() => {
      cleanupInFlightSignalState(signalState);
      if (_inFlightBlockDownloads.get(blockCacheKey) === downloadPromise) {
        _inFlightBlockDownloads.delete(blockCacheKey);
      }
      if (_inFlightBlockSignalStates.get(blockCacheKey) === signalState) {
        _inFlightBlockSignalStates.delete(blockCacheKey);
      }
    })
    .catch(() => {});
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
  if (progressRatio < 0.7) return; // Ab >= 70 % von Chunk k nächsten Chunk k+1 vorwärmen

  const currentKey = `${sourceId}::${chunkIndex}`;
  const currentHandle = _resolvedChunksSync.get(currentKey);
  if (currentHandle && currentHandle.preloadingNextTriggered) return;

  const streamMeta = _activeStreamSources.get(sourceId);
  if (!streamMeta || !Array.isArray(streamMeta.chunks)) return;

  const nextChunkIndex = chunkIndex + 1;
  const nextChunk = streamMeta.chunks[nextChunkIndex];
  if (!nextChunk || !nextChunk.uri) return;

  if (currentHandle) currentHandle.preloadingNextTriggered = true;

  // Hintergrund-Preload von Chunk k+1 (Nachricht auflösen + ersten aligned Block vorwärmen, abbrechbar beim Player-Schließen)
  const preloadReqId = `preload_${sourceId}_${nextChunkIndex}_${Date.now()}`;
  const preloadAbortCtrl = new AbortController();
  _activeRangeAbortControllers.set(preloadReqId, {
    ctrl: preloadAbortCtrl,
    sourceId,
    isPreload: true,
    preloadChunkIndex: nextChunkIndex
  });

  ensureChunkMessageResolved(sourceId, nextChunkIndex, nextChunk.uri, { isPreload: true })
    .then((nextHandle) => {
      if (preloadAbortCtrl.signal.aborted || !_activeStreamSources.has(sourceId)) return;
      const chunkBytes = Number(nextChunk.size);
      const preloadLen =
        Number.isFinite(chunkBytes) && chunkBytes > 0
          ? Math.min(DEFAULT_SLICE_LIMIT, chunkBytes)
          : DEFAULT_SLICE_LIMIT;
      const plans = plan1MbAlignedGetFileCalls(0, preloadLen);
      if (plans.length > 0) {
        return executeSingleAlignedUploadGetFile(
          nextHandle,
          plans[0].alignedOffset,
          plans[0].limit,
          preloadAbortCtrl.signal
        ).catch(() => {});
      }
    })
    .catch(() => {
      // Bei transientem Fehler (z. B. 429/Netzwerk) Flag zurücksetzen, damit späterer Read erneut vorwärmen kann
      if (!preloadAbortCtrl.signal.aborted && _activeStreamSources.has(sourceId) && currentHandle) {
        currentHandle.preloadingNextTriggered = false;
      }
    })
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

  for (const [reqId, activeEntry] of _activeRangeAbortControllers.entries()) {
    if (
      activeEntry.sourceId === sourceId &&
      activeEntry.isPreload &&
      typeof activeEntry.preloadChunkIndex === "number" &&
      (activeEntry.preloadChunkIndex < chunkIndex - 1 || activeEntry.preloadChunkIndex > chunkIndex + 2)
    ) {
      try {
        activeEntry.ctrl.abort();
      } catch (_e) {}
      _activeRangeAbortControllers.delete(reqId);
      const prevHandle = _resolvedChunksSync.get(`${sourceId}::${activeEntry.preloadChunkIndex - 1}`);
      if (prevHandle) prevHandle.preloadingNextTriggered = false;
    }
  }

  const abortCtrl = new AbortController();
  _activeRangeAbortControllers.set(requestId, { ctrl: abortCtrl, sourceId });

  try {
    const handle = await awaitWithAbortSignal(
      ensureChunkMessageResolved(sourceId, chunkIndex, uri),
      abortCtrl.signal
    );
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
  if (typeof window !== "undefined" && Boolean((window as any).TelePortNative)) {
    // In Android-WebView niemals Service Worker binden/registrieren (TeleportOfflineShellManager.kt ist autoritativ)
    if (typeof navigator !== "undefined" && navigator.serviceWorker && typeof navigator.serviceWorker.getRegistrations === "function") {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        for (const r of regs) r.unregister().catch(() => {});
      }).catch(() => {});
    }
    return;
  }
  if (_swBridgeBound || typeof navigator === "undefined" || !navigator.serviceWorker) return;
  _swBridgeBound = true;

  navigator.serviceWorker.addEventListener("message", async (event: MessageEvent) => {
    const data = event?.data;
    if (!data || typeof data !== "object") return;
    const replyPort = event.ports && event.ports[0];
    const winAny = (typeof window !== "undefined" ? (window as any) : null);
    const claimedSet: WeakSet<MessageEvent> | null = winAny
      ? (winAny.__tpSwMessageClaimed || (winAny.__tpSwMessageClaimed = new WeakSet<MessageEvent>()))
      : null;

    // 1. Stateless Rehydration-Handshake nach >30s SW-Idle-Kill (Safari / Chrome / PWA)
    if (data.type === "TP_REHYDRATE_STREAM" || data.type === "TP_GET_STREAM_META") {
      if (claimedSet?.has(event)) return;
      const streamId = String(data.streamId || "").trim();
      const bridgeSource =
        winAny?.TelePortStreamBridge && typeof winAny.TelePortStreamBridge.getStreamMeta === "function"
          ? winAny.TelePortStreamBridge.getStreamMeta(streamId)
          : null;
      const source = _activeStreamSources.get(streamId) || bridgeSource || null;
      claimedSet?.add(event);
      const responsePayload = source
        ? {
            ok: true,
            type: "TP_REHYDRATE_STREAM_RESPONSE",
            streamId,
            source,
            stream_enc: source.stream_enc,
            stream_key: source.stream_key,
            stream_iv: source.stream_iv,
            orig_mime_type: source.orig_mime_type,
            total_size: source.total_size,
            chunks: source.chunks
          }
        : { ok: false, error: "Stream meta not found" };

      if (replyPort) {
        try {
          replyPort.postMessage(responsePayload);
        } finally {
          try {
            replyPort.close();
          } catch (_e) {}
        }
      } else if (source) {
        try {
          const targetSw = (event.source as any) || navigator.serviceWorker.controller;
          targetSw?.postMessage({
            type: "TP_REGISTER_STREAM",
            streamId,
            source
          });
        } catch (_e) {}
      }
      return;
    }

    // 2. Abbruch eines laufenden Chunk-Range-Downloads (idempotent in beiden Listenern)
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
      if (claimedSet?.has(event)) return;
      if (!replyPort) return;
      claimedSet?.add(event);
      const requestId = String(data.requestId || "req_" + Date.now());
      const reqByteOffset = Number(data.byteOffset);
      const reqByteLength = Number(data.byteLength);
      const reqChunkIndex = Number(data.chunkIndex || 0);
      const reqChunkSize = Number(data.chunkSize || 209_715_200);
      if (
        !Number.isSafeInteger(reqByteOffset) ||
        reqByteOffset < 0 ||
        !Number.isSafeInteger(reqByteLength) ||
        reqByteLength <= 0 ||
        reqByteLength > 4 * 1024 * 1024 ||
        !Number.isSafeInteger(reqChunkIndex) ||
        reqChunkIndex < 0 ||
        !Number.isSafeInteger(reqChunkSize) ||
        reqChunkSize <= 0
      ) {
        try {
          replyPort.postMessage({ ok: false, error: "Ungültiger Chunk-Range-Parameter" });
        } catch (_postErr) {}
        try {
          replyPort.close();
        } catch (_e) {}
        return;
      }
      try {
        const slice = await downloadChunkByteRange({
          requestId,
          sourceId: String(data.sourceId || data.streamId || ""),
          chunkIndex: reqChunkIndex,
          uri: String(data.uri || ""),
          chunkSize: reqChunkSize,
          byteOffset: reqByteOffset,
          byteLength: reqByteLength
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

function showOpenInBrowserRequiredDialog(): void {
  const win = typeof window !== "undefined" ? (window as any) : null;
  if (win && typeof win.showTelePortBrowserStreamRequiredDialogClient === "function") {
    try {
      win.showTelePortBrowserStreamRequiredDialogClient();
      return;
    } catch (_e) {}
  }
  const msg =
    "Verschlüsseltes Web-Streaming benötigt einen aktiven Service Worker, der in dieser eingeschränkten In-App-Ansicht (z. B. iOS Telegram Mini App) nicht verfügbar ist. Bitte öffne TelePort direkt im Browser.";
  showTelePortBanner(msg, "warn");
  if (typeof document === "undefined") return;
  try {
    const existing = document.getElementById("tpVaultOpenBrowserModal");
    if (existing) existing.remove();
    const overlay = document.createElement("div");
    overlay.id = "tpVaultOpenBrowserModal";
    overlay.className = "tp-overlay-backdrop";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    const card = document.createElement("div");
    card.className = "tp-overlay-card";
    const header = document.createElement("div");
    header.className = "tp-overlay-header";
    const title = document.createElement("div");
    title.className = "tp-overlay-title";
    title.textContent = "Browser-Streaming nicht verfügbar";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn close-slate tp-close-btn";
    closeBtn.title = "Schließen (Esc)";
    closeBtn.setAttribute("aria-label", "Schließen");
    closeBtn.appendChild(createCloseIconSvg());
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeModal();
      }
    };
    const closeModal = () => {
      window.removeEventListener("keydown", onEsc);
      overlay.remove();
    };
    closeBtn.addEventListener("click", closeModal);
    window.addEventListener("keydown", onEsc);
    header.appendChild(title);
    header.appendChild(closeBtn);

    const body = document.createElement("p");
    body.className = "tp-overlay-desc";
    body.textContent = msg;
    const actions = document.createElement("div");
    actions.className = "tp-overlay-actions";
    const href = String(window?.location?.href || "/");
    const safeHref = /^https?:\/\//i.test(href) ? href : "/";
    const openLink = document.createElement("a");
    openLink.href = safeHref;
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.className = "btn blue";
    openLink.style.textDecoration = "none";
    openLink.textContent = "Im Browser öffnen";
    openLink.addEventListener("click", (ev) => {
      const tgApp = win?.Telegram?.WebApp;
      if (tgApp && typeof tgApp.openLink === "function" && /^https?:\/\//i.test(safeHref)) {
        ev.preventDefault();
        try {
          tgApp.openLink(safeHref);
        } catch (_e) {}
      }
      closeModal();
    });
    actions.appendChild(openLink);
    card.appendChild(header);
    card.appendChild(body);
    card.appendChild(actions);
    overlay.appendChild(card);
    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) closeModal();
    });
    document.body.appendChild(overlay);
    setTimeout(() => {
      try { openLink.focus({ preventScroll: true }); } catch (_e) {}
    }, 30);
  } catch (_e) {}
}

async function waitForServiceWorkerControllerReady(timeoutMs = 4000): Promise<ServiceWorker | null> {
  if (typeof window !== "undefined" && Boolean((window as any).TelePortNative)) {
    if (typeof navigator !== "undefined" && navigator.serviceWorker && typeof navigator.serviceWorker.getRegistrations === "function") {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        for (const r of regs) r.unregister().catch(() => {});
      }).catch(() => {});
    }
    return null;
  }
  if (
    typeof window === "undefined" ||
    !window.isSecureContext ||
    typeof navigator === "undefined" ||
    !navigator.serviceWorker
  ) {
    return null;
  }
  const swContainer = navigator.serviceWorker;
  if (swContainer.controller) {
    return swContainer.controller;
  }
  try {
    const existingReg =
      (await swContainer.getRegistration("/").catch(() => undefined)) ||
      (await swContainer.getRegistration().catch(() => undefined));
    if (!existingReg) {
      await swContainer.register("/sw.js", { scope: "/" }).catch(() => null);
    } else if (existingReg.waiting && !existingReg.active) {
      try {
        existingReg.waiting.postMessage({ type: "TP_SKIP_WAITING" });
      } catch (_e) {}
    } else if (existingReg.active && !swContainer.controller) {
      try {
        existingReg.active.postMessage({ type: "TP_CLAIM_CLIENTS" });
      } catch (_e) {}
    }
  } catch (_e) {}

  if (swContainer.controller) {
    return swContainer.controller;
  }

  const budgetMs = Math.max(500, Number(timeoutMs) || 4000);
  return await new Promise<ServiceWorker | null>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;

    const finish = (ctrl: ServiceWorker | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (poll) clearInterval(poll);
      try {
        swContainer.removeEventListener("controllerchange", onControllerChange);
      } catch (_e) {}
      resolve(ctrl);
    };

    const onControllerChange = () => {
      if (swContainer.controller) {
        finish(swContainer.controller);
      }
    };

    try {
      swContainer.addEventListener("controllerchange", onControllerChange);
    } catch (_e) {}

    timer = setTimeout(() => {
      finish(swContainer.controller || null);
    }, budgetMs);

    poll = setInterval(() => {
      if (swContainer.controller) {
        finish(swContainer.controller);
      }
    }, 120);

    Promise.resolve(swContainer.ready)
      .then((reg) => {
        if (swContainer.controller) {
          finish(swContainer.controller);
          return;
        }
        if (reg && reg.waiting && !reg.active) {
          try {
            reg.waiting.postMessage({ type: "TP_SKIP_WAITING" });
          } catch (_e) {}
        } else if (reg && reg.active && !swContainer.controller) {
          try {
            reg.active.postMessage({ type: "TP_CLAIM_CLIENTS" });
          } catch (_e) {}
        }
      })
      .catch(() => {});
  });
}

async function registerStreamWithServiceWorker(source: TelePortStreamSource): Promise<ServiceWorker> {
  _activeStreamSources.set(source.source_id, source);
  bindServiceWorkerStreamBridge();

  const activeSw = await waitForServiceWorkerControllerReady(4000);
  if (!activeSw || !navigator.serviceWorker?.controller) {
    showOpenInBrowserRequiredDialog();
    throw new Error(
      "Aktiver Service Worker fehlt (z. B. eingeschränkte Telegram Mini App) – bitte TelePort im Browser öffnen."
    );
  }

  // Nach controllerchange stets den aktuell kontrollierenden Service Worker ansprechen
  const controllerSw = navigator.serviceWorker.controller;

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
      controllerSw.postMessage(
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

  return controllerSw;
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
  for (const [key, state] of _inFlightBlockSignalStates.entries()) {
    if (key.startsWith(blockPrefix)) {
      _inFlightBlockSignalStates.delete(key);
      cleanupInFlightSignalState(state);
      try {
        state.abortCtrl.abort();
      } catch (_e) {}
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
    const syncController = typeof navigator !== "undefined" ? navigator.serviceWorker?.controller : null;
    if (syncController) {
      syncController.postMessage({ type: "TP_UNREGISTER_STREAM", streamId: sourceId });
    } else if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
      // Nach await erneut prüfen: Falls derselbe sourceId inzwischen neu registriert wurde, nicht im SW löschen!
      if (!_activeStreamSources.has(sourceId)) {
        const sw = navigator.serviceWorker?.controller || reg?.active;
        if (sw) {
          sw.postMessage({ type: "TP_UNREGISTER_STREAM", streamId: sourceId });
        }
      }
    }
  } catch (_e) {}
}

// ============================================================================
// 11. UI: BANNER, SCHLANKER MTPROTO-LOGIN-DIALOG & WEB-VIDEO-PLAYER
// ============================================================================
export function escapeHtml(str: unknown): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function createCloseIconSvg(): SVGSVGElement {
  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("class", "ui-ico tp-close-ico");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", "M18 6 6 18M6 6l12 12");
  svg.appendChild(path);
  return svg;
}

function clearElementChildren(el: Element): void {
  const win = typeof window !== "undefined" ? (window as any) : null;
  if (typeof win?.tpClearElClient === "function") {
    win.tpClearElClient(el);
    return;
  }
  if (typeof el.replaceChildren === "function") {
    el.replaceChildren();
  } else {
    while (el.firstChild) el.removeChild(el.firstChild);
  }
}

function createVaultDomEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | null | undefined>,
  children?: Array<Node | string | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "className" || k === "class") {
        el.className = String(v);
      } else if (k === "style") {
        el.style.cssText = String(v);
      } else if (k === "text") {
        el.textContent = String(v);
      } else if (v === true) {
        el.setAttribute(k, "");
      } else {
        el.setAttribute(k, String(v));
      }
    }
  }
  if (children) {
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      if (typeof child === "string") {
        el.appendChild(document.createTextNode(child));
      } else {
        el.appendChild(child);
      }
    }
  }
  return el;
}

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
    banner.className = "tp-vault-banner";
    banner.setAttribute("role", "status");
    banner.style.borderColor = borderColor;
    document.body.appendChild(banner);
  } else {
    banner.style.borderColor = borderColor;
  }
  clearElementChildren(banner);
  const msgSpan = createVaultDomEl("span", {
    style: "min-width:0;line-height:1.4",
    text: `${icon} ${message}`,
  });
  const dismissBtn = createVaultDomEl(
    "button",
    {
      type: "button",
      id: "tpVaultBannerDismissBtn",
      className: "btn close-slate tp-close-btn is-compact",
      title: "Hinweis schließen",
      "aria-label": "Hinweis schließen",
    },
    [createCloseIconSvg()]
  );
  dismissBtn.addEventListener("click", () => {
    banner?.remove();
  });
  banner.append(msgSpan, dismissBtn);
}

function setWebStreamLoadingStatus(message: string | null): void {
  if (typeof window === "undefined") return;
  const win = window as any;
  if (typeof win.setBusyState !== "function") return;
  try {
    if (message) {
      win.setBusyState(true, message);
    } else {
      win.setBusyState(false);
    }
  } catch (_e) {}
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function promptCustomTgApiCredentialsModal(opts?: {
  botUsernameHint?: string;
  workerReachable?: boolean;
}): Promise<TelePortVaultConfig | null> {
  if (typeof document === "undefined") return null;
  setWebStreamLoadingStatus(null);
  if (_activeEmergencyCfgCleanup) {
    try { _activeEmergencyCfgCleanup(); } catch (_e) {}
  }
  document.getElementById("tpEmergencyVaultConfigOverlay")?.remove();
  const existingCustom = await getCustomTgApiCredentials();
  return new Promise((resolve) => {
    const w = window as any;
    let activeStep = existingCustom ? 3 : 1;
    const overlay = document.createElement("div");
    overlay.id = "tpEmergencyVaultConfigOverlay";
    overlay.className = "tp-overlay-backdrop";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Wiedergabe einmalig einrichten (3-Schritt-Assistent)");

    const introText = opts?.workerReachable === false
      ? "Der Server ist aktuell nicht erreichbar. Richte in 3 kurzen Schritten deinen eigenen kostenlosen Telegram-Zugang ein, um den Stream direkt zu starten."
      : "Für den direkten Telegram-Stream benötigt dieser Server einmalig deine kostenlosen Telegram Client-Zugangsdaten.";
    const savedHashMasked = existingCustom?.custom_tg_api_hash
      ? `${existingCustom.custom_tg_api_hash.slice(0, 4)}…${existingCustom.custom_tg_api_hash.slice(-4)}`
      : "";

    const emergApiIdInp = createVaultDomEl("input", {
      id: "tpEmergApiIdInp",
      className: "tma-input",
      type: "text",
      inputmode: "numeric",
      autocomplete: "off",
      placeholder: "z. B. 12345678",
      style: "width:100%;box-sizing:border-box;padding:9px 11px;font-size:13.5px",
    });
    emergApiIdInp.value = existingCustom ? String(existingCustom.custom_tg_api_id) : "";

    const emergApiHashInp = createVaultDomEl("input", {
      id: "tpEmergApiHashInp",
      className: "tma-input",
      type: "password",
      autocomplete: "off",
      placeholder: savedHashMasked
        ? `Gespeichert: ${savedHashMasked} (leer lassen oder neu eingeben)`
        : "32-stelliger Hex-Hash (a–f, 0–9)",
      style: "flex:1;padding:9px 11px;font-size:13.5px;font-family:monospace",
    });
    emergApiHashInp.value = "";

    const stepLabels = ["1. Portal öffnen", "2. App anlegen", "3. Lokal speichern"];
    const stepBtns = stepLabels.map((lbl, idx) =>
      createVaultDomEl("button", {
        type: "button",
        className: "btn",
        "data-wizard-step": String(idx + 1),
        style: "padding:5px 9px;font-size:11.5px;flex:1 1 auto",
        text: lbl,
      })
    );
    const stepTabsBar = createVaultDomEl(
      "div",
      { style: "display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px" },
      stepBtns
    );

    const step1Panel = createVaultDomEl("div", { className: "tp-overlay-guide" }, [
      createVaultDomEl("div", {
        style: "font-weight:700;color:var(--text);margin-bottom:6px",
        text: "Schritt 1 von 3 · Bei my.telegram.org anmelden",
      }),
      createVaultDomEl("p", {
        style: "margin:0 0 8px;font-size:12px;color:var(--muted);line-height:1.5",
        text: "Öffne das offizielle Telegram-Entwicklerportal in einem neuen Tab und melde dich mit deiner Telefonnummer und dem Telegram-Code an.",
      }),
      createVaultDomEl("a", {
        href: "https://my.telegram.org",
        target: "_blank",
        rel: "noopener noreferrer",
        className: "btn blue",
        style: "display:inline-flex;align-items:center;gap:6px;text-decoration:none;font-size:12px;padding:7px 12px",
        text: "my.telegram.org öffnen ↗",
      }),
    ]);

    const step2Panel = createVaultDomEl("div", { className: "tp-overlay-guide" }, [
      createVaultDomEl("div", {
        style: "font-weight:700;color:var(--text);margin-bottom:6px",
        text: "Schritt 2 von 3 · Kostenlosen Schlüssel erstellen",
      }),
      createVaultDomEl("div", { style: "font-size:12px;color:var(--muted);line-height:1.55" }, [
        createVaultDomEl("div", undefined, [
          "1. Tippe im Portal auf ",
          createVaultDomEl("b", { text: "API development tools" }),
          ".",
        ]),
        createVaultDomEl("div", undefined, [
          "2. Vergib einen beliebigen Namen (z. B. ",
          createVaultDomEl("b", { text: "Mein Player" }),
          ") und tippe auf ",
          createVaultDomEl("b", { text: "Create application" }),
          ".",
        ]),
        createVaultDomEl("div", undefined, [
          "3. Halte ",
          createVaultDomEl("b", { text: "App api_id" }),
          " (nur Ziffern) und ",
          createVaultDomEl("b", { text: "App api_hash" }),
          " (32 Zeichen) für Schritt 3 bereit.",
        ]),
      ]),
    ]);

    const fieldsChildren: Array<Node | null> = [
      createVaultDomEl("label", {
        className: "tp-overlay-label",
        for: "tpEmergApiIdInp",
        text: "App api_id (4–12 Ziffern):",
      }),
      emergApiIdInp,
      createVaultDomEl("label", {
        className: "tp-overlay-label",
        for: "tpEmergApiHashInp",
        text: "App api_hash (32 Hex-Zeichen):",
      }),
      createVaultDomEl("div", { style: "display:flex;gap:6px;align-items:center" }, [
        emergApiHashInp,
        createVaultDomEl("button", {
          type: "button",
          id: "tpEmergHashToggleBtn",
          className: "btn",
          "aria-pressed": "false",
          "aria-label": "API-Hash ein- oder ausblenden",
          style: "padding:8px 10px;font-size:12px",
          title: "API-Hash ein-/ausblenden",
          text: "👁️",
        }),
      ]),
    ];
    if (opts?.workerReachable === false) {
      const botUserInp = createVaultDomEl("input", {
        id: "tpEmergBotUserInp",
        className: "tma-input",
        type: "text",
        placeholder: "Delivery-Bot @username (optional)",
        style: "width:100%;box-sizing:border-box;padding:8px 10px;font-size:12.5px",
      });
      botUserInp.value = opts?.botUsernameHint || "";
      fieldsChildren.push(botUserInp);
    }

    const valMsgEl = createVaultDomEl("div", {
      id: "tpEmergValidationMsg",
      style: "font-size:11.5px;color:var(--muted);min-height:18px;margin-top:6px",
    });

    const step3Panel = createVaultDomEl("div", { style: "margin-bottom:8px" }, [
      createVaultDomEl("div", {
        style: "font-weight:700;color:var(--text);font-size:12.5px;margin-bottom:8px",
        text: "Schritt 3 von 3 · Daten lokal verschlüsselt speichern",
      }),
      createVaultDomEl("div", { style: "display:flex;flex-direction:column;gap:8px" }, fieldsChildren),
      valMsgEl,
    ]);

    const privacyNote = createVaultDomEl("div", {
      style: "font-size:11.5px;color:#34d399;background:rgba(16,185,129,0.09);border:1px solid rgba(16,185,129,0.28);border-radius:8px;padding:7px 10px;margin-bottom:10px;line-height:1.45",
      text: "🔒 Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert — niemals an den Server übertragen.",
    });

    const backStepBtn = createVaultDomEl("button", { type: "button", id: "tpEmergBackStepBtn", className: "btn", text: "Zurück" });
    const nextStepBtn = createVaultDomEl("button", { type: "button", id: "tpEmergNextStepBtn", className: "btn blue", text: "Weiter →" });
    const cancelBtn = createVaultDomEl("button", { type: "button", id: "tpEmergCancelBtn", className: "btn", text: "Später" });
    const saveBtn = createVaultDomEl("button", {
      type: "button",
      id: "tpEmergSaveBtn",
      className: "btn green",
      text: "Lokal speichern & Stream starten",
    });

    const emergCard = createVaultDomEl("div", { className: "tp-overlay-card" }, [
      createVaultDomEl("div", { className: "tp-overlay-header" }, [
        createVaultDomEl("div", {
          className: "tp-overlay-title",
          text: "Wiedergabe einmalig einrichten",
        }),
        createVaultDomEl(
          "button",
          {
            type: "button",
            id: "tpEmergCloseBtn",
            className: "btn close-slate tp-close-btn",
            title: "Schließen (Esc)",
            "aria-label": "Dialog schließen",
          },
          [createCloseIconSvg()]
        ),
      ]),
      createVaultDomEl("p", { className: "tp-overlay-desc", text: introText }),
      privacyNote,
      stepTabsBar,
      step1Panel,
      step2Panel,
      step3Panel,
      createVaultDomEl("div", { className: "tp-overlay-actions" }, [
        cancelBtn,
        backStepBtn,
        nextStepBtn,
        saveBtn,
      ]),
    ]);
    overlay.appendChild(emergCard);
    document.body.appendChild(overlay);
    if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") w.invalidateSpatialVisibleFocusablesCache();
    if (typeof w.syncTelegramBackButtonClient === "function") w.syncTelegramBackButtonClient();

    const idInp = overlay.querySelector("#tpEmergApiIdInp") as HTMLInputElement;
    const hashInp = overlay.querySelector("#tpEmergApiHashInp") as HTMLInputElement;
    const hashToggleBtn = overlay.querySelector("#tpEmergHashToggleBtn") as HTMLButtonElement | null;

    const updateLiveValidation = () => {
      const rawId = String(idInp?.value || "").trim();
      const rawHash = String(hashInp?.value || "").trim();
      const effectiveHash = rawHash || (existingCustom?.custom_tg_api_hash || "");
      const idValid = TG_API_ID_REGEX.test(rawId);
      const hashValid = TG_API_HASH_REGEX.test(effectiveHash);
      if (idInp) idInp.style.borderColor = !rawId ? "" : idValid ? "#10b981" : "#f43f5e";
      if (hashInp) hashInp.style.borderColor = !rawHash ? "" : hashValid ? "#10b981" : "#f43f5e";
      const allValid = idValid && hashValid;
      if (saveBtn) {
        saveBtn.setAttribute("aria-disabled", allValid ? "false" : "true");
        saveBtn.style.opacity = allValid ? "1" : "0.78";
      }
      if (valMsgEl) {
        if (!rawId && !rawHash && !savedHashMasked) {
          valMsgEl.style.color = "var(--muted)";
          valMsgEl.textContent = "API-ID (4–12 Ziffern) und API-Hash (32 Hex-Zeichen) eingeben.";
        } else if (!idValid) {
          valMsgEl.style.color = "#fb7185";
          valMsgEl.textContent = "API-ID ungültig: Bitte 4 bis 12 Ziffern ohne Leerzeichen eingeben.";
        } else if (!hashValid) {
          valMsgEl.style.color = "#fb7185";
          valMsgEl.textContent = `API-Hash ungültig: Exakt 32 Hex-Zeichen erwartet (aktuell ${rawHash.length}).`;
        } else {
          valMsgEl.style.color = "#34d399";
          valMsgEl.textContent = rawHash
            ? "Format gültig — bereit zum lokalen Speichern."
            : "Gespeicherter API-Hash wird beibehalten — bereit zum Fortfahren.";
        }
      }
      return allValid;
    };

    const syncStepView = (step: number) => {
      activeStep = Math.max(1, Math.min(3, step));
      step1Panel.style.display = activeStep === 1 ? "block" : "none";
      step2Panel.style.display = activeStep === 2 ? "block" : "none";
      step3Panel.style.display = activeStep === 3 ? "block" : "none";
      backStepBtn.style.display = activeStep > 1 ? "" : "none";
      nextStepBtn.style.display = activeStep < 3 ? "" : "none";
      saveBtn.style.display = activeStep === 3 ? "" : "none";
      stepBtns.forEach((btn, idx) => {
        const isAct = idx + 1 === activeStep;
        btn.className = isAct ? "btn blue" : "btn";
        btn.setAttribute("aria-current", isAct ? "step" : "false");
      });
      if (activeStep === 3) {
        updateLiveValidation();
        setTimeout(() => {
          if (idInp && idInp.isConnected) {
            try { idInp.focus({ preventScroll: true }); } catch (_e) {}
          }
        }, 30);
      }
      if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") w.invalidateSpatialVisibleFocusablesCache();
    };

    stepBtns.forEach((btn, idx) => btn.addEventListener("click", () => syncStepView(idx + 1)));
    backStepBtn.addEventListener("click", () => syncStepView(activeStep - 1));
    nextStepBtn.addEventListener("click", () => syncStepView(activeStep + 1));

    idInp?.addEventListener("input", updateLiveValidation);
    idInp?.addEventListener("change", updateLiveValidation);
    hashInp?.addEventListener("input", updateLiveValidation);
    hashInp?.addEventListener("change", updateLiveValidation);
    idInp?.addEventListener("blur", () => {
      idInp.value = idInp.value.trim();
      updateLiveValidation();
    });
    hashInp?.addEventListener("blur", () => {
      hashInp.value = hashInp.value.trim();
      updateLiveValidation();
    });
    hashToggleBtn?.addEventListener("click", () => {
      if (!hashInp) return;
      const isPwd = hashInp.type === "password";
      hashInp.type = isPwd ? "text" : "password";
      hashToggleBtn.textContent = isPwd ? "🙈" : "👁️";
      hashToggleBtn.setAttribute("aria-pressed", isPwd ? "true" : "false");
    });
    syncStepView(activeStep);

    let finished = false;
    const finish = (val: TelePortVaultConfig | null) => {
      if (finished) return;
      finished = true;
      window.removeEventListener("keydown", onEsc);
      if (_activeEmergencyCfgCleanup === cancelEmergency) {
        _activeEmergencyCfgCleanup = null;
      }
      if (hashInp) hashInp.value = "";
      overlay.remove();
      if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") w.invalidateSpatialVisibleFocusablesCache();
      if (typeof w.syncTelegramBackButtonClient === "function") w.syncTelegramBackButtonClient();
      resolve(val);
    };
    const cancelEmergency = () => finish(null);
    _activeEmergencyCfgCleanup = cancelEmergency;

    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        finish(null);
      }
    };
    window.addEventListener("keydown", onEsc);

    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) finish(null);
    });
    overlay.querySelector("#tpEmergCloseBtn")?.addEventListener("click", () => {
      finish(null);
    });
    cancelBtn.addEventListener("click", () => {
      finish(null);
    });
    saveBtn.addEventListener("click", async () => {
      const cleanId = String(idInp?.value || "").trim();
      const enteredHash = String(hashInp?.value || "").trim();
      const cleanHash = enteredHash || (existingCustom?.custom_tg_api_hash || "");
      idInp.value = cleanId;
      hashInp.value = enteredHash;
      if (!updateLiveValidation()) return;

      const saveRes = await setCustomTgApiCredentials(cleanId, cleanHash);
      if (!saveRes.ok || !saveRes.custom_tg_api_id) {
        if (valMsgEl) {
          valMsgEl.style.color = "#fb7185";
          valMsgEl.textContent = saveRes.error || "Speichern fehlgeschlagen.";
        }
        return;
      }
      const botUserInput = String((overlay.querySelector("#tpEmergBotUserInp") as HTMLInputElement)?.value || "")
        .replace(/^@/, "")
        .trim();
      finish({
        api_id: saveRes.custom_tg_api_id,
        api_hash: cleanHash,
        active_bot_username: botUserInput || opts?.botUsernameHint || "",
        serverless_direct_mode: opts?.workerReachable === false,
        credential_source: "custom",
        server_tg_api_configured: _serverVaultConfigSnapshot.tg_api_configured
      });
    });
    ["#tpEmergApiIdInp", "#tpEmergApiHashInp", "#tpEmergBotUserInp"].forEach((sel) => {
      overlay.querySelector(sel)?.addEventListener("keydown", (ev: Event) => {
        const kev = ev as KeyboardEvent;
        if (!kev.isComposing && kev.keyCode !== 229 && kev.key === "Enter") {
          kev.preventDefault();
          kev.stopPropagation();
          saveBtn.click();
        }
      });
    });
    setTimeout(() => {
      const targetFocusEl = activeStep === 3 ? idInp : nextStepBtn;
      if (!targetFocusEl || !targetFocusEl.isConnected) return;
      if (typeof w.shouldUseAutoSpatialFocusClient === "function" && w.shouldUseAutoSpatialFocusClient() && typeof w.jumpSpatialFocus === "function") {
        w.jumpSpatialFocus(targetFocusEl, false);
      }
      try { targetFocusEl.focus({ preventScroll: true }); } catch (_e) {}
    }, 40);
  });
}

async function runInteractiveMtprotoLoginDialog(client: any, cfg: TelePortVaultConfig): Promise<string> {
  if (typeof document === "undefined") {
    throw new Error("MTProto-Login benötigt eine Browser-Umgebung.");
  }
  setWebStreamLoadingStatus(null);
  if (_activeMtprotoLoginCleanup) {
    try { _activeMtprotoLoginCleanup(); } catch (_e) {}
  }
  document.getElementById("tpMtprotoLoginModalOverlay")?.remove();
  const customCreds = await getCustomTgApiCredentials();

  return new Promise<string>((resolve, reject) => {
    const w = window as any;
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
      if (_activeMtprotoLoginCleanup === cancelLoginModal) {
        _activeMtprotoLoginCleanup = null;
      }
      const existingModal = document.getElementById("tpMtprotoLoginModalOverlay");
      if (existingModal) {
        existingModal.querySelectorAll('input[type="password"], #tpLoginByoApiHashInp, #tpLogin2faInp').forEach((el) => {
          (el as HTMLInputElement).value = "";
        });
        existingModal.remove();
      }
      if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") w.invalidateSpatialVisibleFocusablesCache();
      if (typeof w.syncTelegramBackButtonClient === "function") w.syncTelegramBackButtonClient();
    };

    const isCustomActive = Boolean(customCreds);
    const loginSavedHashMasked = customCreds?.custom_tg_api_hash
      ? `${customCreds.custom_tg_api_hash.slice(0, 4)}…${customCreds.custom_tg_api_hash.slice(-4)}`
      : "";
    const activeSourceBadgeEl = isCustomActive
      ? createVaultDomEl("span", {
          className: "tp-overlay-badge",
          text: `Eigene API-ID: ${String(customCreds!.custom_tg_api_id)}`,
        })
      : createVaultDomEl("span", {
          className: "tp-overlay-badge is-ok",
          text: "Server-API aktiv",
        });

    const overlay = document.createElement("div");
    overlay.id = "tpMtprotoLoginModalOverlay";
    overlay.className = "tp-overlay-backdrop";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Telegram Direct-Stream Login");

    const loginByoApiIdInp = createVaultDomEl("input", {
      id: "tpLoginByoApiIdInp",
      className: "tma-input",
      type: "text",
      inputmode: "numeric",
      autocomplete: "off",
      placeholder: "API-ID (4–12 Ziffern)",
      style: "width:100%;box-sizing:border-box;padding:7px 10px;font-size:12.5px",
    });
    loginByoApiIdInp.value = customCreds ? String(customCreds.custom_tg_api_id) : "";

    const loginByoApiHashInp = createVaultDomEl("input", {
      id: "tpLoginByoApiHashInp",
      className: "tma-input",
      type: "password",
      autocomplete: "off",
      placeholder: loginSavedHashMasked
        ? `Gespeichert: ${loginSavedHashMasked} (leer lassen oder neu eingeben)`
        : "API-Hash (32 Hex-Zeichen)",
      style: "flex:1;padding:7px 10px;font-size:12.5px;font-family:monospace",
    });
    loginByoApiHashInp.value = "";

    const loginCard = createVaultDomEl("div", { className: "tp-overlay-card" }, [
      createVaultDomEl("div", { className: "tp-overlay-header" }, [
        createVaultDomEl("div", {
          className: "tp-overlay-title",
          text: "🔐 Telegram Direct-Stream Login",
        }),
        createVaultDomEl(
          "button",
          {
            type: "button",
            id: "tpLoginCloseBtn",
            className: "btn close-slate tp-close-btn",
            title: "Schließen (Esc)",
            "aria-label": "Anmeldung schließen",
          },
          [createCloseIconSvg()]
        ),
      ]),
      createVaultDomEl("p", {
        className: "tp-overlay-desc",
        text: "Für 200-MB-Direktstreams im Browser verbindet sich dein Tab direkt per WebSocket + WebCrypto mit Telegram. Die Session bleibt lokal in IndexedDB gespeichert.",
      }),
      createVaultDomEl(
        "div",
        {
          style:
            "margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap",
        },
        [
          activeSourceBadgeEl,
          isCustomActive
            ? createVaultDomEl("button", {
                type: "button",
                id: "tpLoginClearByoBtn",
                className: "btn danger",
                style: "padding:4px 9px;font-size:11px",
                text: "Eigene API-Daten entfernen",
              })
            : null,
        ]
      ),
      createVaultDomEl(
        "div",
        { className: "tp-overlay-tab-row", role: "tablist", "aria-label": "Anmelde-Methode" },
        [
          createVaultDomEl("button", {
            type: "button",
            id: "tpTabPhoneBtn",
            className: "btn blue",
            role: "tab",
            "aria-selected": "true",
            text: "📱 Telefonnummer",
          }),
          createVaultDomEl("button", {
            type: "button",
            id: "tpTabQrBtn",
            className: "btn",
            role: "tab",
            "aria-selected": "false",
            text: "📷 QR-Login",
          }),
        ]
      ),
      createVaultDomEl("div", { id: "tpLoginStepPhoneBox" }, [
        createVaultDomEl("label", {
          className: "tp-overlay-label",
          for: "tpLoginPhoneInp",
          text: "Telefonnummer (internationales Format):",
        }),
        createVaultDomEl("input", {
          id: "tpLoginPhoneInp",
          className: "tma-input",
          type: "tel",
          placeholder: "+49 170 1234567",
          style: "width:100%;box-sizing:border-box;padding:9px 11px;font-size:13.5px;margin-bottom:10px",
        }),
        createVaultDomEl("button", {
          type: "button",
          id: "tpSendCodeBtn",
          className: "btn blue",
          style: "width:100%;justify-content:center;padding:9px 12px;font-size:13px",
          text: "Telegram-Code anfordern",
        }),
      ]),
      createVaultDomEl(
        "div",
        { id: "tpLoginStepQrBox", style: "display:none;text-align:center;padding:6px 0" },
        [
          createVaultDomEl("div", {
            id: "tpQrTokenLinkBox",
            className: "tp-overlay-qr-box",
            text: "Erzeuge Telegram-Login-Token...",
          }),
          createVaultDomEl("div", { style: "font-size:11.5px;color:var(--muted)" }, [
            "In Telegram unter ",
            createVaultDomEl("b", { text: "Einstellungen → Geräte → Desktop-Gerät koppeln" }),
            " bestätigen.",
          ]),
        ]
      ),
      createVaultDomEl("div", { id: "tpLoginStepCodeBox", style: "display:none" }, [
        createVaultDomEl("label", {
          className: "tp-overlay-label",
          for: "tpLoginCodeInp",
          text: "5-stelliger Telegram-Code:",
        }),
        createVaultDomEl("input", {
          id: "tpLoginCodeInp",
          className: "tma-input",
          type: "text",
          inputmode: "numeric",
          autocomplete: "one-time-code",
          placeholder: "12345",
          style:
            "width:100%;box-sizing:border-box;padding:9px 11px;font-size:14px;letter-spacing:2px;margin-bottom:10px",
        }),
        createVaultDomEl("div", { style: "display:flex;gap:8px;flex-wrap:wrap" }, [
          createVaultDomEl("button", {
            type: "button",
            id: "tpBackFromCodeBtn",
            className: "btn",
            style: "flex:0 0 auto",
            text: "← Zurück",
          }),
          createVaultDomEl("button", {
            type: "button",
            id: "tpVerifyCodeBtn",
            className: "btn green",
            style: "flex:1;justify-content:center;padding:9px 12px;font-size:13px",
            text: "Code bestätigen",
          }),
        ]),
      ]),
      createVaultDomEl("div", { id: "tpLoginStep2faBox", style: "display:none" }, [
        createVaultDomEl("label", {
          id: "tp2faHintLabel",
          className: "tp-overlay-label",
          for: "tpLogin2faInp",
          text: "2FA Cloud-Passwort (optional):",
        }),
        createVaultDomEl("input", {
          id: "tpLogin2faInp",
          className: "tma-input",
          type: "password",
          placeholder: "Telegram 2FA-Passwort",
          style: "width:100%;box-sizing:border-box;padding:9px 11px;font-size:13.5px;margin-bottom:10px",
        }),
        createVaultDomEl("div", { style: "display:flex;gap:8px;flex-wrap:wrap" }, [
          createVaultDomEl("button", {
            type: "button",
            id: "tpBackFrom2faBtn",
            className: "btn",
            style: "flex:0 0 auto",
            text: "← Zurück",
          }),
          createVaultDomEl("button", {
            type: "button",
            id: "tpVerify2faBtn",
            className: "btn green",
            style: "flex:1;justify-content:center;padding:9px 12px;font-size:13px",
            text: "2FA-Passwort bestätigen",
          }),
        ]),
      ]),
      createVaultDomEl(
        "details",
        {
          id: "tpLoginByoDetails",
          style: "margin-top:12px;border-top:1px solid var(--border-subtle,rgba(148,163,184,0.2));padding-top:10px",
        },
        [
          createVaultDomEl("summary", {
            style: "cursor:pointer;font-size:12px;font-weight:700;color:var(--muted);user-select:none",
            text: "⚙️ Eigene Telegram API-Daten verwenden (Erweitert)",
          }),
          createVaultDomEl(
            "div",
            { style: "margin-top:8px;display:flex;flex-direction:column;gap:7px" },
            [
              createVaultDomEl("div", { className: "tp-overlay-guide", style: "margin-bottom:2px" }, [
                "1. ",
                createVaultDomEl("a", {
                  href: "https://my.telegram.org",
                  target: "_blank",
                  rel: "noopener noreferrer",
                  text: "https://my.telegram.org",
                }),
                " öffnen & anmelden → 2. ",
                createVaultDomEl("b", { text: "API development tools" }),
                " → 3. ",
                createVaultDomEl("b", { text: "api_id" }),
                " & ",
                createVaultDomEl("b", { text: "api_hash" }),
                " kopieren. Bleibt strikt lokal im Browser. Ein Wechsel der API-ID erfordert einen erneuten Telegram-Login.",
              ]),
              loginByoApiIdInp,
              createVaultDomEl("div", { style: "display:flex;gap:6px;align-items:center" }, [
                loginByoApiHashInp,
                createVaultDomEl("button", {
                  type: "button",
                  id: "tpLoginByoHashToggleBtn",
                  className: "btn",
                  "aria-pressed": "false",
                  "aria-label": "API-Hash ein- oder ausblenden",
                  style: "padding:6px 9px;font-size:11.5px",
                  title: "API-Hash ein-/ausblenden",
                  text: "👁️",
                }),
              ]),
              createVaultDomEl("div", {
                id: "tpLoginByoValMsg",
                style: "font-size:11px;color:var(--muted);min-height:15px",
              }),
              createVaultDomEl("button", {
                type: "button",
                id: "tpLoginByoSaveBtn",
                className: "btn blue",
                style: "justify-content:center;font-size:12px",
                text: "Eigene API-Daten lokal speichern & neu verbinden",
              }),
            ]
          ),
        ]
      ),
      createVaultDomEl("div", { id: "tpLoginStatusMsg", className: "tp-overlay-status" }),
    ]);
    overlay.appendChild(loginCard);
    document.body.appendChild(overlay);
    if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") w.invalidateSpatialVisibleFocusablesCache();
    if (typeof w.syncTelegramBackButtonClient === "function") w.syncTelegramBackButtonClient();

    const byoDetails = overlay.querySelector("#tpLoginByoDetails") as HTMLDetailsElement | null;
    byoDetails?.addEventListener("toggle", () => {
      if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") w.invalidateSpatialVisibleFocusablesCache();
    });
    const byoIdInp = overlay.querySelector("#tpLoginByoApiIdInp") as HTMLInputElement | null;
    const byoHashInp = overlay.querySelector("#tpLoginByoApiHashInp") as HTMLInputElement | null;
    const byoHashToggleBtn = overlay.querySelector("#tpLoginByoHashToggleBtn") as HTMLButtonElement | null;
    const byoValEl = overlay.querySelector("#tpLoginByoValMsg") as HTMLElement | null;
    const byoSaveBtn = overlay.querySelector("#tpLoginByoSaveBtn") as HTMLButtonElement | null;
    const validateByoInline = () => {
      const idVal = String(byoIdInp?.value || "").trim();
      const hashVal = String(byoHashInp?.value || "").trim();
      const effectiveHashVal = hashVal || (customCreds?.custom_tg_api_hash || "");
      const okId = TG_API_ID_REGEX.test(idVal);
      const okHash = TG_API_HASH_REGEX.test(effectiveHashVal);
      if (byoIdInp) byoIdInp.style.borderColor = !idVal ? "" : okId ? "#10b981" : "#f43f5e";
      if (byoHashInp) byoHashInp.style.borderColor = !hashVal ? "" : okHash ? "#10b981" : "#f43f5e";
      if (byoSaveBtn) {
        byoSaveBtn.setAttribute("aria-disabled", okId && okHash ? "false" : "true");
        byoSaveBtn.style.opacity = okId && okHash ? "1" : "0.78";
      }
      if (byoValEl) {
        if (!idVal && !hashVal && !loginSavedHashMasked) {
          byoValEl.style.color = "var(--muted)";
          byoValEl.textContent = "";
        } else if (!okId) {
          byoValEl.style.color = "#fb7185";
          byoValEl.textContent = "API-ID: 4–12 Ziffern erforderlich.";
        } else if (!okHash) {
          byoValEl.style.color = "#fb7185";
          byoValEl.textContent = `API-Hash: 32 Hex-Zeichen erforderlich (${hashVal.length}/32).`;
        } else {
          byoValEl.style.color = "#34d399";
          byoValEl.textContent = hashVal ? "✅ Gültiges Format." : "✅ Gespeicherter API-Hash bleibt aktiv.";
        }
      }
      return okId && okHash;
    };
    byoIdInp?.addEventListener("input", validateByoInline);
    byoIdInp?.addEventListener("change", validateByoInline);
    byoHashInp?.addEventListener("input", validateByoInline);
    byoHashInp?.addEventListener("change", validateByoInline);
    byoHashToggleBtn?.addEventListener("click", () => {
      if (!byoHashInp) return;
      const isPwd = byoHashInp.type === "password";
      byoHashInp.type = isPwd ? "text" : "password";
      byoHashToggleBtn.textContent = isPwd ? "🙈" : "👁️";
      byoHashToggleBtn.setAttribute("aria-pressed", isPwd ? "true" : "false");
    });
    validateByoInline();

    byoSaveBtn?.addEventListener("click", async () => {
      if (modalClosed || !byoIdInp || !byoHashInp) return;
      byoIdInp.value = byoIdInp.value.trim();
      byoHashInp.value = byoHashInp.value.trim();
      if (!validateByoInline()) return;
      const effectiveHash = byoHashInp.value || (customCreds?.custom_tg_api_hash || "");
      const res = await setCustomTgApiCredentials(byoIdInp.value, effectiveHash);
      if (!res.ok) {
        if (byoValEl) {
          byoValEl.style.color = "#fb7185";
          byoValEl.textContent = res.error || "Speichern fehlgeschlagen.";
        }
        return;
      }
      modalClosed = true;
      cleanupModal();
      resolve("__TP_REINIT_API_CREDENTIALS__");
    });

    overlay.querySelector("#tpLoginClearByoBtn")?.addEventListener("click", async () => {
      if (modalClosed) return;
      await clearCustomTgApiCredentials();
      modalClosed = true;
      cleanupModal();
      resolve("__TP_REINIT_API_CREDENTIALS__");
    });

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
        statusEl.className = isErr ? "tp-overlay-status is-err" : "tp-overlay-status";
        statusEl.textContent = msg;
      }
    };

    const showPhoneStep = () => {
      if (qrPollTimer) {
        clearInterval(qrPollTimer);
        qrPollTimer = null;
      }
      tabPhoneBtn.className = "btn blue";
      tabPhoneBtn.setAttribute("aria-selected", "true");
      tabQrBtn.className = "btn";
      tabQrBtn.setAttribute("aria-selected", "false");
      qrBox.style.display = "none";
      codeBox.style.display = "none";
      twoFaBox.style.display = "none";
      phoneBox.style.display = "block";
      setStatus("");
      if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") w.invalidateSpatialVisibleFocusablesCache();
      setTimeout(() => (overlay.querySelector("#tpLoginPhoneInp") as HTMLInputElement | null)?.focus({ preventScroll: true }), 20);
    };

    const show2faStepWithHint = async () => {
      phoneBox.style.display = "none";
      qrBox.style.display = "none";
      codeBox.style.display = "none";
      twoFaBox.style.display = "block";
      if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") w.invalidateSpatialVisibleFocusablesCache();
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
      setTimeout(() => (overlay.querySelector("#tpLogin2faInp") as HTMLInputElement | null)?.focus({ preventScroll: true }), 20);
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
    _activeMtprotoLoginCleanup = cancelLoginModal;
    onLoginEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        cancelLoginModal();
      }
    };
    window.addEventListener("keydown", onLoginEsc);

    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) cancelLoginModal();
    });
    overlay.querySelector("#tpLoginCloseBtn")?.addEventListener("click", cancelLoginModal);
    overlay.querySelector("#tpBackFromCodeBtn")?.addEventListener("click", showPhoneStep);
    overlay.querySelector("#tpBackFrom2faBtn")?.addEventListener("click", showPhoneStep);
    tabPhoneBtn?.addEventListener("click", showPhoneStep);
    setTimeout(() => (overlay.querySelector("#tpLoginPhoneInp") as HTMLInputElement | null)?.focus({ preventScroll: true }), 30);

    let qrPollInFlight = false;
    tabQrBtn?.addEventListener("click", async () => {
      if (qrPollTimer) {
        clearInterval(qrPollTimer);
        qrPollTimer = null;
      }
      tabQrBtn.className = "btn blue";
      tabQrBtn.setAttribute("aria-selected", "true");
      tabPhoneBtn.className = "btn";
      tabPhoneBtn.setAttribute("aria-selected", "false");
      phoneBox.style.display = "none";
      codeBox.style.display = "none";
      twoFaBox.style.display = "none";
      qrBox.style.display = "block";
      setStatus("");
      if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") w.invalidateSpatialVisibleFocusablesCache();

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
              clearElementChildren(qrContainer);
              qrContainer.append(
                createVaultDomEl("div", {
                  style: "margin-bottom:8px;font-weight:700;color:#38bdf8",
                  text: "QR-Token aktiv",
                }),
                createVaultDomEl("a", {
                  href: tgLoginUri,
                  style:
                    "display:inline-block;background:#0284c7;color:#fff;text-decoration:none;padding:8px 14px;border-radius:8px;font-weight:700;margin-bottom:6px",
                  text: "🔗 Direkt in Telegram-App bestätigen",
                }),
                createVaultDomEl("div", {
                  style: "font-family:monospace;font-size:10.5px;word-break:break-all;color:#94a3b8",
                  text: tgLoginUri,
                })
              );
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
        if (typeof w.invalidateSpatialVisibleFocusablesCache === "function") w.invalidateSpatialVisibleFocusablesCache();
        setStatus("📩 Code wurde an deine Telegram-App gesendet.");
        setTimeout(() => (overlay.querySelector("#tpLoginCodeInp") as HTMLInputElement | null)?.focus({ preventScroll: true }), 20);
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
        const kev = ev as KeyboardEvent;
        if (!kev.isComposing && kev.keyCode !== 229 && kev.key === "Enter") {
          kev.preventDefault();
          kev.stopPropagation();
          (overlay.querySelector(btnSelector) as HTMLButtonElement | null)?.click();
        }
      });
    };
    wireEnterSubmit("#tpLoginPhoneInp", "#tpSendCodeBtn");
    wireEnterSubmit("#tpLoginCodeInp", "#tpVerifyCodeBtn");
    wireEnterSubmit("#tpLogin2faInp", "#tpVerify2faBtn");
    wireEnterSubmit("#tpLoginByoApiIdInp", "#tpLoginByoSaveBtn");
    wireEnterSubmit("#tpLoginByoApiHashInp", "#tpLoginByoSaveBtn");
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
      const rawOffset: unknown = c?.offset;
      const hasExplicitOffset =
        rawOffset !== null &&
        rawOffset !== undefined &&
        rawOffset !== "" &&
        Number.isFinite(Number(rawOffset)) &&
        Number(rawOffset) >= 0;
      const offset = hasExplicitOffset ? Number(rawOffset) : runningOffset;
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

function scoreWebBrowserCodecCompatibility(source: TelePortStreamSource): number {
  const mime = String(source.orig_mime_type || "").toLowerCase();
  const codec = String(source.codec || "").toLowerCase();
  const srcAny = source as any;
  const extra = [
    srcAny?.filename,
    srcAny?.raw_filename,
    srcAny?.label,
    srcAny?.container,
    srcAny?.video_codec,
    srcAny?.audio_codec,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const combined = `${mime} ${codec} ${extra}`;
  let score = 0;
  if (mime.includes("video/mp4") || /\bmp4\b|\.mp4\b/.test(combined)) score += 60;
  if (/\b(?:h\.?264|avc1?|x264)\b/i.test(combined)) score += 40;
  if (/\b(?:aac|mp4a)\b/i.test(combined)) score += 25;
  if (mime.includes("matroska") || /\b(?:mkv|matroska)\b|\.mkv\b/i.test(combined)) score -= 80;
  if (/\b(?:hevc|h\.?265|x265|hev1|hvc1)\b/i.test(combined)) score -= 45;
  if (/\b(?:ac-?3|e-?ac-?3|eac3|ddp(?:5\.?1|7\.?1|2\.?0)?|dd5\.?1|dts(?:c|e|h|l|-hd|-ma)?|truehd|atmos)\b/i.test(combined)) score -= 70;
  return score;
}

function isEncryptedV1StreamEnc(enc: unknown): boolean {
  return enc === "aes-256-ctr" || enc === "aes-256-ctr-v2";
}

function buildOrderedWebStreamCandidates(
  primary: TelePortStreamSource,
  extraSources?: TelePortStreamSource[],
  excludeIds?: Set<string>,
  preferredSourceId?: string
): TelePortStreamSource[] {
  const seen = new Set<string>();
  const rawList: TelePortStreamSource[] = [];
  for (const cand of [primary, ...(Array.isArray(extraSources) ? extraSources : [])]) {
    if (!cand || !cand.source_id || !Array.isArray(cand.chunks) || cand.chunks.length === 0) continue;
    if (excludeIds && excludeIds.has(cand.source_id)) continue;
    if (seen.has(cand.source_id)) continue;
    seen.add(cand.source_id);
    rawList.push(normalizeSourceChunksOrdered(cand));
  }
  const explicitPreferredId = String(preferredSourceId || "").trim();
  return rawList.sort((a, b) => {
    const aPlayable = checkBrowserCanPlaySource(a).playable ? 1 : 0;
    const bPlayable = checkBrowserCanPlaySource(b).playable ? 1 : 0;
    if (aPlayable !== bPlayable) return bPlayable - aPlayable;
    // Explizite manuelle Qualitätswahl aus der GUI respektieren (solange browser-abspielbar)
    if (explicitPreferredId) {
      const aPref = a.source_id === explicitPreferredId ? 1 : 0;
      const bPref = b.source_id === explicitPreferredId ? 1 : 0;
      if (aPref !== bPref) return bPref - aPref;
    }
    // Im Web-Player automatisch MP4/H.264/AAC bevorzugen, verschlüsselte V1-Quellen (aes-256-ctr / aes-256-ctr-v2) vor Altbestand
    const scoreDiff = scoreWebBrowserCodecCompatibility(b) - scoreWebBrowserCodecCompatibility(a);
    if (scoreDiff !== 0) return scoreDiff;
    const aEnc = isEncryptedV1StreamEnc(a.stream_enc) ? 1 : 0;
    const bEnc = isEncryptedV1StreamEnc(b.stream_enc) ? 1 : 0;
    if (aEnc !== bEnc) return bEnc - aEnc;
    return 0;
  });
}

export async function playWebStream(payload: {
  source: TelePortStreamSource;
  sources?: TelePortStreamSource[];
  title?: string;
  episode_title?: string;
  media_id?: string;
  media_type?: "movie" | "tv" | string;
  tmdb_id?: number;
  season?: number;
  episode?: number;
  resume_position_sec?: number;
  preferred_source_id?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const win = window as any;

  // Sicherheits-Weiche: In der Android/Fire-TV-APK ist dieses Bundle komplett deaktiviert!
  if (Boolean(win.TelePortNative)) {
    if (typeof win.TelePortNative.playSource === "function") {
      win.TelePortNative.playSource(JSON.stringify(payload));
    }
    return { ok: true };
  }

  // TMA-/SW-Feature-Check vor verschlüsseltem Web-Playback:
  // Falls SW im Secure Context gerade erst initialisiert (z. B. Erstbesuch), aktiv /sw.js registrieren & bis 4s warten.
  const initialSwController = await waitForServiceWorkerControllerReady(4000);
  if (!initialSwController) {
    showOpenInBrowserRequiredDialog();
    return {
      ok: false,
      error: "Verschlüsseltes Web-Streaming benötigt einen aktiven Service Worker. Bitte öffne TelePort im Browser."
    };
  }

  const rawSource = payload?.source;
  if (!rawSource || !rawSource.source_id || !Array.isArray(rawSource.chunks) || rawSource.chunks.length === 0) {
    return { ok: false, error: "Ungültiges Stream-Source-Manifest." };
  }

  // 1. Browser-/PWA-Codec-Auswahl: Respektiert manuelle Qualitätswahl, sonst verschlüsselte V1-Quellen & mp4/h264/aac bevorzugt
  const orderedCandidates = buildOrderedWebStreamCandidates(
    rawSource,
    payload.sources,
    undefined,
    payload.preferred_source_id
  );
  const playableCandidates = orderedCandidates.filter((cand) => checkBrowserCanPlaySource(cand).playable);

  if (playableCandidates.length === 0) {
    const firstCheck = checkBrowserCanPlaySource(orderedCandidates[0] || rawSource);
    const notice = firstCheck.notice || TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE;
    showTelePortBanner(notice, "warn");
    return { ok: false, error: notice };
  }

  // 2. 2-Tab-Sperre per navigator.locks ("teleport-mtproto-lock") + BroadcastChannel + navigator.storage.persist()
  const lockCheck = await acquireSingleTabStreamLock();
  if (!lockCheck.ok) {
    return { ok: false, error: lockCheck.notice };
  }

  const myPlaySeq = ++_playWebStreamSeq;
  let lastRegisteredSourceId = "";
  let lastRegisteredCandidate: TelePortStreamSource | null = null;
  const cleanupOwnRegistrationIfStillOwned = async (): Promise<void> => {
    if (
      lastRegisteredSourceId &&
      lastRegisteredCandidate &&
      _activeStreamSources.get(lastRegisteredSourceId) === lastRegisteredCandidate
    ) {
      const sid = lastRegisteredSourceId;
      lastRegisteredSourceId = "";
      lastRegisteredCandidate = null;
      await unregisterStreamAndCleanupBotMessages(sid).catch(() => {});
    }
  };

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
    setWebStreamLoadingStatus("📡 Verbinde mit Telegram...");
    await ensureMtprotoClientConnectedAndAuthorized();
    if (myPlaySeq !== _playWebStreamSeq) {
      return { ok: false, error: "Durch neueren Stream-Start ersetzt." };
    }

    // 4. Automatisches Failover über alle browser-kompatiblen Quellen bei gelöschten/beschädigten Chunks
    let lastErr: any = null;
    for (let idx = 0; idx < playableCandidates.length; idx++) {
      const candidate = playableCandidates[idx];
      lastRegisteredSourceId = candidate.source_id;
      lastRegisteredCandidate = candidate;
      try {
        setWebStreamLoadingStatus(
          candidate.stream_enc === "aes-256-ctr"
            ? "🔐 Bereite verschlüsselten Direkt-Stream vor..."
            : "📡 Bereite Direkt-Stream vor..."
        );
        const registeredSw = await registerStreamWithServiceWorker(candidate);
        if (myPlaySeq !== _playWebStreamSeq) {
          await cleanupOwnRegistrationIfStillOwned();
          return { ok: false, error: "Durch neueren Stream-Start ersetzt." };
        }
        await ensureChunkMessageResolved(candidate.source_id, 0, candidate.chunks[0].uri, {
          suppressBotNotStartedDialog: true
        });
        if (myPlaySeq !== _playWebStreamSeq) {
          await cleanupOwnRegistrationIfStillOwned();
          return { ok: false, error: "Durch neueren Stream-Start ersetzt." };
        }
        // Sicherstellen, dass TP_REGISTER_STREAM vor Setzen von /__tp_stream/<sourceId> am aktuell aktiven Controller vorliegt
        if (navigator.serviceWorker?.controller !== registeredSw) {
          await registerStreamWithServiceWorker(candidate);
          if (myPlaySeq !== _playWebStreamSeq) {
            await cleanupOwnRegistrationIfStillOwned();
            return { ok: false, error: "Durch neueren Stream-Start ersetzt." };
          }
        }
        // Bei Multi-Chunk-Dateien: zusätzlich NUR den letzten Chunk N-1 (MP4-moov / MKV-Cues) on-demand vorwärmen;
        // niemals alle Chunks auf einmal zustellen (schützt vor Telegram-429 & Cloudflare-Subrequest-Limit).
        if (candidate.chunks.length > 1) {
          const lastChunkIdx = candidate.chunks.length - 1;
          const lastChunkUri = candidate.chunks[lastChunkIdx]?.uri;
          if (lastChunkUri) {
            void ensureChunkMessageResolved(candidate.source_id, lastChunkIdx, lastChunkUri, {
              isPreload: true
            }).catch(() => {});
          }
        }
        const remainingFallbacks = playableCandidates.slice(idx + 1);
        if (idx > 0) {
          showTelePortBanner(
            `Primärquelle nicht verfügbar – spiele automatisch Ersatzquelle (${candidate.resolution || "Backup"}) ab.`,
            "info"
          );
        }
        setWebStreamLoadingStatus(null);
        openInAppWebStreamPlayerOverlay({
          ...payload,
          source: candidate,
          sources: remainingFallbacks
        });
        return { ok: true };
      } catch (candErr: any) {
        lastErr = candErr;
        if (candErr?.name === "AbortError" || myPlaySeq !== _playWebStreamSeq) {
          throw candErr;
        }
        await cleanupOwnRegistrationIfStillOwned();
        const knownCandCode = extractKnownWorkerErrorCode(candErr);
        // Bei 403 BOT_CHAT_NOT_STARTED hilft kein Quellen-Failover (alle Quellen nutzen denselben Bot-Chat) -> Dialog mit Auto-Fortsetzung!
        if (knownCandCode === "BOT_CHAT_NOT_STARTED") {
          showBotChatNotStartedDialog(
            String(candErr.bot_start_url || ""),
            String(candErr.bot_username || ""),
            () => {
              void playWebStream(payload).catch((retryErr: any) => {
                if (extractKnownWorkerErrorCode(retryErr) !== "BOT_CHAT_NOT_STARTED") {
                  showTelePortBanner(
                    formatTelePortWorkerErrorMessage(retryErr, "Stream konnte nach Bot-Start nicht fortgesetzt werden."),
                    "error"
                  );
                }
              });
            }
          );
          throw candErr;
        }
        // Bei globalen Worker-/Kanal-Konfigurationsfehlern sofort mit klarem Hinweis abbrechen!
        if (
          knownCandCode === "D1_DAILY_WRITE_LIMIT_EXCEEDED" ||
          knownCandCode === "PROTECT_CONTENT_ENABLED" ||
          knownCandCode === "BOT_MISSING_CHANNEL_ADMIN" ||
          knownCandCode === "STORAGE_CHANNELS_EMPTY" ||
          knownCandCode === "DEVICE_REVOKED" ||
          knownCandCode === "RATE_LIMITED"
        ) {
          const friendlyMsg = formatTelePortWorkerErrorMessage(candErr);
          showTelePortBanner(friendlyMsg, "error");
          const fatalErr: any = new Error(friendlyMsg);
          fatalErr.code = knownCandCode;
          if (candErr?.retry_after_sec) fatalErr.retry_after_sec = candErr.retry_after_sec;
          if (candErr?.retry_after_ms) fatalErr.retry_after_ms = candErr.retry_after_ms;
          throw fatalErr;
        }
        const hasNext = idx + 1 < playableCandidates.length;
        if (hasNext) {
          showTelePortBanner(
            "Stream-Chunk beschädigt oder nicht erreichbar – wechsle automatisch zur nächsten Quelle...",
            "warn"
          );
          continue;
        }
      }
    }

    if (lastErr?.code === "CHANNEL_PRIVATE") {
      showTelePortBanner(String(lastErr.message), "error");
    }
    throw lastErr || new Error("Keine abspielbare Quelle verfügbar.");
  } catch (err: any) {
    // Auch bei überschriebenem Start eigene, noch unersetzte Registrierung (stream_key/stream_iv) sofort bereinigen
    await cleanupOwnRegistrationIfStillOwned();
    if (myPlaySeq === _playWebStreamSeq) {
      releaseSingleTabStreamLock();
    }
    throw err;
  } finally {
    if (myPlaySeq === _playWebStreamSeq) {
      setWebStreamLoadingStatus(null);
    }
  }
}

function openInAppWebStreamPlayerOverlay(payload: {
  source: TelePortStreamSource;
  sources?: TelePortStreamSource[];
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
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:999995;background:#000;display:flex;flex-direction:column;";

  const headerTitle = [payload.title || "TelePort Stream", payload.episode_title || ""]
    .filter(Boolean)
    .join(" · ");
  overlay.setAttribute("aria-label", headerTitle);

  const isE2eEncrypted = source.stream_enc === "aes-256-ctr" || source.stream_enc === "aes-256-ctr-v2";
  const encBadgeEl = isE2eEncrypted
    ? createVaultDomEl("span", {
        style:
          "flex-shrink:0;font-size:10.5px;font-weight:800;padding:2px 7px;border-radius:6px;background:rgba(16,185,129,0.18);color:#34d399;border:1px solid rgba(16,185,129,0.4)",
        text: "🔐 E2E",
      })
    : createVaultDomEl("span", {
        style:
          "flex-shrink:0;font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:6px;background:rgba(148,163,184,0.18);color:#cbd5e1;border:1px solid rgba(148,163,184,0.35)",
        text: "🔓 Passthrough",
      });

  const topBar = createVaultDomEl(
    "div",
    {
      style:
        "display:flex;justify-content:space-between;align-items:center;gap:10px;padding:calc(12px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(14px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 12px calc(14px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));background:linear-gradient(180deg,rgba(2,6,23,0.92),transparent);color:#f8fafc;z-index:2;flex-shrink:0",
    },
    [
      createVaultDomEl("div", { style: "min-width:0;flex:1;display:flex;align-items:center;gap:8px" }, [
        createVaultDomEl("span", {
          style: "font-size:14px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap",
          text: `🎬 ${headerTitle}`,
        }),
        createVaultDomEl("span", {
          style: "flex-shrink:0;font-size:11.5px;font-weight:700;color:#38bdf8",
          text: source.resolution || "1080p",
        }),
        encBadgeEl,
      ]),
      createVaultDomEl(
        "button",
        {
          type: "button",
          id: "tpWebStreamCloseBtn",
          className: "btn close-slate tp-close-btn is-glass",
          title: "Schließen (Esc)",
          "aria-label": "Player schließen",
        },
        [createCloseIconSvg()]
      ),
    ]
  );

  const playerVideo = createVaultDomEl("video", {
    id: "tpWebStreamVideoEl",
    controls: true,
    autoplay: true,
    playsinline: true,
    "webkit-playsinline": "true",
    preload: "auto",
    style: "width:100%;height:100%;max-height:100%;object-fit:contain;background:#000;outline:none",
    src: streamUrl,
  });

  const stage = createVaultDomEl(
    "div",
    {
      style:
        "position:relative;flex:1;min-height:0;width:100%;display:flex;align-items:center;justify-content:center;background:#000;padding:0 var(--tg-safe-right, env(safe-area-inset-right, 0px)) var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)) var(--tg-safe-left, env(safe-area-inset-left, 0px));box-sizing:border-box",
    },
    [
      playerVideo,
      createVaultDomEl("button", {
        type: "button",
        id: "tpWebStreamUnmuteBtn",
        style:
          "display:none;position:absolute;top:16px;left:50%;transform:translateX(-50%);z-index:4;background:rgba(15,23,42,0.92);border:1px solid rgba(56,189,248,0.65);color:#f8fafc;padding:9px 16px;border-radius:10px;cursor:pointer;font-weight:800;font-size:13px;box-shadow:0 12px 28px rgba(0,0,0,0.65)",
        text: "🔇 Stumm gestartet · Tippen für Ton",
      }),
      createVaultDomEl(
        "div",
        {
          id: "tpWebStreamManualPlayOverlay",
          style:
            "display:none;position:absolute;inset:0;z-index:5;background:rgba(2,6,23,0.55);align-items:center;justify-content:center;padding:20px",
        },
        [
          createVaultDomEl("button", {
            type: "button",
            id: "tpWebStreamManualPlayBtn",
            style:
              "background:#0ea5e9;color:#082f49;border:none;border-radius:14px;padding:14px 24px;font-weight:800;font-size:15px;cursor:pointer;box-shadow:0 18px 42px rgba(0,0,0,0.7)",
            text: "▶ Stream bereit · Jetzt abspielen",
          }),
        ]
      ),
    ]
  );

  overlay.append(topBar, stage);
  document.body.appendChild(overlay);
  const videoEl = overlay.querySelector("#tpWebStreamVideoEl") as HTMLVideoElement;
  const closeBtn = overlay.querySelector("#tpWebStreamCloseBtn") as HTMLButtonElement;
  const unmuteBtn = overlay.querySelector("#tpWebStreamUnmuteBtn") as HTMLButtonElement | null;
  const manualPlayOverlay = overlay.querySelector("#tpWebStreamManualPlayOverlay") as HTMLElement | null;
  const manualPlayBtn = overlay.querySelector("#tpWebStreamManualPlayBtn") as HTMLButtonElement | null;
  if (typeof win.invalidateSpatialVisibleFocusablesCache === "function") {
    win.invalidateSpatialVisibleFocusablesCache();
  }
  if (typeof win.syncTelegramBackButtonClient === "function") {
    win.syncTelegramBackButtonClient();
  }
  if (closeBtn && typeof win.jumpSpatialFocus === "function" && typeof win.shouldUseAutoSpatialFocusClient === "function" && win.shouldUseAutoSpatialFocusClient()) {
    setTimeout(() => {
      if (!overlay.isConnected || !win.shouldUseAutoSpatialFocusClient()) return;
      if (manualPlayOverlay && manualPlayOverlay.style.display === "flex" && manualPlayBtn) return;
      if (unmuteBtn && unmuteBtn.style.display === "inline-flex") return;
      win.jumpSpatialFocus(closeBtn, false);
    }, 30);
  }

  let cleanedUp = false;
  let failoverTriggered = false;
  let autoPlayAttemptedMutedFallback = false;
  let userManuallyPaused = false;

  const hideManualPlayOverlay = () => {
    if (manualPlayOverlay) manualPlayOverlay.style.display = "none";
    if (typeof win.invalidateSpatialVisibleFocusablesCache === "function") win.invalidateSpatialVisibleFocusablesCache();
  };
  const showManualPlayOverlay = () => {
    if (cleanedUp || !manualPlayOverlay) return;
    manualPlayOverlay.style.display = "flex";
    if (typeof win.invalidateSpatialVisibleFocusablesCache === "function") win.invalidateSpatialVisibleFocusablesCache();
    if (manualPlayBtn && typeof win.jumpSpatialFocus === "function" && typeof win.shouldUseAutoSpatialFocusClient === "function" && win.shouldUseAutoSpatialFocusClient()) {
      setTimeout(() => {
        if (!cleanedUp && manualPlayBtn.isConnected && win.shouldUseAutoSpatialFocusClient()) win.jumpSpatialFocus(manualPlayBtn, false);
      }, 25);
    }
  };
  const hideUnmutePrompt = () => {
    if (unmuteBtn) unmuteBtn.style.display = "none";
    if (typeof win.invalidateSpatialVisibleFocusablesCache === "function") win.invalidateSpatialVisibleFocusablesCache();
  };
  const showUnmutePrompt = () => {
    if (cleanedUp || !unmuteBtn) return;
    unmuteBtn.style.display = "inline-flex";
    if (typeof win.invalidateSpatialVisibleFocusablesCache === "function") win.invalidateSpatialVisibleFocusablesCache();
    if (typeof win.jumpSpatialFocus === "function" && typeof win.shouldUseAutoSpatialFocusClient === "function" && win.shouldUseAutoSpatialFocusClient()) {
      setTimeout(() => {
        if (!cleanedUp && unmuteBtn.isConnected && win.shouldUseAutoSpatialFocusClient()) win.jumpSpatialFocus(unmuteBtn, false);
      }, 25);
    }
  };

  const attemptAutoPlay = async () => {
    if (cleanedUp || !videoEl || userManuallyPaused || !videoEl.paused) return;
    try {
      await videoEl.play();
      hideManualPlayOverlay();
      if (!videoEl.muted) {
        hideUnmutePrompt();
      }
    } catch (playErr: any) {
      if (cleanedUp) return;
      const errName = String(playErr?.name || "");
      const isAutoplayBlocked =
        errName === "NotAllowedError" ||
        /notallowed|gesture|autoplay|interact/i.test(String(playErr?.message || ""));
      if (!isAutoplayBlocked) return;

      // Browser hat Autoplay mit Ton nach asynchroner Bot-Zustellung blockiert -> Stumm-Autoplay versuchen + 1-Tap-Ton-Banner
      if (!autoPlayAttemptedMutedFallback) {
        autoPlayAttemptedMutedFallback = true;
        const prevMuted = videoEl.muted;
        try {
          videoEl.muted = true;
          await videoEl.play();
          hideManualPlayOverlay();
          showUnmutePrompt();
          return;
        } catch (_mutedErr) {
          videoEl.muted = prevMuted;
        }
      }
      showManualPlayOverlay();
    }
  };

  unmuteBtn?.addEventListener("click", () => {
    if (!videoEl) return;
    videoEl.muted = false;
    hideUnmutePrompt();
    void videoEl.play().catch(() => {});
  });

  manualPlayBtn?.addEventListener("click", () => {
    if (!videoEl) return;
    userManuallyPaused = false;
    videoEl.muted = false;
    hideManualPlayOverlay();
    hideUnmutePrompt();
    void videoEl.play().catch(() => {
      showManualPlayOverlay();
    });
  });

  let networkResumeAttempts = 0;
  let waitingForReconnect = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectOnlineHandler: (() => void) | null = null;
  let savedReconnectPositionSec = 0;

  const onVideoPlaying = () => {
    userManuallyPaused = false;
    networkResumeAttempts = 0;
    hideManualPlayOverlay();
    if (videoEl && !videoEl.muted) {
      hideUnmutePrompt();
    }
  };
  const onVideoPause = () => {
    if (videoEl && videoEl.currentTime > 0 && !videoEl.ended) {
      userManuallyPaused = true;
    }
  };
  const onVideoVolumeChange = () => {
    if (videoEl && !videoEl.muted && videoEl.volume > 0) {
      hideUnmutePrompt();
    }
  };
  videoEl?.addEventListener("playing", onVideoPlaying);
  videoEl?.addEventListener("pause", onVideoPause);
  videoEl?.addEventListener("volumechange", onVideoVolumeChange);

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
        void attemptAutoPlay();
      },
      { once: true }
    );
  }

  // Direktes Autoplay + Fallback nach erstem Puffer-Frame anstoßen
  videoEl?.addEventListener("canplay", () => { void attemptAutoPlay(); }, { once: true });
  void attemptAutoPlay();

  const clearReconnectWaiters = () => {
    waitingForReconnect = false;
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (reconnectOnlineHandler) {
      window.removeEventListener("online", reconnectOnlineHandler);
      reconnectOnlineHandler = null;
    }
  };

  const resumeCurrentSourceAfterNetworkDrop = async () => {
    if (cleanedUp || failoverTriggered || !videoEl) return;
    clearReconnectWaiters();
    showTelePortBanner("Netzwerk wiederhergestellt – setze Stream fort...", "info");
    try {
      await reconnectMtprotoClientForTransportRecovery().catch(() => false);
      if (cleanedUp) return;
      await registerStreamWithServiceWorker(source).catch(() => null);
      if (cleanedUp) return;
      const targetPos = savedReconnectPositionSec;
      if (targetPos > 2) {
        videoEl.addEventListener(
          "loadedmetadata",
          () => {
            try {
              const dur = videoEl.duration;
              if (Number.isFinite(dur) && dur > 10) {
                const clamped = targetPos >= dur - 5 ? 0 : Math.max(0, Math.min(targetPos, dur - 5));
                if (clamped > 2) videoEl.currentTime = clamped;
              } else {
                videoEl.currentTime = targetPos;
              }
            } catch (_e) {}
            void attemptAutoPlay();
          },
          { once: true }
        );
      }
      videoEl.src = `${streamUrl}?r=${Date.now()}`;
      videoEl.load();
      void attemptAutoPlay();
    } catch (_resumeErr) {
      if (!cleanedUp) {
        showTelePortBanner(
          "Wiederverbindung fehlgeschlagen – warte auf stabiles Netzwerk oder bitte erneut abspielen.",
          "warn"
        );
      }
    }
  };

  const onVideoError = () => {
    if (cleanedUp || failoverTriggered) return;
    const mediaErrCode = videoEl?.error?.code || 0;
    const isOfflineNow = typeof navigator !== "undefined" && navigator.onLine === false;
    const isNetworkError = isOfflineNow || mediaErrCode === 2;

    // Bei Netzwerktrennung / MEDIA_ERR_NETWORK NICHT offline alle Backup-Quellen verbrennen,
    // sondern Verbindung halten und bei Reconnect an aktueller Position fortsetzen!
    if (isNetworkError && (isOfflineNow || networkResumeAttempts < 2)) {
      if (waitingForReconnect) return;
      waitingForReconnect = true;
      savedReconnectPositionSec =
        videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 2
          ? Math.floor(videoEl.currentTime)
          : Math.max(savedReconnectPositionSec, Number(payload.resume_position_sec || 0));

      if (isOfflineNow) {
        showTelePortBanner(
          "Netzwerkverbindung unterbrochen – Stream wird automatisch fortgesetzt, sobald du wieder online bist...",
          "warn"
        );
        reconnectOnlineHandler = () => {
          void resumeCurrentSourceAfterNetworkDrop();
        };
        window.addEventListener("online", reconnectOnlineHandler, { once: true });
      } else {
        networkResumeAttempts += 1;
        showTelePortBanner(
          `Netzwerkstörung erkannt – verbinde Stream erneut (Versuch ${networkResumeAttempts}/2)...`,
          "warn"
        );
        reconnectTimer = setTimeout(() => {
          void resumeCurrentSourceAfterNetworkDrop();
        }, 2500);
      }
      return;
    }

    const remainingSources = Array.isArray(payload.sources)
      ? payload.sources.filter((s) => s && s.source_id && s.source_id !== source.source_id)
      : [];
    if (remainingSources.length > 0) {
      failoverTriggered = true;
      clearReconnectWaiters();
      const resumeAtSec =
        videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 2
          ? Math.floor(videoEl.currentTime)
          : Math.max(savedReconnectPositionSec, Number(payload.resume_position_sec || 0));
      showTelePortBanner(
        "Wiedergabefehler / beschädigter Chunk erkannt – wechsle automatisch zur nächsten Quelle...",
        "warn"
      );
      void playWebStream({
        ...payload,
        preferred_source_id: undefined,
        source: remainingSources[0],
        sources: remainingSources.slice(1),
        resume_position_sec: resumeAtSec
      })
        .then((res) => {
          if (!res?.ok) {
            if (!cleanedUp) {
              void closeAndCleanup(true);
            }
            if (res?.error) {
              showTelePortBanner(String(res.error), "error");
            }
          }
        })
        .catch((failErr: any) => {
          if (!cleanedUp) {
            void closeAndCleanup(true);
          }
          showTelePortBanner(
            String(failErr?.message || "Ersatzquelle konnte ebenfalls nicht abgespielt werden."),
            "error"
          );
        });
      return;
    }

    const reason =
      mediaErrCode === 3 || mediaErrCode === 4
        ? "Video-Format oder Stream-Quelle konnte vom Browser nicht nativ dekodiert werden. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen."
        : "Stream-Wiedergabe wurde unterbrochen (Netzwerk/Service-Worker-Fehler oder fehlender Chunk).";
    showTelePortBanner(reason, "error");
  };
  videoEl?.addEventListener("error", onVideoError);

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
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
    clearReconnectWaiters();
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("pagehide", onPageHide);
    videoEl?.removeEventListener("error", onVideoError);
    videoEl?.removeEventListener("playing", onVideoPlaying);
    videoEl?.removeEventListener("pause", onVideoPause);
    videoEl?.removeEventListener("volumechange", onVideoVolumeChange);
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
    if (typeof win.invalidateSpatialVisibleFocusablesCache === "function") {
      win.invalidateSpatialVisibleFocusablesCache();
    }
    if (typeof win.syncTelegramBackButtonClient === "function") {
      win.syncTelegramBackButtonClient();
    }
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
  isIosSafariOrTmaBrowser,
  extractKnownWorkerErrorCode,
  formatTelePortWorkerErrorMessage,
  acquireSingleTabStreamLock,
  releaseSingleTabStreamLock,
  fetchTelePortVaultConfig,
  validateCustomTgApiCredentials,
  getCustomTgApiCredentialMetadata,
  getCustomTgApiCredentials,
  setCustomTgApiCredentials,
  clearCustomTgApiCredentials,
  clearServerVaultConfigCache,
  getTgApiCredentialStatus,
  resetMtprotoSessionForApiCredentialChange,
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
