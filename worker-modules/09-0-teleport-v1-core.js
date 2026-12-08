// @DEPARTMENT: 09-tma-api-worker-export | 9. TMA Backend-API Router, Series-Health & Worker-Export
// @ANCHOR: TMA_BACKEND_API

const TP_V1_CORS_ALLOW_HEADERS =
  "Content-Type, Authorization, X-Telegram-Init-Data, X-Teleport-Session, X-Device-Id, X-Admin-Timestamp, X-Admin-Nonce, X-Admin-Signature, X-Health-Secret, X-Teleport-Health-Secret, If-None-Match, X-Idempotency-Key";
const TP_V1_CORS_EXPOSE_HEADERS = "Date, Retry-After, ETag";
const TP_V1_BASE32_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TP_V1_PAIRING_TTL_MS = 120 * 1000;
const TP_V1_CHALLENGE_TTL_MS = 60 * 1000;
const TP_V1_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const TP_V1_MAX_ACTIVE_DEVICES = 4;
const TP_V1_MAX_REVOCATIONS_30D = 2;
const TP_V1_THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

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

function tpV1TimingSafeEqualStr(a, b) {
  const sa = String(a ?? "");
  const sb = String(b ?? "");
  const ba = tpV1Utf8Bytes(sa);
  const bb = tpV1Utf8Bytes(sb);
  const len = Math.max(ba.byteLength, bb.byteLength);
  let diff = ba.byteLength ^ bb.byteLength;
  for (let i = 0; i < len; i++) {
    diff |= (ba[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0 && sa.length > 0;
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

function tpV1ResolveCorsOrigin(request, url, env) {
  const reqOrigin = String(request.headers.get("Origin") || "").trim();
  if (!reqOrigin) return url.origin || "*";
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
  if (allowedList.includes("*") || allowedList.includes(reqOrigin)) {
    return reqOrigin;
  }
  try {
    const parsed = new URL(reqOrigin);
    if (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname.endsWith(".telegram.org") ||
      parsed.hostname.endsWith(".teleport.edge") ||
      parsed.hostname.endsWith(".workers.dev") ||
      parsed.hostname.endsWith(".pages.dev")
    ) {
      return reqOrigin;
    }
  } catch {}
  return allowedList.length === 0 ? reqOrigin : "";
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

function tpV1GetSessionSecret(env) {
  return String(
    env?.TELEPORT_SESSION_SECRET ||
      env?.USER_ID_PEPPER ||
      env?.BOT_TOKEN ||
      env?.TELEGRAM_BOT_TOKEN ||
      "tp_v1_fallback_isolate_secret"
  );
}

function tpV1GetUserIdPepper(env) {
  return String(
    env?.USER_ID_PEPPER ||
      env?.TELEPORT_USER_PEPPER ||
      env?.BOT_TOKEN ||
      env?.TELEGRAM_BOT_TOKEN ||
      "tp_v1_default_user_pepper"
  );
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

async function tpV1VerifyTelegramInitData(initDataRaw, botToken) {
  const raw = String(initDataRaw || "").trim();
  const token = String(botToken || "").trim();
  if (!raw || !token) return null;
  try {
    const params = new URLSearchParams(raw);
    const hash = String(params.get("hash") || "")
      .trim()
      .toLowerCase();
    const authDateSec = Number(params.get("auth_date") || 0);
    if (!hash || !Number.isFinite(authDateSec) || authDateSec <= 0) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec - authDateSec > 86400 || authDateSec > nowSec + 300) return null;
    const pairs = [];
    for (const [k, v] of params.entries()) {
      if (k === "hash") continue;
      pairs.push(`${k}=${v}`);
    }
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
    if (!user || !user.id) return null;
    return {
      telegramId: String(user.id),
      username: String(user.username || ""),
      firstName: String(user.first_name || ""),
      authDateSec,
    };
  } catch {
    return null;
  }
}

function tpV1CheckIpRateLimit(request, bucketKey, maxHits = 12, windowMs = 60000) {
  const ip =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For") ||
    "0.0.0.0";
  const key = `${bucketKey}:${ip}`;
  const now = Date.now();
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

async function tpV1ResolveAuthenticatedCaller(request, env, rawDb, bodyObj = null) {
  const authHeader = String(request.headers.get("Authorization") || "").trim();
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const sessionHeader = String(
    request.headers.get("X-Teleport-Session") || bearerToken || bodyObj?.session_token || ""
  ).trim();
  if (sessionHeader) {
    const tok = await tpV1VerifyToken(env, "tp1s", sessionHeader);
    if (tok && tok.uh) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const row = await rawDb
        .prepare(
          "SELECT u.user_hash, u.role, u.status, m.current_key_version, m.min_write_key_version, m.db_epoch_id FROM allowed_users u LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1"
        )
        .bind(String(tok.uh))
        .first();
      if (row && row.status === "active") {
        return {
          user_hash: String(row.user_hash),
          role: String(row.role || "member"),
          status: String(row.status),
          device_id: String(tok.did || request.headers.get("X-Device-Id") || ""),
          current_key_version: Number(row.current_key_version || 1),
          min_write_key_version: Number(row.min_write_key_version || 1),
          db_epoch_id: String(row.db_epoch_id || ""),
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
  const botToken = env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "";
  if (initDataRaw && botToken) {
    const verifiedTg = await tpV1VerifyTelegramInitData(initDataRaw, botToken);
    if (verifiedTg) {
      const userHash = await tpV1ComputeUserHash(env, verifiedTg.telegramId);
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const row = await rawDb
        .prepare(
          "SELECT u.user_hash, u.role, u.status, m.current_key_version, m.min_write_key_version, m.db_epoch_id FROM allowed_users u LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1"
        )
        .bind(userHash)
        .first();
      if (row && row.status === "active") {
        return {
          user_hash: String(row.user_hash),
          role: String(row.role || "member"),
          status: String(row.status),
          device_id: String(request.headers.get("X-Device-Id") || bodyObj?.device_id || ""),
          current_key_version: Number(row.current_key_version || 1),
          min_write_key_version: Number(row.min_write_key_version || 1),
          db_epoch_id: String(row.db_epoch_id || ""),
        };
      }
    }
  }
  return null;
}

async function tpV1VerifyAdminEd25519Gate(request, url, env, rawDb, rawBodyBytes) {
  const tsHeader = String(request.headers.get("X-Admin-Timestamp") || "").trim();
  const nonceHeader = String(request.headers.get("X-Admin-Nonce") || "").trim();
  const sigHeader = String(request.headers.get("X-Admin-Signature") || "").trim();
  if (!tsHeader || !nonceHeader || !sigHeader) {
    return { ok: false, status: 401, error: "ADMIN_HEADERS_MISSING" };
  }
  const tsMs = Number(tsHeader);
  const now = Date.now();
  if (!Number.isFinite(tsMs) || Math.abs(now - tsMs) > 60000) {
    return { ok: false, status: 401, error: "ADMIN_TIMESTAMP_OUT_OF_WINDOW" };
  }
  let adminPubKey = String(
    env?.ADMIN_ED25519_PUBLIC_KEY || env?.TELEPORT_ADMIN_PUBKEY || ""
  ).trim();
  if (!adminPubKey && rawDb) {
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const meta = await rawDb
        .prepare("SELECT ingest_pub_key FROM system_meta WHERE id = 1")
        .first();
      adminPubKey = String(meta?.ingest_pub_key || "").trim();
    } catch {}
  }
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
  const sigValid = await tpV1VerifyEd25519B64u(adminPubKey, canonicalMessage, sigHeader);
  if (!sigValid) {
    return { ok: false, status: 403, error: "ADMIN_SIGNATURE_INVALID" };
  }
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await rawDb
      .prepare(
        "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, 'admin', ?2, ?3)"
      )
      .bind(nonceHeader, now + 300000, now)
      .run();
  } catch {
    return { ok: false, status: 409, error: "ADMIN_NONCE_REPLAYED" };
  }
  return { ok: true };
}

async function handleTeleportV1CoreRequest(request, url, env, ctx) {
  void ctx;
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  // Webhook Clone Guard: never consume the original request body on POST / or POST /webhook
  if (method === "POST" && (pathname === "/" || pathname === "/webhook")) {
    try {
      const clonedPayload = await request.clone().json();
      void clonedPayload;
    } catch {}
    return null;
  }

  const isTeleportRoute =
    pathname === "/health" ||
    pathname === "/api/auth/tma-session" ||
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

    if (expectedSecret && !tpV1TimingSafeEqualStr(providedSecret, expectedSecret)) {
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
    } catch (err) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          status: "degraded",
          d1: "error",
          message: String(err?.message || err),
          server_time_ms: Date.now(),
        },
        503
      );
    }
  }

  // 3. TestRunnerModal stub: GET /api/v1/items
  if (method === "GET" && pathname === "/api/v1/items") {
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
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    let body = {};
    try {
      body = await request.json();
    } catch {}
    const initDataRaw = String(
      request.headers.get("X-Telegram-Init-Data") ||
        body?.initData ||
        body?.init_data ||
        ""
    ).trim();
    const botToken = env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "";
    const verifiedTg = await tpV1VerifyTelegramInitData(initDataRaw, botToken);
    if (!verifiedTg) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" },
        401
      );
    }

    const userHash = await tpV1ComputeUserHash(env, verifiedTg.telegramId);
    const now = Date.now();
    const adminIds = String(env?.ADMIN_ID || env?.OWNER_ID || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (adminIds.includes(verifiedTg.telegramId)) {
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

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT u.user_hash, u.role, u.status, m.db_epoch_id, m.current_key_version, m.min_write_key_version, (SELECT COUNT(1) FROM user_devices d WHERE d.user_hash = u.user_hash AND d.revoked_at IS NULL) AS active_device_count, (SELECT COUNT(1) FROM key_envelopes k WHERE k.user_hash = u.user_hash AND k.key_version = COALESCE(m.current_key_version, 1) AND k.status = 'active') AS active_key_count FROM allowed_users u LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1"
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
    const activeKeys = Number(row.active_key_count || 0);
    const needsBootstrap =
      activeDevices === 0 || (row.role === "admin" && activeKeys === 0);
    const expiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: userHash,
      role: row.role,
      did: String(body?.device_id || ""),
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
      needs_bootstrap: needsBootstrap,
    });
  }

  // 5. Day-0 First-Device & Admin Bootstrap (POST /api/v1/auth/bootstrap-device)
  if (method === "POST" && pathname === "/api/v1/auth/bootstrap-device") {
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    let body = {};
    try {
      body = await request.json();
    } catch {}
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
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

    const bindMsg = `TP_ENC_BIND:${deviceId}:${encPubKey}`;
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

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const counts = await rawDb
      .prepare(
        "SELECT (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL) AS dev_cnt, (SELECT COUNT(1) FROM key_envelopes) AS env_cnt"
      )
      .bind(caller.user_hash)
      .first();

    const activeDevs = Number(counts?.dev_cnt || 0);
    const totalEnvs = Number(counts?.env_cnt || 0);
    if (activeDevs > 0 && !(caller.role === "admin" && totalEnvs === 0)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "BOOTSTRAP_ALREADY_COMPLETED" },
        409
      );
    }

    const now = Date.now();
    const stmts = [
      rawDb
        .prepare(
          "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, revoked_at, last_seen_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, ?9) ON CONFLICT(user_hash, device_id) DO UPDATE SET platform = excluded.platform, device_name = excluded.device_name, device_pubkey_b64u = excluded.device_pubkey_b64u, enc_pub_key = excluded.enc_pub_key, enc_key_sig_b64u = excluded.enc_key_sig_b64u, wrapped_user_key_b64u = excluded.wrapped_user_key_b64u, revoked_at = NULL, last_seen_at = excluded.last_seen_at"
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
          now
        ),
    ];

    if (caller.role === "admin" && totalEnvs === 0 && wrappedAppKey) {
      stmts.push(
        rawDb
          .prepare(
            "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) VALUES (?1, ?2, 1, 'active', ?3, ?4, ?4) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = 'active', wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
          )
          .bind(caller.user_hash, deviceId, wrappedAppKey, now)
      );
    }

    await d1BatchChunked(rawDb, stmts);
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
    let body = {};
    try {
      body = await request.json();
    } catch {}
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
      ttl_sec: 120,
    });
  }

  if (method === "POST" && pathname === "/api/v1/pairing/lookup") {
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    let body = {};
    try {
      body = await request.json();
    } catch {}
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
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
    if (session.status !== "pending" && session.user_hash !== caller.user_hash) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_SESSION_CLAIMED" },
        409
      );
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await rawDb
      .prepare(
        "UPDATE pairing_sessions SET phone_enc_pub_key = ?1, user_hash = ?2, status = 'sas_ready' WHERE pairing_code = ?3"
      )
      .bind(phoneEncPubKey, caller.user_hash, pairingCode)
      .run();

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
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    let body = {};
    try {
      body = await request.json();
    } catch {}
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }

    const pairingCode = String(body?.pairing_code || "")
      .trim()
      .toUpperCase();
    const wrappedUserKey = String(body?.wrapped_user_key_b64u || "").trim();
    let wrappedAppKeysMap = {};
    if (body?.wrapped_app_keys && typeof body.wrapped_app_keys === "object") {
      wrappedAppKeysMap = body.wrapped_app_keys;
    } else if (typeof body?.wrapped_app_keys_b64u === "string" && body.wrapped_app_keys_b64u) {
      try {
        const parsed = JSON.parse(body.wrapped_app_keys_b64u);
        if (parsed && typeof parsed === "object") wrappedAppKeysMap = parsed;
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
    if (Number(quotaRow?.recent_revocations || 0) > TP_V1_MAX_REVOCATIONS_30D) {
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

    const stmts = [
      rawDb
        .prepare(
          "UPDATE pairing_sessions SET wrapped_app_keys_b64u = ?1, wrapped_user_key_b64u = ?2, status = 'approved' WHERE pairing_code = ?3"
        )
        .bind(wrappedAppKeysJson, wrappedUserKey, pairingCode),
      rawDb
        .prepare(
          "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, revoked_at, last_seen_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, ?9) ON CONFLICT(user_hash, device_id) DO UPDATE SET platform = excluded.platform, device_name = excluded.device_name, device_pubkey_b64u = excluded.device_pubkey_b64u, enc_pub_key = excluded.enc_pub_key, enc_key_sig_b64u = excluded.enc_key_sig_b64u, wrapped_user_key_b64u = excluded.wrapped_user_key_b64u, revoked_at = NULL, last_seen_at = excluded.last_seen_at"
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
          now
        ),
    ];

    for (const [verStr, wrappedKey] of Object.entries(normalizedMap)) {
      stmts.push(
        rawDb
          .prepare(
            "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) VALUES (?1, ?2, ?3, 'active', ?4, ?5, ?5) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = 'active', wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
          )
          .bind(caller.user_hash, session.device_id, Number(verStr), wrappedKey, now)
      );
    }

    await d1BatchChunked(rawDb, stmts);
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      status: "approved",
      pairing_code: pairingCode,
      device_id: session.device_id,
      user_hash: caller.user_hash,
    });
  }

  if ((method === "POST" || method === "GET") && pathname === "/api/v1/pairing/poll") {
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    let body = {};
    if (method === "POST") {
      try {
        body = await request.json();
      } catch {}
    }
    const pairingCode = String(
      body?.pairing_code || url.searchParams.get("pairing_code") || ""
    )
      .trim()
      .toUpperCase();
    const deviceId = String(
      body?.device_id || url.searchParams.get("device_id") || ""
    ).trim();

    if (!pairingCode || !deviceId) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_POLL_FIELDS_MISSING" },
        400
      );
    }

    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const session = await rawDb
      .prepare(
        "SELECT p.*, m.current_key_version FROM pairing_sessions p LEFT JOIN system_meta m ON m.id = 1 WHERE p.pairing_code = ?1"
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

    // status === 'approved' -> deliver once & wipe sensitive fields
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
    await rawDb
      .prepare(
        "UPDATE pairing_sessions SET wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', status = 'expired' WHERE pairing_code = ?1"
      )
      .bind(pairingCode)
      .run();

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
    let body = {};
    try {
      body = await request.json();
    } catch {}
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
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    let body = {};
    try {
      body = await request.json();
    } catch {}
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

    if (!row || row.status !== "active" || row.revoked_at !== null) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_OR_USER_REVOKED" },
        403
      );
    }

    const challengeMsg = `TELEPORT_V1_APK_AUTH:${challengeToken}`;
    const validSig = await tpV1VerifyEd25519B64u(
      row.device_pubkey_b64u,
      challengeMsg,
      signatureB64u
    );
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
      current_key_version: Number(row.current_key_version || 1),
      min_write_key_version: Number(row.min_write_key_version || 1),
      wrapped_user_key_b64u: row.wrapped_user_key_b64u,
      wrapped_app_key_b64u: row.wrapped_app_key_b64u || "",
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
      max_active_devices: TP_V1_MAX_ACTIVE_DEVICES,
      revocations_last_30d: recentRevocations,
      max_revocations_30d: TP_V1_MAX_REVOCATIONS_30D,
      devices,
    });
  }

  if (
    (method === "POST" || method === "DELETE") &&
    pathname === "/api/v1/devices/remove"
  ) {
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    let body = {};
    try {
      body = await request.json();
    } catch {}
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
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

    await d1BatchChunked(rawDb, [
      rawDb
        .prepare(
          "UPDATE user_devices SET revoked_at = ?1 WHERE user_hash = ?2 AND device_id = ?3 AND revoked_at IS NULL"
        )
        .bind(now, caller.user_hash, targetDeviceId),
      rawDb
        .prepare("DELETE FROM key_envelopes WHERE user_hash = ?1 AND device_id = ?2")
        .bind(caller.user_hash, targetDeviceId),
    ]);

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      device_id: targetDeviceId,
      revoked_at: now,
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

  // 9. Admin Ed25519 Gate, Member Grant & 2-Phase Key Rotation
  if (pathname.startsWith("/api/v1/admin/")) {
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const rawBodyBuf =
      method === "GET" || method === "HEAD"
        ? new Uint8Array(0)
        : new Uint8Array(await request.arrayBuffer());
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
      } catch {}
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
          "SELECT u.user_hash, u.role, u.status, d.device_id, d.platform, d.device_name, d.device_pubkey_b64u, d.enc_pub_key, d.enc_key_sig_b64u, d.last_seen_at, (SELECT COUNT(1) FROM key_envelopes k WHERE k.user_hash = u.user_hash AND (k.device_id = d.device_id OR k.device_id = '*') AND k.key_version = ?1 AND k.status = 'active') AS has_current_key FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.revoked_at IS NULL WHERE u.status = 'active' ORDER BY u.created_at ASC"
        )
        .bind(currentKeyVer)
        .all();

      const usersMap = new Map();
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
          usersMap.get(r.user_hash).devices.push({
            device_id: r.device_id,
            platform: r.platform,
            device_name: r.device_name || "",
            device_pubkey_b64u: r.device_pubkey_b64u,
            enc_pub_key: r.enc_pub_key || "",
            enc_key_sig_b64u: r.enc_key_sig_b64u || "",
            last_seen_at: Number(r.last_seen_at || 0),
            missing_current_key: Number(r.has_current_key || 0) === 0,
          });
        }
      }

      return tpV1JsonResponse(request, url, env, {
        ok: true,
        current_key_version: currentKeyVer,
        min_write_key_version: Number(meta?.min_write_key_version || 1),
        db_epoch_id: meta?.db_epoch_id || "",
        users: Array.from(usersMap.values()),
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/users") {
      let userHash = String(body?.user_hash || "").trim();
      if (!userHash && body?.telegram_id) {
        userHash = await tpV1ComputeUserHash(env, String(body.telegram_id));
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
            "INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(user_hash) DO UPDATE SET role = excluded.role, status = excluded.status, updated_at = excluded.updated_at"
          )
          .bind(userHash, role, status, now),
      ];
      if (status === "revoked") {
        stmts.push(
          rawDb
            .prepare(
              "UPDATE user_devices SET revoked_at = ?1 WHERE user_hash = ?2 AND revoked_at IS NULL"
            )
            .bind(now, userHash),
          rawDb.prepare("DELETE FROM key_envelopes WHERE user_hash = ?1").bind(userHash)
        );
      }
      await d1BatchChunked(rawDb, stmts);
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
        const did = String(item?.device_id || "*").trim();
        const kv = Number(item?.key_version || 1);
        const wrapped = String(item?.wrapped_app_key_b64u || "").trim();
        const st = item?.status === "staged" ? "staged" : "active";
        if (!uh || !wrapped || !Number.isInteger(kv) || kv <= 0) continue;
        stmts.push(
          rawDb
            .prepare(
              "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = excluded.status, wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
            )
            .bind(uh, did, kv, st, wrapped, now)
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
          const did = String(item?.device_id || "*").trim();
          const wrapped = String(item?.wrapped_app_key_b64u || "").trim();
          if (!uh || !wrapped) continue;
          stmts.push(
            rawDb
              .prepare(
                "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) VALUES (?1, ?2, ?3, 'staged', ?4, ?5, ?5) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = 'staged', wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
              )
              .bind(uh, did, targetKeyVersion, wrapped, now)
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
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const missingRow = await rawDb
          .prepare(
            "SELECT COUNT(1) AS missing_cnt FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash WHERE u.status = 'active' AND d.revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM key_envelopes k WHERE k.user_hash = d.user_hash AND (k.device_id = d.device_id OR k.device_id = '*') AND k.key_version = ?1)"
          )
          .bind(targetKeyVersion)
          .first();

        const missingCount = Number(missingRow?.missing_cnt || 0);
        if (missingCount > 0 && !body?.force) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            {
              ok: false,
              error: "INCOMPLETE_STAGED_ENVELOPES",
              missing_device_envelopes: missingCount,
            },
            409
          );
        }

        const minWriteVersion = Number(
          body?.min_write_key_version || targetKeyVersion
        );
        await d1BatchChunked(rawDb, [
          rawDb
            .prepare(
              "UPDATE key_envelopes SET status = 'active', updated_at = ?1 WHERE key_version = ?2"
            )
            .bind(now, targetKeyVersion),
          rawDb
            .prepare(
              "UPDATE system_meta SET current_key_version = ?1, min_write_key_version = ?2, updated_at = ?3 WHERE id = 1"
            )
            .bind(targetKeyVersion, minWriteVersion, now),
        ]);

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
  }

  return null;
}

async function runTeleportV1ScheduledTick(event, env, ctx) {
  void event;
  void ctx;
  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) return;
  const now = Date.now();
  try {
    await d1BatchChunked(rawDb, [
      rawDb
        .prepare("DELETE FROM pairing_sessions WHERE expires_at < ?1")
        .bind(now - 60000),
      rawDb
        .prepare("DELETE FROM admin_nonces WHERE expires_at < ?1")
        .bind(now),
      rawDb
        .prepare("DELETE FROM active_delivery_chunks WHERE last_used_at < ?1")
        .bind(now - 7 * 24 * 60 * 60 * 1000),
    ]);
  } catch {}
}
