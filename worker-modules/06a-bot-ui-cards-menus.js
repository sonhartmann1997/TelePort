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

  // @ANCHOR: MAIN_MENU_INFO
  // --- Menü-Ansichten (Sauberes, zeilenumbruchsicheres Design) ---
  async function initialMenu(env, chatId, firstName = "Filmfreund") {
    const { sendMessage } = tgApi(env);
    await clearOriginSession(env, chatId);

    const safeName = escapeMd(firstName);

    const text =
      `🍿 *FILM & SERIEN BOT*\n` +
      `👋 Hallo *${safeName}*!\n` +
      `${SEP}\n` +
      `⚡ *SCHNELLBEFEHLE (f = Film, s = Serie)*\n` +
      `▸ \`/t f\`  •  \`/t s\` – 🔥 Trending (\`/trend\`, \`/trending\`, \`/trnd\`)\n` +
      `▸ \`/p f\`  •  \`/p s\` – 🌟 Populär (\`/pop\`, \`/popular\`, \`/populär\`)\n` +
      `▸ \`/sc f\` •  \`/sc s\` – 💎 Geheimtipps (\`/sec\`, \`/secret\`, \`/geheim\`)\n` +
      `▸ \`/r f\`  •  \`/r s\` – 🎲 Zufall (\`/rand\`, \`/random\`, z. B. \`/r action f\`)\n` +
      `▸ \`/search\` – Direktsuche  •  \`/filter\` – Filter-Cockpit\n` +
      `▸ \`/zurück\` – Schritt zurück  •  \`/restart\` – Neustart\n` +
      `▸ \`/info\` – Alle Befehle & Icons im Überblick`;

    const inline_keyboard = [
      [
        { text: "🎬 Film empfehlen", callback_data: "type_m" },
        { text: "📺 Serie empfehlen", callback_data: "type_s" }
      ],
      [
        { text: "🎲 Zufalls-Tipp (Film & Serie)", callback_data: "g_any_random_all" }
      ],
      [
        { text: "🍿 Filmreihen", callback_data: "browse_collections" },
        { text: "🌌 Filmuniversen", callback_data: "browse_universes" }
      ],
      [
        { text: "🔍 Titel suchen", callback_data: "trigger_search" },
        { text: "💾 Meine Merkliste", callback_data: "show_saved" }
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

    const sent = await sendMessage(chatId, text, { reply_markup: { inline_keyboard } });
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // ============================================================================
  // INFO-POST (/info & /Info): ERKLÄRT ALLE ICONS, BEFEHLE & INLINE-FUNKTIONEN
  // ============================================================================
  async function showBotInfoPost(env, chatId, messageId = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
    const botUsername = (await getBotUsername(env)) || "DeinBotName";

    const text =
      `ℹ️ *BOT-GUIDE: BEFEHLE & SYMBOLE*\n` +
      `${SEP}\n` +
      `⚡ *SCHNELLBEFEHLE FÜR TRENDS, POPULÄR, SECRET & RANDOM*\n` +
      `Nutze \`f\` für *Film* und \`s\` für *Serie*:\n` +
      `▸ 🔥 *Trends:* \`/t f\`, \`/t s\`, \`/trnd f\`, \`/trnd s\`, \`/trend f\`, \`/trend s\`, \`/trending f\`, \`/trending s\`\n` +
      `▸ 🌟 *Populär:* \`/p f\`, \`/p s\`, \`/pop f\`, \`/pop s\`, \`/popular f\`, \`/popular s\`, \`/populär f\`, \`/populär s\`\n` +
      `▸ 💎 *Geheimtipps:* \`/SC f\`, \`/SC s\`, \`/sec f\`, \`/sec s\`, \`/secret f\`, \`/secret s\`, \`/geheim f\`, \`/geheim s\`\n` +
      `▸ 🎲 *Zufall:* \`/r\`, \`/r f\`, \`/r s\`, \`/rand f\`, \`/rand s\`, \`/random f\`, \`/random s\` (auch mit Genre: \`/r action f\`)\n` +
      `${SEP}\n` +
      `💬 *WEITERE CHAT-BEFEHLE*\n` +
      `▸ \`/start\` – Hauptmenü öffnen\n` +
      `▸ \`/zurück\` – Immer einen Schritt zurück\n` +
      `▸ \`/restart\` – Alles bereinigen & neu starten\n` +
      `▸ \`/info\` – Diese Hilfe & Symbol-Legende\n` +
      `▸ \`/search\` _Name_ – Direktsuche (oder einfach losschreiben)\n` +
      `▸ \`/filter\` – FSK, Genres, Studios, Plattformen & Epochen filtern\n` +
      `${SEP}\n` +
      `📢 *INLINE-BEFEHLE (In jedem Chat & Kanal nutzbar)*\n` +
      `Tippe im Eingabefeld eines beliebigen Chats:\n` +
      `▸ \`@${botUsername}\` – Überraschungs-Tipp & Trends\n` +
      `▸ \`@${botUsername} Matrix\` – Direktsuche nach Titel\n` +
      `▸ \`@${botUsername} f\` – Zufällige Filme (inkl. Blind-Tipp)\n` +
      `▸ \`@${botUsername} s\` – Zufällige Serien (inkl. Blind-Tipp)\n` +
      `▸ \`@${botUsername} action f\` – Genre-Vorschläge\n` +
      `${SEP}\n` +
      `🎨 *ALLE ICONS & SYMBOLE ERKLÄRT*\n` +
      `▸ 🔍 *Lupe* – Öffnet das Suchmenü („Wie suchen?": Telegram, TMDB, Bot, Kopieren)\n` +
      `▸ 💾 *Diskette* – In deiner Merkliste speichern (ordnet Filme, Serien, Episoden, Reihen & Personen automatisch zu)\n` +
      `▸ 📤 *Teilen* – Empfehlung direkt mit Cover-Vorschau weiterleiten\n` +
      `▸ ✨ *Ähnliche Titel* – Sucht passende Alternativen zum aktuellen Titel\n` +
      `▸ 📺 *Episoden* – Alle Staffeln & Folgen einer Serie durchstöbern & einzelne Folgen merken\n` +
      `▸ 🗓️ *Jahr antippen* – Beliebte, neueste & bestbewertete Titel aus diesem Erscheinungsjahr entdecken\n` +
      `▸ 🎞️ *Genre antippen* – Zufall, Trending, Beliebt, Neueste & Geheimtipps des Genres\n` +
      `▸ 👤 *Regie / Cast antippen* – Komplette Filmografie im Bot ansehen & speichern\n` +
      `▸ ✏️ / 🗑️ – Ordner umbenennen oder Eintrag/Ordner (mit Sicherheitsabfrage) löschen\n` +
      `▸ ◀️ / ▶️ / \`•\` – Seitennavigation (\`•\` zeigt an, dass der Anfang/das Ende erreicht ist)`;

    const inline_keyboard = [
      [
        { text: "🔥 Trends (Filme)", callback_data: "gbrowse_m_all_trend_1" },
        { text: "🔥 Trends (Serien)", callback_data: "gbrowse_s_all_trend_1" }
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
        { text: "🎲 Zufalls-Tipp", callback_data: "g_any_random_all" },
        { text: "📢 Inline testen", switch_inline_query: "" }
      ],
      buildFooterRow(chatId, true)
    ];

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

  // Erstellt kompakte Filter-Buttons mit Checkmarks (für Suche, Zufall, Filmreihen, Universen, Personen, Genres & Jahre)
  function buildQuickFilterRows(settings, contextPrefix = "") {
    const isFilterOn = settings.filtersActive !== false;
    const fskCount = (settings.excludedFsk || []).length;
    const genreCount = (settings.excludedGenres || []).length;
    const eraCount = (settings.excludedEras || []).length;

    let toggleCb = "toggle_global_filters";
    let fskCb = "open_fsk_dash";
    let genreCb = "open_genre_dash";
    let eraCb = "open_era_dash";

    if (contextPrefix === "search") {
      toggleCb = "sfilt_toggle_global";
      fskCb = "sfilt_open_fsk";
      genreCb = "sfilt_open_genre";
      eraCb = "sfilt_open_era";
    } else if (contextPrefix.startsWith("col_")) {
      const colId = contextPrefix.replace("col_", "");
      toggleCb = `cfilt_tog_${colId}`;
      fskCb = `cfilt_fsk_${colId}`;
      genreCb = `cfilt_gen_${colId}`;
      eraCb = `cfilt_era_${colId}`;
    } else if (contextPrefix.startsWith("uni_")) {
      const uniId = contextPrefix.replace("uni_", "");
      toggleCb = `ufilt_tog_${uniId}`;
      fskCb = `ufilt_fsk_${uniId}`;
      genreCb = `ufilt_gen_${uniId}`;
      eraCb = `ufilt_era_${uniId}`;
    } else if (contextPrefix.startsWith("per_")) {
      const perId = contextPrefix.replace("per_", "");
      toggleCb = `pfilt_tog_${perId}`;
      fskCb = `pfilt_fsk_${perId}`;
      genreCb = `pfilt_gen_${perId}`;
      eraCb = `pfilt_era_${perId}`;
    } else if (contextPrefix.startsWith("gbr_")) {
      const gbrKey = contextPrefix.replace("gbr_", "");
      toggleCb = `gfilt_tog_${gbrKey}`;
      fskCb = `gfilt_fsk_${gbrKey}`;
      genreCb = `gfilt_gen_${gbrKey}`;
      eraCb = `gfilt_era_${gbrKey}`;
    } else if (contextPrefix.startsWith("ybr_")) {
      const ybrKey = contextPrefix.replace("ybr_", "");
      toggleCb = `yfilt_tog_${ybrKey}`;
      fskCb = `yfilt_fsk_${ybrKey}`;
      genreCb = `yfilt_gen_${ybrKey}`;
      eraCb = `yfilt_era_${ybrKey}`;
    }

    return [
      [
        {
          text: isFilterOn ? "✅ Filter: Aktiv" : "⬜ Filter: Aus",
          callback_data: toggleCb
        },
        {
          text: `${fskCount > 0 ? "✅" : "☑️"} FSK (${fskCount > 0 ? fskCount : "Alle"})`,
          callback_data: fskCb
        }
      ],
      [
        {
          text: `${genreCount > 0 ? "✅" : "☑️"} Genres (${genreCount > 0 ? genreCount : "Alle"})`,
          callback_data: genreCb
        },
        {
          text: `${eraCount > 0 ? "✅" : "☑️"} Jahre (${eraCount > 0 ? eraCount : "Alle"})`,
          callback_data: eraCb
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
        return [{ text: "🍿 Filter anwenden & zur Filmreihe", callback_data: `col_${activeCtx.id}_m_` }];
      }
      if (activeCtx.type === "uni") {
        return [{ text: "🌌 Filter anwenden & zum Universum", callback_data: `uni_${activeCtx.id}_1` }];
      }
      if (activeCtx.type === "per") {
        return [{ text: "👤 Filter anwenden & zur Filmografie", callback_data: `pcred_${activeCtx.id}_1_m_` }];
      }
      if (activeCtx.type === "gbr") {
        return [{ text: "🎞️ Filter anwenden & zur Genre-Liste", callback_data: `gbrowse_${activeCtx.id}` }];
      }
      if (activeCtx.type === "ybr") {
        return [{ text: "🗓️ Filter anwenden & zur Jahres-Liste", callback_data: `ybrowse_${activeCtx.id}` }];
      }
    }
    if (activeColId) {
      return [{ text: "🍿 Filter anwenden & zur Filmreihe", callback_data: `col_${activeColId}_m_` }];
    }
    if (fromSearch || (searchState && searchState.query)) {
      const shortQ = searchState?.query ? (searchState.query.length > 18 ? searchState.query.slice(0, 17) + "…" : searchState.query) : "Suche";
      return [{ text: `🔍 Filter anwenden & zur Suche ("${shortQ}")`, callback_data: "back_to_search" }];
    }
    return null;
  }

  async function showSettingsOverview(env, chatId, messageId = null, returnContext = null) {
    const { sendMessage, editMessageText } = tgApi(env);
    const settings = await getUserSettings(env, chatId);

    const incGenresText = (settings.includedGenres || []).join(", ");
    const excGenresText = (settings.excludedGenres || []).join(", ");
    const genresSummary = incGenresText
      ? `🟢 Nur: ${incGenresText}${excGenresText ? ` | ❌ Ohne: ${excGenresText}` : ""}`
      : (excGenresText ? `❌ Ohne: ${excGenresText}` : "Alle erlaubt");

    const excludedFskText = settings.excludedFsk && settings.excludedFsk.length > 0
      ? `❌ Ohne: ${settings.excludedFsk.map(f => formatFskCompact(f)).join(", ")}`
      : "Alle erlaubt";
    const excludedErasText = settings.excludedEras && settings.excludedEras.length > 0
      ? `❌ Ohne: ${settings.excludedEras.map(id => ERA_OPTIONS.find(e => e.id === id)?.label || id).join(", ")}`
      : "Alle erlaubt";
    const incStudiosText = (settings.includedStudios || []).map(id => STUDIO_OPTIONS.find(s => s.id === id)?.label || id).join(", ");
    const excStudiosText = (settings.excludedStudios || []).map(id => STUDIO_OPTIONS.find(s => s.id === id)?.label || id).join(", ");
    const studiosSummary = incStudiosText
      ? `🟢 Nur: ${incStudiosText}${excStudiosText ? ` | ❌ Ohne: ${excStudiosText}` : ""}`
      : (excStudiosText ? `❌ Ohne: ${excStudiosText}` : "Alle erlaubt");

    const incPlatformsText = (settings.includedPlatforms || []).map(id => PLATFORM_OPTIONS.find(p => p.id === id)?.label || id).join(", ");
    const excPlatformsText = (settings.excludedPlatforms || []).map(id => PLATFORM_OPTIONS.find(p => p.id === id)?.label || id).join(", ");
    const platformsSummary = incPlatformsText
      ? `🟢 Nur: ${incPlatformsText}${excPlatformsText ? ` | ❌ Ohne: ${excPlatformsText}` : ""}`
      : (excPlatformsText ? `❌ Ohne: ${excPlatformsText}` : "Alle erlaubt");

    const isFilterActive = settings.filtersActive !== false;
    const filterToggleText = isFilterActive ? "🟢 Filter AKTIV (Umschalten)" : "🔴 Filter INAKTIV (Umschalten)";
    const showUnreleased = Boolean(settings.showUnreleased);
    const unreleasedToggleText = showUnreleased
      ? "🗓️ Unreleased: 🟢 SICHTBAR (Ausblenden)"
      : "🗓️ Unreleased: 🔴 AUSGEBLENDET (Aktivieren)";

    const text =
      `⚙️ *FILTER & EINSTELLUNGEN*\n` +
      `🛡️ *Status:* ${isFilterActive ? "🟢 Aktiviert" : "🔴 Deaktiviert"}\n` +
      `🗓️ *Unveröffentlichte Titel:* ${showUnreleased ? "🟢 Werden angezeigt" : "🔴 Ausgeblendet (Standard)"}\n` +
      `${SEP}\n` +
      `🎛️ *EINGESCHLOSSENE (🟢) & AUSGESCHLOSSENE (❌) FILTER*\n` +
      `🔞 *FSK:* ${escapeMd(excludedFskText)}\n` +
      `🎞️ *Genres:* ${escapeMd(genresSummary)}\n` +
      `📅 *Epochen:* ${escapeMd(excludedErasText)}\n` +
      `🏢 *Filmstudios:* ${escapeMd(studiosSummary)}\n` +
      `📺 *Plattformen:* ${escapeMd(platformsSummary)}`;

    const inline_keyboard = [
      [{ text: filterToggleText, callback_data: "toggle_global_filters" }],
      [{ text: unreleasedToggleText, callback_data: "toggle_unreleased" }],
      [
        { text: "🔞 FSK-Stufen", callback_data: "open_fsk_dash" },
        { text: "🎞️ Genres (🟢/❌)", callback_data: "open_genre_dash" }
      ],
      [
        { text: "🏢 Filmstudios (🟢/❌)", callback_data: "open_studio_dash" },
        { text: "📺 Plattformen (🟢/❌)", callback_data: "open_platform_dash" }
      ],
      [{ text: "📅 Erscheinungsjahre / Epochen", callback_data: "open_era_dash" }]
    ];

    const retBtn = await getFilterReturnButton(env, chatId, returnContext === "search");
    if (retBtn) inline_keyboard.push(retBtn);

    inline_keyboard.push(buildFooterRow(chatId, true));

    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard } });
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
    }
    const sent = await sendMessage(chatId, text, { reply_markup: { inline_keyboard } });
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  async function showFskDashboard(env, chatId, messageId = null, fromSearch = false) {
    const { sendMessage, editMessageText } = tgApi(env);
    const settings = await getUserSettings(env, chatId);

    const text =
      `🔞 *FSK-FILTER COCKPIT*\n` +
      `${SEP}\n` +
      `✅ = Erlaubt  •  ❌ = Gesperrt`;

    const keyboard = FSK_OPTIONS.map(fsk => {
      const isExcluded = (settings.excludedFsk || []).includes(fsk);
      const icon = isExcluded ? "❌" : "✅";
      const label = formatFskCompact(fsk);
      return [{ text: `${icon} ${label}`, callback_data: `toggle_fsk_${fsk}` }];
    });

    const retBtn = await getFilterReturnButton(env, chatId, fromSearch);
    if (retBtn) keyboard.push(retBtn);

    keyboard.push([{ text: "⚙️ Filter-Übersicht", callback_data: "settings_menu" }]);
    keyboard.push(buildFooterRow(chatId, true));

    if (messageId) {
      await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
      await setActiveMenu(env, chatId, messageId);
    } else {
      const sent = await sendMessage(chatId, text, { reply_markup: { inline_keyboard: keyboard } });
      if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
    }
  }

  async function showGenreDashboard(env, chatId, messageId = null, fromSearch = false) {
    const { sendMessage, editMessageText } = tgApi(env);
    const settings = await getUserSettings(env, chatId);
    const allGenres = Array.from(new Set([...Object.keys(MOVIE_GENRES), ...Object.keys(SERIES_GENRES)]));

    const text =
      `🎞️ *GENRE-FILTER COCKPIT (INCLUDE / EXCLUDE)*\n` +
      `${SEP}\n` +
      `Tippe mehrfach zum Umschalten:\n` +
      `⚪ = Alle (Standard)\n` +
      `🟢 = *Include* (Eingeschlossen)\n` +
      `❌ = *Exclude* (Ausgeschlossen / Gesperrt)`;

    const keyboard = [];
    for (let i = 0; i < allGenres.length; i += 2) {
      const row = [];
      for (const g of allGenres.slice(i, i + 2)) {
        const isInc = (settings.includedGenres || []).includes(g);
        const isExc = (settings.excludedGenres || []).includes(g);
        const icon = isInc ? "🟢" : isExc ? "❌" : "⚪";
        const emoji = getGenreEmoji(g);
        row.push({ text: `${icon} ${emoji} ${g}`, callback_data: `toggle_genre_${g}` });
      }
      keyboard.push(row);
    }

    const retBtn = await getFilterReturnButton(env, chatId, fromSearch);
    if (retBtn) keyboard.push(retBtn);

    keyboard.push([{ text: "⚙️ Filter-Übersicht", callback_data: "settings_menu" }]);
    keyboard.push(buildFooterRow(chatId, true));

    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
    }
    const sent = await sendMessage(chatId, text, { reply_markup: { inline_keyboard: keyboard } });
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  async function showStudioDashboard(env, chatId, messageId = null, fromSearch = false) {
    const { sendMessage, editMessageText } = tgApi(env);
    const settings = await getUserSettings(env, chatId);

    const text =
      `🏢 *FILMSTUDIOS FILTER (INCLUDE / EXCLUDE)*\n` +
      `${SEP}\n` +
      `Tippe mehrfach zum Umschalten:\n` +
      `⚪ = Alle (Standard)\n` +
      `🟢 = *Include* (Nur ausgewählte Studios zeigen)\n` +
      `❌ = *Exclude* (Dieses Studio komplett sperren)`;

    const keyboard = [];
    for (let i = 0; i < STUDIO_OPTIONS.length; i += 2) {
      const row = [];
      for (const st of STUDIO_OPTIONS.slice(i, i + 2)) {
        const isInc = (settings.includedStudios || []).includes(st.id);
        const isExc = (settings.excludedStudios || []).includes(st.id);
        const icon = isInc ? "🟢" : isExc ? "❌" : "⚪";
        row.push({ text: `${icon} ${st.icon || st.emoji || "🏢"} ${st.label}`, callback_data: `toggle_studio_${st.id}` });
      }
      keyboard.push(row);
    }

    const retBtn = await getFilterReturnButton(env, chatId, fromSearch);
    if (retBtn) keyboard.push(retBtn);

    keyboard.push([{ text: "⚙️ Filter-Übersicht", callback_data: "settings_menu" }]);
    keyboard.push(buildFooterRow(chatId, true));

    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
    }
    const sent = await sendMessage(chatId, text, { reply_markup: { inline_keyboard: keyboard } });
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  async function showPlatformDashboard(env, chatId, messageId = null, fromSearch = false) {
    const { sendMessage, editMessageText } = tgApi(env);
    const settings = await getUserSettings(env, chatId);

    const text =
      `📺 *STREAMING-PLATTFORMEN (INCLUDE / EXCLUDE)*\n` +
      `${SEP}\n` +
      `Tippe mehrfach zum Umschalten:\n` +
      `⚪ = Alle (Standard)\n` +
      `🟢 = *Include* (Nur auf diesen Plattformen)\n` +
      `❌ = *Exclude* (Plattform ausschließen)`;

    const keyboard = [];
    for (let i = 0; i < PLATFORM_OPTIONS.length; i += 2) {
      const row = [];
      for (const pl of PLATFORM_OPTIONS.slice(i, i + 2)) {
        const isInc = (settings.includedPlatforms || []).includes(pl.id);
        const isExc = (settings.excludedPlatforms || []).includes(pl.id);
        const icon = isInc ? "🟢" : isExc ? "❌" : "⚪";
        row.push({ text: `${icon} ${pl.icon || pl.emoji || "📺"} ${pl.label}`, callback_data: `toggle_platform_${pl.id}` });
      }
      keyboard.push(row);
    }

    const retBtn = await getFilterReturnButton(env, chatId, fromSearch);
    if (retBtn) keyboard.push(retBtn);

    keyboard.push([{ text: "⚙️ Filter-Übersicht", callback_data: "settings_menu" }]);
    keyboard.push(buildFooterRow(chatId, true));

    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
    }
    const sent = await sendMessage(chatId, text, { reply_markup: { inline_keyboard: keyboard } });
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  async function showEraDashboard(env, chatId, messageId = null, fromSearch = false) {
    const { sendMessage, editMessageText } = tgApi(env);
    const settings = await getUserSettings(env, chatId);

    const text =
      `📅 *JAHRE & EPOCHEN FILTER*\n` +
      `${SEP}\n` +
      `✅ = Erlaubt  •  ❌ = Gesperrt`;

    const keyboard = ERA_OPTIONS.map(era => {
      const isExcluded = (settings.excludedEras || []).includes(era.id);
      const icon = isExcluded ? "❌" : "✅";
      return [{ text: `${icon} ${era.label}`, callback_data: `toggle_era_${era.id}` }];
    });

    const retBtn = await getFilterReturnButton(env, chatId, fromSearch);
    if (retBtn) keyboard.push(retBtn);

    keyboard.push([{ text: "⚙️ Filter-Übersicht", callback_data: "settings_menu" }]);
    keyboard.push(buildFooterRow(chatId, true));

    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
    }
    const sent = await sendMessage(chatId, text, { reply_markup: { inline_keyboard: keyboard } });
    if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
  }

  // @ANCHOR: GENRE_DISCOVERY
  // ============================================================================
  // FILM / SERIE EMPFEHLEN: ZWISCHENOPTION MIT ENTDECKER-LISTEN & GENRE-HUB
  // Genres oben, Entdecker-Buttons (Populär, Trending usw.) unten + 60s Auto-Zufall
  // ============================================================================
  async function showGenres(env, chatId, typeCode = "m", messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);
    const isMovie = typeCode === "m";
    const typeText = isMovie ? "🎬 *FILME ENTDECKEN & GENRES*" : "📺 *SERIEN ENTDECKEN & GENRES*";
    const genresObj = isMovie ? MOVIE_GENRES : SERIES_GENRES;

    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "genres_hub", typeCode });

    const text =
      `${typeText}\n` +
      `${SEP}\n` +
      `🎞️ *Wähle oben ein Genre* für Zufall & Genre-Listen:\n\n` +
      `✨ *Oder stöbere unten direkt (Alle Genres):*\n` +
      `Trending, Beliebt, Top Bewertet, Geheimtipps, Neuheiten oder Zufall.\n` +
      `⏳ _Ohne Auswahl öffnet sich nach 60 Sek. automatisch ein Zufalls-Tipp._`;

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

    // 2. ENTDECKER-BUTTONS (TRENDING, BELIEBT, TOP, GEHEIMTIPPS, NEU, ZUFALL) NACH UNTEN
    inline_keyboard.push(
      [
        { text: "🔥 Trending", callback_data: `gbrowse_${typeCode}_all_trend_1` },
        { text: "🌟 Beliebt", callback_data: `gbrowse_${typeCode}_all_pop_1` }
      ],
      [
        { text: "🏆 Top Bewertet", callback_data: `gbrowse_${typeCode}_all_top_1` },
        { text: "💎 Geheimtipps", callback_data: `gbrowse_${typeCode}_all_gems_1` }
      ],
      [
        { text: isMovie ? "🆕 Neu im Kino / Digital" : "🆕 Neue Serien", callback_data: `gbrowse_${typeCode}_all_new_1` },
        { text: isMovie ? "🎲 Zufälliger Film" : "🎲 Zufällige Serie", callback_data: `g_${typeCode}_random_all` }
      ]
    );

    inline_keyboard.push(buildFooterRow(chatId, true));

    const markup = { reply_markup: { inline_keyboard } };
    if (messageId) {
      await editMessageText(chatId, messageId, text, markup);
      await setActiveMenu(env, chatId, messageId);
    } else {
      const sent = await sendMessage(chatId, text, markup);
      if (sent && sent.result) {
        await setActiveMenu(env, chatId, sent.result.message_id);
      }
    }
  }

  // @ANCHOR: COLLECTION_UNIVERSE_DETAILS
  // ============================================================================
  // FILMREIHEN (COLLECTIONS): KLICKBARE TEXTLINKS + SORTIERUNG + ECHTE FSK-FILTERUNG
  // ============================================================================
  async function showCollectionDetails(env, chatId, collectionId, typeCode = "m", originItemId = "", messageId = null, sortOverride = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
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
    } else if (!sortOverride) {
      fromWlFolder = memoryFallback.get(`col_from_wl_${chatId}_${collectionId}`) || null;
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
      const errText = `⚠️ *Filmreihe konnte nicht von TMDB geladen werden.*`;
      const errKb = {
        inline_keyboard: [
          ...(fromWlFolder ? [[{ text: "🔙 💾 Zurück zur Merkliste", callback_data: "wl_back" }]] : []),
          ...(originItemId && typeCode !== "wl" ? [[{ text: "🔙 Zurück zum Titel", callback_data: `sdet_${typeCode}_${originItemId}` }]] : []),
          [{ text: "🍿 Filmreihen stöbern", callback_data: "browse_collections" }],
          buildFooterRow(chatId, true)
        ]
      };
      if (messageId) await editMessageText(chatId, messageId, errText, { reply_markup: errKb });
      else await sendMessage(chatId, errText, { reply_markup: errKb });
      return;
    }

    memoryFallback.set(`col_name_${collectionId}`, col.name);

    const sortKey = `col_sort_${chatId}_${collectionId}`;
    const sortBy = sortOverride || memoryFallback.get(sortKey) || "year_asc";
    memoryFallback.set(sortKey, sortBy);

    const settings = await getUserSettings(env, chatId);
    const savedList = await getSavedList(env, chatId);
    const { visibleItems: visibleParts, isFiltered } = await filterAndSortMediaList(env, col.parts, settings, sortBy);

    // Sobald die Kollektion gefiltert wurde, heißt sie "<Filmkollektionname> (Filtered)"
    const effectiveColName = isFiltered ? `${col.name} (Filtered)` : col.name;
    const shareColLink = makeBotLink(botUsername, `shcol_${collectionId}`);

    let text =
      `🍿 *${escapeMd(effectiveColName)}*  •  [📤](${shareColLink})\n` +
      `📊 ${visibleParts.length} von ${col.parts.length} Filmen sichtbar` +
      (fromWlFolder ? ` • 💾 _Aus deiner Merkliste_` : "") + `\n` +
      `${SEP}\n\n`;

    if (visibleParts.length === 0) {
      text += `⚠️ *Keine Filme entsprechen den aktiven Filtern.*\nPasse unten die Filter an, um Filme zu sehen.\n\n`;
    } else {
      visibleParts.forEach((part) => {
        const partTitle = (part.title || part.name || "Unbekannt").trim();
        const rawYear = (part.release_date || "").split("-")[0] || "K.A.";
        const vote = part.vote_average ? `${Math.round(part.vote_average * 10) / 10}` : "–";

        memoryFallback.set(`title_cache_m_${part.id}`, `${partTitle} (${rawYear})`);

        // fcolwl_ merkt sich zusätzlich, dass der Nutzer ursprünglich von der Merkliste -> Kollektion -> Film kam!
        const startCode = fromWlFolder
          ? `fcolwl_${collectionId}_${part.id}`
          : `fcol_${collectionId}_${part.id}`;
        const detailLink = makeBotLink(botUsername, startCode, `https://www.themoviedb.org/movie/${part.id}?language=de-DE`);
        const saveLink = makeBotLink(botUsername, `csv_${collectionId}_${part.id}`);
        const whereLink = makeBotLink(botUsername, `ws_m_${part.id}`);

        const isSaved = savedList.some(i => String(i.tmdbId) === String(part.id) && i.contentType !== "episode");
        const saveIconText = isSaved ? "💾 In Merkliste" : "💾 Speichern";

        const gNames = (part.genre_ids || []).slice(0, 2).map(id => ALL_GENRE_ID_TO_NAME[id]).filter(Boolean).join(", ") || "Film";
        const fskBadge = part.fsk ? ` • 🔞 ${escapeMd(formatFskCompact(part.fsk))}` : "";

        text +=
          `🎬 *[${escapeMd(partTitle)}](${detailLink})* (${rawYear}) • ⭐ ${vote}${fskBadge}\n` +
          `🎞️ ${escapeMd(gNames)}  •  [${saveIconText}](${saveLink})  •  [🔍](${whereLink})\n\n`;
      });
    }

    const inline_keyboard = [
      buildSortRow(sortBy, `csort_${collectionId}`),
      ...buildQuickFilterRows(settings, `col_${collectionId}`)
    ];

    if (visibleParts.length > 0) {
      inline_keyboard.push([
        { text: `💾 Alle ${visibleParts.length} sichtbaren speichern`, callback_data: `saveall_col_${collectionId}_${typeCode}_${originItemId}` },
        { text: "📤 Reihe teilen", switch_inline_query: `share_col_${collectionId}` }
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
  // FILMUNIVERSUM DETAILANSICHT (mit Sortierung, FSK-Filter & Ordner-Speicherung)
  // ============================================================================
  async function showUniverseDetails(env, chatId, universeId, page = 1, messageId = null, sortOverride = null, fromWlOverride = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);
    const uni = await fetchUniverseDetails(env, universeId);

    if (fromWlOverride !== null) {
      if (fromWlOverride) memoryFallback.set(`uni_from_wl_${chatId}_${universeId}`, fromWlOverride);
      else memoryFallback.delete(`uni_from_wl_${chatId}_${universeId}`);
    }
    const fromWlFolder = memoryFallback.get(`uni_from_wl_${chatId}_${universeId}`) || null;

    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "uni", mode: "uni", id: universeId, page, fromWlFolder });

    if (!uni || !uni.parts || uni.parts.length === 0) {
      const errText = `⚠️ *Filmuniversum konnte nicht geladen werden.*`;
      const errKb = {
        inline_keyboard: [
          ...(fromWlFolder ? [[{ text: "🔙 💾 Zurück zur Merkliste", callback_data: "wl_back" }]] : []),
          [{ text: "🌌 Zurück zu Filmuniversen", callback_data: "browse_universes" }],
          buildFooterRow(chatId, true)
        ]
      };
      if (messageId) await editMessageText(chatId, messageId, errText, { reply_markup: errKb });
      else await sendMessage(chatId, errText, { reply_markup: errKb });
      return;
    }

    memoryFallback.set(`uni_name_${universeId}`, uni.name);

    const sortKey = `uni_sort_${chatId}_${universeId}`;
    const sortBy = sortOverride || memoryFallback.get(sortKey) || "year_asc";
    memoryFallback.set(sortKey, sortBy);

    const settings = await getUserSettings(env, chatId);
    const savedList = await getSavedList(env, chatId);
    const { visibleItems, isFiltered } = await filterAndSortMediaList(env, uni.parts, settings, sortBy);

    const perPage = 8;
    const totalPages = Math.max(1, Math.ceil(visibleItems.length / perPage));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const slice = visibleItems.slice((currentPage - 1) * perPage, currentPage * perPage);

    const effectiveUniName = isFiltered ? `${uni.name} (Filtered)` : uni.name;

    let text =
      `${uni.icon || "🌌"} *${escapeMd(effectiveUniName.toUpperCase())}*\n` +
      `📊 ${visibleItems.length} von ${uni.parts.length} Filmen sichtbar • 📄 Seite ${currentPage}/${totalPages}` +
      (fromWlFolder ? ` • 💾 _Aus deiner Merkliste_` : "") + `\n` +
      `${SEP}\n\n`;

    if (slice.length === 0) {
      text += `⚠️ *Keine Filme entsprechen den aktiven Filtern.*\nPasse unten die Filter an, um Filme zu sehen.\n\n`;
    } else {
      slice.forEach((part) => {
        const partTitle = (part.title || part.name || "Unbekannt").trim();
        const rawYear = (part.release_date || "").split("-")[0] || "K.A.";
        const vote = part.vote_average ? `${Math.round(part.vote_average * 10) / 10}` : "–";

        memoryFallback.set(`title_cache_m_${part.id}`, `${partTitle} (${rawYear})`);

        // funiwl_ merkt sich, dass der Nutzer von der Merkliste -> Universum -> Film kam!
        const startCode = fromWlFolder
          ? `funiwl_${universeId}_${currentPage}_${part.id}`
          : `funi_${universeId}_${currentPage}_${part.id}`;
        const detailLink = makeBotLink(botUsername, startCode, `https://www.themoviedb.org/movie/${part.id}?language=de-DE`);
        const saveLink = makeBotLink(botUsername, `qsv_m_${part.id}`);
        const whereLink = makeBotLink(botUsername, `ws_m_${part.id}`);

        const isSaved = savedList.some(i => String(i.tmdbId) === String(part.id) && i.contentType !== "episode");
        const saveIconText = isSaved ? "💾 In Merkliste" : "💾 Speichern";
        const gNames = (part.genre_ids || []).slice(0, 2).map(id => ALL_GENRE_ID_TO_NAME[id]).filter(Boolean).join(", ") || "Film";
        const fskBadge = part.fsk ? ` • 🔞 ${escapeMd(formatFskCompact(part.fsk))}` : "";

        text +=
          `🎬 *[${escapeMd(partTitle)}](${detailLink})* (${rawYear}) • ⭐ ${vote}${fskBadge}\n` +
          `🎞️ ${escapeMd(gNames)}  •  [${saveIconText}](${saveLink})  •  [🔍](${whereLink})\n\n`;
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
        { text: `💾 Alle ${visibleItems.length} sichtbaren speichern`, callback_data: `saveall_uni_${universeId}` },
        { text: "📤 Universum teilen", switch_inline_query: `share_uni_${universeId}` }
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

  // Auswahlmenü für angeklickte Schauspieler oder Regie (ohne copy_text Crash!)
  async function showPersonActionMenu(env, chatId, personId, typeCode = "m", originItemId = "", messageId = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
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

    const tgSearchUrl = `tg://search?query=${safeEncodeParam(personName)}`;
    const tmdbPersonUrl = `https://www.themoviedb.org/person/${personId}?language=de-DE`;
    const creditsLink = makeBotLink(botUsername, `pcr_${personId}_1`);

    const text =
      `👤 *${escapeMd(personName)}*\n` +
      `📋 *Kopieren (antippen):* \`${personName.replace(/`/g, "'")}\`\n` +
      `🎬 *Bekannte Titel:* ${totalCredits}\n` +
      `${SEP}\n` +
      `▸ 🎬 *[Alle ${totalCredits} Titel im Bot anzeigen](${creditsLink})*\n` +
      `▸ 🔎 *[In Telegram suchen](${tgSearchUrl})*\n` +
      `▸ 🌐 *[Direkt bei TMDB öffnen](${tmdbPersonUrl})*`;

    const inline_keyboard = [
      [
        { text: `🎬 Alle ${totalCredits} Titel zeigen`, callback_data: `pcred_${personId}_1_${typeCode}_${originItemId}` },
        { text: `💾 Alle speichern`, callback_data: `saveall_per_${personId}_${typeCode}_${originItemId}` }
      ],
      [
        { text: "🔎 Telegram", url: tgSearchUrl },
        { text: "🌐 TMDB", url: tmdbPersonUrl },
        { text: "📤 Teilen", switch_inline_query: personName }
      ]
    ];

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

  // Erweiterte Auswahl für angeklickte Genres (sowohl aus der Detailansicht als auch aus dem Empfehlen-Menü!)
  async function showGenreActionMenu(env, chatId, genreId, typeCode = "m", originItemId = "", messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);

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

    const text =
      `🎞️ *GENRE: ${escapeMd(genreName.toUpperCase())}*\n` +
      `📋 *Kopieren (antippen):* \`${genreName.replace(/`/g, "'")}\`\n` +
      `${SEP}\n` +
      `Wähle eine Option für *${escapeMd(genreName)}-${typeLabelPlural}*:\n` +
      `▸ 🎲 Zufallstipp im Bot\n` +
      `▸ 🔥 Trending • 🌟 Beliebt • 🆕 Neueste\n` +
      `▸ 🏆 Top Bewertet • 💎 Geheimtipps\n` +
      `▸ 🔎 [In Telegram suchen](${tgSearchUrl})  •  🌐 [TMDB](${tmdbGenreUrl})\n` +
      `⏳ _Ohne Auswahl öffnet sich nach 60 Sek. automatisch ein Zufalls-Tipp._`;

    const inline_keyboard = [
      [{ text: `🎲 Zufalls-${isMovie ? "Film" : "Serie"} (${genreName})`, callback_data: `g_${typeCode}_${genreId}` }],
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

    const markup = { reply_markup: { inline_keyboard }, disable_web_page_preview: true };
    if (messageId) {
      const editRes = await editMessageText(chatId, messageId, text, markup);
      if (editRes) {
        await setActiveMenu(env, chatId, messageId);
        return;
      }
    }
    const sent = await sendMessage(chatId, text, markup);
    if (sent && sent.result) {
      await setActiveMenu(env, chatId, sent.result.message_id);
    }
  }

  // ============================================================================
  // GENRE- & ENTDECKER-LISTENANSICHT (Trending, Beliebt, Neueste, Top, Geheimtipps)
  // ============================================================================
  async function showGenreBrowseList(env, chatId, typeCode, genreId, mode = "trend", page = 1, messageId = null, sortOverride = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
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

    const visibleItems = (lookaheadRes?.items || []).slice(0, 10);
    const totalPages = lookaheadRes?.total_pages || 1;
    const currentPage = lookaheadRes?.current_page || page;

    const modeTitleMap = {
      new: `🆕 *NEUESTE ${escapeMd(genreName.toUpperCase())}*`,
      trend: `🔥 *TRENDING ${escapeMd(genreName.toUpperCase())}*`,
      pop: `🌟 *BELIEBTE ${escapeMd(genreName.toUpperCase())}*`,
      top: `🏆 *TOP BEWERTET: ${escapeMd(genreName.toUpperCase())}*`,
      gems: `💎 *GEHEIMTIPPS: ${escapeMd(genreName.toUpperCase())}*`
    };
    const modeTitle = modeTitleMap[mode] || modeTitleMap.trend;

    let text =
      `${modeTitle}\n` +
      `📊 ${visibleItems.length} Treffer auf Seite ${currentPage}/${totalPages}\n` +
      `${SEP}\n\n`;

    if (visibleItems.length === 0) {
      text += `⚠️ *Keine Titel auf dieser Seite entsprechen deinen Filtern.*\nPasse unten die Filter an oder blättere weiter.\n\n`;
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
        const fskBadge = item.fsk ? ` • 🔞 ${escapeMd(formatFskCompact(item.fsk))}` : "";

        text +=
          `${icon} *[${escapeMd(title)}](${detailLink})* (${rawYear}) • ⭐ ${vote}${fskBadge}\n` +
          `   [${saveLabel}](${saveLink})  •  [🔍](${whereLink})\n\n`;
      });
    }

    const inline_keyboard = [];
    // Schnell-Umschalter zwischen 🎬 Filme (f) und 📺 Serien (s) im selben Modus
    inline_keyboard.push([
      { text: isMovie ? "🎬 Filme •" : "🎬 Zu Filmen wechseln", callback_data: `gbrowse_m_all_${mode}_1` },
      { text: !isMovie ? "📺 Serien •" : "📺 Zu Serien wechseln", callback_data: `gbrowse_s_all_${mode}_1` }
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

    // Modus-Schnellwahl (inkl. 🌟 Beliebt; nochmaliges Tippen auf den aktiven Modus kehrt die Sortierreihenfolge um!)
    inline_keyboard.push([
      { text: mode === "trend" ? "🔥 Trending •" : "🔥 Trending", callback_data: `gbrowse_${typeCode}_${genreId}_trend_1` },
      { text: mode === "pop" ? "🌟 Beliebt •" : "🌟 Beliebt", callback_data: `gbrowse_${typeCode}_${genreId}_pop_1` },
      { text: mode === "new" ? "🆕 Neueste •" : "🆕 Neueste", callback_data: `gbrowse_${typeCode}_${genreId}_new_1` }
    ]);
    inline_keyboard.push([
      { text: mode === "top" ? "🏆 Top •" : "🏆 Top", callback_data: `gbrowse_${typeCode}_${genreId}_top_1` },
      { text: mode === "gems" ? "💎 Geheimtipps •" : "💎 Geheimtipps", callback_data: `gbrowse_${typeCode}_${genreId}_gems_1` },
      { text: `🎲 Zufall (${isAllGenres ? (isMovie ? "Film" : "Serie") : genreName})`, callback_data: `g_${typeCode}_${isAllGenres ? "random_all" : genreId}` }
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

  // @ANCHOR: YEAR_DISCOVERY
  // ============================================================================
  // JAHRES-AUSWAHLMENÜ & JAHRES-LISTENANSICHT (Klickbares Jahr in Detailansicht!)
  // ============================================================================
  async function showYearActionMenu(env, chatId, year, typeCode = "m", originItemId = "", messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);
    const isMovie = typeCode === "m";
    const typeLabelPlural = isMovie ? "Filme" : "Serien";
    const tgSearchUrl = `tg://search?query=${safeEncodeParam(String(year))}`;

    const text =
      `🗓️ *ERSCHEINUNGSJAHR: ${escapeMd(String(year))}*\n` +
      `📋 *Kopieren (antippen):* \`${year}\`\n` +
      `${SEP}\n` +
      `Entdecke *${typeLabelPlural} aus dem Jahr ${escapeMd(String(year))}*:\n` +
      `▸ 🔥 Populärste ${typeLabelPlural} ${escapeMd(String(year))}\n` +
      `▸ 🆕 Neueste / 🕰️ Älteste aus ${escapeMd(String(year))}\n` +
      `▸ ⭐ Bestbewertete ${typeLabelPlural} ${escapeMd(String(year))}\n` +
      `▸ 🎲 Zufallstipp aus ${escapeMd(String(year))}\n` +
      `▸ 🔎 [In Telegram nach "${escapeMd(String(year))}" suchen](${tgSearchUrl})`;

    const inline_keyboard = [
      [
        { text: `🔥 Populär (${year})`, callback_data: `ybrowse_${typeCode}_${year}_pop_1` },
        { text: `⭐ Bestbewertet (${year})`, callback_data: `ybrowse_${typeCode}_${year}_top_1` }
      ],
      [
        { text: `🆕 Neueste aus ${year}`, callback_data: `ybrowse_${typeCode}_${year}_new_1` },
        { text: `🕰️ Älteste aus ${year}`, callback_data: `ybrowse_${typeCode}_${year}_old_1` }
      ],
      [
        { text: `🎲 Zufalls-${isMovie ? "Film" : "Serie"} aus ${year}`, callback_data: `yrand_${typeCode}_${year}` }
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

  async function showYearBrowseList(env, chatId, typeCode, year, mode = "pop", page = 1, messageId = null, sortOverride = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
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
    const { visibleItems } = await filterAndSortMediaList(env, rawItems, settings, sortBy);
    const totalPages = rawData?.total_pages || 1;
    const currentPage = rawData?.current_page || page;

    const modeHeaderMap = {
      pop: `🔥 *POPULÄRSTE ${typeLabelPlural} ${escapeMd(String(year))}*`,
      new: `🆕 *NEUESTE ${typeLabelPlural} AUS ${escapeMd(String(year))}*`,
      old: `🕰️ *ÄLTESTE ${typeLabelPlural} AUS ${escapeMd(String(year))}*`,
      top: `⭐ *BESTBEWERTETE ${typeLabelPlural} ${escapeMd(String(year))}*`
    };

    let text =
      `${modeHeaderMap[mode] || modeHeaderMap.pop}\n` +
      `📊 ${visibleItems.length} Treffer auf Seite ${currentPage}/${totalPages}\n` +
      `${SEP}\n\n`;

    if (visibleItems.length === 0) {
      text += `⚠️ *Keine Titel auf dieser Seite entsprechen deinen Filtern.*\nPasse unten die Filter an oder blättere weiter.\n\n`;
    } else {
      visibleItems.slice(0, 10).forEach((item) => {
        const title = (item.title || item.name || "Unbekannt").trim();
        const rawDate = item.release_date || item.first_air_date || "";
        const rawYear = rawDate.split("-")[0] || String(year);
        const icon = isMovie ? "🎬" : "📺";
        const vote = item.vote_average ? `${Math.round(item.vote_average * 10) / 10}` : "–";
        const isSaved = savedList.some(i => String(i.tmdbId) === String(item.id) && i.contentType !== "episode");
        const saveLabel = isSaved ? "💾 In Merkliste" : "💾 Speichern";

        memoryFallback.set(`title_cache_${typeCode}_${item.id}`, `${title} (${rawYear})`);

        const detailLink = makeBotLink(botUsername, `sdet_${typeCode}_${item.id}`);
        const saveLink = makeBotLink(botUsername, `qsv_${typeCode}_${item.id}`);
        const whereLink = makeBotLink(botUsername, `ws_${typeCode}_${item.id}`);
        const fskBadge = item.fsk ? ` • 🔞 ${escapeMd(formatFskCompact(item.fsk))}` : "";

        text +=
          `${icon} *[${escapeMd(title)}](${detailLink})* (${rawYear}) • ⭐ ${vote}${fskBadge}\n` +
          `   [${saveLabel}](${saveLink})  •  [🔍](${whereLink})\n\n`;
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
      { text: mode === "pop" ? "🔥 Populär •" : "🔥 Populär", callback_data: `ybrowse_${typeCode}_${year}_pop_1` },
      { text: mode === "new" ? "🆕 Neueste •" : "🆕 Neueste", callback_data: `ybrowse_${typeCode}_${year}_new_1` },
      { text: mode === "old" ? "🕰️ Älteste •" : "🕰️ Älteste", callback_data: `ybrowse_${typeCode}_${year}_old_1` }
    ]);
    inline_keyboard.push([
      { text: mode === "top" ? "⭐ Bestbewertet •" : "⭐ Bestbewertet", callback_data: `ybrowse_${typeCode}_${year}_top_1` },
      { text: `🎲 Zufall (${year})`, callback_data: `yrand_${typeCode}_${year}` }
    ]);

    inline_keyboard.push(...buildQuickFilterRows(settings, `ybr_${ctxKey}`));
    inline_keyboard.push([
      { text: `🔄 Zu ${isMovie ? "Serien" : "Filmen"} (${year})`, callback_data: `ybrowse_${isMovie ? "s" : "m"}_${year}_${mode}_1` }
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

  // @ANCHOR: SERIES_EPISODES
  // ============================================================================
  // SERIEN-EPISODEN-GUIDE (Paginierte Staffeln & Episoden als klickbare TextLinks)
  // Speichert ausgewählte Episoden direkt im Serien-Unterordner: 📺 Serien ▸ <Serienname>
  // ============================================================================
  async function showSeriesEpisodes(env, chatId, seriesId, seasonNumber = 1, viewMode = "all", page = 1, messageId = null, flashNotice = "", previewStoryUrl = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);

    const seriesDetails = await fetchSeriesDetails(env, seriesId);
    if (!seriesDetails) {
      const errText = `⚠️ *Seriendetails konnten nicht geladen werden.*`;
      const errKb = { inline_keyboard: [buildFooterRow(chatId, true)] };
      if (messageId) await editMessageText(chatId, messageId, errText, { reply_markup: errKb });
      else await sendMessage(chatId, errText, { reply_markup: errKb });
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
    let headerSubtitle = "";
    let seasonTelegraphUrl = null;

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
      headerSubtitle = `💾 *Gespeicherte Episoden (${episodesToDisplay.length})*`;
    } else {
      const seasonData = await fetchSeasonDetails(env, seriesId, activeSeasonNum);
      seasonTelegraphUrl = seasonData
        ? await ensureSeasonTelegraphUrl(env, seriesId, seriesDetails, seasonData)
        : null;
      episodesToDisplay = (seasonData?.episodes || []).map(ep => ({
        ...ep,
        season_number: activeSeasonNum
      }));
      headerSubtitle = `💿 *Staffel ${activeSeasonNum}* (${episodesToDisplay.length} Folgen) • 💾 In Merkliste: ${savedEpisodesForSeries.length}`;
    }

    const perPage = 8;
    const totalPages = Math.max(1, Math.ceil(episodesToDisplay.length / perPage));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const slice = episodesToDisplay.slice((currentPage - 1) * perPage, currentPage * perPage);

    // Free-Plan Schutz: Maximal 2 noch nicht gecachte Episoden-Telegraph-Seiten pro Bot-Klick vorwärmen (statt 8x Parallel-Sturm!)
    if (slice.length > 0) {
      let generatedNow = 0;
      for (const ep of slice) {
        const epNum = Number(ep?.episode_number ?? 0);
        const sNum = (ep?.season_number !== undefined && ep?.season_number !== null && ep?.season_number !== "")
          ? Number(ep.season_number)
          : activeSeasonNum;
        const memKey = `tg_ep_url_${seriesId}_${sNum}_${epNum}`;
        if (ep?.telegraph_url || memoryFallback.get(memKey)) continue;
        if (generatedNow >= 2) break;
        if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(24)) break;
        generatedNow++;
        await ensureEpisodeTelegraphUrl(env, seriesId, seriesDetails, sNum, ep).catch(() => null);
      }
    }

    memoryFallback.set(`active_list_ctx_${chatId}`, {
      mode: "ep_list",
      seriesId,
      seasonNumber: activeSeasonNum,
      viewMode,
      page: currentPage
    });

    const seriesFolderLink = makeBotLink(botUsername, `wlo_f_ser_${seriesId}`);
    const telegraphSeasonLine = seasonTelegraphUrl
      ? `📰 *Staffel-Captions:* [Komplette Staffel ${activeSeasonNum} auf Telegraph lesen](${seasonTelegraphUrl})\n`
      : "";

    let text =
      `📺 *${escapeMd(seriesTitle.toUpperCase())} – EPISODEN*\n` +
      `${headerSubtitle} • 📄 Seite ${currentPage}/${totalPages}\n` +
      `${SEP}\n` +
      (flashNotice ? `${flashNotice}\n${SEP}\n` : "") +
      `📂 Zielordner: *[📺 Serien ▸ ${escapeMd(seriesTitle)}](${seriesFolderLink})*\n` +
      telegraphSeasonLine +
      `💡 _Tippe auf einen Episoden-Titel für die Story oder darunter zum Speichern:_\n\n`;

    if (slice.length === 0) {
      if (viewMode === "fav") {
        text += `ℹ️ _Noch keine Episoden im Unterordner „📺 Serien ▸ ${escapeMd(seriesTitle)}" gespeichert._\nTippe in der Staffelansicht unter einer Episode auf „In Serien-Ordner speichern“, um sie dort abzulegen!\n\n`;
      } else {
        text += `⚠️ _Keine Episodendaten für Staffel ${activeSeasonNum} gefunden._\n\n`;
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
        const runStr = ep.runtime ? ` • ⏳ ${ep.runtime}` : "";

        const isEpSaved = savedEpisodesForSeries.some(
          saved => Number(saved.seasonNumber) === Number(sNum) && Number(saved.episodeNumber) === Number(eNum)
        );
        const saveEpLink = makeBotLink(botUsername, `epsv_${seriesId}_${sNum}_${eNum}_${currentPage}`);
        const whereEpLink = makeBotLink(botUsername, `wsep_${seriesId}_${sNum}_${eNum}`);
        const epStoryLink = ep.telegraphUrl || makeBotLink(botUsername, `eptg_${seriesId}_${sNum}_${eNum}_${currentPage}`);
        const statusIcon = isEpSaved ? "✅" : "📖";
        const saveBadge = isEpSaved ? "💾 Im Serien-Ordner (entfernen)" : "💾 In Serien-Ordner speichern";

        memoryFallback.set(`ep_name_${seriesId}_${sNum}_${eNum}`, `${seriesTitle} ${codeStr} - ${epName}`);

        text +=
          `[🔍](${whereEpLink}) ${statusIcon} *[${codeStr} – ${escapeMd(epName)}](${epStoryLink})*${airYear ? ` (${airYear})` : ""}${voteStr}${runStr}\n` +
          `   └ [${saveBadge}](${saveEpLink})\n\n`;
      }
    }

    const inline_keyboard = [];

    // Modus-Umschalter: Alle Episoden vs. Gespeicherte Episoden im Serien-Unterordner
    inline_keyboard.push([
      {
        text: viewMode === "all" ? "📋 Alle Episoden •" : "📋 Alle Episoden",
        callback_data: `ep_${seriesId}_${activeSeasonNum}_all_1`
      },
      {
        text: viewMode === "fav" ? `💾 Gespeichert (${savedEpisodesForSeries.length}) •` : `💾 Gespeichert (${savedEpisodesForSeries.length})`,
        callback_data: `ep_${seriesId}_${activeSeasonNum}_fav_1`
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
        { text: `💾 Ganze Staffel ${activeSeasonNum} in „${seriesTitle.slice(0, 18)}" speichern`, callback_data: `epall_${seriesId}_${activeSeasonNum}` }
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

    const markup = previewStoryUrl
      ? {
          reply_markup: { inline_keyboard },
          disable_web_page_preview: false,
          link_preview_options: {
            is_disabled: false,
            url: previewStoryUrl,
            prefer_large_media: true,
            show_above_text: true
          }
        }
      : { reply_markup: { inline_keyboard }, disable_web_page_preview: true };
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

  // @ANCHOR: PERSON_CREDITS
  // ============================================================================
  // REGIE & SCHAUSPIELER FILMOGRAFIE: TEXTLINKS + SORTIERUNG + FILTER + 💾 SPEICHERN
  // ============================================================================
  async function displayPersonCredits(env, chatId, personId, page = 1, typeCode = "m", originItemId = "", messageId = null, sortOverride = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);
    const pData = await fetchPersonDetails(env, personId);
    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "per", id: personId });

    if (!pData || !pData.credits || pData.credits.length === 0) {
      const errText = `⚠️ *Keine Filme oder Serien für diese Person gefunden.*`;
      const errKb = {
        inline_keyboard: [
          [{ text: "🔙 Zurück zur Auswahl", callback_data: `per_${personId}_${typeCode}_${originItemId}` }],
          buildFooterRow(chatId, true)
        ]
      };
      if (messageId) await editMessageText(chatId, messageId, errText, { reply_markup: errKb });
      else await sendMessage(chatId, errText, { reply_markup: errKb });
      return;
    }

    const sortKey = `per_sort_${chatId}_${personId}`;
    const sortBy = sortOverride || memoryFallback.get(sortKey) || "pop_desc";
    memoryFallback.set(sortKey, sortBy);

    const settings = await getUserSettings(env, chatId);
    const savedList = await getSavedList(env, chatId);
    const { visibleItems, isFiltered } = await filterAndSortMediaList(env, pData.credits, settings, sortBy);

    const perPage = 8;
    const totalPages = Math.max(1, Math.ceil(visibleItems.length / perPage));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const slice = visibleItems.slice((currentPage - 1) * perPage, currentPage * perPage);

    const effectivePersonName = isFiltered ? `${pData.name} (Filtered)` : pData.name;

    let text =
      `👤 *${escapeMd(effectivePersonName.toUpperCase())}*\n` +
      `🎬 *Filmografie:* ${visibleItems.length} von ${pData.credits.length} Titeln sichtbar • 📄 Seite ${currentPage}/${totalPages}\n` +
      `${SEP}\n\n`;

    if (slice.length === 0) {
      text += `⚠️ *Keine Titel entsprechen den aktiven Filtern.*\nPasse unten die Filter an, um Titel zu sehen.\n\n`;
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
        const fskBadge = item.fsk ? ` • 🔞 ${escapeMd(formatFskCompact(item.fsk))}` : "";

        text +=
          `${icon} *[${escapeMd(title)}](${detailLink})* (${rawYear}) • ⭐ ${vote}${fskBadge}\n` +
          `   [${saveLabel}](${saveLink})  •  [🔍](${whereLink})\n\n`;
      });
    }

    const inline_keyboard = [];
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
      { text: `💾 Alle sichtbaren speichern`, callback_data: `saveall_per_${personId}_${typeCode}_${originItemId}` },
      { text: `🔙 ${pData.name}`, callback_data: `per_${personId}_${typeCode}_${originItemId}` }
    ]);
    if (originItemId) {
      inline_keyboard.push([{ text: "🔙 Zurück zum ursprünglichen Titel", callback_data: `sdet_${typeCode}_${originItemId}` }]);
    }
    inline_keyboard.push(buildFooterRow(chatId, true));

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

  // @ANCHOR: SEARCH_RESULTS
  // ============================================================================
  // SUCHERGEBNISSE: SAUBERE TEXTLINKS (OHNE TITEL-BUTTONS) + SORTIERUNG + FILTER
  // ============================================================================
  async function displaySearchResults(env, chatId, query, page = 1, messageId = null, sortOverride = null, ignoreFiltersOverride = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
    memoryFallback.delete(`active_col_${chatId}`);
    memoryFallback.set(`active_list_ctx_${chatId}`, { type: "search", query });

    // Validierung: Wenn die Suche zu lang ist -> dezenter Hinweis ohne "max. 150 Zeichen"
    if (String(query || "").length > 150) {
      const errText =
        `⚠️ *SUCHBEGRIFF ZU LANG*\n` +
        `${SEP}\n` +
        `Bitte gib einen kürzeren Filmtitel oder Suchbegriff ein.`;
      const errKb = {
        inline_keyboard: [
          [{ text: "🔍 Neue Suche starten", callback_data: "trigger_search" }],
          buildFooterRow(chatId, true)
        ]
      };
      if (messageId) await editMessageText(chatId, messageId, errText, { reply_markup: errKb });
      else await sendMessage(chatId, errText, { reply_markup: errKb });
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

    await saveSearchState(env, chatId, query, page, totalHits, movieCount, seriesCount, sortBy, ignoreFilters);
    await setOriginSession(env, chatId, {
      mode: "search",
      query,
      totalResults: totalHits,
      movieCount,
      seriesCount
    });

    if (!searchData || searchData.results.length === 0) {
      const rewriteHint = searchData?.rewrittenFrom
        ? `\n✨ Korrigiert: _${escapeMd(searchData.effectiveQuery)}_`
        : "";

      // Wenn es nur wegen der aktiven Filter keine Treffer gab -> Fragen ob Filter temporär deaktiviert werden sollen!
      if (searchData?.filteredOutBySettings && searchData.rawUnfilteredCount > 0) {
        const hiddenCount = searchData.rawUnfilteredCount;
        const text =
          `🔍 *KEINE TREFFER WEGEN AKTIVER FILTER*\n` +
          `Begriff: *"${escapeMd(query)}"*${rewriteHint}\n` +
          `${SEP}\n` +
          `🛡️ Für diese Suche wurden *${hiddenCount} Filme/Serien* gefunden, die jedoch durch deine aktiven Filter (FSK, Genres oder Jahre) ausgeblendet wurden.\n\n` +
          `❓ *Möchtest du die Filter temporär deaktivieren, um alle Filme & Serien für diese Suche anzuzeigen?*`;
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
          await editMessageText(chatId, messageId, text, { reply_markup: keyboard });
          await setActiveMenu(env, chatId, messageId);
        } else {
          const sent = await sendMessage(chatId, text, { reply_markup: keyboard });
          if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
        }
        return;
      }

      const text =
        `🔍 *KEINE TREFFER GEFUNDEN*\n` +
        `Begriff: *"${escapeMd(query)}"*${rewriteHint}\n` +
        `${SEP}\n` +
        `💡 Starte eine neue Suche oder passe unten die Filter an.`;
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
        await editMessageText(chatId, messageId, text, { reply_markup: keyboard });
        await setActiveMenu(env, chatId, messageId);
      } else {
        const sent = await sendMessage(chatId, text, { reply_markup: keyboard });
        if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
      }
      return;
    }

    let text = `🔍 *SUCHE: "${escapeMd(query.toUpperCase())}"*\n`;
    if (searchData.rewrittenFrom) {
      text += `✨ *Synonym:* _${escapeMd(searchData.rewrittenFrom)} ➔ ${escapeMd(searchData.effectiveQuery)}_\n`;
    }
    if (ignoreFilters) {
      text += `🔓 _Filter für diese Suche temporär deaktiviert_\n`;
    }
    text +=
      `📊 *Treffer:* ${searchData.total_results} (🎬 ${movieCount} • 📺 ${seriesCount}) • 📄 ${searchData.current_page}/${searchData.total_pages}\n` +
      `${SEP}\n\n`;

    searchData.results.forEach((item) => {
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

      text +=
        `${icon} *[${escapeMd(title)}](${detailLink})* (${rawYear}) • ⭐ ${vote}\n` +
        `   🎞️ ${escapeMd(gNames)}  •  [${saveIcon}](${saveLink})  •  [🔍](${whereLink})\n\n`;
    });

    // Kompakte Steuerleiste (Sortierung, einheitliche Seitennavigation mit •, Filter)
    const inline_keyboard = [];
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

    const markup = { reply_markup: { inline_keyboard }, disable_web_page_preview: true };
    if (messageId) {
      await editMessageText(chatId, messageId, text, markup);
      await setActiveMenu(env, chatId, messageId);
    } else {
      let res = await sendMessage(chatId, text, markup);
      if (!res) {
        res = await sendMessage(chatId, text.replace(/[*_`\[\]]/g, ""), { parse_mode: undefined, reply_markup: { inline_keyboard } });
      }
      if (res && res.result) {
        await setActiveMenu(env, chatId, res.result.message_id);
      }
    }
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
