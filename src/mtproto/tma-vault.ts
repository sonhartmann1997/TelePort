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
let _mtClient: any = null;
const _dcClients = new Map<number, any>();
let _myMtprotoUserId: string = "";
let _cachedBotPeer: { username: string; id: number | string; accessHash?: string; inputPeer?: any } | null = null;
let _activeTabLockHeld = false;
let _releaseTabLockFn: (() => void) | null = null;
let _swBridgeBound = false;

// 60s-Ringpuffer: Map<correlationTag, RingBufferEntry>
const _botMessageRingBuffer = new Map<string, RingBufferEntry>();
const _ringBufferWaiters = new Map<string, Array<(entry: RingBufferEntry) => void>>();

// Aktive Streams & aufgelöste Chunks
const _activeStreamSources = new Map<string, TelePortStreamSource>();
const _resolvedChunksMap = new Map<string, Promise<ResolvedChunkHandle>>();
const _resolvedChunksSync = new Map<string, ResolvedChunkHandle>();
const _activeRangeAbortControllers = new Map<string, AbortController>();

// Kleiner LRU-Cache für 1-MB-aligned MTProto-Blöcke
const _alignedBlockCache = new Map<string, Uint8Array>();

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

  const hasAc3 = !hasEc3 && /\bac-3\b|\bac3\b|\bdolby\b/i.test(lowerMime + " " + rawCodec);
  if (hasAc3) {
    const ac3Support = canPlay('video/mp4; codecs="ac-3"');
    if (!ac3Support) {
      return { playable: false, reason: "ac-3", notice: REQUIRED_APK_NOTICE };
    }
  }

  const hasHevc = /\b(?:hevc|h265|x265|hev1|hvc1)\b/i.test(lowerMime + " " + rawCodec);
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

  if (typeof navigator === "undefined" || !navigator.locks || typeof navigator.locks.request !== "function") {
    _activeTabLockHeld = true;
    return { ok: true };
  }

  return new Promise((resolve) => {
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
async function deriveLocalEmergencyAesKey(): Promise<CryptoKey | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  try {
    const win = window as any;
    const rawSeed =
      (win.TelePortCrypto && typeof win.TelePortCrypto.getEmergencyProfileKeyBytes === "function"
        ? await win.TelePortCrypto.getEmergencyProfileKeyBytes()
        : null) ||
      localStorage.getItem("tp_v1_device_id") ||
      navigator.userAgent ||
      "teleport-v1-local-vault";

    const seedBytes =
      rawSeed instanceof Uint8Array
        ? rawSeed
        : new TextEncoder().encode(String(rawSeed) + "|tp-v1-emergency-vault-config");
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
    const win = window as any;
    if (win.TelePortCrypto && typeof win.TelePortCrypto.getEmergencyVaultConfig === "function") {
      const extCfg = await win.TelePortCrypto.getEmergencyVaultConfig();
      if (extCfg && extCfg.api_id && extCfg.api_hash) {
        return {
          api_id: Number(extCfg.api_id),
          api_hash: String(extCfg.api_hash).trim(),
          active_bot_username: String(extCfg.active_bot_username || extCfg.bot_username || "").replace(/^@/, "").trim(),
          serverless_direct_mode: true
        };
      }
    }

    const rawB64 = localStorage.getItem(EMERGENCY_PROFILE_STORAGE_KEY);
    if (!rawB64) return null;
    const key = await deriveLocalEmergencyAesKey();
    if (!key) return null;
    const stdB64 = rawB64.replace(/-/g, "+").replace(/_/g, "/");
    const pad = (4 - (stdB64.length % 4)) % 4;
    const bin = atob(stdB64 + "=".repeat(pad));
    if (bin.length <= 12) return null;
    const raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i) & 0xff;
    const iv = raw.subarray(0, 12);
    const cipher = raw.subarray(12);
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
  } catch (_e) {}
  return null;
}

function buildAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  try {
    const win = window as any;
    const token =
      win.__TMA_SESSION_TOKEN__ ||
      localStorage.getItem("tp_v1_session_token") ||
      localStorage.getItem("tma_session_token") ||
      "";
    if (token) headers["Authorization"] = "Bearer " + token;
    const initData = win.Telegram?.WebApp?.initData || "";
    if (initData) headers["X-Telegram-Init-Data"] = initData;
  } catch (_e) {}
  return headers;
}

export async function fetchTelePortVaultConfig(): Promise<TelePortVaultConfig> {
  if (_vaultConfig && _vaultConfig.api_id > 0 && _vaultConfig.api_hash) {
    return _vaultConfig;
  }

  // 1. Primär: Nach Auth dynamisch von GET /api/tma/vault/config abrufen
  try {
    const win = window as any;
    const res =
      typeof win.apiFetchJson === "function"
        ? await win.apiFetchJson("/api/tma/vault/config", { method: "GET", headers: buildAuthHeaders() })
        : await fetch("/api/tma/vault/config", {
            method: "GET",
            headers: buildAuthHeaders(),
            credentials: "same-origin"
          }).then((r) => (r.ok ? r.json() : null));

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
      await saveEmergencyVaultProfileEncrypted(_vaultConfig);
      return _vaultConfig;
    }
  } catch (_netErr) {
    // Worker offline oder lokaler 0-Worker-Betrieb -> Weiter zu Notfall-Profil
  }

  // 2. Fallback: Lokal verschlüsselt hinterlegtes Notfall-Profil (0-Worker-Direktmodus)
  const emergencyCfg = await loadEmergencyVaultProfileDecrypted();
  if (emergencyCfg && emergencyCfg.api_id > 0 && emergencyCfg.api_hash) {
    _vaultConfig = emergencyCfg;
    return _vaultConfig;
  }

  // 3. Interaktive Notfall-Eingabe falls GUI komplett lokal ohne Worker & ohne gespeichertes Profil gestartet wird
  const manualCfg = await promptEmergencyVaultConfigModalIfNeeded();
  if (manualCfg) {
    _vaultConfig = manualCfg;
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
  for (const [tag, entry] of _botMessageRingBuffer.entries()) {
    if (entry.receivedAt < cutoff) {
      _botMessageRingBuffer.delete(tag);
    }
  }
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
  const media = raw?.media || msg?.media || msg?.document || msg?.video || msg?.audio;
  const doc =
    media?.document ||
    raw?.document ||
    msg?.document ||
    msg?.video?.document ||
    (media?._ === "messageMediaDocument" ? media.document : null) ||
    (media?.id && media?.access_hash ? media : null);

  if (doc && (doc.id !== undefined || doc.file_id !== undefined)) {
    const id = doc.id ?? doc.documentId;
    const accessHash = doc.access_hash ?? doc.accessHash;
    const fileRef = toBytesUint8(doc.file_reference ?? doc.fileReference ?? new Uint8Array(0));
    const dcId = Number(doc.dc_id ?? doc.dcId ?? 2) || 2;
    const size = Number(doc.size ?? doc.fileSize ?? 0) || 0;
    const mimeType = String(doc.mime_type ?? doc.mimeType ?? "video/mp4");
    if (id !== undefined && accessHash !== undefined) {
      return { id, accessHash, fileReference: fileRef, dcId, size, mimeType };
    }
  }
  return null;
}

function recordIncomingMessageInRingBuffer(msg: any, rawMsg?: any): RingBufferEntry | null {
  pruneRingBuffer();
  const correlationTag = extractCorrelationTagFromMessage(msg, rawMsg);
  if (!correlationTag) return null;

  const localMsgId = Number(msg?.id ?? msg?.messageId ?? rawMsg?.id ?? 0);
  if (!(localMsgId > 0)) return null;

  const chatId =
    msg?.chat?.id ??
    msg?.chatId ??
    rawMsg?.peer_id?.user_id ??
    rawMsg?.peer_id?.channel_id ??
    rawMsg?.peer_id?.chat_id ??
    "";

  const fileLocation = extractDocumentLocationFromMessage(msg, rawMsg);
  const entry: RingBufferEntry = {
    correlationTag,
    localMsgId,
    chatId,
    message: msg,
    rawMessage: rawMsg || msg,
    fileLocation,
    receivedAt: Date.now()
  };

  _botMessageRingBuffer.set(correlationTag, entry);

  const waiters = _ringBufferWaiters.get(correlationTag);
  if (waiters && waiters.length > 0) {
    _ringBufferWaiters.delete(correlationTag);
    for (const resolve of waiters) {
      try {
        resolve(entry);
      } catch (_e) {}
    }
  }
  return entry;
}

function waitForCorrelationTagInRingBuffer(correlationTag: string, timeoutMs = 2400): Promise<RingBufferEntry | null> {
  pruneRingBuffer();
  const existing = _botMessageRingBuffer.get(correlationTag);
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      const list = _ringBufferWaiters.get(correlationTag);
      if (list) {
        const idx = list.indexOf(onHit);
        if (idx !== -1) list.splice(idx, 1);
        if (list.length === 0) _ringBufferWaiters.delete(correlationTag);
      }
      resolve(_botMessageRingBuffer.get(correlationTag) || null);
    }, timeoutMs);

    const onHit = (entry: RingBufferEntry) => {
      clearTimeout(timer);
      resolve(entry);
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
      client.on("message", (ctx: any) => {
        const msg = ctx?.message || ctx?.msg || ctx;
        recordIncomingMessageInRingBuffer(msg, msg?._raw || ctx?.update?.message);
      });

      // Raw Update Listener (prüft rawMessage.message auf Präfix "tp:")
      client.on("update", (upd: any) => {
        const rawCandidate = upd?.update?.message || upd?.message || (upd?._ === "updateNewMessage" ? upd.message : null);
        if (rawCandidate) {
          recordIncomingMessageInRingBuffer(rawCandidate, rawCandidate);
        }
      });
    }
  } catch (_e) {}
}

async function checkMtkrutoAuthorized(client: any): Promise<{ authorized: boolean; userId: string }> {
  try {
    if (typeof client.getMe === "function") {
      const me = await client.getMe();
      if (me && me.id) {
        return { authorized: true, userId: String(me.id) };
      }
    }
    if (typeof client.invoke === "function") {
      const users = await client.invoke({
        _: "users.getUsers",
        id: [{ _: "inputUserSelf" }]
      });
      const selfUser = Array.isArray(users) ? users[0] : users;
      if (selfUser && selfUser.id) {
        return { authorized: true, userId: String(selfUser.id) };
      }
    }
  } catch (_e) {}
  return { authorized: false, userId: "" };
}

export async function ensureMtprotoClientConnectedAndAuthorized(): Promise<{
  client: any;
  myMtprotoUserId: string;
  config: TelePortVaultConfig;
}> {
  const cfg = await fetchTelePortVaultConfig();

  if (!_mtClient) {
    _mtClient = createMtkrutoClientInstance(cfg.api_id, cfg.api_hash, "main");
    bindRingBufferListenersToClient(_mtClient);
  }

  if (typeof _mtClient.connect === "function" && !_mtClient.__tpConnected) {
    await _mtClient.connect();
    _mtClient.__tpConnected = true;
  }

  const authState = await checkMtkrutoAuthorized(_mtClient);
  if (authState.authorized && authState.userId) {
    _myMtprotoUserId = authState.userId;
    return { client: _mtClient, myMtprotoUserId: _myMtprotoUserId, config: cfg };
  }

  // Noch nicht eingeloggt -> Schlanken, einmaligen MTProto-User-Login-Dialog öffnen
  const loggedInUserId = await runInteractiveMtprotoLoginDialog(_mtClient, cfg);
  _myMtprotoUserId = loggedInUserId;
  return { client: _mtClient, myMtprotoUserId: _myMtprotoUserId, config: cfg };
}

// ============================================================================
// 6. DELIVERY-BOT PEER AUFLÖSEN & LOKAL CACHEN + 10-NACHRICHTEN-FALLBACK
// ============================================================================
async function resolveAndCacheDeliveryBotPeer(client: any, botUsername: string): Promise<any> {
  const cleanUser = String(botUsername || "").replace(/^@/, "").trim();
  if (!cleanUser) {
    throw new Error("Kein active_bot_username für Bot-Bridge konfiguriert.");
  }

  if (_cachedBotPeer && _cachedBotPeer.username.toLowerCase() === cleanUser.toLowerCase()) {
    return _cachedBotPeer;
  }

  try {
    const rawCached = localStorage.getItem(BOT_PEER_CACHE_STORAGE_KEY);
    if (rawCached) {
      const parsed = JSON.parse(rawCached);
      if (parsed && String(parsed.username || "").toLowerCase() === cleanUser.toLowerCase() && parsed.id) {
        _cachedBotPeer = parsed;
        return _cachedBotPeer;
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
      const userObj = Array.isArray(res?.users) ? res.users[0] : null;
      if (userObj && userObj.id) {
        resolvedId = userObj.id;
        resolvedAccessHash = String(userObj.access_hash ?? "");
        inputPeer = {
          _: "inputPeerUser",
          user_id: userObj.id,
          access_hash: userObj.access_hash
        };
      }
    } else if (typeof client.getChat === "function") {
      const chat = await client.getChat(cleanUser);
      if (chat && chat.id) {
        resolvedId = chat.id;
      }
    }
  } catch (_e) {}

  _cachedBotPeer = {
    username: cleanUser,
    id: resolvedId,
    accessHash: resolvedAccessHash,
    inputPeer
  };

  try {
    localStorage.setItem(
      BOT_PEER_CACHE_STORAGE_KEY,
      JSON.stringify({
        username: cleanUser,
        id: String(resolvedId),
        accessHash: resolvedAccessHash
      })
    );
  } catch (_e) {}

  return _cachedBotPeer;
}

async function scanLast10BotMessagesForTag(
  client: any,
  botPeer: { username: string; id: number | string; accessHash?: string; inputPeer?: any },
  correlationTag: string
): Promise<RingBufferEntry | null> {
  // Fallback laut Vertrag: letzte 10 Nachrichten im Bot-Chat abrufen
  try {
    if (typeof client.getHistory === "function") {
      const history = await client.getHistory(botPeer.id || botPeer.username, { limit: 10 });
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
      const peer =
        botPeer.inputPeer ||
        (botPeer.accessHash
          ? {
              _: "inputPeerUser",
              user_id: BigInt(botPeer.id),
              access_hash: BigInt(botPeer.accessHash)
            }
          : botPeer.username);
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
  } catch (_e) {}

  return _botMessageRingBuffer.get(correlationTag) || null;
}

async function reloadMessageByLocalMsgId(
  client: any,
  mode: "bot_bridge" | "direct_mtproto",
  peerChatId: string | number,
  localMsgId: number
): Promise<{ message: any; rawMessage: any; location: InputDocumentLocationInfo }> {
  // Ausschließlich über die eigene localMsgId (bzw. Kanal-Message-ID bei direct_mtproto) nachladen!
  if (typeof client.getMessages === "function") {
    try {
      const msgs = await client.getMessages(peerChatId, [localMsgId]);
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
        if (typeof client.getInputPeer === "function") {
          const ip = await client.getInputPeer(peerChatId);
          if (ip) inputChannel = ip;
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

async function cleanupBotBridgeMessageByLocalMsgId(
  client: any,
  peerChatId: string | number,
  localMsgId: number
): Promise<void> {
  if (!(localMsgId > 0)) return;
  try {
    if (typeof client.deleteMessages === "function") {
      await client.deleteMessages(peerChatId, [localMsgId], { revoke: true });
      return;
    }
  } catch (_e) {}

  try {
    if (typeof client.invoke === "function") {
      await client.invoke({
        _: "messages.deleteMessages",
        revoke: true,
        id: [Number(localMsgId)]
      });
    }
  } catch (_e) {}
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

export async function ensureChunkMessageResolved(
  sourceId: string,
  chunkIndex: number,
  uri: string
): Promise<ResolvedChunkHandle> {
  const cacheKey = `${sourceId}::${chunkIndex}`;
  const existingPromise = _resolvedChunksMap.get(cacheKey);
  if (existingPromise) return existingPromise;

  const promise = (async (): Promise<ResolvedChunkHandle> => {
    const { client, myMtprotoUserId, config } = await ensureMtprotoClientConnectedAndAuthorized();
    const { sourceChatId, sourceMessageId } = parseTelegramChunkUri(uri);
    const streamSource = _activeStreamSources.get(sourceId);
    const preferDirectMode =
      Boolean(config.serverless_direct_mode) || streamSource?.delivery_mode === "direct_mtproto";

    // Falls GUI lokal komplett ohne Worker läuft -> sofort 0-Worker-Direkt-Fallback
    if (preferDirectMode && sourceChatId.startsWith("-100")) {
      const directHandle = await resolveChunkViaDirectMtprotoChannel(
        client,
        sourceId,
        chunkIndex,
        uri,
        sourceChatId,
        sourceMessageId
      );
      _resolvedChunksSync.set(cacheKey, directHandle);
      return directHandle;
    }

    // Normalbetrieb: POST /api/stream/request-chunk an Worker senden
    let workerResponse: any = null;
    try {
      const win = window as any;
      const bodyPayload = {
        source_id: sourceId,
        chunk_index: chunkIndex,
        source_chat_id: sourceChatId,
        source_message_id: sourceMessageId,
        target_chat_id: myMtprotoUserId
      };
      if (typeof win.apiFetchJson === "function") {
        workerResponse = await win.apiFetchJson("/api/stream/request-chunk", {
          method: "POST",
          headers: { ...buildAuthHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify(bodyPayload)
        });
      } else {
        const httpRes = await fetch("/api/stream/request-chunk", {
          method: "POST",
          headers: { ...buildAuthHeaders(), "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(bodyPayload)
        });
        if (httpRes.ok) {
          workerResponse = await httpRes.json();
        }
      }
    } catch (_workerOfflineErr) {
      workerResponse = null;
    }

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
        _resolvedChunksSync.set(cacheKey, directHandle);
        return directHandle;
      } catch (_directErr) {
        // Falls kein direkter Kanal-Lesezugriff besteht, ursprünglichen Fehler werfen
      }
    }

    if (!workerResponse || !workerResponse.ok || !workerResponse.correlation_tag) {
      throw new Error(workerResponse?.error || "POST /api/stream/request-chunk fehlgeschlagen.");
    }

    const correlationTag = String(workerResponse.correlation_tag).trim();
    const botUsername = String(workerResponse.bot_username || config.active_bot_username || "")
      .replace(/^@/, "")
      .trim();
    const botPeer = await resolveAndCacheDeliveryBotPeer(client, botUsername);

    // 1. ZUERST im 60-Sekunden-Ringpuffer nach correlation_tag schauen!
    let ringHit = await waitForCorrelationTagInRingBuffer(correlationTag, 2200);

    // 2. Fallback: letzte 10 Nachrichten im Bot-Chat abrufen
    if (!ringHit) {
      ringHit = await scanLast10BotMessagesForTag(client, botPeer, correlationTag);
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

  const { client, config } = await ensureMtprotoClientConnectedAndAuthorized();

  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const activeClient = _dcClients.get(handle.location.dcId) || client;
    try {
      const inputLocation = {
        _: "inputDocumentFileLocation",
        id: BigInt(handle.location.id),
        access_hash: BigInt(handle.location.accessHash),
        file_reference: handle.location.fileReference,
        thumb_size: ""
      };

      const res = await activeClient.invoke({
        _: "upload.getFile",
        location: inputLocation,
        offset: BigInt(alignedOffset),
        limit: Number(limit),
        precise: true,
        cdn_supported: false
      });

      const rawBytes = toBytesUint8(res?.bytes ?? res);
      putBlockCache(blockCacheKey, rawBytes);
      return rawBytes;
    } catch (err: any) {
      const errMsg = String(err?.error_message || err?.message || err || "");

      // Automatische Heilung #1: FILE_REFERENCE_EXPIRED -> Nachricht frisch über eigene localMsgId nachladen!
      if (/FILE_REFERENCE_(?:EXPIRED|INVALID|EMPTY)/i.test(errMsg)) {
        const refreshed = await reloadMessageByLocalMsgId(
          client,
          handle.mode,
          handle.peerChatId,
          handle.localMsgId
        );
        handle.location = refreshed.location;
        continue;
      }

      // Automatische Heilung #2: DC-Wechsel (FILE_MIGRATE_X)
      const migrateMatch = errMsg.match(/FILE_MIGRATE_(\d+)/i);
      if (migrateMatch && migrateMatch[1]) {
        const newDcId = parseInt(migrateMatch[1], 10);
        if (newDcId > 0) {
          handle.location.dcId = newDcId;
          if (!_dcClients.has(newDcId)) {
            try {
              if (typeof client.setDc === "function") {
                const subClient = createMtkrutoClientInstance(config.api_id, config.api_hash, `dc${newDcId}`);
                await subClient.setDc(newDcId);
                await subClient.connect();
                _dcClients.set(newDcId, subClient);
              }
            } catch (_dcErr) {}
          }
          continue;
        }
      }

      // Flood-Wait-Behandlung (FLOOD_WAIT_X)
      const floodMatch = errMsg.match(/FLOOD_WAIT_(\d+)/i);
      if (floodMatch && floodMatch[1]) {
        const waitSec = Math.min(15, Math.max(1, parseInt(floodMatch[1], 10)));
        await new Promise((r) => setTimeout(r, waitSec * 1000));
        continue;
      }

      if (attempt === 2) throw err;
    }
  }

  throw new Error("upload.getFile nach 3 Versuchen fehlgeschlagen.");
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

  // Hintergrund-Preload von Chunk k+1 (Nachricht auflösen + ersten 512 KB Block vorwärmen)
  ensureChunkMessageResolved(sourceId, nextChunkIndex, nextChunk.uri)
    .then((nextHandle) => {
      const preloadLen = Math.min(DEFAULT_SLICE_LIMIT, Number(nextChunk.size) || DEFAULT_SLICE_LIMIT);
      if (preloadLen >= ALIGN_4K && nextChunk.size >= DEFAULT_SLICE_LIMIT) {
        return executeSingleAlignedUploadGetFile(nextHandle, 0, DEFAULT_SLICE_LIMIT).catch(() => {});
      }
    })
    .catch(() => {});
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

  const abortCtrl = new AbortController();
  _activeRangeAbortControllers.set(requestId, abortCtrl);

  try {
    const handle = await ensureChunkMessageResolved(sourceId, chunkIndex, uri);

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
        replyPort.postMessage(source ? { ok: true, source } : { error: "Stream meta not found" });
      }
      return;
    }

    // 2. Abbruch eines laufenden Chunk-Range-Downloads
    if (data.type === "TP_ABORT_CHUNK_RANGE") {
      const reqId = String(data.requestId || "").trim();
      const ctrl = _activeRangeAbortControllers.get(reqId);
      if (ctrl) {
        _activeRangeAbortControllers.delete(reqId);
        try {
          ctrl.abort();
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
        // Copy into standalone ArrayBuffer for zero-copy transferable postMessage
        const copyBuf = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
        replyPort.postMessage({ ok: true, buffer: copyBuf }, [copyBuf]);
      } catch (err: any) {
        const isAborted = err && err.name === "AbortError";
        replyPort.postMessage({
          ok: false,
          aborted: isAborted,
          error: String(err?.message || "MTProto Chunk-Download fehlgeschlagen")
        });
      }
    }
  });
}

async function registerStreamWithServiceWorker(source: TelePortStreamSource): Promise<void> {
  _activeStreamSources.set(source.source_id, source);
  bindServiceWorkerStreamBridge();

  if (typeof navigator === "undefined" || !navigator.serviceWorker) return;
  const reg = await navigator.serviceWorker.ready.catch(() => null);
  const sw = navigator.serviceWorker.controller || reg?.active;
  if (!sw) return;

  await new Promise<void>((resolve) => {
    const chan = new MessageChannel();
    const timer = setTimeout(() => {
      try {
        chan.port1.close();
      } catch (_e) {}
      resolve();
    }, 1500);
    chan.port1.onmessage = () => {
      clearTimeout(timer);
      try {
        chan.port1.close();
      } catch (_e) {}
      resolve();
    };
    try {
      sw.postMessage(
        {
          type: "TP_REGISTER_STREAM",
          streamId: source.source_id,
          source
        },
        [chan.port2]
      );
    } catch (_e) {
      clearTimeout(timer);
      resolve();
    }
  });
}

export async function unregisterStreamAndCleanupBotMessages(sourceId: string): Promise<void> {
  const source = _activeStreamSources.get(sourceId);
  _activeStreamSources.delete(sourceId);

  // Alle im Bot-Chat zugestellten Chunks dieses Streams sauber mit eigener localMsgId & revoke: true aufräumen!
  if (_mtClient) {
    const toCleanup: ResolvedChunkHandle[] = [];
    for (const [key, handle] of _resolvedChunksSync.entries()) {
      if (handle.sourceId === sourceId) {
        _resolvedChunksSync.delete(key);
        _resolvedChunksMap.delete(key);
        if (handle.mode === "bot_bridge" && handle.localMsgId > 0) {
          toCleanup.push(handle);
        }
      }
    }
    for (const h of toCleanup) {
      await cleanupBotBridgeMessageByLocalMsgId(_mtClient, h.peerChatId, h.localMsgId);
    }
  }

  try {
    const sw = navigator.serviceWorker?.controller;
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
  if (typeof win.showHudToast === "function") {
    win.showHudToast((level === "error" ? "❌ " : "⚠️ ") + message);
  }
  if (typeof document === "undefined") return;

  let banner = document.getElementById("tpVaultGlobalBanner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "tpVaultGlobalBanner";
    banner.style.cssText =
      "position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:999999;max-width:92vw;width:540px;" +
      "background:rgba(15,23,42,0.97);border:1px solid rgba(245,158,11,0.75);color:#f8fafc;padding:12px 16px;" +
      "border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:13px;font-weight:700;";
    document.body.appendChild(banner);
  }
  banner.innerHTML =
    `<span>⚠️ ${escapeHtml(message)}</span>` +
    `<button type="button" style="background:rgba(255,255,255,0.12);border:none;color:#fff;padding:4px 10px;border-radius:8px;cursor:pointer;font-weight:700" onclick="this.parentElement.remove()">OK</button>`;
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
        <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px">
          <input id="tpEmergApiIdInp" type="number" placeholder="Telegram api_id" style="background:#1e293b;border:1px solid #334155;color:#fff;padding:8px 10px;border-radius:8px;font-size:13px" />
          <input id="tpEmergApiHashInp" type="password" placeholder="Telegram api_hash" style="background:#1e293b;border:1px solid #334155;color:#fff;padding:8px 10px;border-radius:8px;font-size:13px" />
          <input id="tpEmergBotUserInp" type="text" placeholder="Delivery-Bot @username (optional bei Direkt-Kanal)" style="background:#1e293b;border:1px solid #334155;color:#fff;padding:8px 10px;border-radius:8px;font-size:13px" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" id="tpEmergCancelBtn" style="background:#1e293b;border:1px solid #475569;color:#cbd5e1;padding:7px 14px;border-radius:8px;cursor:pointer;font-size:12.5px">Abbrechen</button>
          <button type="button" id="tpEmergSaveBtn" style="background:#0284c7;border:none;color:#fff;padding:7px 14px;border-radius:8px;cursor:pointer;font-weight:700;font-size:12.5px">Verschlüsselt speichern</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector("#tpEmergCancelBtn")?.addEventListener("click", () => {
      overlay.remove();
      resolve(null);
    });
    overlay.querySelector("#tpEmergSaveBtn")?.addEventListener("click", () => {
      const apiId = Number((overlay.querySelector("#tpEmergApiIdInp") as HTMLInputElement)?.value || 0);
      const apiHash = String((overlay.querySelector("#tpEmergApiHashInp") as HTMLInputElement)?.value || "").trim();
      const botUser = String((overlay.querySelector("#tpEmergBotUserInp") as HTMLInputElement)?.value || "")
        .replace(/^@/, "")
        .trim();
      if (!(apiId > 0) || apiHash.length < 16) return;
      overlay.remove();
      resolve({
        api_id: apiId,
        api_hash: apiHash,
        active_bot_username: botUser,
        serverless_direct_mode: true
      });
    });
  });
}

async function runInteractiveMtprotoLoginDialog(client: any, cfg: TelePortVaultConfig): Promise<string> {
  if (typeof document === "undefined") {
    throw new Error("MTProto-Login benötigt eine Browser-Umgebung.");
  }

  return new Promise<string>((resolve, reject) => {
    let qrPollTimer: any = null;
    const cleanupModal = () => {
      if (qrPollTimer) {
        clearInterval(qrPollTimer);
        qrPollTimer = null;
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

    let phoneResolver: ((phone: string) => void) | null = null;
    let codeResolver: ((code: string) => void) | null = null;
    let passwordResolver: ((pw: string) => void) | null = null;
    let startFlowActive = false;

    const setStatus = (msg: string, isErr = false) => {
      if (statusEl) {
        statusEl.style.color = isErr ? "#fb7185" : "#38bdf8";
        statusEl.textContent = msg;
      }
    };

    const finishSuccess = async () => {
      const check = await checkMtkrutoAuthorized(client);
      if (check.authorized && check.userId) {
        cleanupModal();
        resolve(check.userId);
      } else {
        setStatus("Autorisierung abgeschlossen, lese Account-ID...", false);
        cleanupModal();
        resolve("self");
      }
    };

    const ensureInteractiveClientStartFlow = () => {
      if (startFlowActive || typeof client.start !== "function") return;
      startFlowActive = true;
      client
        .start({
          phone: () =>
            new Promise<string>((res) => {
              phoneResolver = res;
            }),
          code: () => {
            phoneBox.style.display = "none";
            qrBox.style.display = "none";
            codeBox.style.display = "block";
            setStatus("📩 Code wurde an deine Telegram-App gesendet.");
            return new Promise<string>((res) => {
              codeResolver = res;
            });
          },
          password: (hint?: string) => {
            codeBox.style.display = "none";
            twoFaBox.style.display = "block";
            const hintLbl = overlay.querySelector("#tp2faHintLabel");
            if (hintLbl && hint) {
              hintLbl.textContent = `2FA-Passwort (Hinweis: ${hint}):`;
            }
            setStatus("🔒 2FA-Passwort erforderlich.");
            return new Promise<string>((res) => {
              passwordResolver = res;
            });
          }
        })
        .then(() => finishSuccess())
        .catch((err: any) => {
          startFlowActive = false;
          setStatus(String(err?.message || "Login fehlgeschlagen – bitte erneut prüfen."), true);
        });
    };

    ensureInteractiveClientStartFlow();

    overlay.querySelector("#tpLoginCloseBtn")?.addEventListener("click", () => {
      cleanupModal();
      reject(new Error("MTProto-Login vom Nutzer abgebrochen."));
    });

    tabPhoneBtn?.addEventListener("click", () => {
      if (qrPollTimer) {
        clearInterval(qrPollTimer);
        qrPollTimer = null;
      }
      tabPhoneBtn.style.background = "#0284c7";
      tabQrBtn.style.background = "#1e293b";
      qrBox.style.display = "none";
      phoneBox.style.display = "block";
    });

    tabQrBtn?.addEventListener("click", async () => {
      tabQrBtn.style.background = "#0284c7";
      tabPhoneBtn.style.background = "#1e293b";
      phoneBox.style.display = "none";
      codeBox.style.display = "none";
      qrBox.style.display = "block";

      const pollQrToken = async () => {
        try {
          const res = await client.invoke({
            _: "auth.exportLoginToken",
            api_id: Number(cfg.api_id),
            api_hash: String(cfg.api_hash),
            except_ids: []
          });
          if (res?._ === "auth.loginTokenSuccess") {
            await finishSuccess();
            return;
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
          const msg = String(err?.error_message || err?.message || "");
          if (msg.includes("SESSION_PASSWORD_NEEDED")) {
            if (qrPollTimer) {
              clearInterval(qrPollTimer);
              qrPollTimer = null;
            }
            qrBox.style.display = "none";
            twoFaBox.style.display = "block";
            setStatus("🔒 Bitte gib dein 2FA-Passwort ein.");
          }
        }
      };

      await pollQrToken();
      if (qrPollTimer) clearInterval(qrPollTimer);
      qrPollTimer = setInterval(pollQrToken, 3000);
    });

    overlay.querySelector("#tpSendCodeBtn")?.addEventListener("click", async () => {
      const phone = String((overlay.querySelector("#tpLoginPhoneInp") as HTMLInputElement)?.value || "").trim();
      if (!phone) {
        setStatus("Bitte gib deine Telefonnummer ein.", true);
        return;
      }
      setStatus("⏳ Sende Code-Anfrage an Telegram...");
      if (phoneResolver) {
        const r = phoneResolver;
        phoneResolver = null;
        r(phone);
      } else if (typeof client.sendCode === "function") {
        try {
          await client.sendCode(phone);
          phoneBox.style.display = "none";
          codeBox.style.display = "block";
          setStatus("📩 Code gesendet.");
        } catch (e: any) {
          setStatus(String(e?.message || "Code-Versand fehlgeschlagen."), true);
        }
      }
    });

    overlay.querySelector("#tpVerifyCodeBtn")?.addEventListener("click", async () => {
      const code = String((overlay.querySelector("#tpLoginCodeInp") as HTMLInputElement)?.value || "").trim();
      if (!code) {
        setStatus("Bitte gib den Telegram-Code ein.", true);
        return;
      }
      setStatus("⏳ Prüfe Code...");
      if (codeResolver) {
        const r = codeResolver;
        codeResolver = null;
        r(code);
      } else if (typeof client.checkCode === "function") {
        try {
          await client.checkCode(code);
          await finishSuccess();
        } catch (e: any) {
          if (String(e?.message || "").includes("PASSWORD")) {
            codeBox.style.display = "none";
            twoFaBox.style.display = "block";
            setStatus("🔒 2FA-Passwort erforderlich.");
          } else {
            setStatus(String(e?.message || "Ungültiger Code."), true);
          }
        }
      }
    });

    overlay.querySelector("#tpVerify2faBtn")?.addEventListener("click", async () => {
      const pw = String((overlay.querySelector("#tpLogin2faInp") as HTMLInputElement)?.value || "");
      if (!pw) {
        setStatus("Bitte gib dein 2FA-Passwort ein.", true);
        return;
      }
      setStatus("⏳ Prüfe 2FA-Passwort...");
      if (passwordResolver) {
        const r = passwordResolver;
        passwordResolver = null;
        r(pw);
      } else if (typeof client.checkPassword === "function") {
        try {
          await client.checkPassword(pw);
          await finishSuccess();
        } catch (e: any) {
          setStatus(String(e?.message || "Falsches 2FA-Passwort."), true);
        }
      }
    });
  });
}

// ============================================================================
// 12. HAUPT-EINSTIEGSPUNKT FÜR BROWSER-STREAM-START (`playWebStream`)
// ============================================================================
export async function playWebStream(payload: {
  source: TelePortStreamSource;
  title?: string;
  episode_title?: string;
  media_id?: string;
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

  const source = payload?.source;
  if (!source || !source.source_id || !Array.isArray(source.chunks) || source.chunks.length === 0) {
    return { ok: false, error: "Ungültiges Stream-Source-Manifest." };
  }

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

  // 3. MTProto-Client verbinden & ggf. einmaligen Login-Dialog öffnen
  await ensureMtprotoClientConnectedAndAuthorized();

  // 4. Stream-Metadaten bei sw.js registrieren (/__tp_stream/<source_id>)
  await registerStreamWithServiceWorker(source);

  // 5. Ersten Chunk (Chunk 0) vorab auflösen und In-App-<video>-Player öffnen
  await ensureChunkMessageResolved(source.source_id, 0, source.chunks[0].uri);
  openInAppWebStreamPlayerOverlay(payload);

  return { ok: true };
}

function openInAppWebStreamPlayerOverlay(payload: {
  source: TelePortStreamSource;
  title?: string;
  episode_title?: string;
  media_id?: string;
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
          videoEl.currentTime = Number(payload.resume_position_sec);
        } catch (_e) {}
      },
      { once: true }
    );
  }

  let detachTracking: (() => void) | null = null;
  if (
    videoEl &&
    win.TelePortCatalog &&
    typeof win.TelePortCatalog.attachVideoElementTracking === "function"
  ) {
    try {
      detachTracking = win.TelePortCatalog.attachVideoElementTracking(videoEl, {
        media_id: String(payload.media_id || ""),
        season: Number(payload.season || 0),
        episode: Number(payload.episode || 0),
        title: String(payload.title || ""),
        episode_title: String(payload.episode_title || "")
      });
    } catch (_e) {}
  }

  const closeAndCleanup = () => {
    try {
      if (detachTracking) {
        detachTracking();
        detachTracking = null;
      }
      if (videoEl) {
        const pos = Math.floor(videoEl.currentTime || 0);
        const dur = Math.floor(videoEl.duration || 0);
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
    unregisterStreamAndCleanupBotMessages(source.source_id).catch(() => {});
    releaseSingleTabStreamLock();

    if (typeof win.__restoreLastFocus === "function") {
      try {
        win.__restoreLastFocus();
      } catch (_e) {}
    }
  };

  closeBtn?.addEventListener("click", closeAndCleanup);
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
