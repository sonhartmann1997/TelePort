  // @DEPARTMENT: 07-webhook-callbacks | 7. Telegram Webhook-Router & Callback-Handler
  // @ANCHOR: WEBHOOK_ROUTER
  // --- Hilfsfunktion für /zurück Navigation ---
  async function handleBackNavigation(env, chatId, firstName = "Filmfreund") {
    const listCtx = memoryFallback.get(`active_list_ctx_${chatId}`);
    if (listCtx) {
      memoryFallback.delete(`active_list_ctx_${chatId}`);
      if (listCtx.type === "ep" && listCtx.seriesId) {
        const targetName = memoryFallback.get(`title_cache_s_${listCtx.seriesId}`) || `Serie #${listCtx.seriesId}`;
        const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sdet_s_${listCtx.seriesId}`, targetName);
        await sendItemCard(env, chatId, { id: listCtx.seriesId }, "s", null, null, loadingMsgId, null, "keep_origin");
        return;
      }
      if (listCtx.type === "gbr" && listCtx.id) {
        const [typeCode, genreId] = String(listCtx.id).split("_");
        if (genreId && genreId !== "all") {
          await showGenreActionMenu(env, chatId, genreId, typeCode || "m", "", null);
        } else {
          await showGenres(env, chatId, typeCode || "m", null);
        }
        return;
      }
      if (listCtx.type === "genre_action") {
        await showGenres(env, chatId, listCtx.typeCode || "m", null);
        return;
      }
      if (listCtx.type === "ybr" && listCtx.id) {
        const [typeCode, year, , , originId] = String(listCtx.id).split("_");
        await showYearActionMenu(env, chatId, year || "2024", typeCode || "m", originId || "", null);
        return;
      }
      if (listCtx.type === "col") {
        await showCollectionsBrowser(env, chatId, 1, "", null);
        return;
      }
      if (listCtx.type === "uni") {
        await showUniversesBrowser(env, chatId, 1, null);
        return;
      }
      if (listCtx.type === "per" && listCtx.id) {
        await showPersonActionMenu(env, chatId, listCtx.id, "m", "", null);
        return;
      }
    }

    const wlState = await getWishlistViewState(env, chatId);
    if (wlState && wlState.currentFolderId && wlState.currentFolderId !== "root") {
      const folders = await getFolders(env, chatId);
      const curFolder = folders.find(f => f.id === wlState.currentFolderId);
      let parentFolder = "root";
      if (curFolder?.type === "collection") parentFolder = "cat_col";
      else if (curFolder?.type === "universe") parentFolder = "cat_uni";
      else if (curFolder?.type === "series_show") parentFolder = "cat_series";
      await saveWishlistViewState(env, chatId, { currentFolderId: parentFolder, searchQuery: "", page: 1 });
      await displaySavedList(env, chatId, null);
      return;
    }

    const searchState = await getSearchState(env, chatId);
    if (searchState && searchState.query) {
      await displaySearchResults(env, chatId, searchState.query, searchState.page || 1, null, searchState.sortBy, searchState.ignoreFilters);
      return;
    }

    await initialMenu(env, chatId, firstName);
  }

  // --- Smarte Titel-Normalisierung & TMDb Confidence-Berechnung (0..100%) ---
  function normalizeTitleForConfidence(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/½/g, " 1 2 ")
      .replace(/\b1\/2\b/g, " 1 2 ")
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\b(?:ii)\b/g, "2")
      .replace(/\b(?:iii)\b/g, "3")
      .replace(/\b(?:iv)\b/g, "4")
      .replace(/\b(?:v)\b/g, "5")
      .replace(/\b(?:vi)\b/g, "6")
      .replace(/\b(?:vii)\b/g, "7")
      .replace(/\b(?:viii)\b/g, "8")
      .replace(/\b(?:ix)\b/g, "9")
      .replace(/\b(?:x)\b/g, "10")
      .replace(/\b(?:der|die|das|the|a|an|ein|eine)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function computeStringSimilarityScore(aNorm, bNorm) {
    if (!aNorm || !bNorm) return 0;
    if (aNorm === bNorm) return 100;
    if (aNorm.length >= 4 && bNorm.length >= 4) {
      if (bNorm.startsWith(aNorm) || aNorm.startsWith(bNorm)) {
        const ratio = Math.min(aNorm.length, bNorm.length) / Math.max(aNorm.length, bNorm.length);
        return Math.round(80 + ratio * 16);
      }
      if (bNorm.includes(aNorm) || aNorm.includes(bNorm)) {
        const ratio = Math.min(aNorm.length, bNorm.length) / Math.max(aNorm.length, bNorm.length);
        return Math.round(72 + ratio * 18);
      }
    }
    const aTokens = aNorm.split(" ").filter(Boolean);
    const bTokens = bNorm.split(" ").filter(Boolean);
    const bSet = new Set(bTokens);
    let sharedTokens = 0;
    for (const t of aTokens) {
      if (bSet.has(t)) sharedTokens++;
    }
    const tokenDice = (aTokens.length + bTokens.length) > 0
      ? (2 * sharedTokens) / (aTokens.length + bTokens.length)
      : 0;

    const getBigrams = (s) => {
      const clean = s.replace(/\s+/g, "");
      const arr = [];
      for (let i = 0; i < clean.length - 1; i++) arr.push(clean.slice(i, i + 2));
      return arr;
    };
    const aBi = getBigrams(aNorm);
    const bBi = getBigrams(bNorm);
    let biShared = 0;
    if (aBi.length > 0 && bBi.length > 0) {
      const used = new Array(bBi.length).fill(false);
      for (let i = 0; i < aBi.length; i++) {
        for (let j = 0; j < bBi.length; j++) {
          if (!used[j] && aBi[i] === bBi[j]) {
            used[j] = true;
            biShared++;
            break;
          }
        }
      }
    }
    const biDice = (aBi.length + bBi.length) > 0
      ? (2 * biShared) / (aBi.length + bBi.length)
      : 0;

    return Math.round((tokenDice * 0.55 + biDice * 0.45) * 92);
  }

  function computeTmdbMatchConfidence(parsed, candidate, candidateTypeCode = "m") {
    if (!candidate || !parsed) return 0;
    const queryRaw = String(parsed.cleanTitle || "").trim();
    const queryNorm = normalizeTitleForConfidence(queryRaw);
    if (!queryNorm) return 0;

    const titleDe = String(candidate.title || candidate.name || "").trim();
    const titleOrig = String(candidate.original_title || candidate.original_name || "").trim();
    const normDe = normalizeTitleForConfidence(titleDe);
    const normOrig = normalizeTitleForConfidence(titleOrig);
    const simDe = computeStringSimilarityScore(queryNorm, normDe);
    const simOrig = computeStringSimilarityScore(queryNorm, normOrig);
    let score = Math.max(simDe, simOrig);

    // MODUL 6.2: 100%-Titel-Match & Untertitel-Match (z.B. "Alien 2 - Die Rückkehr" <-> "Aliens - Die Rückkehr")
    const extractSubtitleAfterHyphen = (str) => {
      const parts = String(str || "").split(/\s*[-–—:]\s*/);
      return parts.length >= 2 ? normalizeTitleForConfidence(parts.slice(1).join(" ")) : "";
    };
    const querySubNorm = extractSubtitleAfterHyphen(queryRaw);
    const candSubDeNorm = extractSubtitleAfterHyphen(titleDe);
    const candSubOrigNorm = extractSubtitleAfterHyphen(titleOrig);
    const isExactSubtitleMatch = Boolean(
      querySubNorm && querySubNorm.length >= 4 && (
        querySubNorm === candSubDeNorm ||
        querySubNorm === candSubOrigNorm ||
        querySubNorm === normDe ||
        querySubNorm === normOrig
      )
    );
    const isExactFullTitleMatch = Boolean(queryNorm && (queryNorm === normDe || queryNorm === normOrig));
    const isExactTitleOrSubtitleMatch = isExactFullTitleMatch || isExactSubtitleMatch;
    if (isExactTitleOrSubtitleMatch) {
      score = Math.max(score, 96);
    }

    // Unicode-sicherer Vergleich (damit CJK-/japanische Titel wie "夢で見たあの子のために" nicht zu Leerstrings/Ziffern gestrippt werden!)
    const rawLowerA = queryRaw.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    const rawLowerB = titleDe.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    const rawLowerC = titleOrig.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    if (rawLowerA && (rawLowerA === rawLowerB || rawLowerA === rawLowerC)) {
      score = Math.max(score, 95);
    }

    // Non-Latin-Script-Guard: Wenn der Dateiname lateinische Buchstaben enthält, der TMDb-Treffer aber weder in titleDe noch in titleOrig lateinische Buchstaben besitzt (reines Kanji/Kana/Kyrillisch), deckele Confidence strikt!
    const queryHasLatin = /[a-zäöüß]/i.test(queryRaw);
    const candHasLatin = /[a-zäöüß]/i.test(titleDe) || /[a-zäöüß]/i.test(titleOrig);
    if (queryHasLatin && !candHasLatin) {
      return 10;
    }

    const candDate = String(candidate.release_date || candidate.first_air_date || "");
    const candYear = parseInt(candDate.split("-")[0], 10) || null;
    if (parsed.year && candYear) {
      const diff = Math.abs(Number(parsed.year) - candYear);
      // Spezial-Schutz für Serien-Episoden mit Ausstrahlungsjahr im Dateinamen (z. B. "Maxe Baumann · 03 Max auf Reisen (DDR 1978)" bis "(DDR 1982)" bei Serienstart 1976):
      const isOngoingSeriesEp = Boolean(
        parsed.isSeries &&
        parsed.hasExplicitEpisodePattern &&
        candidateTypeCode === "s" &&
        score >= 88 &&
        Number(parsed.year) >= candYear &&
        (Number(parsed.year) - candYear) <= 20
      );
      if (isOngoingSeriesEp) {
        score += 6;
      } else if (diff === 0) {
        score += 10;
      } else if (diff === 1) {
        score += 6;
      } else if (diff <= 3 && isExactTitleOrSubtitleMatch) {
        // MODUL 6.2: Bei 100% Titel- oder Untertitel-Übereinstimmung bis zu ±3 Jahre Produktions-/Release-Toleranz gewähren!
        score += 4;
      } else if (diff === 2) {
        score -= 5;
      } else {
        // HARTE SPERRE GEGEN FALSCHE JAHRZEHNTE:
        score = Math.min(score - 35, 48);
      }
    } else if (!parsed.year) {
      // Ohne Jahresangabe im Dateinamen: Deutschsprachige Produktionen (DE/AT/CH/XG) bei exakter Namensgleichheit bevorzugen,
      // sowie leichter Bonus für populäre Haupttreffer, aber Deckelung bei unsicheren Teil-Treffern
      const isDach = String(candidate.original_language || "").toLowerCase() === "de" ||
        (Array.isArray(candidate.origin_country) && candidate.origin_country.some(c => /^(?:DE|AT|CH|XG)$/i.test(String(c || "").trim())));
      if (isDach && score >= 95) {
        score = Math.min(99, score + 3);
      } else if (Number(candidate.vote_count || 0) > 150 && score >= 82) {
        score += 3;
      }
      if (score < 88) score = Math.min(score, 75);
    }

    // 3. Beschreibungs-Fingerabdruck (Telegram Nachbar-Post contextOverview vs. TMDb overview)
    if (parsed.contextOverview && candidate.overview) {
      const ctxWords = Array.from(
        new Set(
          String(parsed.contextOverview)
            .toLowerCase()
            .split(/[^\p{L}\d]+/u)
            .filter(w => w.length >= 5)
        )
      );
      if (ctxWords.length > 0) {
        const ovLow = String(candidate.overview).toLowerCase();
        let ovMatches = 0;
        for (const w of ctxWords) {
          if (ovLow.includes(w)) ovMatches++;
        }
        if (ovMatches > 0) {
          score += Math.min(ovMatches * 5, 22);
        }
      }
    }

    // 4. Bekanntheits-Bonus (Schutz gegen billige Mockbuster im selben Jahr)
    if (candidateTypeCode === "m" && score >= 68) {
      const votes = Number(candidate.vote_count || 0);
      if (votes > 1000) score += 5;
      else if (votes > 200) score += 3;
      else if (votes < 10 && parsed.year) score -= 8;
    }

    // Wenn ein Eintrag als Film mit Jahreszahl erkannt wurde (!parsed.isSeries && parsed.year), blockiere TV-Serien-Kandidaten strikt
    if (!parsed.isSeries && parsed.year && candidateTypeCode === "s") {
      score = Math.min(score - 35, 40);
    }

    if (parsed.hasExplicitEpisodePattern && candidateTypeCode === "m") {
      score -= 18;
    }

    return Math.max(5, Math.min(100, Math.round(score)));
  }

  async function saveFallbackHitToD1AndCache(env, fb) {
    if (!fb || !fb.id) return null;
    if (fb.typeCode === "s") {
      const seriesObj = {
        id: Number(fb.id),
        title: fb.title || "Unbekannt",
        releaseDate: fb.releaseDate || (fb.year && fb.year !== "k.A." ? `${fb.year}-01-01` : "Keine Angabe"),
        fsk: "FSK Keine Angabe",
        statusText: fb.statusText || "Unbekannt",
        vote_average: Number(fb.vote_average || 0),
        runtime: fb.runtime || "Keine Angabe",
        country: fb.country || "k.A.",
        genres: fb.genres || "Serie",
        directors: fb.directors || "Keine Angabe",
        casts: fb.casts || "Keine Angabe",
        overview: fb.overview || "Keine Beschreibung verfügbar.",
        poster_path: null,
        external_poster_url: fb.poster || fb.external_poster_url || "",
        backdrop_path: null,
        numberOfSeasons: 1,
        numberOfEpisodes: 0,
        seasons: [{ season_number: 1, name: "Staffel 1", episode_count: 0, air_date: "" }],
        sourceFallback: fb.source || "Fallback"
      };
      setCachedTmdb(`tv_${seriesObj.id}`, seriesObj);
      await saveSeriesToD1(env, seriesObj);
      return seriesObj;
    } else {
      const movieObj = {
        id: Number(fb.id),
        title: fb.title || "Unbekannt",
        releaseDate: fb.releaseDate || (fb.year && fb.year !== "k.A." ? `${fb.year}-01-01` : "Keine Angabe"),
        fsk: "FSK Keine Angabe",
        vote_average: Number(fb.vote_average || 0),
        runtime: fb.runtime || "Keine Angabe",
        country: fb.country || "k.A.",
        genres: fb.genres || "Film",
        directors: fb.directors || "Keine Angabe",
        casts: fb.casts || "Keine Angabe",
        overview: fb.overview || "Keine Beschreibung verfügbar.",
        poster_path: null,
        external_poster_url: fb.poster || fb.external_poster_url || "",
        backdrop_path: null,
        sourceFallback: fb.source || "Fallback"
      };
      setCachedTmdb(`movie_${movieObj.id}`, movieObj);
      await saveMovieToD1(env, movieObj);
      return movieObj;
    }
  }

  async function searchTmdbCandidatesForImport(env, parsed, forceTypeCode = null, options = null) {
    const rawSearchTitle = String(parsed?.cleanTitle || parsed?.title || "").trim();
    if ((!rawSearchTitle || rawSearchTitle === "Unbekannt") && !parsed?.tmdbId && !parsed?.imdbId) return [];

    const isTurboMode = options?.speedProfile === "free_turbo" || options?.fallbackMode === "smart_emergency";
    const isBatchImport = Boolean(options?.isBatchImport);
    const earlyStopConf = isTurboMode ? 76 : 85;

    // 1. Doppelpunkt nach Römischen Zahlen erzwingen ("Star Trek II Der Zorn des Khan" -> "Star Trek II: Der Zorn des Khan")
    const searchTitle = rawSearchTitle.replace(/\b(I{1,3}|IV|V|VI{1,3}|IX|X)\s+([A-ZÄÖÜ])/g, "$1: $2");

    const primaryType = forceTypeCode || (parsed.isSeries ? "s" : "m");
    const secondaryType = primaryType === "s" ? "m" : "s";
    const rawPool = [];
    const headers = {
      accept: "application/json",
      Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}`
    };

    // Gold-Master Stufe 1: Direkte TMDb-ID aus Steckbrief / Link (nur echte TMDb-IDs < 8.000.000!)
    if (isRealTmdbId(parsed?.tmdbId)) {
      const endpoint = primaryType === "s" ? "tv" : "movie";
      const directData = await cachedExternalFetchJson(`https://api.themoviedb.org/3/${endpoint}/${parsed.tmdbId}?language=de-DE`, { headers });
      if (directData && directData.id) {
        rawPool.push({ ...directData, _typeCode: primaryType, _directIdHit: true });
      }
    }

    const runTmdbQuery = async (tc, qStr, yearVal, baseTitleOverride = null) => {
      if (!qStr || qStr.length < 1) return 0;
      const endpoint = tc === "s" ? "tv" : "movie";
      const yearParam = yearVal
        ? (tc === "s" ? `&first_air_date_year=${yearVal}` : `&primary_release_year=${yearVal}`)
        : "";
      const url = `https://api.themoviedb.org/3/search/${endpoint}?query=${encodeURIComponent(qStr)}${yearParam}&language=de-DE&page=1`;
      const data = await cachedExternalFetchJson(url, { headers });
      if (Array.isArray(data?.results)) {
        for (const item of data.results.slice(0, 6)) {
          rawPool.push({ ...item, _typeCode: tc, ...(baseTitleOverride ? { _baseTitleForConf: baseTitleOverride } : {}) });
        }
        return data.results.length;
      }
      return 0;
    };

    // Stufe 2 & 3A: Suche mit Jahr, danach ohne Jahr (mit SOFORT-STOPP ab >= 85% Trefferquote!)
    const getBestPrimaryConf = () => {
      let best = 0;
      for (const item of rawPool) {
        const c = item._directIdHit ? 100 : computeTmdbMatchConfidence(parsed, item, item._typeCode);
        if (c > best) best = c;
      }
      return best;
    };

    const hasBestYearConflict = () => {
      if (!parsed?.year || rawPool.length === 0) return false;
      let bestItem = null;
      let bestC = -1;
      for (const item of rawPool) {
        const c = item._directIdHit ? 100 : computeTmdbMatchConfidence(parsed, item, item._typeCode);
        if (c > bestC) {
          bestC = c;
          bestItem = item;
        }
      }
      if (!bestItem) return false;
      const rel = String(bestItem.release_date || bestItem.first_air_date || "");
      const yr = rel ? parseInt(rel.slice(0, 4), 10) : null;
      return Boolean(yr && Math.abs(Number(parsed.year) - yr) > 2);
    };

    const hasAsciiUmlauts = /(?:ae|oe|ue)/i.test(searchTitle) && !/[äöüß]/i.test(searchTitle);
    const umlautVariant = hasAsciiUmlauts
      ? searchTitle
          .replace(/ae/g, "ä").replace(/oe/g, "ö").replace(/ue/g, "ü")
          .replace(/Ae/g, "Ä").replace(/Oe/g, "Ö").replace(/Ue/g, "Ü")
      : searchTitle;
    const romanMovieVariant = cleanMovieQuery(searchTitle);
    const romanStrippedSubtitleVariant = typeof stripRomanNumeralBeforeSubtitle === "function"
      ? stripRomanNumeralBeforeSubtitle(searchTitle)
      : "";
    let hitsWithArticleTotal = 0;
    if (searchTitle && searchTitle !== "Unbekannt" && getBestPrimaryConf() < earlyStopConf) {
      let hitsWithYear = parsed.year
        ? await runTmdbQuery(primaryType, searchTitle, parsed.year, searchTitle)
        : 0;
      hitsWithArticleTotal += hitsWithYear;
      // MODUL 6.2: Prüfe vor einer jahreslosen Suche zuerst year + 1 und year - 1 (z.B. "300 (2006)" -> TMDb Release 2007!)
      if (parsed.year && (hitsWithYear === 0 || getBestPrimaryConf() < earlyStopConf)) {
        const yNum = Number(parsed.year);
        const hitsPlus1 = await runTmdbQuery(primaryType, searchTitle, yNum + 1, searchTitle);
        hitsWithArticleTotal += hitsPlus1;
        hitsWithYear += hitsPlus1;
        if (getBestPrimaryConf() < earlyStopConf) {
          const hitsMinus1 = await runTmdbQuery(primaryType, searchTitle, yNum - 1, searchTitle);
          hitsWithArticleTotal += hitsMinus1;
          hitsWithYear += hitsMinus1;
        }
      }
      // SOFORT-STOPP: Wenn Suche mit Jahr (±1) bereits einen Treffer >= earlyStopConf ohne Jahreskonflikt geliefert hat, KEINE Zweitsuche ohne Jahr abfeuern!
      if ((getBestPrimaryConf() < earlyStopConf || hasBestYearConflict()) && (!parsed.year || hitsWithYear === 0)) {
        hitsWithArticleTotal += await runTmdbQuery(primaryType, searchTitle, null, searchTitle);
      }
      if (getBestPrimaryConf() < earlyStopConf && rawSearchTitle !== searchTitle && hitsWithYear === 0) {
        const rawHitsYear = await runTmdbQuery(primaryType, rawSearchTitle, parsed.year, searchTitle);
        hitsWithArticleTotal += rawHitsYear;
        if (getBestPrimaryConf() < earlyStopConf && parsed.year && rawHitsYear === 0) {
          hitsWithArticleTotal += await runTmdbQuery(primaryType, rawSearchTitle, null, searchTitle);
        }
      }
      // MODUL 3.2: Römische-Zahlen-Retry bei Jahres-Konflikt ("Star Trek IX Nemesis (2002)" -> "Star Trek Nemesis" mit year = 2002)
      if (romanStrippedSubtitleVariant && (rawPool.length === 0 || getBestPrimaryConf() < earlyStopConf || hasBestYearConflict())) {
        const rsHits = await runTmdbQuery(primaryType, romanStrippedSubtitleVariant, parsed.year || null, romanStrippedSubtitleVariant);
        hitsWithArticleTotal += rsHits;
        if (parsed.year && rsHits === 0) {
          hitsWithArticleTotal += await runTmdbQuery(primaryType, romanStrippedSubtitleVariant, null, romanStrippedSubtitleVariant);
        }
      }
      if (getBestPrimaryConf() < earlyStopConf && romanMovieVariant && romanMovieVariant !== searchTitle.toLowerCase()) {
        const rHits = await runTmdbQuery(primaryType, romanMovieVariant, parsed.year || null, romanMovieVariant);
        hitsWithArticleTotal += rHits;
        if (getBestPrimaryConf() < earlyStopConf && parsed.year && rHits === 0) {
          hitsWithArticleTotal += await runTmdbQuery(primaryType, romanMovieVariant, null, romanMovieVariant);
        }
      }
      // 2. Umlaut-Normalisierung ("Rotkaeppchen.1954.mp4" -> "Rotkäppchen")
      if (umlautVariant !== searchTitle && getBestPrimaryConf() < earlyStopConf) {
        const uHits = await runTmdbQuery(primaryType, umlautVariant, parsed.year || null, umlautVariant);
        hitsWithArticleTotal += uHits;
        if (getBestPrimaryConf() < earlyStopConf && parsed.year && uHits === 0) {
          hitsWithArticleTotal += await runTmdbQuery(primaryType, umlautVariant, null, umlautVariant);
        }
      }
    }

    // MODUL 3.3: Dual-Source-Fallback (Text vs. Dateiname bei Tippfehlern wie "Shootaut" vs. "Shootout")
    const altSourceCandidates = [parsed?.titleFromFileName, parsed?.titleFromText]
      .map(s => String(s || "").trim())
      .filter(s => s.length >= 2 && s.toLowerCase() !== searchTitle.toLowerCase() && s.toLowerCase() !== rawSearchTitle.toLowerCase());
    if (altSourceCandidates.length > 0 && (rawPool.length === 0 || getBestPrimaryConf() < earlyStopConf || hasBestYearConflict())) {
      for (const altTitle of altSourceCandidates.slice(0, isTurboMode ? 1 : 2)) {
        const altHits = await runTmdbQuery(primaryType, altTitle, parsed.year || null, altTitle);
        hitsWithArticleTotal += altHits;
        if (parsed.year && altHits === 0) {
          hitsWithArticleTotal += await runTmdbQuery(primaryType, altTitle, null, altTitle);
        }
        if (getBestPrimaryConf() >= earlyStopConf && !hasBestYearConflict()) break;
      }
    }

    // Stufe 3B: Suche mit Originaltitel (nur falls noch kein sicherer Treffer >= earlyStopConf vorliegt)
    if (getBestPrimaryConf() < earlyStopConf && parsed?.originalTitle && parsed.originalTitle.toLowerCase() !== searchTitle.toLowerCase()) {
      hitsWithArticleTotal += await runTmdbQuery(primaryType, parsed.originalTitle, parsed.year || null);
    }

    let bestPrimaryConf = getBestPrimaryConf();

    // Eiserne Sperre NUR, wenn bereits ein sicherer Film-Treffer (bestPrimaryConf >= 78) mit Jahreszahl ohne Jahreskonflikt vorliegt (z.B. "Iron Man 3 (2013)").
    // Hat die TMDb-Filmsuche hingegen KEINEN sicheren Treffer geliefert (< 78%), MUSS zwingend auf Serien-Suche (/search/tv + Stufe 5 Episoden-Fallback, z.B. "Halo Nightfall (2014)") gewechselt werden!
    const strictMovieWithYearLock = Boolean(
      forceTypeCode === "m" ||
      (primaryType === "m" && bestPrimaryConf >= 78 && !hasBestYearConflict() && parsed?.year && !parsed?.isSeries && !parsed?.hasExplicitEpisodePattern)
    );

    // MODUL 3.5: Automatischer Movie <-> TV Fallback (Miniserien-Fallback wie "Halo Nightfall (2014)"), falls primäre Kategorie keinen oder nur schwachen Treffer liefert
    if (!forceTypeCode && !strictMovieWithYearLock && (rawPool.length === 0 || bestPrimaryConf < 78) && searchTitle) {
      const secHits = await runTmdbQuery(secondaryType, searchTitle, parsed.year);
      if (parsed.year && secHits === 0) {
        await runTmdbQuery(secondaryType, searchTitle, null);
      }
    }

    // Stufe 4: Untertitel-Fallback / Bindestrich- & Doppelpunkt-Cutter ("Silk Road - Gebieter des Darknets" -> "Silk Road", "7 vs. Wild - Panama" -> "7 vs. Wild")
    if ((rawPool.length === 0 || bestPrimaryConf < 78 || hasBestYearConflict()) && searchTitle) {
      const strippedCutVariant = cleanMediaTitle(
        searchTitle
          .replace(EDITION_CUT_REGEX, " ")
          .replace(/^(.{2,}?)\s+(?:[-–:]\s*)?(?:the\s+)?(?:cut|edition|version|fassung|redux|special|extended|uncut|unrated)\s*$/i, "$1")
      );
      const rawHyphenParts = (rawSearchTitle.includes("-") || rawSearchTitle.includes("–") || rawSearchTitle.includes("—") || rawSearchTitle.includes(":"))
        ? rawSearchTitle.split(/\s*[:–—\-]\s*/).map(s => s.trim()).filter(Boolean)
        : [];
      const rawHyphenShort = rawHyphenParts[0] || "";
      // MODUL 6.1 (Rechte-Bindestrich-Suche): Teil RECHTS vom ersten Bindestrich (z.B. "Michel aus Lönneberga - Michel bringt die Welt in Ordnung" -> "Michel bringt die Welt in Ordnung")
      const rawHyphenRight = rawHyphenParts.length >= 2 ? rawHyphenParts.slice(1).join(" - ").trim() : "";
      const rawHyphenFirstRight = rawHyphenParts.length >= 2 ? rawHyphenParts[1].trim() : "";
      const searchHyphenParts = (strippedCutVariant || searchTitle).split(/\s*[:–—\-]\s*/).map(s => s.trim()).filter(Boolean);
      const splitMain = searchHyphenParts[0] || "";
      const splitRight = searchHyphenParts.length >= 2 ? searchHyphenParts.slice(1).join(" - ").trim() : "";
      const umlautSplitMain = (umlautVariant !== searchTitle && (umlautVariant.includes("-") || umlautVariant.includes("–") || umlautVariant.includes(":")))
        ? umlautVariant.split(/\s*[:–—\-]\s*/)[0].trim()
        : "";
      const words = (strippedCutVariant || searchTitle).split(/\s+/).filter(Boolean);
      const lastWordIsSequelNum = /^[2-9]$/.test(words[words.length - 1] || "");
      const shorterCandidates = [];
      // 1. Linker Teil vor dem Bindestrich ("Silk Road - Gebieter des Darknets" -> "Silk Road")
      if (rawHyphenShort && rawHyphenShort.length >= 2 && rawHyphenShort.toLowerCase() !== rawSearchTitle.toLowerCase()) {
        shorterCandidates.push(rawHyphenShort);
      }
      if (splitMain && splitMain.length >= 2 && splitMain.toLowerCase() !== searchTitle.toLowerCase() && !shorterCandidates.includes(splitMain)) {
        shorterCandidates.push(splitMain);
      }
      // 2. MODUL 6.1: Rechter Teil nach dem Bindestrich ("Michel aus Lönneberga - Michel bringt die Welt in Ordnung" -> "Michel bringt die Welt in Ordnung")
      if (splitRight && splitRight.length >= 3 && !/^(?:teil|part|cd|disc|staffel|folge|episode)\s*\d+$/i.test(splitRight) && !shorterCandidates.includes(splitRight)) {
        shorterCandidates.push(splitRight);
      }
      if (rawHyphenRight && rawHyphenRight.length >= 3 && !/^(?:teil|part|cd|disc|staffel|folge|episode)\s*\d+$/i.test(rawHyphenRight) && !shorterCandidates.includes(rawHyphenRight)) {
        shorterCandidates.push(rawHyphenRight);
      }
      if (rawHyphenFirstRight && rawHyphenFirstRight.length >= 3 && !/^(?:teil|part|cd|disc|staffel|folge|episode)\s*\d+$/i.test(rawHyphenFirstRight) && !shorterCandidates.includes(rawHyphenFirstRight)) {
        shorterCandidates.push(rawHyphenFirstRight);
      }
      if (umlautSplitMain && umlautSplitMain.length >= 2 && !shorterCandidates.includes(umlautSplitMain)) {
        shorterCandidates.push(umlautSplitMain);
      }
      // MODUL 3.1 ("The Gentlemen"-Fix): Führende Artikel (The/Der/Die/Das) NUR dann im letzten Fallback-Schritt entfernen, wenn die Suche MIT Artikel 0 Treffer geliefert hat!
      const leadingArticleRegex = /^(?:the|a|an|der|die|das|les|le|la)\s+/i;
      if (hitsWithArticleTotal === 0 && rawPool.length === 0 && leadingArticleRegex.test(searchTitle)) {
        const withoutLeadingArticle = cleanMediaTitle(searchTitle.replace(leadingArticleRegex, "").trim());
        if (withoutLeadingArticle && withoutLeadingArticle.length >= 3 && !shorterCandidates.includes(withoutLeadingArticle)) {
          shorterCandidates.push(withoutLeadingArticle);
        }
      }
      if (strippedCutVariant && strippedCutVariant.length >= 2 && strippedCutVariant.toLowerCase() !== searchTitle.toLowerCase() && !shorterCandidates.includes(strippedCutVariant)) {
        shorterCandidates.push(strippedCutVariant);
      }
      // Wichtig: Niemals eine Fortsetzungs-Ziffer (2-9, z.B. "Iron Man 3", "Pirates of the Caribbean 3") am Ende blind als Film abschneiden!
      if (words.length >= 2 && !lastWordIsSequelNum) {
        const dropLastWord = words.slice(0, -1).join(" ").trim();
        if (dropLastWord.length >= 3 && !shorterCandidates.includes(dropLastWord)) {
          shorterCandidates.push(dropLastWord);
        }
      }
      if (words.length >= 4 && !lastWordIsSequelNum) {
        const firstThree = words.slice(0, 3).join(" ").trim();
        if (firstThree.length >= 3 && !shorterCandidates.includes(firstThree)) {
          shorterCandidates.push(firstThree);
        }
      }
      const cappedShorterCandidates = isTurboMode ? shorterCandidates.slice(0, 4) : shorterCandidates;
      for (const shorterTitle of cappedShorterCandidates) {
        if (isTurboMode && !hasSubrequestBudget(16)) break;
        const beforeLen = rawPool.length;
        await runTmdbQuery(primaryType, shorterTitle, parsed.year || null, shorterTitle);
        if (parsed.year) {
          const hasYearMatch = rawPool.slice(beforeLen).some(it => {
            const rel = String(it.release_date || it.first_air_date || "");
            const y = rel ? parseInt(rel.slice(0, 4), 10) : null;
            return y && Math.abs(Number(parsed.year) - y) <= 3;
          });
          if (!hasYearMatch && (!isTurboMode || rawPool.length === beforeLen)) {
            await runTmdbQuery(primaryType, shorterTitle, null, shorterTitle);
          }
        }
        if (!forceTypeCode && !strictMovieWithYearLock && rawPool.length === beforeLen) {
          await runTmdbQuery(secondaryType, shorterTitle, parsed.year || null, shorterTitle);
        }
        let bestShortConf = 0;
        for (let k = beforeLen; k < rawPool.length; k++) {
          const candItem = rawPool[k];
          const confParsed = candItem._baseTitleForConf
            ? { ...parsed, cleanTitle: candItem._baseTitleForConf }
            : parsed;
          const c = computeTmdbMatchConfidence(confParsed, candItem, candItem._typeCode);
          if (c > bestShortConf) bestShortConf = c;
        }
        if (bestShortConf >= (isTurboMode ? 72 : 78) && !hasBestYearConflict()) break;
      }
    }

    // Stufe 5: Angehängte Episodennummer am Titelende ("Black Box 1", "Spuk im Hochhaus 1", "Generation Kill 1" -> Serien-Suche für Basis-Titel, Folge 1)
    // Eiserne Regel ("Kein Film -> Serie"): Wenn kein sicherer Filmtreffer (bestPrimaryConf < 78) vorliegt und der Titel nicht auf der Film-Reihen-Blocklist steht,
    // wird jeder Titel mit angehängter/eingebetteter Zahl automatisch als Serie (Staffel 1, Episode N) gesucht!
    const MOVIE_SEQUEL_SERIES_BLOCKLIST = /^(?:saw|spider[\s-]*man|iron\s+man|ninja\s+turtles|teenage\s+mutant\s+ninja\s+turtles|james\s+bond|007|shrek|kingsman|pirates\s+of\s+the\s+caribbean|fluch\s+der\s+karibik|wonder\s+woman|venom|underworld|final\s+destination|insidious|paranormal\s+activity|jurassic\s+park|jurassic\s+world|indiana\s+jones|star\s+wars|star\s+trek|harry\s+potter|fast\s+and\s+furious|transporter|bourne|mission\s+impossible|scary\s+movie|american\s+pie|step\s+up|ip\s+man|undisputed|scream|halloween|hellraiser|chucky|annabelle|avengers|captain\s+america|thor|guardians\s+of\s+the\s+galaxy|deadpool|x[\s-]*men|matrix|john\s+wick|equalizer|expendables|rambo|rocky|creed|alien|predator|terminator|robocop|die\s+hard|stirb\s+langsam|lethal\s+weapon|beverly\s+hills\s+cop|bad\s+boys|men\s+in\s+black|ghostbusters|back\s+to\s+the\s+future|zurück\s+in\s+die\s+zukunft|lord\s+of\s+the\s+rings|herr\s+der\s+ringe|hobbit|narnia|twilight|hunger\s+games|tribute\s+von\s+panem|maze\s+runner|divergent|resident\s+evil|silent\s+hill|conjuring|purge|quiet\s+place|hangover|oceans|now\s+you\s+see\s+me|unfassbaren|hotel\s+transsilvanien|ice\s+age|madagascar|ich\s+einfach\s+unverbesserlich|minions|toy\s+story|cars|kung\s+fu\s+panda|drachenzähmen)\b/i;
    const isLikelyMovieSequel = Boolean(
      strictMovieWithYearLock ||
      bestPrimaryConf >= 78 ||
      MOVIE_SEQUEL_SERIES_BLOCKLIST.test(String(searchTitle || "").trim())
    );

    const trailingEpMatch = !isLikelyMovieSequel
      ? String(searchTitle || "").match(/^(.{2,}?)\s+(?:[-–]\s*)?(?:teil\s+|part\s+|ep\.?\s*|folge\s+)?0*([1-9]\d?)$/i)
      : null;
    const trailingBaseTitle = trailingEpMatch ? trailingEpMatch[1].trim() : null;
    const trailingEpNum = trailingEpMatch ? parseInt(trailingEpMatch[2], 10) : null;
    if (trailingBaseTitle && trailingEpNum >= 1 && trailingEpNum <= 99 && forceTypeCode !== "m" && !strictMovieWithYearLock && !MOVIE_SEQUEL_SERIES_BLOCKLIST.test(trailingBaseTitle)) {
      const endpoint = "tv";
      const yearParam = parsed?.year ? `&first_air_date_year=${parsed.year}` : "";
      const tvUrl = `https://api.themoviedb.org/3/search/${endpoint}?query=${encodeURIComponent(trailingBaseTitle)}${yearParam}&language=de-DE&page=1`;
      let tvData = await cachedExternalFetchJson(tvUrl, { headers });
      if ((!tvData?.results || tvData.results.length === 0) && parsed?.year) {
        tvData = await cachedExternalFetchJson(`https://api.themoviedb.org/3/search/tv?query=${encodeURIComponent(trailingBaseTitle)}&language=de-DE&page=1`, { headers });
      }
      if (Array.isArray(tvData?.results)) {
        for (const item of tvData.results.slice(0, 5)) {
          const itemTitle = String(item.name || item.title || "").trim();
          const itemOrig = String(item.original_name || item.original_title || "").trim();
          const endsWithSameNum = new RegExp(`\\b0*${trailingEpNum}$`, "i").test(itemTitle) || new RegExp(`\\b0*${trailingEpNum}$`, "i").test(itemOrig);
          rawPool.push({
            ...item,
            _typeCode: "s",
            _baseTitleForConf: trailingBaseTitle,
            _inferredSeason: parsed?.season ?? 1,
            _inferredEpisode: parsed?.episode || (!endsWithSameNum ? trailingEpNum : null),
            _confidenceBoost: 12
          });
        }
      }
    }

    // Stufe 5B: Eingebettete Episodennummer + Episodentitel in der Mitte (z. B. "Zur See 1 Die Bewährung" oder "Pippi Langstrumpf 1 Pippi zieht in die Villa Kunterbunt")
    const midEpMatch = !isLikelyMovieSequel
      ? String(searchTitle || "").match(/^(.{2,}?)\s+(?:[-–]\s*)?(?:teil\s+|part\s+|ep\.?\s*|folge\s+)?(?<!\d)0?([1-9]\d?)\s+(?:[-–:]\s*)?(.{3,})$/i)
      : null;
    const midBaseTitle = midEpMatch ? midEpMatch[1].trim() : null;
    const midEpNum = midEpMatch ? parseInt(midEpMatch[2], 10) : null;
    const midEpTitle = midEpMatch ? midEpMatch[3].trim() : null;
    if (midBaseTitle && midEpNum >= 1 && midEpNum <= 99 && midEpTitle && forceTypeCode !== "m" && !MOVIE_SEQUEL_SERIES_BLOCKLIST.test(midBaseTitle)) {
      const yearParam = parsed?.year ? `&first_air_date_year=${parsed.year}` : "";
      let tvData = await cachedExternalFetchJson(`https://api.themoviedb.org/3/search/tv?query=${encodeURIComponent(midBaseTitle)}${yearParam}&language=de-DE&page=1`, { headers });
      if ((!tvData?.results || tvData.results.length === 0) && parsed?.year) {
        tvData = await cachedExternalFetchJson(`https://api.themoviedb.org/3/search/tv?query=${encodeURIComponent(midBaseTitle)}&language=de-DE&page=1`, { headers });
      }
      if (Array.isArray(tvData?.results) && tvData.results.length > 0) {
        const normMidBase = normalizeCompareString(midBaseTitle);
        const normMidEpTitle = normalizeCompareString(midEpTitle);
        for (const item of tvData.results.slice(0, 3)) {
          const itemTitle = String(item.name || item.title || "").trim();
          const itemOrig = String(item.original_name || item.original_title || "").trim();
          const normItemTitle = normalizeCompareString(itemTitle);
          const normItemOrig = normalizeCompareString(itemOrig);
          const baseTitleMatches = normItemTitle === normMidBase || normItemOrig === normMidBase || normItemTitle.includes(normMidBase) || normMidBase.includes(normItemTitle);
          if (!baseTitleMatches) continue;

          // Prüfe Staffel 1 Episodenliste in TMDb auf Treffer mit Episodennummer oder Episodentitel ("Die Bewährung" / "Pippis Abschiedsfest")
          let verifiedEpNum = midEpNum;
          let verifiedEpTitle = midEpTitle;
          let epVerifiedBoost = 0;
          try {
            const s1 = await fetchSeasonDetails(env, item.id, parsed?.season ?? 1);
            const eps = Array.isArray(s1?.episodes) ? s1.episodes : [];
            if (eps.length > 0) {
              const byTitle = eps.find(e => {
                const ne = normalizeCompareString(e?.name || "");
                return ne && normMidEpTitle && (ne === normMidEpTitle || ne.includes(normMidEpTitle) || normMidEpTitle.includes(ne));
              });
              const byNum = eps.find(e => Number(e?.episode_number) === midEpNum);
              if (byTitle) {
                verifiedEpNum = Number(byTitle.episode_number || midEpNum);
                verifiedEpTitle = String(byTitle.name || midEpTitle).trim();
                epVerifiedBoost = 16;
              } else if (byNum) {
                verifiedEpTitle = String(byNum.name || midEpTitle).trim();
                epVerifiedBoost = 10;
              }
            }
          } catch (e) {}

          rawPool.push({
            ...item,
            _typeCode: "s",
            _baseTitleForConf: midBaseTitle,
            _inferredSeason: parsed?.season ?? 1,
            _inferredEpisode: verifiedEpNum,
            _inferredEpisodeTitle: verifiedEpTitle,
            _confidenceBoost: epVerifiedBoost
          });
        }
      }
    }

    const contextWordsForMovieScore = Array.from(
      new Set(
        String(parsed?.contextOverview || "")
          .toLowerCase()
          .split(/[^\p{L}\d]+/u)
          .filter(w => w.length >= 5)
      )
    );
    const targetMovieTitleLow = String(parsed?.cleanTitle || parsed?.title || "")
      .replace(/^(?:disney'?s|disneys|marvel'?s|marvels|pixar'?s|pixars)\s+/i, "")
      .toLowerCase()
      .trim();
    const normTargetMovieTitle = normalizeCompareString(targetMovieTitleLow);
    const targetSubtitleParts = targetMovieTitleLow.split(/\s*[-–—:]\s*/);
    const normTargetSubtitle = targetSubtitleParts.length >= 2 ? normalizeCompareString(targetSubtitleParts.slice(1).join(" ")) : "";

    const computeMoviePickerScore = (movie) => {
      let mScore = 0;
      const tmdbTitle = String(movie.title || movie.name || "").toLowerCase().trim();
      const tmdbOrig  = String(movie.original_title || movie.original_name || "").toLowerCase().trim();
      const normTmdbT = normalizeCompareString(tmdbTitle);
      const normTmdbO = normalizeCompareString(tmdbOrig);
      const tmdbSubPartsDe = tmdbTitle.split(/\s*[-–—:]\s*/);
      const tmdbSubPartsOrig = tmdbOrig.split(/\s*[-–—:]\s*/);
      const normTmdbSubDe = tmdbSubPartsDe.length >= 2 ? normalizeCompareString(tmdbSubPartsDe.slice(1).join(" ")) : "";
      const normTmdbSubOrig = tmdbSubPartsOrig.length >= 2 ? normalizeCompareString(tmdbSubPartsOrig.slice(1).join(" ")) : "";
      const relStr = String(movie.release_date || movie.first_air_date || "");
      const releaseYear = relStr ? parseInt(relStr.slice(0, 4), 10) : null;

      const isExactTitleMatch =
        tmdbTitle === targetMovieTitleLow ||
        tmdbOrig === targetMovieTitleLow ||
        (normTargetMovieTitle && (normTmdbT === normTargetMovieTitle || normTmdbO === normTargetMovieTitle));
      const isExactSubMatch = Boolean(
        normTargetSubtitle && normTargetSubtitle.length >= 4 && (
          normTargetSubtitle === normTmdbSubDe ||
          normTargetSubtitle === normTmdbSubOrig ||
          normTargetSubtitle === normTmdbT ||
          normTargetSubtitle === normTmdbO
        )
      );
      const isExactTitleOrSub = isExactTitleMatch || isExactSubMatch;

      if (parsed?.year && releaseYear) {
        const diff = Math.abs(Number(parsed.year) - releaseYear);
        if (diff === 0) mScore += 40;
        else if (diff === 1) mScore += 20;
        else if (diff <= 3 && isExactTitleOrSub) mScore += 10;
        else mScore -= diff * 25;
      }

      // MODUL 6.2: Stimmt der TMDb-Titel zu 100% mit dem Such-Titel ODER dem Untertitel (Teil nach dem Bindestrich) überein,
      // gib ihm +150 Punkte Bonus und erlaube eine Jahres-Toleranz von ±3 Jahren!
      const isYearWithinThree = Boolean(!parsed?.year || (releaseYear && Math.abs(Number(parsed.year) - releaseYear) <= 3));

      if (isExactTitleOrSub) {
        mScore += isYearWithinThree ? 150 : 50;
      } else if (tmdbTitle.startsWith(targetMovieTitleLow) || (normTargetMovieTitle && normTmdbT.startsWith(normTargetMovieTitle))) {
        mScore += 30;
      } else if (tmdbTitle.includes(targetMovieTitleLow) || (normTargetMovieTitle && normTmdbT.includes(normTargetMovieTitle))) {
        mScore += 15;
      }

      if (contextWordsForMovieScore.length > 0 && movie.overview) {
        const ovLower = String(movie.overview).toLowerCase();
        let matches = 0;
        for (const word of contextWordsForMovieScore) {
          if (ovLower.includes(word)) matches++;
        }
        mScore += Math.min(matches * 20, 100);
      }

      const votes = Number(movie.vote_count || 0);
      if (votes > 1000) mScore += 35;
      else if (votes > 200) mScore += 20;
      else if (votes > 50) mScore += 10;
      else if (votes < 10) mScore -= 15;

      return mScore;
    };

    const dedupedMap = new Map();
    for (const item of rawPool) {
      if (!item || !item.id) continue;
      const key = `${item._typeCode}_${item.id}`;
      const parsedForConf = item._baseTitleForConf
        ? { ...parsed, cleanTitle: item._baseTitleForConf, isSeries: item._typeCode === "s" }
        : parsed;
      const baseConf = item._directIdHit ? 100 : computeTmdbMatchConfidence(parsedForConf, item, item._typeCode);
      const moviePickerScore = item._typeCode === "m" ? computeMoviePickerScore(item) : 0;
      const conf = Math.min(99, baseConf + Number(item._confidenceBoost || 0));
      const existing = dedupedMap.get(key);
      const isDachOrigin = String(item.original_language || "").toLowerCase() === "de" ||
        (Array.isArray(item.origin_country) && item.origin_country.some(c => /^(?:DE|AT|CH|XG)$/i.test(String(c || "").trim())));
      if (!existing || conf > existing.confidence || (conf === existing.confidence && moviePickerScore > (existing.moviePickerScore || 0))) {
        const rawDate = String(item.release_date || item.first_air_date || "");
        dedupedMap.set(key, {
          tmdbId: Number(item.id),
          typeCode: item._typeCode,
          mediaType: item._typeCode === "s" ? "tv" : "movie",
          title: String(item.title || item.name || "Unbekannt").trim(),
          originalTitle: String(item.original_title || item.original_name || "").trim(),
          year: (rawDate.split("-")[0]) || "k.A.",
          poster: resolvePosterUrl(item.poster_path, "w185", item.external_poster_url || "") || "",
          voteAverage: Number(item.vote_average || 0).toFixed(1),
          voteCount: Number(item.vote_count || 0),
          popularity: Number(item.popularity || 0),
          isDachOrigin,
          moviePickerScore,
          confidence: conf,
          inferredSeason: item._inferredEpisode ? (item._inferredSeason || 1) : (existing?.inferredSeason || null),
          inferredEpisode: item._inferredEpisode || existing?.inferredEpisode || null,
          inferredEpisodeTitle: item._inferredEpisodeTitle || existing?.inferredEpisodeTitle || null,
          source: "TMDb"
        });
      }
    }

    // Erweiterte Fallback-Kaskade:
    // Im Turbo-Modus ("free_turbo" / "smart_emergency") greifen wir NUR DANN auf die Notfall-Zusatz-APIs zurück,
    // wenn TMDb 0 brauchbare Treffer (< 62%) geliefert hat UND genügend Subrequest-Budget frei ist!
    const currentBest = Array.from(dedupedMap.values()).reduce((m, x) => Math.max(m, x.confidence || 0), 0);
    const fallbackConfidenceThreshold = isTurboMode ? 62 : 78;
    if ((dedupedMap.size === 0 || currentBest < fallbackConfidenceThreshold) && (!isTurboMode || hasSubrequestBudget(16))) {
      if (options && typeof options === "object") {
        options._fallbackAlreadyChecked = true;
      }
      const fbParsed = (trailingBaseTitle && trailingEpNum)
        ? { ...parsed, cleanTitle: trailingBaseTitle, isSeries: true, season: parsed?.season ?? 1, episode: parsed?.episode || trailingEpNum }
        : (midBaseTitle && midEpNum)
          ? { ...parsed, cleanTitle: midBaseTitle, isSeries: true, season: parsed?.season ?? 1, episode: parsed?.episode || midEpNum, episodeTitle: midEpTitle || parsed?.episodeTitle }
          : parsed;
      const fbForceType = strictMovieWithYearLock
        ? "m"
        : (forceTypeCode || ((trailingBaseTitle || midBaseTitle || parsed?.isSeries) ? "s" : null));
      const fbHit = await fetchMultiApiFallbackCascade(env, fbParsed, fbForceType, {
        fallbackMode: options?.fallbackMode || (isTurboMode ? "smart_emergency" : "deep")
      });
      if (fbHit && fbHit.id && (!strictMovieWithYearLock || fbHit.typeCode !== "s")) {
        // Brücke: Wenn Wikipedia/Wikidata/TVMaze die korrekte Schreibweise mit Satzzeichen liefert (z. B. "Axel! will's wissen" statt "Axel will's wissen"),
        // direkt mit diesem kanonischen Titel erneut bei TMDb anfragen, um die offizielle TMDb-Serie samt Episoden zu erhalten!
        if (Number(fbHit.id) >= 8000000 && fbHit.title && hasTmdbCredentials(env)) {
          const bridgeTc = strictMovieWithYearLock ? "m" : (fbHit.typeCode === "s" ? "s" : primaryType);
          let bridgeHits = await runTmdbQuery(bridgeTc, fbHit.title, parsed.year || null);
          if (bridgeHits === 0 && parsed.year) {
            bridgeHits = await runTmdbQuery(bridgeTc, fbHit.title, null);
          }
          if (bridgeHits > 0) {
            for (const bItem of rawPool.slice(-6)) {
              if (!bItem || !bItem.id) continue;
              const bKey = `${bItem._typeCode}_${bItem.id}`;
              const bConf = Math.max(92, computeTmdbMatchConfidence({ ...fbParsed, cleanTitle: fbHit.title }, bItem, bItem._typeCode));
              const existingB = dedupedMap.get(bKey);
              if (!existingB || bConf > existingB.confidence) {
                const bRawDate = String(bItem.release_date || bItem.first_air_date || "");
                dedupedMap.set(bKey, {
                  tmdbId: Number(bItem.id),
                  typeCode: bItem._typeCode,
                  mediaType: bItem._typeCode === "s" ? "tv" : "movie",
                  title: String(bItem.title || bItem.name || fbHit.title).trim(),
                  originalTitle: String(bItem.original_title || bItem.original_name || "").trim(),
                  year: (bRawDate.split("-")[0]) || fbHit.year || "k.A.",
                  poster: resolvePosterUrl(bItem.poster_path, "w185", bItem.external_poster_url || fbHit.poster || "") || "",
                  voteAverage: Number(bItem.vote_average || 0).toFixed(1),
                  popularity: Number(bItem.popularity || 60),
                  confidence: bConf,
                  inferredSeason: (parsed?.season !== undefined && parsed?.season !== null || trailingEpMatch || midEpMatch) ? (parsed?.season ?? 1) : null,
                  inferredEpisode: parsed?.episode || trailingEpNum || midEpNum || null,
                  inferredEpisodeTitle: midEpTitle || parsed?.episodeTitle || null,
                  source: "TMDb"
                });
              }
            }
          }
        }
        const fbKey = `${fbHit.typeCode}_${fbHit.id}`;
        if (!dedupedMap.has(fbKey)) {
          dedupedMap.set(fbKey, {
            tmdbId: Number(fbHit.id),
            typeCode: fbHit.typeCode,
            mediaType: fbHit.typeCode === "s" ? "tv" : "movie",
            title: fbHit.title,
            originalTitle: fbHit.originalTitle || fbHit.title,
            year: fbHit.year || "k.A.",
            poster: fbHit.poster || "",
            voteAverage: Number(fbHit.vote_average || 0).toFixed(1),
            popularity: 50,
            confidence: fbHit.confidence || 76,
            inferredSeason: fbHit.typeCode === "s" ? (parsed?.season ?? 1) : null,
            inferredEpisode: fbHit.typeCode === "s" ? (parsed?.episode || trailingEpNum || midEpNum || null) : null,
            inferredEpisodeTitle: fbHit.typeCode === "s" ? (midEpTitle || parsed?.episodeTitle || null) : null,
            source: fbHit.source || "Fallback"
          });
        }
      }
    }

    const sortedCandidates = Array.from(dedupedMap.values())
      .sort((a, b) => {
        // Bei vorhandenem Jahr und gleichem/ähnlichem Titel (Confidence-Differenz <= 8) immer nach kleinster Jahres-Abweichung sortieren!
        if (parsed?.year && Math.abs(b.confidence - a.confidence) <= 8) {
          const targetY = Number(parsed.year);
          const aY = /^\d{4}$/.test(String(a.year || "")) ? parseInt(String(a.year), 10) : 9999;
          const bY = /^\d{4}$/.test(String(b.year || "")) ? parseInt(String(b.year), 10) : 9999;
          const aDiff = Math.abs(aY - targetY);
          const bDiff = Math.abs(bY - targetY);
          if (aDiff !== bDiff) return aDiff - bDiff;
        }
        // Bei Filmen (gleiches Jahr oder ähnliche Confidence <= 20): pickBestTMDbMovie-Score (contextOverview-Fingerabdruck + vote_count Blockbuster-Bonus) entscheidet!
        if (a.typeCode === "m" && b.typeCode === "m" && Math.abs(b.confidence - a.confidence) <= 20) {
          const aPick = Number(a.moviePickerScore || 0);
          const bPick = Number(b.moviePickerScore || 0);
          if (aPick !== bPick) return bPick - aPick;
        }
        // Ohne Jahresangabe bei exakter Namensgleichheit: Deutschsprachige Produktionen (DE/AT/CH/XG) bevorzugen,
        // sofern der fremdsprachige Kandidat kein internationaler Mainstream-Hit (voteCount >= 150 oder popularity >= 25) ist!
        if (!parsed?.year && a.confidence >= 94 && b.confidence >= 94 && Math.abs(b.confidence - a.confidence) <= 4) {
          const aDach = Boolean(a.isDachOrigin);
          const bDach = Boolean(b.isDachOrigin);
          if (aDach !== bDach) {
            const nonDach = aDach ? b : a;
            const dach = aDach ? a : b;
            const nonDachIsGlobalHit = (Number(nonDach.voteCount || 0) >= 150 || Number(nonDach.popularity || 0) >= 25) && Number(dach.voteCount || 0) < 30;
            if (!nonDachIsGlobalHit) return aDach ? -1 : 1;
          }
        }
        if (b.confidence !== a.confidence) return b.confidence - a.confidence;
        if (a.inferredEpisode && !b.inferredEpisode) return -1;
        if (b.inferredEpisode && !a.inferredEpisode) return 1;
        return b.popularity - a.popularity;
      })
      .slice(0, 6);

    // Im interaktiven Einzel-Dialog (nicht während eines großen Batch-Imports):
    // Falls Top-Kandidaten in de-DE kein Poster haben, direkt EN/Internationales Poster über /images nachladen
    if (!isBatchImport) {
      for (const cand of sortedCandidates.slice(0, 3)) {
        if (!cand.poster && isRealTmdbId(cand.tmdbId) && hasTmdbCredentials(env)) {
          const ep = cand.typeCode === "s" ? "tv" : "movie";
          const imgData = await cachedExternalFetchJson(
            `https://api.themoviedb.org/3/${ep}/${cand.tmdbId}/images?include_image_language=de,en,null`,
            { headers },
            2500
          );
          const pPath = imgData?.posters?.[0]?.file_path || "";
          if (pPath) {
            cand.poster = resolvePosterUrl(pPath, "w185", "") || "";
          }
        }
      }
    }

    return sortedCandidates;
  }

  // --- Erkennungs-Weiche Lookup & Ingest für einzelne Datei oder JSON-Eintrag ---
  async function resolveAndIngestMediaEntry(env, rawEntry, fileMeta = null, options = null) {
    const rawName = typeof rawEntry === "string"
      ? rawEntry
      : (rawEntry?.raw_file_name || rawEntry?.file_name || rawEntry?.rawInput || rawEntry?.filename || rawEntry?.title || rawEntry?.name || "");
    const rawCaption = typeof rawEntry === "object" && rawEntry !== null
      ? String(rawEntry.raw_text || rawEntry.rawText || rawEntry.caption || rawEntry.text || "")
      : "";
    const preContext = (typeof rawEntry === "object" && rawEntry?.pre_context) ? rawEntry.pre_context : null;
    const durationSec = (typeof rawEntry === "object" && (rawEntry?.duration_sec || rawEntry?.duration_seconds || rawEntry?.duration))
      ? Number(rawEntry.duration_sec || rawEntry.duration_seconds || rawEntry.duration)
      : null;

    const parsed = parseMediaFilename(rawName, rawCaption, preContext, durationSec);
    if (typeof rawEntry === "object" && rawEntry !== null && (rawEntry.width || rawEntry.height)) {
      const dimQual = detectVideoQuality(rawEntry, rawCaption, rawName);
      if (dimQual) parsed.quality = dimQual;
    }
    parsed.hasExplicitEpisodePattern = Boolean(parsed.isSeries);

    let effectiveFileMeta = fileMeta ? { ...fileMeta } : null;
    let forceTypeCode = null;
    if (typeof rawEntry === "object" && rawEntry !== null) {
      if (rawEntry.type === "series" || rawEntry.type === "tv" || rawEntry.typeCode === "s" || rawEntry.isSeries === true || (rawEntry.season !== undefined && rawEntry.season !== null) || rawEntry.episode) {
        parsed.isSeries = true;
        parsed.season = Number(rawEntry.manualSeason ?? parsed.season ?? rawEntry.season ?? 1);
        parsed.episode = Number(rawEntry.manualEpisode || parsed.episode || rawEntry.episode || 1);
        if (rawEntry.episodeEnd || parsed.episodeEnd) {
          parsed.episodeEnd = Number(rawEntry.episodeEnd || parsed.episodeEnd);
        }
        if (rawEntry.episodeTitle && !parsed.episodeTitle) {
          parsed.episodeTitle = String(rawEntry.episodeTitle);
        }
        if (rawEntry.type === "series" || rawEntry.type === "tv" || rawEntry.typeCode === "s") forceTypeCode = "s";
      } else if (rawEntry.type === "movie" || rawEntry.typeCode === "m") {
        parsed.isSeries = false;
        forceTypeCode = "m";
      }
      if (!parsed.year && rawEntry.year) parsed.year = Number(rawEntry.year);
      if (rawEntry.originalTitle || rawEntry.original_title) parsed.originalTitle = String(rawEntry.originalTitle || rawEntry.original_title);
      if (rawEntry.imdbId || rawEntry.imdb_id) parsed.imdbId = String(rawEntry.imdbId || rawEntry.imdb_id);
      if (rawEntry.quality && !(rawEntry.width || rawEntry.height)) parsed.quality = String(rawEntry.quality);
      if (rawEntry.codec) parsed.codec = String(rawEntry.codec);
      if (rawEntry.part) parsed.part = String(rawEntry.part);
      else if (rawEntry.partInfo?.partLabel && !parsed.part) parsed.part = String(rawEntry.partInfo.partLabel);
      if (rawEntry.tags) parsed.tags = String(rawEntry.tags);
      if (rawEntry.file_size || rawEntry.fileSize || rawEntry.size) {
        parsed.parsedFileSize = parseHumanFileSizeToBytes(rawEntry.file_size || rawEntry.fileSize || rawEntry.size);
      }
      if (!effectiveFileMeta && (rawEntry.telegram_file_id || rawEntry.file_id || rawEntry.fileId)) {
        const entryMsgId = Number(rawEntry.msg_id || rawEntry.message_id || rawEntry.messageId || 0) || null;
        effectiveFileMeta = {
          fileId: String(rawEntry.telegram_file_id || rawEntry.file_id || rawEntry.fileId),
          fileUniqueId: rawEntry.telegram_unique_id || null,
          messageId: entryMsgId,
          fileSize: parsed.parsedFileSize || null,
          mimeType: rawEntry.mime_type || "video/mp4",
          rawFilename: String(rawName || ""),
          rawCaption: String(rawCaption || ""),
          messageLink: String(rawEntry.message_link || rawEntry.messageLink || "")
        };
      }
      if (rawEntry.contextOverview || rawEntry.context_overview) {
        parsed.contextOverview = String(rawEntry.contextOverview || rawEntry.context_overview).trim();
      }
      const isNeighborEnrichedMovieTitle = Boolean(
        !parsed.isSeries &&
        rawEntry.neighborEnriched &&
        (rawEntry.cleanTitle || rawEntry.title)
      );
      if (
        rawEntry.manualTitle ||
        isNeighborEnrichedMovieTitle ||
        (!parsed.cleanTitle || parsed.cleanTitle === "Unbekannt") && (rawEntry.cleanTitle || rawEntry.title)
      ) {
        const rawProvided = String(rawEntry.manualTitle || rawEntry.cleanTitle || rawEntry.title).trim();
        // MODUL 5.3 ("Cocaine Bear"- & "Star Wars Episode V"-Fix):
        // Einzeilige Titel niemals bei 40/50 Zeichen abschneiden (Limit: 120 Zeichen / <= 15 Wörter)!
        const isPlot = typeof isLikelyPlotDescription === "function"
          ? isLikelyPlotDescription(rawProvided)
          : (rawProvided.length > 120 || rawProvided.split(/\s+/).length > 15);
        if (!rawEntry.manualTitle && isPlot) {
          if (!parsed.contextOverview) parsed.contextOverview = rawProvided;
        } else {
          const cleanedCandidate = cleanMediaTitle(rawProvided, { hadYearCutoff: Boolean(parsed.year || rawEntry.year) });
          if (cleanedCandidate && cleanedCandidate !== "Unbekannt") {
            parsed.cleanTitle = cleanedCandidate;
          }
        }
      }
      // Sicherheits-Regel vor der TMDb-Suche: Nur bei echten Beschreibungstexten (> 120 Zeichen oder > 15 Wörter) kürzen!
      const cleanTitleIsPlot = typeof isLikelyPlotDescription === "function"
        ? isLikelyPlotDescription(parsed.cleanTitle || "")
        : Boolean(parsed.cleanTitle && (parsed.cleanTitle.length > 120 || parsed.cleanTitle.split(/\s+/).length > 15));
      if (!rawEntry?.manualTitle && parsed.cleanTitle && cleanTitleIsPlot) {
        if (!parsed.contextOverview) parsed.contextOverview = parsed.cleanTitle;
        const shortFromRawName = rawName
          ? cleanMediaTitle(
              String(rawName)
                .replace(/(?:\.part0*\d{1,2})?(?:\.(?:mp4|mkv|avi|mov|webm|m4v|ts|flv|wmv|mk3d|rar|json))+$/i, "")
                .replace(/[\(\[]?\b(19[2-9]\d|20[0-2]\d)\b[\)\]]?.*$/i, "")
            )
          : "";
        parsed.cleanTitle = (shortFromRawName && shortFromRawName.length >= 2 && shortFromRawName.length <= 120)
          ? shortFromRawName
          : parsed.cleanTitle.split(/[\n(]/)[0].trim().slice(0, 120);
      }
      if (parsed.isSeries && parsed.episode && parsed.cleanTitle && !parsed.isBonus) {
        const epNumRe = new RegExp(`^(.{2,}?)\\s+(?:[-–]\\s*)?(?:teil\\s+|part\\s+|ep\\.?\\s*|folge\\s+)?0*${Number(parsed.episode)}(?:\\s+[-–:]?\\s*.+)?$`, "i");
        const mStrip = String(parsed.cleanTitle).match(epNumRe);
        if (mStrip && mStrip[1] && !/^(?:babylon|apollo|district|oceans?|fast|station|sector|area|studio|room|vault|level|channel|colony|ash\s+vs\s+evil\s+dead)$/i.test(mStrip[1].trim())) {
          parsed.cleanTitle = cleanMediaTitle(mStrip[1]) || mStrip[1].trim();
        }
      }
    }
    const parserCleanedSearchTitle = String(parsed.cleanTitle || rawName || "").trim();

    // Wenn als VIP-Stream-Playlist importiert wird und kein telegram_file_id im Desktop-Export lag,
    // erzeuge eine eindeutige tg_export_<chatId>_<msgId> Stream-Referenz für D1 movie_files / episode_files!
    if (!effectiveFileMeta && options?.registerAsVipStream) {
      const chatRef = (typeof rawEntry === "object" && (rawEntry?.chat_id || rawEntry?.chatId))
        ? String(rawEntry.chat_id || rawEntry.chatId).replace(/[^a-zA-Z0-9_@-]/g, "")
        : "vip";
      const numericMsgRef = Number(typeof rawEntry === "object" && (rawEntry?.msg_id || rawEntry?.message_id || rawEntry?.messageId || 0)) || 0;
      const msgRef = numericMsgRef > 0
        ? String(numericMsgRef)
        : String(hashStringToPositiveInt(rawName || parsed.cleanTitle, 100000));
      effectiveFileMeta = {
        fileId: `tg_export_${chatRef}_${msgRef}`,
        fileUniqueId: `u_${chatRef}_${msgRef}`,
        messageId: numericMsgRef > 0 ? numericMsgRef : null,
        fileSize: parsed.parsedFileSize || null,
        mimeType: (typeof rawEntry === "object" && rawEntry?.mime_type) ? String(rawEntry.mime_type) : "video/mp4",
        rawFilename: String(rawName || ""),
        rawCaption: String(rawCaption || ""),
        messageLink: (typeof rawEntry === "object" && (rawEntry?.message_link || rawEntry?.messageLink)) ? String(rawEntry.message_link || rawEntry.messageLink) : ""
      };
    }

    if (effectiveFileMeta) {
      if (!effectiveFileMeta.fileSize && parsed.parsedFileSize) {
        effectiveFileMeta.fileSize = parsed.parsedFileSize;
      }
      if (!effectiveFileMeta.rawFilename && rawName) {
        effectiveFileMeta.rawFilename = String(rawName);
      }
      if (!effectiveFileMeta.rawCaption && rawCaption) {
        effectiveFileMeta.rawCaption = String(rawCaption);
      }
      if (!effectiveFileMeta.messageLink && typeof rawEntry === "object" && (rawEntry?.message_link || rawEntry?.messageLink)) {
        effectiveFileMeta.messageLink = String(rawEntry.message_link || rawEntry.messageLink);
      }
      if (!effectiveFileMeta.subtitles && typeof rawEntry === "object" && Array.isArray(rawEntry?.subtitle_files || rawEntry?.subtitles)) {
        effectiveFileMeta.subtitles = rawEntry.subtitle_files || rawEntry.subtitles;
      }
    }

    const explicitTmdbId = (typeof rawEntry === "object" && (rawEntry?.tmdb_id || rawEntry?.tmdbId))
      ? Number(rawEntry.tmdb_id || rawEntry.tmdbId)
      : (parsed.tmdbId ? Number(parsed.tmdbId) : null);
    if (typeof rawEntry === "object" && rawEntry?.bypassNegativeTitleCache) {
      options = { ...(options || {}), bypassNegativeTitleCache: true };
    }
    const searchTitle = parsed.cleanTitle;
    if (!explicitTmdbId && typeof rawEntry === "object" && rawEntry?.knownUnmatched && !options?.bypassNegativeTitleCache) {
      return options?.returnUnmatched
        ? {
            ok: false,
            unmatched: true,
            ingestStatus: "failed",
            reviewReasonCode: "TMDB_NOT_FOUND",
            confidence: 0,
            rawInput: rawName,
            parsed,
            candidates: [],
            fromNegativeCache: true
          }
        : null;
    }
    if (!searchTitle && !explicitTmdbId && !parsed.imdbId) {
      return options?.returnUnmatched
        ? { ok: false, unmatched: true, ingestStatus: "failed", reviewReasonCode: "PARSER_AMBIGUITY", confidence: 0, rawInput: rawName, parsed, candidates: [] }
        : null;
    }

    let candidates = [];
    let resolvedTypeCode = forceTypeCode || (parsed.isSeries ? "s" : "m");
    let targetId = explicitTmdbId;
    let bestConfidence = explicitTmdbId ? 100 : 0;
    let metadataSource = "TMDb";

    // STUFE 0: D1-First Vorab-Check & Universeller Titel-Cache (RAM + D1 entity_cache + D1 movies/series Katalog):
    // Prüft vor jedem externen API-Call, ob die Datei-ID oder der normalisierte Titel (egal ob Film, Serie, Fallback >= 8000000
    // oder bereits als "Nicht erkannt" geprüfter Titel) schon bekannt ist -> 0 externe API-Requests bei gleichem Titel!
    const normSeriesCacheKey = (parsed.isSeries && searchTitle)
      ? `series_res_${normalizeCompareString(searchTitle)}_${parsed.year || "any"}`
      : null;
    if (!targetId && !forceTypeCode && typeof findExistingMediaInD1BeforeExternalSearch === "function") {
      const d1PreHit = await findExistingMediaInD1BeforeExternalSearch(env, parsed, effectiveFileMeta?.fileId || null);
      if (d1PreHit) {
        if (d1PreHit.notFound && !options?.bypassNegativeTitleCache) {
          return options?.returnUnmatched
            ? {
                ok: false,
                unmatched: true,
                ingestStatus: "failed",
                reviewReasonCode: d1PreHit.reviewReasonCode || "TMDB_NOT_FOUND",
                confidence: 0,
                rawInput: rawName,
                parsed,
                candidates: d1PreHit.candidates || [],
                fromNegativeCache: true
              }
            : null;
        }
        if (d1PreHit.tmdbId) {
          targetId = Number(d1PreHit.tmdbId);
          resolvedTypeCode = d1PreHit.typeCode || resolvedTypeCode;
          bestConfidence = Number(d1PreHit.confidence || 94);
          metadataSource = d1PreHit.source || "D1-Cache";
          if (Array.isArray(d1PreHit.candidates) && d1PreHit.candidates.length > 0) {
            candidates = d1PreHit.candidates;
          }
          if (d1PreHit.season && resolvedTypeCode === "s" && !parsed.season) {
            parsed.season = Number(d1PreHit.season);
          }
          if (d1PreHit.episode && resolvedTypeCode === "s" && !parsed.episode) {
            parsed.episode = Number(d1PreHit.episode);
          }
          if (d1PreHit.details && typeof d1PreHit.details === "object") {
            setCachedTmdb(resolvedTypeCode === "s" ? `tv_${targetId}` : `movie_${targetId}`, d1PreHit.details);
          }
        }
      }
    }

    if (!targetId) {
      if (!options || typeof options !== "object") options = {};
      candidates = await searchTmdbCandidatesForImport(env, parsed, forceTypeCode, options);
      if (candidates.length > 0 && candidates[0].confidence >= 42) {
        targetId = candidates[0].tmdbId;
        resolvedTypeCode = candidates[0].typeCode;
        bestConfidence = candidates[0].confidence;
        metadataSource = candidates[0].source || "TMDb";
        // Falls eine Serie über eine angehängte oder eingebettete Nummer erkannt wurde (z. B. "Black Box 1", "Spuk im Hochhaus 1", "Pippi Langstrumpf 1 ...")
        if (resolvedTypeCode === "s" && (candidates[0].inferredEpisode || !parsed.hasExplicitEpisodePattern)) {
          parsed.isSeries = true;
          if (candidates[0].inferredEpisode) {
            parsed.season = candidates[0].inferredSeason ?? parsed.season ?? 1;
            parsed.episode = candidates[0].inferredEpisode;
          }
          if (candidates[0].inferredEpisodeTitle && !parsed.episodeTitle) {
            parsed.episodeTitle = candidates[0].inferredEpisodeTitle;
          }
          if (candidates[0].title && candidates[0].title !== "Unbekannt") {
            parsed.cleanTitle = candidates[0].title;
          }
        }
      }
    } else if (resolvedTypeCode === "s" && !rawEntry?.manualEpisode && !parsed.hasExplicitEpisodePattern) {
      // Falls manuell eine Serie zugewiesen wurde und im Dateinamen eine Episodennummer am Ende oder in der Mitte steht (z. B. "Generation Kill 1" oder "Zur See 1 Die Bewährung")
      const cleanRawBase = String(rawName || parsed.cleanTitle || "").replace(/(?:\.(?:mp4|mkv|avi|m4v|ts|mov|webm|flv|mk3d))+$/i, "");
      const rawTailMatch = cleanRawBase.match(/(?:^|\s|[-_])(?:teil\s*|part\s*|ep\.?\s*)?0*(\d{1,2})\s*$/i);
      const rawMidMatch = !rawTailMatch ? cleanRawBase.match(/^(.{2,}?)\s+(?:[-–]\s*)?(?:teil\s+|part\s+|ep\.?\s*|folge\s+)?0*(\d{1,2})\s+(?:[-–:]\s*)?(.{3,})$/i) : null;
      if (rawTailMatch) {
        const tailNum = parseInt(rawTailMatch[1], 10);
        if (tailNum >= 1 && tailNum <= 99) {
          parsed.season = parsed.season ?? 1;
          parsed.episode = tailNum;
        }
      } else if (rawMidMatch) {
        const midNum = parseInt(rawMidMatch[2], 10);
        if (midNum >= 1 && midNum <= 99) {
          parsed.season = parsed.season ?? 1;
          parsed.episode = midNum;
          if (!parsed.episodeTitle && rawMidMatch[3]) parsed.episodeTitle = rawMidMatch[3].trim();
        }
      }
    }

    if (resolvedTypeCode === "s") {
      // WEICHE -> TMDb TV-API + Multi-API Fallback (OMDb -> Apple iTunes DE -> TVMaze -> AniList -> Jikan -> Wikidata -> MediaWiki)
      const preExistingSeries = targetId ? await getSeriesFromD1(env, targetId) : null;
      let seriesDetails = targetId ? (preExistingSeries || await fetchSeriesDetails(env, targetId)) : null;

      // KEIN DB-EINTRAG OHNE ECHTES VIDEO:
      // Eine Serie darf erst in dem Moment in D1 (`series` / `series_seasons`) angelegt werden, wenn mindestens
      // eine gültige Videodatei (`fileId` mit Video) erfolgreich einer Episode zugeordnet wurde!
      const hasValidSeriesVideoFile = Boolean(
        effectiveFileMeta &&
        effectiveFileMeta.fileId &&
        scoreTelegramFileIdValidity(effectiveFileMeta.fileId) > 0
      );

      // Falls eine synthetische Fallback-ID (>= 8000000, z. B. MediaWiki / Wikidata / TVMaze / AniList) bestätigt oder zugewiesen wurde,
      // zunächst im RAM-Cache aufbauen und erst nach gültiger Video-Zuordnung in D1 persistieren!
      if (!seriesDetails && options?.candidateMeta && options.candidateMeta.title && Number(targetId) >= 8000000) {
        metadataSource = options.candidateMeta.source || "Fallback";
        const fb = { ...options.candidateMeta, id: Number(targetId), typeCode: "s" };
        seriesDetails = {
          id: Number(fb.id),
          title: fb.title || "Unbekannt",
          releaseDate: fb.releaseDate || (fb.year && fb.year !== "k.A." ? `${fb.year}-01-01` : "Keine Angabe"),
          fsk: "FSK Keine Angabe",
          statusText: fb.statusText || "Unbekannt",
          vote_average: Number(fb.vote_average || 0),
          runtime: fb.runtime || "Keine Angabe",
          country: fb.country || "k.A.",
          genres: fb.genres || "Serie",
          directors: fb.directors || "Keine Angabe",
          casts: fb.casts || "Keine Angabe",
          overview: fb.overview || "Keine Beschreibung verfügbar.",
          poster_path: null,
          external_poster_url: fb.poster || fb.external_poster_url || "",
          backdrop_path: null,
          numberOfSeasons: 1,
          numberOfEpisodes: 0,
          seasons: [{ season_number: 1, name: "Staffel 1", episode_count: 0, air_date: "" }],
          sourceFallback: fb.source || "Fallback"
        };
        setCachedTmdb(`tv_${seriesDetails.id}`, seriesDetails);
      }

      if (!seriesDetails && (!explicitTmdbId || Number(explicitTmdbId) >= 8000000) && !options?._fallbackAlreadyChecked && hasSubrequestBudget(16)) {
        const fbHit = await fetchMultiApiFallbackCascade(env, parsed, "s", {
          fallbackMode: options?.fallbackMode || (options?.speedProfile === "free_turbo" ? "smart_emergency" : "deep")
        });
        if (fbHit && fbHit.id) {
          targetId = Number(explicitTmdbId) >= 8000000 ? Number(explicitTmdbId) : Number(fbHit.id);
          bestConfidence = Math.max(bestConfidence, fbHit.confidence || 76);
          metadataSource = fbHit.source || "Fallback";
          if (targetId < 8000000) {
            seriesDetails = await fetchSeriesDetails(env, targetId);
          }
          if (!seriesDetails) {
            seriesDetails = {
              id: Number(targetId),
              title: fbHit.title || "Unbekannt",
              releaseDate: fbHit.releaseDate || (fbHit.year && fbHit.year !== "k.A." ? `${fbHit.year}-01-01` : "Keine Angabe"),
              fsk: fbHit.fsk || "FSK Keine Angabe",
              statusText: fbHit.statusText || "Unbekannt",
              vote_average: Number(fbHit.vote_average || 0),
              runtime: fbHit.runtime || "Keine Angabe",
              country: fbHit.country || "k.A.",
              genres: fbHit.genres || "Serie",
              directors: fbHit.directors || "Keine Angabe",
              casts: fbHit.casts || "Keine Angabe",
              overview: fbHit.overview || "Keine Beschreibung verfügbar.",
              poster_path: null,
              external_poster_url: fbHit.poster || fbHit.external_poster_url || "",
              backdrop_path: null,
              numberOfSeasons: Number(fbHit.numberOfSeasons || fbHit.seasons?.length || 1),
              numberOfEpisodes: Number(fbHit.numberOfEpisodes || 0),
              seasons: Array.isArray(fbHit.seasons) && fbHit.seasons.length > 0
                ? fbHit.seasons
                : [{ season_number: 1, name: "Staffel 1", episode_count: 0, air_date: "" }],
              sourceFallback: targetId >= 8000000 ? (fbHit.source || "Fallback") : null
            };
            setCachedTmdb(`tv_${seriesDetails.id}`, seriesDetails);
          }
        }
      }

      if (!seriesDetails && (!explicitTmdbId || Number(explicitTmdbId) >= 8000000) && !options?._fallbackAlreadyChecked && hasSubrequestBudget(16)) {
        const maze = await fetchTvMazeSeriesFallback(searchTitle, parsed.year || "");
        if (maze && maze.tvmazeId) {
          targetId = Number(explicitTmdbId) >= 8000000 ? Number(explicitTmdbId) : (200000000 + (Number(maze.tvmazeId) % 99999999));
          bestConfidence = 68;
          metadataSource = "TVMaze";
          seriesDetails = {
            id: targetId,
            title: maze.title,
            releaseDate: maze.releaseDate || "Keine Angabe",
            fsk: "FSK Keine Angabe",
            statusText: maze.statusText || "Unbekannt",
            vote_average: maze.vote_average || 0,
            runtime: maze.runtime || "Keine Angabe",
            country: "k.A.",
            genres: maze.genres || "Serie",
            directors: "Keine Angabe",
            casts: maze.casts || "Keine Angabe",
            overview: maze.overview || "Keine Beschreibung verfügbar.",
            poster_path: null,
            external_poster_url: maze.imageOriginal || "",
            backdrop_path: null,
            numberOfSeasons: maze.seasons?.length || 1,
            numberOfEpisodes: maze.episodes?.length || 0,
            seasons: maze.seasons || [],
            sourceFallback: "TVMaze"
          };
          setCachedTmdb(`tv_${targetId}`, seriesDetails);
        }
      }

      if (!seriesDetails) {
        const hitSubreqLimit = Boolean(isSubrequestBudgetExhausted() || !hasSubrequestBudget(34));
        // Nur dann negativ cachen, wenn noch genügend Subrequest-Budget vorhanden war (kein Abbruch mitten in der Kaskade!)
        if (!hitSubreqLimit && typeof saveTitleResolutionCacheToD1 === "function") {
          await saveTitleResolutionCacheToD1(env, parsed, "s", {
            notFound: true,
            reviewReasonCode: "TMDB_NOT_FOUND",
            candidates: (candidates || []).slice(0, 5)
          });
        }
        return options?.returnUnmatched
          ? { ok: false, unmatched: true, abortedDueToSubrequestBudget: hitSubreqLimit, ingestStatus: "failed", reviewReasonCode: "TMDB_NOT_FOUND", confidence: bestConfidence, rawInput: rawName, parsed, candidates }
          : null;
      }

      // DUPLIKAT-SPERRE FÜR SERIEN:
      // Falls eine synthetische Fallback-ID (>= 8000000) aufgelöst wurde, prüfe zuerst, ob in D1 bereits eine offizielle TMDb-Serie (< 8000000)
      // mit demselben Titel existiert (verhindert doppelte Karten wie bei "Generation Kill"!), oder ob TMDb die Serie unter dem kanonischen Titel kennt!
      if (Number(seriesDetails.id) >= 8000000 && !options?.confirmManualWithoutTmdb) {
        try {
          const normTargetSeriesTitle = normalizeCompareString(seriesDetails.title || parsed.cleanTitle || searchTitle);
          const catalogMap = typeof ensureLocalD1CatalogTitleMapLoaded === "function"
            ? await ensureLocalD1CatalogTitleMapLoaded(env)
            : null;
          const matchedExisting = catalogMap instanceof Map ? catalogMap.get(`s_${normTargetSeriesTitle}_any`) : null;
          if (matchedExisting && matchedExisting.tmdbId && Number(matchedExisting.tmdbId) < 8000000) {
            const upgradedDetails = await fetchSeriesDetails(env, Number(matchedExisting.tmdbId));
            if (upgradedDetails && upgradedDetails.id) {
              targetId = Number(upgradedDetails.id);
              seriesDetails = upgradedDetails;
              metadataSource = "TMDb";
            }
          }
          if (Number(seriesDetails.id) >= 8000000 && hasTmdbCredentials(env) && normalizeCompareString(seriesDetails.title) !== normalizeCompareString(searchTitle)) {
            const qTitle = String(seriesDetails.title || "").trim();
            const tvRes = await cachedExternalFetchJson(
              `https://api.themoviedb.org/3/search/tv?query=${encodeURIComponent(qTitle)}&language=de-DE&page=1`,
              { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } }
            );
            const bestTv = (tvRes?.results || []).find(r => {
              const nt = normalizeCompareString(r.name || "");
              const no = normalizeCompareString(r.original_name || "");
              return nt === normTargetSeriesTitle || no === normTargetSeriesTitle;
            }) || tvRes?.results?.[0];
            if (bestTv && bestTv.id) {
              const upgradedDetails = await fetchSeriesDetails(env, Number(bestTv.id));
              if (upgradedDetails && upgradedDetails.id) {
                targetId = Number(upgradedDetails.id);
                seriesDetails = upgradedDetails;
                metadataSource = "TMDb";
              }
            }
          }
        } catch (e) {}
      }

      // Universellen Serien-Titel-Cache befüllen (RAM + D1 entity_cache, inkl. Fallback-Serien >= 8000000!),
      // damit alle weiteren Episoden dieser Serie garantiert 0 externe Such-Requests benötigen!
      if (seriesDetails?.id && typeof saveTitleResolutionCacheToD1 === "function") {
        await saveTitleResolutionCacheToD1(env, parsed, "s", {
          tmdbId: Number(seriesDetails.id),
          typeCode: "s",
          title: seriesDetails.title,
          confidence: Math.max(bestConfidence, 85),
          source: metadataSource || "TMDb",
          details: Number(seriesDetails.id) >= 8000000 ? seriesDetails : null,
          candidates: (candidates || []).slice(0, 5)
        });
      }

      // MODUL 2.2: Bonus- & Special-Clips bekommen season = 0 (Specials) und überschreiben niemals reguläre Folgen!
      const isBonusClip = Boolean(parsed.isBonus || parsed.season === 0 || (typeof rawEntry === "object" && rawEntry?.isBonus));
      const seasonNum = isBonusClip ? 0 : (parsed.season || 1);
      const epNum = parsed.episode || 1;
      const epEndNum = (!isBonusClip && parsed.episodeEnd && parsed.episodeEnd >= epNum && parsed.episodeEnd <= epNum + 6)
        ? Number(parsed.episodeEnd)
        : epNum;

      let seasonData = null;
      let epObj = null;
      let versionInfo = {
        isAlternativeOrder: false,
        versionType: 1,
        versionLabel: "Originalfassung",
        detectedRuntimeMin: durationSec ? Math.round(durationSec / 60) : null
      };

      // Serien-Versions-Erkennung via TMDb episode_groups (1x pro Serie+Staffel cachen statt bei jeder einzelnen Episode neu auszuführen!):
      if (seriesDetails.id < 8000000) {
        const verCacheKey = `series_ver_resolved_${seriesDetails.id}_${seasonNum}`;
        const cachedVer = memoryFallback.get(verCacheKey);
        const stdSeasonMeta = (seriesDetails.seasons || []).find(s => Number(s?.season_number) === Number(seasonNum));
        const epExceedsStdSeason = Boolean(stdSeasonMeta && Number(stdSeasonMeta.episode_count || 0) > 0 && epNum > Number(stdSeasonMeta.episode_count));
        if (cachedVer && !epExceedsStdSeason) {
          if (cachedVer.versionInfo) versionInfo = cachedVer.versionInfo;
          seasonData = getCachedTmdb(`tv_season_${seriesDetails.id}_${seasonNum}`);
        } else {
          try {
            const resolvedVer = await resolveSeriesVersionOnTMDb(
              seriesDetails.id,
              { season: seasonNum, episode: epNum, durationSec },
              env
            );
            if (resolvedVer) {
              if (resolvedVer.versionInfo) versionInfo = resolvedVer.versionInfo;
              if (resolvedVer.episode) {
                epObj = resolvedVer.episode;
              }
              if (resolvedVer.versionInfo?.isAlternativeOrder && resolvedVer.series?.seasons) {
                seriesDetails.seasons = resolvedVer.series.seasons;
                seriesDetails.numberOfSeasons = resolvedVer.series.number_of_seasons || resolvedVer.series.seasons.length;
                seriesDetails.numberOfEpisodes = resolvedVer.series.number_of_episodes || resolvedVer.series.seasons.reduce((sum, s) => sum + Number(s.episode_count || 0), 0);
                seriesDetails.number_of_seasons = seriesDetails.numberOfSeasons;
                seriesDetails.number_of_episodes = seriesDetails.numberOfEpisodes;
                seriesDetails.versionInfo = resolvedVer.versionInfo;
                setCachedTmdb(`tv_${seriesDetails.id}`, seriesDetails);

                const groupSavedKey = `d1_group_seasons_saved_${seriesDetails.id}_${resolvedVer.versionInfo.groupId || "alt"}`;
                const alreadySavedGroupSeasons = Boolean(memoryFallback.get(groupSavedKey));
                if (!alreadySavedGroupSeasons && (hasValidSeriesVideoFile || preExistingSeries)) {
                  await saveSeriesToD1(env, seriesDetails);
                }

                if (Array.isArray(resolvedVer.series._normalizedGroupSeasons)) {
                  for (const gSeason of resolvedVer.series._normalizedGroupSeasons) {
                    const gNum = gSeason.season_number != null ? Number(gSeason.season_number) : 1;
                    const normalizedSeasonObj = {
                      id: gSeason.id || `${seriesDetails.id}_${gNum}`,
                      season_number: gNum,
                      name: gSeason.name || `Staffel ${gNum}`,
                      seasonEpisodeCount: gSeason.episode_count,
                      isEpisodeGroup: true,
                      versionLabel: resolvedVer.versionInfo.versionLabel,
                      episodes: (gSeason.episodes || []).map(ep => ({
                        id: ep.id,
                        episode_number: ep.episode_number,
                        season_number: gNum,
                        name: ep.name || `Folge ${ep.episode_number}`,
                        air_date: ep.air_date || "",
                        runtime: ep.runtime ? `${ep.runtime} Min.` : "",
                        vote_average: ep.vote_average || 0,
                        overview: ep.overview || ""
                      }))
                    };
                    setCachedTmdb(`tv_season_${seriesDetails.id}_${gNum}`, normalizedSeasonObj);
                    if (!alreadySavedGroupSeasons && (hasValidSeriesVideoFile || preExistingSeries)) {
                      await saveSeasonToD1(env, seriesDetails.id, gNum, normalizedSeasonObj);
                    }
                    if (gNum === Number(seasonNum)) {
                      seasonData = normalizedSeasonObj;
                    }
                  }
                  if (hasValidSeriesVideoFile || preExistingSeries) {
                    memoryFallback.set(groupSavedKey, true);
                  }
                }
              }
              memoryFallback.set(verCacheKey, { versionInfo });
            }
          } catch (verErr) {}
        }
      }

      if (!seasonData && seriesDetails.id < 8000000) {
        seasonData = await fetchSeasonDetails(env, seriesDetails.id, seasonNum);
      }
      if (!epObj && seasonData?.episodes) {
        epObj = seasonData.episodes.find(e => Number(e.episode_number) === Number(epNum)) || null;
      }

      if (!epObj) {
        epObj = {
          episode_number: epNum,
          season_number: seasonNum,
          name: parsed.episodeTitle || `Folge ${epNum}`
        };
      }

      const curVerLabel = String(versionInfo?.versionLabel || "Originalfassung");
      let ingestStatus = "added";
      let savedAtLeastOneEpisodeVideo = false;
      if (hasValidSeriesVideoFile) {
        // Speichere Einzelfolgen sowie Doppelfolgen (z. B. ALF S01E16-E17) per Smart-UPSERT in D1.
        // NUR wenn in D1 bereits exakt dieselbe file_id UND message_id vorliegt, gilt es als Duplikat (SKIPPED_DUPLICATE).
        // Leere Slots oder abweichende/bessere Dateien werden per UPSERT aktualisiert; andere Qualitäten (720p/1080p/4K) bleiben parallel wählbar!
        const activeSeasonMaxEps = Number(versionInfo?.seasonEpisodeCount || seasonData?.seasonEpisodeCount || 0);
        let allExactDupes = true;
        let anyMergedQuality = false;
        let anyUpdated = false;
        for (let curEp = epNum; curEp <= epEndNum; curEp++) {
          // Verhindere das Anlegen von Folgen oberhalb der aktiven Gewinner-Gruppe (z. B. > 13 bei Haus des Geldes S01)
          if (FORCE_EPISODE_GROUP_SERIES.has(Number(seriesDetails.id)) && activeSeasonMaxEps > 0 && curEp > activeSeasonMaxEps) {
            continue;
          }
          const curEpObj = (seasonData?.episodes || []).find(e => Number(e.episode_number) === Number(curEp));
          const resolvedEpTitle = (curEp === epNum && epObj?.name && !/^Episode\s+\d+$/i.test(epObj.name))
            ? epObj.name
            : ((curEpObj && curEpObj.name && !/^Episode\s+\d+$/i.test(curEpObj.name))
                ? curEpObj.name
                : (parsed.episodeTitle || epObj.name || `Folge ${curEp}`));
          const combinedTags = [
            parsed.tags || "",
            curVerLabel !== "Originalfassung" ? curVerLabel : (versionInfo?.isAlternativeOrder ? curVerLabel : "")
          ].filter(Boolean).join(" · ");
          const saveEpRes = await saveEpisodeFileToD1(env, seriesDetails.id, seasonNum, curEp, {
            ...effectiveFileMeta,
            quality: parsed.quality,
            codec: parsed.codec,
            part: parsed.part,
            partNumber: parsed.partNumber || parsed.partInfo?.partNumber || 1,
            editionLabel: parsed.editionLabel || (Array.isArray(parsed.editions) && parsed.editions[0] ? parsed.editions[0] : null),
            isBonus: isBonusClip,
            durationSec,
            width: typeof rawEntry === "object" && rawEntry?.width ? Number(rawEntry.width) : null,
            height: typeof rawEntry === "object" && rawEntry?.height ? Number(rawEntry.height) : null,
            tags: combinedTags,
            versionLabel: curVerLabel,
            episodeTitle: resolvedEpTitle
          });
          if (saveEpRes && typeof saveEpRes === "object") {
            if (saveEpRes.skippedPrerelease) {
              ingestStatus = "skipped_prerelease";
              allExactDupes = false;
            } else {
              savedAtLeastOneEpisodeVideo = true;
              if (!saveEpRes.isExactDuplicate) allExactDupes = false;
              if (saveEpRes.isMergedQuality) anyMergedQuality = true;
              if (saveEpRes.isUpdated) anyUpdated = true;
              if (saveEpRes.replacedPrereleaseCount > 0) ingestStatus = "replaced_prerelease";
            }
          } else if (saveEpRes) {
            savedAtLeastOneEpisodeVideo = true;
            allExactDupes = false;
          }
        }
        if (ingestStatus !== "skipped_prerelease" && ingestStatus !== "replaced_prerelease") {
          if (savedAtLeastOneEpisodeVideo && allExactDupes) {
            ingestStatus = "duplicate";
          } else if (anyMergedQuality) {
            ingestStatus = "merged_quality";
          } else if (anyUpdated) {
            ingestStatus = "updated";
          } else {
            ingestStatus = "added";
          }
        }
      }

      if (!seriesDetails.poster_path && !seriesDetails.external_poster_url && candidates[0]?.poster) {
        seriesDetails.external_poster_url = candidates[0].poster;
      }
      if (options?.manualOverride || (typeof rawEntry === "object" && (rawEntry?.manualOverride || rawEntry?.manualTitle))) {
        seriesDetails.manualOverride = true;
      }

      // Erst JETZT (wenn mindestens ein gültiges Episoden-Video gespeichert wurde oder die Serie bereits mit Episoden existiert oder manuell bestätigt wurde) in D1 `series` schreiben!
      if (savedAtLeastOneEpisodeVideo || preExistingSeries || options?.allowCreateWithoutVideoFile) {
        await saveSeriesToD1(env, seriesDetails);
      }

      const rawYear = String(seriesDetails.releaseDate || "").split("-")[0] || (parsed.year ? String(parsed.year) : "k.A.");
      const tmdbYearNum = rawYear && /^\d{4}$/.test(rawYear) ? parseInt(rawYear, 10) : null;
      const yearDiff = (parsed.year && tmdbYearNum) ? Math.abs(parsed.year - tmdbYearNum) : 0;
      const isOngoingSeriesEpisodeYear = Boolean(
        parsed.isSeries &&
        parsed.year &&
        tmdbYearNum &&
        Number(parsed.year) >= tmdbYearNum &&
        (Number(parsed.year) - tmdbYearNum) <= 20 &&
        bestConfidence >= 80
      );
      const tmdbTitlesCombined = normalizeTitleForConfidence(`${seriesDetails.title || ""} ${seriesDetails.originalTitle || seriesDetails.original_name || ""}`);
      const queryTitleNorm = normalizeTitleForConfidence(parsed.cleanTitle || "");
      const isExactSeriesTitleMatch = Boolean(
        queryTitleNorm && (
          normalizeTitleForConfidence(seriesDetails.title || "") === queryTitleNorm ||
          normalizeTitleForConfidence(seriesDetails.originalTitle || seriesDetails.original_name || "") === queryTitleNorm
        )
      );
      const maxAllowedSeriesYearDiff = isExactSeriesTitleMatch ? 3 : 2;
      const trailingSeqMatch = String(parsed.cleanTitle || "").match(/\b([2-9])\s*$/);
      const seqNum = trailingSeqMatch ? trailingSeqMatch[1] : null;
      const sequelMismatch = Boolean(seqNum && !tmdbTitlesCombined.includes(seqNum) && yearDiff >= 1 && bestConfidence < 88);
      // "Little Britain" Staffel 4 & "The Walking Dead" S01E08 Fix:
      // Prüfe sowohl die Gesamtzahl der Staffeln als auch die Episodenanzahl der gewählten Staffel gegen TMDb!
      const maxTmdbSeasons = Number(
        seriesDetails.numberOfSeasons ||
        seriesDetails.number_of_seasons ||
        (Array.isArray(seriesDetails.seasons) ? seriesDetails.seasons.filter(s => Number(s?.season_number) > 0).length : 0) ||
        0
      );
      const officialSeasonEpCount = Number(
        seasonData?.episodes?.length ||
        seasonData?.seasonEpisodeCount ||
        (Array.isArray(seriesDetails.seasons) ? seriesDetails.seasons.find(s => Number(s?.season_number) === Number(seasonNum))?.episode_count : 0) ||
        0
      );
      const episodeExceedsOfficialSeason = Boolean(
        !explicitTmdbId &&
        !isBonusClip &&
        officialSeasonEpCount > 0 &&
        epNum > officialSeasonEpCount &&
        Number(seriesDetails.id) < 8000000
      );
      const seasonOverflowConflict = Boolean(
        (!explicitTmdbId && maxTmdbSeasons > 0 && seasonNum > maxTmdbSeasons && Number(seriesDetails.id) < 8000000) ||
        episodeExceedsOfficialSeason
      );
      const contextError = Boolean(!explicitTmdbId && !isOngoingSeriesEpisodeYear && (yearDiff > maxAllowedSeriesYearDiff || (yearDiff >= maxAllowedSeriesYearDiff && bestConfidence < 88) || sequelMismatch || seasonOverflowConflict));
      const isUncertain = Boolean(contextError || (!explicitTmdbId && bestConfidence < 74));
      const reviewReasonCode = contextError
        ? (seasonOverflowConflict
            ? "SEASON_CONFLICT"
            : (yearDiff > maxAllowedSeriesYearDiff || (yearDiff >= maxAllowedSeriesYearDiff && bestConfidence < 88))
              ? "YEAR_CONFLICT"
              : sequelMismatch
                ? "SEQUEL_CONFLICT"
                : "PARSER_AMBIGUITY")
        : (isUncertain ? "PARSER_AMBIGUITY" : null);
      const errorReason = contextError
        ? (seasonOverflowConflict
            ? (episodeExceedsOfficialSeason
                ? `Staffel-/Episoden-Konflikt: Datei nennt S${String(seasonNum).padStart(2, "0")}E${String(epNum).padStart(2, "0")} von "${parsed.cleanTitle}", aber Staffel ${seasonNum} von "${seriesDetails.title}" hat auf TMDb nur ${officialSeasonEpCount} Folge(n).`
                : `Staffel-Konflikt: Datei verlangt Staffel ${seasonNum} von "${parsed.cleanTitle}", aber TMDb-Treffer "${seriesDetails.title}" (${tmdbYearNum || "?"}) hat nur ${maxTmdbSeasons} Staffel(n). Bitte im Konflikt-Tab die richtige TMDb-ID zuweisen!`)
            : yearDiff > maxAllowedSeriesYearDiff
              ? `Jahres-Konflikt: Datei/Post nennt Jahr ${parsed.year}, aber TMDb-Treffer "${seriesDetails.title}" ist von ${tmdbYearNum || "?"} (${yearDiff} Jahre Abweichung).`
              : sequelMismatch
                ? `Fortsetzungs-/Teil-Konflikt: Dateiname nennt "${parsed.cleanTitle}" (Teil ${seqNum}), weicht aber vom TMDb-Titel "${seriesDetails.title}" (${tmdbYearNum || "?"}) ab.`
                : `Kontext-Konflikt: Post nennt "${parsed.cleanTitle}" (${parsed.year || "ohne Jahr"}), aber TMDb-Treffer ist "${seriesDetails.title}" (${tmdbYearNum || "?"}). Bitte manuell prüfen!`)
        : (isUncertain
            ? `Niedrige Treffer-Sicherheit (${bestConfidence}% Match): "${parsed.cleanTitle}" wurde vorläufig "${seriesDetails.title}" (${rawYear}) zugeordnet – bitte kurz prüfen oder bestätigen.`
            : null);

      // Wenn status: "CONFLICT_?" ausgelöst wird, bleibt der Treffer in der DB (mit needsReview: true) und landet automatisch im Dashboard-Tab [ 🚨 Meldungen / Konflikte ]
      if (contextError && typeof createMediaReportInD1 === "function") {
        await createMediaReportInD1(env, {
          reporterTelegramId: "system_import",
          reporterUsername: "Auto-Konflikt-Schutz",
          typeCode: "s",
          tmdbId: seriesDetails.id,
          title: `${seriesDetails.title} (S${String(seasonNum).padStart(2, "0")}E${String(epNum).padStart(2, "0")})`,
          seasonNumber: seasonNum,
          episodeNumber: epNum,
          telegramFileId: effectiveFileMeta?.fileId || "",
          reasonCode: reviewReasonCode || "wrong_tmdb",
          reasonLabel: `⚠️ Auto-Konflikt [${reviewReasonCode || "CONFLICT"}]`,
          note: `${errorReason} [Datei: ${rawName || parsed.cleanTitle}]`
        }).catch(() => {});
      }

      const posterUrl = resolvePosterUrl(seriesDetails.poster_path, "w185", seriesDetails.external_poster_url || candidates[0]?.poster || "");
      const finalEpTitle = (epObj.name && !/^Episode\s+\d+$/i.test(epObj.name))
        ? epObj.name
        : (parsed.episodeTitle || epObj.name || `Folge ${epNum}`);

      return {
        ok: true,
        status: contextError ? "CONFLICT" : "ok",
        needsReview: Boolean(contextError),
        contextError,
        reviewReasonCode,
        errorReason,
        typeCode: "s",
        tmdbId: seriesDetails.id,
        cleanTitle: seriesDetails.title,
        parsedTitle: parserCleanedSearchTitle || parsed.cleanTitle || seriesDetails.title,
        matchedTitle: seriesDetails.title,
        year: rawYear,
        poster: posterUrl,
        episodeTitle: finalEpTitle,
        season: seasonNum,
        episode: epNum,
        episodeEnd: epEndNum > epNum ? epEndNum : null,
        isBonus: isBonusClip,
        versionInfo,
        versionLabel: versionInfo?.versionLabel || "Original- / Standardfassung",
        quality: parsed.quality,
        codec: parsed.codec,
        part: parsed.part,
        partNumber: parsed.partNumber || parsed.partInfo?.partNumber || 1,
        partInfo: parsed.partInfo || null,
        editionLabel: parsed.editionLabel || null,
        editions: parsed.editions || [],
        tags: parsed.tags || "",
        languages: parsed.languages || ["de"],
        sourceUsed: parsed.sourceUsed || "file_name",
        metadataSource: seriesDetails.sourceFallback || metadataSource,
        fileSize: effectiveFileMeta?.fileSize || parsed.parsedFileSize || null,
        details: seriesDetails,
        fileMeta: effectiveFileMeta,
        hasValidVideoFile: Boolean(savedAtLeastOneEpisodeVideo),
        rawInput: rawName,
        ingestStatus,
        isUncertain,
        confidence: contextError ? Math.min(bestConfidence, 55) : bestConfidence,
        candidates
      };
    } else {
      // WEICHE -> TMDb Movie-API + Multi-API Fallback (OMDb -> Apple iTunes DE -> AniList -> Jikan -> Wikidata -> MediaWiki)
      let movieDetails = targetId ? await fetchMovieDetails(env, targetId) : null;
      const preExistingMovie = targetId ? await getMovieFromD1(env, targetId) : null;

      if (!movieDetails && options?.candidateMeta && options.candidateMeta.title && Number(targetId) >= 8000000) {
        metadataSource = options.candidateMeta.source || "Fallback";
        movieDetails = await saveFallbackHitToD1AndCache(env, {
          ...options.candidateMeta,
          id: Number(targetId),
          typeCode: "m"
        });
      }

      // Harter Jahres-Schutz ("Rotkäppchen (1954)" vs. "Die Rotkäppchen-Verschwörung (2005)"):
      // Wenn movieDetails aus einem falschen Jahrzehnt stammt (> 2 Jahre Abweichung zu parsed.year),
      // prüfe zuerst die Multi-API-Fallback-Kaskade (OMDb / Wikidata / Wikipedia DE) auf einen Treffer im richtigen Jahr!
      const prelimMovieYearStr = String(movieDetails?.releaseDate || "").split("-")[0];
      const prelimMovieYear = /^\d{4}$/.test(prelimMovieYearStr) ? parseInt(prelimMovieYearStr, 10) : null;
      const prelimYearMismatch = Boolean(!explicitTmdbId && parsed.year && prelimMovieYear && Math.abs(Number(parsed.year) - prelimMovieYear) > 2);

      if ((!movieDetails || prelimYearMismatch) && (!explicitTmdbId || Number(explicitTmdbId) >= 8000000) && (!options?._fallbackAlreadyChecked || prelimYearMismatch) && hasSubrequestBudget(16)) {
        const fbQueryParsed = (/(?:ae|oe|ue)/i.test(parsed.cleanTitle || "") && !/[äöüß]/i.test(parsed.cleanTitle || ""))
          ? {
              ...parsed,
              cleanTitle: String(parsed.cleanTitle)
                .replace(/ae/g, "ä").replace(/oe/g, "ö").replace(/ue/g, "ü")
                .replace(/Ae/g, "Ä").replace(/Oe/g, "Ö").replace(/Ue/g, "Ü")
            }
          : parsed;
        const fbHit = await fetchMultiApiFallbackCascade(env, fbQueryParsed, "m", {
          fallbackMode: options?.fallbackMode || (options?.speedProfile === "free_turbo" ? "smart_emergency" : "deep")
        });
        const fbYear = fbHit?.year && /^\d{4}$/.test(String(fbHit.year)) ? parseInt(String(fbHit.year), 10) : null;
        const fbMatchesTargetYear = Boolean(!parsed.year || (fbYear && Math.abs(Number(parsed.year) - fbYear) <= 2));
        if (fbHit && fbHit.id && (!movieDetails || fbMatchesTargetYear)) {
          targetId = Number(explicitTmdbId) >= 8000000 ? Number(explicitTmdbId) : Number(fbHit.id);
          bestConfidence = Math.max(bestConfidence, fbHit.confidence || 82);
          metadataSource = fbHit.source || "Fallback";
          movieDetails = await saveFallbackHitToD1AndCache(env, { ...fbHit, id: targetId, typeCode: "m" });
        }
      }

      if (!movieDetails) {
        const hitSubreqLimit = Boolean(isSubrequestBudgetExhausted() || !hasSubrequestBudget(34));
        if (!hitSubreqLimit && typeof saveTitleResolutionCacheToD1 === "function") {
          await saveTitleResolutionCacheToD1(env, parsed, "m", {
            notFound: true,
            reviewReasonCode: "TMDB_NOT_FOUND",
            candidates: (candidates || []).slice(0, 5)
          });
        }
        return options?.returnUnmatched
          ? { ok: false, unmatched: true, abortedDueToSubrequestBudget: hitSubreqLimit, ingestStatus: "failed", reviewReasonCode: "TMDB_NOT_FOUND", confidence: bestConfidence, rawInput: rawName, parsed, candidates }
          : null;
      }

      if (movieDetails?.id && typeof saveTitleResolutionCacheToD1 === "function") {
        await saveTitleResolutionCacheToD1(env, parsed, "m", {
          tmdbId: Number(movieDetails.id),
          typeCode: "m",
          title: movieDetails.title,
          confidence: Math.max(bestConfidence, 85),
          source: metadataSource || "TMDb",
          details: Number(movieDetails.id) >= 8000000 ? movieDetails : null,
          candidates: (candidates || []).slice(0, 5)
        });
      }

      const hasValidMovieVideoFile = Boolean(
        effectiveFileMeta &&
        effectiveFileMeta.fileId &&
        scoreTelegramFileIdValidity(effectiveFileMeta.fileId) > 0
      );

      let ingestStatus = "added";
      let savedMovieVideo = false;
      if (hasValidMovieVideoFile) {
        const saveMovRes = await saveMovieFileToD1(env, movieDetails.id, {
          ...effectiveFileMeta,
          quality: parsed.quality,
          codec: parsed.codec,
          part: parsed.part,
          partNumber: parsed.partNumber || parsed.partInfo?.partNumber || 1,
          editionLabel: parsed.editionLabel || (Array.isArray(parsed.editions) && parsed.editions[0] ? parsed.editions[0] : null),
          isBonus: Boolean(parsed.isBonus),
          durationSec,
          width: typeof rawEntry === "object" && rawEntry?.width ? Number(rawEntry.width) : null,
          height: typeof rawEntry === "object" && rawEntry?.height ? Number(rawEntry.height) : null,
          tags: parsed.tags || ""
        });
        if (saveMovRes && typeof saveMovRes === "object") {
          if (saveMovRes.skippedPrerelease) {
            ingestStatus = "skipped_prerelease";
          } else {
            savedMovieVideo = true;
            if (saveMovRes.replacedPrereleaseCount > 0) ingestStatus = "replaced_prerelease";
            else if (saveMovRes.isExactDuplicate) ingestStatus = "duplicate";
            else if (saveMovRes.isMergedQuality) ingestStatus = "merged_quality";
            else if (saveMovRes.isUpdated) ingestStatus = "updated";
          }
        } else if (saveMovRes) {
          savedMovieVideo = true;
        }
      }

      if (!movieDetails.poster_path && !movieDetails.external_poster_url && candidates[0]?.poster) {
        movieDetails.external_poster_url = candidates[0].poster;
      }
      if (options?.manualOverride || (typeof rawEntry === "object" && (rawEntry?.manualOverride || rawEntry?.manualTitle))) {
        movieDetails.manualOverride = true;
      }

      // Kein leerer Film-Eintrag ohne gültige Videodatei in D1:
      // Speichere `movies` in D1 erst dann, wenn tatsächlich eine gültige Videodatei gespeichert wurde (oder bereits existiert oder manuell bestätigt wurde)!
      if (savedMovieVideo || preExistingMovie || options?.allowCreateWithoutVideoFile) {
        await saveMovieToD1(env, movieDetails);
      }

      const rawYear = String(movieDetails.releaseDate || "").split("-")[0] || (parsed.year ? String(parsed.year) : "k.A.");
      const tmdbYearNum = rawYear && /^\d{4}$/.test(rawYear) ? parseInt(rawYear, 10) : null;
      const yearDiff = (parsed.year && tmdbYearNum) ? Math.abs(parsed.year - tmdbYearNum) : 0;
      const trailingSeqMatch = String(parsed.cleanTitle || "").match(/\b([2-9])\s*$/);
      const seqNum = trailingSeqMatch ? trailingSeqMatch[1] : null;
      const tmdbTitlesCombined = normalizeTitleForConfidence(`${movieDetails.title || ""} ${movieDetails.originalTitle || movieDetails.original_title || ""}`);
      const queryMovieNorm = normalizeTitleForConfidence(parsed.cleanTitle || "");
      const querySubParts = String(parsed.cleanTitle || "").split(/\s*[-–—:]\s*/);
      const querySubNorm = querySubParts.length >= 2 ? normalizeTitleForConfidence(querySubParts.slice(1).join(" ")) : "";
      const movieDeSubParts = String(movieDetails.title || "").split(/\s*[-–—:]\s*/);
      const movieOrigSubParts = String(movieDetails.originalTitle || movieDetails.original_title || "").split(/\s*[-–—:]\s*/);
      const movieDeSubNorm = movieDeSubParts.length >= 2 ? normalizeTitleForConfidence(movieDeSubParts.slice(1).join(" ")) : "";
      const movieOrigSubNorm = movieOrigSubParts.length >= 2 ? normalizeTitleForConfidence(movieOrigSubParts.slice(1).join(" ")) : "";
      const isExactMovieOrSubtitleMatch = Boolean(
        (queryMovieNorm && (
          normalizeTitleForConfidence(movieDetails.title || "") === queryMovieNorm ||
          normalizeTitleForConfidence(movieDetails.originalTitle || movieDetails.original_title || "") === queryMovieNorm
        )) ||
        (querySubNorm && querySubNorm.length >= 4 && (
          querySubNorm === movieDeSubNorm ||
          querySubNorm === movieOrigSubNorm ||
          querySubNorm === normalizeTitleForConfidence(movieDetails.title || "") ||
          querySubNorm === normalizeTitleForConfidence(movieDetails.originalTitle || movieDetails.original_title || "")
        ))
      );
      // MODUL 5.1: Deaktiviere bei part_number > 1 (echter Datei-Split wie CD2 / Part 2 nach Jahr) oder exaktem Untertitel-Match ("Alien 2 - Die Rückkehr" <-> "Aliens - Die Rückkehr") den Sequel-Konflikt-Check!
      const effectivePartNum = Number(parsed.partNumber || parsed.partInfo?.partNumber || 1) || 1;
      const sequelMismatch = (effectivePartNum > 1 || parsed.partInfo?.isSplit || isExactMovieOrSubtitleMatch)
        ? false
        : Boolean(seqNum && !tmdbTitlesCombined.includes(seqNum) && !(seqNum === "7" && tmdbTitlesCombined.includes("3d")) && yearDiff >= 1 && bestConfidence < 88);
      // MODUL 6.2: Bei 100% Titel-/Untertitel-Match sind bis zu ±3 Jahre Abweichung erlaubt (kein YEAR_CONFLICT!)
      const maxAllowedMovieYearDiff = isExactMovieOrSubtitleMatch ? 3 : 2;
      const contextError = Boolean(!explicitTmdbId && (yearDiff > maxAllowedMovieYearDiff || (yearDiff >= maxAllowedMovieYearDiff && !isExactMovieOrSubtitleMatch && bestConfidence < 88) || sequelMismatch));
      const isUncertain = Boolean(contextError || (!explicitTmdbId && bestConfidence < 74));
      const reviewReasonCode = contextError
        ? ((yearDiff > maxAllowedMovieYearDiff || (yearDiff >= maxAllowedMovieYearDiff && !isExactMovieOrSubtitleMatch && bestConfidence < 88))
            ? "YEAR_CONFLICT"
            : sequelMismatch
              ? "SEQUEL_CONFLICT"
              : "PARSER_AMBIGUITY")
        : (isUncertain ? "PARSER_AMBIGUITY" : null);
      const errorReason = contextError
        ? (yearDiff > maxAllowedMovieYearDiff
            ? `Jahres-Konflikt: Datei/Post nennt Jahr ${parsed.year}, aber TMDb-Treffer "${movieDetails.title}" ist von ${tmdbYearNum || "?"} (${yearDiff} Jahre Abweichung). Bitte prüfen!`
            : sequelMismatch
              ? `Fortsetzungs-/Teil-Konflikt: Dateiname nennt "${parsed.cleanTitle}" (Teil ${seqNum}), weicht aber vom TMDb-Titel "${movieDetails.title}" (${tmdbYearNum || "?"}) ab.`
              : `Kontext-Konflikt: Post nennt "${parsed.cleanTitle}" (${parsed.year || "ohne Jahr"}), aber TMDb-Treffer ist "${movieDetails.title}" (${tmdbYearNum || "?"}). Bitte manuell prüfen!`)
        : (isUncertain
            ? `Niedrige Treffer-Sicherheit (${bestConfidence}% Match): "${parsed.cleanTitle}" wurde vorläufig "${movieDetails.title}" (${rawYear}) zugeordnet – bitte kurz prüfen oder bestätigen.`
            : null);

      if (contextError && typeof createMediaReportInD1 === "function") {
        await createMediaReportInD1(env, {
          reporterTelegramId: "system_import",
          reporterUsername: "Auto-Konflikt-Schutz",
          typeCode: "m",
          tmdbId: movieDetails.id,
          title: `${movieDetails.title} (${rawYear})`,
          seasonNumber: 0,
          episodeNumber: 0,
          telegramFileId: effectiveFileMeta?.fileId || "",
          reasonCode: reviewReasonCode || "wrong_tmdb",
          reasonLabel: `⚠️ Auto-Konflikt [${reviewReasonCode || "CONFLICT"}]`,
          note: `${errorReason} [Datei: ${rawName || parsed.cleanTitle}]`
        }).catch(() => {});
      }

      const posterUrl = resolvePosterUrl(movieDetails.poster_path, "w185", movieDetails.external_poster_url || candidates[0]?.poster || "");

      return {
        ok: true,
        status: contextError ? "CONFLICT" : "ok",
        needsReview: Boolean(contextError),
        contextError,
        reviewReasonCode,
        errorReason,
        typeCode: "m",
        tmdbId: movieDetails.id,
        cleanTitle: movieDetails.title,
        parsedTitle: parserCleanedSearchTitle || parsed.cleanTitle || movieDetails.title,
        matchedTitle: movieDetails.title,
        year: rawYear,
        poster: posterUrl,
        season: null,
        episode: null,
        quality: parsed.quality,
        codec: parsed.codec,
        part: parsed.part,
        partNumber: parsed.partNumber || parsed.partInfo?.partNumber || 1,
        partInfo: parsed.partInfo || null,
        editionLabel: parsed.editionLabel || null,
        editions: parsed.editions || [],
        tags: parsed.tags || "",
        languages: parsed.languages || ["de"],
        sourceUsed: parsed.sourceUsed || "file_name",
        metadataSource: movieDetails.sourceFallback || metadataSource,
        fileSize: effectiveFileMeta?.fileSize || parsed.parsedFileSize || null,
        details: movieDetails,
        fileMeta: effectiveFileMeta,
        hasValidVideoFile: Boolean(savedMovieVideo),
        rawInput: rawName,
        ingestStatus,
        isUncertain,
        confidence: contextError ? Math.min(bestConfidence, 55) : bestConfidence,
        candidates
      };
    }
  }

  // --- 4-Stufen JSON-Auto-Repair & Telegram Chat-Backup (result.json) Tiefen-Parser ---
  function repairAndParseBackupJson(rawText) {
    const repairNotes = [];
    let text = String(rawText || "").replace(/^\uFEFF/, "").replace(/\0/g, "").trim();
    if (!text) {
      return { ok: false, parsed: null, repaired: false, repairNotes: ["Datei ist leer"] };
    }

    // Stufe 1: Direktes JSON.parse
    try {
      return { ok: true, parsed: JSON.parse(text), repaired: false, repairNotes: [] };
    } catch (firstErr) {
      let cleaned = text;
      const firstBracket = cleaned.search(/[\{\[]/);
      const lastBrace = Math.max(cleaned.lastIndexOf("}"), cleaned.lastIndexOf("]"));
      if (firstBracket > 0 || (lastBrace !== -1 && lastBrace < cleaned.length - 1)) {
        cleaned = cleaned.slice(Math.max(0, firstBracket), lastBrace !== -1 ? lastBrace + 1 : cleaned.length);
        repairNotes.push("Überflüssiger Text vor/nach den JSON-Klammern entfernt");
      }
      const noTrailingCommas = cleaned.replace(/,\s*([\}\]])/g, "$1");
      if (noTrailingCommas !== cleaned) {
        repairNotes.push("Überzählige Kommas (Trailing Commas) korrigiert");
      }
      try {
        return { ok: true, parsed: JSON.parse(noTrailingCommas), repaired: true, repairNotes };
      } catch (e2) {}

      // Stufe 2: Multi-Block / Concatenated JSON Splitter
      const blocks = [];
      let depth = 0;
      let startIdx = -1;
      let inStr = false;
      let escNext = false;
      for (let i = 0; i < noTrailingCommas.length; i++) {
        const ch = noTrailingCommas[i];
        if (escNext) {
          escNext = false;
          continue;
        }
        if (ch === "\\" && inStr) {
          escNext = true;
          continue;
        }
        if (ch === '"') {
          inStr = !inStr;
          continue;
        }
        if (!inStr) {
          if (ch === "{" || ch === "[") {
            if (depth === 0) startIdx = i;
            depth++;
          } else if (ch === "}" || ch === "]") {
            depth--;
            if (depth === 0 && startIdx !== -1) {
              const blockStr = noTrailingCommas.slice(startIdx, i + 1);
              try {
                blocks.push(JSON.parse(blockStr));
              } catch (eb) {}
              startIdx = -1;
            } else if (depth < 0) {
              depth = 0;
              startIdx = -1;
            }
          }
        }
      }

      if (blocks.length > 0) {
        repairNotes.push(`Mehrteilige JSON-Blöcke (${blocks.length} Segmente) automatisch zusammengeführt`);
        if (blocks.length === 1) {
          return { ok: true, parsed: blocks[0], repaired: true, repairNotes };
        }
        const combinedMessages = [];
        const combinedItems = [];
        let combinedChatName = "";
        for (const blk of blocks) {
          if (Array.isArray(blk?.messages)) {
            if (!combinedChatName && (blk.name || blk.title)) combinedChatName = String(blk.name || blk.title);
            for (const m of blk.messages) combinedMessages.push(m);
          } else if (Array.isArray(blk?.chats?.list)) {
            for (const ch of blk.chats.list) {
              if (!combinedChatName && ch?.name) combinedChatName = String(ch.name);
              if (Array.isArray(ch?.messages)) {
                for (const m of ch.messages) combinedMessages.push(m);
              }
            }
          } else if (Array.isArray(blk)) {
            for (const item of blk) {
              if (item && (item.type === "message" || item.file_name || item.text || item.media_type)) {
                combinedMessages.push(item);
              } else {
                combinedItems.push(item);
              }
            }
          } else if (blk && typeof blk === "object") {
            if (blk.type === "message" || blk.file_name || (blk.id && blk.text)) {
              combinedMessages.push(blk);
            } else {
              combinedItems.push(blk);
            }
          }
        }
        if (combinedMessages.length > 0) {
          return {
            ok: true,
            parsed: { name: combinedChatName || "Telegram Export (Repariert)", messages: combinedMessages },
            repaired: true,
            repairNotes
          };
        }
        return { ok: true, parsed: combinedItems, repaired: true, repairNotes };
      }

      // Stufe 3: NDJSON / Zeilenweises JSON
      const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const lineObjs = [];
      for (const line of lines) {
        const cleanLine = line.replace(/,$/, "").trim();
        if ((cleanLine.startsWith("{") && cleanLine.endsWith("}")) || (cleanLine.startsWith("[") && cleanLine.endsWith("]"))) {
          try {
            const o = JSON.parse(cleanLine);
            if (Array.isArray(o)) lineObjs.push(...o);
            else lineObjs.push(o);
          } catch (el) {}
        }
      }
      if (lineObjs.length > 0) {
        repairNotes.push(`Zeilenweises JSON / NDJSON (${lineObjs.length} Zeilen) automatisch repariert`);
        const looksLikeTg = lineObjs.some(o => o && (o.type === "message" || o.file_name || o.media_type || o.text));
        return {
          ok: true,
          parsed: looksLikeTg ? { name: "Telegram Export (NDJSON)", messages: lineObjs } : lineObjs,
          repaired: true,
          repairNotes
        };
      }

      // Stufe 4: Notfall-Objekt-Scanner
      const nameMatch = text.match(/"name"\s*:\s*"([^"]+)"/);
      const recoveredChatName = nameMatch ? nameMatch[1] : "Repariertes Telegram-Backup";
      const recoveredMsgs = [];
      const msgRegex = /\{[^{}]*"(?:file_name|file|text|title|filename|media_type)"[^{}]*\}/g;
      let mMatch;
      while ((mMatch = msgRegex.exec(noTrailingCommas)) !== null) {
        try {
          recoveredMsgs.push(JSON.parse(mMatch[0]));
        } catch (em) {}
      }
      if (recoveredMsgs.length > 0) {
        repairNotes.push(`Beschädigte JSON-Struktur repariert (${recoveredMsgs.length} Nachrichten rekonstruiert)`);
        return {
          ok: true,
          parsed: { name: recoveredChatName, messages: recoveredMsgs },
          repaired: true,
          repairNotes
        };
      }

      return { ok: false, parsed: null, repaired: false, repairNotes: [firstErr.message] };
    }
  }

  function flattenTelegramExportText(textField) {
    if (!textField) return "";
    if (typeof textField === "string") return textField.trim();
    if (Array.isArray(textField)) {
      return textField
        .map(part => {
          if (typeof part === "string") return part;
          if (part && typeof part.text === "string") return part.text;
          return "";
        })
        .join("")
        .trim();
    }
    return "";
  }

  function buildTelegramMessageLink(chatMeta, msgId) {
    if (!msgId) return "";
    const username = String(chatMeta?.username || "").replace(/^@/, "").trim();
    if (username) {
      return `https://t.me/${username}/${msgId}`;
    }
    const rawChatId = String(chatMeta?.id || "").trim();
    if (rawChatId && /^-?\d+$/.test(rawChatId)) {
      const cleanId = rawChatId.replace(/^-100/, "").replace(/^-/, "");
      if (cleanId) return `https://t.me/c/${cleanId}/${msgId}`;
    }
    return "";
  }

  function summarizePrecedingMessageForContext(msg) {
    if (!msg || typeof msg !== "object") return null;
    const rawMsgNum = Number(msg.id || msg.message_id || msg.msg_id || 0);
    const msgId = rawMsgNum > 0 ? rawMsgNum : null;
    const rawText = flattenTelegramExportText(msg.text || msg.caption || msg.text_entities);
    const normText = normalizeText(rawText).trim();
    const preCtx = extractPreContext(msg, {});
    const isPhoto = Boolean(msg.photo || msg.media_type === "photo" || /^image\//i.test(msg.mime_type || ""));
    if (!normText && !preCtx.tmdbId && !preCtx.imdbId && !isPhoto) return null;

    const firstLine = normText.split(/\r?\n/).map(l => l.trim()).filter(Boolean)[0] || "";
    const titleGuess = preCtx.title || preCtx.seriesHeader || cleanMediaTitle(firstLine) || "";

    return {
      msgId,
      text: normText.slice(0, 320),
      titleGuess: titleGuess.slice(0, 90),
      yearGuess: preCtx.year || null,
      tmdbId: preCtx.tmdbId || null,
      mediaType: preCtx.mediaType || null,
      imdbId: preCtx.imdbId || null,
      isPhoto
    };
  }

  function extractCandidateRawItemsFromTgMessage(msg, prevContext = {}, prevMessagesWindow = [], chatMeta = {}) {
    if (!msg || (msg.type && msg.type !== "message")) return [];
    if (isJunkOrSticker(msg)) return [];
    const rawFileName = String(msg.file_name || msg.video?.file_name || msg.document?.file_name || "").trim();
    const rawFilePath = String(msg.file || "").trim();
    const validFilePath = rawFilePath && !rawFilePath.startsWith("(File not included")
      ? rawFilePath.split("/").pop()
      : "";
    const flatText = (typeof extractRawMessageText === "function" ? extractRawMessageText(msg) : "") || flattenTelegramExportText(msg.text || msg.caption || msg.text_entities);
    const rawMsgNum = Number(msg.id || msg.message_id || msg.msg_id || 0);
    const msgId = rawMsgNum > 0 ? rawMsgNum : null;
    const messageLink = buildTelegramMessageLink(chatMeta, msgId);
    const summarizedPrev = Array.isArray(prevMessagesWindow)
      ? prevMessagesWindow.map(summarizePrecedingMessageForContext).filter(Boolean).slice(-2)
      : [];

    // 1. Gold-Master parseTelegramMessage für Video-Nachrichten (inkl. 25-Nachrichten Pre-Context)
    const gmVideo = parseTelegramMessage(msg, prevContext);
    if (gmVideo && (gmVideo.title || gmVideo.tmdbId)) {
      const resolvedQuality = gmVideo.quality || detectVideoQuality(msg, flatText, rawFileName);
      const sizeFromText = flatText.match(/\b(\d{1,4}(?:[.,]\d{1,2})?\s*(?:GB|GiB|MB|MiB))\b/i)?.[1] || null;
      const tagsFromText = extractMediaReleaseTags(flatText, rawFileName, gmVideo.durationSec).join(" · ");
      let syntheticName = gmVideo.title || rawFileName || validFilePath;
      if (gmVideo.mediaType === "tv" && gmVideo.season !== null && gmVideo.episode) {
        syntheticName += ` S${String(gmVideo.season).padStart(2, "0")}E${String(gmVideo.episode).padStart(2, "0")}`;
      }
      if (gmVideo.year) syntheticName += ` (${gmVideo.year})`;
      if (resolvedQuality) syntheticName += ` ${resolvedQuality}`;

      return [{
        filename: syntheticName.trim(),
        rawInput: rawFileName || validFilePath || flatText.split(/\r?\n/)[0] || syntheticName,
        raw_file_name: rawFileName || validFilePath || "",
        raw_text: flatText.slice(0, 500),
        rawText: flatText.slice(0, 500),
        cleanTitle: gmVideo.title,
        titleFromText: gmVideo.titleFromText || null,
        titleFromFileName: gmVideo.titleFromFileName || null,
        originalTitle: gmVideo.originalTitle || null,
        year: gmVideo.year || null,
        isSeries: gmVideo.mediaType === "tv",
        isBonus: Boolean(gmVideo.isBonus || gmVideo.season === 0),
        season: gmVideo.season !== undefined ? gmVideo.season : null,
        episode: gmVideo.episode || null,
        episodeEnd: gmVideo.episodeEnd || null,
        episodeTitle: gmVideo.episodeTitle || "",
        quality: resolvedQuality,
        width: Number(msg.width || msg.video?.width || 0) || null,
        height: Number(msg.height || msg.video?.height || 0) || null,
        part: gmVideo.partInfo ? gmVideo.partInfo.partLabel : null,
        partNumber: gmVideo.partNumber || gmVideo.partInfo?.partNumber || 1,
        partInfo: gmVideo.partInfo || null,
        editionLabel: gmVideo.editionLabel || (Array.isArray(gmVideo.editions) && gmVideo.editions[0] ? gmVideo.editions[0] : null),
        editions: gmVideo.editions || [],
        tmdb_id: gmVideo.tmdbId || null,
        imdb_id: gmVideo.imdbId || null,
        languages: gmVideo.languages || ["de"],
        subtitles: gmVideo.subtitles || [],
        duration_sec: gmVideo.durationSec || null,
        contextOverview: gmVideo.contextOverview || "",
        source_used: gmVideo.sourceUsed || "file_name",
        pre_context: { ...prevContext },
        telegram_file_id: msg.telegram_file_id || msg.file_id || null,
        telegram_unique_id: msg.file_unique_id || msg.telegram_unique_id || null,
        file_size: msg.file_size || (sizeFromText ? parseHumanFileSizeToBytes(sizeFromText) : null),
        tags: tagsFromText || null,
        mime_type: msg.mime_type || "video/mp4",
        msg_id: msgId,
        message_id: msgId,
        chat_id: chatMeta?.id || null,
        message_link: messageLink,
        prev_messages: summarizedPrev
      }];
    }

    // 2. Mehrzeilige Titellisten in reinen Text-Nachrichten (niemals bei Foto-Steckbriefen wie ID 15085!)
    const isPhotoMsg = Boolean(msg.photo || msg.media_type === "photo" || /^image\//i.test(msg.mime_type || ""));
    const lines = flatText
      .split(/\r?\n/)
      .map(l => l.replace(/^[🎬📺🎞️🍿⭐️•\-▶️\d.)\s]+/, "").trim())
      .filter(l => l.length >= 2 && l.length <= 110 && !/^https?:\/\//i.test(l) && !/^@[a-zA-Z0-9_]+$/.test(l));
    const metaPrefixRegex = /^(?:Qualität|Quality|Genre|FSK|Jahr|Release|Bewertung|Rating|Audio|Sprache|Dauer|Laufzeit|Regie|Darsteller|Cast|Handlung|Inhalt|Beschreibung|Plot|Info|Größe|Size|Format|Codec|Quelle|Source|Link|Download|Stream|Kanal|Channel)\s*[:\-]/i;
    const contentLines = lines.filter(l => !metaPrefixRegex.test(l));

    if (!rawFileName && !validFilePath && !isPhotoMsg && contentLines.length >= 2 && !/\b\d+\s*Folgen\s+in\s+\d+\s*Staffel/i.test(flatText)) {
      const multiLinesWithMedia = contentLines.filter(l =>
        /\b(?:19\d{2}|20[0-3]\d|S\d{1,2}E\d{1,3}|1080p|720p|2160p|4K|x264|x265|BluRay|WEB-DL)\b/i.test(l)
      );
      if (multiLinesWithMedia.length >= 2) {
        return multiLinesWithMedia.map(lineStr => ({
          filename: lineStr,
          rawInput: lineStr,
          raw_file_name: "",
          raw_text: flatText.slice(0, 500),
          telegram_file_id: null,
          file_size: null,
          tags: extractMediaReleaseTags(lineStr).join(" · ") || null,
          mime_type: "video/mp4",
          msg_id: msgId,
          message_id: msgId,
          chat_id: chatMeta?.id || null,
          message_link: messageLink,
          prev_messages: summarizedPrev
        }));
      }
    }

    return [];
  }

  function deduplicateAndClassifyBackupEntries(rawCandidateEntries) {
    const entries = [];
    const seenExactStreamKeys = new Set();
    const seenFileIds = new Set();
    const seenWorkKeys = new Set();
    let duplicatesSkippedCount = 0;
    let qualityVariantsCount = 0;
    let detectedMoviesCount = 0;
    let detectedSeriesCount = 0;

    for (let i = 0; i < rawCandidateEntries.length; i++) {
      const item = rawCandidateEntries[i];
      if (!item) continue;
      const rawStr = typeof item === "string"
        ? item
        : String(item.filename || item.file_name || item.title || item.name || "").trim();
      if (!rawStr || rawStr.length < 2) continue;

      const parsed = parseMediaFilename(
        (typeof item === "object" && (item.raw_file_name || item.file_name)) ? String(item.raw_file_name || item.file_name) : rawStr,
        item?.raw_text || item?.rawText || "",
        item?.pre_context || null,
        item?.duration_sec || null
      );
      if (typeof item === "object" && item !== null) {
        if (item.cleanTitle && item.cleanTitle !== "Unbekannt") {
          parsed.cleanTitle = cleanMediaTitle(item.cleanTitle) || item.cleanTitle;
        }
        if (item.type === "series" || item.type === "tv" || item.isSeries === true || (item.season !== undefined && item.season !== null) || item.episode) {
          parsed.isSeries = true;
          // Dateiname hat Vorrang vor Caption-Tippfehlern (z.B. ID 911: "Queen of the South S01E13.mp4" vs. Caption "S01E3"):
          parsed.season = Number(parsed.season ?? item.season ?? 1);
          parsed.episode = Number(parsed.episode || item.episode || 1);
          if (item.episodeEnd || parsed.episodeEnd) parsed.episodeEnd = Number(parsed.episodeEnd || item.episodeEnd);
        } else if (item.isSeries === false) {
          parsed.isSeries = false;
          parsed.season = null;
          parsed.episode = null;
        }
        if (item.episodeTitle !== undefined && item.episodeTitle) parsed.episodeTitle = String(item.episodeTitle);
        if (item.year !== undefined) parsed.year = item.year ? Number(item.year) : null;
        if (item.width || item.height) {
          parsed.quality = detectVideoQuality(item, item.raw_text || item.rawText || "", rawStr);
        } else if (item.quality !== undefined) {
          parsed.quality = item.quality ? String(item.quality) : null;
        }
        if (item.part) parsed.part = String(item.part);
        else if (item.partInfo?.partLabel) parsed.part = String(item.partInfo.partLabel);
      }

      const normTitle = normalizeTitleForConfidence(parsed.cleanTitle);
      if ((!normTitle || normTitle === "unbekannt") && !item?.tmdb_id) continue;

      const fileId = (typeof item === "object" && (item.telegram_file_id || item.file_id || item.fileId))
        ? String(item.telegram_file_id || item.file_id || item.fileId)
        : "";
      if (fileId && !fileId.startsWith("tg_export_") && seenFileIds.has(fileId)) {
        duplicatesSkippedCount++;
        continue;
      }

      const rawFileNameKey = String(
        (typeof item === "object" && (item.raw_file_name || item.file_name || item.rawInput)) || rawStr
      ).trim().toLowerCase();
      const fileSizeBytes = Number((typeof item === "object" && (item.file_size || item.fileSize)) || parsed.parsedFileSize || 0);
      const durationSec = Number((typeof item === "object" && (item.duration_sec || item.duration_seconds || item.duration)) || 0);
      const partSuffix = String(parsed.part || "").toUpperCase();

      const workKey = `${item?.tmdb_id ? `id_${item.tmdb_id}` : normTitle}|${parsed.year || ""}|${parsed.isSeries ? `s_${parsed.season ?? 1}_${parsed.episode || 1}` : "m"}`;
      // Nur bei identischer Dateigröße + Dauer + Dateiname + Part als exaktes Duplikat filtern (CD2 / -002 wird niemals verworfen!)
      const exactKey = (fileSizeBytes > 0 || durationSec > 0)
        ? `file|${rawFileNameKey}|sz:${fileSizeBytes}|dur:${durationSec}|part:${partSuffix}`
        : `txt|${rawFileNameKey}|${workKey}|${String(parsed.quality || "UNBEKANNT").toUpperCase()}|${String(parsed.codec || "x264").toUpperCase()}|part:${partSuffix}`;

      if (seenExactStreamKeys.has(exactKey)) {
        duplicatesSkippedCount++;
        continue;
      }
      seenExactStreamKeys.add(exactKey);
      if (fileId && !fileId.startsWith("tg_export_")) seenFileIds.add(fileId);

      const isQualityVariant = seenWorkKeys.has(workKey);
      if (isQualityVariant) {
        qualityVariantsCount++;
      } else {
        seenWorkKeys.add(workKey);
        if (parsed.isSeries) detectedSeriesCount++;
        else detectedMoviesCount++;
      }

      const normalizedObj = typeof item === "object" && item !== null
        ? {
            ...item,
            filename: rawStr,
            rawInput: item.rawInput || rawStr,
            cleanTitle: parsed.cleanTitle,
            year: parsed.year,
            isSeries: parsed.isSeries,
            season: parsed.season,
            episode: parsed.episode,
            episodeEnd: item.episodeEnd || parsed.episodeEnd || null,
            episodeTitle: parsed.episodeTitle || item.episodeTitle || "",
            quality: parsed.quality,
            codec: parsed.codec,
            part: parsed.part,
            partInfo: item.partInfo || parsed.partInfo || null,
            editions: item.editions || parsed.editions || [],
            contextOverview: item.contextOverview || item.context_overview || parsed.contextOverview || "",
            neighborEnriched: Boolean(item.neighborEnriched),
            isQualityVariant
          }
        : {
            filename: rawStr,
            rawInput: rawStr,
            cleanTitle: parsed.cleanTitle,
            year: parsed.year,
            isSeries: parsed.isSeries,
            season: parsed.season,
            episode: parsed.episode,
            episodeEnd: parsed.episodeEnd || null,
            episodeTitle: parsed.episodeTitle || "",
            quality: parsed.quality,
            codec: parsed.codec,
            part: parsed.part,
            partInfo: parsed.partInfo || null,
            editions: parsed.editions || [],
            contextOverview: parsed.contextOverview || "",
            isQualityVariant
          };

      entries.push(normalizedObj);
    }

    return {
      entries,
      duplicatesSkippedCount,
      qualityVariantsCount,
      detectedMoviesCount,
      detectedSeriesCount
    };
  }

  function detectAndExtractTelegramBackupOrJson(parsedJson, repairMeta = null) {
    if (!parsedJson) {
      return {
        isTelegramBackup: false,
        backupChatName: "",
        rawMessageCount: 0,
        entries: [],
        groupedSeries: {},
        groupedMovies: [],
        duplicatesSkippedCount: 0,
        qualityVariantsCount: 0,
        detectedMoviesCount: 0,
        detectedSeriesCount: 0,
        repaired: Boolean(repairMeta?.repaired),
        repairNotes: repairMeta?.repairNotes || []
      };
    }

    let tgMessages = null;
    let backupChatName = "";
    let chatMeta = { id: parsedJson?.id || null, username: parsedJson?.username || null };
    if (Array.isArray(parsedJson?.messages)) {
      tgMessages = parsedJson.messages;
      backupChatName = String(parsedJson.name || parsedJson.title || `Chat #${parsedJson.id || "Backup"}`);
    } else if (Array.isArray(parsedJson?.chats?.list)) {
      tgMessages = [];
      for (const ch of parsedJson.chats.list) {
        if (Array.isArray(ch?.messages)) {
          if (!backupChatName && ch.name) backupChatName = ch.name;
          if (!chatMeta.id && ch.id) chatMeta.id = ch.id;
          for (const m of ch.messages) tgMessages.push(m);
        }
      }
      if (!backupChatName) backupChatName = "Telegram Multi-Chat Export";
    }

    if (Array.isArray(tgMessages)) {
      // MODUL 1.1: Streng chronologische Sortierung VOR dem Loop erzwingen + processedMsgIds Set zur Deduplizierung pro Lauf!
      tgMessages.sort((a, b) => Number(a?.id || a?.message_id || 0) - Number(b?.id || b?.message_id || 0));

      const rawCandidates = [];
      const processedMsgIds = new Set();
      let rollingPreContext = {};
      for (let i = 0; i < tgMessages.length; i++) {
        const msg = tgMessages[i];
        if (!msg || (msg.type && msg.type !== "message")) continue;
        const currentMsgId = Number(msg.id || msg.message_id || 0);
        if (currentMsgId > 0) {
          if (processedMsgIds.has(currentMsgId)) continue;
          processedMsgIds.add(currentMsgId);
        }
        // MODUL 1.4: Junk-Filter am Eingang (Sprachlern-Videos & Tutorials als SKIPPED_JUNK protokollieren)
        if (typeof isLanguageCourseOrTutorialJunk === "function" && isLanguageCourseOrTutorialJunk(msg)) {
          const junkText = (typeof extractRawMessageText === "function" ? extractRawMessageText(msg) : "") || flattenTelegramExportText(msg.caption || msg.text || msg.text_entities);
          const junkFile = String(msg.file_name || msg.video?.file_name || msg.document?.file_name || msg.file || "").trim();
          const memKey = "d1_import_diagnostic_logs";
          const existingMem = Array.isArray(memoryFallback.get(memKey)) ? memoryFallback.get(memKey) : [];
          memoryFallback.set(memKey, [{
            id: Date.now() * 100 + (i % 100),
            msgId: currentMsgId || "",
            stage: "GATEKEEPER",
            status: "SKIPPED_JUNK",
            reviewReasonCode: null,
            reason: "Sprachlern-/Tutorial-Clip automatisch durch Gatekeeper gefiltert",
            fileName: junkFile,
            textPreview: String(junkText || "").slice(0, 220),
            parsedTitle: "",
            matchedTitle: "",
            season: null,
            episode: null,
            tmdbQuery: "",
            tmdbResult: "SKIPPED_JUNK",
            tmdbId: null,
            typeCode: null,
            details: {},
            timestamp: Date.now()
          }, ...existingMem].slice(0, 2500));
          continue;
        }
        if (isJunkOrSticker(msg)) continue;

        // Untertitel-Bindung (.srt, .vtt, .sub, .ass, .ssa): automatisch an das zugehörige Video (darüber oder via reply_to_message_id) binden!
        const subAtt = extractSubtitleAttachmentFromMsg(msg, chatMeta);
        if (subAtt) {
          let targetVideo = null;
          if (subAtt.reply_to_message_id) {
            targetVideo = rawCandidates.find(c => c && Number(c.msg_id || c.message_id) === Number(subAtt.reply_to_message_id));
          }
          if (!targetVideo && rawCandidates.length > 0) {
            targetVideo = rawCandidates[rawCandidates.length - 1];
          }
          if (targetVideo) {
            if (!Array.isArray(targetVideo.subtitle_files)) targetVideo.subtitle_files = [];
            targetVideo.subtitle_files.push(subAtt);
          }
          continue;
        }

        if (rollingPreContext.lastMessageId && currentMsgId > 0 && Math.abs(currentMsgId - rollingPreContext.lastMessageId) > 25) {
          rollingPreContext = {};
        }

        // 2. EISERNE REGEL ("Video schlägt Header" — Breaking Bad S03E01 Fix):
        // Wenn eine Nachricht eine Videodatei anhängen hat UND gleichzeitig im Text einen Staffel-/Serien-Header (z.B. "Staffel 3", "vorschauserien")
        // trägt, aktualisiere zuerst rollingPreContext, brich aber NIEMALS mit continue ab, sondern verarbeite die Videodatei sofort!
        const rawTextCheck = (typeof extractRawMessageText === "function" ? extractRawMessageText(msg) : "") || flattenTelegramExportText(msg.caption || msg.text || msg.text_entities);
        const entitiesCheck = extractEntitiesFromExportMsg(msg);
        const hasSeriesOrSeasonHeaderInMsg = Boolean(
          /\b(?:Staffel|Season)\s*0*\d{1,2}\b/i.test(rawTextCheck) ||
          entitiesCheck.some(e => e?.url && (e.url.includes("vorschauserien") || /themoviedb\.org\/tv\//i.test(e.url)))
        );
        if (hasSeriesOrSeasonHeaderInMsg) {
          rollingPreContext = extractPreContext(msg, rollingPreContext);
        }

        const prevWindow = Array.isArray(msg._prevMessages)
          ? msg._prevMessages
          : [tgMessages[i - 2], tgMessages[i - 1]].filter(Boolean);
        const itemsFromMsg = extractCandidateRawItemsFromTgMessage(msg, rollingPreContext, prevWindow, chatMeta);
        if (itemsFromMsg.length > 0) {
          for (const rawIt of itemsFromMsg) {
            const it = (!rawIt.isSeries && typeof enrichVideoFromNeighborPost === "function")
              ? (() => {
                  const enriched = enrichVideoFromNeighborPost(tgMessages, i, {
                    ...rawIt,
                    title: rawIt.cleanTitle || rawIt.title || "",
                    part: rawIt.partNumber || rawIt.part || null
                  });
                  const didEnrich = Boolean(enriched && (enriched.contextOverview || enriched.tmdbId || (enriched.title && enriched.title !== rawIt.cleanTitle)));
                  return {
                    ...rawIt,
                    cleanTitle: enriched?.cleanTitle || enriched?.title || rawIt.cleanTitle,
                    year: enriched?.year || rawIt.year || null,
                    tmdb_id: enriched?.tmdbId || rawIt.tmdb_id || null,
                    contextOverview: enriched?.contextOverview || rawIt.contextOverview || "",
                    neighborEnriched: didEnrich
                  };
                })()
              : rawIt;
            rawCandidates.push(it);
            // Fall 16 (IDs 108709-108715): Ein Film-Steckbrief gilt immer nur für das unmittelbar zugehörige Video!
            delete rollingPreContext.tmdbId;
            delete rollingPreContext.imdbId;
            delete rollingPreContext.title;
            delete rollingPreContext.originalTitle;
            if (!rollingPreContext.seriesHeader) {
              delete rollingPreContext.year;
              delete rollingPreContext.mediaType;
            }
            // Fall 10 & Fall 17 (IDs 45807->45808, 131127->131141) + "Episode X Staffel Y von Little Britain":
            // Wenn eine Serien-Videonachricht einen Serientitel etabliert (auch aus Dateiname wie "von Little Britain"),
            // zwingend als seriesHeader für nachfolgende Episoden merken und den alten Kontext überschreiben!
            if (it.isSeries && it.cleanTitle && it.cleanTitle !== "Unbekannt") {
              if (
                it.source_used === "caption_line1" ||
                it.source_used === "caption_line1_3" ||
                it.source_used === "caption_multiline" ||
                it.source_used === "file_name"
              ) {
                if (rollingPreContext.seriesHeader !== it.cleanTitle) {
                  delete rollingPreContext.year;
                }
                rollingPreContext.seriesHeader = it.cleanTitle;
                if (it.season) rollingPreContext.season = it.season;
                rollingPreContext.lastMessageId = Number(it.msg_id || msg.id || 0);
              } else if (rollingPreContext.seriesHeader === it.cleanTitle) {
                rollingPreContext.lastMessageId = Number(it.msg_id || msg.id || 0);
              }
            }
          }
        } else if (!hasSeriesOrSeasonHeaderInMsg) {
          rollingPreContext = extractPreContext(msg, rollingPreContext);
        }
      }

      const classified = deduplicateAndClassifyBackupEntries(rawCandidates);
      const grouped = groupSeriesAndMoviesFromEntries(classified.entries);

      return {
        isTelegramBackup: true,
        backupChatName: backupChatName || "Telegram Chat-Backup",
        rawMessageCount: tgMessages.length,
        entries: classified.entries,
        groupedSeries: grouped.series,
        groupedMovies: grouped.movies,
        duplicatesSkippedCount: classified.duplicatesSkippedCount,
        qualityVariantsCount: classified.qualityVariantsCount,
        detectedMoviesCount: classified.detectedMoviesCount,
        detectedSeriesCount: classified.detectedSeriesCount,
        repaired: Boolean(repairMeta?.repaired),
        repairNotes: repairMeta?.repairNotes || []
      };
    }

    const rawList = Array.isArray(parsedJson)
      ? parsedJson
      : Array.isArray(parsedJson?.items)
        ? parsedJson.items
        : Array.isArray(parsedJson?.titles)
          ? parsedJson.titles
          : Array.isArray(parsedJson?.movies)
            ? parsedJson.movies
            : [parsedJson];

    const classified = deduplicateAndClassifyBackupEntries(rawList);
    const grouped = groupSeriesAndMoviesFromEntries(classified.entries);

    return {
      isTelegramBackup: false,
      backupChatName: String(parsedJson?.playlistName || parsedJson?.name || ""),
      rawMessageCount: rawList.length,
      entries: classified.entries,
      groupedSeries: grouped.series,
      groupedMovies: grouped.movies,
      duplicatesSkippedCount: classified.duplicatesSkippedCount,
      qualityVariantsCount: classified.qualityVariantsCount,
      detectedMoviesCount: classified.detectedMoviesCount,
      detectedSeriesCount: classified.detectedSeriesCount,
      repaired: Boolean(repairMeta?.repaired),
      repairNotes: repairMeta?.repairNotes || []
    };
  }

  function buildVisualProgressBar(processed, total, barWidth = 14) {
    const safeTotal = Math.max(1, Number(total) || 1);
    const safeProc = Math.min(safeTotal, Math.max(0, Number(processed) || 0));
    const ratio = safeProc / safeTotal;
    const pct = (ratio * 100).toFixed(1);
    const filled = Math.round(ratio * barWidth);
    const empty = Math.max(0, barWidth - filled);
    return `[${"█".repeat(filled)}${"░".repeat(empty)}] ${pct}%`;
  }

  async function processEntriesBatchWithLimit(env, entriesList, onProgressStep = null, playlistContext = null) {
    const batchWallStartMs = Date.now();
    const speedProfileObj = typeof getWorkerSpeedProfile === "function"
      ? await getWorkerSpeedProfile(env, playlistContext?.speedProfile || null)
      : { id: "free_turbo", wallClockLimitMs: 3600, subrequestGuard: 18, fallbackMode: "smart_emergency" };
    const BATCH_WALL_CLOCK_LIMIT_MS = Math.max(2200, Math.min(8000, Number(speedProfileObj.wallClockLimitMs || 3600)));
    const SUBREQUEST_GUARD_LIMIT = Math.max(10, Math.min(42, Number(speedProfileObj.subrequestGuard || 18)));
    // Niemals den globalen Invocation-Subrequest-Zähler mitten im Request zurücksetzen (sonst droht Cloudflare-Free-50-Limit-Crash!),
    // sondern nur das Batch-interne TMDb-429-Flag zurücksetzen.
    setTmdbRateLimitHitInBatch(false);

    // MODUL 1.1: Sortiere messages/entries vor dem Loop aufsteigend nach msg.id (überspringe wenn Browser bereits sortiert hat)
    if (!playlistContext?.alreadySorted && Array.isArray(entriesList) && entriesList.length > 1) {
      const hasMsgIds = entriesList.some(e => e && typeof e === "object" && Number(e.msg_id || e.message_id || e.id || 0) > 0);
      if (hasMsgIds) {
        entriesList.sort((a, b) => Number(a?.msg_id || a?.message_id || a?.id || 0) - Number(b?.msg_id || b?.message_id || b?.id || 0));
      }
    }

    if (typeof prefetchBatchMediaFromD1 === "function") {
      await prefetchBatchMediaFromD1(env, entriesList);
    }
    let d1BatchFlushed = false;
    if (typeof beginD1BatchBuffer === "function") {
      beginD1BatchBuffer();
    }
    try {
    const moviesAdded = [];
    const seriesAdded = [];
    const failedItems = [];
    const resolvedObjects = [];
    const batchItems = [];
    const diagLogsToSave = [];
    let duplicatesCount = 0;
    let mergedQualitiesCount = 0;
    let uncertainCount = 0;
    let subrequestPauseCount = 0;
    let partialBatch = false;
    let nextStartIndex = entriesList.length;
    let pauseReason = null;
    const total = entriesList.length;
    const playlistMode = String(playlistContext?.playlistMode || "both");
    const shouldRegisterVipStream = playlistMode === "vip_stream" || playlistMode === "both";
    const intraBatchResolvedMap = new Map();
    const buildIntraBatchTitleKey = (rawObjOrStr) => {
      if (!rawObjOrStr) return "";
      const rawTitle = typeof rawObjOrStr === "string"
        ? rawObjOrStr
        : String(rawObjOrStr.cleanTitle || rawObjOrStr.series_title || rawObjOrStr.title || rawObjOrStr.filename || rawObjOrStr.file_name || "");
      const stripped = rawTitle.replace(/\b(?:S\d{1,2}\s*E\d{1,3}|\d{1,2}x\d{1,3}|Staffel\s*\d+|Season\s*\d+|Folge\s*\d+|Episode\s*\d+)\b.*$/i, "").trim();
      return normalizeTitleForConfidence(stripped || rawTitle);
    };

    const processedMsgIds = playlistContext?.processedMsgIds instanceof Set
      ? playlistContext.processedMsgIds
      : new Set();

    for (let i = 0; i < total; i += JSON_INGEST_CONCURRENCY) {
      // MODUL 1.2: CLOUDFLARE FREE-TIER TURBO GUARD (Subrequest-Guard = 38, Zeit-Guard = 6000ms)
      // WICHTIG: Wenn der Guard auslöst, zähle SUBREQUEST_PAUSE nur in summaryCounts hoch,
      // aber schreibe diesen Eintrag NIEMALS in das entries-Array des Loggers! Gib als nextStartIndex exakt i zurück.
      const elapsedWallMs = Date.now() - batchWallStartMs;
      if ((!hasSubrequestBudget(SUBREQUEST_GUARD_LIMIT) || elapsedWallMs >= BATCH_WALL_CLOCK_LIMIT_MS) && i > 0) {
        partialBatch = true;
        nextStartIndex = i;
        subrequestPauseCount++;
        pauseReason = elapsedWallMs >= BATCH_WALL_CLOCK_LIMIT_MS ? "TIME_LIMIT_GUARD" : "SUBREQUEST_LIMIT_GUARD";
        break;
      }

      const batch = entriesList.slice(i, i + JSON_INGEST_CONCURRENCY);
      const batchResults = [];
      let abortedMidBatchDueToBudget = false;
      let abortBatchIndex = i;
      let midBatchPauseReason = "SUBREQUEST_LIMIT_GUARD";

      // MODUL 1.1 & 6.3: Streng sequenzielle Abarbeitung + Variablen-Hygiene (tmdbId, matchedTitle, parsedItem strikt lokal im Loop!)
      for (let bStep = 0; bStep < batch.length; bStep++) {
        let tmdbId = null;
        let matchedTitle = null;
        let parsedItem = null;
        const stepElapsedWallMs = Date.now() - batchWallStartMs;
        if ((!hasSubrequestBudget(SUBREQUEST_GUARD_LIMIT) || stepElapsedWallMs >= BATCH_WALL_CLOCK_LIMIT_MS) && (i + bStep) > 0) {
          abortedMidBatchDueToBudget = true;
          abortBatchIndex = i + bStep;
          midBatchPauseReason = stepElapsedWallMs >= BATCH_WALL_CLOCK_LIMIT_MS ? "TIME_LIMIT_GUARD" : "SUBREQUEST_LIMIT_GUARD";
          break;
        }
        setSubrequestBudgetExhausted(false);
        setTmdbRateLimitHitInBatch(false);
        let entry = batch[bStep];
        const hasPreResolvedTmdbId = typeof entry === "object" && entry !== null && Boolean(entry.tmdb_id || entry.tmdbId);
        if (!hasPreResolvedTmdbId && typeof tmdbRateLimitUntilMs === "number" && tmdbRateLimitUntilMs > Date.now()) {
          abortedMidBatchDueToBudget = true;
          abortBatchIndex = i + bStep;
          midBatchPauseReason = "TMDB_RATE_LIMIT";
          break;
        }
        const entryMsgIdNum = Number(entry?.msg_id || entry?.message_id || entry?.messageId || entry?.id || 0);
        if (entryMsgIdNum > 0) {
          // MODUL 1.1: Ist msg.id schon in processedMsgIds, überspringe die Nachricht sofort (ohne Logging!), um 3-fache Durchläufe bei Resumes zu verhindern.
          if (processedMsgIds.has(entryMsgIdNum)) {
            batchResults.push({ _skippedAlreadyProcessedMsgId: true, msgId: entryMsgIdNum });
            continue;
          }
        }
        const entryNormKey = buildIntraBatchTitleKey(entry);
        const isEntrySeriesHint = typeof entry === "object" && entry !== null && Boolean(
          entry.isSeries || entry.typeCode === "s" || entry.type === "series" || entry.season !== null && entry.season !== undefined || entry.episode ||
          /\b(?:S\d{1,2}\s*E\d{1,3}|\d{1,2}x\d{1,3}|Staffel\s*\d+|Folge\s*\d+)\b/i.test(String(entry.filename || entry.file_name || entry.cleanTitle || ""))
        );
        // MODUL 5.1: Nachbar-Pairing für Multi-Part-Filme (CD2 übernimmt direkt die tmdbId von CD1 bei gleichem Basis-Titel!)
        const entryPartNum = Number(entry?.partNumber || entry?.partInfo?.partNumber || (String(entry?.part || "").match(/(\d+)/)?.[1]) || 1) || 1;
        if (typeof entry === "object" && entry !== null && !entry.tmdb_id && !entry.tmdbId && entryNormKey && entryNormKey !== "unbekannt") {
          const inherited = intraBatchResolvedMap.get((isEntrySeriesHint ? "s::" : "m::") + entryNormKey)
            || (isEntrySeriesHint ? intraBatchResolvedMap.get("any::" + entryNormKey) : null)
            || (entryPartNum > 1 ? intraBatchResolvedMap.get("m::" + entryNormKey) : null);
          if (inherited && inherited.tmdbId) {
            entry = {
              ...entry,
              tmdb_id: inherited.tmdbId,
              typeCode: inherited.typeCode,
              isSeries: inherited.typeCode === "s",
              cleanTitle: inherited.cleanTitle || entry.cleanTitle,
              external_poster_url: entry.external_poster_url || inherited.poster || ""
            };
            batch[bStep] = entry;
          }
        }
        const entryFileMeta = (typeof entry === "object" && entry?.telegram_file_id)
          ? { fileId: entry.telegram_file_id, fileUniqueId: entry.telegram_unique_id || null, fileSize: entry.file_size || null, mimeType: entry.mime_type || "video/mp4" }
          : null;
        let stepRes = null;
        try {
          stepRes = await resolveAndIngestMediaEntry(env, entry, entryFileMeta, {
            returnUnmatched: true,
            registerAsVipStream: shouldRegisterVipStream,
            speedProfile: speedProfileObj.id,
            fallbackMode: speedProfileObj.fallbackMode,
            isBatchImport: true
          });
        } catch (itemErr) {
          const fallbackRaw = typeof entry === "string"
            ? entry
            : String(entry?.filename || entry?.file_name || entry?.rawInput || entry?.title || "");
          const fallbackRawText = (typeof extractRawMessageText === "function" ? extractRawMessageText(entry) : "") || String(entry?.raw_text || entry?.rawText || "");
          parsedItem = parseMediaFilename(fallbackRaw, fallbackRawText);
          stepRes = {
            ok: false,
            unmatched: true,
            ingestStatus: "failed",
            confidence: 0,
            rawInput: fallbackRaw,
            parsed: parsedItem,
            candidates: [],
            error: String(itemErr?.message || itemErr || "Unbekannter Fehler")
          };
        }
        if (
          (!stepRes || stepRes.unmatched) &&
          !stepRes?.fromNegativeCache &&
          (stepRes?.abortedDueToSubrequestBudget || isSubrequestBudgetExhausted() || !hasSubrequestBudget(SUBREQUEST_GUARD_LIMIT)) &&
          (i + bStep) > 0
        ) {
          abortedMidBatchDueToBudget = true;
          abortBatchIndex = i + bStep;
          break;
        }
        if (isTmdbRateLimitHitInBatch() && (!stepRes || stepRes.unmatched)) {
          abortedMidBatchDueToBudget = true;
          abortBatchIndex = i + bStep;
          midBatchPauseReason = "TMDB_RATE_LIMIT";
          break;
        }
        if (entryMsgIdNum > 0) {
          processedMsgIds.add(entryMsgIdNum);
        }
        if (stepRes && stepRes.ok && stepRes.tmdbId) {
          tmdbId = Number(stepRes.tmdbId);
          matchedTitle = String(stepRes.matchedTitle || stepRes.cleanTitle || "");
        }
        if (stepRes && stepRes.ok && tmdbId && !stepRes.contextError && Number(stepRes.confidence || 100) >= 80) {
          const resolvedMeta = {
            tmdbId,
            typeCode: stepRes.typeCode === "s" ? "s" : "m",
            cleanTitle: matchedTitle,
            poster: stepRes.poster || ""
          };
          if (entryNormKey && entryNormKey !== "unbekannt") {
            intraBatchResolvedMap.set(resolvedMeta.typeCode + "::" + entryNormKey, resolvedMeta);
            if (resolvedMeta.typeCode === "s") intraBatchResolvedMap.set("any::" + entryNormKey, resolvedMeta);
          }
          const resNormKey = buildIntraBatchTitleKey(matchedTitle);
          if (resNormKey && resNormKey !== "unbekannt") {
            intraBatchResolvedMap.set(resolvedMeta.typeCode + "::" + resNormKey, resolvedMeta);
            if (resolvedMeta.typeCode === "s") intraBatchResolvedMap.set("any::" + resNormKey, resolvedMeta);
          }
        }
        batchResults.push(stepRes);
      }

      for (let bIdx = 0; bIdx < batchResults.length; bIdx++) {
        const res = batchResults[bIdx];
        if (res && res._skippedAlreadyProcessedMsgId) continue;
        const rawEntry = batch[bIdx];
        const rawLabel = typeof rawEntry === "string"
          ? rawEntry
          : (rawEntry?.rawInput || rawEntry?.filename || rawEntry?.title || `#${i + bIdx + 1}`);

        const normMsgId = typeof rawEntry === "object" && rawEntry !== null
          ? (Number(rawEntry.msg_id || rawEntry.message_id || rawEntry.messageId || 0) || null)
          : null;
        const unifiedRawText = typeof rawEntry === "object" && rawEntry !== null
          ? ((typeof extractRawMessageText === "function" ? extractRawMessageText(rawEntry) : "") || String(rawEntry.raw_text || rawEntry.rawText || rawEntry.caption || rawEntry.text || ""))
          : "";
        const contextDiagnostics = typeof rawEntry === "object" && rawEntry !== null ? {
          msgId: normMsgId,
          messageId: normMsgId,
          messageLink: rawEntry.message_link || rawEntry.messageLink || "",
          rawFileName: rawEntry.raw_file_name || rawEntry.file_name || "",
          rawText: unifiedRawText,
          sourceUsed: res?.sourceUsed || rawEntry.source_used || "file_name",
          languages: res?.languages || rawEntry.languages || ["de"],
          prevMessages: Array.isArray(rawEntry.prev_messages || rawEntry.prevMessages) ? (rawEntry.prev_messages || rawEntry.prevMessages) : []
        } : {
          msgId: null,
          messageId: null,
          messageLink: "",
          rawFileName: String(rawLabel),
          rawText: "",
          sourceUsed: "file_name",
          languages: ["de"],
          prevMessages: []
        };

        if (!res || res.unmatched) {
          failedItems.push(String(rawLabel).slice(0, 45));
          const failReasonCode = res?.error ? "API_ERROR" : (res?.reviewReasonCode || "TMDB_NOT_FOUND");
          const cleanedQueryTitle = res?.parsed?.cleanTitle || rawEntry?.cleanTitle || String(rawLabel);
          const failReasonText = res?.error || `Kein passender TMDb-Eintrag für "${cleanedQueryTitle}" gefunden – bitte manuell suchen oder TMDb-ID zuweisen.`;
          // MODUL 6.3: Variablen-Leck im Logger schließen! Bei TMDB_NOT_FOUND oder API_ERROR müssen matchedTitle und tmdbId zwingend null sein!
          const failItemObj = {
            rawInput: String(rawLabel),
            rawEntry: typeof rawEntry === "object" ? rawEntry : { filename: String(rawLabel) },
            status: "failed",
            contextError: true,
            reviewReasonCode: failReasonCode,
            errorReason: failReasonText,
            reason: failReasonText,
            isUncertain: true,
            confidence: res?.confidence || 0,
            typeCode: res?.parsed?.isSeries ? "s" : "m",
            tmdbId: null,
            cleanTitle: cleanedQueryTitle,
            parsedTitle: cleanedQueryTitle,
            matchedTitle: null,
            year: res?.parsed?.year || "k.A.",
            poster: "",
            quality: res?.parsed?.quality || null,
            codec: res?.parsed?.codec || "x264",
            part: res?.parsed?.part || null,
            season: res?.parsed?.season ?? null,
            episode: res?.parsed?.episode ?? null,
            metadataSource: "Keine",
            ...contextDiagnostics,
            candidates: res?.candidates || []
          };
          batchItems.push(failItemObj);
          diagLogsToSave.push({
            msgId: contextDiagnostics.msgId ?? "",
            stage: "TMDB_LOOKUP",
            status: res?.error ? "API_ERROR" : "TMDB_NOT_FOUND",
            reviewReasonCode: failReasonCode,
            reason: res?.error || `Kein TMDb-Treffer für "${cleanedQueryTitle}"`,
            fileName: contextDiagnostics.rawFileName || String(rawLabel),
            textPreview: String(contextDiagnostics.rawText || "").slice(0, 220),
            parsedTitle: cleanedQueryTitle,
            matchedTitle: null,
            season: res?.parsed?.season ?? null,
            episode: res?.parsed?.episode ?? null,
            tmdbQuery: `${cleanedQueryTitle}${res?.parsed?.year ? ` (${res.parsed.year})` : ""}`,
            tmdbResult: "Kein Treffer",
            tmdbId: null,
            typeCode: res?.parsed?.isSeries ? "s" : "m",
            details: { reviewReasonCode: failReasonCode, matchedTitle: null, rawEntry: failItemObj.rawEntry, candidates: (res?.candidates || []).slice(0, 5) }
          });
        } else {
          resolvedObjects.push(res);
          if (res.ingestStatus === "duplicate") duplicatesCount++;
          else if (res.ingestStatus === "merged_quality") mergedQualitiesCount++;
          if (res.isUncertain || res.contextError) uncertainCount++;

          const qualLabel = res.quality ? `${res.quality} ` : "";
          if (res.typeCode === "s") {
            const sCode = `S${String(res.season ?? 1).padStart(2, "0")}E${String(res.episode || 1).padStart(2, "0")}`;
            seriesAdded.push(`${res.cleanTitle} (${sCode} • ${qualLabel}${res.codec})`);
          } else {
            moviesAdded.push(`${res.cleanTitle} (${qualLabel}${res.codec}${res.part ? ` ${res.part}` : ""})`);
          }

          const parserQueryTitle = res.parsedTitle || rawEntry?.cleanTitle || res.cleanTitle;
          const resolvedMatchedTitle = res.matchedTitle || res.cleanTitle;
          const resolvedReasonCode = res.reviewReasonCode || (
            res.contextError || res.isUncertain ? "PARSER_AMBIGUITY" : null
          );
          const resolvedReviewReason = res.errorReason || (
            res.isUncertain
              ? `Niedrige Treffer-Sicherheit (${Number(res.confidence || 0)}% Match): "${parserQueryTitle}" wurde vorläufig "${resolvedMatchedTitle}" (${res.year || "k.A."}) zugeordnet.`
              : null
          );
          const okItemObj = {
            rawInput: String(rawLabel),
            rawEntry: typeof rawEntry === "object" ? rawEntry : { filename: String(rawLabel) },
            status: res.contextError ? "CONFLICT" : (res.isUncertain ? "uncertain" : (res.ingestStatus || "added")),
            contextError: Boolean(res.contextError),
            reviewReasonCode: resolvedReasonCode,
            errorReason: resolvedReviewReason,
            reason: resolvedReviewReason,
            ingestStatus: res.ingestStatus || "added",
            isUncertain: Boolean(res.isUncertain || res.contextError),
            confidence: Number(res.confidence || 100),
            typeCode: res.typeCode,
            tmdbId: res.tmdbId,
            cleanTitle: res.cleanTitle,
            parsedTitle: parserQueryTitle,
            matchedTitle: resolvedMatchedTitle,
            year: res.year || "k.A.",
            poster: res.poster || "",
            quality: res.quality || null,
            codec: res.codec || "x264",
            part: res.part || null,
            season: res.season ?? null,
            episode: res.episode ?? null,
            episodeTitle: res.episodeTitle || null,
            versionInfo: res.versionInfo || null,
            versionLabel: res.versionLabel || null,
            metadataSource: res.metadataSource || "TMDb",
            ...contextDiagnostics,
            candidates: res.candidates || []
          };
          batchItems.push(okItemObj);

          const diagStatus = res.contextError
            ? "CONFLICT"
            : (res.ingestStatus === "skipped_prerelease" ? "SKIPPED_PRERELEASE" : (res.ingestStatus === "duplicate" ? "SKIPPED_DUPLICATE" : "OK"));
          const sEpBadge = res.typeCode === "s"
            ? ` S${String(res.season ?? 1).padStart(2, "0")}E${String(res.episode || 1).padStart(2, "0")}`
            : "";
          const replacedNote = res.ingestStatus === "replaced_prerelease"
            ? " [⚠️ Alte Vorabversion/TS/MD automatisch gelöscht & ersetzt!]"
            : (res.ingestStatus === "updated" ? " [🔄 Bestehender Episoden-/Film-Slot per UPSERT aktualisiert]" : "");
          const boundSubsCount = Array.isArray(rawEntry?.subtitle_files || rawEntry?.subtitles) ? (rawEntry.subtitle_files || rawEntry.subtitles).length : 0;
          const subsNote = boundSubsCount > 0 ? ` [💬 +${boundSubsCount} Untertitel gebunden]` : "";
          diagLogsToSave.push({
            msgId: contextDiagnostics.msgId ?? "",
            stage: "SAVED_D1",
            status: diagStatus,
            reviewReasonCode: resolvedReasonCode,
            reason: resolvedReviewReason || (
              res.ingestStatus === "skipped_prerelease"
                ? "Vorabversion / TS / MD übersprungen (reguläre Version bereits in D1 vorhanden)"
                : res.ingestStatus === "duplicate"
                  ? "Exaktes Stream-Duplikat (identischer fileFingerprint & Part) bereits in D1"
                  : `Gespeichert via ${res.metadataSource || "TMDb"} (${res.confidence || 100}%)${replacedNote}${subsNote}`
            ),
            fileName: contextDiagnostics.rawFileName || String(rawLabel),
            textPreview: String(contextDiagnostics.rawText || "").slice(0, 220),
            parsedTitle: parserQueryTitle,
            matchedTitle: resolvedMatchedTitle,
            season: res.season ?? null,
            episode: res.episode ?? null,
            tmdbQuery: parserQueryTitle,
            tmdbResult: `${resolvedMatchedTitle} (${res.year || "k.A."})${sEpBadge} [TMDb #${res.tmdbId}]`,
            tmdbId: res.tmdbId,
            typeCode: res.typeCode,
            details: { reviewReasonCode: resolvedReasonCode, matchedTitle: resolvedMatchedTitle, rawEntry: okItemObj.rawEntry, candidates: (res.candidates || []).slice(0, 5) }
          });
        }
      }

      if (abortedMidBatchDueToBudget) {
        partialBatch = true;
        nextStartIndex = abortBatchIndex;
        subrequestPauseCount++;
        pauseReason = midBatchPauseReason || "SUBREQUEST_LIMIT_GUARD";
        // MODUL 1.2: SUBREQUEST_PAUSE / TMDB_RATE_LIMIT NIEMALS in diagLogsToSave / entries pushen!
        break;
      }

      const currentDone = Math.min(total, i + batchResults.length);
      if (typeof onProgressStep === "function") {
        try {
          await onProgressStep(currentDone, total, moviesAdded.length, seriesAdded.length, failedItems.length, duplicatesCount, mergedQualitiesCount, uncertainCount);
        } catch (e) {}
      }

      if (i + JSON_INGEST_CONCURRENCY < total && getInvocationSubrequests() > 2) {
        await new Promise(r => setTimeout(r, JSON_INGEST_DELAY_MS));
      }
    }

    if (diagLogsToSave.length > 0) {
      await saveImportDiagnosticLogsToD1(env, diagLogsToSave);
    }

    let playlistSavedCount = 0;
    if (playlistContext && playlistContext.chatId && playlistContext.folderId && resolvedObjects.length > 0) {
      try {
        if (playlistMode === "watchlist" || playlistMode === "both" || String(playlistContext.chatId) === "bot_vip") {
          playlistSavedCount = await batchSaveIngestedItemsToPlaylist(
            env,
            playlistContext.chatId,
            playlistContext.folderId,
            resolvedObjects,
            { playlistMode, deferKvWrite: true }
          );
        }
        // Wenn als VIP-Stream oder Beides gewählt, zusätzlich in der globalen Bot-VIP-Playlist ("bot_vip") in D1 synchronisieren (0 KV-Writes!)
        if (shouldRegisterVipStream && String(playlistContext.chatId) !== "bot_vip") {
          const mirrorNameKey = `fast_bot_vip_folder_${String(playlistContext.playlistName || "default").toLowerCase().trim()}`;
          let botVipFolder = memoryFallback.get(mirrorNameKey);
          if (!botVipFolder || !botVipFolder.id) {
            botVipFolder = await createOrGetJsonPlaylistFolder(
              env,
              "bot_vip",
              playlistContext.playlistName || "🌟 Bot-VIP-Playlist",
              playlistContext.sourceLabel || "VIP-Import",
              "vip_stream"
            );
            if (botVipFolder && botVipFolder.id) {
              memoryFallback.set(mirrorNameKey, botVipFolder);
            }
          }
          const syncedCount = await batchSaveIngestedItemsToPlaylist(
            env,
            "bot_vip",
            botVipFolder.id,
            resolvedObjects,
            { playlistMode: "vip_stream", deferKvWrite: true }
          );
          if (!playlistSavedCount) playlistSavedCount = syncedCount;
        }
      } catch (plErr) {
        console.error("[Import Batch Playlist Sync Warning]:", plErr);
      }
    }

    // Alle gepufferten D1-Writes des gesamten Batches ZUERST committen, damit neue Episoden vor dem Leere-Serien-Cleanup in D1 liegen!
    if (!d1BatchFlushed && typeof flushD1BatchBuffer === "function") {
      d1BatchFlushed = true;
      await flushD1BatchBuffer(env);
    }

    // Automatische DB-Bereinigung nur am Ende des gesamten Imports (oder bei Einzel-Läufen): Entfernt Serien mit 0 gültigen Episoden-Videos
    if (!partialBatch && (!playlistContext || playlistContext.isFinalBatch !== false)) {
      await cleanupEmptySeriesInD1AndMemory(env).catch(() => null);
    }

    return {
      status: partialBatch ? "PARTIAL_BATCH" : "COMPLETED",
      partialBatch,
      nextStartIndex: partialBatch ? nextStartIndex : total,
      pauseReason,
      subrequestPauseCount,
      subrequestCount: getInvocationSubrequests(),
      moviesAdded,
      seriesAdded,
      failedItems,
      resolvedObjects,
      playlistSavedCount,
      duplicatesCount,
      mergedQualitiesCount,
      uncertainCount,
      batchItems
    };
    } finally {
      if (!d1BatchFlushed && typeof flushD1BatchBuffer === "function") {
        d1BatchFlushed = true;
        await flushD1BatchBuffer(env).catch(() => {});
      }
    }
  }

  async function processNextD1QueueStepAndEditMessage(env, chatId, messageId, rounds = 1) {
    const { sendMessage, editMessageText } = tgApi(env);
    const safeRounds = Math.min(Math.max(1, Number(rounds) || 1), 3);
    const batchPerRound = 12;

    for (let r = 0; r < safeRounds; r++) {
      if (r > 0 && typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(32)) break;
      const pendingBatch = await fetchPendingImportBatchFromD1(env, batchPerRound);
      if (pendingBatch.length === 0) break;

      const firstEntryMeta = pendingBatch[0]?.entry?._playlistMeta || null;
      const savedMeta = typeof getImportQueueMetaFromD1 === "function"
        ? await getImportQueueMetaFromD1(env)
        : memoryFallback.get("import_queue_meta");
      const meta = savedMeta || {
        sourceLabel: pendingBatch[0]?.sourceLabel || "Backup",
        initialTotal: pendingBatch.length,
        processedCount: 0,
        moviesSaved: 0,
        seriesSaved: 0,
        failedCount: 0,
        duplicatesCount: 0,
        mergedQualitiesCount: 0,
        uncertainCount: 0,
        targetChatId: firstEntryMeta?.chatId || chatId,
        playlistFolderId: firstEntryMeta?.folderId || null,
        playlistName: firstEntryMeta?.playlistName || null
      };

      const rawEntries = pendingBatch.map(b => (
        b.entry && typeof b.entry === "object"
          ? { ...b.entry, _queueRowId: b.id }
          : { title: String(b.entry || ""), _queueRowId: b.id }
      ));
      const plCtx = (meta.targetChatId && meta.playlistFolderId)
        ? { chatId: meta.targetChatId, folderId: meta.playlistFolderId, playlistName: meta.playlistName }
        : (firstEntryMeta?.chatId && firstEntryMeta?.folderId ? firstEntryMeta : null);

      const {
        moviesAdded,
        seriesAdded,
        failedItems,
        duplicatesCount,
        mergedQualitiesCount,
        uncertainCount,
        partialBatch,
        nextStartIndex
      } = await processEntriesBatchWithLimit(env, rawEntries, null, plCtx);

      const processedInRound = partialBatch
        ? Math.max(0, Math.min(rawEntries.length, Number(nextStartIndex || 0)))
        : rawEntries.length;
      const processedIds = rawEntries.slice(0, processedInRound).map(e => e._queueRowId).filter(id => id != null);
      if (processedIds.length > 0) {
        await deleteImportQueueIdsFromD1(env, processedIds);
      }

      meta.processedCount = Number(meta.processedCount || 0) + processedIds.length;
      meta.moviesSaved = Number(meta.moviesSaved || 0) + moviesAdded.length;
      meta.seriesSaved = Number(meta.seriesSaved || 0) + seriesAdded.length;
      meta.failedCount = Number(meta.failedCount || 0) + failedItems.length;
      meta.duplicatesCount = Number(meta.duplicatesCount || 0) + Number(duplicatesCount || 0);
      meta.mergedQualitiesCount = Number(meta.mergedQualitiesCount || 0) + Number(mergedQualitiesCount || 0);
      meta.uncertainCount = Number(meta.uncertainCount || 0) + Number(uncertainCount || 0);
      if (typeof saveImportQueueMetaInD1 === "function") {
        await saveImportQueueMetaInD1(env, meta);
      } else {
        memoryFallback.set("import_queue_meta", meta);
      }
      if (partialBatch || processedIds.length === 0) break;
    }

    const stats = await getImportQueueStatsFromD1(env);
    const metaInfo = (typeof getImportQueueMetaFromD1 === "function" ? await getImportQueueMetaFromD1(env) : null) || memoryFallback.get("import_queue_meta") || {};
    const totalAll = Math.max(1, stats.processedCount + stats.pendingCount);
    const bar = buildVisualProgressBar(stats.processedCount, totalAll, 14);
    const isFinished = stats.pendingCount === 0;

    let plFolderObj = null;
    if (metaInfo.playlistFolderId) {
      const folders = await getFolders(env, metaInfo.targetChatId || chatId);
      plFolderObj = folders.find(f => f.id === metaInfo.playlistFolderId) || null;
    }

    const playlistLine = plFolderObj
      ? `🎵 *Merklisten-Playlist:* \`${escapeMd(plFolderObj.name)}\` (${plFolderObj.enabled !== false ? "🟢 Eingeschaltet" : "⚪ Ausgeschaltet"})\n`
      : "";

    const statusText =
      `${isFinished ? "✅ *SMART BACKUP- / JSON-IMPORT ABGESCHLOSSEN*" : "⏳ *SMART BACKUP- / JSON-IMPORT FORTSCHRITT*"}\n` +
      `${SEP}\n` +
      `📂 *Quelle:* \`${escapeMd(stats.sourceLabel || "JSON-Datei")}\`\n` +
      playlistLine +
      `📊 *Fortschritt:* \`${bar}\`\n` +
      `🔢 *Verarbeitet:* \`${stats.processedCount} / ${totalAll}\` (Noch offen: \`${stats.pendingCount}\`)\n` +
      `${SEP}\n` +
      `🎬 *Filme in D1:* \`${stats.moviesSaved}\`\n` +
      `📺 *Serien/Episoden in D1:* \`${stats.seriesSaved}\`\n` +
      `♻️ *Qualitäten zusammengeführt / Duplikate:* \`${Number(metaInfo.mergedQualitiesCount || 0) + Number(metaInfo.duplicatesCount || 0)}\`\n` +
      `⚠️ *Unsicher / Nicht erkannt:* \`${Number(metaInfo.uncertainCount || 0)} / ${stats.failedCount}\`` +
      (!isFinished ? `\n\n💡 _Tippe unten auf „Nächsten Batch“ oder nutze im TMA Admin-Panel den Smart-Importer inkl. Korrektur-Tab._` : "");

    const inline_keyboard = [];
    if (!isFinished) {
      inline_keyboard.push([
        { text: `▶️ Nächsten Batch (+12)`, callback_data: "impq_step_1" },
        { text: `⚡ Turbo-Batch (+36)`, callback_data: "impq_step_3" }
      ]);
      inline_keyboard.push([
        { text: "🗑️ Warteschlange leeren", callback_data: "impq_clear" }
      ]);
    }
    if (plFolderObj) {
      inline_keyboard.push([
        { text: `📂 Playlist "${plFolderObj.name.slice(0, 18)}"`, callback_data: `wl_open_${plFolderObj.id}` },
        { text: plFolderObj.enabled !== false ? "🟢 Aktiv (Ausschalten)" : "⚪ Aus (Einschalten)", callback_data: `pltog_${plFolderObj.id}` }
      ]);
      inline_keyboard.push([
        { text: "✏️ Playlist umbenennen", callback_data: `plren_${plFolderObj.id}` },
        { text: "🗑️ Playlist löschen", callback_data: `pldel_${plFolderObj.id}` }
      ]);
    }
    inline_keyboard.push(buildFooterRow(chatId, true));

    if (messageId) {
      await editMessageText(chatId, messageId, statusText, { reply_markup: { inline_keyboard } });
    } else {
      await sendMessage(chatId, statusText, { reply_markup: { inline_keyboard } });
    }
  }
