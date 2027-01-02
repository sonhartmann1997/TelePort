  // Legacy /api/v1/pairing/commit & /api/v1/pairing/poll routes are handled exclusively by 09-1-teleport-v14-guards.js.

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
    if (!tpV1IsValidSafeId(userHash) || !tpV1IsValidSafeId(deviceId) || deviceId === "*") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_CHALLENGE_FIELDS" },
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

    const row = await tpV1QueryAuthRowWithBotsMaskFallback(
      rawDb,
      "SELECT u.user_hash, u.role, u.status, u.is_vip, d.device_id, d.platform, d.device_pubkey_b64u, d.wrapped_user_key_b64u, d.delivery_tg_hash, d.revoked_at, d.last_seen_at, EXISTS(SELECT 1 FROM pairing_sessions p WHERE p.user_hash = u.user_hash AND p.device_id = d.device_id AND p.status = 'approved') AS has_approved_pairing, EXISTS(SELECT 1 FROM device_revocations dr WHERE dr.device_id = ?2) AS device_global_revoked, k.wrapped_app_key_b64u, m.db_epoch_id, m.current_key_version, m.min_write_key_version FROM allowed_users u JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 LEFT JOIN key_envelopes k ON k.user_hash = u.user_hash AND k.device_id = d.device_id AND k.key_version = m.current_key_version AND k.status = 'active' WHERE u.user_hash = ?1",
      "SELECT u.user_hash, u.role, u.status, d.device_id, d.platform, d.device_pubkey_b64u, d.wrapped_user_key_b64u, d.revoked_at, d.last_seen_at, EXISTS(SELECT 1 FROM pairing_sessions p WHERE p.user_hash = u.user_hash AND p.device_id = d.device_id AND p.status = 'approved') AS has_approved_pairing, k.wrapped_app_key_b64u, m.db_epoch_id, m.current_key_version, m.min_write_key_version FROM allowed_users u JOIN user_devices d ON d.user_hash = u.user_hash AND d.device_id = ?2 LEFT JOIN system_meta m ON m.id = 1 LEFT JOIN key_envelopes k ON k.user_hash = u.user_hash AND k.device_id = d.device_id AND k.key_version = m.current_key_version AND k.status = 'active' WHERE u.user_hash = ?1",
      [String(ticket.uh), String(ticket.did)]
    );

    const isApkDeviceRevoked = Boolean(
      (row && row.revoked_at !== null) ||
        (row && row.device_global_revoked !== undefined
          ? Number(row.device_global_revoked || 0) === 1
          : typeof tpV14IsDeviceRevoked === "function" &&
            (await tpV14IsDeviceRevoked(rawDb, String(ticket.did))))
    );
    if (!row || row.status !== "active" || isApkDeviceRevoked) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        isApkDeviceRevoked
          ? {
              ok: false,
              error: "DEVICE_REVOKED",
              device_revoked: true,
              detail: "Dieses Gerät wurde abgemeldet.",
            }
          : { ok: false, error: "DEVICE_OR_USER_REVOKED" },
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
    } catch (err) {
      if (tpV1IsD1DailyWriteLimitError(err)) {
        return tpV1D1DailyWriteLimitResponse(request, url, env);
      }
      if (tpV1IsD1UniqueConstraintError(err)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "CHALLENGE_REPLAY_DETECTED" },
          409
        );
      }
      return tpV1D1UnavailableResponse(request, url, env);
    }

    const prevLastSeenAt = Number(row.last_seen_at || 0);
    const shouldUpdateLastSeen = now - prevLastSeenAt > TP_V1_LAST_SEEN_THROTTLE_MS;
    const hasApprovedPairing =
      Number(row.has_approved_pairing || 0) === 1 &&
      typeof tpV14AfterApkVerifySuccess === "function";

    if (hasApprovedPairing) {
      await tpV14AfterApkVerifySuccess(rawDb, String(ticket.uh), String(ticket.did));
    }

    const activeEnvsStmt = rawDb
      .prepare(
        "SELECT device_id, key_version, status, wrapped_app_key_b64u, updated_at FROM key_envelopes WHERE user_hash = ?1 AND (device_id = ?2 OR device_id = '*') AND status = 'active'"
      )
      .bind(row.user_hash, row.device_id);

    let activeEnvsRes = null;
    if (shouldUpdateLastSeen) {
      const updateLastSeenStmt = rawDb
        .prepare(
          "UPDATE user_devices SET last_seen_at = ?1 WHERE user_hash = ?2 AND device_id = ?3 AND COALESCE(last_seen_at, 0) < ?4"
        )
        .bind(now, String(ticket.uh), String(ticket.did), now - TP_V1_LAST_SEEN_THROTTLE_MS);
      try {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const [, envBatchRes] = await rawDb.batch([updateLastSeenStmt, activeEnvsStmt]);
        activeEnvsRes = envBatchRes;
      } catch (lastSeenErr) {
        if (typeof tpV1IsD1WriteQuotaOrTransientError === "function" && tpV1IsD1WriteQuotaOrTransientError(lastSeenErr)) {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          activeEnvsRes = await activeEnvsStmt.all();
        } else {
          throw lastSeenErr;
        }
      }
    } else {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      activeEnvsRes = await activeEnvsStmt.all();
    }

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

    const isVipApk = Boolean(
      Number(row.is_vip || 0) === 1 || row.role === "admin" || row.role === "trusted"
    );
    const expiresAt = now + TP_V1_SESSION_TTL_MS;
    const sessionToken = await tpV1SignToken(env, "tp1s", {
      uh: row.user_hash,
      role: row.role,
      vip: isVipApk ? 1 : 0,
      did: row.device_id,
      dth: String(row.delivery_tg_hash || ""),
      kv: currentKeyVer,
      ep: String(row.db_epoch_id || ""),
      exp: expiresAt,
    });

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      session_token: sessionToken,
      expires_at: expiresAt,
      user_hash: row.user_hash,
      device_id: row.device_id,
      role: row.role,
      is_vip: isVipApk,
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
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
    const normIfNoneMatch = ifNoneMatch.replace(/^W\//i, "");
    const devicesMetaSql =
      "SELECT device_id, platform, device_name, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at FROM user_devices WHERE user_hash = ?1";
    const devicesFullSql =
      "SELECT device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at FROM user_devices WHERE user_hash = ?1";
    const { caller, batchResults } =
      typeof tpV1ResolveAuthenticatedCallerWithBatch === "function"
        ? await tpV1ResolveAuthenticatedCallerWithBatch(request, env, rawDb, ({ user_hash }) => [
            rawDb.prepare(ifNoneMatch ? devicesMetaSql : devicesFullSql).bind(user_hash),
          ])
        : { caller: await tpV1ResolveAuthenticatedCaller(request, env, rawDb), batchResults: null };
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_ACCESS_FORBIDDEN" }, 403);
    }
    const computeDevicesMeta = (rows) => {
      const sorted = (Array.isArray(rows) ? rows : []).slice().sort(
        (a, b) => Number(b?.created_at || 0) - Number(a?.created_at || 0)
      );
      const thirtyDaysAgo = Date.now() - TP_V1_THIRTY_DAYS_MS;
      const recentRevocations = sorted.filter(
        (d) =>
          d.revoked_at !== null &&
          Number(d.revoked_at) > thirtyDaysAgo &&
          Number(d.revoked_by_admin || 0) === 0
      ).length;
      const devSig = sorted
        .map(
          (d) =>
            `${d.device_id}:${d.platform}:${d.device_name}:${d.device_tier}:${d.revoked_at ?? ""}:${d.revoked_by_admin ?? 0}:${d.last_seen_at ?? 0}`
        )
        .join("|");
      const devHash =
        typeof computeLightweightEtag === "function"
          ? computeLightweightEtag(`${caller.user_hash}|${recentRevocations}|${devSig}`)
              .replace(/^W\//i, "")
              .replace(/^"|"$/g, "")
          : `${sorted.length}-${recentRevocations}`;
      return {
        devices: sorted,
        recentRevocations,
        devEtag: `W/"tp1-dev-${devHash}"`,
      };
    };

    if (ifNoneMatch) {
      let metaRows = Array.isArray(batchResults?.[0]?.results) ? batchResults[0].results : null;
      if (!metaRows) {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const metaRes = await rawDb.prepare(devicesMetaSql).bind(caller.user_hash).all();
        metaRows = Array.isArray(metaRes?.results) ? metaRes.results : [];
      }
      const { devEtag: metaEtag } = computeDevicesMeta(metaRows);
      if (ifNoneMatch === metaEtag || normIfNoneMatch === metaEtag.replace(/^W\//i, "")) {
        return new Response(null, {
          status: 304,
          headers: tpV1BuildHeaders(request, url, env, {
            "Cache-Control": "private, no-store",
            "ETag": metaEtag,
          }),
        });
      }
    }

    let fullRows =
      !ifNoneMatch && Array.isArray(batchResults?.[0]?.results) ? batchResults[0].results : null;
    if (!fullRows) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const res = await rawDb.prepare(devicesFullSql).bind(caller.user_hash).all();
      fullRows = Array.isArray(res?.results) ? res.results : [];
    }
    const { devices, recentRevocations, devEtag } = computeDevicesMeta(fullRows);
    if (
      ifNoneMatch &&
      (ifNoneMatch === devEtag || normIfNoneMatch === devEtag.replace(/^W\//i, ""))
    ) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, {
          "Cache-Control": "private, no-store",
          "ETag": devEtag,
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
        max_devices: TP_V1_MAX_ACTIVE_DEVICES,
        max_active_devices: TP_V1_MAX_ACTIVE_DEVICES,
        revocations_last_30d: recentRevocations,
        max_revocations_30d: TP_V1_MAX_REVOCATIONS_30D,
        remaining_revocations_30d: Math.max(0, TP_V1_MAX_REVOCATIONS_30D - recentRevocations),
        devices,
      },
      200,
      {
        "Cache-Control": "private, no-store",
        "ETag": devEtag,
      }
    );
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
        "SELECT COUNT(1) AS cnt FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?2 AND COALESCE(revoked_by_admin, 0) = 0"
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

    if (typeof tpV14EnsureAdditiveSchema === "function") {
      await tpV14EnsureAdditiveSchema(rawDb);
    }
    // Atomares Device-Revoke + 30d-Churn-Limit + vollständiger Wipe aller Envelopes/Sessions/Chunks/Tombstones in EINER D1-Transaktion
    const revokeTx = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "UPDATE user_devices SET revoked_at = ?1 WHERE user_hash = ?2 AND device_id = ?3 AND revoked_at IS NULL AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND revoked_at IS NOT NULL AND revoked_at > ?4 AND COALESCE(revoked_by_admin, 0) = 0) < ?5"
        )
        .bind(now, caller.user_hash, targetDeviceId, thirtyDaysAgo, TP_V1_MAX_REVOCATIONS_30D),
      rawDb
        .prepare(
          "DELETE FROM key_envelopes WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
        )
        .bind(caller.user_hash, targetDeviceId, now),
      rawDb
        .prepare(
          "DELETE FROM curator_key_envelopes WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
        )
        .bind(caller.user_hash, targetDeviceId, now),
      rawDb
        .prepare(
          "UPDATE pairing_sessions SET status = 'expired', wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', wrapped_byo_tg_api_b64u = '' WHERE ((user_hash = ?1 AND (device_id = ?2 OR phone_device_id = ?2)) OR device_id = ?2) AND status != 'expired' AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
        )
        .bind(caller.user_hash, targetDeviceId, now),
      rawDb
        .prepare(
          "UPDATE welcome_envelopes SET status = 'revoked', envelope_b64u = '', claim_lock_until_ms = 0 WHERE claimed_by_device_id = ?2 AND status = 'claimed_lock' AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
        )
        .bind(caller.user_hash, targetDeviceId, now),
      rawDb
        .prepare(
          "UPDATE live_pairing_tickets SET status = 'expired', wrapped_welcome_b64u = '' WHERE device_id = ?2 AND status IN ('waiting', 'approved') AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
        )
        .bind(caller.user_hash, targetDeviceId, now),
      rawDb
        .prepare(
          "DELETE FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
        )
        .bind(caller.user_hash, targetDeviceId, now),
      rawDb
        .prepare(
          "UPDATE guest_passes SET is_revoked = 1, wrapped_readonly_app_key_b64u = '' WHERE owner_user_hash = ?1 AND device_id = ?2 AND is_revoked = 0 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
        )
        .bind(caller.user_hash, targetDeviceId, now),
      rawDb
        .prepare(
          "INSERT OR IGNORE INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at) SELECT ?2, ?1, COALESCE((SELECT MAX(revoked_by_seq) FROM device_revocations), 0) + 1, ?3 WHERE EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
        )
        .bind(caller.user_hash, targetDeviceId, now),
    ]);
    if (Number(revokeTx?.[0]?.meta?.changes ?? 0) === 0) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const latestRevRow = await rawDb
        .prepare(
          "SELECT COUNT(1) AS cnt FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?2 AND COALESCE(revoked_by_admin, 0) = 0"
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

    if (typeof tpV14InvalidateDeviceRevocationCache === "function") {
      tpV14InvalidateDeviceRevocationCache(targetDeviceId);
    }
    if (typeof tpV1MarkDeviceRevokedInRam === "function") {
      tpV1MarkDeviceRevokedInRam(targetDeviceId);
    }
    if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
      tpV1InvalidateCatalogKeyVipCache(rawDb, caller.user_hash);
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
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const hintDeviceId = String(
      request.headers.get("X-Device-Id") ||
        request.headers.get("X-TP-Device-Id") ||
        url.searchParams.get("device_id") ||
        ""
    ).trim();
    const envSql =
      "SELECT device_id, key_version, status, wrapped_app_key_b64u, updated_at FROM key_envelopes WHERE user_hash = ?1 AND (device_id = ?2 OR device_id = '*') AND status = 'active'";
    const devSql =
      "SELECT wrapped_user_key_b64u, reg_mac_b64u, revoked_at FROM user_devices WHERE user_hash = ?1 AND device_id = ?2";
    const { caller, batchResults } =
      typeof tpV1ResolveAuthenticatedCallerWithBatch === "function"
        ? await tpV1ResolveAuthenticatedCallerWithBatch(
            request,
            env,
            rawDb,
            ({ user_hash, device_id }) => {
              const effDid = String(device_id || hintDeviceId || "*").trim();
              const stmts = [rawDb.prepare(envSql).bind(user_hash, effDid)];
              if (effDid && effDid !== "*") {
                stmts.push(rawDb.prepare(devSql).bind(user_hash, effDid));
              }
              return stmts;
            }
          )
        : { caller: await tpV1ResolveAuthenticatedCaller(request, env, rawDb), batchResults: null };
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_ACCESS_FORBIDDEN" }, 403);
    }
    const deviceId = String(
      caller.device_id ||
        request.headers.get("X-Device-Id") ||
        request.headers.get("X-TP-Device-Id") ||
        url.searchParams.get("device_id") ||
        "*"
    ).trim();

    if (
      deviceId &&
      deviceId !== "*" &&
      !(caller.device_revocation_checked && deviceId === caller.device_id) &&
      typeof tpV14IsDeviceRevoked === "function" &&
      (await tpV14IsDeviceRevoked(rawDb, deviceId))
    ) {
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

    let rawEnvRows = [];
    let wrappedUserKey = "";
    let deviceRegistered = false;
    let deviceHasRegMac = false;
    const expectedBatchLen = deviceId && deviceId !== "*" ? 2 : 1;
    if (Array.isArray(batchResults) && batchResults.length === expectedBatchLen) {
      rawEnvRows = Array.isArray(batchResults[0]?.results) ? batchResults[0].results : [];
      if (expectedBatchLen === 2) {
        const devRow = Array.isArray(batchResults[1]?.results)
          ? batchResults[1].results[0] || null
          : null;
        if (devRow && devRow.revoked_at !== null) {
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
        deviceRegistered = Boolean(devRow);
        wrappedUserKey = String(devRow?.wrapped_user_key_b64u || "");
        deviceHasRegMac = Boolean(String(devRow?.reg_mac_b64u || "").trim());
      }
    } else {
      const envStmt = rawDb.prepare(envSql).bind(caller.user_hash, deviceId);
      if (deviceId && deviceId !== "*") {
        const devStmt = rawDb.prepare(devSql).bind(caller.user_hash, deviceId);
        let fallbackBatchRes = null;
        try {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          const batchRes = await rawDb.batch([envStmt, devStmt]);
          fallbackBatchRes = batchRes;
        } catch (colErr) {
          const msg = String(colErr?.message || colErr || "");
          if (!/no such column/i.test(msg) || typeof tpV14EnsureAdditiveSchema !== "function") {
            throw colErr;
          }
          await tpV14EnsureAdditiveSchema(rawDb);
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          fallbackBatchRes = await rawDb.batch([envStmt, devStmt]);
        }
        rawEnvRows = Array.isArray(fallbackBatchRes?.[0]?.results)
          ? fallbackBatchRes[0].results
          : [];
        const devRow = Array.isArray(fallbackBatchRes?.[1]?.results)
          ? fallbackBatchRes[1].results[0] || null
          : null;
        if (devRow && devRow.revoked_at !== null) {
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
        deviceRegistered = Boolean(devRow);
        wrappedUserKey = String(devRow?.wrapped_user_key_b64u || "");
        deviceHasRegMac = Boolean(String(devRow?.reg_mac_b64u || "").trim());
      } else {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const envRes = await envStmt.all();
        rawEnvRows = Array.isArray(envRes?.results) ? envRes.results : [];
      }
    }

    // Deduplicate keyring versions v1..vN, preferring exact device_id envelope over wildcard '*'
    const envByVer = new Map();
    for (const r of rawEnvRows) {
      const kv = Number(r?.key_version || 0);
      const wrapped = String(r?.wrapped_app_key_b64u || "").trim();
      if (!Number.isInteger(kv) || kv <= 0 || !wrapped) continue;
      const existing = envByVer.get(kv);
      if (!existing || (existing.device_id === "*" && String(r?.device_id || "") === deviceId)) {
        envByVer.set(kv, {
          device_id: String(r?.device_id || deviceId),
          key_version: kv,
          status: String(r?.status || "active"),
          wrapped_app_key_b64u: wrapped,
          updated_at: Number(r?.updated_at || 0),
        });
      }
    }
    const envRows = Array.from(envByVer.values()).sort((a, b) => a.key_version - b.key_version);
    const wrappedAppKeysMap = {};
    for (const r of envRows) {
      wrappedAppKeysMap[String(r.key_version)] = r.wrapped_app_key_b64u;
    }

    const etagMaterial = [
      String(caller.user_hash || ""),
      deviceId,
      deviceRegistered ? "1" : "0",
      deviceHasRegMac ? "1" : "0",
      caller.is_vip ? "1" : "0",
      String(caller.db_epoch_id || ""),
      String(caller.current_key_version || 0),
      String(caller.min_write_key_version || 0),
      wrappedUserKey,
      ...envRows.map(
        (r) =>
          `${String(r?.device_id || "")}:${Number(r?.key_version || 0)}:${Number(r?.updated_at || 0)}:${String(r?.wrapped_app_key_b64u || "")}`
      ),
    ].join("|");
    const envEtagHash =
      typeof computeLightweightEtag === "function"
        ? computeLightweightEtag(etagMaterial)
            .replace(/^W\//i, "")
            .replace(/^"|"$/g, "")
        : (await tpV1Sha256Hex(etagMaterial)).slice(0, 24);
    const etag = `"tp-env-${envEtagHash}"`;
    const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
    if (
      ifNoneMatch &&
      ifNoneMatch
        .split(",")
        .map((t) => t.trim().replace(/^W\//i, ""))
        .includes(etag)
    ) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, { ETag: etag }),
      });
    }

    const hasCurrentKeyEnvelope = envRows.some(
      (r) => Number(r.key_version) === Number(caller.current_key_version || 1)
    );
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        user_hash: caller.user_hash,
        role: caller.role,
        is_vip: Boolean(caller.is_vip),
        device_id: deviceId,
        device_registered: deviceRegistered,
        device_has_reg_mac: deviceHasRegMac,
        db_epoch_id: caller.db_epoch_id,
        current_key_version: caller.current_key_version,
        min_write_key_version: caller.min_write_key_version,
        has_current_key_envelope: hasCurrentKeyEnvelope,
        server_time_ms: Date.now(),
        wrapped_user_key_b64u: wrappedUserKey,
        wrapped_app_keys: wrappedAppKeysMap,
        envelopes: envRows,
      },
      200,
      { ETag: etag }
    );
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
    // Pre-read Origin + header sanity & freshness check BEFORE buffering up to 16 MB in Isolate RAM
    // (mirrors tpV1VerifyAdminEd25519Gate order, header names & formats exactly)
    if (String(request.headers.get("Origin") || "").trim().toLowerCase() === "null") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "FORBIDDEN_NULL_ORIGIN" }, 403);
    }
    const preAdminTsStr = String(
      request.headers.get("X-Admin-Timestamp") ||
        request.headers.get("X-TP-Timestamp") ||
        ""
    ).trim();
    const preAdminNonce = String(request.headers.get("X-Admin-Nonce") || "").trim();
    const preAdminSig = String(
      request.headers.get("X-Admin-Sig") ||
        request.headers.get("X-Admin-Signature") ||
        request.headers.get("X-TP-Signature") ||
        ""
    ).trim();
    const preAdminTs = Number(preAdminTsStr);
    if (
      !/^\d{10,16}$/.test(preAdminTsStr) ||
      !Number.isFinite(preAdminTs) ||
      Math.abs(Date.now() - preAdminTs) > 60_000 ||
      !/^[A-Za-z0-9_.:-]{8,128}$/.test(preAdminNonce) ||
      preAdminSig.length < 32
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "MISSING_OR_INVALID_ADMIN_SIGNATURE_HEADERS" },
        401
      );
    }
    const maxAdminBodyBytes =
      pathname === "/api/v1/admin/catalog/snapshot"
        ? 16 * 1024 * 1024
        : TP_V1_ADMIN_BATCH_MAX_BYTES;
    const contentLengthHeader = Number(request.headers.get("Content-Length") || 0);
    if (contentLengthHeader > maxAdminBodyBytes) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: maxAdminBodyBytes },
        413
      );
    }
    const rawBodyBuf =
      method === "GET" || method === "HEAD"
        ? new Uint8Array(0)
        : new Uint8Array(await request.arrayBuffer());
    if (rawBodyBuf.byteLength > maxAdminBodyBytes) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: maxAdminBodyBytes },
        413
      );
    }
    const gate = await tpV1VerifyAdminEd25519Gate(request, url, env, rawDb, rawBodyBuf);
    if (!gate.ok) {
      if (gate.status === 503 && gate.error === "D1_DAILY_WRITE_LIMIT_EXCEEDED") {
        return tpV1D1DailyWriteLimitResponse(request, url, env);
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: gate.error,
          ...(gate.error === "ADMIN_TIMESTAMP_OUT_OF_WINDOW"
            ? { server_time_ms: Date.now() }
            : {}),
        },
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
      if (typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
      }
      const includeAllParam = String(url.searchParams.get("include_all") || "").trim().toLowerCase();
      const includeAll = includeAllParam === "1" || includeAllParam === "true";

      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const meta = await rawDb
        .prepare("SELECT current_key_version, min_write_key_version, db_epoch_id FROM system_meta WHERE id = 1")
        .first();
      const currentKeyVer = Number(meta?.current_key_version || 1);

      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const dirSql = includeAll
        ? "SELECT u.user_hash, u.role, u.status, u.is_vip, u.created_at AS user_created_at, COALESCE(u.invited_by_user_hash, '') AS invited_by_user_hash, COALESCE(u.trust_depth, 0) AS trust_depth, COALESCE(u.vouch_quota, 2) AS vouch_quota, COALESCE(u.vouch_frozen, 0) AS vouch_frozen, (SELECT COUNT(1) FROM allowed_users uc WHERE uc.invited_by_user_hash = u.user_hash AND u.user_hash != '') AS vouched_count, (SELECT COUNT(1) FROM referral_invites ri WHERE ri.sponsor_user_hash = u.user_hash AND ri.status = 'pending') AS pending_referrals_count, (SELECT COUNT(1) FROM recovery_vaults rv WHERE rv.user_hash = u.user_hash) AS has_vault, (SELECT COUNT(1) FROM br_password_accounts bpa WHERE bpa.user_hash = u.user_hash) AS has_br_pw, d.device_id, d.platform, d.device_name, d.device_tier, COALESCE(d.onboarded_key_version, 0) AS onboarded_key_version, d.device_pubkey_b64u, d.enc_pub_key, d.enc_key_sig_b64u, d.reg_mac_b64u, d.revoked_by_admin, d.revoked_at, d.last_seen_at, d.created_at, (SELECT COUNT(1) FROM device_revocations dr WHERE dr.device_id = d.device_id) AS is_banned_globally, (SELECT COUNT(1) FROM key_envelopes k WHERE k.user_hash = u.user_hash AND (k.device_id = d.device_id OR k.device_id = '*') AND k.key_version = ?1 AND k.status = 'active') AS has_current_key, (SELECT COALESCE(MAX(k2.key_version), 0) FROM key_envelopes k2 WHERE k2.user_hash = u.user_hash AND (k2.device_id = d.device_id OR k2.device_id = '*') AND k2.status = 'active') AS max_envelope_key_version FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash ORDER BY u.created_at ASC, (d.revoked_at IS NOT NULL) ASC, d.last_seen_at DESC"
        : "SELECT u.user_hash, u.role, u.status, u.is_vip, u.created_at AS user_created_at, COALESCE(u.invited_by_user_hash, '') AS invited_by_user_hash, COALESCE(u.trust_depth, 0) AS trust_depth, COALESCE(u.vouch_quota, 2) AS vouch_quota, COALESCE(u.vouch_frozen, 0) AS vouch_frozen, (SELECT COUNT(1) FROM allowed_users uc WHERE uc.invited_by_user_hash = u.user_hash AND u.user_hash != '') AS vouched_count, (SELECT COUNT(1) FROM referral_invites ri WHERE ri.sponsor_user_hash = u.user_hash AND ri.status = 'pending') AS pending_referrals_count, (SELECT COUNT(1) FROM recovery_vaults rv WHERE rv.user_hash = u.user_hash) AS has_vault, (SELECT COUNT(1) FROM br_password_accounts bpa WHERE bpa.user_hash = u.user_hash) AS has_br_pw, d.device_id, d.platform, d.device_name, d.device_tier, COALESCE(d.onboarded_key_version, 0) AS onboarded_key_version, d.device_pubkey_b64u, d.enc_pub_key, d.enc_key_sig_b64u, d.reg_mac_b64u, d.revoked_by_admin, d.revoked_at, d.last_seen_at, d.created_at, (SELECT COUNT(1) FROM device_revocations dr WHERE dr.device_id = d.device_id) AS is_banned_globally, (SELECT COUNT(1) FROM key_envelopes k WHERE k.user_hash = u.user_hash AND (k.device_id = d.device_id OR k.device_id = '*') AND k.key_version = ?1 AND k.status = 'active') AS has_current_key, (SELECT COALESCE(MAX(k2.key_version), 0) FROM key_envelopes k2 WHERE k2.user_hash = u.user_hash AND (k2.device_id = d.device_id OR k2.device_id = '*') AND k2.status = 'active') AS max_envelope_key_version FROM allowed_users u LEFT JOIN user_devices d ON d.user_hash = u.user_hash AND d.revoked_at IS NULL WHERE u.status = 'active' ORDER BY u.created_at ASC";
      const rowsRes = await rawDb.prepare(dirSql).bind(currentKeyVer).all();

      const usersMap = new Map();
      const flatDevices = [];
      for (const r of rowsRes?.results || []) {
        if (!usersMap.has(r.user_hash)) {
          usersMap.set(r.user_hash, {
            user_hash: r.user_hash,
            role: r.role,
            status: r.status,
            is_vip: Number(r.is_vip || 0) === 1,
            created_at: Number(r.user_created_at || 0),
            has_recovery_vault: Number(r.has_vault || 0) > 0,
            has_br_password: Number(r.has_br_pw || 0) > 0,
            invited_by_user_hash: String(r.invited_by_user_hash || ""),
            trust_depth: Number(r.trust_depth || 0),
            vouch_quota: Number(r.vouch_quota ?? 2),
            vouch_frozen: Number(r.vouch_frozen || 0) === 1,
            vouched_count: Number(r.vouched_count || 0),
            pending_referrals_count: Number(r.pending_referrals_count || 0),
            devices: [],
          });
        }
        if (r.device_id) {
          const revokedAt = r.revoked_at != null ? Number(r.revoked_at) : null;
          const isRevoked = revokedAt !== null && revokedAt > 0;
          const isBannedGlobally = Number(r.is_banned_globally || 0) > 0;
          const onboardedKv = Math.max(0, Number(r.onboarded_key_version || 0));
          const maxEnvelopeKv = Math.max(Number(r.max_envelope_key_version || 0), onboardedKv);
          const hasCurrentKeyNow = Number(r.has_current_key || 0) > 0 || onboardedKv >= currentKeyVer;
          const missingCurrentKey = !isRevoked && !hasCurrentKeyNow;
          const devObj = {
            device_id: r.device_id,
            platform: r.platform,
            device_name: r.device_name || "",
            device_tier: String(r.device_tier || "leaf").trim().toLowerCase() === "trusted" ? "trusted" : "leaf",
            device_pubkey_b64u: r.device_pubkey_b64u,
            enc_pub_key: r.enc_pub_key || "",
            enc_key_sig_b64u: r.enc_key_sig_b64u || "",
            reg_mac_b64u: r.reg_mac_b64u || "",
            revoked_by_admin: Number(r.revoked_by_admin || 0) === 1,
            revoked_at: revokedAt,
            is_revoked: isRevoked,
            is_banned_globally: isBannedGlobally,
            last_seen_at: Number(r.last_seen_at || 0),
            created_at: Number(r.created_at || r.last_seen_at || 0),
            onboarded_key_version: onboardedKv,
            max_envelope_key_version: maxEnvelopeKv,
            missing_current_key: missingCurrentKey,
            has_current_key_envelope: !isRevoked && !missingCurrentKey,
          };
          usersMap.get(r.user_hash).devices.push(devObj);
          // flatDevices always holds exclusively active, non-revoked devices of active users for safe key granting/rotation
          if (r.status === "active" && !isRevoked && !isBannedGlobally) {
            flatDevices.push({
              user_hash: r.user_hash,
              role: r.role,
              status: r.status,
              ...devObj,
            });
          }
        }
      }

      return tpV1JsonResponse(request, url, env, {
        ok: true,
        include_all: includeAll,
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
      const explicitVipFalse = body?.is_vip === false || body?.is_vip === 0;
      const isVipInt =
        status === "revoked" || status === "shadow_quarantine"
          ? 0
          : explicitVipFalse && role === "member" && roleRaw !== "vip"
            ? 0
            : body?.is_vip === true ||
                body?.is_vip === 1 ||
                roleRaw === "vip" ||
                role === "admin" ||
                role === "trusted"
              ? 1
              : 0;

      if (!userHash || !tpV1IsValidSafeId(userHash)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "USER_HASH_OR_TELEGRAM_ID_REQUIRED" },
          400
        );
      }

      const now = Date.now();
      if (status === "revoked" && typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
      }
      const stmts = [
        rawDb
          .prepare(
            "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(user_hash) DO UPDATE SET role = excluded.role, status = excluded.status, is_vip = CASE WHEN excluded.status IN ('revoked', 'shadow_quarantine') THEN 0 WHEN excluded.is_vip = 1 THEN 1 WHEN ?7 = 1 THEN 0 ELSE allowed_users.is_vip END, updated_at = excluded.updated_at"
          )
          .bind(userHash, role, status, isVipInt, now, now, explicitVipFalse ? 1 : 0),
      ];
      let cascadedSponsorUh = "";
      if (status === "revoked" && body?.cascade_sponsor === true) {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const spRow = await rawDb
          .prepare("SELECT invited_by_user_hash FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
          .bind(userHash)
          .first();
        const sponsorUh = String(spRow?.invited_by_user_hash || "").trim();
        if (sponsorUh && sponsorUh !== userHash && tpV1IsValidSafeId(sponsorUh)) {
          cascadedSponsorUh = sponsorUh;
        }
      }
      if (status === "revoked") {
        stmts.push(
          rawDb
            .prepare(
              "UPDATE user_devices SET revoked_at = ?1, revoked_by_admin = 1 WHERE user_hash = ?2 AND revoked_at IS NULL"
            )
            .bind(now, userHash),
          rawDb
            .prepare(
              "INSERT OR IGNORE INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at) SELECT d.device_id, d.user_hash, COALESCE((SELECT MAX(revoked_by_seq) FROM device_revocations), 0) + 1, ?2 FROM user_devices d WHERE d.user_hash = ?1"
            )
            .bind(userHash, now),
          rawDb.prepare("DELETE FROM key_envelopes WHERE user_hash = ?1").bind(userHash),
          rawDb.prepare("DELETE FROM curator_key_envelopes WHERE user_hash = ?1").bind(userHash),
          rawDb
            .prepare(
              "UPDATE pairing_sessions SET status = 'expired', wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', wrapped_byo_tg_api_b64u = '' WHERE (user_hash = ?1 OR device_id IN (SELECT device_id FROM user_devices WHERE user_hash = ?1) OR phone_device_id IN (SELECT device_id FROM user_devices WHERE user_hash = ?1)) AND status != 'expired'"
            )
            .bind(userHash),
          rawDb
            .prepare(
              "UPDATE guest_passes SET is_revoked = 1, wrapped_readonly_app_key_b64u = '' WHERE owner_user_hash = ?1 AND is_revoked = 0"
            )
            .bind(userHash),
          rawDb
            .prepare(
              "UPDATE club_cards SET status = 'revoked', envelope_b64u = '' WHERE user_hash = ?1 AND status != 'revoked'"
            )
            .bind(userHash),
          rawDb
            .prepare(
              "UPDATE welcome_envelopes SET status = 'revoked', envelope_b64u = '', claim_lock_until_ms = 0 WHERE (target_user_hash = ?1 OR claimed_by_device_id IN (SELECT device_id FROM user_devices WHERE user_hash = ?1)) AND status IN ('pending', 'claimed_lock')"
            )
            .bind(userHash),
          rawDb
            .prepare(
              "UPDATE live_pairing_tickets SET status = 'expired', wrapped_welcome_b64u = '' WHERE (target_user_hash = ?1 OR device_id IN (SELECT device_id FROM user_devices WHERE user_hash = ?1)) AND status IN ('waiting', 'approved')"
            )
            .bind(userHash),
          rawDb.prepare("DELETE FROM active_delivery_chunks WHERE user_hash = ?1").bind(userHash),
          rawDb
            .prepare(
              "UPDATE referral_invites SET status = 'revoked', envelope_b64u = '' WHERE sponsor_user_hash = ?1 AND status = 'pending'"
            )
            .bind(userHash),
          rawDb
            .prepare(
              "UPDATE allowed_users SET vouch_frozen = 1, updated_at = ?1 WHERE user_hash = (SELECT invited_by_user_hash FROM allowed_users WHERE user_hash = ?2 AND invited_by_user_hash != '') AND status != 'revoked'"
            )
            .bind(now, userHash)
        );
        if (cascadedSponsorUh) {
          stmts.push(
            rawDb
              .prepare("UPDATE allowed_users SET status = 'revoked', is_vip = 0, vouch_frozen = 1, updated_at = ?1 WHERE user_hash = ?2 AND role != 'admin'")
              .bind(now, cascadedSponsorUh),
            rawDb
              .prepare("UPDATE user_devices SET revoked_at = ?1, revoked_by_admin = 1 WHERE user_hash = ?2 AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?2 AND status = 'revoked')")
              .bind(now, cascadedSponsorUh),
            rawDb
              .prepare("INSERT OR IGNORE INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at) SELECT d.device_id, d.user_hash, COALESCE((SELECT MAX(revoked_by_seq) FROM device_revocations), 0) + 1, ?2 FROM user_devices d WHERE d.user_hash = ?1 AND EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked')")
              .bind(cascadedSponsorUh, now),
            rawDb.prepare("DELETE FROM key_envelopes WHERE user_hash = ?1 AND EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked')").bind(cascadedSponsorUh),
            rawDb.prepare("UPDATE guest_passes SET is_revoked = 1, wrapped_readonly_app_key_b64u = '' WHERE owner_user_hash = ?1 AND is_revoked = 0 AND EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked')").bind(cascadedSponsorUh),
            rawDb.prepare("UPDATE referral_invites SET status = 'revoked', envelope_b64u = '' WHERE sponsor_user_hash = ?1 AND status = 'pending' AND EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked')").bind(cascadedSponsorUh),
            rawDb.prepare("DELETE FROM active_delivery_chunks WHERE user_hash = ?1 AND EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?1 AND status = 'revoked')").bind(cascadedSponsorUh)
          );
        }
      }
      await tpV1RunD1BatchWithRetry(rawDb, stmts);
      if (status === "revoked" && typeof tpV14InvalidateDeviceRevocationCache === "function") {
        tpV14InvalidateDeviceRevocationCache();
      }
      if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
        tpV1InvalidateCatalogKeyVipCache(rawDb, userHash);
        if (cascadedSponsorUh) {
          tpV1InvalidateCatalogKeyVipCache(rawDb, cascadedSponsorUh);
        }
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        user_hash: userHash,
        role,
        is_vip: isVipInt === 1,
        status,
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/devices/revoke") {
      let userHash = String(body?.user_hash || "").trim();
      const rawTgUserId = String(body?.tg_user_id ?? body?.telegram_id ?? "").trim();
      if (!userHash && rawTgUserId) {
        userHash = await tpV1ComputeUserHash(env, rawTgUserId);
      }
      const deviceId = String(body?.device_id || "").trim();
      if (!userHash || !deviceId || !tpV1IsValidSafeId(deviceId) || deviceId === "*") {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "USER_HASH_AND_VALID_DEVICE_ID_REQUIRED" },
          400
        );
      }
      if (typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
      }
      const now = Date.now();
      const stmts = [
        rawDb
          .prepare(
            "UPDATE user_devices SET revoked_at = ?1, revoked_by_admin = 1 WHERE user_hash = ?2 AND device_id = ?3 AND revoked_at IS NULL"
          )
          .bind(now, userHash, deviceId),
        rawDb
          .prepare("DELETE FROM key_envelopes WHERE user_hash = ?1 AND device_id = ?2")
          .bind(userHash, deviceId),
        rawDb
          .prepare("DELETE FROM curator_key_envelopes WHERE user_hash = ?1 AND device_id = ?2")
          .bind(userHash, deviceId),
        rawDb
          .prepare(
            "UPDATE pairing_sessions SET status = 'expired', wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', wrapped_byo_tg_api_b64u = '' WHERE ((user_hash = ?1 AND (device_id = ?2 OR phone_device_id = ?2)) OR device_id = ?2) AND status != 'expired'"
          )
          .bind(userHash, deviceId),
        rawDb
          .prepare(
            "UPDATE welcome_envelopes SET status = 'revoked', envelope_b64u = '', claim_lock_until_ms = 0 WHERE claimed_by_device_id = ?1 AND status = 'claimed_lock'"
          )
          .bind(deviceId),
        rawDb
          .prepare(
            "UPDATE live_pairing_tickets SET status = 'expired', wrapped_welcome_b64u = '' WHERE device_id = ?1 AND status IN ('waiting', 'approved')"
          )
          .bind(deviceId),
        rawDb
          .prepare("DELETE FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2")
          .bind(userHash, deviceId),
        rawDb
          .prepare(
            "UPDATE guest_passes SET is_revoked = 1, wrapped_readonly_app_key_b64u = '' WHERE owner_user_hash = ?1 AND device_id = ?2"
          )
          .bind(userHash, deviceId),
        rawDb
          .prepare(
            "INSERT OR IGNORE INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at) VALUES (?1, ?2, COALESCE((SELECT MAX(revoked_by_seq) FROM device_revocations), 0) + 1, ?3)"
          )
          .bind(deviceId, userHash, now),
      ];
      await tpV1RunD1BatchWithRetry(rawDb, stmts);
      if (typeof tpV14InvalidateDeviceRevocationCache === "function") {
        tpV14InvalidateDeviceRevocationCache(deviceId);
      }
      if (typeof tpV1MarkDeviceRevokedInRam === "function") {
        tpV1MarkDeviceRevokedInRam(deviceId);
      }
      if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
        tpV1InvalidateCatalogKeyVipCache(rawDb, userHash);
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        user_hash: userHash,
        device_id: deviceId,
        revoked_at: now,
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/devices/remove") {
      let userHash = String(body?.user_hash || "").trim();
      const rawTgUserId = String(body?.tg_user_id ?? body?.telegram_id ?? "").trim();
      if (!userHash && rawTgUserId) {
        userHash = await tpV1ComputeUserHash(env, rawTgUserId);
      }
      const deviceId = String(body?.device_id || "").trim();
      if (!userHash || !deviceId || !tpV1IsValidSafeId(deviceId) || deviceId === "*") {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "USER_HASH_AND_VALID_DEVICE_ID_REQUIRED" },
          400
        );
      }
      if (typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
      }
      const now = Date.now();
      const stmts = [
        rawDb
          .prepare(
            "UPDATE user_devices SET revoked_at = ?1, revoked_by_admin = 1 WHERE user_hash = ?2 AND device_id = ?3 AND revoked_at IS NULL"
          )
          .bind(now, userHash, deviceId),
        rawDb
          .prepare(
            "DELETE FROM key_envelopes WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
          )
          .bind(userHash, deviceId, now),
        rawDb
          .prepare(
            "DELETE FROM curator_key_envelopes WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
          )
          .bind(userHash, deviceId, now),
        rawDb
          .prepare(
            "UPDATE pairing_sessions SET status = 'expired', wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', wrapped_byo_tg_api_b64u = '' WHERE ((user_hash = ?1 AND (device_id = ?2 OR phone_device_id = ?2)) OR device_id = ?2) AND status != 'expired' AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
          )
          .bind(userHash, deviceId, now),
        rawDb
          .prepare(
            "UPDATE welcome_envelopes SET status = 'revoked', envelope_b64u = '', claim_lock_until_ms = 0 WHERE claimed_by_device_id = ?2 AND status = 'claimed_lock' AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
          )
          .bind(userHash, deviceId, now),
        rawDb
          .prepare(
            "UPDATE live_pairing_tickets SET status = 'expired', wrapped_welcome_b64u = '' WHERE device_id = ?2 AND status IN ('waiting', 'approved') AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
          )
          .bind(userHash, deviceId, now),
        rawDb
          .prepare(
            "DELETE FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
          )
          .bind(userHash, deviceId, now),
        rawDb
          .prepare(
            "UPDATE guest_passes SET is_revoked = 1, wrapped_readonly_app_key_b64u = '' WHERE owner_user_hash = ?1 AND device_id = ?2 AND is_revoked = 0 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)"
          )
          .bind(userHash, deviceId, now),
      ];
      const removeRes = await tpV1RunD1BatchWithRetry(rawDb, stmts);
      if (Number(removeRes?.[0]?.meta?.changes || 0) === 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "DEVICE_NOT_FOUND_OR_ALREADY_REVOKED" },
          404
        );
      }
      if (typeof tpV1MarkDeviceRevokedInRam === "function") {
        tpV1MarkDeviceRevokedInRam(deviceId);
      }
      if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
        tpV1InvalidateCatalogKeyVipCache(rawDb, userHash);
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        user_hash: userHash,
        device_id: deviceId,
        removed_at: now,
        banned_globally: false,
      });
    }

    if (method === "POST" && pathname === "/api/v1/admin/users/logout-all") {
      let userHash = String(body?.user_hash || "").trim();
      const rawTgUserId = String(body?.tg_user_id ?? body?.telegram_id ?? "").trim();
      if (!userHash && rawTgUserId) {
        userHash = await tpV1ComputeUserHash(env, rawTgUserId);
      }
      if (!userHash || !tpV1IsValidSafeId(userHash)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "USER_HASH_OR_TELEGRAM_ID_REQUIRED" },
          400
        );
      }
      if (typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
      }
      const now = Date.now();
      const stmts = [
        rawDb
          .prepare(
            "UPDATE user_devices SET revoked_at = ?1, revoked_by_admin = 1 WHERE user_hash = ?2 AND revoked_at IS NULL"
          )
          .bind(now, userHash),
        rawDb.prepare("DELETE FROM key_envelopes WHERE user_hash = ?1").bind(userHash),
        rawDb.prepare("DELETE FROM curator_key_envelopes WHERE user_hash = ?1").bind(userHash),
        rawDb
          .prepare(
            "UPDATE pairing_sessions SET status = 'expired', wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', wrapped_byo_tg_api_b64u = '' WHERE (user_hash = ?1 OR device_id IN (SELECT device_id FROM user_devices WHERE user_hash = ?1) OR phone_device_id IN (SELECT device_id FROM user_devices WHERE user_hash = ?1)) AND status != 'expired'"
          )
          .bind(userHash),
        rawDb
          .prepare(
            "UPDATE welcome_envelopes SET status = 'revoked', envelope_b64u = '', claim_lock_until_ms = 0 WHERE claimed_by_device_id IN (SELECT device_id FROM user_devices WHERE user_hash = ?1) AND status = 'claimed_lock'"
          )
          .bind(userHash),
        rawDb
          .prepare(
            "UPDATE live_pairing_tickets SET status = 'expired', wrapped_welcome_b64u = '' WHERE (target_user_hash = ?1 OR device_id IN (SELECT device_id FROM user_devices WHERE user_hash = ?1)) AND status IN ('waiting', 'approved')"
          )
          .bind(userHash),
        rawDb.prepare("DELETE FROM active_delivery_chunks WHERE user_hash = ?1").bind(userHash),
        rawDb
          .prepare(
            "UPDATE guest_passes SET is_revoked = 1, wrapped_readonly_app_key_b64u = '' WHERE owner_user_hash = ?1 AND is_revoked = 0"
          )
          .bind(userHash),
      ];
      const logoutRes = await tpV1RunD1BatchWithRetry(rawDb, stmts);
      const loggedOutDevices = Number(logoutRes?.[0]?.meta?.changes || 0);
      if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
        tpV1InvalidateCatalogKeyVipCache(rawDb, userHash);
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        user_hash: userHash,
        logged_out_devices: loggedOutDevices,
        logged_out_at: now,
        banned_globally: false,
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
      if (typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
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
              "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash WHERE d.user_hash = ?1 AND d.device_id = ?2 AND d.revoked_at IS NULL AND u.status = 'active') AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?2) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = excluded.status, wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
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
      const grantResults = await d1BatchChunked(rawDb, stmts);
      let grantedCount = 0;
      for (const r of grantResults) {
        if (Number(r?.meta?.changes || 0) > 0) grantedCount += 1;
      }
      if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
        for (const item of envelopes) {
          const uh = String(item?.user_hash || "").trim();
          if (uh) tpV1InvalidateCatalogKeyVipCache(rawDb, uh);
        }
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        granted_count: grantedCount,
        skipped_revoked_or_inactive: stmts.length - grantedCount,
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
      if (typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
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
                "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) SELECT ?1, ?2, ?3, 'staged', ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash WHERE d.user_hash = ?1 AND d.device_id = ?2 AND d.revoked_at IS NULL AND u.status = 'active') AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?2) ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = 'staged', wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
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
        const stageResults = await d1BatchChunked(rawDb, stmts);
        let stagedCount = 0;
        for (const r of stageResults) {
          if (Number(r?.meta?.changes || 0) > 0) stagedCount += 1;
        }
        return tpV1JsonResponse(request, url, env, {
          ok: true,
          phase: "staged",
          key_version: targetKeyVersion,
          staged_count: stagedCount,
          skipped_revoked_or_inactive: stmts.length - stagedCount,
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
        // Atomarer 2-Phase-Commit: Bereinigung widerrufener Staged-Envelopes + Vollständigkeitsprüfung + monotoner system_meta-Switch + Aktivierung nur für aktive Geräte in EINER D1-Transaktion
        const rotTx = await tpV1RunD1BatchWithRetry(rawDb, [
          rawDb
            .prepare(
              "DELETE FROM key_envelopes WHERE key_version = ?1 AND status = 'staged' AND (NOT EXISTS (SELECT 1 FROM allowed_users u WHERE u.user_hash = key_envelopes.user_hash AND u.status = 'active') OR (key_envelopes.device_id != '*' AND (NOT EXISTS (SELECT 1 FROM user_devices d WHERE d.user_hash = key_envelopes.user_hash AND d.device_id = key_envelopes.device_id AND d.revoked_at IS NULL) OR EXISTS (SELECT 1 FROM device_revocations r WHERE r.device_id = key_envelopes.device_id))))"
            )
            .bind(targetKeyVersion),
          rawDb
            .prepare(
              "UPDATE system_meta SET current_key_version = ?1, min_write_key_version = MAX(min_write_key_version, ?2), updated_at = ?3 WHERE id = 1 AND current_key_version <= ?1 AND (?4 = 1 OR NOT EXISTS (SELECT 1 FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash WHERE u.status = 'active' AND d.revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM device_revocations r WHERE r.device_id = d.device_id) AND NOT EXISTS (SELECT 1 FROM key_envelopes k WHERE k.user_hash = d.user_hash AND (k.device_id = d.device_id OR k.device_id = '*') AND k.key_version = ?1)))"
            )
            .bind(targetKeyVersion, minWriteVersion, now, forceCommit),
          rawDb
            .prepare(
              "UPDATE key_envelopes SET status = 'active', updated_at = ?1 WHERE key_version = ?2 AND EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND current_key_version >= ?2) AND EXISTS (SELECT 1 FROM allowed_users u WHERE u.user_hash = key_envelopes.user_hash AND u.status = 'active') AND (key_envelopes.device_id = '*' OR (EXISTS (SELECT 1 FROM user_devices d WHERE d.user_hash = key_envelopes.user_hash AND d.device_id = key_envelopes.device_id AND d.revoked_at IS NULL) AND NOT EXISTS (SELECT 1 FROM device_revocations r WHERE r.device_id = key_envelopes.device_id)))"
            )
            .bind(now, targetKeyVersion),
        ]);

        if (Number(rotTx?.[1]?.meta?.changes ?? 0) !== 1) {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          const diagRow = await rawDb
            .prepare(
              "SELECT (SELECT current_key_version FROM system_meta WHERE id = 1) AS cur_kv, (SELECT COUNT(1) FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash WHERE u.status = 'active' AND d.revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM device_revocations r WHERE r.device_id = d.device_id) AND NOT EXISTS (SELECT 1 FROM key_envelopes k WHERE k.user_hash = d.user_hash AND (k.device_id = d.device_id OR k.device_id = '*') AND k.key_version = ?1)) AS missing_cnt"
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
        if (typeof tpV1InvalidateVaultMetaCache === "function") {
          tpV1InvalidateVaultMetaCache(rawDb);
        }
        if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
          tpV1InvalidateCatalogKeyVipCache(rawDb);
        }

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
                "SELECT job_id, source_channel_id, source_msg_id, target_channel_id, media_id, replicated_msg_id, status, fail_count, last_error, created_at, updated_at FROM replication_jobs ORDER BY created_at DESC LIMIT 100"
              )
              .all()
          : await rawDb
              .prepare(
                "SELECT job_id, source_channel_id, source_msg_id, target_channel_id, media_id, replicated_msg_id, status, fail_count, last_error, created_at, updated_at FROM replication_jobs WHERE status = ?1 ORDER BY created_at ASC LIMIT 100"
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
          .prepare("SELECT bot_username FROM delivery_bots WHERE mode = 'federated_peer' AND zone != 'custom_webhook' AND COALESCE(owner_chat_id, '') = '' AND is_active = 1 LIMIT 10")
          .all();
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
          "SELECT bot_id, bot_username, zone, mode, peer_origin, accessible_channels_json, is_active, health_status, flood_until, fail_count, last_used_at, created_at, updated_at FROM delivery_bots WHERE zone != 'custom_webhook' AND COALESCE(owner_chat_id, '') = '' ORDER BY zone ASC, bot_id ASC"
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
      if (zone.toLowerCase() === "custom_webhook") {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "CUSTOM_WEBHOOK_ZONE_RESERVED" }, 400);
      }
      let encryptedTokenB64u = "";
      if (rawToken) {
        encryptedTokenB64u = await tpV15EncryptBotTokenAtRest(env, botId, rawToken);
      }
      // Enforce MAX_BOTS_PER_STORAGE_CHANNEL = 5 to prevent Telegram BOTS_TOO_MUCH (20-bot group cap)
      if (isActive === 1 && channels.length > 0) {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const existingBots = await rawDb
          .prepare("SELECT bot_id, accessible_channels_json FROM delivery_bots WHERE is_active = 1 AND zone != 'custom_webhook' AND COALESCE(owner_chat_id, '') = '' AND bot_id != ?1")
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
            } else {
              console.warn(
                "[admin/delivery-bots] non-array accessible_channels_json for bot:",
                String(row.bot_id || "")
              );
            }
          } catch (err) {
            console.warn(
              "[admin/delivery-bots] malformed accessible_channels_json for bot:",
              String(row.bot_id || ""),
              String(err?.message || err || "")
            );
          }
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
            "INSERT INTO delivery_bots (bot_id, bot_username, zone, mode, encrypted_token_b64u, peer_origin, accessible_channels_json, is_active, health_status, flood_until, fail_count, last_used_at, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'healthy', ?9, 0, 0, ?10, ?11) ON CONFLICT(bot_id) DO UPDATE SET bot_username = excluded.bot_username, zone = excluded.zone, mode = excluded.mode, encrypted_token_b64u = CASE WHEN excluded.encrypted_token_b64u != '' THEN excluded.encrypted_token_b64u ELSE delivery_bots.encrypted_token_b64u END, peer_origin = excluded.peer_origin, accessible_channels_json = excluded.accessible_channels_json, is_active = excluded.is_active, flood_until = excluded.flood_until, updated_at = excluded.updated_at WHERE delivery_bots.zone != 'custom_webhook' AND COALESCE(delivery_bots.owner_chat_id, '') = ''"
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
      if (typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
      }
      const now = Date.now();
      const curatorGrantRes = await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "INSERT INTO curator_key_envelopes (user_hash, device_id, wrapped_ingest_priv_b64u, created_at, updated_at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM user_devices d JOIN allowed_users u ON u.user_hash = d.user_hash WHERE d.user_hash = ?1 AND d.device_id = ?2 AND d.revoked_at IS NULL AND u.status = 'active' AND u.role IN ('admin', 'trusted')) AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?2) ON CONFLICT(user_hash, device_id) DO UPDATE SET wrapped_ingest_priv_b64u = excluded.wrapped_ingest_priv_b64u, updated_at = excluded.updated_at"
          )
          .bind(targetUserHash, targetDeviceId, wrappedPriv, now, now),
      ]);
      if (Number(curatorGrantRes?.[0]?.meta?.changes ?? 0) !== 1) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "CURATOR_TARGET_NOT_ELIGIBLE" },
          403
        );
      }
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
      allowed_users: ["user_hash", "role", "status", "is_vip", "started_bots_mask", "created_at", "updated_at"],
      user_devices: ["user_hash", "device_id", "platform", "device_name", "device_pubkey_b64u", "enc_pub_key", "enc_key_sig_b64u", "reg_mac_b64u", "wrapped_user_key_b64u", "delivery_tg_hash", "device_tier", "revoked_by_admin", "revoked_at", "last_seen_at", "created_at"],
      device_revocations: ["device_id", "user_hash", "revoked_by_seq", "revoked_at"],
      key_envelopes: ["user_hash", "device_id", "key_version", "status", "wrapped_app_key_b64u", "updated_at", "created_at"],
      storage_channels: ["channel_id", "role", "zone", "account_slot", "dc_id", "msg_count", "is_writable", "is_active", "health_status", "fail_count", "created_at"],
      media_catalog: ["media_id", "tmdb_id", "media_type", "revision_id", "key_version", "is_deleted", "deleted_at", "encrypted_meta_b64u", "updated_at"],
      media_sources: ["media_id", "tmdb_id", "season", "episode", "revision_id", "key_version", "is_deleted", "deleted_at", "encrypted_sources_b64u", "updated_at"],
      watch_progress: ["user_hash", "profile_id", "media_id", "season", "episode", "revision_id", "key_version", "encrypted_state_b64u", "updated_at"],
      watchlist: ["user_hash", "profile_id", "media_id", "revision_id", "key_version", "is_deleted", "encrypted_item_b64u", "updated_at"],
      user_profiles: ["user_hash", "profile_id", "key_version", "is_deleted", "encrypted_profile_b64u", "updated_at"],
      guest_passes: ["pass_id", "owner_user_hash", "token_hash", "device_id", "delivery_tg_hash", "label", "wrapped_readonly_app_key_b64u", "is_revoked", "expires_at", "created_at"],
      media_wishes: ["wish_id", "user_hash", "key_version", "status", "encrypted_wish_b64u", "created_at", "updated_at"],
      user_state_revisions: ["user_hash", "profile_id", "head_revision_id", "updated_at"],
      active_stream_chunks: ["source_id", "chunk_index", "channel_id", "bot_api_message_id", "tdlib_message_id", "byte_offset", "byte_size", "sha256", "created_at"],
      slabs: ["slab_id", "role", "channel_id", "bot_api_message_id", "tdlib_message_id", "byte_size", "slab_root_hex", "key_version", "active_slots", "stripe_id", "stripe_pos", "updated_at", "created_at"],
      community_ingest_queue: ["id", "airlock_chat_id", "airlock_msg_id", "msg_kind", "sealed_meta_b64u", "status", "target_replicas", "replicated_refs_json", "fail_count", "last_error", "created_at", "updated_at"],
      delivery_bots: ["bot_id", "bot_username", "zone", "mode", "encrypted_token_b64u", "peer_origin", "accessible_channels_json", "owner_chat_id", "is_active", "health_status", "flood_until", "fail_count", "last_used_at", "created_at", "updated_at"],
      curator_key_envelopes: ["user_hash", "device_id", "wrapped_ingest_priv_b64u", "created_at", "updated_at"],
      mirror_proposals: ["proposal_id", "submitter_user_hash", "submitter_device_id", "submitter_role", "kind", "media_id", "season", "episode", "encrypted_proposal_b64u", "device_sig_b64u", "status", "created_at", "updated_at"],
      replication_jobs: ["job_id", "source_channel_id", "source_msg_id", "target_channel_id", "media_id", "replicated_msg_id", "status", "fail_count", "last_error", "created_at", "updated_at"],
      invite_tokens: ["token_hash", "label", "max_uses", "used_count", "is_revoked", "expires_at", "created_at"],
      welcome_envelopes: ["invite_id", "claim_token_hash_b64u", "envelope_b64u", "role", "device_tier", "label_hint_enc", "target_user_hash", "strict_target", "claimed_by_device_id", "claim_lock_until_ms", "failed_attempts", "expires_at_ms", "created_at_ms", "status"],
      recovery_vaults: ["user_hash", "part_a_b64u", "vault_envelope_b64u", "escrow_user_key_b64u", "pin_token_hash_b64u", "pin_failed_attempts", "updated_at_ms"],
      club_cards: ["card_id", "user_hash", "claim_token_hash_b64u", "envelope_b64u", "device_tier", "failed_attempts", "status", "created_at_ms", "last_used_at_ms", "expires_at_ms", "max_claims", "claims_count", "require_telegram"],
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

    if (typeof handleTeleportV20AdminCommunityRequest === "function") {
      const v20AdminResp = await handleTeleportV20AdminCommunityRequest(request, url, env, rawDb, method, pathname, body);
      if (v20AdminResp) return v20AdminResp;
    }

    if (typeof handleTeleportK2AdminRequest === "function") {
      const k2AdminResp = await handleTeleportK2AdminRequest(request, url, env, rawDb, method, pathname, body);
      if (k2AdminResp) return k2AdminResp;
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
      if (table === "device_revocations" && typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
      }
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const infoRes = await rawDb.prepare(`PRAGMA table_info(${table})`).all();
      const existingCols = new Set(
        (Array.isArray(infoRes?.results) ? infoRes.results : [])
          .map((r) => String(r?.name || ""))
          .filter(Boolean)
      );
      const selectCols = allowedCols.filter((c) => existingCols.has(c));
      if (existingCols.size === 0 || selectCols.length === 0) {
        return tpV1JsonResponse(request, url, env, {
          ok: true,
          table,
          rows: [],
          next_cursor: cursor,
          has_more: false,
        });
      }
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const qRes = await rawDb
        .prepare(`SELECT rowid AS _rowid, ${selectCols.join(", ")} FROM ${table} WHERE rowid > ?1 ORDER BY rowid ASC LIMIT ?2`)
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
      if (table === "device_revocations" && typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
      }
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const infoRes = await rawDb.prepare(`PRAGMA table_info(${table})`).all();
      const existingCols = new Set(
        (Array.isArray(infoRes?.results) ? infoRes.results : [])
          .map((r) => String(r?.name || ""))
          .filter(Boolean)
      );
      if (existingCols.size === 0) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "VAULT_TABLE_MISSING" }, 400);
      }
      const allowedSet = new Set(allowedCols.filter((c) => existingCols.has(c)));
      const isConflictProtected =
        table === "watch_progress" ||
        table === "watchlist" ||
        table === "device_revocations";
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
        const sql = isConflictProtected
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
      if (table === "system_meta" && typeof tpV1InvalidateVaultMetaCache === "function") {
        tpV1InvalidateVaultMetaCache(rawDb);
      }
      if (table === "storage_channels" && typeof tpV1InvalidateStorageChannelsEmptyCache === "function") {
        tpV1InvalidateStorageChannelsEmptyCache(rawDb);
      }
      if (table === "device_revocations" && typeof tpV14InvalidateDeviceRevocationCache === "function") {
        tpV14InvalidateDeviceRevocationCache();
      }
      if ((table === "allowed_users" || table === "key_envelopes") && typeof tpV1InvalidateCatalogKeyVipCache === "function") {
        tpV1InvalidateCatalogKeyVipCache(rawDb);
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        table,
        protected_mode: isConflictProtected ? "ON CONFLICT DO NOTHING" : "INSERT OR REPLACE",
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
      if (typeof tpV1InvalidateVaultMetaCache === "function") {
        tpV1InvalidateVaultMetaCache(rawDb);
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        beacon_chat_id: cleanBeacon,
      });
    }

    // Encrypted 0-D1 Catalog Snapshot Upload to Cloudflare KV (POST /api/v1/admin/catalog/snapshot)
    // Zero-Knowledge: accepts only 0x02 AES-256-GCM ciphertext envelopes & non-sensitive manifest metadata.
    if (method === "POST" && pathname === "/api/v1/admin/catalog/snapshot") {
      const kvBinding =
        env?.MOVIE_SAVED && typeof env.MOVIE_SAVED.put === "function"
          ? env.MOVIE_SAVED
          : null;
      if (!kvBinding) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "SNAPSHOT_KV_NOT_BOUND" },
          503
        );
      }
      const snapKind = String(body?.kind || "").trim().toLowerCase();
      const SNAP_PART_RE = /^tp-snap-\d{4}\.bin$/;
      const SNAP_MANIFEST_KV_ENTRY = "tp_catalog_snapshot_v1:manifest";

      if (snapKind === "part") {
        const partFile = String(body?.file || "").trim();
        const envelopeB64u = String(body?.envelope_b64u || "").trim();
        if (!SNAP_PART_RE.test(partFile)) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "INVALID_SNAPSHOT_PART_NAME" },
            400
          );
        }
        if (
          !envelopeB64u ||
          envelopeB64u.length < 80 ||
          !/^[A-Za-z0-9_-]+$/.test(envelopeB64u)
        ) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "INVALID_SNAPSHOT_ENVELOPE" },
            400
          );
        }
        // Verify 0x02 GCM envelope magic byte (Zero-Knowledge guard: reject plaintext JSON)
        let firstByte = -1;
        try {
          const headBytes = tpV1B64uToBytes(envelopeB64u.slice(0, 8));
          firstByte = headBytes.length > 0 ? headBytes[0] : -1;
        } catch {
          firstByte = -1;
        }
        if (firstByte !== 0x02) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "SNAPSHOT_ENVELOPE_MUST_BE_0X02" },
            400
          );
        }
        const computedSha = await tpV1Sha256Hex(envelopeB64u);
        const expectedSha = String(body?.sha256 || "").trim().toLowerCase();
        if (expectedSha && (!/^[0-9a-f]{64}$/.test(expectedSha) || expectedSha !== computedSha)) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "SNAPSHOT_SHA256_MISMATCH" },
            400
          );
        }
        const kvPartKey = `tp_catalog_snapshot_v1:part:${partFile}`;
        let skippedUnchanged = false;
        if (typeof kvBinding.getWithMetadata === "function") {
          try {
            const existing = await kvBinding.getWithMetadata(kvPartKey, { type: "text" });
            if (existing?.value && existing?.metadata?.sha256 === computedSha) {
              skippedUnchanged = true;
            }
          } catch {}
        }
        if (!skippedUnchanged) {
          await kvBinding.put(kvPartKey, envelopeB64u, { metadata: { sha256: computedSha } });
          try {
            globalThis.__tpV1KvSnapPartCache?.delete(kvBinding);
          } catch {}
        }
        return tpV1JsonResponse(request, url, env, {
          ok: true,
          kind: "part",
          file: partFile,
          bytes: envelopeB64u.length,
          sha256: computedSha,
          ...(skippedUnchanged ? { kv_write_skipped: true } : {}),
        });
      }

      if (snapKind === "manifest") {
        const rawManifest = body?.manifest;
        if (!rawManifest || typeof rawManifest !== "object") {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "INVALID_SNAPSHOT_MANIFEST" },
            400
          );
        }
        const hasSchema1 = Number(rawManifest.schema) === 1;
        const hasVersion1 = Number(rawManifest.version) === 1;
        const keyVersion = Number(rawManifest.key_version);
        const hasSnapRev =
          rawManifest.snapshot_rev !== undefined && rawManifest.snapshot_rev !== null;
        const hasSnapRevId =
          rawManifest.snapshot_revision_id !== undefined &&
          rawManifest.snapshot_revision_id !== null;
        if (
          hasSnapRev &&
          hasSnapRevId &&
          Number(rawManifest.snapshot_rev) !== Number(rawManifest.snapshot_revision_id)
        ) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "INVALID_SNAPSHOT_MANIFEST_FIELDS" },
            400
          );
        }
        const snapshotRevisionId = Number(
          rawManifest.snapshot_rev ?? rawManifest.snapshot_revision_id
        );
        const hasTotalItems =
          rawManifest.total_items !== undefined && rawManifest.total_items !== null;
        const totalItems = hasTotalItems ? Number(rawManifest.total_items) : 0;
        const hasCreatedAtMs =
          rawManifest.created_at_ms !== undefined && rawManifest.created_at_ms !== null;
        const createdAtMs = hasCreatedAtMs ? Number(rawManifest.created_at_ms) : undefined;
        const dbEpochId = String(rawManifest.db_epoch_id || "").trim();
        const chunkPrefix = String(rawManifest.chunk_prefix || "").trim();
        const adminSigB64u = String(rawManifest.admin_sig_b64u || "").trim();
        if (
          (rawManifest.chunks !== undefined && !Array.isArray(rawManifest.chunks)) ||
          (rawManifest.parts !== undefined && !Array.isArray(rawManifest.parts))
        ) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "INVALID_SNAPSHOT_MANIFEST_FIELDS" },
            400
          );
        }
        const rawChunks = Array.isArray(rawManifest.chunks) ? rawManifest.chunks : [];
        const rawParts = Array.isArray(rawManifest.parts) ? rawManifest.parts : [];
        const entries = rawChunks.length > 0 ? rawChunks : rawParts;
        const envelopeVer = String(rawManifest.envelope_version || "0x02");

        if (!adminSigB64u) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "SNAPSHOT_MANIFEST_SIGNATURE_REQUIRED" },
            400
          );
        }

        if (
          (!hasSchema1 && !hasVersion1) ||
          (!hasSchema1 && envelopeVer !== "0x02") ||
          !Number.isSafeInteger(keyVersion) ||
          keyVersion < 1 ||
          !Number.isSafeInteger(snapshotRevisionId) ||
          snapshotRevisionId < 1 ||
          (hasTotalItems && (!Number.isSafeInteger(totalItems) || totalItems < 0)) ||
          (hasCreatedAtMs && (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0)) ||
          dbEpochId.length > 128 ||
          /[\x00-\x1f\x7f]/.test(dbEpochId) ||
          !/^s\/[0-9a-f]{32}\/$/.test(chunkPrefix) ||
          !/^[A-Za-z0-9_-]{86}$/.test(adminSigB64u) ||
          entries.length === 0 ||
          entries.length > 100
        ) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "INVALID_SNAPSHOT_MANIFEST_FIELDS" },
            400
          );
        }

        const hexToB64u = (hexStr) => {
          const out = new Uint8Array(32);
          for (let i = 0; i < 32; i++) {
            out[i] = parseInt(hexStr.slice(i * 2, i * 2 + 2), 16);
          }
          return tpV1BytesToB64u(out);
        };
        const b64uToHex = (b64uStr) => {
          const raw = tpV1B64uToBytes(b64uStr);
          if (raw.byteLength !== 32) return "";
          return tpV1BytesToHex(raw);
        };
        const parsePartEntry = (entry) => {
          const f = String(entry?.file || "").trim();
          const rawShaHex = String(entry?.sha256 || "").trim().toLowerCase();
          const rawShaB64u = String(entry?.sha256_b64u || "").trim();
          const bytes = Number(entry?.bytes || 0);
          const itemCount = Number(entry?.count ?? entry?.item_count ?? 0);
          const hasHex = /^[0-9a-f]{64}$/.test(rawShaHex);
          const hasB64u = /^[A-Za-z0-9_-]{43}$/.test(rawShaB64u);
          if (
            !SNAP_PART_RE.test(f) ||
            (!hasHex && !hasB64u) ||
            !Number.isSafeInteger(bytes) ||
            bytes <= 0 ||
            !Number.isSafeInteger(itemCount) ||
            itemCount < 0
          ) {
            return null;
          }
          const shaHex = hasHex ? rawShaHex : b64uToHex(rawShaB64u);
          const shaB64u = hasB64u ? rawShaB64u : hexToB64u(rawShaHex);
          if (!shaHex || !shaB64u || hexToB64u(shaHex) !== shaB64u) {
            return null;
          }
          return { file: f, sha256: shaHex, sha256_b64u: shaB64u, bytes, item_count: itemCount };
        };

        const seenFiles = new Set();
        const cleanChunks = [];
        const cleanParts = [];
        for (const entry of entries) {
          const parsedEntry = parsePartEntry(entry);
          if (!parsedEntry || seenFiles.has(parsedEntry.file)) {
            return tpV1JsonResponse(
              request,
              url,
              env,
              { ok: false, error: "INVALID_SNAPSHOT_MANIFEST_PART" },
              400
            );
          }
          seenFiles.add(parsedEntry.file);
          cleanChunks.push({
            file: parsedEntry.file,
            sha256_b64u: parsedEntry.sha256_b64u,
            bytes: parsedEntry.bytes,
            count: parsedEntry.item_count,
          });
          cleanParts.push({
            file: parsedEntry.file,
            sha256: parsedEntry.sha256,
            sha256_b64u: parsedEntry.sha256_b64u,
            bytes: parsedEntry.bytes,
            item_count: parsedEntry.item_count,
          });
        }

        // Enforce strict chunks <-> parts consistency when both arrays are supplied
        if (rawChunks.length > 0 && rawParts.length > 0) {
          if (rawChunks.length !== rawParts.length) {
            return tpV1JsonResponse(
              request,
              url,
              env,
              { ok: false, error: "SNAPSHOT_MANIFEST_CHUNKS_PARTS_MISMATCH" },
              400
            );
          }
          for (let idx = 0; idx < rawParts.length; idx++) {
            const pNorm = parsePartEntry(rawParts[idx]);
            const cNorm = cleanParts[idx];
            if (
              !pNorm ||
              pNorm.file !== cNorm.file ||
              pNorm.sha256 !== cNorm.sha256 ||
              pNorm.sha256_b64u !== cNorm.sha256_b64u ||
              pNorm.bytes !== cNorm.bytes ||
              pNorm.item_count !== cNorm.item_count
            ) {
              return tpV1JsonResponse(
                request,
                url,
                env,
                { ok: false, error: "SNAPSHOT_MANIFEST_CHUNKS_PARTS_MISMATCH" },
                400
              );
            }
          }
        }

        // Mandatory canonical Ed25519 signature verification (bit-identical to verifyR2SnapshotManifest)
        const adminPub = tpV1NormalizeAdminPubKeyB64u(
          env?.ADMIN_ED25519_PUBLIC_KEY || env?.TELEPORT_ADMIN_PUBKEY || ""
        );
        if (!adminPub || typeof tpV14VerifyEd25519StrictB64u !== "function") {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "ADMIN_SIGNATURE_VERIFIER_UNAVAILABLE" },
            503
          );
        }
        {
          const encLenField = (val) => {
            const utf8 = tpV1Utf8Bytes(String(val));
            const out = new Uint8Array(4 + utf8.byteLength);
            new DataView(out.buffer).setUint32(0, utf8.byteLength, false);
            out.set(utf8, 4);
            return out;
          };
          const segs = [
            tpV1Utf8Bytes("teleport:v1:sig:r2-snap-manifest:"),
            encLenField("1"),
            encLenField(String(snapshotRevisionId)),
            encLenField(String(keyVersion)),
            encLenField(chunkPrefix),
            encLenField(dbEpochId),
            encLenField(hasTotalItems ? String(Math.floor(totalItems)) : ""),
            encLenField(hasCreatedAtMs ? String(createdAtMs) : ""),
            encLenField(String(cleanChunks.length)),
          ];
          for (const ch of cleanChunks) {
            segs.push(
              encLenField(ch.file),
              encLenField(ch.sha256_b64u),
              encLenField(String(ch.bytes)),
              encLenField(String(ch.count))
            );
          }
          const totalLen = segs.reduce((acc, s) => acc + s.byteLength, 0);
          const signingBytes = new Uint8Array(totalLen);
          let off = 0;
          for (const s of segs) {
            signingBytes.set(s, off);
            off += s.byteLength;
          }
          const sigOk = await tpV14VerifyEd25519StrictB64u(adminPub, signingBytes, adminSigB64u);
          if (!sigOk) {
            return tpV1JsonResponse(
              request,
              url,
              env,
              { ok: false, error: "INVALID_SNAPSHOT_MANIFEST_SIGNATURE" },
              400
            );
          }
        }

        // Anti-Rollback per db_epoch_id against previous KV manifest (fail closed on KV read/parse errors)
        let prevRaw;
        try {
          prevRaw = await kvBinding.get(SNAP_MANIFEST_KV_ENTRY);
        } catch (_prevReadErr) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "SNAPSHOT_KV_UNAVAILABLE" },
            503
          );
        }
        if (prevRaw) {
          let prevManifest;
          try {
            prevManifest = JSON.parse(prevRaw);
          } catch (_prevParseErr) {
            return tpV1JsonResponse(
              request,
              url,
              env,
              { ok: false, error: "SNAPSHOT_KV_CORRUPT" },
              503
            );
          }
          const prevRev = Number(
            prevManifest?.snapshot_rev ?? prevManifest?.snapshot_revision_id ?? 0
          );
          const prevEpoch = String(prevManifest?.db_epoch_id || "").trim();
          if (
            Number.isSafeInteger(prevRev) &&
            prevRev > 0 &&
            prevEpoch === dbEpochId &&
            snapshotRevisionId < prevRev
          ) {
            return tpV1JsonResponse(
              request,
              url,
              env,
              {
                ok: false,
                error: "SNAPSHOT_REVISION_ROLLBACK",
                current_snapshot_rev: prevRev,
                requested_snapshot_rev: snapshotRevisionId,
                db_epoch_id: dbEpochId,
              },
              409
            );
          }
        }

        const cleanManifest = {
          schema: 1,
          version: 1,
          envelope_version: "0x02",
          generated_at: String(rawManifest.generated_at || new Date().toISOString()),
          uploaded_at: new Date().toISOString(),
          key_version: keyVersion,
          snapshot_rev: snapshotRevisionId,
          snapshot_revision_id: snapshotRevisionId,
          chunk_prefix: chunkPrefix,
          db_epoch_id: dbEpochId,
          ...(hasTotalItems ? { total_items: Math.max(0, Math.floor(totalItems)) } : {}),
          ...(hasCreatedAtMs ? { created_at_ms: createdAtMs } : {}),
          chunks: cleanChunks,
          parts: cleanParts,
          admin_sig_b64u: adminSigB64u,
        };
        const nextPartFiles = new Set();
        for (const p of cleanParts) {
          const f = String(p?.file || "").trim();
          if (SNAP_PART_RE.test(f)) nextPartFiles.add(f);
        }
        for (const c of cleanChunks) {
          const f = String(c?.file || "").trim();
          if (SNAP_PART_RE.test(f)) nextPartFiles.add(f);
        }
        let prevPartFiles = new Set();
        try {
          if (prevRaw) {
            const prevManifest = JSON.parse(prevRaw);
            if (Array.isArray(prevManifest?.parts)) {
              for (const p of prevManifest.parts) {
                const f = String(p?.file || "").trim();
                if (SNAP_PART_RE.test(f)) prevPartFiles.add(f);
              }
            }
            if (Array.isArray(prevManifest?.chunks)) {
              for (const c of prevManifest.chunks) {
                const f = String(c?.file || "").trim();
                if (SNAP_PART_RE.test(f)) prevPartFiles.add(f);
              }
            }
          }
        } catch {
          prevPartFiles = new Set();
        }
        await kvBinding.put(SNAP_MANIFEST_KV_ENTRY, JSON.stringify(cleanManifest));
        try {
          globalThis.__tpV1KvSnapManifestCache?.delete(kvBinding);
          globalThis.__tpV1KvSnapPartCache?.delete(kvBinding);
          if (typeof caches !== "undefined" && caches?.default && typeof tpV1BuildEdgeCacheKey === "function") {
            const manifestEdgeKey = tpV1BuildEdgeCacheKey(url, "/kv-snap/v1/manifest");
            const delPromise = caches.default.delete(manifestEdgeKey).catch(() => false);
            if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(delPromise);
            else await delPromise;
          }
        } catch {}
        if (typeof kvBinding.delete === "function") {
          for (const oldFile of prevPartFiles) {
            if (!nextPartFiles.has(oldFile)) {
              try {
                await kvBinding.delete(`tp_catalog_snapshot_v1:part:${oldFile}`);
              } catch {
                // ignore orphaned delete error
              }
            }
          }
        }
        if (typeof tpV1InvalidateCatalogHeadCache === "function") {
          tpV1InvalidateCatalogHeadCache();
        }
        if (typeof tpV1PublishCatalogHeadToKv === "function") {
          await tpV1PublishCatalogHeadToKv(
            env,
            {
              db_epoch_id: dbEpochId,
              snapshot_rev: snapshotRevisionId,
              catalog_head_rev: snapshotRevisionId,
              current_key_version: keyVersion,
              ...(hasTotalItems ? { catalog_total: Math.max(0, Math.floor(totalItems)) } : {}),
            },
            url,
            ctx
          );
        }
        return tpV1JsonResponse(request, url, env, {
          ok: true,
          kind: "manifest",
          snapshot_rev: snapshotRevisionId,
          snapshot_revision_id: snapshotRevisionId,
          parts_count: cleanParts.length,
          chunks_count: cleanChunks.length,
          signed: true,
        });
      }

      if (snapKind === "delete") {
        let deletedParts = 0;
        try {
          const prevRaw = await kvBinding.get(SNAP_MANIFEST_KV_ENTRY);
          if (prevRaw) {
            const prevManifest = JSON.parse(prevRaw);
            const prevFiles = new Set();
            if (Array.isArray(prevManifest?.parts)) {
              for (const p of prevManifest.parts) {
                const f = String(p?.file || "").trim();
                if (SNAP_PART_RE.test(f)) prevFiles.add(f);
              }
            }
            if (Array.isArray(prevManifest?.chunks)) {
              for (const c of prevManifest.chunks) {
                const f = String(c?.file || "").trim();
                if (SNAP_PART_RE.test(f)) prevFiles.add(f);
              }
            }
            for (const f of prevFiles) {
              if (typeof kvBinding.delete === "function") {
                await kvBinding.delete(`tp_catalog_snapshot_v1:part:${f}`);
                deletedParts += 1;
              }
            }
          }
        } catch {
          // ignore malformed previous manifest
        }
        if (typeof kvBinding.delete === "function") {
          await kvBinding.delete(SNAP_MANIFEST_KV_ENTRY);
        }
        try {
          globalThis.__tpV1KvSnapManifestCache?.delete(kvBinding);
          globalThis.__tpV1KvSnapPartCache?.delete(kvBinding);
          globalThis.__tpV1KvHeadRamCache?.delete(kvBinding);
          if (typeof caches !== "undefined" && caches?.default && typeof tpV1BuildEdgeCacheKey === "function") {
            const manifestEdgeKey = tpV1BuildEdgeCacheKey(url, "/kv-snap/v1/manifest");
            const headEdgeKey = tpV1BuildEdgeCacheKey(url, "/kv-head/v1");
            const delPromise = Promise.all([
              caches.default.delete(manifestEdgeKey).catch(() => false),
              caches.default.delete(headEdgeKey).catch(() => false),
            ]);
            if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(delPromise);
            else await delPromise;
          }
        } catch {}
        if (typeof tpV1InvalidateCatalogHeadCache === "function") {
          tpV1InvalidateCatalogHeadCache();
        }
        return tpV1JsonResponse(request, url, env, {
          ok: true,
          kind: "delete",
          deleted_parts: deletedParts,
        });
      }

      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_SNAPSHOT_ACTION" },
        400
      );
    }

    // Zero-Knowledge Asymmetric X25519 Telegram D1 Backup Config (0 D1 writes; stored in KV)
    if (
      (method === "GET" || method === "POST") &&
      pathname === "/api/v1/admin/backup/telegram-config"
    ) {
      const kvBinding =
        env?.MOVIE_SAVED && typeof env.MOVIE_SAVED.get === "function" ? env.MOVIE_SAVED : null;
      if (!kvBinding) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "KV_NAMESPACE_REQUIRED" },
          503
        );
      }
      const KV_BACKUP_CFG_KEY = "tp_tg_backup_cfg_v1";
      let existingCfg = {};
      try {
        const raw = await kvBinding.get(KV_BACKUP_CFG_KEY);
        if (raw) existingCfg = JSON.parse(raw) || {};
      } catch {
        existingCfg = {};
      }
      if (method === "GET") {
        return tpV1JsonResponse(request, url, env, {
          ok: true,
          config: {
            enabled: Boolean(existingCfg.enabled),
            cron_enabled: Boolean(existingCfg.cron_enabled),
            backup_chat_id: String(existingCfg.backup_chat_id || ""),
            backup_x25519_pub_b64u: String(
              existingCfg.backup_x25519_pub_b64u ||
                env?.BACKUP_X25519_PUBLIC_KEY ||
                env?.INGEST_X25519_PUBLIC_KEY ||
                ""
            ),
            last_backup_rev: Number(existingCfg.last_backup_rev || 0),
            last_backup_at: Number(existingCfg.last_backup_at || 0),
            last_backup_parts: Number(existingCfg.last_backup_parts || 0),
            last_backup_sha16: String(existingCfg.last_backup_sha16 || ""),
          },
        });
      }
      const enabled = body?.enabled === undefined ? Boolean(existingCfg.enabled) : Boolean(body.enabled);
      const cronEnabled =
        body?.cron_enabled === undefined ? Boolean(existingCfg.cron_enabled) : Boolean(body.cron_enabled);
      const rawChat =
        body?.backup_chat_id === undefined
          ? String(existingCfg.backup_chat_id || "")
          : String(body.backup_chat_id || "").trim();
      const backupChatId = rawChat ? tpV1NormalizeStorageChannelId(rawChat) || rawChat : "";
      if (backupChatId && !/^-100\d{6,16}$|^-\d{6,16}$/.test(backupChatId)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_BACKUP_CHAT_ID", detail: "Private Channel/Group ID (-100...) required." },
          400
        );
      }
      const rawPub =
        body?.backup_x25519_pub_b64u === undefined
          ? String(existingCfg.backup_x25519_pub_b64u || "")
          : String(body.backup_x25519_pub_b64u || "").trim();
      const effectivePub =
        rawPub || String(env?.BACKUP_X25519_PUBLIC_KEY || env?.INGEST_X25519_PUBLIC_KEY || "").trim();
      const isPubValid =
        !effectivePub ||
        (typeof tpV14IsValidRawX25519PubKeyB64u === "function"
          ? tpV14IsValidRawX25519PubKeyB64u(effectivePub)
          : tpV1IsValidX25519PubKeyB64u(effectivePub));
      if (!isPubValid) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_BACKUP_X25519_PUBLIC_KEY" },
          400
        );
      }
      if ((enabled || cronEnabled) && (!backupChatId || !effectivePub)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: "BACKUP_CHAT_AND_X25519_PUBKEY_REQUIRED",
            detail: "Zero-Knowledge Telegram D1 Backup requires both a private backup channel ID and an X25519 public key.",
          },
          400
        );
      }
      const nextCfg = {
        enabled,
        cron_enabled: enabled && cronEnabled,
        backup_chat_id: backupChatId,
        backup_x25519_pub_b64u: rawPub,
        last_backup_rev: Number(existingCfg.last_backup_rev || 0),
        last_backup_at: Number(existingCfg.last_backup_at || 0),
        last_backup_parts: Number(existingCfg.last_backup_parts || 0),
        last_backup_sha16: String(existingCfg.last_backup_sha16 || ""),
        updated_at: Date.now(),
      };
      if (typeof kvBinding.put === "function") {
        await kvBinding.put(KV_BACKUP_CFG_KEY, JSON.stringify(nextCfg));
      }
      return tpV1JsonResponse(request, url, env, { ok: true, config: nextCfg });
    }

    // Manual Zero-Knowledge Encrypted D1 Backup to Telegram (opaque tp_bk_<hex>.bin, zero plaintext)
    if (method === "POST" && pathname === "/api/v1/admin/backup/telegram-now") {
      if (typeof tpV15RunTelegramZeroKnowledgeBackup !== "function") {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TELEGRAM_BACKUP_ENGINE_UNAVAILABLE" },
          503
        );
      }
      const overrideCfg = {
        ...(body?.backup_chat_id ? { backup_chat_id: String(body.backup_chat_id).trim() } : {}),
        ...(body?.backup_x25519_pub_b64u
          ? { backup_x25519_pub_b64u: String(body.backup_x25519_pub_b64u).trim() }
          : {}),
        force: true,
      };
      const bkRes = await tpV15RunTelegramZeroKnowledgeBackup(
        rawDb,
        env,
        TP_V15_VAULT_EXPORT_TABLES,
        overrideCfg
      );
      if (!bkRes.ok) {
        return tpV1JsonResponse(request, url, env, bkRes, bkRes.status || 400);
      }
      return tpV1JsonResponse(request, url, env, bkRes, 200);
    }
  }
