  async function invalidateDeliveryTopicEntry(env, ownerChatId, targetChatId, topicKey) {
    const cleanOwner = String(ownerChatId || "").trim();
    const cleanTarget = String(targetChatId || "").trim();
    const cleanKey = String(topicKey || "").trim();
    if (!cleanOwner || cleanOwner === "guest" || !cleanTarget || !cleanKey) return false;
    try {
      const curSettings = await getUserSettings(env, cleanOwner);
      const curDeliv = (curSettings && curSettings.deliveryConfig && typeof curSettings.deliveryConfig === "object")
        ? { ...curSettings.deliveryConfig }
        : null;
      if (!curDeliv || !curDeliv.topicMap || !curDeliv.topicMap[cleanTarget] || !curDeliv.topicMap[cleanTarget][cleanKey]) {
        return false;
      }
      const nextMap = sanitizeTopicMap(curDeliv.topicMap);
      if (nextMap[cleanTarget]) {
        delete nextMap[cleanTarget][cleanKey];
        if (Object.keys(nextMap[cleanTarget]).length === 0) delete nextMap[cleanTarget];
      }
      curDeliv.topicMap = nextMap;
      await saveUserSettings(env, cleanOwner, { ...curSettings, deliveryConfig: curDeliv });
      return true;
    } catch (e) {
      return false;
    }
  }

  // @ANCHOR: TELEGRAM_API
  // --- Telegram API Client (Nutzt stabiles HTML-Parsing gegen kaputte Links + 429 Anti-Spam Schutz!) ---
  function tgApi(env) {
    const resolvedBotToken = getBotToken(env);
    if (resolvedBotToken && !env?._isCustomBotWebhook && typeof setAntiSpamMainBotToken === "function") {
      setAntiSpamMainBotToken(resolvedBotToken);
    }
    const TELEGRAM_API = `https://api.telegram.org/bot${resolvedBotToken}`;

    const normalizeLinkPreviewOptions = (rawOpts = {}, defaultDisabled = true) => {
      const { _fromAntiSpamQueue, disable_web_page_preview, link_preview_options, ...rest } = rawOpts || {};
      let resolvedLpo = link_preview_options;
      if (!resolvedLpo || typeof resolvedLpo !== "object") {
        if (typeof disable_web_page_preview === "boolean") {
          resolvedLpo = { is_disabled: disable_web_page_preview };
        } else if (defaultDisabled) {
          resolvedLpo = { is_disabled: true };
        }
      }
      if (resolvedLpo) rest.link_preview_options = resolvedLpo;
      return rest;
    };

    const isTelegramParseOrEntityError = (errDesc) => {
      const d = String(errDesc || "").toLowerCase();
      return (
        d.includes("can't parse entities") ||
        d.includes("parse entities") ||
        d.includes("unsupported start tag") ||
        d.includes("can't find end tag") ||
        d.includes("unclosed start tag") ||
        d.includes("unexpected end tag") ||
        d.includes("byte offset") ||
        d.includes("entity")
      );
    };

    const isTelegramThreadNotFoundError = (errDesc) => {
      const d = String(errDesc || "").toLowerCase();
      return (
        d.includes("message thread not found") ||
        d.includes("topic_deleted") ||
        d.includes("topic_closed") ||
        d.includes("message_thread_id") ||
        d.includes("forum_topic_closed")
      );
    };

    const resolveOutboundThreadId = (targetChatId, explicitThreadVal, hasExplicitKey = false) => {
      if (hasExplicitKey) {
        return parseValidTelegramThreadId(explicitThreadVal);
      }
      return getActiveChatThreadId(targetChatId);
    };

    return {
      async answerInlineQuery(inlineQueryId, results, options = {}) {
        try {
          trackStat("telegramCalls");
          const seenInlineIds = new Set();
          const safeResults = [];
          for (const r of (results || [])) {
            if (!r || typeof r !== "object") continue;
            if (safeResults.length >= 50) break;
            const rawId = String(r.id || `res_${safeResults.length}`).trim();
            const safeId = (rawId || `res_${safeResults.length}`).slice(0, 64);
            if (seenInlineIds.has(safeId)) continue;
            seenInlineIds.add(safeId);
            const rawMsg = r.input_message_content?.message_text || "";
            const reqMode = r.input_message_content?.parse_mode || "";
            const alreadyHtml = !reqMode && /<\/?(?:b|i|code|pre|a)\b/i.test(rawMsg);
            const preparedInline = alreadyHtml
              ? { text: typeof truncateSafeTelegramHtml === "function" ? truncateSafeTelegramHtml(rawMsg, 4094) : rawMsg.slice(0, 4094), parse_mode: "HTML" }
              : prepareTelegramMessagePayload(rawMsg, 4094, reqMode);
            safeResults.push({
              ...r,
              id: safeId,
              input_message_content: r.input_message_content
                ? {
                    ...r.input_message_content,
                    message_text: preparedInline.text,
                    parse_mode: preparedInline.parse_mode
                  }
                : r.input_message_content,
              reply_markup: r.reply_markup ? sanitizeReplyMarkup(r.reply_markup) : undefined
            });
          }
          const effectiveWebAppBase = resolveDefaultWebAppBaseUrl(env);
          const cleanInlineOpts = { ...options };
          const switchPmText = cleanInlineOpts.switch_pm_text;
          const switchPmParam = cleanInlineOpts.switch_pm_parameter;
          delete cleanInlineOpts.switch_pm_text;
          delete cleanInlineOpts.switch_pm_parameter;

          if (!cleanInlineOpts.button) {
            if (effectiveWebAppBase && /^https:\/\//i.test(effectiveWebAppBase)) {
              cleanInlineOpts.button = {
                text: switchPmText ? `🍿 ${String(switchPmText).replace(/^[🍿🎬🔎⚙️\s]+/, "").slice(0, 30)}` : "🍿 Mediathek Mini-App öffnen",
                web_app: { url: effectiveWebAppBase }
              };
            } else if (switchPmText) {
              cleanInlineOpts.button = {
                text: String(switchPmText).slice(0, 64),
                start_parameter: String(switchPmParam || "inline_start").slice(0, 64)
              };
            }
          }

          const body = { inline_query_id: inlineQueryId, results: safeResults, cache_time: 15, ...cleanInlineOpts };
          const res = await fetchWithTimeout(`${TELEGRAM_API}/answerInlineQuery`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }, 5000);
          if (!res.ok) {
            cancelResponseBody(res);
            return null;
          }
          return await res.json();
        } catch (e) {
          return null;
        }
      },

      async savePreparedInlineMessage(userId, result, opts = {}) {
        try {
          const numericUserId = Number(userId);
          if (!Number.isSafeInteger(numericUserId) || numericUserId <= 0 || !result || typeof result !== "object") {
            return { ok: false, error: "Ungültige user_id oder leeres Inline-Ergebnis." };
          }
          trackStat("telegramCalls");
          const rawMsg = result.input_message_content?.message_text || "";
          const reqMode = result.input_message_content?.parse_mode || "";
          const alreadyHtml = !reqMode && /<\/?(?:b|i|code|pre|a)\b/i.test(rawMsg);
          const preparedText = rawMsg
            ? (alreadyHtml
                ? { text: typeof truncateSafeTelegramHtml === "function" ? truncateSafeTelegramHtml(rawMsg, 4094) : rawMsg.slice(0, 4094), parse_mode: "HTML" }
                : prepareTelegramMessagePayload(rawMsg, 4094, reqMode))
            : null;
          const safePreparedId = result.id ? String(result.id).trim().slice(0, 64) : undefined;
          const safeResult = {
            ...result,
            ...(safePreparedId ? { id: safePreparedId } : {}),
            input_message_content: (result.input_message_content && preparedText)
              ? {
                  ...result.input_message_content,
                  message_text: preparedText.text,
                  parse_mode: preparedText.parse_mode
                }
              : result.input_message_content,
            reply_markup: result.reply_markup ? sanitizeReplyMarkup(result.reply_markup) : undefined
          };
          const payload = {
            user_id: numericUserId,
            result: safeResult,
            allow_user_chats: opts.allow_user_chats !== false,
            allow_bot_chats: Boolean(opts.allow_bot_chats),
            allow_group_chats: opts.allow_group_chats !== false,
            allow_channel_chats: opts.allow_channel_chats !== false
          };
          const res = await fetchWithTimeout(`${TELEGRAM_API}/savePreparedInlineMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          }, 5500);
          const json = await res.json().catch(() => null);
          if (res.ok && json?.ok && json?.result?.id) {
            return {
              ok: true,
              id: String(json.result.id),
              expiration_date: Number(json.result.expiration_date || 0)
            };
          }
          return {
            ok: false,
            status: res.status,
            error: json?.description || `HTTP ${res.status}`
          };
        } catch (e) {
          return { ok: false, error: e?.message || "savePreparedInlineMessage failed" };
        }
      },

      async setChatMenuButton(chatId = null, webAppUrl = "", buttonText = "🍿 Mediathek") {
        try {
          trackStat("telegramCalls");
          const base = resolveDefaultWebAppBaseUrl(env, webAppUrl);
          const finalUrl = chatId
            ? await buildSignedWebAppUrl(env, base, chatId)
            : base;
          const payload = {
            menu_button: {
              type: "web_app",
              text: String(buttonText || "🍿 Mediathek").slice(0, 64),
              web_app: { url: finalUrl }
            }
          };
          if (chatId && /^\d+$/.test(String(chatId))) {
            payload.chat_id = Number(chatId);
          }
          const res = await fetchWithTimeout(`${TELEGRAM_API}/setChatMenuButton`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          }, 4500);
          if (!res.ok) {
            cancelResponseBody(res);
            return { ok: false, status: res.status };
          }
          return await res.json();
        } catch (e) {
          return { ok: false, error: e?.message || "setChatMenuButton failed" };
        }
      },

      async getBotFullInfo(forceRefresh = false) {
        try {
          const cacheKey = "bot_full_info_cache";
          if (!forceRefresh) {
            const cached = memoryFallback.get(cacheKey);
            if (cached && cached.ts && (Date.now() - cached.ts) < 300000 && cached.data) {
              return { ok: true, cached: true, data: cached.data };
            }
          }
          if (!getBotToken(env)) {
            const fallbackUser = String(env.BOT_USERNAME || "DeinBot").replace(/^@/, "");
            return {
              ok: true,
              simulated: true,
              data: {
                id: 0,
                username: fallbackUser,
                first_name: "TelePort Bot (Sandbox)",
                active_usernames: fallbackUser ? [fallbackUser] : [],
                can_join_groups: true,
                can_read_all_group_messages: false,
                supports_inline_queries: true,
                has_main_web_app: true,
                has_topics_enabled: false,
                has_topic_sidebar: false,
                inline_query_placeholder: "Film oder Serie suchen...",
                needs_inline_query_location: false,
                inviteLink: fallbackUser ? `https://t.me/botinvite/${fallbackUser}` : ""
              }
            };
          }
          trackStat("telegramCalls");
          const res = await fetchWithTimeout(`${TELEGRAM_API}/getMe`, { method: "GET" }, 4500);
          const json = await res.json().catch(() => null);
          if (res.ok && json?.ok && json?.result) {
            const r = json.result;
            const uname = String(r.username || env.BOT_USERNAME || "").replace(/^@/, "");
            const normalized = {
              id: Number(r.id || 0),
              username: uname,
              first_name: String(r.first_name || ""),
              active_usernames: Array.isArray(r.active_usernames) ? r.active_usernames : (uname ? [uname] : []),
              can_join_groups: Boolean(r.can_join_groups),
              can_read_all_group_messages: Boolean(r.can_read_all_group_messages),
              supports_inline_queries: Boolean(r.supports_inline_queries),
              can_connect_to_business: Boolean(r.can_connect_to_business),
              has_main_web_app: Boolean(r.has_main_web_app),
              has_topics_enabled: Boolean(r.has_topics_enabled),
              has_topic_sidebar: Boolean(r.has_topic_sidebar),
              inline_query_placeholder: String(r.inline_query_placeholder || ""),
              needs_inline_query_location: Boolean(r.needs_inline_query_location),
              inviteLink: uname ? `https://t.me/botinvite/${uname}` : ""
            };
            memoryFallback.set(cacheKey, { ts: Date.now(), data: normalized });
            return { ok: true, cached: false, data: normalized };
          }
          return { ok: false, status: res.status, error: json?.description || `HTTP ${res.status}` };
        } catch (e) {
          return { ok: false, error: e?.message || "getBotFullInfo failed" };
        }
      },

      async setMySettings(rawSettings = {}) {
        try {
          const payload = {};
          const boolKeys = [
            "can_join_groups",
            "can_read_all_group_messages",
            "supports_inline_queries",
            "has_topics_enabled",
            "has_topic_sidebar",
            "needs_inline_query_location"
          ];
          for (const k of boolKeys) {
            if (typeof rawSettings[k] === "boolean") {
              payload[k] = rawSettings[k];
            }
          }
          if (typeof rawSettings.inline_query_placeholder === "string") {
            payload.inline_query_placeholder = rawSettings.inline_query_placeholder.trim().slice(0, 64);
          }
          if (Object.keys(payload).length === 0) {
            return { ok: false, error: "Keine gültigen Bot-Einstellungen übergeben." };
          }
          if (!getBotToken(env)) {
            const cur = memoryFallback.get("bot_full_info_cache")?.data || {};
            const merged = { ...cur, ...payload };
            memoryFallback.set("bot_full_info_cache", { ts: Date.now(), data: merged });
            return { ok: true, simulated: true, applied: payload };
          }
          trackStat("telegramCalls");
          const res = await fetchWithTimeout(`${TELEGRAM_API}/setMySettings`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          }, 5500);
          const json = await res.json().catch(() => null);
          if (res.ok && json?.ok) {
            memoryFallback.delete("bot_full_info_cache");
            return { ok: true, applied: payload, telegramResponse: json };
          }
          return {
            ok: false,
            status: res.status,
            applied: payload,
            telegramResponse: json,
            error: json?.description || `HTTP ${res.status}`
          };
        } catch (e) {
          return { ok: false, error: e?.message || "setMySettings failed" };
        }
      },

      async setMyCommands(customCommands = null) {
        try {
          trackStat("telegramCalls");
          const commands = Array.isArray(customCommands) && customCommands.length > 0
            ? customCommands
            : [
                { command: "start", description: "🍿 Hauptmenü & Netflix Mini-App öffnen" },
                { command: "search", description: "🔍 Film oder Serie direkt suchen" },
                { command: "filter", description: "🎛️ Katalog-Filter & Streaming-Dienste" },
                { command: "t", description: "🔥 Aktuelle Trends (z.B. /t f oder /t s)" },
                { command: "p", description: "🌟 Populäre Hits (z.B. /p f oder /p s)" },
                { command: "sc", description: "💎 Geheimtipps (z.B. /sc f oder /sc s)" },
                { command: "r", description: "🎲 Zufalls-Tipp (z.B. /r f oder /r s)" },
                { command: "info", description: "ℹ️ Hilfe, Befehle & Mini-App Guide" },
                { command: "id", description: "🆔 Eigene Chat- / Gruppen-ID anzeigen" }
              ];
          const res = await fetchWithTimeout(`${TELEGRAM_API}/setMyCommands`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ commands })
          }, 4500);
          if (!res.ok) {
            cancelResponseBody(res);
            return { ok: false, status: res.status };
          }
          return await res.json();
        } catch (e) {
          return { ok: false, error: e?.message || "setMyCommands failed" };
        }
      },

      async getChatMember(chatId, userId, options = {}) {
        if (!chatId || !userId) return null;
        const bypassCache = Boolean(options?.bypassCache);
        const cacheKey = `chat_member_${chatId}_${userId}`;
        if (!bypassCache) {
          const cached = memoryFallback.get(cacheKey);
          if (cached && (Date.now() - cached.ts < 120000)) {
            return cached.member;
          }
        }
        try {
          trackStat("telegramCalls");
          const res = await fetchWithTimeout(`${TELEGRAM_API}/getChatMember`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: chatId, user_id: userId }),
          }, 3500);
          if (res.ok) {
            const data = await res.json();
            if (data.ok && data.result) {
              memoryFallback.set(cacheKey, { member: data.result, ts: Date.now() });
              return data.result;
            }
          } else {
            cancelResponseBody(res);
          }
        } catch (e) {}
        return null;
      },

      async getChatAdministrators(chatId) {
        if (!chatId) return [];
        const cacheKey = `chat_admins_${chatId}`;
        const cached = memoryFallback.get(cacheKey);
        if (cached && (Date.now() - cached.ts < 120000)) {
          return cached.admins;
        }
        try {
          trackStat("telegramCalls");
          const res = await fetchWithTimeout(`${TELEGRAM_API}/getChatAdministrators`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: chatId }),
          }, 4000);
          if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data?.ok && Array.isArray(data.result)) {
              memoryFallback.set(cacheKey, { admins: data.result, ts: Date.now() });
              return data.result;
            }
          } else {
            cancelResponseBody(res);
          }
        } catch (_e) {}
        return [];
      },

      async setMessageReaction(chatId, messageId, emoji = "👍", options = {}) {
        const msgIdNum = Number(messageId);
        if (!chatId || !Number.isFinite(msgIdNum) || msgIdNum <= 0) {
          return { ok: false, skipped: true };
        }
        const fallbackEmoji = options?.fallbackEmoji !== undefined ? options.fallbackEmoji : "👍";
        const isBig = Boolean(options?.isBig);
        const attemptReaction = async (targetEmoji) => {
          try {
            trackStat("telegramCalls");
            const reactionArr = targetEmoji ? [{ type: "emoji", emoji: String(targetEmoji) }] : [];
            const res = await fetchWithTimeout(`${TELEGRAM_API}/setMessageReaction`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chat_id: chatId,
                message_id: msgIdNum,
                reaction: reactionArr,
                is_big: isBig
              })
            }, 3500);
            const data = await res.json().catch(() => null);
            if (res.ok && data?.ok) {
              return { ok: true, emoji: targetEmoji };
            }
            const desc = String(data?.description || `HTTP ${res.status}`);
            if (res.status === 429) {
              const retryAfter = Math.max(1, Number(data?.parameters?.retry_after || 15));
              return { ok: false, rateLimited: true, retryAfter, error: desc };
            }
            const invalidReaction = /reaction_invalid|reactions_too_many|reaction_empty/i.test(desc);
            return { ok: false, status: res.status, invalidReaction, error: desc };
          } catch (e) {
            return { ok: false, error: e?.message || "setMessageReaction failed" };
          }
        };

        const invalidCacheKey = emoji ? `tg_invalid_react_${chatId}_${emoji}` : "";
        const cachedInvalidTs = invalidCacheKey ? Number(memoryFallback.get(invalidCacheKey) || 0) : 0;
        const effectiveEmoji = (cachedInvalidTs && (Date.now() - cachedInvalidTs) < 600000 && fallbackEmoji)
          ? fallbackEmoji
          : emoji;

        const first = await attemptReaction(effectiveEmoji);
        if (first.ok || first.rateLimited) return first;
        if (first.invalidReaction && fallbackEmoji && String(fallbackEmoji) !== String(effectiveEmoji)) {
          if (invalidCacheKey) memoryFallback.set(invalidCacheKey, Date.now());
          if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(40)) {
            return first;
          }
          return await attemptReaction(fallbackEmoji);
        }
        return first;
      },

      async sendMessage(chatId, text, options = {}) {
        try {
          trackStat("telegramCalls");
          const _fromAntiSpamQueue = Boolean(options?._fromAntiSpamQueue);
          const hasExplicitThread = Object.prototype.hasOwnProperty.call(options || {}, "message_thread_id");
          const cleanOptions = normalizeLinkPreviewOptions(options, true);
          const resolvedThreadId = resolveOutboundThreadId(chatId, cleanOptions.message_thread_id, hasExplicitThread);
          delete cleanOptions.message_thread_id;
          recordActualTelegramSendSlot(chatId);
          const safeMarkup = cleanOptions.reply_markup ? sanitizeReplyMarkup(cleanOptions.reply_markup) : undefined;
          const prepared = prepareTelegramMessagePayload(text, 4094, cleanOptions.parse_mode);
          const body = {
            ...cleanOptions,
            chat_id: chatId,
            text: prepared.text,
            parse_mode: prepared.parse_mode,
            reply_markup: safeMarkup
          };
          if (resolvedThreadId) body.message_thread_id = resolvedThreadId;
          let res = await fetchWithTimeout(`${TELEGRAM_API}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 6000);

          if (res.status === 429) {
            const errData = await res.json().catch(() => ({}));
            const retrySec = Number(errData?.parameters?.retry_after) || 5;
            registerAntiSpam429FloodWait(retrySec, chatId, resolvedBotToken);
            if (!_fromAntiSpamQueue) {
              await enqueueAntiSpamJob(env, {
                chatId,
                title: "Bot-Nachricht (429 Auto-Queue)",
                quality: "Text",
                fileId: `tmdb_card_${Date.now()}`,
                caption: text,
                targetTopicId: resolvedThreadId ? String(resolvedThreadId) : "",
                method: "sendMessage",
                reasonCode: "flood_429",
                reason: `Telegram 429 retry_after (${retrySec}s)`,
                scheduledAt: Date.now() + (retrySec + 1) * 1000
              });
            }
            return { ok: false, _throttled429: true, retryAfter: retrySec };
          }

          if (res.status === 403) {
            const err403 = await res.json().catch(() => ({}));
            const errDesc403 = String(err403?.description || "Forbidden");
            return { ok: false, guestOrBlocked: true, status: 403, error: errDesc403 };
          }

          if (!res.ok) {
            let errJson = await res.json().catch(() => null);
            let errDesc = String(errJson?.description || "");
            if (res.status === 400 && body.message_thread_id && isTelegramThreadNotFoundError(errDesc)) {
              clearActiveChatThreadId(chatId);
              delete body.message_thread_id;
              res = await fetchWithTimeout(`${TELEGRAM_API}/sendMessage`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
                _criticalSubrequest: true
              }, 6000);
              if (res.status === 429) {
                const err429Thread = await res.json().catch(() => ({}));
                const retrySec = Number(err429Thread?.parameters?.retry_after) || 5;
                registerAntiSpam429FloodWait(retrySec, chatId, resolvedBotToken);
                if (!_fromAntiSpamQueue) {
                  await enqueueAntiSpamJob(env, {
                    chatId,
                    title: "Bot-Nachricht (429 Auto-Queue)",
                    quality: "Text",
                    fileId: `tmdb_card_${Date.now()}`,
                    caption: text,
                    targetTopicId: "",
                    method: "sendMessage",
                    reasonCode: "flood_429",
                    reason: `Telegram 429 retry_after (${retrySec}s)`,
                    scheduledAt: Date.now() + (retrySec + 1) * 1000
                  });
                }
                return { ok: false, _throttled429: true, retryAfter: retrySec };
              }
              if (res.status === 403) {
                const err403Thread = await res.json().catch(() => ({}));
                return { ok: false, guestOrBlocked: true, status: 403, error: String(err403Thread?.description || "Forbidden") };
              }
              if (!res.ok) {
                errJson = await res.json().catch(() => null);
                errDesc = String(errJson?.description || "");
              }
            }
            if (!res.ok) {
              if (res.status === 400 && isTelegramParseOrEntityError(errDesc)) {
                const plainText = prepared.parse_mode === "MarkdownV2"
                  ? stripMdV2ToPlainText(text, 4090)
                  : stripTelegramMarkupToPlainText(text, 4090);
                const plainBody = { ...body, text: plainText, parse_mode: undefined, reply_markup: safeMarkup };
                res = await fetchWithTimeout(`${TELEGRAM_API}/sendMessage`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(plainBody),
                  _criticalSubrequest: true
                }, 6000);
                if (res.status === 429) {
                  const err429Plain = await res.json().catch(() => ({}));
                  const retrySec = Number(err429Plain?.parameters?.retry_after) || 5;
                  registerAntiSpam429FloodWait(retrySec, chatId, resolvedBotToken);
                  if (!_fromAntiSpamQueue) {
                    await enqueueAntiSpamJob(env, {
                      chatId,
                      title: "Bot-Nachricht (429 Auto-Queue)",
                      quality: "Text",
                      fileId: `tmdb_card_${Date.now()}`,
                      caption: plainText,
                      targetTopicId: body.message_thread_id ? String(body.message_thread_id) : "",
                      method: "sendMessage",
                      reasonCode: "flood_429",
                      reason: `Telegram 429 retry_after (${retrySec}s)`,
                      scheduledAt: Date.now() + (retrySec + 1) * 1000
                    });
                  }
                  return { ok: false, _throttled429: true, retryAfter: retrySec };
                }
                if (res.status === 403) {
                  const err403Plain = await res.json().catch(() => ({}));
                  return { ok: false, guestOrBlocked: true, status: 403, error: String(err403Plain?.description || "Forbidden") };
                }
              } else {
                cancelResponseBody(res);
                return null;
              }
            }
          }
          if (!res.ok) {
            if (res.status === 403) {
              const err403Final = await res.json().catch(() => ({}));
              return { ok: false, guestOrBlocked: true, status: 403, error: String(err403Final?.description || "Forbidden") };
            }
            cancelResponseBody(res);
            return null;
          }
          return await res.json();
        } catch (e) {
          return null;
        }
      },

      // Bot API 10.0 / 10.4: Ephemeral Group Notice + Guest-Mode Fallback
      // Versucht in Gruppen zuerst eine private DM an den auslösenden Nutzer (0 Gruppen-Spam).
      // Falls der Nutzer im Guest-Mode ist (Bot noch nicht gestartet -> 403), fällt es auf eine kompakte, per 1 Klick schließbare Gruppen-Nachricht zurück.
      async sendEphemeralGroupOrPrivateNotice(chatId, userId, text, options = {}) {
        const apiRef = this && typeof this.sendMessage === "function" ? this : tgApi(env);
        const isGroup = isGroupOrChannelChatId(chatId);
        const cleanUserId = userId ? String(userId).trim() : "";
        if (isGroup && cleanUserId && cleanUserId !== String(chatId).trim()) {
          const dmOpts = { ...(options || {}), message_thread_id: null };
          const dmRes = await apiRef.sendMessage(cleanUserId, text, dmOpts);
          if (dmRes && dmRes.ok) {
            return { ...dmRes, deliveredPrivately: true, ephemeralMode: "private_dm" };
          }
          const groupFallbackOpts = { ...(options || {}) };
          if (!groupFallbackOpts.reply_markup) {
            groupFallbackOpts.reply_markup = {
              inline_keyboard: [[{ text: "✖️ Schließen", callback_data: "close_bot_msg" }]]
            };
          }
          const grpRes = await apiRef.sendMessage(chatId, text, groupFallbackOpts);
          return grpRes ? { ...grpRes, deliveredPrivately: false, ephemeralMode: "group_dismissible_fallback" } : null;
        }
        return await apiRef.sendMessage(chatId, text, options);
      },

      async sendPhoto(chatId, photoUrl, caption, options = {}) {
        try {
          trackStat("telegramCalls");
          const hasExplicitThread = Object.prototype.hasOwnProperty.call(options || {}, "message_thread_id");
          const resolvedThreadId = resolveOutboundThreadId(chatId, options?.message_thread_id, hasExplicitThread);
          const cleanPhotoOpts = { ...(options || {}) };
          delete cleanPhotoOpts.message_thread_id;
          recordActualTelegramSendSlot(chatId);
          const safeMarkup = cleanPhotoOpts.reply_markup ? sanitizeReplyMarkup(cleanPhotoOpts.reply_markup) : undefined;
          const prepared = prepareTelegramMessagePayload(caption || "", 1020, cleanPhotoOpts.parse_mode);
          const body = {
            ...cleanPhotoOpts,
            chat_id: chatId,
            photo: photoUrl,
            caption: prepared.text,
            parse_mode: prepared.parse_mode,
            reply_markup: safeMarkup
          };
          if (resolvedThreadId) body.message_thread_id = resolvedThreadId;
          let res = await fetchWithTimeout(`${TELEGRAM_API}/sendPhoto`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 7000);

          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retrySec = Number(err429?.parameters?.retry_after) || 5;
            registerAntiSpam429FloodWait(retrySec, chatId, resolvedBotToken);
            return null;
          }

          if (!res.ok) {
            let errJson = await res.json().catch(() => null);
            let errDesc = String(errJson?.description || "");
            if (res.status === 400 && body.message_thread_id && isTelegramThreadNotFoundError(errDesc)) {
              clearActiveChatThreadId(chatId);
              delete body.message_thread_id;
              res = await fetchWithTimeout(`${TELEGRAM_API}/sendPhoto`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
                _criticalSubrequest: true
              }, 7000);
              if (res.status === 429) {
                const err429Retry = await res.json().catch(() => ({}));
                const retrySec = Number(err429Retry?.parameters?.retry_after) || 5;
                registerAntiSpam429FloodWait(retrySec, chatId, resolvedBotToken);
                return null;
              }
              if (!res.ok) {
                errJson = await res.json().catch(() => null);
                errDesc = String(errJson?.description || "");
              }
            }
            if (!res.ok) {
              if (res.status === 400 && isTelegramParseOrEntityError(errDesc)) {
                const plainCaption = prepared.parse_mode === "MarkdownV2"
                  ? stripMdV2ToPlainText(caption || "", 1020)
                  : stripTelegramMarkupToPlainText(caption || "", 1020);
                const fallbackBody = {
                  ...body,
                  caption: plainCaption,
                  parse_mode: undefined,
                  reply_markup: safeMarkup
                };
                res = await fetchWithTimeout(`${TELEGRAM_API}/sendPhoto`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(fallbackBody),
                  _criticalSubrequest: true
                }, 7000);
                if (res.status === 429) {
                  const err429Fb = await res.json().catch(() => ({}));
                  const retrySec = Number(err429Fb?.parameters?.retry_after) || 5;
                  registerAntiSpam429FloodWait(retrySec, chatId, resolvedBotToken);
                  return null;
                }
              } else {
                cancelResponseBody(res);
                return null;
              }
            }
          }
          if (!res.ok) {
            cancelResponseBody(res);
            return null;
          }
          return await res.json();
        } catch (e) {
          return null;
        }
      },

      async editMessageReplyMarkup(chatId, messageId, replyMarkup) {
        try {
          trackStat("telegramCalls");
          const body = { chat_id: chatId, message_id: messageId, reply_markup: sanitizeReplyMarkup(replyMarkup) };
          let res = await fetchWithTimeout(`${TELEGRAM_API}/editMessageReplyMarkup`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 5000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            registerAntiSpam429FloodWait(Number(err429?.parameters?.retry_after) || 5, chatId, resolvedBotToken);
            return null;
          }
          if (!res.ok) {
            cancelResponseBody(res);
            return null;
          }
          return await res.json();
        } catch (e) {
          return null;
        }
      },

      async editInlineMessageText(inlineMessageId, text, options = {}) {
        try {
          trackStat("telegramCalls");
          const cleanOptions = normalizeLinkPreviewOptions(options, false);
          const safeMarkup = cleanOptions.reply_markup ? sanitizeReplyMarkup(cleanOptions.reply_markup) : undefined;
          const prepared = prepareTelegramMessagePayload(text, 4094, cleanOptions.parse_mode);
          const body = {
            ...cleanOptions,
            inline_message_id: inlineMessageId,
            text: prepared.text,
            parse_mode: prepared.parse_mode,
            reply_markup: safeMarkup
          };
          let res = await fetchWithTimeout(`${TELEGRAM_API}/editMessageText`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 5000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            registerAntiSpam429FloodWait(Number(err429?.parameters?.retry_after) || 5, "", resolvedBotToken);
            return null;
          }
          if (!res.ok) {
            cancelResponseBody(res);
            return null;
          }
          return await res.json();
        } catch (e) {
          return null;
        }
      },

      async editMessageMedia(chatId, messageId, mediaObj, options = {}) {
        try {
          trackStat("telegramCalls");
          const safeMarkup = options?.reply_markup ? sanitizeReplyMarkup(options.reply_markup) : undefined;
          const reqMode = mediaObj?.parse_mode || options?.parse_mode || "";
          const rawCaption = mediaObj?.caption !== undefined ? String(mediaObj.caption) : "";
          const prepared = rawCaption ? prepareTelegramMessagePayload(rawCaption, 1020, reqMode) : null;
          const mediaPayload = {
            type: mediaObj?.type || "photo",
            media: mediaObj?.media || "",
            ...(prepared ? { caption: prepared.text, parse_mode: prepared.parse_mode } : {}),
            ...(typeof mediaObj?.show_caption_above_media === "boolean" ? { show_caption_above_media: mediaObj.show_caption_above_media } : {})
          };
          const body = {
            chat_id: chatId,
            message_id: messageId,
            media: mediaPayload,
            ...(safeMarkup ? { reply_markup: safeMarkup } : {})
          };
          let res = await fetchWithTimeout(`${TELEGRAM_API}/editMessageMedia`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 6500);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            registerAntiSpam429FloodWait(Number(err429?.parameters?.retry_after) || 5, chatId, resolvedBotToken);
            return null;
          }
          if (!res.ok) {
            const errJson = await res.json().catch(() => null);
            const errDesc = String(errJson?.description || "").toLowerCase();
            if (errDesc.includes("message is not modified")) return { ok: true, notModified: true };
            if (res.status === 400 && prepared && isTelegramParseOrEntityError(errDesc)) {
              const plainCap = prepared.parse_mode === "MarkdownV2"
                ? stripMdV2ToPlainText(rawCaption, 1020)
                : stripTelegramMarkupToPlainText(rawCaption, 1020);
              const fbRes = await fetchWithTimeout(`${TELEGRAM_API}/editMessageMedia`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  ...body,
                  media: { ...mediaPayload, caption: plainCap, parse_mode: undefined }
                }),
                _criticalSubrequest: true
              }, 6000);
              if (fbRes.ok) return await fbRes.json();
              cancelResponseBody(fbRes);
            }
            return null;
          }
          return await res.json();
        } catch (e) {
          return null;
        }
      },

      async editMessageText(chatId, messageId, text, options = {}) {
        try {
          trackStat("telegramCalls");
          const cleanOptions = normalizeLinkPreviewOptions(options, true);
          const safeMarkup = cleanOptions.reply_markup ? sanitizeReplyMarkup(cleanOptions.reply_markup) : undefined;
          const prepared = prepareTelegramMessagePayload(text, 4094, cleanOptions.parse_mode);
          const body = {
            ...cleanOptions,
            chat_id: chatId,
            message_id: messageId,
            text: prepared.text,
            parse_mode: prepared.parse_mode,
            reply_markup: safeMarkup
          };
          let res = await fetchWithTimeout(`${TELEGRAM_API}/editMessageText`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 6000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retrySec = Number(err429?.parameters?.retry_after) || 5;
            registerAntiSpam429FloodWait(retrySec, chatId, resolvedBotToken);
            return null;
          }
          if (!res.ok) {
            const errJson = await res.json().catch(() => null);
            const errDesc = String(errJson?.description || "").toLowerCase();
            // WICHTIG: Wenn sich der Nachrichtentext/Markup nicht geändert hat (z.B. erneuter Klick auf denselben Button),
            // NIEMALS den Plain-Text-Fallback ausführen, da sonst alle Markdown-Links verschwinden!
            if (errDesc.includes("message is not modified")) {
              return { ok: true, notModified: true };
            }
            if (res.status === 400 && isTelegramParseOrEntityError(errDesc)) {
              const plainText = prepared.parse_mode === "MarkdownV2"
                ? stripMdV2ToPlainText(text, 4090)
                : stripTelegramMarkupToPlainText(text, 4090);
              const fallbackBody = {
                ...body,
                text: plainText,
                parse_mode: undefined,
                reply_markup: safeMarkup
              };
              res = await fetchWithTimeout(`${TELEGRAM_API}/editMessageText`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(fallbackBody),
                _criticalSubrequest: true
              }, 6000);
              if (res.status === 429) {
                const err429EditFb = await res.json().catch(() => ({}));
                const retrySec = Number(err429EditFb?.parameters?.retry_after) || 5;
                registerAntiSpam429FloodWait(retrySec, chatId, resolvedBotToken);
                return null;
              }
            } else {
              cancelResponseBody(res);
              return null;
            }
          }
          if (!res.ok) {
            cancelResponseBody(res);
            return null;
          }
          return await res.json();
        } catch (e) {
          return null;
        }
      },

      async answerCallbackQuery(callbackQueryId, text = "", showAlert = false, url = "") {
        if (!callbackQueryId) return;
        try {
          trackStat("telegramCalls");
          // Telegram-Limit: max. 200 Zeichen für answerCallbackQuery-Text
          const safeText = String(text || "").length > 198 ? (String(text).slice(0, 195) + "…") : String(text || "");
          const body = { callback_query_id: callbackQueryId, text: safeText, show_alert: showAlert };
          if (url && typeof url === "string") body.url = url;
          const res = await fetchWithTimeout(`${TELEGRAM_API}/answerCallbackQuery`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 4000);
          cancelResponseBody(res);
        } catch (e) {}
      },

      async deleteMessage(chatId, messageId) {
        if (!messageId) return false;
        try {
          trackStat("telegramCalls");
          const body = { chat_id: chatId, message_id: messageId };
          const res = await fetchWithTimeout(`${TELEGRAM_API}/deleteMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 4000);
          const json = await res.json().catch(() => ({}));
          return Boolean(res.ok && json?.ok);
        } catch (e) {
          return false;
        }
      },

      async getBotUsername(envOverride) {
        const effectiveEnv = envOverride || env;
        const isCustomScoped = Boolean(env?._isCustomBotWebhook || effectiveEnv?._isCustomBotWebhook);
        if (!isCustomScoped && effectiveEnv?.BOT_USERNAME) return String(effectiveEnv.BOT_USERNAME).replace(/^@/, "");
        const activeToken = isCustomScoped
          ? (resolvedBotToken || getBotToken(effectiveEnv))
          : (getBotToken(effectiveEnv) || resolvedBotToken);
        if (!activeToken) return "";
        const botIdScope = String(activeToken).split(":")[0] || "main";
        const cacheKey = `bot_username_${botIdScope}`;
        const failKey = `bot_username_fail_ts_${botIdScope}`;
        if (memoryFallback.has(cacheKey)) return memoryFallback.get(cacheKey);
        const lastFailTs = Number(memoryFallback.get(failKey) || 0);
        if (lastFailTs && (Date.now() - lastFailTs) < 60000) return "";
        try {
          trackStat("telegramCalls");
          const apiMeUrl = `https://api.telegram.org/bot${activeToken}/getMe`;
          const res = await fetchWithTimeout(apiMeUrl, {}, 3000);
          if (res.ok) {
            const data = await res.json();
            if (data?.result?.username) {
              memoryFallback.delete(failKey);
              memoryFallback.set(cacheKey, data.result.username);
              return data.result.username;
            }
          } else {
            cancelResponseBody(res);
          }
          memoryFallback.set(failKey, Date.now());
        } catch (e) {
          memoryFallback.set(failKey, Date.now());
        }
        return "";
      },

      async getFileText(fileId) {
        if (!fileId || !resolvedBotToken) return null;
        try {
          trackStat("telegramCalls");
          const res = await fetchWithTimeout(`${TELEGRAM_API}/getFile?file_id=${encodeURIComponent(fileId)}`, {}, 4000);
          if (!res.ok) {
            cancelResponseBody(res);
            return null;
          }
          const data = await res.json();
          const filePath = data?.result?.file_path;
          if (!filePath) return null;
          const fileUrl = `https://api.telegram.org/file/bot${resolvedBotToken}/${filePath}`;
          const fileRes = await fetchWithTimeout(fileUrl, {}, 6000);
          if (!fileRes.ok) {
            cancelResponseBody(fileRes);
            return null;
          }
          return await fileRes.text();
        } catch (e) {
          return null;
        }
      },

      async sendVideoByFileId(chatId, telegramFileId, caption = "", options = {}) {
        if (!chatId || !telegramFileId) return null;
        return await this.deliverMediaOrCopyFromSource(chatId, telegramFileId, caption, options);
      },

      // Telegram Bot API 7.0+: copyMessages kopiert bis zu 100 Nachrichten aus demselben Quell-Chat in 1 einzigen API-Aufruf.
      // Beachtet Telegram-Bot-Limits (max. 100 IDs/Call im DM, max. 18 IDs/Call in Gruppen/Kanälen wegen 20/Min.-Limit)
      // und bündelt NUR, wenn keine Custom-Caption / kein Correlation-Tag nötig ist — sonst einzeln per copyMessage senden
      // (keine Original-Quell-Captions leaken).
      async copyMessagesBatch(targetChatId, fromChatId, messageIds, extraOpts = {}) {
        if (!targetChatId || !fromChatId || !Array.isArray(messageIds) || messageIds.length === 0) {
          return { ok: false, error: "Ungültige Parameter für copyMessages." };
        }
        const captionsArr = Array.isArray(extraOpts.captions) ? extraOpts.captions : null;
        const captionByMsgId = new Map();
        for (let i = 0; i < messageIds.length; i++) {
          const parsedId = parseInt(String(messageIds[i]), 10);
          if (Number.isInteger(parsedId) && parsedId > 0 && captionsArr && typeof captionsArr[i] === "string" && !captionByMsgId.has(parsedId)) {
            captionByMsgId.set(parsedId, captionsArr[i]);
          }
        }
        const cleanIds = Array.from(new Set(
          messageIds
            .map(n => parseInt(String(n), 10))
            .filter(n => Number.isInteger(n) && n > 0)
        )).sort((a, b) => a - b);
        if (cleanIds.length === 0) {
          return { ok: false, error: "Keine gültigen message_ids für copyMessages." };
        }
        const customToken = String(extraOpts.customBotToken || "").trim();
        const activeToken = (customToken && /^\d+:[A-Za-z0-9_-]{20,}$/.test(customToken)) ? customToken : resolvedBotToken;
        if (!activeToken) {
          return { ok: false, error: "Kein Bot-Token konfiguriert." };
        }
        const apiBase = `https://api.telegram.org/bot${activeToken}`;
        let threadId = extraOpts.messageThreadId && /^\d+$/.test(String(extraOpts.messageThreadId).trim())
          ? parseInt(String(extraOpts.messageThreadId).trim(), 10)
          : undefined;

        const hasSingleCaption = typeof extraOpts.caption === "string" && extraOpts.caption.trim().length > 0;
        const hasArrayCaptions = Boolean(captionsArr && captionsArr.some(c => typeof c === "string" && c.trim().length > 0));
        const correlationTag = String(extraOpts.correlationTag || extraOpts.correlation_tag || "").trim();
        const needsIndividualCopyMessage = Boolean(hasSingleCaption || hasArrayCaptions || correlationTag);

        if (needsIndividualCopyMessage) {
          const copiedIds = [];
          const results = [];
          let topicFallbackTriggered = false;
          try {
            for (const msgId of cleanIds) {
              trackStat("telegramCalls");
              recordActualTelegramSendSlot(targetChatId, 1);
              const baseCap = captionByMsgId.has(msgId)
                ? String(captionByMsgId.get(msgId) || "")
                : (hasSingleCaption ? String(extraOpts.caption || "") : "");
              const combinedCap = correlationTag
                ? (baseCap.includes(correlationTag) ? baseCap : (baseCap ? `${baseCap}\n${correlationTag}` : correlationTag))
                : baseCap;
              const prepared = prepareTelegramHtmlPayload(combinedCap, 1020);
              const singlePayload = {
                chat_id: targetChatId,
                from_chat_id: fromChatId,
                message_id: msgId,
                caption: prepared.text,
                parse_mode: prepared.parse_mode
              };
              if (threadId) singlePayload.message_thread_id = threadId;
              if (extraOpts.disableNotification) singlePayload.disable_notification = true;
              if (extraOpts.protectContent) singlePayload.protect_content = true;

              let res = await fetchWithTimeout(`${apiBase}/copyMessage`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(singlePayload),
                _criticalSubrequest: true
              }, 10000);
              if (res.status === 429) {
                const err429 = await res.json().catch(() => ({}));
                const retryAfter = Number(err429?.parameters?.retry_after) || 5;
                registerAntiSpam429FloodWait(retryAfter, targetChatId, activeToken);
                return { ok: false, throttled429: true, retryAfter, copiedCount: copiedIds.length, messageIds: copiedIds, error: `Telegram 429 (${retryAfter}s)` };
              }
              if (res.status === 403) {
                const err403Batch = await res.json().catch(() => ({}));
                return {
                  ok: false,
                  guestOrBlocked: true,
                  status: 403,
                  copiedCount: copiedIds.length,
                  messageIds: copiedIds,
                  error: String(err403Batch?.description || "Forbidden")
                };
              }
              let json = await res.json().catch(() => ({}));
              if (!res.ok && res.status === 400 && threadId && isTelegramThreadNotFoundError(String(json?.description || ""))) {
                clearActiveChatThreadId(targetChatId);
                threadId = undefined;
                topicFallbackTriggered = true;
                const retryPayload = { ...singlePayload };
                delete retryPayload.message_thread_id;
                res = await fetchWithTimeout(`${apiBase}/copyMessage`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(retryPayload),
                  _criticalSubrequest: true
                }, 10000);
                if (res.status === 429) {
                  const err429Retry = await res.json().catch(() => ({}));
                  const retryAfter = Number(err429Retry?.parameters?.retry_after) || 5;
                  registerAntiSpam429FloodWait(retryAfter, targetChatId, activeToken);
                  return { ok: false, throttled429: true, retryAfter, copiedCount: copiedIds.length, messageIds: copiedIds, error: `Telegram 429 (${retryAfter}s)` };
                }
                if (res.status === 403) {
                  const err403Retry = await res.json().catch(() => ({}));
                  return { ok: false, guestOrBlocked: true, status: 403, copiedCount: copiedIds.length, messageIds: copiedIds, error: String(err403Retry?.description || "Forbidden") };
                }
                json = await res.json().catch(() => ({}));
              }
              if (!res.ok && res.status === 400 && isTelegramParseOrEntityError(String(json?.description || ""))) {
                const plainSingle = { ...singlePayload, caption: stripTelegramMarkupToPlainText(prepared.text || "", 1020) };
                delete plainSingle.parse_mode;
                if (threadId) plainSingle.message_thread_id = threadId;
                else delete plainSingle.message_thread_id;
                res = await fetchWithTimeout(`${apiBase}/copyMessage`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(plainSingle),
                  _criticalSubrequest: true
                }, 10000);
                if (res.status === 429) {
                  const err429Plain = await res.json().catch(() => ({}));
                  const retryAfter = Number(err429Plain?.parameters?.retry_after) || 5;
                  registerAntiSpam429FloodWait(retryAfter, targetChatId, activeToken);
                  return { ok: false, throttled429: true, retryAfter, copiedCount: copiedIds.length, messageIds: copiedIds, error: `Telegram 429 (${retryAfter}s)` };
                }
                if (res.status === 403) {
                  const err403Plain = await res.json().catch(() => ({}));
                  return { ok: false, guestOrBlocked: true, status: 403, copiedCount: copiedIds.length, messageIds: copiedIds, error: String(err403Plain?.description || "Forbidden") };
                }
                json = await res.json().catch(() => ({}));
              }
              if (res.ok && json?.ok && json?.result?.message_id) {
                copiedIds.push(Number(json.result.message_id));
                results.push(json.result);
              } else {
                return {
                  ok: false,
                  guestOrBlocked: res.status === 403,
                  status: res.status,
                  copiedCount: copiedIds.length,
                  messageIds: copiedIds,
                  error: String(json?.description || `copyMessage HTTP ${res.status}`)
                };
              }
            }
            return {
              ok: true,
              copiedCount: copiedIds.length,
              messageIds: copiedIds,
              firstMessageId: copiedIds[0] || null,
              topicFallbackTriggered,
              usedSingleCopyMessage: true,
              result: results
            };
          } catch (err) {
            return { ok: false, error: redactTelegramBotTokens(err?.message || "copyMessage Netzwerkfehler", activeToken) };
          }
        }

        const isGroupTarget = typeof isGroupOrChannelChatId === "function"
          ? isGroupOrChannelChatId(targetChatId)
          : String(targetChatId || "").trim().startsWith("-");
        const defaultChunkCap = isGroupTarget
          ? (typeof ANTI_SPAM_LIMITS !== "undefined" && ANTI_SPAM_LIMITS.COPY_MESSAGES_GROUP_SAFE_MAX ? ANTI_SPAM_LIMITS.COPY_MESSAGES_GROUP_SAFE_MAX : 18)
          : (typeof ANTI_SPAM_LIMITS !== "undefined" && ANTI_SPAM_LIMITS.COPY_MESSAGES_API_MAX ? ANTI_SPAM_LIMITS.COPY_MESSAGES_API_MAX : 100);
        const requestedCap = Number(extraOpts.maxPerCall);
        const chunkCap = Number.isFinite(requestedCap) && requestedCap >= 1
          ? Math.min(100, Math.floor(requestedCap))
          : defaultChunkCap;

        const allCopiedIds = [];
        const allResults = [];
        let topicFallbackTriggered = false;
        let chunksSent = 0;

        try {
          for (let offset = 0; offset < cleanIds.length; offset += chunkCap) {
            if (chunksSent > 0 && !extraOpts._skipChunkDelay) {
              const interChunkMs = isGroupTarget ? 1200 : 350;
              await new Promise(resolve => setTimeout(resolve, interChunkMs));
            }
            const chunkIds = cleanIds.slice(offset, offset + chunkCap);
            const payload = {
              chat_id: targetChatId,
              from_chat_id: fromChatId,
              message_ids: chunkIds,
              remove_caption: extraOpts.removeCaption !== false
            };
            if (threadId) payload.message_thread_id = threadId;
            if (extraOpts.disableNotification) payload.disable_notification = true;
            if (extraOpts.protectContent) payload.protect_content = true;

            trackStat("telegramCalls");
            recordActualTelegramSendSlot(targetChatId, chunkIds.length);
            let res = await fetchWithTimeout(`${apiBase}/copyMessages`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
              _criticalSubrequest: true
            }, 10000);
            if (res.status === 429) {
              const err429 = await res.json().catch(() => ({}));
              const retryAfter = Number(err429?.parameters?.retry_after) || 5;
              registerAntiSpam429FloodWait(retryAfter, targetChatId, activeToken);
              return {
                ok: false,
                throttled429: true,
                retryAfter,
                copiedCount: allCopiedIds.length,
                messageIds: allCopiedIds,
                remainingMessageIds: cleanIds.slice(offset),
                chunksSent,
                error: `Telegram 429 (${retryAfter}s)`
              };
            }
            if (res.status === 403) {
              const err403 = await res.json().catch(() => ({}));
              return {
                ok: false,
                guestOrBlocked: true,
                status: 403,
                copiedCount: allCopiedIds.length,
                messageIds: allCopiedIds,
                remainingMessageIds: cleanIds.slice(offset),
                chunksSent,
                error: String(err403?.description || "Forbidden")
              };
            }
            let json = await res.json().catch(() => ({}));
            if (!res.ok && res.status === 400 && threadId && isTelegramThreadNotFoundError(String(json?.description || ""))) {
              clearActiveChatThreadId(targetChatId);
              threadId = undefined;
              topicFallbackTriggered = true;
              const retryPayload = { ...payload };
              delete retryPayload.message_thread_id;
              res = await fetchWithTimeout(`${apiBase}/copyMessages`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(retryPayload),
                _criticalSubrequest: true
              }, 10000);
              if (res.status === 429) {
                const err429Retry = await res.json().catch(() => ({}));
                const retryAfter = Number(err429Retry?.parameters?.retry_after) || 5;
                registerAntiSpam429FloodWait(retryAfter, targetChatId, activeToken);
                return {
                  ok: false,
                  throttled429: true,
                  retryAfter,
                  copiedCount: allCopiedIds.length,
                  messageIds: allCopiedIds,
                  remainingMessageIds: cleanIds.slice(offset),
                  chunksSent,
                  error: `Telegram 429 (${retryAfter}s)`
                };
              }
              if (res.status === 403) {
                const err403Retry = await res.json().catch(() => ({}));
                return {
                  ok: false,
                  guestOrBlocked: true,
                  status: 403,
                  copiedCount: allCopiedIds.length,
                  messageIds: allCopiedIds,
                  remainingMessageIds: cleanIds.slice(offset),
                  chunksSent,
                  error: String(err403Retry?.description || "Forbidden")
                };
              }
              json = await res.json().catch(() => ({}));
            }
            if (res.ok && json?.ok && Array.isArray(json.result)) {
              const copiedIds = json.result
                .map(r => Number(r?.message_id || 0))
                .filter(n => Number.isInteger(n) && n > 0);
              allCopiedIds.push(...copiedIds);
              allResults.push(...json.result);
              chunksSent += 1;
            } else {
              return {
                ok: false,
                guestOrBlocked: res.status === 403,
                status: res.status,
                copiedCount: allCopiedIds.length,
                messageIds: allCopiedIds,
                remainingMessageIds: cleanIds.slice(offset),
                chunksSent,
                error: String(json?.description || `copyMessages HTTP ${res.status}`)
              };
            }
          }
          return {
            ok: true,
            copiedCount: allCopiedIds.length || cleanIds.length,
            messageIds: allCopiedIds,
            firstMessageId: allCopiedIds[0] || null,
            topicFallbackTriggered,
            chunksSent,
            result: allResults
          };
        } catch (err) {
          return {
            ok: false,
            copiedCount: allCopiedIds.length,
            messageIds: allCopiedIds,
            chunksSent,
            error: redactTelegramBotTokens(err?.message || "copyMessages Netzwerkfehler", activeToken)
          };
        }
      },

      async deliverMediaOrCopyFromSource(targetChatId, fileIdOrExportRef, caption = "", extraOpts = {}) {
        if (!targetChatId || !fileIdOrExportRef) return null;
        try {
          trackStat("telegramCalls");
          const customToken = String(extraOpts.customBotToken || "").trim();
          const hasValidCustomToken = Boolean(customToken && /^\d+:[A-Za-z0-9_-]{20,}$/.test(customToken));
          const activeToken = hasValidCustomToken ? customToken : resolvedBotToken;
          const isCustomBotDelivery = Boolean(
            env?._isCustomBotWebhook ||
            (hasValidCustomToken && customToken !== resolvedBotToken)
          );
          const apiBase = hasValidCustomToken
            ? `https://api.telegram.org/bot${customToken}`
            : TELEGRAM_API;
          const preparedCap = prepareTelegramHtmlPayload(caption || "", 1020);
          const htmlCaption = preparedCap.text;
          const captionParseMode = preparedCap.parse_mode;
          const hasExplicitThread = Object.prototype.hasOwnProperty.call(extraOpts || {}, "messageThreadId") || Object.prototype.hasOwnProperty.call(extraOpts || {}, "message_thread_id");
          const explicitThreadRaw = Object.prototype.hasOwnProperty.call(extraOpts || {}, "messageThreadId")
            ? extraOpts.messageThreadId
            : extraOpts?.message_thread_id;
          let threadId = resolveOutboundThreadId(targetChatId, explicitThreadRaw, hasExplicitThread) || undefined;
          let topicFallbackTriggered = false;
          const resolvedCoverUrl = await resolveVideoCoverUrlForDelivery(env, extraOpts);
          const startTimestamp = Number(extraOpts.startTimestamp) > 0 ? Math.floor(Number(extraOpts.startTimestamp)) : undefined;

          // 1. Prüfe auf Quellgruppen-Referenz aus Telegram Desktop Chat-Backup (tg_export_<channelId>_<msgId>)
          const parsedExport = parseTgExportRef(fileIdOrExportRef, env, extraOpts.sourceBridgeChatId);
          if (parsedExport) {
            recordActualTelegramSendSlot(targetChatId);
            const sourceMsgId = parsedExport.messageId;
            const fromChatId = parsedExport.fromChatId;

            // Versuch A: Kopiere Nachricht sauber per copyMessage (Hinweis: Telegram copyMessage unterstützt keinen cover-Parameter -> Cover wird direkt danach via editMessageMedia gesetzt!)
            const copyPayload = {
              chat_id: targetChatId,
              from_chat_id: fromChatId,
              message_id: sourceMsgId,
              caption: htmlCaption,
              parse_mode: captionParseMode
            };
            if (threadId) copyPayload.message_thread_id = threadId;

            let copyRes = await fetchWithTimeout(`${apiBase}/copyMessage`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(copyPayload),
              _criticalSubrequest: true
            }, 7000);

            if (copyRes.status === 429) {
              const err429Copy = await copyRes.json().catch(() => ({}));
              registerAntiSpam429FloodWait(Number(err429Copy?.parameters?.retry_after) || 5, targetChatId, activeToken);
              return null;
            }

            if (copyRes.status === 403) {
              const err403Copy = await copyRes.json().catch(() => ({}));
              return { ok: false, guestOrBlocked: true, status: 403, error: String(err403Copy?.description || "Forbidden") };
            }

            if (!copyRes.ok) {
              const copyErrJson = await copyRes.json().catch(() => null);
              const copyErrDesc = String(copyErrJson?.description || "");
              if (copyRes.status === 400 && threadId && isTelegramThreadNotFoundError(copyErrDesc)) {
                clearActiveChatThreadId(targetChatId);
                threadId = undefined;
                topicFallbackTriggered = true;
                const retryNoThreadPayload = { ...copyPayload };
                delete retryNoThreadPayload.message_thread_id;
                copyRes = await fetchWithTimeout(`${apiBase}/copyMessage`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(retryNoThreadPayload),
                  _criticalSubrequest: true
                }, 7000);
                if (copyRes.status === 429) {
                  const err429CopyThread = await copyRes.json().catch(() => ({}));
                  registerAntiSpam429FloodWait(Number(err429CopyThread?.parameters?.retry_after) || 5, targetChatId, activeToken);
                  return null;
                }
                if (copyRes.status === 403) {
                  const err403CopyThread = await copyRes.json().catch(() => ({}));
                  return { ok: false, guestOrBlocked: true, status: 403, error: String(err403CopyThread?.description || "Forbidden") };
                }
              }
            }

            if (!copyRes.ok) {
              cancelResponseBody(copyRes);
              // Fallback ohne HTML parse_mode falls Sonderzeichen im Caption-Text
              const plainCaption = stripTelegramMarkupToPlainText(caption || "", 1020);
              const fallbackCopyPayload = {
                chat_id: targetChatId,
                from_chat_id: fromChatId,
                message_id: sourceMsgId,
                caption: plainCaption
              };
              if (threadId) fallbackCopyPayload.message_thread_id = threadId;
              copyRes = await fetchWithTimeout(`${apiBase}/copyMessage`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(fallbackCopyPayload),
                _criticalSubrequest: true
              }, 7000);
              if (copyRes.status === 429) {
                const err429Copy2 = await copyRes.json().catch(() => ({}));
                registerAntiSpam429FloodWait(Number(err429Copy2?.parameters?.retry_after) || 5, targetChatId, activeToken);
                return null;
              }
              if (copyRes.status === 403) {
                const err403Copy2 = await copyRes.json().catch(() => ({}));
                return { ok: false, guestOrBlocked: true, status: 403, error: String(err403Copy2?.description || "Forbidden") };
              }
            }

            if (copyRes.ok) {
              const copyData = await copyRes.json().catch(() => ({ ok: true }));
              const copiedMessageId = copyData?.result?.message_id || null;
              let harvestedFileId = null;
              let harvestedIsVideo = false;
              let coverEmbedded = false;

              // Automatisches File-ID Harvesting für dauerhaftes Bot API 8.3 Cover-Embedding ohne Re-Upload.
              // Custom-Bot-Isolation: Bei customBotToken !== Haupt-Bot niemals nach HARVEST_CACHE_CHAT_ID
              // forwarden und niemals replaceExportFileIdInD1() mit fremden Bot-File-IDs aufrufen.
              const videoInRes = copyData?.result?.video || copyData?.result?.document;
              if (videoInRes && videoInRes.file_id) {
                harvestedFileId = videoInRes.file_id;
                harvestedIsVideo = Boolean(copyData?.result?.video);
                if (!isCustomBotDelivery) {
                  await replaceExportFileIdInD1(env, String(fileIdOrExportRef).trim(), harvestedFileId, videoInRes.file_unique_id || null);
                }
              } else if (!isCustomBotDelivery && extraOpts.autoHarvestFileId !== false) {
                // Datenschutz- & Anti-429-Schutz: NIEMALS per forwardMessage in den User-Chat (targetChatId) weiterleiten
                // (würde privaten Quellkanalnamen leaken, Doppel-Nachrichten riskieren & 3 zusätzliche Telegram-API-Calls auslösen).
                // File-ID Harvesting via forwardMessage läuft ausschließlich über einen dedizierten privaten Cache-Kanal (env.HARVEST_CACHE_CHAT_ID).
                const harvestTargetChat = String(env.HARVEST_CACHE_CHAT_ID || "").trim();
                const isSafeDedicatedHarvestChat = Boolean(
                  harvestTargetChat &&
                  harvestTargetChat !== String(targetChatId).trim()
                );
                if (isSafeDedicatedHarvestChat) {
                  try {
                    const fwdPayload = {
                      chat_id: harvestTargetChat,
                      from_chat_id: fromChatId,
                      message_id: sourceMsgId,
                      disable_notification: true
                    };
                    const fwdRes = await fetchWithTimeout(`${apiBase}/forwardMessage`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(fwdPayload),
                      _criticalSubrequest: true
                    }, 6000);
                    if (fwdRes.status === 429) {
                      const err429Fwd = await fwdRes.json().catch(() => ({}));
                      registerAntiSpam429FloodWait(Number(err429Fwd?.parameters?.retry_after) || 5, harvestTargetChat, activeToken);
                    } else if (fwdRes.ok) {
                      const fwdJson = await fwdRes.json().catch(() => null);
                      const fwdMsgId = fwdJson?.result?.message_id;
                      const mediaObj = fwdJson?.result?.video || fwdJson?.result?.document;
                      if (mediaObj?.file_id) {
                        harvestedFileId = mediaObj.file_id;
                        harvestedIsVideo = Boolean(fwdJson?.result?.video);
                        await replaceExportFileIdInD1(env, String(fileIdOrExportRef).trim(), harvestedFileId, mediaObj.file_unique_id || null);
                      }
                      if (fwdMsgId) {
                        const delRes = await fetchWithTimeout(`${apiBase}/deleteMessage`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ chat_id: harvestTargetChat, message_id: fwdMsgId }),
                          _criticalSubrequest: true
                        }, 4000).catch(() => null);
                        cancelResponseBody(delRes);
                      }
                    } else {
                      cancelResponseBody(fwdRes);
                    }
                  } catch (e) {}
                }
              }

              // Wenn wir eine Video-File-ID geerntet haben und ein TMDb-Cover aktiv ist:
              // Direkt die kopierte Nachricht in-place per editMessageMedia + InputMediaVideo (Bot API 8.3 cover) veredeln!
              if (harvestedFileId && harvestedIsVideo && resolvedCoverUrl && copiedMessageId) {
                try {
                  const editMediaPayload = {
                    chat_id: targetChatId,
                    message_id: copiedMessageId,
                    media: {
                      type: "video",
                      media: harvestedFileId,
                      cover: resolvedCoverUrl,
                      caption: htmlCaption,
                      parse_mode: captionParseMode,
                      supports_streaming: true
                    }
                  };
                  const editRes = await fetchWithTimeout(`${apiBase}/editMessageMedia`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(editMediaPayload),
                    _criticalSubrequest: true
                  }, 6000);
                  if (editRes.ok) {
                    coverEmbedded = true;
                  }
                  cancelResponseBody(editRes);
                } catch (e) {}
              }

              return {
                ok: true,
                copiedFromSourceGroup: true,
                fromChatId,
                sourceMessageId: sourceMsgId,
                harvestedFileId,
                coverEmbedded,
                coverUrl: coverEmbedded ? resolvedCoverUrl : null,
                topicFallbackTriggered,
                result: copyData?.result || { message_id: Date.now() }
              };
            }
            cancelResponseBody(copyRes);
            return null;
          }

          // 2. Regulärer Versand per echter telegram_file_id (sendVideo inkl. Bot API 8.3 cover Parameter + Fallback)
          recordActualTelegramSendSlot(targetChatId);
          const videoBody = {
            chat_id: targetChatId,
            video: fileIdOrExportRef,
            caption: htmlCaption,
            parse_mode: captionParseMode,
            supports_streaming: true
          };
          if (threadId) videoBody.message_thread_id = threadId;
          if (resolvedCoverUrl) videoBody.cover = resolvedCoverUrl;
          if (startTimestamp !== undefined) videoBody.start_timestamp = startTimestamp;

          let usedCover = Boolean(resolvedCoverUrl);
          let res = await fetchWithTimeout(`${apiBase}/sendVideo`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(videoBody),
            _criticalSubrequest: true
          }, 8000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retrySec = Number(err429?.parameters?.retry_after) || 5;
            registerAntiSpam429FloodWait(retrySec, targetChatId, activeToken);
            return null;
          }
          if (res.status === 403) {
            const err403Vid = await res.json().catch(() => ({}));
            return { ok: false, guestOrBlocked: true, status: 403, error: String(err403Vid?.description || "Forbidden") };
          }
          if (!res.ok && threadId) {
            const vidErrJson = await res.json().catch(() => null);
            const vidErrDesc = String(vidErrJson?.description || "");
            if (res.status === 400 && isTelegramThreadNotFoundError(vidErrDesc)) {
              clearActiveChatThreadId(targetChatId);
              threadId = undefined;
              topicFallbackTriggered = true;
              delete videoBody.message_thread_id;
              res = await fetchWithTimeout(`${apiBase}/sendVideo`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(videoBody),
                _criticalSubrequest: true
              }, 8000);
              if (res.status === 429) {
                const err429ThreadVid = await res.json().catch(() => ({}));
                registerAntiSpam429FloodWait(Number(err429ThreadVid?.parameters?.retry_after) || 5, targetChatId, activeToken);
                return null;
              }
              if (res.status === 403) {
                const err403ThreadVid = await res.json().catch(() => ({}));
                return { ok: false, guestOrBlocked: true, status: 403, error: String(err403ThreadVid?.description || "Forbidden") };
              }
            }
          }
          // Falls Telegram das Cover-Bild ablehnt (z. B. temporärer Fetch-Fehler bei Bild-URL), versuche sendVideo ohne cover
          if (!res.ok && usedCover) {
            cancelResponseBody(res);
            usedCover = false;
            const fallbackVideoBody = { ...videoBody };
            delete fallbackVideoBody.cover;
            res = await fetchWithTimeout(`${apiBase}/sendVideo`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(fallbackVideoBody),
              _criticalSubrequest: true
            }, 8000);
            if (res.status === 429) {
              const err429Retry = await res.json().catch(() => ({}));
              registerAntiSpam429FloodWait(Number(err429Retry?.parameters?.retry_after) || 5, targetChatId, activeToken);
              return null;
            }
            if (res.status === 403) {
              const err403VidRetry = await res.json().catch(() => ({}));
              return { ok: false, guestOrBlocked: true, status: 403, error: String(err403VidRetry?.description || "Forbidden") };
            }
          }
          if (!res.ok) {
            cancelResponseBody(res);
            usedCover = false;
            const docBody = {
              chat_id: targetChatId,
              document: fileIdOrExportRef,
              caption: htmlCaption,
              parse_mode: captionParseMode
            };
            if (threadId) docBody.message_thread_id = threadId;
            res = await fetchWithTimeout(`${apiBase}/sendDocument`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(docBody),
              _criticalSubrequest: true
            }, 8000);
            if (res.status === 429) {
              const err429Doc = await res.json().catch(() => ({}));
              registerAntiSpam429FloodWait(Number(err429Doc?.parameters?.retry_after) || 5, targetChatId, activeToken);
              return null;
            }
            if (res.status === 403) {
              const err403Doc = await res.json().catch(() => ({}));
              return { ok: false, guestOrBlocked: true, status: 403, error: String(err403Doc?.description || "Forbidden") };
            }
          }
          if (!res.ok) {
            cancelResponseBody(res);
            return null;
          }
          const jsonRes = await res.json().catch(() => ({ ok: true }));
          return {
            ...jsonRes,
            ok: true,
            coverEmbedded: usedCover,
            coverUrl: usedCover ? resolvedCoverUrl : null,
            topicFallbackTriggered
          };
        } catch (e) {
          return null;
        }
      },

      // Bot API 9.3 / 10.5: Themen im Privatchat (bei has_topics_enabled) & in Forum-Supergruppen anlegen/bearbeiten/löschen
      async createForumTopic(chatId, name, options = {}) {
        if (!chatId || !name) return { ok: false, error: "chat_id und Themenname erforderlich." };
        try {
          trackStat("telegramCalls");
          const customToken = String(options.customBotToken || "").trim();
          const activeToken = (customToken && /^\d+:[A-Za-z0-9_-]{20,}$/.test(customToken)) ? customToken : resolvedBotToken;
          const apiBase = `https://api.telegram.org/bot${activeToken}`;
          const cleanName = String(name).replace(/\s+/g, " ").trim().slice(0, 128);
          if (!cleanName) return { ok: false, error: "Leerer Themenname." };
          const body = { chat_id: chatId, name: cleanName };
          if (Number.isInteger(options.icon_color)) body.icon_color = options.icon_color;
          if (options.icon_custom_emoji_id) body.icon_custom_emoji_id = String(options.icon_custom_emoji_id);
          const res = await fetchWithTimeout(`${apiBase}/createForumTopic`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 6000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retryAfter = Number(err429?.parameters?.retry_after) || 5;
            registerAntiSpam429FloodWait(retryAfter, chatId, activeToken);
            return { ok: false, throttled429: true, rateLimited: true, retryAfter, error: `Telegram 429 Rate-Limit (${retryAfter}s)` };
          }
          const json = await res.json().catch(() => ({}));
          if (res.ok && json?.ok && json?.result?.message_thread_id) {
            return {
              ok: true,
              message_thread_id: Number(json.result.message_thread_id),
              name: String(json.result.name || cleanName),
              icon_color: json.result.icon_color,
              result: json.result
            };
          }
          const errDesc = String(json?.description || `HTTP ${res.status}`);
          const low = errDesc.toLowerCase();
          const notSupported = low.includes("not a forum") || low.includes("topics_disabled") || low.includes("not enough rights") || low.includes("chat_not_modified");
          return { ok: false, status: res.status, notSupported, error: errDesc };
        } catch (e) {
          return { ok: false, error: String(e?.message || "createForumTopic Fehler") };
        }
      },

      async editForumTopic(chatId, messageThreadId, options = {}) {
        const tid = parseValidTelegramThreadId(messageThreadId);
        if (!chatId || !tid) return { ok: false, error: "Ungültige chat_id oder message_thread_id." };
        try {
          trackStat("telegramCalls");
          const customToken = String(options.customBotToken || "").trim();
          const activeToken = (customToken && /^\d+:[A-Za-z0-9_-]{20,}$/.test(customToken)) ? customToken : resolvedBotToken;
          const apiBase = `https://api.telegram.org/bot${activeToken}`;
          const body = { chat_id: chatId, message_thread_id: tid };
          if (typeof options.name === "string" && options.name.trim()) {
            body.name = options.name.replace(/\s+/g, " ").trim().slice(0, 128);
          }
          if (typeof options.icon_custom_emoji_id === "string") {
            body.icon_custom_emoji_id = options.icon_custom_emoji_id;
          }
          const res = await fetchWithTimeout(`${apiBase}/editForumTopic`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 5000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retryAfter = Number(err429?.parameters?.retry_after) || 5;
            registerAntiSpam429FloodWait(retryAfter, chatId, activeToken);
            return { ok: false, status: 429, throttled429: true, rateLimited: true, retryAfter, error: `Telegram 429 Rate-Limit (${retryAfter}s)` };
          }
          const json = await res.json().catch(() => ({}));
          return (res.ok && json?.ok) ? { ok: true } : { ok: false, status: res.status, error: String(json?.description || `HTTP ${res.status}`) };
        } catch (e) {
          return { ok: false, error: String(e?.message || "editForumTopic Fehler") };
        }
      },

      async deleteForumTopic(chatId, messageThreadId, options = {}) {
        const tid = parseValidTelegramThreadId(messageThreadId);
        if (!chatId || !tid) return { ok: false, error: "Ungültige chat_id oder message_thread_id." };
        try {
          trackStat("telegramCalls");
          const customToken = String(options.customBotToken || "").trim();
          const activeToken = (customToken && /^\d+:[A-Za-z0-9_-]{20,}$/.test(customToken)) ? customToken : resolvedBotToken;
          const apiBase = `https://api.telegram.org/bot${activeToken}`;
          const res = await fetchWithTimeout(`${apiBase}/deleteForumTopic`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: chatId, message_thread_id: tid }),
            _criticalSubrequest: true
          }, 5000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retryAfter = Number(err429?.parameters?.retry_after) || 5;
            registerAntiSpam429FloodWait(retryAfter, chatId, activeToken);
            return { ok: false, status: 429, throttled429: true, rateLimited: true, retryAfter, error: `Telegram 429 Rate-Limit (${retryAfter}s)` };
          }
          const json = await res.json().catch(() => ({}));
          return (res.ok && json?.ok) ? { ok: true } : { ok: false, status: res.status, error: String(json?.description || `HTTP ${res.status}`) };
        } catch (e) {
          return { ok: false, error: String(e?.message || "deleteForumTopic Fehler") };
        }
      },

      async getMe(options = {}) {
        const bypassCache = Boolean(options?.bypassCache);
        const cacheKey = "tg_bot_get_me_v1";
        if (!bypassCache) {
          const cached = memoryFallback.get(cacheKey);
          if (cached && cached.bot && (Date.now() - cached.ts) < 600000) {
            return { ok: true, bot: cached.bot };
          }
        }
        try {
          trackStat("telegramCalls");
          const res = await fetchWithTimeout(`${TELEGRAM_API}/getMe`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
            _criticalSubrequest: true
          }, 4500);
          const json = await res.json().catch(() => ({}));
          if (res.ok && json?.ok && json?.result?.id) {
            memoryFallback.set(cacheKey, { bot: json.result, ts: Date.now() });
            return { ok: true, bot: json.result };
          }
          return { ok: false, status: res.status, error: String(json?.description || `HTTP ${res.status}`) };
        } catch (e) {
          return { ok: false, error: String(e?.message || "getMe Fehler") };
        }
      },

      async getChat(chatId, options = {}) {
        const target = String(chatId || "").trim();
        if (!target) return { ok: false, error: "chat_id fehlt." };
        const bypassCache = Boolean(options?.bypassCache);
        const cacheKey = `tg_get_chat_${target}`;
        if (!bypassCache) {
          const cached = memoryFallback.get(cacheKey);
          if (cached && cached.chat && (Date.now() - cached.ts) < 120000) {
            return { ok: true, chat: cached.chat, canonicalChatId: String(cached.chat.id) };
          }
        }
        try {
          trackStat("telegramCalls");
          const res = await fetchWithTimeout(`${TELEGRAM_API}/getChat`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: target }),
            _criticalSubrequest: true
          }, 5000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retryAfter = Math.max(1, Number(err429?.parameters?.retry_after || 5));
            registerAntiSpam429FloodWait(retryAfter, target, resolvedBotToken);
            return { ok: false, status: 429, rateLimited: true, retryAfter, error: `Telegram Rate-Limit (${retryAfter}s)` };
          }
          const json = await res.json().catch(() => ({}));
          if (res.ok && json?.ok && json?.result?.id) {
            const chat = json.result;
            memoryFallback.set(cacheKey, { chat, ts: Date.now() });
            return {
              ok: true,
              chat,
              canonicalChatId: String(chat.id),
              type: String(chat.type || ""),
              title: String(chat.title || chat.username || chat.id),
              username: chat.username ? String(chat.username) : "",
              isForum: Boolean(chat.is_forum),
              hasProtectedContent: Boolean(chat.has_protected_content)
            };
          }
          return {
            ok: false,
            status: res.status,
            error: String(json?.description || `HTTP ${res.status}`)
          };
        } catch (e) {
          return { ok: false, error: String(e?.message || "getChat Fehler") };
        }
      },

      // Einzelnes forwardMessage liefert das vollständige Message-Objekt (video.file_id, file_name, caption, entities, forward_origin.date)
      async forwardMessage(targetChatId, fromChatId, messageId, options = {}) {
        const tChat = String(targetChatId || "").trim();
        const fChat = String(fromChatId || "").trim();
        const mId = Number(messageId);
        if (!tChat || !fChat || !Number.isInteger(mId) || mId <= 0) {
          return { ok: false, invalidInput: true, error: "Ungültige Parameter für forwardMessage." };
        }
        try {
          trackStat("telegramCalls");
          const body = {
            chat_id: tChat,
            from_chat_id: fChat,
            message_id: mId,
            disable_notification: options.disableNotification !== false
          };
          const res = await fetchWithTimeout(`${TELEGRAM_API}/forwardMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 7000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retryAfter = Math.max(1, Number(err429?.parameters?.retry_after || 5));
            registerAntiSpam429FloodWait(retryAfter, tChat, resolvedBotToken);
            return {
              ok: false,
              status: 429,
              rateLimited: true,
              retryAfter,
              error: `Telegram 429 Rate-Limit (${retryAfter}s)`
            };
          }
          const json = await res.json().catch(() => ({}));
          if (res.ok && json?.ok && json?.result) {
            return {
              ok: true,
              status: 200,
              message: json.result,
              probeMessageId: Number(json.result.message_id || 0),
              meta: extractForwardedMessageMeta(json.result, fChat, mId)
            };
          }
          const errDesc = String(json?.description || `HTTP ${res.status}`);
          const low = errDesc.toLowerCase();
          const isProtected = low.includes("protected") || low.includes("can't be forwarded") || low.includes("cannot be forwarded") || low.includes("chat_forwards_restricted");
          const isNotFound = !isProtected && (
            low.includes("message to forward not found") ||
            low.includes("message_id_invalid") ||
            low.includes("message not found") ||
            low.includes("message can't be copied")
          );
          const isForbidden = res.status === 403 || low.includes("chat not found") || low.includes("not enough rights") || low.includes("kicked") || low.includes("not a member") || low.includes("need administrator rights");
          return {
            ok: false,
            status: res.status,
            notFound: isNotFound,
            protectedContent: isProtected,
            forbidden: isForbidden,
            error: errDesc
          };
        } catch (e) {
          return { ok: false, networkError: true, error: String(e?.message || "forwardMessage Netzwerkfehler") };
        }
      },

      // Bot API 7.0+: Bulk-Löschung von bis zu 100 Nachrichten in 1 einzigen API-Call
      async deleteMessages(chatId, messageIds = [], options = {}) {
        const tChat = String(chatId || "").trim();
        const uniqueIds = Array.from(
          new Set((Array.isArray(messageIds) ? messageIds : []).map(n => Number(n)).filter(n => Number.isInteger(n) && n > 0))
        );
        if (!tChat || uniqueIds.length === 0) {
          return { ok: true, deletedCount: 0, remainingIds: [] };
        }
        const remainingIds = [];
        let deletedCount = 0;
        let rateLimited = false;
        let retryAfter = 0;

        for (let i = 0; i < uniqueIds.length; i += 100) {
          const chunk = uniqueIds.slice(i, i + 100);
          if (rateLimited) {
            remainingIds.push(...chunk);
            continue;
          }
          try {
            trackStat("telegramCalls");
            const res = await fetchWithTimeout(`${TELEGRAM_API}/deleteMessages`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chat_id: tChat, message_ids: chunk }),
              _criticalSubrequest: true
            }, 6500);
            if (res.status === 429) {
              const err429 = await res.json().catch(() => ({}));
              retryAfter = Math.max(retryAfter, Number(err429?.parameters?.retry_after || 5));
              registerAntiSpam429FloodWait(retryAfter, tChat, resolvedBotToken);
              rateLimited = true;
              remainingIds.push(...chunk);
              continue;
            }
            const json = await res.json().catch(() => ({}));
            if (res.ok && json?.ok) {
              deletedCount += chunk.length;
              continue;
            }
            const errDesc = String(json?.description || `HTTP ${res.status}`).toLowerCase();
            if (errDesc.includes("message to delete not found") || errDesc.includes("message can't be deleted")) {
              deletedCount += chunk.length;
              continue;
            }
            // Fallback bei sehr kleinen Chunks (<= 5), falls eine einzelne ID ungültig war
            if (chunk.length <= 5 && options.allowSingleFallback !== false) {
              for (const singleId of chunk) {
                const okSingle = await this.deleteMessage(tChat, singleId).catch(() => false);
                if (okSingle) deletedCount++;
                else remainingIds.push(singleId);
              }
            } else {
              remainingIds.push(...chunk);
            }
          } catch (_e) {
            remainingIds.push(...chunk);
          }
        }
        return {
          ok: remainingIds.length === 0 && !rateLimited,
          deletedCount,
          remainingIds,
          rateLimited,
          retryAfter
        };
      },

      async pinChatMessage(chatId, messageId, options = {}) {
        const tChat = String(chatId || "").trim();
        const mId = Number(messageId);
        if (!tChat || !Number.isInteger(mId) || mId <= 0) {
          return { ok: false, error: "Ungültige Parameter für pinChatMessage." };
        }
        try {
          trackStat("telegramCalls");
          const res = await fetchWithTimeout(`${TELEGRAM_API}/pinChatMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: tChat,
              message_id: mId,
              disable_notification: options.disableNotification !== false
            }),
            _criticalSubrequest: true
          }, 5000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retryAfter = Math.max(1, Number(err429?.parameters?.retry_after || 5));
            registerAntiSpam429FloodWait(retryAfter, tChat, resolvedBotToken);
            return { ok: false, status: 429, rateLimited: true, retryAfter, error: `Telegram 429 Rate-Limit (${retryAfter}s)` };
          }
          const json = await res.json().catch(() => ({}));
          if (res.ok && json?.ok) return { ok: true };
          return { ok: false, status: res.status, error: String(json?.description || `HTTP ${res.status}`) };
        } catch (e) {
          return { ok: false, error: String(e?.message || "pinChatMessage Fehler") };
        }
      },

      // Stufe C Archiv-Post: sendVideo mit TMDB-Cover (Bot API 9.0+) -> Fallback ohne Cover -> Fallback sendDocument (.mkv/Doc), inkl. TOPIC_DELETED-Erkennung
      async sendArchiveMediaToTopic(chatId, options = {}) {
        const tChat = String(chatId || "").trim();
        const fileId = String(options.fileId || "").trim();
        const threadId = Number(options.messageThreadId || 0);
        if (!tChat || !fileId) {
          return { ok: false, error: "chat_id oder file_id fehlt." };
        }
        const safeCaption = truncateSafeTelegramHtml(options.captionHtml || "", 1020);
        const rawCover = String(options.coverUrl || "").trim();
        const validCover = /^https:\/\/[^\s"'<>]+$/i.test(rawCover) ? rawCover : "";
        const preferDoc = options.fileKind === "document";

        const classifyErr = (status, desc) => {
          const low = String(desc || "").toLowerCase();
          const topicDeleted = low.includes("message thread not found") || low.includes("topic_deleted") || low.includes("topic_closed") || low.includes("thread_id_invalid");
          const forbidden = status === 403 || low.includes("chat not found") || low.includes("not enough rights") || low.includes("kicked") || low.includes("not a member") || low.includes("have no rights");
          const coverErr = status === 400 && (low.includes("cover") || low.includes("failed to get http url") || low.includes("webpage_curl_failed") || low.includes("wrong remote file identifier"));
          const typeMismatch = status === 400 && (low.includes("type of the file") || low.includes("wrong type of the web page") || low.includes("can't use file of type document as video") || low.includes("document as video") || low.includes("file of type"));
          return { topicDeleted, forbidden, coverErr, typeMismatch };
        };

        const postOnce = async (method, withCover) => {
          trackStat("telegramCalls");
          const body = {
            chat_id: tChat,
            [method === "sendDocument" ? "document" : "video"]: fileId,
            caption: safeCaption,
            parse_mode: "HTML",
            disable_notification: options.disableNotification !== false
          };
          if (threadId > 0) body.message_thread_id = threadId;
          if (method === "sendVideo" && withCover && validCover) {
            body.cover = validCover;
          }
          const res = await fetchWithTimeout(`${TELEGRAM_API}/${method}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 8000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retryAfter = Math.max(1, Number(err429?.parameters?.retry_after || 5));
            registerAntiSpam429FloodWait(retryAfter, tChat, resolvedBotToken);
            return { ok: false, status: 429, rateLimited: true, retryAfter, error: `Telegram 429 Rate-Limit (${retryAfter}s)` };
          }
          const json = await res.json().catch(() => ({}));
          if (res.ok && json?.ok && json?.result?.message_id) {
            return {
              ok: true,
              status: 200,
              messageId: Number(json.result.message_id),
              messageThreadId: Number(json.result.message_thread_id || threadId || 0),
              usedMethod: method,
              usedCover: Boolean(method === "sendVideo" && withCover && validCover)
            };
          }
          const errDesc = String(json?.description || `HTTP ${res.status}`);
          return { ok: false, status: res.status, error: errDesc, ...classifyErr(res.status, errDesc) };
        };

        try {
          if (preferDoc) {
            const docRes = await postOnce("sendDocument", false);
            if (docRes.ok || docRes.rateLimited || docRes.topicDeleted || docRes.forbidden) return docRes;
            // Falls ein echtes Video versehentlich als document markiert war, einmal mit sendVideo versuchen
            if (docRes.typeMismatch) {
              return await postOnce("sendVideo", false);
            }
            return docRes;
          }

          let res = await postOnce("sendVideo", Boolean(validCover));
          if (res.ok || res.rateLimited || res.topicDeleted || res.forbidden) return res;

          // 1. Fallback: Cover-URL wurde von Telegram abgelehnt -> sofort ohne Cover senden
          if (validCover && (res.coverErr || res.status === 400) && !res.typeMismatch) {
            res = await postOnce("sendVideo", false);
            if (res.ok || res.rateLimited || res.topicDeleted || res.forbidden) return res;
          }

          // 2. Fallback: Datei ist in Telegram eigentlich ein Document (.mkv / Video-Dokument) -> sendDocument
          if (res.typeMismatch || res.status === 400) {
            const docFallback = await postOnce("sendDocument", false);
            if (docFallback.ok || docFallback.rateLimited || docFallback.topicDeleted || docFallback.forbidden) return docFallback;
          }
          return res;
        } catch (e) {
          return { ok: false, networkError: true, error: String(e?.message || "sendArchiveMediaToTopic Netzwerkfehler") };
        }
      },

      // Optionaler angepinnter Serien-Info-Header beim ersten Anlegen eines Serien-Topics
      async sendArchiveTopicHeaderCard(chatId, options = {}) {
        const tChat = String(chatId || "").trim();
        const threadId = Number(options.messageThreadId || 0);
        const textHtml = truncateSafeTelegramHtml(options.textHtml || "", 1020);
        const rawPoster = String(options.posterUrl || "").trim();
        const validPoster = /^https:\/\/[^\s"'<>]+$/i.test(rawPoster) ? rawPoster : "";
        if (!tChat || !textHtml) return { ok: false, error: "Leerer Serien-Header." };

        const sendCall = async (usePhoto) => {
          trackStat("telegramCalls");
          const endpoint = usePhoto ? "sendPhoto" : "sendMessage";
          const body = usePhoto
            ? {
                chat_id: tChat,
                photo: validPoster,
                caption: textHtml,
                parse_mode: "HTML",
                disable_notification: true
              }
            : {
                chat_id: tChat,
                text: textHtml,
                parse_mode: "HTML",
                disable_web_page_preview: true,
                disable_notification: true
              };
          if (threadId > 0) body.message_thread_id = threadId;
          const res = await fetchWithTimeout(`${TELEGRAM_API}/${endpoint}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            _criticalSubrequest: true
          }, 7000);
          if (res.status === 429) {
            const err429 = await res.json().catch(() => ({}));
            const retryAfter = Math.max(1, Number(err429?.parameters?.retry_after || 5));
            registerAntiSpam429FloodWait(retryAfter, tChat, resolvedBotToken);
            return { ok: false, status: 429, rateLimited: true, retryAfter, error: `Telegram 429 Rate-Limit (${retryAfter}s)` };
          }
          const json = await res.json().catch(() => ({}));
          if (res.ok && json?.ok && json?.result?.message_id) {
            return { ok: true, messageId: Number(json.result.message_id) };
          }
          const errDesc = String(json?.description || `HTTP ${res.status}`);
          const low = errDesc.toLowerCase();
          return {
            ok: false,
            status: res.status,
            topicDeleted: low.includes("message thread not found") || low.includes("topic_deleted") || low.includes("thread_id_invalid"),
            error: errDesc
          };
        };

        try {
          let sent = validPoster ? await sendCall(true) : await sendCall(false);
          if (!sent.ok && validPoster && !sent.rateLimited && !sent.topicDeleted) {
            sent = await sendCall(false);
          }
          if (!sent.ok) return sent;
          let pinned = false;
          if (options.pin !== false && sent.messageId > 0) {
            const pinRes = await this.pinChatMessage(tChat, sent.messageId, { disableNotification: true });
            pinned = Boolean(pinRes?.ok);
          }
          return { ok: true, messageId: sent.messageId, pinned };
        } catch (e) {
          return { ok: false, error: String(e?.message || "sendArchiveTopicHeaderCard Fehler") };
        }
      },
    };
  }

  // Parst Telegram-Links (2-Segment, 3-Segment-Forum-Links, öffentliche @username-Links oder numerische -100-IDs)
  function parseTelegramMessageLink(rawInput) {
    const raw = String(rawInput || "").trim();
    if (!raw) return { ok: false, error: "Leere Eingabe." };

    if (/^-?\d{5,20}$/.test(raw)) {
      return { ok: true, kind: "numeric_id", chatId: raw, username: null, messageId: null, topicId: null };
    }
    if (/^@[A-Za-z0-9_]{4,64}$/.test(raw)) {
      return { ok: true, kind: "username", chatId: raw, username: raw.slice(1), messageId: null, topicId: null };
    }

    // Erlaubt ausschließlich t.me / telegram.me URLs (kein willkürlicher URL-Fetch!)
    const cleaned = raw.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
    const privateForumMatch = cleaned.match(/^(?:t\.me|telegram\.me)\/c\/(\d{5,18})\/(\d{1,10})\/(\d{1,10})(?:[/?#].*)?$/i);
    if (privateForumMatch) {
      return {
        ok: true,
        kind: "private_forum_link",
        chatId: `-100${privateForumMatch[1]}`,
        username: null,
        topicId: Number(privateForumMatch[2]),
        messageId: Number(privateForumMatch[3])
      };
    }
    const privateMatch = cleaned.match(/^(?:t\.me|telegram\.me)\/c\/(\d{5,18})(?:\/(\d{1,10}))?(?:[/?#].*)?$/i);
    if (privateMatch) {
      return {
        ok: true,
        kind: "private_link",
        chatId: `-100${privateMatch[1]}`,
        username: null,
        topicId: null,
        messageId: privateMatch[2] ? Number(privateMatch[2]) : null
      };
    }
    const publicForumMatch = cleaned.match(/^(?:t\.me|telegram\.me)\/([A-Za-z][A-Za-z0-9_]{3,63})\/(\d{1,10})\/(\d{1,10})(?:[/?#].*)?$/i);
    if (publicForumMatch && publicForumMatch[1].toLowerCase() !== "c") {
      return {
        ok: true,
        kind: "public_forum_link",
        chatId: `@${publicForumMatch[1]}`,
        username: publicForumMatch[1],
        topicId: Number(publicForumMatch[2]),
        messageId: Number(publicForumMatch[3])
      };
    }
    const publicMatch = cleaned.match(/^(?:t\.me|telegram\.me)\/([A-Za-z][A-Za-z0-9_]{3,63})(?:\/(\d{1,10}))?(?:[/?#].*)?$/i);
    if (publicMatch && publicMatch[1].toLowerCase() !== "c" && !publicMatch[1].startsWith("+")) {
      return {
        ok: true,
        kind: "public_link",
        chatId: `@${publicMatch[1]}`,
        username: publicMatch[1],
        topicId: null,
        messageId: publicMatch[2] ? Number(publicMatch[2]) : null
      };
    }

    return {
      ok: false,
      error: "Ungültiges Format. Bitte numerische ID (-100...), @username oder Telegram-Nachrichtenlink (t.me/c/.../123) angeben."
    };
  }

  // Extrahiert Original-Datum, versteckte entities-URLs und normalisierte Quell-Metadaten aus einer forwardMessage-Antwort
  function extractForwardedMessageMeta(tgMsg, sourceChatId, probedMessageId) {
    if (!tgMsg || typeof tgMsg !== "object") return null;
    const origDateSec = Number(
      tgMsg.forward_origin?.date ||
      tgMsg.forward_date ||
      tgMsg.date ||
      Math.floor(Date.now() / 1000)
    );
    const entities = Array.isArray(tgMsg.entities) ? tgMsg.entities : [];
    const captionEntities = Array.isArray(tgMsg.caption_entities) ? tgMsg.caption_entities : [];
    const allEntities = [...entities, ...captionEntities];
    const entityUrls = [];
    for (const ent of allEntities) {
      if (ent?.type === "text_link" && typeof ent.url === "string" && /^https?:\/\//i.test(ent.url)) {
        entityUrls.push(ent.url.slice(0, 300));
      }
    }
    const hasVideo = Boolean(tgMsg.video);
    const hasDoc = Boolean(tgMsg.document);
    const hasPhoto = Boolean(Array.isArray(tgMsg.photo) && tgMsg.photo.length > 0);
    const hasText = Boolean(String(tgMsg.text || tgMsg.caption || "").trim());
    const isNoiseOnly = Boolean(
      !hasVideo && !hasDoc && !hasPhoto && !hasText &&
      (tgMsg.sticker || tgMsg.poll || tgMsg.voice || tgMsg.audio || tgMsg.animation || tgMsg.dice || tgMsg.location || tgMsg.contact || tgMsg.new_chat_members || tgMsg.left_chat_member || tgMsg.pinned_message)
    );

    return {
      sourceChatId: String(sourceChatId),
      sourceMessageId: Number(probedMessageId),
      probeMessageId: Number(tgMsg.message_id || 0),
      originalDateSec: origDateSec,
      entityUrls: Array.from(new Set(entityUrls)).slice(0, 12),
      hasVideo,
      hasDoc,
      hasPhoto,
      hasText,
      isNoiseOnly
    };
  }

  // Live-Rechte- & Schutz-Validator für Index-Kanäle, optionales Forum-Archiv & Quellgruppen (inkl. optionaler 1-ID-Testprobe)
  async function validateHistoryChannelAccess(env, rawTarget, role = "probe_index", options = {}) {
    const parsed = parseTelegramMessageLink(rawTarget);
    if (!parsed.ok) {
      return { ok: false, role, input: String(rawTarget || ""), error: parsed.error, checks: [] };
    }

    const api = tgApi(env);
    const meRes = await api.getMe({ bypassCache: false });
    if (!meRes.ok || !meRes.bot?.id) {
      return { ok: false, role, input: String(rawTarget || ""), error: meRes.error || "Bot-Identität (getMe) konnte nicht geladen werden.", checks: [] };
    }
    const botId = Number(meRes.bot.id);

    const chatRes = await api.getChat(parsed.chatId, { bypassCache: true });
    if (!chatRes.ok || !chatRes.chat?.id) {
      return {
        ok: false,
        role,
        input: String(rawTarget || ""),
        parsed,
        error: `Chat nicht erreichbar (${chatRes.error || "Chat nicht gefunden"}). Ist der Bot Mitglied bzw. Admin?`,
        checks: []
      };
    }

    const canonicalChatId = String(chatRes.chat.id);
    const chatType = String(chatRes.chat.type || "");
    const title = String(chatRes.chat.title || chatRes.chat.username || canonicalChatId);
    const isForum = Boolean(chatRes.chat.is_forum);
    const hasProtectedContent = Boolean(chatRes.chat.has_protected_content);
    const member = await api.getChatMember(canonicalChatId, botId, { bypassCache: true });
    const botStatus = String(member?.status || "unknown");
    const isAdmin = botStatus === "administrator" || botStatus === "creator";
    const isMember = isAdmin || botStatus === "member";

    const checks = [];
    const warnings = [];
    let ok = true;

    if (role === "probe_index") {
      const canPost = chatType === "channel" ? Boolean(member?.can_post_messages || botStatus === "creator") : isMember;
      const canDelete = Boolean(member?.can_delete_messages || botStatus === "creator");
      checks.push({ key: "admin", label: "Bot ist Admin im Index-Kanal", ok: isAdmin });
      checks.push({ key: "post", label: "Darf Nachrichten empfangen/posten", ok: canPost });
      checks.push({ key: "delete", label: "Darf Auto-Löschung ausführen (can_delete_messages)", ok: canDelete });
      if (!isAdmin || !canPost || !canDelete) ok = false;
      if (chatType === "private") {
        ok = false;
        warnings.push("Bitte einen privaten Kanal oder eine private Supergruppe als Index-Kanal nutzen (keinen Privatchat).");
      }
    } else if (role === "archive_forum") {
      const isSupergroupForum = chatType === "supergroup" && isForum;
      const canManageTopics = Boolean(member?.can_manage_topics || botStatus === "creator");
      const canDelete = Boolean(member?.can_delete_messages || botStatus === "creator");
      const canPin = Boolean(member?.can_pin_messages || botStatus === "creator");
      checks.push({ key: "forum", label: "Private Supergruppe mit aktivierten Themen (is_forum)", ok: isSupergroupForum });
      checks.push({ key: "admin", label: "Bot ist Administrator", ok: isAdmin });
      checks.push({ key: "topics", label: "Darf Themen anlegen (can_manage_topics)", ok: canManageTopics });
      checks.push({ key: "delete", label: "Darf Nachrichten verwalten/löschen", ok: canDelete });
      if (!isSupergroupForum) {
        ok = false;
        warnings.push("Klassische Kanäle unterstützen keine Themen — bitte eine private Supergruppe mit aktivierter Themen-Funktion verwenden.");
      }
      if (!isAdmin || !canManageTopics) ok = false;
      if (!canPin) {
        warnings.push("Optional: Recht 'Nachrichten anpinnen' fehlt (nur nötig, falls Serien-Infokarten angepinnt werden sollen).");
      }
    } else {
      // role === "source"
      checks.push({ key: "reachable", label: "Quellgruppe/-kanal erreichbar", ok: true });
      checks.push({ key: "forward_allowed", label: "Weiterleiten erlaubt (kein Speicherschutz)", ok: !hasProtectedContent });
      checks.push({ key: "membership", label: isAdmin ? "Bot ist Administrator" : (isMember ? "Bot ist Mitglied" : "Öffentlicher Zugriff / Bot nicht Mitglied"), ok: isMember || Boolean(chatRes.chat.username) });
      if (hasProtectedContent) {
        ok = false;
        warnings.push("Weiterleitungssperre aktiv (has_protected_content): Telegram blockiert forwardMessage für diese Quelle.");
      }
      if (chatType === "supergroup" && !isAdmin && !chatRes.chat.username) {
        warnings.push("Hinweis 'Versteckter Verlauf': In privaten Supergruppen mit verstecktem Verlauf muss der Bot Admin sein, um Nachrichten vor seinem Beitritt zu lesen.");
      }
      if (chatType === "channel" && !isAdmin && !chatRes.chat.username) {
        ok = false;
        warnings.push("In privaten Kanälen muss der Bot Administrator sein, damit forwardMessage funktioniert.");
      }
      if (isForum) {
        warnings.push("Hinweis: Die Quelle ist selbst eine Forum-Supergruppe. Vermischte parallele Topics werden über Dateinamen-/Titel-Erkennung und Review-Fallback zugeordnet.");
      }
    }

    // Optionale 1-ID-Testprobe für Quellgruppen (mit sofortiger Auto-Löschung!)
    let testProbe = null;
    const probeMsgId = Number(options?.testMessageId || parsed.messageId || 0);
    const probeIndexChannelId = String(options?.probeIndexChannelId || "").trim();
    if (role === "source" && ok && probeMsgId > 0 && probeIndexChannelId) {
      const fwd = await api.forwardMessage(probeIndexChannelId, canonicalChatId, probeMsgId, { disableNotification: true });
      if (fwd.ok && fwd.probeMessageId > 0) {
        const delRes = await api.deleteMessages(probeIndexChannelId, [fwd.probeMessageId]);
        testProbe = {
          ok: true,
          messageId: probeMsgId,
          probeIndexChannelId,
          cleanedUp: Boolean(delRes.ok),
          originalDateSec: fwd.meta?.originalDateSec || null,
          hasMedia: Boolean(fwd.meta?.hasVideo || fwd.meta?.hasDoc || fwd.meta?.hasPhoto),
          hasText: Boolean(fwd.meta?.hasText),
          entityUrlCount: Number(fwd.meta?.entityUrls?.length || 0)
        };
      } else {
        testProbe = {
          ok: false,
          messageId: probeMsgId,
          probeIndexChannelId,
          notFound: Boolean(fwd.notFound),
          protectedContent: Boolean(fwd.protectedContent),
          forbidden: Boolean(fwd.forbidden),
          rateLimited: Boolean(fwd.rateLimited),
          error: fwd.error || "Test-Forward fehlgeschlagen."
        };
        if (fwd.protectedContent || fwd.forbidden) {
          ok = false;
          warnings.push(`Test-Probe auf Nachricht #${probeMsgId} fehlgeschlagen: ${fwd.error}`);
        }
      }
    }

    return {
      ok,
      role,
      input: String(rawTarget || ""),
      canonicalChatId,
      chatType,
      title,
      username: chatRes.chat.username ? String(chatRes.chat.username) : "",
      isForum,
      hasProtectedContent,
      botStatus,
      isAdmin,
      parsedMessageId: parsed.messageId || null,
      parsedTopicId: parsed.topicId || null,
      checks,
      warnings,
      testProbe
    };
  }

  // @ANCHOR: KV_STORAGE_WISHLIST
  // --- Unified User Bundle (`u_bundle_${chatId}`) + Write-Back Batcher ---
  // Konsolidiert Merkliste (`user_`), Ordner (`folders_`), Einstellungen (`settings_`) & Session (`sess_`)
  // in EINEN einzigen KV-Key pro Nutzer (mit automatischer Lazy-Migration bestehender Legacy-Keys beim ersten Lesen).
  const DEFAULT_USER_SETTINGS_TEMPLATE = {
    includedFsk: [],
    excludedFsk: [],
    includedGenres: [],
    excludedGenres: [],
    includedEras: [],
    excludedEras: [],
    includedStudios: [],
    excludedStudios: [],
    includedPlatforms: [],
    excludedPlatforms: [],
    ownedPlatforms: [],
    ownedPlatformsConfigured: false,
    ownedVipUnion: false,
    quickFilterQuality: "",
    showUnreleased: false,
    filtersActive: true,
    uiScale: { all: 100, text: 100, cover: 100, menu: 100 }
  };
