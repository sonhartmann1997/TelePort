  function stripPlaintextCustomBotTokenFromSettings(settings) {
    if (!settings || typeof settings !== "object") {
      return { ...DEFAULT_USER_SETTINGS_TEMPLATE };
    }
    const nextSettings = { ...DEFAULT_USER_SETTINGS_TEMPLATE, ...settings };
    if (nextSettings.deliveryConfig && typeof nextSettings.deliveryConfig === "object") {
      const { customBotToken: rawCbTok, ...safeDc } = nextSettings.deliveryConfig;
      const hasCustomBotToken = Boolean(
        String(rawCbTok || "").trim() ||
        String(safeDc.customBotId || "").trim() ||
        safeDc.hasCustomBotToken === true
      );
      nextSettings.deliveryConfig = { ...safeDc, hasCustomBotToken };
    }
    return nextSettings;
  }

  async function loadOwnerCustomBotTokenFromD1(env, ownerChatId, expectedBotId = "") {
    const cleanOwner = String(ownerChatId || "").trim().slice(0, 128);
    if (!cleanOwner) return "";
    const db = typeof tpV1GetReadyDb === "function"
      ? await tpV1GetReadyDb(env).catch(() => null)
      : (typeof getRawD1Binding === "function" ? getRawD1Binding(env) : null);
    if (!db || typeof db.prepare !== "function") return "";
    const cleanBotId = String(expectedBotId || "").trim().slice(0, 128);
    let row = null;
    try {
      if (cleanBotId) {
        row = await db.prepare(
          "SELECT bot_id, encrypted_token_b64u FROM delivery_bots WHERE bot_id = ?1 AND zone = 'custom_webhook' AND owner_chat_id = ?2 AND is_active = 1 LIMIT 1"
        ).bind(cleanBotId, cleanOwner).first();
        if (!row || !row.encrypted_token_b64u) {
          return "";
        }
      } else {
        row = await db.prepare(
          "SELECT bot_id, encrypted_token_b64u FROM delivery_bots WHERE zone = 'custom_webhook' AND owner_chat_id = ?1 AND is_active = 1 ORDER BY updated_at DESC LIMIT 1"
        ).bind(cleanOwner).first();
      }
    } catch (_err) {
      return "";
    }
    if (!row || !row.bot_id || !row.encrypted_token_b64u) return "";
    if (typeof tpV15DecryptBotTokenAtRest !== "function") return "";
    try {
      const decrypted = String(
        await tpV15DecryptBotTokenAtRest(env, String(row.bot_id), String(row.encrypted_token_b64u)) || ""
      ).trim();
      return /^\d+:[A-Za-z0-9_-]{20,}$/.test(decrypted) ? decrypted : "";
    } catch (_decErr) {
      return "";
    }
  }

  function syncUserBundleToMemoryMirrors(chatId, bundle) {
    if (!chatId || !bundle) return;
    bundle.settings = stripPlaintextCustomBotTokenFromSettings(bundle.settings);
    memoryFallback.set(`u_bundle_${chatId}`, bundle);
    memoryFallback.set(`u_bundle_ts_${chatId}`, Date.now());
    memoryFallback.set(`user_${chatId}`, bundle.savedList || []);
    memoryFallback.set(`folders_${chatId}`, bundle.folders || []);
    memoryFallback.set(`settings_${chatId}`, bundle.settings);
    memoryFallback.set(`sess_${chatId}`, bundle.session || {});
  }

  async function stageUserBundleWrite(env, chatId, bundle, options = {}) {
    if (!chatId || !bundle) return;
    const cleanSession = { ...(bundle.session || {}) };
    delete cleanSession._dirty;
    const normSavedList = Array.isArray(bundle.savedList) ? bundle.savedList : [];
    const normFolders = Array.isArray(bundle.folders) ? bundle.folders : [];
    const normSettings = stripPlaintextCustomBotTokenFromSettings(bundle.settings);
    bundle.settings = normSettings;

    syncUserBundleToMemoryMirrors(chatId, bundle);

    const forceKv = Boolean(options?.forceKvWrite || options?.flushNow);
    const contentSigKey = `u_bundle_sig_${chatId}`;
    const serializeForSig = typeof stableJsonStringify === "function" ? stableJsonStringify : JSON.stringify;
    const nextSig = serializeForSig({
      savedList: normSavedList,
      folders: normFolders,
      settings: normSettings,
      session: cleanSession
    });
    if (!forceKv && memoryFallback.get(contentSigKey) === nextSig) {
      return;
    }
    memoryFallback.set(contentSigKey, nextSig);

    bundle.v = 2;
    bundle.updatedAt = Date.now();
    const payloadToPersist = {
      v: 2,
      updatedAt: bundle.updatedAt,
      savedList: normSavedList,
      folders: normFolders,
      settings: normSettings,
      session: cleanSession
    };
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof saveEntityToD1 === "function") {
      await saveEntityToD1(env, `u_bundle_${chatId}`, "user_bundle", payloadToPersist);
    }
  }

  async function getUserBundle(env, chatId, options = {}) {
    const cleanId = String(chatId || "guest");
    const bundleKey = `u_bundle_${cleanId}`;
    const isBrowserSandbox = typeof localStorage !== "undefined" && typeof window !== "undefined";
    const bundleTs = Number(memoryFallback.get(`u_bundle_ts_${cleanId}`) || 0);
    const hasPendingDirtyWrite = typeof kvDirtyBuffer !== "undefined" && kvDirtyBuffer.has(bundleKey);
    const canUseMemBundle = !options?.forceRefresh && memoryFallback.has(bundleKey) && (
      isBrowserSandbox ||
      cleanId === "guest" ||
      cleanId === "bot_vip" ||
      hasPendingDirtyWrite ||
      (bundleTs > 0 && (Date.now() - bundleTs) < 15000)
    );
    if (canUseMemBundle) {
      const memBundle = memoryFallback.get(bundleKey);
      if (memBundle && typeof memBundle === "object") {
        if (memoryFallback.has(`user_${cleanId}`)) {
          memBundle.savedList = normalizeSavedItems(memoryFallback.get(`user_${cleanId}`));
        }
        if (memoryFallback.has(`folders_${cleanId}`)) {
          memBundle.folders = memoryFallback.get(`folders_${cleanId}`) || [];
        }
        if (memoryFallback.has(`settings_${cleanId}`)) {
          memBundle.settings = { ...DEFAULT_USER_SETTINGS_TEMPLATE, ...memoryFallback.get(`settings_${cleanId}`) };
        }
        if (memoryFallback.has(`sess_${cleanId}`)) {
          memBundle.session = memoryFallback.get(`sess_${cleanId}`) || {};
        }
        return memBundle;
      }
    }

    // Für bot_vip niemals KV lesen – bot_vip lebt zu 100% in D1 (d1_playlist_folders / d1_playlist_items)
    if (cleanId === "bot_vip") {
      const botVipBundle = {
        v: 2,
        updatedAt: Date.now(),
        savedList: [],
        folders: [],
        settings: { ...DEFAULT_USER_SETTINGS_TEMPLATE },
        session: {}
      };
      syncUserBundleToMemoryMirrors(cleanId, botVipBundle);
      return botVipBundle;
    }

    // 1. D1-first (sofortige globale Edge-Konsistenz, 0 KV-Reads/Writes!)
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof getEntityFromD1 === "function" && cleanId !== "guest") {
      try {
        const d1Bundle = await getEntityFromD1(env, bundleKey, 3650 * 86400000, {
          ramTtlMs: 15000,
          bypassMemoryCache: Boolean(options?.forceRefresh)
        });
        if (d1Bundle && typeof d1Bundle === "object") {
          const hydrated = {
            v: 2,
            updatedAt: d1Bundle.updatedAt || Date.now(),
            savedList: normalizeSavedItems(d1Bundle.savedList || []),
            folders: Array.isArray(d1Bundle.folders) ? d1Bundle.folders : [],
            settings: { ...DEFAULT_USER_SETTINGS_TEMPLATE, ...(d1Bundle.settings || {}) },
            session: d1Bundle.session && typeof d1Bundle.session === "object" ? d1Bundle.session : {}
          };
          syncUserBundleToMemoryMirrors(cleanId, hydrated);
          return hydrated;
        }
      } catch (e) {}
    }

    const bundle = {
      v: 2,
      updatedAt: Date.now(),
      savedList: [],
      folders: [],
      settings: { ...DEFAULT_USER_SETTINGS_TEMPLATE },
      session: {}
    };
    syncUserBundleToMemoryMirrors(cleanId, bundle);

    if (hasD1 && typeof saveEntityToD1 === "function" && cleanId !== "guest") {
      scheduleBackgroundWork(() => saveEntityToD1(env, bundleKey, "user_bundle", bundle));
    }
    return bundle;
  }

  async function getSavedList(env, chatId, options = {}) {
    const cleanId = String(chatId || "").trim();
    const now = Date.now();
    const lastHydratedTs = Number(memoryFallback.get(`user_list_hydrated_ts_${cleanId}`) || 0);
    if (!options?.forceRefresh && memoryFallback.has(`user_${cleanId}`) && (now - lastHydratedTs) < 60000) {
      const cachedList = memoryFallback.get(`user_${cleanId}`);
      if (Array.isArray(cachedList)) return cachedList;
    }
    const [bundle, d1ItemsRaw] = await Promise.all([
      getUserBundle(env, cleanId),
      getPlaylistItemsFromD1(env, cleanId).catch(() => [])
    ]);
    const kvItems = normalizeSavedItems(bundle.savedList);
    const d1Items = Array.isArray(d1ItemsRaw) ? d1ItemsRaw : [];
    if (Array.isArray(d1Items) && d1Items.length > 0) {
      const byUid = new Map();
      for (const it of kvItems) {
        if (it && it.uid) byUid.set(String(it.uid), it);
      }
      for (const dIt of d1Items) {
        if (!dIt || !dIt.uid) continue;
        const existing = byUid.get(String(dIt.uid));
        byUid.set(String(dIt.uid), existing ? { ...dIt, ...existing, poster: existing.poster || dIt.poster_path } : {
          ...dIt,
          poster: dIt.poster || dIt.poster_path || null,
          quality: dIt.vipQuality || dIt.quality || "1080p",
          allQualities: dIt.vipQuality || dIt.allQualities || "1080p",
          streamCount: Number(dIt.vipStreamCount || dIt.streamCount || 1)
        });
      }
      bundle.savedList = normalizeSavedItems(Array.from(byUid.values()));
    } else {
      bundle.savedList = kvItems;
    }
    memoryFallback.set(`user_${cleanId}`, bundle.savedList);
    memoryFallback.set(`user_list_hydrated_ts_${cleanId}`, now);
    return bundle.savedList;
  }

  function normalizeSavedItems(list) {
    if (!Array.isArray(list)) return [];
    return list.map((item, idx) => {
      if (typeof item === "string") {
        return {
          uid: `legacy_${idx}`,
          tmdbId: null,
          contentType: "movie",
          title: item,
          year: "K. A.",
          fsk: "K. A.",
          genres: "K. A.",
          folderId: null,
          addedAt: idx + 1
        };
      }
      return {
        ...item,
        uid: item.uid || `${item.contentType === "series" ? "s" : item.contentType === "episode" ? "ep" : "m"}_${item.tmdbId || idx}`,
        tmdbId: item.tmdbId || null,
        contentType: item.contentType || "movie",
        title: item.title || "Unbekannt",
        year: item.year || "K. A.",
        fsk: item.fsk || "K. A.",
        genres: item.genres || "K. A.",
        folderId: item.folderId || null,
        seriesId: item.seriesId || null,
        seriesTitle: item.seriesTitle || null,
        seasonNumber: item.seasonNumber || null,
        episodeNumber: item.episodeNumber || null,
        personName: item.personName || null,
        personRole: item.personRole || null,
        addedAt: item.addedAt || (idx + 1)
      };
    });
  }

  async function saveRawList(env, chatId, list, options = {}) {
    const cleanId = String(chatId || "").trim();
    const bundle = await getUserBundle(env, cleanId);
    bundle.savedList = Array.isArray(list) ? list : [];
    syncUserBundleToMemoryMirrors(cleanId, bundle);
    // Für bot_vip oder explizites skipKvWrite (z.B. JSON-Import in D1) niemals KV-Writes auslösen!
    if (cleanId === "bot_vip" || options.skipKvWrite) {
      return;
    }
    await stageUserBundleWrite(env, cleanId, bundle, options);
  }

  async function getFolders(env, chatId, options = {}) {
    const cleanId = String(chatId || "").trim();
    const now = Date.now();
    const lastFoldersTs = Number(memoryFallback.get(`folders_hydrated_ts_${cleanId}`) || 0);
    if (!options?.forceRefresh && memoryFallback.has(`folders_${cleanId}`) && (now - lastFoldersTs) < 60000) {
      const cachedFolders = memoryFallback.get(`folders_${cleanId}`);
      if (Array.isArray(cachedFolders)) return cachedFolders;
    }
    const [bundle, d1FoldersRaw] = await Promise.all([
      getUserBundle(env, cleanId),
      getPlaylistFoldersFromD1(env, cleanId).catch(() => [])
    ]);
    const kvFolders = Array.isArray(bundle.folders) ? bundle.folders : [];
    const d1Folders = Array.isArray(d1FoldersRaw) ? d1FoldersRaw : [];
    if (Array.isArray(d1Folders) && d1Folders.length > 0) {
      const byId = new Map();
      for (const f of kvFolders) {
        if (f && f.id) byId.set(String(f.id), f);
      }
      for (const df of d1Folders) {
        if (df && df.id) byId.set(String(df.id), { ...(byId.get(String(df.id)) || {}), ...df });
      }
      bundle.folders = Array.from(byId.values());
    } else {
      bundle.folders = kvFolders;
    }
    memoryFallback.set(`folders_${cleanId}`, bundle.folders);
    memoryFallback.set(`folders_hydrated_ts_${cleanId}`, now);
    return Array.isArray(bundle.folders) ? bundle.folders : [];
  }

  async function saveFolders(env, chatId, folders, options = {}) {
    const cleanId = String(chatId || "").trim();
    const bundle = await getUserBundle(env, cleanId);
    bundle.folders = Array.isArray(folders) ? folders : [];
    syncUserBundleToMemoryMirrors(cleanId, bundle);
    const pendingD1Folders = [];
    for (const f of bundle.folders) {
      if (f && f.id && (f.isJsonPlaylist || f.type === "playlist" || cleanId === "bot_vip")) {
        const fSigKey = `d1_folder_sig_${cleanId}_${f.id}`;
        const nextFSig = JSON.stringify({ name: f.name, enabled: f.enabled !== false, playlistMode: f.playlistMode || "both", sourceLabel: f.sourceLabel || "" });
        if (memoryFallback.get(fSigKey) !== nextFSig) {
          memoryFallback.set(fSigKey, nextFSig);
          pendingD1Folders.push(f);
        }
      }
    }
    if (pendingD1Folders.length > 0) {
      await Promise.all(
        pendingD1Folders.map((f) => upsertPlaylistFolderInD1(env, cleanId, f).catch(() => {}))
      );
    }
    if (cleanId === "bot_vip" || options.skipKvWrite) {
      return;
    }
    await stageUserBundleWrite(env, cleanId, bundle, options);
  }

  // Löscht automatisch alle Ordner, die leer sind (0 gespeicherte Filme/Serien),
  // behält aber explizit angelegte Custom-Playlisten / JSON-Import-Playlisten bei.
  async function cleanupEmptyFolders(env, chatId) {
    const list = await getSavedList(env, chatId);
    const folders = await getFolders(env, chatId);
    if (!folders.length) return [];

    const nonEmptyFolders = folders.filter(f =>
      f.type === "playlist" ||
      f.isJsonPlaylist === true ||
      f.keepWhenEmpty === true ||
      list.some(item => item.folderId === f.id)
    );
    if (nonEmptyFolders.length !== folders.length) {
      await saveFolders(env, chatId, nonEmptyFolders);
    }
    return nonEmptyFolders;
  }

  async function findOrCreateSpecialFolder(env, chatId, type, tmdbRefId, displayName, originalName = null) {
    const folders = await getFolders(env, chatId);
    const existing = folders.find(
      f => f.linked !== false && String(f.tmdbRefId) === String(tmdbRefId) && f.type === type && f.name === displayName
    );
    if (existing) return existing;

    const newFolder = {
      id: `f_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`,
      name: String(displayName || "Ordner").slice(0, 48),
      type, // 'collection' | 'person' | 'custom' | 'playlist'
      tmdbRefId: tmdbRefId ? String(tmdbRefId) : null,
      originalName: originalName || displayName || "Ordner",
      linked: !!tmdbRefId,
      enabled: true,
      createdAt: Date.now()
    };
    folders.push(newFolder);
    await saveFolders(env, chatId, folders);
    return newFolder;
  }

  async function saveCollectionOrUniverseToFolders(env, chatId, displayName, visibleItems, folderType = "collection", refId = null) {
    const cleanName = String(displayName || (folderType === "universe" ? "Filmuniversum" : "Filmreihe")).trim();
    const folder = await findOrCreateSpecialFolder(env, chatId, folderType, refId, cleanName, cleanName);
    const list = await getSavedList(env, chatId);
    let addedCount = 0;
    for (const part of (visibleItems || [])) {
      if (!part || !part.id) continue;
      const isSeries = part.media_type === "tv" || part.typeCode === "s";
      const contentType = isSeries ? "series" : "movie";
      const typePrefix = isSeries ? "s" : "m";
      const yr = String(part.release_date || part.first_air_date || part.year || "").split("-")[0] || "K. A.";
      const existsIdx = list.findIndex(
        i => String(i.tmdbId) === String(part.id) && i.contentType === contentType && String(i.folderId) === String(folder.id)
      );
      if (existsIdx === -1) {
        list.push({
          uid: `${typePrefix}_${part.id}_${folder.id}`,
          tmdbId: part.id,
          contentType,
          title: part.title || part.name || "Unbekannt",
          year: yr,
          fsk: part.fsk || "FSK Keine Angabe",
          genres: folderType === "universe" ? cleanName : "Filmreihe",
          poster_path: part.poster_path || null,
          folderId: folder.id,
          addedAt: Date.now()
        });
        addedCount++;
      }
    }
    if (addedCount > 0) {
      await saveRawList(env, chatId, list);
    }
    return { folder, addedCount, totalInFolder: list.filter(i => String(i.folderId) === String(folder.id)).length };
  }

  async function createCustomFolder(env, chatId, folderName, extraProps = {}) {
    const cleanId = String(chatId || "").trim();
    const folders = await getFolders(env, cleanId);
    const cleanName = String(folderName || "Neue Playlist").trim().slice(0, 48);
    const existing = folders.find(f => f.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      if (extraProps.isJsonPlaylist) {
        let changed = false;
        if (!existing.isJsonPlaylist) { existing.isJsonPlaylist = true; changed = true; }
        if (existing.type !== "playlist") { existing.type = "playlist"; changed = true; }
        if (extraProps.sourceLabel && existing.sourceLabel !== extraProps.sourceLabel) { existing.sourceLabel = extraProps.sourceLabel; changed = true; }
        if (extraProps.playlistMode && existing.playlistMode !== extraProps.playlistMode) { existing.playlistMode = extraProps.playlistMode; changed = true; }
        if (existing.enabled === undefined) { existing.enabled = true; changed = true; }
        if (changed) {
          await upsertPlaylistFolderInD1(env, cleanId, existing);
          await saveFolders(env, cleanId, folders, {
            deferKvWrite: Boolean(extraProps.deferKvWrite),
            skipKvWrite: Boolean(extraProps.isJsonPlaylist || cleanId === "bot_vip")
          });
        }
      }
      return existing;
    }

    const newFolder = {
      id: `f_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`,
      name: cleanName,
      type: extraProps.isJsonPlaylist ? "playlist" : (extraProps.type || "custom"),
      isJsonPlaylist: Boolean(extraProps.isJsonPlaylist),
      playlistMode: extraProps.playlistMode || (extraProps.isJsonPlaylist ? "both" : "watchlist"),
      sourceLabel: extraProps.sourceLabel || null,
      enabled: extraProps.enabled !== false,
      keepWhenEmpty: true,
      tmdbRefId: null,
      originalName: cleanName,
      linked: false,
      createdAt: Date.now()
    };
    folders.push(newFolder);
    await upsertPlaylistFolderInD1(env, cleanId, newFolder);
    await saveFolders(env, cleanId, folders, {
      deferKvWrite: Boolean(extraProps.deferKvWrite),
      skipKvWrite: Boolean(extraProps.isJsonPlaylist || cleanId === "bot_vip")
    });
    return newFolder;
  }

  async function createOrGetJsonPlaylistFolder(env, chatId, customPlaylistName, sourceLabel = "", playlistMode = "both") {
    const fallbackName = String(sourceLabel || "JSON-Import Playlist")
      .replace(/\.json$/i, "")
      .replace(/^Telegram Chat-Backup:\s*/i, "📦 ")
      .trim()
      .slice(0, 45) || "🎵 JSON-Playlist";
    const finalName = String(customPlaylistName || fallbackName).trim().slice(0, 48);
    const validMode = ["vip_stream", "watchlist", "both"].includes(playlistMode) ? playlistMode : "both";
    return await createCustomFolder(env, chatId, finalName, {
      type: "playlist",
      isJsonPlaylist: true,
      playlistMode: validMode,
      enabled: true,
      sourceLabel: sourceLabel || finalName
    });
  }

  async function getBotVipHiddenKeys(env) {
    const key = "bot_vip_hidden_keys";
    const isBrowserSandbox = typeof localStorage !== "undefined" && typeof window !== "undefined";
    const hiddenTs = Number(memoryFallback.get(`${key}_ts`) || 0);
    if (memoryFallback.has(key) && (isBrowserSandbox || (Date.now() - hiddenTs) < 300000)) {
      const mem = memoryFallback.get(key);
      if (Array.isArray(mem)) return new Set(mem);
    }
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof getEntityFromD1 === "function") {
      try {
        const fromD1 = await getEntityFromD1(env, key, 3650 * 86400000, { ramTtlMs: 300000 });
        if (Array.isArray(fromD1)) {
          memoryFallback.set(key, fromD1);
          memoryFallback.set(`${key}_ts`, Date.now());
          return new Set(fromD1);
        }
      } catch (e) {}
    }
    memoryFallback.set(key, []);
    memoryFallback.set(`${key}_ts`, Date.now());
    return new Set();
  }

  async function saveBotVipHiddenKeys(env, keySet) {
    const key = "bot_vip_hidden_keys";
    const arr = Array.from(keySet || []);
    memoryFallback.set(key, arr);
    memoryFallback.set(`${key}_ts`, Date.now());
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof saveEntityToD1 === "function") {
      await saveEntityToD1(env, key, "config", arr);
    }
  }

  function isInvalidPosterToken(rawVal) {
    const s = String(rawVal || "").trim();
    if (!s) return true;
    const low = s.toLowerCase();
    return (
      low === "null" ||
      low === "undefined" ||
      low === "n/a" ||
      low === "none" ||
      low.includes("via.placeholder.com") ||
      low.includes("placehold.co")
    );
  }

  function normalizePosterHttpsUrl(rawUrl) {
    const s = String(rawUrl || "").trim();
    if (!s) return "";
    if (/^http:\/\//i.test(s)) {
      return "https://" + s.slice(7);
    }
    return s;
  }

  function resolvePosterUrl(posterPathOrUrl, size = "w185", fallbackUrl = "") {
    const rawPrimary = String(posterPathOrUrl || "").trim();
    if (!isInvalidPosterToken(rawPrimary)) {
      if (rawPrimary.startsWith("http://") || rawPrimary.startsWith("https://")) {
        return normalizePosterHttpsUrl(rawPrimary);
      }
      if (rawPrimary.startsWith("data:image/")) {
        return rawPrimary;
      }
      if (rawPrimary.startsWith("/")) {
        return `https://image.tmdb.org/t/p/${size}${rawPrimary}`;
      }
      if (!/^[a-z]+:/i.test(rawPrimary)) {
        return `https://image.tmdb.org/t/p/${size}/${rawPrimary}`;
      }
    }
    const rawFb = String(fallbackUrl || "").trim();
    if (!isInvalidPosterToken(rawFb)) {
      if (rawFb.startsWith("http://") || rawFb.startsWith("https://")) {
        return normalizePosterHttpsUrl(rawFb);
      }
      if (rawFb.startsWith("data:image/")) {
        return rawFb;
      }
      if (rawFb.startsWith("/")) {
        return `https://image.tmdb.org/t/p/${size}${rawFb}`;
      }
      if (!/^[a-z]+:/i.test(rawFb)) {
        return `https://image.tmdb.org/t/p/${size}/${rawFb}`;
      }
    }
    return "";
  }

  function mergeAndSortEpisodeEntries(existingEpisodes = [], incomingEpisodes = []) {
    const map = new Map();
    const all = [...(Array.isArray(existingEpisodes) ? existingEpisodes : []), ...(Array.isArray(incomingEpisodes) ? incomingEpisodes : [])];
    for (const ep of all) {
      if (!ep) continue;
      const sNum = Math.max(0, Number(ep.season ?? ep.season_number ?? 1));
      const eNum = Math.max(0, Number(ep.episode ?? ep.episode_number ?? 1));
      const key = `${sNum}_${eNum}`;
      const code = `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`;
      const rawTitle = String(ep.title || ep.episode_title || ep.name || "").trim();
      const prev = map.get(key);
      const bestTitle = (rawTitle && !/^Folge\s+\d+$/i.test(rawTitle))
        ? rawTitle
        : (prev?.title || rawTitle || `Folge ${eNum}`);
      map.set(key, {
        season: sNum,
        episode: eNum,
        code,
        title: bestTitle,
        quality: String(ep.quality || prev?.quality || "1080p"),
        codec: String(ep.codec || prev?.codec || "x264"),
        fileId: ep.fileId || ep.telegram_file_id || prev?.fileId || null,
        fileSize: ep.fileSize || ep.file_size || prev?.fileSize || null,
        tags: ep.tags || prev?.tags || ""
      });
    }
    return Array.from(map.values()).sort((a, b) => (a.season !== b.season ? a.season - b.season : a.episode - b.episode));
  }

  async function getAllSeriesEpisodesMapFromD1(env, targetSeriesIds = null) {
    const epMap = new Map();
    const hasFilter = Array.isArray(targetSeriesIds);
    const cleanTargetIds = hasFilter
      ? Array.from(new Set(targetSeriesIds.map(x => Number(x)).filter(n => Number.isFinite(n) && n > 0)))
      : null;
    if (hasFilter && cleanTargetIds.length === 0) {
      return epMap;
    }
    const targetIdSet = cleanTargetIds ? new Set(cleanTargetIds) : null;
    const db = await ensureD1Schema(env);
    let dbQueriedOk = false;
    if (db) {
      try {
        if (cleanTargetIds) {
          // Free-Plan Schutz: Gezielter IN-Lookup NUR für die tatsächlich benötigten Serien-IDs (kein Full-Table-Scan!)
          for (let i = 0; i < cleanTargetIds.length; i += 45) {
            const chunk = cleanTargetIds.slice(i, i + 45);
            const ph = chunk.map((_, idx) => `?${idx + 1}`).join(",");
            const res = await db.prepare(
              `SELECT ef.series_id, ef.season_number, ef.episode_number, ef.quality, ef.codec, ef.telegram_file_id, ef.file_size, ef.tags,
                      se.title AS episode_title
               FROM episode_files ef
               LEFT JOIN series_episodes se
                 ON se.series_id = ef.series_id AND se.season_number = ef.season_number AND se.episode_number = ef.episode_number
               WHERE ef.series_id IN (${ph})
                 AND ef.telegram_file_id IS NOT NULL AND ef.telegram_file_id != ''
                 AND ef.telegram_file_id NOT LIKE 'vip_playlist_%' AND ef.telegram_file_id NOT LIKE 'tmdb_card_%'
               ORDER BY ef.series_id ASC, ef.season_number ASC, ef.episode_number ASC, ef.updated_at DESC
               LIMIT 4000`
            ).bind(...chunk).all().catch(() => ({ results: [] }));
            for (const r of (res?.results || [])) {
              const sid = Number(r.series_id);
              if (!sid || scoreTelegramFileIdValidity(r.telegram_file_id) === 0) continue;
              const prevList = epMap.get(sid) || [];
              prevList.push({
                season: Number(r.season_number ?? 1),
                episode: Number(r.episode_number ?? 1),
                title: r.episode_title || `Folge ${Number(r.episode_number ?? 1)}`,
                quality: r.quality || "1080p",
                codec: r.codec || "x264",
                fileId: r.telegram_file_id || null,
                fileSize: r.file_size || null,
                tags: r.tags || ""
              });
              epMap.set(sid, prevList);
            }
          }
        } else {
          const res = await db.prepare(
            `SELECT ef.series_id, ef.season_number, ef.episode_number, ef.quality, ef.codec, ef.telegram_file_id, ef.file_size, ef.tags,
                    se.title AS episode_title
             FROM episode_files ef
             LEFT JOIN series_episodes se
               ON se.series_id = ef.series_id AND se.season_number = ef.season_number AND se.episode_number = ef.episode_number
             WHERE ef.telegram_file_id IS NOT NULL AND ef.telegram_file_id != ''
               AND ef.telegram_file_id NOT LIKE 'vip_playlist_%' AND ef.telegram_file_id NOT LIKE 'tmdb_card_%'
             ORDER BY ef.series_id ASC, ef.season_number ASC, ef.episode_number ASC, ef.updated_at DESC
             LIMIT 4000`
          ).all().catch(() => ({ results: [] }));
          for (const r of (res?.results || [])) {
            const sid = Number(r.series_id);
            if (!sid || scoreTelegramFileIdValidity(r.telegram_file_id) === 0) continue;
            const prevList = epMap.get(sid) || [];
            prevList.push({
              season: Number(r.season_number ?? 1),
              episode: Number(r.episode_number ?? 1),
              title: r.episode_title || `Folge ${Number(r.episode_number ?? 1)}`,
              quality: r.quality || "1080p",
              codec: r.codec || "x264",
              fileId: r.telegram_file_id || null,
              fileSize: r.file_size || null,
              tags: r.tags || ""
            });
            epMap.set(sid, prevList);
          }
        }
        dbQueriedOk = true;
      } catch (e) {}
    }

    if (!dbQueriedOk) {
      for (const [k, v] of memoryFallback.entries()) {
        if (k.startsWith("d1_ep_files_") && Array.isArray(v)) {
          for (const r of v) {
            const sid = Number(r?.series_id);
            if (!sid || (targetIdSet && !targetIdSet.has(sid)) || scoreTelegramFileIdValidity(r?.telegram_file_id) === 0) continue;
            const prevList = epMap.get(sid) || [];
            prevList.push({
              season: Number(r.season_number ?? 1),
              episode: Number(r.episode_number ?? 1),
              title: r.episode_title || r.title || `Folge ${Number(r.episode_number ?? 1)}`,
              quality: r.quality || "1080p",
              codec: r.codec || "x264",
              fileId: r.telegram_file_id || null,
              fileSize: r.file_size || null,
              tags: r.tags || ""
            });
            epMap.set(sid, prevList);
          }
        }
      }
    }

    for (const [sid, rawList] of epMap.entries()) {
      epMap.set(sid, mergeAndSortEpisodeEntries([], rawList));
    }
    return epMap;
  }

  async function backfillMediaPosterInLists(env, typeCode, tmdbId, posterPathOrUrl, fallbackUrl = "", targetChatId = null, forceOverwrite = false) {
    const cleanPoster = resolvePosterUrl(posterPathOrUrl, "w185", fallbackUrl);
    const tid = Number(tmdbId);
    if (!cleanPoster || !tid) return false;
    const isSer = typeCode === "s";
    let anyUpdated = false;

    const chatTargets = new Set(["bot_vip"]);
    if (targetChatId && targetChatId !== "guest") chatTargets.add(String(targetChatId));

    for (const cid of chatTargets) {
      try {
        const list = await getSavedList(env, cid);
        if (!Array.isArray(list) || list.length === 0) continue;
        let listChanged = false;
        for (const item of list) {
          if (!item) continue;
          const itemMatches = (Number(item.tmdbId) === tid && ((isSer && item.contentType === "series") || (!isSer && item.contentType === "movie"))) ||
                              (isSer && item.contentType === "episode" && Number(item.seriesId) === tid);
          const shouldReplace = forceOverwrite
            ? (item.poster !== cleanPoster)
            : (isInvalidPosterToken(item.poster) || String(item.poster || "").startsWith("data:image/svg+xml"));
          if (itemMatches && shouldReplace) {
            item.poster = cleanPoster;
            listChanged = true;
            anyUpdated = true;
          }
        }
        if (listChanged) {
          await saveRawList(env, cid, list);
        }
      } catch (e) {}
    }
    return anyUpdated;
  }

  async function enrichSavedListWithD1EpisodesAndPosters(env, chatId, rawItems = null, options = null) {
    let list = Array.isArray(rawItems) ? rawItems : await getSavedList(env, chatId);
    if (!Array.isArray(list) || list.length === 0) return [];
    let changed = false;
    const now = Date.now();
    const isVipPlaylistTarget = String(chatId) === "bot_vip";
    const allowVipMovieCheck = isVipPlaylistTarget || (options?.hasVipAccess !== false);

    // Gezielter Serien-Episoden-Lookup: Nur die Serien-IDs aus der aktuellen Liste nachladen (0 D1-Reads wenn keine Serien in der Liste!)
    let epMap = memoryFallback.get("d1_all_series_ep_map_cache");
    const epMapTs = Number(memoryFallback.get("d1_all_series_ep_map_cache_ts") || 0);
    if (!(epMap instanceof Map) || (now - epMapTs) > 120000) {
      epMap = new Map();
      memoryFallback.set("d1_all_series_ep_map_cache", epMap);
      memoryFallback.set("d1_all_series_ep_map_cache_ts", now);
    }
    const neededSeriesIds = [];
    for (const item of list) {
      if (!item) continue;
      if (item.contentType === "series" || item.contentType === "episode") {
        const sid = Number(item.contentType === "episode" ? item.seriesId : item.tmdbId);
        if (sid > 0 && !epMap.has(sid)) {
          neededSeriesIds.push(sid);
        }
      }
    }

    // Gezielter D1-Lookup NUR für die tatsächlich in der Liste vorhandenen IDs (keine LIMIT 1500 Full-Table-Scans!)
    let posterLookup = memoryFallback.get("d1_poster_lookup_cache");
    let validMovieIdsSet = memoryFallback.get("d1_valid_movie_ids_set_cache");
    const posterLookupTs = Number(memoryFallback.get("d1_poster_lookup_cache_ts") || 0);
    if (!(posterLookup instanceof Map) || (now - posterLookupTs) > 300000) {
      posterLookup = new Map();
      memoryFallback.set("d1_poster_lookup_cache", posterLookup);
      memoryFallback.set("d1_poster_lookup_cache_ts", now);
    }
    if (!(validMovieIdsSet instanceof Set) || (now - posterLookupTs) > 300000) {
      validMovieIdsSet = new Set();
      memoryFallback.set("d1_valid_movie_ids_set_cache", validMovieIdsSet);
    }

    const missingMovieIds = [];
    const missingSeriesIds = [];
    const needVipCheckMovieIds = [];
    for (const item of list) {
      if (!item) continue;
      const isSer = item.contentType === "series" || item.contentType === "episode";
      const tid = Number(item.contentType === "episode" ? item.seriesId : item.tmdbId);
      if (!tid) continue;
      if (isSer) {
        if (!posterLookup.has(`s_${tid}`)) missingSeriesIds.push(tid);
      } else {
        if (!posterLookup.has(`m_${tid}`)) missingMovieIds.push(tid);
        const isVipItem = isVipPlaylistTarget || item.playlistMode === "vip_stream" || item.syncedFromD1;
        if (allowVipMovieCheck && isVipItem && !validMovieIdsSet.has(tid) && !memoryFallback.has(`d1_movie_vip_checked_${tid}`)) {
          // O(1) RAM-Vorprüfung statt Full-Map-Scan: spart unnötige movie_files D1-Reads!
          const cachedMovFiles = memoryFallback.get(`d1_movie_files_${tid}`);
          if (Array.isArray(cachedMovFiles) && cachedMovFiles.some(x => x && scoreTelegramFileIdValidity(x.telegram_file_id || x.fileId || x.file_id) > 0)) {
            validMovieIdsSet.add(tid);
            memoryFallback.set(`d1_movie_vip_checked_${tid}`, now);
          } else {
            needVipCheckMovieIds.push(tid);
          }
        }
      }
    }

    const uniqNeededS = [...new Set(neededSeriesIds)];
    const uniqMissingM = [...new Set(missingMovieIds)].slice(0, 80);
    const uniqMissingS = [...new Set(missingSeriesIds)].slice(0, 80);
    const uniqVipCheckM = [...new Set(needVipCheckMovieIds)].slice(0, 80);

    const runMetaBatchTask = async () => {
      if (uniqMissingM.length === 0 && uniqMissingS.length === 0 && uniqVipCheckM.length === 0) return;
      const db = await ensureD1Schema(env);
      const rawDb = getRawD1Binding(env);
      if (!db || !rawDb) return;
      try {
        const stmts = [];
        const keys = [];
        if (uniqMissingM.length > 0) {
          stmts.push(rawDb.prepare(`SELECT tmdb_id, poster_path, backdrop_path, json_extract(details_json, '$.external_poster_url') AS external_poster_url, vote_average, release_year, fsk FROM movies WHERE tmdb_id IN (${uniqMissingM.map((_, i) => `?${i + 1}`).join(",")})`).bind(...uniqMissingM));
          keys.push("m");
        }
        if (uniqMissingS.length > 0) {
          stmts.push(rawDb.prepare(`SELECT tmdb_id, poster_path, backdrop_path, json_extract(details_json, '$.external_poster_url') AS external_poster_url, vote_average, release_year, fsk FROM series WHERE tmdb_id IN (${uniqMissingS.map((_, i) => `?${i + 1}`).join(",")})`).bind(...uniqMissingS));
          keys.push("s");
        }
        if (uniqVipCheckM.length > 0) {
          stmts.push(rawDb.prepare(`SELECT DISTINCT movie_id FROM movie_files WHERE movie_id IN (${uniqVipCheckM.map((_, i) => `?${i + 1}`).join(",")}) AND telegram_file_id IS NOT NULL AND telegram_file_id != '' AND telegram_file_id NOT LIKE 'vip_playlist_%' AND telegram_file_id NOT LIKE 'tmdb_card_%'`).bind(...uniqVipCheckM));
          keys.push("mf");
        }
        if (stmts.length > 0) {
          trackStat("d1Reads");
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          const batchResults = await rawDb.batch(stmts);
          for (let bIdx = 0; bIdx < keys.length; bIdx++) {
            const kind = keys[bIdx];
            const rows = batchResults?.[bIdx]?.results || [];
            if (kind === "m") {
              const foundM = new Set();
              for (const r of rows) {
                const mid = Number(r.tmdb_id);
                foundM.add(mid);
                const p = resolvePosterUrl(r.poster_path, "w185", r.external_poster_url || r.backdrop_path || "");
                posterLookup.set(`m_${mid}`, {
                  poster: p,
                  vote_average: Number(r.vote_average || 0),
                  release_year: r.release_year ? String(r.release_year) : "",
                  fsk: r.fsk || ""
                });
              }
              for (const mid of uniqMissingM) {
                if (!foundM.has(mid)) posterLookup.set(`m_${mid}`, { poster: "", vote_average: 0, release_year: "", fsk: "" });
              }
            } else if (kind === "s") {
              const foundS = new Set();
              for (const r of rows) {
                const sid = Number(r.tmdb_id);
                foundS.add(sid);
                const p = resolvePosterUrl(r.poster_path, "w185", r.external_poster_url || r.backdrop_path || "");
                posterLookup.set(`s_${sid}`, {
                  poster: p,
                  vote_average: Number(r.vote_average || 0),
                  release_year: r.release_year ? String(r.release_year) : "",
                  fsk: r.fsk || ""
                });
              }
              for (const sid of uniqMissingS) {
                if (!foundS.has(sid)) posterLookup.set(`s_${sid}`, { poster: "", vote_average: 0, release_year: "", fsk: "" });
              }
            } else if (kind === "mf") {
              for (const mf of rows) {
                if (mf && mf.movie_id) validMovieIdsSet.add(Number(mf.movie_id));
              }
              for (const mid of uniqVipCheckM) {
                memoryFallback.set(`d1_movie_vip_checked_${mid}`, now);
              }
            }
          }
        }
      } catch (e) {}
    };

    const runSeriesEpMapTask = async () => {
      if (uniqNeededS.length === 0) return;
      const fetchedEpMap = await getAllSeriesEpisodesMapFromD1(env, uniqNeededS);
      for (const sid of uniqNeededS) {
        epMap.set(sid, fetchedEpMap.get(sid) || []);
      }
    };

    await Promise.all([runSeriesEpMapTask(), runMetaBatchTask()]);

      for (const item of list) {
        if (!item) continue;
        const isSer = item.contentType === "series" || item.contentType === "episode";
        const tid = Number(item.contentType === "episode" ? item.seriesId : item.tmdbId);
        if (!tid) continue;
        const mapKey = `${isSer ? "s" : "m"}_${tid}`;

        const d1Meta = posterLookup.get(mapKey);
        const d1Poster = typeof d1Meta === "string" ? d1Meta : (d1Meta?.poster || "");
        const memObj = getCachedTmdb(isSer ? `tv_${tid}` : `movie_${tid}`) ||
                       memoryFallback.get(isSer ? `d1_catalog_series_${tid}` : `d1_catalog_movie_${tid}`);

        const curPosterStr = String(item.poster || "").trim();
        const needsPosterHeal = isInvalidPosterToken(curPosterStr) || curPosterStr.startsWith("data:image/svg+xml");
        if (needsPosterHeal) {
          const foundPoster = d1Poster ||
                              (memObj ? resolvePosterUrl(memObj.poster_path, "w185", memObj.external_poster_url || memObj.poster || memObj.backdrop_path || "") : "");
          if (foundPoster) {
            item.poster = foundPoster;
            changed = true;
          } else if (curPosterStr && isInvalidPosterToken(curPosterStr)) {
            item.poster = "";
            changed = true;
          }
        } else if (curPosterStr.startsWith("/") || /^http:\/\//i.test(curPosterStr)) {
          item.poster = resolvePosterUrl(curPosterStr, "w185");
          changed = true;
        }

        if (!item.rating && !item.vote_average) {
          const foundRating = Number((typeof d1Meta === "object" && d1Meta?.vote_average) || memObj?.vote_average || memObj?.rating || 0);
          if (foundRating > 0) {
            item.rating = foundRating;
            item.vote_average = foundRating;
          }
        }
        if ((!item.year || item.year === "K. A.") && ((typeof d1Meta === "object" && d1Meta?.release_year) || memObj?.release_date || memObj?.first_air_date)) {
          const foundYear = (typeof d1Meta === "object" && d1Meta?.release_year) || String(memObj?.release_date || memObj?.first_air_date || "").slice(0, 4);
          if (foundYear) item.year = String(foundYear);
        }
        if ((!item.fsk || item.fsk === "K. A.") && ((typeof d1Meta === "object" && d1Meta?.fsk) || memObj?.fsk)) {
          item.fsk = (typeof d1Meta === "object" && d1Meta?.fsk) || memObj?.fsk;
        }

        if (item.contentType === "series") {
          const d1Eps = epMap.get(tid) || [];
          if (d1Eps.length > 0 || Array.isArray(item.episodes)) {
            const mergedEps = mergeAndSortEpisodeEntries(item.episodes || [], d1Eps);
            if (mergedEps.length !== (item.episodes?.length || 0)) {
              item.episodes = mergedEps;
              item.streamCount = Math.max(Number(item.streamCount || 0), mergedEps.length);
              changed = true;
            } else {
              item.episodes = mergedEps;
            }
          }
        }
      }

      const validFilteredList = list.filter(item => {
        if (!item) return false;
        const isVipItem = isVipPlaylistTarget || item.playlistMode === "vip_stream" || item.syncedFromD1;
        if (item.contentType === "series") {
          const validEps = (item.episodes || []).filter(ep =>
            Boolean(ep && (scoreTelegramFileIdValidity(ep.fileId || ep.file_id || ep.telegram_file_id || "") > 0 || ep.versions?.length))
          );
          return validEps.length > 0;
        }
        if (allowVipMovieCheck && isVipItem && item.contentType === "movie") {
          const tid = Number(item.tmdbId || 0);
          const hasDirectFile = scoreTelegramFileIdValidity(item.fileId || item.telegram_file_id || "") > 0;
          const hasMemFile = Array.isArray(memoryFallback.get(`d1_movie_files_${tid}`)) &&
            memoryFallback.get(`d1_movie_files_${tid}`).some(f => f && scoreTelegramFileIdValidity(f.telegram_file_id || f.fileId || f.file_id) > 0);
          return Boolean(hasDirectFile || hasMemFile || (tid > 0 && validMovieIdsSet.has(tid)));
        }
        return true;
      });

      // Nur im RAM-Cache aktualisieren (kein teures JSON.stringify + KV-Write während Lese-Abfragen!)
      if (changed && chatId && chatId !== "guest") {
        memoryFallback.set(`user_${String(chatId).trim()}`, validFilteredList);
      }
      return validFilteredList;
    }

  async function syncD1CatalogIntoBotVipPlaylist(env, targetFolderId = null, options = {}) {
    const forceIncludeHidden = Boolean(options?.forceIncludeHidden);
    let folders = await getFolders(env, "bot_vip");
    let mainFolder = targetFolderId
      ? folders.find(f => String(f.id) === String(targetFolderId))
      : (folders.find(f => f.type === "playlist" || f.isJsonPlaylist) || folders[0] || null);
    if (!mainFolder) {
      mainFolder = await createOrGetJsonPlaylistFolder(
        env,
        "bot_vip",
        "🌟 Bot-VIP-Hauptplaylist",
        "Globaler VIP-Stream-Katalog (D1 + Telegram Bot)",
        "vip_stream"
      );
      folders = await getFolders(env, "bot_vip");
    }

    let hiddenSet = await getBotVipHiddenKeys(env);
    if (forceIncludeHidden && hiddenSet.size > 0) {
      hiddenSet = new Set();
      await saveBotVipHiddenKeys(env, hiddenSet);
    }

    const d1CatalogMap = new Map();
    const seriesEpisodesMap = await getAllSeriesEpisodesMapFromD1(env);
    const db = await ensureD1Schema(env);
    if (db) {
      try {
        const [mRows, sRows] = await Promise.all([
          db.prepare(
            `SELECT m.tmdb_id, m.title, m.release_year, m.fsk, m.genres, m.poster_path, m.details_json, m.updated_at,
                    COUNT(mf.id) AS stream_count,
                    GROUP_CONCAT(DISTINCT mf.quality) AS qualities
             FROM movies m
             INNER JOIN movie_files mf ON mf.movie_id = m.tmdb_id
             WHERE mf.telegram_file_id IS NOT NULL AND mf.telegram_file_id != ''
               AND mf.telegram_file_id NOT LIKE 'vip_playlist_%' AND mf.telegram_file_id NOT LIKE 'tmdb_card_%'
             GROUP BY m.tmdb_id
             HAVING COUNT(mf.id) > 0
             ORDER BY COUNT(mf.id) DESC, m.updated_at DESC
             LIMIT 500`
          ).all().catch(() => ({ results: [] })),
          db.prepare(
            `SELECT s.tmdb_id, s.title, s.release_year, s.fsk, s.genres, s.poster_path, s.details_json, s.updated_at,
                    COUNT(ef.id) AS stream_count,
                    GROUP_CONCAT(DISTINCT ef.quality) AS qualities
             FROM series s
             INNER JOIN episode_files ef ON ef.series_id = s.tmdb_id
             WHERE ef.telegram_file_id IS NOT NULL AND ef.telegram_file_id != ''
               AND ef.telegram_file_id NOT LIKE 'vip_playlist_%' AND ef.telegram_file_id NOT LIKE 'tmdb_card_%'
             GROUP BY s.tmdb_id
             HAVING COUNT(ef.id) > 0
             ORDER BY COUNT(ef.id) DESC, s.updated_at DESC
             LIMIT 500`
          ).all().catch(() => ({ results: [] }))
        ]);

        for (const r of (mRows?.results || [])) {
          const tid = Number(r.tmdb_id);
          if (!tid || Number(r.stream_count || 0) <= 0) continue;
          let extPoster = "";
          if (!r.poster_path && r.details_json) {
            try { extPoster = JSON.parse(r.details_json)?.external_poster_url || ""; } catch (e) {}
          }
          const poster = resolvePosterUrl(r.poster_path, "w185", extPoster);
          const allQualities = String(r.qualities || "").split(",").map(s => s.trim()).filter(Boolean).join(", ");
          d1CatalogMap.set(`m_${tid}`, {
            tmdbId: tid,
            contentType: "movie",
            prefix: "m",
            title: String(r.title || `Film #${tid}`).replace(/\s*\(\d{4}\)$/, ""),
            year: String(r.release_year || "K. A."),
            fsk: String(r.fsk || "K. A."),
            genres: String(r.genres || "Film"),
            poster,
            quality: allQualities ? allQualities.split(",")[0].trim() : "1080p",
            allQualities: allQualities || "1080p",
            streamCount: Number(r.stream_count || 0),
            updatedAt: Number(r.updated_at || Date.now())
          });
        }

        for (const r of (sRows?.results || [])) {
          const tid = Number(r.tmdb_id);
          const epList = seriesEpisodesMap.get(tid) || [];
          if (!tid || (Number(r.stream_count || 0) <= 0 && epList.length === 0)) continue;
          let extPoster = "";
          if (!r.poster_path && r.details_json) {
            try { extPoster = JSON.parse(r.details_json)?.external_poster_url || ""; } catch (e) {}
          }
          const poster = resolvePosterUrl(r.poster_path, "w185", extPoster);
          const allQualities = String(r.qualities || "").split(",").map(s => s.trim()).filter(Boolean).join(", ");
          d1CatalogMap.set(`s_${tid}`, {
            tmdbId: tid,
            contentType: "series",
            prefix: "s",
            title: String(r.title || `Serie #${tid}`).replace(/\s*\(\d{4}\)$/, ""),
            year: String(r.release_year || "K. A."),
            fsk: String(r.fsk || "K. A."),
            genres: String(r.genres || "Serie"),
            poster,
            quality: allQualities ? allQualities.split(",")[0].trim() : "1080p",
            allQualities: allQualities || "1080p",
            streamCount: Math.max(Number(r.stream_count || 0), epList.length),
            episodes: epList,
            updatedAt: Number(r.updated_at || Date.now())
          });
        }
      } catch (e) {}
    }

    // Zusätzlich Memory-Fallback für lokal gecachte D1-Bot-Filme & -Serien berücksichtigen (NUR wenn echte Datei-Streams existieren!)
    for (const [k, v] of memoryFallback.entries()) {
      if ((k.startsWith("d1_catalog_movie_") || k.startsWith("d1_catalog_series_")) && v && v.id) {
        const isSer = k.startsWith("d1_catalog_series_");
        const tid = Number(v.id);
        const mapKey = `${isSer ? "s" : "m"}_${tid}`;
        if (!d1CatalogMap.has(mapKey)) {
          const mFiles = isSer ? [] : (memoryFallback.get(`d1_movie_files_${tid}`) || []);
          const epList = isSer ? (seriesEpisodesMap.get(tid) || []) : [];
          if (isSer && epList.length === 0) continue;
          if (!isSer && mFiles.length === 0) continue;
          const poster = resolvePosterUrl(v.poster_path, "w185", v.external_poster_url || v.poster || "");
          d1CatalogMap.set(mapKey, {
            tmdbId: tid,
            contentType: isSer ? "series" : "movie",
            prefix: isSer ? "s" : "m",
            title: String(v.title || v.name || `Titel #${tid}`).replace(/\s*\(\d{4}\)$/, ""),
            year: String(v.releaseDate || "").split("-")[0] || "K. A.",
            fsk: String(v.fsk || "K. A."),
            genres: String(v.genres || (isSer ? "Serie" : "Film")),
            poster,
            quality: isSer ? (epList[0]?.quality || "1080p") : (mFiles[0]?.quality || "1080p"),
            allQualities: isSer
              ? (epList.length > 0 ? Array.from(new Set(epList.map(e => e.quality || "1080p"))).join(", ") : "1080p")
              : (mFiles.length > 0 ? Array.from(new Set(mFiles.map(f => f.quality || "1080p"))).join(", ") : "1080p"),
            streamCount: isSer ? epList.length : mFiles.length,
            episodes: isSer ? epList : undefined,
            updatedAt: Date.now()
          });
        }
      }
    }

    let list = await getSavedList(env, "bot_vip");
    let changed = false;
    let syncedAddedCount = 0;

    // Entferne Geister-Serien/Filme ohne geloggte Dateien aus der bot_vip Playlist
    const filteredExistingList = list.filter(item => {
      if (!item || !item.tmdbId) return false;
      const prefix = item.contentType === "series" ? "s" : "m";
      const mapKey = `${prefix}_${item.tmdbId}`;
      if (d1CatalogMap.has(mapKey)) return true;
      if (item.contentType === "series") {
        return Array.isArray(item.episodes) && item.episodes.some(ep => ep && (ep.fileId || ep.telegram_file_id));
      }
      return Boolean(item.fileId || item.telegram_file_id);
    });
    if (filteredExistingList.length !== list.length) {
      list = filteredExistingList;
      changed = true;
    }

    // 1. Bestehende Einträge in der bot_vip Playlist mit aktuellen D1-Metadaten (Poster, Stream-Count, Qualitäten, Episoden) anreichern
    const existingKeySet = new Set();
    for (const item of list) {
      if (!item || !item.tmdbId) continue;
      const prefix = item.contentType === "series" ? "s" : "m";
      const mapKey = `${prefix}_${item.tmdbId}`;
      existingKeySet.add(mapKey);
      const d1Hit = d1CatalogMap.get(mapKey);
      if (d1Hit) {
        if (!item.poster && d1Hit.poster) { item.poster = d1Hit.poster; changed = true; }
        if (item.streamCount !== d1Hit.streamCount) { item.streamCount = d1Hit.streamCount; changed = true; }
        if (d1Hit.allQualities && item.allQualities !== d1Hit.allQualities) { item.allQualities = d1Hit.allQualities; changed = true; }
        if ((!item.year || item.year === "K. A.") && d1Hit.year && d1Hit.year !== "K. A.") { item.year = d1Hit.year; changed = true; }
        if (item.contentType === "series" && Array.isArray(d1Hit.episodes)) {
          const mergedEps = mergeAndSortEpisodeEntries(item.episodes || [], d1Hit.episodes);
          if (mergedEps.length !== (item.episodes?.length || 0)) {
            item.episodes = mergedEps;
            changed = true;
          } else {
            item.episodes = mergedEps;
          }
        }
      }
    }

    // 2. Alle in D1 geloggten Bot-Filme & -Serien, die noch nicht in bot_vip sind (und nicht manuell ausgeblendet wurden), ergänzen
    const allCatalogEntries = Array.from(d1CatalogMap.entries());
    const useBatch = options && (typeof options.limit === "number" || typeof options.offset === "number");
    const safeOffset = Math.max(0, Number(options?.offset || 0));
    const safeLimit = useBatch ? Math.max(1, Math.min(50, Number(options?.limit || 25))) : allCatalogEntries.length;
    const sliceEntries = useBatch ? allCatalogEntries.slice(safeOffset, safeOffset + safeLimit) : allCatalogEntries;

    const newlyAddedForD1 = [];
    for (const [mapKey, d1Item] of sliceEntries) {
      if (existingKeySet.has(mapKey)) continue;
      if (hiddenSet.has(mapKey)) continue;
      const newEntry = {
        uid: `${d1Item.prefix}_${d1Item.tmdbId}_${mainFolder.id}`,
        tmdbId: d1Item.tmdbId,
        contentType: d1Item.contentType,
        category: d1Item.contentType,
        title: d1Item.title,
        year: d1Item.year,
        fsk: d1Item.fsk,
        genres: d1Item.genres,
        poster: d1Item.poster,
        poster_path: d1Item.poster,
        quality: d1Item.quality,
        vipQuality: d1Item.quality,
        allQualities: d1Item.allQualities,
        streamCount: d1Item.streamCount,
        vipStreamCount: d1Item.streamCount,
        episodes: d1Item.contentType === "series" ? (d1Item.episodes || []) : undefined,
        syncedFromD1: true,
        playlistMode: "vip_stream",
        folderId: mainFolder.id,
        addedAt: d1Item.updatedAt || Date.now()
      };
      list.push(newEntry);
      newlyAddedForD1.push(newEntry);
      existingKeySet.add(mapKey);
      syncedAddedCount++;
      changed = true;
    }

    if (newlyAddedForD1.length > 0) {
      await batchUpsertPlaylistItemsInD1(env, "bot_vip", mainFolder.id, newlyAddedForD1);
    }
    if (changed) {
      await saveRawList(env, "bot_vip", list, { skipKvWrite: true });
    }
    memoryFallback.set("last_bot_vip_sync_ts", Date.now());

    const nextOffset = safeOffset + sliceEntries.length;
    return {
      mainFolder,
      syncedAddedCount,
      addedCount: syncedAddedCount,
      totalInD1: d1CatalogMap.size,
      totalInPlaylist: list.filter(i => String(i.folderId) === String(mainFolder.id)).length,
      offset: safeOffset,
      nextOffset,
      hasMore: nextOffset < allCatalogEntries.length
    };
  }

  async function ensureBotVipDefaultPlaylist(env, options = {}) {
    const now = Date.now();
    const lastSyncTs = Number(memoryFallback.get("last_bot_vip_sync_ts") || 0);
    if (!options?.forceSync && lastSyncTs > 0 && (now - lastSyncTs) < 180000) {
      const folders = await getFolders(env, "bot_vip");
      const existingMain = folders.find(f => f.type === "playlist" || f.isJsonPlaylist) || folders[0] || null;
      if (existingMain) return existingMain;
    }
    const res = await syncD1CatalogIntoBotVipPlaylist(env, null, options);
    return res.mainFolder;
  }

  // O(1) Cold-Start-sicherer Folder-Lookup für Ingest-Batches: löst NIEMALS einen Full-Catalog-Sync über alle D1-Medien aus!
  async function getOrCreateBotVipMainFolderFast(env) {
    const cached = memoryFallback.get("bot_vip_main_folder_fast");
    if (cached && cached.folder && (Date.now() - cached.ts) < 5 * 60 * 1000) {
      return cached.folder;
    }
    const folders = await getFolders(env, "bot_vip");
    let mainFolder = folders.find(f => f.type === "playlist" || f.isJsonPlaylist) || folders[0] || null;
    if (!mainFolder) {
      mainFolder = {
        id: "bot_vip_default",
        name: "🤖 Bot VIP-Mediathek",
        type: "playlist",
        isJsonPlaylist: true,
        playlistMode: "vip_stream",
        enabled: true,
        createdAt: Date.now()
      };
      await saveFolders(env, "bot_vip", [mainFolder]);
    }
    memoryFallback.set("bot_vip_main_folder_fast", { folder: mainFolder, ts: Date.now() });
    return mainFolder;
  }

  async function setPlaylistFolderMode(env, chatId, folderId, playlistMode, options = {}) {
    const validMode = ["vip_stream", "watchlist", "both"].includes(playlistMode) ? playlistMode : "both";
    const folders = await getFolders(env, chatId);
    const target = folders.find(f => String(f.id) === String(folderId));
    if (!target) return { ok: false, error: "Playlist nicht gefunden." };
    target.playlistMode = validMode;
    target.isJsonPlaylist = true;
    target.type = "playlist";
    await saveFolders(env, chatId, folders);

    const list = await getSavedList(env, chatId);
    const folderItems = list.filter(i => String(i.folderId) === String(folderId) && i.tmdbId);
    let syncedVipCount = 0;

    if (validMode === "vip_stream" || validMode === "both") {
      const botVipFolder = chatId === "bot_vip"
        ? target
        : await createOrGetJsonPlaylistFolder(env, "bot_vip", target.name, target.sourceLabel || "Admin-Sync", "vip_stream");
      const resolvedForBotVip = [];

      // WICHTIG: Niemals synthetische 'vip_playlist_...' Datei-IDs in movie_files / episode_files erzeugen!
      // Das hat zuvor doppelte (nicht funktionierende) Sende-Buttons erzeugt UND ab ~54 Filmen das Cloudflare 50-Subrequest-Limit gesprengt!
      const useBatch = options && (typeof options.limit === "number" || typeof options.offset === "number");
      const safeOffset = Math.max(0, Number(options?.offset || 0));
      const safeLimit = useBatch ? Math.max(1, Math.min(25, Number(options?.limit || 25))) : folderItems.length;
      const sliceItems = useBatch ? folderItems.slice(safeOffset, safeOffset + safeLimit) : folderItems;

      for (const item of sliceItems) {
        item.playlistMode = validMode;
        const tmdbId = Number(item.tmdbId);
        if (!tmdbId) continue;
        const isSeries = item.contentType === "series";
        const quality = item.quality || "1080p";
        syncedVipCount++;
        resolvedForBotVip.push({
          tmdbId,
          typeCode: isSeries ? "s" : "m",
          cleanTitle: item.title,
          year: item.year,
          poster: item.poster || "",
          quality,
          details: { title: item.title, releaseDate: item.year ? `${item.year}-01-01` : "", fsk: item.fsk, genres: item.genres }
        });
      }

      if (chatId !== "bot_vip" && botVipFolder && resolvedForBotVip.length > 0) {
        await batchSaveIngestedItemsToPlaylist(env, "bot_vip", botVipFolder.id, resolvedForBotVip, "vip_stream");
      }
      await saveRawList(env, chatId, list);
      const nextOffset = safeOffset + sliceItems.length;
      return {
        ok: true,
        folder: target,
        playlistMode: validMode,
        syncedVipCount,
        offset: safeOffset,
        nextOffset,
        total: folderItems.length,
        hasMore: nextOffset < folderItems.length
      };
    } else {
      for (const item of folderItems) {
        item.playlistMode = "watchlist";
      }
      await saveRawList(env, chatId, list);
    }

    return { ok: true, folder: target, playlistMode: validMode, syncedVipCount, offset: 0, nextOffset: folderItems.length, total: folderItems.length, hasMore: false };
  }

  // Kopiert große Playlisten in 25er-Batches (umgeht das Cloudflare 50-Subrequest-Limit zuverlässig)
  async function copyPlaylistFolderItemsBatched(env, sourceChatId, sourceFolderId, targetChatId, targetFolderName, targetMode = "both", offset = 0, limit = 25) {
    const srcChat = String(sourceChatId || "bot_vip");
    const dstChat = String(targetChatId || "bot_vip");
    const safeOffset = Math.max(0, Number(offset || 0));
    const safeLimit = Math.max(1, Math.min(25, Number(limit || 25)));

    const srcFolders = await getFolders(env, srcChat);
    const srcFolder = srcFolders.find(f => String(f.id) === String(sourceFolderId));
    if (!srcFolder) {
      return { ok: false, error: "Quell-Playlist nicht gefunden." };
    }

    const srcList = await getSavedList(env, srcChat);
    const sourceItems = srcList.filter(i => String(i.folderId || "") === String(sourceFolderId));
    const totalItems = sourceItems.length;
    const batchItems = sourceItems.slice(safeOffset, safeOffset + safeLimit);

    const cleanTargetName = String(targetFolderName || `${srcFolder.name} (VIP-Kopie)`).trim().slice(0, 48);
    const dstFolder = await createOrGetJsonPlaylistFolder(
      env,
      dstChat,
      cleanTargetName,
      `Kopie von ${srcFolder.name}`,
      targetMode || srcFolder.playlistMode || "both"
    );

    if (!dstFolder) {
      return { ok: false, error: "Ziel-Playlist konnte nicht erstellt werden." };
    }

    let dstList = await getSavedList(env, dstChat);
    const existingMap = new Map();
    for (const item of dstList) {
      if (String(item.folderId || "") === String(dstFolder.id) && item.tmdbId) {
        const key = `${item.contentType === "series" ? "s" : "m"}_${item.tmdbId}`;
        existingMap.set(key, item);
      }
    }

    let copiedInBatch = 0;
    let updatedInBatch = 0;
    for (const srcItem of batchItems) {
      const tmdbId = Number(srcItem.tmdbId || 0);
      if (!tmdbId) continue;
      const isSeries = srcItem.contentType === "series" || srcItem.category === "series";
      const prefix = isSeries ? "s" : "m";
      const key = `${prefix}_${tmdbId}`;
      const existing = existingMap.get(key);
      if (existing) {
        if (!existing.poster && srcItem.poster) existing.poster = srcItem.poster;
        if (Array.isArray(srcItem.episodes) && srcItem.episodes.length > 0) {
          existing.episodes = mergeAndSortEpisodeEntries(existing.episodes || [], srcItem.episodes);
          existing.streamCount = existing.episodes.length;
        }
        updatedInBatch++;
      } else {
        const cloned = {
          ...srcItem,
          uid: `${prefix}_${tmdbId}_${dstFolder.id}`,
          folderId: dstFolder.id,
          playlistMode: dstFolder.playlistMode || targetMode || "both",
          addedAt: Date.now()
        };
        dstList.push(cloned);
        existingMap.set(key, cloned);
        copiedInBatch++;
      }
    }

    if (copiedInBatch > 0 || updatedInBatch > 0) {
      await saveRawList(env, dstChat, dstList);
    }

    const nextOffset = safeOffset + batchItems.length;
    return {
      ok: true,
      sourceFolderName: srcFolder.name,
      targetChatId: dstChat,
      targetFolderId: dstFolder.id,
      targetFolderName: dstFolder.name,
      offset: safeOffset,
      processed: batchItems.length,
      copiedInBatch,
      updatedInBatch,
      total: totalItems,
      nextOffset,
      hasMore: nextOffset < totalItems
    };
  }

  async function reorderPlaylistFolderItem(env, chatId, folderId, itemUid, direction) {
    const list = await getSavedList(env, chatId);
    const folderIndices = [];
    for (let idx = 0; idx < list.length; idx++) {
      if (String(list[idx].folderId || "") === String(folderId)) {
        folderIndices.push(idx);
      }
    }
    const posInFolder = folderIndices.findIndex(listIdx => String(list[listIdx].uid) === String(itemUid));
    if (posInFolder === -1) return { ok: false, error: "Eintrag in dieser Playlist nicht gefunden." };

    let targetPos = posInFolder;
    if (direction === "up" && posInFolder > 0) targetPos = posInFolder - 1;
    else if (direction === "down" && posInFolder < folderIndices.length - 1) targetPos = posInFolder + 1;
    else if (direction === "top" && posInFolder > 0) targetPos = 0;

    if (targetPos !== posInFolder) {
      const fromListIdx = folderIndices[posInFolder];
      const toListIdx = folderIndices[targetPos];
      const [moved] = list.splice(fromListIdx, 1);
      list.splice(toListIdx, 0, moved);
      await saveRawList(env, chatId, list);
    }
    const updatedFolderItems = list.filter(i => String(i.folderId || "") === String(folderId));
    return { ok: true, items: updatedFolderItems };
  }

  async function addOrRemovePlaylistFolderItem(env, chatId, folderId, subAction, payload = {}) {
    const folders = await getFolders(env, chatId);
    const folder = folders.find(f => String(f.id) === String(folderId));
    if (!folder) return { ok: false, error: "Playlist nicht gefunden." };

    let list = await getSavedList(env, chatId);
    if (subAction === "remove_item" || subAction === "delete_from_d1") {
      const uid = String(payload.uid || "");
      const tmdbId = payload.tmdbId ? String(payload.tmdbId) : "";
      const removedItems = [];
      list = list.filter(i => {
        if (String(i.folderId || "") !== String(folderId)) return true;
        if ((uid && String(i.uid) === uid) || (tmdbId && String(i.tmdbId) === tmdbId)) {
          removedItems.push(i);
          return false;
        }
        return true;
      });

      if (removedItems.length > 0) {
        await saveRawList(env, chatId, list);
        if (chatId === "bot_vip" && subAction === "remove_item") {
          const hiddenSet = await getBotVipHiddenKeys(env);
          for (const rem of removedItems) {
            const pfx = rem.contentType === "series" ? "s" : "m";
            hiddenSet.add(`${pfx}_${rem.tmdbId}`);
          }
          await saveBotVipHiddenKeys(env, hiddenSet);
        }
      }

      if (subAction === "delete_from_d1") {
        const targetItem = removedItems[0] || {
          tmdbId: payload.tmdbId,
          contentType: payload.typeCode === "s" ? "series" : "movie"
        };
        const delTypeCode = (payload.typeCode === "s" || targetItem.contentType === "series") ? "s" : "m";
        const delTmdbId = Number(targetItem.tmdbId || payload.tmdbId || 0);
        if (delTmdbId) {
          await deleteMediaFromD1(env, delTypeCode, delTmdbId);
          // Auch aus allen anderen bot_vip Ordnern bereinigen
          if (chatId !== "bot_vip") {
            let botVipList = await getSavedList(env, "bot_vip");
            const nextBotVip = botVipList.filter(i => !(Number(i.tmdbId) === delTmdbId && (i.contentType === "series" ? "s" : "m") === delTypeCode));
            if (nextBotVip.length !== botVipList.length) {
              await saveRawList(env, "bot_vip", nextBotVip);
            }
          }
        }
      }

      return {
        ok: true,
        deletedFromD1: subAction === "delete_from_d1",
        items: list.filter(i => String(i.folderId || "") === String(folderId))
      };
    }

    if (subAction === "add_item") {
      const rawQuery = String(payload.query || payload.title || payload.tmdbId || "").trim();
      const typeHint = payload.typeCode === "s" ? "s" : payload.typeCode === "m" ? "m" : "auto";
      const quality = String(payload.quality || "1080p").trim();
      if (!rawQuery) return { ok: false, error: "Bitte Titel oder TMDb-ID angeben." };

      const isVipPlaylist = chatId === "bot_vip" || folder.playlistMode === "vip_stream" || folder.playlistMode === "both";
      const entryInput = /^\d+$/.test(rawQuery)
        ? {
            tmdb_id: Number(rawQuery),
            type: typeHint === "s" ? "series" : "movie",
            quality,
            registerAsVipStream: isVipPlaylist
          }
        : {
            filename: rawQuery,
            title: rawQuery,
            isSeries: typeHint === "s",
            quality,
            registerAsVipStream: isVipPlaylist
          };

      const syntheticMeta = isVipPlaylist
        ? {
            fileId: payload.fileId || `vip_manual_${folderId}_${Date.now()}`,
            fileUniqueId: `vip_manual_${folderId}_${Date.now()}`,
            mimeType: "video/mp4"
          }
        : null;

      const resolved = await resolveAndIngestMediaEntry(env, entryInput, syntheticMeta);
      if (!resolved || !resolved.ok) {
        return { ok: false, error: `Kein Treffer für „${rawQuery}“ in TMDb/OMDb/Wikidata/MediaWiki gefunden.` };
      }

      if (chatId === "bot_vip") {
        const hiddenSet = await getBotVipHiddenKeys(env);
        const mapKey = `${resolved.typeCode === "s" ? "s" : "m"}_${resolved.tmdbId}`;
        if (hiddenSet.has(mapKey)) {
          hiddenSet.delete(mapKey);
          await saveBotVipHiddenKeys(env, hiddenSet);
        }
      }

      await batchSaveIngestedItemsToPlaylist(env, chatId, folderId, [resolved], folder.playlistMode || "both");
      if (isVipPlaylist && chatId !== "bot_vip") {
        const botFolder = await ensureBotVipDefaultPlaylist(env);
        if (botFolder) {
          await batchSaveIngestedItemsToPlaylist(env, "bot_vip", botFolder.id, [resolved], "vip_stream");
        }
      }
      const updatedList = await getSavedList(env, chatId);
      return {
        ok: true,
        addedItem: resolved,
        items: updatedList.filter(i => String(i.folderId || "") === String(folderId))
      };
    }

    return { ok: false, error: "Unbekannte Aktion." };
  }

  async function togglePlaylistFolderEnabled(env, chatId, folderId) {
    const folders = await getFolders(env, chatId);
    const target = folders.find(f => String(f.id) === String(folderId));
    if (!target) return { ok: false, error: "Playlist nicht gefunden." };
    target.enabled = !(target.enabled !== false);
    await saveFolders(env, chatId, folders);
    return { ok: true, folder: target, enabled: target.enabled };
  }

  async function renamePlaylistFolder(env, chatId, folderId, newName) {
    const cleanName = String(newName || "").trim().slice(0, 48);
    if (!cleanName) return { ok: false, error: "Name darf nicht leer sein." };
    const folders = await getFolders(env, chatId);
    const target = folders.find(f => String(f.id) === String(folderId));
    if (!target) return { ok: false, error: "Playlist nicht gefunden." };
    target.name = cleanName;
    await saveFolders(env, chatId, folders);
    return { ok: true, folder: target };
  }

  async function deletePlaylistFolderAndItems(env, chatId, folderId) {
    let folders = await getFolders(env, chatId);
    const target = folders.find(f => String(f.id) === String(folderId));
    if (!target) return { ok: false, error: "Playlist nicht gefunden." };

    let list = await getSavedList(env, chatId);
    const beforeCount = list.length;
    const deletedSeriesIds = new Set(
      list
        .filter(i => i.folderId === folderId && i.contentType === "series" && i.tmdbId)
        .map(i => String(i.tmdbId))
    );
    if (target.type === "series_show" && target.tmdbRefId) {
      deletedSeriesIds.add(String(target.tmdbRefId));
    }

    list = list.filter(i => {
      if (String(i.folderId) === String(folderId)) return false;
      if (target.type === "series_show") {
        if (i.contentType === "episode" && deletedSeriesIds.has(String(i.seriesId))) return false;
        if (i.contentType === "series" && deletedSeriesIds.has(String(i.tmdbId))) return false;
      }
      return true;
    });

    const removedItemsCount = Math.max(0, beforeCount - list.length);
    await deletePlaylistFolderFromD1(env, chatId, folderId);
    await saveRawList(env, chatId, list);
    folders = folders.filter(f => String(f.id) !== String(folderId));
    await saveFolders(env, chatId, folders);
    return { ok: true, deletedFolderName: target.name, removedItemsCount };
  }

  async function batchSaveIngestedItemsToPlaylist(env, chatId, folderId, resolvedResults, playlistMode = "both") {
    if (!chatId || chatId === "guest" || !folderId || !Array.isArray(resolvedResults) || resolvedResults.length === 0) {
      return 0;
    }
    const cleanChatId = String(chatId).trim();
    const cleanFolderId = String(folderId).trim();
    const modeStr = typeof playlistMode === "object" && playlistMode !== null
      ? String(playlistMode.playlistMode || "both")
      : String(playlistMode || "both");
    try {
      // ULTRA-FAST DELTA-UPSERT (0 ms CPU-Overhead & 0 D1-Full-Playlist-Reads!):
      // Statt bei jedem Import-Batch 5.000 bestehende Playlist-Einträge per getSavedList() aus D1 zu laden,
      // aggregieren wir nur die Elemente des aktuellen Batches und schreiben sie per ON CONFLICT Delta-Upsert!
      const batchByUid = new Map();
      for (const res of resolvedResults) {
        if (!res || !res.tmdbId) continue;
        const hasValidFileId = Boolean(res.hasValidVideoFile || scoreTelegramFileIdValidity(res.fileMeta?.fileId || res.fileMeta?.telegram_file_id || "") > 0);
        if ((cleanChatId === "bot_vip" || modeStr === "vip_stream") && !hasValidFileId) {
          continue;
        }
        const contentType = res.typeCode === "s" ? "series" : "movie";
        const prefix = res.typeCode === "s" ? "s" : "m";
        const d = res.details || {};
        const rawDate = d.releaseDate && d.releaseDate !== "Keine Angabe"
          ? d.releaseDate
          : (d.release_date || d.first_air_date || "");
        const year = res.year || (rawDate.split("-")[0]) || "K. A.";
        const cleanTitle = (res.cleanTitle || d.title || d.name || `Titel #${res.tmdbId}`).replace(/\s*\(\d{4}\)$/, "").trim();
        const posterUrl = resolvePosterUrl(res.poster || d.poster_path, "w185", d.external_poster_url || "");
        const uid = `${prefix}_${res.tmdbId}_${cleanFolderId}`;

        const parsedResSeason = (res.season !== undefined && res.season !== null && res.season !== "") ? Number(res.season) : NaN;
        const sNum = Number.isFinite(parsedResSeason) && parsedResSeason >= 0 ? Math.trunc(parsedResSeason) : 1;
        const parsedResEp = Number(res.episode);
        const eNum = Number.isFinite(parsedResEp) && parsedResEp >= 1 ? Math.trunc(parsedResEp) : 1;
        const epEntry = contentType === "series" ? {
          season: sNum,
          episode: eNum,
          code: `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`,
          title: String(res.episodeTitle || `Folge ${eNum}`).trim(),
          quality: String(res.quality || "1080p"),
          codec: String(res.codec || "x264"),
          fileId: res.fileMeta?.fileId || null,
          fileSize: res.fileSize || null,
          tags: res.tags || ""
        } : null;

        const prevInBatch = batchByUid.get(uid);
        if (prevInBatch) {
          if (!prevInBatch.poster && posterUrl) {
            prevInBatch.poster = posterUrl;
            prevInBatch.poster_path = posterUrl;
          }
          if (contentType === "series" && epEntry) {
            prevInBatch.episodes = mergeAndSortEpisodeEntries(prevInBatch.episodes || [], [epEntry]);
            prevInBatch.streamCount = prevInBatch.episodes.length;
            prevInBatch.vipStreamCount = prevInBatch.episodes.length;
          } else {
            prevInBatch.streamCount = Number(prevInBatch.streamCount || 1) + 1;
            prevInBatch.vipStreamCount = prevInBatch.streamCount;
          }
          continue;
        }

        batchByUid.set(uid, {
          uid,
          tmdbId: Number(res.tmdbId),
          contentType,
          category: contentType,
          title: cleanTitle,
          year,
          fsk: d.fsk || "K. A.",
          genres: d.genres || (contentType === "series" ? "Serie" : "Film"),
          poster: posterUrl,
          poster_path: posterUrl,
          quality: res.quality || "1080p",
          vipQuality: res.quality || "1080p",
          allQualities: res.quality || "1080p",
          streamCount: 1,
          vipStreamCount: 1,
          episodes: contentType === "series" && epEntry ? [epEntry] : undefined,
          metadataSource: res.metadataSource || d.metadata_source || "TMDb",
          playlistMode: modeStr,
          folderId: cleanFolderId,
          addedAt: Date.now()
        });
      }

      const itemsToPersistInD1 = Array.from(batchByUid.values());
      if (itemsToPersistInD1.length > 0) {
        await batchUpsertPlaylistItemsInD1(env, cleanChatId, cleanFolderId, itemsToPersistInD1);
        // Invalidiere den 60s-Lese-Cache für diese Chat-ID, damit der nächste explizite Lesezugriff die neuen Einträge sieht
        memoryFallback.delete(`user_list_hydrated_ts_${cleanChatId}`);
      }
      return itemsToPersistInD1.length;
    } catch (e) {
      return 0;
    }
  }

  async function saveItemToList(env, chatId, itemObj, folderId = null) {
    if (!itemObj) return { saved: false, updatedFolder: false };
    try {
      let list = await getSavedList(env, chatId);
      const targetFolder = folderId || null;
      const sameFolderIdx = list.findIndex(i => {
        const sameItem = (i.tmdbId && itemObj.tmdbId)
          ? (String(i.tmdbId) === String(itemObj.tmdbId) && i.contentType === itemObj.contentType)
          : (i.title === itemObj.title);
        return sameItem && (i.folderId || null) === targetFolder;
      });

      const prefix = itemObj.contentType === "series" ? "s" : "m";
      const baseId = itemObj.tmdbId || Date.now();
      const uid = targetFolder ? `${prefix}_${baseId}_${targetFolder}` : `${prefix}_${baseId}`;

      if (sameFolderIdx === -1) {
        const newEntry = {
          ...itemObj,
          uid,
          folderId: targetFolder,
          addedAt: Date.now()
        };
        list.push(newEntry);
        if (targetFolder) {
          await batchUpsertPlaylistItemsInD1(env, chatId, targetFolder, [newEntry]);
        }
        await saveRawList(env, chatId, list);
        await cleanupEmptyFolders(env, chatId);
        return { saved: true, updatedFolder: false };
      }
      return { saved: false, updatedFolder: true };
    } catch (e) {}
    return { saved: false, updatedFolder: false };
  }

  async function removeItemByUid(env, chatId, uidOrIndex) {
    try {
      let list = await getSavedList(env, chatId);
      let removedItem = null;
      const byUidIdx = list.findIndex(i => String(i.uid) === String(uidOrIndex));
      if (byUidIdx !== -1) {
        removedItem = list[byUidIdx];
        list.splice(byUidIdx, 1);
      } else {
        const numIdx = parseInt(uidOrIndex, 10);
        if (!isNaN(numIdx) && numIdx >= 0 && numIdx < list.length) {
          removedItem = list[numIdx];
          list.splice(numIdx, 1);
        }
      }
      if (removedItem && removedItem.uid) {
        await deletePlaylistItemFromD1(env, chatId, removedItem.uid, removedItem.folderId || null);
      }
      // Wenn eine Serie aus der Merkliste gelöscht wird, auch alle gemerkten Episoden dieser Serie löschen
      if (removedItem && removedItem.contentType === "series" && removedItem.tmdbId) {
        const sId = String(removedItem.tmdbId);
        list = list.filter(i => {
          if (i.contentType === "episode" && String(i.seriesId) === sId) return false;
          if (i.contentType === "series" && String(i.tmdbId) === sId) return false;
          return true;
        });
        await deletePlaylistItemFromD1(env, chatId, sId, null);
      }
      await saveRawList(env, chatId, list);
      await cleanupEmptyFolders(env, chatId);
    } catch (e) {}
  }

  async function removeAllInstancesOfItem(env, chatId, arg1, arg2) {
    try {
      const isArg1Type = arg1 === "m" || arg1 === "s" || arg1 === "movie" || arg1 === "series";
      const rawType = isArg1Type ? arg1 : arg2;
      const itemId = isArg1Type ? arg2 : arg1;
      const contentType = (rawType === "s" || rawType === "series") ? "series" : "movie";
      let list = await getSavedList(env, chatId);
      const beforeLen = list.length;
      list = list.filter(i => {
        if (String(i.tmdbId) === String(itemId) && i.contentType === contentType) return false;
        if (contentType === "series" && i.contentType === "episode" && String(i.seriesId) === String(itemId)) return false;
        return true;
      });
      await deletePlaylistItemFromD1(env, chatId, String(itemId), null);
      if (list.length !== beforeLen) {
        await saveRawList(env, chatId, list);
        await cleanupEmptyFolders(env, chatId);
        return true;
      }
    } catch (e) {}
    return false;
  }

  // Gebündelte User-Session im Unified User Bundle (`u_bundle_${chatId}`) mit In-Memory Cache & Write-Back Batcher!
  async function getUserSession(env, chatId) {
    const bundle = await getUserBundle(env, chatId);
    if (!bundle.session || typeof bundle.session !== "object") {
      bundle.session = {};
    }
    memoryFallback.set(`sess_${chatId}`, bundle.session);
    return bundle.session;
  }

  async function flushUserSession(env, chatId, options = {}) {
    if (!chatId) {
      await flushDirtyKvBatch(env, { force: Boolean(options?.force) });
      return;
    }
    const cleanId = String(chatId).trim();
    if (cleanId === "bot_vip") {
      return;
    }
    // Zero-IO Fast-Exit: Wenn die Session im RAM gar nicht verändert wurde (!_dirty),
    // niemals getUserBundle() aufrufen (spart D1- & KV-Reads bei jedem Gruppen-Post / Webhook)!
    const ramBundle = memoryFallback.get(`u_bundle_${cleanId}`);
    const ramSess = memoryFallback.get(`sess_${cleanId}`) || ramBundle?.session;
    if (!ramSess || !ramSess._dirty) {
      if (options?.force || (typeof kvDirtyBuffer !== "undefined" && kvDirtyBuffer.size > 0)) {
        await flushDirtyKvBatch(env, { force: Boolean(options?.force) });
      }
      return;
    }
    const bundle = await getUserBundle(env, chatId);
    const sess = bundle.session || memoryFallback.get(`sess_${cleanId}`);
    if (sess && sess._dirty) {
      delete sess._dirty;
      bundle.session = sess;
      await stageUserBundleWrite(env, chatId, bundle, options);
    }
    await flushDirtyKvBatch(env, { force: Boolean(options?.force) });
  }

  async function getWishlistViewState(env, chatId) {
    const defaultState = {
      currentFolderId: "root",
      sortBy: "added_desc",
      searchQuery: "",
      page: 1
    };
    const sess = await getUserSession(env, chatId);
    return sess.wlState ? { ...defaultState, ...sess.wlState } : defaultState;
  }

  async function saveWishlistViewState(env, chatId, partialState) {
    const sess = await getUserSession(env, chatId);
    const current = await getWishlistViewState(env, chatId);
    const updated = { ...current, ...partialState };
    sess.wlState = updated;
    sess._dirty = true;
    return updated;
  }

  async function setOriginSession(env, chatId, sessionObj) {
    const sess = await getUserSession(env, chatId);
    sess.originSession = sessionObj;
    sess._dirty = true;
  }

  async function getOriginSession(env, chatId) {
    const sess = await getUserSession(env, chatId);
    return sess.originSession || null;
  }

  async function clearOriginSession(env, chatId) {
    const sess = await getUserSession(env, chatId);
    if (sess.originSession || sess.simAnchor) {
      delete sess.originSession;
      delete sess.simAnchor;
      sess._dirty = true;
    }
    memoryFallback.delete(`sim_anchor_${chatId}`);
  }

  async function setSimAnchor(env, chatId, anchorObj) {
    const sess = await getUserSession(env, chatId);
    sess.simAnchor = anchorObj;
    sess._dirty = true;
    memoryFallback.set(`sim_anchor_${chatId}`, anchorObj);
  }

  async function getSimAnchor(env, chatId) {
    const sess = await getUserSession(env, chatId);
    return sess.simAnchor || memoryFallback.get(`sim_anchor_${chatId}`) || null;
  }

  async function getUserSettings(env, chatId) {
    const bundle = await getUserBundle(env, chatId);
    bundle.settings = stripPlaintextCustomBotTokenFromSettings(bundle.settings);
    memoryFallback.set(`settings_${chatId}`, bundle.settings);
    return bundle.settings;
  }

  async function saveUserSettings(env, chatId, settings, options = {}) {
    const bundle = await getUserBundle(env, chatId);
    bundle.settings = stripPlaintextCustomBotTokenFromSettings(settings);
    await stageUserBundleWrite(env, chatId, bundle, options);
  }

  const MAX_TOPIC_SESSION_BUCKETS = 15;

  function resolveSessionThreadScopeKey(chatId, explicitThreadId = null) {
    const rawTid = explicitThreadId !== null && explicitThreadId !== undefined
      ? explicitThreadId
      : (typeof getActiveChatThreadId === "function" ? getActiveChatThreadId(chatId) : null);
    const tid = typeof parseValidTelegramThreadId === "function"
      ? parseValidTelegramThreadId(rawTid)
      : (Number.isInteger(Number(rawTid)) && Number(rawTid) > 0 ? Number(rawTid) : null);
    return tid ? `t_${tid}` : "main";
  }

  function getThreadSessionBucket(sess, chatId, createIfMissing = false, explicitThreadId = null) {
    if (!sess || typeof sess !== "object") return null;
    const scopeKey = resolveSessionThreadScopeKey(chatId, explicitThreadId);
    if (scopeKey === "main") return sess;
    if (!sess.topicStates || typeof sess.topicStates !== "object" || Array.isArray(sess.topicStates)) {
      if (!createIfMissing) return null;
      sess.topicStates = {};
    }
    let bucket = sess.topicStates[scopeKey];
    if (!bucket || typeof bucket !== "object") {
      if (!createIfMissing) return null;
      bucket = { updatedAt: Date.now() };
      sess.topicStates[scopeKey] = bucket;
      const keys = Object.keys(sess.topicStates);
      if (keys.length > MAX_TOPIC_SESSION_BUCKETS) {
        keys
          .filter(k => k !== scopeKey)
          .sort((a, b) => Number(sess.topicStates[a]?.updatedAt || 0) - Number(sess.topicStates[b]?.updatedAt || 0))
          .slice(0, keys.length - MAX_TOPIC_SESSION_BUCKETS)
          .forEach(oldKey => {
            delete sess.topicStates[oldKey];
          });
      }
    } else if (createIfMissing) {
      bucket.updatedAt = Date.now();
    }
    return bucket;
  }

  async function saveSearchState(env, chatId, query, page, totalResults = 0, movieCount = 0, seriesCount = 0, sortBy = null, ignoreFilters = null) {
    const sess = await getUserSession(env, chatId);
    const scopeKey = resolveSessionThreadScopeKey(chatId);
    const bucket = getThreadSessionBucket(sess, chatId, true);
    const prev = bucket?.searchState || null;
    const effectiveSort = sortBy || prev?.sortBy || "pop_desc";
    const effectiveIgnoreFilters = ignoreFilters !== null
      ? Boolean(ignoreFilters)
      : (prev && prev.query === query ? Boolean(prev.ignoreFilters) : false);
    const obj = {
      query,
      page: Number(page) || 1,
      totalResults,
      movieCount,
      seriesCount,
      sortBy: effectiveSort,
      ignoreFilters: effectiveIgnoreFilters
    };
    if (bucket) bucket.searchState = obj;
    sess._dirty = true;
    memoryFallback.set(`search_state_${chatId}_${scopeKey}`, obj);
  }

  async function getSearchState(env, chatId) {
    const sess = await getUserSession(env, chatId);
    const scopeKey = resolveSessionThreadScopeKey(chatId);
    const bucket = getThreadSessionBucket(sess, chatId, false);
    return bucket?.searchState || memoryFallback.get(`search_state_${chatId}_${scopeKey}`) || null;
  }

  async function setUserPromptState(env, chatId, msgId, mode = "search", meta = {}) {
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, true);
    if (bucket) {
      bucket.promptState = { msgId: Number(msgId) || null, mode, meta };
      sess._dirty = true;
    }
  }

  async function getUserPromptState(env, chatId) {
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, false);
    return bucket?.promptState || null;
  }

  async function clearUserPromptState(env, chatId) {
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, false);
    if (bucket && bucket.promptState) {
      delete bucket.promptState;
      if (bucket !== sess) bucket.updatedAt = Date.now();
      sess._dirty = true;
    }
  }

  async function trackTempMessage(env, chatId, msgId) {
    if (!chatId || !msgId) return;
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, true);
    if (!bucket) return;
    const list = Array.isArray(bucket.tempMsgIds) ? bucket.tempMsgIds : [];
    const numId = Number(msgId);
    if (numId && !list.includes(numId)) {
      list.push(numId);
      if (list.length > 25) list.splice(0, list.length - 25);
      bucket.tempMsgIds = list;
      sess._dirty = true;
    }
  }

  async function untrackTempMessage(env, chatId, msgId) {
    if (!chatId || !msgId) return;
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, false);
    if (bucket && Array.isArray(bucket.tempMsgIds)) {
      bucket.tempMsgIds = bucket.tempMsgIds.filter(id => Number(id) !== Number(msgId));
      if (bucket !== sess) bucket.updatedAt = Date.now();
      sess._dirty = true;
    }
  }

  async function clearAllTempMessages(env, chatId, deleteMessageFn, keepMsgId = null) {
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, Boolean(keepMsgId));
    if (!bucket) return;
    const ids = Array.isArray(bucket.tempMsgIds) ? [...bucket.tempMsgIds] : [];
    bucket.tempMsgIds = keepMsgId ? [Number(keepMsgId)] : [];
    if (bucket !== sess) bucket.updatedAt = Date.now();
    sess._dirty = true;
    if (deleteMessageFn) {
      for (const id of ids) {
        if (keepMsgId && Number(id) === Number(keepMsgId)) continue;
        try {
          await deleteMessageFn(chatId, id);
        } catch (e) {}
      }
    }
  }

  // @ANCHOR: GENRE_AUTO_RANDOM_TIMESTAMP
  // Prüft anhand der Uhrzeit der letzten Bot-Nachricht (edit_date || date), ob der Nutzer
  // länger als 60 Sekunden ohne Auswahl in der Genre-Übersicht war – komplett ohne Zeit-Speicherung!
  function getGenreMenuTimeoutFromBotMessage(cq) {
    const msg = cq?.message;
    if (!msg) return null;
    const botMsgSec = Number(msg.edit_date || msg.date || 0);
    if (!botMsgSec) return null;
    const elapsedSec = Math.floor(Date.now() / 1000) - botMsgSec;
    if (elapsedSec < 60) return null;

    const rows = msg.reply_markup?.inline_keyboard || [];
    for (const row of rows) {
      for (const btn of row) {
        const cb = btn?.callback_data || "";
        const allMatch = cb.match(/^g_([ms])_random_all$/);
        if (allMatch) {
          return { typeCode: allMatch[1], genreId: "random_all", elapsedSec };
        }
        const singleMatch = cb.match(/^g_([ms])_(\d+)$/);
        if (singleMatch) {
          return { typeCode: singleMatch[1], genreId: singleMatch[2], elapsedSec };
        }
      }
    }
    return null;
  }

  async function setActiveMenu(env, chatId, msgId) {
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, true);
    if (bucket) {
      bucket.activeMenu = Number(msgId) || null;
      sess._dirty = true;
    }
    if (msgId) await trackTempMessage(env, chatId, msgId);
  }

  async function getActiveMenu(env, chatId) {
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, false);
    return bucket?.activeMenu || null;
  }

  async function clearActiveMenu(env, chatId) {
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, false);
    if (bucket && bucket.activeMenu) {
      await untrackTempMessage(env, chatId, bucket.activeMenu);
      delete bucket.activeMenu;
      if (bucket !== sess) bucket.updatedAt = Date.now();
      sess._dirty = true;
    }
  }

  async function setExtraMessage(env, chatId, msgId) {
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, true);
    if (bucket) {
      bucket.extraMsg = Number(msgId) || null;
      sess._dirty = true;
    }
    if (msgId) await trackTempMessage(env, chatId, msgId);
  }

  async function clearExtraMessage(env, chatId, deleteMessageFn) {
    const sess = await getUserSession(env, chatId);
    const bucket = getThreadSessionBucket(sess, chatId, false);
    const val = bucket?.extraMsg;
    if (val) {
      delete bucket.extraMsg;
      if (bucket !== sess) bucket.updatedAt = Date.now();
      sess._dirty = true;
    }
    if (val && deleteMessageFn) {
      try {
        await deleteMessageFn(chatId, parseInt(val, 10));
      } catch (e) {}
    }
  }

  // @ANCHOR: TRANSLATOR_FSK
  // --- FSK & Daten-Helfer (ohne "J" hinter der Zahl: "Ab 12" statt "Ab 12J") ---
  function formatFskDisplay(fskStr) {
    if (!fskStr) return "Nicht angegeben";
    const cleaned = String(fskStr).replace(/^FSK\s*/i, "").trim();
    if (!cleaned || cleaned.toLowerCase() === "keine angabe" || cleaned.toLowerCase() === "k. a.") return "Nicht angegeben";
    return `Ab ${cleaned}`;
  }

  function formatFskCompact(fskStr) {
    if (!fskStr) return "FSK ?";
    const cleaned = String(fskStr).replace(/^FSK\s*/i, "").trim();
    if (!cleaned || cleaned === "?" || cleaned.toLowerCase() === "keine angabe" || cleaned.toLowerCase() === "k. a." || cleaned.toLowerCase() === "k.a.") return "FSK ?";
    return `Ab ${cleaned}`;
  }

  function getFskRating(releaseDates) {
    if (!releaseDates || !releaseDates.results) return "FSK Keine Angabe";
    const deRelease = releaseDates.results.find(r => r && r.iso_3166_1 === "DE");
    if (!deRelease) return "FSK Keine Angabe";
    const dates = deRelease.release_dates || deRelease.rating || [];
    if (Array.isArray(dates)) {
      for (const rel of dates) {
        if (rel && rel.certification) {
          const cert = String(rel.certification).trim();
          if (cert) return cert.startsWith("FSK") ? cert : `FSK ${cert}`;
        }
      }
    }
    return "FSK Keine Angabe";
  }

  function isValidMyMemoryTranslation(json, rawCandidate) {
    const status = Number(json?.responseStatus ?? 200);
    if (status !== 200) return false;
    const cand = String(rawCandidate || "").trim();
    if (!cand) return false;
    if (/MYMEMORY WARNING|YOU USED ALL AVAILABLE FREE TRANSLATIONS|QUERY LENGTH LIMIT|INVALID TARGET LANGUAGE|PLEASE SELECT TWO DISTINCT LANGUAGES/i.test(cand)) {
      return false;
    }
    return true;
  }

  // --- Multi-Engine Übersetzer ---
  async function translator(text, targetLang = "de") {
    if (!text) return "Keine Beschreibung verfügbar.";
    const cleanInput = String(text).trim();
    if (!cleanInput) return "Keine Beschreibung verfügbar.";
    const safeLang = encodeURIComponent(String(targetLang || "de").trim() || "de");

    trackStat("translatorCalls");

    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${safeLang}&dt=t&q=${encodeURIComponent(cleanInput)}`;
      const res = await fetchWithTimeout(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept": "application/json, text/plain, */*"
        }
      }, 3800);
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json) && Array.isArray(json[0])) {
          const translated = json[0].map((item) => (item && item[0]) ? item[0] : "").join("").trim();
          if (translated && translated.toLowerCase() !== cleanInput.toLowerCase()) {
            return translated;
          }
        }
      } else {
        cancelResponseBody(res);
      }
    } catch (e) {}

    try {
      const url2 = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${safeLang}&q=${encodeURIComponent(cleanInput)}`;
      const res2 = await fetchWithTimeout(url2, {
        headers: { "User-Agent": "Mozilla/5.0" }
      }, 3500);
      if (res2.ok) {
        const json2 = await res2.json();
        if (Array.isArray(json2) && json2[0]) {
          const part = Array.isArray(json2[0]) ? json2[0][0] : json2[0];
          if (typeof part === "string" && part.trim()) return part.trim();
        }
      } else {
        cancelResponseBody(res2);
      }
    } catch (e) {}

    try {
      const shortInput = cleanInput.slice(0, 490);
      const url3 = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(shortInput)}&langpair=en|${safeLang}`;
      const res3 = await fetchWithTimeout(url3, {}, 3800);
      if (res3.ok) {
        const json3 = await res3.json();
        const cand3 = String(json3?.responseData?.translatedText || "").trim();
        if (isValidMyMemoryTranslation(json3, cand3)) {
          return cand3;
        }
      } else {
        cancelResponseBody(res3);
      }
    } catch (e) {}

    return cleanInput;
  }
