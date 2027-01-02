// @DEPARTMENT: 09-2-teleport-v20-community | TelePort V2.0 Household Profiles, Guest Passes & E2E Wishes
// Extracted from 09-0-teleport-v1-core.js for clean module hygiene (< 30 KB, zero CONTRACT.md changes).

const tpV20WishesCacheByDb = new WeakMap(); // rawDb -> Map<statusKey, { rows: Array, expiresAt: number }>
const TP_V20_WISHES_RAM_TTL_MS = 60000;

function tpV20GetWishesCacheMap(rawDb) {
  if (!rawDb) return null;
  let m = tpV20WishesCacheByDb.get(rawDb);
  if (!m) {
    m = new Map();
    tpV20WishesCacheByDb.set(rawDb, m);
  }
  return m;
}

function tpV20InvalidateWishesCache(rawDb) {
  if (!rawDb) return;
  const m = tpV20WishesCacheByDb.get(rawDb);
  if (m) m.clear();
}

// ============================================================================
// VIP Availability Watch Alerts (Cloudflare Worker Free & D1 Free Tier optimized)
// - Zero-Knowledge: stores only canonical media_id (m_<id>/tv_<id>), opaque user_hash,
//   and AES-256-GCM at-rest encrypted bot_chat_id_enc (NEVER plaintext chat_id or titles).
// - Zero idle D1 writes/reads: WeakMap watch-set cache (5 min TTL) skips non-matching
//   catalog batches with 0 D1 queries; per-user RAM cache + ETag/304 minimizes reads;
//   Cron drains max 6 Bot DMs/tick with exponential backoff & 1-row EXISTS fast probe.
// ============================================================================
const tpV20AlertWatchSetByDb = new WeakMap(); // rawDb -> { mediaIds: Set<string>, expiresAt: number }
const tpV20UserAlertsByDb = new WeakMap(); // rawDb -> Map<userHash, { rows: Array, expiresAt: number }>
const tpV20AlertsIdleUntilByDb = new WeakMap(); // rawDb -> timestamp until which Cron skips D1 EXISTS probe (cleared on availability flip)
const TP_V20_ALERT_WATCHSET_TTL_MS = 5 * 60 * 1000;
const TP_V20_USER_ALERTS_TTL_MS = 3 * 60 * 1000;
const TP_V20_ALERTS_CRON_IDLE_COOLDOWN_MS = 10 * 60 * 1000;
const TP_V20_MAX_ACTIVE_ALERTS_PER_USER = 100;
const TP_V20_ALERT_CHAT_AAD = "vip_watch_alerts.bot_chat_id";
const TP_V20_ALERT_BACKOFF_MS = [
  5 * 60 * 1000,
  15 * 60 * 1000,
  60 * 60 * 1000,
  4 * 60 * 60 * 1000,
  12 * 60 * 60 * 1000,
];

function tpV20NormalizeAlertMediaId(rawMediaId, rawTypeCode = "", rawTmdbId = 0) {
  const s = String(rawMediaId || "").trim();
  if (/^(m|tv)_[1-9]\d{0,9}$/.test(s)) return s;
  if (/^s_[1-9]\d{0,9}$/.test(s)) return `tv_${s.slice(2)}`;
  const tmdb = Number(rawTmdbId || 0);
  if (Number.isInteger(tmdb) && tmdb > 0 && tmdb <= 9999999999) {
    const tc = String(rawTypeCode || "").trim().toLowerCase();
    if (tc === "s" || tc === "tv" || tc === "series") return `tv_${tmdb}`;
    if (tc === "m" || tc === "movie") return `m_${tmdb}`;
  }
  return "";
}

function tpV20ParseAlertMediaId(mediaId) {
  const m = String(mediaId || "").match(/^(m|tv)_([1-9]\d{0,9})$/);
  if (!m) return null;
  return {
    mediaId: `${m[1]}_${m[2]}`,
    typeCode: m[1] === "tv" ? "s" : "m",
    isTv: m[1] === "tv",
    tmdbId: Number(m[2]),
  };
}

function tpV20GetUserAlertsCacheMap(rawDb) {
  if (!rawDb) return null;
  let m = tpV20UserAlertsByDb.get(rawDb);
  if (!m) {
    m = new Map();
    tpV20UserAlertsByDb.set(rawDb, m);
  }
  return m;
}

function tpV20InvalidateAlertCaches(rawDb, userHash = "") {
  if (!rawDb) return;
  tpV20AlertWatchSetByDb.delete(rawDb);
  tpV20AlertsIdleUntilByDb.delete(rawDb);
  const uMap = tpV20UserAlertsByDb.get(rawDb);
  if (uMap) {
    if (userHash) uMap.delete(String(userHash));
    else uMap.clear();
  }
}

async function tpV20GetActiveWatchedMediaSet(rawDb) {
  if (!rawDb) return new Set();
  const now = Date.now();
  const cached = tpV20AlertWatchSetByDb.get(rawDb);
  if (cached && cached.expiresAt > now) {
    return cached.mediaIds;
  }
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const res = await rawDb
      .prepare("SELECT DISTINCT media_id FROM vip_watch_alerts WHERE status = 'watching' LIMIT 5000")
      .all();
    const set = new Set();
    for (const row of Array.isArray(res?.results) ? res.results : []) {
      const mid = tpV20NormalizeAlertMediaId(row?.media_id);
      if (mid) set.add(mid);
    }
    tpV20AlertWatchSetByDb.set(rawDb, { mediaIds: set, expiresAt: now + TP_V20_ALERT_WATCHSET_TTL_MS });
    return set;
  } catch {
    return new Set();
  }
}

async function tpV20MarkVipWatchAlertsAvailable(env, rawDb, mediaIds) {
  void env;
  if (!rawDb || !Array.isArray(mediaIds) || mediaIds.length === 0) return { matched: 0 };
  const normalized = [];
  const seen = new Set();
  for (const raw of mediaIds) {
    const mid = tpV20NormalizeAlertMediaId(raw);
    if (mid && !seen.has(mid)) {
      seen.add(mid);
      normalized.push(mid);
    }
  }
  if (normalized.length === 0) return { matched: 0 };

  const watchedSet = await tpV20GetActiveWatchedMediaSet(rawDb);
  if (watchedSet.size === 0) return { matched: 0 };

  const matched = normalized.filter((mid) => watchedSet.has(mid));
  if (matched.length === 0) return { matched: 0 };

  const now = Date.now();
  const stmts = [];
  for (let i = 0; i < matched.length; i += 40) {
    const chunk = matched.slice(i, i + 40);
    const placeholders = chunk.map((_, idx) => `?${idx + 2}`).join(", ");
    stmts.push(
      rawDb
        .prepare(
          `UPDATE vip_watch_alerts SET status = 'available', available_at = ?1, next_attempt_at = 0 WHERE status = 'watching' AND media_id IN (${placeholders})`
        )
        .bind(now, ...chunk)
    );
  }
  if (stmts.length > 0) {
    await d1BatchChunked(rawDb, stmts);
    tpV20InvalidateAlertCaches(rawDb);
  }
  return { matched: matched.length };
}

async function tpV20HasBotWatchAlert(env, chatId, mediaId) {
  const normMid = tpV20NormalizeAlertMediaId(mediaId);
  const cleanChat = String(chatId || "").trim();
  if (!normMid || !/^\d{1,20}$/.test(cleanChat)) return false;
  let rawDb = null;
  try {
    rawDb = await tpV1GetReadyDb(env);
  } catch {
    return false;
  }
  if (!rawDb) return false;
  // Fast RAM watch-set check: if nobody watches this media_id, skip D1 read completely!
  const watchedSet = await tpV20GetActiveWatchedMediaSet(rawDb);
  if (!watchedSet.has(normMid)) return false;
  try {
    const userHash = await tpV1ComputeUserHash(env, cleanChat);
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const row = await rawDb
      .prepare(
        "SELECT status, notify_bot FROM vip_watch_alerts WHERE user_hash = ?1 AND media_id = ?2 LIMIT 1"
      )
      .bind(userHash, normMid)
      .first();
    return Boolean(row && row.status === "watching" && Number(row.notify_bot || 0) === 1);
  } catch {
    return false;
  }
}

async function tpV20ToggleBotWatchAlert(env, chatId, typeCode, itemId) {
  const normMid = tpV20NormalizeAlertMediaId("", typeCode, itemId);
  const cleanChat = String(chatId || "").trim();
  if (!normMid || !/^\d{1,20}$/.test(cleanChat)) {
    return { ok: false, error: "INVALID_ALERT_PARAMS" };
  }
  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) return { ok: false, error: "D1_UNAVAILABLE" };
  const userHash = await tpV1ComputeUserHash(env, cleanChat);

  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const existing = await rawDb
    .prepare(
      "SELECT status, notify_bot, notify_app FROM vip_watch_alerts WHERE user_hash = ?1 AND media_id = ?2 LIMIT 1"
    )
    .bind(userHash, normMid)
    .first();

  if (existing && existing.status === "watching" && Number(existing.notify_bot || 0) === 1) {
    // Turn off bot alert (keep row if notify_app is still on, else delete)
    const keepApp = Number(existing.notify_app || 0) === 1;
    await d1BatchChunked(rawDb, [
      keepApp
        ? rawDb
            .prepare(
              "UPDATE vip_watch_alerts SET notify_bot = 0, bot_chat_id_enc = '' WHERE user_hash = ?1 AND media_id = ?2"
            )
            .bind(userHash, normMid)
        : rawDb
            .prepare("DELETE FROM vip_watch_alerts WHERE user_hash = ?1 AND media_id = ?2")
            .bind(userHash, normMid),
    ]);
    tpV20InvalidateAlertCaches(rawDb, userHash);
    return { ok: true, active: false, media_id: normMid };
  }

  // Check if title is already present in media_catalog
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const inCatalog = await rawDb
    .prepare("SELECT 1 AS ok FROM media_catalog WHERE media_id = ?1 AND is_deleted = 0 LIMIT 1")
    .bind(normMid)
    .first();
  if (inCatalog) {
    return { ok: true, active: false, already_available: true, media_id: normMid };
  }

  // Enforce per-user cap (max 100 active watching alerts)
  if (!existing || existing.status !== "watching") {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const cntRow = await rawDb
      .prepare("SELECT COUNT(1) AS cnt FROM vip_watch_alerts WHERE user_hash = ?1 AND status = 'watching'")
      .bind(userHash)
      .first();
    if (Number(cntRow?.cnt || 0) >= TP_V20_MAX_ACTIVE_ALERTS_PER_USER) {
      return { ok: false, error: "ALERT_LIMIT_REACHED", max_alerts: TP_V20_MAX_ACTIVE_ALERTS_PER_USER };
    }
  }

  const chatIdEnc =
    typeof d1EncryptAtRestText === "function"
      ? await d1EncryptAtRestText(env, cleanChat, TP_V20_ALERT_CHAT_AAD)
      : "";
  if (!chatIdEnc || !String(chatIdEnc).startsWith("d1enc:v1:")) {
    return { ok: false, error: "ALERT_ENCRYPTION_UNAVAILABLE" };
  }

  const now = Date.now();
  await d1BatchChunked(rawDb, [
    rawDb
      .prepare(
        "INSERT INTO vip_watch_alerts (user_hash, media_id, status, notify_bot, notify_app, bot_chat_id_enc, attempt_count, next_attempt_at, created_at, available_at, bot_notified_at, app_acked_at) VALUES (?1, ?2, 'watching', 1, 1, ?3, 0, 0, ?4, 0, 0, 0) ON CONFLICT(user_hash, media_id) DO UPDATE SET status = 'watching', notify_bot = 1, notify_app = 1, bot_chat_id_enc = excluded.bot_chat_id_enc, attempt_count = 0, next_attempt_at = 0, available_at = 0, bot_notified_at = 0, app_acked_at = 0"
      )
      .bind(userHash, normMid, chatIdEnc, now),
  ]);
  tpV20InvalidateAlertCaches(rawDb, userHash);
  return { ok: true, active: true, media_id: normMid };
}

async function tpV20DrainDueBotVipAlerts(env, rawDb, nowMs = Date.now(), maxPerTick = 6, prefetchedHasDue = null) {
  if (!rawDb) return { sent: 0, deferred: 0, skipped: true };
  const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
  if (!botToken) return { sent: 0, deferred: 0, skipped: true };
  if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(30)) {
    return { sent: 0, deferred: 0, skipped: true };
  }
  const idleUntil = Number(tpV20AlertsIdleUntilByDb.get(rawDb) || 0);
  if (idleUntil > nowMs) {
    return { sent: 0, deferred: 0, skipped: true };
  }
  if (prefetchedHasDue === false) {
    tpV20AlertsIdleUntilByDb.set(rawDb, nowMs + TP_V20_ALERTS_CRON_IDLE_COOLDOWN_MS);
    return { sent: 0, deferred: 0, skipped: false };
  }

  // 1-row indexed EXISTS probe (skipped when already prefetched in combined cron probe)
  if (prefetchedHasDue !== true) {
    let dueProbe = null;
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      dueProbe = await rawDb
        .prepare(
          "SELECT EXISTS(SELECT 1 FROM vip_watch_alerts WHERE status = 'available' AND notify_bot = 1 AND bot_notified_at = 0 AND attempt_count < 5 AND next_attempt_at <= ?1) AS has_due"
        )
        .bind(nowMs)
        .first();
    } catch (probeErr) {
      if (/no such table.*vip_watch_alerts/i.test(String(probeErr?.message || probeErr || ""))) {
        tpV20AlertsIdleUntilByDb.set(rawDb, nowMs + TP_V20_ALERTS_CRON_IDLE_COOLDOWN_MS);
      }
      return { sent: 0, deferred: 0, skipped: true };
    }
    if (!dueProbe || Number(dueProbe.has_due || 0) !== 1) {
      tpV20AlertsIdleUntilByDb.set(rawDb, nowMs + TP_V20_ALERTS_CRON_IDLE_COOLDOWN_MS);
      return { sent: 0, deferred: 0, skipped: false };
    }
  }

  const limit = Math.max(1, Math.min(8, Number(maxPerTick || 6)));
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const dueRes = await rawDb
    .prepare(
      "SELECT user_hash, media_id, bot_chat_id_enc, attempt_count, notify_app FROM vip_watch_alerts WHERE status = 'available' AND notify_bot = 1 AND bot_notified_at = 0 AND attempt_count < 5 AND next_attempt_at <= ?1 ORDER BY available_at ASC LIMIT ?2"
    )
    .bind(nowMs, limit)
    .all();
  const rows = Array.isArray(dueRes?.results) ? dueRes.results : [];
  if (rows.length === 0) return { sent: 0, deferred: 0, skipped: false };

  const titleCache = new Map(); // media_id -> { title, year, typeLabel, parsed }
  const updateStmts = [];
  let sentCount = 0;
  let deferredCount = 0;
  const effectiveWebAppBase = String(
    env?.WEBAPP_URL || env?.WEBHOOK_URL || ""
  ).replace(/\/$/, "");

  for (const row of rows) {
    if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(16)) {
      deferredCount += 1;
      break;
    }
    const parsed = tpV20ParseAlertMediaId(row?.media_id);
    if (!parsed) {
      updateStmts.push(
        rawDb
          .prepare(
            "UPDATE vip_watch_alerts SET notify_bot = 0, next_attempt_at = 0 WHERE user_hash = ?1 AND media_id = ?2"
          )
          .bind(row.user_hash, row.media_id)
      );
      continue;
    }
    let chatIdStr = "";
    try {
      if (row.bot_chat_id_enc && typeof d1DecryptAtRestText === "function") {
        chatIdStr = String(
          await d1DecryptAtRestText(env, row.bot_chat_id_enc, TP_V20_ALERT_CHAT_AAD)
        ).trim();
      }
    } catch {
      chatIdStr = "";
    }
    if (!/^\d{1,20}$/.test(chatIdStr)) {
      updateStmts.push(
        rawDb
          .prepare(
            "UPDATE vip_watch_alerts SET notify_bot = 0, bot_chat_id_enc = '', next_attempt_at = 0 WHERE user_hash = ?1 AND media_id = ?2"
          )
          .bind(row.user_hash, row.media_id)
      );
      continue;
    }

    // Group metadata lookups by media_id (max 1 cached TMDb call per distinct media_id)
    let meta = titleCache.get(parsed.mediaId);
    if (!meta) {
      let resolvedTitle = "";
      let resolvedYear = "";
      try {
        const hasTmdb =
          typeof hasTmdbCredentials === "function" ? hasTmdbCredentials(env) : Boolean(env?.TMDB_BEARER_TOKEN);
        if (hasTmdb && (typeof hasSubrequestBudget !== "function" || hasSubrequestBudget(22))) {
          const det = parsed.isTv
            ? (typeof fetchSeriesDetails === "function" ? await fetchSeriesDetails(env, parsed.tmdbId) : null)
            : (typeof fetchMovieDetails === "function" ? await fetchMovieDetails(env, parsed.tmdbId) : null);
          if (det && det.title) {
            resolvedTitle = String(det.title).trim();
            const rawDate = String(det.releaseDate || "").trim();
            if (/^\d{4}/.test(rawDate)) resolvedYear = rawDate.slice(0, 4);
          }
        }
      } catch {
        // Fallback to neutral label if TMDb is unavailable
      }
      meta = {
        title: resolvedTitle || (parsed.isTv ? `VIP-Serie #${parsed.tmdbId}` : `VIP-Film #${parsed.tmdbId}`),
        year: resolvedYear,
        typeIcon: parsed.isTv ? "📺" : "🎬",
        typeLabel: parsed.isTv ? "Serie" : "Film",
      };
      titleCache.set(parsed.mediaId, meta);
    }

    const esc = typeof escapeMdV2 === "function"
      ? escapeMdV2
      : (v) => String(v || "").replace(/([_*\[\]()~`>#+\-=|{}.!\\])/g, "\\$1");
    const displayName = meta.year ? `${meta.title} (${meta.year})` : meta.title;
    const textV2 =
      `🔔 *NEU IM VIP\\-KATALOG VERFÜGBAR\\!*\n` +
      `${meta.typeIcon} *${esc(displayName)}* \\(${esc(meta.typeLabel)}\\)\n\n` +
      `${esc("Dein vorgemerkter Titel wurde soeben hinzugefügt und steht ab sofort zum Abruf bereit.")}`;

    const buttons = [];
    if (effectiveWebAppBase && typeof buildSignedWebAppUrl === "function") {
      try {
        const signedUrl = await buildSignedWebAppUrl(env, effectiveWebAppBase, chatIdStr, {
          openType: parsed.typeCode,
          openId: parsed.tmdbId,
        });
        buttons.push([{ text: "▶️ Jetzt in Mini-App öffnen", web_app: { url: signedUrl }, style: "success" }]);
      } catch {}
    }
    buttons.push([{ text: "🎬 Details im Bot öffnen", callback_data: `sdet_${parsed.typeCode}_${parsed.tmdbId}` }]);

    let delivered = false;
    let permanentFailure = false;
    try {
      const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatIdStr,
          text: textV2,
          parse_mode: "MarkdownV2",
          reply_markup: { inline_keyboard: buttons },
        }),
      });
      const tgJson = await resp.json().catch(() => null);
      if (resp.ok && tgJson && tgJson.ok) {
        delivered = true;
      } else {
        const code = Number(tgJson?.error_code || resp.status || 0);
        if (code === 403 || code === 400) {
          permanentFailure = true;
        }
      }
    } catch {
      delivered = false;
    }

    if (delivered) {
      sentCount += 1;
      const nextStatus = Number(row.notify_app || 0) === 1 ? "available" : "notified";
      updateStmts.push(
        rawDb
          .prepare(
            "UPDATE vip_watch_alerts SET status = ?1, bot_notified_at = ?2, next_attempt_at = 0 WHERE user_hash = ?3 AND media_id = ?4"
          )
          .bind(nextStatus, nowMs, row.user_hash, row.media_id)
      );
    } else if (permanentFailure) {
      updateStmts.push(
        rawDb
          .prepare(
            "UPDATE vip_watch_alerts SET notify_bot = 0, bot_chat_id_enc = '', next_attempt_at = 0 WHERE user_hash = ?1 AND media_id = ?2"
          )
          .bind(row.user_hash, row.media_id)
      );
    } else {
      deferredCount += 1;
      const nextAttempts = Number(row.attempt_count || 0) + 1;
      const backoff =
        TP_V20_ALERT_BACKOFF_MS[Math.min(nextAttempts - 1, TP_V20_ALERT_BACKOFF_MS.length - 1)];
      updateStmts.push(
        rawDb
          .prepare(
            "UPDATE vip_watch_alerts SET attempt_count = ?1, next_attempt_at = ?2 WHERE user_hash = ?3 AND media_id = ?4"
          )
          .bind(nextAttempts, nowMs + backoff, row.user_hash, row.media_id)
      );
    }
  }

  if (updateStmts.length > 0) {
    await d1BatchChunked(rawDb, updateStmts);
    tpV20InvalidateAlertCaches(rawDb);
  }
  return { sent: sentCount, deferred: deferredCount, skipped: false };
}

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
    tpV20InvalidateWishesCache(rawDb);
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
    const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
    const profMetaSql =
      "SELECT profile_id, key_version, updated_at FROM user_profiles WHERE user_hash = ?1 AND is_deleted = 0 ORDER BY profile_id ASC LIMIT 10";
    const profFullSql =
      "SELECT profile_id, key_version, is_deleted, encrypted_profile_b64u, updated_at FROM user_profiles WHERE user_hash = ?1 AND is_deleted = 0 ORDER BY profile_id ASC LIMIT 10";
    const { caller, batchResults } =
      typeof tpV1ResolveAuthenticatedCallerWithBatch === "function"
        ? await tpV1ResolveAuthenticatedCallerWithBatch(request, env, rawDb, ({ user_hash }) => [
            rawDb.prepare(ifNoneMatch ? profMetaSql : profFullSql).bind(user_hash),
          ])
        : { caller: await tpV1ResolveAuthenticatedCaller(request, env, rawDb), batchResults: null };
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    const buildProfEtag = (rows) => {
      const sorted = (Array.isArray(rows) ? rows : [])
        .slice()
        .sort((a, b) => Number(a?.updated_at || 0) - Number(b?.updated_at || 0));
      const sig = sorted
        .map(
          (r) =>
            `${String(r?.profile_id || "")}:${Number(r?.key_version || 1)}:${Number(r?.updated_at || 0)}`
        )
        .join(",");
      return {
        sorted,
        etag: `W/"tp1-prof-${caller.db_epoch_id || "ep_default"}-${caller.is_guest ? "g" : "u"}-${sorted.length}-${sig || "empty"}"`,
      };
    };

    // Fast 304 path: when If-None-Match is supplied, read only lightweight metadata columns
    // (skip transferring multi-KB encrypted_profile_b64u blobs over D1 wire when unchanged).
    if (ifNoneMatch) {
      let metaRows =
        !caller.is_guest && Array.isArray(batchResults?.[0]?.results)
          ? batchResults[0].results
          : null;
      if (!metaRows) {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const metaRes = caller.is_guest
          ? await rawDb
              .prepare(
                "SELECT profile_id, key_version, updated_at FROM user_profiles WHERE user_hash = ?1 AND profile_id = 'guest' AND is_deleted = 0"
              )
              .bind(caller.user_hash)
              .all()
          : await rawDb.prepare(profMetaSql).bind(caller.user_hash).all();
        metaRows = Array.isArray(metaRes?.results) ? metaRes.results : [];
      }
      const { etag: metaEtag } = buildProfEtag(metaRows);
      if (
        ifNoneMatch === metaEtag ||
        ifNoneMatch.replace(/^W\//, "") === metaEtag.replace(/^W\//, "")
      ) {
        return new Response(null, {
          status: 304,
          headers: tpV1BuildHeaders(request, url, env, {
            "Cache-Control": "private, no-store",
            ETag: metaEtag,
          }),
        });
      }
    }

    let profRowsRaw =
      !ifNoneMatch && !caller.is_guest && Array.isArray(batchResults?.[0]?.results)
        ? batchResults[0].results
        : null;
    if (!profRowsRaw) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const profRes = caller.is_guest
        ? await rawDb
            .prepare(
              "SELECT profile_id, key_version, is_deleted, encrypted_profile_b64u, updated_at FROM user_profiles WHERE user_hash = ?1 AND profile_id = 'guest' AND is_deleted = 0"
            )
            .bind(caller.user_hash)
            .all()
        : await rawDb.prepare(profFullSql).bind(caller.user_hash).all();
      profRowsRaw = Array.isArray(profRes?.results) ? profRes.results : [];
    }
    const { sorted: profRows, etag: profEtag } = buildProfEtag(profRowsRaw);
    if (
      ifNoneMatch &&
      (ifNoneMatch === profEtag ||
        ifNoneMatch.replace(/^W\//, "") === profEtag.replace(/^W\//, ""))
    ) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, {
          "Cache-Control": "private, no-store",
          ETag: profEtag,
        }),
      });
    }
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        is_guest: Boolean(caller.is_guest),
        max_profiles: 5,
        profiles: profRows,
      },
      200,
      { "Cache-Control": "private, no-store", ETag: profEtag }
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
    const buildGuestPassStmt = (uh) =>
      rawDb
        .prepare(
          "SELECT pass_id, device_id, label, is_revoked, expires_at, created_at FROM guest_passes WHERE owner_user_hash = ?1 ORDER BY created_at DESC LIMIT 50"
        )
        .bind(uh);
    let caller = null;
    let batchedGpList = null;
    if (typeof tpV1ResolveAuthenticatedCallerWithBatch === "function") {
      const resolved = await tpV1ResolveAuthenticatedCallerWithBatch(
        request,
        env,
        rawDb,
        ({ user_hash }) => [buildGuestPassStmt(user_hash)]
      );
      caller = resolved.caller;
      if (Array.isArray(resolved.batchResults) && resolved.batchResults.length >= 1) {
        batchedGpList = resolved.batchResults[0] || null;
      }
    } else {
      caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    }
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_WRITE_FORBIDDEN" }, 403);
    }
    let gpList = batchedGpList;
    if (!gpList) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      gpList = await buildGuestPassStmt(caller.user_hash).all();
    }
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
      const rawFilterStatus = String(url.searchParams.get("status") || "open").trim();
      const cacheKey =
        rawFilterStatus === "all"
          ? "all"
          : rawFilterStatus === "fulfilled" || rawFilterStatus === "dismissed"
            ? rawFilterStatus
            : "open";
      const nowMs = Date.now();
      const wishesMap = tpV20GetWishesCacheMap(rawDb);
      const cachedWishesEntry = wishesMap ? wishesMap.get(cacheKey) : null;
      const hasWarmWishesCache = Boolean(cachedWishesEntry && cachedWishesEntry.expiresAt > nowMs);

      const buildWishesStmt = () =>
        cacheKey === "all"
          ? rawDb.prepare(
              "SELECT wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at FROM media_wishes ORDER BY created_at DESC LIMIT 100"
            )
          : rawDb
              .prepare(
                "SELECT wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at FROM media_wishes WHERE status = ?1 ORDER BY created_at DESC LIMIT 100"
              )
              .bind(cacheKey);

      let caller = null;
      let batchedWishesRes = null;
      if (!hasWarmWishesCache && typeof tpV1ResolveAuthenticatedCallerWithBatch === "function") {
        const resolved = await tpV1ResolveAuthenticatedCallerWithBatch(
          request,
          env,
          rawDb,
          () => [buildWishesStmt()]
        );
        caller = resolved.caller;
        if (Array.isArray(resolved.batchResults) && resolved.batchResults.length >= 1) {
          batchedWishesRes = resolved.batchResults[0] || null;
        }
      } else {
        caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
      }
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
      let rawWishes;
      if (hasWarmWishesCache) {
        rawWishes = cachedWishesEntry.rows;
      } else {
        let wishesRes = batchedWishesRes;
        if (!wishesRes) {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          wishesRes = await buildWishesStmt().all();
        }
        rawWishes = Array.isArray(wishesRes?.results) ? wishesRes.results : [];
        if (wishesMap) {
          wishesMap.set(cacheKey, { rows: rawWishes, expiresAt: nowMs + TP_V20_WISHES_RAM_TTL_MS });
        }
      }
      const callerIsAdmin = Boolean(caller && caller.role === "admin");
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
      const wishSig = sanitizedWishes
        .map((w) => `${w.wish_id}:${w.status}:${w.updated_at}:${w.is_mine ? 1 : 0}`)
        .join("|");
      const wishHash =
        typeof computeLightweightEtag === "function"
          ? computeLightweightEtag(`${cacheKey}|${callerIsAdmin ? 1 : 0}|${wishSig}`)
              .replace(/^W\//i, "")
              .replace(/^"|"$/g, "")
          : `${cacheKey}-${sanitizedWishes.length}`;
      const wishEtag = `W/"tp1-wish-${wishHash}"`;
      const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
      const normIfNoneMatch = ifNoneMatch.replace(/^W\//i, "");
      if (
        ifNoneMatch &&
        (ifNoneMatch === wishEtag || normIfNoneMatch === wishEtag.replace(/^W\//i, ""))
      ) {
        return new Response(null, {
          status: 304,
          headers: tpV1BuildHeaders(request, url, env, {
            "Cache-Control": "private, no-store",
            "ETag": wishEtag,
          }),
        });
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: true, wishes: sanitizedWishes },
        200,
        {
          "Cache-Control": "private, no-store",
          "ETag": wishEtag,
        }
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
    tpV20InvalidateWishesCache(rawDb);
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      wish_id: wishId,
      status: "open",
      key_version: keyVersion,
      created_at: now,
    });
  }

  // 14c. VIP Availability Watch Alerts (GET/POST /api/v1/alerts, POST /api/v1/alerts/ack)
  if (pathname === "/api/v1/alerts" && (method === "GET" || method === "POST")) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }

    if (method === "GET") {
      const now = Date.now();
      const cacheMap = tpV20GetUserAlertsCacheMap(rawDb);
      const buildAlertsStmt = (uh) =>
        rawDb
          .prepare(
            "SELECT media_id, status, notify_bot, notify_app, created_at, available_at, bot_notified_at, app_acked_at FROM vip_watch_alerts WHERE user_hash = ?1 AND status != 'dismissed' ORDER BY available_at DESC, created_at DESC LIMIT 120"
          )
          .bind(uh);

      let caller = null;
      let batchedAlertsRes = null;
      if (typeof tpV1ResolveAuthenticatedCallerWithBatch === "function") {
        const resolved = await tpV1ResolveAuthenticatedCallerWithBatch(
          request,
          env,
          rawDb,
          ({ user_hash }) => {
            const cachedForUser = cacheMap ? cacheMap.get(user_hash) : null;
            if (cachedForUser && cachedForUser.expiresAt > now) {
              return [];
            }
            return [buildAlertsStmt(user_hash)];
          }
        );
        caller = resolved.caller;
        if (Array.isArray(resolved.batchResults) && resolved.batchResults.length >= 1) {
          batchedAlertsRes = resolved.batchResults[0] || null;
        }
      } else {
        caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
      }
      if (!caller) {
        return tpV1AuthRejectedResponse(request, url, env);
      }
      if (caller.is_guest) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_FORBIDDEN" }, 403);
      }
      if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "SHADOW_QUARANTINE" }, 403);
      }

      const cached = cacheMap ? cacheMap.get(caller.user_hash) : null;
      let rows;
      if (cached && cached.expiresAt > now) {
        rows = cached.rows;
      } else {
        let res = batchedAlertsRes;
        if (!res) {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          res = await buildAlertsStmt(caller.user_hash).all();
        }
        rows = (Array.isArray(res?.results) ? res.results : []).map((r) => ({
          media_id: String(r.media_id || ""),
          status: String(r.status || "watching"),
          notify_bot: Number(r.notify_bot || 0) === 1,
          notify_app: Number(r.notify_app || 0) === 1,
          created_at: Number(r.created_at || 0),
          available_at: Number(r.available_at || 0),
          bot_notified_at: Number(r.bot_notified_at || 0),
          app_acked_at: Number(r.app_acked_at || 0),
        }));
        if (cacheMap) {
          if (cacheMap.size >= 256) cacheMap.clear();
          cacheMap.set(caller.user_hash, { rows, expiresAt: now + TP_V20_USER_ALERTS_TTL_MS });
        }
      }

      const sig = rows
        .map((r) => `${r.media_id}:${r.status}:${r.available_at}:${r.app_acked_at}:${r.notify_bot ? 1 : 0}`)
        .join(",");
      const sigHash = !sig
        ? "empty"
        : typeof computeLightweightEtag === "function"
          ? String(computeLightweightEtag(sig)).replace(/^W\/"|"$|"/g, "")
          : (await tpV1Sha256Hex(sig)).slice(0, 16);
      const etag = `W/"tp1-alerts-${caller.db_epoch_id || "ep"}-${rows.length}-${sigHash}"`;
      const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
      if (
        ifNoneMatch &&
        (ifNoneMatch === etag || ifNoneMatch.replace(/^W\//, "") === etag.replace(/^W\//, ""))
      ) {
        return new Response(null, {
          status: 304,
          headers: tpV1BuildHeaders(request, url, env, {
            "Cache-Control": "private, no-store",
            ETag: etag,
          }),
        });
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: true,
          alerts: rows,
          pending_available_count: rows.filter(
            (r) => r.status === "available" && r.notify_app && r.app_acked_at === 0
          ).length,
        },
        200,
        { "Cache-Control": "private, no-store", ETag: etag }
      );
    }

    // POST /api/v1/alerts (subscribe / update / remove)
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

    const mediaId = tpV20NormalizeAlertMediaId(body?.media_id, body?.type_code, body?.tmdb_id);
    if (!mediaId) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_MEDIA_ID" }, 400);
    }

    const action = String(body?.action || "subscribe").trim().toLowerCase();
    if (action === "unsubscribe" || action === "remove" || action === "delete") {
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare("DELETE FROM vip_watch_alerts WHERE user_hash = ?1 AND media_id = ?2")
          .bind(caller.user_hash, mediaId),
      ]);
      tpV20InvalidateAlertCaches(rawDb, caller.user_hash);
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        media_id: mediaId,
        active: false,
      });
    }

    const wantBot = body?.notify_bot === true || body?.notify_bot === 1;
    const wantApp = body?.notify_app !== false && body?.notify_app !== 0;

    // Cryptographically verify Telegram chat_id ONLY via signed initData matching caller.user_hash
    // (or reuse existing encrypted bot_chat_id_enc for the same caller.user_hash) — NEVER trust raw client chat_id!
    let botChatIdEnc = "";
    let effectiveNotifyBot = 0;
    if (wantBot) {
      const initDataRaw = String(
        request.headers.get("X-Telegram-Init-Data") || body?.initData || body?.init_data || ""
      ).trim();
      const botToken = String(env?.AUTH_BOT_TOKEN || env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
      if (initDataRaw && botToken) {
        try {
          const verifiedTg =
            typeof tpV14VerifyTelegramInitDataStrict === "function"
              ? await tpV14VerifyTelegramInitDataStrict(initDataRaw, botToken)
              : await tpV1VerifyTelegramInitData(initDataRaw, botToken, 3600);
          const verifiedId = verifiedTg?.telegramId ? String(verifiedTg.telegramId).trim() : "";
          if (verifiedId && /^\d{1,20}$/.test(verifiedId)) {
            const derivedHash = await tpV1ComputeUserHash(env, verifiedId);
            if (derivedHash === caller.user_hash && typeof d1EncryptAtRestText === "function") {
              botChatIdEnc = await d1EncryptAtRestText(env, verifiedId, TP_V20_ALERT_CHAT_AAD);
              if (botChatIdEnc && botChatIdEnc.startsWith("d1enc:v1:")) {
                effectiveNotifyBot = 1;
              }
            }
          }
        } catch {}
      }
    }

    // Alle unabhängigen Lese-Checks in einem einzigen D1-Batch (1 Round-Trip statt bis zu 4)
    const needPrevBotChat = wantBot && !effectiveNotifyBot;
    const preReadStmts = [
      rawDb
        .prepare("SELECT 1 AS ok FROM media_catalog WHERE media_id = ?1 AND is_deleted = 0 LIMIT 1")
        .bind(mediaId),
      rawDb
        .prepare("SELECT status FROM vip_watch_alerts WHERE user_hash = ?1 AND media_id = ?2 LIMIT 1")
        .bind(caller.user_hash, mediaId),
      rawDb
        .prepare("SELECT COUNT(1) AS cnt FROM vip_watch_alerts WHERE user_hash = ?1 AND status = 'watching'")
        .bind(caller.user_hash),
    ];
    if (needPrevBotChat) {
      preReadStmts.push(
        rawDb
          .prepare(
            "SELECT bot_chat_id_enc FROM vip_watch_alerts WHERE user_hash = ?1 AND bot_chat_id_enc != '' LIMIT 1"
          )
          .bind(caller.user_hash)
      );
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const preReadRes = await rawDb.batch(preReadStmts);
    const inCatalog = preReadRes?.[0]?.results?.[0] || null;
    if (inCatalog) {
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        media_id: mediaId,
        active: false,
        already_available: true,
      });
    }

    if (needPrevBotChat) {
      const prevChatRow = preReadRes?.[3]?.results?.[0] || null;
      if (prevChatRow?.bot_chat_id_enc && String(prevChatRow.bot_chat_id_enc).startsWith("d1enc:v1:")) {
        botChatIdEnc = String(prevChatRow.bot_chat_id_enc);
        effectiveNotifyBot = 1;
      }
    }

    if (!wantApp && !effectiveNotifyBot) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "NO_NOTIFICATION_CHANNEL_ENABLED" },
        400
      );
    }

    const existingRow = preReadRes?.[1]?.results?.[0] || null;
    if (!existingRow || existingRow.status !== "watching") {
      const cntRow = preReadRes?.[2]?.results?.[0] || null;
      if (Number(cntRow?.cnt || 0) >= TP_V20_MAX_ACTIVE_ALERTS_PER_USER) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "ALERT_LIMIT_REACHED", max_alerts: TP_V20_MAX_ACTIVE_ALERTS_PER_USER },
          429
        );
      }
    }

    const now = Date.now();
    await d1BatchChunked(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO vip_watch_alerts (user_hash, media_id, status, notify_bot, notify_app, bot_chat_id_enc, attempt_count, next_attempt_at, created_at, available_at, bot_notified_at, app_acked_at) VALUES (?1, ?2, 'watching', ?3, ?4, ?5, 0, 0, ?6, 0, 0, 0) ON CONFLICT(user_hash, media_id) DO UPDATE SET status = 'watching', notify_bot = excluded.notify_bot, notify_app = excluded.notify_app, bot_chat_id_enc = CASE WHEN excluded.bot_chat_id_enc != '' THEN excluded.bot_chat_id_enc ELSE vip_watch_alerts.bot_chat_id_enc END, attempt_count = 0, next_attempt_at = 0, available_at = 0, bot_notified_at = 0, app_acked_at = 0"
        )
        .bind(caller.user_hash, mediaId, effectiveNotifyBot, wantApp ? 1 : 0, botChatIdEnc, now),
    ]);
    tpV20InvalidateAlertCaches(rawDb, caller.user_hash);

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      media_id: mediaId,
      active: true,
      status: "watching",
      notify_bot: effectiveNotifyBot === 1,
      notify_app: wantApp,
      created_at: now,
    });
  }

  if (pathname === "/api/v1/alerts/ack" && method === "POST") {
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

    const rawList = Array.isArray(body?.media_ids)
      ? body.media_ids
      : body?.media_id
        ? [body.media_id]
        : [];
    const mediaIds = [];
    for (const raw of rawList.slice(0, 50)) {
      const mid = tpV20NormalizeAlertMediaId(raw);
      if (mid && !mediaIds.includes(mid)) mediaIds.push(mid);
    }
    if (mediaIds.length === 0) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_MEDIA_IDS" }, 400);
    }
    const now = Date.now();
    const placeholders = mediaIds.map((_, idx) => `?${idx + 3}`).join(", ");
    await d1BatchChunked(rawDb, [
      rawDb
        .prepare(
          `UPDATE vip_watch_alerts SET app_acked_at = ?1, status = CASE WHEN notify_bot = 0 OR bot_notified_at > 0 THEN 'notified' ELSE status END WHERE user_hash = ?2 AND media_id IN (${placeholders})`
        )
        .bind(now, caller.user_hash, ...mediaIds),
    ]);
    tpV20InvalidateAlertCaches(rawDb, caller.user_hash);
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      acked: mediaIds.length,
      media_ids: mediaIds,
    });
  }

  return null;
}
