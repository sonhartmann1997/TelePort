  // @DEPARTMENT: 08-tma-netflix-frontend | 8. TelePort Mini-App (TMA) Frontend & Auth-Crypto
  // @ANCHOR: TMA_ROUTES
  // @ANCHOR: TMA_AUTH_SECURITY
  // ============================================================================
  // NETFLIX-STYLE TELEGRAM MINI APP (TMA) API, SECURITY & FRONTEND ROUTER
  // - HMAC-SHA256 Telegram initData Validierung (Web Crypto API)
  // - Automatische User-Registrierung beim 1. Besuch in D1 (users)
  // - Account-Absicherung (Username + PBKDF2-Passwort) für Login ohne initData
  // - Strikter Gast-Modus ohne initData & ohne Account (kein Speicher, kein ID-Zugriff)
  // - Admin-Panel (VIP-Status Toggle & Film/Serien CRUD in D1)
  // ============================================================================
  function buildTmaCorsHeaders(request = null, env = null, selfOrigin = "") {
    const allowedOrigins = new Set();
    const addOrigin = (raw) => {
      const s = String(raw || "").trim();
      if (!s) return;
      try {
        const u = new URL(s.startsWith("http") ? s : `https://${s}`);
        if (u.origin && u.origin !== "null") allowedOrigins.add(u.origin);
      } catch (_e) {}
    };
    addOrigin(selfOrigin);
    addOrigin(env?.WEBAPP_URL);
    addOrigin(env?.WEBHOOK_URL);
    allowedOrigins.add("https://appassets.androidplatform.net");
    if (env?.ALLOWED_ORIGINS) {
      String(env.ALLOWED_ORIGINS).split(",").forEach(addOrigin);
    }
    const reqOrigin = request && request.headers ? String(request.headers.get("Origin") || "").trim() : "";
    const headers = {
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Telegram-Init-Data, X-Telegram-Launch-Token, X-Tma-Settings, X-Teleport-Session, X-Device-Id",
      "Access-Control-Expose-Headers": "Date, Retry-After, ETag, X-DB-Epoch-Id",
      "Vary": "Origin",
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
    };
    if (reqOrigin && allowedOrigins.has(reqOrigin)) {
      headers["Access-Control-Allow-Origin"] = reqOrigin;
    }
    return headers;
  }

  function bytesToHex(bytes) {
    return Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, "0")).join("");
  }

  function hexToBytes(hex) {
    const clean = String(hex || "").trim();
    if (!clean || clean.length % 2 !== 0) return new Uint8Array(0);
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < clean.length; i += 2) {
      out[i / 2] = parseInt(clean.slice(i, i + 2), 16) || 0;
    }
    return out;
  }

  function timingSafeEqualStr(a, b) {
    const strA = String(a ?? "");
    const strB = String(b ?? "");
    const enc = new TextEncoder();
    const ba = enc.encode(strA);
    const bb = enc.encode(strB);
    const len = Math.max(ba.byteLength, bb.byteLength);
    let diff = ba.byteLength ^ bb.byteLength;
    for (let i = 0; i < len; i++) {
      diff |= (ba[i] || 0) ^ (bb[i] || 0);
    }
    return diff === 0 && strA.length > 0;
  }

  async function computeCustomBotWebhookSecret(env, botToken) {
    const cleanToken = String(botToken || "").trim();
    if (!cleanToken) return "";
    const enc = new TextEncoder();
    const signingSecret = await getSessionSigningSecret(env);
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(signingSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(`custom-wh-v1:${cleanToken}`));
    return bytesToHex(sigBuf).slice(0, 48);
  }

  // Offizielle Telegram Mini App HMAC-SHA256 Validierung von initData (Web Crypto API)
  async function verifyTelegramInitDataHmac(rawInitData, botToken, env = null) {
    if (!rawInitData) return { ok: false, reasonCode: "MISSING_INIT_DATA", error: "Fehlende initData" };
    try {
      const effectiveBotToken = String(botToken || env?.TELEGRAM_BOT_TOKEN || env?.BOT_TOKEN || "").trim();
      const params = new URLSearchParams(String(rawInitData));
      const seenKeys = new Set();
      for (const [k] of params.entries()) {
        if (seenKeys.has(k)) {
          return { ok: false, reasonCode: "DUPLICATE_PARAM", error: "Ungültige doppelte Parameter in initData" };
        }
        seenKeys.add(k);
      }
      const receivedHash = params.get("hash");
      if (!receivedHash) return { ok: false, reasonCode: "MISSING_HASH", error: "Kein Hash in initData" };

      const userRaw = params.get("user");
      const userObj = userRaw ? JSON.parse(userRaw) : null;

      // Simulator-Sandbox-Unterstützung für lokale Vorschau nur im Entwicklungs-Modus
      const isDevEnv = Boolean(env && (env.ENVIRONMENT === "development" || env.ENABLE_SIMULATOR === "true" || env.DEV_MODE === "true"));
      if (receivedHash === "sim_valid_hmac" && userObj && (String(userObj.id) === "100998877" || String(userObj.id) === "55443322")) {
        if (!isDevEnv) {
          return { ok: false, reasonCode: "SIMULATOR_DISABLED", error: "Simulator-initData ist in der Produktivumgebung deaktiviert." };
        }
        return { ok: true, user: userObj, isSimulator: true };
      }

      if (!/^[0-9a-f]{64}$/i.test(String(receivedHash).trim())) {
        return { ok: false, reasonCode: "INVALID_HASH_FORMAT", error: "Ungültiges Hash-Format in initData" };
      }

      if (!effectiveBotToken) return { ok: false, reasonCode: "MISSING_BOT_TOKEN", error: "Fehlendes Bot-Token" };

      // Replay-Schutz: auth_date Validierung (maximal 24 Stunden alt, maximal +300s Clock-Skew in die Zukunft)
      const authDate = Number(params.get("auth_date") || 0);
      const nowSec = Math.floor(Date.now() / 1000);
      if (!Number.isFinite(authDate) || authDate <= 0 || (nowSec - authDate) > 86400 || authDate > (nowSec + 300)) {
        return { ok: false, reasonCode: "INIT_DATA_EXPIRED", error: "Telegram initData ist abgelaufen (> 24h) oder ungültig. Bitte Mini-App kurz neu über Telegram öffnen." };
      }

      const pairs = [];
      for (const [k, v] of params.entries()) {
        if (k === "hash") continue;
        pairs.push(`${k}=${v}`);
      }
      pairs.sort();
      const dataCheckString = pairs.join("\n");

      const enc = new TextEncoder();
      const secretKeyMaterial = await crypto.subtle.importKey(
        "raw",
        enc.encode("WebAppData"),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const secretKeyBuf = await crypto.subtle.sign("HMAC", secretKeyMaterial, enc.encode(effectiveBotToken));

      const validationKey = await crypto.subtle.importKey(
        "raw",
        secretKeyBuf,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const sigBuf = await crypto.subtle.sign("HMAC", validationKey, enc.encode(dataCheckString));
      const calculatedHash = bytesToHex(sigBuf);

      if (!timingSafeEqualStr(calculatedHash.toLowerCase(), String(receivedHash).toLowerCase())) {
        return { ok: false, reasonCode: "INVALID_SIGNATURE", error: "Ungültige Telegram initData Signatur (prüfe TELEGRAM_BOT_TOKEN im Worker)." };
      }

      const verifiedUid = userObj?.id != null ? String(userObj.id).trim() : "";
      if (!userObj || !/^\d{1,20}$/.test(verifiedUid)) {
        return { ok: false, reasonCode: "MISSING_USER", error: "Kein gültiges User-Objekt in initData" };
      }
      return { ok: true, user: { ...userObj, id: Number(verifiedUid) } };
    } catch (e) {
      return { ok: false, reasonCode: "PARSE_ERROR", error: "Fehler bei initData-Prüfung" };
    }
  }

  // Offizielle Telegram Login Widget HMAC-SHA256 Validierung (secret_key = SHA256(bot_token))
  async function verifyTelegramLoginWidgetHmac(widgetData, botToken, env = null) {
    if (!widgetData || typeof widgetData !== "object") {
      return { ok: false, error: "Fehlende Telegram Login-Widget Daten" };
    }
    try {
      const receivedHash = String(widgetData.hash || "").trim();
      const userId = widgetData.id != null ? String(widgetData.id).trim() : "";
      if (!receivedHash || !/^\d{1,20}$/.test(userId)) {
        return { ok: false, error: "Ungültige Login-Widget Daten (id oder hash fehlt)" };
      }

      // Simulator- / Sandbox-Unterstützung nur bei explizitem Entwicklungs-Modus (ENVIRONMENT === "development" oder ENABLE_SIMULATOR === "true")
      const isDevEnv = Boolean(env && (env.ENVIRONMENT === "development" || env.ENABLE_SIMULATOR === "true" || env.DEV_MODE === "true"));
      if (receivedHash === "sim_valid_widget_hmac") {
        if (!isDevEnv) {
          return { ok: false, error: "Simulator-Login ist in der Produktivumgebung deaktiviert." };
        }
        return {
          ok: true,
          isSimulator: true,
          user: {
            id: Number(userId) || 100998877,
            first_name: String(widgetData.first_name || "Telegram User"),
            last_name: String(widgetData.last_name || ""),
            username: String(widgetData.username || "teleport_user"),
            photo_url: String(widgetData.photo_url || "")
          }
        };
      }

      if (!botToken) {
        return { ok: false, error: "TELEGRAM_BOT_TOKEN ist nicht konfiguriert." };
      }

      const authDate = Number(widgetData.auth_date || 0);
      const nowSec = Math.floor(Date.now() / 1000);
      if (!Number.isFinite(authDate) || authDate <= 0 || (nowSec - authDate) > 86400 || authDate > (nowSec + 300)) {
        return { ok: false, error: "Telegram Login-Widget Sitzung fehlt oder ist abgelaufen (> 24h). Bitte erneut anmelden." };
      }

      const checkFields = ["auth_date", "first_name", "id", "last_name", "photo_url", "username"];
      const pairs = [];
      for (const k of Object.keys(widgetData).sort()) {
        if (k === "hash" || !checkFields.includes(k)) continue;
        const val = widgetData[k];
        if (val === undefined || val === null || val === "") continue;
        pairs.push(`${k}=${val}`);
      }
      const dataCheckString = pairs.join("\n");

      const enc = new TextEncoder();
      const secretKeyBuf = await crypto.subtle.digest("SHA-256", enc.encode(String(botToken).trim()));
      const validationKey = await crypto.subtle.importKey(
        "raw",
        secretKeyBuf,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const sigBuf = await crypto.subtle.sign("HMAC", validationKey, enc.encode(dataCheckString));
      const calculatedHash = bytesToHex(sigBuf);

      if (!timingSafeEqualStr(calculatedHash.toLowerCase(), receivedHash.toLowerCase())) {
        return { ok: false, error: "Ungültige Telegram Login-Widget Signatur (HMAC-SHA256)" };
      }

      return {
        ok: true,
        user: {
          id: Number(userId),
          first_name: String(widgetData.first_name || "Filmfreund"),
          last_name: String(widgetData.last_name || ""),
          username: String(widgetData.username || ""),
          photo_url: String(widgetData.photo_url || "")
        }
      };
    } catch (e) {
      return { ok: false, error: "Fehler bei Login-Widget Prüfung" };
    }
  }

  // PBKDF2-SHA256 Passwort-Hashing (Cloudflare Workers Web Crypto Standard)
  async function hashPasswordPbkdf2(password, existingSaltHex = null) {
    const enc = new TextEncoder();
    let saltBytes;
    if (existingSaltHex) {
      saltBytes = hexToBytes(existingSaltHex);
    } else {
      saltBytes = new Uint8Array(16);
      crypto.getRandomValues(saltBytes);
    }
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      enc.encode(String(password)),
      { name: "PBKDF2" },
      false,
      ["deriveBits"]
    );
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: saltBytes,
        iterations: 100000,
        hash: "SHA-256"
      },
      keyMaterial,
      256
    );
    return {
      hashHex: bytesToHex(derivedBits),
      saltHex: bytesToHex(saltBytes)
    };
  }

  async function verifyPasswordPbkdf2(password, saltHex, expectedHashHex) {
    if (!password || !saltHex || !expectedHashHex) return false;
    const { hashHex } = await hashPasswordPbkdf2(password, saltHex);
    return timingSafeEqualStr(hashHex.toLowerCase(), String(expectedHashHex).toLowerCase());
  }

  // RFC 6238 TOTP (Google Authenticator / Authy kompatibel) via Web Crypto API (HMAC-SHA1)
  const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

  function generateBase32TotpSecret(length = 32) {
    const rand = new Uint8Array(length);
    crypto.getRandomValues(rand);
    let out = "";
    for (let i = 0; i < length; i++) {
      out += BASE32_ALPHABET[rand[i] % 32];
    }
    return out;
  }

  function decodeBase32ToBytes(base32Str) {
    const clean = String(base32Str || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
    let bits = 0;
    let value = 0;
    const output = [];
    for (let i = 0; i < clean.length; i++) {
      const idx = BASE32_ALPHABET.indexOf(clean[i]);
      if (idx === -1) continue;
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        output.push((value >>> (bits - 8)) & 0xff);
        bits -= 8;
      }
    }
    return new Uint8Array(output);
  }

  async function computeHotpCode(secretBytes, counter) {
    const counterBuf = new ArrayBuffer(8);
    const view = new DataView(counterBuf);
    const high = Math.floor(counter / 0x100000000);
    const low = counter >>> 0;
    view.setUint32(0, high, false);
    view.setUint32(4, low, false);

    const key = await crypto.subtle.importKey(
      "raw",
      secretBytes,
      { name: "HMAC", hash: "SHA-1" },
      false,
      ["sign"]
    );
    const hmacBuf = await crypto.subtle.sign("HMAC", key, counterBuf);
    const hmac = new Uint8Array(hmacBuf);
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff);
    const otp = binary % 1000000;
    return String(otp).padStart(6, "0");
  }

  async function verifyTotpCode(base32Secret, codeStr, windowSteps = 1) {
    const cleanCode = String(codeStr || "").replace(/\s+/g, "").trim();
    if (!base32Secret || !/^\d{6}$/.test(cleanCode)) return false;
    const secretBytes = decodeBase32ToBytes(base32Secret);
    if (!secretBytes.length) return false;
    const currentCounter = Math.floor(Date.now() / 30000);
    let matched = false;
    for (let step = -windowSteps; step <= windowSteps; step++) {
      const candidate = await computeHotpCode(secretBytes, currentCounter + step);
      if (timingSafeEqualStr(candidate, cleanCode)) matched = true;
    }
    return matched;
  }

  function buildOtpAuthUri(secret, accountLabel, issuer = "TelePort TMA") {
    const cleanIssuer = String(issuer || "TelePort TMA").trim();
    const cleanAccount = String(accountLabel || "User").trim();
    const label = `${encodeURIComponent(cleanIssuer)}:${encodeURIComponent(cleanAccount)}`;
    const otpauthUrl = `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(cleanIssuer)}&algorithm=SHA1&digits=6&period=30`;
    // Kein Drittanbieter-QR-Request (api.qrserver.com), damit das TOTP-Secret niemals extern geleakt wird!
    return { otpauthUrl, qrCodeUrl: "" };
  }

  async function getSessionSigningSecret(env) {
    // Domain-Isolation: TELEGRAM_WEBHOOK_SECRET darf niemals zum Signieren von Nutzer-/Admin-Sessions verwendet werden.
    const jwtSecret = String(env?.JWT_SECRET || "").trim();
    if (jwtSecret) return jwtSecret;
    const botFallback = String(env?.TELEGRAM_BOT_TOKEN || env?.BOT_TOKEN || "").trim();
    if (botFallback) return `tma-session-v1:${botFallback}`;
    if (globalThis.__persistentTmaSessionSecret) {
      return globalThis.__persistentTmaSessionSecret;
    }
    const secretKey = "TMA_PERSISTENT_SESSION_SECRET_V1";
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    try {
      // D1-first: stark konsistent über alle Edge-Standorte, schont Free-Plan KV-Write-Limit
      if (hasD1 && typeof getEntityFromD1 === "function") {
        const fromD1 = await getEntityFromD1(env, secretKey, 3650 * 86400000, { ramTtlMs: 3600000 }).catch(() => null);
        if (fromD1 && typeof fromD1.secret === "string" && fromD1.secret.length >= 32) {
          globalThis.__persistentTmaSessionSecret = fromD1.secret;
          return globalThis.__persistentTmaSessionSecret;
        }
      }
      const fromKv = typeof kvCachedGetRaw === "function"
        ? await kvCachedGetRaw(env, secretKey, "MOVIE_SAVED", { ttlMs: 3600000 }).catch(() => null)
        : null;
      if (fromKv && String(fromKv).trim().length >= 32) {
        const cleanKvSecret = String(fromKv).trim();
        globalThis.__persistentTmaSessionSecret = cleanKvSecret;
        if (hasD1 && typeof saveEntityToD1 === "function") {
          saveEntityToD1(env, secretKey, "config", { secret: cleanKvSecret, createdAt: Date.now() }).catch(() => {});
        }
        return globalThis.__persistentTmaSessionSecret;
      }
    } catch (_e) {}
    const randBytes = new Uint8Array(32);
    crypto.getRandomValues(randBytes);
    const generated = bytesToHex(randBytes);
    globalThis.__persistentTmaSessionSecret = generated;
    try {
      if (hasD1 && typeof saveEntityToD1 === "function") {
        await saveEntityToD1(env, secretKey, "config", { secret: generated, createdAt: Date.now() });
      } else if (typeof kvStageWrite === "function") {
        await kvStageWrite(env, secretKey, generated, { bindingName: "MOVIE_SAVED", flushNow: true });
      }
    } catch (_e) {}
    return generated;
  }

  const tmaHmacKeyCache = new Map();
  const tmaVerifiedTokenCache = new Map();
  const TMA_VERIFIED_TOKEN_CACHE_TTL_MS = 60000;
  const TMA_VERIFIED_TOKEN_CACHE_MAX = 256;

  async function getCachedHmacSignKey(secret) {
    const keyStr = String(secret || "");
    const existing = tmaHmacKeyCache.get(keyStr);
    if (existing) return existing;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(keyStr),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    if (tmaHmacKeyCache.size >= 16) tmaHmacKeyCache.clear();
    tmaHmacKeyCache.set(keyStr, key);
    return key;
  }

  async function signTmaSessionToken(payload, env) {
    const enc = new TextEncoder();
    const dataObj = {
      ...payload,
      iat: Date.now(),
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000 // 30 Tage gültig
    };
    const jsonBytes = enc.encode(JSON.stringify(dataObj));
    const payloadHex = bytesToHex(jsonBytes);
    const signingSecret = await getSessionSigningSecret(env);
    const key = await getCachedHmacSignKey(signingSecret);
    const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(payloadHex));
    return `${payloadHex}.${bytesToHex(sigBuf)}`;
  }

  async function getVerificationSigningSecrets(env) {
    const primary = await getSessionSigningSecret(env);
    const list = [];
    const pushUnique = (val) => {
      const s = String(val || "").trim();
      if (s && !list.includes(s)) list.push(s);
    };
    pushUnique(primary);
    // Wenn JWT_SECRET gesetzt ist, kein dauerhafter Fallback auf Bot-Tokens oder Webhook-Secrets!
    // Nur bei explizitem Migrations-Flag (ALLOW_LEGACY_BOT_TOKEN_SESSION_FALLBACK === "true") oder ohne JWT_SECRET Legacy-Bot-Token-Signaturen prüfen.
    const hasJwtSecret = Boolean(String(env?.JWT_SECRET || "").trim());
    if (!hasJwtSecret || String(env?.ALLOW_LEGACY_BOT_TOKEN_SESSION_FALLBACK || "").trim() === "true") {
      pushUnique(env?.TELEGRAM_BOT_TOKEN);
      pushUnique(env?.BOT_TOKEN);
    }
    return list;
  }

  async function verifyTmaSessionToken(token, env) {
    if (!token || typeof token !== "string" || !token.includes(".") || token.startsWith("tp1s.")) return null;
    try {
      const tokenParts = token.split(".");
      if (tokenParts.length !== 2) return null;
      const [payloadHex, sigHex] = tokenParts;
      if (!payloadHex || !sigHex) return null;
      const now = Date.now();
      const secrets = await getVerificationSigningSecrets(env);
      const cacheKey = `${String(secrets[0] || "").slice(0, 8)}:${token}`;
      const cachedEntry = tmaVerifiedTokenCache.get(cacheKey);
      if (cachedEntry) {
        if ((now - cachedEntry.cachedAt) < TMA_VERIFIED_TOKEN_CACHE_TTL_MS && (!cachedEntry.data.exp || now <= Number(cachedEntry.data.exp))) {
          return cachedEntry.data;
        }
        tmaVerifiedTokenCache.delete(cacheKey);
      }
      const enc = new TextEncoder();
      const payloadBytes = enc.encode(payloadHex);
      let signatureValid = false;
      for (const signingSecret of secrets) {
        const key = await getCachedHmacSignKey(signingSecret);
        const expectedSigBuf = await crypto.subtle.sign("HMAC", key, payloadBytes);
        const expectedSigHex = bytesToHex(expectedSigBuf);
        if (timingSafeEqualStr(expectedSigHex.toLowerCase(), sigHex.toLowerCase())) {
          signatureValid = true;
          break;
        }
      }
      if (!signatureValid) return null;

      const jsonStr = new TextDecoder().decode(hexToBytes(payloadHex));
      const data = JSON.parse(jsonStr);
      if (!data || !data.telegramId || (data.exp && now > Number(data.exp))) return null;

      if (tmaVerifiedTokenCache.size >= TMA_VERIFIED_TOKEN_CACHE_MAX) {
        const oldestKey = tmaVerifiedTokenCache.keys().next().value;
        if (oldestKey !== undefined) tmaVerifiedTokenCache.delete(oldestKey);
      }
      tmaVerifiedTokenCache.set(cacheKey, { data, cachedAt: now });
      return data;
    } catch (e) {
      return null;
    }
  }

  // Kurzzeitiger, DB-gebundener VIP- & Sperr-Cache für TelePort-V1-Nutzer (kein globales Boolean, WeakMap pro D1-Instanz)
  const tpV1CatalogKeyVipCache = new WeakMap();
  const tpV1UserRevocationCache = new WeakMap();
  const TP_V1_CATALOG_KEY_VIP_CACHE_TTL_MS = 15000;
  const TP_V1_CATALOG_KEY_VIP_CACHE_MAX = 512;

  function tpV1InvalidateCatalogKeyVipCache(rawDb, userHash = "") {
    if (!rawDb || typeof rawDb !== "object") return;
    const cleanHash = String(userHash || "").trim();
    const perDbVip = tpV1CatalogKeyVipCache.get(rawDb);
    if (perDbVip) {
      if (!cleanHash) perDbVip.clear();
      else perDbVip.delete(cleanHash);
    }
    const perDbRev = tpV1UserRevocationCache.get(rawDb);
    if (perDbRev) {
      if (!cleanHash) perDbRev.clear();
      else perDbRev.delete(cleanHash);
    }
  }

  // Serverseitige Sperr-Prüfung gegen D1 allowed_users (revoked / shadow_quarantine / banned).
  // Konfigurierte ADMIN_IDS werden niemals als gesperrt gewertet.
  async function tpV1CheckUserRevokedInD1(env, telegramId) {
    const cleanTgId = String(telegramId || "").trim();
    if (!cleanTgId || !/^\d{1,20}$/.test(cleanTgId)) {
      return { revoked: false, d1Unavailable: false };
    }
    if (typeof isAdminUser === "function" && isAdminUser(cleanTgId, env)) {
      return { revoked: false, d1Unavailable: false };
    }
    if (typeof getRawD1Binding !== "function" || typeof tpV1ComputeUserHash !== "function") {
      return { revoked: false, d1Unavailable: false };
    }
    const rawDb = getRawD1Binding(env);
    if (!rawDb) return { revoked: false, d1Unavailable: false };
    let userHash = "";
    try {
      userHash = await tpV1ComputeUserHash(env, cleanTgId);
    } catch {
      return { revoked: false, d1Unavailable: false };
    }
    if (!userHash) return { revoked: false, d1Unavailable: false };

    const now = Date.now();
    let perDb = tpV1UserRevocationCache.get(rawDb);
    if (!perDb) {
      perDb = new Map();
      tpV1UserRevocationCache.set(rawDb, perDb);
    }
    const cached = perDb.get(userHash);
    if (cached && cached.exp > now) {
      return { revoked: Boolean(cached.revoked), d1Unavailable: false };
    }
    if (cached) {
      perDb.delete(userHash);
    }

    let revoked = false;
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const row = await rawDb
        .prepare("SELECT status FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
        .bind(userHash)
        .first();
      const status = String(row?.status || "").trim().toLowerCase();
      revoked = status === "revoked" || status === "shadow_quarantine" || status === "banned";
    } catch (e) {
      const msg = String(e?.message || e || "");
      if (/no such table.*allowed_users/i.test(msg)) {
        return { revoked: false, d1Unavailable: false };
      }
      return { revoked: false, d1Unavailable: true };
    }

    if (perDb.size >= TP_V1_CATALOG_KEY_VIP_CACHE_MAX) {
      const oldestKey = perDb.keys().next().value;
      if (oldestKey !== undefined) perDb.delete(oldestKey);
    }
    perDb.set(userHash, { revoked, exp: now + TP_V1_CATALOG_KEY_VIP_CACHE_TTL_MS });
    return { revoked, d1Unavailable: false };
  }

  // Serverseitige Zero-Knowledge-VIP-Ableitung:
  // Jeder aktive TelePort-V1-Nutzer mit aktivem Katalog-Key-Envelope (oder V1-Admin-Rolle) ist automatisch VIP.
  // Niemals client-seitige Flags vertrauen und niemals users.is_vip in D1 dauerhaft mutieren (damit Revoke sofort wirkt).
  async function tpV1CheckUserHasCatalogKeyVip(env, telegramId) {
    const cleanTgId = String(telegramId || "").trim();
    if (!cleanTgId || !/^\d{1,20}$/.test(cleanTgId)) return false;
    if (typeof getRawD1Binding !== "function" || typeof tpV1ComputeUserHash !== "function") return false;
    const rawDb = getRawD1Binding(env);
    if (!rawDb) return false;
    let userHash = "";
    try {
      userHash = await tpV1ComputeUserHash(env, cleanTgId);
    } catch {
      return false;
    }
    if (!userHash) return false;

    const now = Date.now();
    let perDb = tpV1CatalogKeyVipCache.get(rawDb);
    if (!perDb) {
      perDb = new Map();
      tpV1CatalogKeyVipCache.set(rawDb, perDb);
    }
    const cached = perDb.get(userHash);
    if (cached && cached.exp > now) {
      return cached.hasKey;
    }
    if (cached) {
      perDb.delete(userHash);
    }

    let hasKey = false;
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      let row = null;
      try {
        row = await rawDb
          .prepare(
            "SELECT 1 AS has_key FROM allowed_users u WHERE u.user_hash = ?1 AND u.status = 'active' AND (u.role = 'admin' OR u.is_vip = 1 OR EXISTS (SELECT 1 FROM key_envelopes k WHERE k.user_hash = u.user_hash AND k.status = 'active')) LIMIT 1"
          )
          .bind(userHash)
          .first();
      } catch (colErr) {
        if (!/no such column.*is_vip/i.test(String(colErr?.message || colErr || ""))) {
          throw colErr;
        }
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        row = await rawDb
          .prepare(
            "SELECT 1 AS has_key FROM allowed_users u WHERE u.user_hash = ?1 AND u.status = 'active' AND (u.role = 'admin' OR EXISTS (SELECT 1 FROM key_envelopes k WHERE k.user_hash = u.user_hash AND k.status = 'active')) LIMIT 1"
          )
          .bind(userHash)
          .first();
      }
      hasKey = Boolean(row && Number(row.has_key || 0) === 1);
    } catch {
      return false;
    }

    if (perDb.size >= TP_V1_CATALOG_KEY_VIP_CACHE_MAX) {
      const oldestKey = perDb.keys().next().value;
      if (oldestKey !== undefined) perDb.delete(oldestKey);
    }
    perDb.set(userHash, { hasKey, exp: now + TP_V1_CATALOG_KEY_VIP_CACHE_TTL_MS });
    return hasKey;
  }

  async function applyCatalogKeyVipToUserProfile(env, userProfile) {
    if (!userProfile || typeof userProfile !== "object") return userProfile;
    if (userProfile.isVip || userProfile.isAdmin) return userProfile;
    const tgId = String(userProfile.telegramId || userProfile.telegram_id || "").trim();
    if (!tgId) return userProfile;
    const hasCatalogKey = await tpV1CheckUserHasCatalogKeyVip(env, tgId);
    if (!hasCatalogKey) return userProfile;
    return {
      ...userProfile,
      isVip: true,
      catalogKeyVip: true
    };
  }

  // Zentrale Auth-Weiche für alle TMA-Requests:
  // 1. Prüft optional mitgesendete TelePort-V1-Session (X-Teleport-Session / Bearer tp1s.) inkl. harter Sperr-/Revocation-Prüfung
  // 2. Prüft gültiges Session-Token (Authorization: Bearer ...) + Sperr-Check gegen D1 allowed_users
  // 3. Oder prüft kryptografisch signiertes Telegram initData (X-Telegram-Init-Data) + Sperr-Check
  // 4. Oder Telegram Launch-Token (X-Telegram-Launch-Token / tgLaunch) + Sperr-Check
  // 5. Oder aktive, nicht gesperrte V1-Session / Gastpass-Session (tp1s.)
  // 6. Ohne gültige Auth -> Strikter Gast-Modus (chatId = "guest", kein Speicher, kein Zugriff auf fremde IDs!)
  async function resolveTmaAuthContext(request, env, options = {}) {
    const failureReasons = [];
    const skipUserDbLookup = Boolean(options && options.skipUserDbLookup);
    const authHeader = request.headers.get("Authorization") || "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const v1SessionHeader = String(request.headers.get("X-Teleport-Session") || "").trim();
    const hasV1Token = Boolean(
      (v1SessionHeader && v1SessionHeader.startsWith("tp1s.")) ||
        (bearerToken && bearerToken.startsWith("tp1s."))
    );

    let resolvedV1Caller = null;
    if (hasV1Token && typeof tpV1ResolveAuthenticatedCaller === "function") {
      try {
        const rawDbForV1 =
          typeof tpV1GetReadyDb === "function"
            ? await tpV1GetReadyDb(env)
            : typeof getRawD1Binding === "function"
              ? getRawD1Binding(env)
              : null;
        if (rawDbForV1) {
          resolvedV1Caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDbForV1);
          const v1Revoked =
            typeof TP_V1_REVOKED_REQUEST_MAP !== "undefined" &&
            Boolean(TP_V1_REVOKED_REQUEST_MAP.get(request)?.revoked);
          if (
            v1Revoked ||
            (resolvedV1Caller &&
              (resolvedV1Caller.shadow_quarantine || resolvedV1Caller.status !== "active"))
          ) {
            return {
              isAuthenticated: false,
              isGuest: true,
              isRevoked: true,
              authMethod: "revoked",
              hasInitData: false,
              chatId: "guest",
              user: null,
              authFailureReason: "device_or_user_revoked"
            };
          }
        }
      } catch (_v1AuthErr) {
        failureReasons.push("v1_session_lookup_failed");
      }
    }

    if (bearerToken && !bearerToken.startsWith("tp1s.")) {
      const verifiedToken = await verifyTmaSessionToken(bearerToken, env);
      if (verifiedToken && verifiedToken.telegramId) {
        if (skipUserDbLookup) {
          // Leichtgewichtiger Fast-Path für reine Account-Routen (z. B. /api/tma/tv-sync/*):
          // HMAC-Signatur & Ablaufzeit sind kryptografisch verifiziert; Admin/VIP bleiben explizit 0 (keine Privilegien-Ableitung ohne D1-Check).
          const liteUserProfile = {
            telegramId: String(verifiedToken.telegramId),
            tgUsername: String(verifiedToken.tgUsername || ""),
            firstName: String(verifiedToken.firstName || ""),
            isAdmin: false,
            isVip: false
          };
          return {
            isAuthenticated: true,
            isGuest: false,
            isRevoked: false,
            authMethod: verifiedToken.authMethod || "token",
            hasInitData: Boolean(verifiedToken.hasInitData),
            chatId: String(verifiedToken.telegramId),
            user: liteUserProfile,
            authFailureReason: null
          };
        }
        const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
        const [dbLookup, revCheck] = await Promise.all([
          getUserByTelegramIdFromD1(env, verifiedToken.telegramId, false, { returnErrorMeta: true }).catch(() => ({ row: null, d1ReadFailed: hasD1 })),
          tpV1CheckUserRevokedInD1(env, verifiedToken.telegramId).catch(() => ({ revoked: false, d1Unavailable: hasD1 }))
        ]);
        const dbRow = dbLookup?.row || null;
        const d1ReadFailed = Boolean((hasD1 && !dbRow && dbLookup?.d1ReadFailed) || revCheck?.d1Unavailable);
        // Nur ohne aktives D1 (KV-/Sandbox-Modus) dürfen Token-Flags als Fallback dienen.
        // Ist D1 aktiv und der Nutzer existiert dort nicht mehr, keine alten Privilegien aus dem Token wiederherstellen (env.ADMIN_IDS bleibt via formatUserRowForClient erhalten).
        const allowTokenRoleFallback = !hasD1;
        let userProfile = formatUserRowForClient(
          dbRow || {
            telegram_id: verifiedToken.telegramId,
            tg_username: verifiedToken.tgUsername || "",
            first_name: verifiedToken.firstName || "",
            is_admin: allowTokenRoleFallback && verifiedToken.isAdmin ? 1 : 0,
            is_vip: allowTokenRoleFallback && verifiedToken.isVip ? 1 : 0
          },
          env
        );
        if (userProfile && !dbRow && allowTokenRoleFallback && verifiedToken.isAdmin) userProfile.isAdmin = true;
        if (userProfile && !dbRow && allowTokenRoleFallback && verifiedToken.isVip) userProfile.isVip = true;
        const isRevokedLegacy = Boolean(revCheck?.revoked && !userProfile?.isAdmin);
        const hasActiveV1CatalogSession = Boolean(
          !isRevokedLegacy &&
            resolvedV1Caller &&
            resolvedV1Caller.status === "active" &&
            !resolvedV1Caller.shadow_quarantine
        );
        if (isRevokedLegacy) {
          userProfile = { ...userProfile, isVip: false, isRevoked: true };
        } else {
          userProfile = await applyCatalogKeyVipToUserProfile(env, userProfile);
          if (hasActiveV1CatalogSession && resolvedV1Caller?.is_guest && userProfile) {
            userProfile = { ...userProfile, isGuestPass: true };
          }
        }
        return {
          isAuthenticated: true,
          isGuest: false,
          isRevoked: isRevokedLegacy,
          isGuestPass: Boolean(hasActiveV1CatalogSession && resolvedV1Caller?.is_guest),
          hasCatalogAccess: Boolean(!isRevokedLegacy && (userProfile?.isVip || userProfile?.isAdmin || (hasActiveV1CatalogSession && !resolvedV1Caller?.is_guest))),
          authMethod: verifiedToken.authMethod || "token",
          hasInitData: Boolean(verifiedToken.hasInitData),
          chatId: String(verifiedToken.telegramId),
          user: userProfile,
          d1Unavailable: Boolean(d1ReadFailed && !userProfile?.isAdmin),
          authFailureReason: isRevokedLegacy ? "user_revoked" : null
        };
      }
      failureReasons.push("invalid_or_expired_bearer_token");
    } else if (bearerToken && bearerToken.startsWith("tp1s.") && !resolvedV1Caller) {
      failureReasons.push("v1_token_not_legacy_tma");
    }

    const rawInitData = request.headers.get("X-Telegram-Init-Data") || "";
    const effectiveBotToken = String(env?.TELEGRAM_BOT_TOKEN || env?.BOT_TOKEN || "").trim();
    if (rawInitData) {
      const verifiedInit = await verifyTelegramInitDataHmac(rawInitData, effectiveBotToken, env);
      if (verifiedInit.ok && verifiedInit.user) {
        const [upsertedUser, revCheck] = await Promise.all([
          upsertTelegramUserInD1(env, verifiedInit.user),
          tpV1CheckUserRevokedInD1(env, verifiedInit.user.id).catch(() => ({ revoked: false, d1Unavailable: true }))
        ]);
        const isRevokedInit = Boolean(revCheck?.revoked && !upsertedUser?.isAdmin);
        const hasActiveV1Init = Boolean(
          !isRevokedInit &&
            resolvedV1Caller &&
            resolvedV1Caller.status === "active" &&
            !resolvedV1Caller.shadow_quarantine
        );
        let userProfile = isRevokedInit
          ? { ...upsertedUser, isVip: false, isRevoked: true }
          : await applyCatalogKeyVipToUserProfile(env, upsertedUser);
        if (!isRevokedInit && hasActiveV1Init && resolvedV1Caller?.is_guest && userProfile) {
          userProfile = { ...userProfile, isGuestPass: true };
        }
        return {
          isAuthenticated: true,
          isGuest: false,
          isRevoked: isRevokedInit,
          isGuestPass: Boolean(hasActiveV1Init && resolvedV1Caller?.is_guest),
          hasCatalogAccess: Boolean(!isRevokedInit && (userProfile?.isVip || userProfile?.isAdmin || (hasActiveV1Init && !resolvedV1Caller?.is_guest))),
          authMethod: "initData",
          hasInitData: true,
          chatId: String(verifiedInit.user.id),
          user: userProfile,
          d1Unavailable: Boolean((userProfile?._d1Unavailable || revCheck?.d1Unavailable) && !userProfile?.isAdmin),
          authFailureReason: isRevokedInit ? "user_revoked" : null
        };
      }
      failureReasons.push(verifiedInit?.reasonCode ? `initData_${verifiedInit.reasonCode.toLowerCase()}` : "invalid_init_data");
    }

    let rawLaunchToken = request.headers.get("X-Telegram-Launch-Token") || "";
    if (!rawLaunchToken) {
      try {
        rawLaunchToken = new URL(request.url).searchParams.get("tgLaunch") || "";
      } catch (e) {}
    }
    if (rawLaunchToken && typeof verifyTelegramChatLaunchToken === "function") {
      const verifiedLaunch = await verifyTelegramChatLaunchToken(rawLaunchToken, env);
      if (verifiedLaunch && verifiedLaunch.ok && verifiedLaunch.chatId) {
        const hasD1Launch = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
        const [launchLookup, revCheck] = await Promise.all([
          getUserByTelegramIdFromD1(env, verifiedLaunch.chatId, false, { returnErrorMeta: true }).catch(() => ({ row: null, d1ReadFailed: hasD1Launch })),
          tpV1CheckUserRevokedInD1(env, verifiedLaunch.chatId).catch(() => ({ revoked: false, d1Unavailable: hasD1Launch }))
        ]);
        const existingRow = launchLookup?.row || null;
        const launchD1Failed = Boolean((hasD1Launch && !existingRow && launchLookup?.d1ReadFailed) || revCheck?.d1Unavailable);
        const rawUserProfile = (existingRow && existingRow.telegram_id)
          ? formatUserRowForClient(existingRow, env)
          : launchD1Failed
            ? formatUserRowForClient({
                telegram_id: String(verifiedLaunch.chatId),
                tg_username: "",
                first_name: "Telegram User",
                is_admin: 0,
                is_vip: 0
              }, env)
            : await upsertTelegramUserInD1(env, {
                id: Number(verifiedLaunch.chatId),
                first_name: "Telegram User",
                last_name: "",
                username: ""
              });
        const isRevokedLaunch = Boolean(revCheck?.revoked && !rawUserProfile?.isAdmin);
        const hasActiveV1Launch = Boolean(
          !isRevokedLaunch &&
            resolvedV1Caller &&
            resolvedV1Caller.status === "active" &&
            !resolvedV1Caller.shadow_quarantine
        );
        let userProfile = isRevokedLaunch
          ? { ...rawUserProfile, isVip: false, isRevoked: true }
          : await applyCatalogKeyVipToUserProfile(env, rawUserProfile);
        if (!isRevokedLaunch && hasActiveV1Launch && resolvedV1Caller?.is_guest && userProfile) {
          userProfile = { ...userProfile, isGuestPass: true };
        }
        return {
          isAuthenticated: true,
          isGuest: false,
          isRevoked: isRevokedLaunch,
          isGuestPass: Boolean(hasActiveV1Launch && resolvedV1Caller?.is_guest),
          hasCatalogAccess: Boolean(!isRevokedLaunch && (userProfile?.isVip || userProfile?.isAdmin || (hasActiveV1Launch && !resolvedV1Caller?.is_guest))),
          authMethod: "tgLaunch",
          hasInitData: true,
          chatId: String(verifiedLaunch.chatId),
          user: userProfile,
          d1Unavailable: Boolean((launchD1Failed || userProfile?._d1Unavailable) && !userProfile?.isAdmin),
          authFailureReason: isRevokedLaunch ? "user_revoked" : null
        };
      }
      failureReasons.push("invalid_or_expired_launch_token");
    }

    if (
      resolvedV1Caller &&
      resolvedV1Caller.status === "active" &&
      !resolvedV1Caller.shadow_quarantine
    ) {
      const isGuestPass = Boolean(resolvedV1Caller.is_guest);
      let brAcc = null;
      if (!isGuestPass && resolvedV1Caller.user_hash && typeof getBrPasswordAccountByUserHashFromD1 === "function") {
        try {
          brAcc = await getBrPasswordAccountByUserHashFromD1(env, resolvedV1Caller.user_hash);
        } catch {}
      }
      const brUsername = String(brAcc?.username_display || "").trim();
      return {
        isAuthenticated: true,
        isGuest: isGuestPass,
        isV1Session: true,
        isGuestPass,
        isRevoked: false,
        hasCatalogAccess: !isGuestPass,
        authMethod: isGuestPass ? "v1_guest_pass" : "v1_session",
        hasInitData: false,
        chatId: isGuestPass
          ? `v1g:${String(resolvedV1Caller.guest_pass_id || resolvedV1Caller.device_id || "anon").slice(0, 24)}`
          : `v1:${String(resolvedV1Caller.user_hash || "").slice(0, 12)}`,
        v1UserHash: String(resolvedV1Caller.user_hash || ""),
        v1DeviceId: String(resolvedV1Caller.device_id || ""),
        user: {
          telegramId: "",
          tgUsername: "",
          firstName: isGuestPass ? "Gastpass" : (brUsername || "TelePort Mitglied"),
          customUsername: brUsername,
          hasPasswordAccount: Boolean(!isGuestPass && brUsername),
          isV1Session: true,
          v1UserHash: String(resolvedV1Caller.user_hash || ""),
          isAdmin: resolvedV1Caller.role === "admin",
          isVip: Boolean(!isGuestPass && (resolvedV1Caller.is_vip || resolvedV1Caller.role === "admin")),
          isGuestPass
        },
        d1Unavailable: false,
        authFailureReason: null
      };
    }

    if (hasV1Token) {
      failureReasons.push("invalid_or_expired_v1_session");
    }

    // Kein gültiges initData, kein gültiger Launch-Token, keine aktive V1-Session & kein eingeloggter Account -> Gast-Modus ohne Speicher!
    return {
      isAuthenticated: false,
      isGuest: true,
      isRevoked: false,
      authMethod: "guest",
      hasInitData: false,
      chatId: "guest",
      user: null,
      authFailureReason: failureReasons.length > 0 ? failureReasons.join(",") : "no_credentials"
    };
  }

  // Optionale TMDB-Account-Synchronisierung (Watchlist & Favoriten <-> Bot Merkliste)
  async function pushSingleItemToTmdbWatchlist(env, chatId, typeCode, tmdbId, watchlistState, existingSettings = null) {
    try {
      const settings = existingSettings || await getUserSettings(env, chatId);
      const sync = settings?.tmdbSync;
      if (!sync || !sync.enabled || !sync.sessionId || !sync.accountId || !isRealTmdbId(tmdbId)) return false;
      const mediaType = typeCode === "s" || typeCode === "series" ? "tv" : "movie";
      const res = await fetchWithTimeout(
        `https://api.themoviedb.org/3/account/${sync.accountId}/watchlist?session_id=${encodeURIComponent(sync.sessionId)}`,
        {
          method: "POST",
          headers: {
            accept: "application/json",
            "Content-Type": "application/json",
            Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}`
          },
          body: JSON.stringify({
            media_type: mediaType,
            media_id: Number(tmdbId),
            watchlist: Boolean(watchlistState)
          })
        },
        4500
      );
      const ok = Boolean(res && res.ok);
      cancelResponseBody(res);
      return ok;
    } catch (e) {
      return false;
    }
  }

  async function syncTmdbAccountWithBotWishlist(env, chatId) {
    const settings = await getUserSettings(env, chatId);
    const sync = settings?.tmdbSync;
    if (!sync || !sync.enabled || !sync.sessionId || !sync.accountId) {
      return { ok: false, error: "Kein aktives TMDB-Konto verbunden." };
    }
    const headers = { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` };
    const sid = encodeURIComponent(sync.sessionId);
    const aid = sync.accountId;

    const [wlMovRes, wlTvRes, favMovRes, favTvRes, list] = await Promise.all([
      fetchWithTimeout(`https://api.themoviedb.org/3/account/${aid}/watchlist/movies?language=de-DE&session_id=${sid}&sort_by=created_at.desc&page=1`, { headers, _skipEdgeCache: true }, 4500).catch(() => null),
      fetchWithTimeout(`https://api.themoviedb.org/3/account/${aid}/watchlist/tv?language=de-DE&session_id=${sid}&sort_by=created_at.desc&page=1`, { headers, _skipEdgeCache: true }, 4500).catch(() => null),
      fetchWithTimeout(`https://api.themoviedb.org/3/account/${aid}/favorite/movies?language=de-DE&session_id=${sid}&sort_by=created_at.desc&page=1`, { headers, _skipEdgeCache: true }, 4500).catch(() => null),
      fetchWithTimeout(`https://api.themoviedb.org/3/account/${aid}/favorite/tv?language=de-DE&session_id=${sid}&sort_by=created_at.desc&page=1`, { headers, _skipEdgeCache: true }, 4500).catch(() => null),
      getSavedList(env, chatId)
    ]);

    const readTmdbResultsSafe = async (res) => {
      if (!res) return [];
      if (!res.ok) {
        cancelResponseBody(res);
        return [];
      }
      const parsed = await res.json().catch(() => null);
      return Array.isArray(parsed?.results) ? parsed.results : [];
    };

    const [wlMov, wlTv, favMov, favTv] = await Promise.all([
      readTmdbResultsSafe(wlMovRes),
      readTmdbResultsSafe(wlTvRes),
      readTmdbResultsSafe(favMovRes),
      readTmdbResultsSafe(favTvRes)
    ]);

    const remoteMovies = [...wlMov, ...favMov];
    const remoteSeries = [...wlTv, ...favTv];

    const existingMovieIds = new Set();
    const existingSeriesIds = new Set();
    for (const i of list) {
      if (!i) continue;
      if (i.contentType === "movie") existingMovieIds.add(String(i.tmdbId));
      else if (i.contentType === "series") existingSeriesIds.add(String(i.tmdbId));
    }

    let importedCount = 0;

    for (const m of remoteMovies) {
      if (!m || !m.id) continue;
      const midKey = String(m.id);
      if (!existingMovieIds.has(midKey)) {
        existingMovieIds.add(midKey);
        const yr = (m.release_date || "").split("-")[0] || "K. A.";
        list.push({
          uid: `m_${m.id}_cat_movies`,
          tmdbId: m.id,
          contentType: "movie",
          category: "movie",
          title: m.title || m.original_title || `Film #${m.id}`,
          year: yr,
          fsk: "FSK Ungeprüft",
          genres: "TMDB Sync",
          folderId: "cat_movies",
          addedAt: Date.now()
        });
        importedCount++;
      }
    }

    const folders = await getFolders(env, chatId);
    const seriesFolderByRef = new Map();
    for (const f of folders) {
      if (f && f.type === "series_show" && f.tmdbRefId !== undefined && f.tmdbRefId !== null) {
        seriesFolderByRef.set(String(f.tmdbRefId), f);
      }
    }
    let foldersChanged = false;
    for (const s of remoteSeries) {
      if (!s || !s.id) continue;
      const sidKey = String(s.id);
      if (!existingSeriesIds.has(sidKey)) {
        existingSeriesIds.add(sidKey);
        const sTitle = (s.name || s.original_name || `Serie #${s.id}`).trim();
        let sFolder = seriesFolderByRef.get(sidKey);
        if (!sFolder) {
          sFolder = {
            id: `f_ser_${s.id}`,
            name: sTitle,
            originalName: sTitle,
            tmdbRefId: s.id,
            type: "series_show",
            linked: true,
            createdAt: Date.now()
          };
          folders.push(sFolder);
          seriesFolderByRef.set(sidKey, sFolder);
          foldersChanged = true;
        }
        const yr = (s.first_air_date || "").split("-")[0] || "K. A.";
        list.push({
          uid: `s_${s.id}_${sFolder.id}`,
          tmdbId: s.id,
          contentType: "series",
          category: "series",
          title: sTitle,
          year: yr,
          fsk: "FSK Ungeprüft",
          genres: "TMDB Sync",
          folderId: sFolder.id,
          addedAt: Date.now()
        });
        importedCount++;
      }
    }

    if (foldersChanged) await saveFolders(env, chatId, folders);
    if (importedCount > 0) await saveRawList(env, chatId, list);

    // Push lokale Bot-Merkliste (max. 15 neueste Filme/Serien) zu TMDB Watchlist (respektiert Free-Plan Subrequest-Budget)
    const remoteIds = new Set([
      ...remoteMovies.map(m => `movie_${m.id}`),
      ...remoteSeries.map(s => `tv_${s.id}`)
    ]);
    const localMedia = list.filter(i => (i.contentType === "movie" || i.contentType === "series") && isRealTmdbId(i.tmdbId)).slice(-15);
    let pushedCount = 0;
    for (const item of localMedia) {
      if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(36)) break;
      const mType = item.contentType === "series" ? "tv" : "movie";
      if (!remoteIds.has(`${mType}_${item.tmdbId}`)) {
        const ok = await pushSingleItemToTmdbWatchlist(env, chatId, item.contentType === "series" ? "s" : "m", item.tmdbId, true, settings);
        if (ok) pushedCount++;
      }
    }

    settings.tmdbSync.lastSyncAt = Date.now();
    await saveUserSettings(env, chatId, settings);
    return { ok: true, importedCount, pushedCount, totalSaved: list.length };
  }

  function renderNetflixMiniAppHtml(workerOrigin) {
    return `<!DOCTYPE html>
  <html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="referrer" content="no-referrer" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
    <meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex" />
    <meta name="googlebot" content="noindex, nofollow, noarchive, nosnippet, noimageindex" />
    <link rel="manifest" href="/manifest.json" />
    <meta name="theme-color" content="#000000" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="TelePort" />
    <link rel="apple-touch-icon" href="/favicon.svg" />
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28' fill='none'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='28' y2='28' gradientUnits='userSpaceOnUse'%3E%3Cstop offset='0%25' stop-color='%2338bdf8'/%3E%3Cstop offset='50%25' stop-color='%230ea5e9'/%3E%3Cstop offset='100%25' stop-color='%232563eb'/%3E%3C/linearGradient%3E%3C/defs%3E%3Ccircle cx='14' cy='14' r='11.5' stroke='url(%23g)' stroke-width='2.6' stroke-dasharray='18 5'/%3E%3Ccircle cx='14' cy='14' r='7.5' stroke='%2338bdf8' stroke-width='1.5' stroke-opacity='0.8'/%3E%3Cpath d='M11.8 9.8L18.5 14L11.8 18.2V9.8Z' fill='url(%23g)'/%3E%3C/svg%3E" />
    <link rel="alternate icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="preconnect" href="https://image.tmdb.org" crossorigin />
    <link rel="dns-prefetch" href="https://image.tmdb.org" />
    <title>TelePort – Film & Serien Mini-App</title>
    <meta property="og:title" content="TelePort – Dein privates Kino" />
    <meta property="og:description" content="Öffne deinen persönlichen TelePort-Zugang im Browser, auf Android oder am TV. Ohne Telegram durchstöberbar; zum Abspielen wird Telegram oder ein Haushalts-Host benötigt." />
    <meta property="og:type" content="website" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="TelePort – Dein privates Kino" />
    <meta name="twitter:description" content="Privater Film- & Serien-Katalog mit Ende-zu-Ende-Verschlüsselung." />
    <script defer fetchpriority="low" src="https://telegram.org/js/telegram-web-app.js"></script>
    <!-- @TMA_STATIC_CSS_START -->
    <style>
      :root {
        color-scheme: dark;
        --bg: #000000;
        --surface: #050608;
        --card: #0a0b0f;
        --bg-elevated: #111319;
        --bg-surface: var(--surface);
        --bg-surface-elevated: var(--card);
        --bg-surface-hover: var(--bg-elevated);
        --border-subtle: rgba(255, 255, 255, 0.09);
        --accent-primary: #38bdf8;
        --danger: #e11d48;
        --blue: #0ea5e9;
        --text: #f0f2f6;
        --text-main: #f0f2f6;
        --muted: #9098a9;
        --text-muted: #9098a9;
        --inc-bg: rgba(16, 185, 129, 0.14);
        --inc-border: rgba(16, 185, 129, 0.52);
        --inc-text: #6ee7b7;
        --inc-solid: #10b981;
        --exc-bg: rgba(244, 63, 94, 0.12);
        --exc-border: rgba(244, 63, 94, 0.46);
        --exc-text: #fda4af;
        --exc-solid: #e11d48;
        --scale-all: 1;
        --scale-text: 1;
        --scale-cover: 1;
        --scale-menu: 1;
        --radius-md: 12px;
        --radius-lg: 16px;
        --scale-topbar: 1;
        --scale-badge: 1;
        --tp-fs-2xs: clamp(9.5px, calc(10px * var(--scale-text)), 14px);
        --tp-fs-xs: clamp(10.5px, calc(11px * var(--scale-text)), 15.5px);
        --tp-fs-sm: clamp(11.5px, calc(12px * var(--scale-text)), 17px);
        --tp-fs-base: clamp(12.5px, calc(13.5px * var(--scale-text)), 19px);
        --tp-fs-md: clamp(14px, calc(15px * var(--scale-text)), 22px);
        --tp-fs-lg: clamp(16px, calc(18px * var(--scale-text)), 28px);
        --tp-fs-menu: clamp(11px, calc(12px * var(--scale-menu)), 16px);
        --tp-fs-menu-sm: clamp(10.5px, calc(11.5px * var(--scale-menu)), 15px);
        --tp-fs-topbar: clamp(11px, calc(12px * var(--scale-topbar)), 15.5px);
        --tp-ctrl-h: clamp(32px, calc(34px * var(--scale-menu)), 46px);
        --sticky-header-height: clamp(50px, calc(54px * var(--scale-topbar)), 68px);
        --sticky-header-offset: calc(var(--sticky-header-height) + 20px);
        --tg-safe-top: env(safe-area-inset-top, 0px);
        --tg-safe-bottom: env(safe-area-inset-bottom, 0px);
        --tg-safe-left: env(safe-area-inset-left, 0px);
        --tg-safe-right: env(safe-area-inset-right, 0px);
        --cinema-title-size: clamp(22px, calc(34px * var(--scale-text)), 76px);
        --cinema-meta-size: clamp(11.5px, calc(13.5px * var(--scale-text)), 19px);
        --cinema-desc-size: clamp(12px, calc(13.5px * var(--scale-text)), 19px);
        --cinema-btn-font: clamp(12px, calc(13.5px * var(--scale-text)), 18.5px);
        --cinema-btn-pad: clamp(7px, calc(9px * var(--scale-menu)), 13px) clamp(12px, calc(17px * var(--scale-menu)), 24px);
        --tp-border-control: rgba(255, 255, 255, 0.11);
        --tp-border-panel: rgba(255, 255, 255, 0.10);
        --tp-hover-bg: rgba(56, 189, 248, 0.13);
        --tp-hover-border: rgba(56, 189, 248, 0.62);
        --tp-hover-text: #ffffff;
        --tp-hover-accent: #7dd3fc;
        --tp-focus-ring: #38bdf8;
        --tp-focus-ring-gap: #000000;
        --tp-ring-soft: rgba(56, 189, 248, 0.30);
        --tp-skeleton-base: #0f131b;
        --tp-skeleton-shine: rgba(148, 163, 184, 0.14);
        --tp-skeleton-border: rgba(255, 255, 255, 0.08);
      }
      /* Goldener Schnitt (1 : 1.618 -> 61.8% : 38.2%) Grid-Architektur */
      .golden-grid {
        display: grid;
        grid-template-columns: minmax(0, 1.618fr) minmax(min(100%, 270px), 1fr);
        gap: 14px;
        align-items: start;
      }
      @media (max-width: 860px) {
        .golden-grid {
          grid-template-columns: 1fr;
        }
      }
      /* Design-Themen: Light Mode & Cyberpunk Neon */
      body[data-theme="light"] {
        --bg: #f5f7fa;
        --surface: #ffffff;
        --card: #ffffff;
        --bg-elevated: #eef2f6;
        --bg-surface: var(--surface);
        --bg-surface-elevated: var(--card);
        --bg-surface-hover: var(--bg-elevated);
        --border-subtle: rgba(15, 23, 42, 0.11);
        --accent-primary: #0284c7;
        --danger: #dc2626;
        --blue: #0284c7;
        --text: #0f172a;
        --text-main: #0f172a;
        --muted: #475569;
        --text-muted: #475569;
        --inc-bg: rgba(16, 185, 129, 0.13);
        --inc-border: #059669;
        --inc-text: #047857;
        --inc-solid: #059669;
        --exc-bg: rgba(239, 68, 68, 0.11);
        --exc-border: #dc2626;
        --exc-text: #b91c1c;
        --exc-solid: #dc2626;
        --tp-border-control: #cbd5e1;
        --tp-border-panel: rgba(15, 23, 42, 0.12);
        --tp-hover-bg: #e0f2fe;
        --tp-hover-border: #0284c7;
        --tp-hover-text: #0c4a6e;
        --tp-hover-accent: #0284c7;
        --tp-focus-ring: #0369a1;
        --tp-focus-ring-gap: #ffffff;
        --tp-ring-soft: rgba(2, 132, 199, 0.24);
        --tp-skeleton-base: #e2e8f0;
        --tp-skeleton-shine: rgba(255, 255, 255, 0.72);
        --tp-skeleton-border: rgba(15, 23, 42, 0.09);
        --tp-light-override-bg: #f8fafc;
        --tp-light-override-bg-alt: #e2e8f0;
        --tp-light-override-border: #cbd5e1;
        --tp-light-override-text: #0f172a;
        --tp-light-override-amber: #92400e;
        --tp-light-override-green: #065f46;
        --tp-light-override-red: #9f1239;
        --tp-light-override-sky: #0369a1;
        --tp-light-override-indigo: #4338ca;
        color-scheme: light;
        -webkit-font-smoothing: auto;
      }
      body[data-theme="light"][data-colorblind="1"] {
        --inc-bg: rgba(2, 132, 199, 0.14);
        --inc-border: #0284c7;
        --inc-text: #0369a1;
        --inc-solid: #0284c7;
        --exc-bg: rgba(234, 88, 12, 0.14);
        --exc-border: #ea580c;
        --exc-text: #c2410c;
        --exc-solid: #ea580c;
      }
      body[data-theme="light"] header {
        background: rgba(255, 255, 255, 0.96);
        border-bottom: 0;
        box-shadow: inset 0 -1px 0 rgba(17, 20, 24, 0.10), 0 2px 10px rgba(17, 20, 24, 0.04);
      }
      body[data-theme="light"] .brand-logo {
        color: #111418;
        background: #f2f4f7;
        border-color: #d4d8e0;
        box-shadow: none;
      }
      body[data-theme="light"] .brand-logo:is(.spatial-focus, :focus-visible) {
        background: #e6e9ef;
        border-color: #9ca3af;
      }
      body[data-theme="light"] .teleport-accent {
        color: #0284c7;
      }
      body[data-theme="light"] .btn:not(.red):not(.danger):not(.blue):not(.green):not(.purple):not(.amber):not(.active):not(.close-slate) {
        background: #f1f5f9;
        color: #0f172a;
        border-color: #cbd5e1;
      }
      @media (hover: hover) {
        body[data-theme="light"] .brand-logo:hover {
          background: var(--tp-hover-bg);
          border-color: var(--tp-hover-border);
          color: var(--tp-hover-text);
        }
        body[data-theme="light"] .btn:not(.red):not(.danger):not(.blue):not(.green):not(.purple):not(.amber):not(.active):not(.close-slate):hover {
          background: var(--tp-hover-bg);
          color: var(--tp-hover-text);
          border-color: var(--tp-hover-border);
        }
      }
      body[data-theme="light"] .btn.close-slate {
        background: rgba(15, 23, 42, 0.05);
        color: #334155;
        border-color: rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .btn.close-slate:focus-visible {
        background: rgba(15, 23, 42, 0.11);
        color: #0f172a;
        border-color: rgba(15, 23, 42, 0.26);
      }
      @media (hover: hover) {
        body[data-theme="light"] .btn.close-slate:hover {
          background: rgba(15, 23, 42, 0.11);
          color: #0f172a;
          border-color: rgba(15, 23, 42, 0.26);
        }
      }
      body[data-theme="light"] .btn.close-slate.tp-close-btn.is-glass {
        background: rgba(15, 23, 42, 0.72);
        border-color: rgba(255, 255, 255, 0.26);
        color: #f8fafc;
      }
      body[data-theme="light"] .btn.close-slate.tp-close-btn.is-glass:focus-visible {
        background: rgba(15, 23, 42, 0.92);
        border-color: rgba(255, 255, 255, 0.44);
        color: #ffffff;
      }
      @media (hover: hover) {
        body[data-theme="light"] .btn.close-slate.tp-close-btn.is-glass:hover {
          background: rgba(15, 23, 42, 0.92);
          border-color: rgba(255, 255, 255, 0.44);
          color: #ffffff;
        }
      }
      body[data-theme="light"] :is(.tp-view-header, .tp-subbox-header) {
        border-bottom-color: rgba(15, 23, 42, 0.10);
      }
      body[data-theme="light"] .tp-view-header-title {
        color: #0f172a;
      }
      body[data-theme="light"] .btn.blue {
        background: #e0f2fe;
        border-color: #38bdf8;
        color: #075985;
      }
      @media (hover: hover) {
        body[data-theme="light"] .btn.blue:hover {
          background: #0284c7;
          border-color: #0369a1;
          color: #ffffff;
        }
      }
      body[data-theme="light"] .btn.green {
        background: #d1fae5;
        border-color: #10b981;
        color: #065f46;
      }
      @media (hover: hover) {
        body[data-theme="light"] .btn.green:hover {
          background: #059669;
          border-color: #047857;
          color: #ffffff;
        }
      }
      body[data-theme="light"] .btn.purple {
        background: #e0e7ff;
        border-color: #818cf8;
        color: #3730a3;
      }
      @media (hover: hover) {
        body[data-theme="light"] .btn.purple:hover {
          background: #4f46e5;
          border-color: #4338ca;
          color: #ffffff;
        }
      }
      body[data-theme="light"] .btn.amber {
        background: #fef3c7;
        border-color: #f59e0b;
        color: #92400e;
      }
      @media (hover: hover) {
        body[data-theme="light"] .btn.amber:hover {
          background: #d97706;
          border-color: #b45309;
          color: #ffffff;
        }
      }
      body[data-theme="light"] .btn.danger {
        background: #fee2e2;
        border-color: #f87171;
        color: #991b1b;
      }
      @media (hover: hover) {
        body[data-theme="light"] .btn.danger:hover {
          background: #dc2626;
          border-color: #b91c1c;
          color: #ffffff;
        }
      }
      body[data-theme="light"] .btn.active {
        background: #111418;
        color: #ffffff;
        border-color: #111418;
      }
      body[data-theme="light"] .media-mode-switch-inline {
        background: #eceff4;
        border-color: #d4d8e0;
        box-shadow: none;
      }
      body[data-theme="light"] .media-mode-tab:not(.active-movie):not(.active-series) {
        color: #3f4754;
      }
      @media (hover: hover) {
        body[data-theme="light"] .media-mode-tab:not(.active-movie):not(.active-series):hover {
          background: rgba(17, 20, 24, 0.07);
          color: #111418;
        }
      }
      body[data-theme="light"] :is(.media-mode-tab.active-movie, .media-mode-tab.active-series) {
        background: #111418;
        color: #ffffff;
        border-color: #111418;
        box-shadow: 0 1px 3px rgba(17, 20, 24, 0.16);
      }
      body[data-theme="light"] .search-scope-select {
        background-color: #f2f4f7;
        color: #111418;
        border-right-color: #d4d8e0;
        color-scheme: light;
      }
      body[data-theme="light"] .mobile-search-collapse-btn {
        background: #f2f4f7;
        color: #111418;
        border-right-color: #d4d8e0;
      }
      body[data-theme="light"] .search-genre-trigger-btn {
        background-color: #f2f4f7;
        color: #111418;
        border-right-color: #d4d8e0;
      }
      body[data-theme="light"] .search-genre-trigger-btn.is-open {
        background-color: #e6e9ef;
        color: #111418;
      }
      @media (hover: hover) {
        body[data-theme="light"] :is(.media-mode-tab.active-movie, .media-mode-tab.active-series):hover {
          background: #232830;
          color: #ffffff;
          border-color: #232830;
        }
        body[data-theme="light"] .mobile-search-collapse-btn:hover {
          background: var(--tp-hover-bg);
          color: var(--tp-hover-text);
        }
        body[data-theme="light"] .search-genre-trigger-btn:hover {
          background-color: var(--tp-hover-bg);
          color: var(--tp-hover-text);
          border-right-color: var(--tp-hover-border);
        }
      }
      body[data-theme="light"] .search-genre-trigger-btn.has-active-genre {
        background: #e0f2fe;
        color: #075985;
        border-right-color: #38bdf8;
        box-shadow: inset 0 0 0 1px rgba(2, 132, 199, 0.30);
      }
      body[data-theme="light"] .search-genre-quick-reset {
        background: rgba(15, 23, 42, 0.14);
        border-color: rgba(15, 23, 42, 0.24);
        color: #0f172a;
      }
      body[data-theme="light"] .search-genre-dropdown-overlay {
        background: #ffffff;
        border-color: #d4d8e0;
        box-shadow: 0 14px 36px rgba(17, 20, 24, 0.14);
      }
      body[data-theme="light"] .genre-overlay-header {
        border-bottom-color: #e5e8ee;
      }
      body[data-theme="light"] .genre-overlay-title {
        color: #111418;
      }
      body[data-theme="light"] .genre-overlay-type-pills {
        background: #f2f4f7;
        border-color: #d4d8e0;
      }
      body[data-theme="light"] .genre-overlay-type-btn {
        color: #525a69;
      }
      body[data-theme="light"] .genre-overlay-type-btn:not(.active).spatial-focus {
        color: #111418;
        background: #e6e9ef;
      }
      @media (hover: hover) {
        body[data-theme="light"] .search-genre-quick-reset:hover {
          background: #dc2626;
          border-color: #b91c1c;
          color: #ffffff;
        }
        body[data-theme="light"] .genre-overlay-type-btn:not(.active):hover {
          color: #111418;
          background: #e6e9ef;
        }
      }
      body[data-theme="light"] .genre-overlay-type-btn.active {
        background: #111418;
        color: #ffffff;
        box-shadow: none;
      }
      @media (hover: hover) {
        body[data-theme="light"] .genre-overlay-type-btn.active:hover {
          background: #111418;
          color: #ffffff;
          box-shadow: none;
        }
      }
      body[data-theme="light"] .genre-overlay-type-btn.active.spatial-focus {
        background: #111418;
        color: #ffffff;
        box-shadow: 0 0 0 2px #0284c7;
      }
      body[data-theme="light"] .genre-overlay-close-btn {
        background: rgba(15, 23, 42, 0.05);
        border-color: rgba(15, 23, 42, 0.14);
        color: #334155;
      }
      body[data-theme="light"] .genre-overlay-close-btn.spatial-focus {
        background: rgba(15, 23, 42, 0.11);
        border-color: rgba(15, 23, 42, 0.26);
        color: #0f172a;
      }
      body[data-theme="light"] .genre-overlay-reset-btn {
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.42);
        color: #0369a1;
      }
      body[data-theme="light"] .genre-overlay-reset-btn.spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .genre-overlay-chip {
        background: #f8f9fb;
        border-color: #d4d8e0;
        color: #111418;
      }
      body[data-theme="light"] .genre-overlay-chip:not(.active).spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      @media (hover: hover) {
        body[data-theme="light"] .genre-overlay-close-btn:hover {
          background: var(--tp-hover-bg, #e0f2fe);
          border-color: var(--tp-hover-border, #0284c7);
          color: var(--tp-hover-text, #0c4a6e);
        }
        body[data-theme="light"] .genre-overlay-reset-btn:hover {
          background: #e0f2fe;
          border-color: #0284c7;
          color: #075985;
        }
        body[data-theme="light"] .genre-overlay-chip:not(.active):hover {
          background: #e0f2fe;
          border-color: #0284c7;
          color: #075985;
        }
      }
      body[data-theme="light"] .genre-overlay-chip.active {
        background: #111418;
        border-color: #111418;
        color: #ffffff;
        box-shadow: none;
      }
      @media (hover: hover) {
        body[data-theme="light"] .genre-overlay-chip.active:hover {
          background: #111418;
          border-color: #111418;
          color: #ffffff;
          box-shadow: none;
        }
      }
      body[data-theme="light"] .genre-overlay-chip.active.spatial-focus {
        background: #111418;
        border-color: #0284c7;
        color: #ffffff;
        box-shadow: 0 0 0 2px #0284c7;
      }
      body[data-theme="light"] .search-input-wrap input {
        color: #0f172a;
      }
      body[data-theme="light"] .search-input-wrap input::placeholder,
      body[data-theme="light"] .search-input-wrap input.hero-placeholder-active::placeholder {
        color: #64748b;
      }
      body[data-theme="light"] .search-submit-btn {
        color: #334155;
      }
      body[data-theme="light"] .search-submit-btn.spatial-focus {
        background: #0284c7;
        color: #ffffff;
      }
      body[data-theme="light"] .search-clear-btn {
        background: #e2e8f0;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .search-autocomplete-box {
        background: #ffffff;
        border-color: rgba(2, 132, 199, 0.45);
        box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18);
      }
      body[data-theme="light"] .ac-header-row {
        color: #475569;
        border-bottom-color: #e2e8f0;
      }
      body[data-theme="light"] .ac-close-mini-btn {
        background: rgba(15, 23, 42, 0.05);
        border-color: rgba(15, 23, 42, 0.14);
        color: #334155;
      }
      body[data-theme="light"] .ac-close-mini-btn.spatial-focus {
        background: rgba(15, 23, 42, 0.11);
        border-color: rgba(15, 23, 42, 0.26);
        color: #0f172a;
      }
      body[data-theme="light"] .ac-group-title {
        color: #64748b;
      }
      body[data-theme="light"] .ac-item {
        color: #0f172a;
      }
      body[data-theme="light"] :is(.ac-item-icon-box, .ac-item-thumb) {
        background: #f1f5f9;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .ac-footer-sep {
        background: #e2e8f0;
      }
      body[data-theme="light"] .ac-vip-tag {
        color: #b45309;
      }
      body[data-theme="light"] .ac-item-action {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #334155;
      }
      body[data-theme="light"] .ac-item-action.ac-act-rating {
        color: #b45309;
        background: #fffbeb;
        border-color: rgba(217, 119, 6, 0.35);
      }
      body[data-theme="light"] .ac-item-action.ac-act-universe {
        color: #047857;
        background: #ecfdf5;
        border-color: rgba(5, 150, 105, 0.32);
      }
      body[data-theme="light"] .ac-item-action.ac-act-collection {
        color: #6d28d9;
        background: #f5f3ff;
        border-color: rgba(109, 40, 217, 0.28);
      }
      body[data-theme="light"] .ac-item-action.ac-act-studio {
        color: #c2410c;
        background: #fff7ed;
        border-color: rgba(194, 65, 12, 0.3);
      }
      body[data-theme="light"] :is(.ac-item-action.ac-act-person, .ac-item-action.ac-act-all) {
        color: #0369a1;
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.32);
      }
      body[data-theme="light"] .ac-item.spatial-focus,
      body[data-theme="light"] .ac-item.ac-kb-active {
        background: #e0f2fe;
        border-color: #0284c7 !important;
        color: #075985;
      }
      @media (hover: hover) {
        body[data-theme="light"] .search-submit-btn:hover {
          background: #0284c7;
          color: #ffffff;
        }
        body[data-theme="light"] .ac-close-mini-btn:hover {
          background: rgba(15, 23, 42, 0.11);
          border-color: rgba(15, 23, 42, 0.26);
          color: #0f172a;
        }
        body[data-theme="light"] .ac-item:hover {
          background: #e0f2fe;
          border-color: #0284c7 !important;
          color: #075985;
        }
      }
      body[data-theme="light"] :is(.ac-item.spatial-focus .ac-item-action, .ac-item.ac-kb-active .ac-item-action) {
        background: #ffffff;
        border-color: #0284c7;
      }
      body[data-theme="light"] :is(.panel-box, .floating-filter-bar, .modal, .sidebar-drawer, .submodal-box) {
        background: #ffffff;
        color: #0f172a;
        border-color: #cbd5e1;
        box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06);
      }
      body[data-theme="light"] .ff-tab-btn:not(.open):not(.has-inc) {
        background: #f1f5f9;
        color: #0f172a;
        border-color: #cbd5e1;
      }
      @media (hover: hover) {
        body[data-theme="light"] .ac-item:hover .ac-item-action {
          background: #ffffff;
          border-color: #0284c7;
        }
        body[data-theme="light"] .ff-tab-btn:not(.open):not(.has-inc):hover {
          background: #e2e8f0;
          border-color: #94a3b8;
        }
      }
      body[data-theme="light"] .ff-tab-btn.open {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      @media (hover: hover) {
        body[data-theme="light"] :is(.sort-select, .mode-filter-select, .new-filter-select):hover {
          background-color: #e0f2fe;
          color: #075985;
          border-color: #0284c7;
        }
      }
      body[data-theme="light"] :is(.sort-select option, .mode-filter-select option, .new-filter-select option, .search-scope-select option) {
        background-color: #ffffff;
        color: #0f172a;
      }
      body[data-theme="light"] .sort-chip {
        color: #334155;
      }
      body[data-theme="light"] .sort-chip.active {
        background: #111418;
        color: #ffffff;
      }
      body[data-theme="light"] .recent-chip {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .card {
        background: transparent;
        border: none;
        box-shadow: none;
      }
      body[data-theme="light"] .card-poster-wrap {
        background: #e2e8f0;
        border-color: rgba(15, 23, 42, 0.14);
        box-shadow: 0 5px 15px rgba(15, 23, 42, 0.11);
      }
      body[data-theme="light"] .card.spatial-focus .card-poster-wrap {
        border-color: #0284c7;
        box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.65), 0 0 0 1.5px #ffffff, 0 0 0 3.2px #0284c7, 0 12px 24px rgba(15, 23, 42, 0.18);
      }
      body[data-theme="light"] .card-title {
        color: #0f172a;
      }
      body[data-theme="light"] .card.spatial-focus .card-title {
        color: #0369a1;
      }
      body[data-theme="light"] .card-sub {
        color: #475569;
      }
      body[data-theme="light"] .card-sub-rating {
        color: #b45309;
      }
      body[data-theme="light"] .card-wl-folder-link {
        color: #0369a1 !important;
      }
      body[data-theme="light"] .catalog-focus-info-bar {
        background: rgba(255, 255, 255, 0.94);
        border-color: rgba(2, 132, 199, 0.34);
        color: #0f172a;
        box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16);
      }
      body[data-theme="light"] .cfi-title {
        color: #0f172a;
      }
      body[data-theme="light"] .cfi-meta {
        color: #475569;
      }
      body[data-theme="light"] .cfi-rating {
        color: #b45309;
      }
      body[data-theme="light"] .cfi-divider {
        background: rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .cfi-hint-btn {
        color: #334155;
      }
      @media (hover: hover) {
        body[data-theme="light"] .recent-chip:hover {
          background: #e0f2fe;
          border-color: #0284c7;
          color: #075985;
        }
        body[data-theme="light"] .cfi-hint-btn:hover {
          background: rgba(2, 132, 199, 0.12);
          color: #0369a1;
        }
        body[data-theme="light"] .cfi-hint-btn.is-static:hover {
          background: transparent;
          border-color: transparent;
          color: #334155;
        }
      }
      body[data-theme="light"] .cfi-hint-btn kbd {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .page-counter-pill {
        background: #f1f5f9;
        color: #0f172a;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .page-jump-btn:not(.active) {
        background: #ffffff;
        color: #0f172a;
        border-color: #cbd5e1;
      }
      @media (hover: hover) {
        body[data-theme="light"] .page-jump-btn:not(.active):hover {
          background: #e0f2fe;
          border-color: #0284c7;
          color: #075985;
        }
      }
      body[data-theme="light"] .wl-az-btn:not(.active) {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #334155;
      }
      body[data-theme="light"] .sidebar-header {
        background: #f8fafc;
        border-bottom-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-drawer.has-subpanel .sidebar-body {
        border-right-color: #e2e8f0;
      }
      body[data-theme="light"] .sidebar-right-subpanel {
        background: #f8fafc;
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-section {
        background: #f8fafc;
        border-color: #cbd5e1;
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
      }
      body[data-theme="light"] .sidebar-menu-row {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-menu-row.spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      @media (hover: hover) {
        body[data-theme="light"] .wl-az-btn:not(.active):hover {
          background: #e0f2fe;
          border-color: #0284c7;
          color: #075985;
        }
        body[data-theme="light"] .sidebar-menu-row:hover {
          background: #e0f2fe;
          border-color: #0284c7;
          color: #075985;
        }
      }
      body[data-theme="light"] .sidebar-menu-row.active {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0c4a6e;
        box-shadow: 0 2px 10px rgba(2, 132, 199, 0.16);
      }
      body[data-theme="light"] .sidebar-menu-row-right {
        color: #0369a1;
      }
      body[data-theme="light"] .sidebar-subpanel-top {
        border-bottom-color: #cbd5e1;
      }
      body[data-theme="light"] .sidebar-subpanel-title {
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-sub-divider {
        border-top-color: #cbd5e1;
      }
      body[data-theme="light"] .sidebar-section-title {
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-collapse-btn {
        color: #0f172a;
      }
      body[data-theme="light"] .ff-quick-reset-btn {
        background: #fee2e2 !important;
        border-color: #f87171 !important;
        color: #991b1b !important;
      }
      body[data-theme="light"] .ff-quick-reset-btn.spatial-focus {
        background: #dc2626 !important;
        border-color: #b91c1c !important;
        color: #ffffff !important;
      }
      body[data-theme="light"] .card-vip-added-line {
        color: #0369a1;
      }
      body[data-theme="light"] .recent-strip-scroll-btn {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #0369a1;
      }
      body[data-theme="light"] .recent-strip-scroll-btn.spatial-focus {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      body[data-theme="light"] :is(.catalog-edge-trigger-left, .catalog-edge-trigger-right) {
        background: rgba(255, 255, 255, 0.92);
        border-color: #cbd5e1;
        color: #334155;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .tv-quick-jump-elevator {
        background: #ffffff;
        color: #0f172a;
        border-left-color: #cbd5e1;
        box-shadow: -20px 0 56px rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .right-sidebar-header-title {
        color: #0f172a;
      }
      body[data-theme="light"] .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col {
        background: transparent;
        border-left-color: #e2e8f0;
      }
      body[data-theme="light"] .tv-elevator-subpanel {
        background: #f8fafc;
        color: #0f172a;
      }
      body[data-theme="light"] .rm-filter-panel {
        background: #ffffff;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] :is(.rm-ctrl-select, .rm-ctrl-input) {
        background-color: #f8fafc;
        color: #0f172a;
        border-color: #cbd5e1;
        color-scheme: light;
      }
      body[data-theme="light"] :is(.rm-ctrl-select.rm-ctrl-active, .rm-ctrl-input.rm-ctrl-active) {
        background-color: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] :is(.rm-year-clear-btn, .rm-query-clear-btn) {
        background: #e2e8f0;
        color: #0f172a;
      }
      body[data-theme="light"] :is(.rm-year-clear-btn, .rm-query-clear-btn).spatial-focus {
        background: #dc2626;
        color: #ffffff;
      }
      body[data-theme="light"] .rm-az-toggle-btn.is-active {
        background: #e0f2fe !important;
        border-color: #0284c7 !important;
        color: #075985 !important;
      }
      body[data-theme="light"] .rm-az-strip {
        border-top-color: #e2e8f0;
      }
      body[data-theme="light"] .rm-az-chip {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #334155;
      }
      body[data-theme="light"] .rm-az-chip.active,
      body[data-theme="light"] .rm-az-chip.spatial-focus {
        background: #111418;
        border-color: #111418;
        color: #ffffff;
      }
      body[data-theme="light"] .rm-empty-state {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #475569;
      }
      body[data-theme="light"] .rm-entry-card {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .rm-entry-card.spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0f172a;
      }
      @media (hover: hover) and (pointer: fine) {
        body[data-theme="light"]:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-poster-wrap {
          border-color: #0284c7;
          box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.55), 0 0 0 1.5px #ffffff, 0 0 0 3px rgba(2, 132, 199, 0.88), 0 12px 24px rgba(15, 23, 42, 0.16);
        }
        body[data-theme="light"]:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-title {
          color: #0369a1;
        }
        body[data-theme="light"]:not(.kb-nav-active):not(.touch-nav-active) .rm-entry-card:hover {
          background: #e0f2fe;
          border-color: #0284c7;
          color: #0f172a;
        }
      }
      body[data-theme="light"] .tv-elevator-btn {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .tv-elevator-btn.active-tab {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0c4a6e;
        box-shadow: 0 2px 10px rgba(2, 132, 199, 0.16);
      }
      body[data-theme="light"] .tv-elev-arrow {
        color: #0369a1;
      }
      body[data-theme="light"] .tv-elevator-btn.active-tab .tv-elev-arrow {
        color: #0369a1;
      }
      body[data-theme="light"] .tv-elev-count-badge {
        background: #e0f2fe;
        border-color: #7dd3fc;
        color: #0369a1;
      }
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      @media (hover: hover) {
        body[data-theme="light"] .sidebar-collapse-btn:hover {
          background: #e2e8f0;
          color: #0f172a;
        }
        body[data-theme="light"] .ff-quick-reset-btn:hover {
          background: #dc2626 !important;
          border-color: #b91c1c !important;
          color: #ffffff !important;
        }
        body[data-theme="light"] .recent-strip-scroll-btn:hover {
          background: #0284c7;
          border-color: #0284c7;
          color: #ffffff;
        }
        body[data-theme="light"] :is(.catalog-edge-trigger-left, .catalog-edge-trigger-right):hover {
          background: #e0f2fe;
          border-color: #0284c7;
          color: #0369a1;
        }
        body[data-theme="light"] :is(.rm-year-clear-btn, .rm-query-clear-btn):hover {
          background: #dc2626;
          color: #ffffff;
        }
        body[data-theme="light"] .rm-az-chip:hover {
          background: #111418;
          border-color: #111418;
          color: #ffffff;
        }
        body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn:hover,
        body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover {
          background: #e0f2fe;
          border-color: #0284c7;
          color: #075985;
        }
      }
      body[data-theme="light"] :is(.tv-quick-jump-elevator .tv-elevator-btn.spatial-focus .tv-elev-arrow, .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus .tv-elev-count-badge),
      body[data-theme="light"] :is(.tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus .tv-elev-arrow, .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus .tv-elev-count-badge) {
        color: #075985;
      }
      @media (hover: hover) {
        body[data-theme="light"] :is(.tv-quick-jump-elevator .tv-elevator-btn:hover .tv-elev-arrow, .tv-quick-jump-elevator .tv-elevator-btn:hover .tv-elev-count-badge),
      body[data-theme="light"] :is(.tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover .tv-elev-arrow, .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover .tv-elev-count-badge) {
          color: #075985;
        }
      }
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus .tv-elev-count-badge,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus .tv-elev-count-badge {
        background: #bae6fd;
        border-color: #38bdf8;
      }
      body[data-theme="light"] :is(.elevator-backdrop, .sidebar-backdrop) {
        background: rgba(15, 23, 42, 0.36);
      }
      .account-info-grid {
        font-size: 12px;
        color: #cbd5e1;
        line-height: 1.65;
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
        gap: 6px;
        background: rgba(15, 23, 42, 0.55);
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.06);
      }
      .account-info-grid > * {
        min-width: 0;
        overflow-wrap: anywhere;
      }
      .account-login-shell {
        border-color: rgba(56, 189, 248, 0.4);
        background: linear-gradient(145deg, rgba(11, 16, 33, 0.95), rgba(16, 16, 24, 0.96));
      }
      .page-jump-target-card {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        background: rgba(15, 23, 42, 0.75);
        padding: 10px 12px;
        border-radius: 12px;
        border: 1px solid rgba(56, 189, 248, 0.28);
      }
      body[data-theme="light"] .account-info-grid {
        color: #1e293b;
        background: #f1f5f9;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .account-login-shell {
        border-color: #7dd3fc;
        background: #f8fafc;
      }
      body[data-theme="light"] .page-jump-target-card {
        background: #f1f5f9;
        border-color: #7dd3fc;
      }
      body[data-theme="light"] .sidebar-account-btn.is-auth {
        background: #ecfdf5 !important;
        border-color: #10b981 !important;
        color: #065f46 !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn:hover .tv-elev-count-badge,
        body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover .tv-elev-count-badge {
          background: #bae6fd;
          border-color: #38bdf8;
        }
        body[data-theme="light"] .sidebar-account-btn.is-auth:hover {
          background: #d1fae5 !important;
          border-color: #059669 !important;
          color: #064e3b !important;
        }
      }
      body[data-theme="light"] .sidebar-account-btn.is-guest {
        background: #f0f9ff !important;
        border-color: #38bdf8 !important;
        color: #075985 !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] .sidebar-account-btn.is-guest:hover {
          background: #e0f2fe !important;
          border-color: #0284c7 !important;
          color: #0c4a6e !important;
        }
      }
      body[data-theme="light"] .sidebar-account-btn .sidebar-account-cta {
        color: #334155 !important;
      }
      body[data-theme="light"] .sidebar-profile-btn.is-kids {
        background: linear-gradient(135deg, #ecfdf5, #e0f2fe) !important;
        border-color: #10b981 !important;
        color: #065f46 !important;
      }
      body[data-theme="light"] .sidebar-profile-btn.is-kids.spatial-focus {
        background: linear-gradient(135deg, #d1fae5, #bae6fd) !important;
        border-color: #059669 !important;
        color: #064e3b !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] .sidebar-profile-btn.is-kids:hover {
          background: linear-gradient(135deg, #d1fae5, #bae6fd) !important;
          border-color: #059669 !important;
          color: #064e3b !important;
        }
      }
      body[data-theme="light"] .sidebar-profile-btn.has-pin {
        background: #f0f9ff !important;
        border-color: #38bdf8 !important;
        color: #075985 !important;
      }
      body[data-theme="light"] .sidebar-profile-btn.has-pin.spatial-focus {
        background: #e0f2fe !important;
        border-color: #0284c7 !important;
        color: #0c4a6e !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] .sidebar-profile-btn.has-pin:hover {
          background: #e0f2fe !important;
          border-color: #0284c7 !important;
          color: #0c4a6e !important;
        }
      }
      body[data-theme="light"] .sidebar-profile-btn.is-standard {
        background: #ffffff !important;
        border-color: #cbd5e1 !important;
        color: #1e293b !important;
      }
      body[data-theme="light"] .sidebar-profile-btn.is-standard.spatial-focus {
        background: #f1f5f9 !important;
        border-color: #0284c7 !important;
        color: #0f172a !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] .sidebar-profile-btn.is-standard:hover {
          background: #f1f5f9 !important;
          border-color: #0284c7 !important;
          color: #0f172a !important;
        }
      }
      body[data-theme="light"] .sidebar-profile-btn .sidebar-profile-cta {
        background: rgba(15, 23, 42, 0.07) !important;
        color: #334155 !important;
      }
      body[data-theme="light"] .sidebar-profile-btn.is-kids .sidebar-profile-cta {
        background: rgba(16, 185, 129, 0.18) !important;
        color: #065f46 !important;
      }
      body[data-theme="light"] .sidebar-profile-btn.has-pin .sidebar-profile-cta {
        background: rgba(2, 132, 199, 0.14) !important;
        color: #0369a1 !important;
      }
      body[data-theme="light"] .sidebar-fsk-guard-card {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .sidebar-fsk-guard-card.is-kids {
        background: #ecfdf5;
        border-color: #10b981;
      }
      body[data-theme="light"] .sidebar-fsk-guard-title {
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-fsk-guard-card.is-kids .sidebar-fsk-guard-title {
        color: #065f46;
      }
      body[data-theme="light"] .top-sidebar-kids-dot {
        border-color: #ffffff;
      }
      body[data-theme="light"] .direct-filter-card:not(.state-inc):not(.state-exc) {
        background: #ffffff;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .direct-filter-card.state-inc {
        background: var(--inc-bg);
        border-color: var(--inc-border);
      }
      body[data-theme="light"] .direct-filter-card.state-exc {
        background: var(--exc-bg);
        border-color: var(--exc-border);
      }
      body[data-theme="light"] .direct-filter-card.state-inc .df-label {
        color: var(--inc-text);
      }
      body[data-theme="light"] .direct-filter-card.state-exc .df-label {
        color: var(--exc-text);
        text-decoration: line-through;
      }
      body[data-theme="light"] .df-btn:not(.active) {
        background: #f1f5f9;
        color: #334155;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .df-btn.inc.active {
        background: var(--inc-solid);
        border-color: var(--inc-border);
        color: #ffffff;
      }
      @media (hover: hover) {
        body[data-theme="light"] .df-btn.inc:hover {
          background: var(--inc-solid);
          border-color: var(--inc-border);
          color: #ffffff;
        }
      }
      body[data-theme="light"] .df-btn.exc.active {
        background: var(--exc-solid);
        border-color: var(--exc-border);
        color: #ffffff;
      }
      body[data-theme="light"] .f-pill.neutral {
        background: #f1f5f9;
        color: #0f172a;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .ep-row:not(.ep-next-up) {
        background: #f8fafc !important;
        border-color: #cbd5e1 !important;
        color: #0f172a !important;
      }
      body[data-theme="light"] .ep-row.ep-watched {
        background: #ecfdf5 !important;
        border-color: #10b981 !important;
      }
      body[data-theme="light"] .stream-meta-pill.size {
        background: #e0f2fe;
        border-color: #38bdf8;
        color: #0369a1;
      }
      body[data-theme="light"] .stream-meta-pill.tags {
        background: #fef3c7;
        border-color: #f59e0b;
        color: #92400e;
      }
      body[data-theme="light"] .ep-progress-badge {
        background: #d1fae5;
        border-color: #059669;
        color: #065f46;
      }
      body[data-theme="light"] .ep-progress-badge.next {
        background: #fef3c7;
        border-color: #d97706;
        color: #92400e;
      }
      body[data-theme="light"] .flix-tab-btn {
        color: #475569;
      }
      body[data-theme="light"] .flix-tab-btn.spatial-focus {
        color: #0f172a;
        background: rgba(15, 23, 42, 0.06);
      }
      @media (hover: hover) {
        body[data-theme="light"] .df-btn.exc:hover {
          background: var(--exc-solid);
          border-color: var(--exc-border);
          color: #ffffff;
        }
        body[data-theme="light"] .f-pill.neutral:hover {
          background: #e2e8f0;
          border-color: #94a3b8;
        }
        body[data-theme="light"] .flix-tab-btn:hover {
          color: #0f172a;
          background: rgba(15, 23, 42, 0.06);
        }
      }
      body[data-theme="light"] .flix-tab-btn.active {
        color: #0284c7;
        border-bottom-color: #0284c7;
      }
      body[data-theme="light"] .flix-version-badge {
        background: #e0e7ff;
        border-color: #6366f1;
        color: #1e1b4b;
      }
      body[data-theme="light"] .section-title,
      body[data-theme="light"] .direct-filter-card:not(.state-inc):not(.state-exc) .df-label {
        color: #0f172a;
      }
      body[data-theme="light"] .card-poster-wrap,
      body[data-theme="light"] :is(.card-poster-wrap img, .card > img) {
        background: #e2e8f0;
      }
      body[data-theme="light"] :is(.skeleton-poster, .skeleton-line) {
        background: linear-gradient(90deg, #e2e8f0 25%, #f1f5f9 50%, #e2e8f0 75%);
        background-size: 200% 100%;
      }
      body[data-theme="light"] .floating-filter-bar {
        background: rgba(255, 255, 255, 0.92);
        border-color: #cbd5e1;
        box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06);
      }
      body[data-theme="light"] :is(.sort-select, .mode-filter-select, .new-filter-select) {
        background-color: #f8fafc;
        color: #0f172a;
        border-color: #cbd5e1;
        color-scheme: light;
      }
      body[data-theme="light"] :is(.sort-select option, .mode-filter-select option, .new-filter-select option) {
        background-color: #ffffff;
        color: #0f172a;
      }
      body[data-theme="light"] :is(.mode-filter-select.active-mode, .new-filter-select.active-new) {
        background-color: #e0f2fe;
        border-color: #0284c7;
        color: #0c4a6e;
      }
      @media (hover: hover) {
        body[data-theme="light"] :is(.sort-select, .mode-filter-select, .new-filter-select):hover {
          background-color: #e0f2fe;
          border-color: #0284c7;
          color: #0c4a6e;
        }
      }
      body[data-theme="light"] :is(.sort-select, .mode-filter-select, .new-filter-select):is(.spatial-focus, :focus-visible) {
        background-color: #bae6fd;
        border-color: #0284c7;
        outline: 2px solid #0284c7;
        outline-offset: 2px;
        box-shadow: 0 0 0 2.5px #0284c7, 0 0 12px rgba(2, 132, 199, 0.35);
        color: #0c4a6e;
      }
      body[data-theme="light"] .hero-stage-wrap {
        background: #0b0c0f;
      }
      body[data-theme="light"] .hero {
        margin: 0;
        border-radius: 0;
        border: none;
        border-bottom: 1px solid rgba(17, 20, 24, 0.12);
        box-shadow: none;
        background: #0b0c0f;
      }
      body[data-theme="light"] .hero-collapsed-strip {
        background: #ffffff;
        border-color: #d4d8e0;
        color: #111418;
        box-shadow: 0 2px 10px rgba(17, 20, 24, 0.05);
      }
      body[data-theme="light"] .worlds-portal-tray {
        background: #f8fafc;
        border-top-color: #cbd5e1;
      }
      body[data-theme="light"] .world-portal-card {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #0f172a;
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
      }
      body[data-theme="light"] .world-portal-card.spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
      }
      body[data-theme="light"] .world-portal-name {
        color: #0f172a;
      }
      body[data-theme="light"] .world-portal-sub {
        color: #475569;
      }
      body[data-theme="light"] .worlds-search-input {
        background: #ffffff;
        color: #0f172a;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] #smartPageIndicatorBtn.is-scrolling-active,
      body[data-theme="light"] #smartPageIndicatorBtn.spatial-focus {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
        box-shadow: 0 10px 26px rgba(2, 132, 199, 0.28);
      }
      body[data-theme="light"] .shortcut-cheat-card {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .shortcut-cheat-card b {
        color: #0f172a;
      }
      body[data-theme="light"] .shortcut-cheat-card code {
        background: #e0f2fe;
        border-color: rgba(2, 132, 199, 0.24);
        color: #0369a1;
      }
      body[data-theme="light"] .scale-label {
        color: #0f172a;
      }
      body[data-theme="light"] .scale-row {
        border-bottom-color: #e2e8f0;
      }
      /* Light-Mode Lesbarkeits-Schutz für Inline-Farben in Modals, Detailansicht, Panels & Formularen */
      body[data-theme="light"] :is(:is(.modal-body, .detail-content-body, .panel-box, .submodal-box) :is([style*="background:#141414"], [style*="background:rgba(15,23,42"], [style*="background:rgba(2,6,23"], [style*="background:rgba(30,41,59"]), .modal-body [style*="background:rgba(255,255,255,0.04)"], .panel-box :is([style*="background:#101016"], [style*="background:#101018"], [style*="background:#15151e"], [style*="background:#161620"], [style*="background:#181822"], [style*="background:#181824"])) {
        background: var(--tp-light-override-bg) !important;
        color: var(--tp-light-override-text) !important;
        border-color: var(--tp-light-override-border) !important;
      }
      body[data-theme="light"] :is(.modal-body, .detail-content-body, .panel-box, .sidebar-body, .submodal-box, .tp-overlay-card, .tp-acc-modal) :is([style*="color:#f8fafc"], [style*="color:#f3f4f6"], [style*="color:#f1f5f9"], [style*="color:#e2e8f0"], [style*="color:#cbd5e1"]),
      body[data-theme="light"] :is(.modal-body, .detail-content-body, .panel-box, .submodal-box, .tp-overlay-card, .tp-acc-modal) [style*="color:#fff"]:not(.btn):not(.ep-code-badge) {
        color: var(--tp-light-override-text) !important;
      }
      body[data-theme="light"] .panel-box .tp-dark-showcase-card :is([style*="color:#f8fafc"], [style*="color:#f3f4f6"], [style*="color:#f1f5f9"], [style*="color:#e2e8f0"], [style*="color:#cbd5e1"]),
      body[data-theme="light"] .panel-box .tp-dark-showcase-card [style*="color:#fff"]:not(.btn):not(.ep-code-badge),
      body[data-theme="light"] .tp-dark-showcase-card :is([style*="color:#f8fafc"], [style*="color:#f3f4f6"], [style*="color:#f1f5f9"], [style*="color:#e2e8f0"], [style*="color:#cbd5e1"]),
      body[data-theme="light"] .tp-dark-showcase-card [style*="color:#fff"]:not(.btn):not(.ep-code-badge) {
        color: #f8fafc !important;
      }
      body[data-theme="light"] :is(:is(.modal-body, .detail-content-body, .panel-box, .sidebar-body, .submodal-box, .tp-overlay-card, .tp-acc-modal, .worker-health-monitor-mount) :is([style*="color:#fde68a"], [style*="color:#fef3c7"]), :is(.modal-body, .detail-content-body, .panel-box, .tp-overlay-card, .tp-acc-modal) [style*="color:#fcd34d"], :is(.modal-body, .detail-content-body, .submodal-box, .tp-overlay-card, .tp-acc-modal) [style*="color:#fbbf24"]),
      body[data-theme="light"] .panel-box [style*="color:#fbbf24"]:not(.btn) {
        color: var(--tp-light-override-amber) !important;
      }
      body[data-theme="light"] :is(.modal-body, .detail-content-body, .panel-box, .submodal-box, .tp-overlay-card, .tp-acc-modal, .worker-health-monitor-mount) :is([style*="color:#34d399"], [style*="color:#6ee7b7"], [style*="color:#a7f3d0"]) {
        color: var(--tp-light-override-green) !important;
      }
      body[data-theme="light"] :is(:is(.modal-body, .detail-content-body, .panel-box, .submodal-box, .tp-overlay-card, .tp-acc-modal) :is([style*="color:#fca5a5"], [style*="color:#fda4af"], [style*="color:#f87171"]), .worker-health-monitor-mount :is([style*="color:#fda4af"], [style*="color:#f87171"])) {
        color: var(--tp-light-override-red) !important;
      }
      body[data-theme="light"] :is(:is(.modal-body, .detail-content-body, .panel-box, .submodal-box, .tp-overlay-card, .tp-acc-modal) :is([style*="color:#7dd3fc"], [style*="color:#bae6fd"], [style*="color:#e0f2fe"]), :is(.detail-content-body, .panel-box, .submodal-box, .tp-overlay-card, .tp-acc-modal) [style*="color:#38bdf8"], .panel-box [style*="color:#00f0ff"]) {
        color: var(--tp-light-override-sky) !important;
      }
      body[data-theme="light"] .tp-dark-showcase-card :is([style*="color:#38bdf8"], [style*="color:#00f0ff"]) {
        color: #38bdf8 !important;
      }
      body[data-theme="light"] .tp-dark-showcase-card :is([style*="color:#7dd3fc"], [style*="color:#bae6fd"], [style*="color:#e0f2fe"]) {
        color: #7dd3fc !important;
      }
      body[data-theme="light"] :is(:is(.modal-body, .detail-content-body, .panel-box, .sidebar-body, .submodal-box, .tp-overlay-card, .tp-acc-modal) [style*="color:#c4b5fd"], :is(.modal-body, .detail-content-body, .panel-box, .submodal-box, .tp-overlay-card, .tp-acc-modal) [style*="color:#e9d5ff"], .panel-box [style*="color:#a5b4fc"]) {
        color: var(--tp-light-override-indigo) !important;
      }
      body[data-theme="light"] .tp-meter-track {
        background: #e2e8f0 !important;
      }
      body[data-theme="light"] .btn.red {
        color: #ffffff !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] #smartPageIndicatorBtn:hover {
          background: #0284c7;
          border-color: #0284c7;
          color: #ffffff;
          box-shadow: 0 10px 26px rgba(2, 132, 199, 0.28);
        }
        body[data-theme="light"] :is(.btn.danger, .btn.blue, .btn.green, .btn.purple, .btn.amber):hover {
          color: #ffffff !important;
        }
      }
      /* Theme-adaptive Formular-, Karten- & Sub-Container-Klassen (Dark + Light) */
      .tma-input,
      .tma-select,
      .tma-textarea {
        background: var(--surface);
        color: var(--text);
        border: 1px solid rgba(255, 255, 255, 0.13);
        border-radius: 7px;
        padding: 7px 10px;
        font-size: 12px;
        box-sizing: border-box;
        transition: border-color 0.15s ease, box-shadow 0.15s ease;
      }
      .tma-input:focus,
      .tma-select:focus,
      .tma-textarea:focus {
        outline: none;
        border-color: #0ea5e9;
        box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.22);
      }
      .admin-surface-card {
        background: var(--surface);
        border: 1px solid rgba(255, 255, 255, 0.10);
        border-radius: 10px;
        padding: 12px;
        color: var(--text);
      }
      .admin-sub-box {
        background: var(--card);
        border: 1px solid rgba(255, 255, 255, 0.09);
        border-radius: 8px;
        padding: 9px 11px;
        color: var(--text);
      }
      .admin-code-pill {
        background: rgba(255, 255, 255, 0.07);
        color: #e5e7eb;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 5px;
        padding: 2px 6px;
        font-family: monospace;
      }
      body[data-theme="light"] :is(.tma-input, .tma-select, .tma-textarea) {
        background: #ffffff !important;
        color: #111418 !important;
        border-color: #b8c0cc !important;
      }
      body[data-theme="light"] .admin-surface-card {
        background: #ffffff !important;
        border-color: #d4d8e0 !important;
        color: #111418 !important;
        box-shadow: 0 1px 4px rgba(17, 20, 24, 0.04);
      }
      body[data-theme="light"] .admin-sub-box {
        background: #f6f7f9 !important;
        border-color: #d4d8e0 !important;
        color: #111418 !important;
      }
      body[data-theme="light"] .admin-code-pill {
        background: #eceff4 !important;
        color: #111418 !important;
        border-color: #d4d8e0 !important;
      }
      /* JSON-Backup-Import Schnellstart, Ziel-Auswahl & Cockpit Design (Dark + Light) */
      .backup-step-card {
        background: var(--card);
        border: 1px solid rgba(255, 255, 255, 0.10);
        border-radius: 10px;
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .backup-target-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 195px), 1fr));
        gap: 10px;
        align-items: end;
      }
      .backup-field-label {
        display: block;
        font-size: 11px;
        font-weight: 800;
        color: var(--muted);
        margin-bottom: 4px;
      }
      .backup-input,
      .backup-select {
        width: 100%;
        padding: 7px 10px;
        border-radius: 7px;
        background: var(--surface);
        color: var(--text);
        border: 1px solid rgba(255, 255, 255, 0.13);
        font-size: 12px;
        box-sizing: border-box;
        transition: border-color 0.15s ease, box-shadow 0.15s ease;
      }
      .backup-input:focus,
      .backup-select:focus {
        outline: none;
        border-color: #0ea5e9;
        box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.22);
      }
      .backup-cockpit-box {
        background: var(--surface);
        border: 1px solid rgba(255, 255, 255, 0.10);
        border-radius: 12px;
        padding: 14px;
        margin-top: 10px;
        font-variant-numeric: tabular-nums;
      }
      .backup-progress-track {
        width: 100%;
        height: 24px;
        background: var(--bg);
        border-radius: 999px;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.12);
        position: relative;
      }
      .worker-health-monitor-mount {
        font-variant-numeric: tabular-nums;
      }
      body[data-theme="light"] .backup-step-card {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] :is(.backup-input, .backup-select) {
        background: #ffffff !important;
        color: #0f172a !important;
        border-color: #94a3b8 !important;
      }
      body[data-theme="light"] .backup-cockpit-box {
        background: #ffffff;
        border-color: #cbd5e1;
        box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
      }
      body[data-theme="light"] .backup-progress-track {
        background: #e2e8f0;
        border-color: #94a3b8;
      }
      body[data-theme="light"] .worker-health-monitor-mount {
        background: #f8fafc !important;
        border-color: #cbd5e1 !important;
        color: #0f172a !important;
      }
      body[data-theme="light"] :is(.worker-health-monitor-mount :is([style*="background:#050913"], [style*="background:#070c18"]), .backup-cockpit-box [style*="background:#070c18"]) {
        background: var(--tp-light-override-bg-alt) !important;
        color: var(--tp-light-override-text) !important;
        border-color: var(--tp-light-override-border) !important;
      }
      body[data-theme="cyberpunk"] {
        color-scheme: dark;
        --bg: #05030b;
        --surface: #0a0716;
        --card: #100b21;
        --bg-elevated: #17112e;
        --bg-surface: var(--surface);
        --bg-surface-elevated: var(--card);
        --bg-surface-hover: var(--bg-elevated);
        --border-subtle: rgba(148, 163, 255, 0.14);
        --accent-primary: #00d8f0;
        --danger: #f43f8e;
        --blue: #00d8f0;
        --text: #eef6ff;
        --text-main: #eef6ff;
        --muted: #a4a2c8;
        --text-muted: #a4a2c8;
        --inc-bg: rgba(0, 229, 160, 0.13);
        --inc-border: rgba(0, 229, 160, 0.54);
        --inc-text: #5eead4;
        --inc-solid: #00d693;
        --exc-bg: rgba(244, 63, 142, 0.14);
        --exc-border: rgba(244, 63, 142, 0.54);
        --exc-text: #ff99c8;
        --exc-solid: #f43f8e;
        --tp-border-control: rgba(148, 163, 255, 0.18);
        --tp-border-panel: rgba(0, 216, 240, 0.22);
        --tp-hover-bg: rgba(0, 216, 240, 0.13);
        --tp-hover-border: rgba(0, 216, 240, 0.68);
        --tp-hover-text: #f0fdff;
        --tp-hover-accent: #67f0ff;
        --tp-focus-ring: #00e5ff;
        --tp-focus-ring-gap: #05030b;
        --tp-ring-soft: rgba(0, 216, 240, 0.28);
        --tp-skeleton-base: #130e26;
        --tp-skeleton-shine: rgba(0, 216, 240, 0.14);
        --tp-skeleton-border: rgba(148, 163, 255, 0.14);
      }
      body[data-theme="cyberpunk"]:not([data-device="tv"]) {
        background-color: #05030b;
        background-image:
          radial-gradient(ellipse 84% 36% at 50% 0%, rgba(124, 58, 237, 0.10) 0%, transparent 72%);
        background-repeat: no-repeat;
      }
      body[data-theme="cyberpunk"] header {
        background: rgba(9, 6, 20, 0.96);
        border-bottom: 1px solid rgba(0, 229, 255, 0.24);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.56);
      }
      body[data-theme="cyberpunk"] :is(.modal, .tp-overlay-card, .tp-acc-modal, .sidebar-drawer, .sidebar-right-subpanel, .search-autocomplete-box, .search-genre-dropdown-overlay) {
        background: #0a0716;
        border: 1px solid rgba(0, 229, 255, 0.24);
        box-shadow: 0 20px 52px rgba(0, 0, 0, 0.78);
      }
      body[data-theme="cyberpunk"] :is(.tp-overlay-title, .section-title, .tp-acc-card-title) {
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] :is(.tp-acc-card, .tp-acc-drawer, .sidebar-section, .direct-filter-card) {
        background: #100b21;
        border-color: rgba(148, 163, 255, 0.14);
      }
      body[data-theme="cyberpunk"] .tp-acc-drawer[open] {
        border-color: rgba(0, 229, 255, 0.36);
        box-shadow: none;
      }
      body[data-theme="cyberpunk"] .tp-acc-drawer[open] > .tp-acc-drawer-summary {
        color: #7df4ff;
        background: rgba(0, 229, 255, 0.06);
      }
      body[data-theme="cyberpunk"] .card .card-poster-wrap {
        border: 1px solid rgba(148, 163, 255, 0.14);
      }
      body[data-theme="cyberpunk"] :is(.tma-input, .search-bar) {
        background: #080514;
        border-color: rgba(148, 163, 255, 0.22);
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] :is(.search-input-wrap, .search-bar-inner) {
        background: transparent;
        border-color: transparent;
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] :is(.tma-input, #searchInput):focus-visible {
        border-color: #00e5ff;
        outline-color: #00e5ff;
        box-shadow: 0 0 0 2px rgba(0, 229, 255, 0.22);
      }
      body[data-theme="cyberpunk"] .btn:not(.green):not(.blue):not(.danger):not(.red):not(.active):not(.amber) {
        background: #150f29;
        border-color: rgba(148, 163, 255, 0.18);
        color: #e6f2ff;
      }
      body[data-theme="cyberpunk"] .btn.green,
      body[data-theme="cyberpunk"] .hero-btn-play {
        background: #00e5a0;
        border-color: #34f5b8;
        color: #04130f;
        font-weight: 800;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
      }
      body[data-theme="cyberpunk"] :is(.btn.blue, .btn.active, .tp-acc-seg-btn.is-active, .media-mode-tab.active-movie, .media-mode-tab.active-series, .f-pill.inc) {
        background: rgba(0, 229, 255, 0.16);
        border-color: rgba(0, 229, 255, 0.62);
        color: #e6fcff;
        box-shadow: none;
      }
      body[data-theme="cyberpunk"] :is(.btn.danger, .btn.red) {
        background: rgba(255, 46, 147, 0.14);
        border-color: rgba(255, 46, 147, 0.56);
        color: #ff99cc;
      }
      body[data-theme="cyberpunk"] .tp-acc-drawer-summary-meta {
        color: #7df4ff;
      }
      body[data-theme="cyberpunk"] #tpHeaderVipBadge {
        background: rgba(255, 46, 147, 0.20);
        color: #ff99cc;
        border-color: rgba(255, 46, 147, 0.58);
        box-shadow: none;
      }
      body[data-theme="cyberpunk"] .tp-search-hit-count {
        background: rgba(0, 229, 255, 0.12);
        border-color: rgba(0, 229, 255, 0.42);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] #hudToast {
        background: #100b21;
        border: 1px solid rgba(0, 229, 255, 0.48);
        color: #eef6ff;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.72);
      }
      body[data-theme="cyberpunk"] .tp-acc-drawer-summary:is(.spatial-focus, :focus-visible),
      body[data-theme="cyberpunk"] .tp-acc-drawer .btn:is(.spatial-focus, :focus-visible),
      body[data-theme="cyberpunk"] .tp-acc-drawer .tp-acc-input:is(.spatial-focus, :focus-visible) {
        outline-color: #00e5ff;
      }
      body[data-theme="cyberpunk"] .tp-ref-pill.is-open { color: #5eead4; border-color: rgba(0, 229, 160, 0.52); background: rgba(0, 229, 160, 0.13); }
      body[data-theme="cyberpunk"] .tp-ref-pill.is-used { color: #7df4ff; border-color: rgba(0, 229, 255, 0.52); background: rgba(0, 229, 255, 0.13); }
      body[data-theme="cyberpunk"] .tp-ref-pill.is-revoked { color: #ff8cc6; border-color: rgba(255, 46, 147, 0.56); background: rgba(255, 46, 147, 0.14); }
      body[data-theme="cyberpunk"] .card.spatial-focus .card-poster-wrap {
        border-color: #00e5ff;
        box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.28), 0 0 0 1.5px #05030b, 0 0 0 3.2px #00e5ff, 0 12px 26px rgba(0, 0, 0, 0.62);
      }
      body[data-theme="cyberpunk"][data-device="tv"] :is(.modal, .tp-overlay-card, .tp-acc-modal, .tp-acc-drawer, .sidebar-drawer, .sidebar-right-subpanel, #hudToast, .btn, .hero-btn-play, #tpHeaderVipBadge, .tma-input, .card.spatial-focus .card-poster-wrap) {
        box-shadow: none !important;
      }
      body[data-theme="cyberpunk"][data-device="tv"] header {
        box-shadow: none !important;
        border-bottom: 1.5px solid rgba(0, 229, 255, 0.45) !important;
      }
      @media (hover: hover) and (pointer: fine) {
        body[data-theme="light"]:not(.kb-nav-active):not(.touch-nav-active) .world-portal-card:hover {
          background: #e0f2fe;
          border-color: #0284c7;
        }
        body[data-theme="cyberpunk"]:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-poster-wrap {
          border-color: var(--tp-focus-ring, #00e5ff);
          box-shadow: 0 0 0 1px var(--tp-ring-soft, rgba(0, 216, 240, 0.26)), 0 12px 24px rgba(0, 0, 0, 0.56);
        }
      }
      /* Barrierefreier Farbenblind-Modus (Okabe-Ito Blau vs. Orange statt Grün vs. Rot) */
      body[data-colorblind="1"]:not([data-theme="light"]) {
        --inc-bg: rgba(0, 114, 178, 0.28);
        --inc-border: #38bdf8;
        --inc-text: #7dd3fc;
        --inc-solid: #0284c7;
        --exc-bg: rgba(213, 94, 0, 0.28);
        --exc-border: #fb923c;
        --exc-text: #fdba74;
        --exc-solid: #ea580c;
      }
      body[data-colorblind="1"] .f-pill.inc,
      body[data-colorblind="1"] .direct-filter-card.state-inc {
        border-style: solid;
        border-width: 2px;
      }
      body[data-colorblind="1"] .f-pill.exc,
      body[data-colorblind="1"] .direct-filter-card.state-exc {
        border-style: dashed;
        border-width: 2px;
      }
      * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
      html {
        color-scheme: dark;
        font-size: calc(16px * var(--scale-all));
        scroll-padding-top: var(--sticky-header-offset, 74px);
        scroll-padding-bottom: max(28px, calc(env(safe-area-inset-bottom, 0px) + 20px));
        overscroll-behavior-y: none;
        scrollbar-gutter: stable;
        scrollbar-width: thin;
        scrollbar-color: rgba(148, 163, 184, 0.32) transparent;
      }
      html[data-theme="light"] {
        color-scheme: light;
        scrollbar-color: rgba(15, 23, 42, 0.24) transparent;
      }
      html[data-theme="cyberpunk"] {
        color-scheme: dark;
        scrollbar-color: rgba(0, 240, 255, 0.55) #070316;
      }
      body {
        background: var(--bg);
        color: var(--text);
        font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
        text-rendering: optimizeLegibility;
        line-height: 1.42;
        letter-spacing: -0.005em;
        padding-bottom: max(32px, calc(env(safe-area-inset-bottom, 0px) + 24px));
        overflow-x: hidden;
        overscroll-behavior-y: none;
        font-size: calc(14px * var(--scale-text));
        transition: background-color 0.2s ease, color 0.2s ease;
        scroll-padding-top: var(--sticky-header-offset, 74px);
        scroll-padding-bottom: max(28px, calc(env(safe-area-inset-bottom, 0px) + 20px));
        --ambi-1: 14, 165, 233;
        --ambi-2: 56, 189, 248;
        --ambi-3: 30, 64, 175;
      }
      .ui-ico {
        width: 15px;
        height: 15px;
        display: inline-block;
        flex-shrink: 0;
        overflow: visible;
        vertical-align: middle;
        stroke: currentColor;
        fill: none;
        stroke-width: 1.95;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .ui-ico-sm {
        width: 13.5px;
        height: 13.5px;
      }
      .ui-ico-xs {
        width: 12px;
        height: 12px;
      }
      .ui-ico-fill {
        fill: currentColor;
        stroke: none;
      }
      .ui-inline {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .delivery-pill-btn,
      .page-counter-pill,
      .detail-active-filter-chip,
      .season-tab-btn,
      .ep-ghost-btn,
      .ep-autofill-badge,
      .flix-version-badge,
      .stream-meta-pill,
      .ac-group-title,
      .ac-header-row > span {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      #appRoot,
      #resultsGridContainer,
      .carousel {
        scroll-padding-top: var(--sticky-header-offset, 74px);
        scroll-padding-bottom: max(28px, calc(env(safe-area-inset-bottom, 0px) + 20px));
      }
      .btn,
      .f-pill,
      .ff-tab-btn,
      .world-portal-card,
      .ep-title,
      #searchInput,
      .search-scope-select {
        scroll-margin-top: var(--sticky-header-offset, 74px);
        scroll-margin-bottom: 28px;
      }
      /* Geräte-spezifische automatische Anpassung (User-Agent) */
      body[data-device="tv"] .carousel {
        grid-template-columns: repeat(auto-fill, minmax(min(100%, calc(132px * var(--scale-cover))), 1fr));
        column-gap: clamp(8px, calc(12px * var(--scale-cover)), 22px);
        row-gap: clamp(12px, calc(16px * var(--scale-cover)), 28px);
      }
      body[data-device="mobile"] header {
        --top-bar-h: clamp(40px, calc(42px * var(--scale-topbar, 1)), 48px);
        padding: calc(clamp(5px, calc(6px * var(--scale-topbar, 1)), 9px) + var(--tg-safe-top, 0px)) calc(clamp(6px, calc(8px * var(--scale-topbar, 1)), 12px) + var(--tg-safe-right, 0px)) clamp(5px, calc(6px * var(--scale-topbar, 1)), 9px) calc(clamp(6px, calc(8px * var(--scale-topbar, 1)), 12px) + var(--tg-safe-left, 0px));
        gap: clamp(4px, calc(5px * var(--scale-topbar, 1)), 8px);
      }
      body[data-device="mobile"] .brand-logo {
        font-size: clamp(13px, calc(15px * var(--scale-topbar, 1)), 18px);
      }
      body[data-device="mobile"] .carousel {
        grid-template-columns: repeat(auto-fill, minmax(min(100%, calc(106px * var(--scale-cover))), 1fr));
        column-gap: clamp(6px, calc(10px * var(--scale-cover)), 18px);
        row-gap: clamp(12px, calc(16px * var(--scale-cover)), 24px);
      }
