  // @DEPARTMENT: 03-telegram-kv-engine | 3. Telegram Bot API, Anti-Spam & KV-Merkliste
  // @ANCHOR: ANTI_SPAM_ENGINE
  // --- Telegram Anti-Spam Rate-Limiter (Sliding Window) & Automatisierte Warteschleife (D1 + KV + waitUntil) ---
  const ANTI_SPAM_LIMITS = {
    SINGLE_CHAT_MIN_INTERVAL_MS: 1150, // Max 1 Nachricht pro 1,15 Sek. pro Chat (Telegram-Limit: 1/Sek.)
    GROUP_MAX_PER_MIN: 18,             // Max 18 Nachrichten pro 60 Sek. pro Gruppe/Kanal (Telegram-Limit: 20/Min.)
    GROUP_WINDOW_MS: 60000,
    GLOBAL_MAX_PER_SEC: 25,            // Max 25 Nachrichten pro Sek. global über alle Chats (Telegram-Limit: 30/Sek.)
    GLOBAL_WINDOW_MS: 1000,
    RETRY_AFTER_BUFFER_MS: 1000,
    MAX_RETRY_AFTER_SEC: 120,          // Obergrenze gegen DoS/Fehl-Header (max. 120s pro Scope)
    COPY_MESSAGES_API_MAX: 100,        // Telegram Bot API 7.0+ Hartlimit für copyMessages (1..100 IDs/Call)
    COPY_MESSAGES_DM_SAFE_MAX: 50,     // Konservative Batch-Größe im 1:1-DM-Chat gegen plötzliche FloodWaits
    COPY_MESSAGES_GROUP_SAFE_MAX: 18   // Gruppen-/Kanal-Limit: max. 18 Msgs/Batch (Telegram-Limit: 20/Min.)
  };

  const antiSpamState = {
    globalTimestamps: [],              // number[] (ms)
    groupTimestampsMap: new Map(),     // Map<string, number[]>
    chatNextSlotMap: new Map(),        // Map<string, number> (nächster erlaubter Slot pro Chat inkl. Queue-Reservierung)
    chatLastSentMap: new Map(),        // Map<string, number> (tatsächlicher letzter Versand pro Chat)
    mainBotId: "",                     // Numerische Bot-ID des Haupt-Bots für Scope-Auflösung
    floodWaitMap: new Map(),           // Map<`${botId}:${chatId}`, number> (isolierter 429 Cooldown pro Bot & Chat)
    floodWaitUntil: 0,                 // Nur Haupt-Bot-Anzeige für Legacy-Snapshot (niemals durch Custom-Bots gesetzt)
    lastRetryAfterSec: 0,
    totalEvaluated: 0,
    totalSentImmediate: 0,
    totalQueued: 0,
    totalDrained: 0,
    total429Hits: 0,
    queue: [],                         // Array<{ id, chatId, title, quality, fileId, caption, targetMode, targetTopicId, sourceBridgeChatId, customBotToken, method, status, reason, reasonCode, createdAt, scheduledAt, waitMs, attempts }>
    recentProcessed: [],               // Letzte 20 abgearbeitete Queue-Jobs für Grafik-Cockpit
    hydratedFromStorage: false
  };

  function extractAntiSpamBotId(botTokenOrId = "") {
    const raw = String(botTokenOrId || "").trim();
    if (!raw) return antiSpamState.mainBotId || "main";
    const colonIdx = raw.indexOf(":");
    if (colonIdx > 0) {
      const prefix = raw.slice(0, colonIdx).trim();
      if (/^\d{5,20}$/.test(prefix)) return prefix;
    }
    if (/^\d{5,20}$/.test(raw)) return raw;
    if (raw === "main" || raw === "default") return antiSpamState.mainBotId || "main";
    return raw.slice(0, 32);
  }

  function setAntiSpamMainBotToken(botToken = "") {
    const raw = String(botToken || "").trim();
    if (!raw) return;
    const colonIdx = raw.indexOf(":");
    const prefix = colonIdx > 0 ? raw.slice(0, colonIdx).trim() : raw;
    if (/^\d{5,20}$/.test(prefix)) {
      antiSpamState.mainBotId = prefix;
    }
  }

  function isMainAntiSpamBotId(botId) {
    const clean = String(botId || "").trim();
    return !clean || clean === "main" || (Boolean(antiSpamState.mainBotId) && clean === antiSpamState.mainBotId);
  }

  function buildFloodWaitScopeKey(botTokenOrId = "", chatId = "") {
    const botId = extractAntiSpamBotId(botTokenOrId);
    const cleanChat = String(chatId || "*").trim() || "*";
    return `${botId}:${cleanChat}`;
  }

  function getAntiSpamFloodWaitUntil(botTokenOrId = "", chatId = "", nowMs = Date.now()) {
    const botId = extractAntiSpamBotId(botTokenOrId);
    const cleanChat = String(chatId || "").trim();
    const botIdsToCheck = [botId];
    if (isMainAntiSpamBotId(botId)) {
      if (antiSpamState.mainBotId && !botIdsToCheck.includes(antiSpamState.mainBotId)) {
        botIdsToCheck.push(antiSpamState.mainBotId);
      }
      if (!botIdsToCheck.includes("main")) {
        botIdsToCheck.push("main");
      }
    }
    let until = 0;
    for (const bId of botIdsToCheck) {
      if (cleanChat) {
        const chatWait = Number(antiSpamState.floodWaitMap.get(`${bId}:${cleanChat}`) || 0);
        if (chatWait > until) until = chatWait;
      }
      const botWildcardWait = Number(antiSpamState.floodWaitMap.get(`${bId}:*`) || 0);
      if (botWildcardWait > until) until = botWildcardWait;
    }
    return until > nowMs ? until : 0;
  }

  function recomputeMainFloodWaitDisplay(nowMs = Date.now()) {
    let maxMain = 0;
    for (const [scopeKey, untilTs] of antiSpamState.floodWaitMap.entries()) {
      const ts = Number(untilTs || 0);
      if (!ts || ts <= nowMs) continue;
      const sep = scopeKey.indexOf(":");
      const scopeBotId = sep > 0 ? scopeKey.slice(0, sep) : "main";
      if (isMainAntiSpamBotId(scopeBotId) && ts > maxMain) {
        maxMain = ts;
      }
    }
    antiSpamState.floodWaitUntil = maxMain;
    return maxMain;
  }

  function redactTelegramBotTokens(text, explicitToken = "") {
    let out = String(text ?? "");
    const tok = String(explicitToken || "").trim();
    if (tok) {
      out = out.split(tok).join("<REDACTED_BOT_TOKEN>");
    }
    return out
      .replace(/\bbot\d+:[A-Za-z0-9_-]{20,}/gi, "bot<REDACTED>")
      .replace(/\b\d{6,15}:[A-Za-z0-9_-]{20,}\b/g, "<REDACTED_BOT_TOKEN>");
  }

  function isGroupOrChannelChatId(chatId) {
    const s = String(chatId || "").trim();
    return s.startsWith("-");
  }

  function pruneAntiSpamSlidingWindows(nowMs = Date.now()) {
    antiSpamState.globalTimestamps = antiSpamState.globalTimestamps.filter(
      ts => (nowMs - ts) < ANTI_SPAM_LIMITS.GLOBAL_WINDOW_MS
    );
    for (const [gChatId, arr] of antiSpamState.groupTimestampsMap.entries()) {
      const pruned = (arr || []).filter(ts => (nowMs - ts) < ANTI_SPAM_LIMITS.GROUP_WINDOW_MS);
      if (pruned.length > 0) {
        antiSpamState.groupTimestampsMap.set(gChatId, pruned);
      } else {
        antiSpamState.groupTimestampsMap.delete(gChatId);
      }
    }
    const CHAT_IDLE_PRUNE_MS = 10 * 60 * 1000;
    for (const [cKey, lastTs] of antiSpamState.chatLastSentMap.entries()) {
      if (!lastTs || (nowMs - lastTs) >= CHAT_IDLE_PRUNE_MS) {
        antiSpamState.chatLastSentMap.delete(cKey);
      }
    }
    while (antiSpamState.chatLastSentMap.size > 400) {
      const oldestKey = antiSpamState.chatLastSentMap.keys().next().value;
      if (oldestKey === undefined) break;
      antiSpamState.chatLastSentMap.delete(oldestKey);
    }
    for (const [cKey, nextSlotTs] of antiSpamState.chatNextSlotMap.entries()) {
      if (!nextSlotTs || nextSlotTs <= (nowMs - 60000)) {
        antiSpamState.chatNextSlotMap.delete(cKey);
      }
    }
    while (antiSpamState.chatNextSlotMap.size > 400) {
      const oldestKey = antiSpamState.chatNextSlotMap.keys().next().value;
      if (oldestKey === undefined) break;
      antiSpamState.chatNextSlotMap.delete(oldestKey);
    }
    for (const [scopeKey, untilTs] of antiSpamState.floodWaitMap.entries()) {
      if (!untilTs || nowMs >= untilTs) {
        antiSpamState.floodWaitMap.delete(scopeKey);
      }
    }
    while (antiSpamState.floodWaitMap.size > 400) {
      const oldestScope = antiSpamState.floodWaitMap.keys().next().value;
      if (oldestScope === undefined) break;
      antiSpamState.floodWaitMap.delete(oldestScope);
    }
    recomputeMainFloodWaitDisplay(nowMs);
  }

  function registerAntiSpam429FloodWait(retryAfterSec = 5, chatId = "", botTokenOrId = "") {
    const now = Date.now();
    const rawSec = Number(retryAfterSec);
    const sec = Math.min(
      ANTI_SPAM_LIMITS.MAX_RETRY_AFTER_SEC,
      Math.max(1, Number.isFinite(rawSec) && rawSec > 0 ? Math.ceil(rawSec) : 5)
    );
    const waitMs = (sec * 1000) + ANTI_SPAM_LIMITS.RETRY_AFTER_BUFFER_MS;
    const until = now + waitMs;
    const botId = extractAntiSpamBotId(botTokenOrId);
    const cleanChat = String(chatId || "*").trim() || "*";
    const scopeKey = `${botId}:${cleanChat}`;
    const isMainScope = isMainAntiSpamBotId(botId);

    antiSpamState.total429Hits += 1;
    antiSpamState.lastRetryAfterSec = sec;
    const prevScopeUntil = Number(antiSpamState.floodWaitMap.get(scopeKey) || 0);
    antiSpamState.floodWaitMap.set(scopeKey, Math.max(prevScopeUntil, until));
    while (antiSpamState.floodWaitMap.size > 400) {
      const oldestScope = antiSpamState.floodWaitMap.keys().next().value;
      if (oldestScope === undefined) break;
      antiSpamState.floodWaitMap.delete(oldestScope);
    }
    // Haupt-Bot-Anzeige nur für Haupt-Bot-Scopes aktualisieren (Custom-Bots frieren den Haupt-Bot niemals ein)
    if (isMainScope) {
      recomputeMainFloodWaitDisplay(now);
    }

    // Verschiebe ausschließlich wartende Queue-Jobs desselben (botId, chatId)-Scopes
    let offset = 0;
    for (const item of antiSpamState.queue) {
      if (!item || item.status !== "queued") continue;
      const itemBotId = item.customBotToken
        ? extractAntiSpamBotId(item.customBotToken)
        : (antiSpamState.mainBotId || "main");
      const sameBot = itemBotId === botId || (isMainScope && isMainAntiSpamBotId(itemBotId));
      const sameChat = cleanChat === "*" || String(item.chatId || "").trim() === cleanChat;
      if (sameBot && sameChat && item.scheduledAt < until + offset) {
        item.scheduledAt = until + offset;
        item.waitMs = Math.max(0, item.scheduledAt - now);
        item.reasonCode = "flood_429";
        item.reason = `Telegram 429 retry_after (${sec}s + 1s Puffer)`;
        offset += ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS;
      }
    }
    return { retryAfterSec: sec, floodWaitUntil: until, waitMs, botId, chatId: cleanChat, scopeKey };
  }

  function evaluateAntiSpamSlot(chatId, method = "sendVideo", reserveSlot = true, botTokenOrId = "") {
    const now = Date.now();
    pruneAntiSpamSlidingWindows(now);
    const key = String(chatId || "default").trim() || "default";
    const isGroup = isGroupOrChannelChatId(key);
    antiSpamState.totalEvaluated += 1;

    let earliestAllowed = now;
    let reasonCode = "ok";
    let reason = "Sofort-Versand (innerhalb Telegram Anti-Spam-Limits)";

    // 1. Prüfe aktiven HTTP 429 Flood-Wait isoliert pro (botId, chatId)
    const scopedFloodUntil = getAntiSpamFloodWaitUntil(botTokenOrId, key, now);
    if (scopedFloodUntil > now) {
      earliestAllowed = Math.max(earliestAllowed, scopedFloodUntil);
      reasonCode = "flood_429";
      const remSec = Math.ceil((scopedFloodUntil - now) / 1000);
      reason = `429 Too Many Requests aktiv (${remSec}s Cooldown)`;
    }

    // 2. Prüfe globales Bot-Limit (max 25 Nachrichten / 1.000ms)
    if (antiSpamState.globalTimestamps.length >= ANTI_SPAM_LIMITS.GLOBAL_MAX_PER_SEC) {
      const oldestGlobal = antiSpamState.globalTimestamps[0] || now;
      const globalReadyAt = oldestGlobal + ANTI_SPAM_LIMITS.GLOBAL_WINDOW_MS + 50;
      if (globalReadyAt > earliestAllowed) {
        earliestAllowed = globalReadyAt;
        reasonCode = "global_sec";
        reason = `Globales Bot-Limit (${ANTI_SPAM_LIMITS.GLOBAL_MAX_PER_SEC}/Sek. erreicht)`;
      }
    }

    // 3. Prüfe Gruppen-/Kanal-Limit (max 18 Nachrichten / 60.000ms)
    if (isGroup) {
      const groupArr = antiSpamState.groupTimestampsMap.get(key) || [];
      if (groupArr.length >= ANTI_SPAM_LIMITS.GROUP_MAX_PER_MIN) {
        const oldestGroup = groupArr[0] || now;
        const groupReadyAt = oldestGroup + ANTI_SPAM_LIMITS.GROUP_WINDOW_MS + 250;
        if (groupReadyAt > earliestAllowed) {
          earliestAllowed = groupReadyAt;
          reasonCode = "group_min";
          reason = `Gruppen-Anti-Spam (${ANTI_SPAM_LIMITS.GROUP_MAX_PER_MIN}/Min. in ${key} erreicht)`;
        }
      }
    }

    // 4. Prüfe Einzel-Chat-Pacing (1 Nachricht pro 1.150ms + bestehende Warteschlange für diesen Chat)
    const lastSent = antiSpamState.chatLastSentMap.get(key) || 0;
    const nextReserved = antiSpamState.chatNextSlotMap.get(key) || 0;
    const chatPacingAt = Math.max(
      lastSent > 0 ? (lastSent + ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS) : 0,
      nextReserved
    );
    if (chatPacingAt > earliestAllowed) {
      earliestAllowed = chatPacingAt;
      if (reasonCode === "ok") {
        reasonCode = "chat_pacing";
        reason = `Single-Chat Pacing (max. 1 Msg / ${(ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS / 1000).toFixed(2)}s für ${key})`;
      }
    }

    // Falls für diesen Chat bereits Jobs in der Warteschlange stehen, muss auch dieser Job eingereiht werden (FIFO)
    const pendingForChat = antiSpamState.queue.filter(q => q.status === "queued" && String(q.chatId) === key);
    if (pendingForChat.length > 0 && earliestAllowed <= now) {
      const lastQueuedSlot = Math.max(...pendingForChat.map(q => q.scheduledAt || now));
      earliestAllowed = Math.max(now + 300, lastQueuedSlot + ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS);
      reasonCode = "queue_fifo";
      reason = `Warteschleife aktiv (${pendingForChat.length} vorangehende Sendung(en) für ${key})`;
    }

    const waitMs = Math.max(0, earliestAllowed - now);
    const canSendNow = waitMs === 0;

    if (reserveSlot) {
      if (canSendNow) {
        antiSpamState.totalSentImmediate += 1;
        antiSpamState.globalTimestamps.push(now);
        antiSpamState.chatLastSentMap.set(key, now);
        antiSpamState.chatNextSlotMap.set(key, now + ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS);
        if (isGroup) {
          const gArr = antiSpamState.groupTimestampsMap.get(key) || [];
          gArr.push(now);
          antiSpamState.groupTimestampsMap.set(key, gArr);
        }
      } else {
        antiSpamState.chatNextSlotMap.set(key, earliestAllowed + ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS);
      }
    }

    return {
      canSendNow,
      waitMs,
      scheduledAt: earliestAllowed,
      reasonCode,
      reason,
      chatId: key,
      isGroup,
      method
    };
  }

  function getSafeCopyMessagesBatchCap(chatId) {
    const now = Date.now();
    pruneAntiSpamSlidingWindows(now);
    const key = String(chatId || "default").trim() || "default";
    if (isGroupOrChannelChatId(key)) {
      const gArr = antiSpamState.groupTimestampsMap.get(key) || [];
      const remaining = Math.max(0, ANTI_SPAM_LIMITS.GROUP_MAX_PER_MIN - gArr.length);
      return Math.min(ANTI_SPAM_LIMITS.COPY_MESSAGES_GROUP_SAFE_MAX, remaining);
    }
    return Math.min(ANTI_SPAM_LIMITS.COPY_MESSAGES_API_MAX, ANTI_SPAM_LIMITS.COPY_MESSAGES_DM_SAFE_MAX);
  }

  function recordActualTelegramSendSlot(chatId, messageCount = 1) {
    const now = Date.now();
    pruneAntiSpamSlidingWindows(now);
    const key = String(chatId || "default").trim() || "default";
    const count = Math.max(1, Math.min(ANTI_SPAM_LIMITS.COPY_MESSAGES_API_MAX, Math.floor(Number(messageCount) || 1)));
    const isGroup = isGroupOrChannelChatId(key);
    for (let i = 0; i < count; i++) {
      antiSpamState.globalTimestamps.push(now);
    }
    antiSpamState.chatLastSentMap.set(key, now);
    const prevNext = antiSpamState.chatNextSlotMap.get(key) || 0;
    const pacingIntervalMs = (isGroup && count > 1)
      ? Math.max(ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS, Math.min(8000, count * 450))
      : ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS;
    if (prevNext < now + pacingIntervalMs) {
      antiSpamState.chatNextSlotMap.set(key, now + pacingIntervalMs);
    }
    if (isGroup) {
      const gArr = antiSpamState.groupTimestampsMap.get(key) || [];
      for (let i = 0; i < count; i++) {
        gArr.push(now);
      }
      antiSpamState.groupTimestampsMap.set(key, gArr);
    }
  }

  async function persistAntiSpamStateToStorage(env) {
    const now = Date.now();
    pruneAntiSpamSlidingWindows(now);
    const floodWaitScopes = {};
    for (const [scopeKey, untilTs] of antiSpamState.floodWaitMap.entries()) {
      if (Number(untilTs) > now) {
        floodWaitScopes[scopeKey] = Number(untilTs);
      }
    }
    const snapshot = {
      updatedAt: now,
      floodWaitScopes,
      floodWaitUntil: antiSpamState.floodWaitUntil,
      lastRetryAfterSec: antiSpamState.lastRetryAfterSec,
      totalEvaluated: antiSpamState.totalEvaluated,
      totalSentImmediate: antiSpamState.totalSentImmediate,
      totalQueued: antiSpamState.totalQueued,
      totalDrained: antiSpamState.totalDrained,
      total429Hits: antiSpamState.total429Hits,
      queue: antiSpamState.queue.slice(0, 100),
      recentProcessed: antiSpamState.recentProcessed.slice(0, 20)
    };
    memoryFallback.set("TG_ANTI_SPAM_STATE_JSON", snapshot);
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof saveEntityToD1 === "function") {
      await saveEntityToD1(env, "TG_ANTI_SPAM_STATE_JSON", "anti_spam", snapshot);
    }
  }

  async function hydrateAntiSpamStateFromStorage(env, options = {}) {
    const forceRefreshQueue = Boolean(options && options.forceRefreshQueue);
    const refreshIfStale = Boolean(options && options.refreshIfStale);
    const minRefreshMs = Math.max(2000, Number(options && options.minRefreshMs) || 15000);
    const nowSync = Date.now();
    const isInitialHydration = !antiSpamState.hydratedFromStorage;
    const isStaleD1Sync = refreshIfStale && (nowSync - Number(antiSpamState.lastD1QueueSyncAt || 0)) >= minRefreshMs;

    if (!isInitialHydration && !forceRefreshQueue && !isStaleD1Sync) return;
    antiSpamState.hydratedFromStorage = true;

    if (isInitialHydration) {
      try {
        let parsed = null;
        const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
        if (hasD1 && typeof getEntityFromD1 === "function") {
          parsed = await getEntityFromD1(env, "TG_ANTI_SPAM_STATE_JSON", 7 * 86400000, { ramTtlMs: 30000 }).catch(() => null);
        }
        if (parsed && typeof parsed === "object") {
          if (Array.isArray(parsed.queue) && antiSpamState.queue.length === 0) {
            antiSpamState.queue = parsed.queue.filter(q => q && q.status === "queued");
          }
          if (Array.isArray(parsed.recentProcessed) && antiSpamState.recentProcessed.length === 0) {
            antiSpamState.recentProcessed = parsed.recentProcessed.slice(0, 20);
          }
          antiSpamState.totalEvaluated = Math.max(antiSpamState.totalEvaluated, Number(parsed.totalEvaluated) || 0);
          antiSpamState.totalSentImmediate = Math.max(antiSpamState.totalSentImmediate, Number(parsed.totalSentImmediate) || 0);
          antiSpamState.totalQueued = Math.max(antiSpamState.totalQueued, Number(parsed.totalQueued) || 0);
          antiSpamState.totalDrained = Math.max(antiSpamState.totalDrained, Number(parsed.totalDrained) || 0);
          antiSpamState.total429Hits = Math.max(antiSpamState.total429Hits, Number(parsed.total429Hits) || 0);
          const nowHydrate = Date.now();
          const maxCapUntil = nowHydrate + (ANTI_SPAM_LIMITS.MAX_RETRY_AFTER_SEC * 1000) + ANTI_SPAM_LIMITS.RETRY_AFTER_BUFFER_MS;
          if (parsed.floodWaitScopes && typeof parsed.floodWaitScopes === "object") {
            for (const [scopeKey, rawUntil] of Object.entries(parsed.floodWaitScopes)) {
              const u = Math.min(maxCapUntil, Number(rawUntil) || 0);
              if (u > nowHydrate && scopeKey.includes(":")) {
                const prev = Number(antiSpamState.floodWaitMap.get(scopeKey) || 0);
                antiSpamState.floodWaitMap.set(scopeKey, Math.max(prev, u));
              }
            }
            recomputeMainFloodWaitDisplay(nowHydrate);
          }
        }
      } catch (e) {}
    }

    try {
      const db = await ensureD1Schema(env);
      if (db) {
        trackStat("d1Reads");
        const { results } = await db.prepare(
          "SELECT id, job_id, chat_id, payload_json, scheduled_at, created_at FROM tg_anti_spam_queue WHERE status = 'queued' ORDER BY scheduled_at ASC LIMIT 80"
        ).all();
        antiSpamState.lastD1QueueSyncAt = Date.now();
        const rows = Array.isArray(results) ? results : [];
        const d1JobIds = new Set();
        const existingMap = new Map(antiSpamState.queue.map(q => [q.id, q]));
        for (const row of rows) {
          if (!row || !row.job_id) continue;
          d1JobIds.add(String(row.job_id));
          try {
            const jobObj = await d1DecryptAtRestJson(env, row.payload_json, "tg_anti_spam_queue.payload_json", null);
            if (jobObj && jobObj.id) {
              jobObj._d1Backed = true;
              if (Number(row.scheduled_at) > 0) {
                jobObj.scheduledAt = Number(row.scheduled_at);
              }
              const prev = existingMap.get(jobObj.id);
              if (!prev) {
                antiSpamState.queue.push(jobObj);
                existingMap.set(jobObj.id, jobObj);
              } else if (prev.status === "queued") {
                prev._d1Backed = true;
                if (Number(row.scheduled_at) > Number(prev.scheduledAt || 0)) {
                  prev.scheduledAt = Number(row.scheduled_at);
                }
                if (Number(jobObj.attempts || 0) > Number(prev.attempts || 0)) {
                  prev.attempts = Number(jobObj.attempts || 0);
                }
              }
            }
          } catch (e) {}
        }
        // Veraltete D1-gesicherte Jobs entfernen, die bereits durch ein anderes Worker-Isolate zugestellt/gelöscht wurden
        if (rows.length < 80) {
          antiSpamState.queue = antiSpamState.queue.filter(q => {
            if (!q) return false;
            if (q.status === "sending") return true;
            if (q._d1Backed && !d1JobIds.has(String(q.id))) return false;
            return true;
          });
        }
        antiSpamState.queue.sort((a, b) => (a.scheduledAt || 0) - (b.scheduledAt || 0));
      }
    } catch (e) {}
  }

  function getAntiSpamSnapshot(env, focusChatId = "") {
    const now = Date.now();
    pruneAntiSpamSlidingWindows(now);
    const activeQueue = antiSpamState.queue
      .filter(q => q && (q.status === "queued" || q.status === "sending"))
      .sort((a, b) => (a.scheduledAt || 0) - (b.scheduledAt || 0));

    const globalUsed = antiSpamState.globalTimestamps.length;
    const globalMax = ANTI_SPAM_LIMITS.GLOBAL_MAX_PER_SEC;
    const globalPct = Math.min(100, Math.round((globalUsed / globalMax) * 100));

    // Ermittle höchste Gruppen-Auslastung oder Fokus-Gruppe
    let groupChatKey = focusChatId && isGroupOrChannelChatId(focusChatId) ? String(focusChatId) : "";
    let groupUsed = 0;
    if (groupChatKey && antiSpamState.groupTimestampsMap.has(groupChatKey)) {
      groupUsed = (antiSpamState.groupTimestampsMap.get(groupChatKey) || []).length;
    } else {
      for (const [gKey, gArr] of antiSpamState.groupTimestampsMap.entries()) {
        if (gArr.length >= groupUsed) {
          groupUsed = gArr.length;
          groupChatKey = gKey;
        }
      }
    }
    const groupMax = ANTI_SPAM_LIMITS.GROUP_MAX_PER_MIN;
    const groupPct = Math.min(100, Math.round((groupUsed / groupMax) * 100));

    // Ermittle Single-Chat Pacing Restzeit
    let chatCooldownMs = 0;
    let activePacingChat = focusChatId ? String(focusChatId) : "";
    if (activePacingChat && antiSpamState.chatLastSentMap.has(activePacingChat)) {
      const lastTs = antiSpamState.chatLastSentMap.get(activePacingChat) || 0;
      chatCooldownMs = Math.max(0, (lastTs + ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS) - now);
    } else {
      for (const [cKey, lastTs] of antiSpamState.chatLastSentMap.entries()) {
        const rem = Math.max(0, (lastTs + ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS) - now);
        if (rem > chatCooldownMs) {
          chatCooldownMs = rem;
          activePacingChat = cKey;
        }
      }
    }
    const chatPacingPct = Math.min(100, Math.round((chatCooldownMs / ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS) * 100));

    const scopedSnapshotFlood = focusChatId
      ? getAntiSpamFloodWaitUntil("", focusChatId, now)
      : recomputeMainFloodWaitDisplay(now);
    const floodWaitRemainingMs = Math.max(0, scopedSnapshotFlood - now);
    const nextDueInMs = activeQueue.length > 0
      ? Math.max(0, (activeQueue[0].scheduledAt || now) - now)
      : 0;

    return {
      now,
      limits: ANTI_SPAM_LIMITS,
      gauges: {
        globalPerSec: {
          used: globalUsed,
          max: globalMax,
          pct: globalPct,
          windowMs: ANTI_SPAM_LIMITS.GLOBAL_WINDOW_MS,
          label: "Globaler Bot-Durchsatz (Sek.)"
        },
        groupPerMin: {
          used: groupUsed,
          max: groupMax,
          pct: groupPct,
          chatId: groupChatKey || "Alle Gruppen",
          windowMs: ANTI_SPAM_LIMITS.GROUP_WINDOW_MS,
          label: "Gruppen-/Kanal-Limit (Min.)"
        },
        singleChatPacing: {
          cooldownMs: chatCooldownMs,
          intervalMs: ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS,
          pct: chatPacingPct,
          chatId: activePacingChat || "Bereit",
          label: "Single-Chat Pacing (1.15s)"
        },
        floodWait429: {
          active: floodWaitRemainingMs > 0,
          remainingMs: floodWaitRemainingMs,
          remainingSec: Math.ceil(floodWaitRemainingMs / 1000),
          lastRetryAfterSec: antiSpamState.lastRetryAfterSec,
          total429Hits: antiSpamState.total429Hits
        }
      },
      stats: {
        totalEvaluated: antiSpamState.totalEvaluated,
        totalSentImmediate: antiSpamState.totalSentImmediate,
        totalQueued: antiSpamState.totalQueued,
        totalDrained: antiSpamState.totalDrained,
        total429Hits: antiSpamState.total429Hits
      },
      queueCount: activeQueue.length,
      nextDueInMs,
      nextDueInSec: Math.ceil(nextDueInMs / 1000),
      queue: activeQueue.slice(0, 25).map((item, idx) => ({
        id: item.id,
        position: idx + 1,
        chatId: item.chatId,
        title: item.title,
        quality: item.quality || "1080p",
        method: item.method || "sendVideo",
        targetMode: item.targetMode || "dm",
        status: item.status,
        reason: item.reason,
        reasonCode: item.reasonCode,
        createdAt: item.createdAt,
        scheduledAt: item.scheduledAt,
        etaMs: Math.max(0, (item.scheduledAt || now) - now),
        etaSec: Math.max(0, Math.ceil(((item.scheduledAt || now) - now) / 1000))
      })),
      recentProcessed: antiSpamState.recentProcessed.slice(0, 12)
    };
  }

  async function enqueueAntiSpamJob(env, jobInput, ctx = null) {
    await hydrateAntiSpamStateFromStorage(env);
    const now = Date.now();
    const jobId = jobInput.id || `asq_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const scheduledAt = Math.max(now + 250, Number(jobInput.scheduledAt) || (now + ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS));
    const job = {
      id: jobId,
      chatId: String(jobInput.chatId || "").trim(),
      title: String(jobInput.title || "Telegram Zustellung").trim(),
      quality: String(jobInput.quality || "1080p").trim(),
      fileId: String(jobInput.fileId || "").trim(),
      caption: String(jobInput.caption || "").trim(),
      targetMode: String(jobInput.targetMode || "dm").trim(),
      targetTopicId: String(jobInput.targetTopicId || "").trim(),
      sourceBridgeChatId: String(jobInput.sourceBridgeChatId || "").trim(),
      customBotToken: String(jobInput.customBotToken || "").trim(),
      posterUrl: String(jobInput.posterUrl || "").trim(),
      backdropUrl: String(jobInput.backdropUrl || "").trim(),
      coverUrl: String(jobInput.coverUrl || "").trim(),
      tmdbId: jobInput.tmdbId ? Number(jobInput.tmdbId) : null,
      typeCode: String(jobInput.typeCode || "").trim(),
      method: String(jobInput.method || "sendVideo").trim(),
      status: "queued",
      reason: String(jobInput.reason || "Telegram Anti-Spam Pacing"),
      reasonCode: String(jobInput.reasonCode || "chat_pacing"),
      createdAt: now,
      scheduledAt,
      waitMs: Math.max(0, scheduledAt - now),
      attempts: Number(jobInput.attempts) || 0
    };

    antiSpamState.queue.push(job);
    antiSpamState.queue.sort((a, b) => (a.scheduledAt || 0) - (b.scheduledAt || 0));
    antiSpamState.totalQueued += 1;

    let d1QueuePersisted = false;
    try {
      const db = await ensureD1Schema(env);
      if (db) {
        trackStat("d1Writes");
        const encJobPayload = await d1EncryptAtRestJson(env, job, "tg_anti_spam_queue.payload_json");
        await db.prepare(
          "INSERT INTO tg_anti_spam_queue (job_id, chat_id, payload_json, status, scheduled_at, created_at) VALUES (?, ?, ?, 'queued', ?, ?)"
        ).bind(job.id, job.chatId, encJobPayload, job.scheduledAt, job.createdAt).run();
        job._d1Backed = true;
        d1QueuePersisted = true;
      }
    } catch (e) {}

    if (!d1QueuePersisted) {
      await persistAntiSpamStateToStorage(env);
    }

    // Wenn die Wartezeit kurz ist (<= 6,5 Sek.) und ctx.waitUntil verfügbar ist, arbeite den Job automatisch im Hintergrund ab
    const delayMs = Math.max(150, job.scheduledAt - Date.now());
    if (ctx && typeof ctx.waitUntil === "function" && delayMs <= 6500) {
      ctx.waitUntil((async () => {
        await new Promise(res => setTimeout(res, delayMs + 60));
        await drainAntiSpamQueue(env, 4);
      })());
    }

    const position = antiSpamState.queue.findIndex(q => q.id === job.id) + 1;
    return {
      ...job,
      position: position > 0 ? position : antiSpamState.queue.length
    };
  }

  async function enqueueAntiSpamJobsBatch(env, jobInputs, ctx = null) {
    if (!Array.isArray(jobInputs) || jobInputs.length === 0) return [];
    if (jobInputs.length === 1) {
      const single = await enqueueAntiSpamJob(env, jobInputs[0], ctx);
      return single ? [single] : [];
    }
    await hydrateAntiSpamStateFromStorage(env);
    const now = Date.now();
    const randPrefix = Math.random().toString(36).slice(2, 6);
    const jobs = [];
    let earliestScheduledAt = Infinity;

    for (let i = 0; i < jobInputs.length; i++) {
      const jobInput = jobInputs[i] || {};
      const jobId = jobInput.id || `asq_${now}_${i}_${randPrefix}`;
      const scheduledAt = Math.max(now + 250, Number(jobInput.scheduledAt) || (now + ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS));
      if (scheduledAt < earliestScheduledAt) earliestScheduledAt = scheduledAt;
      const job = {
        id: jobId,
        chatId: String(jobInput.chatId || "").trim(),
        title: String(jobInput.title || "Telegram Zustellung").trim(),
        quality: String(jobInput.quality || "1080p").trim(),
        fileId: String(jobInput.fileId || "").trim(),
        caption: String(jobInput.caption || "").trim(),
        targetMode: String(jobInput.targetMode || "dm").trim(),
        targetTopicId: String(jobInput.targetTopicId || "").trim(),
        sourceBridgeChatId: String(jobInput.sourceBridgeChatId || "").trim(),
        customBotToken: String(jobInput.customBotToken || "").trim(),
        posterUrl: String(jobInput.posterUrl || "").trim(),
        backdropUrl: String(jobInput.backdropUrl || "").trim(),
        coverUrl: String(jobInput.coverUrl || "").trim(),
        tmdbId: jobInput.tmdbId ? Number(jobInput.tmdbId) : null,
        typeCode: String(jobInput.typeCode || "").trim(),
        method: String(jobInput.method || "copyMessages").trim(),
        status: "queued",
        reason: String(jobInput.reason || "Telegram Anti-Spam Pacing"),
        reasonCode: String(jobInput.reasonCode || "chat_pacing"),
        createdAt: now,
        scheduledAt,
        waitMs: Math.max(0, scheduledAt - now),
        attempts: Number(jobInput.attempts) || 0
      };
      jobs.push(job);
      antiSpamState.queue.push(job);
    }

    antiSpamState.queue.sort((a, b) => (a.scheduledAt || 0) - (b.scheduledAt || 0));
    antiSpamState.totalQueued += jobs.length;

    let d1BatchPersisted = false;
    try {
      const db = await ensureD1Schema(env);
      const rawDb = typeof getRawD1Binding === "function" ? getRawD1Binding(env) : null;
      if (db && rawDb && typeof rawDb.batch === "function") {
        const CHUNK = 50;
        for (let off = 0; off < jobs.length; off += CHUNK) {
          const slice = jobs.slice(off, off + CHUNK);
          const encSlice = await Promise.all(
            slice.map((job) => d1EncryptAtRestJson(env, job, "tg_anti_spam_queue.payload_json"))
          );
          const stmts = slice.map((job, sIdx) =>
            rawDb.prepare(
              "INSERT INTO tg_anti_spam_queue (job_id, chat_id, payload_json, status, scheduled_at, created_at) VALUES (?, ?, ?, 'queued', ?, ?)"
            ).bind(job.id, job.chatId, encSlice[sIdx], job.scheduledAt, job.createdAt)
          );
          trackStat("d1Writes");
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          await rawDb.batch(stmts);
        }
        jobs.forEach(j => { j._d1Backed = true; });
        d1BatchPersisted = true;
      } else if (db) {
        for (const job of jobs) {
          trackStat("d1Writes");
          const encJobPayload = await d1EncryptAtRestJson(env, job, "tg_anti_spam_queue.payload_json");
          await db.prepare(
            "INSERT INTO tg_anti_spam_queue (job_id, chat_id, payload_json, status, scheduled_at, created_at) VALUES (?, ?, ?, 'queued', ?, ?)"
          ).bind(job.id, job.chatId, encJobPayload, job.scheduledAt, job.createdAt).run();
          job._d1Backed = true;
        }
        d1BatchPersisted = true;
      }
    } catch (e) {}

    if (!d1BatchPersisted) {
      await persistAntiSpamStateToStorage(env);
    }

    // Ein einziger Hintergrund-Timer statt N paralleler Timer
    const delayMs = Math.max(150, (Number.isFinite(earliestScheduledAt) ? earliestScheduledAt : now + 1200) - Date.now());
    if (ctx && typeof ctx.waitUntil === "function" && delayMs <= 6500) {
      const drainCap = Math.min(100, Math.max(6, jobs.length));
      ctx.waitUntil((async () => {
        await new Promise(res => setTimeout(res, delayMs + 60));
        await drainAntiSpamQueue(env, drainCap);
      })());
    }

    return jobs;
  }

  function normalizeWorkerRetentionDays(val) {
    const n = Number(val);
    return (n === 7 || n === 30 || n === 90) ? n : 30;
  }

  async function getWorkerRetentionDays(env, fallbackFromSettings) {
    if (fallbackFromSettings && (Number(fallbackFromSettings) === 7 || Number(fallbackFromSettings) === 30 || Number(fallbackFromSettings) === 90)) {
      return Number(fallbackFromSettings);
    }
    const isBrowserSandbox = typeof localStorage !== "undefined" && typeof window !== "undefined";
    const retTs = Number(memoryFallback.get("TG_LOG_RETENTION_DAYS_ts") || 0);
    if (memoryFallback.has("TG_LOG_RETENTION_DAYS") && (isBrowserSandbox || (Date.now() - retTs) < 300000)) {
      return normalizeWorkerRetentionDays(memoryFallback.get("TG_LOG_RETENTION_DAYS"));
    }
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof getEntityFromD1 === "function") {
      try {
        const fromD1 = await getEntityFromD1(env, "TG_LOG_RETENTION_DAYS", 3650 * 86400000, { ramTtlMs: 300000 });
        const d1Days = typeof fromD1 === "object" && fromD1 !== null ? fromD1.days : fromD1;
        if (d1Days) {
          const norm = normalizeWorkerRetentionDays(d1Days);
          memoryFallback.set("TG_LOG_RETENTION_DAYS", norm);
          memoryFallback.set("TG_LOG_RETENTION_DAYS_ts", Date.now());
          return norm;
        }
      } catch (e) {}
    }
    memoryFallback.set("TG_LOG_RETENTION_DAYS", 30);
    memoryFallback.set("TG_LOG_RETENTION_DAYS_ts", Date.now());
    return 30;
  }

  async function recordAndPruneWorkerActivityLog(env, newEntry = null, retentionDaysOverride = null) {
    const retentionDays = retentionDaysOverride
      ? normalizeWorkerRetentionDays(retentionDaysOverride)
      : await getWorkerRetentionDays(env, null);
    const ttlSeconds = retentionDays * 86400;
    const cutoffMs = Date.now() - (retentionDays * 86400 * 1000);

    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    let rawList = [];
    const memListTs = Number(memoryFallback.get("TG_ACTIVITY_LOG_JSON_ts") || 0);
    const isBrowserSandbox = typeof localStorage !== "undefined" && typeof window !== "undefined";
    const memList = memoryFallback.get("TG_ACTIVITY_LOG_JSON");
    if (Array.isArray(memList) && (isBrowserSandbox || (Date.now() - memListTs) < 20000)) {
      rawList = memList;
    } else {
      try {
        let loaded = null;
        if (hasD1 && typeof getEntityFromD1 === "function") {
          loaded = await getEntityFromD1(env, "TG_ACTIVITY_LOG_JSON", 365 * 86400000, { ramTtlMs: 20000 }).catch(() => null);
        }
        if (Array.isArray(loaded)) {
          rawList = loaded;
        }
      } catch (e) {}
    }

    const beforeCount = rawList.length;
    const kept = rawList.filter((item) => {
      if (!item || !item.timestamp) return true;
      const ts = new Date(item.timestamp).getTime();
      return Number.isNaN(ts) || ts >= cutoffMs;
    });
    const prunedCount = Math.max(0, beforeCount - kept.length);

    if (newEntry && typeof newEntry === "object") {
      kept.unshift({
        id: `tg_act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        ...newEntry
      });
    }

    const finalEntries = kept.slice(0, 100);
    memoryFallback.set("TG_ACTIVITY_LOG_JSON", finalEntries);
    memoryFallback.set("TG_ACTIVITY_LOG_JSON_ts", Date.now());
    memoryFallback.set("TG_LOG_RETENTION_DAYS", retentionDays);
    memoryFallback.set("TG_LOG_RETENTION_DAYS_ts", Date.now());

    if (newEntry || retentionDaysOverride !== null || prunedCount > 0) {
      if (hasD1 && typeof saveEntityToD1 === "function") {
        await saveEntityToD1(env, "TG_ACTIVITY_LOG_JSON", "activity_log", finalEntries);
      }
      if (retentionDaysOverride !== null) {
        if (hasD1 && typeof saveEntityToD1 === "function") {
          await saveEntityToD1(env, "TG_LOG_RETENTION_DAYS", "config", { days: retentionDays, updatedAt: Date.now() });
        }
      }
    }

    return { entries: finalEntries, retentionDays, ttlSeconds, prunedCount };
  }

  let isDrainingAntiSpamQueue = false;
  async function drainAntiSpamQueue(env, maxJobs = 6, forceImmediate = false, options = {}) {
    await hydrateAntiSpamStateFromStorage(env, {
      forceRefreshQueue: Boolean(options && options.refreshFromD1),
      refreshIfStale: true,
      minRefreshMs: 12000
    });
    if (isDrainingAntiSpamQueue) {
      return { drainedCount: 0, snapshot: getAntiSpamSnapshot(env) };
    }
    isDrainingAntiSpamQueue = true;
    let drainedCount = 0;
    try {
      const now = Date.now();
      const mainBotToken = getBotToken(env);
      if (mainBotToken && !env?._isCustomBotWebhook) {
        setAntiSpamMainBotToken(mainBotToken);
      }
      pruneAntiSpamSlidingWindows(now);

      let dueJobs = antiSpamState.queue
        .filter(q => {
          if (!q || q.status !== "queued") return false;
          if (forceImmediate) return true;
          const jobTok = getBotToken(env, q.customBotToken);
          const jobFloodUntil = getAntiSpamFloodWaitUntil(jobTok, q.chatId, now);
          return Math.max(q.scheduledAt || 0, jobFloodUntil) <= now;
        })
        .sort((a, b) => (a.scheduledAt || 0) - (b.scheduledAt || 0))
        .slice(0, maxJobs);

      // Atomare Multi-Isolate Lease-Sperre für D1-gesicherte Anti-Spam-Jobs (60s Lease über scheduled_at, <=80 IDs pro Statement für D1 100-Param-Limit)
      const d1ClaimTargets = dueJobs.filter(q => q && q._d1Backed && !String(q.fileId || "").startsWith("sim_burst_"));
      if (d1ClaimTargets.length > 0) {
        try {
          const db = await ensureD1Schema(env);
          if (db) {
            const claimIds = d1ClaimTargets.map(q => String(q.id));
            const leaseUntil = Date.now() + 60000;
            const claimNow = Date.now();
            const CLAIM_CHUNK = 80;
            const claimedSet = new Set();
            let usedReturning = true;
            for (let off = 0; off < claimIds.length; off += CLAIM_CHUNK) {
              const part = claimIds.slice(off, off + CLAIM_CHUNK);
              const placeholders = part.map((_, i) => `?${i + (forceImmediate ? 2 : 3)}`).join(", ");
              trackStat("d1Writes");
              if (usedReturning) {
                try {
                  const claimRes = forceImmediate
                    ? await db.prepare(
                        `UPDATE tg_anti_spam_queue SET scheduled_at = ?1 WHERE job_id IN (${placeholders}) AND status = 'queued' RETURNING job_id`
                      ).bind(leaseUntil, ...part).all()
                    : await db.prepare(
                        `UPDATE tg_anti_spam_queue SET scheduled_at = ?1 WHERE job_id IN (${placeholders}) AND status = 'queued' AND scheduled_at <= ?2 RETURNING job_id`
                      ).bind(leaseUntil, claimNow, ...part).all();
                  for (const r of (claimRes?.results || [])) {
                    if (r?.job_id) claimedSet.add(String(r.job_id));
                  }
                  continue;
                } catch (_retErr) {
                  usedReturning = false;
                }
              }
              // Fallback für Mock-/Sandbox-D1 ohne RETURNING
              if (forceImmediate) {
                await db.prepare(`UPDATE tg_anti_spam_queue SET scheduled_at = ?1 WHERE job_id IN (${placeholders}) AND status = 'queued'`).bind(leaseUntil, ...part).run().catch(() => {});
              } else {
                await db.prepare(`UPDATE tg_anti_spam_queue SET scheduled_at = ?1 WHERE job_id IN (${placeholders}) AND status = 'queued' AND scheduled_at <= ?2`).bind(leaseUntil, claimNow, ...part).run().catch(() => {});
              }
            }
            if (usedReturning) {
              dueJobs = dueJobs.filter(q => !q._d1Backed || String(q.fileId || "").startsWith("sim_burst_") || claimedSet.has(String(q.id)));
            }
          }
        } catch (_claimErr) {}
      }

      // Moderne Telegram Bot API 7.0+ copyMessages-Bündelung für aufeinanderfolgende Quellgruppen-Jobs
      // NUR bündeln, wenn weder Custom-Caption noch Correlation-Tag noch Cover benötigt wird
      // (sonst einzeln per copyMessage senden, damit keine Original-Quell-Captions geleakt werden).
      const canBatchWithCopyMessages = (job) => {
        if (!job) return false;
        if (String(job.caption || "").trim().length > 0) return false;
        if (String(job.correlationTag || job.correlation_tag || "").trim().length > 0) return false;
        if (job.requireCustomCaption || job.posterUrl || job.backdropUrl || job.coverUrl) return false;
        return true;
      };

      const handledJobIds = new Set();
      const floodHitScopes = new Set();
      let idx = 0;
      while (idx < dueJobs.length) {
        const firstJob = dueJobs[idx];
        const firstRef = parseTgExportRef(firstJob?.fileId, env, firstJob?.sourceBridgeChatId);
        const firstToken = getBotToken(env, firstJob?.customBotToken);
        const firstScopeKey = buildFloodWaitScopeKey(firstToken, firstJob?.chatId);
        const safeCopyBatchCap = getSafeCopyMessagesBatchCap(firstJob?.chatId);
        if (
          firstRef &&
          firstToken &&
          safeCopyBatchCap >= 2 &&
          !floodHitScopes.has(firstScopeKey) &&
          canBatchWithCopyMessages(firstJob) &&
          !String(firstJob.fileId || "").startsWith("sim_burst_")
        ) {
          const group = [firstJob];
          const msgIds = [firstRef.messageId];
          let look = idx + 1;
          while (look < dueJobs.length && group.length < safeCopyBatchCap) {
            const nextJob = dueJobs[look];
            const nextRef = parseTgExportRef(nextJob?.fileId, env, nextJob?.sourceBridgeChatId);
            const nextToken = getBotToken(env, nextJob?.customBotToken);
            if (
              nextRef &&
              canBatchWithCopyMessages(nextJob) &&
              nextToken === firstToken &&
              String(nextJob.chatId || "") === String(firstJob.chatId || "") &&
              String(nextJob.targetTopicId || "") === String(firstJob.targetTopicId || "") &&
              nextRef.fromChatId === firstRef.fromChatId &&
              nextRef.messageId > msgIds[msgIds.length - 1]
            ) {
              group.push(nextJob);
              msgIds.push(nextRef.messageId);
              look++;
            } else {
              break;
            }
          }
          if (group.length >= 2) {
            const startBatchMs = Date.now();
            group.forEach(j => {
              j.status = "sending";
              j.attempts = (j.attempts || 0) + 1;
            });
            const batchRes = await tgApi(env).copyMessagesBatch(firstJob.chatId, firstRef.fromChatId, msgIds, {
              customBotToken: firstJob.customBotToken,
              messageThreadId: firstJob.targetTopicId,
              removeCaption: true
            }).catch(() => null);
            if (batchRes && batchRes.ok) {
              const delIds = new Set(group.map(j => j.id));
              group.forEach(j => handledJobIds.add(j.id));
              drainedCount += group.length;
              antiSpamState.totalDrained += group.length;
              antiSpamState.queue = antiSpamState.queue.filter(q => !delIds.has(q.id));
              for (const j of group) {
                antiSpamState.recentProcessed.unshift({
                  id: j.id,
                  chatId: j.chatId,
                  title: j.title,
                  quality: j.quality,
                  method: `copyMessages (Batch x${group.length})`,
                  reason: j.reason,
                  waitedMs: Math.max(0, Date.now() - (j.createdAt || startBatchMs)),
                  completedAt: Date.now(),
                  status: "delivered"
                });
              }
              if (antiSpamState.recentProcessed.length > 25) {
                antiSpamState.recentProcessed = antiSpamState.recentProcessed.slice(0, 25);
              }
              try {
                const db = await ensureD1Schema(env);
                if (db) {
                  trackStat("d1Writes");
                  const stmts = group.map(j => db.prepare("DELETE FROM tg_anti_spam_queue WHERE job_id = ?").bind(j.id));
                  if (typeof db.batch === "function" && stmts.length > 1) {
                    await db.batch(stmts);
                  } else {
                    for (const st of stmts) await st.run();
                  }
                }
              } catch (e) {}
              if (typeof recordAndPruneWorkerActivityLog === "function") {
                await recordAndPruneWorkerActivityLog(env, {
                  eventType: "delivery",
                  status: "success",
                  deliveryMode: firstJob.targetMode || "dm",
                  method: `copyMessages (Batch x${group.length})`,
                  title: `${firstJob.title} (+${group.length - 1} weitere)`,
                  targetChatId: firstJob.chatId,
                  durationMs: Math.max(1, Date.now() - startBatchMs),
                  summary: `⚡ ${group.length} Queue-Jobs in 1 copyMessages-Aufruf an ${firstJob.chatId} zugestellt`
                });
              }
              idx = look;
              continue;
            } else if (batchRes && batchRes.throttled429) {
              const safeFloodUntil = getAntiSpamFloodWaitUntil(firstToken, firstJob.chatId, Date.now());
              const cappedRetrySec = Math.min(ANTI_SPAM_LIMITS.MAX_RETRY_AFTER_SEC, Math.max(1, Number(batchRes.retryAfter || 5)));
              const retryAfterMs = Math.max(2000, cappedRetrySec * 1000);
              const retryUntil = Math.max(Date.now() + retryAfterMs, safeFloodUntil);
              group.forEach(j => {
                handledJobIds.add(j.id);
                j.status = "queued";
                j.attempts = Math.max(0, (j.attempts || 1) - 1);
                j.scheduledAt = retryUntil;
                j.reason = `429 retry_after (${cappedRetrySec}s)`;
              });
              try {
                const db = await ensureD1Schema(env);
                if (db) {
                  trackStat("d1Writes");
                  const encGroup = await Promise.all(
                    group.map(j => d1EncryptAtRestJson(env, j, "tg_anti_spam_queue.payload_json"))
                  );
                  const updStmts = group.map((j, gIdx) =>
                    db.prepare("UPDATE tg_anti_spam_queue SET scheduled_at = ?1, payload_json = ?2 WHERE job_id = ?3")
                      .bind(retryUntil, encGroup[gIdx], j.id)
                  );
                  if (typeof db.batch === "function" && updStmts.length > 1) {
                    await db.batch(updStmts);
                  } else {
                    for (const st of updStmts) await st.run();
                  }
                }
              } catch (_updBatch429Err) {}
              floodHitScopes.add(firstScopeKey);
              idx = look;
              continue;
            } else {
              // Fallback: Einzeln versuchen (z. B. falls 1 gelöschte Nachricht im Batch war)
              group.forEach(j => {
                j.status = "queued";
                j.attempts = Math.max(0, (j.attempts || 1) - 1);
              });
            }
          }
        }
        idx++;
      }

      const MAX_SINGLE_JOBS_PER_DRAIN = 8; // Cloudflare Free Worker 50-Subrequest-Schutzbudget
      const sentSingleScopeKeys = new Set();
      const deliveredSingleJobIds = [];
      const deferredSingleJobIds = [];
      let singleJobsAttempted = 0;

      for (const job of dueJobs) {
        if (handledJobIds.has(job.id)) continue;
        const chatKey = String(job.chatId || "").trim();
        const effectiveToken = getBotToken(env, job.customBotToken);
        const jobScopeKey = buildFloodWaitScopeKey(effectiveToken, chatKey);
        const safeLoopFlood = getAntiSpamFloodWaitUntil(effectiveToken, chatKey, Date.now());
        if (
          floodHitScopes.has(jobScopeKey) ||
          (!forceImmediate && safeLoopFlood > Date.now()) ||
          singleJobsAttempted >= MAX_SINGLE_JOBS_PER_DRAIN ||
          (!forceImmediate && chatKey && sentSingleScopeKeys.has(jobScopeKey))
        ) {
          if (job._d1Backed && !String(job.fileId || "").startsWith("sim_burst_")) {
            deferredSingleJobIds.push(String(job.id));
          }
          continue;
        }
        singleJobsAttempted += 1;
        if (chatKey) sentSingleScopeKeys.add(jobScopeKey);
        job.status = "sending";
        job.attempts = (job.attempts || 0) + 1;
        const startMs = Date.now();
        let deliveredOk = false;
        let simulated = false;
        let permanentFail = false;
        let jobHitFlood429 = false;
        let errorMsg = "";

        try {
          const safeFileId = String(job.fileId || "");
          if (!effectiveToken || safeFileId.startsWith("sim_burst_")) {
            // Sandbox- oder Simulations-Job
            simulated = true;
            deliveredOk = true;
            recordActualTelegramSendSlot(job.chatId);
          } else if (safeFileId.startsWith("tmdb_card_")) {
            const isJobCustomBot = Boolean(effectiveToken && mainBotToken && effectiveToken !== mainBotToken);
            const msgRes = await tgApi({
              ...env,
              TELEGRAM_BOT_TOKEN: effectiveToken,
              BOT_TOKEN: effectiveToken,
              _isCustomBotWebhook: Boolean(env?._isCustomBotWebhook || isJobCustomBot)
            }).sendMessage(
              job.chatId,
              job.caption || `🎬 *${escapeMd(job.title)}*`,
              job.targetTopicId && /^\d+$/.test(job.targetTopicId)
                ? { message_thread_id: parseInt(job.targetTopicId, 10), _fromAntiSpamQueue: true }
                : { _fromAntiSpamQueue: true }
            );
            const isForbidden403 = Boolean(
              msgRes && (
                msgRes.guestOrBlocked ||
                Number(msgRes.status) === 403 ||
                (msgRes.ok === false && /\b403\b|forbidden|blocked by the user|bot can't initiate/i.test(String(msgRes.error || msgRes.description || "")))
              )
            );
            deliveredOk = Boolean(msgRes && msgRes.ok !== false && !msgRes._throttled429 && !isForbidden403);
            if (msgRes && msgRes._throttled429) {
              errorMsg = `429 retry_after (${msgRes.retryAfter || 5}s)`;
              jobHitFlood429 = true;
              floodHitScopes.add(jobScopeKey);
            } else if (isForbidden403) {
              permanentFail = true;
              errorMsg = redactTelegramBotTokens(msgRes.error || msgRes.description || "HTTP 403 Forbidden (Bot blockiert oder Chat nicht gestartet)", job.customBotToken).slice(0, 180);
            } else if (msgRes && msgRes.ok === false) {
              errorMsg = redactTelegramBotTokens(msgRes.error || msgRes.description || "sendMessage fehlgeschlagen", job.customBotToken).slice(0, 180);
            }
          } else {
            const sent = await tgApi(env).deliverMediaOrCopyFromSource(job.chatId, safeFileId, job.caption, {
              customBotToken: job.customBotToken,
              messageThreadId: job.targetTopicId,
              sourceBridgeChatId: job.sourceBridgeChatId,
              posterUrl: job.posterUrl || "",
              backdropUrl: job.backdropUrl || "",
              coverUrl: job.coverUrl || "",
              tmdbId: job.tmdbId || null,
              typeCode: job.typeCode || "",
              _fromAntiSpamQueue: true
            });
            deliveredOk = Boolean(sent && sent.ok);
            if (!deliveredOk) {
              if (sent && (sent.guestOrBlocked || Number(sent.status) === 403)) {
                permanentFail = true;
                errorMsg = redactTelegramBotTokens(sent.error || sent.description || "HTTP 403 Forbidden", job.customBotToken).slice(0, 180);
              } else {
                const curFlood = getAntiSpamFloodWaitUntil(effectiveToken, chatKey, Date.now());
                if (curFlood > Date.now()) {
                  errorMsg = `429 retry_after (${Math.ceil((curFlood - Date.now()) / 1000)}s)`;
                  jobHitFlood429 = true;
                  floodHitScopes.add(jobScopeKey);
                } else if (sent && (sent.error || sent.description)) {
                  errorMsg = redactTelegramBotTokens(sent.error || sent.description, job.customBotToken).slice(0, 180);
                }
              }
            }
          }
        } catch (err) {
          errorMsg = redactTelegramBotTokens(err?.message || "Queue-Versand fehlgeschlagen", job.customBotToken).slice(0, 180);
        }

        if (deliveredOk) {
          drainedCount += 1;
          antiSpamState.totalDrained += 1;
          antiSpamState.queue = antiSpamState.queue.filter(q => q.id !== job.id);
          antiSpamState.recentProcessed.unshift({
            id: job.id,
            chatId: job.chatId,
            title: job.title,
            quality: job.quality,
            method: simulated ? `${job.method} (Queue/Sandbox)` : `${job.method} (Queue)`,
            reason: job.reason,
            waitedMs: Math.max(0, Date.now() - (job.createdAt || startMs)),
            completedAt: Date.now(),
            status: "delivered"
          });
          if (antiSpamState.recentProcessed.length > 25) {
            antiSpamState.recentProcessed = antiSpamState.recentProcessed.slice(0, 25);
          }
          if (job._d1Backed) {
            deliveredSingleJobIds.push(String(job.id));
          }

          if (typeof recordAndPruneWorkerActivityLog === "function") {
            await recordAndPruneWorkerActivityLog(env, {
              eventType: "delivery",
              status: "success",
              deliveryMode: job.targetMode || "dm",
              method: `${job.method} (Anti-Spam Queue)`,
              title: `${job.title} (${job.quality})`,
              targetChatId: job.chatId,
              durationMs: Math.max(1, Date.now() - (job.createdAt || startMs)),
              summary: `⏳➔✅ Aus Warteschleife zugestellt an ${job.chatId} (${job.reason})`
            });
          }
        } else {
          // Bei 429 Flood-Wait niemals einen permanenten Fehlversuch abziehen (sonst werden gültige Lieferungen gelöscht!)
          if (jobHitFlood429) {
            job.attempts = Math.max(0, (job.attempts || 1) - 1);
          }
          // Bei permanentem HTTP 403 (guestOrBlocked) sofort als "failed" markieren (nie "delivered", kein Retry)
          if (!permanentFail && (jobHitFlood429 || job.attempts < 3)) {
            job.status = "queued";
            const safeFloodUntil = getAntiSpamFloodWaitUntil(effectiveToken, chatKey, Date.now());
            const floodDelta = Math.max(0, safeFloodUntil - Date.now());
            const extraWait = Math.max(2000, floodDelta, 1500 * Math.max(1, job.attempts));
            job.scheduledAt = Date.now() + extraWait;
            job.reason = errorMsg || `Retry #${Math.max(1, job.attempts)} nach Anti-Spam Pause`;
            try {
              const db = await ensureD1Schema(env);
              if (db) {
                trackStat("d1Writes");
                const encJobPayload = await d1EncryptAtRestJson(env, job, "tg_anti_spam_queue.payload_json");
                await db.prepare(
                  "UPDATE tg_anti_spam_queue SET scheduled_at = ?1, payload_json = ?2 WHERE job_id = ?3"
                ).bind(job.scheduledAt, encJobPayload, job.id).run();
              }
            } catch (_updErr) {}
          } else {
            antiSpamState.queue = antiSpamState.queue.filter(q => q.id !== job.id);
            antiSpamState.recentProcessed.unshift({
              id: job.id,
              chatId: job.chatId,
              title: job.title,
              quality: job.quality,
              method: job.method,
              reason: errorMsg || (permanentFail ? "HTTP 403 Forbidden" : "Max. Versuche erreicht"),
              waitedMs: Math.max(0, Date.now() - (job.createdAt || startMs)),
              completedAt: Date.now(),
              status: "failed"
            });
            if (antiSpamState.recentProcessed.length > 25) {
              antiSpamState.recentProcessed = antiSpamState.recentProcessed.slice(0, 25);
            }
            if (job._d1Backed) {
              deliveredSingleJobIds.push(String(job.id));
            }
          }
        }
      }

      // Gebündeltes D1-Cleanup (1 Subrequest statt N Einzel-DELETEs) + schnelle Lease-Freigabe für verschobene Jobs
      if (deliveredSingleJobIds.length > 0 || deferredSingleJobIds.length > 0) {
        try {
          const db = await ensureD1Schema(env);
          if (db) {
            if (deliveredSingleJobIds.length > 0) {
              const DEL_CHUNK = 80;
              for (let off = 0; off < deliveredSingleJobIds.length; off += DEL_CHUNK) {
                const part = deliveredSingleJobIds.slice(off, off + DEL_CHUNK);
                const ph = part.map((_, i) => `?${i + 1}`).join(", ");
                trackStat("d1Writes");
                await db.prepare(`DELETE FROM tg_anti_spam_queue WHERE job_id IN (${ph})`).bind(...part).run();
              }
            }
            if (deferredSingleJobIds.length > 0) {
              const nowWakeMs = Date.now();
              const deferredSet = new Set(deferredSingleJobIds);
              let minScopedFloodWake = Infinity;
              for (const qJob of dueJobs) {
                if (!qJob || !deferredSet.has(String(qJob.id))) continue;
                const qTok = getBotToken(env, qJob.customBotToken);
                const qChat = String(qJob.chatId || "").trim();
                const qFlood = getAntiSpamFloodWaitUntil(qTok, qChat, nowWakeMs);
                if (qFlood > nowWakeMs && qFlood < minScopedFloodWake) {
                  minScopedFloodWake = qFlood;
                }
              }
              const maxWakeMs = nowWakeMs + ANTI_SPAM_LIMITS.MAX_RETRY_AFTER_SEC * 1000;
              const defaultWakeMs = nowWakeMs + ANTI_SPAM_LIMITS.SINGLE_CHAT_MIN_INTERVAL_MS;
              const nextWakeAt = Number.isFinite(minScopedFloodWake)
                ? Math.min(maxWakeMs, Math.max(defaultWakeMs, minScopedFloodWake))
                : defaultWakeMs;
              const DEF_CHUNK = 80;
              for (let off = 0; off < deferredSingleJobIds.length; off += DEF_CHUNK) {
                const part = deferredSingleJobIds.slice(off, off + DEF_CHUNK);
                const ph = part.map((_, i) => `?${i + 2}`).join(", ");
                trackStat("d1Writes");
                await db.prepare(`UPDATE tg_anti_spam_queue SET scheduled_at = ?1 WHERE job_id IN (${ph}) AND status = 'queued'`).bind(nextWakeAt, ...part).run();
              }
            }
          }
        } catch (_batchCleanupErr) {}
      }

      if (dueJobs.length > 0) {
        await persistAntiSpamStateToStorage(env);
      }
    } finally {
      isDrainingAntiSpamQueue = false;
    }
    return {
      drainedCount,
      snapshot: getAntiSpamSnapshot(env)
    };
  }

  // --- Bot API 8.3 Video-Cover-Embedding Modus ("backdrop" | "poster" | "off") ---
  function normalizeVideoCoverMode(val) {
    const v = String(val || "").trim().toLowerCase();
    if (v === "poster" || v === "off" || v === "backdrop") return v;
    return "backdrop";
  }

  async function getVideoCoverMode(env) {
    const isBrowserSandbox = typeof localStorage !== "undefined" && typeof window !== "undefined";
    const coverTs = Number(memoryFallback.get("TG_VIDEO_COVER_MODE_ts") || 0);
    if (memoryFallback.has("TG_VIDEO_COVER_MODE") && (isBrowserSandbox || (Date.now() - coverTs) < 300000)) {
      return normalizeVideoCoverMode(memoryFallback.get("TG_VIDEO_COVER_MODE"));
    }
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof getEntityFromD1 === "function") {
      try {
        const fromD1 = await getEntityFromD1(env, "TG_VIDEO_COVER_MODE", 3650 * 86400000, { ramTtlMs: 300000 });
        const d1Val = typeof fromD1 === "string" ? fromD1 : (fromD1 && typeof fromD1 === "object" ? fromD1.mode : "");
        if (d1Val) {
          const mode = normalizeVideoCoverMode(d1Val);
          memoryFallback.set("TG_VIDEO_COVER_MODE", mode);
          memoryFallback.set("TG_VIDEO_COVER_MODE_ts", Date.now());
          return mode;
        }
      } catch (e) {}
    }
    memoryFallback.set("TG_VIDEO_COVER_MODE", "backdrop");
    memoryFallback.set("TG_VIDEO_COVER_MODE_ts", Date.now());
    return "backdrop";
  }

  async function setVideoCoverMode(env, modeInput) {
    const mode = normalizeVideoCoverMode(modeInput);
    memoryFallback.set("TG_VIDEO_COVER_MODE", mode);
    memoryFallback.set("TG_VIDEO_COVER_MODE_ts", Date.now());
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof saveEntityToD1 === "function") {
      try {
        await saveEntityToD1(env, "TG_VIDEO_COVER_MODE", "config", { mode, updatedAt: Date.now() });
      } catch (e) {}
    }
    return mode;
  }

  function toHighResTmdbImageUrl(rawUrlOrPath, size = "w1280") {
    const raw = String(rawUrlOrPath || "").trim();
    if (!raw || raw.includes("placehold.co")) return "";
    if (raw.startsWith("https://image.tmdb.org/t/p/")) {
      return raw.replace(/\/t\/p\/(?:w\d+|original)\//, `/t/p/${size}/`);
    }
    if (/^https:\/\//i.test(raw)) {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol !== "https:" || parsed.username || parsed.password) return "";
        if (parsed.port && parsed.port !== "443") return "";
        const host = String(parsed.hostname || "").toLowerCase();
        if (!host || !host.includes(".")) return "";
        if (
          host === "localhost" ||
          host.endsWith(".localhost") ||
          host.endsWith(".local") ||
          host.endsWith(".internal") ||
          host.endsWith(".arpa") ||
          /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
          host.includes(":")
        ) {
          return "";
        }
        return parsed.toString();
      } catch (_e) {
        return "";
      }
    }
    if (raw.startsWith("/") && !raw.startsWith("//")) {
      return `https://image.tmdb.org/t/p/${size}${raw}`;
    }
    return "";
  }

  async function resolveVideoCoverUrlForDelivery(env, extraOpts = {}) {
    if (!extraOpts || extraOpts.disableCover === true) return "";
    const mode = extraOpts.coverModeOverride
      ? normalizeVideoCoverMode(extraOpts.coverModeOverride)
      : await getVideoCoverMode(env);
    if (mode === "off") return "";

    const explicitCover = toHighResTmdbImageUrl(extraOpts.coverUrl, mode === "poster" ? "w780" : "w1280");
    if (explicitCover) return explicitCover;

    let backdropCandidate = toHighResTmdbImageUrl(extraOpts.backdropUrl, "w1280");
    let posterCandidate = toHighResTmdbImageUrl(extraOpts.posterUrl, "w780");

    // Falls weder Backdrop noch Poster übergeben wurden, versuche anhand von tmdbId aus D1 aufzulösen (inkl. details_json.external_poster_url)
    const tmdbId = Number(extraOpts.tmdbId || 0);
    if (!backdropCandidate && !posterCandidate && tmdbId > 0) {
      const typeCode = String(extraOpts.typeCode || "m").toLowerCase().startsWith("s") ? "s" : "m";
      try {
        const db = await ensureD1Schema(env);
        if (db) {
          const table = typeCode === "s" ? "series" : "movies";
          const row = await db.prepare(
            `SELECT poster_path, backdrop_path, json_extract(details_json, '$.external_poster_url') AS external_poster_url FROM ${table} WHERE tmdb_id = ?1 LIMIT 1`
          ).bind(tmdbId).first().catch(() => null);
          if (row) {
            backdropCandidate = toHighResTmdbImageUrl(row.backdrop_path, "w1280");
            posterCandidate = toHighResTmdbImageUrl(row.poster_path || row.external_poster_url, "w780");
          }
        }
        // Selbstheilender Fallback: Falls D1 noch kein Cover hat, gecachte/live Metadaten nachladen
        if (!backdropCandidate && !posterCandidate && tmdbId < 8000000 && typeof hasSubrequestBudget === "function" && hasSubrequestBudget(36)) {
          const fetchedDet = typeCode === "s"
            ? (typeof fetchSeriesDetails === "function" ? await fetchSeriesDetails(env, tmdbId).catch(() => null) : null)
            : (typeof fetchMovieDetails === "function" ? await fetchMovieDetails(env, tmdbId).catch(() => null) : null);
          if (fetchedDet) {
            backdropCandidate = toHighResTmdbImageUrl(fetchedDet.backdrop_path, "w1280");
            posterCandidate = toHighResTmdbImageUrl(fetchedDet.poster_path || fetchedDet.external_poster_url, "w780");
          }
        }
      } catch (e) {}
    }

    if (mode === "poster") {
      return posterCandidate || backdropCandidate || "";
    }
    return backdropCandidate || posterCandidate || "";
  }

  // --- Worker Geschwindigkeits-Profile (Cloudflare Free-Tier Turbo vs. Ausgewogen vs. Paid Pro) ---
  const WORKER_SPEED_PROFILES = {
    free_turbo: {
      id: "free_turbo",
      label: "🛡️ Cloudflare Free-Tier Turbo (<10ms CPU Micro-Batch)",
      batchSize: 4,
      wallClockLimitMs: 3600,
      subrequestGuard: 18,
      midBatchSubrequestGuard: 18,
      tmdbTimeoutMs: 2000,
      fallbackMode: "smart_emergency", // Nur TMDb DE/EN + 1,5s Notfall-Fallback wenn 0 TMDb-Treffer & Budget frei
      fallbackTimeoutMs: 1500
    },
    balanced: {
      id: "balanced",
      label: "⚖️ Ausgewogen (Standard)",
      batchSize: 8,
      wallClockLimitMs: 4800,
      subrequestGuard: 26,
      midBatchSubrequestGuard: 26,
      tmdbTimeoutMs: 2400,
      fallbackMode: "balanced",
      fallbackTimeoutMs: 2000
    },
    paid_pro: {
      id: "paid_pro",
      label: "🚀 Cloudflare Paid ($5 Plan / High-Throughput)",
      batchSize: 24,
      wallClockLimitMs: 6800,
      subrequestGuard: 40,
      midBatchSubrequestGuard: 40,
      tmdbTimeoutMs: 3500,
      fallbackMode: "deep",
      fallbackTimeoutMs: 3200
    }
  };

  // --- Echtzeit Worker-Health-Monitor Telemetrie & CPU-Schätzung (<10ms Cloudflare Free-Tier Guard) ---
  if (!globalThis.__WORKER_HEALTH_HISTORY) {
    globalThis.__WORKER_HEALTH_HISTORY = [];
  }
  const activeWorkerTelemetry = {
    requestStartMs: 0,
    syncCpuAccumMs: 0,
    d1OpsCount: 0,
    jsonBytesParsed: 0,
    cacheHit: false,
    route: ""
  };

  function getActiveWorkerTelemetry() {
    const reqCtx = typeof getActiveWorkerRequestContext === "function" ? getActiveWorkerRequestContext() : null;
    if (reqCtx && reqCtx.telemetry) return reqCtx.telemetry;
    return activeWorkerTelemetry;
  }

  function beginWorkerRequestTelemetry(route = "") {
    const tel = getActiveWorkerTelemetry();
    tel.requestStartMs = Date.now();
    tel.syncCpuAccumMs = 0;
    tel.d1OpsCount = 0;
    tel.jsonBytesParsed = 0;
    tel.cacheHit = false;
    tel.route = String(route || "");
  }

  function recordWorkerSyncCpuSpan(ms = 0, jsonBytes = 0, d1Ops = 0) {
    const tel = getActiveWorkerTelemetry();
    if (ms > 0) tel.syncCpuAccumMs += Number(ms);
    if (jsonBytes > 0) tel.jsonBytesParsed += Number(jsonBytes);
    if (d1Ops > 0) tel.d1OpsCount += Number(d1Ops);
  }

  function buildWorkerHealthSnapshot(extra = {}) {
    const tel = getActiveWorkerTelemetry();
    const now = Date.now();
    const wallMs = tel.requestStartMs > 0
      ? Math.max(1, now - tel.requestStartMs)
      : 1;
    const subreqs = typeof getInvocationSubrequests === "function" ? getInvocationSubrequests() : 0;
    const d1Ops = Math.max(tel.d1OpsCount, Number(extra.d1Ops || 0));
    const jsonKb = tel.jsonBytesParsed / 1024;
    // Realistische Cloudflare V8 Isolate CPU-Kalkulation (Sync-JS + JSON-Serialisierung + Subrequest/D1-Binding-Overhead)
    const rawCpuEst = 0.45 +
      tel.syncCpuAccumMs +
      (jsonKb * 0.085) +
      (d1Ops * 0.38) +
      (subreqs * 0.28);
    const cpuMs = Number(Math.min(25, Math.max(0.4, rawCpuEst)).toFixed(2));
    const approachingLimit = cpuMs >= 6.4 || subreqs >= 14 || wallMs >= 3000;
    const criticalLimit = cpuMs >= 8.2 || subreqs >= 22 || wallMs >= 4600;
    const status = criticalLimit ? "critical" : approachingLimit ? "warning" : "optimal";
    const recommendedBatchSize = criticalLimit ? 1 : approachingLimit ? 2 : 4;
    const cooldownMs = criticalLimit ? 2600 : approachingLimit ? 1200 : 0;
    const entry = {
      ts: now,
      route: tel.route || extra.route || "/api/tma",
      cpuMs,
      wallMs,
      subrequests: subreqs,
      d1Ops,
      cacheHit: Boolean(tel.cacheHit || extra.cacheHit),
      status,
      recommendedBatchSize,
      cooldownMs
    };
    const hist = globalThis.__WORKER_HEALTH_HISTORY;
    hist.unshift(entry);
    if (hist.length > 20) hist.length = 20;
    return {
      ...entry,
      recentHistory: hist.slice(0, 12)
    };
  }

  // --- Webhook-Passwort (secret_token) 0ms Edge-Gatekeeper & Anti-Retry-Storm Schutz ---
  if (!globalThis.__RECENT_TG_UPDATE_IDS) {
    globalThis.__RECENT_TG_UPDATE_IDS = new Set();
  }

  function isDuplicateTelegramUpdateId(updateId, scopeKey = "main") {
    const idNum = Number(updateId || 0);
    if (!idNum) return false;
    const set = globalThis.__RECENT_TG_UPDATE_IDS;
    const scopedId = scopeKey && scopeKey !== "main" ? `${scopeKey}:${idNum}` : idNum;
    if (set.has(scopedId)) return true;
    set.add(scopedId);
    if (set.size > 1000) {
      const firstVal = set.values().next().value;
      if (firstVal !== undefined) set.delete(firstVal);
    }
    return false;
  }

  function sanitizeWebhookSecretToken(rawSecret) {
    // Offizielle Telegram setWebhook secret_token Vorgabe: 1-256 Zeichen, nur A-Z, a-z, 0-9, _ und -
    if (rawSecret === null || rawSecret === undefined || typeof rawSecret === "object") {
      return "";
    }
    const clean = String(rawSecret)
      .trim()
      .replace(/[^A-Za-z0-9_-]/g, "_")
      .slice(0, 128);
    // Selbstheilung gegen frühere Objekt-Serialisierung ("[object Object]" -> "_object_Object_")
    if (clean === "_object_Object_" || clean === "object_Object") return "";
    return clean;
  }

  function getBotToken(env, overrideToken = "") {
    const ov = String(overrideToken || "").trim();
    if (ov && /^\d{5,15}:[A-Za-z0-9_-]{20,100}$/.test(ov)) return ov;
    return String(env?.TELEGRAM_BOT_TOKEN || env?.BOT_TOKEN || "").trim();
  }

  function parseTgExportRef(fileIdOrRef, env = null, sourceBridgeChatId = "") {
    const m = String(fileIdOrRef || "").trim().match(/^tg_export_(-?\d+)_(\d+)$/i);
    if (!m) return null;
    const rawChannelId = String(m[1] || "").trim();
    const messageId = parseInt(m[2], 10);
    if (!Number.isInteger(messageId) || messageId <= 0) return null;
    const explicitBridge = String(sourceBridgeChatId || "").trim();
    const parsedChannelChatId = (rawChannelId && rawChannelId !== "0")
      ? (rawChannelId.startsWith("-100") || rawChannelId.startsWith("-") ? rawChannelId : `-100${rawChannelId}`)
      : "";
    const fallbackEnvBridge = String(env?.SOURCE_GROUP_CHAT_ID || "").trim();
    const fromChatId = explicitBridge || parsedChannelChatId || fallbackEnvBridge;
    if (!fromChatId) return null;
    return { rawChannelId, fromChatId, messageId };
  }

  const WEBHOOK_CONFIG_CACHE_TTL_MS = 300000;
  const WEBHOOK_SECRET_GRACE_WINDOW_MS = 300000;
  const WEBHOOK_MISMATCH_REVAL_MIN_INTERVAL_MS = 10000;

  async function getWebhookSecurityConfig(env, options = {}) {
    const forceRefresh = Boolean(options?.forceRefresh);
    if (
      !forceRefresh &&
      globalThis.__WEBHOOK_SECURITY_CONFIG_CACHE &&
      (Date.now() - Number(globalThis.__WEBHOOK_SECURITY_CONFIG_CACHE.loadedAt || 0)) < WEBHOOK_CONFIG_CACHE_TTL_MS
    ) {
      return globalThis.__WEBHOOK_SECURITY_CONFIG_CACHE;
    }
    const envSecret = sanitizeWebhookSecretToken(env?.WEBHOOK_SECRET_TOKEN || env?.WEBHOOK_SECRET || env?.TELEGRAM_WEBHOOK_SECRET || "");
    let secretToken = envSecret;
    let previousSecretToken = "";
    let previousSecretExpiresAt = 0;
    let maxConnections = 8;
    let explicitlyDisabled = false;
    let updatedAt = 0;
    let source = envSecret ? "env" : "none";
    const isBrowserSandbox = typeof localStorage !== "undefined" && typeof window !== "undefined";

    const applyStoredObj = (obj, srcLabel) => {
      if (!obj || typeof obj !== "object") return false;
      if (obj.secretToken !== undefined) {
        const storedTok = sanitizeWebhookSecretToken(obj.secretToken);
        // Env-Secret ist verbindliche Mindestgrenze: D1 darf ein konfiguriertes envSecret nicht leeren/deaktivieren.
        secretToken = storedTok || envSecret;
      }
      if (obj.previousSecretToken !== undefined) previousSecretToken = sanitizeWebhookSecretToken(obj.previousSecretToken);
      if (obj.previousSecretExpiresAt) previousSecretExpiresAt = Number(obj.previousSecretExpiresAt) || 0;
      if (obj.maxConnections) maxConnections = Math.min(40, Math.max(1, Number(obj.maxConnections) || 8));
      if (obj.explicitlyDisabled !== undefined) explicitlyDisabled = envSecret ? false : Boolean(obj.explicitlyDisabled);
      else if (obj.secretToken === "") explicitlyDisabled = !envSecret;
      updatedAt = Number(obj.updatedAt || 0);
      source = srcLabel;
      return true;
    };

    try {
      const memCfg = isBrowserSandbox ? memoryFallback.get("TG_WEBHOOK_SECURITY_CONFIG_V1") : null;
      if (memCfg && typeof memCfg === "object") {
        applyStoredObj(memCfg, "memory");
      } else {
        const d1Cfg = typeof getEntityFromD1 === "function"
          ? await getEntityFromD1(env, "TG_WEBHOOK_SECURITY_CONFIG_V1", 365 * 86400000, {
              bypassMemoryCache: true,
              ramTtlMs: WEBHOOK_CONFIG_CACHE_TTL_MS
            }).catch(() => null)
          : null;
        if (d1Cfg && typeof d1Cfg === "object") {
          applyStoredObj(d1Cfg, "d1");
        }
      }
    } catch (e) {}

    // Sicherheits-Invariante: Wenn envSecret gesetzt ist, darf es niemals auf leer/deaktiviert zurückfallen.
    if (envSecret && !secretToken) {
      secretToken = envSecret;
      explicitlyDisabled = false;
    }

    // Expire stale previousSecretToken cleanly
    if (previousSecretExpiresAt && Date.now() > previousSecretExpiresAt) {
      previousSecretToken = "";
      previousSecretExpiresAt = 0;
    }

    const envSecretConflict = Boolean(
      envSecret && (
        explicitlyDisabled ||
        (source !== "env" && secretToken !== envSecret)
      )
    );

    const cfg = {
      secretToken,
      previousSecretToken,
      previousSecretExpiresAt,
      maxConnections,
      explicitlyDisabled,
      updatedAt,
      source,
      hasEnvSecret: Boolean(envSecret),
      envSecretConflict,
      loadedAt: Date.now()
    };
    globalThis.__WEBHOOK_SECURITY_CONFIG_CACHE = cfg;
    memoryFallback.set("TG_WEBHOOK_SECURITY_CONFIG_V1", cfg);
    return cfg;
  }

  // 0-IO Fast-Path für Telegram Webhook-Secret Prüfung mit konsistentem Cold-Start/Warm-Cache-Verhalten,
  // Dual-Secret-Grace-Window (Rotation ohne 401), Fail-Closed-Guard in Produktion & rate-limitierter Mismatch-Revalidierung (max. 1x / 10s).
  async function verifyWebhookSecretFast(request, url, env, options = {}) {
    const allowQuerySecret = options.allowQuerySecret === true;
    const isDevOrSandbox = Boolean(
      (typeof window !== "undefined" && typeof localStorage !== "undefined") ||
      (env && (env.ENVIRONMENT === "development" || env.ENABLE_SIMULATOR === "true" || env.DEV_MODE === "true"))
    );
    const incomingHeader = String(request?.headers?.get("X-Telegram-Bot-Api-Secret-Token") || "").trim();
    const incomingQuery = allowQuerySecret ? String(url?.searchParams?.get("secret") || "").trim() : "";
    const hasHeader = Boolean(incomingHeader);
    const hasQuery = Boolean(incomingQuery);
    const eqSecret = typeof timingSafeEqualStr === "function" ? timingSafeEqualStr : ((a, b) => a === b);
    const matchesCandidate = (expected) => Boolean(
      expected && (
        (incomingHeader && eqSecret(incomingHeader, expected)) ||
        (incomingQuery && eqSecret(incomingQuery, expected))
      )
    );
    const matchesCfg = (cfg) => {
      if (!cfg) return { ok: false, hasSecret: false, matchedPrev: false };
      const curSec = String(cfg.secretToken || "").trim();
      const prevSec = String(cfg.previousSecretToken || "").trim();
      const prevValid = Boolean(prevSec && Number(cfg.previousSecretExpiresAt || 0) > Date.now());
      if (!curSec) {
        // Fail-Closed in Produktion: ohne konfiguriertes Webhook-Secret keine Updates akzeptieren!
        return { ok: isDevOrSandbox, hasSecret: false, matchedPrev: false };
      }
      if (matchesCandidate(curSec)) {
        return { ok: true, hasSecret: true, matchedPrev: false };
      }
      if (prevValid && matchesCandidate(prevSec)) {
        return { ok: true, hasSecret: true, matchedPrev: true };
      }
      return { ok: false, hasSecret: true, matchedPrev: false };
    };

    const cachedCfg = globalThis.__WEBHOOK_SECURITY_CONFIG_CACHE;
    const hasWarmCache = Boolean(cachedCfg && (Date.now() - Number(cachedCfg.loadedAt || 0)) < WEBHOOK_CONFIG_CACHE_TTL_MS);

    // Fast-Path 1: Warmer RAM-Cache vorhanden -> sofortige 0-IO Entscheidung!
    if (hasWarmCache) {
      const check = matchesCfg(cachedCfg);
      if (check.ok) {
        return {
          ok: true,
          fastPath: !check.hasSecret ? "cache_open_dev" : (check.matchedPrev ? "cache_prev_grace" : "cache_match"),
          hasSecret: check.hasSecret,
          hasHeader,
          hasQuery,
          configSource: cachedCfg.source || "cache"
        };
      }
      // Bei Mismatch einmalig frisch aus D1/KV revalidieren (rate-limitiert auf max. 1x pro 10s gegen Scanner-Floods),
      // damit Secret-Änderungen auf anderen Isolates sofort greifen!
      const now = Date.now();
      const lastReval = Number(globalThis.__WEBHOOK_SECRET_LAST_REVAL_AT || 0);
      if ((now - lastReval) >= WEBHOOK_MISMATCH_REVAL_MIN_INTERVAL_MS) {
        globalThis.__WEBHOOK_SECRET_LAST_REVAL_AT = now;
        const freshCfg = await getWebhookSecurityConfig(env, { forceRefresh: true });
        const freshCheck = matchesCfg(freshCfg);
        return {
          ok: freshCheck.ok,
          fastPath: freshCheck.ok ? (freshCheck.hasSecret ? "revalidated_match" : "revalidated_open_dev") : (freshCheck.hasSecret ? "revalidated_reject" : "revalidated_unconfigured_reject"),
          hasSecret: freshCheck.hasSecret,
          hasHeader,
          hasQuery,
          configSource: freshCfg?.source || "none"
        };
      }
      return {
        ok: false,
        fastPath: check.hasSecret ? "cache_reject" : "cache_unconfigured_reject",
        hasSecret: check.hasSecret,
        hasHeader,
        hasQuery,
        configSource: cachedCfg.source || "cache"
      };
    }

    // Cold-Start (einmalig pro Isolate / 5 Min.): Immer konsistent aus D1/KV/Env laden & cachen!
    // Verhindert den "ging kurz nach Cold-Start, dann plötzlich 401"-Konflikt zwischen envSecret und gespeichertem D1/KV-Secret.
    const webhookSecurity = await getWebhookSecurityConfig(env);
    const storageCheck = matchesCfg(webhookSecurity);
    return {
      ok: storageCheck.ok,
      fastPath: !storageCheck.hasSecret
        ? (storageCheck.ok ? "storage_open_dev" : "storage_unconfigured_reject")
        : (storageCheck.ok ? (storageCheck.matchedPrev ? "storage_prev_grace" : "storage_match") : "storage_reject"),
      hasSecret: storageCheck.hasSecret,
      hasHeader,
      hasQuery,
      configSource: webhookSecurity?.source || "none"
    };
  }

  async function saveWebhookSecurityConfig(env, secretOrConfig, maxConnectionsArg = 8) {
    // Unterstützt sowohl Objekt-Signatur ({ secretToken, maxConnections, dropPendingDefault, previousSecretToken, previousSecretExpiresAt, explicitlyDisabled }) als auch Legacy-Parameter
    const isConfigObj = Boolean(secretOrConfig && typeof secretOrConfig === "object");
    const rawToken = isConfigObj ? secretOrConfig.secretToken : secretOrConfig;
    const rawMaxConn = isConfigObj ? secretOrConfig.maxConnections : maxConnectionsArg;
    const dropPendingDefault = isConfigObj ? Boolean(secretOrConfig.dropPendingDefault) : true;
    const envSecret = sanitizeWebhookSecretToken(env?.WEBHOOK_SECRET_TOKEN || env?.WEBHOOK_SECRET || env?.TELEGRAM_WEBHOOK_SECRET || "");
    const requestedToken = sanitizeWebhookSecretToken(rawToken);
    // Wenn ein Env-Secret gesetzt ist, darf das Speichern in D1 dieses nicht auf leer/deaktiviert zurücksetzen.
    const cleanToken = requestedToken || envSecret;
    const cleanMaxConn = Math.min(40, Math.max(1, Number(rawMaxConn) || 8));
    const explicitlyDisabled = envSecret
      ? false
      : (isConfigObj && secretOrConfig.explicitlyDisabled !== undefined
          ? Boolean(secretOrConfig.explicitlyDisabled)
          : !cleanToken);

    let previousSecretToken = "";
    let previousSecretExpiresAt = 0;
    if (isConfigObj && secretOrConfig.previousSecretToken !== undefined) {
      const cleanPrev = sanitizeWebhookSecretToken(secretOrConfig.previousSecretToken);
      if (cleanPrev && cleanPrev !== cleanToken) {
        previousSecretToken = cleanPrev;
        previousSecretExpiresAt = Number(secretOrConfig.previousSecretExpiresAt) || (Date.now() + WEBHOOK_SECRET_GRACE_WINDOW_MS);
      }
    }

    const now = Date.now();
    const payload = {
      secretToken: cleanToken,
      previousSecretToken,
      previousSecretExpiresAt,
      maxConnections: cleanMaxConn,
      dropPendingDefault,
      explicitlyDisabled,
      updatedAt: now,
      loadedAt: now,
      source: "d1",
      hasEnvSecret: Boolean(envSecret),
      envSecretConflict: Boolean(envSecret && (explicitlyDisabled || cleanToken !== envSecret))
    };
    globalThis.__WEBHOOK_SECURITY_CONFIG_CACHE = payload;
    memoryFallback.set("TG_WEBHOOK_SECURITY_CONFIG_V1", payload);

    let d1Ok = false;
    try {
      if (typeof saveEntityToD1 === "function") {
        await saveEntityToD1(env, "TG_WEBHOOK_SECURITY_CONFIG_V1", "config", payload);
        d1Ok = true;
      }
    } catch (e) {}

    payload.source = d1Ok ? "d1" : "memory";
    return payload;
  }

  // --- Kompaktes Webhook-Diagnose-Ringbuffer-Log (max. 15 Events im RAM + rate-limitiertes letztes Fehler-Event in D1, 0 KV-Writes) ---
  const WEBHOOK_DIAG_MAX_EVENTS = 15;
  const WEBHOOK_DIAG_LAST_FAILURE_KEY = "TG_WEBHOOK_LAST_FAILURE_V1";
  const WEBHOOK_DIAG_D1_PERSIST_MIN_INTERVAL_MS = 30000;

  function sanitizeWebhookDiagError(raw) {
    if (!raw) return "";
    return String(raw)
      .replace(/bot\d+:[A-Za-z0-9_-]{10,}/gi, "bot<REDACTED>")
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer <REDACTED>")
      .replace(/([?&](?:secret|token|key)=)[^&\s]+/gi, "$1<REDACTED>")
      .slice(0, 180);
  }

  function extractWebhookUpdateSummary(update) {
    if (!update || typeof update !== "object") {
      return { updateId: null, updateType: "invalid", command: "" };
    }
    const updateId = Number.isFinite(Number(update.update_id)) ? Number(update.update_id) : null;
    let updateType = "other";
    let command = "";
    if (update.message) {
      updateType = update.message.message_thread_id ? "message_topic" : "message";
      const txt = String(update.message.text || "").trim();
      if (txt.startsWith("/")) {
        command = txt.split(/\s+/)[0].slice(0, 28);
      }
    } else if (update.callback_query) {
      updateType = "callback_query";
    } else if (update.inline_query) {
      updateType = "inline_query";
    } else if (update.channel_post) {
      updateType = "channel_post";
    } else if (update.edited_message || update.edited_channel_post) {
      updateType = "edited";
    }
    return { updateId, updateType, command };
  }

  function ensureWebhookDiagStore() {
    if (!Array.isArray(globalThis.__WEBHOOK_DIAG_EVENTS)) {
      globalThis.__WEBHOOK_DIAG_EVENTS = [];
    }
    if (!globalThis.__WEBHOOK_DIAG_STATS || typeof globalThis.__WEBHOOK_DIAG_STATS !== "object") {
      globalThis.__WEBHOOK_DIAG_STATS = {
        isolateStartedAt: Date.now(),
        totalOk: 0,
        total401: 0,
        totalErrors: 0,
        totalDuplicates: 0,
        lastOkAt: 0,
        last401At: 0,
        lastErrorAt: 0
      };
    }
    return {
      events: globalThis.__WEBHOOK_DIAG_EVENTS,
      stats: globalThis.__WEBHOOK_DIAG_STATS
    };
  }

  function recordWebhookDiagEvent(env, entry = {}, options = {}) {
    try {
      const { events, stats } = ensureWebhookDiagStore();
      const now = Date.now();
      const status = Number(entry.status || 200);
      const fastPath = String(entry.fastPath || "unknown").slice(0, 40);
      const cleanError = sanitizeWebhookDiagError(entry.error || "");
      const record = {
        ts: now,
        status,
        fastPath,
        updateId: entry.updateId ?? null,
        updateType: String(entry.updateType || "").slice(0, 24),
        command: String(entry.command || "").slice(0, 28),
        configSource: String(entry.configSource || "").slice(0, 16),
        hasHeader: entry.hasHeader === undefined ? undefined : Boolean(entry.hasHeader),
        hasQuery: entry.hasQuery === undefined ? undefined : Boolean(entry.hasQuery),
        durationMs: Number.isFinite(Number(entry.durationMs)) ? Math.max(0, Math.round(Number(entry.durationMs))) : null,
        error: cleanError
      };

      if (fastPath === "duplicate_skip") {
        stats.totalDuplicates += 1;
      } else if (status === 401) {
        stats.total401 += 1;
        stats.last401At = now;
      } else if (status >= 500 || cleanError) {
        stats.totalErrors += 1;
        stats.lastErrorAt = now;
      } else {
        stats.totalOk += 1;
        stats.lastOkAt = now;
      }

      events.unshift(record);
      if (events.length > WEBHOOK_DIAG_MAX_EVENTS) {
        events.length = WEBHOOK_DIAG_MAX_EVENTS;
      }

      const isFailure = Boolean(options.persistFailure || status === 401 || status >= 500 || cleanError);
      if (isFailure && env && typeof saveEntityToD1 === "function") {
        const lastPersistAt = Number(globalThis.__WEBHOOK_DIAG_LAST_D1_PERSIST_AT || 0);
        if ((now - lastPersistAt) >= WEBHOOK_DIAG_D1_PERSIST_MIN_INTERVAL_MS) {
          globalThis.__WEBHOOK_DIAG_LAST_D1_PERSIST_AT = now;
          const persistPromise = saveEntityToD1(env, WEBHOOK_DIAG_LAST_FAILURE_KEY, "diag", record).catch(() => {});
          if (options.ctx && typeof options.ctx.waitUntil === "function") {
            options.ctx.waitUntil(persistPromise);
          }
        }
      }
      return record;
    } catch (_e) {
      return null;
    }
  }

  async function getWebhookDiagSnapshot(env) {
    const { events, stats } = ensureWebhookDiagStore();
    let lastPersistedFailure = null;
    try {
      if (env && typeof getEntityFromD1 === "function") {
        const stored = await getEntityFromD1(env, WEBHOOK_DIAG_LAST_FAILURE_KEY, 7 * 86400000, { ramTtlMs: 5000 }).catch(() => null);
        if (stored && typeof stored === "object") {
          lastPersistedFailure = stored;
        }
      }
    } catch (_e) {}
    return {
      stats: { ...stats },
      recentEvents: events.slice(0, WEBHOOK_DIAG_MAX_EVENTS),
      lastPersistedFailure
    };
  }

  // --- 24h-Drosselung für setChatMenuButton bei /start (spart 1 Telegram-API-Subrequest pro wiederholtem /start) ---
  const MENU_BUTTON_SYNC_TTL_MS = 24 * 60 * 60 * 1000;
  const MENU_BUTTON_CACHE_MAX_ENTRIES = 500;

  async function ensureChatMenuButtonThrottled(env, chatId, webAppUrl, buttonText = "🍿 Mediathek") {
    const cleanChatId = String(chatId || "").trim();
    const cleanUrl = String(webAppUrl || "").trim().replace(/\/$/, "");
    if (!cleanChatId || !cleanUrl) return { ok: false, skipped: true };

    if (!(globalThis.__MENU_BUTTON_SYNC_CACHE instanceof Map)) {
      globalThis.__MENU_BUTTON_SYNC_CACHE = new Map();
    }
    const cache = globalThis.__MENU_BUTTON_SYNC_CACHE;
    const cacheKey = `${cleanChatId}|${cleanUrl}`;
    const now = Date.now();
    const lastRamSync = Number(cache.get(cacheKey) || 0);
    if (lastRamSync > 0 && (now - lastRamSync) < MENU_BUTTON_SYNC_TTL_MS) {
      return { ok: true, skipped: true, reason: "ram_cache_24h" };
    }

    // Zusätzlicher 0-IO Check gegen bereits geladene In-Memory-Session (falls Isolate nach Neustart User-Bundle schon lud)
    const memSess = memoryFallback.get(`sess_${cleanChatId}`);
    if (
      memSess &&
      typeof memSess === "object" &&
      memSess._menuBtnUrl === cleanUrl &&
      Number(memSess._menuBtnSyncedAt || 0) > 0 &&
      (now - Number(memSess._menuBtnSyncedAt)) < MENU_BUTTON_SYNC_TTL_MS
    ) {
      cache.set(cacheKey, Number(memSess._menuBtnSyncedAt));
      return { ok: true, skipped: true, reason: "session_cache_24h" };
    }

    const res = await tgApi(env).setChatMenuButton(cleanChatId, cleanUrl, buttonText).catch(() => ({ ok: false }));
    if (res && res.ok) {
      if (cache.size >= MENU_BUTTON_CACHE_MAX_ENTRIES) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined) cache.delete(oldestKey);
      }
      cache.set(cacheKey, now);
      if (memSess && typeof memSess === "object") {
        memSess._menuBtnUrl = cleanUrl;
        memSess._menuBtnSyncedAt = now;
      }
    }
    return res || { ok: false };
  }

  // Offizielles BotFather 512x512 Single-<path> SVG (Exakt 1 <path>-Element im 512x512 Canvas, 100% BotFather-konform!)
  const BOTFATHER_SINGLE_PATH_SVG_512 = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><path fill="#00E5FF" fill-rule="evenodd" d="M256 32C379.712 32 480 132.288 480 256C480 379.712 379.712 480 256 480C132.288 480 32 379.712 32 256C32 132.288 132.288 32 256 32ZM256 56C145.543 56 56 145.543 56 256C56 366.457 145.543 456 256 456C366.457 456 456 366.457 456 256C456 145.543 366.457 56 256 56ZM256 96C344.366 96 416 167.634 416 256C416 344.366 344.366 416 256 416C167.634 416 96 344.366 96 256C96 167.634 167.634 96 256 96ZM256 116C178.68 116 116 178.68 116 256C116 333.32 178.68 396 256 396C333.32 396 396 333.32 396 256C396 178.68 333.32 116 256 116ZM208 168L352 256L208 344V168Z"/></svg>`;

  async function getWorkerSpeedProfile(env, overrideKey = null) {
    const normalizeKey = (k) => {
      const s = String(k || "").trim().toLowerCase();
      if (s === "balanced" || s === "paid_pro" || s === "free_turbo") return s;
      return "";
    };
    const explicit = normalizeKey(overrideKey);
    if (explicit) return WORKER_SPEED_PROFILES[explicit];

    const memKey = "TG_WORKER_SPEED_PROFILE";
    const isBrowserSandbox = typeof localStorage !== "undefined" && typeof window !== "undefined";
    const speedTs = Number(memoryFallback.get("TG_WORKER_SPEED_PROFILE_ts") || 0);
    const cached = normalizeKey(memoryFallback.get(memKey));
    if (cached && (isBrowserSandbox || (Date.now() - speedTs) < 300000)) {
      return WORKER_SPEED_PROFILES[cached];
    }

    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof getEntityFromD1 === "function") {
      try {
        const fromD1 = await getEntityFromD1(env, memKey, 3650 * 86400000, { ramTtlMs: 300000 });
        const d1Key = normalizeKey(typeof fromD1 === "string" ? fromD1 : (fromD1 && typeof fromD1 === "object" ? fromD1.profile : ""));
        if (d1Key) {
          memoryFallback.set(memKey, d1Key);
          memoryFallback.set("TG_WORKER_SPEED_PROFILE_ts", Date.now());
          return WORKER_SPEED_PROFILES[d1Key];
        }
      } catch (e) {}
    }

    memoryFallback.set(memKey, "free_turbo");
    memoryFallback.set("TG_WORKER_SPEED_PROFILE_ts", Date.now());
    return WORKER_SPEED_PROFILES.free_turbo;
  }

  async function setWorkerSpeedProfile(env, profileKey) {
    const clean = String(profileKey || "").trim().toLowerCase();
    const valid = (clean === "balanced" || clean === "paid_pro") ? clean : "free_turbo";
    memoryFallback.set("TG_WORKER_SPEED_PROFILE", valid);
    memoryFallback.set("TG_WORKER_SPEED_PROFILE_ts", Date.now());
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof saveEntityToD1 === "function") {
      await saveEntityToD1(env, "TG_WORKER_SPEED_PROFILE", "config", { profile: valid, updatedAt: Date.now() });
    }
    return WORKER_SPEED_PROFILES[valid];
  }

  async function signTelegramChatLaunchToken(chatId, env, ttlMs = 24 * 60 * 60 * 1000) {
    const cleanChatId = String(chatId || "").trim();
    if (!cleanChatId || cleanChatId.startsWith("-") || !/^\d+$/.test(cleanChatId)) return "";
    try {
      const enc = new TextEncoder();
      const dataObj = {
        cid: cleanChatId,
        iat: Date.now(),
        exp: Date.now() + (Number(ttlMs) > 0 ? Number(ttlMs) : 24 * 60 * 60 * 1000)
      };
      const payloadHex = Array.from(enc.encode(JSON.stringify(dataObj))).map(b => b.toString(16).padStart(2, "0")).join("");
      const secret = typeof getSessionSigningSecret === "function"
        ? await getSessionSigningSecret(env)
        : String(env?.JWT_SECRET || getBotToken(env) || "").trim();
      if (!secret) return "";
      const key = await crypto.subtle.importKey(
        "raw",
        enc.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(`tglaunch:${payloadHex}`));
      const sigHex = Array.from(new Uint8Array(sigBuf)).map(b => b.toString(16).padStart(2, "0")).join("");
      return `${payloadHex}.${sigHex}`;
    } catch (e) {
      return "";
    }
  }

  async function verifyTelegramChatLaunchToken(token, env) {
    const raw = String(token || "").trim();
    if (!raw || !raw.includes(".")) return { ok: false, error: "Ungültiger Launch-Token" };
    try {
      const tokenParts = raw.split(".");
      if (tokenParts.length !== 2) return { ok: false, error: "Formatfehler im Launch-Token" };
      const [payloadHex, sigHex] = tokenParts;
      if (!payloadHex || !sigHex || payloadHex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(payloadHex) || !/^[0-9a-f]{64}$/i.test(sigHex)) {
        return { ok: false, error: "Formatfehler im Launch-Token" };
      }
      const enc = new TextEncoder();
      const secrets = typeof getVerificationSigningSecrets === "function"
        ? await getVerificationSigningSecrets(env)
        : [String(env?.JWT_SECRET || env?.TELEGRAM_BOT_TOKEN || env?.BOT_TOKEN || "").trim()].filter(Boolean);
      if (!secrets.length) return { ok: false, error: "Signatur-Schlüssel nicht konfiguriert" };
      let sigMatches = false;
      for (const secret of secrets) {
        const key = await crypto.subtle.importKey(
          "raw",
          enc.encode(secret),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"]
        );
        const expectedSigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(`tglaunch:${payloadHex}`));
        const expectedSigHex = Array.from(new Uint8Array(expectedSigBuf)).map(b => b.toString(16).padStart(2, "0")).join("");
        const matched = typeof timingSafeEqualStr === "function"
          ? timingSafeEqualStr(expectedSigHex.toLowerCase(), sigHex.toLowerCase())
          : (expectedSigHex.toLowerCase() === sigHex.toLowerCase());
        if (matched) {
          sigMatches = true;
          break;
        }
      }
      if (!sigMatches) {
        return { ok: false, error: "Ungültige Launch-Token Signatur" };
      }
      const bytes = new Uint8Array(payloadHex.length / 2);
      for (let i = 0; i < payloadHex.length; i += 2) {
        bytes[i / 2] = parseInt(payloadHex.slice(i, i + 2), 16) || 0;
      }
      const data = JSON.parse(new TextDecoder().decode(bytes));
      if (!data || !data.cid || !/^\d+$/.test(String(data.cid))) {
        return { ok: false, error: "Keine gültige Chat-ID im Launch-Token" };
      }
      if (!data.exp || Date.now() > Number(data.exp)) {
        return { ok: false, error: "Launch-Token abgelaufen (24h Limit)" };
      }
      return { ok: true, chatId: String(data.cid), exp: Number(data.exp) };
    } catch (e) {
      return { ok: false, error: "Launch-Token Prüfung fehlgeschlagen" };
    }
  }

  function resolveDefaultWebAppBaseUrl(env, explicitBase = "") {
    const raw = String(
      explicitBase ||
      env?.WEBAPP_URL ||
      env?.WEBHOOK_URL ||
      (typeof globalThis !== "undefined" ? globalThis._activeWorkerOrigin : "") ||
      "https://teleport.sonhartmann-1997.workers.dev"
    ).trim();
    if (!raw) return "";
    if (typeof resolveCleanWorkerOrigin === "function" && !explicitBase && !env?.WEBAPP_URL) {
      return resolveCleanWorkerOrigin(env, raw).replace(/\/$/, "");
    }
    return raw.replace(/\/$/, "");
  }

  async function buildSignedWebAppUrl(env, baseUrl, chatId = null, extraParams = {}) {
    const base = resolveDefaultWebAppBaseUrl(env, baseUrl);
    if (!base) return "";
    try {
      const u = new URL(base);
      const cleanChatId = String(chatId || "").trim();
      if (cleanChatId && !cleanChatId.startsWith("-") && /^\d+$/.test(cleanChatId)) {
        if (!u.searchParams.has("chatId")) u.searchParams.set("chatId", cleanChatId);
        if (!u.searchParams.has("tgLaunch")) {
          const launchToken = await signTelegramChatLaunchToken(cleanChatId, env, 24 * 60 * 60 * 1000);
          if (launchToken) u.searchParams.set("tgLaunch", launchToken);
        }
      }
      if (extraParams && typeof extraParams === "object") {
        for (const [k, v] of Object.entries(extraParams)) {
          if (v !== undefined && v !== null && v !== "") {
            u.searchParams.set(k, String(v));
          }
        }
      }
      return u.toString();
    } catch (e) {
      return base;
    }
  }

  // Bot API 9.3 / 10.5: Active Thread/Topic Context (Private-Chat-Topics & Supergroup Forum Topics)
  const activeChatThreadContextMap = new Map();
  const ACTIVE_CHAT_THREAD_TTL_MS = 15000;

  function parseValidTelegramThreadId(rawId) {
    if (rawId === null || rawId === undefined || rawId === "" || rawId === false) return null;
    const str = String(rawId).trim();
    if (!/^\d+$/.test(str)) return null;
    const num = parseInt(str, 10);
    return Number.isInteger(num) && num > 0 ? num : null;
  }

  function getScopedChatThreadMap() {
    const reqCtx = typeof getActiveWorkerRequestContext === "function" ? getActiveWorkerRequestContext() : null;
    if (reqCtx && reqCtx.chatThreadMap instanceof Map) {
      return reqCtx.chatThreadMap;
    }
    return activeChatThreadContextMap;
  }

  function setActiveChatThreadId(chatId, threadId) {
    if (chatId === null || chatId === undefined) return;
    const key = String(chatId).trim();
    if (!key) return;
    const targetMap = getScopedChatThreadMap();
    const parsed = parseValidTelegramThreadId(threadId);
    if (!parsed) {
      targetMap.delete(key);
      return;
    }
    if (targetMap.size > 250) {
      const now = Date.now();
      for (const [k, v] of targetMap.entries()) {
        if (!v || (now - v.ts) > ACTIVE_CHAT_THREAD_TTL_MS) targetMap.delete(k);
      }
      if (targetMap.size > 250) {
        const firstKey = targetMap.keys().next().value;
        if (firstKey !== undefined) targetMap.delete(firstKey);
      }
    }
    targetMap.set(key, { threadId: parsed, ts: Date.now() });
  }

  function getActiveChatThreadId(chatId) {
    if (chatId === null || chatId === undefined) return null;
    const key = String(chatId).trim();
    if (!key) return null;
    const targetMap = getScopedChatThreadMap();
    const entry = targetMap.get(key);
    if (!entry) return null;
    if ((Date.now() - entry.ts) > ACTIVE_CHAT_THREAD_TTL_MS) {
      targetMap.delete(key);
      return null;
    }
    return entry.threadId;
  }

  function clearActiveChatThreadId(chatId) {
    if (chatId === null || chatId === undefined) return;
    const key = String(chatId).trim();
    if (key) getScopedChatThreadMap().delete(key);
  }

  // ============================================================================
  // BOT API 9.3 / 10.5: SMART TOPIC-ROUTING ENGINE (PRIVATE-CHAT & FORUM TOPICS)
  // Modi:
  //  - "off"        : Hauptchat oder manuell eingetragene Topic-ID
  //  - "by_type"    : Automatisch 🎬 Filme vs. 📺 Serien
  //  - "per_series" : 🎬 Filme + eigenes Thema pro Serie (z. B. 📺 Breaking Bad)
  // ============================================================================
  const TELEGRAM_TOPIC_ICON_COLORS = {
    BLUE: 7322096,
    YELLOW: 16766590,
    VIOLET: 13338331,
    GREEN: 9367192,
    ROSE: 16749490,
    RED: 16478047
  };

  function normalizeTopicRoutingMode(rawMode) {
    const m = String(rawMode || "").trim().toLowerCase();
    if (m === "by_type" || m === "per_series" || m === "off") return m;
    return "off";
  }

  function sanitizeTopicMap(rawMap) {
    const out = {};
    if (!rawMap || typeof rawMap !== "object") return out;
    const chatEntries = Object.entries(rawMap).slice(0, 10);
    for (const [chatKey, entries] of chatEntries) {
      const cleanChatKey = String(chatKey || "").trim();
      if (!cleanChatKey || !entries || typeof entries !== "object") continue;
      const validTopics = [];
      for (const [topicKey, val] of Object.entries(entries)) {
        const cleanKey = String(topicKey || "").trim().slice(0, 80);
        const tid = parseValidTelegramThreadId(val?.threadId ?? val);
        if (!cleanKey || !tid) continue;
        validTopics.push([cleanKey, {
          threadId: tid,
          name: String(val?.name || "").trim().slice(0, 128),
          updatedAt: Number(val?.updatedAt) || Date.now()
        }]);
      }
      // Behalte Standard-Topics (type:*) immer, limitiere Serien-Topics auf die 60 neuesten (LRU)
      const pinned = validTopics.filter(([k]) => k.startsWith("type:"));
      const dynamic = validTopics
        .filter(([k]) => !k.startsWith("type:"))
        .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
        .slice(0, 60);
      const merged = {};
      for (const [k, v] of [...pinned, ...dynamic]) merged[k] = v;
      if (Object.keys(merged).length > 0) out[cleanChatKey] = merged;
    }
    return out;
  }

  function deriveSeriesNameForTopic(rawTitle, explicitSeriesTitle = "") {
    const base = String(explicitSeriesTitle || rawTitle || "").trim();
    if (!base) return "Serie";
    const cleaned = base
      .replace(/\s*[-–—|:]\s*(?:S\d{1,2}E\d{1,3}|Staffel\s*\d+|Season\s*\d+|Folge\s*\d+|Episode\s*\d+).*$/i, "")
      .replace(/\s*\bS\d{1,2}E\d{1,3}\b.*$/i, "")
      .replace(/\s*\bStaffel\s*\d+\b.*$/i, "")
      .replace(/\s*\bSeason\s*\d+\b.*$/i, "")
      .replace(/\s*\((?:4K|2160p|1080p|720p|HDR|DV|HEVC|IMAX|x265|x264)[^)]*\)\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
    return (cleaned || base).slice(0, 118);
  }

  function resolveDeliveryTopicDescriptor({ mode, typeCode, tmdbId, title, seriesTitle }) {
    const normMode = normalizeTopicRoutingMode(mode);
    if (normMode === "off") return null;
    const tc = String(typeCode || "").trim().toLowerCase();
    const rawTitle = String(title || "").trim();
    const isSeries =
      tc === "s" ||
      tc === "series" ||
      tc === "tv" ||
      tc === "episode" ||
      Boolean(String(seriesTitle || "").trim()) ||
      /\b(?:S\d{1,2}E\d{1,3}|Staffel\s*\d+|Season\s*\d+)\b/i.test(rawTitle);

    if (normMode === "per_series" && isSeries) {
      const cleanSeriesName = deriveSeriesNameForTopic(rawTitle, seriesTitle);
      const numericId = Number(tmdbId);
      const slug = cleanSeriesName.toLowerCase().replace(/[^a-z0-9äöüß]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "serie";
      const topicKey = (Number.isInteger(numericId) && numericId > 0)
        ? `series:${numericId}`
        : `series_name:${slug}`;
      return {
        topicKey,
        topicName: `📺 ${cleanSeriesName}`.slice(0, 128),
        iconColor: TELEGRAM_TOPIC_ICON_COLORS.VIOLET,
        category: "series"
      };
    }

    if (isSeries) {
      return {
        topicKey: "type:series",
        topicName: "📺 Serien",
        iconColor: TELEGRAM_TOPIC_ICON_COLORS.VIOLET,
        category: "series"
      };
    }

    return {
      topicKey: "type:movie",
      topicName: "🎬 Filme",
      iconColor: TELEGRAM_TOPIC_ICON_COLORS.BLUE,
      category: "movie"
    };
  }

  async function resolveOrCreateDeliveryTopic(env, opts = {}) {
    const {
      ownerChatId = "",
      targetChatId = "",
      explicitTopicId = "",
      savedDeliv = {},
      topicRoutingMode = "",
      typeCode = "",
      tmdbId = null,
      title = "",
      seriesTitle = "",
      customBotToken = "",
      forceRecreate = false
    } = opts || {};

    const manualTid = parseValidTelegramThreadId(explicitTopicId);
    const mode = normalizeTopicRoutingMode(topicRoutingMode || savedDeliv?.topicRoutingMode);
    if (manualTid && !forceRecreate) {
      return {
        topicId: String(manualTid),
        topicName: "",
        topicKey: "",
        mode,
        autoCreated: false,
        source: "manual"
      };
    }

    if (mode === "off") {
      const fallbackSavedTid = parseValidTelegramThreadId(savedDeliv?.targetTopicId);
      return {
        topicId: fallbackSavedTid ? String(fallbackSavedTid) : "",
        topicName: "",
        topicKey: "",
        mode: "off",
        autoCreated: false,
        source: fallbackSavedTid ? "saved_manual" : "none"
      };
    }

    const cleanTargetChat = String(targetChatId || "").trim();
    if (!cleanTargetChat || cleanTargetChat === "guest") {
      return { topicId: "", topicName: "", topicKey: "", mode, autoCreated: false, source: "none" };
    }

    const desc = resolveDeliveryTopicDescriptor({ mode, typeCode, tmdbId, title, seriesTitle });
    if (!desc) {
      return { topicId: "", topicName: "", topicKey: "", mode, autoCreated: false, source: "none" };
    }

    const topicMap = sanitizeTopicMap(savedDeliv?.topicMap);
    const chatTopics = topicMap[cleanTargetChat] || {};
    const existing = chatTopics[desc.topicKey];
    if (!forceRecreate && existing && parseValidTelegramThreadId(existing.threadId)) {
      return {
        topicId: String(existing.threadId),
        topicName: existing.name || desc.topicName,
        topicKey: desc.topicKey,
        mode,
        autoCreated: false,
        source: "cached_topic"
      };
    }

    const cleanCustomBotToken = String(customBotToken || "").trim();
    const mainBotToken = getBotToken(env);
    const hasCustomBotToken = Boolean(
      cleanCustomBotToken &&
      /^\d+:[A-Za-z0-9_-]{20,}$/.test(cleanCustomBotToken) &&
      cleanCustomBotToken !== mainBotToken
    );
    const cleanOwnerChat = String(ownerChatId || "").trim();
    const cleanActorId = String(opts?.actorUserId || cleanOwnerChat).trim();

    if (!hasCustomBotToken && (cleanTargetChat !== cleanActorId || isGroupOrChannelChat(cleanTargetChat))) {
      if (!/^-\d+$/.test(cleanTargetChat)) {
        return {
          topicId: "",
          topicName: desc.topicName,
          topicKey: desc.topicKey,
          mode,
          autoCreated: false,
          fallbackReason: "Nur negative Gruppen-/Supergruppen-IDs für fremde Ziel-Chats erlaubt",
          source: "forbidden_target"
        };
      }
      const isBlockedHistory = typeof isHistorySystemBlockedChat === "function" && await isHistorySystemBlockedChat(env, cleanTargetChat);
      const airlockId = String(env?.AIRLOCK_CHAT_ID || "").trim();
      const beaconId = String(env?.BEACON_CHAT_ID || "").trim();
      let isInternalTopicTarget = Boolean(
        isBlockedHistory ||
        (airlockId && cleanTargetChat === airlockId) ||
        (beaconId && cleanTargetChat === beaconId) ||
        (typeof tpV1GetConfiguredStorageChannelAllowlist === "function" &&
          tpV1GetConfiguredStorageChannelAllowlist(env).has(cleanTargetChat))
      );
      if (!isInternalTopicTarget && typeof ensureD1Schema === "function") {
        try {
          const _tDb = await ensureD1Schema(env);
          if (_tDb) {
            const _tRow = await _tDb.prepare("SELECT 1 AS ok FROM storage_channels WHERE channel_id = ?1 LIMIT 1").bind(cleanTargetChat).first();
            if (_tRow) isInternalTopicTarget = true;
          }
        } catch (_tErr) {}
      }
      if (isInternalTopicTarget) {
        return {
          topicId: "",
          topicName: desc.topicName,
          topicKey: desc.topicKey,
          mode,
          autoCreated: false,
          fallbackReason: "Ziel-Chat ist als System-/Speicher-/Archiv-Kanal geschützt",
          source: "blocked_target"
        };
      }
      if (!/^\d+$/.test(cleanActorId)) {
        return {
          topicId: "",
          topicName: desc.topicName,
          topicKey: desc.topicKey,
          mode,
          autoCreated: false,
          fallbackReason: "Fehlende Benutzer-ID für Admin-Prüfung im Ziel-Chat",
          source: "forbidden_target"
        };
      }
      const member = await tgApi(env).getChatMember(cleanTargetChat, cleanActorId, { bypassCache: true });
      const memberStatus = String(member?.status || "").toLowerCase();
      if (memberStatus !== "administrator" && memberStatus !== "creator") {
        return {
          topicId: "",
          topicName: desc.topicName,
          topicKey: desc.topicKey,
          mode,
          autoCreated: false,
          fallbackReason: "Nur Gruppen-Administratoren dürfen Themen im Ziel-Chat erstellen",
          source: "forbidden_target"
        };
      }
    }

    const created = await tgApi(env).createForumTopic(cleanTargetChat, desc.topicName, {
      icon_color: desc.iconColor,
      customBotToken
    });
    if (created && created.ok && parseValidTelegramThreadId(created.message_thread_id)) {
      const newTid = parseValidTelegramThreadId(created.message_thread_id);
      const persistOwner = String(ownerChatId || "").trim();
      if (persistOwner && persistOwner !== "guest" && typeof getUserSettings === "function" && typeof saveUserSettings === "function") {
        try {
          const curSettings = await getUserSettings(env, persistOwner);
          const curDeliv = (curSettings && curSettings.deliveryConfig && typeof curSettings.deliveryConfig === "object")
            ? { ...curSettings.deliveryConfig }
            : {};
          const nextMap = sanitizeTopicMap(curDeliv.topicMap);
          if (!nextMap[cleanTargetChat]) nextMap[cleanTargetChat] = {};
          nextMap[cleanTargetChat][desc.topicKey] = {
            threadId: newTid,
            name: desc.topicName,
            updatedAt: Date.now()
          };
          curDeliv.topicMap = sanitizeTopicMap(nextMap);
          if (!curDeliv.topicRoutingMode) curDeliv.topicRoutingMode = mode;
          await saveUserSettings(env, persistOwner, { ...curSettings, deliveryConfig: curDeliv });
        } catch (e) {}
      }
      return {
        topicId: String(newTid),
        topicName: desc.topicName,
        topicKey: desc.topicKey,
        mode,
        autoCreated: true,
        source: "auto_created"
      };
    }

    // Sauberer Fallback: Falls Private-Chat-Topics noch nicht aktiviert sind oder Zielgruppe kein Forum ist -> General-Chat!
    return {
      topicId: "",
      topicName: desc.topicName,
      topicKey: desc.topicKey,
      mode,
      autoCreated: false,
      fallbackReason: String(created?.error || "Topic konnte nicht erstellt werden"),
      source: "fallback_general"
    };
  }
