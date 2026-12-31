  async function displaySavedList(env, chatId, messageId = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
    memoryFallback.delete(`active_col_${chatId}`);
    memoryFallback.delete(`active_list_ctx_${chatId}`);

    let folders = await cleanupEmptyFolders(env, chatId);
    let fullList = await getSavedList(env, chatId);
    const synced = await ensureSeriesFoldersSynced(env, chatId, fullList, folders);
    folders = synced.folders;
    fullList = synced.fullList;

    const wlState = await getWishlistViewState(env, chatId);
    const botUsername = await getBotUsername(env);

    const disabledFolderIds = new Set(folders.filter(f => f.enabled === false).map(f => f.id));
    const enabledFullList = fullList.filter(i => !i.folderId || !disabledFolderIds.has(i.folderId));
    const totalCountAll = enabledFullList.length;

    if (fullList.length === 0 && folders.length === 0) {
      const emptyText =
        `💾 *DEINE MERKLISTE (0)*\n` +
        `${SEP}\n` +
        `Noch keine Titel oder Playlisten gespeichert.\n\n` +
        `💡 Tippe bei Empfehlungen, Suchen oder Episoden auf 💾 oder sende eine \`.json\`-Datei, um automatisch eine eigene Playlist in deiner Merkliste zu erstellen.`;
      const emptyKeyboard = {
        inline_keyboard: [buildFooterRow(chatId, true)]
      };
      if (messageId) await editMessageText(chatId, messageId, emptyText, { reply_markup: emptyKeyboard });
      else await sendMessage(chatId, emptyText, { reply_markup: emptyKeyboard });
      return;
    }

    let currentFolderId = wlState.currentFolderId || "root";
    const specialCats = ["root", "cat_movies", "cat_series", "cat_col", "cat_uni", "cat_act", "cat_dir"];

    if (!specialCats.includes(currentFolderId)) {
      const folderStillExists = folders.some(f => f.id === currentFolderId);
      if (!folderStillExists) {
        currentFolderId = "root";
        await saveWishlistViewState(env, chatId, { currentFolderId: "root", page: 1 });
      }
    }

    const colFolders = folders.filter(f => f.type === "collection");
    const uniFolders = folders.filter(f => f.type === "universe");
    const seriesFolders = folders.filter(f => f.type === "series_show");
    const actorFolders = folders.filter(f => f.type === "actor" || (f.type === "person" && f.role !== "director"));
    const directorFolders = folders.filter(f => f.type === "director" || (f.type === "person" && f.role === "director"));
    const playlistFolders = folders.filter(f => f.type === "playlist" || f.isJsonPlaylist === true);
    const customFolders = folders.filter(f => !["collection", "universe", "series_show", "actor", "director", "person", "playlist"].includes(f.type) && !f.isJsonPlaylist);

    const enabledPlaylistFolderIds = new Set(playlistFolders.filter(f => f.enabled !== false).map(f => f.id));

    const movieItems = enabledFullList.filter(i =>
      i.contentType === "movie" && (!i.folderId || i.folderId === "cat_movies" || enabledPlaylistFolderIds.has(i.folderId))
    );
    const actorItems = enabledFullList.filter(i =>
      i.folderId === "cat_act" || i.category === "actor" || actorFolders.some(af => af.id === i.folderId)
    );
    const directorItems = enabledFullList.filter(i =>
      i.folderId === "cat_dir" || i.category === "director" || directorFolders.some(df => df.id === i.folderId)
    );
    const seriesAllItemsCount = enabledFullList.filter(i =>
      seriesFolders.some(sf => sf.id === i.folderId) || i.contentType === "series" || i.contentType === "episode"
    ).length;
    const colAllItemsCount = enabledFullList.filter(i => colFolders.some(cf => cf.id === i.folderId)).length;
    const uniAllItemsCount = enabledFullList.filter(i => uniFolders.some(uf => uf.id === i.folderId)).length;

    const activeFolderObj = folders.find(f => f.id === currentFolderId);

    // Welche Einträge gehören in die aktuelle Ansicht?
    let visibleItems = [];
    if (wlState.searchQuery) {
      const q = wlState.searchQuery.toLowerCase();
      visibleItems = enabledFullList.filter(i =>
        (i.title || "").toLowerCase().includes(q) ||
        (i.seriesTitle || "").toLowerCase().includes(q) ||
        (i.genres || "").toLowerCase().includes(q) ||
        (i.year || "").toLowerCase().includes(q)
      );
    } else if (currentFolderId === "cat_movies") {
      visibleItems = movieItems;
    } else if (currentFolderId === "cat_act") {
      visibleItems = actorItems;
    } else if (currentFolderId === "cat_dir") {
      visibleItems = directorItems;
    } else if (["root", "cat_series", "cat_col", "cat_uni"].includes(currentFolderId)) {
      visibleItems = [];
    } else {
      visibleItems = fullList.filter(i => i.folderId === currentFolderId);
    }

    // Sortierung anwenden (In Serien-Ordnern steht die Hauptserie immer ganz oben, danach die Episoden nach Staffel/Folge)
    visibleItems = visibleItems.slice().sort((a, b) => {
      if (activeFolderObj && activeFolderObj.type === "series_show") {
        if (a.contentType === "series" && b.contentType !== "series") return -1;
        if (b.contentType === "series" && a.contentType !== "series") return 1;
        if (a.contentType === "episode" && b.contentType === "episode") {
          if ((a.seasonNumber || 0) !== (b.seasonNumber || 0)) return (a.seasonNumber || 0) - (b.seasonNumber || 0);
          return (a.episodeNumber || 0) - (b.episodeNumber || 0);
        }
      }
      if (wlState.sortBy === "abc_asc") return (a.title || "").localeCompare(b.title || "", "de");
      if (wlState.sortBy === "abc_desc") return (b.title || "").localeCompare(a.title || "", "de");
      if (wlState.sortBy === "added_asc") return (a.addedAt || 0) - (b.addedAt || 0);
      if (wlState.sortBy === "year_asc") {
        const ya = parseInt(a.year, 10) || 9999;
        const yb = parseInt(b.year, 10) || 9999;
        return ya - yb;
      }
      if (wlState.sortBy === "year_desc") {
        const ya = parseInt(a.year, 10) || 0;
        const yb = parseInt(b.year, 10) || 0;
        return yb - ya;
      }
      return (b.addedAt || 0) - (a.addedAt || 0);
    });

    const itemsPerPage = 8;
    const totalPages = Math.max(1, Math.ceil(visibleItems.length / itemsPerPage));
    const currentPage = Math.min(Math.max(1, wlState.page || 1), totalPages);
    const pageSlice = visibleItems.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

    // 1. HEADER JE NACH EBENE
    let text = "";
    if (wlState.searchQuery) {
      text +=
        `🔍 *MERKLISTE: "${escapeMd(wlState.searchQuery)}"*\n` +
        `📊 ${visibleItems.length} von ${totalCountAll} aktiven Einträgen\n` +
        `${SEP}\n\n`;
    } else if (currentFolderId === "cat_movies") {
      text +=
        `🎬 *MERKLISTE ▸ FILME (${movieItems.length})*\n` +
        `📄 Seite ${currentPage} von ${totalPages}\n` +
        `${SEP}\n\n`;
    } else if (currentFolderId === "cat_series") {
      text +=
        `📺 *MERKLISTE ▸ SERIEN (${seriesFolders.length} SERIEN)*\n` +
        `📊 ${seriesAllItemsCount} gespeicherte Serien & Episoden\n` +
        `${SEP}\n\n`;
    } else if (currentFolderId === "cat_col") {
      text +=
        `🍿 *MERKLISTE ▸ FILMKOLLEKTIONEN (${colFolders.length})*\n` +
        `📊 ${colAllItemsCount} gespeicherte Filme & Serien\n` +
        `${SEP}\n\n`;
    } else if (currentFolderId === "cat_uni") {
      text +=
        `🌌 *MERKLISTE ▸ UNIVERSEN (${uniFolders.length})*\n` +
        `📊 ${uniAllItemsCount} gespeicherte Filme & Serien\n` +
        `${SEP}\n\n`;
    } else if (currentFolderId === "cat_act") {
      text +=
        `🎭 *MERKLISTE ▸ SCHAUSPIELER (${actorItems.length})*\n` +
        `📄 Seite ${currentPage} von ${totalPages}\n` +
        `${SEP}\n\n`;
    } else if (currentFolderId === "cat_dir") {
      text +=
        `🎬 *MERKLISTE ▸ REGISSEURE (${directorItems.length})*\n` +
        `📄 Seite ${currentPage} von ${totalPages}\n` +
        `${SEP}\n\n`;
    } else if (activeFolderObj) {
      const folderIcon = activeFolderObj.type === "collection"
        ? "🍿"
        : activeFolderObj.type === "universe"
          ? "🌌"
          : activeFolderObj.type === "series_show"
            ? "📺"
            : (activeFolderObj.type === "playlist" || activeFolderObj.isJsonPlaylist)
              ? "🎵"
              : "📁";
      const statusBadge = activeFolderObj.enabled === false ? " _(⚪ AUSGESCHALTET)_" : " _(🟢 AKTIV)_";
      text +=
        `${folderIcon} *${escapeMd(activeFolderObj.name.toUpperCase())}*${statusBadge}\n` +
        `📊 ${visibleItems.length} Einträge in dieser Playlist (${totalCountAll} aktiv gesamt)\n` +
        `${SEP}\n`;
    } else {
      text +=
        `💾 *DEINE MERKLISTE (${totalCountAll} AKTIVE EINTRÄGE)*\n` +
        `📂 Wähle eine Kategorie oder verwalte deine Playlisten:\n` +
        `${SEP}\n\n`;
    }

    // 2. KATEGORIEN, SMART-PLAYLISTEN & ORDNER-SEKTION
    const renderFolderLine = (fObj, iconStr, withToggle = true) => {
      const count = fullList.filter(i => i.folderId === fObj.id).length;
      const isEnabled = fObj.enabled !== false;
      const openLink = makeBotLink(botUsername, `wlo_${fObj.id}`);
      const togLink = makeBotLink(botUsername, `plt_${fObj.id}`);
      const editLink = makeBotLink(botUsername, `fed_${fObj.id}`);
      const delLink = makeBotLink(botUsername, `fdl_${fObj.id}`);
      const togglePart = withToggle
        ? `  •  [${isEnabled ? "🟢 Ein" : "⚪ Aus"}](${togLink})`
        : "";
      return `• ${iconStr} *[${escapeMd(fObj.name)}](${openLink})* \`(${count})\`${togglePart}  [✏️](${editLink})  [🗑️](${delLink})\n`;
    };

    if (currentFolderId === "root" && !wlState.searchQuery) {
      const linkMovies = makeBotLink(botUsername, "wlo_cat_movies");
      const linkSeries = makeBotLink(botUsername, "wlo_cat_series");
      const linkCols = makeBotLink(botUsername, "wlo_cat_col");
      const linkUnis = makeBotLink(botUsername, "wlo_cat_uni");
      const linkActors = makeBotLink(botUsername, "wlo_cat_act");
      const linkDirs = makeBotLink(botUsername, "wlo_cat_dir");

      text +=
        `🎬 *[Filme](${linkMovies})* \`(${movieItems.length})\`\n` +
        `📺 *[Serien](${linkSeries})* \`(${seriesFolders.length} Serien • ${seriesAllItemsCount} Einträge)\`\n` +
        `🍿 *[Filmkollektionen](${linkCols})* \`(${colFolders.length} Reihen • ${colAllItemsCount} Titel)\`\n` +
        `🌌 *[Universen](${linkUnis})* \`(${uniFolders.length} Universen • ${uniAllItemsCount} Titel)\`\n` +
        `🎭 *[Schauspieler](${linkActors})* \`(${actorItems.length})\`\n` +
        `🎬 *[Regisseure](${linkDirs})* \`(${directorItems.length})\`\n`;

      if (playlistFolders.length > 0) {
        text += `\n🎵 *CUSTOM PLAYLISTEN (JSON- & BACKUP-IMPORTS)*\n`;
        for (const pl of playlistFolders) {
          text += renderFolderLine(pl, pl.enabled === false ? "⚪" : "🎵", true);
        }
      }

      if (customFolders.length > 0) {
        text += `\n📁 *EIGENE ORDNER & PLAYLISTEN*\n`;
        for (const cust of customFolders) {
          text += renderFolderLine(cust, cust.enabled === false ? "⚪" : "📁", true);
        }
      }
      text += `\n${SEP}\n💡 _Tippe auf 🟢/⚪ zum Ein-/Ausschalten einer Playlist, ✏️ zum Umbenennen oder 🗑️ zum Löschen._\n`;
    } else if (currentFolderId === "cat_series") {
      if (seriesFolders.length === 0) {
        text += `ℹ️ _Noch keine Serien oder Episoden gespeichert._\n\n`;
      } else {
        for (const sf of seriesFolders) {
          const itemsInSeries = fullList.filter(i => i.folderId === sf.id);
          const epCount = itemsInSeries.filter(i => i.contentType === "episode").length;
          const openLink = makeBotLink(botUsername, `wlo_${sf.id}`);
          const delLink = makeBotLink(botUsername, `fdl_${sf.id}`);
          const epBadge = epCount > 0 ? `${epCount} Episoden` : `Serie`;
          text += `• 📺 *[${escapeMd(sf.name)}](${openLink})* \`(${epBadge})\`  •  [🗑️](${delLink})\n`;
        }
      }
      const backRootLink = makeBotLink(botUsername, "wlo_root");
      text += `\n🔙 *[Zurück zur Merkliste](${backRootLink})*\n`;
    } else if (currentFolderId === "cat_col") {
      if (colFolders.length === 0) {
        text += `ℹ️ _Noch keine Filmkollektionen gespeichert._\n\n`;
      } else {
        for (const cf of colFolders) {
          text += renderFolderLine(cf, "🍿", false);
        }
      }
      const backRootLink = makeBotLink(botUsername, "wlo_root");
      text += `\n🔙 *[Zurück zur Merkliste](${backRootLink})*\n`;
    } else if (currentFolderId === "cat_uni") {
      if (uniFolders.length === 0) {
        text += `ℹ️ _Noch keine Filmuniversen gespeichert._\n\n`;
      } else {
        for (const uf of uniFolders) {
          text += renderFolderLine(uf, "🌌", false);
        }
      }
      const backRootLink = makeBotLink(botUsername, "wlo_root");
      text += `\n🔙 *[Zurück zur Merkliste](${backRootLink})*\n`;
    } else if (activeFolderObj) {
      const togLink = makeBotLink(botUsername, `plt_${activeFolderObj.id}`);
      const editLink = makeBotLink(botUsername, `fed_${activeFolderObj.id}`);
      const delLink = makeBotLink(botUsername, `fdl_${activeFolderObj.id}`);
      const isEnabled = activeFolderObj.enabled !== false;
      const parentTarget = activeFolderObj.type === "collection"
        ? "wlo_cat_col"
        : activeFolderObj.type === "universe"
          ? "wlo_cat_uni"
          : activeFolderObj.type === "series_show"
            ? "wlo_cat_series"
            : "wlo_root";
      const backParentLink = makeBotLink(botUsername, parentTarget);
      let extraSourceRow = "";
      if (activeFolderObj.linked && activeFolderObj.tmdbRefId && activeFolderObj.type === "collection") {
        const colDeep = makeBotLink(botUsername, `col_${activeFolderObj.tmdbRefId}_wl_${activeFolderObj.id}`);
        extraSourceRow = `├ 🍿 *[Komplette Filmreihe öffnen](${colDeep})*\n`;
      } else if (activeFolderObj.linked && activeFolderObj.tmdbRefId && activeFolderObj.type === "universe") {
        const uniDeep = makeBotLink(botUsername, `buniwl_${activeFolderObj.tmdbRefId}_${activeFolderObj.id}`);
        extraSourceRow = `├ 🌌 *[Komplettes Filmuniversum öffnen](${uniDeep})*\n`;
      } else if (activeFolderObj.linked && activeFolderObj.tmdbRefId && activeFolderObj.type === "series_show") {
        const serDeep = makeBotLink(botUsername, `s_${activeFolderObj.tmdbRefId}`);
        const epDeep = makeBotLink(botUsername, `ep_${activeFolderObj.tmdbRefId}_1_all_1`);
        extraSourceRow =
          `├ 📺 *[Serien-Details öffnen](${serDeep})*\n` +
          `├ 📋 *[Alle Staffeln & Episoden](${epDeep})*\n`;
      }
      text +=
        `🎛️ *PLAYLIST- & ORDNER-MENÜ*\n` +
        `┌ ${isEnabled ? "🟢 *[Playlist ist EINGESCHALTET (Ausschalten)]" : "⚪ *[Playlist ist AUSGESCHALTET (Einschalten)]"}(${togLink})*\n` +
        `├ ✏️ *[Playlist / Ordner umbenennen](${editLink})*\n` +
        `├ 🗑️ *[Playlist / Ordner löschen](${delLink})*\n` +
        extraSourceRow +
        `└ 🔙 *[Zurück zur Übersicht](${backParentLink})*\n` +
        `${SEP}\n\n`;
    }

    // 3. TITEL-LISTE: [🔍] links vor dem Titel, [🗑️] entschärft in der 2. Zeile rechts + Bestätigungsschritt!
    if (pageSlice.length > 0) {
      for (const item of pageSlice) {
        const whereSearchLink = makeBotLink(botUsername, `wlw_${item.uid}`);
        // Entschärft: delc_ öffnet eine Sicherheitsabfrage statt sofort zu löschen!
        const deleteConfirmLink = makeBotLink(botUsername, `delc_${item.uid}`);

        if (item.contentType === "episode") {
          const epSNum = item.seasonNumber != null ? Number(item.seasonNumber) : 1;
          const sCode = `S${String(epSNum).padStart(2, "0")}E${String(item.episodeNumber || 1).padStart(2, "0")}`;
          const epTitle = (item.episodeName || item.title || "Episode").trim();
          const openSeriesLink = item.seriesId
            ? makeBotLink(botUsername, `ep_${item.seriesId}_${epSNum}_all_1`)
            : makeBotLink(botUsername, `sd_${item.uid}`);
          text +=
            `[🔍](${whereSearchLink}) 🎞️ *[${escapeMd(sCode)} – ${escapeMd(epTitle)}](${openSeriesLink})*\n` +
            `   📺 ${escapeMd(item.seriesTitle || "Serie")} • 📅 ${escapeMd(item.year || "K.A.")}  •  [🗑️](${deleteConfirmLink})\n\n`;
        } else {
          const icon = item.contentType === "series" ? "📺" : "🎬";
          const cleanTitle = (item.title || "Unbekannt").trim();
          const fskCompact = formatFskCompact(item.fsk);
          const genresShort = (item.genres || "K. A.").split(",").slice(0, 2).map(s => s.trim()).join(", ");
          const openItemLink = makeBotLink(botUsername, `sd_${item.uid}`);
          const personNote = item.personName ? ` • 👤 ${escapeMd(item.personName)}` : "";

          text +=
            `[🔍](${whereSearchLink}) ${icon} *[${escapeMd(cleanTitle)}](${openItemLink})*\n` +
            `   📅 ${escapeMd(item.year || "K.A.")} • 🔞 ${escapeMd(fskCompact)} • 🎞️ ${escapeMd(genresShort)}${personNote}  •  [🗑️](${deleteConfirmLink})\n\n`;
        }
      }
    } else if (!["root", "cat_series", "cat_col", "cat_uni"].includes(currentFolderId)) {
      text += `ℹ️ _Noch keine Einträge in dieser Kategorie._\n\n`;
    }

    // 4. STEUER-BUTTONS UNTEN
    const inline_keyboard = [];

    if (currentFolderId === "root" && !wlState.searchQuery) {
      inline_keyboard.push([
        { text: `🎬 Filme (${movieItems.length})`, callback_data: "wl_open_cat_movies" },
        { text: `📺 Serien (${seriesFolders.length})`, callback_data: "wl_open_cat_series" }
      ]);
      inline_keyboard.push([
        { text: `🍿 Kollektionen (${colFolders.length})`, callback_data: "wl_open_cat_col" },
        { text: `🌌 Universen (${uniFolders.length})`, callback_data: "wl_open_cat_uni" }
      ]);
      inline_keyboard.push([
        { text: `🎭 Schauspieler (${actorItems.length})`, callback_data: "wl_open_cat_act" },
        { text: `🎬 Regisseure (${directorItems.length})`, callback_data: "wl_open_cat_dir" }
      ]);
    }

    inline_keyboard.push([
      { text: "🎲 Zufall", callback_data: "wl_rand" },
      { text: wlState.searchQuery ? `🔍 "${wlState.searchQuery.slice(0, 8)}" ❌` : "🔍 Suchen", callback_data: wlState.searchQuery ? "wl_clear_search" : "wl_search" },
      { text: "➕ Ordner", callback_data: "wl_new_folder" }
    ]);

    if (visibleItems.length > 1) {
      const sortAbcLabel = wlState.sortBy === "abc_asc" ? "🔤 A–Z ▲" : wlState.sortBy === "abc_desc" ? "🔤 Z–A ▼" : "🔤 ABC";
      const sortDateLabel = wlState.sortBy === "added_desc" ? "🕒 Neu ▼" : wlState.sortBy === "added_asc" ? "🕒 Alt ▲" : "🕒 Datum";
      const sortYearLabel = wlState.sortBy === "year_desc" ? "📅 Jahr ▼" : wlState.sortBy === "year_asc" ? "📅 Jahr ▲" : "📅 Jahr";

      inline_keyboard.push([
        { text: sortAbcLabel, callback_data: "wl_sort_abc" },
        { text: sortDateLabel, callback_data: "wl_sort_date" },
        { text: sortYearLabel, callback_data: "wl_sort_year" }
      ]);
    }

    if (currentFolderId !== "root") {
      if (activeFolderObj && activeFolderObj.type === "series_show") {
        inline_keyboard.push([
          { text: "🔙 Zu Serien", callback_data: "wl_open_cat_series" },
          { text: "📂 Haupt-Merkliste", callback_data: "wl_open_root" }
        ]);
      } else if (activeFolderObj && activeFolderObj.type === "collection") {
        inline_keyboard.push([
          { text: "🔙 Zu Kollektionen", callback_data: "wl_open_cat_col" },
          { text: "📂 Haupt-Merkliste", callback_data: "wl_open_root" }
        ]);
      } else if (activeFolderObj && activeFolderObj.type === "universe") {
        inline_keyboard.push([
          { text: "🔙 Zu Universen", callback_data: "wl_open_cat_uni" },
          { text: "📂 Haupt-Merkliste", callback_data: "wl_open_root" }
        ]);
      } else {
        inline_keyboard.push([{ text: "🔙 Zurück zur Haupt-Merkliste", callback_data: "wl_open_root" }]);
      }
    }

    if (visibleItems.length > 0) {
      const shareContextName = activeFolderObj ? activeFolderObj.name : "Meine Merkliste";
      const shareItemsPreview = pageSlice.map(i => `• ${i.title} (${i.year || "K.A."})`).join("\n");
      const botLink = botUsername ? `https://t.me/${botUsername}` : "https://www.themoviedb.org/?language=de-DE";
      const sharePageText = `💾 ${shareContextName} (Seite ${currentPage}/${totalPages} • ${visibleItems.length} Titel):\n${shareItemsPreview || "Film & Serien Bot"}`;
      const centerShareUrl = `https://t.me/share/url?url=${encodeURIComponent(botLink)}&text=${encodeURIComponent(sharePageText)}`;

      const paginationRow = [];
      if (currentPage > 1) {
        paginationRow.push({ text: "◀️", callback_data: `wl_page_${currentPage - 1}` });
      } else {
        paginationRow.push({ text: "•", callback_data: "wl_noop" });
      }
      paginationRow.push({
        text: `📄 ${currentPage} / ${totalPages} 📤`,
        url: centerShareUrl
      });
      if (currentPage < totalPages) {
        paginationRow.push({ text: "▶️", callback_data: `wl_page_${currentPage + 1}` });
      } else {
        paginationRow.push({ text: "•", callback_data: "wl_noop" });
      }
      inline_keyboard.push(paginationRow);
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

  // Sicherheitsabfrage vor dem Löschen eines Eintrags in der Merkliste
  async function promptItemDeleteConfirm(env, chatId, itemUid, messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);
    const list = await getSavedList(env, chatId);
    const item = list.find(i => String(i.uid) === String(itemUid));

    if (!item) {
      await displaySavedList(env, chatId, messageId);
      return;
    }

    const savedEpCount = item.contentType === "series" && item.tmdbId
      ? list.filter(i => i.contentType === "episode" && String(i.seriesId) === String(item.tmdbId)).length
      : 0;
    const epDeleteNotice = savedEpCount > 0
      ? `\n📺 _Hinweis: Alle ${savedEpCount} gespeicherten Episoden dieser Serie werden ebenfalls gelöscht._`
      : "";

    const text =
      `⚠️ *EINTRAG WIRKLICH LÖSCHEN?*\n` +
      `${SEP}\n` +
      `🎬 *${escapeMd(item.title || "Unbekannt")}*${item.year && item.year !== "K. A." ? ` (${escapeMd(item.year)})` : ""}\n\n` +
      `Möchtest du diesen Eintrag wirklich aus deiner Merkliste entfernen?${epDeleteNotice}`;

    const inline_keyboard = [
      [
        { text: "🗑️ Ja, endgültig löschen", callback_data: `del_confirm_${item.uid}` },
        { text: "↩️ Behalten", callback_data: "wl_back" }
      ]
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

  // @ANCHOR: WHERE_TO_SEARCH
  // ============================================================================
  // UNIVERSELLES "WIE / WO SUCHEN?" AUSWAHLMENÜ FÜR JEDE LUPE [🔍] IM GESAMTEN BOT
  // ============================================================================
  async function showUniversalWhereToSearchMenu(env, chatId, spec, messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);

    let labelTitle = "Unbekannt";
    let copyText = "";
    let tgSearchUrl = "";
    let tmdbUrl = "https://www.themoviedb.org/?language=de-DE";
    let openInBotCallback = null;

    if (spec.kind === "item") {
      const typeCode = spec.typeCode === "s" ? "s" : "m";
      const itemId = spec.itemId;
      const details = typeCode === "m" ? await fetchMovieDetails(env, itemId) : await fetchSeriesDetails(env, itemId);
      const cleanTitle = (details?.title || memoryFallback.get(`title_cache_${typeCode}_${itemId}`) || `Titel #${itemId}`).replace(/\s*\(\d{4}\)$/, "").trim();
      const year = details?.releaseDate && details.releaseDate !== "Keine Angabe" ? details.releaseDate.split("-")[0] : "";
      labelTitle = year ? `${cleanTitle} (${year})` : cleanTitle;
      copyText = year ? `${cleanTitle} ${year}` : cleanTitle;
      tgSearchUrl = `tg://search?query=${safeEncodeParam(copyText)}`;
      tmdbUrl = `https://www.themoviedb.org/${typeCode === "m" ? "movie" : "tv"}/${itemId}?language=de-DE`;
      openInBotCallback = `sdet_${typeCode}_${itemId}`;
    } else if (spec.kind === "col") {
      const colId = spec.colId;
      const curated = FEATURED_COLLECTIONS.find(c => String(c.id) === String(colId));
      const colDetails = curated ? null : await fetchCollectionDetails(env, colId);
      const colName = curated?.name || colDetails?.name || memoryFallback.get(`col_name_${colId}`) || `Filmreihe #${colId}`;
      labelTitle = colName;
      copyText = colName;
      tgSearchUrl = `tg://search?query=${safeEncodeParam(colName)}`;
      tmdbUrl = `https://www.themoviedb.org/collection/${colId}?language=de-DE`;
      openInBotCallback = `col_${colId}_m_`;
    } else if (spec.kind === "uni") {
      const uniKey = spec.uniKey;
      const uniObj = CINEMATIC_UNIVERSES.find(u => u.id === uniKey);
      const uniName = uniObj ? uniObj.name : "Filmuniversum";
      labelTitle = uniName;
      copyText = uniObj ? (uniObj.shortName || uniObj.name) : uniName;
      tgSearchUrl = `tg://search?query=${safeEncodeParam(copyText)}`;
      tmdbUrl = `https://www.themoviedb.org/search?query=${safeEncodeParam(copyText)}&language=de-DE`;
      openInBotCallback = `uni_${uniKey}_1`;
    } else if (spec.kind === "ep") {
      const { seriesId, seasonNumber, episodeNumber } = spec;
      const sDetails = await fetchSeriesDetails(env, seriesId);
      const seasonData = await fetchSeasonDetails(env, seriesId, seasonNumber);
      const epObj = (seasonData?.episodes || []).find(e => Number(e.episode_number) === Number(episodeNumber));
      const sName = (sDetails?.title || "Serie").replace(/\s*\(\d{4}\)$/, "").trim();
      const sCode = `S${String(seasonNumber).padStart(2, "0")}E${String(episodeNumber).padStart(2, "0")}`;
      const epName = epObj?.name || `Episode ${episodeNumber}`;
      labelTitle = `${sName} ${sCode} – ${epName}`;
      copyText = `${sName} ${sCode}`;
      tgSearchUrl = `tg://search?query=${safeEncodeParam(copyText)}`;
      tmdbUrl = `https://www.themoviedb.org/tv/${seriesId}/season/${seasonNumber}/episode/${episodeNumber}?language=de-DE`;
      openInBotCallback = `ep_${seriesId}_${seasonNumber}_all_1`;
    }

    let backBtn = { text: "🏠 Hauptmenü", callback_data: "main_menu" };
    const listCtx = memoryFallback.get(`active_list_ctx_${chatId}`);
    if (listCtx) {
      if (listCtx.mode === "col_browser") backBtn = { text: "🔙 Zurück zu den Filmreihen", callback_data: `colpage_${listCtx.page || 1}` };
      else if (listCtx.mode === "uni_browser") backBtn = { text: "🔙 Zurück zu den Filmuniversen", callback_data: `unipage_${listCtx.page || 1}` };
      else if (listCtx.mode === "col") backBtn = { text: "🔙 Zurück zur Filmreihe", callback_data: `col_${listCtx.id}_${listCtx.originType || "m"}_${listCtx.originId || ""}` };
      else if (listCtx.mode === "uni") backBtn = { text: "🔙 Zurück zum Filmuniversum", callback_data: `uni_${listCtx.id}_${listCtx.page || 1}` };
      else if (listCtx.mode === "per") backBtn = { text: "🔙 Zurück zur Filmografie", callback_data: `per_${listCtx.id}_${listCtx.originType || "m"}_${listCtx.originId || ""}` };
      else if (listCtx.mode === "gbrowse") backBtn = { text: "🔙 Zurück zur Genre-Liste", callback_data: `gbrowse_${listCtx.typeCode}_${listCtx.genreId}_${listCtx.modeKey}_${listCtx.page || 1}` };
      else if (listCtx.mode === "ybrowse") backBtn = { text: "🔙 Zurück zur Jahres-Liste", callback_data: `ybrowse_${listCtx.typeCode}_${listCtx.year}_${listCtx.modeKey}_${listCtx.page || 1}_${listCtx.originId || ""}` };
      else if (listCtx.mode === "ep_list") backBtn = { text: "🔙 Zurück zur Episodenliste", callback_data: `ep_${listCtx.seriesId}_${listCtx.seasonNumber}_${listCtx.viewMode}_${listCtx.page || 1}` };
    }

    const text =
      `🔍 *WIE MÖCHTEST DU SUCHEN?*\n` +
      `🎬 *${escapeMd(labelTitle)}*\n` +
      `${SEP}\n` +
      `📋 *Kopieren (antippen):* \`${copyText.replace(/`/g, "'")}\`\n` +
      `▸ 🔎 [In Telegram suchen](${tgSearchUrl})\n` +
      `▸ 🌐 [Direkt bei TMDB öffnen](${tmdbUrl})`;

    const inline_keyboard = [
      [
        { text: "🔎 In Telegram suchen", url: tgSearchUrl },
        { text: "🌐 Auf TMDB öffnen", url: tmdbUrl }
      ]
    ];
    if (openInBotCallback) {
      inline_keyboard.push([{ text: "🤖 Im Bot öffnen", callback_data: openInBotCallback }]);
    }
    inline_keyboard.push([backBtn]);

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

  // "Wo suchen?" Auswahlmenü bei Klick auf 🔍 in der Merkliste
  async function showWishlistWhereToSearchMenu(env, chatId, itemUid, messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);
    const list = await getSavedList(env, chatId);
    const item = list.find(i => String(i.uid) === String(itemUid));

    if (!item) {
      await displaySavedList(env, chatId, messageId);
      return;
    }

    const epSeasonNum = item.seasonNumber != null ? Number(item.seasonNumber) : 1;
    const titleWithYear = item.contentType === "episode"
      ? `${item.seriesTitle || ""} S${String(epSeasonNum).padStart(2, "0")}E${String(item.episodeNumber || 1).padStart(2, "0")}`.trim()
      : (item.year && item.year !== "K. A." ? `${item.title} ${item.year}` : item.title);
    const tgSearchUrl = `tg://search?query=${safeEncodeParam(titleWithYear)}`;
    const tmdbType = item.contentType === "series" || item.contentType === "episode" ? "tv" : "movie";
    const tmdbIdTarget = item.contentType === "episode" ? item.seriesId : item.tmdbId;
    const tmdbUrl = tmdbIdTarget
      ? `https://www.themoviedb.org/${tmdbType}/${tmdbIdTarget}?language=de-DE`
      : `https://www.themoviedb.org/search?query=${safeEncodeParam(item.title)}&language=de-DE`;

    const text =
      `🔍 *WIE MÖCHTEST DU SUCHEN?*\n` +
      `🎬 *${escapeMd(item.title)}* (${escapeMd(item.year || "K.A.")})\n` +
      `${SEP}\n` +
      `📋 *Kopieren (antippen):* \`${titleWithYear.replace(/`/g, "'")}\`\n` +
      `▸ 🔎 [In Telegram suchen](${tgSearchUrl})\n` +
      `▸ 🌐 [Direkt bei TMDB öffnen](${tmdbUrl})`;

    const inline_keyboard = [
      [
        { text: "🔎 In Telegram suchen", url: tgSearchUrl },
        { text: "🌐 Auf TMDB öffnen", url: tmdbUrl }
      ],
      [{ text: "🤖 Details im Bot öffnen", callback_data: item.contentType === "episode" && item.seriesId ? `ep_${item.seriesId}_${epSeasonNum}_all_1` : `sd_${item.uid}` }],
      [{ text: "🔙 Zurück zur Merkliste", callback_data: "wl_back" }]
    ];

    if (messageId) {
      await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard } });
      await setActiveMenu(env, chatId, messageId);
    } else {
      const sent = await sendMessage(chatId, text, { reply_markup: { inline_keyboard } });
      if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
    }
  }

  // ============================================================================
  // SPEICHERORT-ÜBERSICHT FÜR BEREITS GESPEICHERTE FILME ("💾 In Merkliste" angetippt)
  // Zeigt alle Pfade (falls mehrfach gespeichert), "💾 Merkliste zeigen" & "🗑️ Film löschen"
  // ============================================================================
  async function showSavedItemLocationsMenu(env, chatId, typeCode, itemId, messageId = null) {
    const { sendMessage, editMessageText, getBotUsername } = tgApi(env);
    const botUsername = await getBotUsername(env);
    const fullList = await getSavedList(env, chatId);
    const folders = await getFolders(env, chatId);

    const contentType = typeCode === "m" ? "movie" : "series";
    const instances = fullList.filter(
      i => String(i.tmdbId) === String(itemId) && (!i.contentType || i.contentType === contentType)
    );

    if (instances.length === 0) {
      await showSaveDestinationMenu(env, chatId, typeCode, itemId, messageId);
      return;
    }

    const itemTitle = instances[0]?.title || memoryFallback.get(`title_cache_${typeCode}_${itemId}`) || `Titel #${itemId}`;
    const itemYear = instances[0]?.year || "";

    let pathsText = "";
    instances.forEach((inst, idx) => {
      const isLast = idx === instances.length - 1;
      const branch = isLast ? "└" : "├";
      const delInstLink = makeBotLink(botUsername, `delc_${inst.uid}`);
      if (!inst.folderId || inst.folderId === "cat_movies") {
        const movLink = makeBotLink(botUsername, "wlo_cat_movies");
        pathsText += `${branch} 🎬 *[Merkliste ▸ Filme](${movLink})*  •  [🗑️](${delInstLink})\n`;
      } else if (inst.folderId === "cat_act") {
        const actLink = makeBotLink(botUsername, "wlo_cat_act");
        pathsText += `${branch} 🎭 *[Merkliste ▸ Schauspieler](${actLink})*  •  [🗑️](${delInstLink})\n`;
      } else if (inst.folderId === "cat_dir") {
        const dirLink = makeBotLink(botUsername, "wlo_cat_dir");
        pathsText += `${branch} 🎬 *[Merkliste ▸ Regisseure](${dirLink})*  •  [🗑️](${delInstLink})\n`;
      } else {
        const fObj = folders.find(f => f.id === inst.folderId);
        const fName = fObj ? fObj.name : "Ordner";
        const catLabel = fObj?.type === "collection"
          ? "🍿 Filmkollektionen ▸ "
          : fObj?.type === "universe"
            ? "🌌 Universen ▸ "
            : fObj?.type === "series_show"
              ? "📺 Serien ▸ "
              : "📁 Ordner ▸ ";
        const folderLink = makeBotLink(botUsername, `wlo_${inst.folderId}`);
        pathsText += `${branch} ${catLabel}*[${escapeMd(fName)}](${folderLink})*  •  [🗑️](${delInstLink})\n`;
      }
    });

    const countInfo = instances.length > 1
      ? `📌 *${instances.length}x in deiner Merkliste gespeichert:*`
      : `📌 *Aktueller Speicherort in deiner Merkliste:*`;

    const text =
      `💾 *TITEL IN DEINER MERKLISTE*\n` +
      `🎬 *${escapeMd(itemTitle)}*${itemYear && itemYear !== "K. A." ? ` (${escapeMd(itemYear)})` : ""}\n` +
      `${SEP}\n` +
      `${countInfo}\n` +
      `${pathsText}\n` +
      `💡 _Tippe auf einen Pfad zum Öffnen oder wähle unten eine Aktion:_`;

    const inline_keyboard = [
      [
        { text: "💾 Merkliste zeigen", callback_data: "show_saved" },
        { text: "🗑️ Film löschen", callback_data: `delallitem_${typeCode}_${itemId}` }
      ],
      [
        { text: "➕ In weiterem Ordner speichern", callback_data: `sc_force_${typeCode}_${itemId}` }
      ],
      [
        { text: "🔙 Zurück zum Titel", callback_data: `sdet_${typeCode}_${itemId}` }
      ]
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

  // Automatische Ziel-Erkennung beim Speichern (je nachdem wo sich der User befindet!)
  async function resolveAutoSaveTarget(env, chatId, typeCode, itemId) {
    const listCtx = memoryFallback.get(`active_list_ctx_${chatId}`);
    const activeCol = memoryFallback.get(`active_col_${chatId}`);

    if (listCtx && listCtx.mode === "uni" && listCtx.id) {
      const uniObj = CINEMATIC_UNIVERSES.find(u => u.id === listCtx.id);
      const uniName = uniObj ? uniObj.name : (memoryFallback.get(`uni_name_${listCtx.id}`) || "Filmuniversum");
      return {
        mode: "uni",
        refId: listCtx.id,
        name: uniName,
        buttonLabel: `💾 Einfach speichern (🌌 ${uniName.slice(0, 22)})`
      };
    }

    if ((listCtx && listCtx.mode === "col" && listCtx.id) || (activeCol && activeCol.id)) {
      const colId = (listCtx && listCtx.mode === "col" ? listCtx.id : activeCol.id);
      const colName = memoryFallback.get(`col_name_${colId}`) || activeCol?.name || "Filmkollektion";
      return {
        mode: "col",
        refId: colId,
        name: colName,
        buttonLabel: `💾 Einfach speichern (🍿 ${colName.slice(0, 22)})`
      };
    }

    if (listCtx && listCtx.mode === "per" && listCtx.id) {
      const pData = await fetchPersonDetails(env, listCtx.id);
      const isDir = pData?.department === "Directing";
      const pName = pData?.name || memoryFallback.get(`person_name_${listCtx.id}`) || "Person";
      return {
        mode: isDir ? "cat_dir" : "cat_act",
        refId: listCtx.id,
        personName: pName,
        name: isDir ? `Regisseure (${pName})` : `Schauspieler (${pName})`,
        buttonLabel: isDir ? `💾 Einfach speichern (🎬 Regisseure)` : `💾 Einfach speichern (🎭 Schauspieler)`
      };
    }

    if (typeCode === "s") {
      const sDetails = await fetchSeriesDetails(env, itemId);
      const sTitle = (sDetails?.title || memoryFallback.get(`title_cache_s_${itemId}`) || "Serie").replace(/\s*\(\d{4}\)$/, "").trim();
      return {
        mode: "series_show",
        refId: itemId,
        name: sTitle,
        buttonLabel: `💾 Einfach speichern (📺 Serien ▸ ${sTitle.slice(0, 18)})`
      };
    }

    return {
      mode: "cat_movies",
      refId: null,
      name: "Filme",
      buttonLabel: "💾 Einfach speichern (🎬 Filme)"
    };
  }

  // Ordner-Auswahl beim Speichern eines Films (mit deutlichem Ausrufezeichen-Hinweis ❗ & automatischer Kategorie-Zuordnung)
  async function showSaveDestinationMenu(env, chatId, typeCode, itemId, messageId = null, filterQuery = "") {
    const { sendMessage, editMessageText } = tgApi(env);
    const folders = await cleanupEmptyFolders(env, chatId);
    const itemTitle = memoryFallback.get(`title_cache_${typeCode}_${itemId}`) || `Titel #${itemId}`;
    const autoTarget = await resolveAutoSaveTarget(env, chatId, typeCode, itemId);

    let visibleFolders = folders;
    if (filterQuery) {
      const q = filterQuery.toLowerCase();
      visibleFolders = folders.filter(f => f.name.toLowerCase().includes(q));
    }

    const text =
      `❗ *NOCH NICHT GESPEICHERT!* ❗\n` +
      `⚠️ _Bitte bestätige unten mit einem Tipp auf Speichern:_\n` +
      `${SEP}\n` +
      `🎬 *${escapeMd(itemTitle)}*\n` +
      `🧭 Automatische Zuordnung: *${escapeMd(autoTarget.name)}*\n` +
      (filterQuery ? `🔍 _Ordner-Filter: "${escapeMd(filterQuery)}"_\n` : "") +
      `📂 Tippe auf *„💾 Einfach speichern“* oder wähle eine andere Kategorie:`;

    const inline_keyboard = [
      [{ text: autoTarget.buttonLabel, callback_data: `svto_${typeCode}_${itemId}_main` }],
      [
        { text: "🎬 Filme", callback_data: `svto_${typeCode}_${itemId}_cat_movies` },
        { text: "🎭 Schauspieler", callback_data: `svto_${typeCode}_${itemId}_cat_act` },
        { text: "🎬 Regisseure", callback_data: `svto_${typeCode}_${itemId}_cat_dir` }
      ],
      [{ text: "➕ Neuen eigenen Ordner erstellen", callback_data: `svnewf_${typeCode}_${itemId}` }]
    ];

    if (folders.length > 0) {
      inline_keyboard.push([
        { text: "🔍 Ordner suchen", callback_data: `svsearchf_${typeCode}_${itemId}` }
      ]);
    }

    for (const f of visibleFolders.slice(0, 6)) {
      const icon = f.type === "collection" ? "🍿" : f.type === "universe" ? "🌌" : f.type === "series_show" ? "📺" : "📁";
      inline_keyboard.push([
        { text: `💾 ${icon} ${f.name}`, callback_data: `svto_${typeCode}_${itemId}_${f.id}` }
      ]);
    }

    inline_keyboard.push([
      { text: "🔙 Abbrechen / Zurück zum Titel", callback_data: `sdet_${typeCode}_${itemId}` }
    ]);

    if (messageId) {
      await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard } });
      await setActiveMenu(env, chatId, messageId);
    } else {
      const sent = await sendMessage(chatId, text, { reply_markup: { inline_keyboard } });
      if (sent && sent.result) await setActiveMenu(env, chatId, sent.result.message_id);
    }
  }

  // Ordner-Umbenennen-Menü mit Check-Button: "Kollektionsverlinkung auflösen? ✅ / ❌"
  async function showFolderRenamePrompt(env, chatId, folderId, unlinkToggle = false, messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);
    const folders = await getFolders(env, chatId);
    const folder = folders.find(f => f.id === folderId);

    if (!folder) {
      await displaySavedList(env, chatId, messageId);
      return;
    }

    const hasLink = !!(folder.linked && folder.tmdbRefId);
    let text =
      `✏️ *ORDNER UMBENENNEN*\n` +
      `📁 Aktuell: *${escapeMd(folder.name)}*\n`;

    if (hasLink) {
      text += `🔗 TMDB-Ref: _${escapeMd(folder.originalName || "Kollektion")}_\n`;
    }
    text +=
      `${SEP}\n` +
      `✍️ Schreibe den neuen Ordnernamen jetzt in den Chat:`;

    const inline_keyboard = [];
    if (hasLink) {
      inline_keyboard.push([
        {
          text: `🔗 Kollektionsverlinkung auflösen? ${unlinkToggle ? "✅" : "❌"}`,
          callback_data: `ftoglink_${folderId}_${unlinkToggle ? "0" : "1"}`
        }
      ]);
    }
    inline_keyboard.push([
      { text: "❌ Abbrechen", callback_data: "wl_back" }
    ]);

    let targetMsgId = messageId;
    if (messageId) {
      await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard } });
    } else {
      const sent = await sendMessage(chatId, text, { reply_markup: { inline_keyboard } });
      if (sent && sent.result) targetMsgId = sent.result.message_id;
    }
    await setUserPromptState(env, chatId, targetMsgId, "rename_folder", { folderId, unlink: unlinkToggle });
  }

  // Radar-Ladeanimation
  async function sendLoadingPlaceholder(env, chatId, retryAction = "trigger_search", searchTargetLabel = "", customSubtitle = "") {
    const { sendMessage } = tgApi(env);
    const settings = await getUserSettings(env, chatId);

    const safeTarget = searchTargetLabel ? escapeMd(searchTargetLabel) : "";
    const subtitle = customSubtitle
      ? `${customSubtitle}`
      : (safeTarget ? `⚡ Suche besten Treffer für: *${safeTarget}*` : `⚡ Suche besten Treffer...`);

    const loadingText =
      `🔮 *QUANTEN-RADAR SCANNT*\n` +
      `${subtitle}\n` +
      `${SEP}\n` +
      `🛡️ _Aktive Filter (antippen zum Ändern):_`;

    const inline_keyboard = [
      ...buildQuickFilterRows(settings),
      [
        { text: "🔄 Neu starten", callback_data: retryAction },
        { text: "❌ Abbrechen", callback_data: "main_menu" }
      ]
    ];
    if (isGroupOrChannelChat(chatId)) {
      inline_keyboard.push([{ text: "✖️ Vorgang beenden", callback_data: "close_bot_msg" }]);
    }

    const res = await sendMessage(chatId, loadingText, { reply_markup: { inline_keyboard } });
    return res && res.result ? res.result.message_id : null;
  }

  // ============================================================================
  // EINHEITLICHER TELEGRAM TEILEN-POST GENERATOR (Für Bot, Inline-Bot & Mini-App)
  // ============================================================================
  function detectUniverseForItem(details, itemId) {
    if (!details && !itemId) return null;
    const numId = Number(itemId);
    const colId = Number(details?.collection?.id || 0);
    const compIds = Array.isArray(details?.companyIds) ? details.companyIds.map(Number) : [];
    const titleLower = String(details?.title || details?.name || "").toLowerCase();
    for (const u of CINEMATIC_UNIVERSES) {
      if (Array.isArray(u.movieIds) && u.movieIds.includes(numId)) return u;
      if (colId && Array.isArray(u.collectionIds) && u.collectionIds.includes(colId)) return u;
      if (u.companyId && compIds.includes(Number(u.companyId))) return u;
    }
    if (titleLower.includes("star wars") || titleLower.includes("mandalorian") || titleLower.includes("andor") || titleLower.includes("ahsoka")) {
      return CINEMATIC_UNIVERSES.find(u => u.id === "starwars") || null;
    }
    if (titleLower.includes("star trek")) {
      return CINEMATIC_UNIVERSES.find(u => u.id === "startrek") || null;
    }
    return null;
  }

  function buildUnifiedTelegramSharePost({
    typeCode = "m",
    itemId = "",
    title = "Unbekannt",
    releaseYear = "",
    voteAverage = "K. A.",
    genres = "",
    fsk = "",
    overview = "",
    posterUrl = "",
    botUsername = ""
  }) {
    const isSeries = typeCode === "s";
    const typeLabel = isSeries ? "📺 SERIE" : "🎬 FILM";
    const tmdbType = isSeries ? "tv" : "movie";
    const cleanTitle = String(title || "Unbekannt").replace(/\s*\(\d{4}\)$/, "").trim();
    const yr = releaseYear && releaseYear !== "K. A." && releaseYear !== "Keine Angabe" ? String(releaseYear).split("-")[0] : "";
    const titleWithYear = yr ? `${cleanTitle} (${yr})` : cleanTitle;
    const copyTitle = yr ? `${cleanTitle} ${yr}` : cleanTitle;
    const tmdbUrl = `https://www.themoviedb.org/${tmdbType}/${itemId}?language=de-DE`;
    const targetTitleUrl = posterUrl || tmdbUrl;
    const botDeepLink = botUsername
      ? `https://t.me/${botUsername}?start=${typeCode}_${itemId}`
      : tmdbUrl;
    const tmaDeepLink = botUsername
      ? `https://t.me/${botUsername}?startapp=${typeCode}_${itemId}`
      : botDeepLink;
    const shortGenres = genres && genres !== "K. A." && genres !== "Keine Angabe"
      ? String(genres).split(",").slice(0, 4).map(s => s.trim()).join(", ")
      : "";
    const fskShort = fsk ? formatFskDisplay(fsk) : "";
    const rawOverview = String(overview || "").trim();
    let shortPlainOverview = rawOverview;
    if (shortPlainOverview.length > 260) {
      shortPlainOverview = shortPlainOverview.slice(0, 257).replace(/\s+\S*$/, "") + "…";
    }

    const metaParts = [`⭐ ${escapeMdV2(String(voteAverage))}`];
    if (fskShort && fskShort !== "K. A.") metaParts.push(`🔞 ${escapeMdV2(fskShort)}`);
    if (shortGenres) metaParts.push(`🎞️ ${escapeMdV2(shortGenres)}`);

    const sepV2 = escapeMdV2(SEP);
    const quotePart = rawOverview ? `${sepV2}\n${formatMdV2ExpandableQuote(rawOverview, 600)}\n` : `${sepV2}\n`;

    const markdownText =
      `*${escapeMdV2(typeLabel)}*  •  ${metaParts.join("  •  ")}\n` +
      `🎬 ${formatMdV2Link(titleWithYear, botDeepLink, true)}\n` +
      `📋 *Kopieren:* \`${escapeMdV2Code(copyTitle)}\`\n` +
      quotePart +
      `👉 ${formatMdV2Link("🤖 Im Film & Serien Bot öffnen", botDeepLink, true)}  •  ${formatMdV2Link("📱 Mini-App", tmaDeepLink, true)}`;

    const plainShareText =
      `${typeLabel} • ⭐ ${voteAverage}${fskShort ? ` • 🔞 ${fskShort}` : ""}${shortGenres ? ` • 🎞️ ${shortGenres}` : ""}\n` +
      `🎬 ${titleWithYear}\n` +
      (shortPlainOverview ? `\n${shortPlainOverview}\n` : "\n") +
      `👉 Im Film & Serien Bot öffnen: ${botDeepLink}`;

    return {
      markdownText,
      parseMode: "MarkdownV2",
      plainShareText,
      targetTitleUrl,
      botDeepLink,
      tmaDeepLink,
      titleWithYear,
      copyTitle
    };
  }

  // ============================================================================
  // 2-KLICK TITEL-AKTIONSMENÜ (MarkdownV2 + Bot API 8/9 Copy & Styled Buttons)
  // ============================================================================
  async function showTitleActionMenu(env, chatId, typeCode, itemId) {
    const { sendMessage, deleteMessage, getBotUsername } = tgApi(env);
    await clearExtraMessage(env, chatId, deleteMessage);

    const contentType = typeCode === "m" ? "movie" : "series";
    const details = contentType === "movie"
      ? await fetchMovieDetails(env, itemId)
      : await fetchSeriesDetails(env, itemId);

    const botUsername = await getBotUsername(env);
    const cleanTitle = (details?.title || memoryFallback.get(`title_cache_${typeCode}_${itemId}`) || `Titel #${itemId}`).replace(/\s*\(\d{4}\)$/, "").trim();
    const releaseYear = details?.releaseDate && details.releaseDate !== "Keine Angabe"
      ? details.releaseDate.split("-")[0]
      : "";
    const titleWithYear = releaseYear ? `${cleanTitle} ${releaseYear}` : cleanTitle;

    const tgSearchUrl = `tg://search?query=${safeEncodeParam(titleWithYear)}`;
    const tmdbType = contentType === "movie" ? "movie" : "tv";
    const tmdbUrl = `https://www.themoviedb.org/${tmdbType}/${itemId}?language=de-DE`;
    const shareDeepLink = makeBotLink(botUsername, `sh_${typeCode}_${itemId}`, tmdbUrl);

    const providerButtons = buildStreamingProviderButtons(details);
    const providerLinksText = providerButtons.length > 0
      ? providerButtons.map(pb => `▸ ${pb.icon} ${formatMdV2Link(`In ${pb.shortLabel} öffnen`, pb.url, false)}`).join("\n") + "\n"
      : "";

    const sepV2 = escapeMdV2(SEP);
    const text =
      `🎬 *${escapeMdV2("TITEL-AKTIONEN")}*\n` +
      `${sepV2}\n` +
      `📋 *${escapeMdV2("Kopieren (einfach antippen):")}*\n` +
      `\`${escapeMdV2Code(titleWithYear)}\`\n\n` +
      providerLinksText +
      `▸ 🔎 ${formatMdV2Link("In Telegram suchen", tgSearchUrl, false)}\n` +
      `▸ 🌐 ${formatMdV2Link("Auf TMDB öffnen", tmdbUrl, false)}\n` +
      `▸ 📤 ${formatMdV2Link("Titel als Post teilen", shareDeepLink, false)}`;

    const inline_keyboard = [
      [
        { text: "📋 Titel + Jahr kopieren", copy_text: { text: titleWithYear } },
        { text: "📋 Nur Titel kopieren", copy_text: { text: cleanTitle } }
      ]
    ];
    const effectiveWebAppBase = String(env.WEBAPP_URL || env.WEBHOOK_URL || "https://teleport.sonhartmann-1997.workers.dev/").replace(/\/$/, "");
    if (effectiveWebAppBase && !isGroupOrChannelChat(chatId)) {
      const signedDetailWebAppUrl = await buildSignedWebAppUrl(env, effectiveWebAppBase, chatId, { openType: typeCode, openId: itemId });
      inline_keyboard.push([
        { text: "🍿 Direkt in Mini-App öffnen", web_app: { url: signedDetailWebAppUrl } }
      ]);
    }
    for (let i = 0; i < providerButtons.length; i += 2) {
      inline_keyboard.push(
        providerButtons.slice(i, i + 2).map(pb => ({ text: pb.buttonText, url: pb.url }))
      );
    }
    inline_keyboard.push(
      [
        { text: "📤 Direkt an Chat teilen", switch_inline_query: `share_${typeCode}_${itemId}`, style: "primary" }
      ],
      [
        { text: "🔙 Zurück zur Detailansicht", callback_data: `back_overlay_${typeCode}_${itemId}` },
        { text: "✖️ Schließen", callback_data: "close_fdesc" }
      ]
    );

    const sent = await sendMessage(chatId, text, {
      parse_mode: "MarkdownV2",
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard }
    });
    if (sent && sent.result) {
      await setExtraMessage(env, chatId, sent.result.message_id);
    }
  }

  // ============================================================================
  // TEILEN-POST GENERIEREN (100% einheitlich mit Inline-Bot & Mini-App + MarkdownV2)
  // ============================================================================
  async function showSharePostOverlay(env, chatId, typeCode, itemId) {
    const { sendMessage, deleteMessage, getBotUsername } = tgApi(env);
    await clearExtraMessage(env, chatId, deleteMessage);

    const contentType = typeCode === "m" ? "movie" : "series";
    const [botUsername, details] = await Promise.all([
      getBotUsername(env),
      contentType === "movie"
        ? fetchMovieDetails(env, itemId)
        : fetchSeriesDetails(env, itemId)
    ]);

    const cleanTitle = (details?.title || memoryFallback.get(`title_cache_${typeCode}_${itemId}`) || `Titel #${itemId}`)
      .replace(/\s*\(\d{4}\)$/, "")
      .trim();
    const releaseYear = details?.releaseDate && details.releaseDate !== "Keine Angabe"
      ? details.releaseDate.split("-")[0]
      : "";
    const voteAverage = details?.vote_average ? `${Math.round(details.vote_average * 10) / 10} / 10` : "Keine Angabe";
    const posterUrl = resolvePosterUrl(details?.poster_path, "w780", details?.external_poster_url || details?.backdrop_path || "") || PLACEHOLDER_POSTER;

    const unified = buildUnifiedTelegramSharePost({
      typeCode,
      itemId,
      title: cleanTitle,
      releaseYear,
      voteAverage,
      genres: details?.genres || "",
      fsk: details?.fsk || "",
      overview: details?.overview || "",
      posterUrl,
      botUsername
    });

    const directShareUrl = `https://t.me/share/url?url=${encodeURIComponent(unified.botDeepLink)}&text=${encodeURIComponent(unified.plainShareText)}`;

    const titleWithYear = releaseYear ? `${cleanTitle} (${releaseYear})` : cleanTitle;
    const inline_keyboard = [
      [
        { text: "📤 Inline an Chat senden", switch_inline_query: `share_${typeCode}_${itemId}`, style: "primary" },
        { text: "📲 Über Telegram teilen", url: directShareUrl, style: "primary" }
      ],
      [
        { text: "📋 Titel kopieren", copy_text: { text: titleWithYear } }
      ],
      [
        { text: "🔙 Zurück zur Detailansicht", callback_data: `back_overlay_${typeCode}_${itemId}` },
        { text: "✖️ Schließen", callback_data: "close_fdesc" }
      ]
    ];

    const sent = await sendMessage(chatId, unified.markdownText, {
      parse_mode: "MarkdownV2",
      link_preview_options: {
        is_disabled: false,
        url: unified.targetTitleUrl,
        prefer_large_media: true,
        show_above_text: true
      },
      reply_markup: { inline_keyboard }
    });
    if (sent && sent.result) {
      await setExtraMessage(env, chatId, sent.result.message_id);
    }
  }

  // ============================================================================
  // KOMPLETTE BESCHREIBUNG / ÜBERSETZUNG ALS 4.096-ZEICHEN MARKDOWNV2 OVERLAY
  // ============================================================================
  async function sendFullDescriptionOverlay(env, chatId, typeCode, itemId, callbackId = null) {
    const { sendMessage, deleteMessage, answerCallbackQuery } = tgApi(env);
    const details = typeCode === "m" ? await fetchMovieDetails(env, itemId) : await fetchSeriesDetails(env, itemId);
    if (!details) {
      if (callbackId) await answerCallbackQuery(callbackId, "Beschreibung konnte nicht geladen werden.", true);
      return;
    }

    const fullOverview = details.overview || "Keine Beschreibung verfügbar.";
    if (callbackId && !details.isEnglishFallback && fullOverview.length <= 195) {
      await answerCallbackQuery(callbackId, fullOverview, true);
      return;
    }

    await clearExtraMessage(env, chatId, deleteMessage);
    if (callbackId) await answerCallbackQuery(callbackId, "📖 Komplette Beschreibung geladen!");

    const cleanTitle = (details.title || "Unbekannt").replace(/\s*\(\d{4}\)$/, "").trim();
    const releaseYear = details.releaseDate && details.releaseDate !== "Keine Angabe" ? details.releaseDate.split("-")[0] : "";
    const copyableTitleWithYear = releaseYear ? `${cleanTitle} ${releaseYear}` : cleanTitle;
    const sepV2 = escapeMdV2(SEP);

    let fullText =
      `📖 *${escapeMdV2("KOMPLETTE BESCHREIBUNG")}*\n` +
      `🎬 \`${escapeMdV2Code(copyableTitleWithYear)}\`\n` +
      `${sepV2}\n`;

    if (details.isEnglishFallback) {
      const translatedDe = await translator(fullOverview, "de");
      fullText += `ℹ️ _${escapeMdV2("Auf TMDB war keine deutsche Fassung hinterlegt.")}_\n\n`;
      fullText += `🇩🇪 *${escapeMdV2("Automatische Übersetzung:")}*\n${formatMdV2ExpandableQuote(translatedDe || fullOverview, 1750)}\n\n`;
      fullText += `🇬🇧 *${escapeMdV2("Englisches Original:")}*\n${formatMdV2ExpandableQuote(fullOverview, 1750)}`;
    } else {
      fullText += formatMdV2ExpandableQuote(fullOverview, 3400);
    }

    const sentDesc = await sendMessage(chatId, fullText, {
      parse_mode: "MarkdownV2",
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [[
          { text: "🔙 Zurück zur Detailansicht", callback_data: `back_overlay_${typeCode}_${itemId}` },
          { text: "✖️ Schließen", callback_data: "close_fdesc" }
        ]]
      }
    });
    if (sentDesc && sentDesc.result) {
      await setExtraMessage(env, chatId, sentDesc.result.message_id);
    }
  }

  // @ANCHOR: ITEM_CARD
  // ============================================================================
  // DETAIL-KARTE SENDEN (4.096-Zeichen MarkdownV2 + HD-Poster via link_preview_options + Karussell + In-Place-Edit!)
  // ============================================================================
  async function sendItemCard(env, chatId, item, typeCode, genreId = null, callbackId = null, loadingMsgId = null, fetchedDetails = null, backContext = null, cardOptions = null) {
    const { answerCallbackQuery, deleteMessage, sendPhoto, sendMessage, editMessageText, getBotUsername } = tgApi(env);

    try {
      const itemId = item.id;
      if (!itemId) throw new Error("Ungültige Item ID");

      // Speichere oder lese Herkunfts-Kontext für "Zurück zu Filmreihe / Universum / Facette / Merkliste"
      let effectiveBackContext = backContext;
      if (backContext && typeof backContext === "object" && (backContext.mode === "from_col" || backContext.mode === "from_uni" || backContext.mode === "from_facet")) {
        memoryFallback.set(`card_origin_${chatId}_${typeCode}_${itemId}`, backContext);
      } else if (backContext === "saved") {
        memoryFallback.set(`card_origin_${chatId}_${typeCode}_${itemId}`, "saved");
      } else if (backContext === "keep_origin") {
        effectiveBackContext = memoryFallback.get(`card_origin_${chatId}_${typeCode}_${itemId}`) || null;
      } else {
        memoryFallback.delete(`card_origin_${chatId}_${typeCode}_${itemId}`);
      }
      memoryFallback.set(`active_list_ctx_${chatId}`, { type: "card", typeCode, itemId });

      const contentType = typeCode === "m" ? "movie" : "series";
      const [details, isBotVip] = await Promise.all([
        fetchedDetails
          ? Promise.resolve(fetchedDetails)
          : (contentType === "movie" ? fetchMovieDetails(env, itemId) : fetchSeriesDetails(env, itemId)),
        typeof canSeeBotVipInfo === "function" ? canSeeBotVipInfo(env, chatId) : Promise.resolve(false)
      ]);

      if (!details) throw new Error("Details nicht geladen");

      const [trailerKey, botUsername, vipEnriched] = await Promise.all([
        details.trailerKey !== undefined
          ? Promise.resolve(details.trailerKey)
          : fetchYouTubeTrailer(env, itemId, contentType, details),
        getBotUsername(env),
        isBotVip && typeof attachVipQualitiesToMediaList === "function"
          ? attachVipQualitiesToMediaList(
              env,
              [{ id: itemId, media_type: contentType === "series" ? "tv" : "movie" }],
              typeCode,
              true
            ).catch(() => [])
          : Promise.resolve([])
      ]);
      const vipInfo = isBotVip && Array.isArray(vipEnriched) && vipEnriched[0] ? vipEnriched[0] : null;
      const vipQuality = isBotVip ? String(vipInfo?.vipQuality || "").trim() : "";

      const title = item.title || item.name || details.title || "Unbekannt";
      const releaseDateRaw = item.release_date || item.first_air_date || details.releaseDate || "";

      const releaseYear = releaseDateRaw && releaseDateRaw !== "Keine Angabe" ? releaseDateRaw.split("-")[0] : "K. A.";
      const titleWithYear = releaseYear !== "K. A." ? `${title} ${releaseYear}` : title;
      const cleanTitle = (title || "Unbekannt").replace(/\s*\(\d{4}\)$/, "").trim();

      memoryFallback.set(`title_cache_${typeCode}_${itemId}`, `${cleanTitle} (${releaseYear})`);

      // Klickbares Erscheinungsjahr öffnet das Jahres-Menü im Bot (Populär, Neueste, Älteste, Bestbewertet, Zufall)
      let formattedReleaseV2 = escapeMdV2("Keine Angabe");
      if (releaseDateRaw && releaseDateRaw.includes("-")) {
        const parts = releaseDateRaw.split("-");
        if (parts.length === 3) {
          const yearDeepLink = makeBotLink(botUsername, `yr_${typeCode}_${parts[0]}_${itemId}`, `tg://search?query=${safeEncodeParam(parts[0])}`);
          formattedReleaseV2 = `${escapeMdV2(`${parts[2]}.${parts[1]}.`)}${formatMdV2Link(parts[0], yearDeepLink, false)}`;
        }
      }

      const overview = String(details.overview || item.overview || "Keine Beschreibung verfügbar.").trim();
      const isEnglishFallback = !!details.isEnglishFallback;

      const rawVote = item.vote_average || details.vote_average;
      const voteAverage = rawVote ? `${Math.round(rawVote * 10) / 10} / 10` : "Keine Angabe";

      const posterPath = item.poster_path || details.poster_path;
      const extPoster = item.external_poster_url || details.external_poster_url || "";
      const backdropPath = item.backdrop_path || details.backdrop_path;
      const candidatePosters = [];
      const primaryW780 = resolvePosterUrl(posterPath, "w780", extPoster);
      const primaryW500 = resolvePosterUrl(posterPath, "w500", extPoster);
      const backdropW780 = resolvePosterUrl(backdropPath, "w780", "");
      if (primaryW780) candidatePosters.push(primaryW780);
      if (primaryW500 && primaryW500 !== primaryW780) candidatePosters.push(primaryW500);
      if (extPoster) {
        const cleanExt = resolvePosterUrl(extPoster, "w780", "");
        if (cleanExt && !candidatePosters.includes(cleanExt)) candidatePosters.push(cleanExt);
      }
      if (backdropW780 && !candidatePosters.includes(backdropW780)) candidatePosters.push(backdropW780);
      candidatePosters.push(PLACEHOLDER_POSTER);

      const clickableGenresV2 = formatGenreLinksV2(details.genresList, details.genres, botUsername, typeCode, itemId, 5);
      const clickableDirectorsV2 = formatPersonLinksV2(details.directorsList, details.directors || "Keine Angabe", botUsername, typeCode, itemId, 4);
      const clickableCastsV2 = formatPersonLinksV2(details.castList, details.casts, botUsername, typeCode, itemId, 6);

      const searchUrl = `tg://search?query=${safeEncodeParam(titleWithYear)}`;
      const tmdbType = contentType === "movie" ? "movie" : "tv";
      const tmdbUrl = `https://www.themoviedb.org/${tmdbType}/${itemId}?language=de-DE`;

      const shareUrl = makeBotLink(botUsername, `sh_${typeCode}_${itemId}`, tmdbUrl);
      const titleActionLink = makeBotLink(botUsername, `tact_${typeCode}_${itemId}`, tmdbUrl);
      const fullDescLink = makeBotLink(botUsername, `fdesc_${typeCode}_${itemId}`, tmdbUrl);
      const simDeepLink = makeBotLink(botUsername, `sim_${typeCode}_${itemId}`, tmdbUrl);

      const typeHeaderV2 = contentType === "movie" ? "🎬 *FILM*" : "📺 *SERIE*";
      const fskCleanDisplay = formatFskDisplay(details.fsk);
      const fskCode = (String(details.fsk || "").match(/\d+/)?.[0]) || "unk";
      const fskLinkV2 = formatMdV2Link(
        fskCleanDisplay,
        makeBotLink(botUsername, `fskf_${fskCode}_${typeCode}_${itemId}`, tmdbUrl),
        false
      );
      const firstGenreId = Array.isArray(details.genresList) && details.genresList[0]?.id ? String(details.genresList[0].id) : "";
      const ratingLinkV2 = firstGenreId
        ? formatMdV2Link(voteAverage, makeBotLink(botUsername, `gtop_${typeCode}_${firstGenreId}`, tmdbUrl), false)
        : escapeMdV2(voteAverage);

      const shortCountryName = shortenCountry(details.country);
      let countryDisplayV2 = escapeMdV2(shortCountryName);
      if (details.countryCode && shortCountryName !== "K. A.") {
        const cCode = String(details.countryCode).toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
        if (cCode.length === 2) {
          memoryFallback.set(`country_name_${cCode}`, shortCountryName);
          countryDisplayV2 = formatMdV2Link(
            shortCountryName,
            makeBotLink(botUsername, `ctry_${cCode}_${typeCode}_${itemId}`, tmdbUrl),
            false
          );
        }
      }

      const sepV2 = escapeMdV2(SEP);
      const vipBadgeV2 = isBotVip && vipQuality ? `  •  ★ *${escapeMdV2(vipQuality)}*` : "";

      const origTitleRaw = String(details.original_title || details.original_name || "").trim();
      const origLineV2 = origTitleRaw && origTitleRaw.toLowerCase() !== cleanTitle.toLowerCase()
        ? `🏷️ _${escapeMdV2(origTitleRaw.slice(0, 90))}_\n`
        : "";
      const taglineRaw = String(details.tagline || "").trim();
      const taglineLineV2 = taglineRaw ? `💬 _„${escapeMdV2(taglineRaw.slice(0, 140))}“_\n` : "";

      let statusLineV2 = "";
      if (contentType === "series") {
        const epListDeepLink = makeBotLink(botUsername, `ep_${itemId}_1_all_1`, tmdbUrl);
        const sCount = Number(details.numberOfSeasons || (Array.isArray(details.seasons) ? details.seasons.length : 0));
        const eCount = Number(details.numberOfEpisodes || 0);
        const countLabel = sCount > 0
          ? `📺 ${sCount} ${sCount === 1 ? "Staffel" : "Staffeln"}${eCount > 0 ? ` • ${eCount} Folgen` : ""}`
          : "📺 Episoden anzeigen";
        statusLineV2 = `📡 *Status:* ${escapeMdV2(details.statusText || "Keine Angabe")}  •  ${formatMdV2Link(countLabel, epListDeepLink, false)}\n`;
        if (Array.isArray(details.seasons) && details.seasons.length > 0) {
          const seasonLinks = details.seasons.slice(0, 8).map(s => {
            const sNum = Number(s.season_number);
            const sLabel = sNum === 0 ? "Specials" : `S${sNum}`;
            return formatMdV2Link(sLabel, makeBotLink(botUsername, `ep_${itemId}_${sNum}_all_1`, tmdbUrl), false);
          });
          const moreTag = details.seasons.length > 8 ? ` ${escapeMdV2(`(+${details.seasons.length - 8})`)}` : "";
          statusLineV2 += `🗂️ *Staffeln:* ${seasonLinks.join("  •  ")}${moreTag}\n`;
        }
      }

      let collectionLineV2 = "";
      if (details.collection && details.collection.id) {
        const colDeepLink = makeBotLink(botUsername, `col_${details.collection.id}_${typeCode}_${itemId}`, `https://www.themoviedb.org/collection/${details.collection.id}?language=de-DE`);
        collectionLineV2 = `🍿 *Reihe:* ${formatMdV2Link(details.collection.name, colDeepLink, false)}\n`;
      }

      const matchedUniverse = detectUniverseForItem(details, itemId);
      let universeLineV2 = "";
      if (matchedUniverse) {
        const uniDeepLink = makeBotLink(botUsername, `buni_${matchedUniverse.id}`, tmdbUrl);
        universeLineV2 = `🌌 *Universum:* ${formatMdV2Link(matchedUniverse.name, uniDeepLink, false)}\n`;
      }

      let providersLineV2 = "";
      if (details.providers) {
        const dedupedProvs = typeof cleanAndDedupeProviderNames === "function"
          ? cleanAndDedupeProviderNames(details.providers).slice(0, 5)
          : String(details.providers).split(",").map(s => s.trim()).filter(Boolean).slice(0, 5);
        if (dedupedProvs.length > 0) {
          const provLinks = dedupedProvs.map((pName, idx) => {
            const lowerP = pName.toLowerCase();
            const matchedOpt = Array.isArray(PLATFORM_OPTIONS)
              ? PLATFORM_OPTIONS.find(po => po.match.some(m => (typeof matchPlatformKeyword === "function" ? matchPlatformKeyword(lowerP, m) : lowerP.includes(m))))
              : null;
            const fallbackPid = Array.isArray(details.providerIds) && details.providerIds[idx] ? String(details.providerIds[idx]) : "";
            const platKey = matchedOpt ? matchedOpt.id : fallbackPid;
            if (platKey) {
              memoryFallback.set(`platform_name_${platKey}`, pName);
              return formatMdV2Link(pName, makeBotLink(botUsername, `plat_${platKey}_${typeCode}_${itemId}`, tmdbUrl), false);
            }
            return escapeMdV2(pName);
          });
          providersLineV2 = `📺 *Stream:* ${provLinks.join("  •  ")}\n`;
        }
      }

      let studiosLineV2 = "";
      if (Array.isArray(details.studiosList) && details.studiosList.length > 0) {
        const stuLinks = details.studiosList.filter(s => s && s.id && s.name).slice(0, 3).map(s => {
          const sid = String(s.id);
          memoryFallback.set(`studio_name_${sid}`, s.name);
          return formatMdV2Link(s.name, makeBotLink(botUsername, `stu_${sid}_${typeCode}_${itemId}`, tmdbUrl), false);
        });
        if (stuLinks.length > 0) {
          studiosLineV2 = `🏢 *Studio:* ${stuLinks.join("  •  ")}\n`;
        }
      }

      let trailerLineV2 = "";
      if (trailerKey) {
        trailerLineV2 = `🎥 *Trailer:* ${formatMdV2Link("▶️ YouTube", `https://www.youtube.com/watch?v=${trailerKey}`, false)}  •  ${formatMdV2Link("🛡️ Piped", `https://piped.video/watch?v=${trailerKey}`, false)}\n`;
      }

      const linksLineV2 = `🌐 *Links:* ${formatMdV2Link("🔎 Telegram", searchUrl, false)}  •  ${formatMdV2Link("🎬 TMDB", tmdbUrl, false)}  •  ${formatMdV2Link("✨ Ähnlich", simDeepLink, false)}`;

      const topSectionV2 =
        `${typeHeaderV2}  •  ⭐ ${ratingLinkV2}  •  🔞 ${fskLinkV2}${vipBadgeV2}\n` +
        `${formatMdV2Link(`${cleanTitle} (${releaseYear})`, titleActionLink, true)}  •  ${formatMdV2Link("📤", shareUrl, false)}\n` +
        origLineV2 +
        taglineLineV2 +
        `📋 *Kopieren:* \`${escapeMdV2Code(titleWithYear)}\`\n` +
        `${sepV2}\n`;

      const bottomSectionV2 =
        `${sepV2}\n` +
        statusLineV2 +
        collectionLineV2 +
        universeLineV2 +
        providersLineV2 +
        studiosLineV2 +
        `🎞️ *Genres:* ${clickableGenresV2}\n` +
        `⏳ *Dauer:* ${escapeMdV2(details.runtime || "Keine Angabe")}  •  🌍 ${countryDisplayV2}\n` +
        `🗓️ *Release:* ${formattedReleaseV2}\n` +
        `🎬 *Regie:* ${clickableDirectorsV2}\n` +
        `😎 *Cast:* ${clickableCastsV2}\n` +
        `${sepV2}\n` +
        trailerLineV2 +
        linksLineV2;

      // Volle 4.096-Zeichen-Ausnutzung (dank Bot API link_preview_options statt 1.024-Zeichen-Caption!)
      const baseVisibleLen = estimateMdV2VisibleLength(`${topSectionV2}${bottomSectionV2}`);
      const maxOverviewChars = Math.min(2200, Math.max(240, 3900 - baseVisibleLen - 40));
      const isOverviewTruncated = overview.length > maxOverviewChars;

      const descHeaderLineV2 = isEnglishFallback
        ? `🧐 *${escapeMdV2("Beschreibung (🇬🇧 EN):")}* ${formatMdV2Link("📖 Auf Deutsch übersetzen", fullDescLink, false)}`
        : (isOverviewTruncated
            ? `🧐 *${escapeMdV2("Beschreibung:")}* ${formatMdV2Link("📖 Komplett lesen", fullDescLink, false)}`
            : `🧐 *${escapeMdV2("Beschreibung:")}*`);

      const overviewQuoteV2 = formatMdV2ExpandableQuote(overview, maxOverviewChars);
      const messageText =
        `${topSectionV2}` +
        `${descHeaderLineV2}\n` +
        `${overviewQuoteV2}\n` +
        `${bottomSectionV2}`;

      const savedList = await getSavedList(env, chatId);
      const isAlreadySaved = savedList.some(i => (i.tmdbId && String(i.tmdbId) === String(itemId)) || i.title === title);
      const saveBtnText = isAlreadySaved ? "💾 In Merkliste" : "💾 Speichern";
      const saveCallback = isAlreadySaved
        ? `savedinfo_${typeCode}_${itemId}`
        : (details.collection && details.collection.id
            ? `csave_${details.collection.id}_${itemId}`
            : `sc_${typeCode}_${itemId}`);

      const controlButtons = [];

      // In-Place Ähnliche-Titel-Karussell (Bot API editMessageText + link_preview_options Poster-Wechsel)
      const sc = cardOptions && cardOptions.simCarousel;
      if (sc && sc.total > 1) {
        const prevIdx = (sc.index - 1 + sc.total) % sc.total;
        const nextIdx = (sc.index + 1) % sc.total;
        controlButtons.push([
          { text: "◀ Vorheriger", callback_data: `simnav_${sc.anchorType}_${sc.anchorId}_${prevIdx}` },
          { text: `✨ ${sc.index + 1}/${sc.total}`, callback_data: "noop" },
          { text: "Nächster ▶", callback_data: `simnav_${sc.anchorType}_${sc.anchorId}_${nextIdx}`, style: "primary" }
        ]);
        const shortAnchor = String(sc.anchorTitle || "Ursprungstitel").length > 20
          ? `${String(sc.anchorTitle).slice(0, 19)}…`
          : String(sc.anchorTitle || "Ursprungstitel");
        controlButtons.push([
          { text: `🔙 Zurück zu "${shortAnchor}"`, callback_data: `sdet_${sc.anchorType}_${sc.anchorId}` }
        ]);
      }

      // 1-Tap Mini-App Direktstart (nur im Privatchat; VIP-Stream-Button ausschließlich für verifizierte VIPs!)
      const effectiveWebAppBase = String(env.WEBAPP_URL || env.WEBHOOK_URL || "https://teleport.sonhartmann-1997.workers.dev/").replace(/\/$/, "");
      if (effectiveWebAppBase && !isGroupOrChannelChat(chatId)) {
        const signedDetailWebAppUrl = await buildSignedWebAppUrl(env, effectiveWebAppBase, chatId, { openType: typeCode, openId: itemId });
        const showVipStreamBtn = Boolean(isBotVip && vipQuality);
        controlButtons.push([
          {
            text: showVipStreamBtn ? `▶️ VIP-Stream (${vipQuality}) in Mini-App` : "🍿 In Mini-App öffnen",
            web_app: { url: signedDetailWebAppUrl },
            style: showVipStreamBtn ? "success" : "primary"
          }
        ]);
        if (isBotVip && !vipQuality && typeof tpV20HasBotWatchAlert === "function") {
          const canonicalAlertMid = contentType === "series" ? `tv_${itemId}` : `m_${itemId}`;
          const hasBotAlert = await tpV20HasBotWatchAlert(env, chatId, canonicalAlertMid).catch(() => false);
          controlButtons.push([
            {
              text: hasBotAlert
                ? "🔕 VIP-Benachrichtigung aktiv (ausschalten)"
                : "🔔 Benachrichtigen, sobald im VIP",
              callback_data: `vipalert_${typeCode}_${itemId}`
            }
          ]);
        }
      }

      // Direkte Streaming-Plattform-Buttons ("🔴 In Netflix öffnen", "✨ In Disney+ öffnen" usw.)
      const providerButtons = buildStreamingProviderButtons(details);
      for (let i = 0; i < providerButtons.length; i += 2) {
        controlButtons.push(
          providerButtons.slice(i, i + 2).map(pb => ({ text: pb.buttonText, url: pb.url }))
        );
      }

      // Bei Serien: Direkter Button "📺 Episoden anzeigen"
      if (contentType === "series") {
        controlButtons.push([
          { text: "📺 Episoden anzeigen", callback_data: `ep_${itemId}_1_all_1`, style: "primary" }
        ]);
      }

      // 1-Tap Quick-Actions: Ähnliche Titel (Karussell) | Native Zwischenablage (Bot API 8.0 copy_text) | Inline-Teilen
      const quickActionRow = [];
      if (!sc) {
        quickActionRow.push({ text: "✨ Ähnliche", callback_data: `sim_${typeCode}_${itemId}` });
      }
      quickActionRow.push({ text: "📋 Kopieren", copy_text: { text: titleWithYear.slice(0, 256) } });
      quickActionRow.push({ text: "📤 Teilen", switch_inline_query: `share_${typeCode}_${itemId}` });
      controlButtons.push(quickActionRow);

      // "Zurück zur (Titel) Filmreihe / Universum / Facette" (inkl. Merkliste-Herkunftsanzeige!)
      if (effectiveBackContext && typeof effectiveBackContext === "object") {
        if (effectiveBackContext.mode === "from_col" && effectiveBackContext.id) {
          const rawColName = (details.collection?.name || memoryFallback.get(`col_name_${effectiveBackContext.id}`) || "Filmreihe")
            .replace(/\s*(?:Filmreihe|Collection)\s*$/i, "")
            .trim();
          const shortCol = rawColName.length > 18 ? `${rawColName.slice(0, 17)}…` : rawColName;
          if (effectiveBackContext.fromWishlist) {
            const wlFold = effectiveBackContext.wlFolderId || "";
            controlButtons.push([
              { text: `🔙 Zurück zur "${shortCol}" Reihe (💾 Merkliste)`, callback_data: `col_${effectiveBackContext.id}_wl_${wlFold}` }
            ]);
            controlButtons.push([
              { text: "💾 Direkt zurück zur Merkliste", callback_data: "wl_back" }
            ]);
          } else {
            controlButtons.push([
              { text: `🔙 Zurück zur "${shortCol}" Filmreihe`, callback_data: `col_${effectiveBackContext.id}_${typeCode}_${itemId}` }
            ]);
          }
        } else if (effectiveBackContext.mode === "from_uni" && effectiveBackContext.id) {
          const uniObj = CINEMATIC_UNIVERSES.find(u => u.id === effectiveBackContext.id);
          const rawUniName = uniObj ? (uniObj.shortName || uniObj.name) : (memoryFallback.get(`uni_name_${effectiveBackContext.id}`) || "Filmuniversum");
          const shortUni = rawUniName.length > 18 ? `${rawUniName.slice(0, 17)}…` : rawUniName;
          if (effectiveBackContext.fromWishlist) {
            controlButtons.push([
              { text: `🔙 Zurück zum "${shortUni}" Universum (💾 Merkliste)`, callback_data: `uni_${effectiveBackContext.id}_${effectiveBackContext.page || 1}` }
            ]);
            controlButtons.push([
              { text: "💾 Direkt zurück zur Merkliste", callback_data: "wl_back" }
            ]);
          } else {
            controlButtons.push([
              { text: `🔙 Zurück zum "${shortUni}" Universum`, callback_data: `uni_${effectiveBackContext.id}_${effectiveBackContext.page || 1}` }
            ]);
          }
        } else if (effectiveBackContext.mode === "from_facet" && effectiveBackContext.kind && effectiveBackContext.value) {
          const rawFacName = String(effectiveBackContext.label || effectiveBackContext.value).trim();
          const shortFac = rawFacName.length > 20 ? `${rawFacName.slice(0, 19)}…` : rawFacName;
          const facType = effectiveBackContext.typeCode || typeCode;
          const facPage = effectiveBackContext.page || 1;
          const facOrigin = effectiveBackContext.originItemId || "";
          controlButtons.push([
            {
              text: `🔙 Zurück zu "${shortFac}"`,
              callback_data: `facet_${effectiveBackContext.kind}_${effectiveBackContext.value}_${facType}_${facPage}_${facOrigin}`
            }
          ]);
        }
      }

      // Wenn über einen Anker-Film gesucht wurde (und kein aktives Karussell), bleibt der Button "🔄 Weitere ähnliche wie <Anker>" erhalten!
      const simAnchor = !sc ? await getSimAnchor(env, chatId) : null;
      if (simAnchor && simAnchor.id && String(simAnchor.id) !== String(itemId)) {
        const anchorClean = String(simAnchor.title || "Ursprungstitel").replace(/\s*\(\d{4}\)$/, "");
        const shortAnchorTitle = anchorClean.length > 18 ? `${anchorClean.slice(0, 17)}…` : anchorClean;
        controlButtons.push([
          { text: `🔄 Weitere ähnliche wie "${shortAnchorTitle}"`, callback_data: `simanchor_${simAnchor.typeCode || typeCode}_${simAnchor.id}` }
        ]);
      }

      const originSession = await getOriginSession(env, chatId);
      const searchState = await getSearchState(env, chatId);
      const isMovie = typeCode === "m";
      const genresObj = isMovie ? MOVIE_GENRES : SERIES_GENRES;

      if (!sc) {
        if (originSession && originSession.mode === "genre") {
          controlButtons.push([
            { text: `🎲 Weitersuchen "${originSession.label}"`, callback_data: `g_${originSession.typeCode}_${originSession.genreId}`, style: "primary" }
          ]);
        } else if (genreId) {
          const genreLabel = genreId === "random_all"
            ? (isMovie ? "Zufälliger Film" : "Zufällige Serie")
            : (Object.entries(genresObj).find(([, id]) => String(id) === String(genreId))?.[0] || (isMovie ? "Film" : "Serie"));
          controlButtons.push([
            { text: `🎲 Weitersuchen "${genreLabel}"`, callback_data: `g_${typeCode}_${genreId}`, style: "primary" }
          ]);
        } else if ((effectiveBackContext === "search" || (originSession && originSession.mode === "search")) && searchState && searchState.query) {
          if ((searchState.totalResults || 0) > 1) {
            const shortQ = searchState.query.length > 18 ? `${searchState.query.slice(0, 17)}…` : searchState.query;
            controlButtons.push([
              { text: `🔍 Zurück zur Suche ("${shortQ}")`, callback_data: "back_to_search" }
            ]);
          }
        } else if (!(effectiveBackContext && typeof effectiveBackContext === "object")) {
          controlButtons.push([
            { text: `🎲 Weitersuchen "Zufall (Film & Serie)"`, callback_data: `g_any_random_all`, style: "primary" }
          ]);
        }
      }

      if (effectiveBackContext === "saved") {
        controlButtons.push([{ text: "💾 Zurück zur Merkliste", callback_data: "wl_back" }]);
      }

      // GANZ UNTEN IN EINER REIHE: Speichern | Im Chat speichern | Hauptmenü
      controlButtons.push([
        { text: saveBtnText, callback_data: saveCallback, style: isAlreadySaved ? undefined : "success" },
        { text: "💬 Im Chat speichern", callback_data: `kic_${typeCode}_${itemId}` },
        { text: "🏠 Hauptmenü", callback_data: "main_menu" }
      ]);

      if (isGroupOrChannelChat(chatId)) {
        controlButtons.push([{ text: "✖️ Vorgang beenden", callback_data: "close_bot_msg" }]);
      }

      const controlKeyboard = { inline_keyboard: controlButtons };

      if (callbackId) await answerCallbackQuery(callbackId);

      const primaryPosterUrl = candidatePosters[0] || PLACEHOLDER_POSTER;
      const previewMarkup = {
        parse_mode: "MarkdownV2",
        reply_markup: controlKeyboard,
        link_preview_options: {
          is_disabled: false,
          url: primaryPosterUrl,
          prefer_large_media: true,
          show_above_text: true
        }
      };

      // Zero-Flicker In-Place-Morphing: Bestehende Karte ODER loadingMsgId direkt per editMessageText umwandeln!
      let res = null;
      const targetEditMsgId = (cardOptions && cardOptions.editMessageId)
        ? cardOptions.editMessageId
        : (loadingMsgId || null);
      if (targetEditMsgId) {
        const edited = await editMessageText(chatId, targetEditMsgId, messageText, previewMarkup);
        if (edited) {
          await setActiveMenu(env, chatId, targetEditMsgId);
          if (loadingMsgId && loadingMsgId !== targetEditMsgId) await deleteMessage(chatId, loadingMsgId);
          return;
        }
      }

      res = await sendMessage(chatId, messageText, previewMarkup);

      if (!res) {
        const shortOverviewQuoteV2 = formatMdV2ExpandableQuote(overview, 260);
        const shortCaption = `${topSectionV2}${descHeaderLineV2}\n${shortOverviewQuoteV2}\n${bottomSectionV2}`;
        for (const imgUrl of candidatePosters) {
          res = await sendPhoto(chatId, imgUrl, shortCaption, { parse_mode: "MarkdownV2", reply_markup: controlKeyboard });
          if (res) break;
        }
      }

      if (res && res.result) {
        await setActiveMenu(env, chatId, res.result.message_id);
      }

      if (loadingMsgId) await deleteMessage(chatId, loadingMsgId);

    } catch (err) {
      if (loadingMsgId) await deleteMessage(chatId, loadingMsgId);
      if (callbackId) await answerCallbackQuery(callbackId, "Zeitüberschreitung oder Fehler.", true);
      await sendMessage(chatId, `⚠️ *${escapeMdV2("Zeitüberschreitung oder Titel konnte nicht geladen werden.")}*`, {
        parse_mode: "MarkdownV2",
        reply_markup: {
          inline_keyboard: [
            [{ text: "🔄 Suche neu starten", callback_data: genreId ? `g_${typeCode}_${genreId}` : `sdet_${typeCode}_${item?.id || ""}` }],
            buildFooterRow(chatId, true)
          ]
        }
      });
    }
  }

  // @ANCHOR: RANDOM_DISCOVERY
  // Zufallsauswahl nach Genre (Zero-Flicker In-Place-Edit, 20er-Dedup-Ringpuffer & volle Mini-App-Filterlogik!)
  async function handleGenreSelection(env, callbackQuery, typeCode, genreId) {
    const { answerCallbackQuery, sendMessage, editMessageText, deleteMessage } = tgApi(env);
    trackStat("randomSearches");

    let remainingCallbackId = callbackQuery?.id || null;
    const chatId = callbackQuery.message.chat.id;
    const msgId = callbackQuery.message?.message_id || null;
    const canEditInPlace = Boolean(msgId && !callbackQuery.message?.photo);

    const isAnyType = typeCode === "any";
    const effectiveTypeCode = isAnyType ? (Math.random() < 0.5 ? "m" : "s") : typeCode;
    const isMovie = effectiveTypeCode === "m";
    const genresObj = isMovie ? MOVIE_GENRES : SERIES_GENRES;

    const pureGenreName = genreId === "random_all"
      ? (isAnyType ? "Zufall (Film & Serie)" : (isMovie ? "Zufälliger Film" : "Zufällige Serie"))
      : (Object.entries(genresObj).find(([, id]) => String(id) === String(genreId))?.[0] || (isMovie ? "Film" : "Serie"));

    const genreLabel = genreId === "random_all"
      ? pureGenreName
      : `${pureGenreName} (${isAnyType ? "Film & Serie" : (isMovie ? "Film" : "Serie")})`;

    await setOriginSession(env, chatId, {
      mode: "genre",
      typeCode: isAnyType ? "any" : effectiveTypeCode,
      genreId: String(genreId),
      label: pureGenreName
    });

    let loadingMsgId = null;
    if (canEditInPlace) {
      if (remainingCallbackId) {
        await answerCallbackQuery(remainingCallbackId, `🎲 Suche: ${pureGenreName}…`);
        remainingCallbackId = null;
      }
    } else {
      loadingMsgId = await sendLoadingPlaceholder(
        env,
        chatId,
        `g_${isAnyType ? "any" : effectiveTypeCode}_${genreId}`,
        genreLabel,
        `⚡ Suche besten Treffer für: *${escapeMd(genreLabel)}*`
      );
      if (msgId) await deleteMessage(chatId, msgId);
    }

    try {
      const contentType = isMovie ? "movie" : "series";
      const [userSettings, isBotVip] = await Promise.all([
        getUserSettings(env, chatId),
        typeof canSeeBotVipInfo === "function" ? canSeeBotVipInfo(env, chatId) : Promise.resolve(false)
      ]);
      const isFilterOn = userSettings.filtersActive !== false;

      const seenRandKey = `rand_seen_${chatId}_${effectiveTypeCode}_${genreId}`;
      const prevSeenRaw = memoryFallback.get(seenRandKey);
      const prevSeen = Array.isArray(prevSeenRaw) ? prevSeenRaw : [];
      const seenSet = new Set(prevSeen.map(String));

      const explicitGid = genreId === "random_all" ? "all" : String(genreId);
      const mappedExplicitIds = explicitGid === "all" ? [] : mapExplicitGenreIdForMedia(explicitGid, isMovie);
      const extraFilterParams = buildTmdbStudioAndPlatformParams(userSettings, isMovie, explicitGid);
      const adultGuard = extraFilterParams.includes("include_adult=") ? "" : "&include_adult=false";
      const minVotes = explicitGid === "all" ? (isMovie ? 20 : 15) : (isMovie ? 10 : 5);
      const mediaPath = isMovie ? "movie" : "tv";

      const excludedGenreIds = (isFilterOn && Array.isArray(userSettings.excludedGenres))
        ? resolveGenreIdsFromNames(userSettings.excludedGenres, isMovie ? "m" : "s", true)
        : new Set();
      for (const incId of mappedExplicitIds) excludedGenreIds.delete(incId);

      const incFskList = Array.isArray(userSettings.includedFsk) ? userSettings.includedFsk : [];
      const excFskList = Array.isArray(userSettings.excludedFsk) ? userSettings.excludedFsk : [];
      const incGenresList = Array.isArray(userSettings.includedGenres) ? userSettings.includedGenres : [];
      const excGenresList = Array.isArray(userSettings.excludedGenres) ? userSettings.excludedGenres : [];
      const incErasList = Array.isArray(userSettings.includedEras) ? userSettings.includedEras : [];
      const excErasList = Array.isArray(userSettings.excludedEras) ? userSettings.excludedEras : [];

      let validItem = null;
      let validDetails = null;
      let fallbackCandidate = null;
      let fallbackDetails = null;

      const startTime = Date.now();
      const startPage = Math.floor(Math.random() * 8) + 1;
      const pagesToScan = startPage === 1 ? [1, 2] : [startPage, 1];

      for (let page of pagesToScan) {
        if (validItem || (Date.now() - startTime > 6500)) break;

        const tmdbUrl = `https://api.themoviedb.org/3/discover/${mediaPath}?language=de-DE${adultGuard}${extraFilterParams}&sort_by=popularity.desc&vote_count.gte=${minVotes}&page=${page}`;

        let res = null;
        try {
          res = await fetchWithTimeout(tmdbUrl, {
            headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
          }, 4000);
        } catch (e) {
          continue;
        }

        if (!res || !res.ok) {
          cancelResponseBody(res);
          continue;
        }
        const json = await res.json();
        let results = (json.results || []).filter(i => i && i.id);
        if (results.length === 0) continue;

        if (isFilterOn) {
          const preFiltered = results.filter(cand => {
            if (!userSettings.showUnreleased && typeof isItemReleased === "function" && !isItemReleased(cand)) {
              return false;
            }
            if (excludedGenreIds.size > 0 && Array.isArray(cand.genre_ids)) {
              if (cand.genre_ids.some(gid => excludedGenreIds.has(gid))) return false;
            }
            const rawDate = cand.release_date || cand.first_air_date || "";
            const itemYear = parseInt(rawDate.split("-")[0], 10);
            if (incErasList.length > 0) {
              if (!itemYear) return false;
              const inEra = incErasList.some(eraId => {
                const era = ERA_OPTIONS.find(e => e.id === eraId);
                return era ? (itemYear >= era.min && itemYear <= era.max) : false;
              });
              if (!inEra) return false;
            }
            if (excErasList.length > 0 && itemYear) {
              const isEraExcluded = excErasList.some(eraId => {
                const era = ERA_OPTIONS.find(e => e.id === eraId);
                return era ? (itemYear >= era.min && itemYear <= era.max) : false;
              });
              if (isEraExcluded) return false;
            }
            return true;
          });
          if (preFiltered.length > 0) results = preFiltered;
        }

        // Dedup-Ringpuffer: kürzlich gezeigte Zufallstreffer bevorzugen auszulassen
        if (seenSet.size > 0) {
          const unseen = results.filter(cand => !seenSet.has(String(cand.id)));
          if (unseen.length > 0) results = unseen;
        }

        results.sort(() => Math.random() - 0.5);

        let batch = results.slice(0, 3);
        if (isBotVip && userSettings.onlyVipStreams && typeof attachVipQualitiesToMediaList === "function") {
          try {
            const vipChecked = await attachVipQualitiesToMediaList(env, results.slice(0, 12), effectiveTypeCode, true);
            const vipHits = vipChecked.filter(it => Boolean(it?.vipQuality));
            if (vipHits.length > 0) batch = vipHits.slice(0, 3);
          } catch {}
        }

        const batchLoaded = await Promise.all(
          batch.map(async (candidate) => {
            const details = contentType === "movie"
              ? await fetchMovieDetails(env, candidate.id)
              : await fetchSeriesDetails(env, candidate.id);
            return { candidate, details };
          })
        );

        for (const { candidate, details } of batchLoaded) {
          if (!details) continue;

          if (!fallbackCandidate) {
            fallbackCandidate = candidate;
            fallbackDetails = details;
          }

          if (isFilterOn) {
            const normFsk = String(details.fsk || "").trim() || "FSK Keine Angabe";
            if (incFskList.length > 0 && !incFskList.includes(normFsk)) continue;
            if (excFskList.includes(normFsk)) continue;

            const itemGenres = String(details.genres || "").split(", ").map(g => g.trim()).filter(Boolean);
            if (incGenresList.length > 0 && explicitGid === "all") {
              const hasIncGenre = itemGenres.some(g => incGenresList.includes(g));
              if (!hasIncGenre) continue;
            }
            const hasExcludedGenre = itemGenres.some(g => excGenresList.includes(g));
            if (hasExcludedGenre) continue;

            const rawDate = details.releaseDate || candidate.release_date || candidate.first_air_date || "";
            const itemYear = parseInt(rawDate.split("-")[0], 10);
            if (incErasList.length > 0) {
              if (!itemYear) continue;
              const inEra = incErasList.some(eraId => {
                const era = ERA_OPTIONS.find(e => e.id === eraId);
                return era ? (itemYear >= era.min && itemYear <= era.max) : false;
              });
              if (!inEra) continue;
            }
            if (excErasList.length > 0 && itemYear) {
              const isEraExcluded = excErasList.some(eraId => {
                const era = ERA_OPTIONS.find(e => e.id === eraId);
                return era ? (itemYear >= era.min && itemYear <= era.max) : false;
              });
              if (isEraExcluded) continue;
            }

            if (typeof matchesStudioAndPlatformFilter === "function" && !matchesStudioAndPlatformFilter(details, userSettings)) {
              continue;
            }
          }

          validItem = candidate;
          validDetails = details;
          break;
        }
      }

      const finalItem = validItem || fallbackCandidate;
      const finalDetails = validDetails || fallbackDetails;

      if (!finalItem) {
        if (loadingMsgId) await deleteMessage(chatId, loadingMsgId);
        if (remainingCallbackId) await answerCallbackQuery(remainingCallbackId, "In diesem Durchlauf nichts gefunden.", true);
        const notFoundText = `⚠️ *${escapeMdV2(`Kein passender Titel für "${genreLabel}" gefunden.`)}*`;
        const notFoundOpts = {
          parse_mode: "MarkdownV2",
          link_preview_options: { is_disabled: true },
          reply_markup: {
            inline_keyboard: [
              [{ text: `🎲 Weitersuchen "${pureGenreName}"`, callback_data: `g_${isAnyType ? "any" : effectiveTypeCode}_${genreId}`, style: "primary" }],
              [{ text: "⚙️ Filter anpassen", callback_data: "settings_menu" }],
              buildFooterRow(chatId, true)
            ]
          }
        };
        if (canEditInPlace) {
          const ed = await editMessageText(chatId, msgId, notFoundText, notFoundOpts);
          if (!ed) await sendMessage(chatId, notFoundText, notFoundOpts);
        } else {
          await sendMessage(chatId, notFoundText, notFoundOpts);
        }
        return;
      }

      const nextSeen = [...prevSeen.filter(id => String(id) !== String(finalItem.id)), String(finalItem.id)].slice(-20);
      memoryFallback.set(seenRandKey, nextSeen);

      await sendItemCard(
        env,
        chatId,
        finalItem,
        effectiveTypeCode,
        genreId,
        remainingCallbackId,
        loadingMsgId,
        finalDetails,
        null,
        canEditInPlace ? { editMessageId: msgId } : null
      );

    } catch (e) {
      if (loadingMsgId) await deleteMessage(chatId, loadingMsgId);
      if (remainingCallbackId) await answerCallbackQuery(remainingCallbackId, "Fehler aufgetreten.", true);
      const errText = `⚠️ *${escapeMdV2("Hoppla, da gab es ein Problem.")}*`;
      const errOpts = {
        parse_mode: "MarkdownV2",
        link_preview_options: { is_disabled: true },
        reply_markup: {
          inline_keyboard: [
            [{ text: "🔄 Neu versuchen", callback_data: `g_${isAnyType ? "any" : effectiveTypeCode}_${genreId}`, style: "primary" }],
            buildFooterRow(chatId, true)
          ]
        }
      };
      if (canEditInPlace) {
        const ed = await editMessageText(chatId, msgId, errText, errOpts);
        if (!ed) await sendMessage(chatId, errText, errOpts);
      } else {
        await sendMessage(chatId, errText, errOpts);
      }
    }
  }

  // Titel speichern Helper (mit automatischer Kategorie-Zuordnung nach aktuellem Benutzerkontext!)
  async function fetchAndSaveById(env, chatId, typeCode, itemId, folderId = null, prefetchedDetails = null) {
    const contentType = typeCode === "m" ? "movie" : "series";
    const details = (prefetchedDetails && prefetchedDetails.title)
      ? prefetchedDetails
      : (contentType === "movie"
          ? await fetchMovieDetails(env, itemId)
          : await fetchSeriesDetails(env, itemId));

    if (!details) return { saved: false, title: "Unbekannt", targetFolderId: "root" };

    const releaseYear = details.releaseDate && details.releaseDate !== "Keine Angabe"
      ? details.releaseDate.split("-")[0]
      : (details.year || "K. A.");
    let effectiveFolderId = folderId;
    let category = contentType;
    let personName = null;

    if (!effectiveFolderId || effectiveFolderId === "main" || effectiveFolderId === "auto") {
      const autoTarget = await resolveAutoSaveTarget(env, chatId, typeCode, itemId);
      if (autoTarget.mode === "uni" && autoTarget.refId) {
        const uniFolder = await findOrCreateSpecialFolder(env, chatId, "universe", autoTarget.refId, autoTarget.name, autoTarget.name);
        effectiveFolderId = uniFolder.id;
        category = "universe";
      } else if (autoTarget.mode === "col" && autoTarget.refId) {
        const colFolder = await findOrCreateSpecialFolder(env, chatId, "collection", autoTarget.refId, autoTarget.name, autoTarget.name);
        effectiveFolderId = colFolder.id;
        category = "collection";
      } else if (autoTarget.mode === "series_show") {
        const folders = await getFolders(env, chatId);
        const sTitle = (details.title || "Serie").replace(/\s*\(\d{4}\)$/, "").trim();
        let sFolder = folders.find(f => f.type === "series_show" && (String(f.tmdbRefId) === String(itemId) || f.name.toLowerCase() === sTitle.toLowerCase()));
        if (!sFolder) {
          sFolder = {
            id: `f_ser_${itemId}`,
            name: sTitle,
            originalName: sTitle,
            tmdbRefId: itemId,
            type: "series_show",
            linked: true,
            createdAt: Date.now()
          };
          folders.push(sFolder);
          await saveFolders(env, chatId, folders);
        }
        effectiveFolderId = sFolder.id;
        category = "series";
      } else if (autoTarget.mode === "cat_dir") {
        effectiveFolderId = "cat_dir";
        category = "director";
        personName = autoTarget.personName || null;
      } else if (autoTarget.mode === "cat_act") {
        effectiveFolderId = "cat_act";
        category = "actor";
        personName = autoTarget.personName || null;
      } else {
        effectiveFolderId = "cat_movies";
        category = "movie";
      }
    } else if (effectiveFolderId === "cat_act") {
      category = "actor";
    } else if (effectiveFolderId === "cat_dir") {
      category = "director";
    } else if (effectiveFolderId === "cat_movies") {
      category = "movie";
    }

    const itemObj = {
      tmdbId: itemId,
      contentType,
      category,
      personName,
      title: details.title,
      year: releaseYear,
      fsk: details.fsk,
      rating: Number(details.rating || details.vote_average || 0),
      vote_average: Number(details.rating || details.vote_average || 0),
      poster: details.poster || details.poster_path || details.external_poster_url || "",
      external_poster_url: details.external_poster_url || "",
      genres: details.genres
    };

    const res = await saveItemToList(env, chatId, itemObj, effectiveFolderId);
    return { ...res, title: details.title, targetFolderId: effectiveFolderId };
  }

  // Einzelne Serien-Episode speichern (oder als Favorit toggeln) -> landet automatisch unter 📺 Serien ▸ <Serienname>
  async function saveEpisodeById(env, chatId, seriesId, seasonNumber, episodeNumber, prefetchedMeta = null) {
    const sNum = Number(seasonNumber);
    const eNum = Number(episodeNumber);
    const sCode = `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`;

    // 1. Zuerst Merkliste prüfen: Beim Entfernen sind 0 TMDb-Subrequests und 0 Ordner-Abfragen nötig!
    const list = await getSavedList(env, chatId);
    const existingEp = list.find(
      i => i.contentType === "episode" &&
          String(i.seriesId) === String(seriesId) &&
          Number(i.seasonNumber) === sNum &&
          Number(i.episodeNumber) === eNum
    );
    if (existingEp) {
      await removeItemByUid(env, chatId, existingEp.uid);
      return {
        saved: false,
        removed: true,
        title: existingEp.title || `${sCode} – ${existingEp.episodeName || `Episode ${eNum}`}`,
        seriesTitle: existingEp.seriesTitle || memoryFallback.get(`title_cache_s_${seriesId}`) || `Serie #${seriesId}`,
        folderId: existingEp.folderId || `f_ser_${seriesId}`
      };
    }

    // 2. Beim Hinzufügen optional bereinigte Client-Metadaten nutzen (0 TMDb-Subrequests) oder parallel abrufen
    const hasPrefetchedSeries = Boolean(prefetchedMeta && prefetchedMeta.seriesTitle);
    const hasPrefetchedEp = Boolean(prefetchedMeta && prefetchedMeta.episodeName);
    const [sDetailsRaw, seasonData, folders] = await Promise.all([
      hasPrefetchedSeries ? Promise.resolve(null) : fetchSeriesDetails(env, seriesId),
      hasPrefetchedEp ? Promise.resolve(null) : fetchSeasonDetails(env, seriesId, sNum),
      getFolders(env, chatId)
    ]);

    const sDetails = sDetailsRaw || (hasPrefetchedSeries ? {
      title: prefetchedMeta.seriesTitle,
      releaseDate: prefetchedMeta.seriesYear ? `${prefetchedMeta.seriesYear}-01-01` : "",
      year: prefetchedMeta.seriesYear || "K. A.",
      fsk: prefetchedMeta.fsk || "K. A.",
      genres: prefetchedMeta.genres || "Serie",
      poster: prefetchedMeta.poster || "",
      rating: Number(prefetchedMeta.vote_average || 0) || 0
    } : null);

    const sTitle = String(
      prefetchedMeta?.seriesTitle ||
      sDetails?.title ||
      memoryFallback.get(`title_cache_s_${seriesId}`) ||
      `Serie #${seriesId}`
    ).replace(/\s*\(\d{4}\)$/, "").trim();
    const epObj = (seasonData?.episodes || []).find(e => Number(e.episode_number) === eNum);
    const epName = String(prefetchedMeta?.episodeName || epObj?.name || `Episode ${eNum}`).trim();
    const airYear = String(
      prefetchedMeta?.airYear ||
      (epObj?.air_date ? epObj.air_date.split("-")[0] : "") ||
      (sDetails?.releaseDate ? sDetails.releaseDate.split("-")[0] : "") ||
      sDetails?.year ||
      "K. A."
    ).trim();

    let sFolder = folders.find(f => f.type === "series_show" && (String(f.tmdbRefId) === String(seriesId) || f.name.toLowerCase() === sTitle.toLowerCase()));
    if (!sFolder) {
      sFolder = {
        id: `f_ser_${seriesId}`,
        name: sTitle,
        originalName: sTitle,
        tmdbRefId: seriesId,
        type: "series_show",
        linked: true,
        createdAt: Date.now()
      };
      folders.push(sFolder);
      await saveFolders(env, chatId, folders);
    }

    // Stelle sicher, dass die Hauptserie ebenfalls im Serien-Ordner hinterlegt ist
    const hasMainSeries = list.some(i => i.contentType === "series" && String(i.tmdbId) === String(seriesId) && i.folderId === sFolder.id);
    if (!hasMainSeries && sDetails) {
      await saveItemToList(env, chatId, {
        tmdbId: seriesId,
        contentType: "series",
        category: "series",
        title: sDetails.title,
        year: sDetails.releaseDate ? sDetails.releaseDate.split("-")[0] : (sDetails.year || "K. A."),
        fsk: sDetails.fsk || "K. A.",
        rating: Number(sDetails.rating || sDetails.vote_average || 0),
        vote_average: Number(sDetails.rating || sDetails.vote_average || 0),
        poster: sDetails.poster || sDetails.poster_path || sDetails.external_poster_url || "",
        external_poster_url: sDetails.external_poster_url || "",
        genres: sDetails.genres || "K. A."
      }, sFolder.id);
    }

    const epItem = {
      tmdbId: `ep_${seriesId}_${sNum}_${eNum}`,
      contentType: "episode",
      category: "series",
      seriesId: Number(seriesId),
      seriesTitle: sTitle,
      seasonNumber: sNum,
      episodeNumber: eNum,
      episodeName: epName,
      title: `${sCode} – ${epName}`,
      year: airYear,
      fsk: sDetails?.fsk || "K. A.",
      genres: sDetails?.genres || "Serie"
    };

    await saveItemToList(env, chatId, epItem, sFolder.id);
    return { saved: true, removed: false, title: `${sCode} – ${epName}`, seriesTitle: sTitle, folderId: sFolder.id };
  }

  // @ANCHOR: INLINE_MODE
  // --- Inline-Bot-Modus für Gruppen & Kanäle (MarkdownV2 + Cast-Porträts + Bot API 10 LinkPreviewOptions) ---
  async function handleInlineQuery(env, inlineQuery) {
    const { answerInlineQuery, getBotUsername } = tgApi(env);
    const rawQuery = (inlineQuery.query || "").trim();
    const cleanBotName = (u) => String(u || "").replace(/[^a-zA-Z0-9_]/g, "");

    try {
      const shareMatch = rawQuery.match(/^share_([ms])_(\d+)$/i);
      if (shareMatch) {
        const shType = shareMatch[1].toLowerCase();
        const shId = shareMatch[2];
        const [botUsernameRaw, details] = await Promise.all([
          getBotUsername(env),
          shType === "m" ? fetchMovieDetails(env, shId) : fetchSeriesDetails(env, shId)
        ]);
        const botUsername = cleanBotName(botUsernameRaw);
        if (details) {
          const cleanTitle = (details.title || "Unbekannt").replace(/\s*\(\d{4}\)$/, "").trim();
          const releaseYear = details.releaseDate && details.releaseDate !== "Keine Angabe" ? details.releaseDate.split("-")[0] : "";
          const voteAverage = details.vote_average ? `${Math.round(details.vote_average * 10) / 10} / 10` : "Keine Angabe";
          const posterUrl = resolvePosterUrl(details.poster_path, "w780", details.external_poster_url || details.backdrop_path || "") || PLACEHOLDER_POSTER;
          const thumbUrl = resolvePosterUrl(details.poster_path, "w500", details.external_poster_url || details.backdrop_path || "") || PLACEHOLDER_POSTER;

          const unified = buildUnifiedTelegramSharePost({
            typeCode: shType,
            itemId: shId,
            title: cleanTitle,
            releaseYear,
            voteAverage,
            genres: details.genres || "",
            fsk: details.fsk || "",
            overview: details.overview || "",
            posterUrl,
            botUsername
          });

          await answerInlineQuery(inlineQuery.id, [
            {
              type: "article",
              id: `share_${shType}_${shId}`,
              title: `📤 Empfehlung senden: ${unified.titleWithYear}`,
              description: `⭐ ${voteAverage} • Einheitlicher Empfehlungs-Post mit Cover & Bot-Link`,
              thumbnail_url: thumbUrl,
              input_message_content: {
                message_text: unified.markdownText,
                parse_mode: "MarkdownV2",
                link_preview_options: {
                  is_disabled: false,
                  url: unified.targetTitleUrl,
                  prefer_large_media: true,
                  show_above_text: true
                }
              },
              reply_markup: {
                inline_keyboard: [
                  [
                    { text: "🎬 Im Bot öffnen", url: unified.botDeepLink, style: "primary" },
                    { text: "📱 Mini-App", url: unified.tmaDeepLink, style: "primary" }
                  ],
                  [
                    { text: "🔖 Merken", callback_data: `iq_save_${shType}_${shId}`, style: "success" },
                    { text: "ℹ️ Kurzinfo", callback_data: `iq_info_${shType}_${shId}` }
                  ]
                ]
              }
            }
          ], { cache_time: 5 });
          return;
        }
      }

      const shareColMatch = rawQuery.match(/^share_col_(\d+)$/i);
      if (shareColMatch) {
        const colId = shareColMatch[1];
        const [botUsernameRaw, col] = await Promise.all([
          getBotUsername(env),
          fetchCollectionDetails(env, colId)
        ]);
        const botUsername = cleanBotName(botUsernameRaw);
        if (col) {
          const botDeepLink = botUsername ? `https://t.me/${botUsername}?start=bcol_${colId}` : `https://www.themoviedb.org/collection/${colId}?language=de-DE`;
          const tmaDeepLink = botUsername ? `https://t.me/${botUsername}?startapp=col_${colId}` : botDeepLink;
          const targetUrl = col.posterUrl || botDeepLink;
          const sepV2 = escapeMdV2(SEP);
          const descQuote = col.overview ? `${sepV2}\n${formatMdV2ExpandableQuote(col.overview, 600)}\n` : `${sepV2}\n`;
          const msgText =
            `🍿 *FILMREIHE*  •  🎬 ${escapeMdV2(`${(col.parts || []).length} Filme`)}\n` +
            `🍿 ${formatMdV2Link(col.name, botDeepLink, true)}\n` +
            `📋 *Kopieren:* \`${escapeMdV2Code(col.name)}\`\n` +
            descQuote +
            `👉 ${formatMdV2Link("🤖 Im Film & Serien Bot öffnen", botDeepLink, true)}  •  ${formatMdV2Link("📱 Mini-App", tmaDeepLink, true)}`;
          await answerInlineQuery(inlineQuery.id, [
            {
              type: "article",
              id: `share_col_${colId}`,
              title: `📤 Filmreihe teilen: ${col.name}`,
              description: `🎬 ${(col.parts || []).length} Filme • Im Bot & Mini-App öffnen`,
              thumbnail_url: col.posterUrl || PLACEHOLDER_POSTER,
              input_message_content: {
                message_text: msgText,
                parse_mode: "MarkdownV2",
                link_preview_options: { is_disabled: false, url: targetUrl, prefer_large_media: true, show_above_text: true }
              },
              reply_markup: {
                inline_keyboard: [[{ text: "🤖 Filmreihe im Bot öffnen", url: botDeepLink, style: "primary" }]]
              }
            }
          ], { cache_time: 5 });
          return;
        }
      }

      const shareUniMatch = rawQuery.match(/^share_uni_([a-z0-9_]+)$/i);
      if (shareUniMatch) {
        const uniId = shareUniMatch[1];
        const uni = CINEMATIC_UNIVERSES.find(u => u.id === uniId);
        if (uni) {
          const botUsername = cleanBotName(await getBotUsername(env));
          const botDeepLink = botUsername ? `https://t.me/${botUsername}?start=buni_${uniId}` : "https://www.themoviedb.org/?language=de-DE";
          const tmaDeepLink = botUsername ? `https://t.me/${botUsername}?startapp=uni_${uniId}` : botDeepLink;
          const sepV2 = escapeMdV2(SEP);
          const msgText =
            `🌌 *FILMUNIVERSUM*\n` +
            `${uni.icon || "🌌"} ${formatMdV2Link(uni.name, botDeepLink, true)}\n` +
            `📋 *Kopieren:* \`${escapeMdV2Code(uni.name)}\`\n` +
            `${sepV2}\n${formatMdV2ExpandableQuote(uni.description || "", 600)}\n` +
            `👉 ${formatMdV2Link("🤖 Im Film & Serien Bot öffnen", botDeepLink, true)}  •  ${formatMdV2Link("📱 Mini-App", tmaDeepLink, true)}`;
          await answerInlineQuery(inlineQuery.id, [
            {
              type: "article",
              id: `share_uni_${uniId}`,
              title: `📤 Filmuniversum teilen: ${uni.name}`,
              description: uni.description || "Filmuniversum im Bot öffnen",
              input_message_content: {
                message_text: msgText,
                parse_mode: "MarkdownV2",
                link_preview_options: { is_disabled: true }
              },
              reply_markup: {
                inline_keyboard: [[{ text: "🤖 Universum im Bot öffnen", url: botDeepLink, style: "primary" }]]
              }
            }
          ], { cache_time: 5 });
          return;
        }
      }

      // Bei leerem Query (nur "@BotName " getippt) NICHT automatisch TMDb durchsuchen!
      if (!rawQuery) {
        const botUsername = cleanBotName(await getBotUsername(env));
        const emptyResults = botUsername
          ? [
              {
                type: "article",
                id: "share_bot_handle",
                title: `🤖 @${botUsername} senden / teilen`,
                description: "Tippen zum Senden • Zum Suchen mind. 2 Zeichen eingeben (oder random / f / s)",
                input_message_content: {
                  message_text:
                    `🤖 *${escapeMdV2("TelePort Film & Serien Bot")}*\n` +
                    `${escapeMdV2(`@${botUsername}`)}\n\n` +
                    `👉 ${formatMdV2Link("🤖 Bot öffnen", `https://t.me/${botUsername}`, true)}  •  ${formatMdV2Link("📱 Mini-App", `https://t.me/${botUsername}?startapp=home`, true)}`,
                  parse_mode: "MarkdownV2",
                  link_preview_options: { is_disabled: true }
                },
                reply_markup: {
                  inline_keyboard: [
                    [
                      { text: "🤖 Bot öffnen", url: `https://t.me/${botUsername}`, style: "primary" },
                      { text: "📱 Mini-App", url: `https://t.me/${botUsername}?startapp=home` }
                    ]
                  ]
                }
              }
            ]
          : [];
        await answerInlineQuery(inlineQuery.id, emptyResults, {
          cache_time: 300,
          switch_pm_text: "🤖 Zum Film & Serien Bot wechseln",
          switch_pm_parameter: "inline"
        });
        return;
      }

      let filterMediaType = null; // 'movie' | 'tv' | null
      let effectiveSearch = rawQuery;
      let isRandomMode = false;
      let randomGenreId = null;
      let randomGenreLabel = "";

      const lowRaw = rawQuery.toLowerCase();
      if (lowRaw === "random" || lowRaw === "zufall") {
        isRandomMode = true;
        effectiveSearch = "";
      } else if (/^(?:f|film|filme|movie)$/.test(lowRaw) || /^(?:random|zufall)\s+(?:f|film|filme|movie)$/.test(lowRaw)) {
        isRandomMode = true;
        filterMediaType = "movie";
        effectiveSearch = "";
      } else if (/^(?:s|serie|serien|tv)$/.test(lowRaw) || /^(?:random|zufall)\s+(?:s|serie|serien|tv)$/.test(lowRaw)) {
        isRandomMode = true;
        filterMediaType = "tv";
        effectiveSearch = "";
      } else {
        const parsedRand = parseRandomOrGenreCommand(rawQuery.startsWith("random") ? rawQuery : `random ${rawQuery}`);
        const prefixMatch = rawQuery.match(/^(f|film|s|serie)\s+(.+)$/i);
        if (prefixMatch) {
          const pType = prefixMatch[1].toLowerCase().startsWith("s") ? "tv" : "movie";
          const restStr = prefixMatch[2].trim();
          const genreCheck = resolveGenreByTerm(restStr, pType === "tv" ? "s" : "m");
          if (genreCheck) {
            isRandomMode = true;
            filterMediaType = pType;
            randomGenreId = genreCheck.genreId;
            randomGenreLabel = genreCheck.genreName;
            effectiveSearch = "";
          } else {
            filterMediaType = pType;
            effectiveSearch = restStr;
          }
        } else if (parsedRand && parsedRand.genreId !== "random_all") {
          isRandomMode = true;
          filterMediaType = parsedRand.typeCode === "s" ? "tv" : parsedRand.typeCode === "m" ? "movie" : null;
          randomGenreId = parsedRand.genreId;
          randomGenreLabel = parsedRand.genreName;
          effectiveSearch = "";
        }
      }

      const rewritten = rewriteQueryWithSynonyms(effectiveSearch);
      const query = (rewritten.query || effectiveSearch || "").trim();

      if (!isRandomMode && query.length < 2) {
        await answerInlineQuery(inlineQuery.id, [], {
          cache_time: 60,
          switch_pm_text: "🤖 Zum Film & Serien Bot wechseln",
          switch_pm_parameter: "inline"
        });
        return;
      }

      let url = "";
      if (query.length > 0) {
        if (filterMediaType === "movie") {
          url = `https://api.themoviedb.org/3/search/movie?query=${encodeURIComponent(query)}&language=de-DE&include_adult=false&page=1`;
        } else if (filterMediaType === "tv") {
          url = `https://api.themoviedb.org/3/search/tv?query=${encodeURIComponent(query)}&language=de-DE&include_adult=false&page=1`;
        } else {
          url = `https://api.themoviedb.org/3/search/multi?query=${encodeURIComponent(query)}&language=de-DE&include_adult=false&page=1`;
        }
      } else {
        const randPage = Math.floor(Math.random() * 5) + 1;
        if (filterMediaType === "movie") {
          const mappedInlineIds = mapExplicitGenreIdForMedia(randomGenreId, true);
          url = mappedInlineIds.length > 0
            ? `https://api.themoviedb.org/3/discover/movie?with_genres=${mappedInlineIds.join("|")}&language=de-DE&sort_by=popularity.desc&vote_count.gte=15&page=${randPage}`
            : `https://api.themoviedb.org/3/discover/movie?language=de-DE&sort_by=popularity.desc&vote_count.gte=25&page=${randPage}`;
        } else if (filterMediaType === "tv") {
          const mappedInlineIds = mapExplicitGenreIdForMedia(randomGenreId, false);
          url = mappedInlineIds.length > 0
            ? `https://api.themoviedb.org/3/discover/tv?with_genres=${mappedInlineIds.join("|")}&language=de-DE&sort_by=popularity.desc&vote_count.gte=10&page=${randPage}`
            : `https://api.themoviedb.org/3/discover/tv?language=de-DE&sort_by=popularity.desc&vote_count.gte=20&page=${randPage}`;
        } else {
          url = `https://api.themoviedb.org/3/trending/all/week?language=de-DE&page=${randPage}`;
        }
      }

      const [botUsernameRaw, data] = await Promise.all([
        getBotUsername(env),
        cachedExternalFetchJson(
          url,
          { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
          4500,
          isRandomMode ? 1800 : 3600
        )
      ]);
      const botUsername = cleanBotName(botUsernameRaw);

      if (!data || typeof data !== "object") {
        await answerInlineQuery(inlineQuery.id, []);
        return;
      }

      const allRawResults = Array.isArray(data.results) ? data.results : [];

      // Cast- & Regie-Porträts direkt im Inline-Modus (@Bot <Name>)
      const personItems = (!isRandomMode && !filterMediaType)
        ? allRawResults.filter(i => i && i.media_type === "person" && i.id && i.name).slice(0, 3)
        : [];

      let rawItems = allRawResults.map(i => ({
        ...i,
        media_type: i.media_type || filterMediaType || (i.first_air_date ? "tv" : "movie")
      })).filter(i => (i.media_type === "movie" || i.media_type === "tv") && (i.title || i.name));

      // 0-Treffer Schreibfehler-Fallback im Inline-Modus (z. B. "@Bot fluch vin karibik")
      if (
        !isRandomMode &&
        rawItems.length === 0 &&
        personItems.length === 0 &&
        query &&
        typeof suggestBotSearchTypoCorrection === "function" &&
        hasSubrequestBudget(28)
      ) {
        const typoInline = suggestBotSearchTypoCorrection(query);
        if (typoInline && typoInline.toLowerCase() !== query.toLowerCase()) {
          const fallbackUrl = filterMediaType === "movie"
            ? `https://api.themoviedb.org/3/search/movie?query=${encodeURIComponent(typoInline)}&language=de-DE&include_adult=false&page=1`
            : filterMediaType === "tv"
              ? `https://api.themoviedb.org/3/search/tv?query=${encodeURIComponent(typoInline)}&language=de-DE&include_adult=false&page=1`
              : `https://api.themoviedb.org/3/search/multi?query=${encodeURIComponent(typoInline)}&language=de-DE&include_adult=false&page=1`;
          const fbData = await cachedExternalFetchJson(
            fallbackUrl,
            { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
            4000,
            3600
          ).catch(() => null);
          if (fbData && Array.isArray(fbData.results)) {
            rawItems = fbData.results.map(i => ({
              ...i,
              media_type: i.media_type || filterMediaType || (i.first_air_date ? "tv" : "movie")
            })).filter(i => (i.media_type === "movie" || i.media_type === "tv") && (i.title || i.name));
          }
        }
      }

      if (isRandomMode) {
        rawItems = rawItems.slice().sort(() => Math.random() - 0.5);
      }
      const items = rawItems.slice(0, 15);

      const buildInlinePersonArticle = (p) => {
        const pName = String(p.name || "Unbekannt").trim();
        const deptLabel = typeof formatPersonDepartmentDe === "function"
          ? formatPersonDepartmentDe(p.known_for_department)
          : String(p.known_for_department || "");
        const knownForTitles = Array.isArray(p.known_for)
          ? p.known_for.map(k => String(k.title || k.name || "").trim()).filter(Boolean).slice(0, 3)
          : [];
        const thumbUrl = resolvePosterUrl(p.profile_path, "w185") || PLACEHOLDER_POSTER;
        const portraitUrl = resolvePosterUrl(p.profile_path, "h632") || resolvePosterUrl(p.profile_path, "w500") || PLACEHOLDER_POSTER;
        const botPersonLink = botUsername
          ? `https://t.me/${botUsername}?start=per_${p.id}_m_0`
          : `https://www.themoviedb.org/person/${p.id}?language=de-DE`;
        const tmdbPersonUrl = `https://www.themoviedb.org/person/${p.id}?language=de-DE`;
        const sepV2 = escapeMdV2(SEP);
        const msgText =
          `👤 *${escapeMdV2(pName)}*${deptLabel ? `  •  ${escapeMdV2(deptLabel)}` : ""}\n` +
          `📋 *Kopieren:* \`${escapeMdV2Code(pName)}\`\n` +
          (knownForTitles.length > 0 ? `⭐ *Bekannt aus:* ${escapeMdV2(knownForTitles.join(" • "))}\n` : "") +
          `${sepV2}\n` +
          `👉 ${formatMdV2Link("👤 Profil & Filmografie im Bot", botPersonLink, true)}  •  ${formatMdV2Link("🌐 TMDB", tmdbPersonUrl, false)}`;

        return {
          type: "article",
          id: `per_${p.id}`,
          title: `👤 ${pName}${deptLabel ? ` (${deptLabel})` : ""}`,
          description: knownForTitles.length > 0
            ? `Bekannt aus: ${knownForTitles.join(", ")}`
            : "Schauspieler / Regie • Profil & Filmografie im Bot",
          thumbnail_url: thumbUrl,
          input_message_content: {
            message_text: msgText,
            parse_mode: "MarkdownV2",
            link_preview_options: {
              is_disabled: false,
              url: portraitUrl,
              prefer_large_media: true,
              show_above_text: true
            }
          },
          reply_markup: {
            inline_keyboard: [[
              { text: "👤 Profil & Filmografie im Bot", url: botPersonLink, style: "primary" }
            ]]
          }
        };
      };

      const buildInlineMessageData = (item) => {
        const isTv = item.media_type === "tv";
        const typeCode = isTv ? "s" : "m";
        const typeIcon = isTv ? "📺" : "🎬";

        const title = (item.title || item.name || "Unbekannt").trim();
        const rawDate = item.release_date || item.first_air_date || "";
        const year = rawDate ? rawDate.split("-")[0] : "K. A.";
        const vote = item.vote_average ? `${Math.round(item.vote_average * 10) / 10} / 10` : "Keine Angabe";
        const genreNames = Array.isArray(item.genre_ids)
          ? item.genre_ids.map(gid => ALL_GENRE_ID_TO_NAME[gid]).filter(Boolean).slice(0, 3).join(", ")
          : "";

        const rawOverview = (item.overview || "Keine deutsche Beschreibung in der Schnellvorschau verfügbar.").trim();
        const posterUrl = resolvePosterUrl(item.poster_path, "w780", item.external_poster_url || item.backdrop_path || "") || PLACEHOLDER_POSTER;
        const thumbUrl = resolvePosterUrl(item.poster_path, "w500", item.external_poster_url || item.backdrop_path || "") || PLACEHOLDER_POSTER;

        const unified = buildUnifiedTelegramSharePost({
          typeCode,
          itemId: item.id,
          title,
          releaseYear: year,
          voteAverage: vote,
          genres: genreNames,
          fsk: "",
          overview: rawOverview,
          posterUrl,
          botUsername
        });

        return {
          typeCode,
          typeIcon,
          title,
          year,
          vote,
          rawOverview,
          posterUrl: unified.targetTitleUrl,
          thumbUrl,
          botDeepLink: unified.botDeepLink,
          messageText: unified.markdownText
        };
      };

      const inlineResults = [];

      // Wenn Cast-Name direkt gesucht wurde, Porträt-Ergebnisse ganz nach oben!
      const personFirst = personItems.length > 0 &&
        typeof isStrongPersonSearchMatch === "function" &&
        isStrongPersonSearchMatch(query, personItems[0]);
      if (personFirst) {
        for (const p of personItems) inlineResults.push(buildInlinePersonArticle(p));
      }

      // Im Zufalls-/Start-Modus ganz oben "🎲 Überraschungs-Zufall":
      if (isRandomMode && items.length > 0) {
        const blindPick = items[0];
        const blindData = buildInlineMessageData(blindPick);
        const blindModeLabel = filterMediaType === "movie"
          ? `🎲 Überraschungs-Film senden (Ohne Vorschau!)`
          : filterMediaType === "tv"
            ? `🎲 Überraschungs-Serie senden (Ohne Vorschau!)`
            : `🎲 Überraschungs-Tipp senden (Ohne Vorschau!)`;
        const blindDesc = randomGenreLabel
          ? `Genre: ${randomGenreLabel} • Erst nach dem Senden im Chat mit Bild sichtbar!`
          : `Zufälliger Treffer ohne Spoiler vorab – nach dem Senden mit Cover sichtbar!`;

        inlineResults.push({
          type: "article",
          id: `blind_${blindData.typeCode}_${blindPick.id}_${Date.now() % 10000}`,
          title: blindModeLabel,
          description: blindDesc,
          input_message_content: {
            message_text: blindData.messageText,
            parse_mode: "MarkdownV2",
            link_preview_options: {
              is_disabled: false,
              url: blindData.posterUrl,
              prefer_large_media: true,
              show_above_text: true
            }
          },
          reply_markup: {
            inline_keyboard: [
              [
                { text: "🤖 Im Film & Serien Bot öffnen", url: blindData.botDeepLink, style: "primary" }
              ]
            ]
          }
        });
      }

      for (const item of items) {
        const d = buildInlineMessageData(item);
        inlineResults.push({
          type: "article",
          id: `${d.typeCode}_${item.id}`,
          title: `${d.typeIcon} ${d.title} (${d.year})`,
          description: `⭐ ${d.vote} • ${d.rawOverview.slice(0, 90)}`,
          thumbnail_url: d.thumbUrl,
          input_message_content: {
            message_text: d.messageText,
            parse_mode: "MarkdownV2",
            link_preview_options: {
              is_disabled: false,
              url: d.posterUrl,
              prefer_large_media: true,
              show_above_text: true
            }
          },
          reply_markup: {
            inline_keyboard: [
              [
                { text: "🤖 Im Film & Serien Bot öffnen", url: d.botDeepLink, style: "primary" }
              ]
            ]
          }
        });
      }

      if (!personFirst && personItems.length > 0) {
        for (const p of personItems) inlineResults.push(buildInlinePersonArticle(p));
      }

      await answerInlineQuery(inlineQuery.id, inlineResults.slice(0, 20), {
        cache_time: isRandomMode ? 5 : 30,
        switch_pm_text: "🤖 Zum Film & Serien Bot wechseln",
        switch_pm_parameter: "inline"
      });
    } catch (e) {
      await answerInlineQuery(inlineQuery.id, []);
    }
  }

  // Hilfsfunktion für die Bestätigungsabfrage bei "Alle speichern" (Kollektion, Universum oder Person)
  async function promptConfirmSaveAll(env, chatId, kindOrBool, refId, originType = "m", originId = "", messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);
    const settings = await getUserSettings(env, chatId);
    const kind = kindOrBool === true ? "col" : kindOrBool === false ? "per" : String(kindOrBool);

    let targetName = kind === "col"
      ? (memoryFallback.get(`col_name_${refId}`) || "Filmreihe")
      : kind === "uni"
        ? (memoryFallback.get(`uni_name_${refId}`) || "Filmuniversum")
        : (memoryFallback.get(`person_name_${refId}`) || "Person");

    let countLabel = "alle sichtbaren Titel";
    if (kind === "col") {
      const col = await fetchCollectionDetails(env, refId);
      if (col) {
        const sortBy = memoryFallback.get(`col_sort_${chatId}_${refId}`) || "year_asc";
        const { visibleItems, isFiltered } = await filterAndSortMediaList(env, col.parts, settings, sortBy);
        targetName = isFiltered ? `${col.name} (Filtered)` : col.name;
        countLabel = `alle ${visibleItems.length} sichtbaren Filme`;
      }
    } else if (kind === "uni") {
      const uni = await fetchUniverseDetails(env, refId);
      if (uni) {
        const sortBy = memoryFallback.get(`uni_sort_${chatId}_${refId}`) || "year_asc";
        const { visibleItems, isFiltered } = await filterAndSortMediaList(env, uni.parts, settings, sortBy);
        targetName = isFiltered ? `${uni.name} (Filtered)` : uni.name;
        countLabel = `alle ${visibleItems.length} sichtbaren Filme`;
      }
    } else if (kind === "per") {
      const pData = await fetchPersonDetails(env, refId);
      if (pData) {
        const sortBy = memoryFallback.get(`per_sort_${chatId}_${refId}`) || "pop_desc";
        const { visibleItems, isFiltered } = await filterAndSortMediaList(env, pData.credits, settings, sortBy);
        targetName = isFiltered ? `${pData.name} (Filtered)` : pData.name;
        countLabel = `alle ${Math.min(visibleItems.length, 25)} sichtbaren Titel`;
      }
    }

    const cancelCb = kind === "col"
      ? `col_${refId}_${originType}_${originId}`
      : kind === "uni"
        ? `uni_${refId}_1`
        : `per_${refId}_${originType}_${originId}`;

    const confirmText =
      `❗ *NOCH NICHT GESPEICHERT – BITTE BESTÄTIGEN!* ❗\n` +
      `💾 *ALLE TITEL ALS ORDNER SPEICHERN?*\n` +
      `${SEP}\n` +
      `📂 Ziel-Ordner: *${escapeMd(targetName)}*\n` +
      `🎬 Umfang: *${escapeMd(countLabel)}*`;

    const confirmKb = {
      inline_keyboard: [
        [
          { text: "💾 Ja, alle speichern", callback_data: `confirm_saveall_${kind}_${refId}` },
          { text: "❌ Abbrechen", callback_data: cancelCb }
        ]
      ]
    };
    if (messageId) await editMessageText(chatId, messageId, confirmText, { reply_markup: confirmKb });
    else await sendMessage(chatId, confirmText, { reply_markup: confirmKb });
  }

  // Hilfsfunktion für die Auswahl beim Speichern eines einzelnen Kollektions-Films (mit Ausrufezeichen-Warnung!)
  async function promptCollectionSingleSave(env, chatId, collectionId, movieId, messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);
    const colName = memoryFallback.get(`col_name_${collectionId}`) || "Kollektion";
    const text =
      `❗ *NOCH NICHT GESPEICHERT!* ❗\n` +
      `⚠️ _Bitte wähle unten den gewünschten Speicherort:_\n` +
      `${SEP}\n` +
      `🍿 Reihe: *${escapeMd(colName)}*\n` +
      `📂 Im Kollektions-Ordner oder über die normale Ordnerauswahl speichern?`;
    const kb = {
      inline_keyboard: [
        [{ text: `💾 🍿 Im Kollektions-Ordner ("${colName.slice(0, 20)}")`, callback_data: `csave_do_col_${collectionId}_${movieId}` }],
        [{ text: "💾 Einfach speichern (Haupt-Merkliste)", callback_data: `svto_m_${movieId}_main` }],
        [{ text: "📂 Anderen Ordner wählen...", callback_data: `sc_force_m_${movieId}` }],
        [{ text: "🔙 Zurück zur Filmreihe", callback_data: `col_${collectionId}_m_${movieId}` }]
      ]
    };
    if (messageId) await editMessageText(chatId, messageId, text, { reply_markup: kb });
    else await sendMessage(chatId, text, { reply_markup: kb });
  }

  // Hilfsfunktion für die Bestätigung beim Löschen eines Ordners
  async function promptFolderDeleteConfirm(env, chatId, folderId, messageId = null) {
    const { sendMessage, editMessageText } = tgApi(env);
    const folders = await getFolders(env, chatId);
    const folder = folders.find(f => f.id === folderId);
    if (!folder) {
      await displaySavedList(env, chatId, messageId);
      return;
    }
    const list = await getSavedList(env, chatId);
    const count = list.filter(i => i.folderId === folderId).length;
    const isSeriesFolder = folder.type === "series_show";
    const confirmText = isSeriesFolder
      ? `⚠️ *SERIE & EPISODEN LÖSCHEN?*\n` +
        `${SEP}\n` +
        `📺 Serie: *${escapeMd(folder.name)}*\n` +
        `🎬 Inhalt: *${count} Einträge (Serie & gespeicherte Episoden)*`
      : `⚠️ *ORDNER LÖSCHEN?*\n` +
        `${SEP}\n` +
        `📁 Ordner: *${escapeMd(folder.name)}*\n` +
        `🎬 Inhalt: *${count} Titel*`;
    const kb = {
      inline_keyboard: isSeriesFolder
        ? [
            [{ text: "🗑️ Serie & gemerkte Episoden löschen", callback_data: `fdel_confirm_all_${folderId}` }],
            [{ text: "❌ Abbrechen", callback_data: "show_saved" }]
          ]
        : [
            [{ text: "🗑️ Ordner & Filme komplett löschen", callback_data: `fdel_confirm_all_${folderId}` }],
            [{ text: "💾 Nur Ordner auflösen (Filme behalten)", callback_data: `fdel_confirm_keep_${folderId}` }],
            [{ text: "❌ Abbrechen", callback_data: "show_saved" }]
          ]
    };
    if (messageId) await editMessageText(chatId, messageId, confirmText, { reply_markup: kb });
    else await sendMessage(chatId, confirmText, { reply_markup: kb });
  }

  // @ANCHOR: SIMILAR_SEARCH
  // Hilfsfunktion für das Ähnliche-Titel-Karussell (In-Place editMessageText + Poster-Wechsel + Dual-Anker!)
  async function executeSimilarSearch(env, chatId, typeCode, sourceItemId, isAnchorRepeat = false, cqId = null, msgIdToDelete = null, targetIndex = null, editMessageId = null) {
    const { answerCallbackQuery, deleteMessage, sendMessage } = tgApi(env);
    trackStat("similarSearches");

    const typePath = typeCode === "m" ? "movie" : "tv";
    let sourceTitle = memoryFallback.get(`title_cache_${typeCode}_${sourceItemId}`) || "";
    if (!sourceTitle) {
      const cachedDetails = getCachedTmdb(typeCode === "m" ? `movie_${sourceItemId}` : `tv_${sourceItemId}`);
      if (cachedDetails?.title) sourceTitle = cachedDetails.title;
    }
    if (!sourceTitle) {
      const fetched = typeCode === "m" ? await fetchMovieDetails(env, sourceItemId) : await fetchSeriesDetails(env, sourceItemId);
      if (fetched?.title) sourceTitle = fetched.title;
    }
    if (!sourceTitle) sourceTitle = `Titel #${sourceItemId}`;
    const cleanSourceTitle = sourceTitle.replace(/\s*\(\d{4}\)$/, "");

    const currentAnchor = await getSimAnchor(env, chatId);
    if (!isAnchorRepeat || !currentAnchor) {
      await setSimAnchor(env, chatId, {
        typeCode,
        id: sourceItemId,
        title: cleanSourceTitle
      });
    }

    if (cqId) await answerCallbackQuery(cqId, editMessageId ? "✨ Lade Titel…" : `✨ Suche ähnliche Titel zu ${cleanSourceTitle}...`);
    if (msgIdToDelete && msgIdToDelete !== editMessageId) await deleteMessage(chatId, msgIdToDelete);

    const retryCallback = isAnchorRepeat ? `simanchor_${typeCode}_${sourceItemId}` : `sim_${typeCode}_${sourceItemId}`;
    const loadingMsgId = editMessageId
      ? null
      : await sendLoadingPlaceholder(
          env,
          chatId,
          retryCallback,
          cleanSourceTitle,
          `⚡ Suche ähnliche Titel zu: *${escapeMd(cleanSourceTitle)}*`
        );

    try {
      const simCacheKey = `sim_list_${typePath}_${sourceItemId}`;
      let results = getCachedTmdb(simCacheKey);
      if (!results) {
        results = await getEntityFromD1(env, simCacheKey, D1_MOVIE_TTL_MS);
        if (results) setCachedTmdb(simCacheKey, results);
      }

      if (!results) {
        results = [];
        if (isRealTmdbId(sourceItemId)) {
          const urlRec = `https://api.themoviedb.org/3/${typePath}/${sourceItemId}/recommendations?language=de-DE&page=1`;
          const res = await fetchWithTimeout(urlRec, {
            headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
          }, 4500);
          if (res.ok) {
            const json = await res.json();
            results = (json.results || []).filter(i => i && i.id);
          } else {
            cancelResponseBody(res);
          }
          if (results.length < 5) {
            const urlSim = `https://api.themoviedb.org/3/${typePath}/${sourceItemId}/similar?language=de-DE&page=1`;
            const resSim = await fetchWithTimeout(urlSim, {
              headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
            }, 4000);
            if (resSim.ok) {
              const jsonSim = await resSim.json();
              const more = (jsonSim.results || []).filter(i => i && i.id && !results.some(r => r.id === i.id));
              results = [...results, ...more];
            } else {
              cancelResponseBody(resSim);
            }
          }
          if (results.length > 0) {
            setCachedTmdb(simCacheKey, results);
            await saveEntityToD1(env, simCacheKey, "similar", results);
          }
        }
      }

      if (results && results.length > 0) {
        const pool = results.slice(0, 15);
        const idxKey = `sim_idx_${chatId}_${typeCode}_${sourceItemId}`;
        let idx = 0;
        if (targetIndex !== null && targetIndex !== undefined && Number.isFinite(Number(targetIndex))) {
          idx = ((Math.trunc(Number(targetIndex)) % pool.length) + pool.length) % pool.length;
        } else if (isAnchorRepeat) {
          const prevIdx = Number(memoryFallback.get(idxKey));
          idx = Number.isFinite(prevIdx) ? (prevIdx + 1) % pool.length : 0;
        } else {
          idx = 0;
        }
        memoryFallback.set(idxKey, idx);
        const picked = pool[idx];

        await sendItemCard(env, chatId, picked, typeCode, null, null, loadingMsgId, null, retryCallback, {
          editMessageId: editMessageId || null,
          simCarousel: {
            anchorType: typeCode,
            anchorId: sourceItemId,
            anchorTitle: cleanSourceTitle,
            index: idx,
            total: pool.length
          }
        });
      } else {
        if (loadingMsgId) await deleteMessage(chatId, loadingMsgId);
        await sendMessage(chatId, `⚠️ *${escapeMdV2(`Keine ähnlichen Titel zu "${cleanSourceTitle}" gefunden.`)}*`, {
          parse_mode: "MarkdownV2",
          reply_markup: {
            inline_keyboard: [
              [{ text: "🔄 Erneut versuchen", callback_data: retryCallback }],
              [{ text: "🔙 Zurück zum Titel", callback_data: `sdet_${typeCode}_${sourceItemId}` }],
              buildFooterRow(chatId, true)
            ]
          }
        });
      }
    } catch (e) {
      if (loadingMsgId) await deleteMessage(chatId, loadingMsgId);
      await sendMessage(chatId, `⚠️ *${escapeMdV2("Zeitüberschreitung bei der Suche nach ähnlichen Titeln.")}*`, {
        parse_mode: "MarkdownV2",
        reply_markup: {
          inline_keyboard: [
            [{ text: "🔄 Suche neu starten", callback_data: retryCallback }],
            buildFooterRow(chatId, true)
          ]
        }
      });
    }
  }

  // Fallback-Extraktion des Suchbegriffs direkt aus dem Nachrichtentext (falls KV nicht gebunden oder abgelaufen)
  function extractQueryFromSearchMessage(msgText) {
    if (!msgText) return "";
    const m1 = msgText.match(/SUCHE:\s*"([^"]+)"/i);
    if (m1 && m1[1]) return m1[1].trim();
    const m2 = msgText.match(/Begriff:\s*"([^"]+)"/i);
    if (m2 && m2[1]) return m2[1].trim();
    return "";
  }
