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
    if (env?.ALLOWED_ORIGINS) {
      String(env.ALLOWED_ORIGINS).split(",").forEach(addOrigin);
    }
    const reqOrigin = request && request.headers ? String(request.headers.get("Origin") || "").trim() : "";
    const headers = {
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Telegram-Init-Data, X-Telegram-Launch-Token, X-Tma-Settings",
      "Access-Control-Expose-Headers": "Date, Retry-After, ETag",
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

  // Zentrale Auth-Weiche für alle TMA-Requests:
  // 1. Prüft gültiges Session-Token (Authorization: Bearer ...)
  // 2. Oder prüft kryptografisch signiertes Telegram initData (X-Telegram-Init-Data)
  // 3. Ohne beides -> Strikter Gast-Modus (chatId = "guest", kein Speicher, kein Zugriff auf fremde IDs!)
  async function resolveTmaAuthContext(request, env, options = {}) {
    const failureReasons = [];
    const skipUserDbLookup = Boolean(options && options.skipUserDbLookup);
    const authHeader = request.headers.get("Authorization") || "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (bearerToken) {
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
            authMethod: verifiedToken.authMethod || "token",
            hasInitData: Boolean(verifiedToken.hasInitData),
            chatId: String(verifiedToken.telegramId),
            user: liteUserProfile,
            authFailureReason: null
          };
        }
        const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
        const dbLookup = await getUserByTelegramIdFromD1(env, verifiedToken.telegramId, false, { returnErrorMeta: true }).catch(() => ({ row: null, d1ReadFailed: hasD1 }));
        const dbRow = dbLookup?.row || null;
        const d1ReadFailed = Boolean(hasD1 && !dbRow && dbLookup?.d1ReadFailed);
        // Nur ohne aktives D1 (KV-/Sandbox-Modus) dürfen Token-Flags als Fallback dienen.
        // Ist D1 aktiv und der Nutzer existiert dort nicht mehr, keine alten Privilegien aus dem Token wiederherstellen (env.ADMIN_IDS bleibt via formatUserRowForClient erhalten).
        const allowTokenRoleFallback = !hasD1;
        const userProfile = formatUserRowForClient(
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
        return {
          isAuthenticated: true,
          isGuest: false,
          authMethod: verifiedToken.authMethod || "token",
          hasInitData: Boolean(verifiedToken.hasInitData),
          chatId: String(verifiedToken.telegramId),
          user: userProfile,
          d1Unavailable: Boolean(d1ReadFailed && !userProfile?.isAdmin),
          authFailureReason: null
        };
      }
      failureReasons.push(bearerToken.startsWith("tp1s.") ? "v1_token_not_legacy_tma" : "invalid_or_expired_bearer_token");
    }

    const rawInitData = request.headers.get("X-Telegram-Init-Data") || "";
    const effectiveBotToken = String(env?.TELEGRAM_BOT_TOKEN || env?.BOT_TOKEN || "").trim();
    if (rawInitData) {
      const verifiedInit = await verifyTelegramInitDataHmac(rawInitData, effectiveBotToken, env);
      if (verifiedInit.ok && verifiedInit.user) {
        const userProfile = await upsertTelegramUserInD1(env, verifiedInit.user);
        return {
          isAuthenticated: true,
          isGuest: false,
          authMethod: "initData",
          hasInitData: true,
          chatId: String(verifiedInit.user.id),
          user: userProfile,
          d1Unavailable: Boolean(userProfile?._d1Unavailable && !userProfile?.isAdmin),
          authFailureReason: null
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
        const launchLookup = await getUserByTelegramIdFromD1(env, verifiedLaunch.chatId, false, { returnErrorMeta: true }).catch(() => ({ row: null, d1ReadFailed: hasD1Launch }));
        const existingRow = launchLookup?.row || null;
        const launchD1Failed = Boolean(hasD1Launch && !existingRow && launchLookup?.d1ReadFailed);
        const userProfile = (existingRow && existingRow.telegram_id)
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
        return {
          isAuthenticated: true,
          isGuest: false,
          authMethod: "tgLaunch",
          hasInitData: true,
          chatId: String(verifiedLaunch.chatId),
          user: userProfile,
          d1Unavailable: Boolean((launchD1Failed || userProfile?._d1Unavailable) && !userProfile?.isAdmin),
          authFailureReason: null
        };
      }
      failureReasons.push("invalid_or_expired_launch_token");
    }

    // Kein gültiges initData, kein gültiger Launch-Token & kein eingeloggter Account -> Gast-Modus ohne Speicher!
    return {
      isAuthenticated: false,
      isGuest: true,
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
    <meta name="theme-color" content="#080c14" />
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
    <script defer src="https://telegram.org/js/telegram-web-app.js"></script>
    <!-- @TMA_STATIC_CSS_START -->
    <style>
      :root {
        --bg: #0b0c0f;
        --surface: #13151a;
        --card: #1a1d24;
        --bg-elevated: #22262f;
        --border-subtle: rgba(255, 255, 255, 0.09);
        --red: #0ea5e9;
        --accent-primary: #38bdf8;
        --danger: #e11d48;
        --blue: #0ea5e9;
        --purple: #0284c7;
        --text: #f3f4f6;
        --text-main: #f3f4f6;
        --muted: #9ca3af;
        --text-muted: #9ca3af;
        --inc-bg: rgba(16, 185, 129, 0.16);
        --inc-border: rgba(16, 185, 129, 0.56);
        --inc-text: #6ee7b7;
        --inc-solid: #10b981;
        --exc-bg: rgba(244, 63, 94, 0.14);
        --exc-border: rgba(244, 63, 94, 0.50);
        --exc-text: #fda4af;
        --exc-solid: #e11d48;
        --scale-all: 1;
        --scale-text: 1;
        --scale-cover: 1;
        --scale-menu: 1;
        --radius-sm: 8px;
        --radius-md: 12px;
        --radius-lg: 16px;
        --ctrl-h: calc(36px * var(--scale-menu));
        --sticky-header-height: calc(54px * var(--scale-menu));
        --sticky-header-offset: calc(var(--sticky-header-height) + 20px);
        --tg-safe-top: env(safe-area-inset-top, 0px);
        --tg-safe-bottom: env(safe-area-inset-bottom, 0px);
        --tg-safe-left: env(safe-area-inset-left, 0px);
        --tg-safe-right: env(safe-area-inset-right, 0px);
      }
      /* Goldener Schnitt (1 : 1.618 -> 61.8% : 38.2%) Grid-Architektur */
      .golden-grid {
        display: grid;
        grid-template-columns: minmax(0, 1.618fr) minmax(270px, 1fr);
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
        --bg: #f6f7f9;
        --surface: #ffffff;
        --card: #ffffff;
        --bg-elevated: #eceff4;
        --border-subtle: rgba(17, 20, 24, 0.10);
        --red: #0284c7;
        --accent-primary: #0284c7;
        --danger: #dc2626;
        --blue: #0284c7;
        --purple: #0369a1;
        --text: #111418;
        --text-main: #111418;
        --muted: #525a69;
        --text-muted: #525a69;
        --inc-bg: rgba(16, 185, 129, 0.13);
        --inc-border: #059669;
        --inc-text: #047857;
        --inc-solid: #059669;
        --exc-bg: rgba(239, 68, 68, 0.11);
        --exc-border: #dc2626;
        --exc-text: #b91c1c;
        --exc-solid: #dc2626;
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
      body[data-theme="light"] .bottom-nav {
        background: rgba(255, 255, 255, 0.96);
        border-color: rgba(17, 20, 24, 0.10);
        box-shadow: 0 2px 10px rgba(17, 20, 24, 0.04);
      }
      body[data-theme="light"] .brand-logo {
        color: #111418;
        background: #f2f4f7;
        border-color: #d4d8e0;
        box-shadow: none;
      }
      body[data-theme="light"] .brand-logo:hover,
      body[data-theme="light"] .brand-logo.spatial-focus,
      body[data-theme="light"] .brand-logo:focus-visible {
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
      body[data-theme="light"] .btn:not(.red):not(.danger):not(.blue):not(.green):not(.purple):not(.amber):not(.active):not(.close-slate):hover {
        background: #e2e8f0;
        color: #0f172a;
        border-color: #94a3b8;
      }
      body[data-theme="light"] .btn.close-slate {
        background: rgba(15, 23, 42, 0.05);
        color: #334155;
        border-color: rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .btn.close-slate:hover,
      body[data-theme="light"] .btn.close-slate:focus-visible {
        background: rgba(15, 23, 42, 0.11);
        color: #0f172a;
        border-color: rgba(15, 23, 42, 0.26);
      }
      body[data-theme="light"] .btn.close-slate.tp-close-btn.is-glass {
        background: rgba(15, 23, 42, 0.72);
        border-color: rgba(255, 255, 255, 0.26);
        color: #f8fafc;
      }
      body[data-theme="light"] .btn.close-slate.tp-close-btn.is-glass:hover,
      body[data-theme="light"] .btn.close-slate.tp-close-btn.is-glass:focus-visible {
        background: rgba(15, 23, 42, 0.92);
        border-color: rgba(255, 255, 255, 0.44);
        color: #ffffff;
      }
      body[data-theme="light"] .tp-view-header,
      body[data-theme="light"] .tp-subbox-header {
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
      body[data-theme="light"] .btn.blue:hover {
        background: #0284c7;
        border-color: #0369a1;
        color: #ffffff;
      }
      body[data-theme="light"] .btn.green {
        background: #d1fae5;
        border-color: #10b981;
        color: #065f46;
      }
      body[data-theme="light"] .btn.green:hover {
        background: #059669;
        border-color: #047857;
        color: #ffffff;
      }
      body[data-theme="light"] .btn.purple {
        background: #e0e7ff;
        border-color: #818cf8;
        color: #3730a3;
      }
      body[data-theme="light"] .btn.purple:hover {
        background: #4f46e5;
        border-color: #4338ca;
        color: #ffffff;
      }
      body[data-theme="light"] .btn.amber {
        background: #fef3c7;
        border-color: #f59e0b;
        color: #92400e;
      }
      body[data-theme="light"] .btn.amber:hover {
        background: #d97706;
        border-color: #b45309;
        color: #ffffff;
      }
      body[data-theme="light"] .btn.danger {
        background: #fee2e2;
        border-color: #f87171;
        color: #991b1b;
      }
      body[data-theme="light"] .btn.danger:hover {
        background: #dc2626;
        border-color: #b91c1c;
        color: #ffffff;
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
      body[data-theme="light"] .media-mode-tab:not(.active-movie):not(.active-series):hover {
        background: rgba(17, 20, 24, 0.07);
        color: #111418;
      }
      body[data-theme="light"] .media-mode-tab.active-movie,
      body[data-theme="light"] .media-mode-tab.active-series {
        background: #111418;
        color: #ffffff;
        border-color: #111418;
        box-shadow: 0 1px 3px rgba(17, 20, 24, 0.16);
      }
      body[data-theme="light"] .media-mode-tab.active-movie:hover,
      body[data-theme="light"] .media-mode-tab.active-series:hover {
        background: #232830;
        color: #ffffff;
        border-color: #232830;
      }
      body[data-theme="light"] .search-bar {
        background: #ffffff;
        border-color: #d4d8e0;
        box-shadow: 0 1px 3px rgba(17, 20, 24, 0.04);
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
      body[data-theme="light"] .mobile-search-collapse-btn:hover {
        background: #e6e9ef;
        color: #111418;
      }
      body[data-theme="light"] .search-genre-trigger-btn {
        background-color: #f2f4f7;
        color: #111418;
        border-right-color: #d4d8e0;
      }
      body[data-theme="light"] .search-genre-trigger-btn:hover,
      body[data-theme="light"] .search-genre-trigger-btn.is-open {
        background-color: #e6e9ef;
        color: #111418;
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
      body[data-theme="light"] .search-genre-quick-reset:hover {
        background: #dc2626;
        border-color: #b91c1c;
        color: #ffffff;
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
      body[data-theme="light"] .genre-overlay-type-btn:not(.active):hover,
      body[data-theme="light"] .genre-overlay-type-btn:not(.active).spatial-focus {
        color: #111418;
        background: #e6e9ef;
      }
      body[data-theme="light"] .genre-overlay-type-btn.active,
      body[data-theme="light"] .genre-overlay-type-btn.active:hover {
        background: #111418;
        color: #ffffff;
        box-shadow: none;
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
      body[data-theme="light"] .genre-overlay-close-btn:hover,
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
      body[data-theme="light"] .genre-overlay-reset-btn:hover,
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
      body[data-theme="light"] .genre-overlay-chip:not(.active):hover,
      body[data-theme="light"] .genre-overlay-chip:not(.active).spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .genre-overlay-chip.active,
      body[data-theme="light"] .genre-overlay-chip.active:hover {
        background: #111418;
        border-color: #111418;
        color: #ffffff;
        box-shadow: none;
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
      body[data-theme="light"] .search-submit-btn:hover,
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
      body[data-theme="light"] .ac-close-mini-btn:hover,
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
      body[data-theme="light"] .ac-item-icon-box,
      body[data-theme="light"] .ac-item-thumb {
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
      body[data-theme="light"] .ac-item-action.ac-act-person,
      body[data-theme="light"] .ac-item-action.ac-act-all {
        color: #0369a1;
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.32);
      }
      body[data-theme="light"] .ac-item:hover,
      body[data-theme="light"] .ac-item.spatial-focus,
      body[data-theme="light"] .ac-item.ac-kb-active {
        background: #e0f2fe;
        border-color: #0284c7 !important;
        color: #075985;
      }
      body[data-theme="light"] .ac-item:hover .ac-item-action,
      body[data-theme="light"] .ac-item.spatial-focus .ac-item-action,
      body[data-theme="light"] .ac-item.ac-kb-active .ac-item-action {
        background: #ffffff;
        border-color: #0284c7;
      }
      body[data-theme="light"] .panel-box,
      body[data-theme="light"] .floating-filter-bar,
      body[data-theme="light"] .modal,
      body[data-theme="light"] .sidebar-drawer,
      body[data-theme="light"] .submodal-box {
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
      body[data-theme="light"] .ff-tab-btn:not(.open):not(.has-inc):hover {
        background: #e2e8f0;
        border-color: #94a3b8;
      }
      body[data-theme="light"] .ff-tab-btn.open {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .sort-select,
      body[data-theme="light"] .mode-filter-select,
      body[data-theme="light"] .new-filter-select {
        background-color: #f1f5f9;
        color: #0f172a;
        border-color: #cbd5e1;
        color-scheme: light;
      }
      body[data-theme="light"] .sort-select:hover,
      body[data-theme="light"] .mode-filter-select:hover,
      body[data-theme="light"] .new-filter-select:hover,
      body[data-theme="light"] .mode-filter-select.active-mode,
      body[data-theme="light"] .new-filter-select.active-new {
        background-color: #e0f2fe;
        color: #075985;
        border-color: #0284c7;
      }
      body[data-theme="light"] .sort-select option,
      body[data-theme="light"] .mode-filter-select option,
      body[data-theme="light"] .new-filter-select option,
      body[data-theme="light"] .search-scope-select option {
        background-color: #ffffff;
        color: #0f172a;
      }
      body[data-theme="light"] .sort-group {
        background: #f1f5f9;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .sort-group-label {
        color: #475569;
      }
      body[data-theme="light"] .sort-chip {
        color: #334155;
      }
      body[data-theme="light"] .sort-chip.active {
        background: #111418;
        color: #ffffff;
      }
      body[data-theme="light"] .recent-strip-bar {
        background: #ffffff;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .recent-strip-label {
        color: #334155;
      }
      body[data-theme="light"] .recent-chip {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .recent-chip:hover {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .recent-chip-title {
        color: #0f172a;
      }
      body[data-theme="light"] .recent-chip-del {
        background: #e2e8f0;
        color: #334155;
      }
      body[data-theme="light"] .recent-chip-del:hover,
      body[data-theme="light"] .recent-chip-del.spatial-focus {
        background: #dc2626;
        color: #ffffff;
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
        box-shadow: 0 0 0 2.5px #0284c7, 0 12px 24px rgba(15, 23, 42, 0.20);
      }
      body[data-theme="light"] .card-title {
        color: #0f172a;
      }
      body[data-theme="light"] .card.spatial-focus .card-title {
        color: #0369a1;
      }
      @media (hover: hover) and (pointer: fine) {
        body[data-theme="light"]:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-poster-wrap {
          border-color: #0284c7;
          box-shadow: 0 0 0 2.5px #0284c7, 0 12px 24px rgba(15, 23, 42, 0.20);
        }
        body[data-theme="light"]:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-title {
          color: #0369a1;
        }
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
      body[data-theme="light"] .cfi-hint-btn:hover {
        background: rgba(2, 132, 199, 0.12);
        color: #0369a1;
      }
      body[data-theme="light"] .cfi-hint-btn.is-static:hover {
        background: transparent;
        border-color: transparent;
        color: #334155;
      }
      body[data-theme="light"] .cfi-hint-btn kbd {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .pagination-bar {
        background: #ffffff;
        border-color: #cbd5e1;
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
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
      body[data-theme="light"] .page-jump-btn:not(.active):hover {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .wl-az-btn:not(.active) {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #334155;
      }
      body[data-theme="light"] .wl-az-btn:not(.active):hover {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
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
      body[data-theme="light"] .sidebar-menu-row:hover,
      body[data-theme="light"] .sidebar-menu-row.spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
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
      body[data-theme="light"] .scale-row {
        border-top-color: #e2e8f0;
      }
      body[data-theme="light"] .scale-label {
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-sub-divider {
        border-top-color: #cbd5e1;
      }
      body[data-theme="light"] .sidebar-sec-title,
      body[data-theme="light"] .sidebar-section-title {
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-acc-toggle,
      body[data-theme="light"] .sidebar-collapse-btn {
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-acc-toggle:hover,
      body[data-theme="light"] .sidebar-collapse-btn:hover {
        background: #e2e8f0;
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-acc-summary,
      body[data-theme="light"] .sidebar-collapse-meta {
        color: #0369a1;
      }
      body[data-theme="light"] .ff-spotlight-return-btn {
        background: #e0f2fe !important;
        border-color: #0284c7 !important;
        color: #075985 !important;
      }
      body[data-theme="light"] .ff-quick-reset-btn {
        background: #fee2e2 !important;
        border-color: #f87171 !important;
        color: #991b1b !important;
      }
      body[data-theme="light"] .ff-quick-reset-btn:hover,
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
      body[data-theme="light"] .recent-strip-scroll-btn:hover,
      body[data-theme="light"] .recent-strip-scroll-btn.spatial-focus {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      body[data-theme="light"] .catalog-edge-trigger-left,
      body[data-theme="light"] .catalog-edge-trigger-right {
        background: rgba(255, 255, 255, 0.92);
        border-color: #cbd5e1;
        color: #334155;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .catalog-edge-trigger-left:hover,
      body[data-theme="light"] .catalog-edge-trigger-right:hover {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0369a1;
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
      body[data-theme="light"] .rm-ctrl-select,
      body[data-theme="light"] .rm-ctrl-input {
        background: #f8fafc;
        color: #0f172a;
        border-color: #cbd5e1;
        color-scheme: light;
      }
      body[data-theme="light"] .rm-ctrl-select.rm-ctrl-active,
      body[data-theme="light"] .rm-ctrl-input.rm-ctrl-active {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .rm-time-filter-group {
        background: #f1f5f9;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .rm-year-clear-btn {
        background: #e2e8f0;
        color: #0f172a;
      }
      body[data-theme="light"] .rm-year-clear-btn:hover,
      body[data-theme="light"] .rm-year-clear-btn.spatial-focus {
        background: #dc2626;
        color: #ffffff;
      }
      body[data-theme="light"] .rm-az-chip {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #334155;
      }
      body[data-theme="light"] .rm-az-chip.active,
      body[data-theme="light"] .rm-az-chip:hover,
      body[data-theme="light"] .rm-az-chip.spatial-focus {
        background: #111418;
        border-color: #111418;
        color: #ffffff;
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
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn:hover,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn:hover .tv-elev-arrow,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus .tv-elev-arrow,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover .tv-elev-arrow,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus .tv-elev-arrow,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn:hover .tv-elev-count-badge,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus .tv-elev-count-badge,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover .tv-elev-count-badge,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus .tv-elev-count-badge {
        color: #075985;
      }
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn:hover .tv-elev-count-badge,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus .tv-elev-count-badge,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover .tv-elev-count-badge,
      body[data-theme="light"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus .tv-elev-count-badge {
        background: #bae6fd;
        border-color: #38bdf8;
      }
      body[data-theme="light"] .elevator-backdrop,
      body[data-theme="light"] .sidebar-backdrop {
        background: rgba(15, 23, 42, 0.36);
      }
      .account-info-grid {
        font-size: 12px;
        color: #cbd5e1;
        line-height: 1.65;
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
        gap: 6px;
        background: rgba(15, 23, 42, 0.55);
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.06);
      }
      .account-sub-note {
        font-size: 11.5px;
        color: #cbd5e1;
        line-height: 1.45;
        margin-bottom: 8px;
      }
      .account-login-shell {
        border-color: rgba(56, 189, 248, 0.4);
        background: linear-gradient(145deg, rgba(11, 16, 33, 0.95), rgba(16, 16, 24, 0.96));
      }
      .account-tier-pill-std {
        background: rgba(148, 163, 184, 0.15);
        color: #cbd5e1;
        border: 1px solid rgba(148, 163, 184, 0.28);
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
      body[data-theme="light"] .account-sub-note {
        color: #334155;
      }
      body[data-theme="light"] .account-login-shell {
        border-color: #7dd3fc;
        background: #f8fafc;
      }
      body[data-theme="light"] .account-tier-pill-std {
        background: #e2e8f0;
        color: #1e293b;
        border-color: #cbd5e1;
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
      body[data-theme="light"] .sidebar-account-btn.is-auth:hover {
        background: #d1fae5 !important;
        border-color: #059669 !important;
        color: #064e3b !important;
      }
      body[data-theme="light"] .sidebar-account-btn.is-guest {
        background: #f0f9ff !important;
        border-color: #38bdf8 !important;
        color: #075985 !important;
      }
      body[data-theme="light"] .sidebar-account-btn.is-guest:hover {
        background: #e0f2fe !important;
        border-color: #0284c7 !important;
        color: #0c4a6e !important;
      }
      body[data-theme="light"] .sidebar-account-btn .sidebar-account-cta {
        color: #334155 !important;
      }
      body[data-theme="light"] .sync-badge {
        background: rgba(16, 185, 129, 0.14);
        border-color: #059669;
        color: #047857;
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
      body[data-theme="light"] .df-btn.inc:hover,
      body[data-theme="light"] .df-btn.inc.active {
        background: var(--inc-solid);
        border-color: var(--inc-border);
        color: #ffffff;
      }
      body[data-theme="light"] .df-btn.exc:hover,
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
      body[data-theme="light"] .f-pill.neutral:hover {
        background: #e2e8f0;
        border-color: #94a3b8;
      }
      body[data-theme="light"] .detail-meta-grid,
      body[data-theme="light"] .ep-row,
      body[data-theme="light"] .modal-sub-box {
        background: #f8fafc !important;
        border-color: #cbd5e1 !important;
        color: #0f172a !important;
      }
      body[data-theme="light"] .ep-row.ep-watched {
        background: #ecfdf5 !important;
        border-color: #10b981 !important;
      }
      body[data-theme="light"] .ep-row.ep-next-up {
        background: #fffbeb !important;
        border-color: #f59e0b !important;
      }
      body[data-theme="light"] .detail-meta-label {
        color: #475569;
      }
      body[data-theme="light"] .stream-meta-pill {
        background: #e2e8f0;
        color: #0f172a;
        border-color: #cbd5e1;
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
      body[data-theme="light"] .flix-tabs-bar {
        background: #f1f5f9;
        border-bottom-color: #cbd5e1;
      }
      body[data-theme="light"] .flix-tab-btn {
        color: #475569;
      }
      body[data-theme="light"] .flix-tab-btn:hover,
      body[data-theme="light"] .flix-tab-btn.spatial-focus {
        color: #0f172a;
        background: rgba(15, 23, 42, 0.06);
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
      body[data-theme="light"] .card-poster-wrap img,
      body[data-theme="light"] .card > img {
        background: #e2e8f0;
      }
      body[data-theme="light"] .skeleton-poster,
      body[data-theme="light"] .skeleton-line {
        background: linear-gradient(90deg, #e2e8f0 25%, #f1f5f9 50%, #e2e8f0 75%);
        background-size: 200% 100%;
      }
      body[data-theme="light"] .floating-filter-bar,
      body[data-theme="light"] .pagination-bar {
        background: rgba(255, 255, 255, 0.92);
        border-color: #cbd5e1;
        box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06);
      }
      body[data-theme="light"] .sort-select,
      body[data-theme="light"] .mode-filter-select,
      body[data-theme="light"] .new-filter-select {
        background-color: #f8fafc;
        color: #0f172a;
        border-color: #cbd5e1;
        color-scheme: light;
      }
      body[data-theme="light"] .sort-select option,
      body[data-theme="light"] .mode-filter-select option,
      body[data-theme="light"] .new-filter-select option {
        background-color: #ffffff;
        color: #0f172a;
      }
      body[data-theme="light"] .sort-select:hover,
      body[data-theme="light"] .mode-filter-select:hover,
      body[data-theme="light"] .mode-filter-select.active-mode,
      body[data-theme="light"] .new-filter-select:hover,
      body[data-theme="light"] .new-filter-select.active-new {
        background-color: #e0f2fe;
        border-color: #0284c7;
        color: #0c4a6e;
      }
      body[data-theme="light"] .sort-select.spatial-focus,
      body[data-theme="light"] .mode-filter-select.spatial-focus,
      body[data-theme="light"] .new-filter-select.spatial-focus {
        background-color: #bae6fd;
        border-color: #0284c7;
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
      body[data-theme="light"] .hero-collapsed-title {
        color: #0f172a;
      }
      body[data-theme="light"] .hero-collapsed-meta {
        color: #475569;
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
      @media (hover: hover) and (pointer: fine) {
        body[data-theme="light"]:not(.kb-nav-active):not(.touch-nav-active) .world-portal-card:hover {
          background: #e0f2fe;
          border-color: #0284c7;
        }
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
      body[data-theme="light"] .catalog-back-to-top-fab,
      body[data-theme="light"] #smartPageIndicatorBtn {
        background: rgba(255, 255, 255, 0.94);
        border-color: #cbd5e1;
        color: #0f172a;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .catalog-back-to-top-fab:hover,
      body[data-theme="light"] .catalog-back-to-top-fab.spatial-focus,
      body[data-theme="light"] #smartPageIndicatorBtn.is-scrolling-active,
      body[data-theme="light"] #smartPageIndicatorBtn:hover,
      body[data-theme="light"] #smartPageIndicatorBtn.spatial-focus {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
        box-shadow: 0 10px 26px rgba(2, 132, 199, 0.28);
      }
      body[data-theme="light"] .modal-hero-banner h2,
      body[data-theme="light"] .modal-hero-banner h2 span {
        color: #ffffff !important;
        text-shadow: 0 2px 12px rgba(0, 0, 0, 0.95) !important;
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
        color: #0284c7;
      }
      body[data-theme="light"] .detail-collapse-btn {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .scale-label {
        color: #0f172a;
      }
      body[data-theme="light"] .scale-row {
        border-bottom-color: #e2e8f0;
      }
      /* Light-Mode Lesbarkeits-Schutz für Inline-Farben in Modals, Detailansicht, Panels & Formularen */
      body[data-theme="light"] .modal-body [style*="background:#090d16"],
      body[data-theme="light"] .modal-body [style*="background:#14141c"],
      body[data-theme="light"] .modal-body [style*="background:#14141d"],
      body[data-theme="light"] .modal-body [style*="background:#141414"],
      body[data-theme="light"] .modal-body [style*="background:#09090d"],
      body[data-theme="light"] .modal-body [style*="background:rgba(15,23,42"],
      body[data-theme="light"] .modal-body [style*="background:rgba(2,6,23"],
      body[data-theme="light"] .modal-body [style*="background:rgba(30,41,59"],
      body[data-theme="light"] .modal-body [style*="background:rgba(255,255,255,0.04)"],
      body[data-theme="light"] .detail-content-body [style*="background:#090d16"],
      body[data-theme="light"] .detail-content-body [style*="background:#14141c"],
      body[data-theme="light"] .detail-content-body [style*="background:#14141d"],
      body[data-theme="light"] .detail-content-body [style*="background:#141414"],
      body[data-theme="light"] .detail-content-body [style*="background:#09090d"],
      body[data-theme="light"] .detail-content-body [style*="background:rgba(15,23,42"],
      body[data-theme="light"] .detail-content-body [style*="background:rgba(2,6,23"],
      body[data-theme="light"] .detail-content-body [style*="background:rgba(30,41,59"],
      body[data-theme="light"] .panel-box [style*="background:#141414"],
      body[data-theme="light"] .panel-box [style*="background:#101015"],
      body[data-theme="light"] .panel-box [style*="background:#101016"],
      body[data-theme="light"] .panel-box [style*="background:#101018"],
      body[data-theme="light"] .panel-box [style*="background:#12121a"],
      body[data-theme="light"] .panel-box [style*="background:#141222"],
      body[data-theme="light"] .panel-box [style*="background:#15151e"],
      body[data-theme="light"] .panel-box [style*="background:#16161e"],
      body[data-theme="light"] .panel-box [style*="background:#16161f"],
      body[data-theme="light"] .panel-box [style*="background:#161620"],
      body[data-theme="light"] .panel-box [style*="background:#181822"],
      body[data-theme="light"] .panel-box [style*="background:#181824"],
      body[data-theme="light"] .panel-box [style*="background:#0c0c12"],
      body[data-theme="light"] .panel-box [style*="background:#0d0d14"],
      body[data-theme="light"] .panel-box [style*="background:#050a14"],
      body[data-theme="light"] .panel-box [style*="background:#0d131f"],
      body[data-theme="light"] .panel-box [style*="background:#141b2d"],
      body[data-theme="light"] .panel-box [style*="background:rgba(15,23,42"],
      body[data-theme="light"] .panel-box [style*="background:rgba(2,6,23"],
      body[data-theme="light"] .panel-box [style*="background:rgba(30,41,59"],
      body[data-theme="light"] .submodal-box [style*="background:#090d16"],
      body[data-theme="light"] .submodal-box [style*="background:#101015"],
      body[data-theme="light"] .submodal-box [style*="background:#141414"],
      body[data-theme="light"] .submodal-box [style*="background:rgba(15,23,42"],
      body[data-theme="light"] .submodal-box [style*="background:rgba(2,6,23"] {
        background: #f8fafc !important;
        color: #0f172a !important;
        border-color: #cbd5e1 !important;
      }
      body[data-theme="light"] .modal-body [style*="color:#f8fafc"],
      body[data-theme="light"] .modal-body [style*="color:#e2e8f0"],
      body[data-theme="light"] .modal-body [style*="color:#cbd5e1"],
      body[data-theme="light"] .modal-body [style*="color:#fff"]:not(.btn):not(.ep-code-badge),
      body[data-theme="light"] .detail-content-body [style*="color:#f8fafc"],
      body[data-theme="light"] .detail-content-body [style*="color:#e2e8f0"],
      body[data-theme="light"] .detail-content-body [style*="color:#cbd5e1"],
      body[data-theme="light"] .detail-content-body [style*="color:#fff"]:not(.btn):not(.ep-code-badge),
      body[data-theme="light"] .panel-box [style*="color:#f8fafc"],
      body[data-theme="light"] .panel-box [style*="color:#e2e8f0"],
      body[data-theme="light"] .panel-box [style*="color:#cbd5e1"],
      body[data-theme="light"] .panel-box [style*="color:#fff"]:not(.btn):not(.ep-code-badge),
      body[data-theme="light"] .panel-box [style*="color:#ddd"],
      body[data-theme="light"] .panel-box [style*="color:#ccc"],
      body[data-theme="light"] .sidebar-body [style*="color:#f8fafc"],
      body[data-theme="light"] .sidebar-body [style*="color:#e2e8f0"],
      body[data-theme="light"] .sidebar-body [style*="color:#cbd5e1"],
      body[data-theme="light"] .submodal-box [style*="color:#f8fafc"],
      body[data-theme="light"] .submodal-box [style*="color:#e2e8f0"],
      body[data-theme="light"] .submodal-box [style*="color:#cbd5e1"],
      body[data-theme="light"] .submodal-box [style*="color:#fff"]:not(.btn):not(.ep-code-badge) {
        color: #0f172a !important;
      }
      body[data-theme="light"] .panel-box .tp-dark-showcase-card [style*="color:#f8fafc"],
      body[data-theme="light"] .panel-box .tp-dark-showcase-card [style*="color:#e2e8f0"],
      body[data-theme="light"] .panel-box .tp-dark-showcase-card [style*="color:#cbd5e1"],
      body[data-theme="light"] .panel-box .tp-dark-showcase-card [style*="color:#fff"]:not(.btn):not(.ep-code-badge),
      body[data-theme="light"] .tp-dark-showcase-card [style*="color:#f8fafc"],
      body[data-theme="light"] .tp-dark-showcase-card [style*="color:#e2e8f0"],
      body[data-theme="light"] .tp-dark-showcase-card [style*="color:#cbd5e1"],
      body[data-theme="light"] .tp-dark-showcase-card [style*="color:#fff"]:not(.btn):not(.ep-code-badge) {
        color: #f8fafc !important;
      }
      body[data-theme="light"] .modal-body [style*="color:#fde68a"],
      body[data-theme="light"] .modal-body [style*="color:#fde047"],
      body[data-theme="light"] .modal-body [style*="color:#fcd34d"],
      body[data-theme="light"] .modal-body [style*="color:#fbbf24"],
      body[data-theme="light"] .detail-content-body [style*="color:#fde68a"],
      body[data-theme="light"] .detail-content-body [style*="color:#fde047"],
      body[data-theme="light"] .detail-content-body [style*="color:#fcd34d"],
      body[data-theme="light"] .detail-content-body [style*="color:#fbbf24"],
      body[data-theme="light"] .panel-box [style*="color:#fde68a"],
      body[data-theme="light"] .panel-box [style*="color:#fde047"],
      body[data-theme="light"] .panel-box [style*="color:#fcd34d"],
      body[data-theme="light"] .panel-box [style*="color:#fbbf24"]:not(.btn),
      body[data-theme="light"] .sidebar-body [style*="color:#fde68a"],
      body[data-theme="light"] .submodal-box [style*="color:#fde68a"],
      body[data-theme="light"] .submodal-box [style*="color:#fde047"],
      body[data-theme="light"] .submodal-box [style*="color:#fbbf24"],
      body[data-theme="light"] .worker-health-monitor-mount [style*="color:#fde68a"] {
        color: #92400e !important;
      }
      body[data-theme="light"] .modal-body [style*="color:#6ee7b7"],
      body[data-theme="light"] .modal-body [style*="color:#86efac"],
      body[data-theme="light"] .modal-body [style*="color:#34d399"],
      body[data-theme="light"] .detail-content-body [style*="color:#6ee7b7"],
      body[data-theme="light"] .detail-content-body [style*="color:#86efac"],
      body[data-theme="light"] .detail-content-body [style*="color:#34d399"],
      body[data-theme="light"] .panel-box [style*="color:#6ee7b7"],
      body[data-theme="light"] .panel-box [style*="color:#86efac"],
      body[data-theme="light"] .panel-box [style*="color:#34d399"],
      body[data-theme="light"] .submodal-box [style*="color:#6ee7b7"],
      body[data-theme="light"] .submodal-box [style*="color:#86efac"],
      body[data-theme="light"] .submodal-box [style*="color:#34d399"],
      body[data-theme="light"] .worker-health-monitor-mount [style*="color:#34d399"] {
        color: #065f46 !important;
      }
      body[data-theme="light"] .panel-box [style*="color:#fca5a5"],
      body[data-theme="light"] .panel-box [style*="color:#fda4af"],
      body[data-theme="light"] .panel-box [style*="color:#fb7185"]:not(.btn),
      body[data-theme="light"] .worker-health-monitor-mount [style*="color:#fda4af"] {
        color: #9f1239 !important;
      }
      body[data-theme="light"] .modal-body [style*="color:#7dd3fc"],
      body[data-theme="light"] .detail-content-body [style*="color:#7dd3fc"],
      body[data-theme="light"] .detail-content-body [style*="color:#38bdf8"],
      body[data-theme="light"] .panel-box [style*="color:#7dd3fc"],
      body[data-theme="light"] .panel-box [style*="color:#93c5fd"],
      body[data-theme="light"] .panel-box [style*="color:#00f0ff"],
      body[data-theme="light"] .panel-box [style*="color:#00e5ff"],
      body[data-theme="light"] .panel-box [style*="color:#38bdf8"],
      body[data-theme="light"] .submodal-box [style*="color:#7dd3fc"],
      body[data-theme="light"] .submodal-box [style*="color:#38bdf8"] {
        color: #0369a1 !important;
      }
      body[data-theme="light"] .tp-dark-showcase-card [style*="color:#38bdf8"],
      body[data-theme="light"] .tp-dark-showcase-card [style*="color:#00f0ff"] {
        color: #38bdf8 !important;
      }
      body[data-theme="light"] .tp-dark-showcase-card [style*="color:#7dd3fc"] {
        color: #7dd3fc !important;
      }
      body[data-theme="light"] .modal-body [style*="color:#c4b5fd"],
      body[data-theme="light"] .modal-body [style*="color:#e9d5ff"],
      body[data-theme="light"] .detail-content-body [style*="color:#c4b5fd"],
      body[data-theme="light"] .detail-content-body [style*="color:#e9d5ff"],
      body[data-theme="light"] .panel-box [style*="color:#c4b5fd"],
      body[data-theme="light"] .panel-box [style*="color:#e9d5ff"],
      body[data-theme="light"] .panel-box [style*="color:#a5b4fc"],
      body[data-theme="light"] .sidebar-body [style*="color:#c4b5fd"],
      body[data-theme="light"] .submodal-box [style*="color:#c4b5fd"],
      body[data-theme="light"] .submodal-box [style*="color:#e9d5ff"] {
        color: #4338ca !important;
      }
      body[data-theme="light"] .tp-meter-track {
        background: #e2e8f0 !important;
      }
      body[data-theme="light"] .btn.red,
      body[data-theme="light"] .btn.danger:hover,
      body[data-theme="light"] .btn.blue:hover,
      body[data-theme="light"] .btn.green:hover,
      body[data-theme="light"] .btn.purple:hover,
      body[data-theme="light"] .btn.amber:hover {
        color: #ffffff !important;
      }
      /* Theme-adaptive Formular-, Karten- & Sub-Container-Klassen (Dark + Light) */
      .tma-input,
      .tma-select,
      .tma-textarea,
      .admin-field-input {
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
      .tma-textarea:focus,
      .admin-field-input:focus {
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
      body[data-theme="light"] .tma-input,
      body[data-theme="light"] .tma-select,
      body[data-theme="light"] .tma-textarea,
      body[data-theme="light"] .admin-field-input {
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
        grid-template-columns: repeat(auto-fit, minmax(195px, 1fr));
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
      body[data-theme="light"] .backup-input,
      body[data-theme="light"] .backup-select {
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
      body[data-theme="light"] .worker-health-monitor-mount [style*="background:#050913"],
      body[data-theme="light"] .worker-health-monitor-mount [style*="background:#070c18"],
      body[data-theme="light"] .backup-cockpit-box [style*="background:#070c18"] {
        background: #e2e8f0 !important;
        color: #0f172a !important;
        border-color: #cbd5e1 !important;
      }
      body[data-theme="cyberpunk"] {
        --bg: #070510;
        --surface: #110b22;
        --card: #191030;
        --bg-elevated: #191030;
        --red: #ff007f;
        --accent-primary: #ff007f;
        --blue: #00f0ff;
        --purple: #b829ff;
        --text: #f0f6ff;
        --text-main: #f0f6ff;
        --muted: #94a3b8;
        --text-muted: #94a3b8;
      }
      body[data-theme="cyberpunk"] header {
        background: rgba(12, 6, 26, 0.95);
        border-bottom: 0;
        box-shadow: inset 0 -1px 0 rgba(0, 240, 255, 0.35), 0 4px 24px rgba(255, 0, 127, 0.18);
      }
      body[data-theme="cyberpunk"] .card.spatial-focus .card-poster-wrap {
        border-color: #00f0ff;
        box-shadow: 0 0 0 2.5px #00f0ff, 0 12px 26px rgba(0, 240, 255, 0.30);
      }
      @media (hover: hover) and (pointer: fine) {
        body[data-theme="cyberpunk"]:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-poster-wrap {
          border-color: #00f0ff;
          box-shadow: 0 0 0 2.5px #00f0ff, 0 12px 26px rgba(0, 240, 255, 0.30);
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
        font-size: calc(16px * var(--scale-all));
        scroll-padding-top: var(--sticky-header-offset, 74px);
        scroll-padding-bottom: max(28px, calc(env(safe-area-inset-bottom, 0px) + 20px));
        overscroll-behavior-y: none;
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
      .ac-group-title {
        display: flex;
      }
      #appRoot,
      #resultsGridContainer,
      .carousel {
        scroll-padding-top: var(--sticky-header-offset, 74px);
        scroll-padding-bottom: max(28px, calc(env(safe-area-inset-bottom, 0px) + 20px));
      }
      .card {
        scroll-margin-top: var(--sticky-header-offset, 74px);
        scroll-margin-bottom: 76px;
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
        grid-template-columns: repeat(auto-fill, minmax(calc(132px * var(--scale-cover)), 1fr));
        column-gap: calc(12px * var(--scale-cover));
        row-gap: calc(16px * var(--scale-cover));
      }
      body[data-device="mobile"] header {
        --top-bar-h: 42px;
        padding: calc(6px * var(--scale-menu) + var(--tg-safe-top, 0px)) calc(8px * var(--scale-menu) + var(--tg-safe-right, 0px)) calc(6px * var(--scale-menu)) calc(8px * var(--scale-menu) + var(--tg-safe-left, 0px));
        gap: 5px;
      }
      body[data-device="mobile"] .brand-logo {
        font-size: calc(15.5px * var(--scale-menu));
      }
      body[data-device="mobile"] .carousel {
        grid-template-columns: repeat(auto-fill, minmax(calc(106px * var(--scale-cover)), 1fr));
        column-gap: calc(10px * var(--scale-cover));
        row-gap: calc(16px * var(--scale-cover));
      }

      /* Gemeinsame 1:1 Kino-Typografie & Button-Variablen für Hero-Slider & Detailansicht */
      :root {
        --cinema-title-size: clamp(24px, calc(36px * var(--scale-text)), 96px);
        --cinema-meta-size: calc(13.5px * var(--scale-text));
        --cinema-desc-size: calc(13.5px * var(--scale-text));
        --cinema-btn-font: calc(13.5px * var(--scale-text));
        --cinema-btn-pad: calc(9.5px * var(--scale-menu)) calc(18px * var(--scale-menu));
      }

      /* Klare Fokus-Markierung für Pfeiltasten, Fire TV / Android TV Fernbedienung, Gamepad & Maus-Hover (Textlinks & .card-Rahmen ausgenommen):
         WICHTIG: outline-offset: -2px + inset Box-Shadow + kein horizontales scale(), damit die linken & rechten Ränder
         in Scrollboxen (Suchvorschläge, Sidebar, Genre-Grid, Cast-Slider, Katalog) NIEMALS überstehen oder abgeschnitten werden! */
      .spatial-focus:where(:not(.card):not(#searchInput):not(.search-scope-select):not(.expandable-desc-box):not(.detail-meta-link):not(.detail-meta-studio):not(.hero-meta-year):not(.hero-meta-genre):not(.modal-genre-link):not(.modal-meta-item.clickable):not(.cinema-pause-center-btn):not(.cinema-overlay-btn):not(.hero-btn-play):not(#heroBtnTrailer):not(.detail-btn-play-white):not(#detailTrailerBtn):not(#detailPrimaryPlayBtn):not(#heroCinemaPlayBtn):not(#detailCinemaPlayBtn):not(.card-hover-play-btn):not(.btn.blue):not(.btn.red):not(.btn.primary):not(.btn.active):not(.btn.hero-primary):not(.page-jump-btn.primary):not(.page-jump-btn.active):not(.media-mode-tab.active-movie):not(.media-mode-tab.active-series)),
      .brand-logo:focus-visible,
      .btn:focus-visible:where(:not(.blue):not(.red):not(.primary):not(.active):not(.hero-primary)),
      .media-mode-tab:focus-visible:where(:not(.active-movie):not(.active-series)),
      .ff-tab-btn:focus-visible,
      .f-pill:focus-visible,
      .sort-chip:focus-visible,
      .df-btn:focus-visible,
      .hero-thumb-card:focus-visible,
      .search-clear-btn:focus-visible {
        outline: 2px solid var(--accent-primary) !important;
        outline-offset: -2px !important;
        box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.55), 0 6px 18px rgba(0, 0, 0, 0.72) !important;
        transform: none;
        z-index: 25;
      }

      /* Ruhige, präzise Unterstreichung für klickbare Textlinks (Jahr, Genres, Studios, Regie, Land, FSK) */
      .detail-meta-link,
      .detail-meta-studio,
      .hero-meta-year,
      .hero-meta-genre,
      .modal-genre-link,
      .modal-meta-item.clickable {
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        text-decoration: none !important;
        outline: none !important;
        box-shadow: none !important;
        transition: color 0.16s ease;
      }
      .detail-meta-link::after,
      .detail-meta-studio::after,
      .hero-meta-year::after,
      .hero-meta-genre::after,
      .modal-genre-link::after,
      .modal-meta-item.clickable::after {
        content: "";
        position: absolute;
        left: 0;
        right: 0;
        bottom: -2px;
        height: 1.5px;
        border-radius: 1px;
        background: currentColor;
        transform: scaleX(0);
        transform-origin: left center;
        transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
        pointer-events: none;
      }
      .detail-meta-link:hover,
      .detail-meta-link.spatial-focus,
      .detail-meta-link:focus-visible,
      .detail-meta-studio:hover,
      .detail-meta-studio.spatial-focus,
      .detail-meta-studio:focus-visible,
      .hero-meta-year:hover,
      .hero-meta-year.spatial-focus,
      .hero-meta-year:focus-visible,
      .hero-meta-genre:hover,
      .hero-meta-genre.spatial-focus,
      .hero-meta-genre:focus-visible,
      .modal-genre-link:hover,
      .modal-genre-link.spatial-focus,
      .modal-genre-link:focus-visible,
      .modal-meta-item.clickable:hover,
      .modal-meta-item.clickable.spatial-focus,
      .modal-meta-item.clickable:focus-visible {
        color: #38bdf8 !important;
        text-shadow: none;
        outline: none !important;
        box-shadow: none !important;
      }
      body[data-theme="light"] .modal-genre-link:hover,
      body[data-theme="light"] .modal-genre-link.spatial-focus,
      body[data-theme="light"] .modal-genre-link:focus-visible,
      body[data-theme="light"] .modal-meta-item.clickable:hover,
      body[data-theme="light"] .modal-meta-item.clickable.spatial-focus,
      body[data-theme="light"] .modal-meta-item.clickable:focus-visible {
        color: #0284c7 !important;
      }
      .detail-meta-link:hover::after,
      .detail-meta-link.spatial-focus::after,
      .detail-meta-link:focus-visible::after,
      .detail-meta-studio:hover::after,
      .detail-meta-studio.spatial-focus::after,
      .detail-meta-studio:focus-visible::after,
      .hero-meta-year:hover::after,
      .hero-meta-year.spatial-focus::after,
      .hero-meta-year:focus-visible::after,
      .hero-meta-genre:hover::after,
      .hero-meta-genre.spatial-focus::after,
      .hero-meta-genre:focus-visible::after,
      .modal-genre-link:hover::after,
      .modal-genre-link.spatial-focus::after,
      .modal-genre-link:focus-visible::after,
      .modal-meta-item.clickable:hover::after,
      .modal-meta-item.clickable.spatial-focus::after,
      .modal-meta-item.clickable:focus-visible::after {
        transform: scaleX(1);
      }

      /* Tastatur-/Controller-Modus aktiv: Mauszeiger ausblenden & ALLE konkurrierenden Maus-Hover-Effekte sofort abschalten */
      body.kb-nav-active,
      body.kb-nav-active * {
        cursor: none !important;
      }
      body.kb-nav-active .card:hover:not(.spatial-focus) .card-poster-wrap,
      body.touch-nav-active .card:hover:not(.spatial-focus) .card-poster-wrap {
        border-color: rgba(255, 255, 255, 0.09);
        transform: none;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.42);
      }
      body[data-theme="light"].kb-nav-active .card:hover:not(.spatial-focus) .card-poster-wrap,
      body[data-theme="light"].touch-nav-active .card:hover:not(.spatial-focus) .card-poster-wrap {
        border-color: rgba(15, 23, 42, 0.14);
        transform: none;
        box-shadow: 0 5px 15px rgba(15, 23, 42, 0.11);
      }
      body.kb-nav-active .card.card-saved:hover:not(.spatial-focus) .card-poster-wrap,
      body.touch-nav-active .card.card-saved:hover:not(.spatial-focus) .card-poster-wrap {
        border-color: rgba(16, 185, 129, 0.52);
      }

      header {
        --top-bar-h: 38px;
        position: sticky;
        top: 0;
        z-index: 60;
        background: rgba(11, 12, 15, 0.90);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        padding: calc(8px + var(--tg-safe-top, 0px)) calc(16px + var(--tg-safe-right, 0px)) 8px calc(16px + var(--tg-safe-left, 0px));
        border-bottom: 0;
        box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.08), 0 6px 20px rgba(0, 0, 0, 0.36);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: nowrap;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: background 0.24s ease, box-shadow 0.24s ease;
      }
      body.tg-fullscreen-active {
        padding-bottom: var(--tg-safe-bottom, 0px);
      }
      header .top-btn-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        line-height: 1;
        flex-shrink: 0;
      }
      header .top-btn-label,
      header .brand-text-wrap {
        display: inline;
        white-space: nowrap;
      }
      body.modal-open-pause-hero header#topUnifiedBar {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        z-index: 125;
      }
      header #topBarBackBtn,
      header #topBarAdjNavGroup {
        display: none !important;
      }
      body.modal-open-pause-hero header #sidebarToggleBtn,
      body.modal-open-pause-hero header #heroHideBtn {
        display: none !important;
      }
      body.modal-open-pause-hero header #topBarBackBtn {
        display: inline-flex !important;
      }
      /* Telegram nativer BackButton aktiv: doppelte eigene Zurück-Buttons ausblenden */
      body.tg-native-back-active header #topBarBackBtn,
      body.tg-native-back-active #sidebarBackToolBtn {
        display: none !important;
      }
      body.modal-open-pause-hero header #topBarAdjNavGroup {
        display: inline-flex !important;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }
      header #sidebarToggleBtn,
      header #topBarBackBtn,
      header #navBtnWishlist,
      header .top-adj-nav-btn {
        height: var(--top-bar-h) !important;
        min-height: var(--top-bar-h) !important;
        max-height: var(--top-bar-h) !important;
        padding: 0 11px !important;
        margin: 0 !important;
        box-sizing: border-box !important;
        display: inline-flex;
        align-items: center !important;
        justify-content: center !important;
        gap: 6px !important;
        flex-shrink: 0;
        white-space: nowrap;
        font-size: calc(12px * var(--scale-menu)) !important;
        font-weight: 700 !important;
        letter-spacing: -0.005em;
        color: #f3f4f6;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.10);
        border-radius: 9px;
        box-shadow: none;
        cursor: pointer;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: border-color 0.2s ease, transform 0.14s ease, box-shadow 0.2s ease, background 0.2s ease;
      }
      header .top-adj-nav-btn {
        padding: 0 10px !important;
        min-width: var(--top-bar-h);
      }
      header .top-adj-nav-btn:disabled {
        opacity: 0.35;
        pointer-events: none;
      }
      header #sidebarToggleBtn:hover,
      header #topBarBackBtn:hover,
      header #navBtnWishlist:hover,
      header .top-adj-nav-btn:hover {
        background: rgba(255, 255, 255, 0.12);
        border-color: rgba(255, 255, 255, 0.22);
      }
      body[data-theme="light"] header #sidebarToggleBtn,
      body[data-theme="light"] header #topBarBackBtn,
      body[data-theme="light"] header #navBtnWishlist,
      body[data-theme="light"] header .top-adj-nav-btn {
        color: #111418;
        background: #f2f4f7;
        border-color: #d4d8e0;
        box-shadow: none;
      }
      body[data-theme="light"] header #sidebarToggleBtn:hover,
      body[data-theme="light"] header #topBarBackBtn:hover,
      body[data-theme="light"] header #navBtnWishlist:hover,
      body[data-theme="light"] header .top-adj-nav-btn:hover {
        color: #111418;
        background: #e6e9ef;
        border-color: #9ca3af;
        box-shadow: none;
      }
      body[data-theme="light"] header #sidebarToggleBtn.spatial-focus,
      body[data-theme="light"] header #topBarBackBtn.spatial-focus,
      body[data-theme="light"] header #navBtnWishlist.spatial-focus,
      body[data-theme="light"] header .top-adj-nav-btn.spatial-focus {
        color: #0f172a;
        background: #e0f2fe;
        border-color: #0284c7;
        outline: 2.5px solid #0284c7;
        outline-offset: 2px;
        box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.28);
      }
      .brand-wrap { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; }
      .brand-logo {
        height: var(--top-bar-h, 38px);
        min-height: var(--top-bar-h, 38px);
        max-height: var(--top-bar-h, 38px);
        box-sizing: border-box;
        color: #f3f4f6;
        font-weight: 800;
        font-size: calc(15px * var(--scale-menu));
        letter-spacing: -0.2px;
        cursor: pointer;
        user-select: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 0 10px;
        border-radius: 9px;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.10);
        box-shadow: none;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: transform 0.12s, border-color 0.2s, background 0.2s;
        flex-shrink: 0;
      }
      .brand-logo:hover,
      .brand-logo.spatial-focus,
      .brand-logo:focus-visible {
        background: rgba(255, 255, 255, 0.12);
        border-color: rgba(255, 255, 255, 0.22);
      }
      .brand-logo:active { transform: scale(0.96); }
      .teleport-logo-svg {
        width: 19px;
        height: 19px;
        flex-shrink: 0;
        filter: none;
      }
      .teleport-accent {
        color: #38bdf8;
      }
      .sync-badge {
        font-size: calc(10.5px * var(--scale-text));
        color: #34d399;
        background: rgba(16,185,129,0.12);
        border: 1px solid rgba(16,185,129,0.28);
        padding: 4px 8px;
        border-radius: 8px;
        font-weight: 700;
        cursor: pointer;
      }
      .device-badge {
        display: none;
      }
      .nav-btns { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
      .btn {
        background: rgba(255,255,255,0.06);
        color: #f3f4f6;
        border: 1px solid rgba(255,255,255,0.10);
        border-radius: 8px;
        padding: calc(6px * var(--scale-menu)) calc(10px * var(--scale-menu));
        font-size: calc(11.5px * var(--scale-menu));
        font-weight: 600;
        cursor: pointer;
        text-decoration: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        white-space: nowrap;
        transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease, box-shadow 0.15s ease;
      }
      .btn:hover { background: rgba(255,255,255,0.12); border-color: rgba(255,255,255,0.20); }
      .btn:active { transform: scale(0.97); }
      .btn.red { background: #0284c7; border-color: #0284c7; color: #ffffff; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.24); }
      .btn.red:hover { background: #0369a1; border-color: #0ea5e9; color: #ffffff; }
      .btn.danger { background: rgba(225, 29, 72, 0.16); border-color: rgba(244, 63, 94, 0.48); color: #fda4af; font-weight: 700; }
      .btn.danger:hover { background: #e11d48; border-color: #fb7185; color: #ffffff; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.30); }
      .btn.blue { background: rgba(14, 165, 233, 0.14); border-color: rgba(56, 189, 248, 0.34); color: #e0f2fe; }
      .btn.blue:hover { background: rgba(14, 165, 233, 0.24); border-color: #38bdf8; color: #fff; }
      .btn.green { background: rgba(16, 185, 129, 0.16); border-color: rgba(16, 185, 129, 0.42); color: #d1fae5; }
      .btn.green:hover { background: rgba(16, 185, 129, 0.28); border-color: #34d399; color: #fff; }
      .btn.purple { background: rgba(14, 165, 233, 0.14); border-color: rgba(56, 189, 248, 0.34); color: #e0f2fe; border-radius: 8px; padding: calc(6px * var(--scale-menu)) calc(11px * var(--scale-menu)); }
      .btn.purple:hover { background: rgba(14, 165, 233, 0.24); border-color: #38bdf8; color: #fff; }
      .btn.amber { background: rgba(245, 158, 11, 0.15); border-color: rgba(251, 191, 36, 0.38); color: #fef3c7; font-weight: 700; }
      .btn.amber:hover { background: rgba(245, 158, 11, 0.25); border-color: #fbbf24; color: #fff; }
      .btn.close-slate { background: rgba(255, 255, 255, 0.07); border-color: rgba(255, 255, 255, 0.14); color: #cbd5e1; font-weight: 700; }
      .btn.close-slate:hover,
      .btn.close-slate:focus-visible { background: rgba(255, 255, 255, 0.15); border-color: rgba(255, 255, 255, 0.28); color: #ffffff; }
      /* Einheitlicher Schließen-Button für alle Modals, Overlays, Sidebars & Ansichten */
      .btn.close-slate.tp-close-btn {
        width: 34px;
        height: 34px;
        min-width: 34px;
        min-height: 34px;
        padding: 0;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        line-height: 1;
        gap: 0;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.12s ease;
      }
      .btn.close-slate.tp-close-btn:active {
        transform: scale(0.94);
      }
      .btn.close-slate.tp-close-btn .ui-ico,
      .btn.close-slate.tp-close-btn .tp-close-ico {
        width: 16px;
        height: 16px;
        stroke-width: 2.15;
      }
      .btn.close-slate.tp-close-btn.is-compact {
        width: 28px;
        height: 28px;
        min-width: 28px;
        min-height: 28px;
        border-radius: 8px;
      }
      .btn.close-slate.tp-close-btn.is-compact .ui-ico,
      .btn.close-slate.tp-close-btn.is-compact .tp-close-ico {
        width: 14px;
        height: 14px;
      }
      .btn.close-slate.tp-close-btn.is-glass {
        background: rgba(15, 23, 42, 0.72);
        border-color: rgba(255, 255, 255, 0.24);
        color: #f8fafc;
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
      }
      .btn.close-slate.tp-close-btn.is-glass:hover,
      .btn.close-slate.tp-close-btn.is-glass:focus-visible {
        background: rgba(15, 23, 42, 0.92);
        border-color: rgba(255, 255, 255, 0.42);
        color: #ffffff;
      }
      body[data-device="tv"] .btn.close-slate.tp-close-btn:not(.is-compact) {
        width: 38px;
        height: 38px;
        min-width: 38px;
        min-height: 38px;
        border-radius: 11px;
      }
      /* Einheitliche Ansichts- & Sub-Box-Header mit konsistenten Abständen */
      .tp-view-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px 14px;
        flex-wrap: wrap;
        padding: 2px 0 12px;
        margin: 0 0 14px;
        border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
      }
      .tp-view-header-title {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        font-size: calc(15.5px * var(--scale-text));
        font-weight: 800;
        letter-spacing: -0.012em;
        color: var(--text, #f3f4f6);
      }
      .tp-view-header-actions {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-left: auto;
      }
      .tp-subbox-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding-bottom: 8px;
        margin-bottom: 10px;
        border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
      }
      .btn.active { background: #f3f4f6; color: #0b0c0f; border-color: #f3f4f6; font-weight: 800; }

      /* Linke 2-Spalten Kino-Sidebar (Links: Einzeilige Übersicht | Rechts: Dynamisches Optionen-Panel) */
      .sidebar-backdrop {
        position: fixed;
        inset: 0;
        z-index: 140;
        background: rgba(0, 0, 0, 0.64);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.24s ease;
      }
      .sidebar-backdrop.open {
        opacity: 1;
        pointer-events: auto;
      }
      .sidebar-drawer {
        position: fixed;
        top: 0;
        left: 0;
        bottom: 0;
        width: min(calc(370px * var(--scale-menu)), 94vw);
        z-index: 145;
        background: rgba(17, 19, 24, 0.98);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border-right: 1px solid rgba(255, 255, 255, 0.10);
        box-shadow: 20px 0 56px rgba(0, 0, 0, 0.72);
        transform: translateX(-104%);
        transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), width 0.24s cubic-bezier(0.22, 1, 0.36, 1);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .sidebar-drawer.open {
        transform: translateX(0);
      }
      .sidebar-drawer.has-subpanel {
        width: min(calc(800px * var(--scale-menu)), 96vw);
      }
      .sidebar-header {
        padding: calc(12px + var(--tg-safe-top, 0px)) calc(14px + var(--tg-safe-right, 0px)) 12px calc(14px + var(--tg-safe-left, 0px));
        min-height: calc(58px + var(--tg-safe-top, 0px));
        box-sizing: border-box;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        background: rgba(255, 255, 255, 0.02);
        flex-shrink: 0;
      }
      .sidebar-columns-wrap {
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: row;
        align-items: stretch;
        overflow: hidden;
        position: relative;
      }
      .sidebar-body {
        width: min(calc(370px * var(--scale-menu)), 94vw);
        flex: 0 0 auto;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 12px 13px 28px;
        scroll-padding-top: 16px;
        scroll-padding-bottom: 24px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .sidebar-drawer.has-subpanel .sidebar-body {
        border-right: 1px solid rgba(255, 255, 255, 0.08);
      }
      .sidebar-right-subpanel {
        flex: 1 1 auto;
        min-width: 0;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 12px 14px 28px;
        display: none;
        flex-direction: column;
        gap: 10px;
        background: rgba(11, 12, 15, 0.64);
        animation: sidebarSubFadeIn 0.18s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .sidebar-drawer.has-subpanel .sidebar-right-subpanel {
        display: flex;
      }
      @keyframes sidebarSubFadeIn {
        from { opacity: 0; transform: translateX(10px); }
        to { opacity: 1; transform: translateX(0); }
      }
      @media (max-width: 720px) {
        .sidebar-drawer.has-subpanel .sidebar-body {
          display: none;
        }
        .sidebar-drawer.has-subpanel {
          width: min(calc(430px * var(--scale-menu)), 96vw);
        }
      }
      .sidebar-section {
        background: rgba(255, 255, 255, 0.03);
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 11px;
        padding: 10px 11px;
        box-shadow: none;
      }
      .sidebar-nav-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(calc(126px * var(--scale-menu)), 1fr));
        gap: 6px;
      }
      .sidebar-section .btn {
        height: auto;
        min-height: calc(34px * var(--scale-menu));
        white-space: normal;
        word-break: break-word;
        text-align: left;
        justify-content: flex-start;
        line-height: 1.25;
        padding: calc(6.5px * var(--scale-menu)) calc(10px * var(--scale-menu));
      }
      .sidebar-menu-stack {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .sidebar-menu-row {
        width: 100%;
        min-height: calc(38px * var(--scale-menu));
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.11);
        border-radius: 9px;
        color: #f1f5f9;
        padding: calc(7px * var(--scale-menu)) calc(11px * var(--scale-menu));
        font-size: calc(12px * var(--scale-menu));
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        text-align: left;
        transition: background 0.16s ease, border-color 0.16s ease, transform 0.14s ease, box-shadow 0.16s ease;
      }
      .sidebar-menu-row:hover,
      .sidebar-menu-row.spatial-focus {
        background: rgba(255, 255, 255, 0.10);
        border-color: rgba(56, 189, 248, 0.55);
        color: #ffffff;
      }
      .sidebar-menu-row.active {
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.30);
        color: #ffffff;
        box-shadow: none;
      }
      .sidebar-menu-row.has-inc {
        border-color: var(--inc-border);
        background: var(--inc-bg);
      }
      .sidebar-menu-row-left {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        flex: 1;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .sidebar-menu-row-right {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
        font-size: calc(11px * var(--scale-text));
        color: #7dd3fc;
        font-weight: 800;
      }
      .sb-dir-arrow {
        width: calc(9px * var(--scale-text));
        height: calc(11px * var(--scale-text));
        min-width: 9px;
        min-height: 11px;
        display: inline-block;
        vertical-align: middle;
        flex-shrink: 0;
        fill: currentColor;
        stroke: none;
      }
      .sidebar-subpanel-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-bottom: 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.12);
        flex-wrap: wrap;
      }
      .sidebar-subpanel-title {
        font-size: calc(13px * var(--scale-text));
        font-weight: 900;
        color: #f8fafc;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .sidebar-sub-divider {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid rgba(148, 163, 184, 0.16);
      }
      .sidebar-account-btn.is-auth {
        background: rgba(16, 185, 129, 0.14);
        border-color: rgba(16, 185, 129, 0.42);
        color: #6ee7b7;
      }
      .sidebar-account-btn.is-auth:hover {
        background: rgba(16, 185, 129, 0.24);
        border-color: #34d399;
        color: #ecfdf5;
      }
      .sidebar-account-btn.is-guest {
        background: rgba(14, 165, 233, 0.14);
        border-color: rgba(56, 189, 248, 0.4);
        color: #bae6fd;
      }
      .sidebar-account-btn.is-guest:hover {
        background: rgba(14, 165, 233, 0.24);
        border-color: #38bdf8;
        color: #f0f9ff;
      }
      .sidebar-account-btn .sidebar-account-cta {
        color: var(--muted);
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 700;
      }
      .sidebar-section-title {
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 800;
        color: #e2e8f0;
        margin-bottom: 7px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        flex-wrap: wrap;
      }
      .sidebar-collapse-btn {
        width: 100%;
        background: transparent;
        border: 0;
        color: #e2e8f0;
        padding: 4px 2px;
        font-size: calc(12px * var(--scale-menu));
        font-weight: 800;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        border-radius: 6px;
        transition: color 0.14s, background 0.14s;
      }
      .sidebar-collapse-btn:hover {
        color: #fff;
        background: rgba(14, 165, 233, 0.12);
      }
      .sidebar-collapse-meta {
        font-size: calc(11px * var(--scale-text));
        font-weight: 700;
        color: #38bdf8;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .scale-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 0;
        border-top: 1px solid rgba(148, 163, 184, 0.14);
        flex-wrap: wrap;
      }
      .scale-label {
        font-size: calc(11.5px * var(--scale-text));
        color: #e2e8f0;
        font-weight: 700;
      }
      .scale-opts {
        display: inline-flex;
        gap: 4px;
        flex-wrap: wrap;
      }
      .scale-opts .btn {
        padding: calc(4px * var(--scale-menu)) calc(8px * var(--scale-menu));
        font-size: calc(11px * var(--scale-menu));
        min-height: 0;
        justify-content: center;
        text-align: center;
      }

      /* Schwebender Ladehinweis (position: fixed -> 0px Layout-Shift, ruhige Hauptseiten-Farben) */
      #busyOverlayBar {
        position: fixed;
        top: calc(var(--sticky-header-height, 54px) + 8px);
        left: 50%;
        transform: translateX(-50%) translateY(-6px);
        z-index: 120;
        display: inline-flex;
        opacity: 0;
        pointer-events: none;
        background: rgba(19, 21, 26, 0.94);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: var(--text, #f3f4f6);
        padding: 6px 14px;
        border-radius: 999px;
        border: 1px solid rgba(56, 189, 248, 0.28);
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 600;
        letter-spacing: 0.005em;
        align-items: center;
        justify-content: center;
        gap: 8px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        transition: opacity 0.2s cubic-bezier(0.22, 1, 0.36, 1), transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
        max-width: 90vw;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      body[data-theme="light"] #busyOverlayBar {
        background: rgba(255, 255, 255, 0.96);
        color: #111418;
        border-color: rgba(2, 132, 199, 0.34);
        box-shadow: 0 8px 22px rgba(17, 20, 24, 0.12);
      }
      #busyOverlayBar.visible {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }
      .spinner {
        width: 13px;
        height: 13px;
        border: 2px solid rgba(56, 189, 248, 0.24);
        border-top-color: var(--accent-primary, #38bdf8);
        border-radius: 50%;
        animation: spin 0.72s linear infinite;
        flex-shrink: 0;
      }
      body[data-theme="light"] .spinner {
        border-color: rgba(2, 132, 199, 0.20);
        border-top-color: #0284c7;
      }
      @keyframes spin { to { transform: rotate(360deg); } }
      .results-busy { transition: opacity 0.18s ease; }

      /* Kompakter Film / Serien Umschalter direkt in der einzeiligen Top-Leiste (exakt 38px/36px hoch) */
      .media-mode-switch-inline {
        height: var(--top-bar-h, 38px);
        min-height: var(--top-bar-h, 38px);
        max-height: var(--top-bar-h, 38px);
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        flex-shrink: 0;
        background: rgba(255, 255, 255, 0.06);
        padding: 3px;
        border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.10);
        box-shadow: none;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: border-color 0.2s ease;
      }
      .media-mode-tab {
        height: calc(var(--top-bar-h, 38px) - 8px);
        padding: 0 11px;
        box-sizing: border-box;
        border-radius: 6px;
        border: 1px solid transparent;
        background: transparent;
        color: #cbd5e1;
        font-size: calc(11.5px * var(--scale-menu));
        font-weight: 700;
        letter-spacing: -0.005em;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        white-space: nowrap;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
      }
      .media-mode-tab:not(:disabled):not(.active-movie):not(.active-series):hover {
        color: #fff;
        background: rgba(255,255,255,0.10);
      }
      body[data-theme="light"] .media-mode-tab:not(:disabled):not(.active-movie):not(.active-series):hover {
        color: #111418;
        background: rgba(17, 20, 24, 0.07);
      }
      .media-mode-tab.active-movie,
      .media-mode-tab.active-series {
        background: #f3f4f6;
        color: #0b0c0f;
        border-color: #f3f4f6;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.24);
      }
      .media-mode-tab.active-movie:hover,
      .media-mode-tab.active-series:hover {
        background: #ffffff;
        color: #0b0c0f;
        border-color: #ffffff;
      }
      .media-mode-tab:disabled {
        cursor: default !important;
        opacity: 1 !important;
      }

      /* Einzeilige Kino-Top-Leiste: Suche, Menü, Filme/Serien, Merkliste & Slider-Toggle auf einer Ebene */
      body {
        --ambi-1: 14, 165, 233;
        --ambi-2: 56, 189, 248;
        --ambi-3: 30, 64, 175;
      }
      .hero-top-dock-hide-btn {
        display: none !important;
        flex-shrink: 0;
        white-space: nowrap;
      }
      body:has(#heroCurtainShell) .hero-top-dock-hide-btn {
        display: inline-flex !important;
      }
      .search-bar {
        flex: 1 1 180px;
        min-width: 96px;
        overflow: hidden;
        height: var(--top-bar-h, 38px);
        min-height: var(--top-bar-h, 38px);
        max-height: var(--top-bar-h, 38px);
        box-sizing: border-box;
        display: flex;
        gap: 0;
        align-items: center;
        flex-wrap: nowrap;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.11);
        border-radius: 10px;
        padding: 0 3px;
        box-shadow: none;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
      }
      body[data-theme="light"] .search-bar {
        background: #ffffff;
        border-color: #d4d8e0;
        box-shadow: 0 1px 3px rgba(17, 20, 24, 0.04);
      }
      header:has(.search-bar:focus-within),
      header.mobile-search-expanded {
        z-index: 82;
      }
      .search-bar:focus-within,
      .search-bar.is-search-focused {
        border-color: rgba(56, 189, 248, 0.85) !important;
        background: rgba(19, 21, 26, 0.96);
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.24), 0 6px 20px rgba(0, 0, 0, 0.45) !important;
      }
      body[data-theme="light"] .search-bar:focus-within,
      body[data-theme="light"] .search-bar.is-search-focused {
        background: #ffffff;
        border-color: #0284c7 !important;
        box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.20), 0 4px 14px rgba(17, 20, 24, 0.08) !important;
      }
      .search-bar.search-focus-pulse {
        animation: none;
      }
      .search-bar.is-pulling-random {
        transition: none !important;
        border-color: rgba(56, 189, 248, 0.72) !important;
      }
      .search-bar.is-pulling-random.is-armed {
        border-color: #38bdf8 !important;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.38), 0 8px 22px rgba(0, 0, 0, 0.46) !important;
      }
      .search-bar.is-spring-back {
        transition: transform 0.42s cubic-bezier(0.22, 1.18, 0.36, 1), border-color 0.24s ease, box-shadow 0.24s ease !important;
      }
      #appRoot.is-random-rubber-dragging,
      #modalRoot .modal.is-random-rubber-dragging {
        transition: none !important;
        will-change: transform;
      }
      #appRoot.is-random-rubber-spring,
      #modalRoot .modal.is-random-rubber-spring {
        transition: transform 0.44s cubic-bezier(0.22, 1.18, 0.36, 1) !important;
      }
      .tp-random-pull-stage {
        position: fixed;
        top: var(--pull-top-offset, var(--sticky-header-height, 54px));
        left: 0;
        right: 0;
        height: var(--pull-stage-h, 0px);
        z-index: 55;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0 14px;
        overflow: hidden;
        pointer-events: none;
        opacity: 0;
        visibility: hidden;
        background: linear-gradient(180deg, #0b0c0f 0%, #13151a 100%);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        box-shadow: inset 0 -18px 28px -18px rgba(0, 0, 0, 0.72);
        transition: none;
        will-change: height, opacity;
      }
      body.modal-open-pause-hero .tp-random-pull-stage {
        z-index: 112;
      }
      .tp-random-pull-stage::before {
        content: "";
        position: absolute;
        inset: 0;
        background: radial-gradient(62% 110% at 50% 100%, rgba(56, 189, 248, 0.22), transparent 72%);
        opacity: 0;
        transition: opacity 0.22s ease;
        pointer-events: none;
      }
      .tp-random-pull-stage.is-visible {
        opacity: 1;
        visibility: visible;
      }
      .tp-random-pull-stage.is-spring-back {
        transition: height 0.44s cubic-bezier(0.22, 1.18, 0.36, 1), opacity 0.30s ease, visibility 0.30s ease !important;
      }
      .tp-random-pull-stage.is-armed::before {
        opacity: 1;
      }
      .tp-random-pull-stage.is-armed {
        border-bottom-color: rgba(56, 189, 248, 0.48);
      }
      .tp-random-pull-card {
        position: relative;
        z-index: 2;
        display: flex;
        align-items: center;
        gap: 13px;
        width: 100%;
        max-width: 500px;
        padding: 10px 14px;
        border-radius: 14px;
        background: var(--card, #1a1d24);
        border: 1px solid rgba(255, 255, 255, 0.09);
        box-shadow: 0 10px 26px rgba(0, 0, 0, 0.44);
        transform: translate3d(0, var(--pull-card-y, -10px), 0) scale(var(--pull-card-scale, 0.94));
        opacity: var(--pull-card-opacity, 0);
        transition: border-color 0.18s ease, box-shadow 0.18s ease, background 0.18s ease;
      }
      .tp-random-pull-stage.is-armed .tp-random-pull-card {
        border-color: rgba(56, 189, 248, 0.85);
        background: rgba(26, 29, 36, 0.98);
        box-shadow: 0 0 0 1.5px rgba(56, 189, 248, 0.32), 0 14px 32px rgba(0, 0, 0, 0.56);
      }
      .tp-random-pull-ring-wrap {
        position: relative;
        width: 42px;
        height: 42px;
        flex-shrink: 0;
        display: grid;
        place-items: center;
      }
      .tp-random-pull-ring-svg {
        width: 42px;
        height: 42px;
        transform: rotate(-90deg);
      }
      .tp-random-pull-ring-bg {
        fill: none;
        stroke: rgba(255, 255, 255, 0.10);
        stroke-width: 3;
      }
      .tp-random-pull-ring-fg {
        fill: none;
        stroke: #38bdf8;
        stroke-width: 3;
        stroke-linecap: round;
        stroke-dasharray: 106.81;
        stroke-dashoffset: 106.81;
        transition: stroke 0.16s ease;
      }
      .tp-random-pull-stage.is-armed .tp-random-pull-ring-fg {
        stroke: #7dd3fc;
        filter: drop-shadow(0 0 6px rgba(56, 189, 248, 0.72));
      }
      .tp-random-pull-dice {
        position: absolute;
        inset: 0;
        display: grid;
        place-items: center;
        color: var(--text, #f3f4f6);
        transition: color 0.16s ease;
      }
      .tp-random-pull-stage.is-armed .tp-random-pull-dice {
        color: #7dd3fc;
      }
      .tp-random-pull-copy {
        min-width: 0;
        flex: 1 1 auto;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .tp-random-pull-title {
        font-size: calc(13.5px * var(--scale-text));
        font-weight: 700;
        color: var(--text, #f3f4f6);
        line-height: 1.25;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-random-pull-stage.is-armed .tp-random-pull-title {
        color: #7dd3fc;
      }
      .tp-random-pull-sub {
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 500;
        color: var(--muted, #9ca3af);
        line-height: 1.3;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-random-pull-badge {
        flex-shrink: 0;
        min-width: 52px;
        text-align: center;
        padding: 4px 9px;
        border-radius: 999px;
        font-size: calc(11px * var(--scale-text));
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.10);
        color: var(--muted, #9ca3af);
        transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease;
      }
      .tp-random-pull-stage.is-armed .tp-random-pull-badge {
        background: rgba(56, 189, 248, 0.18);
        border-color: rgba(56, 189, 248, 0.72);
        color: #7dd3fc;
      }
      .tp-random-pull-edge {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 2px;
        background: linear-gradient(90deg, transparent 0%, #38bdf8 50%, transparent 100%);
        transform: scaleX(var(--pull-edge-scale, 0));
        transform-origin: center;
        opacity: 0.9;
      }
      body[data-theme="light"] .tp-random-pull-stage {
        background: linear-gradient(180deg, #f3f5f8 0%, #e7ecf2 100%);
        border-bottom-color: rgba(17, 20, 24, 0.10);
        box-shadow: inset 0 -16px 24px -18px rgba(17, 20, 24, 0.18);
      }
      body[data-theme="light"] .tp-random-pull-card {
        background: #ffffff;
        border-color: #cbd5e1;
        box-shadow: 0 8px 22px rgba(17, 20, 24, 0.10);
      }
      body[data-theme="light"] .tp-random-pull-stage.is-armed .tp-random-pull-card {
        border-color: #0284c7;
        box-shadow: 0 0 0 1.5px rgba(2, 132, 199, 0.25), 0 10px 24px rgba(17, 20, 24, 0.14);
      }
      body[data-theme="light"] .tp-random-pull-ring-bg {
        stroke: rgba(17, 20, 24, 0.10);
      }
      body[data-theme="light"] .tp-random-pull-ring-fg {
        stroke: #0284c7;
      }
      body[data-theme="light"] .tp-random-pull-dice,
      body[data-theme="light"] .tp-random-pull-title {
        color: #111418;
      }
      body[data-theme="light"] .tp-random-pull-stage.is-armed .tp-random-pull-title,
      body[data-theme="light"] .tp-random-pull-stage.is-armed .tp-random-pull-dice,
      body[data-theme="light"] .tp-random-pull-stage.is-armed .tp-random-pull-badge {
        color: #0369a1;
      }
      body[data-theme="light"] .tp-random-pull-badge {
        background: rgba(17, 20, 24, 0.05);
        border-color: rgba(17, 20, 24, 0.12);
        color: #4b5563;
      }
      @media (max-width: 520px) {
        .tp-random-pull-card {
          gap: 10px;
          padding: 9px 11px;
        }
        .tp-random-pull-ring-wrap,
        .tp-random-pull-ring-svg {
          width: 36px;
          height: 36px;
        }
        .tp-random-pull-badge {
          min-width: 44px;
          padding: 3px 7px;
        }
      }
      #searchInput {
        caret-color: #38bdf8;
      }
      #searchInput:focus,
      .search-scope-select:focus,
      .search-genre-trigger-btn:focus {
        outline: none !important;
        box-shadow: none !important;
        transform: none !important;
      }
      #searchInput.spatial-focus,
      .search-input-wrap.has-spatial-input-focus {
        outline: 2.5px solid #38bdf8 !important;
        outline-offset: -2px !important;
        box-shadow: inset 0 0 0 2px #38bdf8 !important;
        background: rgba(14, 165, 233, 0.16) !important;
        border-radius: 7px !important;
        transform: none !important;
      }
      .search-bar.has-spatial-input-focus,
      .search-bar:has(#searchInput.spatial-focus) {
        border-color: #38bdf8 !important;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.45), 0 4px 16px rgba(0, 0, 0, 0.48) !important;
      }
      .search-scope-select.spatial-focus,
      .search-genre-trigger-btn.spatial-focus,
      .mobile-search-collapse-btn.spatial-focus {
        outline: none !important;
        border-radius: 7px !important;
        background-color: rgba(14, 165, 233, 0.22) !important;
        box-shadow: inset 0 0 0 2px var(--accent-primary) !important;
        transform: none !important;
      }
      .mobile-search-collapse-btn {
        display: none;
        height: calc(var(--top-bar-h, 38px) - 6px);
        width: 30px;
        min-width: 30px;
        box-sizing: border-box;
        border: 0;
        border-right: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 7px 0 0 7px;
        background: rgba(255, 255, 255, 0.05);
        color: #f3f4f6;
        font-size: 14px;
        font-weight: 800;
        cursor: pointer;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        padding: 0;
        transition: background 0.15s ease, color 0.15s ease;
      }
      .mobile-search-collapse-btn:hover {
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
      }
      /* Maßgeschneiderter Genre-Trigger-Button in der Suchleiste (ersetzt das abgeschnittene native Select) */
      .search-genre-trigger-btn {
        height: calc(var(--top-bar-h, 38px) - 6px);
        box-sizing: border-box;
        background-color: rgba(255, 255, 255, 0.05);
        border: 0;
        border-right: 1px solid rgba(255, 255, 255, 0.12);
        color: #f3f4f6;
        border-radius: 7px 0 0 7px;
        padding: 0 9px;
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 700;
        cursor: pointer;
        max-width: 148px;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        white-space: nowrap;
        overflow: hidden;
        transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease;
      }
      .search-genre-trigger-btn:hover,
      .search-genre-trigger-btn.is-open {
        background-color: rgba(255, 255, 255, 0.12);
        color: #ffffff;
      }
      .search-genre-trigger-btn.has-active-genre {
        background: rgba(14, 165, 233, 0.20);
        color: #e0f2fe;
        border-right-color: rgba(56, 189, 248, 0.42);
        box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.36);
      }
      .search-genre-trigger-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        line-height: 1;
        flex-shrink: 0;
        opacity: 0.86;
      }
      .search-genre-trigger-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .search-genre-caret {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 10px;
        line-height: 1;
        opacity: 0.78;
        flex-shrink: 0;
        transition: transform 0.18s ease;
      }
      .search-genre-trigger-btn.is-open .search-genre-caret {
        transform: rotate(180deg);
      }
      .search-genre-trigger-btn.has-active-genre .search-genre-caret {
        display: none;
      }
      .search-genre-quick-reset {
        display: none;
        align-items: center;
        justify-content: center;
        width: 16px;
        height: 16px;
        margin-left: 2px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.55);
        border: 1px solid rgba(255, 255, 255, 0.32);
        color: #f8fafc;
        font-size: 9.5px;
        font-weight: 900;
        line-height: 1;
        cursor: pointer;
        flex-shrink: 0;
        transition: background 0.15s ease, transform 0.15s ease, border-color 0.15s ease;
      }
      .search-genre-quick-reset:hover {
        background: rgba(239, 68, 68, 0.88);
        border-color: #fecaca;
        color: #ffffff;
        transform: scale(1.1);
      }
      .top-filter-count-badge {
        display: none;
        align-items: center;
        justify-content: center;
        min-width: 16px;
        height: 16px;
        padding: 0 4px;
        margin-left: 3px;
        border-radius: 999px;
        background: #0284c7;
        border: 0;
        color: #ffffff;
        font-size: 9.5px;
        font-weight: 900;
        line-height: 1;
        box-shadow: none;
      }
      #sidebarToggleBtn.has-active-filters {
        border-color: rgba(56, 189, 248, 0.65) !important;
        box-shadow: none;
      }
      .ff-spotlight-return-btn {
        display: none !important;
        background: rgba(14, 165, 233, 0.16) !important;
        border-color: rgba(56, 189, 248, 0.48) !important;
        color: #e0f2fe !important;
        font-weight: 800 !important;
      }
      body.hero-scrolled-past .ff-spotlight-return-btn,
      body.hero-is-hidden .ff-spotlight-return-btn {
        display: inline-flex !important;
      }
      .ff-quick-reset-btn {
        background: rgba(239, 68, 68, 0.14) !important;
        border-color: rgba(248, 113, 113, 0.45) !important;
        color: #fecaca !important;
        font-weight: 800 !important;
      }
      .ff-quick-reset-btn:hover,
      .ff-quick-reset-btn.spatial-focus {
        background: rgba(239, 68, 68, 0.28) !important;
        border-color: #fca5a5 !important;
        color: #ffffff !important;
      }
      .card-vip-added-line {
        margin-top: 2px;
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 600;
        line-height: 1.25;
        color: #7dd3fc;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-variant-numeric: tabular-nums;
      }
      .hero-meta-vip-added {
        color: #7dd3fc;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      .catalog-back-to-top-fab {
        position: fixed;
        right: 16px;
        bottom: 18px;
        z-index: 75;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 8px 13px;
        border-radius: 999px;
        background: rgba(19, 21, 26, 0.94);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #f3f4f6;
        font-size: 11.5px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.56);
        opacity: 0;
        pointer-events: none;
        transform: translate3d(0, 14px, 0) scale(0.94);
        transition: opacity 0.22s ease, transform 0.22s ease, bottom 0.22s ease, border-color 0.18s ease, background 0.18s ease;
      }
      body:has(#smartPageIndicatorBtn[style*="inline-flex"]) .catalog-back-to-top-fab {
        bottom: 58px;
      }
      body.catalog-deep-scrolled .catalog-back-to-top-fab {
        opacity: 1;
        pointer-events: auto;
        transform: translate3d(0, 0, 0) scale(1);
      }
      .catalog-back-to-top-fab:hover,
      .catalog-back-to-top-fab.spatial-focus {
        background: #0284c7;
        border-color: #38bdf8;
        color: #ffffff;
        transform: translate3d(0, -2px, 0);
      }
      /* Schmale abgerundete Laschen an den Seiten der Cover-Übersicht (Links: Menü-Übersicht | Rechts: Schnellmenü) */
      .catalog-edge-trigger-left,
      .catalog-edge-trigger-right {
        position: fixed;
        top: 50%;
        transform: translate3d(0, -50%, 0);
        width: 26px;
        height: 92px;
        z-index: 75;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        color: rgba(229, 231, 235, 0.72);
        background: rgba(19, 21, 26, 0.80);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42);
        opacity: 0;
        transition:
          width 0.22s cubic-bezier(0.22, 1, 0.36, 1),
          opacity 0.42s cubic-bezier(0.22, 1, 0.36, 1),
          color 0.22s ease,
          border-color 0.22s ease,
          box-shadow 0.22s ease,
          background 0.22s ease;
      }
      .catalog-edge-trigger-left.is-edge-hint-visible,
      .catalog-edge-trigger-right.is-edge-hint-visible {
        opacity: 0.82;
      }
      .catalog-edge-trigger-left {
        left: 0;
        border-left: none;
        border-radius: 0 14px 14px 0;
      }
      .catalog-edge-trigger-right {
        right: 0;
        border-right: none;
        border-radius: 14px 0 0 14px;
      }
      .catalog-edge-trigger-left svg,
      .catalog-edge-trigger-right svg {
        width: 14px;
        height: 14px;
        flex-shrink: 0;
        transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .catalog-edge-trigger-left:hover,
      .catalog-edge-trigger-right:hover {
        width: 32px;
        opacity: 1;
        color: #ffffff;
        background: rgba(34, 38, 47, 0.94);
        border-color: rgba(255, 255, 255, 0.28);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.56);
      }
      .catalog-edge-trigger-left:hover svg {
        transform: translateX(2px);
      }
      .catalog-edge-trigger-right:hover svg {
        transform: translateX(-2px);
      }
      /* Dezentes Feedback beim Enter-/OK-Gedrückthalten auf einem Cover (Merkliste / Controller-Trailer) */
      .card.is-enter-holding .card-poster-wrap {
        border-color: #10b981 !important;
        box-shadow: 0 0 0 2.5px #10b981, 0 0 24px rgba(16, 185, 129, 0.48) !important;
        transform: translateY(-2px) scale(0.975) !important;
        transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease !important;
      }
      /* Hintergrund-Scroll-Sperre sobald ein Seitenmenü (Links oder Rechts) aktiv/geöffnet ist */
      body:has(#filterSidebarDrawer.open),
      body:has(#tvQuickJumpElevator:not(.is-dismissed).has-subpanel),
      body:has(#tvQuickJumpElevator:not(.is-dismissed).is-visible),
      body:has(#tvQuickJumpElevator:not(.is-dismissed).is-hover-expanded) {
        overflow: hidden !important;
        overscroll-behavior: none !important;
      }
      .sidebar-body,
      .sidebar-right-subpanel,
      .tv-elevator-main-col,
      .tv-elevator-subpanel,
      .rm-entries-scroll {
        overscroll-behavior: contain;
      }
      .tv-quick-jump-elevator {
        position: fixed;
        top: 0;
        right: 0;
        bottom: 0;
        width: min(calc(300px * var(--scale-menu)), 94vw);
        z-index: 76;
        display: flex;
        flex-direction: column;
        align-items: stretch;
        gap: 0;
        padding: 0;
        border-radius: 0;
        background: rgba(17, 19, 24, 0.98);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border: none;
        border-left: 1px solid rgba(255, 255, 255, 0.10);
        box-shadow: -20px 0 56px rgba(0, 0, 0, 0.72);
        transform: translateX(104%);
        opacity: 1;
        pointer-events: none;
        overflow: hidden;
        transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), width 0.24s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .tv-quick-jump-elevator.has-subpanel {
        width: min(calc(780px * var(--scale-menu)), 96vw);
      }
      .right-sidebar-header-title {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        font-size: calc(13.5px * var(--scale-text));
        font-weight: 800;
        color: #f8fafc;
        letter-spacing: -0.01em;
      }
      .right-sidebar-columns-wrap {
        justify-content: flex-end;
      }
      .tv-elevator-main-col {
        width: min(calc(300px * var(--scale-menu)), 94vw);
        flex: 0 0 auto;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 12px 13px 28px;
        scroll-padding-top: 16px;
        scroll-padding-bottom: 24px;
        display: flex;
        flex-direction: column;
        justify-content: flex-start;
        gap: 10px;
      }
      .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col {
        border-left: 1px solid rgba(255, 255, 255, 0.08);
      }
      .tv-elevator-subpanel {
        display: none;
        flex: 0 0 auto;
        width: calc(min(calc(780px * var(--scale-menu)), 96vw) - min(calc(300px * var(--scale-menu)), 94vw));
        min-width: 0;
        flex-direction: column;
        gap: 10px;
        padding: 12px 14px 20px;
        overflow: hidden;
        background: rgba(11, 12, 15, 0.64);
        animation: rightSidebarSubFadeIn 0.18s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .tv-quick-jump-elevator.has-subpanel .tv-elevator-subpanel {
        display: flex;
      }
      @keyframes rightSidebarSubFadeIn {
        from { opacity: 0; transform: translateX(-10px); }
        to { opacity: 1; transform: translateX(0); }
      }
      .rm-filter-panel {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px 9px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.09);
        flex-shrink: 0;
      }
      .rm-filter-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        align-items: center;
      }
      .rm-ctrl-select,
      .rm-ctrl-input {
        background: rgba(19, 21, 26, 0.90);
        color: #f3f4f6;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 7px;
        padding: 4px 7px;
        font-size: calc(11px * var(--scale-text));
        font-weight: 700;
        outline: none;
      }
      .rm-ctrl-select:focus,
      .rm-ctrl-input:focus,
      .rm-ctrl-select.spatial-focus,
      .rm-ctrl-input.spatial-focus {
        border-color: #38bdf8;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.28);
      }
      .rm-time-filter-group {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 4px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.10);
      }
      .rm-ctrl-select.rm-ctrl-active,
      .rm-ctrl-input.rm-ctrl-active {
        border-color: rgba(56, 189, 248, 0.72);
        background: rgba(14, 165, 233, 0.16);
        color: #f8fafc;
      }
      .rm-ctrl-select.rm-ctrl-superseded,
      .rm-ctrl-input.rm-ctrl-superseded {
        opacity: 0.56;
        border-style: dashed;
      }
      .rm-year-input-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      .rm-year-clear-btn {
        position: absolute;
        right: 3px;
        width: 16px;
        height: 16px;
        border-radius: 999px;
        border: none;
        background: rgba(255, 255, 255, 0.16);
        color: #f3f4f6;
        font-size: 9.5px;
        font-weight: 900;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
      }
      .rm-year-clear-btn:hover {
        background: #dc2626;
        color: #ffffff;
      }
      .rm-az-strip {
        display: flex;
        flex-wrap: wrap;
        gap: 3px;
        align-items: center;
      }
      .rm-az-chip {
        min-width: 22px;
        height: 22px;
        padding: 0 5px;
        border-radius: 5px;
        border: 1px solid rgba(255, 255, 255, 0.11);
        background: rgba(255, 255, 255, 0.04);
        color: #d1d5db;
        font-size: 10px;
        font-weight: 800;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .rm-az-chip.active {
        background: #f3f4f6;
        border-color: #f3f4f6;
        color: #0b0c0f;
      }
      .rm-az-chip:hover,
      .rm-az-chip.spatial-focus {
        background: #0284c7;
        border-color: #38bdf8;
        color: #ffffff;
      }
      .rm-entries-scroll {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        overflow-x: hidden;
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding-right: 3px;
      }
      .rm-entry-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 9px;
        padding: 6px 8px;
        border-radius: 9px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.09);
        cursor: pointer;
        content-visibility: auto;
        contain-intrinsic-size: auto 66px;
        transition: background 0.14s ease, border-color 0.14s ease, transform 0.14s ease;
      }
      .rm-entry-card.spatial-focus {
        background: rgba(255, 255, 255, 0.11);
        border-color: #38bdf8;
        transform: translate3d(-2px, 0, 0);
      }
      .rm-entry-play-btn,
      .rm-entry-del-btn {
        width: 28px;
        height: 28px;
        min-width: 28px;
        min-height: 28px;
        padding: 0 !important;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        line-height: 1;
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) .rm-entry-card:hover {
          background: rgba(255, 255, 255, 0.10);
          border-color: rgba(255, 255, 255, 0.24);
          transform: translate3d(-2px, 0, 0);
        }
      }
      .tv-elev-btn-left {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        flex: 1;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tv-elev-count-badge {
        margin-left: auto;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.10);
        border: 1px solid rgba(255, 255, 255, 0.18);
        color: #7dd3fc;
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 800;
        flex-shrink: 0;
      }
      .tv-elev-arrow {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #7dd3fc;
        flex-shrink: 0;
      }
      .tv-elevator-btn.active-tab {
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.30);
        color: #ffffff;
        box-shadow: none;
      }
      .tv-elevator-btn.active-tab .tv-elev-arrow {
        color: #7dd3fc;
      }
      .tv-elevator-btn.active-tab .tv-elev-count-badge {
        background: rgba(56, 189, 248, 0.16);
        border-color: rgba(56, 189, 248, 0.36);
        color: #bae6fd;
      }
      .elevator-backdrop {
        position: fixed;
        inset: 0;
        z-index: 74;
        background: rgba(0, 0, 0, 0.64);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.24s ease;
      }
      .tv-quick-jump-elevator:not(.is-dismissed).has-subpanel + .elevator-backdrop,
      .tv-quick-jump-elevator:not(.is-dismissed).is-visible + .elevator-backdrop,
      .tv-quick-jump-elevator:not(.is-dismissed).is-hover-expanded + .elevator-backdrop,
      body:not([data-device="tv"]) .tv-quick-jump-elevator:not(.is-dismissed):has(.spatial-focus) + .elevator-backdrop {
        opacity: 1;
        pointer-events: auto;
      }
      body.in-hero-slider .tv-quick-jump-elevator,
      body.in-hero-slider .elevator-backdrop,
      body.in-hero-slider .catalog-edge-trigger-left,
      body.in-hero-slider .catalog-edge-trigger-right,
      body:has(#heroStageEl.is-trailer-foreground-mode) .catalog-edge-trigger-left,
      body:has(#heroStageEl.is-trailer-foreground-mode) .catalog-edge-trigger-right,
      body:has(#modalRoot .modal-backdrop) .tv-quick-jump-elevator,
      body:has(#modalRoot .modal-backdrop) .elevator-backdrop,
      body:has(#modalRoot .modal-backdrop) .catalog-edge-trigger-left,
      body:has(#modalRoot .modal-backdrop) .catalog-edge-trigger-right,
      body:has(#filterSidebarDrawer.open) .tv-quick-jump-elevator,
      body:has(#filterSidebarDrawer.open) .elevator-backdrop,
      body:has(#filterSidebarDrawer.open) .catalog-edge-trigger-left,
      body:has(#filterSidebarDrawer.open) .catalog-edge-trigger-right,
      body:has(#tvQuickJumpElevator:not(.is-dismissed).is-visible) .catalog-edge-trigger-right,
      body:has(#tvQuickJumpElevator:not(.is-dismissed).is-hover-expanded) .catalog-edge-trigger-right,
      body:has(#tvQuickJumpElevator:not(.is-dismissed).has-subpanel) .catalog-edge-trigger-right,
      body:has(#customDialogRoot .page-jump-modal-backdrop) .tv-quick-jump-elevator,
      body:has(#customDialogRoot .page-jump-modal-backdrop) .elevator-backdrop,
      body:has(#customDialogRoot .page-jump-modal-backdrop) .catalog-edge-trigger-left,
      body:has(#customDialogRoot .page-jump-modal-backdrop) .catalog-edge-trigger-right,
      body:has(#personSpotlightOverlayRoot .person-spotlight-backdrop) .tv-quick-jump-elevator,
      body:has(#personSpotlightOverlayRoot .person-spotlight-backdrop) .elevator-backdrop,
      body:has(#personSpotlightOverlayRoot .person-spotlight-backdrop) .catalog-edge-trigger-left,
      body:has(#personSpotlightOverlayRoot .person-spotlight-backdrop) .catalog-edge-trigger-right {
        display: none !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }
      .tv-quick-jump-elevator:not(.is-dismissed).has-subpanel,
      .tv-quick-jump-elevator:not(.is-dismissed).is-hover-expanded,
      .tv-quick-jump-elevator:not(.is-dismissed).is-visible,
      body:not([data-device="tv"]) .tv-quick-jump-elevator:not(.is-dismissed):has(.spatial-focus) {
        opacity: 1 !important;
        pointer-events: auto !important;
        transform: translateX(0) !important;
      }
      .tv-quick-jump-elevator.is-dismissed {
        transform: translateX(104%) !important;
        pointer-events: none !important;
      }
      .tv-quick-jump-elevator.is-dismissed + .elevator-backdrop {
        opacity: 0 !important;
        pointer-events: none !important;
      }
      .tv-elevator-btn {
        width: 100%;
        min-height: calc(38px * var(--scale-menu));
        box-sizing: border-box;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.11);
        border-radius: 9px;
        color: #f1f5f9;
        padding: calc(7px * var(--scale-menu)) calc(11px * var(--scale-menu));
        font-size: calc(12px * var(--scale-menu));
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        text-align: left;
        white-space: nowrap;
        transition: background 0.16s ease, border-color 0.16s ease, transform 0.14s ease, box-shadow 0.16s ease;
      }
      .tv-quick-jump-elevator .tv-elevator-btn:hover,
      .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus,
      .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover,
      .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus {
        background: rgba(255, 255, 255, 0.10);
        border-color: rgba(56, 189, 248, 0.55);
        color: #ffffff;
        box-shadow: none;
        transform: none;
      }
      .tv-quick-jump-elevator .tv-elevator-btn:hover .tv-elev-arrow,
      .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus .tv-elev-arrow,
      .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover .tv-elev-arrow,
      .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus .tv-elev-arrow {
        color: #7dd3fc;
      }
      .tv-quick-jump-elevator .tv-elevator-btn:hover .tv-elev-count-badge,
      .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus .tv-elev-count-badge,
      .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover .tv-elev-count-badge,
      .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus .tv-elev-count-badge {
        background: rgba(56, 189, 248, 0.22);
        border-color: rgba(56, 189, 248, 0.45);
        color: #e0f2fe;
      }
      .catalog-back-to-top-fab {
        display: none !important;
      }
      @media (max-width: 720px) {
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col {
          display: none;
        }
        .tv-quick-jump-elevator.has-subpanel {
          width: min(calc(430px * var(--scale-menu)), 96vw);
        }
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-subpanel {
          flex: 1 1 auto;
          width: 100%;
        }
      }
      .recent-strip-scroll-btn {
        width: 26px;
        height: 26px;
        min-width: 26px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.06);
        color: #e5e7eb;
        font-size: 13px;
        font-weight: 900;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        flex-shrink: 0;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
      }
      .recent-strip-scroll-btn:hover,
      .recent-strip-scroll-btn.spatial-focus {
        background: #0284c7;
        border-color: #38bdf8;
        color: #ffffff;
      }
      /* Schwebendes Dropdown-Overlay mit Genre-Chips */
      .search-genre-dropdown-overlay {
        position: absolute;
        left: 14px;
        right: 14px;
        top: calc(100% + 6px);
        max-width: 680px;
        margin: 0 auto;
        background: rgba(19, 21, 26, 0.98);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border: 1px solid rgba(255, 255, 255, 0.13);
        border-radius: 13px;
        box-shadow: 0 20px 48px rgba(0, 0, 0, 0.78);
        padding: 10px 12px 12px;
        z-index: 85;
        display: none;
        animation: fadeIn 0.16s ease;
      }
      .search-genre-dropdown-overlay.open {
        display: block;
      }
      .genre-overlay-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
        padding-bottom: 10px;
        margin-bottom: 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      }
      .genre-overlay-title {
        font-size: calc(12px * var(--scale-text));
        font-weight: 800;
        color: #e5e7eb;
        letter-spacing: 0.2px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .genre-overlay-type-pills {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.10);
      }
      .genre-overlay-type-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        background: transparent;
        border: 0;
        color: #9ca3af;
        font-size: 11px;
        font-weight: 800;
        padding: 3px 8px;
        border-radius: 6px;
        cursor: pointer;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.14s ease, opacity 0.14s ease;
      }
      .genre-overlay-type-btn:hover,
      .genre-overlay-type-btn.spatial-focus {
        color: #ffffff;
        background: rgba(255, 255, 255, 0.08);
      }
      .genre-overlay-type-btn.active {
        background: #f3f4f6;
        color: #0b0c0f;
        box-shadow: none;
      }
      .genre-overlay-type-btn.active.spatial-focus {
        background: #ffffff;
        color: #0b0c0f;
        box-shadow: 0 0 0 2px #38bdf8;
      }
      .genre-overlay-close-btn {
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #cbd5e1;
        border-radius: 8px;
        padding: 4px 9px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .genre-overlay-close-btn:hover,
      .genre-overlay-close-btn.spatial-focus {
        background: rgba(255, 255, 255, 0.15);
        color: #ffffff;
        border-color: rgba(255, 255, 255, 0.28);
      }
      .genre-overlay-reset-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border-color: rgba(56, 189, 248, 0.45);
        color: #7dd3fc;
      }
      .genre-overlay-reset-btn:hover,
      .genre-overlay-reset-btn.spatial-focus {
        background: rgba(14, 165, 233, 0.2);
        border-color: #38bdf8;
        color: #e0f2fe;
      }
      .genre-overlay-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
        gap: 6px;
        max-height: 290px;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 6px;
        box-sizing: border-box;
      }
      .genre-overlay-chip {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.10);
        color: #f3f4f6;
        border-radius: 8px;
        padding: 7px 10px;
        font-size: calc(12px * var(--scale-text));
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        gap: 6px;
        text-align: left;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        box-sizing: border-box;
        transition: background 0.15s ease, border-color 0.15s ease;
      }
      .genre-overlay-chip:hover,
      .genre-overlay-chip.spatial-focus {
        background: rgba(255, 255, 255, 0.12);
        border-color: #38bdf8;
        color: #ffffff;
        transform: none;
      }
      .genre-overlay-chip.active {
        background: #f3f4f6;
        border-color: #f3f4f6;
        color: #0b0c0f;
        box-shadow: none;
      }
      .genre-overlay-chip.active.spatial-focus {
        background: #ffffff;
        border-color: #38bdf8;
        color: #0b0c0f;
        box-shadow: 0 0 0 2px #38bdf8;
      }
      .search-input-wrap {
        flex: 1 1 0%;
        min-width: 0;
        height: 100%;
        position: relative;
        display: flex;
        align-items: center;
      }
      .search-input-wrap input {
        width: 100%;
        height: 100%;
        background: transparent;
        border: 0;
        color: #fff;
        padding: 0 28px 0 9px;
        font-size: calc(12.5px * var(--scale-text));
        outline: none;
        text-overflow: ellipsis;
      }
      .search-input-wrap input::placeholder {
        color: rgba(209, 213, 219, 0.68);
        transition: color 0.3s ease;
      }
      .search-input-wrap input.hero-placeholder-active::placeholder {
        color: rgba(229, 231, 235, 0.80);
        font-weight: 500;
      }
      .search-submit-btn {
        height: calc(var(--top-bar-h, 38px) - 6px);
        width: calc(var(--top-bar-h, 38px) - 6px);
        box-sizing: border-box;
        background: transparent;
        border: 0;
        color: #e5e7eb;
        padding: 0;
        border-radius: 6px;
        font-size: calc(12.5px * var(--scale-text));
        cursor: pointer;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background 0.14s, color 0.14s;
      }
      .search-submit-btn:hover,
      .search-submit-btn.spatial-focus {
        background: #0284c7;
        color: #fff;
      }
      /* Suchfeld-Löschen-X: ausgeblendet wenn leer, kontrastreich sichtbar sobald Text eingegeben wurde! */
      .search-clear-btn {
        position: absolute;
        right: 3px;
        top: 50%;
        transform: translateY(-50%);
        z-index: 30;
        width: 21px;
        height: 21px;
        padding: 0;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.14);
        border: 1px solid rgba(255, 255, 255, 0.22);
        color: #f3f4f6;
        cursor: pointer;
        font-size: 10.5px;
        font-weight: 900;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        opacity: 0.92 !important;
        visibility: visible !important;
        transition: background 0.15s, transform 0.12s, border-color 0.15s;
      }
      .search-clear-btn.is-empty {
        display: none !important;
      }
      .search-clear-btn:hover,
      .search-clear-btn:focus-visible,
      .search-clear-btn.spatial-focus {
        background: #0284c7 !important;
        border-color: #38bdf8 !important;
        color: #ffffff !important;
        opacity: 1 !important;
        visibility: visible !important;
        transform: translateY(-50%) scale(1.06);
      }

      /* Autocomplete-Vorschlagsliste unter der einzeiligen Top-Leiste */
      .search-autocomplete-box {
        position: absolute;
        left: 14px;
        right: 14px;
        top: calc(100% + 4px);
        max-width: 860px;
        margin: 0 auto;
        box-sizing: border-box;
        background: rgba(19, 21, 26, 0.98);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 12px;
        box-shadow: 0 20px 48px rgba(0, 0, 0, 0.84);
        max-height: min(410px, 72vh);
        overflow-y: auto;
        overflow-x: hidden;
        overscroll-behavior: contain;
        scroll-padding-top: 12px;
        scroll-padding-bottom: 12px;
        z-index: 95;
        padding: 10px 12px;
        display: none;
        pointer-events: auto;
      }
      .search-autocomplete-box.open { display: block; }
      .ac-header-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 4px 6px 8px;
        margin-bottom: 6px;
        border-bottom: 1px solid rgba(148, 163, 184, 0.16);
        font-size: calc(11px * var(--scale-text));
        color: #94a3b8;
        font-weight: 700;
      }
      .ac-close-mini-btn {
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #cbd5e1;
        border-radius: 8px;
        cursor: pointer;
      }
      .ac-close-mini-btn:hover {
        background: rgba(255, 255, 255, 0.15);
        border-color: rgba(255, 255, 255, 0.28);
        color: #ffffff;
      }
      .ac-group-title {
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 800;
        color: #94a3b8;
        text-transform: uppercase;
        letter-spacing: 0.6px;
        padding: 5px 6px 3px;
      }
      .ac-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        width: 100%;
        box-sizing: border-box;
        padding: 7px 10px;
        margin: 2px 0;
        border-radius: 8px;
        cursor: pointer;
        font-size: calc(12.5px * var(--scale-text));
        color: #f1f5f9;
        border: 2px solid transparent;
        user-select: none;
        transition: background 0.12s ease, border-color 0.12s ease, box-shadow 0.12s ease;
      }
      .ac-item:hover,
      .ac-item.spatial-focus,
      .ac-item.ac-kb-active {
        background: rgba(14, 165, 233, 0.22);
        border-color: #38bdf8 !important;
        outline: none !important;
        box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.5), 0 2px 10px rgba(14, 165, 233, 0.18) !important;
        transform: none !important;
      }
      .ac-item-left {
        display: flex;
        align-items: center;
        gap: 9px;
        min-width: 0;
        flex: 1;
      }
      .ac-item-thumb {
        width: 26px;
        height: 38px;
        border-radius: 4px;
        object-fit: cover;
        flex-shrink: 0;
        background: rgba(30, 41, 59, 0.85);
        border: 1px solid rgba(255, 255, 255, 0.12);
      }
      .ac-item-icon-box {
        width: 26px;
        height: 32px;
        border-radius: 5px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: rgba(30, 41, 59, 0.72);
        border: 1px solid rgba(148, 163, 184, 0.22);
        font-size: 13px;
      }
      .ac-item-text {
        min-width: 0;
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ac-item-title {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ac-item-sub {
        display: flex;
        align-items: center;
        gap: 4px;
        font-size: 11px;
        color: var(--muted);
        margin-top: 1px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ac-vip-tag {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        color: #fbbf24;
        font-weight: 700;
      }
      .ac-footer-sep {
        height: 1px;
        margin: 6px 4px 4px;
        background: rgba(148, 163, 184, 0.18);
      }
      .ac-item-action {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        flex-shrink: 0;
        font-size: 11px;
        font-weight: 800;
        line-height: 1.2;
        padding: 3px 8px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.65);
        border: 1px solid rgba(148, 163, 184, 0.22);
        white-space: nowrap;
      }
      .ac-item-action .ac-act-arrow {
        width: 11px;
        height: 11px;
        opacity: 0.85;
      }
      .ac-item-action.ac-act-rating {
        color: #fbbf24;
        border-color: rgba(251, 191, 36, 0.35);
      }
      .ac-item-action.ac-act-universe {
        color: #34d399;
        border-color: rgba(52, 211, 153, 0.35);
      }
      .ac-item-action.ac-act-collection {
        color: #a78bfa;
        border-color: rgba(167, 139, 250, 0.35);
      }
      .ac-item-action.ac-act-studio {
        color: #f59e0b;
        border-color: rgba(245, 158, 11, 0.35);
      }
      .ac-item-action.ac-act-person {
        color: #38bdf8;
        border-color: rgba(56, 189, 248, 0.35);
      }
      .ac-item-action.ac-act-all {
        color: #38bdf8;
        border-color: rgba(56, 189, 248, 0.45);
      }
      .search-entities-toggle-btn {
        width: 100%;
        box-sizing: border-box;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        padding: 3px 6px;
        margin: 0;
        border: 1px solid transparent;
        border-radius: 7px;
        background: transparent;
        color: inherit;
        cursor: pointer;
        user-select: none;
        text-align: left;
      }
      .search-entities-toggle-btn:hover,
      .search-entities-toggle-btn:focus-visible,
      .search-entities-toggle-btn.spatial-focus {
        background: rgba(139, 92, 246, 0.12);
        border-color: rgba(139, 92, 246, 0.45);
        outline: none;
      }
      .search-entities-toggle-btn .search-entities-chev {
        width: 13px;
        height: 13px;
        transition: transform 0.14s ease;
      }
      .search-entities-toggle-btn[aria-expanded="true"] .search-entities-chev {
        transform: rotate(180deg);
      }

      /* Kein Ausgrauen der Filmergebnisse mehr bei aktiver Suche (#21) */
      body.search-active-dim #resultsGridContainer {
        opacity: 1;
      }

      /* Teleport V1 Keyring, 2-Step-SAS Pairing, Recovery-Code & Admin-Ed25519 UI */
      .tp-v1-sas-code-box {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 28px;
        font-weight: 900;
        letter-spacing: 6px;
        padding: 12px 18px;
        border-radius: 12px;
        background: rgba(14, 165, 233, 0.16);
        border: 2px solid #38bdf8;
        color: #f8fafc;
        text-align: center;
        user-select: all;
      }
      body[data-theme="light"] .tp-v1-sas-code-box {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0c4a6e;
      }
      .tp-v1-device-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding: 10px 12px;
        border-radius: 10px;
        background: rgba(15, 23, 42, 0.65);
        border: 1px solid rgba(148, 163, 184, 0.22);
      }
      body[data-theme="light"] .tp-v1-device-card {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      .tp-v1-hardware-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 11px;
        font-weight: 800;
        padding: 3px 9px;
        border-radius: 999px;
        background: rgba(16, 185, 129, 0.16);
        border: 1px solid rgba(16, 185, 129, 0.45);
        color: #34d399;
      }
      body[data-theme="light"] .tp-v1-hardware-badge {
        background: #d1fae5;
        border-color: #059669;
        color: #065f46;
      }
