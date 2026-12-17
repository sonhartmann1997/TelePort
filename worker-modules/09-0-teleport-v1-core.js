  // @DEPARTMENT: 09-0-teleport-v1-core | 9.0 TelePort V1 Core Engine (Zero-Knowledge Auth, Ed25519 Admin Gate, Delta-Sync & Bot-Fallback)
// @ANCHOR: TMA_BACKEND_API

const TP_V1_CORS_ALLOW_HEADERS =
  "Content-Type, Authorization, X-Telegram-Init-Data, X-Teleport-Session, X-Device-Id, X-TP-Device-Id, X-Admin-Timestamp, X-Admin-Nonce, X-Admin-Sig, X-Admin-Signature, X-TP-Timestamp, X-TP-Signature, X-Client-Timestamp, X-Health-Secret, X-Teleport-Health-Secret, If-None-Match, X-Idempotency-Key, X-TP-Idempotency-Key";
const TP_V1_CORS_EXPOSE_HEADERS = "Date, Retry-After, ETag";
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

function tpV1Utf8Bytes(str) {
  return new TextEncoder().encode(String(str ?? ""));
}

function tpV1BytesToB64u(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < u8.byteLength; i++) {
    binary += String.fromCharCode(u8[i]);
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
    hex += u8[i].toString(16).padStart(2, "0");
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
  const rawKey =
    typeof keyInput === "string"
      ? tpV1Utf8Bytes(keyInput)
      : keyInput instanceof Uint8Array
        ? keyInput
        : new Uint8Array(keyInput);
  const msgBytes =
    typeof messageInput === "string"
      ? tpV1Utf8Bytes(messageInput)
      : messageInput instanceof Uint8Array
        ? messageInput
        : new Uint8Array(messageInput);
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, msgBytes);
  return new Uint8Array(sig);
}

async function tpV1VerifyEd25519B64u(pubKeyB64u, messageStr, sigB64u) {
  try {
    const pubBytes = tpV1B64uToBytes(pubKeyB64u);
    const sigBytes = tpV1B64uToBytes(sigB64u);
    if (pubBytes.byteLength !== 32 || sigBytes.byteLength !== 64) return false;
    const key = await crypto.subtle.importKey(
      "raw",
      pubBytes,
      { name: "Ed25519" },
      false,
      ["verify"]
    );
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      sigBytes,
      tpV1Utf8Bytes(messageStr)
    );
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

async function tpV1ReadJsonBodyLimited(request, maxBytes = TP_V1_MAX_JSON_BODY_BYTES) {
  const contentLenRaw = request.headers.get("Content-Length");
  if (contentLenRaw !== null && String(contentLenRaw).trim() !== "") {
    const contentLen = Number(contentLenRaw);
    if (Number.isFinite(contentLen) && contentLen > maxBytes) {
      return { ok: false, status: 413, error: "PAYLOAD_TOO_LARGE", maxBytes, body: {} };
    }
  }
  try {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      return { ok: false, status: 413, error: "PAYLOAD_TOO_LARGE", maxBytes, body: {} };
    }
    if (buf.byteLength === 0) {
      return { ok: true, status: 200, error: "", maxBytes, body: {} };
    }
    const text = new TextDecoder().decode(buf);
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
    return { ok: true, status: 200, error: "", maxBytes, body: {} };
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

async function tpV1GetReadyDb(env) {
  const rawDb =
    typeof getRawD1Binding === "function"
      ? getRawD1Binding(env)
      : env?.DB || env?.MOVIE_DB || null;
  if (!rawDb) return null;
  if (typeof ensureTeleportV1Schema === "function") {
    try {
      await ensureTeleportV1Schema(env);
    } catch {}
  }
  return rawDb;
}

function tpV1HasAnyAuthHeader(request) {
  if (!request || !request.headers) return false;
  if (String(request.headers.get("Authorization") || "").trim()) return true;
  if (String(request.headers.get("X-Teleport-Session") || "").trim()) return true;
  if (String(request.headers.get("X-Telegram-Init-Data") || "").trim()) return true;
  return false;
}

async function tpV1QueryAuthRowWithBotsMaskFallback(rawDb, sqlWithMask, sqlWithoutMask, bindings) {
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    return await rawDb.prepare(sqlWithMask).bind(...bindings).first();
  } catch (err) {
    const msg = String(err?.message || err?.cause?.message || err || "");
    if (!/no such column.*started_bots_mask/i.test(msg)) throw err;
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    return await rawDb.prepare(sqlWithoutMask).bind(...bindings).first();
  }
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
        "SELECT u.user_hash, u.role, u.status, u.started_bots_mask, d.device_id AS matched_device_id, d.delivery_tg_hash, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1",
        "SELECT u.user_hash, u.role, u.status, d.device_id AS matched_device_id, d.delivery_tg_hash, d.revoked_at AS device_revoked_at, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1",
        [String(tok.uh), effectiveDeviceId]
      );
      const isTmaBootToken = Boolean(tok.tma);
      const isGuestPassToken = typeof tok.gp === "string" && tok.gp.trim().length > 0;
      if (isGuestPassToken) {
        const gpId = String(tok.gp).trim();
        const nowMs = Date.now();
        if (
          row &&
          row.status === "active" &&
          effectiveDeviceId &&
          tpV1IsValidSafeId(effectiveDeviceId) &&
          !(
            typeof tpV14IsDeviceRevoked === "function" &&
            (await tpV14IsDeviceRevoked(rawDb, effectiveDeviceId))
          )
        ) {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          const gpRow = await rawDb
            .prepare(
              "SELECT pass_id, owner_user_hash, device_id, is_revoked, expires_at FROM guest_passes WHERE pass_id = ?1 AND owner_user_hash = ?2"
            )
            .bind(gpId, String(tok.uh))
            .first();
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
              delivery_tg_hash: "",
              current_key_version: Number(row.current_key_version || 1),
              min_write_key_version: Number(row.min_write_key_version || 1),
              db_epoch_id: String(row.db_epoch_id || ""),
              catalog_revision_id: Number(row.catalog_revision_id || 0),
            };
          }
        }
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
        deviceStillValid &&
        !(
          effectiveDeviceId &&
          typeof tpV14IsDeviceRevoked === "function" &&
          (await tpV14IsDeviceRevoked(rawDb, effectiveDeviceId))
        )
      ) {
        return {
          user_hash: String(row.user_hash),
          role: String(row.role || "member"),
          status: String(row.status),
          shadow_quarantine: row.status === "shadow_quarantine",
          device_id: effectiveDeviceId,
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
      if (
        reqDeviceId &&
        typeof tpV14IsDeviceRevoked === "function" &&
        (await tpV14IsDeviceRevoked(rawDb, reqDeviceId))
      ) {
        return null;
      }
      const userHash = await tpV1ComputeUserHash(env, verifiedTg.telegramId);
      const row = await tpV1QueryAuthRowWithBotsMaskFallback(
        rawDb,
        "SELECT u.user_hash, u.role, u.status, u.started_bots_mask, d.delivery_tg_hash, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 AND d.revoked_at IS NULL LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1",
        "SELECT u.user_hash, u.role, u.status, d.delivery_tg_hash, m.current_key_version, m.min_write_key_version, m.db_epoch_id, m.catalog_revision_id FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 AND d.revoked_at IS NULL LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1",
        [userHash, reqDeviceId]
      );
      if (row && (row.status === "active" || row.status === "shadow_quarantine")) {
        return {
          user_hash: String(row.user_hash),
          role: String(row.role || "member"),
          status: String(row.status),
          shadow_quarantine: row.status === "shadow_quarantine",
          device_id: reqDeviceId,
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
  tpV1CatalogSnapRamCache.clear();
}

async function tpV1GetCatalogHeadMeta(rawDb, fallbackCaller = null) {
  const now = Date.now();
  if (tpV1CatalogHeadCache.expiresAt > now && tpV1CatalogHeadCache.db_epoch_id) {
    return tpV1CatalogHeadCache;
  }
  if (
    fallbackCaller &&
    typeof fallbackCaller === "object" &&
    String(fallbackCaller.db_epoch_id || "").trim() !== "" &&
    fallbackCaller.catalog_revision_id !== undefined &&
    fallbackCaller.catalog_revision_id !== null &&
    Number.isFinite(Number(fallbackCaller.catalog_revision_id)) &&
    Number(fallbackCaller.current_key_version || 0) >= 1 &&
    Number(fallbackCaller.min_write_key_version || 0) >= 1
  ) {
    tpV1CatalogHeadCache = {
      expiresAt: now + TP_V1_CATALOG_HEAD_TTL_MS,
      db_epoch_id: String(fallbackCaller.db_epoch_id),
      catalog_head_rev: Number(fallbackCaller.catalog_revision_id),
      current_key_version: Number(fallbackCaller.current_key_version),
      min_write_key_version: Number(fallbackCaller.min_write_key_version),
    };
    return tpV1CatalogHeadCache;
  }
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const meta = await rawDb
    .prepare(
      "SELECT db_epoch_id, catalog_revision_id, current_key_version, min_write_key_version FROM system_meta WHERE id = 1"
    )
    .first();
  tpV1CatalogHeadCache = {
    expiresAt: now + TP_V1_CATALOG_HEAD_TTL_MS,
    db_epoch_id: String(meta?.db_epoch_id || fallbackCaller?.db_epoch_id || "ep_default"),
    catalog_head_rev: Number(meta?.catalog_revision_id ?? fallbackCaller?.catalog_revision_id ?? 0),
    current_key_version: Number(meta?.current_key_version || fallbackCaller?.current_key_version || 1),
    min_write_key_version: Number(meta?.min_write_key_version || fallbackCaller?.min_write_key_version || 1),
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
    }
  } catch {}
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
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT status_code, response_json, expires_at FROM user_state_idempotency WHERE idem_key = ?1 AND expires_at > ?2"
      )
      .bind(cacheScopeKey, Date.now())
      .first();
    if (!row || !row.response_json) return null;
    const parsed = JSON.parse(String(row.response_json));
    const status = Number(row.status_code || 200);
    tpV1SetIdempotentResponse(cacheScopeKey, status, parsed);
    return { status, payload: parsed, expiresAt: Number(row.expires_at || Date.now() + TP_V1_IDEMPOTENCY_TTL_MS) };
  } catch {
    return null;
  }
}

async function tpV1PersistIdempotentResponse(rawDb, cacheScopeKey, status, payload) {
  if (!cacheScopeKey) return;
  tpV1SetIdempotentResponse(cacheScopeKey, status, payload);
  if (!rawDb) return;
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
  } catch {}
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
  } catch {
    return { ok: false, status: 409, error: "ADMIN_NONCE_REPLAYED" };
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
        const meshRes = meshDb
          ? await tpV15VerifyTpMeshEnvelope(msgTxt, env, meshDb).catch(() => ({ ok: false }))
          : { ok: false };
        if (meshRes.ok) {
          let ingestRes = { ingested: false, reason: "NO_DOCUMENT" };
          if (upd.message.document && upd.message.document.file_id && meshDb) {
            ingestRes = await tpV15IngestTpMeshDocument(env, meshDb, upd.message.document, meshRes).catch((e) => ({
              ingested: false,
              reason: String(e?.message || "INGEST_ERR").slice(0, 120),
            }));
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
            ? await tpV2RedeemInviteToken(hookDb, env, startMatch[1], tgUid).catch(() => ({ ok: false }))
            : { ok: false };
          const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
          const chatId = upd.message?.chat?.id ?? upd.message.from.id;
          if (botToken && chatId) {
            const appOrigin = String(env?.WEBAPP_URL || env?.WEBHOOK_URL || url.origin).trim().replace(/\/+$/, "");
            const payload = redeemRes.ok
              ? {
                  chat_id: chatId,
                  text: "✅ Einladung angenommen! Tippe unten auf „TelePort öffnen“, um die Mini-App zu starten.",
                  reply_markup: {
                    inline_keyboard: [[{ text: "🎬 TelePort öffnen", web_app: { url: appOrigin } }]],
                  },
                }
              : {
                  chat_id: chatId,
                  text: "⚠️ Dieser Einladungslink ist ungültig, widerrufen oder bereits aufgebraucht.",
                };
            try {
              await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
              });
            } catch {}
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
    pathname === "/api/sources/sync" ||
    pathname === "/api/tma/vault/config" ||
    pathname === "/api/curators/self/envelope" ||
    pathname === "/api/v1/curators/self/envelope" ||
    pathname === "/api/community/proposals" ||
    pathname === "/api/v1/community/proposals" ||
    pathname === "/api/devices/self/delivery-target" ||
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
      return tpV1JsonResponse(request, url, env, {
        ok: Number(ping?.ok) === 1,
        status: "healthy",
        d1: "ok",
        server_time_ms: Date.now(),
      });
    } catch {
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
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
      } catch {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TMA_INIT_DATA_REPLAYED" },
          409
        );
      }
    }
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
    if (adminIdSet.has(String(verifiedTelegramId))) {
      try {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        await rawDb
          .prepare(
            "INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?1, 'admin', 'active', ?2, ?2) ON CONFLICT(user_hash) DO NOTHING"
          )
          .bind(userHash, now)
          .run();
      } catch {}
    }

    // V2 (5.1) Weg A: 1-Klick Mini-App startapp=inv_<token> (HMAC-SHA256-geprüft durch Telegram initData)
    if (verifiedTg?.startParam && verifiedTg.startParam.startsWith("inv_")) {
      await tpV2RedeemInviteToken(rawDb, env, verifiedTg.startParam, verifiedTelegramId).catch(() => null);
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT u.user_hash, u.role, u.status, m.db_epoch_id, m.current_key_version, m.min_write_key_version, (SELECT COUNT(1) FROM user_devices d WHERE d.user_hash = u.user_hash AND d.revoked_at IS NULL) AS active_device_count, (SELECT COUNT(1) FROM key_envelopes k WHERE k.user_hash = u.user_hash AND k.key_version = COALESCE(m.current_key_version, 1) AND k.status = 'active') AS active_key_count, (SELECT COUNT(1) FROM key_envelopes) AS total_key_envelopes FROM allowed_users u LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1"
      )
      .bind(userHash)
      .first();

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
    const totalKeyEnvelopes = Number(row.total_key_envelopes || 0);
    const hasKeyVersion1 = totalKeyEnvelopes > 0;
    const needsBootstrap =
      activeDevices === 0 || (row.role === "admin" && !hasKeyVersion1);
    const expiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: userHash,
      role: row.role,
      did: String(body?.device_id || ""),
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
      active_device_count: activeDevices,
      has_key_version_1: hasKeyVersion1,
      needs_bootstrap: needsBootstrap,
    });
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
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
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

    if (!deviceId || !devicePubKey || !encPubKey || !encKeySig || !wrappedUserKey) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "BOOTSTRAP_FIELDS_MISSING" },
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
    if (
      typeof tpV14IsValidWrapEnvelope02B64u !== "function" ||
      !tpV14IsValidWrapEnvelope02B64u(wrappedUserKey, [65, 97])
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

    const bindMsg = `TP_ENC_BIND:${deviceId}:${encPubKey}`;
    const validBind =
      typeof tpV14VerifyEd25519StrictB64u === "function"
        ? await tpV14VerifyEd25519StrictB64u(devicePubKey, bindMsg, encKeySig)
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

    const now = Date.now();
    const thirtyDaysAgo = now - TP_V1_THIRTY_DAYS_MS;
    const isAdminFlag = caller.role === "admin" ? 1 : 0;

    // Atomarer Day-0-Bootstrap: verhindert TOCTOU-Doppelregistrierung, erzwingt 30-Tage-Revocation-Churn-Limit
    // und verhindert die Wiederbelebung bereits widerrufener device_ids (Löschen aus der Churn-Historie).
    const upsertBootstrapDevStmt = rawDb
      .prepare(
        "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, revoked_at, last_seen_at, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, ?9 WHERE ((SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL) = 0 OR (?10 = 1 AND (SELECT COUNT(1) FROM key_envelopes) = 0)) AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?11) < ?12 AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NOT NULL) ON CONFLICT(user_hash, device_id) DO UPDATE SET platform = excluded.platform, device_name = excluded.device_name, device_pubkey_b64u = excluded.device_pubkey_b64u, enc_pub_key = excluded.enc_pub_key, enc_key_sig_b64u = excluded.enc_key_sig_b64u, wrapped_user_key_b64u = excluded.wrapped_user_key_b64u, last_seen_at = excluded.last_seen_at WHERE user_devices.revoked_at IS NULL"
      )
      .bind(
        caller.user_hash,
        deviceId,
        platform,
        deviceName,
        devicePubKey,
        encPubKey,
        encKeySig,
        wrappedUserKey,
        now,
        isAdminFlag,
        thirtyDaysAgo,
        TP_V1_MAX_REVOCATIONS_30D
      );

    const stmts = [upsertBootstrapDevStmt];
    if (caller.role === "admin" && wrappedAppKey) {
      stmts.push(
        rawDb
          .prepare(
            "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) SELECT ?1, ?2, 1, 'active', ?3, ?4, ?4 WHERE (SELECT COUNT(1) FROM key_envelopes) = 0 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = 'active', wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
          )
          .bind(caller.user_hash, deviceId, wrappedAppKey, now)
      );
    }

    const bootRes = await tpV1RunD1BatchWithRetry(rawDb, stmts);
    if (Number(bootRes?.[0]?.meta?.changes ?? 0) !== 1) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const diag = await rawDb
        .prepare(
          "SELECT (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?2) AS recent_revocations, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND device_id = ?3 AND revoked_at IS NOT NULL) AS same_dev_revoked"
        )
        .bind(caller.user_hash, thirtyDaysAgo, deviceId)
        .first();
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
    const expiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: caller.user_hash,
      role: caller.role,
      did: deviceId,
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

  // 6. 2-Step SAS Pairing: /api/v1/pairing/{start,lookup,commit,poll}
  if (method === "POST" && pathname === "/api/v1/pairing/start") {
    const rate = tpV1CheckIpRateLimit(request, "pairing_start", 10, 60000);
    if (!rate.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMIT_EXCEEDED" },
        429,
        { "Retry-After": String(rate.retryAfterSec) }
      );
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const deviceId = String(body?.device_id || "").trim();
    const platformRaw = String(body?.platform || "android_tv").trim();
    const platform = ["web", "android_tv", "android_mobile"].includes(platformRaw)
      ? platformRaw
      : "android_tv";
    const deviceName = String(body?.device_name || "Teleport TV").trim().slice(0, 64);
    const devicePubKey = String(body?.device_pubkey_b64u || "").trim();
    const deviceEncPubKey = String(
      body?.device_enc_pub_key || body?.enc_pub_key || ""
    ).trim();
    const encKeySig = String(body?.enc_key_sig_b64u || "").trim();

    if (!deviceId || !devicePubKey || !deviceEncPubKey || !encKeySig) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_START_FIELDS_MISSING" },
        400
      );
    }
    if (!tpV1IsValidSafeId(deviceId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_DEVICE_ID" },
        400
      );
    }
    if (!tpV1IsValidX25519PubKeyB64u(deviceEncPubKey)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_X25519_PUBLIC_KEY" },
        400
      );
    }

    const bindMsg = `TP_ENC_BIND:${deviceId}:${deviceEncPubKey}`;
    const validBind = await tpV1VerifyEd25519B64u(devicePubKey, bindMsg, encKeySig);
    if (!validBind) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_ENC_KEY_BIND_SIGNATURE" },
        400
      );
    }

    const now = Date.now();
    const expiresAt = now + TP_V1_PAIRING_TTL_MS;
    const pairingCode = tpV1GeneratePairingCode(8);
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await rawDb
      .prepare(
        "INSERT INTO pairing_sessions (pairing_code, device_id, platform, device_name, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, phone_enc_pub_key, user_hash, wrapped_app_keys_b64u, wrapped_user_key_b64u, attempts, status, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, '', '', '', '', 0, 'pending', ?8, ?9)"
      )
      .bind(
        pairingCode,
        deviceId,
        platform,
        deviceName,
        devicePubKey,
        deviceEncPubKey,
        encKeySig,
        expiresAt,
        now
      )
      .run();

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      pairing_code: pairingCode,
      status: "pending",
      expires_at: expiresAt,
      ttl_seconds: 120,
      ttl_sec: 120,
    });
  }

  if (method === "POST" && pathname === "/api/v1/pairing/lookup") {
    const rl = tpV1CheckIpRateLimit(request, "pairing_lookup", 15, 60000);
    if (!rl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: rl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(rl.retryAfterSec) }
      );
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "ACCOUNT_RESTRICTED" }, 403);
    }

    const pairingCode = String(body?.pairing_code || "")
      .trim()
      .toUpperCase();
    const phoneEncPubKey = String(body?.phone_enc_pub_key || "").trim();
    if (!pairingCode || !phoneEncPubKey) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_LOOKUP_FIELDS_MISSING" },
        400
      );
    }
    if (!tpV1IsValidX25519PubKeyB64u(phoneEncPubKey)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_X25519_PUBLIC_KEY" },
        400
      );
    }

    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const session = await rawDb
      .prepare("SELECT * FROM pairing_sessions WHERE pairing_code = ?1")
      .bind(pairingCode)
      .first();

    if (!session || Number(session.expires_at || 0) < now || session.status === "expired") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_SESSION_EXPIRED" },
        410
      );
    }
    if (Number(session.attempts || 0) >= TP_V1_PAIRING_MAX_ATTEMPTS) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      await rawDb
        .prepare("UPDATE pairing_sessions SET status = 'expired' WHERE pairing_code = ?1 AND status != 'approved'")
        .bind(pairingCode)
        .run();
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_MAX_ATTEMPTS_EXCEEDED" },
        429
      );
    }
    if (session.status !== "pending" && session.user_hash !== caller.user_hash) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      await rawDb
        .prepare(
          "UPDATE pairing_sessions SET attempts = attempts + 1, status = CASE WHEN attempts + 1 >= ?2 AND status != 'approved' THEN 'expired' ELSE status END WHERE pairing_code = ?1"
        )
        .bind(pairingCode, TP_V1_PAIRING_MAX_ATTEMPTS)
        .run();
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_SESSION_CLAIMED" },
        409
      );
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const claimRes = await rawDb
      .prepare(
        "UPDATE pairing_sessions SET phone_enc_pub_key = ?1, user_hash = ?2, status = 'sas_ready', attempts = attempts + 1 WHERE pairing_code = ?3 AND expires_at >= ?4 AND attempts < ?5 AND (status = 'pending' OR (status = 'sas_ready' AND user_hash = ?2))"
      )
      .bind(phoneEncPubKey, caller.user_hash, pairingCode, now, TP_V1_PAIRING_MAX_ATTEMPTS)
      .run();
    if (Number(claimRes?.meta?.changes ?? 0) !== 1) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const latestSession = await rawDb
        .prepare("SELECT status, expires_at, attempts FROM pairing_sessions WHERE pairing_code = ?1")
        .bind(pairingCode)
        .first();
      if (
        !latestSession ||
        Number(latestSession.expires_at || 0) < now ||
        latestSession.status === "expired"
      ) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "PAIRING_SESSION_EXPIRED" },
          410
        );
      }
      if (Number(latestSession.attempts || 0) >= TP_V1_PAIRING_MAX_ATTEMPTS) {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        await rawDb
          .prepare("UPDATE pairing_sessions SET status = 'expired' WHERE pairing_code = ?1 AND status != 'approved'")
          .bind(pairingCode)
          .run();
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "PAIRING_MAX_ATTEMPTS_EXCEEDED" },
          429
        );
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_SESSION_CLAIMED" },
        409
      );
    }

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      pairing_code: pairingCode,
      status: "sas_ready",
      device_id: session.device_id,
      device_name: session.device_name || "",
      platform: session.platform || "android_tv",
      device_pubkey_b64u: session.device_pubkey_b64u,
      device_enc_pub_key: session.device_enc_pub_key,
      enc_key_sig_b64u: session.enc_key_sig_b64u,
      user_hash: caller.user_hash,
      current_key_version: caller.current_key_version,
    });
  }

  if (method === "POST" && pathname === "/api/v1/pairing/commit") {
    const commitRl = tpV1CheckIpRateLimit(request, "pairing_commit", 20, 60000);
    if (!commitRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: commitRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(commitRl.retryAfterSec) }
      );
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "ACCOUNT_RESTRICTED" }, 403);
    }

    const pairingCode = String(body?.pairing_code || "")
      .trim()
      .toUpperCase();
    const wrappedUserKey = String(body?.wrapped_user_key_b64u || "").trim();
    let wrappedAppKeysMap = {};
    if (body?.wrapped_app_keys && typeof body.wrapped_app_keys === "object" && !Array.isArray(body.wrapped_app_keys)) {
      wrappedAppKeysMap = body.wrapped_app_keys;
    } else if (
      body?.wrapped_app_keys_b64u &&
      typeof body.wrapped_app_keys_b64u === "object" &&
      !Array.isArray(body.wrapped_app_keys_b64u)
    ) {
      wrappedAppKeysMap = body.wrapped_app_keys_b64u;
    } else if (typeof body?.wrapped_app_keys_b64u === "string" && body.wrapped_app_keys_b64u) {
      try {
        const parsed = JSON.parse(body.wrapped_app_keys_b64u);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          wrappedAppKeysMap = parsed;
        }
      } catch {
        wrappedAppKeysMap = { [String(caller.current_key_version)]: body.wrapped_app_keys_b64u };
      }
    }

    const appKeyEntries = Object.entries(wrappedAppKeysMap).filter(
      ([ver, val]) => Number.isInteger(Number(ver)) && Number(ver) > 0 && String(val || "").trim()
    );
    if (!pairingCode || !wrappedUserKey || appKeyEntries.length === 0) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_COMMIT_FIELDS_MISSING" },
        400
      );
    }

    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const session = await rawDb
      .prepare("SELECT * FROM pairing_sessions WHERE pairing_code = ?1")
      .bind(pairingCode)
      .first();

    if (!session || Number(session.expires_at || 0) < now || session.status !== "sas_ready") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_SESSION_NOT_READY" },
        409
      );
    }
    if (session.user_hash !== caller.user_hash) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_USER_MISMATCH" },
        403
      );
    }

    const thirtyDaysAgo = now - TP_V1_THIRTY_DAYS_MS;
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const quotaRow = await rawDb
      .prepare(
        "SELECT (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL AND device_id != ?2) AS active_other_devices, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?3) AS recent_revocations"
      )
      .bind(caller.user_hash, session.device_id, thirtyDaysAgo)
      .first();

    if (Number(quotaRow?.active_other_devices || 0) >= TP_V1_MAX_ACTIVE_DEVICES) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "MAX_ACTIVE_DEVICES_REACHED", max_devices: TP_V1_MAX_ACTIVE_DEVICES },
        403
      );
    }
    if (Number(quotaRow?.recent_revocations || 0) >= TP_V1_MAX_REVOCATIONS_30D) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "REVOCATION_CHURN_LIMIT_EXCEEDED" },
        403
      );
    }

    const normalizedMap = {};
    for (const [ver, val] of appKeyEntries) {
      normalizedMap[String(Number(ver))] = String(val).trim();
    }
    const wrappedAppKeysJson = JSON.stringify(normalizedMap);

    const claimApproveStmt = rawDb
      .prepare(
        "UPDATE pairing_sessions SET wrapped_app_keys_b64u = ?1, wrapped_user_key_b64u = ?2, status = 'approved' WHERE pairing_code = ?3 AND user_hash = ?4 AND status = 'sas_ready' AND expires_at >= ?5 AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?4 AND revoked_at IS NULL AND device_id != pairing_sessions.device_id) < ?6 AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?4 AND revoked_at IS NOT NULL AND revoked_at > ?7) < ?8 AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?4 AND device_id = pairing_sessions.device_id AND revoked_at IS NOT NULL)"
      )
      .bind(
        wrappedAppKeysJson,
        wrappedUserKey,
        pairingCode,
        caller.user_hash,
        now,
        TP_V1_MAX_ACTIVE_DEVICES,
        thirtyDaysAgo,
        TP_V1_MAX_REVOCATIONS_30D
      );

    const upsertDeviceStmt = rawDb
      .prepare(
        "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, revoked_at, last_seen_at, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, ?9 WHERE EXISTS (SELECT 1 FROM pairing_sessions WHERE pairing_code = ?10 AND user_hash = ?1 AND status = 'approved' AND wrapped_user_key_b64u = ?8 AND wrapped_app_keys_b64u = ?11) ON CONFLICT(user_hash, device_id) DO UPDATE SET platform = excluded.platform, device_name = excluded.device_name, device_pubkey_b64u = excluded.device_pubkey_b64u, enc_pub_key = excluded.enc_pub_key, enc_key_sig_b64u = excluded.enc_key_sig_b64u, wrapped_user_key_b64u = excluded.wrapped_user_key_b64u, last_seen_at = excluded.last_seen_at WHERE user_devices.revoked_at IS NULL"
      )
      .bind(
        caller.user_hash,
        session.device_id,
        session.platform || "android_tv",
        session.device_name || "",
        session.device_pubkey_b64u,
        session.device_enc_pub_key,
        session.enc_key_sig_b64u,
        wrappedUserKey,
        now,
        pairingCode,
        wrappedAppKeysJson
      );

    const envelopeStmts = Object.entries(normalizedMap).map(([verStr, wrappedKey]) =>
      rawDb
        .prepare(
          "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) SELECT ?1, ?2, ?3, 'active', ?4, ?5, ?5 WHERE EXISTS (SELECT 1 FROM pairing_sessions WHERE pairing_code = ?6 AND user_hash = ?1 AND status = 'approved' AND wrapped_user_key_b64u = ?7 AND wrapped_app_keys_b64u = ?8) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = 'active', wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
        )
        .bind(
          caller.user_hash,
          session.device_id,
          Number(verStr),
          wrappedKey,
          now,
          pairingCode,
          wrappedUserKey,
          wrappedAppKeysJson
        )
    );

    // Atomarer Commit: Quota-Check + Statusübergang ('sas_ready' -> 'approved') + user_devices + Envelopes in EINER D1-Transaktion
    const primaryBatch = [claimApproveStmt, upsertDeviceStmt, ...envelopeStmts.slice(0, 48)];
    const commitRes = await tpV1RunD1BatchWithRetry(rawDb, primaryBatch);
    if (Number(commitRes?.[0]?.meta?.changes ?? 0) !== 1) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const latestQuota = await rawDb
        .prepare(
          "SELECT (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL AND device_id != ?2) AS active_other_devices, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?3) AS recent_revocations, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NOT NULL) AS same_dev_revoked"
        )
        .bind(caller.user_hash, session.device_id, thirtyDaysAgo)
        .first();
      if (Number(latestQuota?.active_other_devices || 0) >= TP_V1_MAX_ACTIVE_DEVICES) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "MAX_ACTIVE_DEVICES_REACHED", max_devices: TP_V1_MAX_ACTIVE_DEVICES },
          403
        );
      }
      if (Number(latestQuota?.recent_revocations || 0) >= TP_V1_MAX_REVOCATIONS_30D) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "REVOCATION_CHURN_LIMIT_EXCEEDED" },
          403
        );
      }
      if (Number(latestQuota?.same_dev_revoked || 0) > 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "DEVICE_ID_ALREADY_REVOKED" },
          409
        );
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_SESSION_NOT_READY" },
        409
      );
    }

    if (envelopeStmts.length > 48) {
      await d1BatchChunked(rawDb, envelopeStmts.slice(48));
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      status: "approved",
      pairing_code: pairingCode,
      device_id: session.device_id,
      user_hash: caller.user_hash,
    });
  }

  if (method === "POST" && pathname === "/api/v1/pairing/poll") {
    const rl = tpV1CheckIpRateLimit(request, "pairing_poll", 60, 60000);
    if (!rl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: rl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(rl.retryAfterSec) }
      );
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const pairingCode = String(body?.pairing_code || "")
      .trim()
      .toUpperCase();
    const deviceId = String(body?.device_id || "").trim();
    const pollTsRaw = Number(body?.poll_ts || 0);
    const pollSigB64u = String(body?.poll_sig_b64u || "").trim();

    if (!pairingCode || !deviceId || !Number.isFinite(pollTsRaw) || pollTsRaw <= 0 || !pollSigB64u) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_POLL_FIELDS_MISSING" },
        400
      );
    }
    if (!tpV1IsValidSafeId(pairingCode) || !tpV1IsValidSafeId(deviceId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_PAIRING_POLL_FIELDS" },
        400
      );
    }

    const now = Date.now();
    if (Math.abs(now - pollTsRaw) > 120000) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_POLL_TIMESTAMP_OUT_OF_WINDOW" },
        401
      );
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const session = await rawDb
      .prepare(
        "SELECT p.*, m.current_key_version, u.status AS user_status FROM pairing_sessions p LEFT JOIN system_meta m ON m.id = 1 LEFT JOIN allowed_users u ON u.user_hash = p.user_hash WHERE p.pairing_code = ?1"
      )
      .bind(pairingCode)
      .first();

    if (!session || session.device_id !== deviceId) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_SESSION_NOT_FOUND" },
        404
      );
    }

    // Proof-of-Possession: nur das Gerät mit dem passenden Ed25519-Private-Key darf poll-Antworten & Session-Token abrufen.
    const pollMsg = `TP_PAIR_POLL:${pairingCode}:${deviceId}:${pollTsRaw}`;
    const validPollSig = await tpV1VerifyEd25519B64u(
      session.device_pubkey_b64u,
      pollMsg,
      pollSigB64u
    );
    if (!validPollSig) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_POLL_SIGNATURE_INVALID" },
        403
      );
    }

    if (Number(session.expires_at || 0) < now || session.status === "expired") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, status: "expired", error: "PAIRING_SESSION_EXPIRED" },
        410
      );
    }
    if (session.status === "pending") {
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        status: "pending",
        expires_at: Number(session.expires_at),
      });
    }
    if (session.status === "sas_ready") {
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        status: "sas_ready",
        phone_enc_pub_key: session.phone_enc_pub_key || "",
        expires_at: Number(session.expires_at),
      });
    }

    // status === 'approved' -> Nutzerstatus prüfen, einmalig ausliefern & sensible Felder leeren
    if (session.user_status !== "active") {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      await rawDb
        .prepare(
          "UPDATE pairing_sessions SET wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', status = 'expired' WHERE pairing_code = ?1"
        )
        .bind(pairingCode)
        .run();
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, status: "expired", error: "USER_REVOKED_OR_INACTIVE" },
        403
      );
    }

    let wrappedAppKeys = {};
    try {
      wrappedAppKeys = JSON.parse(session.wrapped_app_keys_b64u || "{}");
    } catch {}
    const expiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: session.user_hash,
      did: session.device_id,
      exp: expiresAt,
    });

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const wipeRes = await rawDb
      .prepare(
        "UPDATE pairing_sessions SET wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', status = 'expired' WHERE pairing_code = ?1 AND status = 'approved'"
      )
      .bind(pairingCode)
      .run();
    if (Number(wipeRes?.meta?.changes || 0) !== 1) {
      return tpV1JsonResponse(request, url, env, { ok: true, status: "expired" });
    }

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      status: "approved",
      user_hash: session.user_hash,
      device_id: session.device_id,
      current_key_version: Number(session.current_key_version || 1),
      wrapped_app_keys: wrappedAppKeys,
      wrapped_user_key_b64u: session.wrapped_user_key_b64u,
      session_token: sessionToken,
      expires_at: expiresAt,
    });
  }

  // 7. Stateless Multi-Isolate APK/PWA Device Challenge & Verify
  if (method === "POST" && pathname === "/api/v1/auth/apk/challenge") {
    const chRl = tpV1CheckIpRateLimit(request, "apk_challenge", 30, 60000);
    if (!chRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: chRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(chRl.retryAfterSec) }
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
    const userHash = String(body?.user_hash || "").trim();
    const deviceId = String(body?.device_id || "").trim();
    if (!userHash || !deviceId) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "CHALLENGE_FIELDS_MISSING" },
        400
      );
    }
    const now = Date.now();
    const expiresAt = now + TP_V1_CHALLENGE_TTL_MS;
    const jti = tpV1GenerateRandomB64u(16);
    // 0 D1 writes: stateless HMAC-SHA256 signed ticket
    const challengeToken = await tpV1SignToken(env, "tp1c", {
      uh: userHash,
      did: deviceId,
      jti,
      exp: expiresAt,
    });
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      challenge_token: challengeToken,
      expires_at: expiresAt,
    });
  }

  if (method === "POST" && pathname === "/api/v1/auth/apk/verify") {
    const verRl = tpV1CheckIpRateLimit(request, "apk_verify", 30, 60000);
    if (!verRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: verRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(verRl.retryAfterSec) }
      );
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const challengeToken = String(body?.challenge_token || "").trim();
    const signatureB64u = String(body?.signature_b64u || body?.signature || "").trim();
    if (!challengeToken || !signatureB64u) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "VERIFY_FIELDS_MISSING" },
        400
      );
    }
    const ticket = await tpV1VerifyToken(env, "tp1c", challengeToken);
    if (!ticket || !ticket.uh || !ticket.did || !ticket.jti) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_OR_EXPIRED_CHALLENGE" },
        401
      );
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT u.user_hash, u.role, u.status, d.device_id, d.platform, d.device_pubkey_b64u, d.wrapped_user_key_b64u, d.revoked_at, k.wrapped_app_key_b64u, m.db_epoch_id, m.current_key_version, m.min_write_key_version FROM allowed_users u JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 LEFT JOIN key_envelopes k ON k.user_hash = u.user_hash AND k.device_id = d.device_id AND k.key_version = m.current_key_version AND k.status = 'active' WHERE u.user_hash = ?1"
      )
      .bind(String(ticket.uh), String(ticket.did))
      .first();

    if (
      !row ||
      row.status !== "active" ||
      row.revoked_at !== null ||
      (typeof tpV14IsDeviceRevoked === "function" &&
        (await tpV14IsDeviceRevoked(rawDb, String(ticket.did))))
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_OR_USER_REVOKED" },
        403
      );
    }

    const challengeMsg = `TELEPORT_V1_APK_AUTH:${challengeToken}`;
    const validSig =
      typeof tpV14VerifyEd25519StrictB64u === "function"
        ? await tpV14VerifyEd25519StrictB64u(
            row.device_pubkey_b64u,
            challengeMsg,
            signatureB64u
          )
        : false;
    if (!validSig) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_SIGNATURE_INVALID" },
        403
      );
    }

    const now = Date.now();
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      await rawDb
        .prepare(
          "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)"
        )
        .bind(`apk_${ticket.jti}`, String(ticket.uh), Number(ticket.exp) + 60000, now)
        .run();
    } catch {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "CHALLENGE_REPLAY_DETECTED" },
        409
      );
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await rawDb
      .prepare("UPDATE user_devices SET last_seen_at = ?1 WHERE user_hash = ?2 AND device_id = ?3")
      .bind(now, String(ticket.uh), String(ticket.did))
      .run();

    if (typeof tpV14AfterApkVerifySuccess === "function") {
      await tpV14AfterApkVerifySuccess(rawDb, String(ticket.uh), String(ticket.did));
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const activeEnvsRes = await rawDb
      .prepare(
        "SELECT device_id, key_version, status, wrapped_app_key_b64u, updated_at FROM key_envelopes WHERE user_hash = ?1 AND (device_id = ?2 OR device_id = '*') AND status = 'active' ORDER BY key_version ASC"
      )
      .bind(row.user_hash, row.device_id)
      .all();

    const envByVersion = new Map();
    for (const envRow of activeEnvsRes?.results || []) {
      const kv = Number(envRow.key_version || 0);
      const wrapped = String(envRow.wrapped_app_key_b64u || "").trim();
      if (!Number.isInteger(kv) || kv <= 0 || !wrapped) continue;
      const existing = envByVersion.get(kv);
      // Prefer exact device_id envelope over wildcard '*'
      if (!existing || (existing.device_id === "*" && envRow.device_id === row.device_id)) {
        envByVersion.set(kv, {
          device_id: String(envRow.device_id || row.device_id),
          key_version: kv,
          status: String(envRow.status || "active"),
          wrapped_app_key_b64u: wrapped,
          updated_at: Number(envRow.updated_at || 0),
        });
      }
    }
    const currentKeyVer = Number(row.current_key_version || 1);
    if (!envByVersion.has(currentKeyVer) && String(row.wrapped_app_key_b64u || "").trim()) {
      envByVersion.set(currentKeyVer, {
        device_id: row.device_id,
        key_version: currentKeyVer,
        status: "active",
        wrapped_app_key_b64u: String(row.wrapped_app_key_b64u).trim(),
        updated_at: now,
      });
    }
    const envelopesList = Array.from(envByVersion.values()).sort(
      (a, b) => a.key_version - b.key_version
    );
    const wrappedAppKeysMap = {};
    for (const envItem of envelopesList) {
      wrappedAppKeysMap[String(envItem.key_version)] = envItem.wrapped_app_key_b64u;
    }
    const currentWrappedAppKey =
      wrappedAppKeysMap[String(currentKeyVer)] || String(row.wrapped_app_key_b64u || "").trim();

    const expiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: row.user_hash,
      role: row.role,
      did: row.device_id,
      exp: expiresAt,
    });

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      session_token: sessionToken,
      expires_at: expiresAt,
      user_hash: row.user_hash,
      device_id: row.device_id,
      role: row.role,
      db_epoch_id: row.db_epoch_id || "",
      current_key_version: currentKeyVer,
      min_write_key_version: Number(row.min_write_key_version || 1),
      wrapped_user_key_b64u: row.wrapped_user_key_b64u,
      wrapped_app_key_b64u: currentWrappedAppKey,
      wrapped_app_keys: wrappedAppKeysMap,
      envelopes: envelopesList,
    });
  }

  // 8. Device List, Self-Revoke & Envelopes Self
  if (method === "GET" && pathname === "/api/v1/devices") {
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const res = await rawDb
      .prepare(
        "SELECT device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, revoked_at, last_seen_at, created_at FROM user_devices WHERE user_hash = ?1 ORDER BY created_at DESC"
      )
      .bind(caller.user_hash)
      .all();
    const devices = res?.results || [];
    const thirtyDaysAgo = Date.now() - TP_V1_THIRTY_DAYS_MS;
    const recentRevocations = devices.filter(
      (d) => d.revoked_at !== null && Number(d.revoked_at) > thirtyDaysAgo
    ).length;
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      user_hash: caller.user_hash,
      max_devices: TP_V1_MAX_ACTIVE_DEVICES,
      max_active_devices: TP_V1_MAX_ACTIVE_DEVICES,
      revocations_last_30d: recentRevocations,
      max_revocations_30d: TP_V1_MAX_REVOCATIONS_30D,
      remaining_revocations_30d: Math.max(0, TP_V1_MAX_REVOCATIONS_30D - recentRevocations),
      devices,
    });
  }

  if (
    (method === "POST" || method === "DELETE") &&
    pathname === "/api/v1/devices/remove"
  ) {
    const rmRl = tpV1CheckIpRateLimit(request, "devices_remove", 15, 60000);
    if (!rmRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: rmRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(rmRl.retryAfterSec) }
      );
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "ACCOUNT_RESTRICTED" }, 403);
    }
    const targetDeviceId = String(
      body?.device_id || url.searchParams.get("device_id") || ""
    ).trim();
    if (!targetDeviceId) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_ID_REQUIRED" },
        400
      );
    }
    const now = Date.now();
    const thirtyDaysAgo = now - TP_V1_THIRTY_DAYS_MS;
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const revRow = await rawDb
      .prepare(
        "SELECT COUNT(1) AS cnt FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?2"
      )
      .bind(caller.user_hash, thirtyDaysAgo)
      .first();
    if (Number(revRow?.cnt || 0) >= TP_V1_MAX_REVOCATIONS_30D) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "MAX_REVOCATIONS_30D_REACHED" },
        403
      );
    }

    // Atomares Device-Revoke + 30d-Churn-Limit + Envelope-Löschung in EINER D1-Transaktion
    const revokeTx = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "UPDATE user_devices SET revoked_at = ?1 WHERE user_hash = ?2 AND device_id = ?3 AND revoked_at IS NULL AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND revoked_at IS NOT NULL AND revoked_at > ?4) < ?5"
        )
        .bind(now, caller.user_hash, targetDeviceId, thirtyDaysAgo, TP_V1_MAX_REVOCATIONS_30D),
      rawDb
        .prepare(
          "DELETE FROM key_envelopes WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
        )
        .bind(caller.user_hash, targetDeviceId, now),
    ]);
    if (Number(revokeTx?.[0]?.meta?.changes ?? 0) === 0) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const latestRevRow = await rawDb
        .prepare(
          "SELECT COUNT(1) AS cnt FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?2"
        )
        .bind(caller.user_hash, thirtyDaysAgo)
        .first();
      if (Number(latestRevRow?.cnt || 0) >= TP_V1_MAX_REVOCATIONS_30D) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "MAX_REVOCATIONS_30D_REACHED" },
          403
        );
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_NOT_FOUND_OR_ALREADY_REVOKED" },
        404
      );
    }

    if (typeof tpV14RecordDeviceRevocation === "function") {
      await tpV14RecordDeviceRevocation(rawDb, caller.user_hash, targetDeviceId, now);
    }

    const updatedRevocations = Number(revRow?.cnt || 0) + 1;
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      device_id: targetDeviceId,
      revoked_at: now,
      revocations_last_30d: updatedRevocations,
      max_revocations_30d: TP_V1_MAX_REVOCATIONS_30D,
      remaining_revocations_30d: Math.max(0, TP_V1_MAX_REVOCATIONS_30D - updatedRevocations),
    });
  }

  if (method === "GET" && pathname === "/api/v1/envelopes/self") {
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const deviceId = String(
      caller.device_id ||
        request.headers.get("X-Device-Id") ||
        request.headers.get("X-TP-Device-Id") ||
        url.searchParams.get("device_id") ||
        "*"
    ).trim();

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const envRes = await rawDb
      .prepare(
        "SELECT device_id, key_version, status, wrapped_app_key_b64u, updated_at FROM key_envelopes WHERE user_hash = ?1 AND (device_id = ?2 OR device_id = '*') AND status = 'active' ORDER BY key_version ASC"
      )
      .bind(caller.user_hash, deviceId)
      .all();

    let wrappedUserKey = "";
    if (deviceId && deviceId !== "*") {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const devRow = await rawDb
        .prepare(
          "SELECT wrapped_user_key_b64u FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL"
        )
        .bind(caller.user_hash, deviceId)
        .first();
      wrappedUserKey = String(devRow?.wrapped_user_key_b64u || "");
    }

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      user_hash: caller.user_hash,
      device_id: deviceId,
      db_epoch_id: caller.db_epoch_id,
      current_key_version: caller.current_key_version,
      min_write_key_version: caller.min_write_key_version,
      wrapped_user_key_b64u: wrappedUserKey,
      envelopes: envRes?.results || [],
    });
  }

  // 9. Admin Ed25519 Gate, Member Grant, 2-Phase Key Rotation & Signed Batch Ingest
  if (pathname.startsWith("/api/v1/admin/")) {
    const adminRl = tpV1CheckIpRateLimit(request, "v1_admin", 120, 60000);
    if (!adminRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: adminRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(adminRl.retryAfterSec) }
      );
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const contentLengthHeader = Number(request.headers.get("Content-Length") || 0);
    if (contentLengthHeader > TP_V1_ADMIN_BATCH_MAX_BYTES) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: TP_V1_ADMIN_BATCH_MAX_BYTES },
        413
      );
    }
    const rawBodyBuf =
      method === "GET" || method === "HEAD"
        ? new Uint8Array(0)
        : new Uint8Array(await request.arrayBuffer());
    if (rawBodyBuf.byteLength > TP_V1_ADMIN_BATCH_MAX_BYTES) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: TP_V1_ADMIN_BATCH_MAX_BYTES },
        413
      );
    }
    const gate = await tpV1VerifyAdminEd25519Gate(request, url, env, rawDb, rawBodyBuf);
    if (!gate.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: gate.error },
        gate.status
      );
    }

    let body = {};
    if (rawBodyBuf.byteLength > 0) {
      try {
        body = JSON.parse(new TextDecoder().decode(rawBodyBuf));
      } catch {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_JSON_BODY" },
          400
        );
      }
    }

    if (method === "POST" && pathname === "/api/v1/admin/batch") {
      // Legacy un-CAS'd /api/v1/admin/batch fallthrough is forbidden (CONTRACT.md §4.3):
      // All catalog/source/slab writes MUST pass through V1.4 atomic CAS with expected_catalog_revision_id,
      // 0x02-only GCM envelopes, and canonical media_id validation (no s_* writes).
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "LEGACY_ADMIN_BATCH_DISABLED",
          detail: "V1.4 atomic CAS (expected_catalog_revision_id + 0x02 envelopes) is mandatory.",
        },
        400
      );
    }

    if (method === "GET" && pathname === "/api/v1/admin/devices-directory") {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const meta = await rawDb
        .prepare("SELECT current_key_version, min_write_key_version, db_epoch_id FROM system_meta WHERE id = 1")
        .first();
      const currentKeyVer = Number(meta?.current_key_version || 1);

      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const rowsRes = await rawDb
        .prepare(
          "SELECT u.user_hash, u.role, u.status, d.device_id, d.platform, d.device_name, d.device_pubkey_b64u, d.enc_pub_key, d.enc_key_sig_b64u, d.last_seen_at, d.created_at, (SELECT COUNT(1) FROM key_envelopes k WHERE k.user_hash = u.user_hash AND (k.device_id = d.device_id OR k.device_id = '*') AND k.key_version = ?1 AND k.status = 'active') AS has_current_key FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.revoked_at IS NULL WHERE u.status = 'active' ORDER BY u.created_at ASC"
        )
        .bind(currentKeyVer)
        .all();

      const usersMap = new Map();
      const flatDevices = [];
      for (const r of rowsRes?.results || []) {
        if (!usersMap.has(r.user_hash)) {
          usersMap.set(r.user_hash, {
            user_hash: r.user_hash,
            role: r.role,
            status: r.status,
            devices: [],
          });
        }
        if (r.device_id) {
          const missingCurrentKey = Number(r.has_current_key || 0) === 0;
          const devObj = {
            device_id: r.device_id,
            platform: r.platform,
            device_name: r.device_name || "",
            device_pubkey_b64u: r.device_pubkey_b64u,
            enc_pub_key: r.enc_pub_key || "",
            enc_key_sig_b64u: r.enc_key_sig_b64u || "",
            last_seen_at: Number(r.last_seen_at || 0),
            created_at: Number(r.created_at || r.last_seen_at || 0),
            missing_current_key: missingCurrentKey,
            has_current_key_envelope: !missingCurrentKey,
          };
          usersMap.get(r.user_hash).devices.push(devObj);
          flatDevices.push({
            user_hash: r.user_hash,
            role: r.role,
            status: r.status,
            ...devObj,
          });
        }
      }

      return tpV1JsonResponse(request, url, env, {
        ok: true,
        current_key_version: currentKeyVer,
        min_write_key_version: Number(meta?.min_write_key_version || 1),
        db_epoch_id: meta?.db_epoch_id || "",
        users: Array.from(usersMap.values()),
        devices: flatDevices,
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/users") {
      let userHash = String(body?.user_hash || "").trim();
      const rawTgUserId = String(body?.tg_user_id ?? body?.telegram_id ?? "").trim();
      if (!userHash && rawTgUserId) {
        userHash = await tpV1ComputeUserHash(env, rawTgUserId);
      }
      const roleRaw = String(body?.role || "member").trim();
      const role = ["admin", "trusted", "member"].includes(roleRaw) ? roleRaw : "member";
      const statusRaw = String(body?.status || "active").trim();
      const status = ["active", "revoked", "shadow_quarantine"].includes(statusRaw)
        ? statusRaw
        : "active";

      if (!userHash) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "USER_HASH_OR_TELEGRAM_ID_REQUIRED" },
          400
        );
      }

      const now = Date.now();
      const stmts = [
        rawDb
          .prepare(
            "INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(user_hash) DO UPDATE SET role = excluded.role, status = excluded.status, updated_at = excluded.updated_at"
          )
          .bind(userHash, role, status, now, now),
      ];
      if (status === "revoked") {
        stmts.push(
          rawDb
            .prepare(
              "UPDATE user_devices SET revoked_at = ?1 WHERE user_hash = ?2 AND revoked_at IS NULL"
            )
            .bind(now, userHash),
          rawDb.prepare("DELETE FROM key_envelopes WHERE user_hash = ?1").bind(userHash),
          rawDb
            .prepare(
              "UPDATE pairing_sessions SET status = 'expired', wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '' WHERE user_hash = ?1 AND status != 'expired'"
            )
            .bind(userHash)
        );
      }
      await d1BatchChunked(rawDb, stmts);
      if (status === "revoked" && typeof tpV14RecordUserRevocations === "function") {
        await tpV14RecordUserRevocations(rawDb, userHash, now);
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        user_hash: userHash,
        role,
        status,
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/envelopes/grant") {
      const envelopes = Array.isArray(body?.envelopes)
        ? body.envelopes
        : body?.user_hash && body?.wrapped_app_key_b64u
          ? [body]
          : [];
      if (envelopes.length === 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "ENVELOPES_ARRAY_REQUIRED" },
          400
        );
      }
      const now = Date.now();
      const stmts = [];
      for (const item of envelopes) {
        const uh = String(item?.user_hash || "").trim();
        const did = String(item?.device_id || "").trim();
        const kv = Number(item?.key_version || 1);
        const wrapped = String(item?.wrapped_app_key_b64u || "").trim();
        const st = item?.status === "staged" ? "staged" : "active";
        if (did === "*") {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "WILDCARD_DEVICE_ID_FORBIDDEN" },
            400
          );
        }
        if (!uh || !did || !tpV1IsValidSafeId(did) || !wrapped || !Number.isInteger(kv) || kv <= 0) {
          continue;
        }
        if (
          typeof tpV14IsValidWrapEnvelope02B64u !== "function" ||
          !tpV14IsValidWrapEnvelope02B64u(wrapped, [32])
        ) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            {
              ok: false,
              error: "INVALID_WRAPPED_APP_KEY_ENVELOPE",
              device_id: did,
              key_version: kv,
            },
            400
          );
        }
        stmts.push(
          rawDb
            .prepare(
              "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = excluded.status, wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
            )
            .bind(uh, did, kv, st, wrapped, now, now)
        );
      }
      if (stmts.length === 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "NO_VALID_ENVELOPES" },
          400
        );
      }
      await d1BatchChunked(rawDb, stmts);
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        granted_count: stmts.length,
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/key-rotation") {
      const phase = String(body?.phase || "stage").trim().toLowerCase();
      const targetKeyVersion = Number(body?.key_version || body?.target_key_version || 0);
      if (!Number.isInteger(targetKeyVersion) || targetKeyVersion <= 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_TARGET_KEY_VERSION" },
          400
        );
      }
      const now = Date.now();

      if (phase === "stage" || phase === "staged") {
        const envelopes = Array.isArray(body?.envelopes) ? body.envelopes : [];
        if (envelopes.length === 0) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "STAGED_ENVELOPES_REQUIRED" },
            400
          );
        }
        const stmts = [];
        for (const item of envelopes) {
          const uh = String(item?.user_hash || "").trim();
          const did = String(item?.device_id || "").trim();
          const wrapped = String(item?.wrapped_app_key_b64u || "").trim();
          if (did === "*") {
            return tpV1JsonResponse(
              request,
              url,
              env,
              { ok: false, error: "WILDCARD_DEVICE_ID_FORBIDDEN" },
              400
            );
          }
          if (!uh || !did || !tpV1IsValidSafeId(did) || !wrapped) continue;
          if (
            typeof tpV14IsValidWrapEnvelope02B64u !== "function" ||
            !tpV14IsValidWrapEnvelope02B64u(wrapped, [32])
          ) {
            return tpV1JsonResponse(
              request,
              url,
              env,
              {
                ok: false,
                error: "INVALID_WRAPPED_APP_KEY_ENVELOPE",
                device_id: did,
                key_version: targetKeyVersion,
              },
              400
            );
          }
          stmts.push(
            rawDb
              .prepare(
                "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) VALUES (?1, ?2, ?3, 'staged', ?4, ?5, ?6) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = 'staged', wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
              )
              .bind(uh, did, targetKeyVersion, wrapped, now, now)
          );
        }
        if (stmts.length === 0) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "NO_VALID_ENVELOPES" },
            400
          );
        }
        await d1BatchChunked(rawDb, stmts);
        return tpV1JsonResponse(request, url, env, {
          ok: true,
          phase: "staged",
          key_version: targetKeyVersion,
          staged_count: stmts.length,
        });
      }

      if (phase === "commit") {
        const forceCommit = body?.force === true ? 1 : 0;
        const minWriteVersion = Number(
          body?.min_write_key_version ?? targetKeyVersion
        );
        if (
          !Number.isInteger(minWriteVersion) ||
          minWriteVersion < 1 ||
          minWriteVersion > targetKeyVersion
        ) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "INVALID_MIN_WRITE_KEY_VERSION" },
            400
          );
        }
        // Atomarer 2-Phase-Commit: Vollständigkeitsprüfung + monotoner system_meta-Switch + Envelope-Aktivierung in EINER D1-Transaktion
        const rotTx = await tpV1RunD1BatchWithRetry(rawDb, [
          rawDb
            .prepare(
              "UPDATE system_meta SET current_key_version = ?1, min_write_key_version = MAX(min_write_key_version, ?2), updated_at = ?3 WHERE id = 1 AND current_key_version <= ?1 AND (?4 = 1 OR NOT EXISTS (SELECT 1 FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash WHERE u.status = 'active' AND d.revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM key_envelopes k WHERE k.user_hash = d.user_hash AND (k.device_id = d.device_id OR k.device_id = '*') AND k.key_version = ?1)))"
            )
            .bind(targetKeyVersion, minWriteVersion, now, forceCommit),
          rawDb
            .prepare(
              "UPDATE key_envelopes SET status = 'active', updated_at = ?1 WHERE key_version = ?2 AND EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND current_key_version >= ?2)"
            )
            .bind(now, targetKeyVersion),
        ]);

        if (Number(rotTx?.[0]?.meta?.changes ?? 0) !== 1) {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          const diagRow = await rawDb
            .prepare(
              "SELECT (SELECT current_key_version FROM system_meta WHERE id = 1) AS cur_kv, (SELECT COUNT(1) FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash WHERE u.status = 'active' AND d.revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM key_envelopes k WHERE k.user_hash = d.user_hash AND (k.device_id = d.device_id OR k.device_id = '*') AND k.key_version = ?1)) AS missing_cnt"
            )
            .bind(targetKeyVersion)
            .first();
          const curKv = Number(diagRow?.cur_kv || 1);
          if (curKv > targetKeyVersion) {
            return tpV1JsonResponse(
              request,
              url,
              env,
              {
                ok: false,
                error: "KEY_VERSION_REGRESSION",
                current_key_version: curKv,
              },
              409
            );
          }
          return tpV1JsonResponse(
            request,
            url,
            env,
            {
              ok: false,
              error: "INCOMPLETE_STAGED_ENVELOPES",
              missing_device_envelopes: Number(diagRow?.missing_cnt || 0),
            },
            409
          );
        }

        tpV1InvalidateCatalogHeadCache();

        return tpV1JsonResponse(request, url, env, {
          ok: true,
          phase: "committed",
          current_key_version: targetKeyVersion,
          min_write_key_version: minWriteVersion,
        });
      }

      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "UNKNOWN_ROTATION_PHASE" },
        400
      );
    }

    // V1.5: Paced Airlock & Self-Heal Replication Step (POST /api/v1/admin/replication/step)
    if (method === "POST" && pathname === "/api/v1/admin/replication/step") {
      const bypassPacing = Boolean(body?.force);
      const stepRes = await tpV15RunAirlockReplicationStep(rawDb, env, { bypassPacing });
      if (!stepRes.processed && stepRes.reason === "QUEUE_EMPTY") {
        const healRes = await tpV15RunSelfHealReplicationStep(rawDb, env, { bypassPacing });
        return tpV1JsonResponse(request, url, env, { ok: true, phase: "self_heal", ...healRes }, 200);
      }
      return tpV1JsonResponse(request, url, env, { ok: true, phase: "airlock", ...stepRes }, 200);
    }

    // V1.5 (4.5): Self-Heal Replication Jobs Queue (GET /api/v1/admin/replication/jobs & POST /api/v1/admin/replication/heal)
    if (method === "GET" && pathname === "/api/v1/admin/replication/jobs") {
      const stFilter = String(url.searchParams.get("status") || "all").trim();
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const jRes =
        stFilter === "all"
          ? await rawDb
              .prepare(
                "SELECT job_id, source_channel_id, source_msg_id, target_channel_id, media_id, status, fail_count, last_error, created_at, updated_at FROM replication_jobs ORDER BY created_at DESC LIMIT 100"
              )
              .all()
          : await rawDb
              .prepare(
                "SELECT job_id, source_channel_id, source_msg_id, target_channel_id, media_id, status, fail_count, last_error, created_at, updated_at FROM replication_jobs WHERE status = ?1 ORDER BY created_at ASC LIMIT 100"
              )
              .bind(stFilter)
              .all();
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        jobs: jRes?.results || [],
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/replication/heal") {
      const srcCh = tpV1NormalizeStorageChannelId(body?.source_channel_id || "");
      const dstCh = tpV1NormalizeStorageChannelId(body?.target_channel_id || "");
      const srcMsgId = Math.floor(Number(body?.source_msg_id || 0) || 0);
      const mediaId = String(body?.media_id || "").trim();
      if (!/^-100\d+$/.test(srcCh) || !/^-100\d+$/.test(dstCh) || srcCh === dstCh || srcMsgId <= 0) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_REPLICATION_CHANNELS_OR_MSG" }, 400);
      }
      if (mediaId && !tpV1IsValidSafeId(mediaId)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_MEDIA_ID" }, 400);
      }
      const jobId = `heal_${tpV1BytesToHex(crypto.getRandomValues(new Uint8Array(10)))}`;
      const now = Date.now();
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare(
            "INSERT INTO replication_jobs (job_id, source_channel_id, source_msg_id, target_channel_id, media_id, status, fail_count, last_error, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', 0, '', ?6, ?7)"
          )
          .bind(jobId, srcCh, srcMsgId, dstCh, mediaId, now, now),
      ]);
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        job_id: jobId,
        status: "pending",
      });
    }

    // V1.5 (4.5): Federated TPMESH1. Broadcast (1:1 sendDocument >= 3 KB / sendMessage + Bot-to-Bot Hint)
    if (method === "POST" && pathname === "/api/v1/admin/mesh/broadcast") {
      const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
      if (!botToken) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "BOT_TOKEN_MISSING" }, 503);
      }
      const seq = Number(body?.seq || 0);
      const tsSec = Number(body?.ts_sec || 0);
      const nonce = String(body?.nonce || "").trim();
      const shaHex = String(body?.sha256_hex || "").trim().toLowerCase();
      const sigB64u = String(body?.ed25519_sig_b64u || "").trim();
      const deltaB64u = String(body?.delta_b64u || "").trim();
      if (
        !Number.isInteger(seq) ||
        seq <= 0 ||
        !Number.isInteger(tsSec) ||
        !/^[A-Za-z0-9_-]{8,64}$/.test(nonce) ||
        !/^[0-9a-f]{64}$/.test(shaHex) ||
        !/^[A-Za-z0-9_-]{86}$/.test(sigB64u)
      ) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_TPMESH_PAYLOAD" }, 400);
      }
      const deltaBytes = deltaB64u ? tpV1B64uToBytes(deltaB64u) : new Uint8Array(0);
      if (deltaBytes.byteLength > 131072) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "TPMESH_DELTA_TOO_LARGE", max_bytes: 131072 }, 413);
      }
      if (deltaBytes.byteLength > 0) {
        const computedHex = tpV1BytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", deltaBytes)));
        if (!tpV1TimingSafeEqualStr(computedHex, shaHex)) {
          return tpV1JsonResponse(request, url, env, { ok: false, error: "TPMESH_SHA256_MISMATCH" }, 400);
        }
      }
      const envelopeHeader = `TPMESH1.${seq}.${tsSec}.${nonce}.${shaHex}.${sigB64u}`;
      const requestedPeers = Array.isArray(body?.peer_bot_usernames)
        ? body.peer_bot_usernames.map((u) => tpV1NormalizeBotUsername(u)).filter(Boolean).slice(0, 10)
        : [];
      const requestedChannels = Array.isArray(body?.mesh_channel_ids)
        ? body.mesh_channel_ids.map((c) => tpV1NormalizeStorageChannelId(c)).filter((c) => /^-100\d+$/.test(c)).slice(0, 15)
        : [];

      const targets = [];
      for (const u of requestedPeers) {
        targets.push({ type: "bot", chat_id: `@${u}` });
      }
      if (requestedPeers.length === 0 && requestedChannels.length === 0) {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const peerRes = await rawDb
          .prepare("SELECT bot_username FROM delivery_bots WHERE mode = 'federated_peer' AND is_active = 1 LIMIT 10")
          .all()
          .catch(() => ({ results: [] }));
        for (const r of peerRes?.results || []) {
          const u = tpV1NormalizeBotUsername(r.bot_username || "");
          if (u) targets.push({ type: "bot", chat_id: `@${u}` });
        }
      }
      for (const ch of requestedChannels) {
        targets.push({ type: "mesh_channel", chat_id: ch });
      }
      const cappedTargets = targets.slice(0, 15);
      const useDocument = deltaBytes.byteLength >= 3000;
      const results = [];
      const hints = [];
      let floodWaitTriggered = false;
      let floodRetryAfterMs = 0;

      for (const tgt of cappedTargets) {
        if (Date.now() < tpV15ReplicationFloodUntilMs) {
          floodWaitTriggered = true;
          floodRetryAfterMs = Math.max(floodRetryAfterMs, tpV15ReplicationFloodUntilMs - Date.now());
          break;
        }
        try {
          let resp;
          if (useDocument) {
            const fd = new FormData();
            fd.append("chat_id", tgt.chat_id);
            fd.append("caption", envelopeHeader);
            fd.append("document", new Blob([deltaBytes], { type: "application/octet-stream" }), `tpmesh_${seq}.bin`);
            resp = await fetch(`https://api.telegram.org/bot${botToken}/sendDocument`, {
              method: "POST",
              body: fd,
            });
          } else {
            resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chat_id: tgt.chat_id,
                text: envelopeHeader,
                disable_notification: true,
              }),
            });
          }
          const data = await resp.json().catch(() => null);
          const floodRes = await tpV15HandleTelegramFloodWait(resp, data, rawDb, tgt.chat_id);
          if (floodRes.isFlood) {
            floodWaitTriggered = true;
            floodRetryAfterMs = floodRes.retryAfterMs;
            results.push({ target: tgt.chat_id, ok: false, error: "FLOOD_WAIT", retry_after_ms: floodRes.retryAfterMs });
            break;
          }
          const desc = String(data?.description || "");
          if (resp.ok && data?.ok) {
            results.push({ target: tgt.chat_id, ok: true, method: useDocument ? "sendDocument" : "sendMessage", message_id: data?.result?.message_id || null });
          } else {
            let hint = "";
            if (desc.includes("USER_BOT_TO_BOT_DISABLED")) {
              hint = "Bitte in @BotFather 'Bot-to-Bot Communication' für beide Bots aktivieren";
              if (!hints.includes(hint)) hints.push(hint);
            }
            results.push({ target: tgt.chat_id, ok: false, method: useDocument ? "sendDocument" : "sendMessage", error: desc || `HTTP_${resp.status}`, ...(hint ? { hint } : {}) });
          }
        } catch (e) {
          results.push({ target: tgt.chat_id, ok: false, error: String(e?.message || "SEND_FAILED").slice(0, 120) });
        }
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        transport: useDocument ? "sendDocument" : "sendMessage",
        sent_count: results.filter((r) => r.ok).length,
        total_targets: cappedTargets.length,
        flood_wait_triggered: floodWaitTriggered,
        ...(floodWaitTriggered ? { retry_after_ms: floodRetryAfterMs } : {}),
        hints,
        results,
      });
    }

    // V1.5: Read Sealed Airlock Queue for Local Admin Decryption (GET /api/v1/admin/airlock/queue)
    if (method === "GET" && pathname === "/api/v1/admin/airlock/queue") {
      const stFilter = String(url.searchParams.get("status") || "ready_for_match").trim();
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 50) || 50));
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const qRes =
        stFilter === "all"
          ? await rawDb
              .prepare(
                "SELECT id, airlock_chat_id, airlock_msg_id, msg_kind, sealed_meta_b64u, status, target_replicas, replicated_refs_json, fail_count, last_error, created_at, updated_at FROM community_ingest_queue ORDER BY airlock_msg_id ASC LIMIT ?1"
              )
              .bind(limit)
              .all()
          : await rawDb
              .prepare(
                "SELECT id, airlock_chat_id, airlock_msg_id, msg_kind, sealed_meta_b64u, status, target_replicas, replicated_refs_json, fail_count, last_error, created_at, updated_at FROM community_ingest_queue WHERE status = ?1 ORDER BY airlock_msg_id ASC LIMIT ?2"
              )
              .bind(stFilter, limit)
              .all();
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        items: qRes?.results || [],
      });
    }

    // V1.5: Acknowledge Matched Airlock Queue Items (POST /api/v1/admin/airlock/ack)
    if (method === "POST" && pathname === "/api/v1/admin/airlock/ack") {
      const ids = Array.isArray(body?.ids)
        ? body.ids.map((x) => String(x || "").trim()).filter((x) => tpV1IsValidSafeId(x))
        : [];
      if (ids.length === 0) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "IDS_REQUIRED" }, 400);
      }
      const now = Date.now();
      const stmts = ids.slice(0, 50).map((id) =>
        rawDb
          .prepare("UPDATE community_ingest_queue SET status = 'matched', updated_at = ?1 WHERE id = ?2")
          .bind(now, id)
      );
      await d1BatchChunked(rawDb, stmts);
      return tpV1JsonResponse(request, url, env, { ok: true, acked_count: stmts.length });
    }

    // V1.5: Delivery-Bot Pool Management with Hard 5-Bot-Per-Channel Cap & Smart Round-Robin (CONTRACT §7.3)
    if (method === "GET" && pathname === "/api/v1/admin/delivery-bots") {
      const pickChannel = tpV1NormalizeStorageChannelId(url.searchParams.get("pick_channel") || "");
      const excludeBot = tpV1NormalizeBotUsername(url.searchParams.get("exclude_bot") || "");
      if (pickChannel) {
        const selectedBot = await tpV15SelectHealthyDeliveryBot(rawDb, pickChannel, excludeBot);
        return tpV1JsonResponse(request, url, env, {
          ok: true,
          pick_channel: pickChannel,
          selected_bot: selectedBot,
        });
      }
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const rows = await rawDb
        .prepare(
          "SELECT bot_id, bot_username, zone, mode, peer_origin, accessible_channels_json, is_active, health_status, flood_until, fail_count, last_used_at, created_at, updated_at FROM delivery_bots ORDER BY zone ASC, bot_id ASC"
        )
        .all();
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        max_bots_per_storage_channel: TP_V15_MAX_BOTS_PER_STORAGE_CHANNEL,
        bots: rows?.results || [],
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/delivery-bots") {
      const botId = String(body?.bot_id || "").trim();
      const botUsername = tpV1NormalizeBotUsername(body?.bot_username || "");
      const zone = String(body?.zone || "eu-central").trim() || "eu-central";
      const mode = ["delivery", "transfer", "federated_peer"].includes(String(body?.mode || "delivery"))
        ? String(body?.mode || "delivery")
        : "delivery";
      const peerOrigin = String(body?.peer_origin || "").trim().slice(0, 256);
      const floodUntil = Math.max(0, Math.floor(Number(body?.flood_until || 0) || 0));
      const rawToken = String(body?.raw_token || "").trim();
      const isActive = body?.is_active === false || body?.is_active === 0 ? 0 : 1;
      const rawChs = Array.isArray(body?.accessible_channels) ? body.accessible_channels : [];
      const channels = Array.from(
        new Set(rawChs.map((c) => tpV1NormalizeStorageChannelId(c)).filter(Boolean))
      );
      if (!botId || !tpV1IsValidSafeId(botId)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_BOT_ID" }, 400);
      }
      let encryptedTokenB64u = "";
      if (rawToken) {
        encryptedTokenB64u = await tpV15EncryptBotTokenAtRest(env, botId, rawToken);
      }
      // Enforce MAX_BOTS_PER_STORAGE_CHANNEL = 5 to prevent Telegram BOTS_TOO_MUCH (20-bot group cap)
      if (isActive === 1 && channels.length > 0) {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const existingBots = await rawDb
          .prepare("SELECT bot_id, accessible_channels_json FROM delivery_bots WHERE is_active = 1 AND bot_id != ?1")
          .bind(botId)
          .all();
        const chCount = new Map();
        for (const row of existingBots?.results || []) {
          try {
            const arr = JSON.parse(String(row.accessible_channels_json || "[]"));
            if (Array.isArray(arr)) {
              for (const c of arr) {
                const nc = tpV1NormalizeStorageChannelId(c);
                if (nc) chCount.set(nc, (chCount.get(nc) || 0) + 1);
              }
            }
          } catch {}
        }
        for (const ch of channels) {
          if ((chCount.get(ch) || 0) >= TP_V15_MAX_BOTS_PER_STORAGE_CHANNEL) {
            return tpV1JsonResponse(
              request,
              url,
              env,
              {
                ok: false,
                error: "MAX_BOTS_PER_STORAGE_CHANNEL_EXCEEDED",
                channel_id: ch,
                limit: TP_V15_MAX_BOTS_PER_STORAGE_CHANNEL,
              },
              409
            );
          }
        }
      }
      const now = Date.now();
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare(
            "INSERT INTO delivery_bots (bot_id, bot_username, zone, mode, encrypted_token_b64u, peer_origin, accessible_channels_json, is_active, health_status, flood_until, fail_count, last_used_at, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'healthy', ?9, 0, 0, ?10, ?11) ON CONFLICT(bot_id) DO UPDATE SET bot_username = excluded.bot_username, zone = excluded.zone, mode = excluded.mode, encrypted_token_b64u = CASE WHEN excluded.encrypted_token_b64u != '' THEN excluded.encrypted_token_b64u ELSE delivery_bots.encrypted_token_b64u END, peer_origin = excluded.peer_origin, accessible_channels_json = excluded.accessible_channels_json, is_active = excluded.is_active, flood_until = excluded.flood_until, updated_at = excluded.updated_at"
          )
          .bind(botId, botUsername, zone, mode, encryptedTokenB64u, peerOrigin, JSON.stringify(channels), isActive, floodUntil, now, now),
      ]);
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        bot_id: botId,
        zone,
        mode,
        accessible_channels: channels,
        is_active: isActive === 1,
        flood_until: floodUntil,
      });
    }

    // V1.5 (4.4): Curator Key Envelopes (Admin grant to admin/trusted devices)
    if (method === "POST" && pathname === "/api/v1/admin/curators/grant") {
      const targetUserHash = String(body?.user_hash || "").trim();
      const targetDeviceId = String(body?.device_id || "").trim();
      const wrappedPriv = String(body?.wrapped_ingest_priv_b64u || "").trim();
      if (!targetUserHash || !tpV1IsValidSafeId(targetDeviceId)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CURATOR_TARGET" }, 400);
      }
      if (
        typeof tpV14IsValidWrapEnvelope02B64u !== "function" ||
        !tpV14IsValidWrapEnvelope02B64u(wrappedPriv, [32])
      ) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CURATOR_WRAP_ENVELOPE" }, 400);
      }
      const now = Date.now();
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare(
            "INSERT INTO curator_key_envelopes (user_hash, device_id, wrapped_ingest_priv_b64u, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(user_hash, device_id) DO UPDATE SET wrapped_ingest_priv_b64u = excluded.wrapped_ingest_priv_b64u, updated_at = excluded.updated_at"
          )
          .bind(targetUserHash, targetDeviceId, wrappedPriv, now, now),
      ]);
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        user_hash: targetUserHash,
        device_id: targetDeviceId,
      });
    }

    // V1.5 (4.4): Mirror Proposals Review Queue
    if (method === "GET" && pathname === "/api/v1/admin/proposals") {
      const st = String(url.searchParams.get("status") || "pending").trim();
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const qRes =
        st === "all"
          ? await rawDb
              .prepare(
                "SELECT proposal_id, submitter_user_hash, submitter_device_id, submitter_role, kind, media_id, season, episode, encrypted_proposal_b64u, device_sig_b64u, status, created_at, updated_at FROM mirror_proposals ORDER BY created_at DESC LIMIT 100"
              )
              .all()
          : await rawDb
              .prepare(
                "SELECT proposal_id, submitter_user_hash, submitter_device_id, submitter_role, kind, media_id, season, episode, encrypted_proposal_b64u, device_sig_b64u, status, created_at, updated_at FROM mirror_proposals WHERE status = ?1 ORDER BY created_at ASC LIMIT 100"
              )
              .bind(st)
              .all();
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        proposals: qRes?.results || [],
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/proposals/review") {
      const proposalId = String(body?.proposal_id || "").trim();
      const decision = String(body?.status || body?.decision || "").trim().toLowerCase();
      if (!proposalId || !tpV1IsValidSafeId(proposalId)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PROPOSAL_ID" }, 400);
      }
      if (decision !== "approved" && decision !== "rejected") {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PROPOSAL_DECISION" }, 400);
      }
      const now = Date.now();
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare("UPDATE mirror_proposals SET status = ?1, updated_at = ?2 WHERE proposal_id = ?3")
          .bind(decision, now, proposalId),
      ]);
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        proposal_id: proposalId,
        status: decision,
      });
    }

    // V1.5 (4.2): Bot API 10.5 Full Lockdown + Mini-App Origin Sync + TP1. Hydra Description (POST /api/v1/admin/bot/auto-setup)
    if (method === "POST" && pathname === "/api/v1/admin/bot/auto-setup") {
      const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
      if (!botToken) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "BOT_TOKEN_MISSING" }, 503);
      }
      const description = String(body?.description || "").trim();
      const rawOrigin = String(body?.primary_origin || (Array.isArray(body?.origins) ? body.origins[0] : "") || "").trim().replace(/\/+$/, "");
      if (description && description.length > 500) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "DESCRIPTION_TOO_LONG", max_chars: 500, length: description.length },
          400
        );
      }
      if (description && !/TP1\.\d+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}/.test(description)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_TP1_DESCRIPTION_FORMAT" },
          400
        );
      }
      let safePrimaryOrigin = "";
      if (rawOrigin) {
        try {
          const parsedO = new URL(rawOrigin);
          const h = parsedO.hostname.toLowerCase();
          if (
            parsedO.protocol !== "https:" ||
            parsedO.username ||
            parsedO.password ||
            !h ||
            h === "localhost" ||
            h.endsWith(".local") ||
            h.endsWith(".localhost") ||
            /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)
          ) {
            return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PRIMARY_ORIGIN" }, 400);
          }
          safePrimaryOrigin = parsedO.origin;
        } catch {
          return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PRIMARY_ORIGIN" }, 400);
        }
      }

      const callTgBot = async (tgMethod, payload) => {
        const res = await fetch(`https://api.telegram.org/bot${botToken}/${tgMethod}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload || {}),
        });
        const json = await res.json().catch(() => null);
        return { ok: Boolean(res.ok && json?.ok), status: res.status, result: json?.result ?? null, description: json?.description ?? "" };
      };

      const meRes = await callTgBot("getMe", {});
      // Bot API 10.5 full lockdown against external misuse (CONTRACT §7.1 / 4.2)
      const settingsRes = await callTgBot("setMySettings", {
        can_join_groups: false,
        can_read_all_group_messages: false,
        supports_inline_queries: false,
        can_connect_to_business: false,
        can_manage_bots: false,
        supports_guest_queries: false,
        supports_join_request_queries: false,
        has_topics_enabled: false,
      });

      const menuRes = safePrimaryOrigin
        ? await callTgBot("setChatMenuButton", {
            menu_button: {
              type: "web_app",
              text: "TelePort",
              web_app: { url: `${safePrimaryOrigin}/app` },
            },
          })
        : { ok: true, skipped: true };

      const descRes = description
        ? await callTgBot("setMyDescription", {
            description,
            language_code: "",
          })
        : { ok: true, skipped: true };

      return tpV1JsonResponse(request, url, env, {
        ok: Boolean(meRes.ok && (!description || descRes.ok) && (!safePrimaryOrigin || menuRes.ok)),
        bot_username: String(meRes.result?.username || ""),
        active_usernames: Array.isArray(meRes.result?.active_usernames) ? meRes.result.active_usernames : [],
        set_my_settings: settingsRes,
        set_chat_menu_button: menuRes,
        set_my_description: descRes,
      });
    }

    // V1.5 (4.3): Cursor-Paginated D1 Backup Vault & 1-Click Standby Restore
    const TP_V15_VAULT_EXPORT_TABLES = {
      system_meta: ["id", "schema_version", "db_epoch_id", "current_key_version", "min_write_key_version", "catalog_revision_id", "min_supported_app_version", "client_api_version", "ingest_pub_key", "beacon_chat_id", "last_cleanup_at", "updated_at"],
      allowed_users: ["user_hash", "role", "status", "created_at", "updated_at"],
      user_devices: ["user_hash", "device_id", "platform", "device_name", "device_pubkey_b64u", "enc_pub_key", "enc_key_sig_b64u", "wrapped_user_key_b64u", "delivery_tg_hash", "revoked_at", "last_seen_at", "created_at"],
      key_envelopes: ["user_hash", "device_id", "key_version", "status", "wrapped_app_key_b64u", "updated_at", "created_at"],
      storage_channels: ["channel_id", "role", "zone", "account_slot", "dc_id", "is_active", "health_status", "fail_count", "created_at"],
      media_catalog: ["media_id", "tmdb_id", "media_type", "revision_id", "key_version", "is_deleted", "deleted_at", "encrypted_meta_b64u", "updated_at"],
      media_sources: ["media_id", "tmdb_id", "season", "episode", "revision_id", "key_version", "is_deleted", "deleted_at", "encrypted_sources_b64u", "updated_at"],
      watch_progress: ["user_hash", "profile_id", "media_id", "season", "episode", "revision_id", "key_version", "encrypted_state_b64u", "updated_at"],
      watchlist: ["user_hash", "profile_id", "media_id", "revision_id", "key_version", "is_deleted", "encrypted_item_b64u", "updated_at"],
      user_profiles: ["user_hash", "profile_id", "key_version", "is_deleted", "encrypted_profile_b64u", "updated_at"],
      guest_passes: ["pass_id", "owner_user_hash", "token_hash", "device_id", "label", "wrapped_readonly_app_key_b64u", "is_revoked", "expires_at", "created_at"],
      media_wishes: ["wish_id", "user_hash", "key_version", "status", "encrypted_wish_b64u", "created_at", "updated_at"],
      user_state_revisions: ["user_hash", "profile_id", "head_revision_id", "updated_at"],
      active_stream_chunks: ["source_id", "chunk_index", "channel_id", "bot_api_message_id", "tdlib_message_id", "byte_offset", "byte_size", "sha256", "created_at"],
      community_ingest_queue: ["id", "airlock_chat_id", "airlock_msg_id", "msg_kind", "sealed_meta_b64u", "status", "target_replicas", "replicated_refs_json", "fail_count", "last_error", "created_at", "updated_at"],
      delivery_bots: ["bot_id", "bot_username", "zone", "mode", "encrypted_token_b64u", "peer_origin", "accessible_channels_json", "is_active", "health_status", "flood_until", "fail_count", "last_used_at", "created_at", "updated_at"],
      curator_key_envelopes: ["user_hash", "device_id", "wrapped_ingest_priv_b64u", "created_at", "updated_at"],
      mirror_proposals: ["proposal_id", "submitter_user_hash", "submitter_device_id", "submitter_role", "kind", "media_id", "season", "episode", "encrypted_proposal_b64u", "device_sig_b64u", "status", "created_at", "updated_at"],
      replication_jobs: ["job_id", "source_channel_id", "source_msg_id", "target_channel_id", "media_id", "status", "fail_count", "last_error", "created_at", "updated_at"],
      invite_tokens: ["token_hash", "label", "max_uses", "used_count", "is_revoked", "expires_at", "created_at"],
    };

    // V2 (5.1): Hardened 1-Click Invite Links (inv_<32> = 36 chars, SHA-256 only in D1)
    if (method === "GET" && pathname === "/api/v1/admin/invites") {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const invRes = await rawDb
        .prepare(
          "SELECT token_hash, label, max_uses, used_count, is_revoked, expires_at, created_at FROM invite_tokens ORDER BY created_at DESC LIMIT 100"
        )
        .all();
      return tpV1JsonResponse(request, url, env, { ok: true, invites: invRes?.results || [] });
    }

    if (method === "POST" && pathname === "/api/v1/admin/invites/create") {
      const label = String(body?.label || "").trim().slice(0, 80);
      const maxUses = Math.max(1, Math.min(10, Math.floor(Number(body?.max_uses || 1) || 1)));
      const expiresHours = Math.max(1, Math.min(720, Math.floor(Number(body?.expires_in_hours || 72) || 72)));
      const botUser = tpV1NormalizeBotUsername(
        body?.bot_username || env?.BOT_USERNAME || env?.TELEGRAM_BOT_USERNAME || ""
      );
      const rawRand = crypto.getRandomValues(new Uint8Array(24));
      const tokenSuffix = tpV1BytesToB64u(rawRand);
      const token = `inv_${tokenSuffix}`;
      const tokenHash = await tpV1Sha256Hex(token);
      const now = Date.now();
      const expiresAt = now + expiresHours * 3600 * 1000;
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare(
            "INSERT INTO invite_tokens (token_hash, label, max_uses, used_count, is_revoked, expires_at, created_at) VALUES (?1, ?2, ?3, 0, 0, ?4, ?5)"
          )
          .bind(tokenHash, label, maxUses, expiresAt, now),
      ]);
      const miniAppLink = botUser ? `https://t.me/${botUser}?startapp=${token}` : "";
      const botChatLink = botUser ? `https://t.me/${botUser}?start=${token}` : "";
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        token,
        token_hash: tokenHash,
        label,
        max_uses: maxUses,
        expires_at: expiresAt,
        mini_app_link: miniAppLink,
        bot_chat_link: botChatLink,
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/invites/revoke") {
      const tokenHash = String(body?.token_hash || "").trim().toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(tokenHash)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_TOKEN_HASH" }, 400);
      }
      await d1BatchChunked(rawDb, [
        rawDb.prepare("UPDATE invite_tokens SET is_revoked = 1 WHERE token_hash = ?1").bind(tokenHash),
      ]);
      return tpV1JsonResponse(request, url, env, { ok: true, token_hash: tokenHash, is_revoked: 1 });
    }

    if (method === "POST" && pathname === "/api/v1/admin/wishes/status") {
      const wishId = String(body?.wish_id || "").trim();
      const status = String(body?.status || "").trim();
      if (!tpV1IsValidSafeId(wishId) || (status !== "open" && status !== "fulfilled" && status !== "dismissed")) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_WISH_STATUS" }, 400);
      }
      const updRes = await d1BatchChunked(rawDb, [
        rawDb
          .prepare("UPDATE media_wishes SET status = ?1, updated_at = ?2 WHERE wish_id = ?3")
          .bind(status, Date.now(), wishId),
      ]);
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        wish_id: wishId,
        status,
        updated: Number(updRes?.[0]?.meta?.changes ?? 0) > 0,
      });
    }

    if (method === "GET" && pathname === "/api/v1/admin/vault/export-page") {
      const table = String(url.searchParams.get("table") || "").trim();
      const allowedCols = Object.prototype.hasOwnProperty.call(TP_V15_VAULT_EXPORT_TABLES, table)
        ? TP_V15_VAULT_EXPORT_TABLES[table]
        : null;
      if (!allowedCols) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_VAULT_TABLE" }, 400);
      }
      const cursor = Math.max(0, Math.floor(Number(url.searchParams.get("cursor") || 0) || 0));
      const limit = Math.max(1, Math.min(400, Math.floor(Number(url.searchParams.get("limit") || 400) || 400)));
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const qRes = await rawDb
        .prepare(`SELECT rowid AS _rowid, ${allowedCols.join(", ")} FROM ${table} WHERE rowid > ?1 ORDER BY rowid ASC LIMIT ?2`)
        .bind(cursor, limit)
        .all();
      const rows = Array.isArray(qRes?.results) ? qRes.results : [];
      const nextCursor = rows.length > 0 ? Number(rows[rows.length - 1]._rowid || cursor) : cursor;
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        table,
        rows,
        next_cursor: nextCursor,
        has_more: rows.length === limit,
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/vault/restore-batch") {
      if (rawBodyBuf.byteLength > 131072) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "VAULT_RESTORE_BATCH_TOO_LARGE", max_bytes: 131072 },
          413
        );
      }
      const table = String(body?.table || "").trim();
      const allowedCols = Object.prototype.hasOwnProperty.call(TP_V15_VAULT_EXPORT_TABLES, table)
        ? TP_V15_VAULT_EXPORT_TABLES[table]
        : null;
      if (!allowedCols) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_VAULT_TABLE" }, 400);
      }
      const rows = Array.isArray(body?.rows) ? body.rows : null;
      if (!rows || rows.length === 0 || rows.length > 400) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_VAULT_RESTORE_ROWS" }, 400);
      }
      const allowedSet = new Set(allowedCols);
      const isUserStateProtected = table === "watch_progress" || table === "watchlist";
      const stmts = [];
      for (const rawRow of rows) {
        if (!rawRow || typeof rawRow !== "object") continue;
        const rowObj = { ...rawRow };
        if (table === "system_meta" && body?.rotate_epoch === true) {
          rowObj.db_epoch_id = `ep_${new Date().toISOString().slice(0, 10).replace(/-/g, "_")}_${tpV1BytesToHex(crypto.getRandomValues(new Uint8Array(4)))}`;
        }
        const cols = Object.keys(rowObj).filter((k) => k !== "_rowid" && allowedSet.has(k) && rowObj[k] !== undefined);
        if (cols.length === 0) continue;
        const placeholders = cols.map((_, idx) => `?${idx + 1}`).join(", ");
        const values = cols.map((c) => rowObj[c]);
        const sql = isUserStateProtected
          ? `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`
          : `INSERT OR REPLACE INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`;
        stmts.push(rawDb.prepare(sql).bind(...values));
      }
      if (stmts.length === 0) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "NO_VALID_COLUMNS_IN_ROWS" }, 400);
      }
      await d1BatchChunked(rawDb, stmts);
      if (table === "system_meta" || table === "media_catalog") {
        tpV1InvalidateCatalogHeadCache();
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        table,
        protected_mode: isUserStateProtected ? "ON CONFLICT DO NOTHING" : "INSERT OR REPLACE",
        restored_count: stmts.length,
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/beacon-config") {
      const rawBeacon = String(body?.beacon_chat_id ?? "").trim();
      let cleanBeacon = "";
      if (rawBeacon !== "") {
        cleanBeacon = tpV1NormalizeStorageChannelId(rawBeacon);
        if (!cleanBeacon) {
          return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_BEACON_CHAT_ID" }, 400);
        }
      }
      const now = Date.now();
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare("UPDATE system_meta SET beacon_chat_id = ?1, updated_at = ?2 WHERE id = 1")
          .bind(cleanBeacon, now),
      ]);
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        beacon_chat_id: cleanBeacon,
      });
    }
  }

  // 10. Cursor-Paginated Delta-Sync (GET /api/catalog/sync & /api/v1/catalog/sync)
  if (
    method === "GET" &&
    (pathname === "/api/catalog/sync" || pathname === "/api/v1/catalog/sync")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }

    const sinceRevision = tpV1ParseNonNegInt(url.searchParams.get("since_revision"), 0) ?? 0;
    const cursorRevParam =
      url.searchParams.get("cursor_rev") ??
      url.searchParams.get("cursor_revision_id") ??
      url.searchParams.get("after_revision_id");
    const hasCursorRev = cursorRevParam !== null && String(cursorRevParam).trim() !== "";
    const rawCursorRev = hasCursorRev
      ? (tpV1ParseNonNegInt(cursorRevParam, 0) ?? 0)
      : 0;

    const cursorIdParam =
      url.searchParams.get("cursor_id") ??
      url.searchParams.get("cursor_media_id") ??
      url.searchParams.get("after_media_id");
    const hasCursorId = cursorIdParam !== null && String(cursorIdParam).trim() !== "";
    const rawCursorId = hasCursorId
      ? String(cursorIdParam || "").trim()
      : "";

    const rawLimitParam = url.searchParams.get("limit");
    const parsedLimit =
      rawLimitParam !== null && String(rawLimitParam).trim() !== ""
        ? Number(rawLimitParam)
        : 250;
    const effectiveLimit = Number.isFinite(parsedLimit)
      ? Math.min(250, Math.max(1, Math.floor(parsedLimit)))
      : 250;

    const headMeta = await tpV1GetCatalogHeadMeta(rawDb, caller);
    const dbEpochId = headMeta.db_epoch_id || caller.db_epoch_id || "ep_default";
    const catalogHeadRev = Number(headMeta.catalog_head_rev || 0);
    const currentKeyVersion = Number(headMeta.current_key_version || caller.current_key_version || 1);
    const minWriteKeyVersion = Number(headMeta.min_write_key_version || caller.min_write_key_version || 1);

    const headEtag = `W/"tp1-${dbEpochId}-${catalogHeadRev}-head"`;
    const cacheKey = `https://internal.cache/snap/${encodeURIComponent(dbEpochId)}/${catalogHeadRev}/${sinceRevision}/${rawCursorRev}/${encodeURIComponent(rawCursorId || "_")}/${effectiveLimit}`;
    const canonicalEtag = `W/"tp1-${dbEpochId}-${catalogHeadRev}-${sinceRevision}-${rawCursorRev}-${rawCursorId || "_"}-${effectiveLimit}"`;

    const clientEpochParam = String(url.searchParams.get("db_epoch_id") || "").trim();
    const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
    const normIfNoneMatch = ifNoneMatch.replace(/^W\//, "");
    const epochMismatchFromParam = Boolean(clientEpochParam && clientEpochParam !== dbEpochId);
    const epochMismatchFromEtag = Boolean(
      ifNoneMatch && !ifNoneMatch.includes(`tp1-${dbEpochId}-`)
    );
    const epochMatchesClient = !epochMismatchFromParam && !epochMismatchFromEtag;

    const matchesHeadOrPageEtag =
      epochMatchesClient &&
      Boolean(ifNoneMatch) &&
      (ifNoneMatch === headEtag ||
        normIfNoneMatch === headEtag.replace(/^W\//, "") ||
        ifNoneMatch === canonicalEtag ||
        normIfNoneMatch === canonicalEtag.replace(/^W\//, ""));

    const clientAlreadyOnHead =
      epochMatchesClient &&
      catalogHeadRev > 0 &&
      ((sinceRevision >= catalogHeadRev && !rawCursorId) ||
        (rawCursorRev >= catalogHeadRev && (!rawCursorId || rawCursorRev > catalogHeadRev)));

    if (matchesHeadOrPageEtag || clientAlreadyOnHead) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, {
          "Cache-Control": "private, no-store",
          "ETag": headEtag,
          "X-DB-Epoch-Id": dbEpochId,
        }),
      });
    }

    // 1. Check 60s Isolate-RAM Cache
    const ramHit = tpV1GetCatalogSnapRam(cacheKey);
    if (ramHit) {
      return new Response(ramHit.jsonString, {
        status: 200,
        headers: tpV1BuildHeaders(request, url, env, {
          "Cache-Control": "private, no-store",
          "ETag": ramHit.etag || canonicalEtag,
          "X-DB-Epoch-Id": dbEpochId,
        }),
      });
    }

    // 2. Check Cloudflare Edge Cache (caches.default)
    const edgeCache = typeof caches !== "undefined" && caches?.default ? caches.default : null;
    if (edgeCache) {
      try {
        const edgeHit = await edgeCache.match(cacheKey);
        if (edgeHit) {
          const cachedText = await edgeHit.text();
          const edgeEtag = edgeHit.headers.get("ETag") || canonicalEtag;
          tpV1PutCatalogSnapRam(cacheKey, cachedText, edgeEtag);
          return new Response(cachedText, {
            status: 200,
            headers: tpV1BuildHeaders(request, url, env, {
              "Cache-Control": "private, no-store",
              "ETag": edgeEtag,
              "X-DB-Epoch-Id": dbEpochId,
            }),
          });
        }
      } catch {}
    }

    // 3. Covering-Index Query on idx_media_catalog_revision (revision_id, media_id, ...)
    const boundRev =
      rawCursorRev > 0
        ? Math.max(sinceRevision, rawCursorRev)
        : sinceRevision;
    const boundId =
      rawCursorRev > 0 || rawCursorId
        ? rawCursorId
        : sinceRevision > 0
          ? "\uffff"
          : "";

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const res =
      catalogHeadRev > 0
        ? await rawDb
            .prepare(
              "SELECT revision_id, media_id, tmdb_id, media_type, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at FROM media_catalog WHERE ((revision_id > ?1) OR (revision_id = ?1 AND media_id > ?2)) AND revision_id <= ?4 ORDER BY revision_id ASC, media_id ASC LIMIT ?3"
            )
            .bind(boundRev, boundId, effectiveLimit, catalogHeadRev)
            .all()
        : await rawDb
            .prepare(
              "SELECT revision_id, media_id, tmdb_id, media_type, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at FROM media_catalog WHERE (revision_id > ?1) OR (revision_id = ?1 AND media_id > ?2) ORDER BY revision_id ASC, media_id ASC LIMIT ?3"
            )
            .bind(boundRev, boundId, effectiveLimit)
            .all();

    const rows = (res?.results || []).map((r) => ({
      media_id: String(r.media_id),
      tmdb_id: Number(r.tmdb_id),
      media_type: String(r.media_type),
      revision_id: Number(r.revision_id),
      key_version: Number(r.key_version),
      is_deleted: Number(r.is_deleted || 0),
      deleted_at: Number(r.deleted_at || 0),
      encrypted_meta_b64u: String(r.encrypted_meta_b64u || ""),
      updated_at: Number(r.updated_at || 0),
    }));

    const hasMore = rows.length === effectiveLimit;
    const lastRow = rows.length > 0 ? rows[rows.length - 1] : null;
    const effectiveHeadRev =
      lastRow && lastRow.revision_id > catalogHeadRev ? lastRow.revision_id : catalogHeadRev;
    if (effectiveHeadRev !== catalogHeadRev) {
      tpV1InvalidateCatalogHeadCache();
    }
    const nextCursor = lastRow
      ? {
          cursor_rev: Number(lastRow.revision_id),
          cursor_id: String(lastRow.media_id),
          cursor_revision_id: Number(lastRow.revision_id),
          cursor_media_id: String(lastRow.media_id),
        }
      : {
          cursor_rev: effectiveHeadRev,
          cursor_id: rawCursorId,
          cursor_revision_id: effectiveHeadRev,
          cursor_media_id: rawCursorId,
        };

    const responseEtag = hasMore ? canonicalEtag : headEtag;
    const snapshotPayload = {
      ok: true,
      db_epoch_id: dbEpochId,
      catalog_head_rev: effectiveHeadRev,
      head_etag: headEtag,
      current_key_version: currentKeyVersion,
      min_write_key_version: minWriteKeyVersion,
      limit: effectiveLimit,
      has_more: hasMore,
      next_cursor: nextCursor,
      items: rows,
    };
    const jsonString = JSON.stringify(snapshotPayload);

    // Leere Delta-Antworten bei boundRev < catalogHeadRev oder unbestätigtem Head
    // niemals 24h in Cloudflare caches.default / RAM einfrieren (verhindert Edge-Cache-Poisoning)!
    const safeToCacheSnapshot =
      catalogHeadRev > 0 &&
      effectiveHeadRev === catalogHeadRev &&
      !(rows.length === 0 && boundRev < catalogHeadRev);

    if (safeToCacheSnapshot) {
      tpV1PutCatalogSnapRam(cacheKey, jsonString, responseEtag);
      if (edgeCache) {
        const putPromise = edgeCache
          .put(
            cacheKey,
            new Response(jsonString, {
              status: 200,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "public, max-age=86400",
                "ETag": responseEtag,
              },
            })
          )
          .catch(() => {});
        if (ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil(putPromise);
        }
      }
    }

    return new Response(jsonString, {
      status: 200,
      headers: tpV1BuildHeaders(request, url, env, {
        "Cache-Control": "private, no-store",
        "ETag": responseEtag,
        "X-DB-Epoch-Id": dbEpochId,
      }),
    });
  }

  // 11. Lazy Sources (GET /api/media/:media_id/sources?season=0&episode=0)
  if (method === "GET" && isLazySourcesRoute) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }

    const match = pathname.match(/^\/api(?:\/v1)?\/media\/([^/]+)\/sources$/);
    let mediaId = "";
    try {
      mediaId = decodeURIComponent(String(match?.[1] || "")).trim();
    } catch {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_MEDIA_ID" },
        400
      );
    }
    if (!mediaId) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "MEDIA_ID_REQUIRED" },
        400
      );
    }
    if (!tpV1IsValidSafeId(mediaId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_MEDIA_ID" },
        400
      );
    }

    // Anti-Scraping-Budget using media_id as series group key (binge-watching safe)
    const budget = tpV1EvaluateSeriesScrapingBudget(caller.user_hash, mediaId);
    if (!budget.ok) {
      const retrySec = Math.max(1, Math.ceil(budget.retryAfterMs / 1000));
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: budget.retryAfterMs },
        429,
        { "Retry-After": String(retrySec) }
      );
    }

    const hasSeason = url.searchParams.has("season");
    const parsedSeason = hasSeason ? tpV1ParseNonNegInt(url.searchParams.get("season"), -1) : -1;
    const parsedEpisode = url.searchParams.has("episode")
      ? tpV1ParseNonNegInt(url.searchParams.get("episode"), 0)
      : 0;
    if (parsedSeason === null || parsedEpisode === null) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_SEASON_OR_EPISODE" },
        400
      );
    }
    const seasonParam = parsedSeason;
    const episodeParam = parsedEpisode;

    if (caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        media_id: mediaId,
        season: seasonParam < 0 ? 0 : seasonParam,
        episode: episodeParam,
        items: [],
        sources: [],
      });
    }

    const altMediaId = mediaId.startsWith("tv_")
      ? `s_${mediaId.slice(3)}`
      : mediaId.startsWith("s_")
        ? `tv_${mediaId.slice(2)}`
        : mediaId;

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const res = await rawDb
      .prepare(
        "SELECT media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, encrypted_sources_b64u, updated_at FROM media_sources WHERE (media_id = ?1 OR media_id = ?4) AND (?2 < 0 OR (season = ?2 AND episode = ?3)) AND is_deleted = 0 ORDER BY season ASC, episode ASC"
      )
      .bind(mediaId, seasonParam, episodeParam, altMediaId)
      .all();

    const rows = (res?.results || []).map((r) => ({
      media_id: String(r.media_id),
      tmdb_id: Number(r.tmdb_id),
      season: Number(r.season || 0),
      episode: Number(r.episode || 0),
      revision_id: Number(r.revision_id),
      key_version: Number(r.key_version),
      encrypted_sources_b64u: String(r.encrypted_sources_b64u || ""),
      updated_at: Number(r.updated_at || 0),
    }));

    rows.sort((a, b) => {
      if (a.season !== b.season) return a.season - b.season;
      if (a.episode !== b.episode) return a.episode - b.episode;
      const aExact = a.media_id === mediaId ? 1 : 0;
      const bExact = b.media_id === mediaId ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      if (a.revision_id !== b.revision_id) return b.revision_id - a.revision_id;
      return b.updated_at - a.updated_at;
    });

    const singleRow = rows.length === 1 ? rows[0] : null;

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      media_id: singleRow ? singleRow.media_id : mediaId,
      requested_media_id: mediaId,
      season: seasonParam < 0 ? 0 : seasonParam,
      episode: episodeParam,
      items: rows,
      sources: rows,
      ...(singleRow
        ? {
            revision_id: singleRow.revision_id,
            key_version: singleRow.key_version,
            encrypted_sources_b64u: singleRow.encrypted_sources_b64u,
          }
        : {}),
    });
  }

  // 12. TMA Vault Config (GET /api/tma/vault/config & /api/v1/tma/vault/config)
  if (
    method === "GET" &&
    (pathname === "/api/tma/vault/config" || pathname === "/api/v1/tma/vault/config")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const meta = await rawDb
      .prepare(
        "SELECT current_key_version, min_write_key_version, min_supported_app_version, client_api_version, ingest_pub_key, beacon_chat_id FROM system_meta WHERE id = 1"
      )
      .first();

    const activeBotUsername = await tpV1ResolveActiveBotUsername(env);
    const rawApiIdStr = String(
      env?.TG_API_ID || env?.TDLIB_API_ID || env?.TELEGRAM_API_ID || ""
    ).trim();
    const rawApiHash = String(
      env?.TG_API_HASH || env?.TDLIB_API_HASH || env?.TELEGRAM_API_HASH || ""
    ).trim();
    const parsedApiId = /^\d{4,12}$/.test(rawApiIdStr) ? Number(rawApiIdStr) : 0;
    const tgApiConfigured =
      Number.isSafeInteger(parsedApiId) &&
      parsedApiId > 0 &&
      /^[a-fA-F0-9]{32}$/.test(rawApiHash);

    const tmdbConfigured = Boolean(
      typeof hasTmdbCredentials === "function"
        ? hasTmdbCredentials(env)
        : String(env?.TMDB_BEARER_TOKEN || env?.TMDB_API_KEY || env?.TMDB_KEY || "").trim()
    );

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      tg_api_configured: tgApiConfigured,
      tmdb_configured: tmdbConfigured,
      api_id: tgApiConfigured ? parsedApiId : null,
      api_hash: tgApiConfigured ? rawApiHash : null,
      active_bot_username: activeBotUsername,
      admin_ed25519_pubkey: tpV1NormalizeAdminPubKeyB64u(
        env?.ADMIN_ED25519_PUBLIC_KEY || env?.TELEPORT_ADMIN_PUBKEY || ""
      ),
      beacon_chat_id: String(env?.BEACON_CHAT_ID || meta?.beacon_chat_id || ""),
      client_api_version: Number(meta?.client_api_version || 1),
      min_supported_app_version: String(meta?.min_supported_app_version || "1.0.0"),
      current_key_version: Number(meta?.current_key_version || caller.current_key_version || 1),
    });
  }

  // 12b. V1.5 (4.4): Self-Service Curator Envelope Fetch (admin & trusted devices only)
  if (
    method === "GET" &&
    (pathname === "/api/curators/self/envelope" || pathname === "/api/v1/curators/self/envelope")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.role !== "admin" && caller.role !== "trusted") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "CURATOR_ROLE_REQUIRED" }, 403);
    }
    if (!caller.device_id) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_ID_REQUIRED" }, 400);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const envRow = await rawDb
      .prepare(
        "SELECT wrapped_ingest_priv_b64u, updated_at FROM curator_key_envelopes WHERE user_hash = ?1 AND device_id = ?2 LIMIT 1"
      )
      .bind(caller.user_hash, caller.device_id)
      .first()
      .catch(() => null);
    if (!envRow?.wrapped_ingest_priv_b64u) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "CURATOR_ENVELOPE_NOT_FOUND" }, 404);
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      user_hash: caller.user_hash,
      device_id: caller.device_id,
      wrapped_ingest_priv_b64u: String(envRow.wrapped_ingest_priv_b64u),
      updated_at: Number(envRow.updated_at || 0),
    });
  }

  // 12c. V1.5 (4.4): Community Mirror & Airlock Match Proposal Submission (device Ed25519-signed)
  if (
    method === "POST" &&
    (pathname === "/api/community/proposals" || pathname === "/api/v1/community/proposals")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const parsed = await tpV1ReadJsonBodyLimited(request, 65536);
    if (!parsed.ok) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: parsed.error }, parsed.status);
    }
    const body = parsed.body;
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller || caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (!caller.device_id) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_ID_REQUIRED" }, 400);
    }
    const kind = String(body?.kind || "").trim();
    const mediaId = String(body?.media_id || "").trim();
    const season = Math.max(0, Math.floor(Number(body?.season || 0) || 0));
    const episode = Math.max(0, Math.floor(Number(body?.episode || 0) || 0));
    const encProp = String(body?.encrypted_proposal_b64u || "").trim();
    const devSig = String(body?.device_sig_b64u || "").trim();
    if (kind !== "airlock_match" && kind !== "crypted_mirror") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PROPOSAL_KIND" }, 400);
    }
    const encValid =
      typeof tpV14IsValidGcmEnvelopeB64u === "function"
        ? tpV14IsValidGcmEnvelopeB64u(encProp, 1024, false)
        : tpV1IsValidGcmEnvelopeB64u(encProp);
    if (!tpV1IsValidSafeId(mediaId) || !encValid) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PROPOSAL_PAYLOAD" }, 400);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const devRow = await rawDb
      .prepare(
        "SELECT device_pubkey_b64u FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL LIMIT 1"
      )
      .bind(caller.user_hash, caller.device_id)
      .first()
      .catch(() => null);
    if (!devRow?.device_pubkey_b64u) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_NOT_FOUND" }, 401);
    }
    const encHashHex = await tpV1Sha256Hex(encProp);
    const sigMsg = `TP_PROPOSAL:${kind}:${mediaId}:${season}:${episode}:${encHashHex}`;
    const sigOk = await tpV1VerifyEd25519B64u(String(devRow.device_pubkey_b64u), sigMsg, devSig);
    if (!sigOk) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_DEVICE_SIGNATURE" }, 401);
    }
    const proposalId = `prop_${tpV1BytesToHex(crypto.getRandomValues(new Uint8Array(10)))}`;
    const now = Date.now();
    await d1BatchChunked(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO mirror_proposals (proposal_id, submitter_user_hash, submitter_device_id, submitter_role, kind, media_id, season, episode, encrypted_proposal_b64u, device_sig_b64u, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'pending', ?11, ?12)"
        )
        .bind(
          proposalId,
          caller.user_hash,
          caller.device_id,
          caller.role,
          kind,
          mediaId,
          season,
          episode,
          encProp,
          devSig,
          now,
          now
        ),
    ]);
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      proposal_id: proposalId,
      status: "pending",
    });
  }

  // 13. Second-Account Delivery Target (POST /api/devices/self/delivery-target)
  if (
    method === "POST" &&
    (pathname === "/api/devices/self/delivery-target" ||
      pathname === "/api/v1/devices/self/delivery-target")
  ) {
    const dtRl = tpV1CheckIpRateLimit(request, "delivery_target", 20, 60000);
    if (!dtRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: dtRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(dtRl.retryAfterSec) }
      );
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SHADOW_QUARANTINE" },
        403
      );
    }
    const deviceId = String(
      caller.device_id ||
        body?.device_id ||
        request.headers.get("X-Device-Id") ||
        request.headers.get("X-TP-Device-Id") ||
        ""
    ).trim();
    const deliveryTgIdRaw = String(
      body?.delivery_tg_id ?? body?.delivery_tg_user_id ?? body?.tg_user_id ?? ""
    ).trim();
    if (!deviceId || !deliveryTgIdRaw) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_ID_AND_DELIVERY_TG_ID_REQUIRED" },
        400
      );
    }
    if (!tpV1IsValidTelegramUserId(deliveryTgIdRaw)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_DELIVERY_TG_ID" },
        400
      );
    }

    // Zero-Knowledge: compute HMAC-SHA256(USER_ID_PEPPER, String(delivery_tg_id)) in RAM & discard plaintext
    const deliveryTgHash = await tpV1ComputeUserHash(env, deliveryTgIdRaw);
    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const updRes = await rawDb
      .prepare(
        "UPDATE user_devices SET delivery_tg_hash = ?1, last_seen_at = ?2 WHERE user_hash = ?3 AND device_id = ?4 AND revoked_at IS NULL"
      )
      .bind(deliveryTgHash, now, caller.user_hash, deviceId)
      .run();

    if (Number(updRes?.meta?.changes ?? 1) === 0) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "ACTIVE_DEVICE_NOT_FOUND" },
        404
      );
    }

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      user_hash: caller.user_hash,
      device_id: deviceId,
      delivery_tg_hash: deliveryTgHash,
    });
  }

  // 14. Fine-Grained Watch Progress & Watchlist (GET /api/user/state, POST /api/user/progress, POST /api/user/watchlist)
  if (
    method === "GET" &&
    (pathname === "/api/user/state" || pathname === "/api/v1/user/state")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }

    const rawProfileParam = url.searchParams.get("profile_id");
    const profileId = caller.is_guest
      ? "guest"
      : rawProfileParam === null || String(rawProfileParam).trim() === ""
        ? "default"
        : String(rawProfileParam).trim();
    if (!tpV1IsValidSafeId(profileId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_PROFILE_ID" },
        400
      );
    }
    const sinceRevision = tpV1ParseNonNegInt(url.searchParams.get("since_revision"), 0);
    if (sinceRevision === null) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_SINCE_REVISION" },
        400
      );
    }

    const rawLimitParam = url.searchParams.get("limit");
    const parsedLimit =
      rawLimitParam !== null && String(rawLimitParam).trim() !== "" ? Number(rawLimitParam) : 250;
    const effectiveLimit = Number.isFinite(parsedLimit)
      ? Math.min(250, Math.max(1, Math.floor(parsedLimit)))
      : 250;
    const queryLimit = effectiveLimit + 1;

    // Composite Keyset-Pagination:
    // - watch_progress: (revision_id, media_id, season, episode)
    // - watchlist:      (revision_id, media_id)
    const progCursorRevParam =
      url.searchParams.get("progress_cursor_rev") ??
      url.searchParams.get("cursor_rev") ??
      url.searchParams.get("cursor_revision_id");
    const progCursorMediaIdParam =
      url.searchParams.get("progress_cursor_media_id") ??
      url.searchParams.get("cursor_media_id") ??
      url.searchParams.get("cursor_id");
    const progCursorSeasonParam =
      url.searchParams.get("progress_cursor_season") ?? url.searchParams.get("cursor_season");
    const progCursorEpisodeParam =
      url.searchParams.get("progress_cursor_episode") ?? url.searchParams.get("cursor_episode");

    const hasProgCompositeCursor =
      (progCursorRevParam !== null && String(progCursorRevParam).trim() !== "") ||
      (progCursorMediaIdParam !== null && String(progCursorMediaIdParam).trim() !== "");

    let boundProgRev = 0;
    let boundProgMediaId = "";
    let boundProgSeason = -1;
    let boundProgEpisode = -1;

    if (hasProgCompositeCursor) {
      const parsedRev = tpV1ParseNonNegInt(progCursorRevParam, 0);
      const parsedMediaId = String(progCursorMediaIdParam || "").trim();
      const parsedSeason =
        progCursorSeasonParam !== null && String(progCursorSeasonParam).trim() !== ""
          ? tpV1ParseNonNegInt(progCursorSeasonParam, 0)
          : 0;
      const parsedEpisode =
        progCursorEpisodeParam !== null && String(progCursorEpisodeParam).trim() !== ""
          ? tpV1ParseNonNegInt(progCursorEpisodeParam, 0)
          : 0;
      if (
        parsedRev === null ||
        parsedSeason === null ||
        parsedEpisode === null ||
        (parsedMediaId && !tpV1IsValidSafeId(parsedMediaId))
      ) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CURSOR" }, 400);
      }
      if (parsedMediaId) {
        boundProgRev = Math.max(sinceRevision, parsedRev);
        boundProgMediaId = parsedMediaId;
        boundProgSeason = parsedSeason;
        boundProgEpisode = parsedEpisode;
      } else {
        const revFloor = Math.max(sinceRevision, parsedRev);
        boundProgRev = revFloor > 0 ? revFloor + 1 : 0;
        boundProgMediaId = "";
        boundProgSeason = -1;
        boundProgEpisode = -1;
      }
    } else if (sinceRevision > 0) {
      boundProgRev = sinceRevision + 1;
    }

    const wlCursorRevParam =
      url.searchParams.get("watchlist_cursor_rev") ??
      url.searchParams.get("cursor_rev") ??
      url.searchParams.get("cursor_revision_id");
    const wlCursorMediaIdParam =
      url.searchParams.get("watchlist_cursor_media_id") ??
      url.searchParams.get("cursor_media_id") ??
      url.searchParams.get("cursor_id");

    const hasWlCompositeCursor =
      (wlCursorRevParam !== null && String(wlCursorRevParam).trim() !== "") ||
      (wlCursorMediaIdParam !== null && String(wlCursorMediaIdParam).trim() !== "");

    let boundWlRev = 0;
    let boundWlMediaId = "";

    if (hasWlCompositeCursor) {
      const parsedRev = tpV1ParseNonNegInt(wlCursorRevParam, 0);
      const parsedMediaId = String(wlCursorMediaIdParam || "").trim();
      if (parsedRev === null || (parsedMediaId && !tpV1IsValidSafeId(parsedMediaId))) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CURSOR" }, 400);
      }
      if (parsedMediaId) {
        boundWlRev = Math.max(sinceRevision, parsedRev);
        boundWlMediaId = parsedMediaId;
      } else {
        const revFloor = Math.max(sinceRevision, parsedRev);
        boundWlRev = revFloor > 0 ? revFloor + 1 : 0;
        boundWlMediaId = "";
      }
    } else if (sinceRevision > 0) {
      boundWlRev = sinceRevision + 1;
    }

    // Beide User-State-Tabellen in einem einzigen konsistenten D1-Batch-Snapshot mit Composite Keyset + LIMIT lesen
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const [progressRes, watchlistRes] = await rawDb.batch([
      rawDb
        .prepare(
          "SELECT profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2 AND ((revision_id > ?3) OR (revision_id = ?3 AND media_id > ?4) OR (revision_id = ?3 AND media_id = ?4 AND season > ?5) OR (revision_id = ?3 AND media_id = ?4 AND season = ?5 AND episode > ?6)) ORDER BY revision_id ASC, media_id ASC, season ASC, episode ASC LIMIT ?7"
        )
        .bind(
          caller.user_hash,
          profileId,
          boundProgRev,
          boundProgMediaId,
          boundProgSeason,
          boundProgEpisode,
          queryLimit
        ),
      rawDb
        .prepare(
          "SELECT profile_id, media_id, revision_id, key_version, is_deleted, encrypted_item_b64u, updated_at FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2 AND ((revision_id > ?3) OR (revision_id = ?3 AND media_id > ?4)) ORDER BY revision_id ASC, media_id ASC LIMIT ?5"
        )
        .bind(caller.user_hash, profileId, boundWlRev, boundWlMediaId, queryLimit),
    ]);

    const allProgressRows = (progressRes?.results || []).map((r) => ({
      profile_id: String(r.profile_id || "default"),
      media_id: String(r.media_id),
      season: Number(r.season || 0),
      episode: Number(r.episode || 0),
      revision_id: Number(r.revision_id),
      key_version: Number(r.key_version),
      encrypted_state_b64u: String(r.encrypted_state_b64u || ""),
      updated_at: Number(r.updated_at || 0),
    }));
    const progressHasMore = allProgressRows.length > effectiveLimit;
    const progressRows = progressHasMore
      ? allProgressRows.slice(0, effectiveLimit)
      : allProgressRows;

    const allWatchlistRows = (watchlistRes?.results || []).map((r) => ({
      profile_id: String(r.profile_id || "default"),
      media_id: String(r.media_id),
      revision_id: Number(r.revision_id),
      key_version: Number(r.key_version),
      is_deleted: Number(r.is_deleted || 0),
      encrypted_item_b64u: String(r.encrypted_item_b64u || ""),
      updated_at: Number(r.updated_at || 0),
    }));
    const watchlistHasMore = allWatchlistRows.length > effectiveLimit;
    const watchlistRows = watchlistHasMore
      ? allWatchlistRows.slice(0, effectiveLimit)
      : allWatchlistRows;
    const hasMore = progressHasMore || watchlistHasMore;

    let latestRevisionId = sinceRevision;
    for (const r of progressRows) {
      if (r.revision_id > latestRevisionId) latestRevisionId = r.revision_id;
    }
    for (const r of watchlistRows) {
      if (r.revision_id > latestRevisionId) latestRevisionId = r.revision_id;
    }

    const lastProg = progressRows.length > 0 ? progressRows[progressRows.length - 1] : null;
    const lastWl = watchlistRows.length > 0 ? watchlistRows[watchlistRows.length - 1] : null;
    const nextCursor = {
      progress: lastProg
        ? {
            cursor_rev: lastProg.revision_id,
            cursor_media_id: lastProg.media_id,
            cursor_season: lastProg.season,
            cursor_episode: lastProg.episode,
          }
        : null,
      watchlist: lastWl
        ? {
            cursor_rev: lastWl.revision_id,
            cursor_media_id: lastWl.media_id,
          }
        : null,
    };

    const userStateEtag = `W/"tp1-us-${caller.db_epoch_id || "ep_default"}-${profileId}-${latestRevisionId}"`;
    const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
    const normIfNoneMatch = ifNoneMatch.replace(/^W\//, "");
    if (
      !hasMore &&
      !hasProgCompositeCursor &&
      !hasWlCompositeCursor &&
      progressRows.length === 0 &&
      watchlistRows.length === 0 &&
      ifNoneMatch &&
      (ifNoneMatch === userStateEtag || normIfNoneMatch === userStateEtag.replace(/^W\//, ""))
    ) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, {
          "Cache-Control": "private, no-store",
          "ETag": userStateEtag,
        }),
      });
    }

    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        user_hash: caller.user_hash,
        profile_id: profileId,
        db_epoch_id: caller.db_epoch_id,
        current_key_version: caller.current_key_version,
        latest_revision_id: latestRevisionId,
        limit: effectiveLimit,
        has_more: hasMore,
        progress_has_more: progressHasMore,
        watchlist_has_more: watchlistHasMore,
        next_cursor: nextCursor,
        watch_progress: progressRows,
        watchlist: watchlistRows,
      },
      200,
      {
        "Cache-Control": "private, no-store",
        "ETag": userStateEtag,
      }
    );
  }

  if (
    method === "POST" &&
    (pathname === "/api/user/progress" ||
      pathname === "/api/v1/user/progress" ||
      pathname === "/api/user/watchlist" ||
      pathname === "/api/v1/user/watchlist")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SHADOW_QUARANTINE" },
        403
      );
    }
    const stateRl = tpV1CheckScopedRateLimit(`user_state:${caller.user_hash}`, 120, 60000);
    if (!stateRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: stateRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(stateRl.retryAfterSec) }
      );
    }

    const isProgress = pathname.endsWith("/progress");
    if (!isProgress && caller.is_guest) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "GUEST_WRITE_FORBIDDEN" },
        403
      );
    }
    const idemKey = String(
      request.headers.get("X-Idempotency-Key") ||
        request.headers.get("X-TP-Idempotency-Key") ||
        body?.idempotency_key ||
        ""
    ).trim();
    if (idemKey.length > TP_V1_MAX_IDEM_KEY_LEN) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_IDEMPOTENCY_KEY" },
        400
      );
    }
    const idemCacheKey = idemKey
      ? `${caller.user_hash}:${isProgress ? "progress" : "watchlist"}:${idemKey}`
      : "";
    if (idemCacheKey) {
      const cached = await tpV1LookupIdempotentResponse(rawDb, idemCacheKey);
      if (cached) {
        return tpV1JsonResponse(request, url, env, cached.payload, cached.status);
      }
    }

    const profileId = caller.is_guest
      ? "guest"
      : String(body?.profile_id || "default").trim() || "default";
    const mediaId = String(body?.media_id || "").trim();
    // CONTRACT.md §4.1: watch_progress/watchlist key_version is user_key_version (independent of app_key_version / min_write_key_version)
    const keyVersion = Number(body?.key_version ?? 1);
    const baseRevisionId = Number(
      body?.base_revision_id ?? body?.client_base_revision_id ?? 0
    );

    if (
      !tpV1IsValidSafeId(mediaId) ||
      !tpV1IsValidSafeId(profileId) ||
      !Number.isInteger(baseRevisionId) ||
      baseRevisionId < 0
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_USER_STATE_FIELDS" },
        400
      );
    }

    if (!Number.isInteger(keyVersion) || keyVersion < 1) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "INVALID_KEY_VERSION",
        },
        400
      );
    }

    const now = Date.now();
    const clientTsRaw = Number(body?.updated_at ?? body?.client_updated_at);
    const clampedUpdatedAt = Math.min(
      Number.isFinite(clientTsRaw) && clientTsRaw > 0 ? clientTsRaw : now,
      now + 60000
    );

    // Atomare Benutzer-Revisionssequenz (pro user_hash + profile_id): verhindert doppelte revision_id
    // über watch_progress & watchlist hinweg bei parallelen Requests desselben Profils.
    const allocUserRevStmt = rawDb
      .prepare(
        "INSERT INTO user_state_revisions (user_hash, profile_id, head_revision_id, updated_at) VALUES (?1, ?2, MAX(COALESCE((SELECT MAX(revision_id) FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2), 0)) + 1, ?3) ON CONFLICT(user_hash, profile_id) DO UPDATE SET head_revision_id = MAX(user_state_revisions.head_revision_id, COALESCE((SELECT MAX(revision_id) FROM watch_progress WHERE user_hash = excluded.user_hash AND profile_id = excluded.profile_id), 0), COALESCE((SELECT MAX(revision_id) FROM watchlist WHERE user_hash = excluded.user_hash AND profile_id = excluded.profile_id), 0)) + 1, updated_at = excluded.updated_at"
      )
      .bind(caller.user_hash, profileId, now);
    const readUserRevStmt = rawDb
      .prepare(
        "SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2"
      )
      .bind(caller.user_hash, profileId);

    if (isProgress) {
      const season = tpV1ParseNonNegInt(body?.season, 0);
      const episode = tpV1ParseNonNegInt(body?.episode, 0);
      if (season === null || episode === null) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_SEASON_OR_EPISODE" },
          400
        );
      }
      const encryptedState = String(body?.encrypted_state_b64u || "").trim();
      if (encryptedState.length > TP_V1_MAX_USER_STATE_ENVELOPE_B64U) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: TP_V1_MAX_USER_STATE_ENVELOPE_B64U },
          413
        );
      }
      const isValidUserStateEnvelope =
        typeof tpV14IsValidGcmEnvelopeB64u === "function"
          ? tpV14IsValidGcmEnvelopeB64u(encryptedState, 4096, false)
          : false;
      if (!isValidUserStateEnvelope) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_ENCRYPTED_ENVELOPE" },
          400
        );
      }

      // Atomares OCC-Write + Revisions-Allokation in EINER D1-Transaktion (kein Lost Update mehr):
      // - baseRevisionId === 0: Insert nur wenn Zeile noch nicht existiert (oder Legacy rev=0)
      // - baseRevisionId > 0: Update nur wenn revision_id exakt stimmt UND updated_at <= clampedUpdatedAt
      const conditionalWriteStmt =
        baseRevisionId === 0
          ? rawDb
              .prepare(
                "INSERT INTO watch_progress (user_hash, profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, (SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), ?6, ?7, ?8) ON CONFLICT(user_hash, profile_id, media_id, season, episode) DO UPDATE SET revision_id = excluded.revision_id, key_version = excluded.key_version, encrypted_state_b64u = excluded.encrypted_state_b64u, updated_at = excluded.updated_at WHERE watch_progress.revision_id = 0 AND watch_progress.updated_at <= excluded.updated_at"
              )
              .bind(
                caller.user_hash,
                profileId,
                mediaId,
                season,
                episode,
                keyVersion,
                encryptedState,
                clampedUpdatedAt
              )
          : rawDb
              .prepare(
                "UPDATE watch_progress SET revision_id = (SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), key_version = ?6, encrypted_state_b64u = ?7, updated_at = ?8 WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?3 AND season = ?4 AND episode = ?5 AND revision_id = ?9 AND updated_at <= ?8"
              )
              .bind(
                caller.user_hash,
                profileId,
                mediaId,
                season,
                episode,
                keyVersion,
                encryptedState,
                clampedUpdatedAt,
                baseRevisionId
              );

      const txRes = await tpV1RunD1BatchWithRetry(rawDb, [
        allocUserRevStmt,
        conditionalWriteStmt,
        readUserRevStmt,
      ]);
      const writeChanges = Number(txRes?.[1]?.meta?.changes ?? 0);

      if (writeChanges !== 1) {
        if (idemCacheKey) {
          const idemRetry = await tpV1LookupIdempotentResponse(rawDb, idemCacheKey);
          if (idemRetry) {
            return tpV1JsonResponse(request, url, env, idemRetry.payload, idemRetry.status);
          }
        }
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const existing = await rawDb
          .prepare(
            "SELECT user_hash, profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?3 AND season = ?4 AND episode = ?5"
          )
          .bind(caller.user_hash, profileId, mediaId, season, episode)
          .first();
        const serverRev = existing ? Number(existing.revision_id) : 0;
        const existingUpdatedAt = existing ? Number(existing.updated_at || 0) : 0;
        const isStaleLwwTimestamp = Boolean(existing && clampedUpdatedAt < existingUpdatedAt);
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: "VERSION_CONFLICT",
            reason: isStaleLwwTimestamp ? "STALE_UPDATED_AT" : "REVISION_MISMATCH",
            db_epoch_id: caller.db_epoch_id,
            server_revision_id: serverRev,
            server_row: existing
              ? {
                  profile_id: String(existing.profile_id || "default"),
                  media_id: String(existing.media_id),
                  season: Number(existing.season || 0),
                  episode: Number(existing.episode || 0),
                  revision_id: serverRev,
                  key_version: Number(existing.key_version),
                  encrypted_state_b64u: String(existing.encrypted_state_b64u || ""),
                  updated_at: existingUpdatedAt,
                }
              : null,
          },
          409
        );
      }

      const newRev = Number(txRes?.[2]?.results?.[0]?.head_revision_id || baseRevisionId + 1);
      const respPayload = {
        ok: true,
        profile_id: profileId,
        media_id: mediaId,
        season,
        episode,
        revision_id: newRev,
        key_version: keyVersion,
        updated_at: clampedUpdatedAt,
      };
      if (idemCacheKey) {
        await tpV1PersistIdempotentResponse(rawDb, idemCacheKey, 200, respPayload);
      }
      return tpV1JsonResponse(request, url, env, respPayload);
    } else {
      const isDeleted = body?.is_deleted === 1 || body?.is_deleted === true ? 1 : 0;
      const encryptedItem = String(body?.encrypted_item_b64u || "").trim();
      if (encryptedItem.length > TP_V1_MAX_USER_STATE_ENVELOPE_B64U) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: TP_V1_MAX_USER_STATE_ENVELOPE_B64U },
          413
        );
      }
      const isValidWatchlistEnvelope =
        typeof tpV14IsValidGcmEnvelopeB64u === "function"
          ? tpV14IsValidGcmEnvelopeB64u(encryptedItem, 4096, false)
          : false;
      if ((!isDeleted && !isValidWatchlistEnvelope) || (isDeleted && encryptedItem && !isValidWatchlistEnvelope)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_ENCRYPTED_ENVELOPE" },
          400
        );
      }

      const conditionalWriteStmt =
        baseRevisionId === 0
          ? rawDb
              .prepare(
                "INSERT INTO watchlist (user_hash, profile_id, media_id, revision_id, key_version, is_deleted, encrypted_item_b64u, updated_at) VALUES (?1, ?2, ?3, (SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), ?4, ?5, ?6, ?7) ON CONFLICT(user_hash, profile_id, media_id) DO UPDATE SET revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, encrypted_item_b64u = excluded.encrypted_item_b64u, updated_at = excluded.updated_at WHERE watchlist.revision_id = 0"
              )
              .bind(
                caller.user_hash,
                profileId,
                mediaId,
                keyVersion,
                isDeleted,
                encryptedItem,
                clampedUpdatedAt
              )
          : rawDb
              .prepare(
                "UPDATE watchlist SET revision_id = (SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), key_version = ?4, is_deleted = ?5, encrypted_item_b64u = ?6, updated_at = ?7 WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?3 AND revision_id = ?8"
              )
              .bind(
                caller.user_hash,
                profileId,
                mediaId,
                keyVersion,
                isDeleted,
                encryptedItem,
                clampedUpdatedAt,
                baseRevisionId
              );

      const txRes = await tpV1RunD1BatchWithRetry(rawDb, [
        allocUserRevStmt,
        conditionalWriteStmt,
        readUserRevStmt,
      ]);
      const writeChanges = Number(txRes?.[1]?.meta?.changes ?? 0);

      if (writeChanges !== 1) {
        if (idemCacheKey) {
          const idemRetry = await tpV1LookupIdempotentResponse(rawDb, idemCacheKey);
          if (idemRetry) {
            return tpV1JsonResponse(request, url, env, idemRetry.payload, idemRetry.status);
          }
        }
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const existing = await rawDb
          .prepare(
            "SELECT user_hash, profile_id, media_id, revision_id, key_version, is_deleted, encrypted_item_b64u, updated_at FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?3"
          )
          .bind(caller.user_hash, profileId, mediaId)
          .first();
        const serverRev = existing ? Number(existing.revision_id) : 0;
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: "VERSION_CONFLICT",
            db_epoch_id: caller.db_epoch_id,
            server_revision_id: serverRev,
            server_row: existing
              ? {
                  profile_id: String(existing.profile_id || "default"),
                  media_id: String(existing.media_id),
                  revision_id: serverRev,
                  key_version: Number(existing.key_version),
                  is_deleted: Number(existing.is_deleted || 0),
                  encrypted_item_b64u: String(existing.encrypted_item_b64u || ""),
                  updated_at: Number(existing.updated_at || 0),
                }
              : null,
          },
          409
        );
      }

      const newRev = Number(txRes?.[2]?.results?.[0]?.head_revision_id || baseRevisionId + 1);
      const respPayload = {
        ok: true,
        profile_id: profileId,
        media_id: mediaId,
        revision_id: newRev,
        key_version: keyVersion,
        is_deleted: isDeleted,
        updated_at: clampedUpdatedAt,
      };
      if (idemCacheKey) {
        await tpV1PersistIdempotentResponse(rawDb, idemCacheKey, 200, respPayload);
      }
      return tpV1JsonResponse(request, url, env, respPayload);
    }
  }

  // 14a. Household Profiles (E2E user_profiles, max 5) & Revocable Guest Passes (5.4)
  if (
    method === "GET" &&
    (pathname === "/api/user/profiles" || pathname === "/api/v1/user/profiles")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const profRes = caller.is_guest
      ? await rawDb
          .prepare(
            "SELECT profile_id, key_version, is_deleted, encrypted_profile_b64u, updated_at FROM user_profiles WHERE user_hash = ?1 AND profile_id = 'guest' AND is_deleted = 0 ORDER BY updated_at ASC"
          )
          .bind(caller.user_hash)
          .all()
      : await rawDb
          .prepare(
            "SELECT profile_id, key_version, is_deleted, encrypted_profile_b64u, updated_at FROM user_profiles WHERE user_hash = ?1 AND is_deleted = 0 ORDER BY updated_at ASC LIMIT 10"
          )
          .bind(caller.user_hash)
          .all();
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        is_guest: Boolean(caller.is_guest),
        max_profiles: 5,
        profiles: Array.isArray(profRes?.results) ? profRes.results : [],
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  if (
    method === "POST" &&
    (pathname === "/api/user/profiles" || pathname === "/api/v1/user/profiles")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_WRITE_FORBIDDEN" }, 403);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "SHADOW_QUARANTINE" }, 403);
    }
    const profileId = String(body?.profile_id || "").trim();
    const keyVersion = Number(body?.key_version ?? caller.current_key_version ?? 1);
    const isDeleted = body?.is_deleted === 1 || body?.is_deleted === true ? 1 : 0;
    const encryptedProfile = String(body?.encrypted_profile_b64u || "").trim();
    if (!tpV1IsValidSafeId(profileId) || !Number.isInteger(keyVersion) || keyVersion < 1) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_PROFILE_FIELDS" },
        400
      );
    }
    if (encryptedProfile.length > TP_V1_MAX_USER_STATE_ENVELOPE_B64U) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: TP_V1_MAX_USER_STATE_ENVELOPE_B64U },
        413
      );
    }
    const isValidProfileEnvelope =
      typeof tpV14IsValidGcmEnvelopeB64u === "function"
        ? tpV14IsValidGcmEnvelopeB64u(encryptedProfile, 4096, false)
        : false;
    if ((!isDeleted && !isValidProfileEnvelope) || (isDeleted && encryptedProfile && !isValidProfileEnvelope)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_ENCRYPTED_ENVELOPE" },
        400
      );
    }
    const now = Date.now();
    if (isDeleted === 1) {
      await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "INSERT INTO user_profiles (user_hash, profile_id, key_version, is_deleted, encrypted_profile_b64u, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?5) ON CONFLICT(user_hash, profile_id) DO UPDATE SET key_version = excluded.key_version, is_deleted = 1, encrypted_profile_b64u = excluded.encrypted_profile_b64u, updated_at = excluded.updated_at"
          )
          .bind(caller.user_hash, profileId, keyVersion, encryptedProfile, now),
      ]);
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        profile_id: profileId,
        is_deleted: 1,
        updated_at: now,
      });
    }
    const upsertRes = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO user_profiles (user_hash, profile_id, key_version, is_deleted, encrypted_profile_b64u, updated_at) SELECT ?1, ?2, ?3, 0, ?4, ?5 WHERE (SELECT COUNT(1) FROM user_profiles WHERE user_hash = ?1 AND is_deleted = 0 AND profile_id != ?2) < 5 ON CONFLICT(user_hash, profile_id) DO UPDATE SET key_version = excluded.key_version, is_deleted = 0, encrypted_profile_b64u = excluded.encrypted_profile_b64u, updated_at = excluded.updated_at"
        )
        .bind(caller.user_hash, profileId, keyVersion, encryptedProfile, now),
    ]);
    if (Number(upsertRes?.[0]?.meta?.changes ?? 0) !== 1) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "MAX_PROFILES_EXCEEDED", max_profiles: 5 },
        409
      );
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      profile_id: profileId,
      key_version: keyVersion,
      is_deleted: 0,
      updated_at: now,
    });
  }

  if (
    method === "GET" &&
    (pathname === "/api/user/guest-pass" || pathname === "/api/v1/user/guest-pass")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_WRITE_FORBIDDEN" }, 403);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const gpList = await rawDb
      .prepare(
        "SELECT pass_id, device_id, label, is_revoked, expires_at, created_at FROM guest_passes WHERE owner_user_hash = ?1 ORDER BY created_at DESC LIMIT 50"
      )
      .bind(caller.user_hash)
      .all();
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: true, guest_passes: Array.isArray(gpList?.results) ? gpList.results : [] },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  if (
    method === "POST" &&
    (pathname === "/api/user/guest-pass/create" || pathname === "/api/v1/user/guest-pass/create")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_WRITE_FORBIDDEN" }, 403);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "SHADOW_QUARANTINE" }, 403);
    }
    if (body?.wrapped_user_key_b64u || body?.user_private_key) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "USER_KEY_FORBIDDEN_IN_GUEST_PASS" },
        400
      );
    }
    const durationHours = body?.duration_hours === undefined ? 24 : Number(body.duration_hours);
    if (durationHours !== 24 && durationHours !== 168) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_GUEST_PASS_DURATION" },
        400
      );
    }
    const wrappedReadonlyAppKey = String(body?.wrapped_readonly_app_key_b64u || "").trim();
    if (!/^[A-Za-z0-9_-]{16,4096}$/.test(wrappedReadonlyAppKey)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_READONLY_APP_KEY_ENVELOPE" },
        400
      );
    }
    const label = String(body?.label || "").trim().slice(0, 48);
    const passId = `gp_${tpV1RandomHex(12)}`;
    const passToken = `tpgp_${tpV1RandomHex(16)}`;
    const tokenHash = await tpV1Sha256Hex(passToken);
    const now = Date.now();
    const expiresAt = now + durationHours * 3600 * 1000;
    await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO guest_passes (pass_id, owner_user_hash, token_hash, device_id, label, wrapped_readonly_app_key_b64u, is_revoked, expires_at, created_at) VALUES (?1, ?2, ?3, '', ?4, ?5, 0, ?6, ?7)"
        )
        .bind(passId, caller.user_hash, tokenHash, label, wrappedReadonlyAppKey, expiresAt, now),
    ]);
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        pass_id: passId,
        pass_token: passToken,
        profile_id: "guest",
        label,
        duration_hours: durationHours,
        expires_at: expiresAt,
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  if (
    method === "POST" &&
    (pathname === "/api/user/guest-pass/revoke" || pathname === "/api/v1/user/guest-pass/revoke")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_WRITE_FORBIDDEN" }, 403);
    }
    const passId = String(body?.pass_id || "").trim();
    if (!tpV1IsValidSafeId(passId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PASS_ID" }, 400);
    }
    const revRes = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "UPDATE guest_passes SET is_revoked = 1 WHERE pass_id = ?1 AND owner_user_hash = ?2"
        )
        .bind(passId, caller.user_hash),
    ]);
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      pass_id: passId,
      revoked: Number(revRes?.[0]?.meta?.changes ?? 0) > 0,
    });
  }

  if (
    method === "POST" &&
    (pathname === "/api/auth/guest-pass" || pathname === "/api/v1/auth/guest-pass")
  ) {
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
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
    const passToken = String(body?.pass_token || "").trim();
    const deviceId = String(body?.device_id || "").trim();
    if (!passToken.startsWith("tpgp_") || passToken.length < 20 || !tpV1IsValidSafeId(deviceId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_GUEST_PASS_REQUEST" },
        400
      );
    }
    const gpRl = tpV1CheckScopedRateLimit(`guest_redeem:${deviceId}`, 10, 60000);
    if (!gpRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: gpRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(gpRl.retryAfterSec) }
      );
    }
    const tokenHash = await tpV1Sha256Hex(passToken);
    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const gpRow = await rawDb
      .prepare(
        "SELECT pass_id, owner_user_hash, device_id, label, wrapped_readonly_app_key_b64u, is_revoked, expires_at FROM guest_passes WHERE token_hash = ?1"
      )
      .bind(tokenHash)
      .first();
    if (!gpRow || Number(gpRow.is_revoked || 0) === 1 || Number(gpRow.expires_at || 0) <= now) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_OR_EXPIRED_GUEST_PASS" },
        401
      );
    }
    const bindRes = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "UPDATE guest_passes SET device_id = ?1 WHERE pass_id = ?2 AND is_revoked = 0 AND expires_at > ?3 AND (device_id = '' OR device_id = ?1)"
        )
        .bind(deviceId, String(gpRow.pass_id), now),
    ]);
    if (Number(bindRes?.[0]?.meta?.changes ?? 0) !== 1) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "GUEST_PASS_BOUND_OTHER_DEVICE" },
        409
      );
    }
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: String(gpRow.owner_user_hash),
      did: deviceId,
      gp: String(gpRow.pass_id),
      exp: Number(gpRow.expires_at),
    });
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        pass_id: String(gpRow.pass_id),
        session_token: sessionToken,
        profile_id: "guest",
        is_guest: true,
        label: String(gpRow.label || ""),
        expires_at: Number(gpRow.expires_at),
        wrapped_readonly_app_key_b64u: String(gpRow.wrapped_readonly_app_key_b64u),
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 14b. Zero-Knowledge E2E Community Media Wishes Board (5.5)
  if (
    (method === "GET" || method === "POST") &&
    (pathname === "/api/wishes" || pathname === "/api/v1/wishes")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (method === "GET") {
      const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
      if (!caller) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
      }
      const filterStatus = String(url.searchParams.get("status") || "open").trim();
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const wishesRes =
        filterStatus === "all"
          ? await rawDb
              .prepare(
                "SELECT wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at FROM media_wishes ORDER BY created_at DESC LIMIT 100"
              )
              .all()
          : await rawDb
              .prepare(
                "SELECT wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at FROM media_wishes WHERE status = ?1 ORDER BY created_at DESC LIMIT 100"
              )
              .bind(filterStatus === "fulfilled" || filterStatus === "dismissed" ? filterStatus : "open")
              .all();
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: true, wishes: Array.isArray(wishesRes?.results) ? wishesRes.results : [] },
        200,
        { "Cache-Control": "private, no-store" }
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
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_WRITE_FORBIDDEN" }, 403);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "SHADOW_QUARANTINE" }, 403);
    }
    const encryptedWish = String(body?.encrypted_wish_b64u || "").trim();
    const keyVersion = Number(body?.key_version ?? caller.current_key_version ?? 1);
    if (
      !Number.isInteger(keyVersion) ||
      keyVersion < 1 ||
      typeof tpV14IsValidGcmEnvelopeB64u !== "function" ||
      !tpV14IsValidGcmEnvelopeB64u(encryptedWish, 1024, false)
    ) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_ENCRYPTED_WISH" }, 400);
    }
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 3600 * 1000;
    const rawWishId = String(body?.wish_id || "").trim();
    const wishId = rawWishId && tpV1IsValidSafeId(rawWishId) ? rawWishId : `w_${tpV1RandomHex(12)}`;

    const insRes = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO media_wishes (wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at) SELECT ?1, ?2, ?3, 'open', ?4, ?5, ?5 WHERE (SELECT COUNT(1) FROM media_wishes WHERE user_hash = ?2 AND status = 'open' AND created_at >= ?6) < 5"
        )
        .bind(wishId, caller.user_hash, keyVersion, encryptedWish, now, sevenDaysAgo),
    ]);
    if (Number(insRes?.[0]?.meta?.changes ?? 0) !== 1) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "WISH_WEEKLY_LIMIT_REACHED", max_open_wishes_per_week: 5 },
        429
      );
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      wish_id: wishId,
      status: "open",
      key_version: keyVersion,
      created_at: now,
    });
  }

  // 15. Hardened Bot-Chat-Bridge (POST /api/stream/request-chunk & /api/v1/stream/request-chunk)
  // Legacy raw-channel/message fallthrough is disabled (CONTRACT.md §5.1 #4 & §5.3 #1):
  // All delivery requests MUST pass through tpV14HandleRequestSlab
  // (5s device_revocations + slabs.role='data' + storage_channels.role='storage' AND is_active=1).
  if (
    method === "POST" &&
    (pathname === "/api/stream/request-chunk" ||
      pathname === "/api/v1/stream/request-chunk")
  ) {
    if (typeof tpV14HandleRequestSlab === "function") {
      return await tpV14HandleRequestSlab(request, url, env, ctx);
    }
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: false,
        error: "LEGACY_CHUNK_DELIVERY_FORBIDDEN",
        detail: "Slab-based delivery guard (slabs.role='data' & active storage channel) is mandatory.",
      },
      403
    );
  }

  return null;
}

const TP_V1_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const TP_V15_MAX_BOTS_PER_STORAGE_CHANNEL = 5;
const TP_V15_REPLICATION_MIN_PACE_MS = 3500;
let tpV1LastCleanupAtMs = 0;
let tpV15LastReplicationAtMs = 0;
let tpV15ReplicationFloodUntilMs = 0;

async function tpV15HandleTelegramFloodWait(resp, data, rawDb = null, botTarget = "") {
  const is429 = resp?.status === 429 || Number(data?.error_code || 0) === 429;
  if (!is429) return { isFlood: false, retryAfterMs: 0 };
  const retrySec = Math.max(2, Number(data?.parameters?.retry_after || 5) || 5);
  const cooldownMs = Math.ceil(retrySec * 1200) + 2000;
  const untilMs = Date.now() + cooldownMs;
  if (untilMs > tpV15ReplicationFloodUntilMs) {
    tpV15ReplicationFloodUntilMs = untilMs;
  }
  const cleanUser = tpV1NormalizeBotUsername(botTarget);
  if (rawDb && cleanUser) {
    try {
      await rawDb
        .prepare("UPDATE delivery_bots SET flood_until = ?1, updated_at = ?2 WHERE lower(bot_username) = ?3")
        .bind(untilMs, Date.now(), cleanUser)
        .run();
    } catch {}
  }
  return { isFlood: true, retryAfterMs: cooldownMs };
}

/**
 * V1.5 Zero-Knowledge X25519 Sealed-Box (CONTRACT §7.4):
 * Seals metadata in RAM with ephemeral X25519 + HKDF-SHA256 + AES-256-GCM against INGEST_X25519_PUBLIC_KEY.
 * Wire format: Base64URL(0x02 || eph_pub (32B) || iv (12B) || ciphertext || tag (16B)).
 */
async function tpV15SealAirlockPayload(ingestPubKeyB64u, payloadObj, airlockChatId, airlockMsgId) {
  if (!tpV1IsValidX25519PubKeyB64u(ingestPubKeyB64u)) {
    throw new Error("INVALID_INGEST_X25519_PUBLIC_KEY");
  }
  const peerPubBytes = tpV1B64uToBytes(ingestPubKeyB64u);
  const peerPubKey = await crypto.subtle.importKey(
    "raw",
    peerPubBytes,
    { name: "X25519" },
    false,
    []
  );
  const ephKp = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  const ephPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", ephKp.publicKey));
  const sharedBits = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "X25519", public: peerPubKey }, ephKp.privateKey, 256)
  );
  const hkdfKey = await crypto.subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
  sharedBits.fill(0);
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: ephPubRaw,
      info: tpV1Utf8Bytes("v1.5|airlock|seal"),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = tpV1Utf8Bytes(`v1.5|airlock|${String(airlockChatId)}|${String(airlockMsgId)}`);
  const plaintext = tpV1Utf8Bytes(JSON.stringify(payloadObj));
  const ctBuf = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, aesKey, plaintext)
  );
  plaintext.fill(0);
  const out = new Uint8Array(1 + 32 + 12 + ctBuf.byteLength);
  out[0] = 0x02;
  out.set(ephPubRaw, 1);
  out.set(iv, 33);
  out.set(ctBuf, 45);
  return tpV1BytesToB64u(out);
}

async function tpV15MaybeCaptureAirlockPost(channelPost, env) {
  const rawChatId = tpV1NormalizeStorageChannelId(channelPost?.chat?.id);
  const msgId = Number(channelPost?.message_id || 0);
  if (!rawChatId || !Number.isInteger(msgId) || msgId <= 0) return false;

  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) return false;

  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const chRow = await rawDb
    .prepare("SELECT channel_id FROM storage_channels WHERE channel_id = ?1 AND role = 'airlock' AND is_active = 1 LIMIT 1")
    .bind(rawChatId)
    .first()
    .catch(() => null);
  if (!chRow) return false;

  let ingestPubKey = String(env?.INGEST_X25519_PUBLIC_KEY || "").trim();
  if (!ingestPubKey) {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const meta = await rawDb
      .prepare("SELECT ingest_pub_key FROM system_meta WHERE id = 1")
      .first()
      .catch(() => null);
    ingestPubKey = String(meta?.ingest_pub_key || "").trim();
  }
  if (!tpV1IsValidX25519PubKeyB64u(ingestPubKey)) {
    return false;
  }

  const doc = channelPost.document || null;
  const vid = channelPost.video || null;
  const fileObj = vid || doc || null;
  const fileName = String(fileObj?.file_name || "").trim();
  const isSubtitle = Boolean(doc && /\.(srt|vtt|ass|ssa)$/i.test(fileName));
  const msgKind = isSubtitle ? "subtitle" : fileObj ? "media" : "context";

  const metaPayload = {
    msg_kind: msgKind,
    chat_id: rawChatId,
    message_id: msgId,
    file_name: fileName,
    text_or_caption: String(channelPost.caption || channelPost.text || ""),
    entities: Array.isArray(channelPost.caption_entities || channelPost.entities)
      ? channelPost.caption_entities || channelPost.entities
      : [],
    width: Number(vid?.width || 0),
    height: Number(vid?.height || 0),
    duration: Number(vid?.duration || 0),
    mime_type: String(fileObj?.mime_type || ""),
    file_size: Number(fileObj?.file_size || 0),
    file_unique_id: String(fileObj?.file_unique_id || ""),
    has_photo: Array.isArray(channelPost.photo) && channelPost.photo.length > 0,
  };

  const sealedB64u = await tpV15SealAirlockPayload(ingestPubKey, metaPayload, rawChatId, msgId);
  const now = Date.now();
  const rowId = `air_${tpV1BytesToHex(crypto.getRandomValues(new Uint8Array(10)))}`;
  const initialStatus = msgKind === "media" ? "pending_clone" : "ready_for_match";

  await d1BatchChunked(rawDb, [
    rawDb
      .prepare(
        "INSERT INTO community_ingest_queue (id, airlock_chat_id, airlock_msg_id, msg_kind, sealed_meta_b64u, status, target_replicas, replicated_refs_json, fail_count, last_error, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 3, '[]', 0, '', ?7, ?8) ON CONFLICT(airlock_chat_id, airlock_msg_id) DO UPDATE SET sealed_meta_b64u = excluded.sealed_meta_b64u, updated_at = excluded.updated_at"
      )
      .bind(rowId, rawChatId, msgId, msgKind, sealedB64u, initialStatus, now, now),
  ]);
  return true;
}

/**
 * V1.5 Paced Airlock Replicator (CONTRACT §7.4):
 * - 0 sleep/setTimeout loops! Processes at most 1 pending_clone item per call (>= 3.5s pacing).
 * - Clones via Telegram copyMessage (caption: "", independent copy without forward header) into active storage channels.
 * - Deletes intermediate airlock message via deleteMessage and marks status = 'ready_for_match'.
 */
async function tpV15RunAirlockReplicationStep(rawDb, env, options = {}) {
  const now = Date.now();
  if (now < tpV15ReplicationFloodUntilMs) {
    return {
      processed: false,
      reason: "TELEGRAM_FLOOD_WAIT_ACTIVE",
      retry_after_ms: tpV15ReplicationFloodUntilMs - now,
    };
  }
  if (!options?.bypassPacing && tpV15LastReplicationAtMs > 0 && now - tpV15LastReplicationAtMs < TP_V15_REPLICATION_MIN_PACE_MS) {
    return { processed: false, reason: "PACING_COOLDOWN" };
  }
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const item = await rawDb
    .prepare(
      "SELECT id, airlock_chat_id, airlock_msg_id, target_replicas, fail_count FROM community_ingest_queue WHERE status = 'pending_clone' ORDER BY created_at ASC LIMIT 1"
    )
    .first()
    .catch(() => null);
  if (!item) {
    return { processed: false, reason: "QUEUE_EMPTY" };
  }

  const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
  if (!botToken) {
    return { processed: false, reason: "BOT_TOKEN_MISSING", item_id: item.id };
  }

  const targetCount = Math.max(1, Math.min(3, Number(item.target_replicas || 3)));
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const chRes = await rawDb
    .prepare(
      "SELECT channel_id FROM storage_channels WHERE role = 'storage' AND is_active = 1 AND health_status = 'healthy' ORDER BY fail_count ASC, created_at ASC LIMIT ?1"
    )
    .bind(targetCount)
    .all()
    .catch(() => ({ results: [] }));
  const targetChannels = (chRes?.results || [])
    .map((r) => tpV1NormalizeStorageChannelId(r.channel_id))
    .filter(Boolean);
  if (targetChannels.length === 0) {
    return { processed: false, reason: "NO_ACTIVE_STORAGE_CHANNELS", item_id: item.id };
  }

  tpV15LastReplicationAtMs = now;
  const replicas = [];
  let lastErr = "";
  let hitFloodWait = false;
  for (const destCh of targetChannels) {
    try {
      const resp = await fetch(`https://api.telegram.org/bot${botToken}/copyMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: destCh,
          from_chat_id: item.airlock_chat_id,
          message_id: Number(item.airlock_msg_id),
          caption: "",
        }),
      });
      const data = await resp.json().catch(() => null);
      const floodRes = await tpV15HandleTelegramFloodWait(resp, data);
      if (floodRes.isFlood) {
        hitFloodWait = true;
        lastErr = `FLOOD_WAIT (${Math.ceil(floodRes.retryAfterMs / 1000)}s)`;
        break;
      }
      if (resp.ok && data?.ok && data?.result?.message_id) {
        replicas.push({
          channel_id: destCh,
          bot_api_msg_id: Number(data.result.message_id),
          tg_uri: `tg://${destCh}/${Number(data.result.message_id)}`,
        });
      } else {
        lastErr = String(data?.description || `HTTP_${resp.status}`).slice(0, 160);
      }
    } catch (e) {
      lastErr = String(e?.message || e || "COPY_FAILED").slice(0, 160);
    }
  }

  if (hitFloodWait && replicas.length === 0) {
    return {
      processed: false,
      item_id: item.id,
      reason: "TELEGRAM_FLOOD_WAIT_ACTIVE",
      retry_after_ms: Math.max(0, tpV15ReplicationFloodUntilMs - Date.now()),
    };
  }

  if (replicas.length > 0) {
    // Best-effort delete of intermediate airlock message so airlock stays clean
    try {
      await fetch(`https://api.telegram.org/bot${botToken}/deleteMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: item.airlock_chat_id,
          message_id: Number(item.airlock_msg_id),
        }),
      });
    } catch {}
    await d1BatchChunked(rawDb, [
      rawDb
        .prepare(
          "UPDATE community_ingest_queue SET status = 'ready_for_match', replicated_refs_json = ?1, last_error = '', updated_at = ?2 WHERE id = ?3"
        )
        .bind(JSON.stringify(replicas), Date.now(), item.id),
    ]);
    return { processed: true, item_id: item.id, status: "ready_for_match", replicas };
  }

  const nextFails = Number(item.fail_count || 0) + 1;
  const nextStatus = nextFails >= 5 ? "failed" : "pending_clone";
  await d1BatchChunked(rawDb, [
    rawDb
      .prepare(
        "UPDATE community_ingest_queue SET status = ?1, fail_count = ?2, last_error = ?3, updated_at = ?4 WHERE id = ?5"
      )
      .bind(nextStatus, nextFails, lastErr, Date.now(), item.id),
  ]);
  return { processed: false, item_id: item.id, status: nextStatus, fail_count: nextFails, error: lastErr };
}

async function tpV15EncryptBotTokenAtRest(env, botId, rawToken) {
  const ikm = tpV1Utf8Bytes(tpV1GetUserIdPepper(env));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const hkdfKey = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveKey"]);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: tpV1Utf8Bytes("v1.5|bot-token|" + botId) },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const ctBuf = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: tpV1Utf8Bytes("v1.5|bot-token|" + botId) },
      aesKey,
      tpV1Utf8Bytes(rawToken)
    )
  );
  const out = new Uint8Array(1 + 16 + 12 + ctBuf.byteLength);
  out[0] = 0x02;
  out.set(salt, 1);
  out.set(iv, 17);
  out.set(ctBuf, 29);
  return tpV1BytesToB64u(out);
}

/**
 * V1.5 (4.4) Federated Bot-to-Bot Mesh Envelope Verifier (CONTRACT §7.3):
 * Format: "TPMESH1.<seq>.<ts_sec>.<nonce>.<sha256_hex>.<ed25519_sig_b64u>"
 * Checks timestamp skew (±120s), verifies Ed25519 against ADMIN_ED25519_PUBLIC_KEY,
 * and consumes nonce atomically in admin_nonces to prevent replay loops.
 */
async function tpV15VerifyTpMeshEnvelope(rawText, env, rawDb) {
  const parts = String(rawText || "").trim().split(/\s+/)[0].split(".");
  if (parts.length !== 6 || parts[0] !== "TPMESH1") {
    return { ok: false, error: "INVALID_TPMESH_FORMAT" };
  }
  const seq = Number(parts[1]);
  const tsSec = Number(parts[2]);
  const nonce = String(parts[3] || "").trim();
  const shaHex = String(parts[4] || "").trim().toLowerCase();
  const sigB64u = String(parts[5] || "").trim();
  if (!Number.isInteger(seq) || seq <= 0 || !Number.isInteger(tsSec)) {
    return { ok: false, error: "INVALID_TPMESH_NUMBERS" };
  }
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(shaHex)) {
    return { ok: false, error: "INVALID_TPMESH_NONCE_OR_HASH" };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsSec) > 120) {
    return { ok: false, error: "TPMESH_TIMESTAMP_EXPIRED" };
  }
  const adminPub = tpV1NormalizeAdminPubKeyB64u(
    env?.ADMIN_ED25519_PUBLIC_KEY || env?.TELEPORT_ADMIN_PUBKEY || ""
  );
  if (!adminPub) return { ok: false, error: "ADMIN_PUBLIC_KEY_MISSING" };

  const signingInput = `TPMESH1.${seq}.${tsSec}.${nonce}.${shaHex}`;
  const sigValid = await tpV1VerifyEd25519B64u(adminPub, signingInput, sigB64u);
  if (!sigValid) {
    return { ok: false, error: "TPMESH_SIGNATURE_INVALID" };
  }
  const nonceKey = `mesh_${nonce}`;
  const nowMs = Date.now();
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await rawDb
      .prepare(
        "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, 'tpmesh', ?2, ?3)"
      )
      .bind(nonceKey, nowMs + 180000, nowMs)
      .run();
  } catch {
    return { ok: false, error: "TPMESH_NONCE_REPLAYED" };
  }
  return { ok: true, seq, ts_sec: tsSec, sha256: shaHex };
}

/**
 * V1.5 (4.4) Smart Round-Robin Delivery-Bot Selector with 429 flood_until bypass.
 */
async function tpV15SelectHealthyDeliveryBot(rawDb, channelId, excludeBotUsername = "") {
  const normCh = tpV1NormalizeStorageChannelId(channelId);
  const excl = tpV1NormalizeBotUsername(excludeBotUsername);
  const now = Date.now();
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const res = await rawDb
    .prepare(
      "SELECT bot_id, bot_username, zone, mode, peer_origin, accessible_channels_json, flood_until, last_used_at FROM delivery_bots WHERE is_active = 1 AND health_status = 'healthy' AND flood_until < ?1 ORDER BY last_used_at ASC, fail_count ASC LIMIT 20"
    )
    .bind(now)
    .all()
    .catch(() => ({ results: [] }));
  for (const row of res?.results || []) {
    const uname = tpV1NormalizeBotUsername(row.bot_username || "");
    if (excl && uname === excl) continue;
    let allowed = true;
    if (normCh) {
      try {
        const arr = JSON.parse(String(row.accessible_channels_json || "[]"));
        if (Array.isArray(arr) && arr.length > 0) {
          allowed = arr.some((c) => tpV1NormalizeStorageChannelId(c) === normCh);
        }
      } catch {}
    }
    if (!allowed) continue;
    try {
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare("UPDATE delivery_bots SET last_used_at = ?1, updated_at = ?2 WHERE bot_id = ?3")
          .bind(now, now, row.bot_id),
      ]);
    } catch {}
    return {
      bot_id: String(row.bot_id),
      bot_username: uname,
      zone: String(row.zone || "eu-central"),
      mode: String(row.mode || "delivery"),
      peer_origin: String(row.peer_origin || ""),
    };
  }
  return null;
}

async function tpV15IngestTpMeshDocument(env, rawDb, docObj, meshMeta) {
  const fileId = String(docObj?.file_id || "").trim();
  const declaredSize = Number(docObj?.file_size || 0);
  if (!fileId || (declaredSize > 0 && declaredSize > 131072)) {
    return { ingested: false, reason: "INVALID_DOCUMENT_SIZE_OR_ID" };
  }
  const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
  if (!botToken) {
    return { ingested: false, reason: "BOT_TOKEN_MISSING" };
  }
  const gfRes = await fetch(
    `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
    { method: "GET" }
  );
  const gfData = await gfRes.json().catch(() => null);
  const filePath = String(gfData?.result?.file_path || "").trim();
  if (!gfRes.ok || !gfData?.ok || !filePath) {
    return { ingested: false, reason: "GET_FILE_FAILED" };
  }
  const dlRes = await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`, {
    method: "GET",
  });
  if (!dlRes.ok) {
    return { ingested: false, reason: `DOWNLOAD_HTTP_${dlRes.status}` };
  }
  const rawBytes = new Uint8Array(await dlRes.arrayBuffer());
  if (rawBytes.byteLength === 0 || rawBytes.byteLength > 131072) {
    return { ingested: false, reason: "PAYLOAD_SIZE_OUT_OF_RANGE" };
  }
  const actualShaHex = tpV1BytesToHex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", rawBytes))
  );
  if (!tpV1TimingSafeEqualStr(actualShaHex, String(meshMeta?.sha256 || "").toLowerCase())) {
    return { ingested: false, reason: "SHA256_MISMATCH" };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(new TextDecoder().decode(rawBytes));
  } catch {
    return { ingested: false, reason: "INVALID_JSON_PAYLOAD" };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ingested: false, reason: "INVALID_PAYLOAD_OBJECT" };
  }

  const now = Date.now();
  const stmts = [];
  let maxRev = Math.max(0, Math.floor(Number(parsed.head_revision || 0) || 0));

  const catRows = Array.isArray(parsed.catalog_rows) ? parsed.catalog_rows.slice(0, 200) : [];
  for (const row of catRows) {
    const mediaId = String(row?.media_id || "").trim();
    const tmdbId = Math.floor(Number(row?.tmdb_id || 0) || 0);
    const mediaType = String(row?.media_type || "").trim();
    const revId = Math.floor(Number(row?.revision_id || 0) || 0);
    const keyVer = Math.floor(Number(row?.key_version || 1) || 1);
    const isDel = Number(row?.is_deleted ? 1 : 0);
    const delAt = Math.floor(Number(row?.deleted_at || 0) || 0);
    const encMeta = String(row?.encrypted_meta_b64u || "").trim();
    const updAt = Math.floor(Number(row?.updated_at || now) || now);
    if (!tpV1IsValidSafeId(mediaId) || tmdbId <= 0 || (mediaType !== "movie" && mediaType !== "tv") || revId <= 0) {
      continue;
    }
    if (!isDel && (typeof tpV14IsValidGcmEnvelopeB64u !== "function" || !tpV14IsValidGcmEnvelopeB64u(encMeta, 1024, false))) {
      continue;
    }
    if (revId > maxRev) maxRev = revId;
    stmts.push(
      rawDb
        .prepare(
          "INSERT INTO media_catalog (media_id, tmdb_id, media_type, revision_id, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) ON CONFLICT(media_id) DO UPDATE SET tmdb_id = excluded.tmdb_id, media_type = excluded.media_type, revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, deleted_at = excluded.deleted_at, encrypted_meta_b64u = excluded.encrypted_meta_b64u, updated_at = excluded.updated_at WHERE excluded.revision_id >= media_catalog.revision_id"
        )
        .bind(mediaId, tmdbId, mediaType, revId, keyVer, isDel, delAt, encMeta, updAt)
    );
  }

  const srcRows = Array.isArray(parsed.sources_rows) ? parsed.sources_rows.slice(0, 400) : [];
  for (const row of srcRows) {
    const mediaId = String(row?.media_id || "").trim();
    const tmdbId = Math.floor(Number(row?.tmdb_id || 0) || 0);
    const season = Math.max(0, Math.floor(Number(row?.season || 0) || 0));
    const episode = Math.max(0, Math.floor(Number(row?.episode || 0) || 0));
    const revId = Math.floor(Number(row?.revision_id || 0) || 0);
    const keyVer = Math.floor(Number(row?.key_version || 1) || 1);
    const isDel = Number(row?.is_deleted ? 1 : 0);
    const delAt = Math.floor(Number(row?.deleted_at || 0) || 0);
    const encSources = String(row?.encrypted_sources_b64u || "").trim();
    const updAt = Math.floor(Number(row?.updated_at || now) || now);
    if (!tpV1IsValidSafeId(mediaId) || tmdbId <= 0 || revId <= 0) {
      continue;
    }
    if (!isDel && (typeof tpV14IsValidGcmEnvelopeB64u !== "function" || !tpV14IsValidGcmEnvelopeB64u(encSources, 1024, false))) {
      continue;
    }
    if (revId > maxRev) maxRev = revId;
    stmts.push(
      rawDb
        .prepare(
          "INSERT INTO media_sources (media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT(media_id, season, episode) DO UPDATE SET tmdb_id = excluded.tmdb_id, revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, deleted_at = excluded.deleted_at, encrypted_sources_b64u = excluded.encrypted_sources_b64u, updated_at = excluded.updated_at WHERE excluded.revision_id >= media_sources.revision_id"
        )
        .bind(mediaId, tmdbId, season, episode, revId, keyVer, isDel, delAt, encSources, updAt)
    );
  }

  if (maxRev > 0) {
    stmts.push(
      rawDb
        .prepare("UPDATE system_meta SET catalog_revision_id = MAX(catalog_revision_id, ?1), updated_at = ?2 WHERE id = 1")
        .bind(maxRev, now)
    );
  }

  if (stmts.length > 0) {
    await d1BatchChunked(rawDb, stmts);
  }
  return { ingested: true, reason: "OK", applied: stmts.length, max_revision: maxRev };
}

async function tpV15RunSelfHealReplicationStep(rawDb, env, options = {}) {
  const now = Date.now();
  if (now < tpV15ReplicationFloodUntilMs) {
    return {
      processed: false,
      reason: "TELEGRAM_FLOOD_WAIT_ACTIVE",
      retry_after_ms: tpV15ReplicationFloodUntilMs - now,
    };
  }
  if (!options?.bypassPacing && tpV15LastReplicationAtMs > 0 && now - tpV15LastReplicationAtMs < TP_V15_REPLICATION_MIN_PACE_MS) {
    return { processed: false, reason: "PACING_COOLDOWN" };
  }
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const job = await rawDb
    .prepare(
      "SELECT job_id, source_channel_id, source_msg_id, target_channel_id, media_id, fail_count FROM replication_jobs WHERE status = 'pending' ORDER BY created_at ASC LIMIT 1"
    )
    .first()
    .catch(() => null);
  if (!job) {
    return { processed: false, reason: "NO_PENDING_REPLICATION_JOBS" };
  }

  const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
  if (!botToken) {
    return { processed: false, reason: "BOT_TOKEN_MISSING", job_id: job.job_id };
  }

  tpV15LastReplicationAtMs = now;
  let lastErr = "";
  let newMsgId = 0;
  let hitFloodWait = false;
  try {
    const resp = await fetch(`https://api.telegram.org/bot${botToken}/copyMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: job.target_channel_id,
        from_chat_id: job.source_channel_id,
        message_id: Number(job.source_msg_id),
        caption: "",
      }),
    });
    const data = await resp.json().catch(() => null);
    const floodRes = await tpV15HandleTelegramFloodWait(resp, data);
    if (floodRes.isFlood) {
      hitFloodWait = true;
      lastErr = `FLOOD_WAIT (${Math.ceil(floodRes.retryAfterMs / 1000)}s)`;
    } else if (resp.ok && data?.ok && data?.result?.message_id) {
      newMsgId = Number(data.result.message_id);
    } else {
      lastErr = String(data?.description || `HTTP_${resp.status}`).slice(0, 160);
    }
  } catch (e) {
    lastErr = String(e?.message || "COPY_FAILED").slice(0, 160);
  }

  if (hitFloodWait) {
    return {
      processed: false,
      job_id: job.job_id,
      reason: "TELEGRAM_FLOOD_WAIT_ACTIVE",
      retry_after_ms: Math.max(0, tpV15ReplicationFloodUntilMs - Date.now()),
    };
  }

  if (newMsgId > 0) {
    await d1BatchChunked(rawDb, [
      rawDb
        .prepare("UPDATE replication_jobs SET status = 'done', last_error = '', updated_at = ?1 WHERE job_id = ?2")
        .bind(Date.now(), job.job_id),
    ]);
    return {
      processed: true,
      job_id: job.job_id,
      status: "done",
      target_channel_id: job.target_channel_id,
      replicated_msg_id: newMsgId,
    };
  }

  const nextFails = Number(job.fail_count || 0) + 1;
  const nextStatus = nextFails >= 5 ? "failed" : "pending";
  await d1BatchChunked(rawDb, [
    rawDb
      .prepare("UPDATE replication_jobs SET status = ?1, fail_count = ?2, last_error = ?3, updated_at = ?4 WHERE job_id = ?5")
      .bind(nextStatus, nextFails, lastErr, Date.now(), job.job_id),
  ]);
  return {
    processed: false,
    job_id: job.job_id,
    status: nextStatus,
    fail_count: nextFails,
    error: lastErr,
  };
}

async function tpV2RedeemInviteToken(rawDb, env, rawParam, tgUserId) {
  const token = String(rawParam || "").trim();
  if (!/^inv_[A-Za-z0-9_-]{32}$/.test(token)) {
    return { ok: false, reason: "INVALID_INVITE_FORMAT" };
  }
  const cleanTgId = String(tgUserId || "").trim();
  if (!/^\d{1,20}$/.test(cleanTgId)) {
    return { ok: false, reason: "INVALID_TG_ID" };
  }
  const tokenHash = await tpV1Sha256Hex(token);
  const now = Date.now();
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const updRes = await rawDb
    .prepare(
      "UPDATE invite_tokens SET used_count = used_count + 1 WHERE token_hash = ?1 AND is_revoked = 0 AND expires_at > ?2 AND used_count < max_uses"
    )
    .bind(tokenHash, now)
    .run();
  if (Number(updRes?.meta?.changes || 0) !== 1) {
    return { ok: false, reason: "INVITE_EXHAUSTED_OR_REVOKED" };
  }
  const userHash = await tpV1ComputeUserHash(env, cleanTgId);
  await d1BatchChunked(rawDb, [
    rawDb
      .prepare(
        "INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?1, 'member', 'active', ?2, ?2) ON CONFLICT(user_hash) DO NOTHING"
      )
      .bind(userHash, now),
  ]);
  return { ok: true, user_hash: userHash, token_hash: tokenHash };
}

async function runTeleportV1ScheduledTick(event, env, ctx) {
  void event;
  void ctx;
  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) return;

  // 1. V1.5 Paced Airlock + Self-Heal Replication (at most 1 step per cron tick, 0 sleep, fast exit when empty)
  try {
    const airlockRes = await tpV15RunAirlockReplicationStep(rawDb, env);
    if (!airlockRes?.processed && airlockRes?.reason === "QUEUE_EMPTY") {
      await tpV15RunSelfHealReplicationStep(rawDb, env);
    }
  } catch {}

  // 2. Daily D1 hygiene cleanup (24h throttled)
  const now = Date.now();
  if (tpV1LastCleanupAtMs > 0 && now - tpV1LastCleanupAtMs < TP_V1_CLEANUP_INTERVAL_MS) {
    return;
  }
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const meta = await rawDb
      .prepare("SELECT last_cleanup_at FROM system_meta WHERE id = 1")
      .first();
    const persistedLast = Number(meta?.last_cleanup_at || 0);
    if (persistedLast > 0 && now - persistedLast < TP_V1_CLEANUP_INTERVAL_MS) {
      tpV1LastCleanupAtMs = persistedLast;
      return;
    }
  } catch {}
  try {
    await d1BatchChunked(rawDb, [
      rawDb
        .prepare("DELETE FROM pairing_sessions WHERE expires_at < ?1")
        .bind(now - 60000),
      rawDb
        .prepare("DELETE FROM admin_nonces WHERE expires_at < ?1")
        .bind(now),
      rawDb
        .prepare("DELETE FROM user_state_idempotency WHERE expires_at < ?1")
        .bind(now),
      rawDb
        .prepare("DELETE FROM active_delivery_chunks WHERE last_used_at < ?1")
        .bind(now - TP_V1_DELIVERY_TTL_MS),
      rawDb
        .prepare("UPDATE system_meta SET last_cleanup_at = ?1 WHERE id = 1")
        .bind(now),
    ]);
    tpV1LastCleanupAtMs = now;
  } catch {}
}
