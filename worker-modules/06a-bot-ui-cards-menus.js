  // @DEPARTMENT: 06-bot-ui-menus | 6. Bot-Menüs, Filter-Cockpit, Detailkarten & Suche
  // @ANCHOR: ADMIN_PANEL
  // --- Verstecktes Admin-Panel (/stats xyz) inkl. Cloudflare D1 SQLite Statistiken ---
  async function showAdminStatsPanel(env, chatId, messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);
    checkStatsDayRollover();
    const activeTiers = await getActiveTiers(env);
    const d1Stats = await getD1DatabaseStats(env);

    const tmdbTier = API_TIERS.tmdb[activeTiers.tmdb || "free"];
    const cfTier = API_TIERS.cloudflare[activeTiers.cloudflare || "free"];
    const tgTier = API_TIERS.telegram[activeTiers.telegram || "free"];
    const trTier = API_TIERS.translator[activeTiers.translator || "free"];

    const pct = (val, max) => max > 0 ? ((val / max) * 100).toFixed(2) + "%" : "0%";
    const recentSearches = runtimeStats.lastSearchTerms.length > 0
      ? runtimeStats.lastSearchTerms.map(s => `\`${escapeMd(s)}\``).join(", ")
      : "_Keine_";

    const d1StatusText = d1Stats.enabled
      ? `🟢 Aktiv (🎬 \`${d1Stats.moviesCount}\` Filme • 📺 \`${d1Stats.seriesCount}\` Serien • 🔍 \`${d1Stats.searchesCount}\` Suchen)`
      : `⚪ Nicht gebunden (\`env.DB\`)`;

    const text =
      `🔐 *ADMIN-DASHBOARD (/stats xyz)*\n` +
      `📅 *Zeitraum:* \`${runtimeStats.dayKey}\` (UTC) • Reset: \`00:00 UTC\`\n` +
      `${SEP}\n` +
      `🗄️ *D1 SQLITE DATENBANK*\n` +
      `${d1StatusText}\n` +
      `⚡ *Eingesparte TMDB-Calls (D1 Hits):* \`${runtimeStats.d1Hits}\`\n` +
      `📖 *D1 Reads:* \`${runtimeStats.d1Reads}\` / \`${cfTier.d1ReadsPerDay || 5000000}\`\n` +
      `✍️ *D1 Writes:* \`${runtimeStats.d1Writes}\` / \`${cfTier.d1WritesPerDay || 100000}\`\n` +
      `${SEP}\n` +
      `📊 *API-AUFRUFE VS. TIER-LIMITS*\n` +
      `🎬 *TMDB:* \`${runtimeStats.tmdbCalls}\` / \`${tmdbTier.requestsPerDay}\` (${pct(runtimeStats.tmdbCalls, tmdbTier.requestsPerDay)})\n` +
      `🤖 *Telegram:* \`${runtimeStats.telegramCalls}\` / \`${tgTier.requestsPerDay}\` (${pct(runtimeStats.telegramCalls, tgTier.requestsPerDay)})\n` +
      `☁️ *KV Reads:* \`${runtimeStats.kvReads}\` / \`${cfTier.kvReadsPerDay}\`\n` +
      `💾 *KV Writes:* \`${runtimeStats.kvWrites}\` / \`${cfTier.kvWritesPerDay}\`\n` +
      `🌐 *Translator:* \`${runtimeStats.translatorCalls}\` / \`${trTier.requestsPerDay}\`\n` +
      `${SEP}\n` +
      `🛡️ *TELEGRAM ANTI-SPAM & WARTESCHLEIFE*\n` +
      `⚡ *Global (Sek.):* \`${antiSpamState.globalTimestamps.length}/${ANTI_SPAM_LIMITS.GLOBAL_MAX_PER_SEC}\` • *Gruppe (Min.):* \`max ${ANTI_SPAM_LIMITS.GROUP_MAX_PER_MIN}/60s\` • *Chat-Pacing:* \`1.15s\`\n` +
      `⏳ *Aktive Warteschlange:* \`${antiSpamState.queue.filter(q => q.status === "queued").length} Jobs\` • *Abgearbeitet:* \`${antiSpamState.totalDrained}\` • *429 Flood-Hits:* \`${antiSpamState.total429Hits}\`\n` +
      `${SEP}\n` +
      `🔍 *SUCH-METRIKEN (HEUTE)*\n` +
      `🔎 Suchen: \`${runtimeStats.searchQueries}\` • 🎲 Zufall: \`${runtimeStats.randomSearches}\` • ✨ Ähnlich: \`${runtimeStats.similarSearches}\`\n` +
      `🕒 Begriffe: ${recentSearches}`;

    const inline_keyboard = [
      [
        {
          text: `🎬 TMDB: ${(activeTiers.tmdb || "free").toUpperCase()} 🔄`,
          callback_data: "adm_tier_tmdb"
        },
        {
          text: `☁️ Worker/KV/D1: ${(activeTiers.cloudflare || "free").toUpperCase()} 🔄`,
          callback_data: "adm_tier_cloudflare"
        }
      ],
      [
        {
          text: `🤖 Telegram: ${(activeTiers.telegram || "free").toUpperCase()} 🔄`,
          callback_data: "adm_tier_telegram"
        },
        {
          text: `🌐 Translator: ${(activeTiers.translator || "free").toUpperCase()} 🔄`,
          callback_data: "adm_tier_translator"
        }
      ],
      [
        { text: "🔄 Aktualisieren", callback_data: "adm_refresh" },
        { text: "🗑️ Reset", callback_data: "adm_reset" }
      ],
      buildFooterRow(chatId, true)
    ];

    const markup = { reply_markup: { inline_keyboard } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // @ANCHOR: BOT_VIP_ACCESS_GATE
  // Serverseitige, fail-closed VIP-Prüfung für Telegram-Bot-Ausgaben:
  // Nur echte TelePort-VIPs mit (1) aktivem Account (allowed_users.status='active'),
  // (2) mindestens einem nicht-widerrufenen Gerät (user_devices + !device_revocations),
  // (3) aktivem Katalog-Key-Envelope (key_envelopes.status='active') UND
  // (4) vorhandenem Katalog (media_catalog / catalog_revision_id > 0 / movie_files / episode_files)
  // erhalten VIP-Badges (★), VIP-Stream-Buttons oder VIP-Filter. Niemals in Gruppen/Kanälen!
  const tpBotVipAccessCache = new WeakMap();
  const TP_BOT_VIP_CACHE_TTL_MS = 30000;
  const TP_BOT_VIP_CACHE_MAX = 500;

  async function canSeeBotVipInfo(env, chatId) {
    const cleanId = String(chatId || "").trim();
    if (!cleanId || isGroupOrChannelChat(chatId) || !/^\d{1,20}$/.test(cleanId)) return false;
    if (typeof getRawD1Binding !== "function" || typeof tpV1ComputeUserHash !== "function") return false;
    const rawDb = getRawD1Binding(env);
    if (!rawDb) return false;

    let userHash = "";
    try {
      userHash = await tpV1ComputeUserHash(env, cleanId);
    } catch {
      return false;
    }
    if (!userHash) return false;

    const now = Date.now();
    let perDb = tpBotVipAccessCache.get(rawDb);
    if (!perDb) {
      perDb = new Map();
      tpBotVipAccessCache.set(rawDb, perDb);
    }
    const cached = perDb.get(userHash);
    if (cached && cached.exp > now) return cached.allowed;
    if (cached) perDb.delete(userHash);

    let allowed = false;
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const row = await rawDb
        .prepare(
          "SELECT 1 AS ok, (COALESCE((SELECT catalog_revision_id FROM system_meta WHERE id = 1), 0) > 0 OR EXISTS (SELECT 1 FROM media_catalog LIMIT 1)) AS has_v1_catalog FROM allowed_users u WHERE u.user_hash = ?1 AND u.status = 'active' AND EXISTS (SELECT 1 FROM user_devices d WHERE d.user_hash = u.user_hash AND d.revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM device_revocations r WHERE r.device_id = d.device_id)) AND EXISTS (SELECT 1 FROM key_envelopes k WHERE k.user_hash = u.user_hash AND k.status = 'active') LIMIT 1"
        )
        .bind(userHash)
        .first();
      if (row && Number(row.ok || 0) === 1) {
        if (Number(row.has_v1_catalog || 0) === 1) {
          allowed = true;
        } else {
          try {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            const fileRow = await rawDb
              .prepare(
                "SELECT 1 AS has_files WHERE EXISTS (SELECT 1 FROM movie_files LIMIT 1) OR EXISTS (SELECT 1 FROM episode_files LIMIT 1)"
              )
              .first();
            allowed = Boolean(fileRow && Number(fileRow.has_files || 0) === 1);
          } catch {
            allowed = false;
          }
        }
      }
    } catch {
      return false;
    }

    if (perDb.size >= TP_BOT_VIP_CACHE_MAX) {
      const oldest = perDb.keys().next().value;
      if (oldest !== undefined) perDb.delete(oldest);
    }
    perDb.set(userHash, { allowed, exp: now + TP_BOT_VIP_CACHE_TTL_MS });
    return allowed;
  }

  // @ANCHOR: MAIN_MENU_INFO
  // --- Menü-Ansichten (4.096-Zeichen MarkdownV2 + In-Place-Edit + Bot API 9.4+ farbige Buttons) ---
  async function initialMenu(env, chatId, firstName = "Filmfreund", messageId = null) {
    const { sendMessage, editMessageText, deleteMessage } = tgApi(env);
    await clearOriginSession(env, chatId);

    const sepV2 = escapeMdV2(SEP);
    const quickCmdsRaw =
      "⚡ SCHNELLBEFEHLE (f = Film, s = Serie)\n" +
      "▸ /t f • /t s – 🔥 Trending (/trend, /trending)\n" +
      "▸ /p f • /p s – 🌟 Populär (/pop, /popular)\n" +
      "▸ /sc f • /sc s – 💎 Geheimtipps (/sec, /geheim)\n" +
      "▸ /r f • /r s – 🎲 Zufall (z. B. /r action f)\n" +
      "▸ /search Name – Direktsuche (Titel oder Schauspieler)\n" +
      "▸ /filter – Filter-Cockpit • /zurück – Zurück • /info – Guide";

    const text =
      `🍿 *${escapeMdV2("FILM & SERIEN BOT")}*\n` +
      `👋 Hallo *${escapeMdV2(firstName)}*\\!\n` +
      `${sepV2}\n` +
      `${formatMdV2ExpandableQuote(quickCmdsRaw, 600)}\n` +
      `${sepV2}\n` +
      `💡 _${escapeMdV2("Einfach einen Filmtitel, eine Serie oder einen Schauspielernamen in den Chat schreiben – oder unten wählen:")}_`;

    const inline_keyboard = [
      [
        { text: "🎬 Film empfehlen", callback_data: "type_m" },
        { text: "📺 Serie empfehlen", callback_data: "type_s" }
      ],
      [
        { text: "🎲 Zufalls-Tipp (Film & Serie)", callback_data: "g_any_random_all", style: "primary" }
      ],
      [
        { text: "🍿 Filmreihen", callback_data: "browse_collections" },
        { text: "🌌 Filmuniversen", callback_data: "browse_universes" }
      ],
      [
        { text: "🔍 Titel suchen", callback_data: "trigger_search", style: "primary" },
        { text: "💾 Meine Merkliste", callback_data: "show_saved", style: "success" }
      ],
      [
        { text: "⚙️ Filter & Setup", callback_data: "settings_menu" },
        { text: "ℹ️ Info & Hilfe", callback_data: "bot_info" }
      ],
      [
        { text: "📢 Inline in Gruppe/Chat teilen", switch_inline_query: "" }
      ]
    ];

    const effectiveWebAppBase = String(env.WEBAPP_URL || env.WEBHOOK_URL || "https://teleport.sonhartmann-1997.workers.dev/").replace(/\/$/, "");
    if (effectiveWebAppBase && !isGroupOrChannelChat(chatId)) {
      const signedMainWebAppUrl = await buildSignedWebAppUrl(env, effectiveWebAppBase, chatId);
      inline_keyboard.unshift([
        { text: "🍿 Netflix Mini-App öffnen", web_app: { url: signedMainWebAppUrl } }
      ]);
      if (typeof ensureChatMenuButtonThrottled === "function") {
        ensureChatMenuButtonThrottled(env, chatId, effectiveWebAppBase, "🍿 Mediathek").catch(() => {});
      } else {
        tgApi(env).setChatMenuButton(chatId, effectiveWebAppBase, "🍿 Mediathek").catch(() => {});
      }
    }

    if (isGroupOrChannelChat(chatId)) {
      inline_keyboard.push([{ text: "✖️ Vorgang beenden / Schließen", callback_data: "close_bot_msg" }]);
    }

    const markup = {
      parse_mode: "MarkdownV2",
      reply_markup: { inline_keyboard },
      link_preview_options: { is_disabled: true }
    };

    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }

    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // ============================================================================
  // INFO-POST (/info & /Info): 4.096-ZEICHEN MARKDOWNV2 BOT-GUIDE
  // ============================================================================
  async function showBotInfoPost(env, chatId, messageId = null) {
    const { sendMessage, editMessageText, deleteMessage, getBotUsername } = tgApi(env);
    const [botUsernameRaw, isBotVip] = await Promise.all([
      getBotUsername(env),
      canSeeBotVipInfo(env, chatId)
    ]);
    const botUsername = botUsernameRaw || "DeinBotName";
    const sepV2 = escapeMdV2(SEP);
    const vipGuideLine = isBotVip
      ? `▸ ★ *VIP* – ${escapeMdV2("Titel direkt im TelePort VIP-Katalog verfügbar")}\n`
      : "";
    const castFilterDesc = isBotVip
      ? "HD-Porträt, Biografie & Filter (🎭 Schauspiel / 🎬 Regie / ★ VIP)"
      : "HD-Porträt, Biografie & Filter (🎭 Schauspiel / 🎬 Regie)";

    const text =
      `ℹ️ *${escapeMdV2("BOT-GUIDE: BEFEHLE & FEATURES")}*\n` +
      `${sepV2}\n` +
      `⚡ *${escapeMdV2("SCHNELLBEFEHLE (f = Film, s = Serie)")}*\n` +
      `▸ 🔥 *Trends:* \`/t f\`, \`/t s\`, \`/trend f\`, \`/trending s\`\n` +
      `▸ 🌟 *Populär:* \`/p f\`, \`/p s\`, \`/pop f\`, \`/populär s\`\n` +
      `▸ 💎 *Geheimtipps:* \`/sc f\`, \`/sc s\`, \`/secret f\`, \`/geheim s\`\n` +
      `▸ 🎲 *Zufall:* \`/r\`, \`/r f\`, \`/r s\`, \`/r action f\`\n` +
      `${sepV2}\n` +
      `💬 *${escapeMdV2("WEITERE CHAT-BEFEHLE")}*\n` +
      `▸ \`/start\` – ${escapeMdV2("Hauptmenü öffnen")}\n` +
      `▸ \`/search\` _Name_ – ${escapeMdV2("Direktsuche (Film, Serie oder Schauspieler/Regie)")}\n` +
      `▸ \`/filter\` – ${escapeMdV2("3-Stufen-Filter (🟢 Nur / ❌ Ohne): FSK, Genres, Studios, Plattformen & Epochen")}\n` +
      `▸ \`/zurück\` – ${escapeMdV2("Schritt zurück")}  •  \`/restart\` – ${escapeMdV2("Neustart")}\n` +
      `${sepV2}\n` +
      `📢 *${escapeMdV2("INLINE-MODUS (In jedem Chat & Kanal)")}*\n` +
      `▸ \`@${escapeMdV2Code(botUsername)} Matrix\` – ${escapeMdV2("Filmkarte mit HD-Cover & Beschreibung")}\n` +
      `▸ \`@${escapeMdV2Code(botUsername)} Keanu Reeves\` – ${escapeMdV2("Cast-Porträt & Filmografie-Link")}\n` +
      `▸ \`@${escapeMdV2Code(botUsername)} f\` / \`s\` / \`action f\` – ${escapeMdV2("Zufalls- & Genre-Tipps")}\n` +
      `${sepV2}\n` +
      `🎨 *${escapeMdV2("ICONS & HIGHLIGHTS")}*\n` +
      vipGuideLine +
      `▸ ✨ *${escapeMdV2("Ähnliche Titel")}* – ${escapeMdV2("In-Place-Karussell mit ◀ / ▶ & Poster-Wechsel")}\n` +
      `▸ 📺 *${escapeMdV2("Episoden & Staffeln")}* – ${escapeMdV2("Direkte Staffel-Links, Szenenbilder & volle Handlung")}\n` +
      `▸ 👤 *${escapeMdV2("Regie & Cast")}* – ${escapeMdV2(castFilterDesc)}\n` +
      `▸ 🏢 / 📺 / 🌍 / 🔞 – ${escapeMdV2("Studios, Plattformen, Länder & FSK direkt auf Karten anklickbar")}\n` +
      `▸ 📋 / 📤 / 💾 – ${escapeMdV2("1-Tap Kopieren, Teilen & Ordner-Merkliste")}`;

    const inline_keyboard = [
      [
        { text: "🔥 Trends (Filme)", callback_data: "gbrowse_m_all_trend_1", style: "primary" },
        { text: "🔥 Trends (Serien)", callback_data: "gbrowse_s_all_trend_1", style: "primary" }
      ],
      [
        { text: "🌟 Populär (Filme)", callback_data: "gbrowse_m_all_pop_1" },
        { text: "🌟 Populär (Serien)", callback_data: "gbrowse_s_all_pop_1" }
      ],
      [
        { text: "💎 Geheimtipp (Filme)", callback_data: "gbrowse_m_all_gems_1" },
        { text: "💎 Geheimtipp (Serien)", callback_data: "gbrowse_s_all_gems_1" }
      ],
      [
        { text: "🎲 Zufalls-Tipp", callback_data: "g_any_random_all", style: "success" },
        { text: "📢 Inline testen", switch_inline_query: "" }
      ],
      buildFooterRow(chatId, true)
    ];

    const markup = {
      parse_mode: "MarkdownV2",
      reply_markup: { inline_keyboard },
      link_preview_options: { is_disabled: true }
    };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // ============================================================================
  // EINHEITLICHE SEITENNAVIGATION (Zeigt immer ◀️ und ▶️ bzw. • als Platzhalter)
  // ============================================================================
  function buildPaginationRow(currentPage, totalPages, prevCallback, nextCallback, centerButton = null) {
    const leftBtn = currentPage > 1
      ? { text: "◀️", callback_data: prevCallback }
      : { text: "•", callback_data: "wl_noop" };
    const midBtn = centerButton || { text: `📄 ${currentPage} / ${totalPages}`, callback_data: "wl_noop" };
    const rightBtn = currentPage < totalPages
      ? { text: "▶️", callback_data: nextCallback }
      : { text: "•", callback_data: "wl_noop" };
    return [leftBtn, midBtn, rightBtn];
  }

  // @ANCHOR: BROWSER_COLLECTIONS_UNIVERSES
  // ============================================================================
  // FILMREIHEN-BROWSER ("🍿 Filmreihen" auf der Hauptseite)
  // ============================================================================
  async function showCollectionsBrowser(env, chatId, page = 1, searchQuery = "", messageId = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);

    let text = "";
    let totalPages = 1;
    let currentPage = Math.max(1, page);
    let items = [];

    if (searchQuery && searchQuery.trim()) {
      const cleanQ = searchQuery.trim();
      const sess = await getUserSession(env, chatId);
      sess.bcolQuery = cleanQ;
      sess._dirty = true;
      memoryFallback.set(`bcol_query_${chatId}`, cleanQ);
      const searchRes = await searchCollectionsTMDB(env, cleanQ, currentPage);
      items = searchRes?.results || [];
      totalPages = searchRes?.total_pages || 1;
      currentPage = searchRes?.current_page || 1;

      text =
        `🍿 *FILMREIHEN: "${escapeMd(cleanQ.toUpperCase())}"*\n` +
        `📊 ${searchRes?.total_results || items.length} Treffer • 📄 Seite ${currentPage}/${totalPages}\n` +
        `${SEP}\n\n`;

      if (items.length === 0) {
        text += `⚠️ _Keine Filmreihen zu "${escapeMd(cleanQ)}" gefunden._\n\n`;
      } else {
        for (const col of items) {
          const colName = (col.name || "Filmreihe").trim();
          memoryFallback.set(`col_name_${col.id}`, colName);
          const openLink = makeBotLink(botUsername, `bcol_${col.id}`);
          const whereLink = makeBotLink(botUsername, `wscol_${col.id}`);
          text += `🍿 *[${escapeMd(colName)}](${openLink})*  •  [🔍](${whereLink})\n\n`;
        }
      }
    } else {
      const sess = await getUserSession(env, chatId);
      if (sess.bcolQuery) {
        delete sess.bcolQuery;
        sess._dirty = true;
      }
      memoryFallback.delete(`bcol_query_${chatId}`);
      const perPage = 10;
      totalPages = Math.max(1, Math.ceil(FEATURED_COLLECTIONS.length / perPage));
      currentPage = Math.min(Math.max(1, page), totalPages);
      items = FEATURED_COLLECTIONS.slice((currentPage - 1) * perPage, currentPage * perPage);

      text =
        `🍿 *FILMREIHEN STÖBERN*\n` +
        `✨ Beliebte Kollektionen • 📄 Seite ${currentPage}/${totalPages}\n` +
        `${SEP}\n` +
        `_Tippe auf eine Filmreihe, um alle Teile zu öffnen:_\n\n`;

      for (const col of items) {
        memoryFallback.set(`col_name_${col.id}`, col.name);
        const openLink = makeBotLink(botUsername, `bcol_${col.id}`);
        const whereLink = makeBotLink(botUsername, `wscol_${col.id}`);
        text += `${col.icon || col.emoji || "🍿"} *[${escapeMd(col.name)}](${openLink})*  •  [🔍](${whereLink})\n\n`;
      }
    }

    const inline_keyboard = [];
    inline_keyboard.push(
      buildPaginationRow(currentPage, totalPages, `bcol_page_${currentPage - 1}`, `bcol_page_${currentPage + 1}`)
    );

    // Gleiche Position des Wechsel-Buttons bei Filmreihen & Filmuniversen (Reihe 2 rechts neben Zufall!)
    inline_keyboard.push([
      { text: "🎲 Zufällige Filmreihe", callback_data: "bcol_rand" },
      { text: "🌌 Filmuniversen", callback_data: "browse_universes" }
    ]);
    inline_keyboard.push([
      { text: "🔍 Filmreihe suchen", callback_data: "bcol_search" }
    ]);

    if (searchQuery && searchQuery.trim()) {
      inline_keyboard.push([{ text: "🍿 Alle Top-Filmreihen zeigen", callback_data: "browse_collections" }]);
    }

    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { reply_markup: { inline_keyboard }, disable_web_page_preview: true };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // ============================================================================
  // FILMUNIVERSEN-BROWSER ("🌌 Filmuniversen" – gleiches Design wie Filmreihen!)
  // ============================================================================
  async function showUniversesBrowser(env, chatId, page = 1, messageId = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);

    const perPage = 8;
    const totalPages = Math.max(1, Math.ceil(CINEMATIC_UNIVERSES.length / perPage));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const slice = CINEMATIC_UNIVERSES.slice((currentPage - 1) * perPage, currentPage * perPage);

    let text =
      `🌌 *FILMUNIVERSEN STÖBERN*\n` +
      `🎬 Große Franchise-Welten • 📄 Seite ${currentPage}/${totalPages}\n` +
      `${SEP}\n` +
      `_Tippe auf ein Filmuniversum, um alle Teile zu öffnen:_\n\n`;

    for (const uni of slice) {
      memoryFallback.set(`uni_name_${uni.id}`, uni.name);
      const openLink = makeBotLink(botUsername, `buni_${uni.id}`);
      const whereLink = makeBotLink(botUsername, `wsuni_${uni.id}`);
      text += `${uni.icon || "🌌"} *[${escapeMd(uni.name)}](${openLink})*  •  [🔍](${whereLink})\n\n`;
    }

    const inline_keyboard = [];
    inline_keyboard.push(
      buildPaginationRow(currentPage, totalPages, `buni_page_${currentPage - 1}`, `buni_page_${currentPage + 1}`)
    );

    // Gleiche Position des Wechsel-Buttons wie in Filmreihen (Reihe 2 rechts neben Zufall!)
    inline_keyboard.push([
      { text: "🎲 Zufälliges Universum", callback_data: "buni_rand" },
      { text: "🍿 Filmreihen", callback_data: "browse_collections" }
    ]);
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { reply_markup: { inline_keyboard }, disable_web_page_preview: true };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // @ANCHOR: FILTER_SORT_UI
  // Einheitliche Sortier-Button-Zeile (für Suche, Filmreihen, Universen, Schauspieler/Regie, Genres & Jahre)
  // Erneutes Tippen auf denselben Sortier-Button kehrt die Sortierreihenfolge um (▼ <-> ▲)!
  function buildSortRow(currentSort, callbackPrefix) {
    const sortPopLabel = currentSort === "pop_desc" ? "🔥 Beliebt ▼" : currentSort === "pop_asc" ? "🔥 Beliebt ▲" : "🔥 Beliebt";
    const sortRatLabel = currentSort === "rating_desc" ? "⭐ Bewertung ▼" : currentSort === "rating_asc" ? "⭐ Bewertung ▲" : "⭐ Bewertung";
    const sortYrLabel = currentSort === "year_desc" ? "📅 Jahr ▼" : currentSort === "year_asc" ? "📅 Jahr ▲" : "📅 Jahr";
    return [
      { text: sortPopLabel, callback_data: `${callbackPrefix}_pop` },
      { text: sortRatLabel, callback_data: `${callbackPrefix}_rating` },
      { text: sortYrLabel, callback_data: `${callbackPrefix}_year` }
    ];
  }

  function resolveNextSort(prevSort, sortAction) {
    if (sortAction === "pop") {
      const nextSort = prevSort === "pop_desc" ? "pop_asc" : "pop_desc";
      return {
        nextSort,
        toast: nextSort === "pop_desc" ? "🔥 Sortiert: Beliebteste ▼" : "🔥 Sortiert: Weniger bekannte ▲"
      };
    }
    if (sortAction === "rating") {
      const nextSort = prevSort === "rating_desc" ? "rating_asc" : "rating_desc";
      return {
        nextSort,
        toast: nextSort === "rating_desc" ? "⭐ Sortiert: Beste Bewertung ▼" : "⭐ Sortiert: Niedrigste Bewertung ▲"
      };
    }
    const nextSort = prevSort === "year_desc" ? "year_asc" : "year_desc";
    return {
      nextSort,
      toast: nextSort === "year_desc" ? "📅 Sortiert: Neueste ▼" : "📅 Sortiert: Älteste ▲"
    };
  }

  function invertSortDirection(currentSort) {
    const map = {
      pop_desc: "pop_asc",
      pop_asc: "pop_desc",
      rating_desc: "rating_asc",
      rating_asc: "rating_desc",
      year_desc: "year_asc",
      year_asc: "year_desc"
    };
    return map[currentSort] || "pop_desc";
  }

  // Zählt aktive Mini-App-3-Stufen-Filter (Include + Exclude) pro Kategorie
  function countFilterCategory(settings, incKey, excKey) {
    const inc = Array.isArray(settings?.[incKey]) ? settings[incKey].length : 0;
    const exc = Array.isArray(settings?.[excKey]) ? settings[excKey].length : 0;
    return { inc, exc, total: inc + exc };
  }

  function formatFilterCountBadge(stats) {
    if (!stats || stats.total === 0) return "";
    if (stats.inc > 0 && stats.exc > 0) return ` (${stats.inc}🟢/${stats.exc}❌)`;
    if (stats.inc > 0) return ` (${stats.inc}🟢)`;
    return ` (${stats.exc}❌)`;
  }

  function formatFilterCategorySummary(incLabels, excLabels) {
    const incTxt = incLabels.join(", ");
    const excTxt = excLabels.join(", ");
    if (incTxt && excTxt) return `🟢 Nur: ${incTxt}  •  ❌ Ohne: ${excTxt}`;
    if (incTxt) return `🟢 Nur: ${incTxt}`;
    if (excTxt) return `❌ Ohne: ${excTxt}`;
    return "Alle erlaubt";
  }

  // Erstellt kompakte Mini-App-kompatible Filter-Buttons (FSK, Genres, Jahre, Studios, Plattformen — Include & Exclude!)
  function buildQuickFilterRows(settings, contextPrefix = "") {
    const isFilterOn = settings.filtersActive !== false;
    const fskS = countFilterCategory(settings, "includedFsk", "excludedFsk");
    const genS = countFilterCategory(settings, "includedGenres", "excludedGenres");
    const eraS = countFilterCategory(settings, "includedEras", "excludedEras");
    const stuS = countFilterCategory(settings, "includedStudios", "excludedStudios");
    const plaS = countFilterCategory(settings, "includedPlatforms", "excludedPlatforms");

    let toggleCb = "toggle_global_filters";
    let fskCb = "open_fsk_dash";
    let genreCb = "open_genre_dash";
    let eraCb = "open_era_dash";
    let stuCb = "open_studio_dash";
    let plaCb = "open_platform_dash";

    if (contextPrefix === "search") {
      toggleCb = "sfilt_toggle_global";
      fskCb = "sfilt_open_fsk";
      genreCb = "sfilt_open_genre";
      eraCb = "sfilt_open_era";
      stuCb = "sfilt_open_studio";
      plaCb = "sfilt_open_platform";
    } else if (contextPrefix.startsWith("col_")) {
      const colId = contextPrefix.replace("col_", "");
      toggleCb = `cfilt_tog_${colId}`;
      fskCb = `cfilt_fsk_${colId}`;
      genreCb = `cfilt_gen_${colId}`;
      eraCb = `cfilt_era_${colId}`;
      stuCb = `cfilt_stu_${colId}`;
      plaCb = `cfilt_pla_${colId}`;
    } else if (contextPrefix.startsWith("uni_")) {
      const uniId = contextPrefix.replace("uni_", "");
      toggleCb = `ufilt_tog_${uniId}`;
      fskCb = `ufilt_fsk_${uniId}`;
      genreCb = `ufilt_gen_${uniId}`;
      eraCb = `ufilt_era_${uniId}`;
      stuCb = `ufilt_stu_${uniId}`;
      plaCb = `ufilt_pla_${uniId}`;
    } else if (contextPrefix.startsWith("per_")) {
      const perId = contextPrefix.replace("per_", "");
      toggleCb = `pfilt_tog_${perId}`;
      fskCb = `pfilt_fsk_${perId}`;
      genreCb = `pfilt_gen_${perId}`;
      eraCb = `pfilt_era_${perId}`;
      stuCb = `pfilt_stu_${perId}`;
      plaCb = `pfilt_pla_${perId}`;
    } else if (contextPrefix.startsWith("gbr_")) {
      const gbrKey = contextPrefix.replace("gbr_", "");
      toggleCb = `gfilt_tog_${gbrKey}`;
      fskCb = `gfilt_fsk_${gbrKey}`;
      genreCb = `gfilt_gen_${gbrKey}`;
      eraCb = `gfilt_era_${gbrKey}`;
      stuCb = `gfilt_stu_${gbrKey}`;
      plaCb = `gfilt_pla_${gbrKey}`;
    } else if (contextPrefix.startsWith("ybr_")) {
      const ybrKey = contextPrefix.replace("ybr_", "");
      toggleCb = `yfilt_tog_${ybrKey}`;
      fskCb = `yfilt_fsk_${ybrKey}`;
      genreCb = `yfilt_gen_${ybrKey}`;
      eraCb = `yfilt_era_${ybrKey}`;
      stuCb = `yfilt_stu_${ybrKey}`;
      plaCb = `yfilt_pla_${ybrKey}`;
    } else if (contextPrefix.startsWith("fac_")) {
      const facKey = contextPrefix.replace("fac_", "");
      toggleCb = `ffilt_tog_${facKey}`;
      fskCb = `ffilt_fsk_${facKey}`;
      genreCb = `ffilt_gen_${facKey}`;
      eraCb = `ffilt_era_${facKey}`;
      stuCb = `ffilt_stu_${facKey}`;
      plaCb = `ffilt_pla_${facKey}`;
    }

    return [
      [
        {
          text: isFilterOn ? "🟢 Filter: An" : "🔴 Filter: Aus",
          callback_data: toggleCb,
          ...(isFilterOn ? {} : { style: "danger" })
        },
        {
          text: `🔞 FSK${formatFilterCountBadge(fskS)}`,
          callback_data: fskCb
        },
        {
          text: `🎞️ Genres${formatFilterCountBadge(genS)}`,
          callback_data: genreCb
        }
      ],
      [
        {
          text: `📅 Jahre${formatFilterCountBadge(eraS)}`,
          callback_data: eraCb
        },
        {
          text: `🏢 Studios${formatFilterCountBadge(stuS)}`,
          callback_data: stuCb
        },
        {
          text: `📺 Streams${formatFilterCountBadge(plaS)}`,
          callback_data: plaCb
        }
      ]
    ];
  }

  // Hilfsfunktion für den Rückkehr-Button aus den Filter-Dashboards zur aktiven Ansicht
  async function getFilterReturnButton(env, chatId, fromSearch = false) {
    const activeCtx = memoryFallback.get(`active_list_ctx_${chatId}`);
    const activeColId = memoryFallback.get(`active_col_${chatId}`);
    const searchState = await getSearchState(env, chatId);

    if (activeCtx) {
      if (activeCtx.type === "col") {
        return [{ text: "🍿 Filter anwenden & zur Filmreihe", callback_data: `col_${activeCtx.id}_m_`, style: "primary" }];
      }
      if (activeCtx.type === "uni") {
        return [{ text: "🌌 Filter anwenden & zum Universum", callback_data: `uni_${activeCtx.id}_1`, style: "primary" }];
      }
      if (activeCtx.type === "per") {
        return [{ text: "👤 Filter anwenden & zur Filmografie", callback_data: `pcred_${activeCtx.id}_1_m_`, style: "primary" }];
      }
      if (activeCtx.type === "gbr") {
        return [{ text: "🎞️ Filter anwenden & zur Genre-Liste", callback_data: `gbrowse_${activeCtx.id}`, style: "primary" }];
      }
      if (activeCtx.type === "ybr") {
        return [{ text: "🗓️ Filter anwenden & zur Jahres-Liste", callback_data: `ybrowse_${activeCtx.id}`, style: "primary" }];
      }
      if (activeCtx.type === "facet" && activeCtx.id) {
        return [{ text: `✨ Filter anwenden & zu "${String(activeCtx.label || "Liste").slice(0, 18)}"`, callback_data: `facet_${activeCtx.id}`, style: "primary" }];
      }
      if (activeCtx.type === "card" && activeCtx.typeCode && activeCtx.itemId) {
        return [{ text: "🔙 Zurück zum Titel", callback_data: `sdet_${activeCtx.typeCode}_${activeCtx.itemId}`, style: "primary" }];
      }
    }
    if (activeColId) {
      return [{ text: "🍿 Filter anwenden & zur Filmreihe", callback_data: `col_${activeColId}_m_`, style: "primary" }];
    }
    if (fromSearch || (searchState && searchState.query)) {
      const shortQ = searchState?.query ? (searchState.query.length > 18 ? searchState.query.slice(0, 17) + "…" : searchState.query) : "Suche";
      return [{ text: `🔍 Filter anwenden & zur Suche ("${shortQ}")`, callback_data: "back_to_search", style: "primary" }];
    }
    return null;
  }

  async function showSettingsOverview(env, chatId, messageId = null, returnContext = null) {
    const { sendMessage, editMessageText, deleteMessage } = tgApi(env);
    const [settings, isBotVip] = await Promise.all([
      getUserSettings(env, chatId),
      canSeeBotVipInfo(env, chatId)
    ]);

    const fskSummary = formatFilterCategorySummary(
      (settings.includedFsk || []).map(f => formatFskCompact(f)),
      (settings.excludedFsk || []).map(f => formatFskCompact(f))
    );
    const genresSummary = formatFilterCategorySummary(
      settings.includedGenres || [],
      settings.excludedGenres || []
    );
    const erasSummary = formatFilterCategorySummary(
      (settings.includedEras || []).map(id => ERA_OPTIONS.find(e => e.id === id)?.label || id),
      (settings.excludedEras || []).map(id => ERA_OPTIONS.find(e => e.id === id)?.label || id)
    );
    const studiosSummary = formatFilterCategorySummary(
      (settings.includedStudios || []).map(id => STUDIO_OPTIONS.find(s => s.id === id)?.label || id),
      (settings.excludedStudios || []).map(id => STUDIO_OPTIONS.find(s => s.id === id)?.label || id)
    );
    const platformsSummary = formatFilterCategorySummary(
      (settings.includedPlatforms || []).map(id => PLATFORM_OPTIONS.find(p => p.id === id)?.label || id),
      (settings.excludedPlatforms || []).map(id => PLATFORM_OPTIONS.find(p => p.id === id)?.label || id)
    );

    const isFilterActive = settings.filtersActive !== false;
    const showUnreleased = Boolean(settings.showUnreleased);
    const onlyVip = Boolean(isBotVip && settings.onlyVipStreams);
    const sepV2 = escapeMdV2(SEP);
    const totalActiveCount =
      (settings.includedFsk?.length || 0) + (settings.excludedFsk?.length || 0) +
      (settings.includedGenres?.length || 0) + (settings.excludedGenres?.length || 0) +
      (settings.includedEras?.length || 0) + (settings.excludedEras?.length || 0) +
      (settings.includedStudios?.length || 0) + (settings.excludedStudios?.length || 0) +
      (settings.includedPlatforms?.length || 0) + (settings.excludedPlatforms?.length || 0) +
      (onlyVip ? 1 : 0);

    const vipStatusLine = isBotVip
      ? `★ *${escapeMdV2("VIP-Katalog-Filter:")}* ${escapeMdV2(onlyVip ? "🟢 Nur VIP-Titel" : "⚪ Alle Titel")}\n`
      : "";

    const text =
      `⚙️ *${escapeMdV2("FILTER-COCKPIT (SYNC MIT MINI-APP)")}*\n` +
      `🛡️ *Status:* ${escapeMdV2(isFilterActive ? "🟢 Aktiviert" : "🔴 Deaktiviert")}  •  ` +
      `🗓️ *Unreleased:* ${escapeMdV2(showUnreleased ? "🟢 Sichtbar" : "🔴 Ausgeblendet")}\n` +
      vipStatusLine +
      `${sepV2}\n` +
      `🎛️ *${escapeMdV2("3-STUFEN-FILTER: ⚪ Alle  •  🟢 Nur (Include)  •  ❌ Ohne (Exclude)")}*\n` +
      `🔞 *FSK:* ${escapeMdV2(fskSummary)}\n` +
      `🎞️ *Genres:* ${escapeMdV2(genresSummary)}\n` +
      `📅 *Epochen:* ${escapeMdV2(erasSummary)}\n` +
      `🏢 *Studios:* ${escapeMdV2(studiosSummary)}\n` +
      `📺 *Plattformen:* ${escapeMdV2(platformsSummary)}`;

    const inline_keyboard = [
      [
        {
          text: isFilterActive ? "🟢 Filter: AKTIV" : "🔴 Filter: INAKTIV",
          callback_data: "toggle_global_filters",
          style: isFilterActive ? "success" : "danger"
        },
        {
          text: showUnreleased ? "🗓️ Unreleased: AN" : "🗓️ Unreleased: AUS",
          callback_data: "toggle_unreleased"
        }
      ]
    ];

    if (isBotVip) {
      inline_keyboard.push([
        {
          text: onlyVip ? "★ Nur VIP-Katalog: AKTIV •" : "★ Nur VIP-Katalog filtern",
          callback_data: "toggle_vip_only",
          ...(onlyVip ? { style: "success" } : {})
        }
      ]);
    }

    inline_keyboard.push(
      [
        { text: `🔞 FSK${formatFilterCountBadge(countFilterCategory(settings, "includedFsk", "excludedFsk"))}`, callback_data: "open_fsk_dash" },
        { text: `🎞️ Genres${formatFilterCountBadge(countFilterCategory(settings, "includedGenres", "excludedGenres"))}`, callback_data: "open_genre_dash" }
      ],
      [
        { text: `🏢 Studios${formatFilterCountBadge(countFilterCategory(settings, "includedStudios", "excludedStudios"))}`, callback_data: "open_studio_dash" },
        { text: `📺 Plattformen${formatFilterCountBadge(countFilterCategory(settings, "includedPlatforms", "excludedPlatforms"))}`, callback_data: "open_platform_dash" }
      ],
      [
        { text: `📅 Epochen${formatFilterCountBadge(countFilterCategory(settings, "includedEras", "excludedEras"))}`, callback_data: "open_era_dash" }
      ]
    );

    if (totalActiveCount > 0 || showUnreleased) {
      inline_keyboard.push([
        { text: `🔄 Alle Filter zurücksetzen (${totalActiveCount})`, callback_data: "reset_filt_all" }
      ]);
    }

    const retBtn = await getFilterReturnButton(env, chatId, returnContext === "search");
    if (retBtn) inline_keyboard.push(retBtn);

    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  async function showFskDashboard(env, chatId, messageId = null, fromSearch = false) {
    const { sendMessage, editMessageText, deleteMessage } = tgApi(env);
    const settings = await getUserSettings(env, chatId);
    const sepV2 = escapeMdV2(SEP);

    const text =
      `🔞 *${escapeMdV2("FSK-FILTER (MINI-APP 3-STUFEN-LOGIK)")}*\n` +
      `${sepV2}\n` +
      `${escapeMdV2("Tippe mehrfach zum Umschalten:")}\n` +
      `⚪ ${escapeMdV2("= Alle (Standard)")}\n` +
      `🟢 ${escapeMdV2("= Nur diese FSK-Stufe (Include)")}\n` +
      `❌ ${escapeMdV2("= Diese FSK-Stufe sperren (Exclude)")}`;

    const keyboard = [];
    for (let i = 0; i < FSK_OPTIONS.length; i += 2) {
      const row = [];
      for (const fsk of FSK_OPTIONS.slice(i, i + 2)) {
        const isInc = (settings.includedFsk || []).includes(fsk);
        const isExc = (settings.excludedFsk || []).includes(fsk);
        const icon = isInc ? "🟢" : isExc ? "❌" : "⚪";
        const label = formatFskCompact(fsk);
        row.push({
          text: `${icon} ${label}`,
          callback_data: `toggle_fsk_${fsk}`,
          ...(isInc ? { style: "success" } : isExc ? { style: "danger" } : {})
        });
      }
      keyboard.push(row);
    }

    if ((settings.includedFsk?.length || 0) + (settings.excludedFsk?.length || 0) > 0) {
      keyboard.push([{ text: "🔄 FSK-Filter zurücksetzen", callback_data: "reset_filt_fsk" }]);
    }

    const retBtn = await getFilterReturnButton(env, chatId, fromSearch);
    if (retBtn) keyboard.push(retBtn);

    keyboard.push([{ text: "⚙️ Filter-Übersicht", callback_data: "settings_menu" }]);
    keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard: keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  async function showGenreDashboard(env, chatId, messageId = null, fromSearch = false) {
    const { sendMessage, editMessageText, deleteMessage } = tgApi(env);
    const settings = await getUserSettings(env, chatId);
    const allGenres = Array.from(new Set([...Object.keys(MOVIE_GENRES), ...Object.keys(SERIES_GENRES)]));
    const sepV2 = escapeMdV2(SEP);

    const text =
      `🎞️ *${escapeMdV2("GENRE-FILTER (INCLUDE / EXCLUDE)")}*\n` +
      `${sepV2}\n` +
      `${escapeMdV2("Tippe mehrfach zum Umschalten:")}\n` +
      `⚪ ${escapeMdV2("= Alle (Standard)")}\n` +
      `🟢 *Include* ${escapeMdV2("(Nur gewählte Genres)")}\n` +
      `❌ *Exclude* ${escapeMdV2("(Genre ausschließen)")}`;

    const keyboard = [];
    for (let i = 0; i < allGenres.length; i += 2) {
      const row = [];
      for (const g of allGenres.slice(i, i + 2)) {
        const isInc = (settings.includedGenres || []).includes(g);
        const isExc = (settings.excludedGenres || []).includes(g);
        const icon = isInc ? "🟢" : isExc ? "❌" : "⚪";
        const emoji = getGenreEmoji(g);
        row.push({
          text: `${icon} ${emoji} ${g}`,
          callback_data: `toggle_genre_${g}`,
          ...(isInc ? { style: "success" } : isExc ? { style: "danger" } : {})
        });
      }
      keyboard.push(row);
    }

    if ((settings.includedGenres?.length || 0) + (settings.excludedGenres?.length || 0) > 0) {
      keyboard.push([{ text: "🔄 Genre-Filter zurücksetzen", callback_data: "reset_filt_genres" }]);
    }

    const retBtn = await getFilterReturnButton(env, chatId, fromSearch);
    if (retBtn) keyboard.push(retBtn);

    keyboard.push([{ text: "⚙️ Filter-Übersicht", callback_data: "settings_menu" }]);
    keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard: keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  async function showStudioDashboard(env, chatId, messageId = null, fromSearch = false) {
    const { sendMessage, editMessageText, deleteMessage } = tgApi(env);
    const settings = await getUserSettings(env, chatId);
    const sepV2 = escapeMdV2(SEP);

    const text =
      `🏢 *${escapeMdV2("FILMSTUDIOS FILTER (INCLUDE / EXCLUDE)")}*\n` +
      `${sepV2}\n` +
      `${escapeMdV2("Tippe mehrfach zum Umschalten:")}\n` +
      `⚪ ${escapeMdV2("= Alle (Standard)")}\n` +
      `🟢 *Include* ${escapeMdV2("(Nur ausgewählte Studios)")}\n` +
      `❌ *Exclude* ${escapeMdV2("(Studio sperren)")}`;

    const keyboard = [];
    for (let i = 0; i < STUDIO_OPTIONS.length; i += 2) {
      const row = [];
      for (const st of STUDIO_OPTIONS.slice(i, i + 2)) {
        const isInc = (settings.includedStudios || []).includes(st.id);
        const isExc = (settings.excludedStudios || []).includes(st.id);
        const icon = isInc ? "🟢" : isExc ? "❌" : "⚪";
        row.push({
          text: `${icon} ${st.icon || st.emoji || "🏢"} ${st.label}`,
          callback_data: `toggle_studio_${st.id}`,
          ...(isInc ? { style: "success" } : isExc ? { style: "danger" } : {})
        });
      }
      keyboard.push(row);
    }

    if ((settings.includedStudios?.length || 0) + (settings.excludedStudios?.length || 0) > 0) {
      keyboard.push([{ text: "🔄 Studio-Filter zurücksetzen", callback_data: "reset_filt_studios" }]);
    }

    const retBtn = await getFilterReturnButton(env, chatId, fromSearch);
    if (retBtn) keyboard.push(retBtn);

    keyboard.push([{ text: "⚙️ Filter-Übersicht", callback_data: "settings_menu" }]);
    keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard: keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  async function showPlatformDashboard(env, chatId, messageId = null, fromSearch = false) {
    const { sendMessage, editMessageText, deleteMessage } = tgApi(env);
    const settings = await getUserSettings(env, chatId);
    const sepV2 = escapeMdV2(SEP);

    const text =
      `📺 *${escapeMdV2("STREAMING-PLATTFORMEN (INCLUDE / EXCLUDE)")}*\n` +
      `${sepV2}\n` +
      `${escapeMdV2("Tippe mehrfach zum Umschalten:")}\n` +
      `⚪ ${escapeMdV2("= Alle (Standard)")}\n` +
      `🟢 *Include* ${escapeMdV2("(Nur auf diesen Plattformen)")}\n` +
      `❌ *Exclude* ${escapeMdV2("(Plattform ausschließen)")}`;

    const keyboard = [];
    for (let i = 0; i < PLATFORM_OPTIONS.length; i += 2) {
      const row = [];
      for (const pl of PLATFORM_OPTIONS.slice(i, i + 2)) {
        const isInc = (settings.includedPlatforms || []).includes(pl.id);
        const isExc = (settings.excludedPlatforms || []).includes(pl.id);
        const icon = isInc ? "🟢" : isExc ? "❌" : "⚪";
        row.push({
          text: `${icon} ${pl.icon || pl.emoji || "📺"} ${pl.label}`,
          callback_data: `toggle_platform_${pl.id}`,
          ...(isInc ? { style: "success" } : isExc ? { style: "danger" } : {})
        });
      }
      keyboard.push(row);
    }

    if ((settings.includedPlatforms?.length || 0) + (settings.excludedPlatforms?.length || 0) > 0) {
      keyboard.push([{ text: "🔄 Plattform-Filter zurücksetzen", callback_data: "reset_filt_platforms" }]);
    }

    const retBtn = await getFilterReturnButton(env, chatId, fromSearch);
    if (retBtn) keyboard.push(retBtn);

    keyboard.push([{ text: "⚙️ Filter-Übersicht", callback_data: "settings_menu" }]);
    keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard: keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  async function showEraDashboard(env, chatId, messageId = null, fromSearch = false) {
    const { sendMessage, editMessageText, deleteMessage } = tgApi(env);
    const settings = await getUserSettings(env, chatId);
    const sepV2 = escapeMdV2(SEP);

    const text =
      `📅 *${escapeMdV2("JAHRE & EPOCHEN FILTER (MINI-APP 3-STUFEN-LOGIK)")}*\n` +
      `${sepV2}\n` +
      `${escapeMdV2("Tippe mehrfach zum Umschalten:")}\n` +
      `⚪ ${escapeMdV2("= Alle (Standard)")}\n` +
      `🟢 *Include* ${escapeMdV2("(Nur diese Epoche)")}\n` +
      `❌ *Exclude* ${escapeMdV2("(Epoche ausblenden)")}`;

    const keyboard = ERA_OPTIONS.map(era => {
      const isInc = (settings.includedEras || []).includes(era.id);
      const isExc = (settings.excludedEras || []).includes(era.id);
      const icon = isInc ? "🟢" : isExc ? "❌" : "⚪";
      return [{
        text: `${icon} ${era.label}`,
        callback_data: `toggle_era_${era.id}`,
        ...(isInc ? { style: "success" } : isExc ? { style: "danger" } : {})
      }];
    });

    if ((settings.includedEras?.length || 0) + (settings.excludedEras?.length || 0) > 0) {
      keyboard.push([{ text: "🔄 Epochen-Filter zurücksetzen", callback_data: "reset_filt_eras" }]);
    }

    const retBtn = await getFilterReturnButton(env, chatId, fromSearch);
    if (retBtn) keyboard.push(retBtn);

    keyboard.push([{ text: "⚙️ Filter-Übersicht", callback_data: "settings_menu" }]);
    keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard: keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // @ANCHOR: GENRE_DISCOVERY
  // ============================================================================
  // FILM / SERIE EMPFEHLEN: ZWISCHENOPTION MIT ENTDECKER-LISTEN & GENRE-HUB (MarkdownV2)
  // ============================================================================
  async function showGenres(env, chatId, typeCode = "m", messageId = null) {
    const { sendMessage, editMessageText, deleteMessage } = tgApi(env);
    const isMovie = typeCode === "m";
    const typeText = isMovie ? `🎬 *${escapeMdV2("FILME ENTDECKEN & GENRES")}*` : `📺 *${escapeMdV2("SERIEN ENTDECKEN & GENRES")}*`;
    const genresObj = isMovie ? MOVIE_GENRES : SERIES_GENRES;
    const settings = await getUserSettings(env, chatId);
    const sepV2 = escapeMdV2(SEP);

    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "genres_hub", typeCode });

    const activeFilterCount =
      (settings.includedFsk?.length || 0) + (settings.excludedFsk?.length || 0) +
      (settings.includedGenres?.length || 0) + (settings.excludedGenres?.length || 0) +
      (settings.includedEras?.length || 0) + (settings.excludedEras?.length || 0) +
      (settings.includedStudios?.length || 0) + (settings.excludedStudios?.length || 0) +
      (settings.includedPlatforms?.length || 0) + (settings.excludedPlatforms?.length || 0);
    const filterStatusLine = activeFilterCount > 0 && settings.filtersActive !== false
      ? `🛡️ *Aktive Filter:* ${escapeMdV2(`${activeFilterCount} gesetzt (synchron mit Mini-App)`)}\n`
      : "";

    const text =
      `${typeText}\n` +
      filterStatusLine +
      `${sepV2}\n` +
      `🎞️ *${escapeMdV2("Wähle oben ein Genre")}* ${escapeMdV2("für Zufall & Genre-Listen:")}\n` +
      `✨ *${escapeMdV2("Oder stöbere unten direkt (Alle Genres):")}* ${escapeMdV2("Trending, Beliebt, Top, Geheimtipps, Neuheiten oder Zufall.")}`;

    const inline_keyboard = [];

    // 1. GENRES NACH OBEN (mit passenden Genre-Emojis)
    const entries = Object.entries(genresObj);
    for (let i = 0; i < entries.length; i += 2) {
      const row = [];
      for (const [label, id] of entries.slice(i, i + 2)) {
        const emoji = getGenreEmoji(label);
        row.push({ text: `${emoji} ${label}`, callback_data: `gsel_${typeCode}_${id}` });
      }
      inline_keyboard.push(row);
    }

    // 2. ENTDECKER-BUTTONS (TRENDING, BELIEBT, TOP, GEHEIMTIPPS, NEU, ZUFALL)
    inline_keyboard.push(
      [
        { text: "🔥 Trending", callback_data: `gbrowse_${typeCode}_all_trend_1`, style: "primary" },
        { text: "🌟 Beliebt", callback_data: `gbrowse_${typeCode}_all_pop_1` }
      ],
      [
        { text: "🏆 Top Bewertet", callback_data: `gbrowse_${typeCode}_all_top_1` },
        { text: "💎 Geheimtipps", callback_data: `gbrowse_${typeCode}_all_gems_1` }
      ],
      [
        { text: isMovie ? "🆕 Neu im Kino / Digital" : "🆕 Neue Serien", callback_data: `gbrowse_${typeCode}_all_new_1` },
        { text: isMovie ? "🎲 Zufälliger Film" : "🎲 Zufällige Serie", callback_data: `g_${typeCode}_random_all`, style: "success" }
      ],
      [
        { text: isMovie ? "📺 Zu Serien wechseln" : "🎬 Zu Filmen wechseln", callback_data: isMovie ? "type_s" : "type_m" },
        { text: activeFilterCount > 0 ? `⚙️ Filter (${activeFilterCount})` : "⚙️ Filter", callback_data: "settings_menu" }
      ]
    );

    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) {
      await setActiveMenu(env, chatId, sent.result.message_id);
    }
  }

  // @ANCHOR: COLLECTION_UNIVERSE_DETAILS
  // ============================================================================
  // FILMREIHEN (COLLECTIONS): KLICKBARE TEXTLINKS + SORTIERUNG + ECHTE FSK-FILTERUNG
  // ============================================================================
  async function showCollectionDetails(env, chatId, collectionId, typeCode = "m", originItemId = "", messageId = null, sortOverride = null) {
    const { sendMessage, editMessageText, deleteMessage, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);
    const col = await fetchCollectionDetails(env, collectionId);
    memoryFallback.set(`active_col_${chatId}`, collectionId);

    // Prüfen, ob der Nutzer aus der Merkliste (Wunschliste -> Kollektion) kommt
    let fromWlFolder = null;
    if (typeCode === "wl") {
      fromWlFolder = originItemId || "cat_col";
      memoryFallback.set(`col_from_wl_${chatId}_${collectionId}`, fromWlFolder);
    } else if (originItemId) {
      const originCardCtx = memoryFallback.get(`card_origin_${chatId}_${typeCode}_${originItemId}`);
      if (originCardCtx === "saved" || (originCardCtx && originCardCtx.fromWishlist)) {
        fromWlFolder = (originCardCtx && originCardCtx.wlFolderId) || "cat_col";
        memoryFallback.set(`col_from_wl_${chatId}_${collectionId}`, fromWlFolder);
      } else {
        memoryFallback.delete(`col_from_wl_${chatId}_${collectionId}`);
      }
    } else {
      fromWlFolder = memoryFallback.get(`col_from_wl_${chatId}_${collectionId}`) || null;
    }

    memoryFallback.set(`active_list_ctx_${chatId}`, {
      type: "col",
      mode: "col",
      id: collectionId,
      originType: typeCode,
      originId: originItemId,
      fromWlFolder
    });

    if (!col || !col.parts || col.parts.length === 0) {
      const errText = `⚠️ *${escapeMdV2("Filmreihe konnte nicht von TMDB geladen werden.")}*`;
      const errKb = {
        inline_keyboard: [
          ...(fromWlFolder ? [[{ text: "🔙 💾 Zurück zur Merkliste", callback_data: "wl_back" }]] : []),
          ...(originItemId && typeCode !== "wl" ? [[{ text: "🔙 Zurück zum Titel", callback_data: `sdet_${typeCode}_${originItemId}` }]] : []),
          [{ text: "🍿 Filmreihen stöbern", callback_data: "browse_collections" }],
          buildFooterRow(chatId, true)
        ]
      };
      if (messageId) await editMessageText(chatId, messageId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      else await sendMessage(chatId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      return;
    }

    memoryFallback.set(`col_name_${collectionId}`, col.name);

    const sortKey = `col_sort_${chatId}_${collectionId}`;
    const sortBy = sortOverride || memoryFallback.get(sortKey) || "year_asc";
    memoryFallback.set(sortKey, sortBy);

    const settings = await getUserSettings(env, chatId);
    const savedList = await getSavedList(env, chatId);
    const { visibleItems: rawVisibleParts, isFiltered } = await filterAndSortMediaList(env, col.parts, settings, sortBy);
    const isBotVip = await canSeeBotVipInfo(env, chatId);
    let visibleParts = rawVisibleParts;
    if (isBotVip && typeof attachVipQualitiesToMediaList === "function" && visibleParts.length > 0) {
      try { visibleParts = await attachVipQualitiesToMediaList(env, visibleParts, "m", true); } catch {}
    }
    if (isBotVip && settings.onlyVipStreams) {
      visibleParts = visibleParts.filter(p => Boolean(p?.vipQuality));
    }

    const effectiveColName = isFiltered ? `${col.name} (Filtered)` : col.name;
    const shareColLink = makeBotLink(botUsername, `shcol_${collectionId}`);
    const sepV2 = escapeMdV2(SEP);
    const colOverviewQuote = col.overview ? `${formatMdV2ExpandableQuote(col.overview, 520)}\n` : "";

    let text =
      `🍿 *${escapeMdV2(effectiveColName)}*  •  ${formatMdV2Link("📤", shareColLink, false)}\n` +
      `📊 ${escapeMdV2(`${visibleParts.length} von ${col.parts.length} Filmen sichtbar`)}${fromWlFolder ? ` • 💾 _${escapeMdV2("Aus deiner Merkliste")}_` : ""}\n` +
      colOverviewQuote +
      `${sepV2}\n\n`;

    if (visibleParts.length === 0) {
      text += `⚠️ *${escapeMdV2("Keine Filme entsprechen den aktiven Filtern.")}*\n${escapeMdV2("Passe unten die Filter an, um Filme zu sehen.")}\n\n`;
    } else {
      visibleParts.forEach((part) => {
        const partTitle = (part.title || part.name || "Unbekannt").trim();
        const rawYear = (part.release_date || "").split("-")[0] || "K.A.";
        const vote = part.vote_average ? `${Math.round(part.vote_average * 10) / 10}` : "–";

        memoryFallback.set(`title_cache_m_${part.id}`, `${partTitle} (${rawYear})`);

        const startCode = fromWlFolder
          ? `fcolwl_${collectionId}_${part.id}`
          : `fcol_${collectionId}_${part.id}`;
        const detailLink = makeBotLink(botUsername, startCode, `https://www.themoviedb.org/movie/${part.id}?language=de-DE`);
        const saveLink = makeBotLink(botUsername, `csv_${collectionId}_${part.id}`);
        const whereLink = makeBotLink(botUsername, `ws_m_${part.id}`);

        const isSaved = savedList.some(i => String(i.tmdbId) === String(part.id) && i.contentType !== "episode");
        const saveIconText = isSaved ? "💾 In Merkliste" : "💾 Speichern";

        const gNames = (part.genre_ids || []).slice(0, 2).map(id => ALL_GENRE_ID_TO_NAME[id]).filter(Boolean).join(", ") || "Film";
        const fskBadge = part.fsk ? ` • 🔞 ${formatFskCompact(part.fsk)}` : "";
        const vipBadge = part.vipQuality ? ` • ★ ${part.vipQuality}` : "";

        text +=
          `🎬 ${formatMdV2Link(partTitle, detailLink, true)} ${escapeMdV2(`(${rawYear}) • ⭐ ${vote}${fskBadge}${vipBadge}`)}\n` +
          `🎞️ ${escapeMdV2(gNames)}  •  ${formatMdV2Link(saveIconText, saveLink, false)}  •  ${formatMdV2Link("🔍", whereLink, false)}\n\n`;
      });
    }

    const inline_keyboard = [
      buildSortRow(sortBy, `csort_${collectionId}`),
      ...buildQuickFilterRows(settings, `col_${collectionId}`)
    ];

    if (visibleParts.length > 0) {
      inline_keyboard.push([
        { text: `💾 Alle ${visibleParts.length} sichtbaren speichern`, callback_data: `saveall_col_${collectionId}_${typeCode}_${originItemId}`, style: "success" },
        { text: "📤 Reihe teilen", switch_inline_query: `share_col_${collectionId}`, style: "primary" }
      ]);
    }

    const effectiveColWebAppBase = String(env.WEBAPP_URL || env.WEBHOOK_URL || "https://teleport.sonhartmann-1997.workers.dev/").replace(/\/$/, "");
    if (effectiveColWebAppBase && !isGroupOrChannelChat(chatId)) {
      const signedColUrl = await buildSignedWebAppUrl(env, effectiveColWebAppBase, chatId, { openCol: collectionId });
      inline_keyboard.push([
        { text: "🍿 Reihe in Mini-App öffnen", web_app: { url: signedColUrl } }
      ]);
    }

    const navRow = [];
    if (fromWlFolder) {
      navRow.push({ text: "🔙 💾 Zurück zur Merkliste", callback_data: "wl_back" });
      if (originItemId && typeCode !== "wl") {
        navRow.push({ text: "🔙 Zurück zum Film", callback_data: `sdet_${typeCode}_${originItemId}` });
      } else {
        navRow.push({ text: "🍿 Mehr Filmreihen", callback_data: "browse_collections" });
      }
    } else {
      if (originItemId) {
        navRow.push({ text: "🔙 Zurück zum Film", callback_data: `sdet_${typeCode}_${originItemId}` });
      } else {
        navRow.push({ text: "🍿 Mehr Filmreihen", callback_data: "browse_collections" });
      }
      navRow.push({ text: "💾 Merkliste", callback_data: "show_saved" });
    }
    inline_keyboard.push(navRow);
    inline_keyboard.push(buildFooterRow(chatId, true));

    const colPosterUrl = col.posterUrl
      || resolvePosterUrl(col.poster_path || col.backdrop_path || visibleParts[0]?.poster_path || col.parts?.[0]?.poster_path || "", "w780", "")
      || "";
    const markup = colPosterUrl
      ? {
          parse_mode: "MarkdownV2",
          reply_markup: { inline_keyboard },
          link_preview_options: {
            is_disabled: false,
            url: colPosterUrl,
            prefer_large_media: true,
            show_above_text: true
          }
        }
      : {
          parse_mode: "MarkdownV2",
          reply_markup: { inline_keyboard },
          link_preview_options: { is_disabled: true }
        };

    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // ============================================================================
  // FILMUNIVERSUM DETAILANSICHT (4.096-Zeichen MarkdownV2 + 10 Titel/Seite + VIP-Marker)
  // ============================================================================
  async function showUniverseDetails(env, chatId, universeId, page = 1, messageId = null, sortOverride = null, fromWlOverride = null) {
    const { sendMessage, editMessageText, deleteMessage, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);
    const uni = await fetchUniverseDetails(env, universeId);

    if (fromWlOverride !== null) {
      if (fromWlOverride) memoryFallback.set(`uni_from_wl_${chatId}_${universeId}`, fromWlOverride);
      else memoryFallback.delete(`uni_from_wl_${chatId}_${universeId}`);
    }
    const fromWlFolder = memoryFallback.get(`uni_from_wl_${chatId}_${universeId}`) || null;

    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "uni", mode: "uni", id: universeId, page, fromWlFolder });

    if (!uni || !uni.parts || uni.parts.length === 0) {
      const errText = `⚠️ *${escapeMdV2("Filmuniversum konnte nicht geladen werden.")}*`;
      const errKb = {
        inline_keyboard: [
          ...(fromWlFolder ? [[{ text: "🔙 💾 Zurück zur Merkliste", callback_data: "wl_back" }]] : []),
          [{ text: "🌌 Zurück zu Filmuniversen", callback_data: "browse_universes" }],
          buildFooterRow(chatId, true)
        ]
      };
      if (messageId) await editMessageText(chatId, messageId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      else await sendMessage(chatId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      return;
    }

    memoryFallback.set(`uni_name_${universeId}`, uni.name);

    const sortKey = `uni_sort_${chatId}_${universeId}`;
    const sortBy = sortOverride || memoryFallback.get(sortKey) || "year_asc";
    memoryFallback.set(sortKey, sortBy);

    const settings = await getUserSettings(env, chatId);
    const savedList = await getSavedList(env, chatId);
    const { visibleItems, isFiltered } = await filterAndSortMediaList(env, uni.parts, settings, sortBy);

    const perPage = 10;
    const totalPages = Math.max(1, Math.ceil(visibleItems.length / perPage));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    let slice = visibleItems.slice((currentPage - 1) * perPage, currentPage * perPage);
    const isBotVip = await canSeeBotVipInfo(env, chatId);
    if (isBotVip && typeof attachVipQualitiesToMediaList === "function" && slice.length > 0) {
      try { slice = await attachVipQualitiesToMediaList(env, slice, "m", true); } catch {}
    }
    if (isBotVip && settings.onlyVipStreams) {
      slice = slice.filter(p => Boolean(p?.vipQuality));
    }

    const effectiveUniName = isFiltered ? `${uni.name} (Filtered)` : uni.name;
    const sepV2 = escapeMdV2(SEP);
    const uniDescQuote = uni.description ? `${formatMdV2ExpandableQuote(uni.description, 320)}\n` : "";

    let text =
      `${uni.icon || "🌌"} *${escapeMdV2(effectiveUniName.toUpperCase())}*\n` +
      `📊 ${escapeMdV2(`${visibleItems.length} von ${uni.parts.length} Filmen • 📄 Seite ${currentPage}/${totalPages}`)}${fromWlFolder ? ` • 💾 _${escapeMdV2("Aus deiner Merkliste")}_` : ""}\n` +
      uniDescQuote +
      `${sepV2}\n\n`;

    if (slice.length === 0) {
      text += `⚠️ *${escapeMdV2("Keine Filme entsprechen den aktiven Filtern.")}*\n${escapeMdV2("Passe unten die Filter an, um Filme zu sehen.")}\n\n`;
    } else {
      slice.forEach((part) => {
        const partTitle = (part.title || part.name || "Unbekannt").trim();
        const rawYear = (part.release_date || "").split("-")[0] || "K.A.";
        const vote = part.vote_average ? `${Math.round(part.vote_average * 10) / 10}` : "–";

        memoryFallback.set(`title_cache_m_${part.id}`, `${partTitle} (${rawYear})`);

        const startCode = fromWlFolder
          ? `funiwl_${universeId}_${currentPage}_${part.id}`
          : `funi_${universeId}_${currentPage}_${part.id}`;
        const detailLink = makeBotLink(botUsername, startCode, `https://www.themoviedb.org/movie/${part.id}?language=de-DE`);
        const saveLink = makeBotLink(botUsername, `qsv_m_${part.id}`);
        const whereLink = makeBotLink(botUsername, `ws_m_${part.id}`);

        const isSaved = savedList.some(i => String(i.tmdbId) === String(part.id) && i.contentType !== "episode");
        const saveIconText = isSaved ? "💾 In Merkliste" : "💾 Speichern";
        const gNames = (part.genre_ids || []).slice(0, 2).map(id => ALL_GENRE_ID_TO_NAME[id]).filter(Boolean).join(", ") || "Film";
        const fskBadge = part.fsk ? ` • 🔞 ${formatFskCompact(part.fsk)}` : "";
        const vipBadge = part.vipQuality ? ` • ★ ${part.vipQuality}` : "";

        text +=
          `🎬 ${formatMdV2Link(partTitle, detailLink, true)} ${escapeMdV2(`(${rawYear}) • ⭐ ${vote}${fskBadge}${vipBadge}`)}\n` +
          `🎞️ ${escapeMdV2(gNames)}  •  ${formatMdV2Link(saveIconText, saveLink, false)}  •  ${formatMdV2Link("🔍", whereLink, false)}\n\n`;
      });
    }

    const inline_keyboard = [];
    inline_keyboard.push(buildSortRow(sortBy, `usort_${universeId}_${currentPage}`));

    inline_keyboard.push(
      buildPaginationRow(currentPage, totalPages, `uni_${universeId}_${currentPage - 1}`, `uni_${universeId}_${currentPage + 1}`)
    );

    inline_keyboard.push(...buildQuickFilterRows(settings, `uni_${universeId}`));

    if (visibleItems.length > 0) {
      inline_keyboard.push([
        { text: `💾 Alle ${visibleItems.length} sichtbaren speichern`, callback_data: `saveall_uni_${universeId}`, style: "success" },
        { text: "📤 Universum teilen", switch_inline_query: `share_uni_${universeId}`, style: "primary" }
      ]);
    }

    const effectiveUniWebAppBase = String(env.WEBAPP_URL || env.WEBHOOK_URL || "https://teleport.sonhartmann-1997.workers.dev/").replace(/\/$/, "");
    if (effectiveUniWebAppBase && !isGroupOrChannelChat(chatId)) {
      const signedUniUrl = await buildSignedWebAppUrl(env, effectiveUniWebAppBase, chatId, { openUni: universeId });
      inline_keyboard.push([
        { text: "🌌 Universum in Mini-App öffnen", web_app: { url: signedUniUrl } }
      ]);
    }

    if (fromWlFolder) {
      inline_keyboard.push([
        { text: "🔙 💾 Zurück zur Merkliste", callback_data: "wl_back" },
        { text: "🌌 Alle Universen", callback_data: "browse_universes" }
      ]);
    } else {
      inline_keyboard.push([
        { text: "🌌 Alle Universen", callback_data: "browse_universes" },
        { text: "💾 Merkliste", callback_data: "show_saved" }
      ]);
    }
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  function formatPersonDepartmentDe(dept) {
    const d = String(dept || "").trim().toLowerCase();
    if (d === "acting") return "🎭 Schauspiel";
    if (d === "directing") return "🎬 Regie";
    if (d === "writing") return "✍️ Drehbuch";
    if (d === "production") return "🎞️ Produktion";
    if (d === "sound" || d === "music") return "🎵 Musik";
    if (d === "camera") return "🎥 Kamera";
    return d ? `👤 ${dept}` : "";
  }

  function formatPersonBirthdayDe(rawDate) {
    const str = String(rawDate || "").trim();
    const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return "";
    const yr = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const dy = parseInt(m[3], 10);
    const now = new Date();
    let age = now.getUTCFullYear() - yr;
    if ((now.getUTCMonth() + 1) < mo || ((now.getUTCMonth() + 1) === mo && now.getUTCDate() < dy)) {
      age -= 1;
    }
    const agePart = (age > 0 && age < 120) ? ` (${age} J.)` : "";
    return `${m[3]}.${m[2]}.${m[1]}${agePart}`;
  }

  function isStrongPersonSearchMatch(rawQuery, person) {
    if (!rawQuery || !person || !person.id || !person.name || !person.profile_path) return false;
    const norm = (s) => String(s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const qNorm = norm(rawQuery);
    const pNorm = norm(person.name);
    if (!qNorm || !pNorm) return false;
    if (qNorm === pNorm) return true;
    const qTokens = qNorm.split(" ").filter(t => t.length >= 2);
    const pTokens = pNorm.split(" ").filter(Boolean);
    if (qTokens.length >= 2 && qTokens.every(qt => pTokens.some(pt => pt === qt || pt.startsWith(qt)))) {
      return true;
    }
    return false;
  }

  // Cast-/Regie-Profilkarte mit HD-Porträtfoto via Bot API link_preview_options (4.096 Zeichen MarkdownV2 + ausklappbare Biografie **>...||)
  async function showPersonActionMenu(env, chatId, personId, typeCode = "m", originItemId = "", messageId = null, searchOriginQuery = "") {
    const { sendMessage, sendPhoto, editMessageText, deleteMessage, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);

    let personName = memoryFallback.get(`person_name_${personId}`) || "";
    let totalCredits = 0;
    const pData = await fetchPersonDetails(env, personId);
    if (pData) {
      if (pData.name) {
        personName = pData.name;
        memoryFallback.set(`person_name_${personId}`, personName);
      }
      totalCredits = (pData.credits || []).length;
    }
    if (!personName) personName = `Person #${personId}`;

    const allCredits = Array.isArray(pData?.credits) ? pData.credits : [];
    const castCount = allCredits.filter(c => !c.credit_role || c.credit_role === "cast" || c.credit_role === "both").length;
    const crewCount = allCredits.filter(c => c.credit_role === "crew" || c.credit_role === "both").length;

    const tgSearchUrl = `tg://search?query=${safeEncodeParam(personName)}`;
    const tmdbPersonUrl = `https://www.themoviedb.org/person/${personId}?language=de-DE`;
    const creditsLink = makeBotLink(botUsername, `pcr_${personId}_1`);
    const sepV2 = escapeMdV2(SEP);
    const deptLabel = formatPersonDepartmentDe(pData?.known_for);
    const birthLabel = formatPersonBirthdayDe(pData?.birthday);
    const birthPlaceShort = String(pData?.place_of_birth || "").split(",").map(s => s.trim()).filter(Boolean).slice(-2).join(", ").slice(0, 64);

    const headerLine = deptLabel
      ? `👤 *${escapeMdV2(personName)}*  •  ${escapeMdV2(deptLabel)}\n`
      : `👤 *${escapeMdV2(personName)}*\n`;

    const metaParts = [];
    if (birthLabel) metaParts.push(`🎂 ${escapeMdV2(birthLabel)}`);
    if (birthPlaceShort) metaParts.push(`📍 ${escapeMdV2(birthPlaceShort)}`);
    const metaLine = metaParts.length > 0 ? `${metaParts.join("  •  ")}\n` : "";

    const roleParts = [];
    if (castCount > 0) roleParts.push(`🎭 ${escapeMdV2(String(castCount))} Schauspiel`);
    if (crewCount > 0) roleParts.push(`🎬 ${escapeMdV2(String(crewCount))} Regie`);
    const roleSummary = roleParts.length > 0 ? `  •  ${roleParts.join("  •  ")}` : "";

    const topCredits = allCredits.slice(0, 5);
    const topWorkLinks = topCredits.map((c) => {
      const cTitle = String(c.title || c.name || "").trim();
      if (!cTitle) return "";
      const cType = c.media_type === "tv" ? "s" : "m";
      const cYear = (c.release_date || c.first_air_date || "").split("-")[0] || "";
      memoryFallback.set(`title_cache_${cType}_${c.id}`, cYear ? `${cTitle} (${cYear})` : cTitle);
      const shortTitle = cTitle.length > 32 ? `${cTitle.slice(0, 31)}…` : cTitle;
      const yearSuffix = cYear ? ` (${cYear})` : "";
      return formatMdV2Link(`${shortTitle}${yearSuffix}`, makeBotLink(botUsername, `sdet_${cType}_${c.id}`), false);
    }).filter(Boolean);
    const topWorksLine = topWorkLinks.length > 0
      ? `⭐ *Bekannt aus:* ${topWorkLinks.join("  •  ")}\n`
      : "";

    const coreTop =
      headerLine +
      metaLine +
      `📋 *Kopieren:* \`${escapeMdV2Code(personName)}\`  •  🎬 *${escapeMdV2(String(totalCredits))} Titel*${roleSummary}\n` +
      topWorksLine;

    const coreBottom =
      `${sepV2}\n` +
      `▸ 🎬 ${formatMdV2Link(`Alle ${totalCredits} Titel im Bot anzeigen`, creditsLink, true)}\n` +
      `▸ 🔎 ${formatMdV2Link("In Telegram suchen", tgSearchUrl, false)}  •  🌐 ${formatMdV2Link("TMDB", tmdbPersonUrl, false)}`;

    const profilePath = String(pData?.profile_path || "").trim();
    const photoCandidates = [];
    if (profilePath) {
      const h632 = resolvePosterUrl(profilePath, "h632");
      const w500 = resolvePosterUrl(profilePath, "w500");
      if (h632) photoCandidates.push(h632);
      if (w500 && w500 !== h632) photoCandidates.push(w500);
    }

    // Volle 4.096-Zeichen-Ausnutzung dank Bot API link_preview_options (Porträtfoto über dem Text!)
    const msgBudget = 3900;
    const baseVisibleLen = estimateMdV2VisibleLength(`${coreTop}${coreBottom}`);
    const bioBudget = Math.min(2200, Math.max(0, msgBudget - baseVisibleLen - 24));
    const bioQuote = (pData?.biography && bioBudget >= 70)
      ? `${formatMdV2ExpandableQuote(pData.biography, bioBudget)}\n`
      : "";

    const text = `${coreTop}${bioQuote}${coreBottom}`;

    const inline_keyboard = [
      [
        { text: `🎬 Alle ${totalCredits} Titel zeigen`, callback_data: `pcred_${personId}_1_${typeCode}_${originItemId}`, style: "primary" },
        { text: `💾 Alle speichern`, callback_data: `saveall_per_${personId}_${typeCode}_${originItemId}`, style: "success" }
      ],
      [
        { text: "🔎 Telegram", url: tgSearchUrl },
        { text: "🌐 TMDB", url: tmdbPersonUrl },
        { text: "📤 Teilen", switch_inline_query: personName }
      ]
    ];

    if (searchOriginQuery) {
      inline_keyboard.push([
        { text: `🔍 Titel-Treffer für "${String(searchOriginQuery).slice(0, 26)}"`, callback_data: "smedia_only" }
      ]);
    }

    const effectivePerWebAppBase = String(env.WEBAPP_URL || env.WEBHOOK_URL || "https://teleport.sonhartmann-1997.workers.dev/").replace(/\/$/, "");
    if (effectivePerWebAppBase && !isGroupOrChannelChat(chatId)) {
      const signedPerUrl = await buildSignedWebAppUrl(env, effectivePerWebAppBase, chatId, { openPerson: personId });
      inline_keyboard.push([
        { text: "🍿 Person in Mini-App öffnen", web_app: { url: signedPerUrl } }
      ]);
    }

    if (originItemId) {
      inline_keyboard.push([{ text: "🔙 Zurück zum Titel", callback_data: `sdet_${typeCode}_${originItemId}` }]);
    } else {
      inline_keyboard.push([{ text: "🔙 Zurück", callback_data: "main_menu" }]);
    }
    inline_keyboard.push(buildFooterRow(chatId, true));

    const primaryPhotoUrl = photoCandidates[0] || "";
    const markup = primaryPhotoUrl
      ? {
          parse_mode: "MarkdownV2",
          reply_markup: { inline_keyboard },
          link_preview_options: {
            is_disabled: false,
            url: primaryPhotoUrl,
            prefer_large_media: true,
            show_above_text: true
          }
        }
      : {
          parse_mode: "MarkdownV2",
          reply_markup: { inline_keyboard },
          link_preview_options: { is_disabled: true }
        };

    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }

    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) {
      await setActiveMenu(env, chatId, sent.result.message_id);
      return;
    }

    if (photoCandidates.length > 0) {
      const shortCaption = `${coreTop}${pData?.biography ? `${formatMdV2ExpandableQuote(pData.biography, 380)}\n` : ""}${coreBottom}`;
      for (const photoUrl of photoCandidates) {
        const sentPhoto = await sendPhoto(chatId, photoUrl, shortCaption, { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard } });
        if (sentPhoto && sentPhoto.result) {
          await setActiveMenu(env, chatId, sentPhoto.result.message_id);
          return;
        }
      }
    }
  }

  // Erweiterte Auswahl für angeklickte Genres (4.096-Zeichen MarkdownV2 + In-Place-Edit)
  async function showGenreActionMenu(env, chatId, genreId, typeCode = "m", originItemId = "", messageId = null) {
    const { sendMessage, editMessageText, deleteMessage } = tgApi(env);

    const isMovie = typeCode === "m";
    const genresObj = isMovie ? MOVIE_GENRES : SERIES_GENRES;
    let genreName = memoryFallback.get(`genre_name_${genreId}`) ||
      Object.entries(genresObj).find(([, id]) => String(id) === String(genreId))?.[0] ||
      ALL_GENRE_ID_TO_NAME[genreId] ||
      `Genre #${genreId}`;
    memoryFallback.set(`genre_name_${genreId}`, genreName);
    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "genre_action", typeCode, genreId, originItemId });

    const typeLabelPlural = isMovie ? "Filme" : "Serien";
    const tgSearchUrl = `tg://search?query=${safeEncodeParam(genreName)}`;
    const tmdbGenreUrl = isMovie
      ? `https://www.themoviedb.org/genre/${genreId}/movie?language=de-DE`
      : `https://www.themoviedb.org/genre/${genreId}/tv?language=de-DE`;
    const sepV2 = escapeMdV2(SEP);

    const text =
      `🎞️ *${escapeMdV2(`GENRE: ${genreName.toUpperCase()}`)}*\n` +
      `📋 *${escapeMdV2("Kopieren (antippen):")}* \`${escapeMdV2Code(genreName)}\`\n` +
      `${sepV2}\n` +
      `${escapeMdV2("Wähle eine Option für")} *${escapeMdV2(`${genreName}-${typeLabelPlural}`)}*:\n` +
      `▸ 🎲 ${escapeMdV2("Zufallstipp im Bot")}\n` +
      `▸ 🔥 ${escapeMdV2("Trending • 🌟 Beliebt • 🆕 Neueste")}\n` +
      `▸ 🏆 ${escapeMdV2("Top Bewertet • 💎 Geheimtipps")}\n` +
      `▸ 🔎 ${formatMdV2Link("In Telegram suchen", tgSearchUrl, false)}  •  🌐 ${formatMdV2Link("TMDB", tmdbGenreUrl, false)}`;

    const inline_keyboard = [
      [{ text: `🎲 Zufalls-${isMovie ? "Film" : "Serie"} (${genreName})`, callback_data: `g_${typeCode}_${genreId}`, style: "primary" }],
      [
        { text: `🔥 Trending`, callback_data: `gbrowse_${typeCode}_${genreId}_trend_1` },
        { text: `🌟 Beliebt`, callback_data: `gbrowse_${typeCode}_${genreId}_pop_1` }
      ],
      [
        { text: `🆕 Neueste`, callback_data: `gbrowse_${typeCode}_${genreId}_new_1` },
        { text: `🏆 Top Bewertet`, callback_data: `gbrowse_${typeCode}_${genreId}_top_1` }
      ],
      [
        { text: `💎 Geheimtipps`, callback_data: `gbrowse_${typeCode}_${genreId}_gems_1` }
      ],
      [
        { text: "🔎 Telegram", url: tgSearchUrl },
        { text: "🌐 TMDB", url: tmdbGenreUrl }
      ]
    ];

    if (originItemId) {
      inline_keyboard.push([
        { text: "🔙 Zurück zum Titel", callback_data: `sdet_${typeCode}_${originItemId}` },
        { text: `🎞️ Alle ${typeLabelPlural}-Genres`, callback_data: `type_${typeCode}` }
      ]);
    } else {
      inline_keyboard.push([{ text: `🔙 Zurück zur Genre-Auswahl`, callback_data: `type_${typeCode}` }]);
    }
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) {
      await setActiveMenu(env, chatId, sent.result.message_id);
    }
  }

  // ============================================================================
  // GENRE- & ENTDECKER-LISTENANSICHT (4.096-Zeichen MarkdownV2 + VIP-Marker)
  // ============================================================================
  async function showGenreBrowseList(env, chatId, typeCode, genreId, mode = "trend", page = 1, messageId = null, sortOverride = null) {
    const { sendMessage, editMessageText, deleteMessage, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);
    const isMovie = typeCode === "m";
    const genresObj = isMovie ? MOVIE_GENRES : SERIES_GENRES;
    const isAllGenres = String(genreId) === "all";
    const genreName = isAllGenres
      ? (isMovie ? "Alle Filme" : "Alle Serien")
      : (memoryFallback.get(`genre_name_${genreId}`) ||
        Object.entries(genresObj).find(([, id]) => String(id) === String(genreId))?.[0] ||
        ALL_GENRE_ID_TO_NAME[genreId] ||
        `Genre #${genreId}`);

    const ctxKey = `${typeCode}_${genreId}_${mode}_${page}`;
    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "gbr", id: ctxKey });

    const sortKey = `gbr_sort_${chatId}_${typeCode}_${genreId}_${mode}`;
    const defaultSort = mode === "new" ? "year_desc" : (mode === "top" || mode === "gems") ? "rating_desc" : "pop_desc";
    const sortBy = sortOverride || memoryFallback.get(sortKey) || defaultSort;
    memoryFallback.set(sortKey, sortBy);

    const settings = await getUserSettings(env, chatId);
    const lookaheadRes = await fetchFilteredDiscoverWithLookahead(env, typeCode, genreId, mode, page, sortBy, settings, 10);
    const savedList = await getSavedList(env, chatId);

    const isBotVip = await canSeeBotVipInfo(env, chatId);
    let visibleItems = (lookaheadRes?.items || []).slice(0, 10);
    if (isBotVip && typeof attachVipQualitiesToMediaList === "function" && visibleItems.length > 0) {
      try { visibleItems = await attachVipQualitiesToMediaList(env, visibleItems, typeCode, true); } catch {}
    }
    if (isBotVip && settings.onlyVipStreams) {
      visibleItems = visibleItems.filter(it => Boolean(it?.vipQuality));
    }
    const totalPages = lookaheadRes?.total_pages || 1;
    const currentPage = lookaheadRes?.current_page || page;

    const modeTitleMap = {
      new: `🆕 *${escapeMdV2(`NEUESTE ${genreName.toUpperCase()}`)}*`,
      trend: `🔥 *${escapeMdV2(`TRENDING ${genreName.toUpperCase()}`)}*`,
      pop: `🌟 *${escapeMdV2(`BELIEBTE ${genreName.toUpperCase()}`)}*`,
      top: `🏆 *${escapeMdV2(`TOP BEWERTET: ${genreName.toUpperCase()}`)}*`,
      gems: `💎 *${escapeMdV2(`GEHEIMTIPPS: ${genreName.toUpperCase()}`)}*`
    };
    const modeTitle = modeTitleMap[mode] || modeTitleMap.trend;
    const sepV2 = escapeMdV2(SEP);

    let text =
      `${modeTitle}\n` +
      `📊 ${escapeMdV2(`${visibleItems.length} Treffer auf Seite ${currentPage}/${totalPages}`)}\n` +
      `${sepV2}\n\n`;

    if (visibleItems.length === 0) {
      text += `⚠️ *${escapeMdV2("Keine Titel auf dieser Seite entsprechen deinen Filtern.")}*\n${escapeMdV2("Passe unten die Filter an oder blättere weiter.")}\n\n`;
    } else {
      visibleItems.slice(0, 10).forEach((item) => {
        const title = (item.title || item.name || "Unbekannt").trim();
        const rawYear = (item.release_date || item.first_air_date || "").split("-")[0] || "K.A.";
        const icon = isMovie ? "🎬" : "📺";
        const vote = item.vote_average ? `${Math.round(item.vote_average * 10) / 10}` : "–";
        const isSaved = savedList.some(i => String(i.tmdbId) === String(item.id) && i.contentType !== "episode");
        const saveLabel = isSaved ? "💾 In Merkliste" : "💾 Speichern";

        memoryFallback.set(`title_cache_${typeCode}_${item.id}`, `${title} (${rawYear})`);

        const detailLink = makeBotLink(botUsername, `sdet_${typeCode}_${item.id}`);
        const saveLink = makeBotLink(botUsername, `qsv_${typeCode}_${item.id}`);
        const whereLink = makeBotLink(botUsername, `ws_${typeCode}_${item.id}`);
        const fskBadge = item.fsk ? ` • 🔞 ${formatFskCompact(item.fsk)}` : "";
        const vipBadge = item.vipQuality ? ` • ★ ${item.vipQuality}` : "";

        text +=
          `${icon} ${formatMdV2Link(title, detailLink, true)} ${escapeMdV2(`(${rawYear}) • ⭐ ${vote}${fskBadge}${vipBadge}`)}\n` +
          `   ${formatMdV2Link(saveLabel, saveLink, false)}  •  ${formatMdV2Link("🔍", whereLink, false)}\n\n`;
      });
    }

    const inline_keyboard = [];
    inline_keyboard.push([
      { text: isMovie ? "🎬 Filme •" : "🎬 Zu Filmen wechseln", callback_data: `gbrowse_m_all_${mode}_1`, ...(isMovie ? { style: "primary" } : {}) },
      { text: !isMovie ? "📺 Serien •" : "📺 Zu Serien wechseln", callback_data: `gbrowse_s_all_${mode}_1`, ...(!isMovie ? { style: "primary" } : {}) }
    ]);
    inline_keyboard.push(buildSortRow(sortBy, `gsort_${typeCode}_${genreId}_${mode}_${currentPage}`));

    inline_keyboard.push(
      buildPaginationRow(
        currentPage,
        totalPages,
        `gbrowse_${typeCode}_${genreId}_${mode}_${currentPage - 1}`,
        `gbrowse_${typeCode}_${genreId}_${mode}_${currentPage + 1}`
      )
    );

    inline_keyboard.push([
      { text: mode === "trend" ? "🔥 Trending •" : "🔥 Trending", callback_data: `gbrowse_${typeCode}_${genreId}_trend_1`, ...(mode === "trend" ? { style: "primary" } : {}) },
      { text: mode === "pop" ? "🌟 Beliebt •" : "🌟 Beliebt", callback_data: `gbrowse_${typeCode}_${genreId}_pop_1`, ...(mode === "pop" ? { style: "primary" } : {}) },
      { text: mode === "new" ? "🆕 Neueste •" : "🆕 Neueste", callback_data: `gbrowse_${typeCode}_${genreId}_new_1`, ...(mode === "new" ? { style: "primary" } : {}) }
    ]);
    inline_keyboard.push([
      { text: mode === "top" ? "🏆 Top •" : "🏆 Top", callback_data: `gbrowse_${typeCode}_${genreId}_top_1`, ...(mode === "top" ? { style: "primary" } : {}) },
      { text: mode === "gems" ? "💎 Geheimtipps •" : "💎 Geheimtipps", callback_data: `gbrowse_${typeCode}_${genreId}_gems_1`, ...(mode === "gems" ? { style: "primary" } : {}) },
      { text: `🎲 Zufall (${isAllGenres ? (isMovie ? "Film" : "Serie") : genreName})`, callback_data: `g_${typeCode}_${isAllGenres ? "random_all" : genreId}`, style: "success" }
    ]);

    inline_keyboard.push(...buildQuickFilterRows(settings, `gbr_${ctxKey}`));
    if (isAllGenres) {
      inline_keyboard.push([{ text: `🔙 Zurück zu ${isMovie ? "Filme" : "Serien"} & Genres`, callback_data: `type_${typeCode}` }]);
    } else {
      inline_keyboard.push([
        { text: `🔙 Genre (${genreName})`, callback_data: `gen_${genreId}_${typeCode}_` },
        { text: `🎞️ Alle Genres`, callback_data: `type_${typeCode}` }
      ]);
    }
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // @ANCHOR: YEAR_DISCOVERY
  // ============================================================================
  // JAHRES-AUSWAHLMENÜ & JAHRES-LISTENANSICHT (4.096-Zeichen MarkdownV2 + VIP-Marker)
  // ============================================================================
  async function showYearActionMenu(env, chatId, year, typeCode = "m", originItemId = "", messageId = null) {
    const { sendMessage, editMessageText, deleteMessage } = tgApi(env);
    const isMovie = typeCode === "m";
    const typeLabelPlural = isMovie ? "Filme" : "Serien";
    const tgSearchUrl = `tg://search?query=${safeEncodeParam(String(year))}`;
    const sepV2 = escapeMdV2(SEP);
    const yearStr = String(year);

    const text =
      `🗓️ *${escapeMdV2(`ERSCHEINUNGSJAHR: ${yearStr}`)}*\n` +
      `📋 *${escapeMdV2("Kopieren (antippen):")}* \`${escapeMdV2Code(yearStr)}\`\n` +
      `${sepV2}\n` +
      `${escapeMdV2("Entdecke")} *${escapeMdV2(`${typeLabelPlural} aus dem Jahr ${yearStr}`)}*:\n` +
      `▸ 🔥 ${escapeMdV2(`Populärste ${typeLabelPlural} ${yearStr}`)}\n` +
      `▸ 🆕 ${escapeMdV2(`Neueste / 🕰️ Älteste aus ${yearStr}`)}\n` +
      `▸ ⭐ ${escapeMdV2(`Bestbewertete ${typeLabelPlural} ${yearStr}`)}\n` +
      `▸ 🎲 ${escapeMdV2(`Zufallstipp aus ${yearStr}`)}\n` +
      `▸ 🔎 ${formatMdV2Link(`In Telegram nach "${yearStr}" suchen`, tgSearchUrl, false)}`;

    const inline_keyboard = [
      [
        { text: `🔥 Populär (${year})`, callback_data: `ybrowse_${typeCode}_${year}_pop_1`, style: "primary" },
        { text: `⭐ Bestbewertet (${year})`, callback_data: `ybrowse_${typeCode}_${year}_top_1` }
      ],
      [
        { text: `🆕 Neueste aus ${year}`, callback_data: `ybrowse_${typeCode}_${year}_new_1` },
        { text: `🕰️ Älteste aus ${year}`, callback_data: `ybrowse_${typeCode}_${year}_old_1` }
      ],
      [
        { text: `🎲 Zufalls-${isMovie ? "Film" : "Serie"} aus ${year}`, callback_data: `yrand_${typeCode}_${year}`, style: "success" }
      ],
      [
        { text: `📺 Wechsel zu ${isMovie ? "Serien" : "Filmen"} (${year})`, callback_data: `ybrowse_${isMovie ? "s" : "m"}_${year}_pop_1` },
        { text: "🔎 Telegram", url: tgSearchUrl }
      ]
    ];

    if (originItemId) {
      inline_keyboard.push([{ text: "🔙 Zurück zum Titel", callback_data: `sdet_${typeCode}_${originItemId}` }]);
    }
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  async function showYearBrowseList(env, chatId, typeCode, year, mode = "pop", page = 1, messageId = null, sortOverride = null) {
    const { sendMessage, editMessageText, deleteMessage, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);
    const isMovie = typeCode === "m";
    const typeLabelPlural = isMovie ? "FILME" : "SERIEN";

    const ctxKey = `${typeCode}_${year}_${mode}_${page}`;
    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "ybr", id: ctxKey });

    const sortKey = `ybr_sort_${chatId}_${typeCode}_${year}_${mode}`;
    const defaultSort = mode === "new" ? "year_desc" : mode === "old" ? "year_asc" : mode === "top" ? "rating_desc" : "pop_desc";
    const sortBy = sortOverride || memoryFallback.get(sortKey) || defaultSort;
    memoryFallback.set(sortKey, sortBy);

    const rawData = await fetchYearBrowsePage(env, typeCode, year, mode, page);
    const settings = await getUserSettings(env, chatId);
    const savedList = await getSavedList(env, chatId);

    const rawItems = rawData?.results || [];
    const { visibleItems: rawVisible } = await filterAndSortMediaList(env, rawItems, settings, sortBy);
    const isBotVip = await canSeeBotVipInfo(env, chatId);
    let visibleItems = rawVisible.slice(0, 10);
    if (isBotVip && typeof attachVipQualitiesToMediaList === "function" && visibleItems.length > 0) {
      try { visibleItems = await attachVipQualitiesToMediaList(env, visibleItems, typeCode, true); } catch {}
    }
    if (isBotVip && settings.onlyVipStreams) {
      visibleItems = visibleItems.filter(it => Boolean(it?.vipQuality));
    }
    const totalPages = rawData?.total_pages || 1;
    const currentPage = rawData?.current_page || page;

    const yearStr = String(year);
    const modeHeaderMap = {
      pop: `🔥 *${escapeMdV2(`POPULÄRSTE ${typeLabelPlural} ${yearStr}`)}*`,
      new: `🆕 *${escapeMdV2(`NEUESTE ${typeLabelPlural} AUS ${yearStr}`)}*`,
      old: `🕰️ *${escapeMdV2(`ÄLTESTE ${typeLabelPlural} AUS ${yearStr}`)}*`,
      top: `⭐ *${escapeMdV2(`BESTBEWERTETE ${typeLabelPlural} ${yearStr}`)}*`
    };
    const sepV2 = escapeMdV2(SEP);

    let text =
      `${modeHeaderMap[mode] || modeHeaderMap.pop}\n` +
      `📊 ${escapeMdV2(`${visibleItems.length} Treffer auf Seite ${currentPage}/${totalPages}`)}\n` +
      `${sepV2}\n\n`;

    if (visibleItems.length === 0) {
      text += `⚠️ *${escapeMdV2("Keine Titel auf dieser Seite entsprechen deinen Filtern.")}*\n${escapeMdV2("Passe unten die Filter an oder blättere weiter.")}\n\n`;
    } else {
      visibleItems.forEach((item) => {
        const title = (item.title || item.name || "Unbekannt").trim();
        const rawDate = item.release_date || item.first_air_date || "";
        const rawYear = rawDate.split("-")[0] || yearStr;
        const icon = isMovie ? "🎬" : "📺";
        const vote = item.vote_average ? `${Math.round(item.vote_average * 10) / 10}` : "–";
        const isSaved = savedList.some(i => String(i.tmdbId) === String(item.id) && i.contentType !== "episode");
        const saveLabel = isSaved ? "💾 In Merkliste" : "💾 Speichern";

        memoryFallback.set(`title_cache_${typeCode}_${item.id}`, `${title} (${rawYear})`);

        const detailLink = makeBotLink(botUsername, `sdet_${typeCode}_${item.id}`);
        const saveLink = makeBotLink(botUsername, `qsv_${typeCode}_${item.id}`);
        const whereLink = makeBotLink(botUsername, `ws_${typeCode}_${item.id}`);
        const fskBadge = item.fsk ? ` • 🔞 ${formatFskCompact(item.fsk)}` : "";
        const vipBadge = item.vipQuality ? ` • ★ ${item.vipQuality}` : "";

        text +=
          `${icon} ${formatMdV2Link(title, detailLink, true)} ${escapeMdV2(`(${rawYear}) • ⭐ ${vote}${fskBadge}${vipBadge}`)}\n` +
          `   ${formatMdV2Link(saveLabel, saveLink, false)}  •  ${formatMdV2Link("🔍", whereLink, false)}\n\n`;
      });
    }

    const inline_keyboard = [];
    inline_keyboard.push(buildSortRow(sortBy, `ysort_${typeCode}_${year}_${mode}_${currentPage}`));

    inline_keyboard.push(
      buildPaginationRow(
        currentPage,
        totalPages,
        `ybrowse_${typeCode}_${year}_${mode}_${currentPage - 1}`,
        `ybrowse_${typeCode}_${year}_${mode}_${currentPage + 1}`
      )
    );

    inline_keyboard.push([
      { text: mode === "pop" ? "🔥 Populär •" : "🔥 Populär", callback_data: `ybrowse_${typeCode}_${year}_pop_1`, ...(mode === "pop" ? { style: "primary" } : {}) },
      { text: mode === "new" ? "🆕 Neueste •" : "🆕 Neueste", callback_data: `ybrowse_${typeCode}_${year}_new_1`, ...(mode === "new" ? { style: "primary" } : {}) },
      { text: mode === "old" ? "🕰️ Älteste •" : "🕰️ Älteste", callback_data: `ybrowse_${typeCode}_${year}_old_1`, ...(mode === "old" ? { style: "primary" } : {}) }
    ]);
    inline_keyboard.push([
      { text: mode === "top" ? "⭐ Bestbewertet •" : "⭐ Bestbewertet", callback_data: `ybrowse_${typeCode}_${year}_top_1`, ...(mode === "top" ? { style: "primary" } : {}) },
      { text: `🎲 Zufall (${year})`, callback_data: `yrand_${typeCode}_${year}`, style: "success" }
    ]);

    inline_keyboard.push(...buildQuickFilterRows(settings, `ybr_${ctxKey}`));
    inline_keyboard.push([
      { text: `🔄 Zu ${isMovie ? "Serien" : "Filmen"} (${year})`, callback_data: `ybrowse_${isMovie ? "s" : "m"}_${year}_${mode}_1` }
    ]);
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // @ANCHOR: SERIES_EPISODES
  // ============================================================================
  // SERIEN-EPISODEN-GUIDE (4.096-Zeichen MarkdownV2 + Native Episoden-Detailkarte mit Szenenbild)
  // Speichert ausgewählte Episoden direkt im Serien-Unterordner: 📺 Serien ▸ <Serienname>
  // ============================================================================
  async function showSeriesEpisodes(env, chatId, seriesId, seasonNumber = 1, viewMode = "all", page = 1, messageId = null, flashNotice = "") {
    const { sendMessage, editMessageText, deleteMessage, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);

    const seriesDetails = await fetchSeriesDetails(env, seriesId);
    if (!seriesDetails) {
      const errText = `⚠️ *${escapeMdV2("Seriendetails konnten nicht geladen werden.")}*`;
      const errKb = { inline_keyboard: [buildFooterRow(chatId, true)] };
      if (messageId) await editMessageText(chatId, messageId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      else await sendMessage(chatId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      return;
    }

    const seriesTitle = (seriesDetails.title || "Serie").replace(/\s*\(\d{4}\)$/, "").trim();
    memoryFallback.set(`title_cache_s_${seriesId}`, seriesTitle);

    const seasonsList = Array.isArray(seriesDetails.seasons) && seriesDetails.seasons.length > 0
      ? seriesDetails.seasons
      : [{ season_number: 1, name: "Staffel 1", episode_count: 0 }];

    const validSeasonNums = seasonsList.map(s => s.season_number);
    const activeSeasonNum = validSeasonNums.includes(Number(seasonNumber))
      ? Number(seasonNumber)
      : validSeasonNums[0];

    const savedList = await getSavedList(env, chatId);
    const savedEpisodesForSeries = savedList.filter(
      i => i.contentType === "episode" && String(i.seriesId) === String(seriesId)
    );

    let episodesToDisplay = [];
    let headerSubtitleV2 = "";

    if (viewMode === "fav") {
      episodesToDisplay = savedEpisodesForSeries.map(ep => ({
        id: ep.tmdbId,
        episode_number: ep.episodeNumber || 1,
        season_number: ep.seasonNumber != null ? Number(ep.seasonNumber) : 1,
        name: ep.episodeName || ep.title,
        air_date: ep.year,
        vote_average: null,
        runtime: null,
        _savedUid: ep.uid
      }));
      headerSubtitleV2 = `💾 *${escapeMdV2(`Gespeicherte Episoden (${episodesToDisplay.length})`)}*`;
    } else {
      const seasonData = await fetchSeasonDetails(env, seriesId, activeSeasonNum);
      episodesToDisplay = (seasonData?.episodes || []).map(ep => ({
        ...ep,
        season_number: activeSeasonNum
      }));
      headerSubtitleV2 = `💿 *${escapeMdV2(`Staffel ${activeSeasonNum}`)}* ${escapeMdV2(`(${episodesToDisplay.length} Folgen) • 💾 In Merkliste: ${savedEpisodesForSeries.length}`)}`;
    }

    const perPage = 10;
    const totalPages = Math.max(1, Math.ceil(episodesToDisplay.length / perPage));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const slice = episodesToDisplay.slice((currentPage - 1) * perPage, currentPage * perPage);

    memoryFallback.set(`active_list_ctx_${chatId}`, {
      mode: "ep_list",
      seriesId,
      seasonNumber: activeSeasonNum,
      viewMode,
      page: currentPage
    });

    const sepV2 = escapeMdV2(SEP);
    const seriesFolderLink = makeBotLink(botUsername, `wlo_f_ser_${seriesId}`);
    const cleanFlash = flashNotice ? escapeMdV2(String(flashNotice).replace(/[*_`]/g, "")) : "";

    let text =
      `📺 *${escapeMdV2(`${seriesTitle.toUpperCase()} – EPISODEN`)}*\n` +
      `${headerSubtitleV2} • 📄 ${escapeMdV2(`Seite ${currentPage}/${totalPages}`)}\n` +
      `${sepV2}\n` +
      (cleanFlash ? `${cleanFlash}\n${sepV2}\n` : "") +
      `📂 ${escapeMdV2("Zielordner:")} ${formatMdV2Link(`📺 Serien ▸ ${seriesTitle}`, seriesFolderLink, true)}\n` +
      `💡 _${escapeMdV2("Tippe auf eine Folge für Szenenbild & volle Story oder darunter zum Speichern:")}_\n\n`;

    if (slice.length === 0) {
      if (viewMode === "fav") {
        text += `ℹ️ _${escapeMdV2(`Noch keine Episoden im Unterordner „📺 Serien ▸ ${seriesTitle}“ gespeichert.`)}_\n${escapeMdV2("Tippe in der Staffelansicht unter einer Episode auf „In Serien-Ordner speichern“, um sie dort abzulegen!")}\n\n`;
      } else {
        text += `⚠️ _${escapeMdV2(`Keine Episodendaten für Staffel ${activeSeasonNum} gefunden.`)}_\n\n`;
      }
    } else {
      for (const ep of slice) {
        const sNum = (ep?.season_number !== undefined && ep?.season_number !== null && ep?.season_number !== "")
          ? Number(ep.season_number)
          : activeSeasonNum;
        const eNum = (ep?.episode_number !== undefined && ep?.episode_number !== null && ep?.episode_number !== "")
          ? Number(ep.episode_number)
          : 1;
        const sPad = String(sNum).padStart(2, "0");
        const ePad = String(eNum).padStart(2, "0");
        const codeStr = `S${sPad}E${ePad}`;
        const epName = (ep.name || `Folge ${eNum}`).replace(/^(?:S\d+E\d+\s*[–-]\s*)/i, "").trim();
        const airYear = (ep.air_date || "").split("-")[0] || "";
        const voteStr = ep.vote_average ? ` • ⭐ ${Math.round(ep.vote_average * 10) / 10}` : "";
        const runStr = ep.runtime ? ` • ⏳ ${ep.runtime} Min.` : "";

        const isEpSaved = savedEpisodesForSeries.some(
          saved => Number(saved.seasonNumber) === Number(sNum) && Number(saved.episodeNumber) === Number(eNum)
        );
        const saveEpLink = makeBotLink(botUsername, `epsv_${seriesId}_${sNum}_${eNum}_${currentPage}`);
        const whereEpLink = makeBotLink(botUsername, `wsep_${seriesId}_${sNum}_${eNum}`);
        const epDetailLink = makeBotLink(botUsername, `epdet_${seriesId}_${sNum}_${eNum}_${currentPage}`);
        const statusIcon = isEpSaved ? "✅" : "📖";
        const saveBadge = isEpSaved ? "💾 Im Serien-Ordner (entfernen)" : "💾 In Serien-Ordner speichern";

        memoryFallback.set(`ep_name_${seriesId}_${sNum}_${eNum}`, `${seriesTitle} ${codeStr} - ${epName}`);

        text +=
          `${formatMdV2Link("🔍", whereEpLink, false)} ${statusIcon} ${formatMdV2Link(`${codeStr} – ${epName}`, epDetailLink, true)}${escapeMdV2(`${airYear ? ` (${airYear})` : ""}${voteStr}${runStr}`)}\n` +
          `   └ ${formatMdV2Link(saveBadge, saveEpLink, false)}\n\n`;
      }
    }

    const inline_keyboard = [];

    // Modus-Umschalter: Alle Episoden vs. Gespeicherte Episoden im Serien-Unterordner
    inline_keyboard.push([
      {
        text: viewMode === "all" ? "📋 Alle Episoden •" : "📋 Alle Episoden",
        callback_data: `ep_${seriesId}_${activeSeasonNum}_all_1`,
        ...(viewMode === "all" ? { style: "primary" } : {})
      },
      {
        text: viewMode === "fav" ? `💾 Gespeichert (${savedEpisodesForSeries.length}) •` : `💾 Gespeichert (${savedEpisodesForSeries.length})`,
        callback_data: `ep_${seriesId}_${activeSeasonNum}_fav_1`,
        ...(viewMode === "fav" ? { style: "primary" } : {})
      }
    ]);

    // Staffel-Auswahl (wenn im "all"-Modus und mehrere Staffeln vorhanden)
    if (viewMode === "all" && seasonsList.length > 1) {
      const seasonButtons = [];
      const maxSeasonsShown = 8;
      const curIdx = seasonsList.findIndex(s => s.season_number === activeSeasonNum);
      let startIdx = Math.max(0, curIdx - 3);
      let visibleSeasons = seasonsList.slice(startIdx, startIdx + maxSeasonsShown);
      for (let i = 0; i < visibleSeasons.length; i += 4) {
        const row = visibleSeasons.slice(i, i + 4).map(s => ({
          text: s.season_number === activeSeasonNum ? `💿 S${s.season_number} •` : `S${s.season_number}`,
          callback_data: `ep_${seriesId}_${s.season_number}_all_1`
        }));
        seasonButtons.push(row);
      }
      inline_keyboard.push(...seasonButtons);
    }

    // Einheitliche Seitennavigation mit •
    inline_keyboard.push(
      buildPaginationRow(
        currentPage,
        totalPages,
        `ep_${seriesId}_${activeSeasonNum}_${viewMode}_${currentPage - 1}`,
        `ep_${seriesId}_${activeSeasonNum}_${viewMode}_${currentPage + 1}`
      )
    );

    if (viewMode === "all" && episodesToDisplay.length > 0) {
      inline_keyboard.push([
        { text: `💾 Ganze Staffel ${activeSeasonNum} in „${seriesTitle.slice(0, 18)}" speichern`, callback_data: `epall_${seriesId}_${activeSeasonNum}`, style: "success" }
      ]);
    }

    if (savedEpisodesForSeries.length > 0) {
      inline_keyboard.push([
        { text: `📂 Ordner „📺 ${seriesTitle.slice(0, 20)}" öffnen`, callback_data: `wl_open_f_ser_${seriesId}` }
      ]);
    }

    inline_keyboard.push([
      { text: "🔙 Zurück zur Serie", callback_data: `sdet_s_${seriesId}` },
      { text: "💾 Merkliste", callback_data: "show_saved" }
    ]);
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = {
      parse_mode: "MarkdownV2",
      reply_markup: { inline_keyboard },
      link_preview_options: { is_disabled: true }
    };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // Native 4.096-Zeichen MarkdownV2 Episoden-Detailkarte mit Szenenbild (ersetzt Telegraph!)
  async function showEpisodeDetailCard(env, chatId, seriesId, seasonNumber = 1, episodeNumber = 1, returnPage = 1, messageId = null) {
    const { sendMessage, editMessageText, deleteMessage, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);

    const [seriesDetails, seasonData, savedList] = await Promise.all([
      fetchSeriesDetails(env, seriesId),
      fetchSeasonDetails(env, seriesId, Number(seasonNumber)),
      getSavedList(env, chatId)
    ]);

    if (!seriesDetails) {
      const errText = `⚠️ *${escapeMdV2("Seriendetails konnten nicht geladen werden.")}*`;
      const errKb = { inline_keyboard: [buildFooterRow(chatId, true)] };
      if (messageId) await editMessageText(chatId, messageId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      else await sendMessage(chatId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      return;
    }

    const sNum = Number(seasonNumber);
    const eNum = Number(episodeNumber);
    const episodes = Array.isArray(seasonData?.episodes) ? seasonData.episodes : [];
    const epIdx = episodes.findIndex(e => Number(e.episode_number) === eNum);
    const epObj = epIdx >= 0 ? episodes[epIdx] : { episode_number: eNum, season_number: sNum, name: `Folge ${eNum}` };
    const prevEp = epIdx > 0 ? episodes[epIdx - 1] : null;
    const nextEp = (epIdx >= 0 && epIdx + 1 < episodes.length) ? episodes[epIdx + 1] : null;

    const seriesTitle = (seriesDetails.title || "Serie").replace(/\s*\(\d{4}\)$/, "").trim();
    const sPad = String(sNum).padStart(2, "0");
    const ePad = String(eNum).padStart(2, "0");
    const codeStr = `S${sPad}E${ePad}`;
    const epName = String(epObj.name || `Folge ${eNum}`).replace(/^(?:S\d+E\d+\s*[–-]\s*)/i, "").trim();
    memoryFallback.set(`ep_name_${seriesId}_${sNum}_${eNum}`, `${seriesTitle} ${codeStr} - ${epName}`);

    let airDateLabel = "";
    if (epObj.air_date && /^\d{4}-\d{2}-\d{2}/.test(String(epObj.air_date))) {
      const [y, m, d] = String(epObj.air_date).slice(0, 10).split("-");
      airDateLabel = `${d}.${m}.${y}`;
    } else if (epObj.air_date) {
      airDateLabel = String(epObj.air_date);
    }

    const metaParts = [];
    if (airDateLabel) metaParts.push(`📅 ${escapeMdV2(airDateLabel)}`);
    if (epObj.vote_average) metaParts.push(`⭐ ${escapeMdV2(`${Math.round(epObj.vote_average * 10) / 10}/10`)}`);
    if (epObj.runtime) metaParts.push(`⏳ ${escapeMdV2(`${epObj.runtime} Min.`)}`);

    const isEpSaved = savedList.some(
      i => i.contentType === "episode" && String(i.seriesId) === String(seriesId) &&
        Number(i.seasonNumber) === sNum && Number(i.episodeNumber) === eNum
    );

    let overview = String(epObj.overview || "").trim();
    if (!overview) overview = "Für diese Episode liegt bei TMDB noch keine deutschsprachige Handlung vor.";

    const sepV2 = escapeMdV2(SEP);
    const tmdbEpUrl = `https://www.themoviedb.org/tv/${seriesId}/season/${sNum}/episode/${eNum}?language=de-DE`;
    const whereEpLink = makeBotLink(botUsername, `wsep_${seriesId}_${sNum}_${eNum}`);
    const copyTitle = `${seriesTitle} ${codeStr}`;

    const coreTop =
      `📺 *${escapeMdV2(seriesTitle)}*  •  *${escapeMdV2(codeStr)}*\n` +
      `🎬 *${escapeMdV2(epName)}*\n` +
      (metaParts.length > 0 ? `${metaParts.join("  •  ")}\n` : "") +
      `📋 *Kopieren:* \`${escapeMdV2Code(copyTitle)}\`\n` +
      `${sepV2}\n`;

    const coreBottom =
      `${sepV2}\n` +
      `▸ ${formatMdV2Link("🔍 Wo streamen?", whereEpLink, true)}  •  🌐 ${formatMdV2Link("TMDB Episode", tmdbEpUrl, false)}`;

    const baseLen = estimateMdV2VisibleLength(`${coreTop}${coreBottom}`);
    const overviewBudget = Math.min(2400, Math.max(240, 3900 - baseLen - 24));
    const overviewQuote = `${formatMdV2ExpandableQuote(overview, overviewBudget)}\n`;
    const text = `${coreTop}${overviewQuote}${coreBottom}`;

    const stillUrl = epObj.still_path
      ? resolvePosterUrl(epObj.still_path, "w780")
      : (seriesDetails.backdrop_path
        ? resolvePosterUrl(seriesDetails.backdrop_path, "w780")
        : resolvePosterUrl(seriesDetails.poster_path, "w500"));

    const inline_keyboard = [];
    const navRow = [];
    if (prevEp) {
      const pNum = Number(prevEp.episode_number);
      navRow.push({
        text: `◀ S${sPad}E${String(pNum).padStart(2, "0")}`,
        callback_data: `epdet_${seriesId}_${sNum}_${pNum}_${returnPage}`
      });
    }
    if (nextEp) {
      const nNum = Number(nextEp.episode_number);
      navRow.push({
        text: `S${sPad}E${String(nNum).padStart(2, "0")} ▶`,
        callback_data: `epdet_${seriesId}_${sNum}_${nNum}_${returnPage}`,
        style: "primary"
      });
    }
    if (navRow.length > 0) inline_keyboard.push(navRow);

    inline_keyboard.push([
      {
        text: isEpSaved ? "✅ In Merkliste (entfernen)" : "💾 Folge merken",
        callback_data: `epdetsv_${seriesId}_${sNum}_${eNum}_${returnPage}`,
        style: isEpSaved ? "danger" : "success"
      },
      { text: "🌐 TMDB", url: tmdbEpUrl }
    ]);

    inline_keyboard.push([
      { text: `🔙 Staffel ${sNum} (Übersicht)`, callback_data: `ep_${seriesId}_${sNum}_all_${returnPage}` },
      { text: "📺 Zur Serie", callback_data: `sdet_s_${seriesId}` }
    ]);
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = stillUrl
      ? {
          parse_mode: "MarkdownV2",
          reply_markup: { inline_keyboard },
          link_preview_options: {
            is_disabled: false,
            url: stillUrl,
            prefer_large_media: true,
            show_above_text: true
          }
        }
      : {
          parse_mode: "MarkdownV2",
          reply_markup: { inline_keyboard },
          link_preview_options: { is_disabled: true }
        };

    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // @ANCHOR: PERSON_CREDITS
  // ============================================================================
  // REGIE & SCHAUSPIELER FILMOGRAFIE: 4.096-ZEICHEN MARKDOWNV2 + ROLLEN- & VIP-FILTER
  // ============================================================================
  async function displayPersonCredits(env, chatId, personId, page = 1, typeCode = "m", originItemId = "", messageId = null, sortOverride = null) {
    const { sendMessage, editMessageText, deleteMessage, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);
    const pData = await fetchPersonDetails(env, personId);
    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "per", id: personId });

    if (!pData || !pData.credits || pData.credits.length === 0) {
      const errText = `⚠️ *${escapeMdV2("Keine Filme oder Serien für diese Person gefunden.")}*`;
      const errKb = {
        inline_keyboard: [
          [{ text: "🔙 Zurück zur Auswahl", callback_data: `per_${personId}_${typeCode}_${originItemId}` }],
          buildFooterRow(chatId, true)
        ]
      };
      if (messageId) await editMessageText(chatId, messageId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      else await sendMessage(chatId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      return;
    }

    const sortKey = `per_sort_${chatId}_${personId}`;
    const sortBy = sortOverride || memoryFallback.get(sortKey) || "pop_desc";
    memoryFallback.set(sortKey, sortBy);

    const isBotVip = await canSeeBotVipInfo(env, chatId);
    const roleKey = `per_role_${chatId}_${personId}`;
    const activeRole = memoryFallback.get(roleKey) || "all";
    const vipKey = `per_vip_${chatId}_${personId}`;
    const vipOnly = isBotVip && Boolean(memoryFallback.get(vipKey));

    const settings = await getUserSettings(env, chatId);
    const savedList = await getSavedList(env, chatId);

    // 1. Rollenfilter (Alle / Schauspiel / Regie) anwenden
    const roleFiltered = pData.credits.filter((c) => {
      if (activeRole === "cast") return !c.credit_role || c.credit_role === "cast" || c.credit_role === "both";
      if (activeRole === "crew") return c.credit_role === "crew" || c.credit_role === "both";
      return true;
    });

    // 2. VIP-Katalog-Status NUR für verifizierte TelePort-VIPs anreichern (Zero-Leak für Nicht-VIPs!)
    let enrichedCredits = roleFiltered;
    if (isBotVip && typeof attachVipQualitiesToMediaList === "function") {
      try {
        enrichedCredits = await attachVipQualitiesToMediaList(env, roleFiltered, "m", true);
      } catch {
        enrichedCredits = roleFiltered;
      }
    }
    const vipMatchedCount = isBotVip ? enrichedCredits.filter(c => Boolean(c?.vipQuality)).length : 0;
    const preFilterList = (vipOnly || (isBotVip && settings.onlyVipStreams))
      ? enrichedCredits.filter(c => Boolean(c?.vipQuality))
      : enrichedCredits;

    const { visibleItems, isFiltered } = await filterAndSortMediaList(env, preFilterList, settings, sortBy);

    const perPage = 10;
    const totalPages = Math.max(1, Math.ceil(visibleItems.length / perPage));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const slice = visibleItems.slice((currentPage - 1) * perPage, currentPage * perPage);

    const activeTags = [];
    if (activeRole === "cast") activeTags.push("🎭 Schauspiel");
    else if (activeRole === "crew") activeTags.push("🎬 Regie");
    if (vipOnly) activeTags.push("★ VIP-Katalog");
    if (isFiltered) activeTags.push("Filter aktiv");
    const effectivePersonName = activeTags.length > 0 ? `${pData.name} (${activeTags.join(" • ")})` : pData.name;

    const sepV2 = escapeMdV2(SEP);
    const profileLink = makeBotLink(botUsername, `per_${personId}_${typeCode}_${originItemId}`);

    let text =
      `👤 ${formatMdV2Link(effectivePersonName.toUpperCase(), profileLink, true)}\n` +
      `🎬 *Filmografie:* ${escapeMdV2(`${visibleItems.length} von ${pData.credits.length} Titeln • 📄 Seite ${currentPage}/${totalPages}`)}\n` +
      `${sepV2}\n\n`;

    if (slice.length === 0) {
      text += `⚠️ *${escapeMdV2("Keine Titel entsprechen den aktiven Filtern.")}*\n${escapeMdV2("Passe unten Rolle oder Filter an, um Titel zu sehen.")}\n\n`;
    } else {
      slice.forEach((item) => {
        const title = (item.title || item.name || "Unbekannt").trim();
        const rawYear = (item.release_date || item.first_air_date || "").split("-")[0] || "K.A.";
        const icon = item.media_type === "tv" ? "📺" : "🎬";
        const itemTypeCode = item.media_type === "tv" ? "s" : "m";
        const vote = item.vote_average ? `${Math.round(item.vote_average * 10) / 10}` : "–";
        const isSaved = savedList.some(i => String(i.tmdbId) === String(item.id) && i.contentType !== "episode");

        memoryFallback.set(`title_cache_${itemTypeCode}_${item.id}`, `${title} (${rawYear})`);

        const detailLink = makeBotLink(botUsername, `sdet_${itemTypeCode}_${item.id}`);
        const saveLink = makeBotLink(botUsername, `qsv_${itemTypeCode}_${item.id}`);
        const whereLink = makeBotLink(botUsername, `ws_${itemTypeCode}_${item.id}`);
        const saveLabel = isSaved ? "💾 In Merkliste" : "💾 Speichern";
        const fskRaw = item.fsk ? ` • 🔞 ${formatFskCompact(item.fsk)}` : "";
        const roleTag = item.credit_role === "crew" ? " • 🎬 Regie" : item.credit_role === "both" ? " • 🎭🎬" : "";
        const vipTag = isBotVip && item.vipQuality ? ` • ★ ${item.vipQuality}` : "";

        text +=
          `${icon} ${formatMdV2Link(title, detailLink, true)} ${escapeMdV2(`(${rawYear}) • ⭐ ${vote}${fskRaw}${roleTag}${vipTag}`)}\n` +
          `   ${formatMdV2Link(saveLabel, saveLink, false)}  •  ${formatMdV2Link("🔍", whereLink, false)}\n\n`;
      });
    }

    const inline_keyboard = [];

    // Rollen-Schnellfilter (VIP-Button NUR für echte TelePort-VIPs!)
    const roleFilterRow = [
      {
        text: activeRole === "all" ? "Alle •" : "Alle",
        callback_data: `pfilt_role_${personId}_all_${typeCode}_${originItemId}`,
        ...(activeRole === "all" ? { style: "primary" } : {})
      },
      {
        text: activeRole === "cast" ? "🎭 Schauspiel •" : "🎭 Schauspiel",
        callback_data: `pfilt_role_${personId}_cast_${typeCode}_${originItemId}`,
        ...(activeRole === "cast" ? { style: "primary" } : {})
      },
      {
        text: activeRole === "crew" ? "🎬 Regie •" : "🎬 Regie",
        callback_data: `pfilt_role_${personId}_crew_${typeCode}_${originItemId}`,
        ...(activeRole === "crew" ? { style: "primary" } : {})
      }
    ];
    if (isBotVip) {
      roleFilterRow.push({
        text: vipOnly ? `★ VIP (${vipMatchedCount}) •` : `★ VIP${vipMatchedCount > 0 ? ` (${vipMatchedCount})` : ""}`,
        callback_data: `pfilt_vip_${personId}_${typeCode}_${originItemId}`,
        ...(vipOnly ? { style: "success" } : {})
      });
    }
    inline_keyboard.push(roleFilterRow);

    inline_keyboard.push(buildSortRow(sortBy, `psort_${personId}_${currentPage}`));

    inline_keyboard.push(
      buildPaginationRow(
        currentPage,
        totalPages,
        `pcred_${personId}_${currentPage - 1}_${typeCode}_${originItemId}`,
        `pcred_${personId}_${currentPage + 1}_${typeCode}_${originItemId}`
      )
    );

    inline_keyboard.push(...buildQuickFilterRows(settings, `per_${personId}`));

    inline_keyboard.push([
      { text: `💾 Alle sichtbaren speichern`, callback_data: `saveall_per_${personId}_${typeCode}_${originItemId}`, style: "success" },
      { text: `📸 ${pData.name}`, callback_data: `per_${personId}_${typeCode}_${originItemId}` }
    ]);
    if (originItemId) {
      inline_keyboard.push([{ text: "🔙 Zurück zum ursprünglichen Titel", callback_data: `sdet_${typeCode}_${originItemId}` }]);
    }
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // @ANCHOR: SEARCH_RESULTS
  // ============================================================================
  // SUCHERGEBNISSE: MARKDOWNV2 + CAST-PORTRÄT-ERKENNUNG + SORTIERUNG + FILTER
  // ============================================================================
  async function displaySearchResults(env, chatId, query, page = 1, messageId = null, sortOverride = null, ignoreFiltersOverride = null, forceMediaOnly = false) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
    memoryFallback.delete(`active_col_${chatId}`);
    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "search", query });

    // Validierung: Wenn die Suche zu lang ist -> dezenter Hinweis ohne "max. 150 Zeichen"
    if (String(query || "").length > 150) {
      const errText =
        `⚠️ *${escapeMdV2("SUCHBEGRIFF ZU LANG")}*\n` +
        `${escapeMdV2(SEP)}\n` +
        escapeMdV2("Bitte gib einen kürzeren Filmtitel oder Suchbegriff ein.");
      const errKb = {
        inline_keyboard: [
          [{ text: "🔍 Neue Suche starten", callback_data: "trigger_search" }],
          buildFooterRow(chatId, true)
        ]
      };
      if (messageId) await editMessageText(chatId, messageId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      else await sendMessage(chatId, errText, { parse_mode: "MarkdownV2", reply_markup: errKb });
      return;
    }

    const prevState = await getSearchState(env, chatId);
    const sortBy = sortOverride || prevState?.sortBy || "pop_desc";
    const ignoreFilters = ignoreFiltersOverride !== null
      ? Boolean(ignoreFiltersOverride)
      : (prevState && prevState.query === query ? Boolean(prevState.ignoreFilters) : false);

    const settings = await getUserSettings(env, chatId);
    const searchData = await searchTMDBPage(env, query, settings, page, sortBy, ignoreFilters);
    const botUsername = await getBotUsername(env);
    const savedList = await getSavedList(env, chatId);

    const totalHits = searchData ? searchData.total_results : 0;
    const movieCount = searchData ? searchData.movie_count : 0;
    const seriesCount = searchData ? searchData.series_count : 0;
    const personMatches = Array.isArray(searchData?.personMatches) ? searchData.personMatches : [];

    await saveSearchState(env, chatId, query, page, totalHits, movieCount, seriesCount, sortBy, ignoreFilters);
    await setOriginSession(env, chatId, {
      mode: "search",
      query,
      totalResults: totalHits,
      movieCount,
      seriesCount
    });

    // Direkte Cast-/Regie-Profilkarte mit Porträtfoto, wenn gezielt nach einer Person gesucht wurde!
    if (
      !forceMediaOnly &&
      page === 1 &&
      personMatches.length > 0 &&
      ((!searchData || searchData.results.length === 0) || isStrongPersonSearchMatch(query, personMatches[0]))
    ) {
      const topPerson = personMatches[0];
      const hasMediaHits = Boolean(searchData && searchData.results.length > 0);
      await showPersonActionMenu(
        env,
        chatId,
        topPerson.id,
        "m",
        "",
        messageId,
        hasMediaHits ? query : ""
      );
      return;
    }

    const sepV2 = escapeMdV2(SEP);

    if (!searchData || searchData.results.length === 0) {
      const rewriteHint = searchData?.rewrittenFrom
        ? `\n✨ Korrigiert: _${escapeMdV2(searchData.effectiveQuery)}_`
        : "";

      // Wenn es nur wegen der aktiven Filter keine Treffer gab -> Fragen ob Filter temporär deaktiviert werden sollen!
      if (searchData?.filteredOutBySettings && searchData.rawUnfilteredCount > 0) {
        const hiddenCount = searchData.rawUnfilteredCount;
        const text =
          `🔍 *${escapeMdV2("KEINE TREFFER WEGEN AKTIVER FILTER")}*\n` +
          `Begriff: *${escapeMdV2(`"${query}"`)}*${rewriteHint}\n` +
          `${sepV2}\n` +
          `🛡️ ${escapeMdV2("Für diese Suche wurden")} *${escapeMdV2(`${hiddenCount} Filme/Serien`)}* ${escapeMdV2("gefunden, die jedoch durch deine aktiven Filter (FSK, Genres oder Jahre) ausgeblendet wurden.")}\n\n` +
          `❓ *${escapeMdV2("Möchtest du die Filter temporär deaktivieren, um alle Filme & Serien für diese Suche anzuzeigen?")}*`;
        const keyboard = {
          inline_keyboard: [
            [
              {
                text: `🔓 Filter temporär deaktivieren (Alle ${hiddenCount} zeigen)`,
                callback_data: "search_temp_nofilter"
              }
            ],
            [
              { text: "🔄 Neu versuchen", callback_data: "retry_last_search" },
              { text: "🔍 Neue Suche", callback_data: "trigger_search" }
            ],
            ...buildQuickFilterRows(settings, "search"),
            buildFooterRow(chatId, true)
          ]
        };
        if (messageId) {
          await editMessageText(chatId, messageId, text, { parse_mode: "MarkdownV2", reply_markup: keyboard });
          await setActiveMenu(env, chatId, messageId);
        } else {
          const sent = await sendMessage(chatId, text, { parse_mode: "MarkdownV2", reply_markup: keyboard });
          if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
        }
        return;
      }

      const text =
        `🔍 *${escapeMdV2("KEINE TREFFER GEFUNDEN")}*\n` +
        `Begriff: *${escapeMdV2(`"${query}"`)}*${rewriteHint}\n` +
        `${sepV2}\n` +
        `💡 ${escapeMdV2("Starte eine neue Suche oder passe unten die Filter an.")}`;
      const keyboard = {
        inline_keyboard: [
          [
            { text: "🔄 Neu versuchen", callback_data: "retry_last_search" },
            { text: "🔍 Neue Suche", callback_data: "trigger_search" }
          ],
          ...buildQuickFilterRows(settings, "search"),
          buildFooterRow(chatId, true)
        ]
      };
      if (messageId) {
        await editMessageText(chatId, messageId, text, { parse_mode: "MarkdownV2", reply_markup: keyboard });
        await setActiveMenu(env, chatId, messageId);
      } else {
        const sent = await sendMessage(chatId, text, { parse_mode: "MarkdownV2", reply_markup: keyboard });
        if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
      }
      return;
    }

    let text = `🔍 *${escapeMdV2(`SUCHE: "${query.toUpperCase()}"`)}*\n`;
    if (searchData.rewrittenFrom) {
      text += `✨ *Synonym:* _${escapeMdV2(`${searchData.rewrittenFrom} ➔ ${searchData.effectiveQuery}`)}_\n`;
    }
    if (ignoreFilters) {
      text += `🔓 _${escapeMdV2("Filter für diese Suche temporär deaktiviert")}_\n`;
    }
    text +=
      `📊 *Treffer:* ${escapeMdV2(`${searchData.total_results} (🎬 ${movieCount} • 📺 ${seriesCount}) • 📄 ${searchData.current_page}/${searchData.total_pages}`)}\n` +
      `${sepV2}\n\n`;

    if (page === 1 && personMatches.length > 0) {
      const personLinks = personMatches.slice(0, 3).map((pm) => {
        const pLink = makeBotLink(botUsername, `per_${pm.id}_m_`);
        const icon = pm.profile_path ? "📸 " : "👤 ";
        return formatMdV2Link(`${icon}${pm.name}`, pLink, true);
      });
      text += `🎭 *Personen & Cast:* ${personLinks.join("  •  ")}\n\n`;
    }

    const isBotVip = await canSeeBotVipInfo(env, chatId);
    let searchItems = searchData.results;
    if (isBotVip && typeof attachVipQualitiesToMediaList === "function" && searchItems.length > 0) {
      try { searchItems = await attachVipQualitiesToMediaList(env, searchItems, "m", true); } catch {}
    }

    searchItems.forEach((item) => {
      const title = (item.title || item.name || "Unbekannt").trim();
      const rawYear = (item.release_date || item.first_air_date || "").split("-")[0] || "K.A.";
      const icon = item.media_type === "tv" ? "📺" : "🎬";
      const itemTypeCode = item.media_type === "tv" ? "s" : "m";
      const vote = item.vote_average ? `${Math.round(item.vote_average * 10) / 10}` : "–";

      memoryFallback.set(`title_cache_${itemTypeCode}_${item.id}`, `${title} (${rawYear})`);

      const detailLink = makeBotLink(botUsername, `sdet_${itemTypeCode}_${item.id}`);
      const saveLink = makeBotLink(botUsername, `qsv_${itemTypeCode}_${item.id}`);
      const whereLink = makeBotLink(botUsername, `ws_${itemTypeCode}_${item.id}`);

      const isSaved = savedList.some(i => String(i.tmdbId) === String(item.id) && i.contentType !== "episode");
      const saveIcon = isSaved ? "💾 In Merkliste" : "💾";
      const gNames = (item.genre_ids || []).slice(0, 2).map(id => ALL_GENRE_ID_TO_NAME[id]).filter(Boolean).join(", ") || (item.media_type === "tv" ? "Serie" : "Film");
      const vipBadge = isBotVip && item.vipQuality ? ` • ★ ${item.vipQuality}` : "";

      text +=
        `${icon} ${formatMdV2Link(title, detailLink, true)} ${escapeMdV2(`(${rawYear}) • ⭐ ${vote}${vipBadge}`)}\n` +
        `   🎞️ ${escapeMdV2(gNames)}  •  ${formatMdV2Link(saveIcon, saveLink, false)}  •  ${formatMdV2Link("🔍", whereLink, false)}\n\n`;
    });

    // Kompakte Steuerleiste (optional Cast-Porträt-Buttons, Sortierung, Seitennavigation, Filter)
    const inline_keyboard = [];
    if (page === 1 && personMatches.length > 0) {
      const personBtns = personMatches.slice(0, 2).map((pm) => ({
        text: `${pm.profile_path ? "📸 " : "👤 "}${pm.name.slice(0, 24)}`,
        callback_data: `per_${pm.id}_m_`
      }));
      inline_keyboard.push(personBtns);
    }
    inline_keyboard.push(buildSortRow(sortBy, "ssort"));

    inline_keyboard.push(
      buildPaginationRow(
        searchData.current_page,
        searchData.total_pages,
        `spg_p_${searchData.current_page - 1}`,
        `spg_n_${searchData.current_page + 1}`
      )
    );

    if (ignoreFilters) {
      inline_keyboard.push([{ text: "🔒 Filter für Suche wieder aktivieren", callback_data: "search_reenable_filter" }]);
    }

    inline_keyboard.push([{ text: "🔍 Neue Suche", callback_data: "trigger_search" }]);
    inline_keyboard.push(...buildQuickFilterRows(settings, "search"));
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard }, disable_web_page_preview: true };
    if (messageId) {
      await editMessageText(chatId, messageId, text, markup);
      await setActiveMenu(env, chatId, messageId);
    } else {
      let res = await sendMessage(chatId, text, markup);
      if (!res) {
        res = await sendMessage(chatId, stripMdV2ToPlainText(text, 4090), { parse_mode: undefined, reply_markup: { inline_keyboard } });
      }
      if (res && res.result) {
        await setActiveMenu(env, chatId, res.result.message_id);
      }
    }
  }

  // @ANCHOR: FACET_BROWSE_LIST
  // ============================================================================
  // KLICKBARE FACETTEN-ENTDECKUNG (Studio, Streaming-Plattform, Land, FSK)
  // 4.096-Zeichen MarkdownV2 + Mini-App-Filterlogik + VIP-Isolation + Rücksprung
  // ============================================================================
  async function showFacetBrowseList(env, chatId, kind, value, typeCode = "m", page = 1, originItemId = "", messageId = null, sortOverride = null) {
    const { sendMessage, editMessageText, deleteMessage, getBotUsername } = tgApi(env);
    const isMovie = typeCode !== "s";
    const effType = isMovie ? "m" : "s";
    const cleanVal = String(value || "").trim();
    const pageNum = Math.min(Math.max(1, Number(page) || 1), 20);

    let headerIcon = "✨";
    let facetLabel = cleanVal;
    let presetFilterBtn = null;
    if (kind === "studio") {
      headerIcon = "🏢";
      const stOpt = STUDIO_OPTIONS.find(s => s.id === cleanVal || s.companyIds.map(String).includes(cleanVal));
      facetLabel = memoryFallback.get(`studio_name_${cleanVal}`) || stOpt?.label || `Studio #${cleanVal}`;
      if (stOpt) {
        presetFilterBtn = { text: `🟢 "${stOpt.label}" als Filter`, callback_data: `toggle_studio_${stOpt.id}` };
      }
    } else if (kind === "platform") {
      const plOpt = PLATFORM_OPTIONS.find(p => p.id === cleanVal || p.providerIds.map(String).includes(cleanVal));
      headerIcon = plOpt?.icon || "📺";
      facetLabel = memoryFallback.get(`platform_name_${cleanVal}`) || plOpt?.label || `Plattform #${cleanVal}`;
      if (plOpt) {
        presetFilterBtn = { text: `🟢 "${plOpt.shortLabel || plOpt.label}" als Filter`, callback_data: `toggle_platform_${plOpt.id}` };
      }
    } else if (kind === "country") {
      headerIcon = "🌍";
      facetLabel = memoryFallback.get(`country_name_${cleanVal}`) || cleanVal.toUpperCase();
    } else if (kind === "fsk") {
      headerIcon = "🔞";
      const fskLabel = cleanVal === "unk" ? "FSK Keine Angabe" : `FSK ${cleanVal}`;
      facetLabel = formatFskCompact(fskLabel);
      presetFilterBtn = { text: `🔞 ${facetLabel} im FSK-Filter`, callback_data: `toggle_fsk_${fskLabel}` };
    }

    const facCtxId = `${kind}_${cleanVal}_${effType}_${pageNum}_${originItemId || ""}`;
    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "facet", id: facCtxId, label: facetLabel });

    const sortKey = `fac_sort_${chatId}_${kind}_${cleanVal}_${effType}`;
    const sortBy = sortOverride || memoryFallback.get(sortKey) || "pop_desc";
    memoryFallback.set(sortKey, sortBy);

    const [botUsername, settings, savedList, isBotVip] = await Promise.all([
      getBotUsername(env),
      getUserSettings(env, chatId),
      getSavedList(env, chatId),
      canSeeBotVipInfo(env, chatId)
    ]);

    const rawData = await fetchDiscoverByFacet(env, {
      kind,
      value: cleanVal,
      typeCode: effType,
      page: pageNum,
      sortBy,
      userSettings: settings
    });
    const { visibleItems: filteredItems } = await filterAndSortMediaList(env, rawData?.results || [], settings, sortBy, true);
    let visibleItems = filteredItems.slice(0, 10);
    if (isBotVip && typeof attachVipQualitiesToMediaList === "function" && visibleItems.length > 0) {
      try { visibleItems = await attachVipQualitiesToMediaList(env, visibleItems, effType, true); } catch {}
    }
    if (isBotVip && settings.onlyVipStreams) {
      visibleItems = visibleItems.filter(it => Boolean(it?.vipQuality));
    }

    const totalPages = Math.max(1, Number(rawData?.total_pages) || 1);
    const sepV2 = escapeMdV2(SEP);
    const mediaLabel = isMovie ? "Filme" : "Serien";

    let text =
      `${headerIcon} *${escapeMdV2(`${facetLabel.toUpperCase()} (${mediaLabel.toUpperCase()})`)}*\n` +
      `📊 ${escapeMdV2(`${visibleItems.length} Treffer auf Seite ${pageNum}/${totalPages}`)}\n` +
      `${sepV2}\n\n`;

    if (visibleItems.length === 0) {
      text += `⚠️ *${escapeMdV2("Keine passenden Titel auf dieser Seite gefunden.")}*\n${escapeMdV2("Passe unten die Filter an oder wechsle zwischen Filmen & Serien.")}\n\n`;
    } else {
      visibleItems.forEach((item) => {
        const title = (item.title || item.name || "Unbekannt").trim();
        const rawYear = (item.release_date || item.first_air_date || "").split("-")[0] || "K.A.";
        const icon = isMovie ? "🎬" : "📺";
        const vote = item.vote_average ? `${Math.round(item.vote_average * 10) / 10}` : "–";
        const isSaved = savedList.some(i => String(i.tmdbId) === String(item.id) && i.contentType !== "episode");
        const saveLabel = isSaved ? "💾 In Merkliste" : "💾 Speichern";

        memoryFallback.set(`title_cache_${effType}_${item.id}`, `${title} (${rawYear})`);
        memoryFallback.set(`card_origin_${chatId}_${effType}_${item.id}`, {
          mode: "from_facet",
          kind,
          value: cleanVal,
          label: facetLabel,
          typeCode: effType,
          page: pageNum,
          originItemId: originItemId || ""
        });

        const detailLink = makeBotLink(botUsername, `sdet_${effType}_${item.id}`);
        const saveLink = makeBotLink(botUsername, `qsv_${effType}_${item.id}`);
        const whereLink = makeBotLink(botUsername, `ws_${effType}_${item.id}`);
        const fskBadge = item.fsk ? ` • 🔞 ${formatFskCompact(item.fsk)}` : "";
        const vipBadge = isBotVip && item.vipQuality ? ` • ★ ${item.vipQuality}` : "";

        text +=
          `${icon} ${formatMdV2Link(title, detailLink, true)} ${escapeMdV2(`(${rawYear}) • ⭐ ${vote}${fskBadge}${vipBadge}`)}\n` +
          `   ${formatMdV2Link(saveLabel, saveLink, false)}  •  ${formatMdV2Link("🔍", whereLink, false)}\n\n`;
      });
    }

    const inline_keyboard = [];
    inline_keyboard.push([
      {
        text: isMovie ? "🎬 Filme •" : "🎬 Filme",
        callback_data: `facet_${kind}_${cleanVal}_m_1_${originItemId || ""}`,
        ...(isMovie ? { style: "primary" } : {})
      },
      {
        text: !isMovie ? "📺 Serien •" : "📺 Serien",
        callback_data: `facet_${kind}_${cleanVal}_s_1_${originItemId || ""}`,
        ...(!isMovie ? { style: "primary" } : {})
      }
    ]);
    inline_keyboard.push(buildSortRow(sortBy, `fsort_${kind}_${cleanVal}_${effType}_${pageNum}_${originItemId || ""}`));
    inline_keyboard.push(
      buildPaginationRow(
        pageNum,
        totalPages,
        `facet_${kind}_${cleanVal}_${effType}_${pageNum - 1}_${originItemId || ""}`,
        `facet_${kind}_${cleanVal}_${effType}_${pageNum + 1}_${originItemId || ""}`
      )
    );
    if (presetFilterBtn) {
      inline_keyboard.push([presetFilterBtn]);
    }
    inline_keyboard.push(...buildQuickFilterRows(settings, `fac_${facCtxId}`));
    if (originItemId) {
      const originTitle = memoryFallback.get(`title_cache_${effType}_${originItemId}`)
        || memoryFallback.get(`title_cache_m_${originItemId}`)
        || memoryFallback.get(`title_cache_s_${originItemId}`)
        || "Titel";
      const shortOrigin = originTitle.length > 22 ? `${originTitle.slice(0, 21)}…` : originTitle;
      inline_keyboard.push([{ text: `🔙 Zurück zu "${shortOrigin}"`, callback_data: `sdet_${effType}_${originItemId}` }]);
    }
    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { parse_mode: "MarkdownV2", reply_markup: { inline_keyboard }, link_preview_options: { is_disabled: true } };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
      await deleteMessage(chatId, messageId);
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // @ANCHOR: WISHLIST_COCKPIT
  // ============================================================================
  // MERKLISTE: NEUE 6-KATEGORIEN-STRUKTUR & ENTSCHÄRFTE LÖSCH-MÜLLTONNE MIT BESTÄTIGUNG
  // Struktur:
  //   Merkliste ▸
  //     🎬 Filme -> Filme
  //     📺 Serien -> Seriennamen -> Serie & Episoden
  //     🍿 Filmkollektionen -> Filmkollektion-Namen -> Filme & Serien
  //     🌌 Universen -> Universennamen -> Filme & Serien
  //     🎭 Schauspieler -> Filme & Serien
  //     🎬 Regisseure -> Filme & Serien
  // ============================================================================
  async function ensureSeriesFoldersSynced(env, chatId, fullList, folders) {
    let foldersChanged = false;
    let listChanged = false;

    for (const item of fullList) {
      if (item.contentType === "series" && (!item.folderId || item.folderId === "cat_series")) {
        const sId = item.tmdbId;
        const sTitle = (item.title || "Serie").replace(/\s*\(\d{4}\)$/, "").trim();
        let sFolder = folders.find(f => f.type === "series_show" && (String(f.tmdbRefId) === String(sId) || f.name.toLowerCase() === sTitle.toLowerCase()));
        if (!sFolder) {
          sFolder = {
            id: `f_ser_${sId || Date.now().toString(36)}`,
            name: sTitle,
            originalName: sTitle,
            tmdbRefId: sId || null,
            type: "series_show",
            linked: true,
            createdAt: Date.now()
          };
          folders.push(sFolder);
          foldersChanged = true;
        }
        if (item.folderId !== sFolder.id) {
          item.folderId = sFolder.id;
          listChanged = true;
        }
      } else if (item.contentType === "episode" && item.seriesId) {
        const sId = item.seriesId;
        const sTitle = (item.seriesTitle || "Serie").replace(/\s*\(\d{4}\)$/, "").trim();
        let sFolder = folders.find(f => f.type === "series_show" && (String(f.tmdbRefId) === String(sId) || f.name.toLowerCase() === sTitle.toLowerCase()));
        if (!sFolder) {
          sFolder = {
            id: `f_ser_${sId}`,
            name: sTitle,
            originalName: sTitle,
            tmdbRefId: sId,
            type: "series_show",
            linked: true,
            createdAt: Date.now()
          };
          folders.push(sFolder);
          foldersChanged = true;
        }
        if (item.folderId !== sFolder.id) {
          item.folderId = sFolder.id;
          listChanged = true;
        }
      }
    }

    if (foldersChanged) await saveFolders(env, chatId, folders);
    if (listChanged) await saveRawList(env, chatId, fullList);
    return { folders, fullList };
  }
