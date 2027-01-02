const CACHE_NAME = "teleport-v4";
const ASSET_CACHE = "teleport-assets-v1";
const LOGO_CACHE = "teleport-logo-v1";
const STORY_CACHE = "teleport-story-v1";
const MAX_LOGOS = 120;
const MAX_STORIES = 80;
const MAX_ASSETS = 32;
const APP_SHELL_TIMEOUT_MS = 900;
const COLLECTION_SWR_FRESH_MS = 5 * 60 * 1000;
const STREAM_PATH_PREFIX = "/__tp_stream/";
const STREAM_WINDOW_CAP_BYTES = 2 * 1024 * 1024; // 2 MB harter Deckel für offene Ranges oder >4 MB
const STREAM_MAX_EXPLICIT_WINDOW_BYTES = 4 * 1024 * 1024; // 4 MB Obergrenze für geschlossene Range-Fenster
const STREAM_PULL_SLICE_BYTES = 512 * 1024; // 512 KB Streaming-Fenster je ReadableStream-Pull (16-Byte AES-CTR-aligned)
const STREAM_REHYDRATE_TIMEOUT_MS = 1500;
const STREAM_META_TIMEOUT_MS = STREAM_REHYDRATE_TIMEOUT_MS;
const STREAM_CHUNK_TIMEOUT_MS = 30000;
const STREAM_PULL_IDLE_GATE_RELEASE_MS = 45000; // Nach 45s Pause/Idle Gate freigeben, ohne Stream hart abzubrechen
const STREAM_PULL_RETRY_DELAYS_MS = [600, 1500];
const MASK_128 = (1n << 128n) - 1n;

const APP_SHELL = [
  "/app",
  "/favicon.svg",
  "/manifest.json"
];

const _swCacheHandles = Object.create(null);
function getSwCache(name) {
  if (!_swCacheHandles[name]) {
    _swCacheHandles[name] = caches.open(name).catch((err) => {
      _swCacheHandles[name] = null;
      throw err;
    });
  }
  return _swCacheHandles[name];
}

// ============================================================================
// Aktives Stream-Gate (kein hartes skipWaiting/claim während /__tp_stream/*)
// ============================================================================
let _activeStreamCount = 0;
let _skipWaitingRequested = false;
const _zeroStreamWaiters = [];

function notifyZeroActiveStreamsIfNeeded() {
  if (_activeStreamCount > 0) return;
  while (_zeroStreamWaiters.length > 0) {
    const resolve = _zeroStreamWaiters.shift();
    try { resolve(); } catch (_e) {}
  }
  if (_skipWaitingRequested) {
    _skipWaitingRequested = false;
    try { self.skipWaiting(); } catch (_e) {}
  }
}

function waitForZeroActiveStreams() {
  if (_activeStreamCount === 0) return Promise.resolve();
  return new Promise((resolve) => {
    _zeroStreamWaiters.push(resolve);
  });
}

function enterActiveStream() {
  _activeStreamCount += 1;
}

function leaveActiveStream() {
  _activeStreamCount = Math.max(0, _activeStreamCount - 1);
  notifyZeroActiveStreamsIfNeeded();
}

// ============================================================================
// Autarke WebCrypto AES-256-CTR 128-Bit-Big-Endian-Counter-Arithmetik (CONTRACT.md §3)
// ============================================================================
function decodeB64UrlOrHexToBytes(input, expectedBytes) {
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const view = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (expectedBytes && view.byteLength !== expectedBytes) {
      throw new Error("Ungültige Schlüssellänge: erwartet " + expectedBytes + ", erhalten " + view.byteLength);
    }
    return view;
  }
  const raw = String(input || "").trim();
  if (!raw) throw new Error("Leerer Schlüssel-/IV-Parameter für AES-256-CTR");
  if (/^[0-9a-fA-F]+$/.test(raw) && raw.length === expectedBytes * 2) {
    const out = new Uint8Array(expectedBytes);
    for (let i = 0; i < expectedBytes; i++) {
      out[i] = parseInt(raw.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  const b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (b64.length % 4)) % 4;
  const bin = atob(b64 + "=".repeat(padLen));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i) & 0xff;
  }
  if (expectedBytes && out.byteLength !== expectedBytes) {
    out.fill(0);
    throw new Error("Ungültige Schlüssellänge: erwartet " + expectedBytes + ", erhalten " + out.byteLength);
  }
  return out;
}

function bytes16ToBigIntBE(ivBytes16) {
  let val = 0n;
  for (let i = 0; i < 16; i++) {
    val = (val << 8n) | BigInt(ivBytes16[i] & 0xff);
  }
  return val;
}

function bigIntToBytes16BE(counterBigInt) {
  let v = counterBigInt & MASK_128;
  const out = new Uint8Array(16);
  for (let i = 15; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function addBlockIndexToIv16BE(ivBytes16, blockIndexNum) {
  const counterBlock = new Uint8Array(16);
  let carry = blockIndexNum;
  for (let i = 15; i >= 0; i--) {
    if (carry === 0) {
      for (let j = i; j >= 0; j--) {
        counterBlock[j] = ivBytes16[j] & 0xff;
      }
      break;
    }
    const lowByte = carry % 256;
    const sum = (ivBytes16[i] & 0xff) + lowByte;
    counterBlock[i] = sum & 0xff;
    carry = Math.floor(carry / 256) + (sum >= 256 ? 1 : 0);
  }
  return counterBlock;
}

function deriveAes256CtrSeekParams(ivBytes16, globalOffset) {
  const offsetNum = Number(globalOffset);
  if (!Number.isSafeInteger(offsetNum) || offsetNum < 0) {
    throw new RangeError("Ungültiger globalOffset: " + globalOffset);
  }
  const intraBlockSkip = offsetNum % 16;
  const alignedOffset = offsetNum - intraBlockSkip;
  const blockIndexNum = alignedOffset / 16;
  return {
    alignedOffset,
    intraBlockSkip,
    blockIndex: BigInt(blockIndexNum),
    counterBlock: addBlockIndexToIv16BE(ivBytes16, blockIndexNum)
  };
}

async function decryptAes256CtrAlignedSlice(cryptoKey, ivBytes16, alignedCipherBytes, globalOffset, outputByteLength) {
  const { intraBlockSkip, counterBlock } = deriveAes256CtrSeekParams(ivBytes16, globalOffset);
  const cipherView = alignedCipherBytes instanceof Uint8Array
    ? alignedCipherBytes
    : new Uint8Array(alignedCipherBytes);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-CTR", counter: counterBlock, length: 128 },
    cryptoKey,
    cipherView
  );
  const plainView = new Uint8Array(plainBuf);
  const maxAvailable = Math.max(0, plainView.byteLength - intraBlockSkip);
  const wantLen = typeof outputByteLength === "number"
    ? Math.max(0, Math.min(outputByteLength, maxAvailable))
    : maxAvailable;
  if (wantLen === 0) {
    plainView.fill(0);
    return new Uint8Array(0);
  }
  if (intraBlockSkip === 0 && wantLen === plainView.byteLength) {
    return plainView;
  }
  try {
    return plainView.slice(intraBlockSkip, intraBlockSkip + wantLen);
  } finally {
    plainView.fill(0);
  }
}

// Golden Vector Selbsttest gemäß docs/CONTRACT.md §3.2 (Offset 200 MB + 7 Bytes = 209715207)
async function verifyAes256CtrGoldenVectorSw() {
  const globalOffset = 209715207;
  const keyBytes = decodeB64UrlOrHexToBytes("603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4", 32);
  const ivBytes = decodeB64UrlOrHexToBytes("6bc1bee22e409f96e93d7e1172cb172a", 16);
  const expectedCipher = decodeB64UrlOrHexToBytes("6843071f2e72e3d5c9", 9);
  const expectedPlain = decodeB64UrlOrHexToBytes("54454c45504f525431", 9);
  let paddedAlignedCipher = null;
  let plainSlice = null;
  try {
    const { alignedOffset, intraBlockSkip, blockIndex, counterBlock } = deriveAes256CtrSeekParams(ivBytes, globalOffset);
    if (alignedOffset !== 209715200 || intraBlockSkip !== 7 || blockIndex !== 13107200n) {
      throw new Error("Golden-Vector Offset/Counter-Ableitung fehlgeschlagen");
    }
    paddedAlignedCipher = new Uint8Array(intraBlockSkip + expectedCipher.byteLength);
    paddedAlignedCipher.set(expectedCipher, intraBlockSkip);
    const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-CTR" }, false, ["decrypt"]);
    plainSlice = await decryptAes256CtrAlignedSlice(cryptoKey, ivBytes, paddedAlignedCipher, globalOffset, 9);
    if (plainSlice.byteLength !== expectedPlain.byteLength) {
      throw new Error("Golden-Vector Längenfehler");
    }
    for (let i = 0; i < expectedPlain.byteLength; i++) {
      if (plainSlice[i] !== expectedPlain[i]) {
        throw new Error("Golden-Vector Byte-Mismatch an Index " + i);
      }
    }
    return { ok: true, counterBlock };
  } finally {
    keyBytes.fill(0);
    ivBytes.fill(0);
    if (paddedAlignedCipher) paddedAlignedCipher.fill(0);
    if (plainSlice) plainSlice.fill(0);
  }
}

// ============================================================================
// Lifecycle: INSTALL & ACTIVATE mit aktivem Stream-Gate
// ============================================================================
self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      getSwCache(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)),
      verifyAes256CtrGoldenVectorSw()
    ]).then(() => {
      if (self.registration && self.registration.active) {
        return;
      }
      if (_activeStreamCount === 0) {
        return self.skipWaiting();
      }
      _skipWaitingRequested = true;
      return waitForZeroActiveStreams().then(() => self.skipWaiting());
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== ASSET_CACHE && k !== LOGO_CACHE && k !== STORY_CACHE)
          .map((k) => {
            delete _swCacheHandles[k];
            delete _swPutCounts[k];
            return caches.delete(k);
          })
      )
    ).then(() => waitForZeroActiveStreams()).then(() => self.clients.claim())
  );
});

// ============================================================================
// Stream-Metadaten-Map & Safari-sichere Client-Auflösung über 30s-SW-Sleep
// ============================================================================
const _streamMetaMap = new Map();
const _streamMetaEpochMap = new Map();
const _activeStreamHandlesByStreamId = new Map();
const _rehydrateInFlightMap = new Map();

function registerActiveStreamHandle(streamId, handle) {
  if (!streamId || !handle) return;
  let set = _activeStreamHandlesByStreamId.get(streamId);
  if (!set) {
    set = new Set();
    _activeStreamHandlesByStreamId.set(streamId, set);
  }
  set.add(handle);
}

function unregisterActiveStreamHandle(streamId, handle) {
  if (!streamId || !handle) return;
  const set = _activeStreamHandlesByStreamId.get(streamId);
  if (!set) return;
  set.delete(handle);
  if (set.size === 0) {
    _activeStreamHandlesByStreamId.delete(streamId);
  }
}

function abortAllActiveStreamsForId(streamId) {
  if (!streamId) return;
  const set = _activeStreamHandlesByStreamId.get(streamId);
  if (!set || set.size === 0) return;
  const snapshot = Array.from(set);
  _activeStreamHandlesByStreamId.delete(streamId);
  for (const handle of snapshot) {
    try {
      handle.abortAndClose();
    } catch (_e) {}
  }
}

const MAX_STREAM_META_ENTRIES = 32;
const MAX_STREAM_EPOCH_ENTRIES = 256;
const ALLOWED_STREAM_MIME_RE = /^(?:video|audio)\/[a-z0-9][a-z0-9.+-]{0,63}$/i;

function bumpStreamMetaEpoch(streamId) {
  if (!streamId) return 0;
  const next = (_streamMetaEpochMap.get(streamId) || 0) + 1;
  _streamMetaEpochMap.delete(streamId);
  _streamMetaEpochMap.set(streamId, next);
  if (_streamMetaEpochMap.size > MAX_STREAM_EPOCH_ENTRIES) {
    for (const candidateId of _streamMetaEpochMap.keys()) {
      if (candidateId === streamId || _streamMetaMap.has(candidateId)) continue;
      _streamMetaEpochMap.delete(candidateId);
      if (_streamMetaEpochMap.size <= MAX_STREAM_EPOCH_ENTRIES) break;
    }
  }
  return next;
}

function zeroizeStreamMetaSecrets(meta) {
  if (!meta || typeof meta !== "object") return;
  if (meta._ivBytes && typeof meta._ivBytes.fill === "function") {
    meta._ivBytes.fill(0);
  }
  meta._ivBytes = null;
  meta.stream_key = null;
  meta.stream_iv = null;
  meta._cryptoKeyPromise = null;
}

function clearAllStreamMetasAndAbort() {
  const allStreamIds = new Set();
  for (const streamId of _streamMetaMap.keys()) allStreamIds.add(streamId);
  for (const streamId of _activeStreamHandlesByStreamId.keys()) allStreamIds.add(streamId);
  for (const streamId of _rehydrateInFlightMap.keys()) allStreamIds.add(streamId);
  _rehydrateInFlightMap.clear();
  let clearedCount = 0;
  for (const streamId of allStreamIds) {
    bumpStreamMetaEpoch(streamId);
    const meta = _streamMetaMap.get(streamId);
    if (meta) {
      zeroizeStreamMetaSecrets(meta);
      _streamMetaMap.delete(streamId);
      clearedCount++;
    }
    abortAllActiveStreamsForId(streamId);
  }
  return clearedCount;
}

function sanitizeStreamMimeType(rawMime) {
  const clean = String(rawMime || "").split(";")[0].trim().toLowerCase();
  if (!clean || clean === "application/octet-stream") return "video/mp4";
  return ALLOWED_STREAM_MIME_RE.test(clean) ? clean : "video/mp4";
}

function setStreamMetaBounded(streamId, normalized) {
  if (!streamId || !normalized) return;
  if (_streamMetaMap.has(streamId)) {
    const prev = _streamMetaMap.get(streamId);
    if (prev && prev !== normalized) {
      zeroizeStreamMetaSecrets(prev);
    }
    _streamMetaMap.delete(streamId);
  }
  _streamMetaMap.set(streamId, normalized);
  if (_streamMetaMap.size > MAX_STREAM_META_ENTRIES) {
    for (const candidateId of _streamMetaMap.keys()) {
      if (candidateId === streamId) continue;
      const activeHandles = _activeStreamHandlesByStreamId.get(candidateId);
      if (activeHandles && activeHandles.size > 0) continue;
      const evicted = _streamMetaMap.get(candidateId);
      zeroizeStreamMetaSecrets(evicted);
      _streamMetaMap.delete(candidateId);
      if (_streamMetaMap.size <= MAX_STREAM_META_ENTRIES) break;
    }
  }
}

function normalizeStreamMeta(rawMeta) {
  if (!rawMeta || typeof rawMeta !== "object") return null;
  const src = rawMeta.source && typeof rawMeta.source === "object" ? rawMeta.source : rawMeta;
  const rawChunks = Array.isArray(src.chunks) ? src.chunks : [];
  if (rawChunks.length > 4096) {
    throw new Error("Zu viele Chunks in Stream-Metadaten (Limit: 4096)");
  }
  let runningOffset = 0;
  const normalizedChunks = rawChunks.map((c) => {
    const size = Number(c && c.size);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new Error("Ungültige Chunk-Größe in Stream-Metadaten");
    }
    const hasExplicitOffset =
      c && c.offset !== null && c.offset !== undefined && c.offset !== "";
    const parsedOffset = hasExplicitOffset ? Number(c.offset) : runningOffset;
    if (!Number.isSafeInteger(parsedOffset) || parsedOffset < 0) {
      throw new Error("Ungültiger Chunk-Offset in Stream-Metadaten");
    }
    const nextEnd = parsedOffset + size;
    if (!Number.isSafeInteger(nextEnd)) {
      throw new Error("Chunk-Bereich überschreitet sichere Ganzzahlgrenze");
    }
    runningOffset = nextEnd;
    return {
      index: 0,
      uri: String((c && c.uri) || ""),
      size,
      offset: parsedOffset,
      sha256: String((c && c.sha256) || "")
    };
  });
  normalizedChunks.sort((a, b) => a.offset - b.offset);
  let isNonOverlapping = true;
  let prevEnd = 0;
  let computedTotal = 0;
  for (let i = 0; i < normalizedChunks.length; i++) {
    const c = normalizedChunks[i];
    c.index = i;
    if (i > 0 && c.offset < prevEnd) {
      isNonOverlapping = false;
    }
    const cEnd = c.offset + c.size;
    if (cEnd > prevEnd) prevEnd = cEnd;
    if (cEnd > computedTotal) computedTotal = cEnd;
  }
  normalizedChunks._nonOverlappingSorted = isNonOverlapping;
  const hasDeclaredTotal =
    src.total_size !== null && src.total_size !== undefined && src.total_size !== "";
  const declaredTotal = hasDeclaredTotal ? Number(src.total_size) : 0;
  if (hasDeclaredTotal && (!Number.isSafeInteger(declaredTotal) || declaredTotal <= 0)) {
    throw new Error("Ungültige total_size in Stream-Metadaten");
  }
  const totalSize = hasDeclaredTotal ? declaredTotal : computedTotal;
  if (!Number.isSafeInteger(totalSize) || totalSize <= 0) {
    throw new Error("Ungültige Gesamtgröße in Stream-Metadaten");
  }
  const origMimeType = sanitizeStreamMimeType(src.orig_mime_type);
  const rawStreamEnc = src.stream_enc === undefined || src.stream_enc === null ? null : String(src.stream_enc).trim();
  if (
    rawStreamEnc === "aes-256-ctr-v2" ||
    (Array.isArray(src.extents) && src.extents.length > 0 && !src.slab_verified)
  ) {
    throw new Error(
      "UNVERIFIED_SLAB_CTR_V2_FORBIDDEN: aes-256-ctr-v2 darf im Service Worker niemals ohne vollständige Slab-Header- & Slot-Hash-Verifikation entschlüsselt werden."
    );
  }
  if (rawStreamEnc !== null && rawStreamEnc !== "" && rawStreamEnc !== "aes-256-ctr") {
    throw new Error(`Ungültiger stream_enc-Algorithmus im Service Worker: ${rawStreamEnc}`);
  }
  const streamEnc =
    rawStreamEnc === "aes-256-ctr" || (rawStreamEnc === null && Boolean(src.stream_key && src.stream_iv))
      ? "aes-256-ctr"
      : null;
  let ivBytes = null;
  if (streamEnc === "aes-256-ctr") {
    if (!src.stream_key || !src.stream_iv) {
      throw new Error("Fehlender stream_key oder stream_iv für aes-256-ctr");
    }
    ivBytes = decodeB64UrlOrHexToBytes(src.stream_iv, 16);
  }
  return {
    source_id: String(src.source_id || rawMeta.streamId || ""),
    stream_enc: streamEnc,
    stream_key: streamEnc ? src.stream_key : null,
    stream_iv: streamEnc ? src.stream_iv : null,
    orig_mime_type: origMimeType,
    total_size: totalSize,
    chunks: normalizedChunks,
    _cryptoKeyPromise: null,
    _ivBytes: ivBytes,
    _ownerClientId: null
  };
}

function getOrImportStreamCryptoKey(meta) {
  if (!meta || meta.stream_enc !== "aes-256-ctr") return Promise.resolve(null);
  if (!meta._cryptoKeyPromise) {
    const rawKeyMaterial = meta.stream_key;
    meta._cryptoKeyPromise = (async () => {
      const keyBytes = decodeB64UrlOrHexToBytes(rawKeyMaterial, 32);
      try {
        const importedKey = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-CTR" }, false, ["decrypt"]);
        meta.stream_key = null;
        return importedKey;
      } finally {
        keyBytes.fill(0);
      }
    })().catch((err) => {
      meta._cryptoKeyPromise = null;
      throw err;
    });
  }
  return meta._cryptoKeyPromise;
}

self.addEventListener("message", (event) => {
  if (event && event.origin && self.location && self.location.origin && event.origin !== self.location.origin) {
    return;
  }
  const data = event && event.data;
  if (!data || typeof data !== "object") return;

  if (data.type === "TP_SKIP_WAITING") {
    if (_activeStreamCount === 0) {
      self.skipWaiting();
    } else {
      _skipWaitingRequested = true;
    }
    return;
  }

  if (data.type === "TP_CLAIM_CLIENTS") {
    if (_activeStreamCount === 0 && self.clients && typeof self.clients.claim === "function") {
      event.waitUntil(self.clients.claim().catch(() => {}));
    }
    return;
  }

  if (data.type === "TP_REGISTER_STREAM" || data.type === "TP_STREAM_REGISTER") {
    const streamId = String(data.streamId || (data.source && data.source.source_id) || "").trim();
    const validStreamId =
      streamId.length > 0 &&
      streamId.length <= 160 &&
      !streamId.includes("/") &&
      !streamId.includes("\\") &&
      !streamId.includes("..");
    let normalized = null;
    let regError = "";
    try {
      if (!validStreamId) {
        throw new Error("Ungültige streamId");
      }
      normalized = normalizeStreamMeta(data.source || data.meta || data);
      if (normalized && normalized.chunks && normalized.chunks.length > 0 && normalized.total_size > 0) {
        normalized._ownerClientId = (event.source && event.source.id) || null;
        bumpStreamMetaEpoch(streamId);
        setStreamMetaBounded(streamId, normalized);
      } else {
        normalized = null;
        regError = "Ungültige Stream-Metadaten (mindestens 1 Chunk & total_size > 0 erforderlich)";
      }
    } catch (err) {
      normalized = null;
      regError = String((err && err.message) || err || "Stream-Registrierung fehlgeschlagen");
    }
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage({
        ok: Boolean(streamId && normalized),
        streamId,
        error: regError || undefined
      });
    }
    return;
  }

  if (data.type === "TP_UNREGISTER_STREAM" || data.type === "TP_STREAM_UNREGISTER") {
    const streamId = String(data.streamId || "").trim();
    if (streamId) {
      bumpStreamMetaEpoch(streamId);
      const existingMeta = _streamMetaMap.get(streamId);
      if (existingMeta) {
        zeroizeStreamMetaSecrets(existingMeta);
        _streamMetaMap.delete(streamId);
      }
      abortAllActiveStreamsForId(streamId);
    }
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage({ ok: true, streamId });
    }
    return;
  }

  if (data.type === "TP_CLEAR_ALL_STREAMS") {
    const cleared = clearAllStreamMetasAndAbort();
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage({ ok: true, cleared });
    }
    return;
  }

  if (data.type === "TP_CLEAR_UI_CACHE") {
    clearAllStreamMetasAndAbort();
    for (const k of Object.keys(_swCacheHandles)) {
      delete _swCacheHandles[k];
    }
    for (const k of Object.keys(_swPutCounts)) {
      delete _swPutCounts[k];
    }
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(keys.map((k) => {
          delete _swCacheHandles[k];
          delete _swPutCounts[k];
          return caches.delete(k).catch(() => false);
        }))
      ).then(() => {
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ ok: true });
        }
      }).catch((err) => {
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ ok: false, error: String((err && err.message) || err || "Cache-Fehler") });
        }
      })
    );
  }
});

// WICHTIG (WebKit/Safari-Media-Fix): Safari liefert bei <video>-Range-Requests oft event.clientId === "".
// Daher zuerst registrierten Owner-Client des Streams nutzen, sonst fokussierten/sichtbaren Tab bevorzugen.
async function resolveStreamClient(event, streamId) {
  if (event && event.clientId) {
    const exact = await self.clients.get(event.clientId);
    if (exact) return exact;
  }
  if (streamId) {
    const meta = _streamMetaMap.get(streamId);
    if (meta && meta._ownerClientId) {
      const owner = await self.clients.get(meta._ownerClientId);
      if (owner) return owner;
    }
  }
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (!all || all.length === 0) return null;
  return (
    all.find((c) => c.focused) ||
    all.find((c) => c.visibilityState === "visible") ||
    all[0] ||
    null
  );
}

function queryStreamRehydrationFromClient(client, streamId, timeoutMs) {
  const channel = new MessageChannel();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { channel.port1.close(); } catch (_e) {}
      resolve(val);
    };

    const timer = setTimeout(() => {
      finish(null);
    }, timeoutMs);

    channel.port1.onmessage = (msgEvent) => {
      finish((msgEvent && msgEvent.data) || null);
    };

    try {
      client.postMessage(
        { type: "TP_REHYDRATE_STREAM", streamId },
        [channel.port2]
      );
    } catch (_err) {
      finish(null);
    }
  });
}

function tryRegisterRehydratedMeta(streamId, reply, clientId, expectedEpoch) {
  if ((_streamMetaEpochMap.get(streamId) || 0) !== expectedEpoch) {
    return _streamMetaMap.get(streamId) || null;
  }
  if (!reply || reply.error || reply.ok === false) return null;
  const candidate =
    (reply.source && typeof reply.source === "object" ? reply.source : null) ||
    (reply.meta && typeof reply.meta === "object" ? reply.meta : null) ||
    (Array.isArray(reply.chunks) ? reply : null);
  if (!candidate) return null;
  try {
    const normalized = normalizeStreamMeta(candidate);
    if (normalized && normalized.chunks && normalized.chunks.length > 0 && normalized.total_size > 0) {
      if ((_streamMetaEpochMap.get(streamId) || 0) !== expectedEpoch) {
        return _streamMetaMap.get(streamId) || null;
      }
      normalized._ownerClientId = clientId || null;
      setStreamMetaBounded(streamId, normalized);
      return normalized;
    }
  } catch (_normErr) {}
  return null;
}

async function resolveStreamMetaStateless(event, streamId) {
  const cached = _streamMetaMap.get(streamId);
  if (cached) return cached;

  const existingInFlight = _rehydrateInFlightMap.get(streamId);
  if (existingInFlight) {
    return existingInFlight;
  }

  const startEpoch = _streamMetaEpochMap.get(streamId) || 0;
  const rehydratePromise = (async () => {
    const triedIds = new Set();
    const candidates = [];
    const preferred = await resolveStreamClient(event, streamId);
    if ((_streamMetaEpochMap.get(streamId) || 0) !== startEpoch) {
      return _streamMetaMap.get(streamId) || null;
    }
    if (preferred) {
      candidates.push(preferred);
      if (preferred.id) triedIds.add(preferred.id);
    }
    const allWindows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if ((_streamMetaEpochMap.get(streamId) || 0) !== startEpoch) {
      return _streamMetaMap.get(streamId) || null;
    }
    for (const winClient of allWindows) {
      if (winClient && (!winClient.id || !triedIds.has(winClient.id))) {
        candidates.push(winClient);
        if (winClient.id) triedIds.add(winClient.id);
      }
    }
    if (candidates.length === 0) return null;

    // Alle aktiven Window-Clients parallel via TP_REHYDRATE_STREAM (1500ms-Timeout) abfragen,
    // sodass der erste Client mit gültigem RAM-Manifest sofort rehydriert und 404 verhindert.
    return await new Promise((resolve) => {
      let settled = false;
      let pending = candidates.length;
      const done = (meta) => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        resolve(meta || null);
      };

      const hardTimer = setTimeout(() => {
        done(_streamMetaMap.get(streamId) || null);
      }, STREAM_REHYDRATE_TIMEOUT_MS);

      for (const client of candidates) {
        queryStreamRehydrationFromClient(client, streamId, STREAM_REHYDRATE_TIMEOUT_MS).then((reply) => {
          if (settled) return;
          if ((_streamMetaEpochMap.get(streamId) || 0) !== startEpoch) {
            done(_streamMetaMap.get(streamId) || null);
            return;
          }
          const registered = tryRegisterRehydratedMeta(streamId, reply, client.id || null, startEpoch);
          if (registered) {
            done(registered);
            return;
          }
          pending -= 1;
          if (pending <= 0) {
            done(_streamMetaMap.get(streamId) || null);
          }
        }).catch(() => {
          if (settled) return;
          pending -= 1;
          if (pending <= 0) {
            done(_streamMetaMap.get(streamId) || null);
          }
        });
      }
    });
  })();

  _rehydrateInFlightMap.set(streamId, rehydratePromise);
  try {
    return await rehydratePromise;
  } finally {
    if (_rehydrateInFlightMap.get(streamId) === rehydratePromise) {
      _rehydrateInFlightMap.delete(streamId);
    }
  }
}

let _chunkReqSeq = 0;

async function fetchChunkSliceFromClient(event, streamId, meta, span, signal) {
  if (signal && signal.aborted) {
    throw new DOMException("Stream-Request abgebrochen", "AbortError");
  }
  const client = await resolveStreamClient(event, streamId);
  if (signal && signal.aborted) {
    throw new DOMException("Stream-Request abgebrochen", "AbortError");
  }
  if (!client) {
    throw new Error("Kein aktiver Client für MTProto-Chunk-Download gefunden");
  }

  _chunkReqSeq = (_chunkReqSeq + 1) % 9007199254740990;
  const requestId = "tp_chunk_" + Date.now() + "_" + _chunkReqSeq;
  const channel = new MessageChannel();

  return new Promise((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      if (signal && typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", onAbort);
      }
      try { channel.port1.close(); } catch (_e) {}
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        channel.port1.postMessage({ type: "TP_ABORT_CHUNK_RANGE", requestId, streamId });
      } catch (_e) {}
      try {
        client.postMessage({ type: "TP_ABORT_CHUNK_RANGE", requestId, streamId });
      } catch (_e) {}
      cleanup();
      reject(new DOMException("Stream-Request abgebrochen", "AbortError"));
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        client.postMessage({ type: "TP_ABORT_CHUNK_RANGE", requestId, streamId });
      } catch (_e) {}
      cleanup();
      reject(new Error("Timeout beim MTProto-Chunk-Abruf"));
    }, STREAM_CHUNK_TIMEOUT_MS);

    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    channel.port1.onmessage = (msgEvent) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();

      const payload = msgEvent && msgEvent.data;
      if (!payload || payload.error || payload.ok === false) {
        const errMsg = (payload && payload.error) || "Chunk-Download fehlgeschlagen";
        if (payload && payload.aborted) {
          reject(new DOMException(errMsg, "AbortError"));
        } else {
          reject(new Error(errMsg));
        }
        return;
      }

      const rawBuf = payload.buffer || payload.data || payload;
      if (rawBuf instanceof ArrayBuffer) {
        resolve(new Uint8Array(rawBuf));
        return;
      }
      if (ArrayBuffer.isView(rawBuf)) {
        resolve(new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength));
        return;
      }
      reject(new Error("Ungültiges Chunk-Buffer-Format vom Client"));
    };

    try {
      client.postMessage(
        {
          type: "TP_FETCH_CHUNK_RANGE",
          requestId,
          streamId,
          sourceId: meta.source_id || streamId,
          chunkIndex: span.chunkIndex,
          uri: span.chunk.uri,
          chunkOffset: span.chunk.offset,
          chunkSize: span.chunk.size,
          byteOffset: span.chunkLocalOffset,
          byteLength: span.byteLength
        },
        [channel.port2]
      );
    } catch (err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(err);
    }
  });
}

// ============================================================================
// Variable Chunks & Nahtstellen-Zusammensetzung (strikt über chunk.offset & chunk.size)
// ============================================================================
function resolveOverlappingChunkSpans(chunks, readStart, readLength) {
  const readEndExclusive = readStart + readLength;
  const spans = [];
  if (!Array.isArray(chunks) || chunks.length === 0 || !(readLength > 0)) {
    return spans;
  }
  let startIdx = 0;
  if (chunks._nonOverlappingSorted === true && chunks.length >= 16) {
    // O(log N) binary search for the first chunk with (offset + size) > readStart
    let lo = 0;
    let hi = chunks.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const mc = chunks[mid];
      if (Number(mc.offset) + Number(mc.size) <= readStart) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    startIdx = lo;
  }
  for (let i = startIdx; i < chunks.length; i++) {
    const chunk = chunks[i];
    const cStart = Number(chunk.offset);
    const cSize = Number(chunk.size);
    const cEnd = cStart + cSize;
    if (!(cSize > 0)) continue;
    if (cEnd <= readStart) continue;
    if (cStart >= readEndExclusive) break;

    const overlapStart = Math.max(readStart, cStart);
    const overlapEnd = Math.min(readEndExclusive, cEnd);
    if (overlapEnd > overlapStart) {
      spans.push({
        chunkIndex: i,
        chunk,
        chunkLocalOffset: overlapStart - cStart,
        byteLength: overlapEnd - overlapStart,
        destOffset: overlapStart - readStart
      });
    }
  }
  return spans;
}

const STREAM_MAX_CONCURRENT_SEAM_SPANS = 4;

async function assembleRangeAcrossChunks(event, streamId, meta, readStart, readLength, signal) {
  if (readLength <= 0) return new Uint8Array(0);
  const spans = resolveOverlappingChunkSpans(meta.chunks, readStart, readLength);
  if (spans.length === 0) {
    throw new RangeError("Keine passenden Chunks für Offset " + readStart + " (" + readLength + " Bytes)");
  }

  // Zero-Copy-Fastpath wenn der Range vollständig innerhalb eines einzelnen Chunks liegt
  if (spans.length === 1 && spans[0].destOffset === 0 && spans[0].byteLength === readLength) {
    const singleSlice = await fetchChunkSliceFromClient(event, streamId, meta, spans[0], signal);
    return singleSlice.byteLength > readLength ? singleSlice.subarray(0, readLength) : singleSlice;
  }

  // Lückenlose Präfix-Spans vorab ermitteln (Lücke zwischen Chunks niemals mit Null-Bytes füllen)
  const contiguousSpans = [];
  let expectedOffset = 0;
  for (let i = 0; i < spans.length; i++) {
    if (spans[i].destOffset !== expectedOffset) break;
    contiguousSpans.push(spans[i]);
    expectedOffset += spans[i].byteLength;
  }
  if (contiguousSpans.length === 0) {
    return new Uint8Array(0);
  }

  // Nahtlose Zusammensetzung über Chunk-Grenzen (chunk k -> chunk k+1)
  const stitched = new Uint8Array(readLength);
  let coveredBytes = 0;

  if (contiguousSpans.length >= 2 && contiguousSpans.length <= STREAM_MAX_CONCURRENT_SEAM_SPANS) {
    if (signal && signal.aborted) {
      throw new DOMException("Stream-Request abgebrochen", "AbortError");
    }
    const batchController = typeof AbortController === "function" ? new AbortController() : null;
    const onParentAbort = () => {
      try { if (batchController && !batchController.signal.aborted) batchController.abort(); } catch (_e) {}
    };
    if (batchController && signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onParentAbort, { once: true });
    }
    const fetchSignal = batchController ? batchController.signal : signal;
    let parts;
    try {
      parts = await Promise.all(
        contiguousSpans.map((span) =>
          fetchChunkSliceFromClient(event, streamId, meta, span, fetchSignal).catch((err) => {
            if (batchController && !batchController.signal.aborted) {
              try { batchController.abort(); } catch (_e) {}
            }
            throw err;
          })
        )
      );
    } finally {
      if (batchController && signal && typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", onParentAbort);
      }
    }
    for (let i = 0; i < contiguousSpans.length; i++) {
      const span = contiguousSpans[i];
      const part = parts[i];
      const copyLen = Math.min(span.byteLength, part.byteLength, readLength - span.destOffset);
      if (copyLen > 0) {
        stitched.set(part.subarray(0, copyLen), span.destOffset);
        coveredBytes += copyLen;
      }
      // Bei Short-Read / vorzeitigem Chunk-EOF abbrechen, damit kein Null-Byte-Loch vor dem nächsten Chunk entsteht
      if (copyLen < span.byteLength) {
        break;
      }
    }
    return coveredBytes === readLength ? stitched : stitched.subarray(0, coveredBytes);
  }

  for (let i = 0; i < contiguousSpans.length; i++) {
    if (signal && signal.aborted) {
      throw new DOMException("Stream-Request abgebrochen", "AbortError");
    }
    const span = contiguousSpans[i];
    const part = await fetchChunkSliceFromClient(event, streamId, meta, span, signal);
    const copyLen = Math.min(span.byteLength, part.byteLength, readLength - span.destOffset);
    if (copyLen > 0) {
      stitched.set(part.subarray(0, copyLen), span.destOffset);
      coveredBytes += copyLen;
    }
    // Bei Short-Read / vorzeitigem Chunk-EOF abbrechen, damit kein Null-Byte-Loch vor dem nächsten Chunk entsteht
    if (copyLen < span.byteLength) {
      break;
    }
  }
  return coveredBytes === readLength ? stitched : stitched.subarray(0, coveredBytes);
}

// ============================================================================
// Range-Header-Parser mit 2-MB-Fenster-Deckel & Safari-bytes=0-1-Probe
// ============================================================================
function parseStreamByteRange(rangeHeader, totalSize) {
  if (!(totalSize > 0)) return { valid: false };
  const raw = String(rangeHeader || "").trim();

  // Kein Range-Header -> behandle als offene Range ab Byte 0, hart gekappt auf 2 MB
  if (!raw || !raw.toLowerCase().startsWith("bytes=")) {
    const start = 0;
    const end = Math.min(totalSize - 1, STREAM_WINDOW_CAP_BYTES - 1);
    return { valid: true, start, end, length: end - start + 1 };
  }

  const spec = raw.slice(6).split(",")[0].trim();
  const dashIdx = spec.indexOf("-");
  if (dashIdx === -1) return { valid: false };

  const startStr = spec.slice(0, dashIdx).trim();
  const endStr = spec.slice(dashIdx + 1).trim();

  // Suffix-Range (bytes=-N)
  if (startStr === "") {
    if (!/^\d+$/.test(endStr)) return { valid: false };
    const suffixLen = Number(endStr);
    if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) return { valid: false };
    const cappedSuffix = Math.min(totalSize, suffixLen, STREAM_WINDOW_CAP_BYTES);
    const start = Math.max(0, totalSize - cappedSuffix);
    const end = totalSize - 1;
    return { valid: true, start, end, length: end - start + 1 };
  }

  if (!/^\d+$/.test(startStr)) return { valid: false };
  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
    return { valid: false };
  }

  // Offener Range-Request (Range: bytes=N- ohne Ende) -> hart auf 2 MB kappen
  if (endStr === "") {
    const end = Math.min(totalSize - 1, start + STREAM_WINDOW_CAP_BYTES - 1);
    return { valid: true, start, end, length: end - start + 1 };
  }

  if (!/^\d+$/.test(endStr)) return { valid: false };
  const parsedEnd = Number(endStr);
  if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) {
    return { valid: false };
  }

  let end = Math.min(totalSize - 1, parsedEnd);
  const requestedSpan = end - start + 1;

  // Geschlossene Ranges > 4 MB werden ebenfalls hart auf 2 MB gekappt;
  // Safari-Probe bytes=0-1 (2 B), Start-Probe <1 MB sowie 2–4 MB Fenster bleiben exakt erhalten
  if (requestedSpan > STREAM_MAX_EXPLICIT_WINDOW_BYTES) {
    end = Math.min(totalSize - 1, start + STREAM_WINDOW_CAP_BYTES - 1);
  }

  return { valid: true, start, end, length: end - start + 1 };
}

async function fetchAndDecryptStreamSlice(
  event,
  streamId,
  meta,
  cryptoKey,
  sliceStart,
  sliceLen,
  signal,
  ivBytesSnapshot
) {
  if (meta && meta.stream_enc === "aes-256-ctr-v2") {
    throw new Error(
      "UNVERIFIED_SLAB_CTR_V2_FORBIDDEN: aes-256-ctr-v2 erfordert Verify-before-Decrypt über Slab-Header & Slot-Hashes."
    );
  }
  let sliceBytes;
  if (meta.stream_enc === "aes-256-ctr") {
    const effectiveIvBytes = ivBytesSnapshot || (meta && meta._ivBytes);
    if (!effectiveIvBytes || effectiveIvBytes.byteLength !== 16) {
      throw new Error("Fehlender Stream-IV für AES-256-CTR");
    }
    const { alignedOffset, intraBlockSkip } = deriveAes256CtrSeekParams(effectiveIvBytes, sliceStart);
    const alignedReadLength = intraBlockSkip + sliceLen;
    const alignedCipherBytes = await assembleRangeAcrossChunks(
      event,
      streamId,
      meta,
      alignedOffset,
      alignedReadLength,
      signal
    );
    sliceBytes = await decryptAes256CtrAlignedSlice(
      cryptoKey,
      effectiveIvBytes,
      alignedCipherBytes,
      sliceStart,
      sliceLen
    );
  } else if (meta.stream_enc === null) {
    // stream_enc === null -> direkter 1:1-Passthrough ohne WebCrypto-Overhead
    sliceBytes = await assembleRangeAcrossChunks(event, streamId, meta, sliceStart, sliceLen, signal);
  } else {
    throw new Error(`Unbekannter oder unverifizierter stream_enc-Modus: ${String(meta.stream_enc)}`);
  }
  return sliceBytes.byteLength > sliceLen ? sliceBytes.subarray(0, sliceLen) : sliceBytes;
}

function isRetryableStreamPullError(err) {
  if (!err) return false;
  if (err.name === "AbortError" || err instanceof RangeError) return false;
  const msg = String((err && err.message) || err || "").toUpperCase();
  if (
    msg.includes("BOT_CHAT_NOT_STARTED") ||
    msg.includes("CHUNK_SOURCE_MISSING") ||
    msg.includes("HTTP 410") ||
    msg.includes("MESSAGE_NOT_FOUND") ||
    msg.includes("CHANNEL_PRIVATE") ||
    msg.includes("FEHLENDER STREAM") ||
    msg.includes("UNGÜLTIG") ||
    msg.includes("UNVERIFIED_SLAB_CTR_V2_FORBIDDEN")
  ) {
    return false;
  }
  return true;
}

function waitAbortableSwDelay(delayMs, signal) {
  if (signal && signal.aborted) {
    return Promise.reject(new DOMException("Stream-Request abgebrochen", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (signal && typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", onAbort);
      }
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(new DOMException("Stream-Request abgebrochen", "AbortError"));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    }, delayMs);
    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

async function handleTeleportStreamFetch(event, url) {
  const req = event.request;
  const reqSignal = req.signal;
  const noStoreHeaders = {
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox"
  };

  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: {
        ...noStoreHeaders,
        Allow: "GET, HEAD"
      }
    });
  }

  let rawStreamId = "";
  try {
    rawStreamId = decodeURIComponent(url.pathname.slice(STREAM_PATH_PREFIX.length).split("/")[0] || "").trim();
  } catch (_uriErr) {
    return new Response("Malformed streamId", { status: 400, headers: noStoreHeaders });
  }

  if (!rawStreamId) {
    return new Response("Missing streamId", { status: 400, headers: noStoreHeaders });
  }

  enterActiveStream();
  let gateHeld = true;
  let streamClosed = false;
  let transferredToReadableStream = false;
  let idleGateTimer = null;
  let activeController = null;
  let ivBytesSnapshot = null;
  const streamAbortCtrl = new AbortController();

  const clearIdleGateTimer = () => {
    if (idleGateTimer !== null) {
      clearTimeout(idleGateTimer);
      idleGateTimer = null;
    }
  };
  const acquireStreamGateIfNeeded = () => {
    if (streamClosed || gateHeld) return;
    gateHeld = true;
    enterActiveStream();
  };
  const releaseStreamGateIfHeld = () => {
    if (!gateHeld) return;
    gateHeld = false;
    leaveActiveStream();
  };
  const cleanupAbortBridge = () => {
    if (reqSignal && typeof reqSignal.removeEventListener === "function") {
      reqSignal.removeEventListener("abort", onReqAbort);
    }
  };
  const activeStreamHandle = {
    abortAndClose() {
      try {
        streamAbortCtrl.abort();
      } catch (_e) {}
      closeStreamGatePermanently();
      if (activeController) {
        try {
          activeController.close();
        } catch (_e) {}
        activeController = null;
      }
    }
  };
  const closeStreamGatePermanently = () => {
    if (streamClosed) return;
    streamClosed = true;
    clearIdleGateTimer();
    cleanupAbortBridge();
    if (ivBytesSnapshot) {
      try {
        ivBytesSnapshot.fill(0);
      } catch (_zIvErr) {}
      ivBytesSnapshot = null;
    }
    unregisterActiveStreamHandle(rawStreamId, activeStreamHandle);
    releaseStreamGateIfHeld();
  };
  const armIdleGateReleaseTimer = () => {
    clearIdleGateTimer();
    if (streamClosed) return;
    idleGateTimer = setTimeout(() => {
      idleGateTimer = null;
      if (streamClosed) return;
      // Bei Pause/Idle >45s das SW-Update-Gate freigeben; falls der Stream abgemeldet wurde, verwaisten Stream hart schließen.
      if (!_streamMetaMap.has(rawStreamId)) {
        activeStreamHandle.abortAndClose();
      } else {
        releaseStreamGateIfHeld();
      }
    }, STREAM_PULL_IDLE_GATE_RELEASE_MS);
  };
  function onReqAbort() {
    try {
      streamAbortCtrl.abort();
    } catch (_e) {}
    if (transferredToReadableStream) {
      closeStreamGatePermanently();
    }
  }
  if (reqSignal) {
    if (reqSignal.aborted) {
      streamAbortCtrl.abort();
    } else if (typeof reqSignal.addEventListener === "function") {
      reqSignal.addEventListener("abort", onReqAbort, { once: true });
    }
  }
  registerActiveStreamHandle(rawStreamId, activeStreamHandle);

  try {
    const meta = await resolveStreamMetaStateless(event, rawStreamId);
    if (!meta || !(meta.total_size > 0)) {
      return new Response("Stream metadata unavailable", { status: 404, headers: noStoreHeaders });
    }
    const streamEpochAtStart = _streamMetaEpochMap.get(rawStreamId) || 0;

    const totalSize = meta.total_size;
    const contentType = sanitizeStreamMimeType(meta.orig_mime_type);

    if (req.method === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: {
          ...noStoreHeaders,
          "Content-Type": contentType,
          "Content-Length": String(totalSize)
        }
      });
    }

    const parsedRange = parseStreamByteRange(req.headers.get("range"), totalSize);

    if (!parsedRange.valid) {
      return new Response(null, {
        status: 416,
        headers: {
          ...noStoreHeaders,
          "Content-Type": contentType,
          "Content-Range": "bytes */" + totalSize
        }
      });
    }

    const { start, end, length } = parsedRange;
    let cryptoKey = null;
    if (meta.stream_enc === "aes-256-ctr") {
      if (!meta._ivBytes || meta._ivBytes.byteLength !== 16) {
        return new Response("Missing stream IV", { status: 502, headers: noStoreHeaders });
      }
      // Snapshot der 16-Byte-IV pro Request gegen gleichzeitiges Zeroize durch TP_UNREGISTER_STREAM
      ivBytesSnapshot = new Uint8Array(meta._ivBytes);
      cryptoKey = await getOrImportStreamCryptoKey(meta);
    }

    // Kurze Probes (z. B. Safari/iOS Range: bytes=0-1 oder <= 512 KB) direkt & exakt liefern
    if (length <= STREAM_PULL_SLICE_BYTES) {
      const outputBytes = await fetchAndDecryptStreamSlice(
        event,
        rawStreamId,
        meta,
        cryptoKey,
        start,
        length,
        streamAbortCtrl.signal,
        ivBytesSnapshot
      );
      const actualLength = outputBytes.byteLength;
      if (!(actualLength > 0)) {
        return new Response("Empty stream range", { status: 502, headers: noStoreHeaders });
      }
      const actualEnd = start + actualLength - 1;
      return new Response(outputBytes, {
        status: 206,
        headers: {
          ...noStoreHeaders,
          "Content-Type": contentType,
          "Content-Range": "bytes " + start + "-" + actualEnd + "/" + totalSize,
          "Content-Length": String(actualLength)
        }
      });
    }

    // Größere 206-Fenster (z. B. offene Ranges bytes=X- oder 2–4 MB Fenster):
    // Ersten 512-KB-Slice vorab prüfen (sauberer HTTP-Fehler statt kaputtem 206), Rest RAM-schonend via ReadableStream mit cancel()->AbortController
    const firstSliceLen = Math.min(STREAM_PULL_SLICE_BYTES, length);
    const firstSliceBytes = await fetchAndDecryptStreamSlice(
      event,
      rawStreamId,
      meta,
      cryptoKey,
      start,
      firstSliceLen,
      streamAbortCtrl.signal,
      ivBytesSnapshot
    );
    if (!(firstSliceBytes.byteLength > 0)) {
      return new Response("Empty stream range", { status: 502, headers: noStoreHeaders });
    }
    if (firstSliceBytes.byteLength < firstSliceLen) {
      const actualEnd = start + firstSliceBytes.byteLength - 1;
      return new Response(firstSliceBytes, {
        status: 206,
        headers: {
          ...noStoreHeaders,
          "Content-Type": contentType,
          "Content-Range": "bytes " + start + "-" + actualEnd + "/" + totalSize,
          "Content-Length": String(firstSliceBytes.byteLength)
        }
      });
    }

    if (streamAbortCtrl.signal.aborted) {
      return new Response(null, { status: 499, headers: noStoreHeaders });
    }

    const endExclusive = start + length;
    let cursor = start + firstSliceBytes.byteLength;

    const bodyStream = new ReadableStream({
      start(controller) {
        activeController = controller;
        controller.enqueue(firstSliceBytes);
        if (cursor >= endExclusive) {
          closeStreamGatePermanently();
          activeController = null;
          controller.close();
        } else {
          armIdleGateReleaseTimer();
        }
      },
      async pull(controller) {
        activeController = controller;
        clearIdleGateTimer();
        if (streamAbortCtrl.signal.aborted || cursor >= endExclusive) {
          closeStreamGatePermanently();
          activeController = null;
          try {
            controller.close();
          } catch (_e) {}
          return;
        }
        acquireStreamGateIfNeeded();
        const nextLen = Math.min(STREAM_PULL_SLICE_BYTES, endExclusive - cursor);
        let lastErr = null;
        for (let attempt = 0; attempt <= STREAM_PULL_RETRY_DELAYS_MS.length; attempt++) {
          if (streamAbortCtrl.signal.aborted) {
            closeStreamGatePermanently();
            activeController = null;
            try {
              controller.close();
            } catch (_e) {}
            return;
          }
          try {
            const slice = await fetchAndDecryptStreamSlice(
              event,
              rawStreamId,
              meta,
              cryptoKey,
              cursor,
              nextLen,
              streamAbortCtrl.signal,
              ivBytesSnapshot
            );
            if (streamAbortCtrl.signal.aborted) {
              closeStreamGatePermanently();
              activeController = null;
              try {
                controller.close();
              } catch (_e) {}
              return;
            }
            if (slice.byteLength > 0) {
              controller.enqueue(slice);
              cursor += slice.byteLength;
            }
            if (cursor >= endExclusive) {
              closeStreamGatePermanently();
              activeController = null;
              controller.close();
            } else if (slice.byteLength < nextLen) {
              closeStreamGatePermanently();
              activeController = null;
              controller.error(new Error("Short read on stream range at offset " + cursor));
            } else {
              armIdleGateReleaseTimer();
            }
            return;
          } catch (err) {
            lastErr = err;
            if (streamAbortCtrl.signal.aborted) {
              closeStreamGatePermanently();
              activeController = null;
              try {
                controller.close();
              } catch (_e) {}
              return;
            }
            const streamUnregisteredOrChanged =
              !_streamMetaMap.has(rawStreamId) ||
              ((_streamMetaEpochMap.get(rawStreamId) || 0) !== streamEpochAtStart);
            if (
              attempt < STREAM_PULL_RETRY_DELAYS_MS.length &&
              !streamUnregisteredOrChanged &&
              isRetryableStreamPullError(err)
            ) {
              try {
                await waitAbortableSwDelay(STREAM_PULL_RETRY_DELAYS_MS[attempt], streamAbortCtrl.signal);
                continue;
              } catch (_abortWaitErr) {
                closeStreamGatePermanently();
                activeController = null;
                try {
                  controller.close();
                } catch (_e) {}
                return;
              }
            }
            break;
          }
        }
        closeStreamGatePermanently();
        activeController = null;
        if (streamAbortCtrl.signal.aborted) {
          try {
            controller.close();
          } catch (_e) {}
        } else {
          try {
            controller.error(lastErr || new Error("Stream range pull error"));
          } catch (_e) {}
        }
      },
      cancel() {
        try {
          streamAbortCtrl.abort();
        } catch (_e) {}
        activeController = null;
        closeStreamGatePermanently();
      }
    });

    transferredToReadableStream = true;
    return new Response(bodyStream, {
      status: 206,
      headers: {
        ...noStoreHeaders,
        "Content-Type": contentType,
        "Content-Range": "bytes " + start + "-" + end + "/" + totalSize,
        "Content-Length": String(length)
      }
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      return new Response(null, { status: 499, headers: noStoreHeaders });
    }
    return new Response("Stream range error", { status: 502, headers: noStoreHeaders });
  } finally {
    if (!transferredToReadableStream) {
      closeStreamGatePermanently();
    }
  }
}

// ============================================================================
// Cache-Hilfsfunktionen & strikte Asset-Content-Type-Prüfung
// ============================================================================
const _swPutCounts = Object.create(null);
const _swTrimInFlight = Object.create(null);
const SW_TRIM_EVERY_N_PUTS = 15;

async function trimCacheIfNeeded(cacheName, limit) {
  if (_swTrimInFlight[cacheName]) return;
  _swTrimInFlight[cacheName] = true;
  try {
    const cache = await getSwCache(cacheName);
    const keys = await cache.keys();
    if (keys.length > limit) {
      await Promise.all(keys.slice(0, keys.length - limit).map((k) => cache.delete(k)));
    }
  } catch (_e) {
  } finally {
    _swTrimInFlight[cacheName] = false;
  }
}

async function putCapped(cacheName, req, res, limit) {
  try {
    const cache = await getSwCache(cacheName);
    await cache.put(req, res);
    const nextCount = (_swPutCounts[cacheName] || 0) + 1;
    if (nextCount >= SW_TRIM_EVERY_N_PUTS) {
      _swPutCounts[cacheName] = 0;
      await trimCacheIfNeeded(cacheName, limit);
    } else {
      _swPutCounts[cacheName] = nextCount;
    }
  } catch (_e) {}
}

function isSwResponseFresh(res, maxAgeMs) {
  if (!res || !res.headers) return false;
  const dateHeader = res.headers.get("date");
  if (!dateHeader) return false;
  const parsedMs = Date.parse(dateHeader);
  if (!Number.isFinite(parsedMs)) return false;
  return (Date.now() - parsedMs) < maxAgeMs;
}

function parseSwCacheControl(res) {
  const cc = String((res && res.headers && res.headers.get("cache-control")) || "").toLowerCase();
  if (!cc) return { noStore: false, maxAgeMs: null };
  const noStore = cc.includes("no-store") || cc.includes("no-cache") || cc.includes("private");
  const m = cc.match(/max-age=(\d+)/);
  const maxAgeMs = m ? (Number(m[1]) * 1000) : null;
  return { noStore, maxAgeMs };
}

function isSwCachedApiFresh(res, fallbackMaxAgeMs) {
  if (!res) return false;
  const { noStore, maxAgeMs } = parseSwCacheControl(res);
  if (noStore) return false;
  const effectiveMaxAgeMs = (typeof maxAgeMs === "number" && Number.isFinite(maxAgeMs))
    ? maxAgeMs
    : fallbackMaxAgeMs;
  if (!(effectiveMaxAgeMs > 0)) return false;
  const dateHeader = res.headers && res.headers.get("date");
  if (!dateHeader) return effectiveMaxAgeMs >= 5 * 60 * 1000;
  return isSwResponseFresh(res, effectiveMaxAgeMs);
}

// Prüft strikt den Content-Type vor dem Cachen unter /assets/* (niemals text/html Fehlerseiten als JS cachen!)
function isValidStaticAssetContentType(res) {
  if (!res || !res.headers) return false;
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  if (!ct || ct.includes("text/html")) return false;
  return (
    ct.includes("javascript") ||
    ct.includes("ecmascript") ||
    ct.includes("css") ||
    ct.includes("font") ||
    ct.includes("woff") ||
    ct.includes("ttf") ||
    ct.includes("otf") ||
    ct.includes("image")
  );
}

// ============================================================================
// FETCH-Handler
// ============================================================================
self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Alle /api/*-Requests (inkl. /api/tma/*) sofort unberührt durchreichen (CONTRACT.md §6.6)
  if (
    url.origin === self.location.origin &&
    (url.pathname === "/api" || url.pathname.startsWith("/api/"))
  ) {
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") return;

  if (url.origin === self.location.origin) {
    // 0. Virtueller 206-Partial-Content-Streaming-Endpunkt (/__tp_stream/<streamId>, GET & HEAD)
    // Niemals in caches speichern (Cache-Control: private, no-store)!
    if (url.pathname.startsWith(STREAM_PATH_PREFIX)) {
      event.respondWith(handleTeleportStreamFetch(event, url));
      return;
    }
  }

  // Alle sonstigen Range-Requests sofort unberührt durchreichen (niemals cachen/umschreiben)
  if (req.headers.has("range")) {
    return;
  }

  if (req.method !== "GET") return;

  if (url.origin === self.location.origin) {
    // 1. Navigations-Requests (request.mode === "navigate") & HTML-Shell (/, /index.html, /app, /miniapp):
    //    strikt Network-First (kein veralteter Cache-Race / keine Geister-UI), Cache-Fallback nur bei Offline/Netzwerkfehler.
    const isNavigateReq = req.mode === "navigate";
    const isHtmlShellPath =
      url.pathname === "/" ||
      url.pathname === "/index.html" ||
      url.pathname === "/app" ||
      url.pathname === "/miniapp";
    const isStaticShellMeta =
      url.pathname === "/favicon.svg" ||
      url.pathname === "/manifest.json";

    if (isNavigateReq || isHtmlShellPath || isStaticShellMeta) {
      const isHtmlShell = isNavigateReq || isHtmlShellPath;
      const hasSensitiveQuery =
        url.searchParams.has("tgLaunch") ||
        url.searchParams.has("token") ||
        url.searchParams.has("secret") ||
        url.searchParams.has("tvPair") ||
        url.searchParams.has("code") ||
        url.searchParams.has("gp") ||
        url.searchParams.has("invite") ||
        url.searchParams.has("card") ||
        url.searchParams.has("claim") ||
        url.searchParams.has("tgWebAppData");
      const normalizedPath = url.pathname === "/index.html" ? "/" : url.pathname;
      const cacheKey = new Request(url.origin + normalizedPath);
      event.respondWith((async () => {
        const cache = await getSwCache(CACHE_NAME).catch(() => null);
        const cachedShell = cache
          ? ((await cache.match(cacheKey)) || (isHtmlShell ? ((await cache.match("/")) || (await cache.match("/app"))) : null))
          : null;
        try {
          const networkRes = await fetch(req, isHtmlShell ? { cache: "no-store" } : undefined);
          const contentType = String(networkRes?.headers?.get("content-type") || "").toLowerCase();
          const mimeOk = !isHtmlShell || contentType.includes("text/html");
          if (networkRes && networkRes.status === 200 && mimeOk && !hasSensitiveQuery && cache) {
            const resClone = networkRes.clone();
            event.waitUntil(cache.put(cacheKey, resClone).catch(() => {}));
          } else if (networkRes && networkRes.status >= 500 && isHtmlShell && cachedShell && !hasSensitiveQuery) {
            try {
              if (networkRes.body && typeof networkRes.body.cancel === "function") {
                networkRes.body.cancel().catch(() => {});
              }
            } catch (_cErr) {}
            return cachedShell;
          }
          return networkRes;
        } catch (_netErr) {
          if (cachedShell) return cachedShell;
          if (isHtmlShell) {
            const offlineHtml = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TelePort — Offline</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0f17;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;padding:24px;box-sizing:border-box}.card{max-width:440px;width:100%;background:#131a26;border:1px solid rgba(148,163,184,.2);border-radius:16px;padding:28px;text-align:center}h1{margin:0 0 12px;font-size:20px;color:#f8fafc}p{margin:0 0 20px;font-size:14px;line-height:1.55;color:#94a3b8}button{min-height:44px;padding:10px 22px;border-radius:10px;border:0;background:#e50914;color:#fff;font-weight:600;font-size:14px;cursor:pointer}</style></head><body><main class="card"><h1>TelePort ist gerade nicht erreichbar</h1><p>Keine Verbindung zum Server und noch keine lokale Offline-Kopie im Browser gespeichert. Prüfe deine Internetverbindung und tippe auf „Erneut versuchen“.</p><button type="button" onclick="location.reload()">Erneut versuchen</button></main></body></html>`;
            return new Response(offlineHtml, {
              status: 503,
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
              },
            });
          }
          return Response.error();
        }
      })());
      return;
    }

    // Content-gehashte immutable Build- & TMA-Assets (/assets/*): Cache-First mit strikter Content-Type-Prüfung
    // + sofortigem Entfernen veralteter Hash-Versionen desselben Bundles (verhindert FIFO-Verdrängung aktiver Assets)
    if (url.pathname.startsWith("/assets/")) {
      const pruneSupersededHashedAsset = async (assetUrl) => {
        try {
          const match = String(assetUrl?.pathname || "").match(/^(\/assets\/[a-zA-Z0-9_-]+)[.-][a-f0-9]{6,32}(\.(?:js|css|mjs))$/i);
          if (!match) return;
          const bundlePrefix = match[1];
          const bundleExt = match[2].toLowerCase();
          const currentPath = assetUrl.pathname;
          const cache = await getSwCache(ASSET_CACHE);
          const keys = await cache.keys();
          const staleDeletes = [];
          for (const k of keys) {
            try {
              const kUrl = new URL(k.url);
              if (kUrl.pathname === currentPath) continue;
              const km = kUrl.pathname.match(/^(\/assets\/[a-zA-Z0-9_-]+)[.-][a-f0-9]{6,32}(\.(?:js|css|mjs))$/i);
              if (km && km[1] === bundlePrefix && km[2].toLowerCase() === bundleExt) {
                staleDeletes.push(cache.delete(k).catch(() => false));
              }
            } catch (_uErr) {}
          }
          if (staleDeletes.length > 0) {
            await Promise.all(staleDeletes);
          }
        } catch (_pErr) {}
      };
      event.respondWith(
        getSwCache(ASSET_CACHE).then((cache) =>
          cache.match(req).then((cached) => {
            if (cached && isValidStaticAssetContentType(cached)) return cached;
            return fetch(req).then((networkRes) => {
              if (
                networkRes &&
                networkRes.status === 200 &&
                isValidStaticAssetContentType(networkRes) &&
                !parseSwCacheControl(networkRes).noStore
              ) {
                event.waitUntil(
                  putCapped(ASSET_CACHE, req, networkRes.clone(), MAX_ASSETS).then(() =>
                    pruneSupersededHashedAsset(url)
                  )
                );
              }
              return networkRes;
            }).catch(() => Response.error());
          })
        ).catch(() => fetch(req))
      );
      return;
    }
  }

  // Externe Bild-Origins (z. B. https://image.tmdb.org, https://i.ytimg.com) niemals abfangen oder blocken!
  if (url.origin !== self.location.origin) {
    return;
  }
});

// PWA-Benachrichtigungs-Klick: Titel direkt im geöffneten Tab oder via Same-Origin Deep-Link öffnen
self.addEventListener("notificationclick", (event) => {
  try {
    if (event.notification && typeof event.notification.close === "function") {
      event.notification.close();
    }
  } catch (_closeErr) {}
  const data = (event.notification && event.notification.data && typeof event.notification.data === "object")
    ? event.notification.data
    : {};
  const tc = data.typeCode === "s" ? "s" : (data.typeCode === "m" ? "m" : "");
  const numId = Number(data.tmdbId || 0);
  const validTarget = Boolean(tc && Number.isInteger(numId) && numId > 0);
  const targetUrl = validTarget
    ? `${self.location.origin}/app?openType=${encodeURIComponent(tc)}&openId=${encodeURIComponent(String(numId))}`
    : `${self.location.origin}/app`;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsList) => {
      const sameOriginClient = (clientsList || []).find((c) => {
        try {
          return new URL(c.url).origin === self.location.origin;
        } catch (_uErr) {
          return false;
        }
      });
      if (sameOriginClient) {
        if (validTarget) {
          try {
            sameOriginClient.postMessage({
              type: "TP_OPEN_MEDIA_DETAIL",
              typeCode: tc,
              tmdbId: numId
            });
          } catch (_pmErr) {}
        }
        return typeof sameOriginClient.focus === "function" ? sameOriginClient.focus() : undefined;
      }
      if (self.clients && typeof self.clients.openWindow === "function") {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }).catch(() => {})
  );
});

