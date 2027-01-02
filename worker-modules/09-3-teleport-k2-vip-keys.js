// @DEPARTMENT: 09-3-teleport-k2-vip-keys | TelePort K2 VIP Key System, 2-Phase Welcome Envelopes, Live 6-Digit Pairing, Recovery Vault, Club Cards & 0-Worker-R2 CSP/Config
// Strictly Zero-Knowledge (CONTRACT.md §8.1–§8.10): Worker & D1 never see plaintext keys, #inv=/#card= fragments, or catalog plaintext.

const TP_K2_WELCOME_LOCK_MS = 90 * 1000;
const TP_K2_WELCOME_DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const TP_K2_LIVE_PAIRING_TTL_MS = 10 * 60 * 1000;
const TP_K2_MAX_FAILED_ATTEMPTS = 5;
const TP_K2_INVITE_ID_RE = /^[a-zA-Z0-9_-]{8,32}$/;
const TP_K2_CARD_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const TP_K2_TICKET_CODE_RE = /^\d{6}$/;
const TP_K2_SHA256_B64U_RE = /^[A-Za-z0-9_-]{43}$/;
const TP_K2_ESCROW_BYTES_LEN = 125; // [0x02](1) || eph_pub(32) || salt(16) || nonce(12) || kcommit(16) || ct+tag(48)

function tpK2SafeDecodeUriComponent(raw) {
  try {
    return decodeURIComponent(String(raw ?? ""));
  } catch {
    return null;
  }
}

/**
 * Strictly validates optional `env.R2_SNAPSHOT_PUBLIC_URL` as a public `https://` origin
 * (no userinfo, path, query, fragment, whitespace/semicolons, or localhost/private/RFC1918 hosts).
 * Returns normalized `parsed.origin` or `null`.
 */
function tpV1ResolveR2SnapshotPublicUrl(env) {
  const raw = String(env?.R2_SNAPSHOT_PUBLIC_URL || "").trim();
  if (!raw || raw.length > 256 || /[\s;'"<>\\\x00-\x1f\x7f]/.test(raw)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  if (parsed.pathname && parsed.pathname !== "/") return null;
  const host = String(parsed.hostname || "")
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (
    !host ||
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^(0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(
      host
    ) ||
    (host.includes(":") && /^(::1$|::$|::ffff:|fc|fd|fe[89ab])/i.test(host))
  ) {
    return null;
  }
  return parsed.origin;
}

/**
 * Dynamically appends the validated `env.R2_SNAPSHOT_PUBLIC_URL` origin to `connect-src`
 * on any Response carrying a `Content-Security-Policy` header (0 Worker R2 calls).
 */
function tpV1ApplyR2OriginToCspResponse(response, env) {
  if (!response || !response.headers) return response;
  const r2Origin = tpV1ResolveR2SnapshotPublicUrl(env);
  if (!r2Origin) return response;
  const existingCsp = response.headers.get("Content-Security-Policy");
  if (!existingCsp) return response;

  const directives = existingCsp.split(";").map((d) => d.trim()).filter(Boolean);
  let foundConnectSrc = false;
  let changed = false;
  const updatedDirectives = directives.map((dir) => {
    if (/^connect-src(?:\s|$)/i.test(dir)) {
      foundConnectSrc = true;
      const tokens = dir.split(/\s+/);
      if (!tokens.includes(r2Origin)) {
        changed = true;
        return `${dir} ${r2Origin}`;
      }
    }
    return dir;
  });
  if (!foundConnectSrc) {
    updatedDirectives.push(`connect-src 'self' ${r2Origin}`);
    changed = true;
  }
  if (!changed) return response;

  const nextHeaders = new Headers(response.headers);
  nextHeaders.set("Content-Security-Policy", updatedDirectives.join("; "));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: nextHeaders,
  });
}

async function tpK2Sha256B64uOfRawB64u(rawB64u) {
  const bytes = tpV1B64uToBytes(rawB64u);
  if (bytes.byteLength !== 32) return "";
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return tpV1BytesToB64u(new Uint8Array(digest));
}

function tpK2IsValidEnvelope02Bytes(b64u, minBytes = 64, maxB64uLen = 32768) {
  const clean = String(b64u || "").trim();
  if (!clean || clean.length < 40 || clean.length > maxB64uLen || !/^[A-Za-z0-9_-]+$/.test(clean)) {
    return false;
  }
  try {
    const raw = tpV1B64uToBytes(clean);
    return raw.byteLength >= minBytes && raw[0] === 0x02;
  } catch {
    return false;
  }
}

function tpK2IsValidEscrowEnvelope02B64u(b64u) {
  const clean = String(b64u || "").trim();
  if (!clean || !/^[A-Za-z0-9_-]{167}$/.test(clean)) return false;
  try {
    const raw = tpV1B64uToBytes(clean);
    return raw.byteLength === TP_K2_ESCROW_BYTES_LEN && raw[0] === 0x02;
  } catch {
    return false;
  }
}

function tpK2NormalizePlatform(rawPlatform, fallback = "web") {
  const p = String(rawPlatform || fallback).trim().toLowerCase();
  if (p === "web" || p === "android_tv" || p === "android_mobile") return p;
  return fallback;
}

function tpK2NormalizeDeviceTier(rawTier, fallback = "leaf") {
  const t = String(rawTier || fallback).trim().toLowerCase();
  if (t === "leaf" || t === "trusted") return t;
  return fallback;
}

function tpK2GenerateNumericCode6() {
  const buf = crypto.getRandomValues(new Uint8Array(4));
  const num = ((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]) >>> 0;
  return String(100000 + (num % 900000));
}

async function tpK2ValidateDeviceKeyBundle(deviceId, devicePubKeyB64u, encPubKeyB64u, encKeySigB64u) {
  if (!tpV1IsValidSafeId(deviceId) || deviceId === "*") {
    return { ok: false, error: "INVALID_DEVICE_ID" };
  }
  const edValid =
    typeof tpV14IsValidRawEd25519PubKeyB64u === "function"
      ? tpV14IsValidRawEd25519PubKeyB64u(devicePubKeyB64u)
      : tpV1IsValidX25519PubKeyB64u(devicePubKeyB64u);
  if (!edValid) {
    return { ok: false, error: "INVALID_DEVICE_PUBKEY" };
  }
  const xValid =
    typeof tpV14IsValidRawX25519PubKeyB64u === "function"
      ? tpV14IsValidRawX25519PubKeyB64u(encPubKeyB64u)
      : tpV1IsValidX25519PubKeyB64u(encPubKeyB64u);
  if (!xValid) {
    return { ok: false, error: "INVALID_ENC_PUBKEY" };
  }
  if (devicePubKeyB64u === encPubKeyB64u) {
    return { ok: false, error: "KEY_SEPARATION_VIOLATION" };
  }
  const bindMsgK2 = `TP_ENC_BIND\n${deviceId}\n${encPubKeyB64u}\n${devicePubKeyB64u}`;
  const bindMsgV14 = `TP_ENC_BIND:${deviceId}:${encPubKeyB64u}`;
  const verifyFn =
    typeof tpV14VerifyEd25519StrictB64u === "function"
      ? tpV14VerifyEd25519StrictB64u
      : tpV1VerifyEd25519B64u;
  const sigOk =
    (await verifyFn(devicePubKeyB64u, bindMsgK2, encKeySigB64u)) ||
    (await verifyFn(devicePubKeyB64u, bindMsgV14, encKeySigB64u));
  if (!sigOk) {
    return { ok: false, error: "INVALID_ENC_KEY_BIND_SIG" };
  }
  return { ok: true };
}

async function tpK2DeriveBrowserUserHash(env, domainTag, stableSeed) {
  const pepper = tpV1GetUserIdPepper(env);
  const msg = `tp_k2_browser:${domainTag}:${stableSeed}`;
  const mac = await tpV1HmacSha256Bytes(pepper, msg);
  return `br_${tpV1BytesToHex(mac).slice(0, 32)}`;
}

function tpK2IsBrowserDerivedUserHash(uh) {
  return /^br_[0-9a-f]{24,32}$/i.test(String(uh || "").trim());
}

async function tpK2ResolveOptionalAuthenticatedUser(request, env, rawDb, body) {
  const botToken = env?.AUTH_BOT_TOKEN || env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "";
  const initDataRaw = String(
    request.headers.get("X-Telegram-Init-Data") || body?.initData || body?.init_data || ""
  ).trim();
  if (initDataRaw && botToken) {
    const verifiedTg =
      typeof tpV14VerifyTelegramInitDataStrict === "function"
        ? await tpV14VerifyTelegramInitDataStrict(initDataRaw, botToken)
        : await tpV1VerifyTelegramInitData(initDataRaw, botToken, 300);
    if (verifiedTg && verifiedTg.ok !== false && verifiedTg.telegramId) {
      const telegramId = String(verifiedTg.telegramId);
      const uh = await tpV1ComputeUserHash(env, telegramId);
      if (tpV1IsValidSafeId(uh) && !tpK2IsBrowserDerivedUserHash(uh)) {
        return { user_hash: uh, telegram_id: telegramId, source: "telegram_init_data" };
      }
    }
  }

  // Non-br_ V1 session token (tp1s.) — also detects revoked/quarantined accounts so they cannot fall back to br_
  const authHdr = String(request.headers.get("Authorization") || "").trim();
  const bearerTok = authHdr.toLowerCase().startsWith("bearer ") ? authHdr.slice(7).trim() : "";
  const candidateTp1s = String(
    request.headers.get("X-Teleport-Session") ||
      (bearerTok.startsWith("tp1s.") ? bearerTok : "") ||
      body?.session_token ||
      ""
  ).trim();
  if (candidateTp1s && candidateTp1s.startsWith("tp1s.") && typeof tpV1VerifyToken === "function") {
    try {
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
        !tpK2IsBrowserDerivedUserHash(sessUh)
      ) {
        if (rawDb) {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          const uRow = await rawDb
            .prepare("SELECT status FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
            .bind(sessUh)
            .first();
          const uStatus = String(uRow?.status || "").trim().toLowerCase();
          if (uStatus === "revoked" || uStatus === "shadow_quarantine" || (uStatus && uStatus !== "active")) {
            return null;
          }
          if (sessDid) {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            const revDev = await rawDb
              .prepare(
                "SELECT (SELECT COUNT(1) FROM device_revocations WHERE device_id = ?1) AS g_rev, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND device_id = ?1) AS u_exists, (SELECT revoked_at FROM user_devices WHERE user_hash = ?2 AND device_id = ?1 LIMIT 1) AS u_rev"
              )
              .bind(sessDid, sessUh)
              .first();
            if (
              Number(revDev?.g_rev || 0) > 0 ||
              Number(revDev?.u_exists || 0) <= 0 ||
              (revDev?.u_rev !== null && revDev?.u_rev !== undefined)
            ) {
              return null;
            }
          } else if (!verifiedSess.tma) {
            return null;
          }
        }
        return { user_hash: sessUh, telegram_id: "", source: "teleport_session" };
      }
    } catch (_sessErr) {
      // Optional session hint only
    }
  }

  // Verified legacy web TMA session token (X-TMA-Session / tma_session_token)
  if (typeof verifyTmaSessionToken === "function") {
    const webTok = String(
      request.headers.get("X-TMA-Session") ||
        body?.tma_session_token ||
        body?.web_session_token ||
        (!bearerTok.startsWith("tp1s.") ? bearerTok : "") ||
        ""
    ).trim();
    if (webTok && !webTok.startsWith("tp1s.")) {
      try {
        const verifiedWeb = await verifyTmaSessionToken(webTok, env);
        if (verifiedWeb && /^\d{1,20}$/.test(String(verifiedWeb.telegramId || ""))) {
          const telegramId = String(verifiedWeb.telegramId);
          const uh = await tpV1ComputeUserHash(env, telegramId);
          if (tpV1IsValidSafeId(uh) && !tpK2IsBrowserDerivedUserHash(uh)) {
            return { user_hash: uh, telegram_id: telegramId, source: "tma_session_token" };
          }
        }
      } catch (_webErr) {
        // Optional session hint only
      }
    }
  }

  // Fallback: authenticated non-br_ caller (e.g. Ed25519 device auth on real Telegram account)
  if (typeof tpV1HasAnyAuthHeader === "function" && tpV1HasAnyAuthHeader(request)) {
    try {
      const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
      const callerUh = String(caller?.user_hash || "").trim();
      if (
        caller &&
        !caller.is_guest &&
        tpV1IsValidSafeId(callerUh) &&
        !tpK2IsBrowserDerivedUserHash(callerUh)
      ) {
        return { user_hash: callerUh, telegram_id: "", source: String(caller.auth_method || "caller") };
      }
    } catch (_authErr) {
      // Optional session hint only
    }
  }
  return null;
}

async function tpK2ResolveOptionalAuthenticatedUserHash(request, env, rawDb, body) {
  const resolved = await tpK2ResolveOptionalAuthenticatedUser(request, env, rawDb, body);
  return resolved ? String(resolved.user_hash || "") : "";
}

async function tpK2IsDeviceRevokedAny(rawDb, deviceId) {
  if (!rawDb || !deviceId) return false;
  if (typeof tpV14EnsureAdditiveSchema === "function") {
    await tpV14EnsureAdditiveSchema(rawDb);
  }
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const revDev = await rawDb
    .prepare(
      "SELECT 1 AS rev WHERE EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?1) OR EXISTS (SELECT 1 FROM user_devices WHERE device_id = ?1 AND revoked_at IS NOT NULL)"
    )
    .bind(deviceId)
    .first();
  return Boolean(revDev && revDev.rev);
}

async function tpK2FindDeviceOwner(rawDb, deviceId) {
  if (!rawDb || !deviceId) return "";
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const row = await rawDb
    .prepare("SELECT user_hash FROM user_devices WHERE device_id = ?1 LIMIT 1")
    .bind(deviceId)
    .first();
  return row && row.user_hash ? String(row.user_hash) : "";
}

async function handleTeleportK2AdminRequest(request, url, env, rawDb, method, pathname, body) {
  // 1. POST /api/v1/admin/welcome-invites
  if (method === "POST" && pathname === "/api/v1/admin/welcome-invites") {
    const rawInviteId = String(body?.invite_id || "").trim();
    const inviteId = rawInviteId || `inv_${tpV1RandomHex(8)}`;
    if (!TP_K2_INVITE_ID_RE.test(inviteId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_INVITE_ID" }, 400);
    }
    const claimTokenHash = String(body?.claim_token_hash_b64u || "").trim();
    if (!TP_K2_SHA256_B64U_RE.test(claimTokenHash)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CLAIM_TOKEN_HASH" }, 400);
    }
    const envelopeB64u = String(body?.envelope_b64u || "").trim();
    const validEnv =
      typeof tpV14IsValidGcmEnvelopeB64u === "function"
        ? tpV14IsValidGcmEnvelopeB64u(envelopeB64u, 1024, false)
        : tpK2IsValidEnvelope02Bytes(envelopeB64u, 1024, 65536);
    if (!validEnv || envelopeB64u.length > 65536) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_WELCOME_ENVELOPE" }, 400);
    }
    const role = String(body?.role || "vip").trim().toLowerCase();
    if (role !== "vip") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_ROLE" }, 400);
    }
    const deviceTierRaw = String(body?.device_tier || "leaf").trim().toLowerCase();
    if (deviceTierRaw !== "leaf" && deviceTierRaw !== "trusted") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_DEVICE_TIER" }, 400);
    }
    const labelHintEnc = String(body?.label_hint_enc || "").trim().slice(0, 2048);
    const targetUserHash = String(body?.target_user_hash || "").trim();
    if (targetUserHash && !tpV1IsValidSafeId(targetUserHash)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_TARGET_USER_HASH" }, 400);
    }
    const strictTargetFlag = Boolean(body?.strict_target);
    if (strictTargetFlag && !targetUserHash) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "STRICT_TARGET_REQUIRES_TARGET_USER_HASH" },
        400
      );
    }
    const strictTargetInt = strictTargetFlag ? 1 : 0;
    if (typeof tpV14EnsureAdditiveSchema === "function") {
      await tpV14EnsureAdditiveSchema(rawDb);
    }
    const now = Date.now();
    const hoursRaw = Number(body?.expires_in_hours ?? 24);
    const expiresHours =
      Number.isFinite(hoursRaw) && hoursRaw >= 1 && hoursRaw <= 168 ? hoursRaw : 24;
    const expiresAtMs =
      Number.isFinite(Number(body?.expires_at_ms)) && Number(body.expires_at_ms) > now
        ? Math.min(Number(body.expires_at_ms), now + 168 * 3600 * 1000)
        : now + Math.round(expiresHours * 3600 * 1000);

    const reqInvKvRaw = Number(body?.key_version ?? 0);
    const reqInvKv = Number.isSafeInteger(reqInvKvRaw) && reqInvKvRaw >= 1 ? Math.floor(reqInvKvRaw) : 0;

    try {
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare(
            "INSERT INTO welcome_envelopes (invite_id, claim_token_hash_b64u, envelope_b64u, role, device_tier, key_version, label_hint_enc, target_user_hash, strict_target, claimed_by_device_id, claim_lock_until_ms, failed_attempts, expires_at_ms, created_at_ms, status) VALUES (?1, ?2, ?3, 'vip', ?4, CASE WHEN ?10 > 0 THEN MIN(?10, COALESCE((SELECT current_key_version FROM system_meta WHERE id = 1), 1)) ELSE COALESCE((SELECT current_key_version FROM system_meta WHERE id = 1), 1) END, ?5, ?6, ?7, '', 0, 0, ?8, ?9, 'pending')"
          )
          .bind(
            inviteId,
            claimTokenHash,
            envelopeB64u,
            deviceTierRaw,
            labelHintEnc,
            targetUserHash,
            strictTargetInt,
            expiresAtMs,
            now,
            reqInvKv
          ),
      ]);
    } catch (err) {
      if (tpV1IsD1UniqueConstraintError(err)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_ID_EXISTS" }, 409);
      }
      throw err;
    }

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      invite_id: inviteId,
      role: "vip",
      device_tier: deviceTierRaw,
      target_user_hash: targetUserHash,
      strict_target: strictTargetInt === 1,
      status: "pending",
      expires_at_ms: expiresAtMs,
      created_at_ms: now,
    });
  }

  // 2. GET /api/v1/admin/welcome-invites (with keyset pagination: limit, before_created_at_ms, before_invite_id)
  if (method === "GET" && pathname === "/api/v1/admin/welcome-invites") {
    if (typeof tpV14EnsureAdditiveSchema === "function") {
      await tpV14EnsureAdditiveSchema(rawDb);
    }
    const statusFilter = String(url.searchParams.get("status") || "all").trim().toLowerCase();
    const validStatuses = new Set(["pending", "claimed_lock", "completed", "revoked", "burned"]);
    const rawLimit = Number(url.searchParams.get("limit") || 200);
    const pageLimit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(500, Math.floor(rawLimit)) : 200;
    const rawBeforeTs = url.searchParams.get("before_created_at_ms");
    const beforeCreatedAtMs =
      rawBeforeTs !== null && rawBeforeTs !== "" && Number.isFinite(Number(rawBeforeTs))
        ? Math.floor(Number(rawBeforeTs))
        : null;
    const beforeInviteId = String(url.searchParams.get("before_invite_id") || "").trim();
    const hasCursor = beforeCreatedAtMs !== null && beforeCreatedAtMs > 0;
    const fetchLimit = pageLimit + 1;

    const whereClauses = [];
    const bindVals = [];
    let paramIdx = 1;
    if (validStatuses.has(statusFilter)) {
      whereClauses.push(`status = ?${paramIdx++}`);
      bindVals.push(statusFilter);
    }
    if (hasCursor) {
      if (beforeInviteId) {
        whereClauses.push(
          `(created_at_ms < ?${paramIdx} OR (created_at_ms = ?${paramIdx} AND invite_id < ?${paramIdx + 1}))`
        );
        bindVals.push(beforeCreatedAtMs, beforeInviteId);
        paramIdx += 2;
      } else {
        whereClauses.push(`created_at_ms < ?${paramIdx++}`);
        bindVals.push(beforeCreatedAtMs);
      }
    }
    const whereSql = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(" AND ")}` : "";
    const limitParam = `?${paramIdx}`;
    bindVals.push(fetchLimit);

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const res = await rawDb
      .prepare(
        `SELECT invite_id, role, device_tier, label_hint_enc, target_user_hash, strict_target, claimed_by_device_id, claim_lock_until_ms, failed_attempts, expires_at_ms, created_at_ms, status FROM welcome_envelopes${whereSql} ORDER BY created_at_ms DESC, invite_id DESC LIMIT ${limitParam}`
      )
      .bind(...bindVals)
      .all();
    const allRows = Array.isArray(res?.results) ? res.results : [];
    const hasMore = allRows.length > pageLimit;
    const pageRows = hasMore ? allRows.slice(0, pageLimit) : allRows;
    const lastRow = pageRows.length > 0 ? pageRows[pageRows.length - 1] : null;
    const nextCursor =
      hasMore && lastRow
        ? {
            before_created_at_ms: Number(lastRow.created_at_ms || 0),
            before_invite_id: String(lastRow.invite_id || ""),
          }
        : null;
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: true, invites: pageRows, has_more: hasMore, next_cursor: nextCursor },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 3. POST /api/v1/admin/welcome-invites/revoke (and /api/v1/admin/welcome-invites/:id/revoke)
  const welcomeRevokeMatch = pathname.match(/^\/api\/v1\/admin\/welcome-invites\/([^/]+)\/revoke$/);
  if (
    method === "POST" &&
    (pathname === "/api/v1/admin/welcome-invites/revoke" || welcomeRevokeMatch)
  ) {
    const decodedInviteId = welcomeRevokeMatch
      ? tpK2SafeDecodeUriComponent(welcomeRevokeMatch[1])
      : String(body?.invite_id || "");
    const inviteId = decodedInviteId === null ? "" : decodedInviteId.trim();
    if (!TP_K2_INVITE_ID_RE.test(inviteId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_INVITE_ID" }, 400);
    }
    const revRes = await d1BatchChunked(rawDb, [
      rawDb
        .prepare(
          "UPDATE welcome_envelopes SET status = 'revoked', envelope_b64u = '', claim_lock_until_ms = 0 WHERE invite_id = ?1 AND status != 'completed'"
        )
        .bind(inviteId),
    ]);
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      invite_id: inviteId,
      status: "revoked",
      revoked: Number(revRes?.[0]?.meta?.changes ?? 0) > 0,
    });
  }

  // 4. POST /api/v1/admin/live-pairing/approve (with optional replace_device_id without user churn penalty)
  if (method === "POST" && pathname === "/api/v1/admin/live-pairing/approve") {
    const ticketCode = String(body?.ticket_code || "").trim();
    if (!TP_K2_TICKET_CODE_RE.test(ticketCode)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_TICKET_CODE" }, 400);
    }
    const wrappedWelcome = String(body?.wrapped_welcome_b64u || "").trim();
    if (!tpK2IsValidEnvelope02Bytes(wrappedWelcome, 64, 65536)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_WRAPPED_WELCOME_ENVELOPE" },
        400
      );
    }
    const role = String(body?.role || "vip").trim().toLowerCase();
    if (role !== "vip") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_ROLE" }, 400);
    }
    const replaceDeviceId = String(body?.replace_device_id || "").trim();
    if (replaceDeviceId && (!tpV1IsValidSafeId(replaceDeviceId) || replaceDeviceId === "*")) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_REPLACE_DEVICE_ID" },
        400
      );
    }
    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const ticket = await rawDb
      .prepare(
        "SELECT ticket_code, device_id, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, device_name, platform, sas3_fingerprint, role, device_tier, target_user_hash, expires_at_ms, status FROM live_pairing_tickets WHERE ticket_code = ?1"
      )
      .bind(ticketCode)
      .first();
    if (!ticket) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "TICKET_NOT_FOUND" }, 404);
    }
    if (ticket.status !== "waiting" || Number(ticket.expires_at_ms || 0) <= now) {
      if (ticket.status === "waiting" && Number(ticket.expires_at_ms || 0) <= now) {
        await d1BatchChunked(rawDb, [
          rawDb
            .prepare("UPDATE live_pairing_tickets SET status = 'expired' WHERE ticket_code = ?1")
            .bind(ticketCode),
        ]);
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "TICKET_EXPIRED_OR_NOT_WAITING" },
        410
      );
    }
    if (replaceDeviceId && replaceDeviceId === String(ticket.device_id)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "REPLACE_DEVICE_ID_EQUALS_NEW_DEVICE" },
        400
      );
    }

    const ticketPlatform = tpK2NormalizePlatform(ticket.platform, "android_tv");
    // Hard Leaf-0x01 invariant: android_tv devices NEVER receive trusted tier
    const effectiveTier =
      ticketPlatform === "android_tv"
        ? "leaf"
        : tpK2NormalizeDeviceTier(body?.device_tier ?? ticket.device_tier, "leaf");
    const requestedUserHash = String(
      body?.target_user_hash || body?.user_hash || ticket.target_user_hash || ""
    ).trim();
    const rawTgUserId = String(body?.tg_user_id ?? body?.telegram_id ?? "").trim();
    let userHash = requestedUserHash;
    if (!userHash && rawTgUserId) {
      userHash = await tpV1ComputeUserHash(env, rawTgUserId);
    }
    if (!userHash) {
      userHash = await tpK2DeriveBrowserUserHash(env, "live_pair", `${ticketCode}:${ticket.device_id}`);
    }
    if (!tpV1IsValidSafeId(userHash)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_USER_HASH" }, 400);
    }

    const wrappedUserKey = String(body?.wrapped_user_key_b64u || "").trim();
    const allowedLiveUserKeySizes = ticketPlatform === "android_tv" ? [65] : [65, 97];
    if (
      wrappedUserKey &&
      (typeof tpV14IsValidWrapEnvelope02B64u !== "function" ||
        !tpV14IsValidWrapEnvelope02B64u(wrappedUserKey, allowedLiveUserKeySizes))
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_WRAPPED_USER_KEY" },
        400
      );
    }

    const optionalAppKeys =
      body?.wrapped_app_keys && typeof body.wrapped_app_keys === "object"
        ? Object.entries(body.wrapped_app_keys)
        : [];
    const envStmts = [];
    for (const [verStr, wrappedKey] of optionalAppKeys) {
      const kv = Number(verStr);
      const cleanWrap = String(wrappedKey || "").trim();
      if (
        !Number.isInteger(kv) ||
        kv <= 0 ||
        typeof tpV14IsValidWrapEnvelope02B64u !== "function" ||
        !tpV14IsValidWrapEnvelope02B64u(cleanWrap, [32])
      ) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_WRAPPED_APP_KEY_ENVELOPE" },
          400
        );
      }
      envStmts.push(
        rawDb
          .prepare(
            "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) SELECT ?1, ?2, ?3, 'active', ?4, ?5, ?5 WHERE EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?6 AND status = 'approved' AND wrapped_welcome_b64u = ?7 AND device_id = ?2) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = 'active', wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
          )
          .bind(userHash, String(ticket.device_id), kv, cleanWrap, now, ticketCode, wrappedWelcome)
      );
    }

    const targetRole = effectiveTier === "trusted" ? "trusted" : "member";
    const ticketDevIdStr = String(ticket.device_id);
    const effectiveReplaceDeviceId =
      replaceDeviceId && replaceDeviceId !== ticketDevIdStr ? replaceDeviceId : "";
    if (typeof tpV14EnsureAdditiveSchema === "function") {
      await tpV14EnsureAdditiveSchema(rawDb);
    }
    // Enforce strictly grow-only device_revocations invariant: a revoked device_id can NEVER be un-revoked
    if (await tpK2IsDeviceRevokedAny(rawDb, ticketDevIdStr)) {
      await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "UPDATE live_pairing_tickets SET status = 'expired', wrapped_welcome_b64u = '' WHERE ticket_code = ?1"
          )
          .bind(ticketCode),
      ]);
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_REVOKED", device_revoked: true },
        403
      );
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const existingLiveUser = await rawDb
      .prepare("SELECT status FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
      .bind(userHash)
      .first();
    if (existingLiveUser && String(existingLiveUser.status || "") === "revoked") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
    }
    const existingLiveOwner = await tpK2FindDeviceOwner(rawDb, ticketDevIdStr);
    if (existingLiveOwner && existingLiveOwner !== userHash) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_ID_CONFLICT" },
        409
      );
    }
    // Enforce active device quota on live-pairing approval (consistent with pairing/commit, welcome/claim & club-card/claim)
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const liveQuotaRow = await rawDb
      .prepare(
        "SELECT COUNT(1) AS active_cnt FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL AND device_id != ?2 AND (?3 = '' OR device_id != ?3)"
      )
      .bind(userHash, ticketDevIdStr, effectiveReplaceDeviceId)
      .first();
    if (Number(liveQuotaRow?.active_cnt || 0) >= TP_V1_MAX_ACTIVE_DEVICES) {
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
    const reqLiveKvRaw = Number(body?.key_version ?? 0);
    const reqLiveKv = Number.isSafeInteger(reqLiveKvRaw) && reqLiveKvRaw >= 1 ? Math.floor(reqLiveKvRaw) : 0;
    const approveStmts = [
      rawDb
        .prepare(
          "UPDATE live_pairing_tickets SET status = 'approved', role = 'vip', device_tier = ?1, key_version = CASE WHEN ?9 > 0 THEN MIN(?9, COALESCE((SELECT current_key_version FROM system_meta WHERE id = 1), 1)) ELSE COALESCE((SELECT current_key_version FROM system_meta WHERE id = 1), 1) END, wrapped_welcome_b64u = ?2, target_user_hash = ?3 WHERE ticket_code = ?4 AND status = 'waiting' AND expires_at_ms > ?5 AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?3 AND status = 'revoked') AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?6) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE device_id = ?6 AND user_hash != ?3) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?3 AND device_id = ?6 AND revoked_at IS NOT NULL) AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?3 AND revoked_at IS NULL AND device_id != ?6 AND (?7 = '' OR device_id != ?7)) < ?8"
        )
        .bind(
          effectiveTier,
          wrappedWelcome,
          userHash,
          ticketCode,
          now,
          ticketDevIdStr,
          effectiveReplaceDeviceId,
          TP_V1_MAX_ACTIVE_DEVICES,
          reqLiveKv
        ),
      rawDb
        .prepare(
          "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) SELECT ?1, ?2, 'active', 1, ?3, ?3 WHERE EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?4 AND status = 'approved' AND wrapped_welcome_b64u = ?5 AND device_id = ?6) AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked') ON CONFLICT(user_hash) DO UPDATE SET status = CASE WHEN allowed_users.status = 'revoked' THEN 'revoked' WHEN allowed_users.status = 'shadow_quarantine' THEN 'shadow_quarantine' ELSE 'active' END, is_vip = CASE WHEN allowed_users.status IN ('revoked', 'shadow_quarantine') THEN 0 ELSE 1 END, role = CASE WHEN allowed_users.role = 'admin' THEN 'admin' WHEN excluded.role = 'trusted' THEN 'trusted' ELSE allowed_users.role END, updated_at = excluded.updated_at"
        )
        .bind(userHash, targetRole, now, ticketCode, wrappedWelcome, ticketDevIdStr),
    ];

    if (effectiveReplaceDeviceId) {
      // Admin-initiated replacement: sets revoked_by_admin = 1 so user's 30-day churn quota is NOT penalized,
      // and atomically wipes all envelopes/sessions/tickets/delivery chunks + tombstones device_revocations
      // ONLY if effectiveReplaceDeviceId actually belonged to userHash and was revoked in this batch.
      approveStmts.push(
        rawDb
          .prepare(
            "UPDATE user_devices SET revoked_at = ?1, revoked_by_admin = 1 WHERE user_hash = ?2 AND device_id = ?3 AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?4 AND status = 'approved' AND wrapped_welcome_b64u = ?5 AND device_id = ?6)"
          )
          .bind(now, userHash, effectiveReplaceDeviceId, ticketCode, wrappedWelcome, ticketDevIdStr),
        rawDb
          .prepare(
            "DELETE FROM key_envelopes WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3) AND EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?4 AND status = 'approved' AND wrapped_welcome_b64u = ?5 AND device_id = ?6)"
          )
          .bind(userHash, effectiveReplaceDeviceId, now, ticketCode, wrappedWelcome, ticketDevIdStr),
        rawDb
          .prepare(
            "DELETE FROM curator_key_envelopes WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3) AND EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?4 AND status = 'approved' AND wrapped_welcome_b64u = ?5 AND device_id = ?6)"
          )
          .bind(userHash, effectiveReplaceDeviceId, now, ticketCode, wrappedWelcome, ticketDevIdStr),
        rawDb
          .prepare(
            "UPDATE pairing_sessions SET status = 'expired', wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', wrapped_byo_tg_api_b64u = '' WHERE ((user_hash = ?1 AND (device_id = ?2 OR phone_device_id = ?2)) OR device_id = ?2) AND status != 'expired' AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3) AND EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?4 AND status = 'approved' AND wrapped_welcome_b64u = ?5 AND device_id = ?6)"
          )
          .bind(userHash, effectiveReplaceDeviceId, now, ticketCode, wrappedWelcome, ticketDevIdStr),
        rawDb
          .prepare(
            "UPDATE welcome_envelopes SET status = 'revoked', envelope_b64u = '', claim_lock_until_ms = 0 WHERE claimed_by_device_id = ?1 AND status = 'claimed_lock' AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?2 AND device_id = ?1 AND revoked_at = ?3) AND EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?4 AND status = 'approved' AND wrapped_welcome_b64u = ?5 AND device_id = ?6)"
          )
          .bind(effectiveReplaceDeviceId, userHash, now, ticketCode, wrappedWelcome, ticketDevIdStr),
        rawDb
          .prepare(
            "UPDATE live_pairing_tickets SET status = 'expired', wrapped_welcome_b64u = '' WHERE device_id = ?1 AND ticket_code != ?2 AND status IN ('waiting', 'approved') AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?3 AND device_id = ?1 AND revoked_at = ?4) AND EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?2 AND status = 'approved' AND wrapped_welcome_b64u = ?5 AND device_id = ?6)"
          )
          .bind(effectiveReplaceDeviceId, ticketCode, userHash, now, wrappedWelcome, ticketDevIdStr),
        rawDb
          .prepare(
            "DELETE FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3) AND EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?4 AND status = 'approved' AND wrapped_welcome_b64u = ?5 AND device_id = ?6)"
          )
          .bind(userHash, effectiveReplaceDeviceId, now, ticketCode, wrappedWelcome, ticketDevIdStr),
        rawDb
          .prepare(
            "INSERT OR IGNORE INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at) SELECT ?1, ?2, COALESCE((SELECT MAX(revoked_by_seq) FROM device_revocations), 0) + 1, ?3 WHERE EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?2 AND device_id = ?1 AND revoked_at = ?3) AND EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?4 AND status = 'approved' AND wrapped_welcome_b64u = ?5 AND device_id = ?6)"
          )
          .bind(effectiveReplaceDeviceId, userHash, now, ticketCode, wrappedWelcome, ticketDevIdStr)
      );
    }

    approveStmts.push(
      rawDb
        .prepare(
          "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, onboarded_key_version, revoked_by_admin, revoked_at, last_seen_at, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, COALESCE((SELECT key_version FROM live_pairing_tickets WHERE ticket_code = ?11), 1), 0, NULL, ?10, ?10 WHERE EXISTS (SELECT 1 FROM live_pairing_tickets WHERE ticket_code = ?11 AND status = 'approved' AND wrapped_welcome_b64u = ?12 AND device_id = ?2) AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked') AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?2) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE device_id = ?2 AND user_hash != ?1) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NOT NULL) AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL AND device_id != ?2) < ?13 ON CONFLICT(user_hash, device_id) DO UPDATE SET platform = excluded.platform, device_name = excluded.device_name, device_pubkey_b64u = excluded.device_pubkey_b64u, enc_pub_key = excluded.enc_pub_key, enc_key_sig_b64u = excluded.enc_key_sig_b64u, wrapped_user_key_b64u = CASE WHEN excluded.wrapped_user_key_b64u != '' THEN excluded.wrapped_user_key_b64u ELSE user_devices.wrapped_user_key_b64u END, device_tier = excluded.device_tier, onboarded_key_version = MAX(COALESCE(user_devices.onboarded_key_version, 0), excluded.onboarded_key_version), last_seen_at = excluded.last_seen_at WHERE user_devices.revoked_at IS NULL"
        )
        .bind(
          userHash,
          ticketDevIdStr,
          tpK2NormalizePlatform(ticket.platform, "android_tv"),
          String(ticket.device_name || "").slice(0, 64),
          String(ticket.device_pubkey_b64u),
          String(ticket.enc_pub_key),
          String(ticket.enc_key_sig_b64u),
          wrappedUserKey,
          effectiveTier,
          now,
          ticketCode,
          wrappedWelcome,
          TP_V1_MAX_ACTIVE_DEVICES
        ),
      ...envStmts
    );

    const approveRes = await tpV1RunD1BatchWithRetry(rawDb, approveStmts);
    if (Number(approveRes?.[0]?.meta?.changes ?? 0) !== 1) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const postDiag = await rawDb
        .prepare(
          "SELECT (SELECT status FROM allowed_users WHERE user_hash = ?1 LIMIT 1) AS user_status, (SELECT COUNT(1) FROM device_revocations WHERE device_id = ?2) AS global_rev, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NOT NULL) AS same_rev, (SELECT COUNT(1) FROM user_devices WHERE device_id = ?2 AND user_hash != ?1) AS other_owner_cnt, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL AND device_id != ?2 AND (?3 = '' OR device_id != ?3)) AS active_cnt"
        )
        .bind(userHash, ticketDevIdStr, effectiveReplaceDeviceId)
        .first();
      if (String(postDiag?.user_status || "") === "revoked") {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
      }
      if (Number(postDiag?.global_rev || 0) > 0 || Number(postDiag?.same_rev || 0) > 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "DEVICE_REVOKED", device_revoked: true },
          403
        );
      }
      if (Number(postDiag?.other_owner_cnt || 0) > 0) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_ID_CONFLICT" }, 409);
      }
      if (Number(postDiag?.active_cnt || 0) >= TP_V1_MAX_ACTIVE_DEVICES) {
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
        { ok: false, error: "TICKET_EXPIRED_OR_ALREADY_APPROVED" },
        409
      );
    }

    const actuallyReplaced = Boolean(
      effectiveReplaceDeviceId && Number(approveRes?.[2]?.meta?.changes ?? 0) > 0
    );
    if (actuallyReplaced && typeof tpV14InvalidateDeviceRevocationCache === "function") {
      tpV14InvalidateDeviceRevocationCache(effectiveReplaceDeviceId);
    }
    if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
      tpV1InvalidateCatalogKeyVipCache(rawDb, userHash);
    }

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      ticket_code: ticketCode,
      status: "approved",
      user_hash: userHash,
      device_id: String(ticket.device_id),
      role: "vip",
      is_vip: true,
      device_tier: effectiveTier,
      replaced_device_id: actuallyReplaced ? effectiveReplaceDeviceId : null,
      admin_churn_penalty_applied: false,
    });
  }

  // 5. GET /api/v1/admin/recovery/escrow/:user_hash
  const escrowMatch = pathname.match(/^\/api\/v1\/admin\/recovery\/escrow\/([^/]+)$/);
  if (method === "GET" && escrowMatch) {
    const decodedUserHash = tpK2SafeDecodeUriComponent(escrowMatch[1]);
    const targetUserHash = decodedUserHash === null ? "" : decodedUserHash.trim();
    if (!tpV1IsValidSafeId(targetUserHash)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_USER_HASH" }, 400);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT user_hash, escrow_user_key_b64u, updated_at_ms FROM recovery_vaults WHERE user_hash = ?1"
      )
      .bind(targetUserHash)
      .first();
    if (!row || !String(row.escrow_user_key_b64u || "").trim()) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "ESCROW_NOT_FOUND" }, 404);
    }
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        user_hash: String(row.user_hash),
        escrow_user_key_b64u: String(row.escrow_user_key_b64u),
        updated_at_ms: Number(row.updated_at_ms || 0),
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 6. POST /api/v1/admin/club-cards (alias /api/v1/admin/club-cards/create)
  if (
    method === "POST" &&
    (pathname === "/api/v1/admin/club-cards" || pathname === "/api/v1/admin/club-cards/create")
  ) {
    const rawCardId = String(body?.card_id || "").trim();
    const cardId = rawCardId || `cc_${tpV1RandomHex(8)}`;
    if (!TP_K2_CARD_ID_RE.test(cardId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CARD_ID" }, 400);
    }
    let userHash = String(body?.user_hash || "").trim();
    const rawTgUserId = String(body?.tg_user_id ?? body?.telegram_id ?? "").trim();
    if (!userHash && rawTgUserId) {
      userHash = await tpV1ComputeUserHash(env, rawTgUserId);
    }
    if (!userHash || !tpV1IsValidSafeId(userHash)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_USER_HASH" }, 400);
    }
    const claimTokenHash = String(body?.claim_token_hash_b64u || "").trim();
    if (!TP_K2_SHA256_B64U_RE.test(claimTokenHash)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CLAIM_TOKEN_HASH" }, 400);
    }
    const envelopeB64u = String(body?.envelope_b64u || "").trim();
    const validEnv =
      typeof tpV14IsValidGcmEnvelopeB64u === "function"
        ? tpV14IsValidGcmEnvelopeB64u(envelopeB64u, 1024, false)
        : tpK2IsValidEnvelope02Bytes(envelopeB64u, 1024, 65536);
    if (!validEnv || envelopeB64u.length > 65536) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_CLUB_CARD_ENVELOPE" },
        400
      );
    }
    const deviceTierRaw = String(body?.device_tier || "leaf").trim().toLowerCase();
    if (deviceTierRaw !== "leaf" && deviceTierRaw !== "trusted") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_DEVICE_TIER" }, 400);
    }
    const now = Date.now();
    let expiresAtMs = 0;
    if (body?.expires_at_ms !== undefined && body?.expires_at_ms !== null && body?.expires_at_ms !== "") {
      const rawExp = Number(body.expires_at_ms);
      if (!Number.isFinite(rawExp) || !Number.isInteger(rawExp) || rawExp < 0) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_EXPIRES_AT" }, 400);
      }
      if (rawExp > 0 && rawExp <= now) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_EXPIRES_AT" }, 400);
      }
      expiresAtMs = rawExp > 0 ? Math.min(rawExp, now + 3650 * 86400 * 1000) : 0;
    } else if (
      (body?.expires_days !== undefined && body?.expires_days !== null && body?.expires_days !== "") ||
      (body?.expires_in_days !== undefined && body?.expires_in_days !== null && body?.expires_in_days !== "")
    ) {
      const rawDays = Number(body?.expires_days ?? body?.expires_in_days);
      if (!Number.isFinite(rawDays) || rawDays < 0 || rawDays > 3650) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_EXPIRES_DAYS" }, 400);
      }
      expiresAtMs = rawDays > 0 ? now + Math.round(rawDays * 86400 * 1000) : 0;
    }
    let maxClaims = 0;
    if (body?.max_claims !== undefined && body?.max_claims !== null && body?.max_claims !== "") {
      const rawMaxClaims = Number(body.max_claims);
      if (
        !Number.isFinite(rawMaxClaims) ||
        !Number.isInteger(rawMaxClaims) ||
        rawMaxClaims < 0 ||
        rawMaxClaims > 1000
      ) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_MAX_CLAIMS" }, 400);
      }
      maxClaims = rawMaxClaims;
    }
    const rawReqTg = body?.require_telegram;
    const requireTelegramInt =
      rawReqTg === true ||
      rawReqTg === 1 ||
      (typeof rawReqTg === "string" && ["1", "true", "yes"].includes(rawReqTg.trim().toLowerCase()))
        ? 1
        : 0;
    const rawPairedCardId = String(body?.paired_card_id || "").trim();
    if (rawPairedCardId && (!TP_K2_CARD_ID_RE.test(rawPairedCardId) || rawPairedCardId === cardId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PAIRED_CARD_ID" }, 400);
    }
    if (
      deviceTierRaw === "trusted" &&
      tpK2IsBrowserDerivedUserHash(userHash) &&
      maxClaims !== 1
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "CLUB_CARD_TRUSTED_REQUIRES_SINGLE_CLAIM" },
        400
      );
    }
    const targetRole = deviceTierRaw === "trusted" ? "trusted" : "member";
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const existingCardUser = await rawDb
      .prepare("SELECT status FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
      .bind(userHash)
      .first();
    if (existingCardUser && String(existingCardUser.status || "") === "revoked") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
    }
    const reqCardKvRaw = Number(body?.key_version ?? 0);
    const reqCardKv = Number.isSafeInteger(reqCardKvRaw) && reqCardKvRaw >= 1 ? Math.floor(reqCardKvRaw) : 0;
    const createCardStmts = [
      rawDb
        .prepare(
          "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?1, ?2, 'active', 1, ?3, ?3) ON CONFLICT(user_hash) DO UPDATE SET status = CASE WHEN allowed_users.status = 'revoked' THEN 'revoked' WHEN allowed_users.status = 'shadow_quarantine' THEN 'shadow_quarantine' ELSE 'active' END, is_vip = CASE WHEN allowed_users.status IN ('revoked', 'shadow_quarantine') THEN 0 ELSE 1 END, updated_at = excluded.updated_at"
        )
        .bind(userHash, targetRole, now),
      rawDb
        .prepare(
          "INSERT INTO club_cards (card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, key_version, paired_card_id, failed_attempts, status, created_at_ms, last_used_at_ms, expires_at_ms, max_claims, claims_count, require_telegram) SELECT ?1, ?2, ?3, ?4, ?5, CASE WHEN ?11 > 0 THEN MIN(?11, COALESCE((SELECT current_key_version FROM system_meta WHERE id = 1), 1)) ELSE COALESCE((SELECT current_key_version FROM system_meta WHERE id = 1), 1) END, ?6, 0, 'active', ?7, 0, ?8, ?9, 0, ?10 WHERE EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?2 AND status != 'revoked')"
        )
        .bind(
          cardId,
          userHash,
          claimTokenHash,
          envelopeB64u,
          deviceTierRaw,
          rawPairedCardId,
          now,
          expiresAtMs,
          maxClaims,
          requireTelegramInt,
          reqCardKv
        ),
    ];
    if (rawPairedCardId) {
      createCardStmts.push(
        rawDb
          .prepare(
            "UPDATE club_cards SET paired_card_id = ?1 WHERE card_id = ?2 AND user_hash = ?3 AND COALESCE(paired_card_id, '') = ''"
          )
          .bind(cardId, rawPairedCardId, userHash)
      );
    }
    try {
      const cardCreateRes = await tpV1RunD1BatchWithRetry(rawDb, createCardStmts);
      if (Number(cardCreateRes?.[1]?.meta?.changes ?? 0) !== 1) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
      }
    } catch (err) {
      if (tpV1IsD1UniqueConstraintError(err)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "CARD_ID_EXISTS" }, 409);
      }
      throw err;
    }

    if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
      tpV1InvalidateCatalogKeyVipCache(rawDb, userHash);
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      card_id: cardId,
      paired_card_id: rawPairedCardId,
      user_hash: userHash,
      device_tier: deviceTierRaw,
      status: "active",
      created_at_ms: now,
      expires_at_ms: expiresAtMs,
      max_claims: maxClaims,
      claims_count: 0,
      require_telegram: requireTelegramInt === 1,
    });
  }

  // 7. POST /api/v1/admin/club-cards/revoke (and /api/v1/admin/club-cards/:card_id/revoke)
  const cardRevokeMatch = pathname.match(/^\/api\/v1\/admin\/club-cards\/([^/]+)\/revoke$/);
  if (method === "POST" && (pathname === "/api/v1/admin/club-cards/revoke" || cardRevokeMatch)) {
    const decodedCardId = cardRevokeMatch
      ? tpK2SafeDecodeUriComponent(cardRevokeMatch[1])
      : String(body?.card_id || "");
    const cardId = decodedCardId === null ? "" : decodedCardId.trim();
    if (!TP_K2_CARD_ID_RE.test(cardId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CARD_ID" }, 400);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const primaryRow = await rawDb
      .prepare("SELECT card_id, user_hash, paired_card_id FROM club_cards WHERE card_id = ?1 LIMIT 1")
      .bind(cardId)
      .first();
    const conventionSiblingId = cardId.endsWith("_fb") ? cardId.slice(0, -3) : `${cardId}_fb`;
    const pairOwnerHash = String(primaryRow?.user_hash || "").trim();
    const explicitPairedId = String(primaryRow?.paired_card_id || "").trim();
    const revIdsSet = new Set([cardId]);
    if (explicitPairedId) revIdsSet.add(explicitPairedId);

    const revRes = pairOwnerHash
      ? await d1BatchChunked(rawDb, [
          rawDb
            .prepare(
              "UPDATE club_cards SET status = 'revoked', envelope_b64u = '' WHERE card_id = ?1 OR (user_hash = ?2 AND (card_id = ?3 OR paired_card_id = ?1 OR card_id = ?4))"
            )
            .bind(cardId, pairOwnerHash, explicitPairedId || "__none__", conventionSiblingId),
        ])
      : await d1BatchChunked(rawDb, [
          rawDb
            .prepare(
              "UPDATE club_cards SET status = 'revoked', envelope_b64u = '' WHERE card_id = ?1 OR paired_card_id = ?1"
            )
            .bind(cardId),
        ]);
    const revokedChanges = Number(revRes?.[0]?.meta?.changes ?? 0);
    if (revokedChanges > 1 && conventionSiblingId && TP_K2_CARD_ID_RE.test(conventionSiblingId)) {
      revIdsSet.add(conventionSiblingId);
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      card_id: cardId,
      paired_card_id: explicitPairedId || (revokedChanges > 1 ? conventionSiblingId : ""),
      revoked_card_ids: revokedChanges > 0 ? Array.from(revIdsSet) : [],
      revoked_count: revokedChanges,
      status: "revoked",
      revoked: revokedChanges > 0,
    });
  }

  // 8. GET /api/v1/admin/live-pairing/:ticket_code (and ?ticket_code=...) — Admin Ticket Lookup for 3-Symbol SAS Verification
  const liveLookupMatch = pathname.match(/^\/api\/v1\/admin\/live-pairing\/(\d{6})$/);
  if (
    method === "GET" &&
    (pathname === "/api/v1/admin/live-pairing" || pathname === "/api/v1/admin/live-pairing/lookup" || liveLookupMatch)
  ) {
    const ticketCode = String(
      liveLookupMatch ? liveLookupMatch[1] : url.searchParams.get("ticket_code") || ""
    ).trim();
    if (!TP_K2_TICKET_CODE_RE.test(ticketCode)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_TICKET_CODE" }, 400);
    }
    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const ticket = await rawDb
      .prepare(
        "SELECT ticket_code, device_id, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, device_name, platform, sas3_fingerprint, role, device_tier, target_user_hash, expires_at_ms, created_at_ms, status FROM live_pairing_tickets WHERE ticket_code = ?1"
      )
      .bind(ticketCode)
      .first();
    if (!ticket) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "TICKET_NOT_FOUND" }, 404);
    }
    const expired = Number(ticket.expires_at_ms || 0) <= now;
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        ticket: {
          ticket_code: String(ticket.ticket_code),
          device_id: String(ticket.device_id),
          device_pubkey_b64u: String(ticket.device_pubkey_b64u),
          enc_pub_key: String(ticket.enc_pub_key),
          enc_key_sig_b64u: String(ticket.enc_key_sig_b64u),
          device_name: String(ticket.device_name || ""),
          platform: String(ticket.platform || "web"),
          sas3_fingerprint: String(ticket.sas3_fingerprint || ""),
          role: String(ticket.role || "vip"),
          device_tier: String(ticket.device_tier || "leaf"),
          target_user_hash: String(ticket.target_user_hash || ""),
          expires_at_ms: Number(ticket.expires_at_ms || 0),
          created_at_ms: Number(ticket.created_at_ms || 0),
          status: expired && ticket.status === "waiting" ? "expired" : String(ticket.status || "waiting"),
        },
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 9. GET /api/v1/admin/club-cards — List VIP Club Cards with keyset cursor pagination (metadata only, zero secrets)
  if (method === "GET" && pathname === "/api/v1/admin/club-cards") {
    if (typeof tpV14EnsureAdditiveSchema === "function") {
      await tpV14EnsureAdditiveSchema(rawDb);
    }
    const statusFilter = String(url.searchParams.get("status") || "all").trim().toLowerCase();
    const validStatuses = new Set(["active", "revoked", "burned"]);
    const rawLimit = Number(url.searchParams.get("limit") || 200);
    const pageLimit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(500, Math.floor(rawLimit)) : 200;
    const rawBeforeTs = url.searchParams.get("before_created_at_ms");
    const beforeCreatedAtMs =
      rawBeforeTs !== null && rawBeforeTs !== "" && Number.isFinite(Number(rawBeforeTs))
        ? Math.floor(Number(rawBeforeTs))
        : null;
    const beforeCardId = String(url.searchParams.get("before_card_id") || "").trim();
    const hasCursor = beforeCreatedAtMs !== null && beforeCreatedAtMs > 0;
    const fetchLimit = pageLimit + 1;

    const whereClauses = [];
    const bindVals = [];
    let paramIdx = 1;
    if (validStatuses.has(statusFilter)) {
      whereClauses.push(`status = ?${paramIdx++}`);
      bindVals.push(statusFilter);
    }
    if (hasCursor) {
      if (beforeCardId) {
        whereClauses.push(
          `(created_at_ms < ?${paramIdx} OR (created_at_ms = ?${paramIdx} AND card_id < ?${paramIdx + 1}))`
        );
        bindVals.push(beforeCreatedAtMs, beforeCardId);
        paramIdx += 2;
      } else {
        whereClauses.push(`created_at_ms < ?${paramIdx++}`);
        bindVals.push(beforeCreatedAtMs);
      }
    }
    const whereSql = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(" AND ")}` : "";
    const limitParam = `?${paramIdx}`;
    bindVals.push(fetchLimit);

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const res = await rawDb
      .prepare(
        `SELECT card_id, user_hash, device_tier, paired_card_id, failed_attempts, status, created_at_ms, last_used_at_ms, expires_at_ms, max_claims, claims_count, require_telegram FROM club_cards${whereSql} ORDER BY created_at_ms DESC, card_id DESC LIMIT ${limitParam}`
      )
      .bind(...bindVals)
      .all();
    const allRows = Array.isArray(res?.results) ? res.results : [];
    const hasMore = allRows.length > pageLimit;
    const pageRows = hasMore ? allRows.slice(0, pageLimit) : allRows;
    const lastRow = pageRows.length > 0 ? pageRows[pageRows.length - 1] : null;
    const nextCursor =
      hasMore && lastRow
        ? {
            before_created_at_ms: Number(lastRow.created_at_ms || 0),
            before_card_id: String(lastRow.card_id || ""),
          }
        : null;
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: true, cards: pageRows, has_more: hasMore, next_cursor: nextCursor },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 10. POST /api/v1/admin/users/cleanup-orphans — Remove empty br_... placeholder rows (0 active devices, 0 active club cards, 0 password accounts, non-admin, non-revoked)
  if (method === "POST" && pathname === "/api/v1/admin/users/cleanup-orphans") {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const candidatesRes = await rawDb
      .prepare(
        "SELECT u.user_hash FROM allowed_users u WHERE u.user_hash LIKE 'br_%' AND u.role != 'admin' AND u.status != 'revoked' AND NOT EXISTS (SELECT 1 FROM user_devices d WHERE d.user_hash = u.user_hash AND d.revoked_at IS NULL) AND NOT EXISTS (SELECT 1 FROM club_cards c WHERE c.user_hash = u.user_hash AND c.status = 'active') AND NOT EXISTS (SELECT 1 FROM br_password_accounts bpa WHERE bpa.user_hash = u.user_hash) LIMIT 500"
      )
      .all();
    const orphanHashes = (Array.isArray(candidatesRes?.results) ? candidatesRes.results : [])
      .map((r) => String(r?.user_hash || "").trim())
      .filter((uh) => tpK2IsBrowserDerivedUserHash(uh));

    let deletedCount = 0;
    const deletedHashes = [];
    if (orphanHashes.length > 0) {
      const stmts = orphanHashes.map((uh) =>
        rawDb
          .prepare(
            "DELETE FROM allowed_users WHERE user_hash = ?1 AND user_hash LIKE 'br_%' AND role != 'admin' AND status != 'revoked' AND NOT EXISTS (SELECT 1 FROM user_devices d WHERE d.user_hash = ?1 AND d.revoked_at IS NULL) AND NOT EXISTS (SELECT 1 FROM club_cards c WHERE c.user_hash = ?1 AND c.status = 'active') AND NOT EXISTS (SELECT 1 FROM br_password_accounts bpa WHERE bpa.user_hash = ?1)"
          )
          .bind(uh)
      );
      const delResults = await d1BatchChunked(rawDb, stmts);
      for (let i = 0; i < orphanHashes.length; i++) {
        if (Number(delResults?.[i]?.meta?.changes ?? 0) > 0) {
          deletedCount++;
          deletedHashes.push(orphanHashes[i]);
          if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
            tpV1InvalidateCatalogKeyVipCache(rawDb, orphanHashes[i]);
          }
        }
      }
    }

    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        deleted_count: deletedCount,
        deleted_user_hashes: deletedHashes,
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // POST /api/v1/admin/referrals/policy — Admin sets vouch_quota (0..10) and/or vouch_frozen (0|1) for a user
  if (method === "POST" && pathname === "/api/v1/admin/referrals/policy") {
    if (typeof tpV14EnsureAdditiveSchema === "function") {
      await tpV14EnsureAdditiveSchema(rawDb);
    }
    const targetUh = String(body?.user_hash || "").trim();
    if (!targetUh || !tpV1IsValidSafeId(targetUh)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_USER_HASH" }, 400);
    }
    const hasQuota = body?.vouch_quota !== undefined && body?.vouch_quota !== null;
    const hasFrozen = body?.vouch_frozen !== undefined && body?.vouch_frozen !== null;
    if (!hasQuota && !hasFrozen) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "EMPTY_POLICY_UPDATE" }, 400);
    }
    let nextQuota = null;
    if (hasQuota) {
      const q = Math.floor(Number(body.vouch_quota));
      if (!Number.isFinite(q) || q < 0 || q > 10) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_VOUCH_QUOTA" }, 400);
      }
      nextQuota = q;
    }
    const nextFrozen = hasFrozen ? (body.vouch_frozen === true || Number(body.vouch_frozen) === 1 ? 1 : 0) : null;
    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const res = await rawDb
      .prepare(
        "UPDATE allowed_users SET vouch_quota = COALESCE(?2, vouch_quota), vouch_frozen = COALESCE(?3, vouch_frozen), updated_at = ?4 WHERE user_hash = ?1"
      )
      .bind(targetUh, nextQuota, nextFrozen, now)
      .run();
    if (Number(res?.meta?.changes ?? 0) === 0) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_NOT_FOUND" }, 404);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const updated = await rawDb
      .prepare("SELECT user_hash, vouch_quota, vouch_frozen, trust_depth, invited_by_user_hash FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
      .bind(targetUh)
      .first();
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      user_hash: targetUh,
      vouch_quota: Number(updated?.vouch_quota ?? 0),
      vouch_frozen: Number(updated?.vouch_frozen || 0) === 1,
      trust_depth: Number(updated?.trust_depth || 0),
      invited_by_user_hash: String(updated?.invited_by_user_hash || ""),
    });
  }

  return null;
}

async function handleTeleportK2Request(request, url, env, _ctx, method, pathname) {
  // 1. POST /api/v1/welcome/claim — 2-Phase Welcome-Envelope Redemption (90s device lock, 5-attempt burn, automatic VIP, pure browser Ed25519)
  if (method === "POST" && pathname === "/api/v1/welcome/claim") {
    const rl = tpV1CheckIpRateLimit(request, "k2_welcome_claim", 30, 60000);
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
    const inviteId = String(body?.invite_id || "").trim();
    const claimTokenB64u = String(body?.claim_token_b64u || "").trim();
    const deviceId = String(body?.device_id || "").trim();
    const devicePubKey = String(body?.device_pubkey_b64u || "").trim();
    const encPubKey = String(body?.enc_pub_key || "").trim();
    const encKeySig = String(body?.enc_key_sig_b64u || "").trim();
    const platform = tpK2NormalizePlatform(body?.platform, "web");
    const deviceName = String(body?.device_name || "").trim().slice(0, 64);

    if (!TP_K2_INVITE_ID_RE.test(inviteId) || !TP_K2_SHA256_B64U_RE.test(claimTokenB64u)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_WELCOME_CLAIM_FIELDS" },
        400
      );
    }
    const keyCheck = await tpK2ValidateDeviceKeyBundle(
      deviceId,
      devicePubKey,
      encPubKey,
      encKeySig
    );
    if (!keyCheck.ok) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: keyCheck.error }, 400);
    }
    const invRl = tpV1CheckScopedRateLimit(`k2_inv:${inviteId}`, 20, 60000);
    if (!invRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: invRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(invRl.retryAfterSec) }
      );
    }

    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (await tpK2IsDeviceRevokedAny(rawDb, deviceId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_REVOKED", device_revoked: true },
        403
      );
    }

    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT invite_id, claim_token_hash_b64u, envelope_b64u, role, device_tier, target_user_hash, strict_target, claimed_by_device_id, claim_lock_until_ms, failed_attempts, expires_at_ms, status FROM welcome_envelopes WHERE invite_id = ?1"
      )
      .bind(inviteId)
      .first();
    if (!row) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_NOT_FOUND" }, 404);
    }
    if (row.status === "completed") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "INVITE_ALREADY_USED",
          claimed_by_this_device: String(row.claimed_by_device_id || "").trim() === deviceId,
        },
        410
      );
    }
    if (row.status === "burned") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_BURNED" }, 410);
    }
    if (row.status === "revoked") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_REVOKED" }, 410);
    }
    if (Number(row.expires_at_ms || 0) <= now) {
      await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "UPDATE welcome_envelopes SET status = 'revoked', envelope_b64u = '', claim_lock_until_ms = 0 WHERE invite_id = ?1 AND status != 'completed'"
          )
          .bind(inviteId),
      ]);
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_EXPIRED" }, 410);
    }
    if (Number(row.failed_attempts || 0) >= TP_K2_MAX_FAILED_ATTEMPTS) {
      await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "UPDATE welcome_envelopes SET status = 'burned', envelope_b64u = '', claim_lock_until_ms = 0 WHERE invite_id = ?1 AND status != 'completed'"
          )
          .bind(inviteId),
      ]);
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_BURNED" }, 410);
    }

    // Constant-time verification of SHA-256(claim_token) against stored claim_token_hash_b64u
    const computedHashB64u = await tpK2Sha256B64uOfRawB64u(claimTokenB64u);
    const tokenMatches =
      Boolean(computedHashB64u) &&
      tpV1TimingSafeEqualStr(computedHashB64u, String(row.claim_token_hash_b64u || ""));
    if (!tokenMatches) {
      const nextFails = Number(row.failed_attempts || 0) + 1;
      const shouldBurn = nextFails >= TP_K2_MAX_FAILED_ATTEMPTS;
      await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "UPDATE welcome_envelopes SET failed_attempts = failed_attempts + 1, status = CASE WHEN failed_attempts + 1 >= ?2 THEN 'burned' ELSE status END, envelope_b64u = CASE WHEN failed_attempts + 1 >= ?2 THEN '' ELSE envelope_b64u END, claim_lock_until_ms = CASE WHEN failed_attempts + 1 >= ?2 THEN 0 ELSE claim_lock_until_ms END WHERE invite_id = ?1 AND status IN ('pending','claimed_lock')"
          )
          .bind(inviteId, TP_K2_MAX_FAILED_ATTEMPTS),
      ]);
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: shouldBurn ? "INVITE_BURNED" : "INVALID_CLAIM_TOKEN",
          attempts_remaining: Math.max(0, TP_K2_MAX_FAILED_ATTEMPTS - nextFails),
        },
        shouldBurn ? 410 : 403
      );
    }

    // 90-second exclusive lock on device_id (safe reload for same device, 409 INVITE_IN_USE for foreign device)
    const activeLockHolder = String(row.claimed_by_device_id || "").trim();
    const activeLockUntil = Number(row.claim_lock_until_ms || 0);
    if (
      row.status === "claimed_lock" &&
      activeLockUntil > now &&
      activeLockHolder &&
      activeLockHolder !== deviceId
    ) {
      const retryAfterMs = Math.max(1000, activeLockUntil - now);
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "INVITE_IN_USE",
          lock_until_ms: activeLockUntil,
          retry_after_ms: retryAfterMs,
        },
        409,
        { "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))) }
      );
    }

    // Priority of Telegram identity:
    // Unless the admin explicitly locked this invite with --strict-target (strict_target = 1),
    // a verified Telegram initData or authenticated non-br_ session ALWAYS wins over any target_user_hash or br_... fallback.
    const rawTargetUh = String(row.target_user_hash || "").trim();
    const isStrictTarget = Number(row.strict_target || 0) === 1 && Boolean(rawTargetUh);
    const resolvedAuth = await tpK2ResolveOptionalAuthenticatedUser(request, env, rawDb, body);
    const authUh = resolvedAuth ? String(resolvedAuth.user_hash || "").trim() : "";

    let userHash = "";
    if (isStrictTarget) {
      if (authUh && authUh !== rawTargetUh) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVITE_STRICT_TARGET_MISMATCH" },
          403
        );
      }
      userHash = rawTargetUh;
    } else if (authUh) {
      userHash = authUh;
    } else if (rawTargetUh) {
      userHash = rawTargetUh;
    } else {
      userHash = await tpK2DeriveBrowserUserHash(env, "welcome", inviteId);
    }

    const existingDeviceOwner = await tpK2FindDeviceOwner(rawDb, deviceId);
    const supersededSameDevTransientBr =
      Boolean(existingDeviceOwner) &&
      existingDeviceOwner !== userHash &&
      activeLockHolder === deviceId &&
      rawTargetUh === existingDeviceOwner &&
      tpK2IsBrowserDerivedUserHash(existingDeviceOwner);
    if (existingDeviceOwner && existingDeviceOwner !== userHash && !supersededSameDevTransientBr) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_ID_CONFLICT" },
        409
      );
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const existingUserRow = await rawDb
      .prepare("SELECT status, role FROM allowed_users WHERE user_hash = ?1")
      .bind(userHash)
      .first();
    if (existingUserRow && String(existingUserRow.status || "") === "revoked") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
    }
    const isQuarantinedUser = Boolean(
      existingUserRow && String(existingUserRow.status || "") === "shadow_quarantine"
    );

    // Hard Leaf-0x01 invariant: android_tv devices ALWAYS remain leaf
    const effectiveTier =
      platform === "android_tv" ? "leaf" : tpK2NormalizeDeviceTier(row.device_tier, "leaf");
    const targetRole = effectiveTier === "trusted" ? "trusted" : "member";
    const sessionRole =
      existingUserRow && String(existingUserRow.role || "") === "admin" ? "admin" : targetRole;
    const lockUntilMs = now + TP_K2_WELCOME_LOCK_MS;

    // Enforce active device quota + Trusted-Invite PSK conflict guard for existing accounts
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const welcomeDevQuota = await rawDb
      .prepare(
        "SELECT COUNT(1) AS active_cnt, (SELECT COUNT(1) FROM recovery_vaults WHERE user_hash = ?1) AS has_vault, (SELECT COUNT(1) FROM br_password_accounts WHERE user_hash = ?1) AS has_br_pw, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND device_id != ?2) AS total_other_devs FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL AND device_id != ?2"
      )
      .bind(userHash, deviceId)
      .first();
    const isSameDeviceLockReload = row.status === "claimed_lock" && activeLockHolder === deviceId;
    const isExistingAccountWithPsk =
      Number(welcomeDevQuota?.total_other_devs || 0) > 0 ||
      Number(welcomeDevQuota?.has_vault || 0) > 0 ||
      Number(welcomeDevQuota?.has_br_pw || 0) > 0;
    if (
      effectiveTier === "trusted" &&
      !isSameDeviceLockReload &&
      isExistingAccountWithPsk &&
      (!rawTargetUh || rawTargetUh !== userHash)
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "TRUSTED_INVITE_REQUIRES_LIVE_PAIRING",
          requires_live_pairing: true,
        },
        409
      );
    }
    if (Number(welcomeDevQuota?.active_cnt || 0) >= TP_V1_MAX_ACTIVE_DEVICES) {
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

    // Clean up any stale unacknowledged Phase-1 phantom device/browser-account before acquiring new lock
    if (
      row.status === "claimed_lock" &&
      activeLockHolder &&
      rawTargetUh &&
      (activeLockHolder !== deviceId || rawTargetUh !== userHash) &&
      tpK2IsBrowserDerivedUserHash(rawTargetUh)
    ) {
      await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "DELETE FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND wrapped_user_key_b64u = '' AND revoked_at IS NULL"
          )
          .bind(rawTargetUh, activeLockHolder),
        rawDb
          .prepare(
            "DELETE FROM allowed_users WHERE user_hash = ?1 AND status = 'active' AND role != 'admin' AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1) AND NOT EXISTS (SELECT 1 FROM club_cards WHERE user_hash = ?1)"
          )
          .bind(rawTargetUh),
      ]);
    }

    // Atomic lock acquisition + VIP user grant + device registration (Leaf devices NEVER hit BOOTSTRAP_ALREADY_COMPLETED)
    const claimTx = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "UPDATE welcome_envelopes SET status = 'claimed_lock', claimed_by_device_id = ?1, claim_lock_until_ms = ?2, target_user_hash = CASE WHEN strict_target = 1 AND target_user_hash != '' THEN target_user_hash ELSE ?3 END WHERE invite_id = ?4 AND (status = 'pending' OR (status = 'claimed_lock' AND (claimed_by_device_id = ?1 OR claim_lock_until_ms <= ?5))) AND expires_at_ms > ?5 AND failed_attempts < ?6 AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?3 AND status = 'revoked') AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?1) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE device_id = ?1 AND user_hash != ?3) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?3 AND device_id = ?1 AND revoked_at IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?3 AND device_id = ?1 AND revoked_at IS NULL AND device_pubkey_b64u != ?8) AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?3 AND revoked_at IS NULL AND device_id != ?1) < ?7"
        )
        .bind(
          deviceId,
          lockUntilMs,
          userHash,
          inviteId,
          now,
          TP_K2_MAX_FAILED_ATTEMPTS,
          TP_V1_MAX_ACTIVE_DEVICES,
          devicePubKey
        ),
      rawDb
        .prepare(
          "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) SELECT ?1, ?2, 'active', 1, ?3, ?3 WHERE EXISTS (SELECT 1 FROM welcome_envelopes WHERE invite_id = ?4 AND claimed_by_device_id = ?5 AND status = 'claimed_lock') ON CONFLICT(user_hash) DO UPDATE SET status = CASE WHEN allowed_users.status = 'revoked' THEN 'revoked' WHEN allowed_users.status = 'shadow_quarantine' THEN 'shadow_quarantine' ELSE 'active' END, is_vip = CASE WHEN allowed_users.status IN ('revoked', 'shadow_quarantine') THEN 0 ELSE 1 END, role = CASE WHEN allowed_users.role = 'admin' THEN 'admin' WHEN excluded.role = 'trusted' THEN 'trusted' ELSE allowed_users.role END, updated_at = excluded.updated_at"
        )
        .bind(userHash, targetRole, now, inviteId, deviceId),
      rawDb
        .prepare(
          "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, onboarded_key_version, revoked_by_admin, revoked_at, last_seen_at, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, '', ?8, COALESCE((SELECT key_version FROM welcome_envelopes WHERE invite_id = ?10), 1), 0, NULL, ?9, ?9 WHERE EXISTS (SELECT 1 FROM welcome_envelopes WHERE invite_id = ?10 AND claimed_by_device_id = ?2 AND status = 'claimed_lock') AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?2) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE device_id = ?2 AND user_hash != ?1) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NOT NULL) ON CONFLICT(user_hash, device_id) DO UPDATE SET platform = excluded.platform, device_name = excluded.device_name, device_pubkey_b64u = excluded.device_pubkey_b64u, enc_pub_key = excluded.enc_pub_key, enc_key_sig_b64u = excluded.enc_key_sig_b64u, device_tier = excluded.device_tier, onboarded_key_version = MAX(COALESCE(user_devices.onboarded_key_version, 0), excluded.onboarded_key_version), last_seen_at = excluded.last_seen_at WHERE user_devices.revoked_at IS NULL AND user_devices.device_pubkey_b64u = excluded.device_pubkey_b64u"
        )
        .bind(
          userHash,
          deviceId,
          platform,
          deviceName,
          devicePubKey,
          encPubKey,
          encKeySig,
          effectiveTier,
          now,
          inviteId
        ),
    ]);

    if (Number(claimTx?.[0]?.meta?.changes ?? 0) !== 1 || Number(claimTx?.[2]?.meta?.changes ?? 0) !== 1) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const claimDiag = await rawDb
        .prepare(
          "SELECT (SELECT COUNT(1) FROM device_revocations WHERE device_id = ?1) AS global_rev, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND device_id = ?1 AND revoked_at IS NOT NULL) AS same_rev, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND device_id = ?1 AND revoked_at IS NULL AND device_pubkey_b64u != ?4) AS same_pubkey_mismatch, (SELECT status FROM allowed_users WHERE user_hash = ?2 LIMIT 1) AS user_status, (SELECT COUNT(1) FROM user_devices WHERE device_id = ?1 AND user_hash != ?2) AS other_owner_cnt, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND revoked_at IS NULL AND device_id != ?1) AS active_cnt, (SELECT status FROM welcome_envelopes WHERE invite_id = ?3 LIMIT 1) AS inv_status, (SELECT expires_at_ms FROM welcome_envelopes WHERE invite_id = ?3 LIMIT 1) AS inv_exp, (SELECT failed_attempts FROM welcome_envelopes WHERE invite_id = ?3 LIMIT 1) AS inv_failed"
        )
        .bind(deviceId, userHash, inviteId, devicePubKey)
        .first();
      if (Number(claimDiag?.global_rev || 0) > 0 || Number(claimDiag?.same_rev || 0) > 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "DEVICE_REVOKED", device_revoked: true },
          403
        );
      }
      if (String(claimDiag?.user_status || "") === "revoked") {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
      }
      if (Number(claimDiag?.other_owner_cnt || 0) > 0 || Number(claimDiag?.same_pubkey_mismatch || 0) > 0) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_ID_CONFLICT" }, 409);
      }
      if (Number(claimDiag?.active_cnt || 0) >= TP_V1_MAX_ACTIVE_DEVICES) {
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
      const invStatus = String(claimDiag?.inv_status || "");
      if (invStatus === "burned" || Number(claimDiag?.inv_failed || 0) >= TP_K2_MAX_FAILED_ATTEMPTS) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_BURNED" }, 410);
      }
      if (invStatus === "revoked") {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_REVOKED" }, 410);
      }
      if (invStatus === "completed") {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_ALREADY_USED" }, 410);
      }
      if (Number(claimDiag?.inv_exp || 0) <= now) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_EXPIRED" }, 410);
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVITE_IN_USE" },
        409
      );
    }

    if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
      tpV1InvalidateCatalogKeyVipCache(rawDb, userHash);
    }

    const sessionExpiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: userHash,
      role: sessionRole,
      vip: isQuarantinedUser ? 0 : 1,
      did: deviceId,
      tier: effectiveTier,
      exp: sessionExpiresAt,
    });

    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        invite_id: inviteId,
        status: "claimed_lock",
        lock_until_ms: lockUntilMs,
        envelope_b64u: String(row.envelope_b64u),
        role: isQuarantinedUser ? "member" : "vip",
        is_vip: !isQuarantinedUser,
        device_tier: effectiveTier,
        user_hash: userHash,
        device_id: deviceId,
        session_token: sessionToken,
        expires_at: sessionExpiresAt,
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 2. POST /api/v1/welcome/ack — Finalize 2-phase redemption & permanently wipe envelope_b64u
  if (method === "POST" && pathname === "/api/v1/welcome/ack") {
    const rl = tpV1CheckIpRateLimit(request, "k2_welcome_ack", 30, 60000);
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
    const inviteId = String(body?.invite_id || "").trim();
    if (!TP_K2_INVITE_ID_RE.test(inviteId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_INVITE_ID" }, 400);
    }

    const hasAuthHdr = tpV1HasAnyAuthHeader(request);
    const claimTokenFallback = String(body?.claim_token_b64u || "").trim();
    const bodyDeviceId = String(body?.device_id || "").trim();
    if (!hasAuthHdr && (!TP_K2_SHA256_B64U_RE.test(claimTokenFallback) || !tpV1IsValidSafeId(bodyDeviceId))) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }

    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }

    let ackDeviceId = "";
    let hasDeviceBoundAuth = false;
    if (hasAuthHdr) {
      const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
      if (!caller) {
        return tpV1AuthRejectedResponse(request, url, env);
      }
      if (caller.is_guest) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_ACCESS_FORBIDDEN" }, 403);
      }
      const callerDevId = String(caller.device_id || "").trim();
      if (callerDevId && caller.device_matched === true) {
        if (bodyDeviceId && bodyDeviceId !== callerDevId) {
          return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_IN_USE" }, 409);
        }
        ackDeviceId = callerDevId;
        hasDeviceBoundAuth = true;
      } else {
        ackDeviceId = bodyDeviceId;
      }
    } else {
      ackDeviceId = bodyDeviceId;
    }
    if (!tpV1IsValidSafeId(ackDeviceId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_DEVICE_ID" }, 400);
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT invite_id, claim_token_hash_b64u, claimed_by_device_id, status FROM welcome_envelopes WHERE invite_id = ?1"
      )
      .bind(inviteId)
      .first();
    if (!row) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_NOT_FOUND" }, 404);
    }
    if (!hasDeviceBoundAuth) {
      if (!TP_K2_SHA256_B64U_RE.test(claimTokenFallback)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CLAIM_TOKEN" }, 403);
      }
      const computedHash = await tpK2Sha256B64uOfRawB64u(claimTokenFallback);
      if (!computedHash || !tpV1TimingSafeEqualStr(computedHash, String(row.claim_token_hash_b64u || ""))) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CLAIM_TOKEN" }, 403);
      }
    }
    if (String(row.claimed_by_device_id || "") !== ackDeviceId) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_IN_USE" }, 409);
    }
    if (row.status === "completed") {
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        invite_id: inviteId,
        status: "completed",
        already_completed: true,
        envelope_wiped: true,
      });
    }
    if (row.status !== "claimed_lock") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_NOT_CLAIMED" }, 409);
    }

    const ackRegMac =
      typeof tpV14IsValidRegMacB64u === "function" && tpV14IsValidRegMacB64u(body?.reg_mac_b64u)
        ? String(body.reg_mac_b64u).trim()
        : "";

    const ackStmts = [
      rawDb
        .prepare(
          "UPDATE welcome_envelopes SET status = 'completed', envelope_b64u = '', claim_lock_until_ms = 0 WHERE invite_id = ?1 AND claimed_by_device_id = ?2 AND status = 'claimed_lock'"
        )
        .bind(inviteId, ackDeviceId),
    ];
    if (ackRegMac) {
      ackStmts.push(
        rawDb
          .prepare(
            "UPDATE user_devices SET reg_mac_b64u = ?2 WHERE device_id = ?1 AND device_tier = 'trusted' AND platform != 'android_tv' AND revoked_at IS NULL"
          )
          .bind(ackDeviceId, ackRegMac)
      );
    }
    const ackRes = await tpV1RunD1BatchWithRetry(rawDb, ackStmts);
    if (Number(ackRes?.[0]?.meta?.changes ?? 0) !== 1) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVITE_ACK_CONFLICT" }, 409);
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      invite_id: inviteId,
      status: "completed",
      envelope_wiped: true,
    });
  }

  // 3. POST /api/v1/live-pairing/open — Open 6-digit Live Pairing Ticket (10 min TTL)
  if (method === "POST" && pathname === "/api/v1/live-pairing/open") {
    const rl = tpV1CheckIpRateLimit(request, "k2_live_pair_open", 20, 60000);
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
    const devicePubKey = String(body?.device_pubkey_b64u || "").trim();
    const encPubKey = String(body?.enc_pub_key || "").trim();
    const encKeySig = String(body?.enc_key_sig_b64u || "").trim();
    const deviceName = String(body?.device_name || "").trim().slice(0, 64);
    const platform = tpK2NormalizePlatform(body?.platform, "android_tv");
    const deviceTier =
      platform === "android_tv" ? "leaf" : tpK2NormalizeDeviceTier(body?.device_tier, "leaf");

    const keyCheck = await tpK2ValidateDeviceKeyBundle(
      deviceId,
      devicePubKey,
      encPubKey,
      encKeySig
    );
    if (!keyCheck.ok) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: keyCheck.error }, 400);
    }

    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (await tpK2IsDeviceRevokedAny(rawDb, deviceId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_REVOKED", device_revoked: true },
        403
      );
    }

    const now = Date.now();
    const expiresAtMs = now + TP_K2_LIVE_PAIRING_TTL_MS;
    let authenticatedUserHash = "";
    if (typeof tpV1HasAnyAuthHeader === "function" && tpV1HasAnyAuthHeader(request)) {
      try {
        const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
        if (
          caller &&
          !caller.is_guest &&
          !caller.shadow_quarantine &&
          tpV1IsValidSafeId(String(caller.user_hash || ""))
        ) {
          authenticatedUserHash = String(caller.user_hash).trim();
        }
      } catch (_authErr) {
        // Optional auth hint only: fall back cleanly to unbound ticket
      }
    }
    let ticketCode = "";
    let sas3Fingerprint = "";

    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = tpK2GenerateNumericCode6();
      const computedFp = (
        await tpV1Sha256Hex(`TP_LIVE_PAIR_V1:${candidate}:${deviceId}:${devicePubKey}:${encPubKey}`)
      ).slice(0, 32);
      try {
        await d1BatchChunked(rawDb, [
          rawDb
            .prepare(
              "DELETE FROM live_pairing_tickets WHERE ticket_code = ?1 AND (status = 'expired' OR expires_at_ms <= ?2)"
            )
            .bind(candidate, now),
          rawDb
            .prepare(
              "INSERT INTO live_pairing_tickets (ticket_code, device_id, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, device_name, platform, sas3_fingerprint, role, device_tier, wrapped_welcome_b64u, target_user_hash, expires_at_ms, created_at_ms, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'vip', ?9, '', ?10, ?11, ?12, 'waiting')"
            )
            .bind(
              candidate,
              deviceId,
              devicePubKey,
              encPubKey,
              encKeySig,
              deviceName,
              platform,
              computedFp,
              deviceTier,
              authenticatedUserHash,
              expiresAtMs,
              now
            ),
        ]);
        ticketCode = candidate;
        sas3Fingerprint = computedFp;
        break;
      } catch (err) {
        if (!tpV1IsD1UniqueConstraintError(err) || attempt === 4) {
          throw err;
        }
      }
    }

    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        ticket_code: ticketCode,
        device_id: deviceId,
        sas3_fingerprint: sas3Fingerprint,
        role: "vip",
        device_tier: deviceTier,
        target_user_hash: authenticatedUserHash || null,
        status: "waiting",
        expires_at_ms: expiresAtMs,
        ttl_seconds: Math.round(TP_K2_LIVE_PAIRING_TTL_MS / 1000),
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 4. GET /api/v1/live-pairing/poll — Poll 6-digit Live Pairing Ticket & one-time handoff (Ed25519 PoP required)
  if (method === "GET" && pathname === "/api/v1/live-pairing/poll") {
    const rl = tpV1CheckIpRateLimit(request, "k2_live_pair_poll", 60, 60000);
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
    const ticketCode = String(url.searchParams.get("ticket_code") || "").trim();
    const headerDevId = String(
      request.headers.get("X-Device-Id") || request.headers.get("X-TP-Device-Id") || ""
    ).trim();
    const queryDevId = String(url.searchParams.get("device_id") || "").trim();
    const deviceId = queryDevId || headerDevId;
    if (
      !TP_K2_TICKET_CODE_RE.test(ticketCode) ||
      !tpV1IsValidSafeId(deviceId) ||
      deviceId === "*" ||
      (headerDevId && queryDevId && headerDevId !== queryDevId)
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_POLL_PARAMS" },
        400
      );
    }

    // Pre-D1 Ed25519 Proof-of-Possession gate (0 D1 subrequests when unauthenticated/malformed/stale)
    const pollSigRaw = String(
      request.headers.get("X-TP-Signature") || request.headers.get("X-Device-Sig") || ""
    ).trim();
    const pollTsRaw = String(
      request.headers.get("X-TP-Timestamp") || request.headers.get("X-Device-Ts") || ""
    ).trim();
    if (!pollSigRaw || !pollTsRaw || !/^[A-Za-z0-9_-]{86}$/.test(pollSigRaw) || !/^\d{10,16}$/.test(pollTsRaw)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_AUTH_REQUIRED" },
        401,
        { "Cache-Control": "private, no-store" }
      );
    }
    const now = Date.now();
    const tsNum = Number(pollTsRaw);
    const tsMs = pollTsRaw.length <= 11 ? tsNum * 1000 : tsNum;
    if (!Number.isFinite(tsMs) || Math.abs(now - tsMs) > 120 * 1000) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_AUTH_EXPIRED" },
        401,
        { "Cache-Control": "private, no-store" }
      );
    }

    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT ticket_code, device_id, device_pubkey_b64u, sas3_fingerprint, role, device_tier, wrapped_welcome_b64u, target_user_hash, expires_at_ms, status FROM live_pairing_tickets WHERE ticket_code = ?1"
      )
      .bind(ticketCode)
      .first();
    if (!row || String(row.device_id) !== deviceId) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "TICKET_NOT_FOUND" }, 404);
    }
    const rowPubKey = String(row.device_pubkey_b64u || "").trim();
    const verifyFn =
      typeof tpV14VerifyEd25519StrictB64u === "function"
        ? tpV14VerifyEd25519StrictB64u
        : tpV1VerifyEd25519B64u;
    const pollMsgV1 = `TP_DEV_AUTH_V1\nGET\n/api/v1/live-pairing/poll\n${deviceId}\n${pollTsRaw}`;
    const pollMsgScoped = `TP_LIVE_PAIR_POLL\n${ticketCode}\n${deviceId}\n${pollTsRaw}`;
    const pollSigOk =
      Boolean(rowPubKey) &&
      ((await verifyFn(rowPubKey, pollMsgV1, pollSigRaw)) ||
        (await verifyFn(rowPubKey, pollMsgScoped, pollSigRaw)));
    if (!pollSigOk) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_DEVICE_SIGNATURE" },
        403,
        { "Cache-Control": "private, no-store" }
      );
    }
    if (await tpK2IsDeviceRevokedAny(rawDb, deviceId)) {
      if (row.status !== "expired" || String(row.wrapped_welcome_b64u || "") !== "") {
        await tpV1RunD1BatchWithRetry(rawDb, [
          rawDb
            .prepare(
              "UPDATE live_pairing_tickets SET status = 'expired', wrapped_welcome_b64u = '' WHERE ticket_code = ?1 AND device_id = ?2"
            )
            .bind(ticketCode, deviceId),
        ]);
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_REVOKED", device_revoked: true },
        403,
        { "Cache-Control": "private, no-store" }
      );
    }
    if (row.status === "expired" || (row.status === "waiting" && Number(row.expires_at_ms || 0) <= now)) {
      if (row.status === "waiting") {
        await tpV1RunD1BatchWithRetry(rawDb, [
          rawDb
            .prepare("UPDATE live_pairing_tickets SET status = 'expired' WHERE ticket_code = ?1")
            .bind(ticketCode),
        ]);
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, status: "expired", error: "TICKET_EXPIRED" },
        410
      );
    }
    if (row.status === "waiting") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: true,
          ticket_code: ticketCode,
          status: "waiting",
          expires_at_ms: Number(row.expires_at_ms || 0),
        },
        200,
        { "Cache-Control": "private, no-store" }
      );
    }
    if (row.status === "completed") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, status: "completed", error: "TICKET_ALREADY_CONSUMED" },
        410
      );
    }

    // status === 'approved' -> idempotent handoff until client confirms persistence via POST /api/v1/live-pairing/ack
    const approvedGraceMs = 180 * 1000;
    if (Number(row.expires_at_ms || 0) > 0 && Number(row.expires_at_ms || 0) + approvedGraceMs <= now) {
      await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "UPDATE live_pairing_tickets SET status = 'expired', wrapped_welcome_b64u = '' WHERE ticket_code = ?1 AND device_id = ?2 AND status = 'approved'"
          )
          .bind(ticketCode, deviceId),
      ]);
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, status: "expired", error: "TICKET_EXPIRED" },
        410,
        { "Cache-Control": "private, no-store" }
      );
    }
    const userHash = String(row.target_user_hash || "").trim();
    const wrappedWelcome = String(row.wrapped_welcome_b64u || "").trim();
    if (!userHash || !wrappedWelcome) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "TICKET_STATE_INVALID" }, 500);
    }
    // Verify user status BEFORE handing off wrapped_welcome_b64u
    let effectiveRole = tpK2NormalizeDeviceTier(row.device_tier, "leaf") === "trusted" ? "trusted" : "member";
    let userIsQuarantined = false;
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const userRoleRow = await rawDb
        .prepare("SELECT role, status FROM allowed_users WHERE user_hash = ?1")
        .bind(userHash)
        .first();
      const userStatus = String(userRoleRow?.status || "").trim().toLowerCase();
      if (userStatus === "revoked") {
        await tpV1RunD1BatchWithRetry(rawDb, [
          rawDb
            .prepare(
              "UPDATE live_pairing_tickets SET status = 'expired', wrapped_welcome_b64u = '' WHERE ticket_code = ?1 AND device_id = ?2"
            )
            .bind(ticketCode, deviceId),
        ]);
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "USER_REVOKED_OR_INACTIVE" },
          403,
          { "Cache-Control": "private, no-store" }
        );
      }
      if (userStatus === "shadow_quarantine") {
        userIsQuarantined = true;
      }
      if (String(userRoleRow?.role || "").trim().toLowerCase() === "admin") {
        effectiveRole = "admin";
      }
    } catch (_roleErr) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "D1_UNAVAILABLE" },
        503,
        { "Cache-Control": "private, no-store" }
      );
    }

    const effectiveTier = tpK2NormalizeDeviceTier(row.device_tier, "leaf");
    const sessionExpiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: userHash,
      role: effectiveRole,
      vip: userIsQuarantined ? 0 : 1,
      did: deviceId,
      tier: effectiveTier,
      exp: sessionExpiresAt,
    });

    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        ticket_code: ticketCode,
        status: "approved",
        requires_ack: true,
        user_hash: userHash,
        device_id: deviceId,
        role: userIsQuarantined ? "member" : "vip",
        is_vip: !userIsQuarantined,
        device_tier: effectiveTier,
        wrapped_welcome_b64u: wrappedWelcome,
        session_token: sessionToken,
        expires_at: sessionExpiresAt,
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 4b. POST /api/v1/live-pairing/ack — 2-Phase confirmation after local persistence & TOFU verification (Ed25519 PoP required)
  if (method === "POST" && pathname === "/api/v1/live-pairing/ack") {
    const rl = tpV1CheckIpRateLimit(request, "k2_live_pair_ack", 30, 60000);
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
    const ackSigRaw = String(
      request.headers.get("X-TP-Signature") || request.headers.get("X-Device-Sig") || ""
    ).trim();
    const ackTsRaw = String(
      request.headers.get("X-TP-Timestamp") || request.headers.get("X-Device-Ts") || ""
    ).trim();
    if (!ackSigRaw || !ackTsRaw || !/^[A-Za-z0-9_-]{86}$/.test(ackSigRaw) || !/^\d{10,16}$/.test(ackTsRaw)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_AUTH_REQUIRED" },
        401,
        { "Cache-Control": "private, no-store" }
      );
    }
    const now = Date.now();
    const tsNum = Number(ackTsRaw);
    const tsMs = ackTsRaw.length <= 11 ? tsNum * 1000 : tsNum;
    if (!Number.isFinite(tsMs) || Math.abs(now - tsMs) > 120 * 1000) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_AUTH_EXPIRED" },
        401,
        { "Cache-Control": "private, no-store" }
      );
    }

    const rawBodyText = await request.clone().text().catch(() => "");
    if (rawBodyText.length > 4096) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    }
    let body = null;
    try {
      body = rawBodyText ? JSON.parse(rawBodyText) : {};
    } catch (_parseErr) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_JSON" }, 400);
    }
    const ticketCode = String(body?.ticket_code || "").trim();
    const headerDevId = String(
      request.headers.get("X-Device-Id") || request.headers.get("X-TP-Device-Id") || ""
    ).trim();
    const bodyDevId = String(body?.device_id || "").trim();
    const deviceId = bodyDevId || headerDevId;
    if (
      !TP_K2_TICKET_CODE_RE.test(ticketCode) ||
      !tpV1IsValidSafeId(deviceId) ||
      deviceId === "*" ||
      (headerDevId && bodyDevId && headerDevId !== bodyDevId)
    ) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_ACK_PARAMS" }, 400);
    }

    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT ticket_code, device_id, device_pubkey_b64u, status FROM live_pairing_tickets WHERE ticket_code = ?1"
      )
      .bind(ticketCode)
      .first();
    if (!row || String(row.device_id) !== deviceId) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "TICKET_NOT_FOUND" }, 404);
    }
    const rowPubKey = String(row.device_pubkey_b64u || "").trim();
    const verifyFn =
      typeof tpV14VerifyEd25519StrictB64u === "function"
        ? tpV14VerifyEd25519StrictB64u
        : tpV1VerifyEd25519B64u;
    const bodyHashDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawBodyText));
    const bodyHashHex = Array.from(new Uint8Array(bodyHashDigest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const ackMsgV2 = `TP_DEV_AUTH_V2\nPOST\n/api/v1/live-pairing/ack\n${deviceId}\n${ackTsRaw}\n${bodyHashHex}`;
    const ackMsgV1 = `TP_DEV_AUTH_V1\nPOST\n/api/v1/live-pairing/ack\n${deviceId}\n${ackTsRaw}`;
    const ackMsgScoped = `TP_LIVE_PAIR_ACK\n${ticketCode}\n${deviceId}\n${ackTsRaw}`;
    const ackSigOk =
      Boolean(rowPubKey) &&
      ((await verifyFn(rowPubKey, ackMsgV2, ackSigRaw)) ||
        (await verifyFn(rowPubKey, ackMsgV1, ackSigRaw)) ||
        (await verifyFn(rowPubKey, ackMsgScoped, ackSigRaw)));
    if (!ackSigOk) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_DEVICE_SIGNATURE" },
        403,
        { "Cache-Control": "private, no-store" }
      );
    }
    if (row.status === "completed") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: true,
          ticket_code: ticketCode,
          status: "completed",
          already_completed: true,
          envelope_wiped: true,
        },
        200,
        { "Cache-Control": "private, no-store" }
      );
    }
    if (row.status !== "approved") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, status: String(row.status || "expired"), error: "TICKET_NOT_APPROVED" },
        409,
        { "Cache-Control": "private, no-store" }
      );
    }
    const liveAckRegMac =
      typeof tpV14IsValidRegMacB64u === "function" && tpV14IsValidRegMacB64u(body?.reg_mac_b64u)
        ? String(body.reg_mac_b64u).trim()
        : "";
    const liveAckStmts = [
      rawDb
        .prepare(
          "UPDATE live_pairing_tickets SET status = 'completed', wrapped_welcome_b64u = '' WHERE ticket_code = ?1 AND device_id = ?2 AND status = 'approved'"
        )
        .bind(ticketCode, deviceId),
    ];
    if (liveAckRegMac) {
      liveAckStmts.push(
        rawDb
          .prepare(
            "UPDATE user_devices SET reg_mac_b64u = ?2 WHERE device_id = ?1 AND device_tier = 'trusted' AND platform != 'android_tv' AND revoked_at IS NULL"
          )
          .bind(deviceId, liveAckRegMac)
      );
    }
    await tpV1RunD1BatchWithRetry(rawDb, liveAckStmts);
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        ticket_code: ticketCode,
        status: "completed",
        envelope_wiped: true,
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 5. POST /api/v1/recovery/sync — Sync 2-Vault Part A, 0x02 Recovery Vault & X25519 Admin Escrow
  if (method === "POST" && pathname === "/api/v1/recovery/sync") {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rl = tpV1CheckIpRateLimit(request, "k2_recovery_sync", 20, 60000);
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
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest || caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "FORBIDDEN" }, 403);
    }

    const hasPartA = body?.part_a_b64u !== undefined;
    const hasVaultEnv = body?.vault_envelope_b64u !== undefined;
    const hasEscrow = body?.escrow_user_key_b64u !== undefined;
    const hasPinHash = body?.pin_token_hash_b64u !== undefined;
    if (!hasPartA && !hasVaultEnv && !hasEscrow && !hasPinHash) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RECOVERY_SYNC_PAYLOAD_EMPTY" },
        400
      );
    }

    const partA = hasPartA ? String(body.part_a_b64u || "").trim() : null;
    if (partA !== null && partA !== "" && !TP_K2_SHA256_B64U_RE.test(partA)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PART_A" }, 400);
    }

    const vaultEnv = hasVaultEnv ? String(body.vault_envelope_b64u || "").trim() : null;
    if (vaultEnv !== null && vaultEnv !== "") {
      const validVault =
        typeof tpV14IsValidGcmEnvelopeB64u === "function"
          ? tpV14IsValidGcmEnvelopeB64u(vaultEnv, 1024, false)
          : tpK2IsValidEnvelope02Bytes(vaultEnv, 1024, 65536);
      if (!validVault || vaultEnv.length > 65536) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_VAULT_ENVELOPE" },
          400
        );
      }
    }

    const escrowKey = hasEscrow ? String(body.escrow_user_key_b64u || "").trim() : null;
    if (escrowKey !== null && escrowKey !== "" && !tpK2IsValidEscrowEnvelope02B64u(escrowKey)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_ESCROW_ENVELOPE" },
        400
      );
    }

    const pinTokenHash = hasPinHash ? String(body.pin_token_hash_b64u || "").trim() : null;
    if (pinTokenHash !== null && pinTokenHash !== "" && !TP_K2_SHA256_B64U_RE.test(pinTokenHash)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_PIN_TOKEN_HASH" },
        400
      );
    }

    // Security Guard: Once a recovery PIN is set, ANY write to /api/v1/recovery/sync
    // (modifying/clearing the PIN OR overwriting/wiping part_a, vault_envelope, or escrow_user_key)
    // MUST verify the current PIN first so a stolen session alone cannot tamper with or destroy
    // the PIN-protected recovery vault or reset lockout.
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const existingVault = await rawDb
      .prepare(
        "SELECT pin_token_hash_b64u, pin_failed_attempts FROM recovery_vaults WHERE user_hash = ?1"
      )
      .bind(caller.user_hash)
      .first();
    const existingPinHash = String(existingVault?.pin_token_hash_b64u || "").trim();
    if (existingPinHash) {
      const existingFails = Number(existingVault?.pin_failed_attempts || 0);
      if (existingFails >= TP_K2_MAX_FAILED_ATTEMPTS) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "RECOVERY_PIN_LOCKED" },
          423
        );
      }
      const providedCurrentPin = String(
        request.headers.get("X-Recovery-Pin-Token") || body?.current_pin_token_b64u || ""
      ).trim();
      const computedCurrentPinHash = TP_K2_SHA256_B64U_RE.test(providedCurrentPin)
        ? await tpK2Sha256B64uOfRawB64u(providedCurrentPin)
        : "";
      if (!computedCurrentPinHash || !tpV1TimingSafeEqualStr(computedCurrentPinHash, existingPinHash)) {
        const incRes = await tpV1RunD1BatchWithRetry(rawDb, [
          rawDb
            .prepare(
              "UPDATE recovery_vaults SET pin_failed_attempts = pin_failed_attempts + 1 WHERE user_hash = ?1 AND pin_failed_attempts < ?2"
            )
            .bind(caller.user_hash, TP_K2_MAX_FAILED_ATTEMPTS),
        ]);
        const nextFails =
          Number(incRes?.[0]?.meta?.changes ?? 0) === 1
            ? existingFails + 1
            : TP_K2_MAX_FAILED_ATTEMPTS;
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error:
              nextFails >= TP_K2_MAX_FAILED_ATTEMPTS
                ? "RECOVERY_PIN_LOCKED"
                : "INVALID_RECOVERY_PIN",
            attempts_remaining: Math.max(0, TP_K2_MAX_FAILED_ATTEMPTS - nextFails),
          },
          nextFails >= TP_K2_MAX_FAILED_ATTEMPTS ? 423 : 403
        );
      }
    }

    const now = Date.now();
    await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO recovery_vaults (user_hash, part_a_b64u, vault_envelope_b64u, escrow_user_key_b64u, pin_token_hash_b64u, pin_failed_attempts, updated_at_ms) VALUES (?1, COALESCE(?2, ''), COALESCE(?3, ''), COALESCE(?4, ''), COALESCE(?5, ''), 0, ?6) ON CONFLICT(user_hash) DO UPDATE SET part_a_b64u = CASE WHEN ?2 IS NOT NULL THEN ?2 ELSE recovery_vaults.part_a_b64u END, vault_envelope_b64u = CASE WHEN ?3 IS NOT NULL THEN ?3 ELSE recovery_vaults.vault_envelope_b64u END, escrow_user_key_b64u = CASE WHEN ?4 IS NOT NULL THEN ?4 ELSE recovery_vaults.escrow_user_key_b64u END, pin_token_hash_b64u = CASE WHEN ?5 IS NOT NULL THEN ?5 ELSE recovery_vaults.pin_token_hash_b64u END, pin_failed_attempts = CASE WHEN ?5 IS NOT NULL THEN 0 ELSE recovery_vaults.pin_failed_attempts END, updated_at_ms = excluded.updated_at_ms WHERE recovery_vaults.pin_token_hash_b64u = '' OR recovery_vaults.pin_failed_attempts < ?7"
        )
        .bind(caller.user_hash, partA, vaultEnv, escrowKey, pinTokenHash, now, TP_K2_MAX_FAILED_ATTEMPTS),
    ]);

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      user_hash: caller.user_hash,
      updated_at_ms: now,
    });
  }

  // 6. GET /api/v1/recovery/part-a — Fetch 2-Vault Part A + 0x02 Vault Envelope (optional PIN guard)
  if (method === "GET" && pathname === "/api/v1/recovery/part-a") {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const ipRl = tpV1CheckIpRateLimit(request, "k2_recovery_part_a", 15, 60000);
    if (!ipRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: ipRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(ipRl.retryAfterSec) }
      );
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest || caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "FORBIDDEN" }, 403);
    }
    const userRl = tpV1CheckScopedRateLimit(`k2_part_a:${caller.user_hash}`, 10, 15 * 60000);
    if (!userRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: userRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(userRl.retryAfterSec) }
      );
    }

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT user_hash, part_a_b64u, vault_envelope_b64u, pin_token_hash_b64u, pin_failed_attempts, updated_at_ms FROM recovery_vaults WHERE user_hash = ?1"
      )
      .bind(caller.user_hash)
      .first();
    if (!row || !String(row.part_a_b64u || "").trim()) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RECOVERY_VAULT_NOT_FOUND" },
        404
      );
    }

    const expectedPinHash = String(row.pin_token_hash_b64u || "").trim();
    if (expectedPinHash) {
      const fails = Number(row.pin_failed_attempts || 0);
      if (fails >= TP_K2_MAX_FAILED_ATTEMPTS) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "RECOVERY_PIN_LOCKED" },
          423
        );
      }
      const providedPinToken = String(request.headers.get("X-Recovery-Pin-Token") || "").trim();
      const computedPinHash = TP_K2_SHA256_B64U_RE.test(providedPinToken)
        ? await tpK2Sha256B64uOfRawB64u(providedPinToken)
        : "";
      if (!computedPinHash || !tpV1TimingSafeEqualStr(computedPinHash, expectedPinHash)) {
        const incRes = await tpV1RunD1BatchWithRetry(rawDb, [
          rawDb
            .prepare(
              "UPDATE recovery_vaults SET pin_failed_attempts = pin_failed_attempts + 1 WHERE user_hash = ?1 AND pin_failed_attempts < ?2"
            )
            .bind(caller.user_hash, TP_K2_MAX_FAILED_ATTEMPTS),
        ]);
        const nextFails =
          Number(incRes?.[0]?.meta?.changes ?? 0) === 1
            ? fails + 1
            : TP_K2_MAX_FAILED_ATTEMPTS;
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: nextFails >= TP_K2_MAX_FAILED_ATTEMPTS ? "RECOVERY_PIN_LOCKED" : "INVALID_RECOVERY_PIN",
            attempts_remaining: Math.max(0, TP_K2_MAX_FAILED_ATTEMPTS - nextFails),
          },
          nextFails >= TP_K2_MAX_FAILED_ATTEMPTS ? 423 : 403
        );
      }
      const resetRes = await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "UPDATE recovery_vaults SET pin_failed_attempts = 0 WHERE user_hash = ?1 AND pin_failed_attempts < ?2"
          )
          .bind(caller.user_hash, TP_K2_MAX_FAILED_ATTEMPTS),
      ]);
      if (Number(resetRes?.[0]?.meta?.changes ?? 0) !== 1) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "RECOVERY_PIN_LOCKED" },
          423
        );
      }
    }

    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        user_hash: String(row.user_hash),
        part_a_b64u: String(row.part_a_b64u),
        vault_envelope_b64u: String(row.vault_envelope_b64u || ""),
        updated_at_ms: Number(row.updated_at_ms || 0),
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 7. POST /api/v1/club-card/claim (alias /api/v1/club-cards/claim) — Revocable VIP Club Card Claim
  if (
    method === "POST" &&
    (pathname === "/api/v1/club-card/claim" || pathname === "/api/v1/club-cards/claim")
  ) {
    const rl = tpV1CheckIpRateLimit(request, "k2_club_card_claim", 25, 60000);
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
    const cardId = String(body?.card_id || "").trim();
    const claimTokenB64u = String(body?.claim_token_b64u || "").trim();
    const deviceId = String(body?.device_id || "").trim();
    const devicePubKey = String(body?.device_pubkey_b64u || "").trim();
    const encPubKey = String(body?.enc_pub_key || "").trim();
    const encKeySig = String(body?.enc_key_sig_b64u || "").trim();
    const platform = tpK2NormalizePlatform(body?.platform, "web");
    const deviceName = String(body?.device_name || "").trim().slice(0, 64);

    if (!TP_K2_CARD_ID_RE.test(cardId) || !TP_K2_SHA256_B64U_RE.test(claimTokenB64u)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_CLUB_CARD_CLAIM_FIELDS" },
        400
      );
    }
    const keyCheck = await tpK2ValidateDeviceKeyBundle(
      deviceId,
      devicePubKey,
      encPubKey,
      encKeySig
    );
    if (!keyCheck.ok) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: keyCheck.error }, 400);
    }
    const cardRl = tpV1CheckScopedRateLimit(`k2_card:${cardId}`, 15, 60000);
    if (!cardRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: cardRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(cardRl.retryAfterSec) }
      );
    }

    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (await tpK2IsDeviceRevokedAny(rawDb, deviceId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_REVOKED", device_revoked: true },
        403
      );
    }

    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT c.card_id, c.user_hash, c.claim_token_hash_b64u, c.envelope_b64u, c.device_tier, c.paired_card_id, c.failed_attempts, c.status, c.last_used_at_ms, c.expires_at_ms, c.max_claims, c.claims_count, c.require_telegram, u.status AS user_status, u.role AS user_role FROM club_cards c LEFT JOIN allowed_users u ON u.user_hash = c.user_hash WHERE c.card_id = ?1"
      )
      .bind(cardId)
      .first();
    if (!row) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "CLUB_CARD_NOT_FOUND" }, 404);
    }
    if (row.status !== "active") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "CLUB_CARD_REVOKED" }, 403);
    }
    if (row.user_status === "revoked") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
    }
    const expiresAtMs = Number(row.expires_at_ms || 0);
    if (expiresAtMs > 0 && expiresAtMs <= now) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "CLUB_CARD_EXPIRED", expires_at_ms: expiresAtMs },
        410
      );
    }
    const pairedSiblingId = String(row.paired_card_id || "").trim() || (cardId.endsWith("_fb") ? cardId.slice(0, -3) : `${cardId}_fb`);
    if (Number(row.failed_attempts || 0) >= TP_K2_MAX_FAILED_ATTEMPTS) {
      await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "UPDATE club_cards SET status = 'burned', envelope_b64u = '' WHERE card_id = ?1 OR (user_hash = ?2 AND (card_id = ?3 OR paired_card_id = ?1))"
          )
          .bind(cardId, String(row.user_hash || "").trim(), pairedSiblingId),
      ]);
      return tpV1JsonResponse(request, url, env, { ok: false, error: "CLUB_CARD_REVOKED" }, 403);
    }

    const computedHashB64u = await tpK2Sha256B64uOfRawB64u(claimTokenB64u);
    const tokenMatches =
      Boolean(computedHashB64u) &&
      tpV1TimingSafeEqualStr(computedHashB64u, String(row.claim_token_hash_b64u || ""));
    if (!tokenMatches) {
      const nextFails = Number(row.failed_attempts || 0) + 1;
      const shouldBurn = nextFails >= TP_K2_MAX_FAILED_ATTEMPTS;
      const failStmts = [
        rawDb
          .prepare(
            "UPDATE club_cards SET failed_attempts = failed_attempts + 1, status = CASE WHEN failed_attempts + 1 >= ?2 THEN 'burned' ELSE status END, envelope_b64u = CASE WHEN failed_attempts + 1 >= ?2 THEN '' ELSE envelope_b64u END WHERE card_id = ?1 AND status = 'active'"
          )
          .bind(cardId, TP_K2_MAX_FAILED_ATTEMPTS),
      ];
      if (shouldBurn) {
        failStmts.push(
          rawDb
            .prepare(
              "UPDATE club_cards SET status = 'burned', envelope_b64u = '' WHERE user_hash = ?1 AND card_id != ?2 AND (card_id = ?3 OR paired_card_id = ?2) AND EXISTS (SELECT 1 FROM club_cards WHERE card_id = ?2 AND status = 'burned')"
            )
            .bind(String(row.user_hash || "").trim(), cardId, pairedSiblingId)
        );
      }
      await tpV1RunD1BatchWithRetry(rawDb, failStmts);
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: shouldBurn ? "CLUB_CARD_REVOKED" : "INVALID_CLAIM_TOKEN",
          attempts_remaining: Math.max(0, TP_K2_MAX_FAILED_ATTEMPTS - nextFails),
        },
        403
      );
    }

    const maxClaims = Number(row.max_claims || 0);
    const claimsCount = Number(row.claims_count || 0);
    if (maxClaims > 0 && claimsCount >= maxClaims) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const sameActiveDev = await rawDb
        .prepare(
          "SELECT 1 AS ok FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL AND device_pubkey_b64u = ?3 LIMIT 1"
        )
        .bind(String(row.user_hash || "").trim(), deviceId, devicePubKey)
        .first();
      if (!sameActiveDev) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: "CLUB_CARD_MAX_CLAIMS_REACHED",
            max_claims: maxClaims,
            claims_count: claimsCount,
          },
          410
        );
      }
    }

    let userHash = String(row.user_hash || "").trim();
    let effectiveUserStatus = String(row.user_status || "");
    let effectiveUserRole = String(row.user_role || "");
    const requireTelegram = Number(row.require_telegram || 0) === 1;
    let pendingRebindAuth = null;

    const isExplicitSharedCard = Number(row.max_claims || 0) > 1;
    // First-use Zero-Trust account binding for personal unused Club Cards (max_claims <= 1):
    // Explicit shared multi-claim (max_claims > 1) placeholder cards MUST NOT be silently rebound
    // to the first claimant's personal Telegram account.
    if (
      (!isExplicitSharedCard && Number(row.last_used_at_ms || 0) === 0) ||
      (requireTelegram && tpK2IsBrowserDerivedUserHash(userHash))
    ) {
      const resolvedAuth = await tpK2ResolveOptionalAuthenticatedUser(request, env, rawDb, body);
      const authUh = resolvedAuth ? String(resolvedAuth.user_hash || "").trim() : "";
      if (requireTelegram && tpK2IsBrowserDerivedUserHash(userHash) && (!authUh || isExplicitSharedCard)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: isExplicitSharedCard ? "CLUB_CARD_REBIND_FORBIDDEN_MULTI_CLAIM" : "TELEGRAM_AUTH_REQUIRED" },
          isExplicitSharedCard ? 403 : 401,
          { "Cache-Control": "private, no-store" }
        );
      }
      if (!isExplicitSharedCard && authUh && authUh !== userHash && tpK2IsBrowserDerivedUserHash(userHash)) {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const authUserRow = await rawDb
          .prepare("SELECT status, role FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
          .bind(authUh)
          .first();
        if (authUserRow && String(authUserRow.status || "") === "revoked") {
          return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
        }
        pendingRebindAuth = {
          authUh,
          oldPlaceholderUh: userHash,
          authUserRow,
        };
      } else if (requireTelegram && tpK2IsBrowserDerivedUserHash(userHash)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TELEGRAM_AUTH_REQUIRED" },
          401,
          { "Cache-Control": "private, no-store" }
        );
      }
    }

    const effectiveCheckUserHash = pendingRebindAuth ? pendingRebindAuth.authUh : userHash;
    const existingCardDevOwner = await tpK2FindDeviceOwner(rawDb, deviceId);
    if (existingCardDevOwner && existingCardDevOwner !== effectiveCheckUserHash) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_ID_CONFLICT" },
        409
      );
    }

    // Check active device quota + Trusted PSK conflict guard BEFORE mutating D1 via rebindTx
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const cardDevQuota = await rawDb
      .prepare(
        "SELECT COUNT(1) AS active_cnt, (SELECT COUNT(1) FROM recovery_vaults WHERE user_hash = ?1) AS has_vault, (SELECT COUNT(1) FROM br_password_accounts WHERE user_hash = ?1) AS has_br_pw, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND device_id != ?2) AS total_other_devs FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL AND device_id != ?2"
      )
      .bind(effectiveCheckUserHash, deviceId)
      .first();
    const isExistingCardUserWithPsk =
      Number(cardDevQuota?.total_other_devs || 0) > 0 ||
      Number(cardDevQuota?.has_vault || 0) > 0 ||
      Number(cardDevQuota?.has_br_pw || 0) > 0;
    const isSameUserExistingCard = pendingRebindAuth === null && !tpK2IsBrowserDerivedUserHash(userHash);
    if (
      String(row.device_tier || "leaf").trim().toLowerCase() === "trusted" &&
      !isSameUserExistingCard &&
      isExistingCardUserWithPsk
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "TRUSTED_INVITE_REQUIRES_LIVE_PAIRING",
          requires_live_pairing: true,
        },
        409
      );
    }
    if (Number(cardDevQuota?.active_cnt || 0) >= TP_V1_MAX_ACTIVE_DEVICES) {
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

    if (pendingRebindAuth) {
      const { authUh, oldPlaceholderUh, authUserRow } = pendingRebindAuth;
      const siblingCardId = pairedSiblingId;
      const prelimTier =
        platform === "android_tv" ? "leaf" : tpK2NormalizeDeviceTier(row.device_tier, "leaf");
      const prelimRole = prelimTier === "trusted" ? "trusted" : "member";
      const rebindTx = await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) SELECT ?1, ?2, 'active', 1, ?3, ?3 WHERE EXISTS (SELECT 1 FROM club_cards WHERE (card_id IN (?4, ?5) OR paired_card_id = ?4) AND user_hash = ?6 AND status = 'active' AND max_claims <= 1 AND last_used_at_ms = 0 AND (expires_at_ms = 0 OR expires_at_ms > ?3)) AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked') ON CONFLICT(user_hash) DO UPDATE SET status = CASE WHEN allowed_users.status = 'revoked' THEN 'revoked' WHEN allowed_users.status = 'shadow_quarantine' THEN 'shadow_quarantine' ELSE 'active' END, is_vip = CASE WHEN allowed_users.status IN ('revoked', 'shadow_quarantine') THEN 0 ELSE 1 END, role = CASE WHEN allowed_users.role = 'admin' THEN 'admin' WHEN excluded.role = 'trusted' THEN 'trusted' ELSE allowed_users.role END, updated_at = excluded.updated_at"
          )
          .bind(authUh, prelimRole, now, cardId, siblingCardId, oldPlaceholderUh),
        rawDb
          .prepare(
            "UPDATE club_cards SET user_hash = ?1 WHERE (card_id IN (?2, ?3) OR paired_card_id = ?2) AND user_hash = ?4 AND status = 'active' AND max_claims <= 1 AND last_used_at_ms = 0 AND (expires_at_ms = 0 OR expires_at_ms > ?5) AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked')"
          )
          .bind(authUh, cardId, siblingCardId, oldPlaceholderUh, now),
        rawDb
          .prepare(
            "DELETE FROM allowed_users WHERE user_hash = ?1 AND user_hash LIKE 'br_%' AND status = 'active' AND role != 'admin' AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1) AND NOT EXISTS (SELECT 1 FROM club_cards WHERE user_hash = ?1) AND NOT EXISTS (SELECT 1 FROM br_password_accounts WHERE user_hash = ?1)"
          )
          .bind(oldPlaceholderUh),
      ]);
      if (Number(rebindTx?.[1]?.meta?.changes ?? 0) >= 1) {
        userHash = authUh;
        effectiveUserStatus = authUserRow ? String(authUserRow.status || "active") : "active";
        effectiveUserRole = authUserRow ? String(authUserRow.role || "") : prelimRole;
        if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
          tpV1InvalidateCatalogKeyVipCache(rawDb, oldPlaceholderUh);
          tpV1InvalidateCatalogKeyVipCache(rawDb, authUh);
        }
      }
      if (requireTelegram && tpK2IsBrowserDerivedUserHash(userHash)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TELEGRAM_AUTH_REQUIRED" },
          401,
          { "Cache-Control": "private, no-store" }
        );
      }
    }

    const isQuarantinedUser = effectiveUserStatus === "shadow_quarantine";
    // Hard Leaf-0x01 invariant: android_tv devices ALWAYS remain leaf
    const effectiveTier =
      platform === "android_tv" ? "leaf" : tpK2NormalizeDeviceTier(row.device_tier, "leaf");
    const targetRole = effectiveTier === "trusted" ? "trusted" : "member";
    const sessionRole = effectiveUserRole === "admin" ? "admin" : targetRole;

    const cardClaimTx = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "UPDATE club_cards SET last_used_at_ms = ?1, claims_count = CASE WHEN EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?5 AND device_id = ?4 AND revoked_at IS NULL AND device_pubkey_b64u = ?7) THEN claims_count ELSE claims_count + 1 END, failed_attempts = 0 WHERE card_id = ?2 AND status = 'active' AND failed_attempts < ?3 AND (expires_at_ms = 0 OR expires_at_ms > ?1) AND (max_claims = 0 OR claims_count < max_claims OR EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?5 AND device_id = ?4 AND revoked_at IS NULL AND device_pubkey_b64u = ?7)) AND (require_telegram = 0 OR user_hash NOT LIKE 'br_%') AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?5 AND status = 'revoked') AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?4) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE device_id = ?4 AND user_hash != ?5) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?5 AND device_id = ?4 AND revoked_at IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?5 AND device_id = ?4 AND revoked_at IS NULL AND device_pubkey_b64u != ?7) AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?5 AND revoked_at IS NULL AND device_id != ?4) < ?6"
        )
        .bind(now, cardId, TP_K2_MAX_FAILED_ATTEMPTS, deviceId, userHash, TP_V1_MAX_ACTIVE_DEVICES, devicePubKey),
      rawDb
        .prepare(
          "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) SELECT ?1, ?2, 'active', 1, ?3, ?3 WHERE EXISTS (SELECT 1 FROM club_cards WHERE card_id = ?4 AND status = 'active' AND last_used_at_ms = ?3) AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked') ON CONFLICT(user_hash) DO UPDATE SET status = CASE WHEN allowed_users.status = 'revoked' THEN 'revoked' WHEN allowed_users.status = 'shadow_quarantine' THEN 'shadow_quarantine' ELSE 'active' END, is_vip = CASE WHEN allowed_users.status IN ('revoked', 'shadow_quarantine') THEN 0 ELSE 1 END, role = CASE WHEN allowed_users.role = 'admin' THEN 'admin' WHEN excluded.role = 'trusted' THEN 'trusted' ELSE allowed_users.role END, updated_at = excluded.updated_at"
        )
        .bind(userHash, targetRole, now, cardId),
      rawDb
        .prepare(
          "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, onboarded_key_version, revoked_by_admin, revoked_at, last_seen_at, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, '', ?8, COALESCE((SELECT key_version FROM club_cards WHERE card_id = ?10), 1), 0, NULL, ?9, ?9 WHERE EXISTS (SELECT 1 FROM club_cards WHERE card_id = ?10 AND status = 'active' AND last_used_at_ms = ?9) AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked') AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?2) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE device_id = ?2 AND user_hash != ?1) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NOT NULL) AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL AND device_id != ?2) < ?11 ON CONFLICT(user_hash, device_id) DO UPDATE SET platform = excluded.platform, device_name = excluded.device_name, enc_pub_key = excluded.enc_pub_key, enc_key_sig_b64u = excluded.enc_key_sig_b64u, device_tier = excluded.device_tier, onboarded_key_version = MAX(COALESCE(user_devices.onboarded_key_version, 0), excluded.onboarded_key_version), last_seen_at = excluded.last_seen_at WHERE user_devices.revoked_at IS NULL AND user_devices.device_pubkey_b64u = excluded.device_pubkey_b64u"
        )
        .bind(
          userHash,
          deviceId,
          platform,
          deviceName,
          devicePubKey,
          encPubKey,
          encKeySig,
          effectiveTier,
          now,
          cardId,
          TP_V1_MAX_ACTIVE_DEVICES
        ),
    ]);

    if (Number(cardClaimTx?.[0]?.meta?.changes ?? 0) !== 1) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const cardDiag = await rawDb
        .prepare(
          "SELECT (SELECT COUNT(1) FROM device_revocations WHERE device_id = ?1) AS global_rev, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND device_id = ?1 AND revoked_at IS NOT NULL) AS same_rev, (SELECT status FROM allowed_users WHERE user_hash = ?2 LIMIT 1) AS user_status, (SELECT COUNT(1) FROM user_devices WHERE device_id = ?1 AND user_hash != ?2) AS other_owner_cnt, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND revoked_at IS NULL AND device_id != ?1) AS active_cnt, (SELECT status FROM club_cards WHERE card_id = ?3 LIMIT 1) AS card_status, (SELECT expires_at_ms FROM club_cards WHERE card_id = ?3 LIMIT 1) AS card_expires_at_ms, (SELECT max_claims FROM club_cards WHERE card_id = ?3 LIMIT 1) AS card_max_claims, (SELECT claims_count FROM club_cards WHERE card_id = ?3 LIMIT 1) AS card_claims_count, (SELECT require_telegram FROM club_cards WHERE card_id = ?3 LIMIT 1) AS card_require_telegram, (SELECT user_hash FROM club_cards WHERE card_id = ?3 LIMIT 1) AS card_user_hash"
        )
        .bind(deviceId, userHash, cardId)
        .first();
      if (Number(cardDiag?.global_rev || 0) > 0 || Number(cardDiag?.same_rev || 0) > 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "DEVICE_REVOKED", device_revoked: true },
          403
        );
      }
      if (String(cardDiag?.user_status || "") === "revoked") {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
      }
      if (
        Number(cardDiag?.card_expires_at_ms || 0) > 0 &&
        Number(cardDiag?.card_expires_at_ms || 0) <= now
      ) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: "CLUB_CARD_EXPIRED",
            expires_at_ms: Number(cardDiag.card_expires_at_ms),
          },
          410
        );
      }
      if (
        Number(cardDiag?.card_max_claims || 0) > 0 &&
        Number(cardDiag?.card_claims_count || 0) >= Number(cardDiag?.card_max_claims || 0)
      ) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: "CLUB_CARD_MAX_CLAIMS_REACHED",
            max_claims: Number(cardDiag.card_max_claims),
            claims_count: Number(cardDiag.card_claims_count),
          },
          410
        );
      }
      if (
        Number(cardDiag?.card_require_telegram || 0) === 1 &&
        tpK2IsBrowserDerivedUserHash(String(cardDiag?.card_user_hash || ""))
      ) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TELEGRAM_AUTH_REQUIRED" },
          401,
          { "Cache-Control": "private, no-store" }
        );
      }
      if (Number(cardDiag?.other_owner_cnt || 0) > 0) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_ID_CONFLICT" }, 409);
      }
      if (Number(cardDiag?.active_cnt || 0) >= TP_V1_MAX_ACTIVE_DEVICES) {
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
      return tpV1JsonResponse(request, url, env, { ok: false, error: "CLUB_CARD_REVOKED" }, 403);
    }

    if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
      tpV1InvalidateCatalogKeyVipCache(rawDb, userHash);
    }

    const sessionExpiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: userHash,
      role: sessionRole,
      vip: isQuarantinedUser ? 0 : 1,
      did: deviceId,
      tier: effectiveTier,
      exp: sessionExpiresAt,
    });

    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        card_id: cardId,
        user_hash: userHash,
        device_id: deviceId,
        role: isQuarantinedUser ? "member" : "vip",
        is_vip: !isQuarantinedUser,
        device_tier: effectiveTier,
        envelope_b64u: String(row.envelope_b64u),
        session_token: sessionToken,
        expires_at: sessionExpiresAt,
        expires_at_ms: expiresAtMs,
        max_claims: maxClaims,
        claims_count: claimsCount + 1,
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  // 7. Zero-Knowledge Referral & Bürgschafts-System (sponsor vouches for invited friend)
  const TP_REF_MAX_TRUST_DEPTH = 2;
  const TP_REF_DEFAULT_TTL_DAYS = 7;

  if (method === "GET" && pathname === "/api/v1/referrals") {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (typeof tpV14EnsureAdditiveSchema === "function") await tpV14EnsureAdditiveSchema(rawDb);
    const buildReferralReadStmts = (uh, did) => {
      const stmts = [
        rawDb
          .prepare("SELECT role, status, COALESCE(invited_by_user_hash, '') AS invited_by_user_hash, COALESCE(trust_depth, 0) AS trust_depth, COALESCE(vouch_quota, 2) AS vouch_quota, COALESCE(vouch_frozen, 0) AS vouch_frozen FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
          .bind(uh),
        rawDb
          .prepare("SELECT invite_id, key_version, label_hint, claimed_by_user_hash, status, expires_at_ms, created_at_ms FROM referral_invites WHERE sponsor_user_hash = ?1 ORDER BY created_at_ms DESC LIMIT 50")
          .bind(uh),
      ];
      if (did) {
        stmts.push(
          rawDb
            .prepare("SELECT device_tier, platform FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL LIMIT 1")
            .bind(uh, did)
        );
      }
      return stmts;
    };
    let caller = null;
    let batchedRefResults = null;
    if (typeof tpV1ResolveAuthenticatedCallerWithBatch === "function") {
      const resolved = await tpV1ResolveAuthenticatedCallerWithBatch(
        request,
        env,
        rawDb,
        ({ user_hash, device_id }) => buildReferralReadStmts(user_hash, device_id),
        null
      );
      caller = resolved?.caller || null;
      batchedRefResults = Array.isArray(resolved?.batchResults) ? resolved.batchResults : null;
    } else {
      caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, null);
    }
    if (!caller) return tpV1AuthRejectedResponse(request, url, env);
    if (caller.is_guest || caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "FORBIDDEN" }, 403);
    }
    const now = Date.now();
    if (!batchedRefResults) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      batchedRefResults = await rawDb.batch(buildReferralReadStmts(caller.user_hash, caller.device_id));
    }
    const uRow = Array.isArray(batchedRefResults?.[0]?.results) ? batchedRefResults[0].results[0] || null : null;
    const invRes = batchedRefResults?.[1] || { results: [] };
    const devRow =
      caller.device_id && Array.isArray(batchedRefResults?.[2]?.results)
        ? batchedRefResults[2].results[0] || null
        : null;
    const invites = (invRes?.results || []).map((r) => ({
      invite_id: String(r.invite_id || ""),
      key_version: Number(r.key_version || 1),
      label_hint: String(r.label_hint || ""),
      claimed_by_user_hash: String(r.claimed_by_user_hash || ""),
      status: String(r.status || "") === "pending" && Number(r.expires_at_ms || 0) <= now ? "expired" : String(r.status || "pending"),
      expires_at_ms: Number(r.expires_at_ms || 0),
      created_at_ms: Number(r.created_at_ms || 0),
    }));
    const isAdmin = String(uRow?.role || caller.role || "") === "admin";
    const invitedByUh = String(uRow?.invited_by_user_hash || "");
    const rawDepth = Number(uRow?.trust_depth || 0);
    const trustDepth = isAdmin ? 0 : (invitedByUh === "" ? Math.max(1, rawDepth) : Math.max(2, rawDepth));
    const vouchQuota = isAdmin ? 99 : Math.max(0, Number(uRow?.vouch_quota ?? (trustDepth <= 1 ? 2 : 0)));
    const vouchFrozen = Number(uRow?.vouch_frozen || 0) === 1;
    const isTrustedDev =
      Boolean(devRow) &&
      String(devRow.device_tier || "leaf").toLowerCase() === "trusted" &&
      String(devRow.platform || "") !== "android_tv";
    const usedCount = invites.filter((i) => i.status === "pending" || i.status === "completed").length;
    const remainingQuota = Math.max(0, vouchQuota - usedCount);
    let blockReason = "";
    if (String(uRow?.status || "") !== "active") blockReason = "ACCOUNT_NOT_ACTIVE";
    else if (vouchFrozen) blockReason = "VOUCH_FROZEN";
    else if (!isAdmin && trustDepth >= TP_REF_MAX_TRUST_DEPTH && vouchQuota <= 0) blockReason = "MAX_TRUST_DEPTH_REACHED";
    else if (!isTrustedDev) blockReason = "TRUSTED_DEVICE_REQUIRED";
    else if (!isAdmin && remainingQuota <= 0) blockReason = "VOUCH_QUOTA_EXHAUSTED";

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      can_invite: !blockReason,
      block_reason: blockReason,
      trust_depth: trustDepth,
      max_trust_depth: TP_REF_MAX_TRUST_DEPTH,
      vouch_quota: vouchQuota,
      used_count: usedCount,
      remaining_quota: remainingQuota,
      vouch_frozen: vouchFrozen,
      invited_by_user_hash: invitedByUh,
      invites,
    }, 200, { "Cache-Control": "private, no-store" });
  }

  if (method === "POST" && pathname === "/api/v1/referrals/create") {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rl = tpV1CheckIpRateLimit(request, "k2_referral_create", 10, 60000);
    if (!rl.ok) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "RATE_LIMITED", retry_after_ms: rl.retryAfterSec * 1000 }, 429, { "Retry-After": String(rl.retryAfterSec) });
    }
    const parsedBody = await tpV1ReadJsonBodyLimited(request);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: parsedBody.error }, parsedBody.status);
    }
    const body = parsedBody.body;
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (typeof tpV14EnsureAdditiveSchema === "function") await tpV14EnsureAdditiveSchema(rawDb);
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) return tpV1AuthRejectedResponse(request, url, env);
    if (caller.is_guest || caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "FORBIDDEN" }, 403);
    }
    let devRow = null;
    if (caller.device_id) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      devRow = await rawDb
        .prepare("SELECT device_tier, platform FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL LIMIT 1")
        .bind(caller.user_hash, caller.device_id)
        .first();
    }
    const isTrustedDev =
      Boolean(devRow) &&
      String(devRow.device_tier || "leaf").toLowerCase() === "trusted" &&
      String(devRow.platform || "") !== "android_tv";
    if (!isTrustedDev) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "TRUSTED_DEVICE_REQUIRED" }, 403);
    }
    const inviteId = String(body?.invite_id || "").trim();
    const claimHash = String(body?.claim_token_hash_b64u || "").trim();
    const envelopeB64u = String(body?.envelope_b64u || "").trim();
    const rawKv = Number(body?.key_version || 1);
    const keyVersion = Number.isSafeInteger(rawKv) && rawKv >= 1 && rawKv <= 10000 ? rawKv : 1;
    const labelHint = String(body?.label_hint || "").replace(/[\r\n\t<>]/g, " ").trim().slice(0, 40);
    const ttlDays = Math.min(14, Math.max(1, Math.floor(Number(body?.expires_in_days || TP_REF_DEFAULT_TTL_DAYS))));
    if (!/^ref_[0-9a-f]{12,24}$/.test(inviteId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_INVITE_ID" }, 400);
    }
    if (!TP_K2_SHA256_B64U_RE.test(claimHash)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CLAIM_HASH" }, 400);
    }
    if (!envelopeB64u || envelopeB64u.length < 40 || envelopeB64u.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(envelopeB64u)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_REFERRAL_ENVELOPE" }, 400);
    }
    const now = Date.now();
    const expiresAtMs = now + ttlDays * 86400 * 1000;
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const uRow = await rawDb
      .prepare("SELECT role, status, COALESCE(invited_by_user_hash, '') AS invited_by_user_hash, COALESCE(trust_depth, 0) AS trust_depth, COALESCE(vouch_quota, 2) AS vouch_quota, COALESCE(vouch_frozen, 0) AS vouch_frozen, (SELECT COUNT(1) FROM referral_invites ri WHERE ri.sponsor_user_hash = allowed_users.user_hash AND (ri.status = 'completed' OR (ri.status = 'pending' AND ri.expires_at_ms > ?2))) AS active_used FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
      .bind(caller.user_hash, now)
      .first();
    if (!uRow || String(uRow.status || "") !== "active") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
    }
    if (Number(uRow.vouch_frozen || 0) === 1) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "VOUCH_FROZEN" }, 403);
    }
    const isAdmin = String(uRow.role || "") === "admin";
    const invitedByUh = String(uRow.invited_by_user_hash || "");
    const rawDepth = Number(uRow.trust_depth || 0);
    const trustDepth = isAdmin ? 0 : (invitedByUh === "" ? Math.max(1, rawDepth) : Math.max(2, rawDepth));
    const vouchQuota = isAdmin ? 99 : Math.max(0, Number(uRow.vouch_quota ?? (trustDepth <= 1 ? 2 : 0)));
    const activeUsed = Number(uRow.active_used || 0);
    if (!isAdmin && trustDepth >= TP_REF_MAX_TRUST_DEPTH && vouchQuota <= 0) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "MAX_TRUST_DEPTH_REACHED" }, 403);
    }
    if (!isAdmin && activeUsed >= vouchQuota) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "VOUCH_QUOTA_EXHAUSTED", vouch_quota: vouchQuota, used_count: activeUsed }, 403);
    }
    // Atomic insert guarded by active status, unfrozen sponsor & quota
    const insRes = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO referral_invites (invite_id, sponsor_user_hash, claim_token_hash_b64u, envelope_b64u, key_version, label_hint, claimed_by_user_hash, status, failed_attempts, expires_at_ms, created_at_ms) SELECT ?1, ?2, ?3, ?4, ?5, ?6, '', 'pending', 0, ?7, ?8 WHERE EXISTS (SELECT 1 FROM allowed_users u WHERE u.user_hash = ?2 AND u.status = 'active' AND COALESCE(u.vouch_frozen, 0) = 0 AND (u.role = 'admin' OR (SELECT COUNT(1) FROM referral_invites ri WHERE ri.sponsor_user_hash = ?2 AND (ri.status = 'completed' OR (ri.status = 'pending' AND ri.expires_at_ms > ?8))) < COALESCE(u.vouch_quota, 2)))"
        )
        .bind(inviteId, caller.user_hash, claimHash, envelopeB64u, keyVersion, labelHint, expiresAtMs, now),
    ]);
    if (Number(insRes?.[0]?.meta?.changes ?? 0) === 0) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "VOUCH_QUOTA_EXHAUSTED" }, 409);
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      invite_id: inviteId,
      key_version: keyVersion,
      label_hint: labelHint,
      expires_at_ms: expiresAtMs,
      remaining_quota: Math.max(0, vouchQuota - (activeUsed + 1)),
    }, 200, { "Cache-Control": "private, no-store" });
  }

  if (method === "POST" && pathname === "/api/v1/referrals/revoke") {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const parsedBody = await tpV1ReadJsonBodyLimited(request);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: parsedBody.error }, parsedBody.status);
    }
    const body = parsedBody.body;
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (typeof tpV14EnsureAdditiveSchema === "function") await tpV14EnsureAdditiveSchema(rawDb);
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) return tpV1AuthRejectedResponse(request, url, env);
    const inviteId = String(body?.invite_id || "").trim();
    if (!/^ref_[0-9a-f]{12,24}$/.test(inviteId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_INVITE_ID" }, 400);
    }
    const upd = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare("UPDATE referral_invites SET status = 'revoked', envelope_b64u = '' WHERE invite_id = ?1 AND sponsor_user_hash = ?2 AND status = 'pending'")
        .bind(inviteId, caller.user_hash),
    ]);
    if (Number(upd?.[0]?.meta?.changes ?? 0) === 0) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "REFERRAL_NOT_FOUND_OR_USED" }, 404);
    }
    return tpV1JsonResponse(request, url, env, { ok: true, invite_id: inviteId, status: "revoked" });
  }

  if (method === "POST" && pathname === "/api/v1/referrals/claim") {
    const rl = tpV1CheckIpRateLimit(request, "k2_referral_claim", 20, 60000);
    if (!rl.ok) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "RATE_LIMITED", retry_after_ms: rl.retryAfterSec * 1000 }, 429, { "Retry-After": String(rl.retryAfterSec) });
    }
    const parsedBody = await tpV1ReadJsonBodyLimited(request);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: parsedBody.error }, parsedBody.status);
    }
    const body = parsedBody.body;
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    if (typeof tpV14EnsureAdditiveSchema === "function") await tpV14EnsureAdditiveSchema(rawDb);
    const tgUser = await tpK2ResolveOptionalAuthenticatedUser(request, env, rawDb, body);
    if (!tgUser || !tgUser.user_hash || tpK2IsBrowserDerivedUserHash(tgUser.user_hash)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "TELEGRAM_AUTH_REQUIRED" }, 401, { "Cache-Control": "private, no-store" });
    }
    const inviteId = String(body?.invite_id || "").trim();
    const claimTokenB64u = String(body?.claim_token_b64u || "").trim();
    const deviceId = String(body?.device_id || "").trim();
    const platformRaw = String(body?.platform || "web").trim().toLowerCase();
    const platform = ["web", "android_tv", "android_mobile"].includes(platformRaw) ? platformRaw : "web";
    const deviceName = String(body?.device_name || "").replace(/[\r\n\t<>]/g, " ").trim().slice(0, 64);
    const devPub = String(body?.device_pubkey_b64u || "").trim();
    const encPub = String(body?.enc_pub_key || "").trim();
    const encSig = String(body?.enc_key_sig_b64u || "").trim();
    if (!/^ref_[0-9a-f]{12,24}$/.test(inviteId) || !claimTokenB64u) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_REFERRAL_PARAMS" }, 400);
    }
    if (!tpV1IsValidSafeId(deviceId) || !tpV14IsValidRawEd25519PubKeyB64u(devPub) || !tpV14IsValidRawX25519PubKeyB64u(encPub)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_DEVICE_KEYS" }, 400);
    }
    const verifyRefEd25519 =
      typeof tpV14VerifyEd25519StrictB64u === "function"
        ? tpV14VerifyEd25519StrictB64u
        : tpV1VerifyEd25519B64u;
    const bindOk = await verifyRefEd25519(devPub, `TP_ENC_BIND:${deviceId}:${encPub}`, encSig);
    if (!bindOk) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_ENC_KEY_BIND_SIG" }, 400);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare("SELECT ri.invite_id, ri.sponsor_user_hash, ri.claim_token_hash_b64u, ri.envelope_b64u, ri.key_version, ri.status, ri.failed_attempts, ri.expires_at_ms, u.role AS sponsor_role, u.status AS sponsor_status, COALESCE(u.vouch_frozen, 0) AS sponsor_frozen, COALESCE(u.trust_depth, 0) AS sponsor_depth FROM referral_invites ri JOIN allowed_users u ON u.user_hash = ri.sponsor_user_hash WHERE ri.invite_id = ?1 LIMIT 1")
      .bind(inviteId)
      .first();
    if (!row || String(row.status || "") !== "pending") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "REFERRAL_NOT_AVAILABLE" }, 404);
    }
    const now = Date.now();
    if (Number(row.expires_at_ms || 0) <= now) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "REFERRAL_EXPIRED" }, 410);
    }
    if (Number(row.failed_attempts || 0) >= TP_K2_MAX_FAILED_ATTEMPTS) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "REFERRAL_REVOKED" }, 403);
    }
    const computedHash = await tpK2Sha256B64uOfRawB64u(claimTokenB64u);
    if (!computedHash || !tpV1TimingSafeEqualStr(computedHash, String(row.claim_token_hash_b64u || ""))) {
      const nextFails = Number(row.failed_attempts || 0) + 1;
      const shouldBurn = nextFails >= TP_K2_MAX_FAILED_ATTEMPTS;
      await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare("UPDATE referral_invites SET failed_attempts = failed_attempts + 1, status = CASE WHEN failed_attempts + 1 >= ?2 THEN 'burned' ELSE status END, envelope_b64u = CASE WHEN failed_attempts + 1 >= ?2 THEN '' ELSE envelope_b64u END WHERE invite_id = ?1 AND status = 'pending'")
          .bind(inviteId, TP_K2_MAX_FAILED_ATTEMPTS),
      ]);
      return tpV1JsonResponse(request, url, env, { ok: false, error: shouldBurn ? "REFERRAL_REVOKED" : "INVALID_CLAIM_TOKEN", attempts_remaining: Math.max(0, TP_K2_MAX_FAILED_ATTEMPTS - nextFails) }, 403);
    }
    const sponsorUh = String(row.sponsor_user_hash || "");
    if (sponsorUh === tgUser.user_hash) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "CANNOT_CLAIM_OWN_REFERRAL" }, 409);
    }
    if (String(row.sponsor_status || "") !== "active" || Number(row.sponsor_frozen || 0) === 1) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "SPONSOR_REVOKED_OR_FROZEN" }, 403);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const existingDiag = await rawDb
      .prepare("SELECT (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL) AS active_cnt, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NOT NULL) AS same_rev, (SELECT status FROM allowed_users WHERE user_hash = ?1 LIMIT 1) AS u_status, (SELECT COUNT(1) FROM device_revocations WHERE device_id = ?2) AS g_rev, (SELECT COUNT(1) FROM user_devices WHERE device_id = ?2 AND user_hash != ?1) AS other_dev")
      .bind(tgUser.user_hash, deviceId)
      .first();
    if (Number(existingDiag?.g_rev || 0) > 0 || Number(existingDiag?.same_rev || 0) > 0) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_REVOKED" }, 403);
    }
    if (Number(existingDiag?.other_dev || 0) > 0) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_ID_CONFLICT" }, 409);
    }
    const existingStatus = String(existingDiag?.u_status || "").toLowerCase();
    if (existingStatus === "revoked" || existingStatus === "shadow_quarantine") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "USER_REVOKED" }, 403);
    }
    if (Number(existingDiag?.active_cnt || 0) > 0) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "TARGET_ACCOUNT_ALREADY_INITIALIZED" }, 409);
    }

    const effectiveSponsorDepth =
      String(row.sponsor_role || "") === "admin"
        ? 0
        : Math.max(1, Number(row.sponsor_depth || 0));
    const nextDepth = effectiveSponsorDepth + 1;
    const nextQuota = nextDepth <= 1 ? 2 : 0;
    const keyVersion = Math.max(1, Number(row.key_version || 1));
    const tx = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare("UPDATE referral_invites SET status = 'completed', claimed_by_user_hash = ?2, envelope_b64u = '' WHERE invite_id = ?1 AND status = 'pending' AND expires_at_ms > ?3 AND EXISTS (SELECT 1 FROM allowed_users u WHERE u.user_hash = ?4 AND u.status = 'active' AND COALESCE(u.vouch_frozen, 0) = 0)")
        .bind(inviteId, tgUser.user_hash, now, sponsorUh),
      rawDb
        .prepare("INSERT INTO allowed_users (user_hash, role, status, is_vip, invited_by_user_hash, trust_depth, vouch_quota, vouch_frozen, created_at, updated_at) SELECT ?1, 'member', 'active', 1, ?2, ?3, ?4, 0, ?5, ?5 WHERE EXISTS (SELECT 1 FROM referral_invites WHERE invite_id = ?6 AND status = 'completed' AND claimed_by_user_hash = ?1) ON CONFLICT(user_hash) DO UPDATE SET status = 'active', is_vip = 1, invited_by_user_hash = CASE WHEN allowed_users.invited_by_user_hash = '' THEN excluded.invited_by_user_hash ELSE allowed_users.invited_by_user_hash END, trust_depth = CASE WHEN allowed_users.invited_by_user_hash = '' THEN excluded.trust_depth ELSE allowed_users.trust_depth END, updated_at = excluded.updated_at WHERE allowed_users.status = 'active'")
        .bind(tgUser.user_hash, sponsorUh, nextDepth, nextQuota, now, inviteId),
      rawDb
        .prepare("INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, onboarded_key_version, revoked_by_admin, revoked_at, last_seen_at, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, '', 'leaf', ?8, 0, NULL, ?9, ?9 WHERE EXISTS (SELECT 1 FROM referral_invites WHERE invite_id = ?10 AND status = 'completed' AND claimed_by_user_hash = ?1)")
        .bind(tgUser.user_hash, deviceId, platform, deviceName, devPub, encPub, encSig, keyVersion, now, inviteId),
    ]);
    if (Number(tx?.[0]?.meta?.changes ?? 0) === 0) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "REFERRAL_NOT_AVAILABLE" }, 409);
    }
    if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
      tpV1InvalidateCatalogKeyVipCache(rawDb, tgUser.user_hash);
    }
    const sessionExpiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: tgUser.user_hash,
      role: "member",
      vip: 1,
      did: deviceId,
      tier: "leaf",
      exp: sessionExpiresAt,
    });
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      invite_id: inviteId,
      user_hash: tgUser.user_hash,
      device_id: deviceId,
      role: "member",
      is_vip: true,
      device_tier: "leaf",
      invited_by_user_hash: sponsorUh,
      trust_depth: nextDepth,
      vouch_quota: nextQuota,
      key_version: keyVersion,
      envelope_b64u: String(row.envelope_b64u || ""),
      session_token: sessionToken,
      expires_at: sessionExpiresAt,
    }, 200, { "Cache-Control": "private, no-store" });
  }

  return null;
}
