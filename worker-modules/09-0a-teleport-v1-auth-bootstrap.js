  // @DEPARTMENT: 09-0-teleport-v1-core | 9.0 TelePort V1 Core Engine (Zero-Knowledge Auth, Ed25519 Admin Gate, Delta-Sync & Bot-Fallback)
// @ANCHOR: TMA_BACKEND_API

const TP_V1_CORS_ALLOW_HEADERS =
  "Content-Type, Authorization, X-Telegram-Init-Data, X-Teleport-Session, X-TMA-Session, X-Device-Id, X-TP-Device-Id, X-Device-Ts, X-Device-Sig, X-TP-User-Hash, X-Recovery-Pin-Token, X-Admin-Timestamp, X-Admin-Nonce, X-Admin-Sig, X-Admin-Signature, X-TP-Timestamp, X-TP-Signature, X-TP-Body-Sha256, X-Client-Timestamp, X-Health-Secret, X-Teleport-Health-Secret, If-None-Match, X-Idempotency-Key, X-TP-Idempotency-Key";
const TP_V1_CORS_EXPOSE_HEADERS = "Date, Retry-After, ETag, X-DB-Epoch-Id";
const TP_V1_BASE32_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TP_V1_PAIRING_TTL_MS = 120 * 1000;
const TP_V1_CHALLENGE_TTL_MS = 60 * 1000;
const TP_V1_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const TP_V1_MAX_ACTIVE_DEVICES = 4;
const TP_V1_MAX_REVOCATIONS_30D = 2;
const TP_V1_PAIRING_MAX_ATTEMPTS = 10;
const TP_V1_THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const TP_V1_MAX_JSON_BODY_BYTES = 64 * 1024;
const TP_V1_MAX_USER_STATE_ENVELOPE_B64U = 32 * 1024;
const TP_V1_MAX_IDEM_KEY_LEN = 128;
const TP_V1_MAX_ID_LEN = 64;

const tpV1IpRateMap = new Map();

const TP_V1_TEXT_ENCODER = new TextEncoder();
const TP_V1_TEXT_DECODER = new TextDecoder();
const TP_V1_HEX_LUT = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
const tpV1HmacKeyCache = new Map(); // string key -> CryptoKey (bounded max 32)
const TP_V1_HMAC_KEY_CACHE_MAX = 32;
const tpV1Ed25519KeyCache = new Map(); // pubKeyB64u -> { algo: string, key: CryptoKey } (bounded max 128)
const TP_V1_ED25519_KEY_CACHE_MAX = 128;

function tpV1Utf8Bytes(str) {
  return TP_V1_TEXT_ENCODER.encode(String(str ?? ""));
}

function tpV1BytesToB64u(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const len = u8.byteLength;
  let binary = "";
  const chunkSize = 8192;
  for (let i = 0; i < len; i += chunkSize) {
    const end = Math.min(i + chunkSize, len);
    binary += String.fromCharCode.apply(null, u8.subarray(i, end));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function tpV1B64uToBytes(b64u) {
  const cleaned = String(b64u ?? "")
    .trim()
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  if (!cleaned) return new Uint8Array(0);
  const padLen = (4 - (cleaned.length % 4)) % 4;
  const padded = cleaned + "=".repeat(padLen);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function tpV1BytesToHex(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let hex = "";
  for (let i = 0; i < u8.byteLength; i++) {
    hex += TP_V1_HEX_LUT[u8[i]];
  }
  return hex;
}

function tpV1NormalizeStorageChannelId(rawId) {
  const s = String(rawId ?? "").trim();
  if (!s) return "";
  if (/^-100\d+$/.test(s)) return s;
  if (/^\d{5,}$/.test(s)) return `-100${s}`;
  if (/^-\d{5,}$/.test(s) && !s.startsWith("-100")) {
    return `-100${s.slice(1)}`;
  }
  return s;
}

function tpV1GetConfiguredStorageChannelAllowlist(env) {
  const allowSet = new Set();
  const rawSources = [env?.STORAGE_CHANNEL_IDS, env?.STORAGE_CHANNEL_ID];
  for (const raw of rawSources) {
    const str = String(raw ?? "").trim();
    if (!str) continue;
    const parts = str.split(/[\s,;]+/);
    for (const part of parts) {
      const normalized = tpV1NormalizeStorageChannelId(part);
      if (normalized.startsWith("-100")) {
        allowSet.add(normalized);
      }
    }
  }
  return allowSet;
}

function tpV1NormalizeBotUsername(raw) {
  return String(raw ?? "")
    .trim()
    .replace(/^@+/, "")
    .replace(/[^A-Za-z0-9_]/g, "")
    .toLowerCase();
}

function tpV1NormalizeAdminPubKeyB64u(rawKey) {
  const cleaned = String(rawKey ?? "").trim();
  if (!cleaned) return "";
  if (/^[0-9a-fA-F]{64}$/.test(cleaned)) {
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      bytes[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
    }
    return tpV1BytesToB64u(bytes);
  }
  try {
    const bytes = tpV1B64uToBytes(cleaned);
    if (bytes.byteLength === 32) {
      return tpV1BytesToB64u(bytes);
    }
  } catch {}
  return "";
}

function tpV1TimingSafeEqualStr(a, b) {
  const sa = String(a ?? "");
  const sb = String(b ?? "");
  const ba = tpV1Utf8Bytes(sa);
  const bb = tpV1Utf8Bytes(sb);
  if (ba.byteLength === 0 || bb.byteLength === 0) return false;
  if (
    ba.byteLength === bb.byteLength &&
    typeof crypto?.subtle?.timingSafeEqual === "function"
  ) {
    return crypto.subtle.timingSafeEqual(ba, bb);
  }
  const len = Math.max(ba.byteLength, bb.byteLength);
  let diff = ba.byteLength ^ bb.byteLength;
  for (let i = 0; i < len; i++) {
    diff |= (ba[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0;
}

async function tpV1Sha256Hex(input) {
  const data =
    typeof input === "string"
      ? tpV1Utf8Bytes(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input || 0);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return tpV1BytesToHex(new Uint8Array(digest));
}

async function tpV1HmacSha256Bytes(keyInput, messageInput) {
  const msgBytes =
    typeof messageInput === "string"
      ? tpV1Utf8Bytes(messageInput)
      : messageInput instanceof Uint8Array
        ? messageInput
        : new Uint8Array(messageInput);
  let cryptoKey = null;
  if (typeof keyInput === "string") {
    cryptoKey = tpV1HmacKeyCache.get(keyInput) || null;
    if (!cryptoKey) {
      cryptoKey = await crypto.subtle.importKey(
        "raw",
        tpV1Utf8Bytes(keyInput),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      if (tpV1HmacKeyCache.size >= TP_V1_HMAC_KEY_CACHE_MAX) {
        const oldest = tpV1HmacKeyCache.keys().next().value;
        if (oldest !== undefined) tpV1HmacKeyCache.delete(oldest);
      }
      tpV1HmacKeyCache.set(keyInput, cryptoKey);
    }
  } else {
    const rawKey = keyInput instanceof Uint8Array ? keyInput : new Uint8Array(keyInput);
    cryptoKey = await crypto.subtle.importKey(
      "raw",
      rawKey,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
  }
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, msgBytes);
  return new Uint8Array(sig);
}

async function tpV1VerifyEd25519B64u(pubKeyB64u, messageStr, sigB64u) {
  try {
    const pubStr = String(pubKeyB64u ?? "").trim();
    const sigBytes = tpV1B64uToBytes(sigB64u);
    if (sigBytes.byteLength !== 64) return false;
    const msgBytes = tpV1Utf8Bytes(messageStr);
    let cached = tpV1Ed25519KeyCache.get(pubStr) || null;
    if (!cached) {
      const pubBytes = tpV1B64uToBytes(pubStr);
      if (pubBytes.byteLength !== 32) return false;
      try {
        const key = await crypto.subtle.importKey(
          "raw",
          pubBytes,
          { name: "Ed25519" },
          false,
          ["verify"]
        );
        cached = { algo: "Ed25519", key };
      } catch {
        const legacyKey = await crypto.subtle.importKey(
          "raw",
          pubBytes,
          { name: "NODE-ED25519", namedCurve: "NODE-ED25519" },
          false,
          ["verify"]
        );
        cached = { algo: "NODE-ED25519", key: legacyKey };
      }
      if (tpV1Ed25519KeyCache.size >= TP_V1_ED25519_KEY_CACHE_MAX) {
        const oldest = tpV1Ed25519KeyCache.keys().next().value;
        if (oldest !== undefined) tpV1Ed25519KeyCache.delete(oldest);
      }
      tpV1Ed25519KeyCache.set(pubStr, cached);
    }
    return await crypto.subtle.verify({ name: cached.algo }, cached.key, sigBytes, msgBytes);
  } catch {
    return false;
  }
}

function tpV1IsValidX25519PubKeyB64u(rawKey) {
  const s = String(rawKey || "").trim();
  if (!s || !/^[A-Za-z0-9_-]{42,44}$/.test(s)) return false;
  try {
    const bytes = tpV1B64uToBytes(s);
    if (bytes.byteLength !== 32) return false;
    let nonZero = 0;
    for (let i = 0; i < 32; i++) {
      nonZero |= bytes[i];
    }
    return nonZero !== 0;
  } catch {
    return false;
  }
}

function tpV1IsValidGcmEnvelopeB64u(rawStr) {
  const s = String(rawStr || "").trim();
  // Minimum V1 envelope per docs/CONTRACT.md §4.2:
  // 1B version (0x01) + 16B salt + 12B IV + 256B min padded block + 16B GCM tag = 301 bytes (402 base64url chars)
  if (s.length < 402 || !/^[A-Za-z0-9_-]+$/.test(s)) return false;
  try {
    const bytes = tpV1B64uToBytes(s);
    if (bytes.length < 301 || bytes[0] !== 0x01) return false;
    const cipherBodyLen = bytes.length - (1 + 16 + 12 + 16);
    return cipherBodyLen >= 256 && cipherBodyLen % 256 === 0;
  } catch {
    return false;
  }
}

function tpV1ResolveCorsOrigin(request, url, env) {
  const reqOrigin = String(request.headers.get("Origin") || "").trim();
  if (!reqOrigin) return url.origin || "";
  if (reqOrigin === url.origin) return reqOrigin;
  const webappUrl = String(env?.WEBAPP_URL || "").trim();
  if (webappUrl) {
    try {
      if (new URL(webappUrl).origin === reqOrigin) return reqOrigin;
    } catch {}
  }
  const allowedList = String(env?.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowedList.includes(reqOrigin)) {
    return reqOrigin;
  }
  if (reqOrigin === "https://appassets.androidplatform.net") {
    return reqOrigin;
  }
  try {
    const parsed = new URL(reqOrigin);
    const isHttps = parsed.protocol === "https:";
    const isDevOrLocalHost = Boolean(
      (env && (env.ENVIRONMENT === "development" || env.DEV_MODE === "true" || env.ENABLE_SIMULATOR === "true")) ||
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1"
    );
    if (isHttps && (parsed.hostname.endsWith(".telegram.org") || parsed.hostname.endsWith(".teleport.edge"))) {
      return reqOrigin;
    }
    if (isDevOrLocalHost && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
      return reqOrigin;
    }
  } catch {}
  return "";
}

function tpV1BuildHeaders(request, url, env, extra = {}) {
  const allowOrigin = tpV1ResolveCorsOrigin(request, url, env);
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Date": new Date().toUTCString(),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": TP_V1_CORS_ALLOW_HEADERS,
    "Access-Control-Expose-Headers": TP_V1_CORS_EXPOSE_HEADERS,
    "Vary": "Origin",
    ...extra,
  };
  if (allowOrigin) {
    headers["Access-Control-Allow-Origin"] = allowOrigin;
  }
  return headers;
}

function tpV1JsonResponse(request, url, env, payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: tpV1BuildHeaders(request, url, env, extraHeaders),
  });
}

function tpV1GetUserIdPepper(env) {
  const pepper = String(env?.USER_ID_PEPPER || env?.USER_HASH_PEPPER || "").trim();
  if (!pepper) {
    const err = new Error("SERVER_MISCONFIGURED_PEPPER");
    err.code = "SERVER_MISCONFIGURED_PEPPER";
    err.status = 500;
    throw err;
  }
  return pepper;
}

function tpV1GetSessionSecret(env) {
  const dedicated = String(
    env?.TELEPORT_SESSION_SECRET ||
      env?.SESSION_HMAC_SECRET ||
      ""
  ).trim();
  if (dedicated) {
    return dedicated;
  }
  // Domain-Separation beim Fallback auf USER_ID_PEPPER: niemals denselben rohen Key für User-Hashing und Session-HMAC teilen.
  return `tp_v1_session_hmac_v1:${tpV1GetUserIdPepper(env)}`;
}

function tpV1GetWebhookSecret(env) {
  return String(
    env?.WEBHOOK_SECRET_TOKEN ||
      env?.WEBHOOK_SECRET ||
      env?.TELEGRAM_WEBHOOK_SECRET ||
      ""
  ).trim();
}

async function tpV1ComputeUserHash(env, telegramUserId) {
  const pepper = tpV1GetUserIdPepper(env);
  const mac = await tpV1HmacSha256Bytes(pepper, String(telegramUserId).trim());
  return tpV1BytesToB64u(mac);
}

async function tpV1SignToken(env, prefix, payloadObj) {
  const bodyB64u = tpV1BytesToB64u(tpV1Utf8Bytes(JSON.stringify(payloadObj)));
  const signingInput = `${prefix}.${bodyB64u}`;
  const sigBytes = await tpV1HmacSha256Bytes(tpV1GetSessionSecret(env), signingInput);
  return `${signingInput}.${tpV1BytesToB64u(sigBytes)}`;
}

async function tpV1VerifyToken(env, expectedPrefix, tokenStr) {
  const raw = String(tokenStr || "").trim();
  const parts = raw.split(".");
  if (parts.length !== 3 || parts[0] !== expectedPrefix) return null;
  const signingInput = `${parts[0]}.${parts[1]}`;
  const expectedSig = tpV1BytesToB64u(
    await tpV1HmacSha256Bytes(tpV1GetSessionSecret(env), signingInput)
  );
  if (!tpV1TimingSafeEqualStr(parts[2], expectedSig)) return null;
  try {
    const jsonStr = new TextDecoder().decode(tpV1B64uToBytes(parts[1]));
    const payload = JSON.parse(jsonStr);
    if (!payload || typeof payload !== "object") return null;
    if (Number(payload.exp || 0) < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

async function tpV1VerifyTelegramInitData(initDataRaw, botToken, maxAgeSec = 86400) {
  const raw = String(initDataRaw || "").trim();
  const token = String(botToken || "").trim();
  if (!raw || !token) return null;
  try {
    const params = new URLSearchParams(raw);
    const seenKeys = new Set();
    const pairs = [];
    for (const [k, v] of params.entries()) {
      if (seenKeys.has(k)) return null;
      seenKeys.add(k);
      if (k === "hash") continue;
      pairs.push(`${k}=${v}`);
    }
    const hash = String(params.get("hash") || "")
      .trim()
      .toLowerCase();
    const authDateSec = Number(params.get("auth_date") || 0);
    if (!/^[0-9a-f]{64}$/.test(hash) || !Number.isFinite(authDateSec) || authDateSec <= 0) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const effectiveMaxAgeSec = Number.isFinite(maxAgeSec) && maxAgeSec > 0 ? maxAgeSec : 86400;
    if (nowSec - authDateSec > effectiveMaxAgeSec || authDateSec > nowSec + 300) return null;
    pairs.sort();
    const dataCheckString = pairs.join("\n");
    const secretKey = await tpV1HmacSha256Bytes("WebAppData", token);
    const computedHex = tpV1BytesToHex(
      await tpV1HmacSha256Bytes(secretKey, dataCheckString)
    );
    if (!tpV1TimingSafeEqualStr(computedHex, hash)) return null;
    const userJson = params.get("user");
    if (!userJson) return null;
    const user = JSON.parse(userJson);
    const tgIdStr = String(user?.id ?? "").trim();
    if (!user || !/^\d{1,20}$/.test(tgIdStr)) return null;
    return {
      telegramId: tgIdStr,
      username: String(user.username || ""),
      firstName: String(user.first_name || ""),
      startParam: String(params.get("start_param") || "").trim(),
      authDateSec,
    };
  } catch {
    return null;
  }
}

function tpV1CheckScopedRateLimit(scopeKey, maxHits = 60, windowMs = 60000) {
  const key = String(scopeKey || "default");
  const now = Date.now();
  if (tpV1IpRateMap.size >= 512) {
    for (const [k, v] of tpV1IpRateMap.entries()) {
      if (!v || now >= v.resetAt) tpV1IpRateMap.delete(k);
    }
    while (tpV1IpRateMap.size >= 2048) {
      const oldestKey = tpV1IpRateMap.keys().next().value;
      if (oldestKey === undefined) break;
      tpV1IpRateMap.delete(oldestKey);
    }
  }
  const entry = tpV1IpRateMap.get(key);
  if (!entry || now >= entry.resetAt) {
    tpV1IpRateMap.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSec: 0 };
  }
  if (entry.count >= maxHits) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { ok: false, retryAfterSec };
  }
  entry.count += 1;
  return { ok: true, retryAfterSec: 0 };
}

function tpV1NormalizeClientIpForRateLimit(request) {
  const rawHeader =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For") ||
    "";
  let ip = String(rawHeader).split(",")[0].trim();
  if (ip.startsWith("[") && ip.endsWith("]")) {
    ip = ip.slice(1, -1).trim();
  }
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx >= 0) {
    ip = ip.slice(0, zoneIdx).trim();
  }
  if (!ip) return "0.0.0.0";
  if (!ip.includes(":")) {
    return ip.slice(0, 64);
  }
  // IPv4-mapped IPv6 (e.g. ::ffff:198.51.100.1) -> bucket by IPv4 address
  const v4Mapped = ip.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
  if (v4Mapped) {
    return v4Mapped[1];
  }
  // Normalize IPv6 to /48 prefix so /64 host-bit rotation cannot bypass IP rate limits
  const halves = ip.split("::");
  if (halves.length > 2) return ip.slice(0, 64);
  const expandPart = (part) => {
    if (!part) return [];
    const segs = part.split(":");
    const out = [];
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (i === segs.length - 1 && s.includes(".")) {
        const octs = s.split(".").map((n) => Number(n));
        if (octs.length === 4 && octs.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
          out.push(((octs[0] << 8) | octs[1]).toString(16).padStart(4, "0"));
          out.push(((octs[2] << 8) | octs[3]).toString(16).padStart(4, "0"));
          continue;
        }
        return null;
      }
      if (!/^[0-9a-f]{1,4}$/i.test(s)) return null;
      out.push(s.toLowerCase().padStart(4, "0"));
    }
    return out;
  };
  const left = expandPart(halves[0]);
  const right = halves.length === 2 ? expandPart(halves[1]) : [];
  if (!left || !right) return ip.slice(0, 64);
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || left.length + missing + right.length !== 8) {
    return ip.slice(0, 64);
  }
  const full = [...left, ...new Array(missing).fill("0000"), ...right];
  return `${full[0]}:${full[1]}:${full[2]}::/48`;
}

function tpV1CheckIpRateLimit(request, bucketKey, maxHits = 12, windowMs = 60000) {
  const ip = tpV1NormalizeClientIpForRateLimit(request);
  return tpV1CheckScopedRateLimit(`${bucketKey}:${ip}`, maxHits, windowMs);
}

function tpV1IsValidSafeId(raw, maxLen = TP_V1_MAX_ID_LEN) {
  const s = String(raw ?? "").trim();
  if (!s || s.length > maxLen) return false;
  return /^[A-Za-z0-9_-]+$/.test(s);
}

function tpV1ParseNonNegInt(raw, fallback = 0) {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    if (!/^\d{1,12}$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
  }
  return null;
}

function tpV1IsValidTelegramUserId(raw) {
  return /^\d{4,20}$/.test(String(raw ?? "").trim());
}

const TP_V1_RAW_BODY_BYTES_MAP = new WeakMap();
const TP_V1_DEV_SIG_REPLAY_MAP = new Map();
const TP_V1_DEV_SIG_REPLAY_MAX = 4096;
const TP_V1_DEV_SIG_REPLAY_TTL_MS = 240 * 1000;
const TP_V1_DURABLE_DEVSIG_REPLAY_PATHS = new Set([
  "/api/v1/account/link-telegram",
  "/api/v1/devices/remove",
  "/api/v1/pairing/commit",
  "/api/v1/recovery/sync",
  "/api/wishes",
  "/api/v1/wishes",
  "/api/community/proposals",
  "/api/v1/community/proposals",
  "/api/user/guest-pass/create",
  "/api/v1/user/guest-pass/create",
  "/api/user/guest-pass/revoke",
  "/api/v1/user/guest-pass/revoke",
  "/api/user/profiles",
  "/api/v1/user/profiles",
  "/api/devices/self/delivery-target",
  "/api/v1/devices/self/delivery-target",
  "/api/guest-pass/self/delivery-target",
  "/api/v1/guest-pass/self/delivery-target",
]);

function tpV1CheckAndRememberDevSigReplay(sigKey, nowMs) {
  if (!sigKey) return false;
  const existingExp = TP_V1_DEV_SIG_REPLAY_MAP.get(sigKey);
  if (existingExp && existingExp > nowMs) {
    return false;
  }
  if (TP_V1_DEV_SIG_REPLAY_MAP.size >= TP_V1_DEV_SIG_REPLAY_MAX) {
    for (const [k, exp] of TP_V1_DEV_SIG_REPLAY_MAP.entries()) {
      if (exp <= nowMs || TP_V1_DEV_SIG_REPLAY_MAP.size >= TP_V1_DEV_SIG_REPLAY_MAX) {
        TP_V1_DEV_SIG_REPLAY_MAP.delete(k);
        if (TP_V1_DEV_SIG_REPLAY_MAP.size < TP_V1_DEV_SIG_REPLAY_MAX - 256) break;
      }
    }
  }
  TP_V1_DEV_SIG_REPLAY_MAP.set(sigKey, nowMs + TP_V1_DEV_SIG_REPLAY_TTL_MS);
  return true;
}

async function tpV1ConsumeDurableDevSigReplay(rawDb, sigKey, actorUserHash, nowMs) {
  if (!tpV1CheckAndRememberDevSigReplay(sigKey, nowMs)) {
    return false;
  }
  if (!rawDb) return false;
  const digest = await tpV1Sha256Hex(sigKey);
  const nonceKey = `devsig:${digest}`;
  const expiresAt = nowMs + TP_V1_DEV_SIG_REPLAY_TTL_MS;
  const owner = String(actorUserHash || "device").slice(0, 128);
  let res;
  try {
    res = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT OR IGNORE INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)"
        )
        .bind(nonceKey, owner, expiresAt, nowMs),
    ]);
  } catch (err) {
    TP_V1_DEV_SIG_REPLAY_MAP.delete(sigKey);
    throw err;
  }
  return Number(res?.[0]?.meta?.changes ?? 0) === 1;
}

const TP_V1_MAX_HASHED_BODY_BYTES = 2 * 1024 * 1024;

async function tpV1ComputeRequestBodySha256Hex(request) {
  let rawBytes = TP_V1_RAW_BODY_BYTES_MAP.get(request);
  if (!rawBytes) {
    const contentLenRaw = request.headers.get("Content-Length");
    if (contentLenRaw !== null && String(contentLenRaw).trim() !== "") {
      const contentLen = Number(contentLenRaw);
      if (Number.isFinite(contentLen) && contentLen > TP_V1_MAX_HASHED_BODY_BYTES) {
        return null;
      }
    }
    try {
      const cloned = request.clone();
      const buf = await cloned.arrayBuffer();
      if (buf.byteLength > TP_V1_MAX_HASHED_BODY_BYTES) {
        return null;
      }
      rawBytes = new Uint8Array(buf);
      TP_V1_RAW_BODY_BYTES_MAP.set(request, rawBytes);
    } catch {
      return null;
    }
  }
  const digest = await crypto.subtle.digest("SHA-256", rawBytes);
  return tpV1BytesToHex(new Uint8Array(digest));
}

async function tpV1ReadJsonBodyLimited(request, maxBytes = TP_V1_MAX_JSON_BODY_BYTES) {
  const contentLenRaw = request.headers.get("Content-Length");
  if (contentLenRaw !== null && String(contentLenRaw).trim() !== "") {
    const contentLen = Number(contentLenRaw);
    if (Number.isFinite(contentLen) && contentLen > maxBytes) {
      return { ok: false, status: 413, error: "PAYLOAD_TOO_LARGE", maxBytes, body: {} };
    }
  }
  try {
    let rawBytes = TP_V1_RAW_BODY_BYTES_MAP.get(request);
    if (!rawBytes) {
      const buf = await request.arrayBuffer();
      if (buf.byteLength > maxBytes) {
        return { ok: false, status: 413, error: "PAYLOAD_TOO_LARGE", maxBytes, body: {} };
      }
      rawBytes = new Uint8Array(buf);
      TP_V1_RAW_BODY_BYTES_MAP.set(request, rawBytes);
    } else if (rawBytes.byteLength > maxBytes) {
      return { ok: false, status: 413, error: "PAYLOAD_TOO_LARGE", maxBytes, body: {} };
    }
    if (rawBytes.byteLength === 0) {
      return { ok: true, status: 200, error: "", maxBytes, body: {} };
    }
    const text = TP_V1_TEXT_DECODER.decode(rawBytes);
    if (!text.trim()) {
      return { ok: true, status: 200, error: "", maxBytes, body: {} };
    }
    const parsed = JSON.parse(text);
    return {
      ok: true,
      status: 200,
      error: "",
      maxBytes,
      body: parsed && typeof parsed === "object" ? parsed : {},
    };
  } catch {
    return { ok: false, status: 400, error: "INVALID_JSON", maxBytes, body: {} };
  }
}

function tpV1GeneratePairingCode(length = 8) {
  const rand = new Uint8Array(length);
  crypto.getRandomValues(rand);
  let code = "";
  for (let i = 0; i < length; i++) {
    code += TP_V1_BASE32_ALPHABET[rand[i] & 31];
  }
  return code;
}

function tpV1GenerateRandomB64u(byteLen = 16) {
  const rand = new Uint8Array(byteLen);
  crypto.getRandomValues(rand);
  return tpV1BytesToB64u(rand);
}

const TP_V1_LAST_SEEN_THROTTLE_MS = 15 * 60 * 1000;
const TP_V1_LAST_USED_THROTTLE_MS = 5 * 60 * 1000;
const TP_V1_D1_WRITE_LIMIT_DETAIL =
  "Cloudflare D1 Free-Tier Tages-Schreiblimit erreicht (Reset um 00:00 UTC / 01:00 MEZ).";
const TP_V1_D1_READ_LIMIT_DETAIL =
  "Cloudflare D1 Free-Tier Tages-Leselimit (5 Mio. gelesene Zeilen/Tag) erreicht (Reset um 00:00 UTC / 01:00 MEZ).";

function tpV1IsD1DailyWriteLimitError(err) {
  const msg = String(err?.message || err?.cause?.message || err || "");
  return /free tier daily row write limit|daily.*row.*write.*limit|daily.*write.*limit|D1_DAILY_WRITE_LIMIT_EXCEEDED/i.test(
    msg
  );
}

function tpV1IsD1DailyReadLimitError(err) {
  const msg = String(err?.message || err?.cause?.message || err || "");
  return /free tier daily row read limit|daily.*row.*read.*limit|daily.*read.*limit|D1_DAILY_READ_LIMIT_EXCEEDED/i.test(
    msg
  );
}

function tpV1D1DailyReadLimitResponse(request, url, env) {
  return tpV1JsonResponse(
    request,
    url,
    env,
    {
      ok: false,
      error: "D1_DAILY_READ_LIMIT_EXCEEDED",
      detail: TP_V1_D1_READ_LIMIT_DETAIL,
    },
    503,
    { "Retry-After": "300" }
  );
}

function tpV1IsD1UniqueConstraintError(err) {
  const msg = String(err?.message || err?.cause?.message || err || "");
  return /UNIQUE constraint failed/i.test(msg);
}

function tpV1IsD1TransientOrStorageError(err) {
  if (err?.tpD1Unavailable === true || err?.code === "D1_UNAVAILABLE") {
    return true;
  }
  const msg = String(err?.message || err?.cause?.message || err || "");
  return /D1_ERROR|D1_TYPE_ERROR|SQLITE_|database is locked|no such table|no such column|disk I\/O|overloaded|D1 unavailable/i.test(
    msg
  );
}

function tpV1D1DailyWriteLimitResponse(request, url, env) {
  return tpV1JsonResponse(
    request,
    url,
    env,
    {
      ok: false,
      error: "D1_DAILY_WRITE_LIMIT_EXCEEDED",
      detail: TP_V1_D1_WRITE_LIMIT_DETAIL,
    },
    503,
    { "Retry-After": "300" }
  );
}

function tpV1D1UnavailableResponse(request, url, env) {
  return tpV1JsonResponse(
    request,
    url,
    env,
    {
      ok: false,
      error: "D1_UNAVAILABLE",
    },
    503,
    { "Retry-After": "5" }
  );
}

async function tpV1GetReadyDb(env) {
  const rawDb =
    typeof getRawD1Binding === "function"
      ? getRawD1Binding(env)
      : env?.DB || env?.MOVIE_DB || null;
  if (!rawDb) return null;
  if (typeof ensureTeleportV1Schema === "function") {
    await ensureTeleportV1Schema(env);
  }
  return rawDb;
}

function tpV1HasAnyAuthHeader(request) {
  if (!request || !request.headers) return false;
  if (String(request.headers.get("Authorization") || "").trim()) return true;
  if (String(request.headers.get("X-Teleport-Session") || "").trim()) return true;
  if (String(request.headers.get("X-Telegram-Init-Data") || "").trim()) return true;
  const devId = String(
    request.headers.get("X-Device-Id") || request.headers.get("X-TP-Device-Id") || ""
  ).trim();
  const ts = String(
    request.headers.get("X-TP-Timestamp") || request.headers.get("X-Device-Ts") || ""
  ).trim();
  const sig = String(
    request.headers.get("X-TP-Signature") || request.headers.get("X-Device-Sig") || ""
  ).trim();
  if (devId && ts && sig) return true;
  return false;
}

async function tpV1QueryAuthRowWithBotsMaskFallback(rawDb, sqlWithMask, sqlWithoutMask, bindings) {
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    return await rawDb.prepare(sqlWithMask).bind(...bindings).first();
  } catch (err) {
    const msg = String(err?.message || err?.cause?.message || err || "");
    if (!/no such column.*(started_bots_mask|is_vip)|no such table.*device_revocations/i.test(msg)) {
      throw err;
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    return await rawDb.prepare(sqlWithoutMask).bind(...bindings).first();
  }
}

const TP_V1_REVOKED_REQUEST_MAP = new WeakMap();
const TP_V1_STORAGE_CHANNELS_EMPTY_CACHE = new WeakMap();
const TP_V1_STORAGE_CHANNELS_CACHE_TTL_MS = 30000;

function tpV1GetCachedStorageChannelsEmpty(rawDb) {
  if (!rawDb) return null;
  const entry = TP_V1_STORAGE_CHANNELS_EMPTY_CACHE.get(rawDb);
  if (!entry) return null;
  if (Date.now() - entry.at > TP_V1_STORAGE_CHANNELS_CACHE_TTL_MS) {
    TP_V1_STORAGE_CHANNELS_EMPTY_CACHE.delete(rawDb);
    return null;
  }
  return entry.isEmpty;
}

function tpV1SetCachedStorageChannelsEmpty(rawDb, isEmpty) {
  if (!rawDb) return;
  TP_V1_STORAGE_CHANNELS_EMPTY_CACHE.set(rawDb, { isEmpty: Boolean(isEmpty), at: Date.now() });
}

function tpV1InvalidateStorageChannelsEmptyCache(rawDb) {
  if (!rawDb) return;
  TP_V1_STORAGE_CHANNELS_EMPTY_CACHE.delete(rawDb);
}

const TP_V1_VAULT_META_CACHE = new WeakMap();
const TP_V1_VAULT_META_CACHE_TTL_MS = 60000;

function tpV1GetCachedVaultMeta(rawDb) {
  if (!rawDb) return null;
  const entry = TP_V1_VAULT_META_CACHE.get(rawDb);
  if (!entry) return null;
  if (Date.now() - entry.at > TP_V1_VAULT_META_CACHE_TTL_MS) {
    TP_V1_VAULT_META_CACHE.delete(rawDb);
    return null;
  }
  return entry.meta;
}

function tpV1SetCachedVaultMeta(rawDb, meta) {
  if (!rawDb || !meta) return;
  TP_V1_VAULT_META_CACHE.set(rawDb, { meta, at: Date.now() });
}

function tpV1InvalidateVaultMetaCache(rawDb) {
  if (!rawDb) return;
  TP_V1_VAULT_META_CACHE.delete(rawDb);
}

function tpV1AuthRejectedResponse(request, url, env) {
  const rev = TP_V1_REVOKED_REQUEST_MAP.get(request);
  if (rev && rev.revoked) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: false,
        error: "DEVICE_REVOKED",
        device_revoked: true,
        detail: "Dieses Gerät wurde abgemeldet.",
      },
      403
    );
  }
  return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
}

async function tpV1ResolveAuthenticatedCaller(request, env, rawDb, bodyObj = null) {
  const authHeader = String(request.headers.get("Authorization") || "").trim();
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const sessionHeader = String(
    request.headers.get("X-Teleport-Session") || bearerToken || bodyObj?.session_token || ""
  ).trim();
  const reqDeviceId = String(
    request.headers.get("X-Device-Id") ||
      request.headers.get("X-TP-Device-Id") ||
      bodyObj?.device_id ||
      ""
  ).trim();

  if (sessionHeader) {
    const tok = await tpV1VerifyToken(env, "tp1s", sessionHeader);
    if (tok && tok.uh) {
      const effectiveDeviceId = String(tok.did || reqDeviceId || "").trim();
      const row = await tpV1QueryAuthRowWithBotsMaskFallback(
        rawDb,
        "SELECT u.user_hash, u.role, u.status, u.is_vip, u.started_bots_mask, d.device_id AS matched_device_id, d.delivery_tg_hash, d.last_seen_at AS device_last_seen_at, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id, CASE WHEN ?2 != '' THEN EXISTS(SELECT 1 FROM device_revocations dr WHERE dr.device_id = ?2) ELSE 0 END AS device_global_revoked FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1",
        "SELECT u.user_hash, u.role, u.status, d.device_id AS matched_device_id, d.delivery_tg_hash, d.last_seen_at AS device_last_seen_at, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1",
        [String(tok.uh), effectiveDeviceId]
      );
      const isTmaBootToken = Boolean(tok.tma);
      const isGuestPassToken = typeof tok.gp === "string" && tok.gp.trim().length > 0;
      const headerDeviceId = String(
        request.headers.get("X-Device-Id") || request.headers.get("X-TP-Device-Id") || ""
      ).trim();
      const isBoundOrHeaderDevice = Boolean(tok.did) || Boolean(headerDeviceId) || !isTmaBootToken;
      const isRowDeviceRevoked = Boolean(
        isBoundOrHeaderDevice &&
          effectiveDeviceId &&
          row &&
          row.matched_device_id &&
          row.device_revoked_at !== null
      );
      if (!isGuestPassToken && isRowDeviceRevoked) {
        TP_V1_REVOKED_REQUEST_MAP.set(request, { revoked: true, device_id: effectiveDeviceId });
        return null;
      }
      const hasInlineRevCheck = Boolean(row && row.device_global_revoked !== undefined);
      const isDeviceInRevocations = Boolean(
        effectiveDeviceId &&
          (isGuestPassToken || isBoundOrHeaderDevice) &&
          (hasInlineRevCheck
            ? Number(row.device_global_revoked || 0) === 1
            : typeof tpV14IsDeviceRevoked === "function" &&
              (await tpV14IsDeviceRevoked(rawDb, effectiveDeviceId)))
      );
      if (isGuestPassToken) {
        const gpId = String(tok.gp).trim();
        const nowMs = Date.now();
        if (isDeviceInRevocations) {
          TP_V1_REVOKED_REQUEST_MAP.set(request, { revoked: true, device_id: effectiveDeviceId });
          return null;
        }
        if (
          row &&
          row.status === "active" &&
          effectiveDeviceId &&
          tpV1IsValidSafeId(effectiveDeviceId)
        ) {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          let gpRow = null;
          try {
            gpRow = await rawDb
              .prepare(
                "SELECT pass_id, owner_user_hash, device_id, delivery_tg_hash, is_revoked, expires_at FROM guest_passes WHERE pass_id = ?1 AND owner_user_hash = ?2"
              )
              .bind(gpId, String(tok.uh))
              .first();
          } catch (gpColErr) {
            const msg = String(gpColErr?.message || gpColErr || "").toLowerCase();
            if (!msg.includes("no such column")) throw gpColErr;
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            gpRow = await rawDb
              .prepare(
                "SELECT pass_id, owner_user_hash, device_id, is_revoked, expires_at FROM guest_passes WHERE pass_id = ?1 AND owner_user_hash = ?2"
              )
              .bind(gpId, String(tok.uh))
              .first();
          }
          if (
            gpRow &&
            Number(gpRow.is_revoked || 0) === 0 &&
            Number(gpRow.expires_at || 0) > nowMs &&
            (!gpRow.device_id || String(gpRow.device_id) === effectiveDeviceId)
          ) {
            return {
              user_hash: String(row.user_hash),
              role: "guest",
              status: String(row.status),
              shadow_quarantine: false,
              is_guest: true,
              guest_pass_id: gpId,
              forced_profile_id: "guest",
              device_id: effectiveDeviceId,
              device_revocation_checked: true,
              delivery_tg_hash: String(gpRow.delivery_tg_hash || ""),
              current_key_version: Number(row.current_key_version || 1),
              min_write_key_version: Number(row.min_write_key_version || 1),
              db_epoch_id: String(row.db_epoch_id || ""),
              catalog_revision_id: Number(row.catalog_revision_id || 0),
            };
          }
          if (gpRow && Number(gpRow.is_revoked || 0) !== 0) {
            TP_V1_REVOKED_REQUEST_MAP.set(request, { revoked: true, device_id: effectiveDeviceId });
          }
        }
        return null;
      }
      if (isDeviceInRevocations) {
        TP_V1_REVOKED_REQUEST_MAP.set(request, { revoked: true, device_id: effectiveDeviceId });
        return null;
      }
      const deviceStillValid = !row
        ? false
        : !tok.did
          ? isTmaBootToken
          : row.matched_device_id
            ? row.device_revoked_at === null
            : isTmaBootToken;
      if (
        row &&
        (row.status === "active" || row.status === "shadow_quarantine") &&
        deviceStillValid
      ) {
        const isVip =
          row.status !== "shadow_quarantine" &&
          Boolean(
            Number(row.is_vip || 0) === 1 || row.role === "admin" || row.role === "trusted"
          );
        return {
          user_hash: String(row.user_hash),
          role: String(row.role || "member"),
          is_vip: isVip,
          status: String(row.status),
          shadow_quarantine: row.status === "shadow_quarantine",
          device_id: effectiveDeviceId,
          device_revocation_checked: Boolean(effectiveDeviceId && isBoundOrHeaderDevice),
          device_matched: Boolean(row.matched_device_id && row.device_revoked_at === null),
          device_last_seen_at: Number(row.device_last_seen_at || 0),
          delivery_tg_hash: effectiveDeviceId ? String(row.delivery_tg_hash ?? "") : undefined,
          started_bots_mask:
            row.started_bots_mask !== undefined && row.started_bots_mask !== null
              ? row.started_bots_mask
              : undefined,
          current_key_version: Number(row.current_key_version || 1),
          min_write_key_version: Number(row.min_write_key_version || 1),
          db_epoch_id: String(row.db_epoch_id || ""),
          catalog_revision_id: Number(row.catalog_revision_id || 0),
        };
      }
    }
  }
  const initDataRaw = String(
    request.headers.get("X-Telegram-Init-Data") ||
      bodyObj?.initData ||
      bodyObj?.init_data ||
      ""
  ).trim();
  const botToken = env?.AUTH_BOT_TOKEN || env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "";
  if (initDataRaw && botToken) {
    const strictCheck =
      typeof tpV14VerifyTelegramInitDataStrict === "function"
        ? await tpV14VerifyTelegramInitDataStrict(initDataRaw, botToken)
        : null;
    const verifiedTg = strictCheck
      ? strictCheck.ok
        ? strictCheck
        : null
      : await tpV1VerifyTelegramInitData(initDataRaw, botToken, 300);
    if (verifiedTg) {
      const userHash = await tpV1ComputeUserHash(env, verifiedTg.telegramId);
      const row = await tpV1QueryAuthRowWithBotsMaskFallback(
        rawDb,
        "SELECT u.user_hash, u.role, u.status, u.is_vip, u.started_bots_mask, d.device_id AS matched_device_id, d.delivery_tg_hash, d.last_seen_at AS device_last_seen_at, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id, CASE WHEN ?2 != '' THEN EXISTS(SELECT 1 FROM device_revocations dr WHERE dr.device_id = ?2) ELSE 0 END AS device_global_revoked FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1",
        "SELECT u.user_hash, u.role, u.status, d.device_id AS matched_device_id, d.delivery_tg_hash, d.last_seen_at AS device_last_seen_at, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1",
        [userHash, reqDeviceId]
      );
      if (reqDeviceId) {
        const inlineRev =
          row && row.device_global_revoked !== undefined
            ? Number(row.device_global_revoked || 0) === 1
            : typeof tpV14IsDeviceRevoked === "function" &&
              (await tpV14IsDeviceRevoked(rawDb, reqDeviceId));
        if (inlineRev) {
          TP_V1_REVOKED_REQUEST_MAP.set(request, { revoked: true, device_id: reqDeviceId });
          return null;
        }
      }
      if (reqDeviceId && row && row.matched_device_id && row.device_revoked_at !== null) {
        TP_V1_REVOKED_REQUEST_MAP.set(request, { revoked: true, device_id: reqDeviceId });
        return null;
      }
      if (row && (row.status === "active" || row.status === "shadow_quarantine")) {
        const isVip =
          row.status !== "shadow_quarantine" &&
          Boolean(
            Number(row.is_vip || 0) === 1 || row.role === "admin" || row.role === "trusted"
          );
        return {
          user_hash: String(row.user_hash),
          role: String(row.role || "member"),
          is_vip: isVip,
          status: String(row.status),
          shadow_quarantine: row.status === "shadow_quarantine",
          device_id: reqDeviceId,
          device_revocation_checked: Boolean(reqDeviceId),
          device_matched: Boolean(row.matched_device_id && row.device_revoked_at === null),
          device_last_seen_at: Number(row.device_last_seen_at || 0),
          delivery_tg_hash: reqDeviceId ? String(row.delivery_tg_hash ?? "") : undefined,
          started_bots_mask:
            row.started_bots_mask !== undefined && row.started_bots_mask !== null
              ? row.started_bots_mask
              : undefined,
          current_key_version: Number(row.current_key_version || 1),
          min_write_key_version: Number(row.min_write_key_version || 1),
          db_epoch_id: String(row.db_epoch_id || ""),
          catalog_revision_id: Number(row.catalog_revision_id || 0),
        };
      }
    }
  }

  // K2: Pure Browser / Standalone Ed25519 Device Signature Authentication (no Telegram initData required).
  // Canonical signing message: "TP_DEV_AUTH_V1\n<METHOD>\n<PATHNAME>\n<DEVICE_ID>\n<TIMESTAMP_MS>"
  const devSigRaw = String(
    request.headers.get("X-TP-Signature") || request.headers.get("X-Device-Sig") || ""
  ).trim();
  const devTsRaw = String(
    request.headers.get("X-TP-Timestamp") || request.headers.get("X-Device-Ts") || ""
  ).trim();
  if (
    reqDeviceId &&
    devSigRaw &&
    devTsRaw &&
    tpV1IsValidSafeId(reqDeviceId) &&
    reqDeviceId !== "*" &&
    /^[A-Za-z0-9_-]{86}$/.test(devSigRaw) &&
    /^\d{10,16}$/.test(devTsRaw)
  ) {
    const tsNum = Number(devTsRaw);
    const tsMs = devTsRaw.length <= 11 ? tsNum * 1000 : tsNum;
    const nowMs = Date.now();
    if (Number.isFinite(tsMs) && Math.abs(nowMs - tsMs) <= 120 * 1000) {
      const reqUserHashHint = String(request.headers.get("X-TP-User-Hash") || "").trim();
      const hasUserHint = Boolean(reqUserHashHint && tpV1IsValidSafeId(reqUserHashHint));
      const devRow = await tpV1QueryAuthRowWithBotsMaskFallback(
        rawDb,
        hasUserHint
          ? "SELECT u.user_hash, u.role, u.status, u.is_vip, u.started_bots_mask, d.device_id AS matched_device_id, d.device_pubkey_b64u, d.delivery_tg_hash, d.last_seen_at AS device_last_seen_at, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id, EXISTS(SELECT 1 FROM device_revocations dr WHERE dr.device_id = ?1) AS device_global_revoked FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash LEFT JOIN system_meta m ON m.id = 1 WHERE d.device_id = ?1 AND d.user_hash = ?2 ORDER BY (d.revoked_at IS NULL) DESC, d.created_at DESC LIMIT 1"
          : "SELECT u.user_hash, u.role, u.status, u.is_vip, u.started_bots_mask, d.device_id AS matched_device_id, d.device_pubkey_b64u, d.delivery_tg_hash, d.last_seen_at AS device_last_seen_at, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id, EXISTS(SELECT 1 FROM device_revocations dr WHERE dr.device_id = ?1) AS device_global_revoked FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash LEFT JOIN system_meta m ON m.id = 1 WHERE d.device_id = ?1 ORDER BY (d.revoked_at IS NULL) DESC, d.created_at DESC LIMIT 1",
        hasUserHint
          ? "SELECT u.user_hash, u.role, u.status, d.device_id AS matched_device_id, d.device_pubkey_b64u, d.delivery_tg_hash, d.last_seen_at AS device_last_seen_at, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash LEFT JOIN system_meta m ON m.id = 1 WHERE d.device_id = ?1 AND d.user_hash = ?2 ORDER BY (d.revoked_at IS NULL) DESC, d.created_at DESC LIMIT 1"
          : "SELECT u.user_hash, u.role, u.status, d.device_id AS matched_device_id, d.device_pubkey_b64u, d.delivery_tg_hash, d.last_seen_at AS device_last_seen_at, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash LEFT JOIN system_meta m ON m.id = 1 WHERE d.device_id = ?1 ORDER BY (d.revoked_at IS NULL) DESC, d.created_at DESC LIMIT 1",
        hasUserHint ? [reqDeviceId, reqUserHashHint] : [reqDeviceId]
      );
      const devGlobalRevoked =
        devRow && devRow.device_global_revoked !== undefined
          ? Number(devRow.device_global_revoked || 0) === 1
          : typeof tpV14IsDeviceRevoked === "function" &&
            (await tpV14IsDeviceRevoked(rawDb, reqDeviceId));
      if (devGlobalRevoked || (devRow && devRow.device_revoked_at !== null)) {
        TP_V1_REVOKED_REQUEST_MAP.set(request, { revoked: true, device_id: reqDeviceId });
        return null;
      }
      if (
        devRow &&
        (devRow.status === "active" || devRow.status === "shadow_quarantine") &&
        devRow.device_pubkey_b64u &&
        typeof tpV14VerifyEd25519StrictB64u === "function"
      ) {
        let reqPath = "/";
        try {
          reqPath = new URL(request.url).pathname;
        } catch {
          reqPath = "/";
        }
        const reqMethod = String(request.method || "GET").toUpperCase();
        const isMutatingMethod =
          reqMethod === "POST" || reqMethod === "PUT" || reqMethod === "PATCH" || reqMethod === "DELETE";
        const reqBodySha256Raw = String(request.headers.get("X-TP-Body-Sha256") || "")
          .trim()
          .toLowerCase();
        let sigOk = false;
        if (reqBodySha256Raw) {
          if (/^[0-9a-f]{64}$/.test(reqBodySha256Raw)) {
            const actualBodyHash = await tpV1ComputeRequestBodySha256Hex(request);
            if (actualBodyHash && tpV1TimingSafeEqualStr(reqBodySha256Raw, actualBodyHash)) {
              const sigPayloadV2 = `TP_DEV_AUTH_V2\n${reqMethod}\n${reqPath}\n${reqDeviceId}\n${devTsRaw}\n${reqBodySha256Raw}`;
              sigOk = await tpV14VerifyEd25519StrictB64u(
                String(devRow.device_pubkey_b64u),
                sigPayloadV2,
                devSigRaw
              );
            }
          }
        } else if (!isMutatingMethod) {
          const sigPayload = `TP_DEV_AUTH_V1\n${reqMethod}\n${reqPath}\n${reqDeviceId}\n${devTsRaw}`;
          sigOk = await tpV14VerifyEd25519StrictB64u(
            String(devRow.device_pubkey_b64u),
            sigPayload,
            devSigRaw
          );
        }
        if (sigOk && isMutatingMethod) {
          const replayKey = `${reqDeviceId}:${reqMethod}:${reqPath}:${devSigRaw}`;
          const replayOk = TP_V1_DURABLE_DEVSIG_REPLAY_PATHS.has(reqPath)
            ? await tpV1ConsumeDurableDevSigReplay(rawDb, replayKey, devRow.user_hash, nowMs)
            : tpV1CheckAndRememberDevSigReplay(replayKey, nowMs);
          if (!replayOk) {
            sigOk = false;
          }
        }
        if (sigOk) {
          const isVip =
            devRow.status !== "shadow_quarantine" &&
            Boolean(
              Number(devRow.is_vip || 0) === 1 ||
                devRow.role === "admin" ||
                devRow.role === "trusted"
            );
          return {
            user_hash: String(devRow.user_hash),
            role: String(devRow.role || "member"),
            is_vip: isVip,
            auth_method: "device_ed25519",
            status: String(devRow.status),
            shadow_quarantine: devRow.status === "shadow_quarantine",
            device_id: reqDeviceId,
            device_revocation_checked: true,
            device_matched: true,
            device_last_seen_at: Number(devRow.device_last_seen_at || 0),
            delivery_tg_hash: String(devRow.delivery_tg_hash ?? ""),
            started_bots_mask:
              devRow.started_bots_mask !== undefined && devRow.started_bots_mask !== null
                ? devRow.started_bots_mask
                : undefined,
            current_key_version: Number(devRow.current_key_version || 1),
            min_write_key_version: Number(devRow.min_write_key_version || 1),
            db_epoch_id: String(devRow.db_epoch_id || ""),
            catalog_revision_id: Number(devRow.catalog_revision_id || 0),
          };
        }
      }
    }
  }
  return null;
}

const TP_V1_ADMIN_BATCH_MAX_BYTES = 1024 * 1024; // 1 MB
const TP_V1_CATALOG_HEAD_TTL_MS = 60 * 1000; // 60s
const TP_V1_CATALOG_SNAP_RAM_TTL_MS = 60 * 1000; // 60s
const TP_V1_CATALOG_SNAP_RAM_MAX_ENTRIES = 64;
const TP_V1_BOT_USERNAME_TTL_MS = 10 * 60 * 1000; // 10 min
const TP_V1_IDEMPOTENCY_TTL_MS = 5 * 60 * 1000; // 5 min
const TP_V1_DELIVERY_LRU_MAX = 3;
const TP_V1_DELIVERY_TTL_MS = 36 * 60 * 60 * 1000; // 36h (< 48h Telegram deleteMessages limit)
const TP_V1_CHANNEL_WRITE_MIN_INTERVAL_MS = 3200; // >= 3.2s channel pacing

let tpV1CatalogHeadCache = {
  expiresAt: 0,
  db_epoch_id: "",
  catalog_head_rev: 0,
  current_key_version: 1,
  min_write_key_version: 1,
  catalog_total: 0,
  catalog_total_rev: -1,
  catalog_total_epoch: "",
};
const tpV1CatalogSnapRamCache = new Map();
let tpV1BotUsernameCache = { expiresAt: 0, username: "", tokenSig: "" };
const tpV1IdempotencyCache = new Map();
const tpV1SourceScrapingMap = new Map();
const tpV1ChannelWritePacingMap = new Map();
const tpV1ChunkDeliveryInflightMap = new Map();
let tpV1BotBridgeFloodUntil = 0;

function tpV1InvalidateCatalogHeadCache() {
  tpV1CatalogHeadCache.expiresAt = 0;
  tpV1CatalogHeadCache.catalog_total_rev = -1;
  tpV1CatalogSnapRamCache.clear();
  try {
    if (globalThis.__tpV1KvHeadRamCache) globalThis.__tpV1KvHeadRamCache = new WeakMap();
  } catch {}
}

const tpV1RevokedDeviceRamSet = new Set();

function tpV1MarkDeviceRevokedInRam(deviceId) {
  const cleanId = String(deviceId || "").trim();
  if (!cleanId) return;
  if (tpV1RevokedDeviceRamSet.size >= 4096) {
    const oldest = tpV1RevokedDeviceRamSet.values().next().value;
    if (oldest !== undefined) tpV1RevokedDeviceRamSet.delete(oldest);
  }
  tpV1RevokedDeviceRamSet.add(cleanId);
}

function tpV1IsDeviceRevokedInRam(deviceId) {
  const cleanId = String(deviceId || "").trim();
  return Boolean(cleanId && tpV1RevokedDeviceRamSet.has(cleanId));
}

function tpV1IsD1WriteQuotaOrTransientError(err) {
  const msg = String(err?.message || err || "");
  return /D1_ERROR|D1_TYPE_ERROR|exceeded|quota|limit|readonly|read-only|database is locked|overloaded|disk I\/O|SQLITE_FULL|SQLITE_READONLY|SQLITE_BUSY|D1 unavailable/i.test(
    msg
  );
}

// 1-Round-Trip Auth + Read Batcher: batches live D1 auth/revocation check with read-only endpoint SELECTs
// for non-guest tp1s sessions (cuts D1 round-trips in half with zero revocation staleness).
async function tpV1ResolveAuthenticatedCallerWithBatch(
  request,
  env,
  rawDb,
  buildExtraStmts,
  bodyObj = null
) {
  if (rawDb && typeof rawDb.batch === "function" && typeof buildExtraStmts === "function") {
    const authHeader = String(request.headers.get("Authorization") || "").trim();
    const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const sessionHeader = String(
      request.headers.get("X-Teleport-Session") || bearerToken || bodyObj?.session_token || ""
    ).trim();
    const reqDeviceId = String(
      request.headers.get("X-Device-Id") ||
        request.headers.get("X-TP-Device-Id") ||
        bodyObj?.device_id ||
        ""
    ).trim();
    if (sessionHeader) {
      const tok = await tpV1VerifyToken(env, "tp1s", sessionHeader);
      const isGuestPassToken = Boolean(tok && typeof tok.gp === "string" && tok.gp.trim().length > 0);
      if (tok && tok.uh && !isGuestPassToken) {
        const userHash = String(tok.uh);
        const effectiveDeviceId = String(tok.did || reqDeviceId || "").trim();
        const extraStmts = buildExtraStmts({ user_hash: userHash, device_id: effectiveDeviceId });
        if (Array.isArray(extraStmts) && extraStmts.length > 0) {
          const authSqlFull =
            "SELECT u.user_hash, u.role, u.status, u.is_vip, u.started_bots_mask, d.device_id AS matched_device_id, d.delivery_tg_hash, d.last_seen_at AS device_last_seen_at, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id, CASE WHEN ?2 != '' THEN EXISTS(SELECT 1 FROM device_revocations dr WHERE dr.device_id = ?2) ELSE 0 END AS device_global_revoked FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1";
          const authSqlFallback =
            "SELECT u.user_hash, u.role, u.status, d.device_id AS matched_device_id, d.delivery_tg_hash, d.last_seen_at AS device_last_seen_at, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1";
          let batchRes = null;
          try {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            batchRes = await rawDb.batch([
              rawDb.prepare(authSqlFull).bind(userHash, effectiveDeviceId),
              ...extraStmts,
            ]);
          } catch (err) {
            const msg = String(err?.message || err?.cause?.message || err || "");
            if (/no such column.*(started_bots_mask|is_vip)|no such table.*device_revocations/i.test(msg)) {
              try {
                if (typeof countD1Subrequest === "function") countD1Subrequest();
                batchRes = await rawDb.batch([
                  rawDb.prepare(authSqlFallback).bind(userHash, effectiveDeviceId),
                  ...extraStmts,
                ]);
              } catch {
                batchRes = null;
              }
            } else if (/no such column|no such table/i.test(msg)) {
              batchRes = null;
            } else {
              throw err;
            }
          }
          if (Array.isArray(batchRes) && batchRes.length === 1 + extraStmts.length) {
            const row = Array.isArray(batchRes[0]?.results) ? batchRes[0].results[0] || null : null;
            const isTmaBootToken = Boolean(tok.tma);
            const headerDeviceId = String(
              request.headers.get("X-Device-Id") || request.headers.get("X-TP-Device-Id") || ""
            ).trim();
            const isBoundOrHeaderDevice =
              Boolean(tok.did) || Boolean(headerDeviceId) || !isTmaBootToken;
            const isRowDeviceRevoked = Boolean(
              isBoundOrHeaderDevice &&
                effectiveDeviceId &&
                row &&
                row.matched_device_id &&
                row.device_revoked_at !== null
            );
            if (isRowDeviceRevoked) {
              TP_V1_REVOKED_REQUEST_MAP.set(request, { revoked: true, device_id: effectiveDeviceId });
              return { caller: null, batchResults: null };
            }
            const hasInlineRevCheck = Boolean(row && row.device_global_revoked !== undefined);
            const isDeviceInRevocations = Boolean(
              effectiveDeviceId &&
                isBoundOrHeaderDevice &&
                (hasInlineRevCheck
                  ? Number(row.device_global_revoked || 0) === 1
                  : typeof tpV14IsDeviceRevoked === "function" &&
                    (await tpV14IsDeviceRevoked(rawDb, effectiveDeviceId)))
            );
            if (isDeviceInRevocations) {
              TP_V1_REVOKED_REQUEST_MAP.set(request, { revoked: true, device_id: effectiveDeviceId });
              return { caller: null, batchResults: null };
            }
            const deviceStillValid = !row
              ? false
              : !tok.did
                ? isTmaBootToken
                : row.matched_device_id
                  ? row.device_revoked_at === null
                  : isTmaBootToken;
            if (
              row &&
              (row.status === "active" || row.status === "shadow_quarantine") &&
              deviceStillValid
            ) {
              const isVip =
                row.status !== "shadow_quarantine" &&
                Boolean(
                  Number(row.is_vip || 0) === 1 || row.role === "admin" || row.role === "trusted"
                );
              const caller = {
                user_hash: String(row.user_hash),
                role: String(row.role || "member"),
                is_vip: isVip,
                status: String(row.status),
                shadow_quarantine: row.status === "shadow_quarantine",
                device_id: effectiveDeviceId,
                device_revocation_checked: Boolean(effectiveDeviceId && isBoundOrHeaderDevice),
                device_matched: Boolean(row.matched_device_id && row.device_revoked_at === null),
                device_last_seen_at: Number(row.device_last_seen_at || 0),
                delivery_tg_hash: effectiveDeviceId ? String(row.delivery_tg_hash ?? "") : undefined,
                started_bots_mask:
                  row.started_bots_mask !== undefined && row.started_bots_mask !== null
                    ? row.started_bots_mask
                    : undefined,
                current_key_version: Number(row.current_key_version || 1),
                min_write_key_version: Number(row.min_write_key_version || 1),
                db_epoch_id: String(row.db_epoch_id || ""),
                catalog_revision_id: Number(row.catalog_revision_id || 0),
              };
              return { caller, batchResults: batchRes.slice(1) };
            }
            return { caller: null, batchResults: null };
          }
        }
      }
    }
  }
  const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, bodyObj);
  return { caller, batchResults: null };
}

async function tpV1ResolveStatelessTp1sCaller(request, env, bodyObj = null) {
  const authHeader = String(request.headers.get("Authorization") || "").trim();
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const sessionHeader = String(
    request.headers.get("X-Teleport-Session") || bearerToken || bodyObj?.session_token || ""
  ).trim();
  if (!sessionHeader) return null;
  const tok = await tpV1VerifyToken(env, "tp1s", sessionHeader);
  if (!tok || !tok.uh) return null;
  const reqDeviceId = String(
    request.headers.get("X-Device-Id") ||
      request.headers.get("X-TP-Device-Id") ||
      bodyObj?.device_id ||
      ""
  ).trim();
  const effectiveDeviceId = String(tok.did || reqDeviceId || "").trim();
  if (effectiveDeviceId && tpV1IsDeviceRevokedInRam(effectiveDeviceId)) {
    TP_V1_REVOKED_REQUEST_MAP.set(request, { revoked: true, device_id: effectiveDeviceId });
    return null;
  }
  const isGuestPassToken = typeof tok.gp === "string" && tok.gp.trim().length > 0;
  const roleStr = isGuestPassToken ? "guest" : String(tok.role || "member");
  const isVip = !isGuestPassToken && (roleStr === "admin" || roleStr === "trusted" || Boolean(tok.vip));
  return {
    user_hash: String(tok.uh),
    role: roleStr,
    is_vip: isVip,
    status: "active",
    shadow_quarantine: false,
    is_guest: isGuestPassToken,
    guest_pass_id: isGuestPassToken ? String(tok.gp).trim() : "",
    forced_profile_id: isGuestPassToken ? "guest" : undefined,
    device_id: effectiveDeviceId,
    device_revocation_checked: true,
    device_matched: Boolean(effectiveDeviceId),
    delivery_tg_hash: String(tok.dth || ""),
    started_bots_mask: tok.sbm !== undefined ? tok.sbm : 1,
    current_key_version: Number(tok.kv || tpV1CatalogHeadCache.current_key_version || 1),
    min_write_key_version: Number(tpV1CatalogHeadCache.min_write_key_version || 1),
    db_epoch_id: String(tok.ep || tpV1CatalogHeadCache.db_epoch_id || ""),
    catalog_revision_id: Number(tpV1CatalogHeadCache.catalog_head_rev || 0),
    stateless_auth: true,
  };
}

async function tpV1PublishCatalogHeadToKv(env, patch = {}, url = null, ctx = null) {
  try {
    const kvBinding =
      env?.MOVIE_SAVED && typeof env.MOVIE_SAVED.put === "function" ? env.MOVIE_SAVED : null;
    const now = Date.now();
    let prev = null;
    if (kvBinding && typeof kvBinding.get === "function") {
      try {
        const raw = await kvBinding.get("tp_catalog_head_v1");
        if (raw) prev = JSON.parse(raw);
      } catch {}
    }
    const nextEpoch = String(
      patch.db_epoch_id || prev?.db_epoch_id || tpV1CatalogHeadCache.db_epoch_id || ""
    ).trim();
    const epochChanged = Boolean(nextEpoch && prev?.db_epoch_id && nextEpoch !== prev.db_epoch_id);
    const prevCatalogRev = epochChanged ? 0 : Number(prev?.catalog_head_rev || 0);
    const prevSnapRev = epochChanged ? 0 : Number(prev?.snapshot_rev || 0);
    const nextCatalogRev =
      patch.catalog_head_rev !== undefined
        ? Math.max(prevCatalogRev, Number(patch.catalog_head_rev || 0))
        : Math.max(prevCatalogRev, Number(patch.snapshot_rev || 0));
    const nextSnapRev =
      patch.snapshot_rev !== undefined
        ? Math.max(prevSnapRev, Number(patch.snapshot_rev || 0))
        : prevSnapRev;
    const headObj = {
      schema: 1,
      db_epoch_id: nextEpoch,
      catalog_head_rev: nextCatalogRev,
      snapshot_rev: nextSnapRev,
      current_key_version: Math.max(
        1,
        Number(patch.current_key_version || prev?.current_key_version || tpV1CatalogHeadCache.current_key_version || 1)
      ),
      min_write_key_version: Math.max(
        1,
        Number(patch.min_write_key_version || prev?.min_write_key_version || tpV1CatalogHeadCache.min_write_key_version || 1)
      ),
      catalog_total:
        patch.catalog_total !== undefined
          ? Math.max(0, Number(patch.catalog_total || 0))
          : Math.max(0, Number(prev?.catalog_total || tpV1CatalogHeadCache.catalog_total || 0)),
      kv_snapshot_available: Boolean(nextSnapRev > 0 || prev?.kv_snapshot_available),
      updated_at: now,
    };
    tpV1CatalogHeadCache = {
      expiresAt: now + TP_V1_CATALOG_HEAD_TTL_MS,
      db_epoch_id: headObj.db_epoch_id,
      catalog_head_rev: headObj.catalog_head_rev,
      current_key_version: headObj.current_key_version,
      min_write_key_version: headObj.min_write_key_version,
      catalog_total: headObj.catalog_total,
      catalog_total_rev: headObj.catalog_head_rev,
      catalog_total_epoch: headObj.db_epoch_id,
    };
    if (kvBinding) {
      await kvBinding.put("tp_catalog_head_v1", JSON.stringify(headObj));
      const ramMap =
        globalThis.__tpV1KvHeadRamCache ||
        (globalThis.__tpV1KvHeadRamCache = new WeakMap());
      ramMap.set(kvBinding, { head: headObj, expiresAt: now + 30_000 });
    }
    if (
      url &&
      typeof caches !== "undefined" &&
      caches?.default &&
      typeof tpV1BuildEdgeCacheKey === "function"
    ) {
      try {
        const headEdgeKey = tpV1BuildEdgeCacheKey(url, "/kv-head/v1");
        const delPromise = caches.default.delete(headEdgeKey).catch(() => false);
        if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(delPromise);
        else await delPromise;
      } catch {}
    }
    return headObj;
  } catch {
    return null;
  }
}

async function tpV1ReadCatalogHeadZeroD1(env, rawDb = null, url = null, ctx = null) {
  const now = Date.now();
  const kvBinding =
    env?.MOVIE_SAVED && typeof env.MOVIE_SAVED.get === "function" ? env.MOVIE_SAVED : null;

  // 1. Isolate-RAM KV-Head cache (0 D1 reads, 0 KV reads)
  if (kvBinding) {
    const ramMap =
      globalThis.__tpV1KvHeadRamCache ||
      (globalThis.__tpV1KvHeadRamCache = new WeakMap());
    const cached = ramMap.get(kvBinding);
    if (cached && cached.expiresAt > now && cached.head) {
      return { ...cached.head, source: "ram_kv_head", d1_reads: 0 };
    }
    // 1b. Cloudflare Edge Cache (0 D1 reads, 0 KV reads across fresh isolates on Custom Domain)
    const headEdgeCache =
      url && typeof caches !== "undefined" && caches?.default && typeof tpV1BuildEdgeCacheKey === "function"
        ? caches.default
        : null;
    const headEdgeKey = headEdgeCache ? tpV1BuildEdgeCacheKey(url, "/kv-head/v1") : "";
    if (headEdgeCache && headEdgeKey) {
      try {
        const edgeHit = await headEdgeCache.match(headEdgeKey);
        if (edgeHit) {
          const edgeObj = JSON.parse(await edgeHit.text());
          if (edgeObj && typeof edgeObj === "object") {
            ramMap.set(kvBinding, { head: edgeObj, expiresAt: now + 30_000 });
            return { ...edgeObj, source: "edge_kv_head", d1_reads: 0 };
          }
        }
      } catch {}
    }
    // 2. Single KV read on tp_catalog_head_v1 first (50% fewer KV reads on cold isolates!)
    //    Only read tp_catalog_snapshot_v1:manifest if head key is absent; merge warm RAM manifest if available.
    try {
      const headRaw = await kvBinding.get("tp_catalog_head_v1").catch(() => null);
      let headObj = null;
      if (headRaw) {
        try {
          headObj = JSON.parse(headRaw);
        } catch {}
      }
      const ramSnapEntry = globalThis.__tpV1KvSnapManifestCache?.get(kvBinding);
      let snapObj =
        ramSnapEntry && ramSnapEntry.expiresAt > now && ramSnapEntry.manifestObj
          ? ramSnapEntry.manifestObj
          : null;
      if (!headObj && !snapObj) {
        const snapRaw = await kvBinding.get("tp_catalog_snapshot_v1:manifest").catch(() => null);
        if (snapRaw) {
          try {
            snapObj = JSON.parse(snapRaw);
          } catch {}
        }
      }
      if (headObj || snapObj) {
        const snapRev = Math.max(
          Number(headObj?.snapshot_rev || 0),
          Number(snapObj?.snapshot_rev ?? snapObj?.snapshot_revision_id ?? 0)
        );
        const epochId = String(headObj?.db_epoch_id || snapObj?.db_epoch_id || "").trim();
        const catRev = Math.max(Number(headObj?.catalog_head_rev || 0), snapRev);
        const merged = {
          db_epoch_id: epochId,
          catalog_head_rev: catRev,
          snapshot_rev: snapRev,
          current_key_version: Math.max(1, Number(headObj?.current_key_version || snapObj?.key_version || 1)),
          min_write_key_version: Math.max(1, Number(headObj?.min_write_key_version || 1)),
          catalog_total: Math.max(0, Number(headObj?.catalog_total || snapObj?.total_items || 0)),
          kv_snapshot_available: Boolean(headObj?.kv_snapshot_available || (snapObj && snapRev > 0) || snapRev > 0),
          updated_at: Number(headObj?.updated_at || now),
        };
        ramMap.set(kvBinding, { head: merged, expiresAt: now + 30_000 });
        if (headEdgeCache && headEdgeKey) {
          try {
            const putPromise = headEdgeCache
              .put(
                headEdgeKey,
                new Response(JSON.stringify(merged), {
                  status: 200,
                  headers: {
                    "Content-Type": "application/json; charset=utf-8",
                    "Cache-Control": "public, max-age=30",
                  },
                })
              )
              .catch(() => {});
            if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(putPromise);
          } catch {}
        }
        return { ...merged, source: headObj ? "kv_head" : "kv_snapshot", d1_reads: 0 };
      }
    } catch {}
  }

  // 3. Isolate-RAM D1 head cache (0 D1 reads)
  if (tpV1CatalogHeadCache.expiresAt > now && tpV1CatalogHeadCache.db_epoch_id) {
    return {
      db_epoch_id: tpV1CatalogHeadCache.db_epoch_id,
      catalog_head_rev: Number(tpV1CatalogHeadCache.catalog_head_rev || 0),
      snapshot_rev: 0,
      current_key_version: Number(tpV1CatalogHeadCache.current_key_version || 1),
      min_write_key_version: Number(tpV1CatalogHeadCache.min_write_key_version || 1),
      catalog_total: Number(tpV1CatalogHeadCache.catalog_total || 0),
      kv_snapshot_available: false,
      updated_at: now,
      source: "ram_d1_head",
      d1_reads: 0,
    };
  }

  // 4. Cold-miss fallback: 1 single lightweight D1 read on system_meta, then mirror to KV
  if (rawDb) {
    try {
      const meta = await tpV1GetCatalogHeadMeta(rawDb, null);
      const published = {
        db_epoch_id: String(meta.db_epoch_id || "ep_default"),
        catalog_head_rev: Number(meta.catalog_head_rev || 0),
        snapshot_rev: 0,
        current_key_version: Number(meta.current_key_version || 1),
        min_write_key_version: Number(meta.min_write_key_version || 1),
        catalog_total: Number(meta.catalog_total || 0),
        kv_snapshot_available: false,
        updated_at: now,
      };
      if (kvBinding) {
        void tpV1PublishCatalogHeadToKv(env, published).catch(() => {});
      }
      return { ...published, source: "d1_cold_prime", d1_reads: 1 };
    } catch {}
  }

  return null;
}

async function tpV1GetCatalogTotalCountCached(rawDb, headMeta) {
  const rev = Number(headMeta && headMeta.catalog_head_rev || 0);
  const ep = String(headMeta && headMeta.db_epoch_id || "");
  if (
    tpV1CatalogHeadCache.catalog_total > 0 &&
    tpV1CatalogHeadCache.catalog_total_rev === rev &&
    tpV1CatalogHeadCache.catalog_total_epoch === ep
  ) {
    return tpV1CatalogHeadCache.catalog_total;
  }
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare("SELECT COUNT(1) AS c FROM media_catalog WHERE is_deleted = 0")
      .first();
    const count = Math.max(0, Number(row && row.c || 0));
    tpV1CatalogHeadCache.catalog_total = count;
    tpV1CatalogHeadCache.catalog_total_rev = rev;
    tpV1CatalogHeadCache.catalog_total_epoch = ep;
    return count;
  } catch (_cntErr) {
    return Math.max(0, Number(tpV1CatalogHeadCache.catalog_total || 0));
  }
}

function tpV1SeedCatalogHeadCacheFromMeta(meta) {
  if (!meta || typeof meta !== "object") return;
  const epoch = String(meta.db_epoch_id || "").trim();
  const rev = Number(meta.catalog_revision_id);
  const kv = Number(meta.current_key_version || 0);
  const minKv = Number(meta.min_write_key_version || 0);
  if (!epoch || !Number.isFinite(rev) || rev < 0 || kv < 1 || minKv < 1) return;
  const now = Date.now();
  if (
    tpV1CatalogHeadCache.db_epoch_id !== epoch ||
    tpV1CatalogHeadCache.catalog_head_rev !== rev ||
    tpV1CatalogHeadCache.current_key_version !== kv ||
    tpV1CatalogHeadCache.min_write_key_version !== minKv
  ) {
    tpV1CatalogSnapRamCache.clear();
  }
  tpV1CatalogHeadCache = {
    expiresAt: now + TP_V1_CATALOG_HEAD_TTL_MS,
    db_epoch_id: epoch,
    catalog_head_rev: rev,
    current_key_version: kv,
    min_write_key_version: minKv,
    catalog_total: tpV1CatalogHeadCache.catalog_total || 0,
    catalog_total_rev: tpV1CatalogHeadCache.catalog_total_rev ?? -1,
    catalog_total_epoch: tpV1CatalogHeadCache.catalog_total_epoch || "",
  };
}

async function tpV1GetCatalogHeadMeta(rawDb, fallbackCaller = null) {
  const now = Date.now();
  const hasFreshCallerMeta = Boolean(
    fallbackCaller &&
    typeof fallbackCaller === "object" &&
    String(fallbackCaller.db_epoch_id || "").trim() !== "" &&
    fallbackCaller.catalog_revision_id !== undefined &&
    fallbackCaller.catalog_revision_id !== null &&
    Number.isFinite(Number(fallbackCaller.catalog_revision_id)) &&
    Number(fallbackCaller.current_key_version || 0) >= 1 &&
    Number(fallbackCaller.min_write_key_version || 0) >= 1
  );
  if (hasFreshCallerMeta) {
    const callerEpoch = String(fallbackCaller.db_epoch_id).trim();
    const callerRev = Number(fallbackCaller.catalog_revision_id);
    const callerKv = Number(fallbackCaller.current_key_version);
    const callerMinKv = Number(fallbackCaller.min_write_key_version);
    if (
      tpV1CatalogHeadCache.db_epoch_id !== callerEpoch ||
      tpV1CatalogHeadCache.catalog_head_rev !== callerRev ||
      tpV1CatalogHeadCache.current_key_version !== callerKv ||
      tpV1CatalogHeadCache.min_write_key_version !== callerMinKv
    ) {
      tpV1CatalogSnapRamCache.clear();
    }
    tpV1CatalogHeadCache = {
      expiresAt: now + TP_V1_CATALOG_HEAD_TTL_MS,
      db_epoch_id: callerEpoch,
      catalog_head_rev: callerRev,
      current_key_version: callerKv,
      min_write_key_version: callerMinKv,
      catalog_total: tpV1CatalogHeadCache.catalog_total || 0,
      catalog_total_rev: tpV1CatalogHeadCache.catalog_total_rev ?? -1,
      catalog_total_epoch: tpV1CatalogHeadCache.catalog_total_epoch || "",
    };
    return tpV1CatalogHeadCache;
  }
  if (tpV1CatalogHeadCache.expiresAt > now && tpV1CatalogHeadCache.db_epoch_id) {
    return tpV1CatalogHeadCache;
  }
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const meta = await rawDb
    .prepare(
      "SELECT db_epoch_id, catalog_revision_id, current_key_version, min_write_key_version FROM system_meta WHERE id = 1"
    )
    .first();
  const nextEpoch = String(meta?.db_epoch_id || fallbackCaller?.db_epoch_id || "ep_default");
  const nextRev = Number(meta?.catalog_revision_id ?? fallbackCaller?.catalog_revision_id ?? 0);
  const nextKv = Number(meta?.current_key_version || fallbackCaller?.current_key_version || 1);
  const nextMinKv = Number(meta?.min_write_key_version || fallbackCaller?.min_write_key_version || 1);
  if (
    tpV1CatalogHeadCache.db_epoch_id !== nextEpoch ||
    tpV1CatalogHeadCache.catalog_head_rev !== nextRev ||
    tpV1CatalogHeadCache.current_key_version !== nextKv ||
    tpV1CatalogHeadCache.min_write_key_version !== nextMinKv
  ) {
    tpV1CatalogSnapRamCache.clear();
  }
  tpV1CatalogHeadCache = {
    expiresAt: now + TP_V1_CATALOG_HEAD_TTL_MS,
    db_epoch_id: nextEpoch,
    catalog_head_rev: nextRev,
    current_key_version: nextKv,
    min_write_key_version: nextMinKv,
    catalog_total: tpV1CatalogHeadCache.catalog_total || 0,
    catalog_total_rev: tpV1CatalogHeadCache.catalog_total_rev ?? -1,
    catalog_total_epoch: tpV1CatalogHeadCache.catalog_total_epoch || "",
  };
  return tpV1CatalogHeadCache;
}

function tpV1PutCatalogSnapRam(cacheKey, jsonString, etag) {
  const now = Date.now();
  for (const [k, v] of tpV1CatalogSnapRamCache.entries()) {
    if (v.expiresAt <= now) tpV1CatalogSnapRamCache.delete(k);
  }
  while (tpV1CatalogSnapRamCache.size >= TP_V1_CATALOG_SNAP_RAM_MAX_ENTRIES) {
    const oldestKey = tpV1CatalogSnapRamCache.keys().next().value;
    if (oldestKey === undefined) break;
    tpV1CatalogSnapRamCache.delete(oldestKey);
  }
  tpV1CatalogSnapRamCache.set(cacheKey, {
    jsonString,
    etag,
    expiresAt: now + TP_V1_CATALOG_SNAP_RAM_TTL_MS,
  });
}

function tpV1GetCatalogSnapRam(cacheKey) {
  const entry = tpV1CatalogSnapRamCache.get(cacheKey);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    tpV1CatalogSnapRamCache.delete(cacheKey);
    return null;
  }
  return entry;
}

function tpV1RandomHex(byteLen = 8) {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return tpV1BytesToHex(buf);
}

function tpV1TimeoutSignal(ms) {
  try {
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      return AbortSignal.timeout(ms);
    }
  } catch {}
  return undefined;
}

function tpV1RedactBotToken(text, botToken = "") {
  let s = String(text ?? "");
  const tok = String(botToken || "").trim();
  if (tok) {
    s = s.split(tok).join("<REDACTED>");
  }
  return s.replace(/\bbot\d+:[A-Za-z0-9_-]{20,}/gi, "bot<REDACTED>");
}

async function tpV1ResolveActiveBotUsername(env) {
  const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
  const envFallback = String(
    env?.BOT_USERNAME || env?.TELEGRAM_BOT_USERNAME || env?.ACTIVE_BOT_USERNAME || ""
  )
    .trim()
    .replace(/^@/, "");
  const now = Date.now();
  const tokenPrefix = botToken.slice(0, 12);
  if (
    tpV1BotUsernameCache.expiresAt > now &&
    tpV1BotUsernameCache.username &&
    tpV1BotUsernameCache.tokenSig === tokenPrefix
  ) {
    return tpV1BotUsernameCache.username;
  }
  if (!botToken) {
    return envFallback;
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/getMe`, {
      method: "GET",
      signal: tpV1TimeoutSignal(6000),
    });
    if (res.ok) {
      const data = await res.json();
      const uname = String(data?.result?.username || "")
        .trim()
        .replace(/^@/, "");
      if (uname) {
        tpV1BotUsernameCache = {
          expiresAt: now + TP_V1_BOT_USERNAME_TTL_MS,
          username: uname,
          tokenSig: tokenPrefix,
        };
        return uname;
      }
    } else {
      console.warn(`[tpV1ResolveActiveBotUsername] Telegram getMe HTTP ${res.status}`);
    }
  } catch (err) {
    console.warn(
      "[tpV1ResolveActiveBotUsername] Telegram getMe failed:",
      String(err?.message || err || "unknown").replace(/bot\d+:[A-Za-z0-9_-]+/gi, "bot[REDACTED]")
    );
  }
  return (
    (tpV1BotUsernameCache.tokenSig === tokenPrefix ? tpV1BotUsernameCache.username : "") ||
    envFallback
  );
}

function tpV1EvaluateSeriesScrapingBudget(userHash, mediaId) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxDistinctMediaPerMin = 40;
  const key = String(userHash || "anon");
  const seriesGroupKey = String(mediaId || "").trim();
  let state = tpV1SourceScrapingMap.get(key);
  if (!state || now >= state.resetAt) {
    state = {
      resetAt: now + windowMs,
      distinctMediaIds: new Set(),
    };
    tpV1SourceScrapingMap.set(key, state);
  }
  // Binge-watching protection: multiple episodes of the SAME media_id share 1 group key
  if (state.distinctMediaIds.has(seriesGroupKey)) {
    return { ok: true, retryAfterMs: 0 };
  }
  if (state.distinctMediaIds.size >= maxDistinctMediaPerMin) {
    const retryAfterMs = Math.max(1000, state.resetAt - now);
    return { ok: false, retryAfterMs };
  }
  state.distinctMediaIds.add(seriesGroupKey);
  while (tpV1SourceScrapingMap.size > 500) {
    const oldest = tpV1SourceScrapingMap.keys().next().value;
    if (oldest === undefined) break;
    tpV1SourceScrapingMap.delete(oldest);
  }
  return { ok: true, retryAfterMs: 0 };
}

function tpV1GetIdempotentResponse(cacheScopeKey) {
  const entry = tpV1IdempotencyCache.get(cacheScopeKey);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    tpV1IdempotencyCache.delete(cacheScopeKey);
    return null;
  }
  return entry;
}

function tpV1SetIdempotentResponse(cacheScopeKey, status, payload) {
  const now = Date.now();
  for (const [k, v] of tpV1IdempotencyCache.entries()) {
    if (v.expiresAt <= now) tpV1IdempotencyCache.delete(k);
  }
  while (tpV1IdempotencyCache.size >= 500) {
    const oldest = tpV1IdempotencyCache.keys().next().value;
    if (oldest === undefined) break;
    tpV1IdempotencyCache.delete(oldest);
  }
  tpV1IdempotencyCache.set(cacheScopeKey, {
    status,
    payload,
    expiresAt: now + TP_V1_IDEMPOTENCY_TTL_MS,
  });
}

async function tpV1LookupIdempotentResponse(rawDb, cacheScopeKey) {
  if (!cacheScopeKey) return null;
  const ramHit = tpV1GetIdempotentResponse(cacheScopeKey);
  if (ramHit) return ramHit;
  if (!rawDb) return null;
  let row = null;
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    row = await rawDb
      .prepare(
        "SELECT status_code, response_json, expires_at FROM user_state_idempotency WHERE idem_key = ?1 AND expires_at > ?2"
      )
      .bind(cacheScopeKey, Date.now())
      .first();
  } catch (err) {
    if (tpV1IsD1DailyWriteLimitError(err) || tpV1IsD1TransientOrStorageError(err)) {
      throw err;
    }
    console.error(
      "[tpV1LookupIdempotentResponse] unexpected D1 error:",
      String(err?.message || err || "")
    );
    const unavailable = new Error(
      `D1_UNAVAILABLE: ${String(err?.message || err || "idempotency_lookup_failed")}`
    );
    unavailable.tpD1Unavailable = true;
    throw unavailable;
  }
  if (!row || !row.response_json) return null;
  try {
    const parsed = JSON.parse(String(row.response_json));
    const status = Number(row.status_code || 200);
    tpV1SetIdempotentResponse(cacheScopeKey, status, parsed);
    return { status, payload: parsed, expiresAt: Number(row.expires_at || Date.now() + TP_V1_IDEMPOTENCY_TTL_MS) };
  } catch (err) {
    console.warn(
      "[tpV1LookupIdempotentResponse] corrupted response_json:",
      String(err?.message || err || "")
    );
    return null;
  }
}

async function tpV1PersistIdempotentResponse(rawDb, cacheScopeKey, status, payload) {
  if (!cacheScopeKey) return false;
  tpV1SetIdempotentResponse(cacheScopeKey, status, payload);
  if (!rawDb) return false;
  const now = Date.now();
  const expiresAt = now + TP_V1_IDEMPOTENCY_TTL_MS;
  const jsonStr = JSON.stringify(payload);
  try {
    await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO user_state_idempotency (idem_key, status_code, response_json, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(idem_key) DO UPDATE SET status_code = excluded.status_code, response_json = excluded.response_json, expires_at = excluded.expires_at"
        )
        .bind(cacheScopeKey, status, jsonStr, expiresAt, now),
    ]);
    return true;
  } catch (err) {
    const reason = tpV1IsD1DailyWriteLimitError(err)
      ? "D1_DAILY_WRITE_LIMIT_EXCEEDED"
      : String(err?.message || err || "");
    console.warn("[tpV1PersistIdempotentResponse] non-fatal D1 persist failed:", reason);
    return false;
  }
}

async function tpV1RunD1BatchWithRetry(rawDb, stmts) {
  const exec = async () => {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    return await rawDb.batch(stmts);
  };
  if (typeof d1WriteWithRetry === "function") {
    return await d1WriteWithRetry(exec);
  }
  return await exec();
}

async function tpV1VerifyAdminEd25519Gate(request, url, env, rawDb, rawBodyBytes) {
  const rawOrigin = String(request.headers.get("Origin") || "").trim().toLowerCase();
  if (rawOrigin === "null") {
    return { ok: false, status: 403, error: "FORBIDDEN_NULL_ORIGIN" };
  }
  const tsHeader = String(
    request.headers.get("X-Admin-Timestamp") ||
      request.headers.get("X-TP-Timestamp") ||
      ""
  ).trim();
  const nonceHeader = String(request.headers.get("X-Admin-Nonce") || "").trim();
  const sigHeader = String(
    request.headers.get("X-Admin-Sig") ||
      request.headers.get("X-Admin-Signature") ||
      request.headers.get("X-TP-Signature") ||
      ""
  ).trim();
  if (!tsHeader || !nonceHeader || !sigHeader) {
    return { ok: false, status: 401, error: "ADMIN_HEADERS_MISSING" };
  }
  if (!/^\d{10,16}$/.test(tsHeader)) {
    return { ok: false, status: 401, error: "ADMIN_TIMESTAMP_OUT_OF_WINDOW" };
  }
  if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(nonceHeader)) {
    return { ok: false, status: 400, error: "INVALID_ADMIN_NONCE" };
  }
  const tsMs = Number(tsHeader);
  const now = Date.now();
  if (!Number.isFinite(tsMs) || Math.abs(now - tsMs) > 60000) {
    return { ok: false, status: 401, error: "ADMIN_TIMESTAMP_OUT_OF_WINDOW" };
  }
  const adminPubKey = tpV1NormalizeAdminPubKeyB64u(
    env?.ADMIN_ED25519_PUBLIC_KEY || env?.TELEPORT_ADMIN_PUBKEY || ""
  );
  if (!adminPubKey) {
    return { ok: false, status: 503, error: "ADMIN_PUBLIC_KEY_NOT_CONFIGURED" };
  }
  const bodyHashHex = await tpV1Sha256Hex(rawBodyBytes);
  const canonicalMessage = [
    request.method.toUpperCase(),
    url.pathname + url.search,
    bodyHashHex,
    tsHeader,
    nonceHeader,
  ].join("\n");
  const sigValid =
    typeof tpV14VerifyEd25519StrictB64u === "function"
      ? await tpV14VerifyEd25519StrictB64u(adminPubKey, canonicalMessage, sigHeader)
      : await tpV1VerifyEd25519B64u(adminPubKey, canonicalMessage, sigHeader);
  if (!sigValid) {
    return { ok: false, status: 403, error: "ADMIN_SIGNATURE_INVALID" };
  }
  const namespacedNonce = `adm:${nonceHeader}`;
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await rawDb
      .prepare(
        "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, 'admin', ?2, ?3)"
      )
      .bind(namespacedNonce, now + 300000, now)
      .run();
  } catch (err) {
    if (tpV1IsD1DailyReadLimitError(err)) {
      return {
        ok: false,
        status: 503,
        error: "D1_DAILY_READ_LIMIT_EXCEEDED",
        detail: TP_V1_D1_READ_LIMIT_DETAIL,
      };
    }
    if (tpV1IsD1DailyWriteLimitError(err)) {
      return {
        ok: false,
        status: 503,
        error: "D1_DAILY_WRITE_LIMIT_EXCEEDED",
        detail: TP_V1_D1_WRITE_LIMIT_DETAIL,
      };
    }
    if (tpV1IsD1UniqueConstraintError(err)) {
      return { ok: false, status: 409, error: "ADMIN_NONCE_REPLAYED" };
    }
    return { ok: false, status: 503, error: "D1_UNAVAILABLE" };
  }
  return { ok: true };
}

async function handleTeleportV1CoreRequest(request, url, env, ctx) {
  try {
    return await handleTeleportV1CoreRequestInner(request, url, env, ctx);
  } catch (err) {
    if (
      err?.code === "SERVER_MISCONFIGURED_PEPPER" ||
      err?.message === "SERVER_MISCONFIGURED_PEPPER"
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SERVER_MISCONFIGURED_PEPPER" },
        500
      );
    }
    if (tpV1IsD1DailyReadLimitError(err)) {
      return tpV1D1DailyReadLimitResponse(request, url, env);
    }
    if (tpV1IsD1DailyWriteLimitError(err)) {
      return tpV1D1DailyWriteLimitResponse(request, url, env);
    }
    if (tpV1IsD1TransientOrStorageError(err)) {
      return tpV1D1UnavailableResponse(request, url, env);
    }
    throw err;
  }
}

async function handleTeleportV1CoreRequestInner(request, url, env, ctx) {
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  // Webhook V1.5 Airlock & Bot-Loop-Breaker (strict Webhook-Clone-Guard: NEVER consume original body before fallthrough!)
  if (method === "POST" && (pathname === "/" || pathname === "/webhook" || pathname === "/webhook/")) {
    const expectedHookSecret = tpV1GetWebhookSecret(env);
    const providedHookSecret = String(request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "").trim();
    if (!expectedHookSecret || !providedHookSecret || !tpV1TimingSafeEqualStr(providedHookSecret, expectedHookSecret)) {
      return null;
    }
    const clonedWebhookReq = request.clone();
    const parsedWebhook = await tpV1ReadJsonBodyLimited(clonedWebhookReq, 65536);
    const upd = parsedWebhook.ok ? parsedWebhook.body : null;
    if (upd && typeof upd === "object") {
      // Hard Bot-Loop-Breaker + TPMESH1. Verification (CONTRACT §7.3)
      if (upd.message?.from?.is_bot === true) {
        const msgTxt = String(upd.message.text || upd.message.caption || "").trim();
        if (!msgTxt.startsWith("TPMESH1.")) {
          return new Response("OK", { status: 200 });
        }
        const meshDb = await tpV1GetReadyDb(env);
        const hasMeshDoc = Boolean(upd.message.document && upd.message.document.file_id);
        const meshRes = meshDb
          ? await tpV15VerifyTpMeshEnvelope(msgTxt, env, meshDb, {
              deferNonceConsume: hasMeshDoc,
            })
          : { ok: false };
        if (meshRes.ok) {
          let ingestRes = { ingested: false, reason: "NO_DOCUMENT" };
          if (hasMeshDoc && meshDb) {
            ingestRes = await tpV15IngestTpMeshDocument(env, meshDb, upd.message.document, meshRes);
          }
          return tpV1JsonResponse(
            request,
            url,
            env,
            {
              ok: true,
              mesh_accepted: true,
              mesh_ingested: Boolean(ingestRes.ingested),
              ingest_reason: String(ingestRes.reason || "OK"),
              applied: Number(ingestRes.applied || 0),
              max_revision: Number(ingestRes.max_revision || 0),
              seq: meshRes.seq,
            },
            200
          );
        }
        // Silently drop invalid/replayed bot messages with 200 OK to guarantee 0 ping-pong loops
        return new Response("OK", { status: 200 });
      }
      // V2 (5.1) Weg B: 1-Klick Bot-Chat /start inv_<token> (niemals botinvite/sendWidget!)
      if (!upd.message?.from?.is_bot && upd.message?.from?.id && typeof upd.message?.text === "string") {
        const startMatch = upd.message.text.trim().match(/^\/start(?:@\w+)?\s+(inv_[A-Za-z0-9_-]{32})\b/);
        if (startMatch) {
          const invRl = tpV1CheckIpRateLimit(request, "webhook_invite", 15, 60000);
          if (!invRl.ok) {
            return new Response("OK", { status: 200 });
          }
          const hookDb = await tpV1GetReadyDb(env);
          const tgUid = String(upd.message.from.id);
          const redeemRes = hookDb
            ? await tpV2RedeemInviteToken(hookDb, env, startMatch[1], tgUid)
            : { ok: false };
          const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
          const chatId = upd.message?.chat?.id ?? upd.message.from.id;
          if (botToken && chatId) {
            const appOrigin = String(env?.WEBAPP_URL || env?.WEBHOOK_URL || url.origin).trim().replace(/\/+$/, "");
            const payload = redeemRes.ok
              ? {
                  chat_id: chatId,
                  text: redeemRes.already_active
                    ? "✅ Dein Konto ist bereits freigeschaltet! Tippe unten auf „TelePort öffnen“, um die Mini-App zu starten."
                    : "✅ Einladung angenommen! Tippe unten auf „TelePort öffnen“, um die Mini-App zu starten.",
                  reply_markup: {
                    inline_keyboard: [[{ text: "🎬 TelePort öffnen", web_app: { url: appOrigin } }]],
                  },
                }
              : {
                  chat_id: chatId,
                  text:
                    redeemRes?.reason === "USER_REVOKED_OR_RESTRICTED"
                      ? "⛔ Dein Zugang wurde gesperrt."
                      : "⚠️ Dieser Einladungslink ist ungültig, widerrufen oder bereits aufgebraucht.",
                };
            try {
              const sendRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: tpV1TimeoutSignal(6000),
                body: JSON.stringify(payload),
              });
              if (!sendRes.ok) {
                console.warn("[tpV2WebhookInvite] Telegram sendMessage non-OK:", sendRes.status);
              }
            } catch (err) {
              console.warn(
                "[tpV2WebhookInvite] Telegram sendMessage failed:",
                tpV1RedactBotToken(err?.message || String(err), botToken)
              );
            }
          }
          return tpV1JsonResponse(request, url, env, { ok: true, invite_redeemed: Boolean(redeemRes.ok) }, 200);
        }
      }
      // 2-Bot-Airlock channel_post capture (CONTRACT §7.4): seal metadata in RAM via X25519 before D1
      if (upd.channel_post && upd.channel_post.chat && upd.channel_post.message_id) {
        const airlockHandled = await tpV15MaybeCaptureAirlockPost(upd.channel_post, env);
        if (airlockHandled) {
          return tpV1JsonResponse(request, url, env, { ok: true, airlock_queued: true }, 200);
        }
      }
    }
    return null;
  }

  const isLazySourcesRoute = /^\/api(?:\/v1)?\/media\/([^/]+)\/sources$/.test(pathname);
  const isServiceWorkerRoute =
    pathname === "/sw.js" || pathname === "/service-worker.js";
  const isTeleportRoute =
    pathname === "/health" ||
    isServiceWorkerRoute ||
    pathname === "/api/auth/tma-session" ||
    pathname === "/api/auth/guest-pass" ||
    pathname === "/api/catalog/sync" ||
    pathname === "/api/catalog/snapshot" ||
    pathname.startsWith("/api/catalog/snapshot/") ||
    pathname === "/api/sources/sync" ||
    pathname === "/api/tma/vault/config" ||
    pathname === "/api/curators/self/envelope" ||
    pathname === "/api/v1/curators/self/envelope" ||
    pathname === "/api/community/proposals" ||
    pathname === "/api/v1/community/proposals" ||
    pathname === "/api/devices/self/delivery-target" ||
    pathname === "/api/guest-pass/self/delivery-target" ||
    pathname === "/api/user/state" ||
    pathname === "/api/user/progress" ||
    pathname === "/api/user/watchlist" ||
    pathname === "/api/user/profiles" ||
    pathname === "/api/user/guest-pass" ||
    pathname === "/api/user/guest-pass/create" ||
    pathname === "/api/user/guest-pass/revoke" ||
    pathname === "/api/wishes" ||
    pathname === "/api/stream/request-chunk" ||
    pathname === "/api/stream/request-slab" ||
    isLazySourcesRoute ||
    pathname.startsWith("/api/v1/");
  if (!isTeleportRoute) {
    return null;
  }

  // 1. CORS Preflight before any auth gate
  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: tpV1BuildHeaders(request, url, env, {
        "Access-Control-Max-Age": "86400",
      }),
    });
  }

  // 1a. TelePort V1.4-Final Guards Dispatcher (09-1-teleport-v14-guards.js)
  if (typeof handleTeleportV14GuardsRequest === "function") {
    const v14Resp = await handleTeleportV14GuardsRequest(request, url, env, ctx);
    if (v14Resp) return v14Resp;
  }

  // 1b. Serve authoritative V1 Service Worker (public/sw.js -> dist/sw.js) from ASSETS
  // so legacy /sw.js & /service-worker.js inline stubs never shadow AES-256-CTR streaming.
  if (isServiceWorkerRoute) {
    if (
      (method === "GET" || method === "HEAD") &&
      env?.ASSETS &&
      typeof env.ASSETS.fetch === "function"
    ) {
      try {
        const swAssetUrl = new URL("/sw.js", url.origin);
        const swAssetReq = new Request(swAssetUrl.toString(), {
          method,
          headers: request.headers,
        });
        const swAssetRes = await env.ASSETS.fetch(swAssetReq);
        if (swAssetRes && swAssetRes.ok) {
          const swContentType = String(
            swAssetRes.headers.get("Content-Type") || ""
          ).toLowerCase();
          if (!swContentType.includes("text/html")) {
            const swHeaders = new Headers(swAssetRes.headers);
            swHeaders.set("Content-Type", "application/javascript; charset=utf-8");
            swHeaders.set("Cache-Control", "no-store, no-cache, must-revalidate");
            swHeaders.set("Service-Worker-Allowed", "/");
            swHeaders.set("X-Content-Type-Options", "nosniff");
            swHeaders.set("Referrer-Policy", "no-referrer");
            return new Response(method === "HEAD" ? null : swAssetRes.body, {
              status: swAssetRes.status,
              headers: swHeaders,
            });
          }
          try {
            await swAssetRes.body?.cancel();
          } catch {}
        }
      } catch {}
    }
    return null;
  }

  // 2. Two-tier Health Endpoint (GET /health & GET /api/v1/health)
  if (
    (method === "GET" || method === "HEAD") &&
    (pathname === "/health" || pathname === "/api/v1/health")
  ) {
    const providedSecret = String(
      request.headers.get("X-Health-Secret") ||
        request.headers.get("X-Teleport-Health-Secret") ||
        ""
    ).trim();
    const expectedSecret = String(
      env?.HEALTH_SECRET || env?.TELEPORT_HEALTH_SECRET || ""
    ).trim();

    if (!providedSecret) {
      // Tier 1: 0 D1 queries
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        status: "healthy",
        server_time_ms: Date.now(),
      });
    }

    if (!expectedSecret || !tpV1TimingSafeEqualStr(providedSecret, expectedSecret)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "HEALTH_SECRET_INVALID" },
        403
      );
    }

    // Tier 2: Real D1 ping
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, status: "degraded", d1: "missing_binding", server_time_ms: Date.now() },
        503
      );
    }
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const ping = await rawDb.prepare("SELECT 1 AS ok").first();
      const configuredAdminPub = tpV1NormalizeAdminPubKeyB64u(
        env?.ADMIN_ED25519_PUBLIC_KEY || env?.TELEPORT_ADMIN_PUBKEY || ""
      );
      const adminPubkeyFp = configuredAdminPub
        ? (await tpV1Sha256Hex(configuredAdminPub)).slice(0, 12)
        : "";
      return tpV1JsonResponse(request, url, env, {
        ok: Number(ping?.ok) === 1,
        status: "healthy",
        d1: "ok",
        admin_pubkey_fp: adminPubkeyFp,
        server_time_ms: Date.now(),
      });
    } catch (err) {
      console.warn(
        "[/health D1 ping]:",
        String(err?.message || err || "unknown")
      );
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          status: "degraded",
          d1: "error",
          server_time_ms: Date.now(),
        },
        503
      );
    }
  }

  // 3. TestRunnerModal stub: GET /api/v1/items (nur lokal/Dev oder authentifiziert)
  if (method === "GET" && pathname === "/api/v1/items") {
    const isLocalOrDev = Boolean(
      (typeof window !== "undefined" && typeof document !== "undefined") ||
        (env && (env.ENVIRONMENT === "development" || env.DEV_MODE === "true" || env.ENABLE_SIMULATOR === "true"))
    );
    if (!isLocalOrDev) {
      if (!tpV1HasAnyAuthHeader(request)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "NOT_FOUND" }, 404);
      }
      const rawDb = await tpV1GetReadyDb(env);
      const caller = rawDb ? await tpV1ResolveAuthenticatedCaller(request, env, rawDb) : null;
      if (!caller) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "NOT_FOUND" }, 404);
      }
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      items: [],
    });
  }

  // 4. TMA Session Auth (POST /api/auth/tma-session & POST /api/v1/auth/tma)
  if (
    method === "POST" &&
    (pathname === "/api/auth/tma-session" || pathname === "/api/v1/auth/tma")
  ) {
    const tmaRl = tpV1CheckIpRateLimit(request, "tma_session", 20, 60000);
    if (!tmaRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: tmaRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(tmaRl.retryAfterSec) }
      );
    }
    const parsedBody = await tpV1ReadJsonBodyLimited(request);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
        parsedBody.status
      );
    }
    const body = parsedBody.body;
    const initDataRaw = String(
      request.headers.get("X-Telegram-Init-Data") ||
        body?.initData ||
        body?.init_data ||
        ""
    ).trim();
    const botToken = env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "";
    const verifiedTg = initDataRaw ? await tpV1VerifyTelegramInitData(initDataRaw, botToken, 300) : null;
    let verifiedTelegramId = verifiedTg ? String(verifiedTg.telegramId) : "";
    if (!verifiedTelegramId && typeof verifyTmaSessionToken === "function") {
      const authHdr = String(request.headers.get("Authorization") || "").trim();
      const bearerTok = authHdr.toLowerCase().startsWith("bearer ") ? authHdr.slice(7).trim() : "";
      const webTok = String(
        request.headers.get("X-TMA-Session") ||
          body?.tma_session_token ||
          body?.web_session_token ||
          bearerTok ||
          ""
      ).trim();
      if (webTok && !webTok.startsWith("tp1s.")) {
        const verifiedWeb = await verifyTmaSessionToken(webTok, env);
        if (verifiedWeb && /^\d{1,20}$/.test(String(verifiedWeb.telegramId || ""))) {
          verifiedTelegramId = String(verifiedWeb.telegramId);
        }
      }
    }
    if (!verifiedTelegramId) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" },
        401
      );
    }

    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (verifiedTg) {
      const tmaNow = Date.now();
      const tmaReplayNonce = `tma:${await tpV1Sha256Hex(initDataRaw)}`;
      try {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        await rawDb
          .prepare(
            "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, 'tma', ?2, ?3)"
          )
          .bind(tmaReplayNonce, tmaNow + 360000, tmaNow)
          .run();
      } catch (err) {
        if (tpV1IsD1DailyWriteLimitError(err)) {
          return tpV1D1DailyWriteLimitResponse(request, url, env);
        }
        if (tpV1IsD1UniqueConstraintError(err)) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "TMA_INIT_DATA_REPLAYED" },
            409
          );
        }
        return tpV1D1UnavailableResponse(request, url, env);
      }
    }

    const userHash = await tpV1ComputeUserHash(env, verifiedTelegramId);
    const now = Date.now();
    const adminIdSet =
      typeof getConfiguredAdminIdSet === "function"
        ? getConfiguredAdminIdSet(env)
        : new Set(
            [env?.ADMIN_IDS, env?.ADMIN_ID, env?.TELEGRAM_ADMIN_IDS, env?.TELEGRAM_ADMIN_ID, env?.OWNER_ID]
              .filter((v) => v != null)
              .flatMap((v) => String(v).replace(/[\[\]"']/g, " ").split(/[\s,;]+/))
              .map((s) => s.trim())
              .filter(Boolean)
          );
    // V2 (5.1) Weg A: 1-Klick Mini-App startapp=inv_<token> oder PWA #tp_invite (nach kryptografischer Telegram-ID-Prüfung)
    const candidateInviteToken =
      verifiedTg?.startParam && verifiedTg.startParam.startsWith("inv_")
        ? verifiedTg.startParam
        : typeof body?.invite_token === "string" &&
            /^inv_[A-Za-z0-9_-]{32}$/.test(body.invite_token.trim())
          ? body.invite_token.trim()
          : "";

    const requestedDeviceId = String(
      body?.device_id ||
        request.headers.get("X-Device-Id") ||
        request.headers.get("X-TP-Device-Id") ||
        ""
    ).trim();

    if (typeof tpV14EnsureAdditiveSchema === "function") {
      await tpV14EnsureAdditiveSchema(rawDb);
    }

    const fetchAuthSummaryRow = async () => {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      return await rawDb
        .prepare(
          "SELECT u.user_hash, u.role, u.status, m.db_epoch_id, m.current_key_version, m.min_write_key_version, m.catalog_revision_id, (SELECT COUNT(1) FROM user_devices d WHERE d.user_hash = u.user_hash AND d.revoked_at IS NULL) AS active_device_count, CASE WHEN ?2 != '' THEN (SELECT COUNT(1) FROM user_devices d WHERE d.user_hash = u.user_hash AND d.device_id = ?2 AND d.revoked_at IS NULL) ELSE 0 END AS this_device_registered, CASE WHEN ?2 != '' THEN (SELECT COUNT(1) FROM user_devices d WHERE d.user_hash = u.user_hash AND d.device_id = ?2 AND d.revoked_at IS NULL AND d.reg_mac_b64u != '') ELSE 0 END AS this_device_has_reg_mac, (SELECT COUNT(1) FROM key_envelopes k WHERE k.user_hash = u.user_hash AND k.key_version = COALESCE(m.current_key_version, 1) AND k.status = 'active') AS active_key_count, (CASE WHEN EXISTS(SELECT 1 FROM key_envelopes) THEN 1 ELSE 0 END) AS total_key_envelopes FROM allowed_users u LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1"
        )
        .bind(userHash, requestedDeviceId)
        .first();
    };

    let row = await fetchAuthSummaryRow();
    if (!row && candidateInviteToken) {
      const redeemRes = await tpV2RedeemInviteToken(rawDb, env, candidateInviteToken, verifiedTelegramId);
      if (redeemRes && redeemRes.ok) {
        row = await fetchAuthSummaryRow();
      }
    }
    if (!row && adminIdSet.has(String(verifiedTelegramId))) {
      try {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        await rawDb
          .prepare(
            "INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?1, 'admin', 'active', ?2, ?2) ON CONFLICT(user_hash) DO NOTHING"
          )
          .bind(userHash, now)
          .run();
      } catch (err) {
        if (tpV1IsD1DailyWriteLimitError(err)) {
          return tpV1D1DailyWriteLimitResponse(request, url, env);
        }
        return tpV1D1UnavailableResponse(request, url, env);
      }
      row = await fetchAuthSummaryRow();
    }

    if (!row || row.status !== "active") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "USER_NOT_AUTHORIZED", user_hash: userHash },
        403
      );
    }

    const activeDevices = Number(row.active_device_count || 0);
    const thisDeviceRegistered = Number(row.this_device_registered || 0) > 0;
    const thisDeviceHasRegMac = Number(row.this_device_has_reg_mac || 0) > 0;
    const totalKeyEnvelopes = Number(row.total_key_envelopes || 0);
    const catalogRevisionId = Number(row.catalog_revision_id || 0);
    const hasExistingCatalog = catalogRevisionId > 0;
    const hasKeyVersion1 = totalKeyEnvelopes > 0 || hasExistingCatalog;
    const hasActiveKeyEnvelope = Number(row.active_key_count || 0) > 0;
    const needsBootstrap =
      activeDevices === 0 || (row.role === "admin" && !hasKeyVersion1);
    const expiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: userHash,
      role: row.role,
      vip: Number(row.is_vip || 0) === 1 || row.role === "admin" || row.role === "trusted" ? 1 : 0,
      did: requestedDeviceId,
      kv: Number(row.current_key_version || 1),
      ep: String(row.db_epoch_id || ""),
      tma: 1,
      exp: expiresAt,
    });

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      session_token: sessionToken,
      expires_at: expiresAt,
      user_hash: userHash,
      role: row.role,
      status: row.status,
      db_epoch_id: row.db_epoch_id || "",
      current_key_version: Number(row.current_key_version || 1),
      min_write_key_version: Number(row.min_write_key_version || 1),
      catalog_revision_id: catalogRevisionId,
      active_device_count: activeDevices,
      device_registered: thisDeviceRegistered,
      device_has_reg_mac: thisDeviceHasRegMac,
      has_active_key_envelope: hasActiveKeyEnvelope,
      has_key_version_1: hasKeyVersion1,
      needs_bootstrap: needsBootstrap,
    });
  }

  // 4b. Atomic Zero-Trust Browser-to-Telegram Account Link (POST /api/v1/account/link-telegram)
  // Requires BOTH:
  //   (a) Valid Ed25519 TP_DEV_AUTH_V2 signature (with body SHA-256 + replay guard) of an active device on a br_... account
  //   (b) Freshly verified Telegram initData OR authenticated non-br_ session (tp1s. or verified legacy web tma_session_token)
  if (method === "POST" && pathname === "/api/v1/account/link-telegram") {
    const linkRl = tpV1CheckIpRateLimit(request, "account_link_telegram", 15, 60000);
    if (!linkRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: linkRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(linkRl.retryAfterSec) }
      );
    }

    const parsedBody = await tpV1ReadJsonBodyLimited(request);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
        parsedBody.status
      );
    }
    const body = parsedBody.body;

    // Proof (a): Strict Ed25519 TP_DEV_AUTH_V2 headers (no V1 downgrade on mutating POST)
    const deviceId = String(
      request.headers.get("X-Device-Id") || request.headers.get("X-TP-Device-Id") || ""
    ).trim();
    const devSigRaw = String(
      request.headers.get("X-TP-Signature") || request.headers.get("X-Device-Sig") || ""
    ).trim();
    const devTsRaw = String(
      request.headers.get("X-TP-Timestamp") || request.headers.get("X-Device-Ts") || ""
    ).trim();
    const reqBodySha256Raw = String(request.headers.get("X-TP-Body-Sha256") || "")
      .trim()
      .toLowerCase();

    if (
      !deviceId ||
      deviceId === "*" ||
      !tpV1IsValidSafeId(deviceId) ||
      !/^[A-Za-z0-9_-]{86}$/.test(devSigRaw) ||
      !/^\d{10,16}$/.test(devTsRaw) ||
      !/^[0-9a-f]{64}$/.test(reqBodySha256Raw)
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "MISSING_OR_INVALID_DEVICE_AUTH_V2" },
        401
      );
    }

    const tsNum = Number(devTsRaw);
    const tsMs = devTsRaw.length <= 11 ? tsNum * 1000 : tsNum;
    const now = Date.now();
    if (!Number.isFinite(tsMs) || Math.abs(now - tsMs) > 120 * 1000) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_AUTH_TIMESTAMP_SKEW" },
        401
      );
    }

    const actualBodyHash = await tpV1ComputeRequestBodySha256Hex(request);
    if (!actualBodyHash || !tpV1TimingSafeEqualStr(reqBodySha256Raw, actualBodyHash)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_AUTH_BODY_HASH_MISMATCH" },
        401
      );
    }

    const isBrUserHash = (uh) =>
      typeof tpK2IsBrowserDerivedUserHash === "function"
        ? tpK2IsBrowserDerivedUserHash(uh)
        : /^br_[0-9a-f]{24,32}$/i.test(String(uh || "").trim());

    // Proof (b): Fresh Telegram initData OR authenticated non-br_ session (tp1s. or verified web tma_session_token)
    let tgUserHash = "";
    let verifiedTelegramId = "";
    let tgAuthSource = "";
    const initDataRaw = String(
      request.headers.get("X-Telegram-Init-Data") ||
        body?.initData ||
        body?.init_data ||
        ""
    ).trim();
    const botToken = env?.AUTH_BOT_TOKEN || env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "";
    if (initDataRaw && botToken) {
      const verifiedTg =
        typeof tpV14VerifyTelegramInitDataStrict === "function"
          ? await tpV14VerifyTelegramInitDataStrict(initDataRaw, botToken)
          : await tpV1VerifyTelegramInitData(initDataRaw, botToken, 300);
      if (verifiedTg && verifiedTg.ok !== false && verifiedTg.telegramId) {
        verifiedTelegramId = String(verifiedTg.telegramId);
        tgUserHash = await tpV1ComputeUserHash(env, verifiedTelegramId);
        tgAuthSource = "telegram_init_data";
      }
    }

    let rawDb = null;
    if (!tgUserHash) {
      const authHdr = String(request.headers.get("Authorization") || "").trim();
      const bearerTok = authHdr.toLowerCase().startsWith("bearer ") ? authHdr.slice(7).trim() : "";
      const candidateTp1s = String(
        request.headers.get("X-Teleport-Session") ||
          (bearerTok.startsWith("tp1s.") ? bearerTok : "") ||
          body?.session_token ||
          ""
      ).trim();
      if (candidateTp1s && candidateTp1s.startsWith("tp1s.")) {
        const verifiedSess = await tpV1VerifyToken(env, "tp1s", candidateTp1s);
        const sessUh = String(verifiedSess?.uh || "").trim();
        const sessDid = String(verifiedSess?.did || "").trim();
        const isGuestSess = Boolean(
          verifiedSess?.guest ||
            verifiedSess?.is_guest ||
            (typeof verifiedSess?.gp === "string" && verifiedSess.gp.trim().length > 0)
        );
        if (
          verifiedSess &&
          !isGuestSess &&
          tpV1IsValidSafeId(sessUh) &&
          !isBrUserHash(sessUh)
        ) {
          if (!rawDb) rawDb = await tpV1GetReadyDb(env);
          if (!rawDb) {
            return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
          }
          if (typeof tpV14EnsureAdditiveSchema === "function") {
            await tpV14EnsureAdditiveSchema(rawDb);
          }
          let sessRevoked = false;
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          const uRow = await rawDb
            .prepare("SELECT status FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
            .bind(sessUh)
            .first();
          const uStatus = String(uRow?.status || "").trim().toLowerCase();
          if (uStatus !== "active") {
            sessRevoked = true;
          }
          if (!sessRevoked && sessDid) {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            const devRev = await rawDb
              .prepare(
                "SELECT (SELECT COUNT(1) FROM device_revocations WHERE device_id = ?1) AS g_rev, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND device_id = ?1) AS u_exists, (SELECT revoked_at FROM user_devices WHERE user_hash = ?2 AND device_id = ?1 LIMIT 1) AS u_rev"
              )
              .bind(sessDid, sessUh)
              .first();
            if (
              Number(devRev?.g_rev || 0) > 0 ||
              Number(devRev?.u_exists || 0) <= 0 ||
              (devRev?.u_rev !== null && devRev?.u_rev !== undefined)
            ) {
              sessRevoked = true;
            }
          } else if (!sessRevoked && !verifiedSess.tma) {
            sessRevoked = true;
          }
          if (!sessRevoked) {
            tgUserHash = sessUh;
            tgAuthSource = "teleport_session";
          }
        }
      }
    }

    if (!tgUserHash && typeof verifyTmaSessionToken === "function") {
      const authHdr = String(request.headers.get("Authorization") || "").trim();
      const bearerTok = authHdr.toLowerCase().startsWith("bearer ") ? authHdr.slice(7).trim() : "";
      const webTok = String(
        request.headers.get("X-TMA-Session") ||
          body?.tma_session_token ||
          body?.web_session_token ||
          (!bearerTok.startsWith("tp1s.") ? bearerTok : "") ||
          ""
      ).trim();
      if (webTok && !webTok.startsWith("tp1s.")) {
        const verifiedWeb = await verifyTmaSessionToken(webTok, env);
        if (verifiedWeb && /^\d{1,20}$/.test(String(verifiedWeb.telegramId || ""))) {
          verifiedTelegramId = String(verifiedWeb.telegramId);
          tgUserHash = await tpV1ComputeUserHash(env, verifiedTelegramId);
          tgAuthSource = "tma_session_token";
        }
      }
    }

    if (!tgUserHash || !tpV1IsValidSafeId(tgUserHash) || isBrUserHash(tgUserHash)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_TELEGRAM_AUTH" },
        401
      );
    }

    if (!rawDb) rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (typeof tpV14EnsureAdditiveSchema === "function") {
      await tpV14EnsureAdditiveSchema(rawDb);
    }

    // Check global device revocation before signature lookup
    if (
      typeof tpV14IsDeviceRevoked === "function" &&
      (await tpV14IsDeviceRevoked(rawDb, deviceId))
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_REVOKED", device_revoked: true },
        403
      );
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const devRow = await rawDb
      .prepare(
        "SELECT d.user_hash, d.device_id, d.device_pubkey_b64u, d.revoked_at, u.role AS user_role, u.status AS user_status, u.is_vip AS user_is_vip FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash WHERE d.device_id = ?1 ORDER BY (d.revoked_at IS NULL) DESC, d.created_at DESC LIMIT 1"
      )
      .bind(deviceId)
      .first();

    if (!devRow || !devRow.device_pubkey_b64u) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_NOT_FOUND" }, 401);
    }
    if (devRow.revoked_at !== null) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_REVOKED", device_revoked: true },
        403
      );
    }

    const sigPayloadV2 = `TP_DEV_AUTH_V2\nPOST\n${pathname}\n${deviceId}\n${devTsRaw}\n${reqBodySha256Raw}`;
    const sigOk =
      typeof tpV14VerifyEd25519StrictB64u === "function"
        ? await tpV14VerifyEd25519StrictB64u(
            String(devRow.device_pubkey_b64u),
            sigPayloadV2,
            devSigRaw
          )
        : false;
    if (!sigOk) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_DEVICE_SIGNATURE" },
        401
      );
    }

    const replayKey = `${deviceId}:POST:${pathname}:${devSigRaw}`;
    if (!(await tpV1ConsumeDurableDevSigReplay(rawDb, replayKey, devRow.user_hash, now))) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_SIGNATURE_REPLAYED" },
        409
      );
    }

    const sourceStatus = String(devRow.user_status || "");
    if (sourceStatus === "revoked") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
    }
    if (sourceStatus === "shadow_quarantine") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "ACCOUNT_RESTRICTED" },
        403
      );
    }

    const brUserHash = String(devRow.user_hash || "").trim();
    if (brUserHash === tgUserHash) {
      const expiresAt = now + TP_V1_SESSION_TTL_MS;
      const effectiveRole = String(devRow.user_role || "member");
      const sessionToken = await tpV1SignToken(env, "tp1s", {
        uh: tgUserHash,
        role: effectiveRole,
        vip: Number(devRow.user_is_vip || 0) === 1 || effectiveRole === "admin" || effectiveRole === "trusted" ? 1 : 0,
        did: deviceId,
        tma: 1,
        exp: expiresAt,
      });
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: true,
          linked: false,
          already_linked: true,
          previous_user_hash: brUserHash,
          user_hash: tgUserHash,
          role: effectiveRole,
          device_id: deviceId,
          auth_source: tgAuthSource,
          session_token: sessionToken,
          expires_at: expiresAt,
        },
        200,
        { "Cache-Control": "private, no-store" }
      );
    }

    if (!isBrUserHash(brUserHash)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SOURCE_NOT_BROWSER_ACCOUNT" },
        409
      );
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const targetUserRow = await rawDb
      .prepare("SELECT user_hash, role, status, is_vip FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
      .bind(tgUserHash)
      .first();
    if (targetUserRow && String(targetUserRow.status || "") === "revoked") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
    }
    if (targetUserRow && String(targetUserRow.status || "") === "shadow_quarantine") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "ACCOUNT_RESTRICTED" },
        403
      );
    }

    const adminIdSet =
      typeof getConfiguredAdminIdSet === "function"
        ? getConfiguredAdminIdSet(env)
        : new Set(
            [env?.ADMIN_IDS, env?.ADMIN_ID, env?.TELEGRAM_ADMIN_IDS, env?.TELEGRAM_ADMIN_ID, env?.OWNER_ID]
              .filter((v) => v != null)
              .flatMap((v) => String(v).replace(/[\[\]"']/g, " ").split(/[\s,;]+/))
              .map((s) => s.trim())
              .filter(Boolean)
          );
    const isConfiguredAdmin = Boolean(verifiedTelegramId && adminIdSet.has(verifiedTelegramId));
    const targetRoleExisting = String(targetUserRow?.role || "");
    const sourceRole = String(devRow.user_role || "member");
    const effectiveRole =
      targetRoleExisting === "admin" || sourceRole === "admin" || isConfiguredAdmin
        ? "admin"
        : targetRoleExisting === "trusted" || sourceRole === "trusted"
          ? "trusted"
          : targetRoleExisting || sourceRole || "member";
    const effectiveIsVip =
      Number(targetUserRow?.is_vip || 0) === 1 ||
      Number(devRow.user_is_vip || 0) === 1 ||
      effectiveRole === "admin" ||
      effectiveRole === "trusted"
        ? 1
        : 0;

    // Enforce 4-device limit and cryptographic Split-Brain guard before and inside atomic D1 batch
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const quotaRow = await rawDb
      .prepare(
        "SELECT (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL) AS target_active, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND device_id NOT IN (SELECT device_id FROM user_devices WHERE user_hash = ?2)) AS target_other_devs, (SELECT COUNT(1) FROM recovery_vaults WHERE user_hash = ?1) AS target_has_vault, (SELECT COUNT(1) FROM key_envelopes WHERE user_hash = ?1) AS target_has_envelopes, (SELECT COUNT(1) FROM br_password_accounts WHERE user_hash = ?1) AS target_has_br_pw, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND revoked_at IS NULL AND device_id NOT IN (SELECT device_id FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL)) AS incoming_active, (SELECT COUNT(1) FROM club_cards WHERE user_hash = ?2 AND status = 'active' AND (max_claims = 0 OR max_claims > 1)) AS multi_claim_cards, (SELECT COUNT(1) FROM club_cards WHERE user_hash = ?2 AND status = 'active' AND max_claims > 1) AS explicit_shared_cards, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND revoked_at IS NULL AND device_id != ?3) AS other_br_devices"
      )
      .bind(tgUserHash, brUserHash, deviceId)
      .first();
    const targetActiveCnt = Number(quotaRow?.target_active || 0);
    const targetOtherDevsCnt = Number(quotaRow?.target_other_devs || 0);
    const targetAlreadyInitialized =
      targetOtherDevsCnt > 0 ||
      Number(quotaRow?.target_has_vault || 0) > 0 ||
      Number(quotaRow?.target_has_envelopes || 0) > 0 ||
      Number(quotaRow?.target_has_br_pw || 0) > 0;
    const incomingActiveCnt = Number(quotaRow?.incoming_active || 0);
    const otherBrDevicesCnt = Number(quotaRow?.other_br_devices || 0);
    const multiClaimCardsCnt = Number(quotaRow?.multi_claim_cards || 0);
    const explicitSharedCardsCnt = Number(quotaRow?.explicit_shared_cards || 0);
    if (explicitSharedCardsCnt > 0 || (otherBrDevicesCnt > 0 && multiClaimCardsCnt > 0)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "SHARED_PLACEHOLDER_ACCOUNT",
          message: "Dieses Platzhalter-Konto gehört zu einer geteilten Multi-Claim-Clubkarte und kann nicht auf ein persönliches Telegram-Konto übernommen werden.",
        },
        409
      );
    }
    if (targetActiveCnt + incomingActiveCnt > TP_V1_MAX_ACTIVE_DEVICES) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "MAX_ACTIVE_DEVICES_REACHED",
          max_active_devices: TP_V1_MAX_ACTIVE_DEVICES,
          current_active_devices: targetActiveCnt,
          incoming_active_devices: incomingActiveCnt,
        },
        403
      );
    }
    if (targetAlreadyInitialized) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "TARGET_ACCOUNT_ALREADY_INITIALIZED",
          requires_live_pairing: true,
          message: "Dieses Telegram-Konto ist bereits auf einem anderen Gerät eingerichtet. Bitte kopple dieses Gerät stattdessen über dein bestehendes Hauptgerät (QR oder 6-Ziffern-Code), damit kein Schlüssel-Konflikt entsteht.",
        },
        409
      );
    }

    const linkRegMac =
      typeof tpV14IsValidRegMacB64u === "function" && tpV14IsValidRegMacB64u(body?.reg_mac_b64u)
        ? String(body.reg_mac_b64u).trim()
        : "";

    // Single atomic DB.batch([...]): ensure target allowed_users (preserving admin role),
    // migrate user_devices + key_envelopes + club_cards + welcome_envelopes/live_pairing_tickets target_user_hash,
    // and delete empty br_ placeholder from allowed_users.
    const linkTx = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) SELECT ?1, ?2, 'active', ?3, ?4, ?4 WHERE EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?5 AND status = 'active') AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?5 AND device_id = ?6 AND revoked_at IS NULL) AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?6) AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status IN ('revoked', 'shadow_quarantine')) AND ((SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL) + (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?5 AND revoked_at IS NULL AND device_id NOT IN (SELECT device_id FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL))) <= ?7 ON CONFLICT(user_hash) DO UPDATE SET role = CASE WHEN allowed_users.role = 'admin' OR excluded.role = 'admin' THEN 'admin' WHEN allowed_users.role = 'trusted' OR excluded.role = 'trusted' THEN 'trusted' ELSE allowed_users.role END, is_vip = CASE WHEN allowed_users.status IN ('revoked', 'shadow_quarantine') THEN 0 WHEN allowed_users.is_vip = 1 OR excluded.is_vip = 1 THEN 1 ELSE allowed_users.is_vip END, updated_at = excluded.updated_at WHERE allowed_users.status NOT IN ('revoked', 'shadow_quarantine')"
        )
        .bind(
          tgUserHash,
          effectiveRole,
          effectiveIsVip,
          now,
          brUserHash,
          deviceId,
          TP_V1_MAX_ACTIVE_DEVICES
        ),
      rawDb
        .prepare(
          "UPDATE user_devices SET user_hash = ?1, reg_mac_b64u = CASE WHEN device_id = ?3 AND device_tier = 'trusted' AND platform != 'android_tv' AND ?6 != '' THEN ?6 ELSE reg_mac_b64u END, last_seen_at = CASE WHEN device_id = ?3 THEN ?4 ELSE last_seen_at END WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'active') AND EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?2 AND status = 'active') AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?2 AND device_id = ?3 AND revoked_at IS NULL) AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?3) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id NOT IN (SELECT device_id FROM user_devices WHERE user_hash = ?2)) AND NOT EXISTS (SELECT 1 FROM recovery_vaults WHERE user_hash = ?1) AND NOT EXISTS (SELECT 1 FROM key_envelopes WHERE user_hash = ?1) AND NOT EXISTS (SELECT 1 FROM br_password_accounts WHERE user_hash = ?1) AND NOT EXISTS (SELECT 1 FROM club_cards WHERE user_hash = ?2 AND status = 'active' AND max_claims > 1) AND NOT (EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?2 AND revoked_at IS NULL AND device_id != ?3) AND EXISTS (SELECT 1 FROM club_cards WHERE user_hash = ?2 AND status = 'active' AND (max_claims = 0 OR max_claims > 1))) AND ((SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL) + (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND revoked_at IS NULL AND device_id NOT IN (SELECT device_id FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL))) <= ?5"
        )
        .bind(tgUserHash, brUserHash, deviceId, now, TP_V1_MAX_ACTIVE_DEVICES, linkRegMac),
      rawDb
        .prepare(
          "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) SELECT ?1, k.device_id, k.key_version, k.status, k.wrapped_app_key_b64u, ?3, k.created_at FROM key_envelopes k WHERE k.user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?4 AND revoked_at IS NULL) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = excluded.status, wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
        )
        .bind(tgUserHash, brUserHash, now, deviceId),
      rawDb
        .prepare(
          "DELETE FROM key_envelopes WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE club_cards SET user_hash = ?1 WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'active') AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE welcome_envelopes SET target_user_hash = ?1 WHERE target_user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE live_pairing_tickets SET target_user_hash = ?1 WHERE target_user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE OR IGNORE watch_progress SET user_hash = ?1 WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE OR IGNORE watchlist SET user_hash = ?1 WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE OR IGNORE user_state_revisions SET user_hash = ?1 WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE OR IGNORE user_profiles SET user_hash = ?1 WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE OR IGNORE active_delivery_chunks SET user_hash = ?1 WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE OR IGNORE curator_key_envelopes SET user_hash = ?1 WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE OR IGNORE recovery_vaults SET user_hash = ?1 WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE OR IGNORE br_password_accounts SET user_hash = ?1 WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE guest_passes SET owner_user_hash = ?1 WHERE owner_user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "UPDATE media_wishes SET user_hash = ?1 WHERE user_hash = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NULL)"
        )
        .bind(tgUserHash, brUserHash, deviceId),
      rawDb
        .prepare(
          "DELETE FROM allowed_users WHERE user_hash = ?1 AND user_hash LIKE 'br_%' AND role != 'admin' AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1) AND NOT EXISTS (SELECT 1 FROM club_cards WHERE user_hash = ?1) AND NOT EXISTS (SELECT 1 FROM br_password_accounts WHERE user_hash = ?1)"
        )
        .bind(brUserHash),
    ]);

    const migratedDevices = Number(linkTx?.[1]?.meta?.changes ?? 0);
    if (migratedDevices < 1) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const diag = await rawDb
        .prepare(
          "SELECT (SELECT status FROM allowed_users WHERE user_hash = ?1 LIMIT 1) AS tgt_status, (SELECT status FROM allowed_users WHERE user_hash = ?2 LIMIT 1) AS src_status, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL) AS tgt_cnt, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND revoked_at IS NULL) AS src_cnt"
        )
        .bind(tgUserHash, brUserHash)
        .first();
      if (String(diag?.tgt_status || "") === "revoked" || String(diag?.src_status || "") === "revoked") {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
      }
      if (
        String(diag?.tgt_status || "") === "shadow_quarantine" ||
        String(diag?.src_status || "") === "shadow_quarantine"
      ) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "ACCOUNT_RESTRICTED" },
          403
        );
      }
      if (Number(diag?.tgt_cnt || 0) + Number(diag?.src_cnt || 0) > TP_V1_MAX_ACTIVE_DEVICES) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: "MAX_ACTIVE_DEVICES_REACHED",
            max_active_devices: TP_V1_MAX_ACTIVE_DEVICES,
          },
          403
        );
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "ACCOUNT_LINK_CONFLICT" },
        409
      );
    }

    const migratedEnvelopes = Number(linkTx?.[2]?.meta?.changes ?? 0);
    const migratedClubCards = Number(linkTx?.[4]?.meta?.changes ?? 0);
    const brAccountDeleted = Number(linkTx?.[linkTx.length - 1]?.meta?.changes ?? 0) > 0;

    if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
      tpV1InvalidateCatalogKeyVipCache(rawDb, brUserHash);
      tpV1InvalidateCatalogKeyVipCache(rawDb, tgUserHash);
    }

    const expiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: tgUserHash,
      role: effectiveRole,
      vip: effectiveIsVip,
      did: deviceId,
      tma: 1,
      exp: expiresAt,
    });

    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        linked: true,
        previous_user_hash: brUserHash,
        user_hash: tgUserHash,
        role: effectiveRole,
        is_vip: effectiveIsVip === 1,
        device_id: deviceId,
        auth_source: tgAuthSource,
        session_token: sessionToken,
        expires_at: expiresAt,
        migrated_devices: migratedDevices,
        migrated_envelopes: migratedEnvelopes,
        migrated_club_cards: migratedClubCards,
        br_account_deleted: brAccountDeleted,
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 5. Day-0 First-Device & Admin Bootstrap (POST /api/v1/auth/bootstrap-device)
  if (method === "POST" && pathname === "/api/v1/auth/bootstrap-device") {
    const bootRl = tpV1CheckIpRateLimit(request, "bootstrap_device", 10, 60000);
    if (!bootRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: bootRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(bootRl.retryAfterSec) }
      );
    }
    const parsedBody = await tpV1ReadJsonBodyLimited(request);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
        parsedBody.status
      );
    }
    const body = parsedBody.body;
    const hasBodyAuth = Boolean(
      String(
        body?.initData ||
          body?.init_data ||
          body?.session_token ||
          body?.tma_session_token ||
          ""
      ).trim()
    );
    if (!tpV1HasAnyAuthHeader(request) && !hasBodyAuth) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_ACCESS_FORBIDDEN" }, 403);
    }
    if (caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "ACCOUNT_RESTRICTED" }, 403);
    }

    const deviceId = String(body?.device_id || "").trim();
    const platformRaw = String(body?.platform || "android_mobile").trim();
    const platform = ["web", "android_tv", "android_mobile"].includes(platformRaw)
      ? platformRaw
      : "android_mobile";
    const deviceName = String(body?.device_name || "Primary Device").trim().slice(0, 64);
    const devicePubKey = String(body?.device_pubkey_b64u || "").trim();
    const encPubKey = String(body?.enc_pub_key || body?.device_enc_pub_key || "").trim();
    const encKeySig = String(body?.enc_key_sig_b64u || "").trim();
    const wrappedUserKey = String(body?.wrapped_user_key_b64u || "").trim();
    const wrappedAppKey = String(body?.wrapped_app_key_b64u || "").trim();
    const regMac = String(body?.reg_mac_b64u || "").trim();

    if (!deviceId || !devicePubKey || !encPubKey || !encKeySig || !wrappedUserKey) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "BOOTSTRAP_FIELDS_MISSING" },
        400
      );
    }
    if (
      regMac &&
      (typeof tpV14IsValidRegMacB64u === "function"
        ? !tpV14IsValidRegMacB64u(regMac)
        : !/^[A-Za-z0-9_-]{43}$/.test(regMac))
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_REG_MAC" },
        400
      );
    }
    if (!tpV1IsValidSafeId(deviceId) || deviceId === "*") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_DEVICE_ID" },
        400
      );
    }
    if (
      typeof tpV14IsValidRawX25519PubKeyB64u !== "function" ||
      !tpV14IsValidRawX25519PubKeyB64u(encPubKey)
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_X25519_PUBLIC_KEY" },
        400
      );
    }
    if (
      typeof tpV14IsValidRawEd25519PubKeyB64u !== "function" ||
      !tpV14IsValidRawEd25519PubKeyB64u(devicePubKey)
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_ED25519_PUBLIC_KEY" },
        400
      );
    }
    if (devicePubKey === encPubKey) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "KEY_SEPARATION_VIOLATION" },
        400
      );
    }
    const allowedUserKeySizes = platform === "android_tv" ? [65] : [65, 97];
    if (
      typeof tpV14IsValidWrapEnvelope02B64u !== "function" ||
      !tpV14IsValidWrapEnvelope02B64u(wrappedUserKey, allowedUserKeySizes)
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_WRAPPED_USER_KEY_ENVELOPE" },
        400
      );
    }
    if (
      wrappedAppKey &&
      (typeof tpV14IsValidWrapEnvelope02B64u !== "function" ||
        !tpV14IsValidWrapEnvelope02B64u(wrappedAppKey, [32]))
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_WRAPPED_APP_KEY_ENVELOPE" },
        400
      );
    }

    const bindMsgV14 = `TP_ENC_BIND:${deviceId}:${encPubKey}`;
    const bindMsgK2 = `TP_ENC_BIND\n${deviceId}\n${encPubKey}\n${devicePubKey}`;
    const validBind =
      typeof tpV14VerifyEd25519StrictB64u === "function"
        ? (await tpV14VerifyEd25519StrictB64u(devicePubKey, bindMsgV14, encKeySig)) ||
          (await tpV14VerifyEd25519StrictB64u(devicePubKey, bindMsgK2, encKeySig))
        : false;
    if (!validBind) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_ENC_KEY_BIND_SIGNATURE" },
        400
      );
    }

    if (typeof tpV14EnsureAdditiveSchema === "function") {
      await tpV14EnsureAdditiveSchema(rawDb);
    }
    const now = Date.now();
    const thirtyDaysAgo = now - TP_V1_THIRTY_DAYS_MS;
    const isAdminFlag = caller.role === "admin" ? 1 : 0;
    const effectiveDeviceTier =
      platform === "android_tv"
        ? "leaf"
        : tpV14IsValidWrapEnvelope02B64u(wrappedUserKey, [97])
          ? "trusted"
          : "leaf";

    // Atomarer Day-0-Bootstrap: verhindert TOCTOU-Doppelregistrierung, erzwingt 30-Tage-Revocation-Churn-Limit,
    // prueft globale device_revocations & Cross-User-device_id-Konflikte, setzt device_tier (TV = Leaf 0x01),
    // verhindert Fake-Key-v1-Envelopes bei bereits vorhandenem Katalog (catalog_revision_id > 0)
    // und blockiert defekte Sessions ohne reg_mac_b64u (TPKEY1) sobald ein Katalog existiert.
    const upsertBootstrapDevStmt = rawDb
      .prepare(
        "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, reg_mac_b64u, wrapped_user_key_b64u, device_tier, revoked_at, last_seen_at, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?14, NULL, ?10, ?10 WHERE ((SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL) = 0 OR (?11 = 1 AND (SELECT COUNT(1) FROM key_envelopes) = 0 AND COALESCE((SELECT catalog_revision_id FROM system_meta WHERE id = 1), 0) = 0) OR (?8 != '' AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND device_pubkey_b64u = ?5 AND enc_pub_key = ?6 AND revoked_at IS NULL))) AND (?8 != '' OR COALESCE((SELECT catalog_revision_id FROM system_meta WHERE id = 1), 0) = 0) AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?12 AND COALESCE(revoked_by_admin, 0) = 0) < ?13 AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?2) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE device_id = ?2 AND user_hash != ?1) AND EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'active') ON CONFLICT(user_hash, device_id) DO UPDATE SET platform = excluded.platform, device_name = excluded.device_name, device_pubkey_b64u = excluded.device_pubkey_b64u, enc_pub_key = excluded.enc_pub_key, enc_key_sig_b64u = excluded.enc_key_sig_b64u, reg_mac_b64u = CASE WHEN excluded.reg_mac_b64u != '' THEN excluded.reg_mac_b64u ELSE user_devices.reg_mac_b64u END, wrapped_user_key_b64u = excluded.wrapped_user_key_b64u, device_tier = excluded.device_tier, last_seen_at = excluded.last_seen_at WHERE user_devices.revoked_at IS NULL"
      )
      .bind(
        caller.user_hash,
        deviceId,
        platform,
        deviceName,
        devicePubKey,
        encPubKey,
        encKeySig,
        regMac,
        wrappedUserKey,
        now,
        isAdminFlag,
        thirtyDaysAgo,
        TP_V1_MAX_REVOCATIONS_30D,
        effectiveDeviceTier
      );

    const stmts = [upsertBootstrapDevStmt];
    if (caller.role === "admin" && wrappedAppKey) {
      stmts.push(
        rawDb
          .prepare(
            "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) SELECT ?1, ?2, 1, 'active', ?3, ?4, ?4 WHERE (SELECT COUNT(1) FROM key_envelopes) = 0 AND COALESCE((SELECT catalog_revision_id FROM system_meta WHERE id = 1), 0) = 0 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = 'active', wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
          )
          .bind(caller.user_hash, deviceId, wrappedAppKey, now)
      );
    }

    const bootRes = await tpV1RunD1BatchWithRetry(rawDb, stmts);
    if (Number(bootRes?.[0]?.meta?.changes ?? 0) !== 1) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const diag = await rawDb
        .prepare(
          "SELECT (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL) AS active_dev_cnt, COALESCE((SELECT catalog_revision_id FROM system_meta WHERE id = 1), 0) AS catalog_rev, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?2 AND COALESCE(revoked_by_admin, 0) = 0) AS recent_revocations, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NOT NULL) AS same_dev_revoked, (SELECT COUNT(1) FROM device_revocations WHERE device_id = ?3) AS global_rev, (SELECT COUNT(1) FROM user_devices WHERE device_id = ?3 AND user_hash != ?1) AS other_owner_cnt, (SELECT COUNT(1) FROM allowed_users WHERE user_hash = ?1 AND status = 'active') AS user_active"
        )
        .bind(caller.user_hash, thirtyDaysAgo, deviceId)
        .first();
      if (Number(diag?.user_active || 0) === 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "USER_NOT_AUTHORIZED" },
          403
        );
      }
      if (Number(diag?.recent_revocations || 0) >= TP_V1_MAX_REVOCATIONS_30D) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "REVOCATION_CHURN_LIMIT_EXCEEDED" },
          403
        );
      }
      if (Number(diag?.same_dev_revoked || 0) > 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "DEVICE_ID_ALREADY_REVOKED" },
          409
        );
      }
      if (Number(diag?.global_rev || 0) > 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "DEVICE_REVOKED" },
          403
        );
      }
      if (Number(diag?.other_owner_cnt || 0) > 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "DEVICE_ID_CONFLICT" },
          409
        );
      }
      if (Number(diag?.active_dev_cnt || 0) === 0 && !regMac && Number(diag?.catalog_rev || 0) > 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: "BOOTSTRAP_ALREADY_COMPLETED",
            reason: "BOOTSTRAP_INVITE_KEY_REQUIRED",
            active_devices: 0,
            requires_invite_key: true,
          },
          409
        );
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "BOOTSTRAP_ALREADY_COMPLETED" },
        409
      );
    }

    const bootstrappedKeyVersion1 = Boolean(
      caller.role === "admin" && wrappedAppKey && Number(bootRes?.[1]?.meta?.changes ?? 0) === 1
    );
    if (bootstrappedKeyVersion1 && typeof tpV1InvalidateCatalogKeyVipCache === "function") {
      tpV1InvalidateCatalogKeyVipCache(rawDb, caller.user_hash);
    }
    const expiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: caller.user_hash,
      role: caller.role,
      vip: caller.is_vip ? 1 : 0,
      did: deviceId,
      kv: Number(caller.current_key_version || 1),
      ep: String(caller.db_epoch_id || ""),
      exp: expiresAt,
    });

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      user_hash: caller.user_hash,
      device_id: deviceId,
      role: caller.role,
      current_key_version: caller.current_key_version,
      bootstrapped_key_version_1: bootstrappedKeyVersion1,
      session_token: sessionToken,
      expires_at: expiresAt,
    });
  }

  // 6. 2-Step SAS Pairing (/api/v1/pairing/{pow,start,lookup,commit,poll}) is handled strictly
  // by 09-1-teleport-v14-guards.js (hardened PoW + 0x02 envelopes + atomic CAS). Legacy shadow routes removed.
