// @DEPARTMENT: 09-2-teleport-v20-community | TelePort V2.0 Household Profiles, Guest Passes & E2E Wishes
// Extracted from 09-0-teleport-v1-core.js for clean module hygiene (< 30 KB, zero CONTRACT.md changes).

async function handleTeleportV20AdminCommunityRequest(request, url, env, rawDb, method, pathname, body) {
  if (method === "GET" && pathname === "/api/v1/admin/wishes") {
    const filterStatus = String(url.searchParams.get("status") || "all").trim();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const res =
      filterStatus === "open" || filterStatus === "fulfilled" || filterStatus === "dismissed"
        ? await rawDb
            .prepare(
              "SELECT wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at FROM media_wishes WHERE status = ?1 ORDER BY created_at DESC LIMIT 200"
            )
            .bind(filterStatus)
            .all()
        : await rawDb
            .prepare(
              "SELECT wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at FROM media_wishes ORDER BY created_at DESC LIMIT 200"
            )
            .all();
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: true, wishes: Array.isArray(res?.results) ? res.results : [] },
      200,
      { "Cache-Control": "private, no-store" }
    );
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

  if (method === "GET" && pathname === "/api/v1/admin/guest-passes") {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const gpRes = await rawDb
      .prepare(
        "SELECT pass_id, owner_user_hash, device_id, label, is_revoked, expires_at, created_at FROM guest_passes ORDER BY created_at DESC LIMIT 100"
      )
      .all();
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: true, guest_passes: Array.isArray(gpRes?.results) ? gpRes.results : [] },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  if (method === "POST" && pathname === "/api/v1/admin/guest-passes/revoke") {
    const passId = String(body?.pass_id || "").trim();
    if (!tpV1IsValidSafeId(passId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PASS_ID" }, 400);
    }
    const revRes = await d1BatchChunked(rawDb, [
      rawDb
        .prepare(
          "UPDATE guest_passes SET is_revoked = 1, wrapped_readonly_app_key_b64u = '' WHERE pass_id = ?1"
        )
        .bind(passId),
    ]);
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      pass_id: passId,
      revoked: Number(revRes?.[0]?.meta?.changes ?? 0) > 0,
    });
  }

  return null;
}

async function handleTeleportV20CommunityRequest(request, url, env, _ctx, method, pathname) {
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
      return tpV1AuthRejectedResponse(request, url, env);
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
      return tpV1AuthRejectedResponse(request, url, env);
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
    const minWriteKeyVersion = Number(caller.min_write_key_version || 1);
    if (keyVersion < minWriteKeyVersion) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "KEY_VERSION_STALE",
          min_write_key_version: minWriteKeyVersion,
          current_key_version: Number(caller.current_key_version || minWriteKeyVersion),
        },
        409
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
            "INSERT INTO user_profiles (user_hash, profile_id, key_version, is_deleted, encrypted_profile_b64u, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?5) ON CONFLICT(user_hash, profile_id) DO UPDATE SET key_version = excluded.key_version, is_deleted = 1, encrypted_profile_b64u = excluded.encrypted_profile_b64u, updated_at = excluded.updated_at WHERE excluded.updated_at >= user_profiles.updated_at"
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
          "INSERT INTO user_profiles (user_hash, profile_id, key_version, is_deleted, encrypted_profile_b64u, updated_at) SELECT ?1, ?2, ?3, 0, ?4, ?5 WHERE (SELECT COUNT(1) FROM user_profiles WHERE user_hash = ?1 AND is_deleted = 0 AND profile_id != ?2) < 5 ON CONFLICT(user_hash, profile_id) DO UPDATE SET key_version = excluded.key_version, is_deleted = 0, encrypted_profile_b64u = excluded.encrypted_profile_b64u, updated_at = excluded.updated_at WHERE excluded.updated_at >= user_profiles.updated_at"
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
      return tpV1AuthRejectedResponse(request, url, env);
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
      return tpV1AuthRejectedResponse(request, url, env);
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
    const maxActiveGuestPasses = 10;
    const insGpRes = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO guest_passes (pass_id, owner_user_hash, token_hash, device_id, label, wrapped_readonly_app_key_b64u, is_revoked, expires_at, created_at) SELECT ?1, ?2, ?3, '', ?4, ?5, 0, ?6, ?7 WHERE (SELECT COUNT(1) FROM guest_passes WHERE owner_user_hash = ?2 AND is_revoked = 0 AND expires_at > ?7) < ?8"
        )
        .bind(
          passId,
          caller.user_hash,
          tokenHash,
          label,
          wrappedReadonlyAppKey,
          expiresAt,
          now,
          maxActiveGuestPasses
        ),
    ]);
    if (Number(insGpRes?.[0]?.meta?.changes ?? 0) !== 1) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "MAX_GUEST_PASSES_REACHED", max_active_passes: maxActiveGuestPasses },
        409
      );
    }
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
      return tpV1AuthRejectedResponse(request, url, env);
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
          "UPDATE guest_passes SET is_revoked = 1, wrapped_readonly_app_key_b64u = '' WHERE pass_id = ?1 AND owner_user_hash = ?2"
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
    const ipRl = tpV1CheckIpRateLimit(request, "guest_redeem_ip", 20, 60000);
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
    if (
      !passToken.startsWith("tpgp_") ||
      passToken.length < 20 ||
      !tpV1IsValidSafeId(deviceId) ||
      deviceId === "*"
    ) {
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
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const isGuestDevRevoked =
      typeof tpK2IsDeviceRevokedAny === "function"
        ? await tpK2IsDeviceRevokedAny(rawDb, deviceId)
        : typeof tpV14IsDeviceRevoked === "function"
          ? await tpV14IsDeviceRevoked(rawDb, deviceId)
          : false;
    if (isGuestDevRevoked) {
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
    const tokenHash = await tpV1Sha256Hex(passToken);
    const now = Date.now();
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const gpRow = await rawDb
      .prepare(
        "SELECT gp.pass_id, gp.owner_user_hash, gp.device_id, gp.label, gp.wrapped_readonly_app_key_b64u, gp.is_revoked, gp.expires_at, u.status AS owner_status FROM guest_passes gp LEFT JOIN allowed_users u ON u.user_hash = gp.owner_user_hash WHERE gp.token_hash = ?1"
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
    if (String(gpRow.owner_status || "") !== "active") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "GUEST_PASS_OWNER_REVOKED" },
        403
      );
    }
    const boundDeviceId = String(gpRow.device_id || "").trim();
    if (boundDeviceId && boundDeviceId !== deviceId) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "GUEST_PASS_BOUND_OTHER_DEVICE" },
        409
      );
    }
    if (!boundDeviceId) {
      const bindRes = await tpV1RunD1BatchWithRetry(rawDb, [
        rawDb
          .prepare(
            "UPDATE guest_passes SET device_id = ?1 WHERE pass_id = ?2 AND is_revoked = 0 AND expires_at > ?3 AND device_id = ''"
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
        return tpV1AuthRejectedResponse(request, url, env);
      }
      if (caller.is_guest) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_ACCESS_FORBIDDEN" }, 403);
      }
      if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: true, wishes: [] },
          200,
          { "Cache-Control": "private, no-store" }
        );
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
      const callerIsAdmin = Boolean(caller && caller.role === "admin");
      const rawWishes = Array.isArray(wishesRes?.results) ? wishesRes.results : [];
      const sanitizedWishes = rawWishes.map((w) => {
        if (!w || typeof w !== "object") return w;
        const out = {
          wish_id: w.wish_id,
          key_version: w.key_version,
          status: w.status,
          encrypted_wish_b64u: w.encrypted_wish_b64u,
          created_at: w.created_at,
          updated_at: w.updated_at,
          is_mine: Boolean(caller.user_hash && w.user_hash === caller.user_hash),
        };
        if (callerIsAdmin) {
          out.user_hash = w.user_hash;
        }
        return out;
      });
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: true, wishes: sanitizedWishes },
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
      return tpV1AuthRejectedResponse(request, url, env);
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
    const minWriteKeyVersion = Math.max(1, Number(caller.min_write_key_version || 1));
    if (keyVersion < minWriteKeyVersion) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "KEY_VERSION_STALE",
          min_write_key_version: minWriteKeyVersion,
          current_key_version: Number(caller.current_key_version || minWriteKeyVersion),
        },
        409
      );
    }
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 3600 * 1000;
    const rawWishId = String(body?.wish_id || "").trim();
    const wishId = rawWishId && tpV1IsValidSafeId(rawWishId) ? rawWishId : `w_${tpV1RandomHex(12)}`;

    const insRes = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO media_wishes (wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at) SELECT ?1, ?2, ?3, 'open', ?4, ?5, ?5 WHERE (SELECT COUNT(1) FROM media_wishes WHERE user_hash = ?2 AND status = 'open' AND created_at >= ?6) < 5 ON CONFLICT(wish_id) DO NOTHING"
        )
        .bind(wishId, caller.user_hash, keyVersion, encryptedWish, now, sevenDaysAgo),
    ]);
    if (Number(insRes?.[0]?.meta?.changes ?? 0) !== 1) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const existingWish = await rawDb
        .prepare(
          "SELECT wish_id, user_hash, key_version, status, created_at FROM media_wishes WHERE wish_id = ?1 LIMIT 1"
        )
        .bind(wishId)
        .first();
      if (existingWish) {
        if (String(existingWish.user_hash || "") === caller.user_hash) {
          return tpV1JsonResponse(request, url, env, {
            ok: true,
            wish_id: String(existingWish.wish_id),
            status: String(existingWish.status || "open"),
            key_version: Number(existingWish.key_version || keyVersion),
            created_at: Number(existingWish.created_at || now),
            idempotent: true,
          });
        }
        return tpV1JsonResponse(request, url, env, { ok: false, error: "WISH_ID_CONFLICT" }, 409);
      }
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

  return null;
}
