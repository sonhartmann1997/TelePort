  // @DEPARTMENT: 05-tmdb-telegraph | 5. TMDb-API, Confidence-Scoring & Multi-API Fallback
  // @ANCHOR: TELEGRAPH_ENGINE
  // ============================================================================
  // TELEGRAPH (telegra.ph) ARTIKEL-GENERATOR FÜR CAPTIONS (FILME, SERIEN & EPISODEN)
  // Erstellt automatisch Instant-View Artikel auf telegra.ph und speichert den Link
  // dauerhaft in der Cloudflare D1 SQLite Datenbank (movies, series, series_seasons, series_episodes).
  // ============================================================================
  let telegraphTokenInFlight = null;

  async function getTelegraphAccessToken(env) {
    if (env?.TELEGRAPH_ACCESS_TOKEN) return env.TELEGRAPH_ACCESS_TOKEN;
    if (memoryFallback.has("telegraph_access_token")) {
      return memoryFallback.get("telegraph_access_token");
    }
    if (telegraphTokenInFlight) {
      return await telegraphTokenInFlight;
    }
    telegraphTokenInFlight = (async () => {
      const d1TokenObj = await getEntityFromD1(env, "telegraph_account", 365 * 24 * 60 * 60 * 1000);
      if (d1TokenObj && d1TokenObj.access_token) {
        memoryFallback.set("telegraph_access_token", d1TokenObj.access_token);
        return d1TokenObj.access_token;
      }
      const lastFailTs = Number(memoryFallback.get("telegraph_token_fail_ts") || 0);
      if (lastFailTs && (Date.now() - lastFailTs) < 300000) {
        return null;
      }
      try {
        const res = await fetchWithTimeout(
          "https://api.telegra.ph/createAccount?short_name=MovieSeriesBot&author_name=Film+%26+Serien+Bot",
          {},
          3500
        );
        if (res.ok) {
          const json = await res.json();
          const token = json?.result?.access_token;
          if (token) {
            memoryFallback.delete("telegraph_token_fail_ts");
            memoryFallback.set("telegraph_access_token", token);
            await saveEntityToD1(env, "telegraph_account", "telegraph", { access_token: token });
            return token;
          }
        } else {
          cancelResponseBody(res);
        }
        memoryFallback.set("telegraph_token_fail_ts", Date.now());
      } catch (e) {
        memoryFallback.set("telegraph_token_fail_ts", Date.now());
      }
      return null;
    })();
    try {
      return await telegraphTokenInFlight;
    } finally {
      telegraphTokenInFlight = null;
    }
  }

  async function createTelegraphPage(env, title, contentNodes, authorName = "Film & Serien Bot") {
    const accessToken = await getTelegraphAccessToken(env);
    if (!accessToken || !Array.isArray(contentNodes) || contentNodes.length === 0) return null;
    try {
      const res = await fetchWithTimeout("https://api.telegra.ph/createPage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          access_token: accessToken,
          title: String(title || "Film & Serien Info").slice(0, 250),
          author_name: authorName,
          content: contentNodes,
          return_content: false
        })
      }, 4000);
      if (res.ok) {
        const json = await res.json();
        if (json?.ok && json?.result?.url) {
          return String(json.result.url);
        }
      } else {
        cancelResponseBody(res);
      }
    } catch (e) {}
    return null;
  }

  async function ensureMovieOrSeriesTelegraphUrl(env, typeCode, details) {
    if (!details || !details.id) return null;
    if (details.telegraphUrl && details.telegraphVersion === 2) return details.telegraphUrl;

    const isMovie = typeCode === "m";
    const cleanTitle = (details.title || "Unbekannt").replace(/\s*\(\d{4}\)$/, "").trim();
    const releaseYear = details.releaseDate && details.releaseDate !== "Keine Angabe"
      ? String(details.releaseDate).split("-")[0]
      : "";
    const pageTitle = `${cleanTitle}${releaseYear ? ` (${releaseYear})` : ""} • ${isMovie ? "Film-Dossier" : "Serien-Dossier"}`;
    const voteAverage = details.vote_average ? `${Math.round(details.vote_average * 10) / 10} / 10` : "Keine Angabe";
    const fskDisplay = formatFskDisplay(details.fsk);

    const nodes = [];

    // 1. Original-Filmposter (in höchster Original-Auflösung) prominent ganz oben
    const dossierPosterSrc = resolvePosterUrl(details.poster_path, "original", details.external_poster_url);
    const dossierBackdropSrc = resolvePosterUrl(details.backdrop_path, "original", "");
    if (dossierPosterSrc) {
      nodes.push({
        tag: "figure",
        children: [
          { tag: "img", attrs: { src: dossierPosterSrc } },
          { tag: "figcaption", children: [`🖼️ Offizielles Original-Poster • ${cleanTitle}${releaseYear ? ` (${releaseYear})` : ""}`] }
        ]
      });
    } else if (dossierBackdropSrc) {
      nodes.push({
        tag: "figure",
        children: [
          { tag: "img", attrs: { src: dossierBackdropSrc } },
          { tag: "figcaption", children: [`🖼️ Titelbild • ${cleanTitle}${releaseYear ? ` (${releaseYear})` : ""}`] }
        ]
      });
    }

    // 2. Edles Quick-Facts Banner (Aside Callout)
    nodes.push({
      tag: "aside",
      children: [
        `⭐ ${voteAverage}   •   🔞 ${fskDisplay}   •   ⏳ ${details.runtime || "k.A."}   •   🌍 ${details.country || "k.A."}`
      ]
    });

    // 3. Story & Inhaltsangabe
    let fullOverview = (details.overview || "Keine Beschreibung verfügbar.").trim();
    if (details.isEnglishFallback && fullOverview) {
      const translatedDe = await translator(fullOverview, "de");
      nodes.push({ tag: "h3", children: ["📖 Story & Handlung (Deutsch)"] });
      nodes.push({ tag: "blockquote", children: [translatedDe || fullOverview] });
      nodes.push({ tag: "h4", children: ["🇬🇧 Englische Originalfassung"] });
      nodes.push({ tag: "p", children: [{ tag: "em", children: [fullOverview] }] });
    } else {
      nodes.push({ tag: "h3", children: ["📖 Story & Handlung"] });
      nodes.push({ tag: "blockquote", children: [fullOverview] });
    }

    // 4. Eingebetteter Video-Trailer direkt auf der Telegraph-Seite + Anonyme Frontends
    if (details.trailerKey) {
      const ytWatchUrl = `https://www.youtube.com/watch?v=${details.trailerKey}`;
      nodes.push({ tag: "hr" });
      nodes.push({ tag: "h3", children: ["🎬 Offizieller Trailer (Direkt abspielen)"] });
      nodes.push({
        tag: "figure",
        children: [
          {
            tag: "iframe",
            attrs: { src: `/embed/youtube?url=${encodeURIComponent(ytWatchUrl)}` }
          },
          {
            tag: "figcaption",
            children: [`▶️ Eingebetteter Trailer zu „${cleanTitle}“ – direkt im Artikel abspielbar`]
          }
        ]
      });
      nodes.push({
        tag: "blockquote",
        children: [
          { tag: "strong", children: ["🛡️ Anonyme & werbefreie Trailer-Mirrors: "] },
          { tag: "a", attrs: { href: `https://piped.video/watch?v=${details.trailerKey}` }, children: ["Piped"] },
          "  •  ",
          { tag: "a", attrs: { href: `https://yewtu.be/watch?v=${details.trailerKey}` }, children: ["Invidious (yewtu.be)"] },
          "  •  ",
          { tag: "a", attrs: { href: `https://invidious.nerdvpn.de/watch?v=${details.trailerKey}` }, children: ["Invidious (DE)"] },
          "  •  ",
          { tag: "a", attrs: { href: `https://inv.nadeko.net/watch?v=${details.trailerKey}` }, children: ["Invidious (Nadeko)"] },
          "  •  ",
          { tag: "a", attrs: { href: `https://poketube.fun/watch?v=${details.trailerKey}` }, children: ["PokeTube"] },
          "  •  ",
          { tag: "a", attrs: { href: ytWatchUrl }, children: ["YouTube"] }
        ]
      });
    }

    // 5. Strukturierte Produktions- & Besetzungs-Details
    nodes.push({ tag: "hr" });
    nodes.push({ tag: "h3", children: ["🎭 Besetzung & Produktions-Details"] });

    const listItems = [];
    if (!isMovie && details.statusText) {
      listItems.push({
        tag: "li",
        children: [
          { tag: "strong", children: ["📡 Serien-Status: "] },
          `${details.statusText} (${details.numberOfSeasons || 1} Staffeln • ${details.numberOfEpisodes || 0} Episoden)`
        ]
      });
    }
    listItems.push(
      { tag: "li", children: [{ tag: "strong", children: ["🎞️ Genres: "] }, String(details.genres || "Keine Angabe")] },
      { tag: "li", children: [{ tag: "strong", children: ["🗓️ Erstveröffentlichung: "] }, String(details.releaseDate || "Keine Angabe")] },
      { tag: "li", children: [{ tag: "strong", children: ["🎬 Regie / Creator: "] }, String(details.directors || "Keine Angabe")] },
      { tag: "li", children: [{ tag: "strong", children: ["🌟 Hauptbesetzung: "] }, String(details.casts || "Keine Angabe")] }
    );
    if (details.providers) {
      listItems.push({
        tag: "li",
        children: [{ tag: "strong", children: ["📺 Streaming (Flatrate DE): "] }, String(details.providers)]
      });
    }
    if (details.collection?.name) {
      listItems.push({
        tag: "li",
        children: [{ tag: "strong", children: ["🍿 Filmreihe: "] }, String(details.collection.name)]
      });
    }
    nodes.push({ tag: "ul", children: listItems });

    // 6. Optionales Widescreen-Szenenbild (Backdrop) in Original-Auflösung
    if (dossierBackdropSrc && dossierPosterSrc && dossierBackdropSrc !== dossierPosterSrc) {
      nodes.push({
        tag: "figure",
        children: [
          { tag: "img", attrs: { src: dossierBackdropSrc } },
          { tag: "figcaption", children: [`🌄 Widescreen-Szenenbild (Backdrop) • ${cleanTitle}`] }
        ]
      });
    }

    const tmdbUrl = `https://www.themoviedb.org/${isMovie ? "movie" : "tv"}/${details.id}?language=de-DE`;
    nodes.push({ tag: "hr" });
    nodes.push({
      tag: "p",
      children: [
        "🌐 ",
        { tag: "strong", children: ["Offizielle Datenbank: "] },
        { tag: "a", attrs: { href: tmdbUrl }, children: ["Eintrag auf TheMovieDB (Deutsch) öffnen"] }
      ]
    });

    const url = await createTelegraphPage(env, pageTitle, nodes);
    if (url) {
      details.telegraphUrl = url;
      details.telegraphVersion = 2;
      const cacheKey = isMovie ? `movie_${details.id}` : `tv_${details.id}`;
      setCachedTmdb(cacheKey, details);
      if (isMovie) {
        await saveMovieToD1(env, details);
      } else {
        await saveSeriesToD1(env, details);
      }
    }
    return url;
  }

  async function ensureSeasonTelegraphUrl(env, seriesId, seriesDetails, seasonData) {
    if (!seasonData || !Array.isArray(seasonData.episodes) || seasonData.episodes.length === 0) return null;
    if (seasonData.telegraphUrl && seasonData.telegraphVersion === 2) return seasonData.telegraphUrl;

    const seriesTitle = (seriesDetails?.title || `Serie #${seriesId}`).replace(/\s*\(\d{4}\)$/, "").trim();
    const sNum = seasonData.season_number != null ? Number(seasonData.season_number) : 1;
    const sLabel = sNum === 0 ? "Specials (Staffel 0)" : `Staffel ${sNum}`;
    const pageTitle = `${seriesTitle} • ${sLabel} (Episoden-Guide)`;

    const nodes = [];
    const seasonPosterSrc = resolvePosterUrl(seriesDetails?.poster_path, "original", seriesDetails?.external_poster_url);
    if (seasonPosterSrc) {
      nodes.push({
        tag: "figure",
        children: [
          { tag: "img", attrs: { src: seasonPosterSrc } },
          { tag: "figcaption", children: [`🖼️ Original-Serienposter • ${seriesTitle} (${sLabel})`] }
        ]
      });
    }
    if (seriesDetails?.trailerKey) {
      const ytUrl = `https://www.youtube.com/watch?v=${seriesDetails.trailerKey}`;
      nodes.push({
        tag: "figure",
        children: [
          { tag: "iframe", attrs: { src: `/embed/youtube?url=${encodeURIComponent(ytUrl)}` } },
          { tag: "figcaption", children: [`🎬 Offizieller Serien-Trailer zu ${seriesTitle}`] }
        ]
      });
    }

    nodes.push({
      tag: "aside",
      children: [`📺 ${seriesTitle}  •  💿 ${sLabel}  •  🎞️ ${seasonData.episodes.length} Episoden`]
    });
    nodes.push({ tag: "hr" });

    for (const ep of seasonData.episodes) {
      const eNum = ep.episode_number || 1;
      const codeStr = `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`;
      const epName = ep.name || `Folge ${eNum}`;
      const metaParts = [];
      if (ep.air_date) metaParts.push(`📅 ${ep.air_date}`);
      if (ep.vote_average) metaParts.push(`⭐ ${Math.round(ep.vote_average * 10) / 10}`);
      if (ep.runtime) metaParts.push(`⏳ ${ep.runtime}`);

      nodes.push({
        tag: "h4",
        children: [`🎬 ${codeStr} – ${epName}${metaParts.length ? ` (${metaParts.join(" • ")})` : ""}`]
      });
      nodes.push({
        tag: "blockquote",
        children: [ep.overview && ep.overview.trim() ? ep.overview.trim() : "Keine Episodenbeschreibung hinterlegt."]
      });
    }

    const url = await createTelegraphPage(env, pageTitle, nodes);
    if (url) {
      seasonData.telegraphUrl = url;
      seasonData.telegraphVersion = 2;
      setCachedTmdb(`tv_season_${seriesId}_${sNum}`, seasonData);
      await saveSeasonToD1(env, seriesId, sNum, seasonData);
    }
    return url;
  }

  async function ensureEpisodeTelegraphUrl(env, seriesId, seriesDetails, seasonNumber, epObj) {
    if (!epObj) return null;
    if (epObj.telegraphUrl && epObj.telegraphVersion === 2) return epObj.telegraphUrl;

    const eNum = epObj.episode_number || 1;
    const d1Ep = await getEpisodeFromD1(env, seriesId, seasonNumber, eNum);
    if (!epObj.overview && d1Ep && d1Ep.overview) {
      epObj.overview = d1Ep.overview;
    }
    if (!epObj.overview) {
      const sData = await fetchSeasonDetails(env, seriesId, seasonNumber);
      const matchedEp = (sData?.episodes || []).find(x => Number(x.episode_number) === Number(eNum));
      if (matchedEp) {
        if (matchedEp.overview) epObj.overview = matchedEp.overview;
        if (!epObj.air_date && matchedEp.air_date) epObj.air_date = matchedEp.air_date;
        if (!epObj.vote_average && matchedEp.vote_average) epObj.vote_average = matchedEp.vote_average;
        if (!epObj.runtime && matchedEp.runtime) epObj.runtime = matchedEp.runtime;
        if (!epObj.still_path && matchedEp.still_path) epObj.still_path = matchedEp.still_path;
      }
    }

    const seriesTitle = (seriesDetails?.title || `Serie #${seriesId}`).replace(/\s*\(\d{4}\)$/, "").trim();
    const codeStr = `S${String(seasonNumber).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`;
    const epName = epObj.name || epObj.title || `Folge ${eNum}`;
    const pageTitle = `${seriesTitle} ${codeStr} – ${epName}`;

    const nodes = [];
    const epPosterSrc = resolvePosterUrl(seriesDetails?.poster_path, "original", seriesDetails?.external_poster_url);
    if (epPosterSrc) {
      nodes.push({
        tag: "figure",
        children: [
          { tag: "img", attrs: { src: epPosterSrc } },
          { tag: "figcaption", children: [`🖼️ Original-Serienposter • ${seriesTitle} (${codeStr}: ${epName})`] }
        ]
      });
    }
    const stillImgSrc = resolvePosterUrl(epObj.still_path, "original", seriesDetails?.backdrop_path || "");
    if (stillImgSrc) {
      nodes.push({
        tag: "figure",
        children: [
          { tag: "img", attrs: { src: stillImgSrc } },
          { tag: "figcaption", children: [`🌄 Episoden-Szenenbild • ${codeStr} – ${epName}`] }
        ]
      });
    }

    const metaParts = [`📺 ${seriesTitle}`, `💿 Staffel ${seasonNumber} • Folge ${eNum}`];
    if (epObj.air_date) metaParts.push(`📅 ${epObj.air_date}`);
    if (epObj.vote_average) metaParts.push(`⭐ ${Math.round(epObj.vote_average * 10) / 10} / 10`);
    if (epObj.runtime) metaParts.push(`⏳ ${epObj.runtime}`);

    nodes.push({ tag: "aside", children: [metaParts.join("   •   ")] });
    nodes.push({ tag: "h3", children: ["📖 Episoden-Handlung"] });
    nodes.push({
      tag: "blockquote",
      children: [epObj.overview && epObj.overview.trim() ? epObj.overview.trim() : "Keine Beschreibung für diese Folge verfügbar."]
    });

    if (seriesDetails?.trailerKey) {
      const ytUrl = `https://www.youtube.com/watch?v=${seriesDetails.trailerKey}`;
      nodes.push({ tag: "hr" });
      nodes.push({ tag: "h3", children: ["🎬 Serien-Trailer (Direkt abspielen)"] });
      nodes.push({
        tag: "figure",
        children: [
          { tag: "iframe", attrs: { src: `/embed/youtube?url=${encodeURIComponent(ytUrl)}` } },
          { tag: "figcaption", children: [`▶️ Offizieller Trailer zu ${seriesTitle}`] }
        ]
      });
    }

    const tmdbEpUrl = `https://www.themoviedb.org/tv/${seriesId}/season/${seasonNumber}/episode/${eNum}?language=de-DE`;
    nodes.push({ tag: "hr" });
    nodes.push({
      tag: "p",
      children: [
        "🌐 ",
        { tag: "strong", children: ["Quelle: "] },
        { tag: "a", attrs: { href: tmdbEpUrl }, children: ["Episode auf TMDB (Deutsch) öffnen"] }
      ]
    });

    const url = await createTelegraphPage(env, pageTitle, nodes);
    if (url) {
      epObj.telegraphUrl = url;
      epObj.telegraphVersion = 2;
      await saveEpisodeTelegraphToD1(env, seriesId, seasonNumber, eNum, epObj, url);
      const cachedSeason = getCachedTmdb(`tv_season_${seriesId}_${seasonNumber}`);
      if (cachedSeason && Array.isArray(cachedSeason.episodes)) {
        const targetEp = cachedSeason.episodes.find(x => Number(x.episode_number) === Number(eNum));
        if (targetEp) {
          targetEp.telegraphUrl = url;
          targetEp.telegraphVersion = 2;
        }
        await saveSeasonToD1(env, seriesId, seasonNumber, cachedSeason);
      }
    }
    return url;
  }

  async function ensureCollectionTelegraphUrl(env, col) {
    if (!col || !col.id) return null;
    if (col.telegraphUrl) return col.telegraphUrl;
    const cacheKey = `col_telegraph_${col.id}`;
    const cachedUrl = memoryFallback.get(cacheKey);
    if (cachedUrl) return cachedUrl;

    const nodes = [];
    if (col.posterUrl) {
      nodes.push({
        tag: "figure",
        children: [
          { tag: "img", attrs: { src: col.posterUrl } },
          { tag: "figcaption", children: [`🍿 ${col.name} (${(col.parts || []).length} Filme)`] }
        ]
      });
    }
    if (col.overview) {
      nodes.push({ tag: "blockquote", children: [String(col.overview).trim()] });
    }
    if (Array.isArray(col.parts) && col.parts.length > 0) {
      nodes.push({ tag: "h3", children: ["🎬 Enthaltene Filme"] });
      for (const p of col.parts) {
        const yr = (p.release_date || "").split("-")[0] || "K. A.";
        nodes.push({
          tag: "p",
          children: [
            { tag: "strong", children: [`• ${p.title || p.name || "Film"} (${yr})`] },
            p.overview ? ` – ${String(p.overview).slice(0, 180)}` : ""
          ]
        });
      }
    }
    const url = await createTelegraphPage(env, `🍿 ${col.name}`, nodes).catch(() => null);
    if (url) {
      col.telegraphUrl = url;
      memoryFallback.set(cacheKey, url);
    }
    return url;
  }

  // @ANCHOR: TMDB_FETCH
  // --- TMDB API & Multi-API Fallback (TMDb -> OMDb -> Wikidata -> MediaWiki DE/EN) mit 24h Cloudflare Edge-Cache ---
  const tmdbRequestInflightByEnv = new WeakMap();
  function withTmdbRequestInflightDedup(env, dedupKey, producerFn) {
    const reqCtx = (typeof getActiveWorkerRequestContext === "function") ? getActiveWorkerRequestContext() : null;
    let map = null;
    if (reqCtx && typeof reqCtx === "object") {
      if (!reqCtx.inflightTmdbMap) reqCtx.inflightTmdbMap = new Map();
      map = reqCtx.inflightTmdbMap;
    } else if (env && typeof env === "object") {
      map = tmdbRequestInflightByEnv.get(env);
      if (!map) {
        map = new Map();
        tmdbRequestInflightByEnv.set(env, map);
      }
    }
    if (!map) return producerFn();
    const existing = map.get(dedupKey);
    if (existing) return existing;
    const promise = Promise.resolve().then(producerFn).finally(() => {
      if (map.get(dedupKey) === promise) map.delete(dedupKey);
    });
    map.set(dedupKey, promise);
    return promise;
  }

  function slimTmdbMediaCardForCache(item, fallbackMediaType = null) {
    if (!item || !item.id) return null;
    const mt = item.media_type === "tv" || item.media_type === "movie"
      ? item.media_type
      : (fallbackMediaType || (item.first_air_date && !item.release_date ? "tv" : "movie"));
    const slim = {
      id: Number(item.id),
      media_type: mt,
      poster_path: item.poster_path || null,
      backdrop_path: item.backdrop_path || null,
      vote_average: Number(item.vote_average || 0),
      vote_count: Number(item.vote_count || 0),
      popularity: Number(item.popularity || 0),
      genre_ids: Array.isArray(item.genre_ids) ? item.genre_ids.slice(0, 8) : []
    };
    if (item.title) slim.title = String(item.title);
    if (item.name) slim.name = String(item.name);
    if (item.release_date) slim.release_date = String(item.release_date);
    if (item.first_air_date) slim.first_air_date = String(item.first_air_date);
    if (item.original_language) slim.original_language = String(item.original_language);
    if (item.overview) slim.overview = String(item.overview).trim().slice(0, 280);
    return slim;
  }

  async function fetchSimilarMedia(env, typeCode, sourceItemId, page = 1) {
    if (!isRealTmdbId(sourceItemId)) return { results: [] };
    const typePath = typeCode === "s" ? "tv" : "movie";
    const pageNum = Math.max(1, Number(page) || 1);
    const simCacheKey = pageNum > 1 ? `sim_list_${typePath}_${sourceItemId}_p${pageNum}` : `sim_list_${typePath}_${sourceItemId}`;
    const memCached = getCachedTmdb(simCacheKey);
    if (Array.isArray(memCached)) return { results: memCached };
    return withTmdbRequestInflightDedup(env, simCacheKey, async () => {
      let results = await getEntityFromD1(env, simCacheKey, D1_MOVIE_TTL_MS).catch(() => null);
      if (Array.isArray(results)) {
        setCachedTmdb(simCacheKey, results);
        return { results };
      }
      results = [];
      let fetchedOk = false;
      if (typeof hasSubrequestBudget !== "function" || hasSubrequestBudget(34)) {
        try {
          const urlRec = `https://api.themoviedb.org/3/${typePath}/${sourceItemId}/recommendations?language=de-DE&page=${pageNum}`;
          const json = await cachedExternalFetchJson(
            urlRec,
            { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
            4500,
            14400
          );
          if (json && typeof json === "object") {
            fetchedOk = true;
            results = (json.results || []).map(i => slimTmdbMediaCardForCache(i, typePath)).filter(Boolean);
          }
        } catch (e) {}
      }
      if (results.length < 5 && (typeof hasSubrequestBudget !== "function" || hasSubrequestBudget(35))) {
        try {
          const urlSim = `https://api.themoviedb.org/3/${typePath}/${sourceItemId}/similar?language=de-DE&page=${pageNum}`;
          const jsonSim = await cachedExternalFetchJson(
            urlSim,
            { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
            4000,
            14400
          );
          if (jsonSim && typeof jsonSim === "object") {
            fetchedOk = true;
            const seenSimIds = new Set(results.map(r => Number(r.id)));
            const more = (jsonSim.results || [])
              .filter(i => i && i.id && !seenSimIds.has(Number(i.id)))
              .map(i => slimTmdbMediaCardForCache(i, typePath))
              .filter(Boolean);
            results = [...results, ...more];
          }
        } catch (e) {}
      }
      if (results.length > 0) {
        setCachedTmdb(simCacheKey, results);
        scheduleBackgroundWork(() => saveEntityToD1(env, simCacheKey, "similar", results));
      } else if (fetchedOk) {
        // Kurzer Negativ-Cache im Isolate-RAM verhindert wiederholte TMDb-Doppelabfragen bei Titeln ohne Empfehlungen
        setCachedTmdb(simCacheKey, []);
      }
      return { results: results || [] };
    });
  }

  // Subrequest-Budget & Exhaustion-Flags werden zentral request-isoliert in 01-config-catalog.js verwaltet (AsyncLocalStorage)

  async function cachedExternalFetchJson(url, options = {}, timeoutMs = 4000, ttlSeconds = 86400) {
    const memKey = `ext_json_${url}`;
    const memHit = getCachedTmdb(memKey);
    if (memHit) return memHit;

    return withTmdbRequestInflightDedup(null, memKey, async () => {
      const memHitInner = getCachedTmdb(memKey);
      if (memHitInner) return memHitInner;

      if (!hasSubrequestBudget(38)) {
        setSubrequestBudgetExhausted(true);
        return null;
      }

      try {
        // fetchWithTimeout prüft Edge Cache & TMDb-429-Guard zuerst (0 Subrequests bei Hit/Cooldown!)
        const res = await fetchWithTimeout(url, options, timeoutMs);
        if (!res || !res.ok || res.status === 429) {
          cancelResponseBody(res);
          return null;
        }
        const text = await res.text();
        if (!text || text.trim().startsWith("<!DOCTYPE") || text.trim().startsWith("<html")) {
          return null;
        }
        const data = JSON.parse(text);
        if (data && (data.tmdb_rate_limited || data.budget_exhausted)) return null;
        setCachedTmdb(memKey, data);
        return data;
      } catch (e) {
        return null;
      }
    });
  }

  function hashStringToPositiveInt(str, offsetBase = 900000000, moduloRange = 89999999) {
    let h = 2166136261;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const cleanMod = Math.max(1000000, Number(moduloRange) || 89999999);
    return offsetBase + ((h >>> 0) % cleanMod);
  }

  // Löst externe IDs (IMDb tt..., TheTVDB, Wikidata Q...) direkt über TMDb /3/find/ in offizielle TMDb-IDs (1..99.999.999) auf,
  // damit Serien und Filme wann immer möglich ihre echte TMDb-ID statt einer Fallback-ID erhalten!
  async function resolveExternalIdToTmdb(env, externalId, externalSource = "imdb_id", preferredTypeCode = null) {
    const extId = String(externalId || "").trim();
    if (!extId || !hasTmdbCredentials(env)) return null;
    const findUrl = `https://api.themoviedb.org/3/find/${encodeURIComponent(extId)}?external_source=${encodeURIComponent(externalSource)}&language=de-DE`;
    const findData = await cachedExternalFetchJson(findUrl, {
      headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` }
    }, 3500);
    if (!findData || typeof findData !== "object") return null;

    const trySeriesFirst = preferredTypeCode === "s";
    const tvHit = Array.isArray(findData.tv_results) && findData.tv_results.length > 0 ? findData.tv_results[0] : null;
    const movieHit = Array.isArray(findData.movie_results) && findData.movie_results.length > 0 ? findData.movie_results[0] : null;

    if (trySeriesFirst && tvHit?.id) {
      const det = await fetchSeriesDetails(env, Number(tvHit.id));
      if (det && det.id) {
        const yr = String(det.releaseDate || "").split("-")[0] || "k.A.";
        return {
          source: `TMDb (via ${externalSource})`,
          id: Number(det.id),
          tmdbId: Number(det.id),
          typeCode: "s",
          title: det.title,
          originalTitle: det.title,
          year: yr,
          releaseDate: det.releaseDate || "Keine Angabe",
          fsk: det.fsk || "FSK Keine Angabe",
          statusText: det.statusText || "Unbekannt",
          runtime: det.runtime || "Keine Angabe",
          genres: det.genres || "Serie",
          directors: det.directors || "Keine Angabe",
          casts: det.casts || "Keine Angabe",
          country: det.country || "k.A.",
          overview: det.overview || "",
          poster: resolvePosterUrl(det.poster_path, "w185", det.external_poster_url),
          external_poster_url: det.external_poster_url || "",
          vote_average: det.vote_average || 0,
          numberOfSeasons: det.numberOfSeasons || 1,
          numberOfEpisodes: det.numberOfEpisodes || 0,
          seasons: det.seasons || [],
          confidence: 94
        };
      }
    }

    if (movieHit?.id && preferredTypeCode !== "s") {
      const det = await fetchMovieDetails(env, Number(movieHit.id));
      if (det && det.id) {
        const yr = String(det.releaseDate || "").split("-")[0] || "k.A.";
        return {
          source: `TMDb (via ${externalSource})`,
          id: Number(det.id),
          tmdbId: Number(det.id),
          typeCode: "m",
          title: det.title,
          originalTitle: det.title,
          year: yr,
          releaseDate: det.releaseDate || "Keine Angabe",
          fsk: det.fsk || "FSK Keine Angabe",
          runtime: det.runtime || "Keine Angabe",
          genres: det.genres || "Film",
          directors: det.directors || "Keine Angabe",
          casts: det.casts || "Keine Angabe",
          country: det.country || "k.A.",
          overview: det.overview || "",
          poster: resolvePosterUrl(det.poster_path, "w185", det.external_poster_url),
          external_poster_url: det.external_poster_url || "",
          vote_average: det.vote_average || 0,
          confidence: 94
        };
      }
    }

    if (!trySeriesFirst && tvHit?.id && !preferredTypeCode) {
      const det = await fetchSeriesDetails(env, Number(tvHit.id));
      if (det && det.id) {
        const yr = String(det.releaseDate || "").split("-")[0] || "k.A.";
        return {
          source: `TMDb (via ${externalSource})`,
          id: Number(det.id),
          tmdbId: Number(det.id),
          typeCode: "s",
          title: det.title,
          originalTitle: det.title,
          year: yr,
          releaseDate: det.releaseDate || "Keine Angabe",
          fsk: det.fsk || "FSK Keine Angabe",
          statusText: det.statusText || "Unbekannt",
          runtime: det.runtime || "Keine Angabe",
          genres: det.genres || "Serie",
          directors: det.directors || "Keine Angabe",
          casts: det.casts || "Keine Angabe",
          country: det.country || "k.A.",
          overview: det.overview || "",
          poster: resolvePosterUrl(det.poster_path, "w185", det.external_poster_url),
          external_poster_url: det.external_poster_url || "",
          vote_average: det.vote_average || 0,
          numberOfSeasons: det.numberOfSeasons || 1,
          numberOfEpisodes: det.numberOfEpisodes || 0,
          seasons: det.seasons || [],
          confidence: 92
        };
      }
    }
    return null;
  }

  const EPISODE_GROUP_TYPES = {
    1: "Original-Ausstrahlung",
    2: "Absolute Nummerierung",
    3: "DVD-Fassung",
    4: "Digital / Streaming-Fassung (Netflix)",
    5: "Story-Arc-Fassung",
    6: "TV-Schnittfassung",
    7: "Kabel-TV-Fassung"
  };

  // Bekannte Serien, bei denen im deutschsprachigen Raum IMMER die Streaming-/Netflix-Zählung genutzt wird:
  // 71446 = Haus des Geldes (La casa de papel) -> 5 Staffeln (13, 9, 8, 8, 10 Folgen) statt 2 Staffeln (15, 16)
  // 69050 = Chilling Adventures of Sabrina
  // 60572 = Pokémon
  const FORCE_EPISODE_GROUP_SERIES = new Set([71446, 69050, 60572]);

  /**
   * Kompaktes Versions-Label für das pinke/rote Datei-Badge im Staffel-Modal
   */
  function formatShortVersionLabel(groupType, groupName = "") {
    const name = String(groupName || "").toLowerCase();
    if (groupType === 4 || name.includes("netflix") || name.includes("edited") || name.includes("stream")) {
      return "Netflix-Fassung";
    }
    if (groupType === 6 || name.includes("tv")) return "TV-Schnitt";
    if (groupType === 3 || name.includes("dvd")) return "DVD-Fassung";
    return "Originalfassung";
  }

  /**
   * Bereinigt alte, überlange Episode-Group-Tags (z.B. "Parts (edited version) (Digital / Streaming-Fassung (Netflix))"
   * oder "Original Parts (Digital / Streaming-Fassung (Netflix))") zu einem kompakten Label ("Netflix-Fassung").
   */
  function normalizeCompactVersionTags(rawTags) {
    if (!rawTags) return "";
    const parts = String(rawTags)
      .split(/\s*·\s*/)
      .map(part => {
        const p = part.trim();
        if (!p) return "";
        if (/digital\s*\/\s*streaming-fassung|parts\s*\(edited\s*version\)|original\s*parts.*netflix|netflix\s*parts/i.test(p)) {
          return formatShortVersionLabel(4, p);
        }
        if (/tv-schnittfassung/i.test(p)) {
          return formatShortVersionLabel(6, p);
        }
        if (/dvd-fassung/i.test(p)) {
          return formatShortVersionLabel(3, p);
        }
        return p;
      })
      .filter(Boolean);
    return Array.from(new Set(parts)).join(" · ");
  }

  /**
   * Ermittelt automatisch die richtige Schnittfassung (z.B. Netflix vs. Original bei "Haus des Geldes")
   * und überschreibt seriesData.seasons mit den korrekten Folgenzahlen der jeweiligen Fassung!
   */
  async function resolveSeriesVersionOnTMDb(tmdbSeriesId, parsedItem, tmdbApiKeyOrEnv, customCachedFetchJson = null) {
    if (!isRealTmdbId(tmdbSeriesId)) return null;
    const baseUrl = "https://api.themoviedb.org/3";
    const targetSeason  = (parsedItem?.season !== undefined && parsedItem?.season !== null && Number.isFinite(Number(parsedItem.season))) ? Number(parsedItem.season) : 1;
    const targetEpisode = Number(parsedItem?.episode || 1);
    const rawDurSec     = Number(parsedItem?.durationSec || parsedItem?.duration_sec || 0);
    const actualDurationMin = rawDurSec > 0 ? Math.round(rawDurSec / 60) : null;

    const isEnvObj = tmdbApiKeyOrEnv && typeof tmdbApiKeyOrEnv === "object";
    const bearerToken = isEnvObj ? tmdbApiKeyOrEnv.TMDB_BEARER_TOKEN : null;
    const apiKeyStr = typeof tmdbApiKeyOrEnv === "string" ? tmdbApiKeyOrEnv : (isEnvObj ? (tmdbApiKeyOrEnv.TMDB_API_KEY || tmdbApiKeyOrEnv.TMDB_KEY || "") : "");

    const cachedFetchJson = typeof customCachedFetchJson === "function"
      ? customCachedFetchJson
      : async (url) => {
          const cleanUrl = !apiKeyStr ? url.replace(/[?&]api_key=undefined/g, "") : url;
          const headers = { accept: "application/json" };
          if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
          return await cachedExternalFetchJson(cleanUrl, { headers });
        };

    const buildUrl = (pathWithLang) => {
      if (!bearerToken && apiKeyStr) {
        const sep = pathWithLang.includes("?") ? "&" : "?";
        return `${baseUrl}${pathWithLang}${sep}api_key=${encodeURIComponent(apiKeyStr)}`;
      }
      return `${baseUrl}${pathWithLang}`;
    };

    // 1. Serien-Hauptdaten abrufen (Kopie erstellen, damit wir seasons sauber überschreiben können)
    const rawSeriesData = await cachedFetchJson(buildUrl(`/tv/${tmdbSeriesId}?language=de-DE`));
    if (!rawSeriesData) return null;
    const seriesData = {
      ...rawSeriesData,
      seasons: [...(rawSeriesData.seasons || [])]
    };

    const defaultRunTime = seriesData.episode_run_time?.[0] || null;
    const stdSeasonMeta  = seriesData.seasons.find(s => Number(s.season_number) === targetSeason);
    const existsInDefault = Boolean(stdSeasonMeta && targetEpisode <= Number(stdSeasonMeta.episode_count || 0));

    // 2. Laufzeit-Check (z.B. 45 Min. Netflix vs. 70 Min. Original Spanisch)
    let runtimeMismatch = false;
    let isDoubleEpisodeCut = false;

    if (actualDurationMin && defaultRunTime) {
      if (actualDurationMin >= defaultRunTime * 1.75) {
        isDoubleEpisodeCut = true;
        runtimeMismatch = true;
      } else if (Math.abs(actualDurationMin - defaultRunTime) >= 15) {
        runtimeMismatch = true;
      }
    }

    const shouldUseEpisodeGroups =
      FORCE_EPISODE_GROUP_SERIES.has(Number(tmdbSeriesId)) ||
      !existsInDefault ||
      runtimeMismatch;

    if (shouldUseEpisodeGroups) {
      // 3. Episode-Groups gezielt abfragen (dank Cache max. 1 Request pro Serie!)
      const groupsData = await cachedFetchJson(buildUrl(`/tv/${tmdbSeriesId}/episode_groups?language=de-DE`));
      const rawGroups = groupsData?.results || [];

      // Bei Typ-4-Gruppen NIEMALS eine Gruppe wählen, die "Original" im Namen trägt (z.B. "Original Parts"),
      // wenn es eine echte "edited" / "Netflix"-Gruppe gibt!
      const hasEditedOrNetflixGroup = rawGroups.some(g => {
        const n = `${g.name || ""} ${g.description || ""}`.toLowerCase();
        return (g.type === 4 && !n.includes("original")) || n.includes("edited") || n.includes("netflix");
      });
      const candidateGroups = hasEditedOrNetflixGroup
        ? rawGroups.filter(g => {
            const n = `${g.name || ""} ${g.description || ""}`.toLowerCase();
            return !(g.type === 4 && n.includes("original") && !n.includes("edited") && !n.includes("netflix"));
          })
        : rawGroups;

      // Sortiere Gruppen so, dass "Parts (edited version)" / "Netflix" (5 Staffeln à 13, 9, 8, 8, 10 Folgen)
      // IMMER gewinnt und NIEMALS "Original Parts" oder eine addierte 2-Staffel-Gruppe (22 Folgen) gewählt wird!
      const sortedGroups = [...candidateGroups].sort((a, b) => {
        const nameA = `${a.name || ""} ${a.description || ""}`.toLowerCase();
        const nameB = `${b.name || ""} ${b.description || ""}`.toLowerCase();

        // "Original Parts" abstrafen (+3), "edited" / "netflix" stark bevorzugen (-2)!
        const scoreA = (nameA.includes("edited") || nameA.includes("netflix") ? -2 : 0) + (nameA.includes("original") ? 3 : 0);
        const scoreB = (nameB.includes("edited") || nameB.includes("netflix") ? -2 : 0) + (nameB.includes("original") ? 3 : 0);
        if (scoreA !== scoreB) return scoreA - scoreB;

        const prio = { 4: 1, 6: 2, 3: 3, 1: 4, 2: 5 };
        if ((prio[a.type] || 9) !== (prio[b.type] || 9)) {
          return (prio[a.type] || 9) - (prio[b.type] || 9);
        }
        // Bevorzuge Gruppen mit mehr aufgeteilten Staffeln/Parts (z.B. 5 Parts statt 2 kombinierter Staffeln)
        const gCountDiff = Number(b.group_count || 0) - Number(a.group_count || 0);
        if (gCountDiff !== 0) return gCountDiff;
        return Number(b.episode_count || 0) - Number(a.episode_count || 0);
      });

      if (sortedGroups.length > 0) {
      // EISERNE REGEL ("Max. 1 aktive Gruppe / Keine Addition"):
      // Es darf pro Serie/Staffel IMMER NUR EINE EINZIGE aktive Gewinner-Gruppe verwendet werden!
      // Keine Addition von Untergruppen und kein Überschreiben mit einer 22-Folgen-Kombigruppe!
      for (const groupMeta of sortedGroups) {
        const groupDetails = await cachedFetchJson(buildUrl(`/tv/episode_group/${groupMeta.id}?language=de-DE`));
        if (!groupDetails?.groups || groupDetails.groups.length === 0) continue;

        // Jede Untergruppe (Part 1, Part 2, Part 3...) erhält strikt ihren fortlaufenden Index (idx + 1),
        // damit niemals "Season 1 Part 1" (13) und "Season 1 Part 2" (9) beide als season_number = 1 kollidieren oder addiert werden!
        const normalizedGroupSeasons = groupDetails.groups.map((g, idx) => {
          const seasonNum = idx + 1;
          const rawGroupEps = Array.isArray(g.episodes) ? g.episodes : [];
          const maxAllowedEpisodes = rawGroupEps.length;
          const eps = rawGroupEps.slice(0, maxAllowedEpisodes).map((ep, epIdx) => ({
            ...ep,
            season_number: seasonNum,
            episode_number: epIdx + 1,
            original_season_number: ep.season_number,
            original_episode_number: ep.episode_number
          }));

          return {
            id: g.id,
            name: g.name || `Staffel ${seasonNum}`,
            season_number: seasonNum,
            episode_count: maxAllowedEpisodes,
            episodes: eps.slice(0, maxAllowedEpisodes)
          };
        });

        const matchingGroupSeason = normalizedGroupSeasons.find(s => s.season_number === targetSeason);
        if (!matchingGroupSeason) continue;

        // Absolute Obergrenze der aktiven Gewinner-Gruppe (z.B. exakt 13 für Haus des Geldes S01)
        const maxAllowedEpisodes = Number(matchingGroupSeason.episode_count || matchingGroupSeason.episodes.length);
        const finalEpisodesList = matchingGroupSeason.episodes.slice(0, maxAllowedEpisodes);
        matchingGroupSeason.episodes = finalEpisodesList;
        matchingGroupSeason.episode_count = finalEpisodesList.length;

        const matchedEp = targetEpisode <= maxAllowedEpisodes
          ? (finalEpisodesList[targetEpisode - 1] || null)
          : null;

        // Überschreibe seriesData.seasons & Gesamtzahlen strikt mit dieser EINEN Gewinner-Gruppe (13, 9, 8, 8, 10)
        seriesData.seasons = normalizedGroupSeasons.map(s => ({
          id: s.id,
          name: s.name,
          season_number: s.season_number,
          episode_count: s.episode_count,
          air_date: s.episodes[0]?.air_date || null
        }));
        seriesData.number_of_seasons = normalizedGroupSeasons.length;
        seriesData.number_of_episodes = normalizedGroupSeasons.reduce((sum, s) => sum + s.episode_count, 0);
        seriesData.numberOfSeasons = seriesData.number_of_seasons;
        seriesData.numberOfEpisodes = seriesData.number_of_episodes;
        seriesData._normalizedGroupSeasons = normalizedGroupSeasons;

        const shortLabel = formatShortVersionLabel(groupMeta.type, groupMeta.name);

        // Falls targetEpisode innerhalb der Gewinner-Gruppe liegt (oder die Serie in FORCE_EPISODE_GROUP_SERIES ist),
        // brechen wir SOFORT nach dieser einen Gewinner-Gruppe ab!
        if (matchedEp || FORCE_EPISODE_GROUP_SERIES.has(Number(tmdbSeriesId))) {
          return {
            series: seriesData,
            episode: matchedEp,
            versionInfo: {
              isAlternativeOrder: true,
              versionType: EPISODE_GROUP_TYPES[groupMeta.type] || "Alternative Schnittfassung",
              versionLabel: shortLabel,
              groupName: groupMeta.name || "",
              groupId: groupMeta.id,
              seasonEpisodeCount: maxAllowedEpisodes,
              totalSeasons: seriesData.number_of_seasons,
              totalEpisodes: seriesData.number_of_episodes,
              detectedRuntimeMin: actualDurationMin
            }
          };
        }
      }
      }
    }

    // 4. Standard-Fallback: Normale TMDb-Staffel abrufen
    const seasonData = await cachedFetchJson(buildUrl(`/tv/${tmdbSeriesId}/season/${targetSeason}?language=de-DE`));
    const stdEp = (seasonData?.episodes || []).find(e => Number(e.episode_number) === targetEpisode) || null;

    let versionLabel = "Originalfassung";
    if (isDoubleEpisodeCut) {
      versionLabel = "Doppelfolgen-Schnitt";
    } else if (runtimeMismatch && actualDurationMin) {
      versionLabel = `TV-Schnitt (~${actualDurationMin} Min.)`;
    }

    return {
      series: seriesData,
      episode: stdEp,
      versionInfo: {
        isAlternativeOrder: false,
        versionType: isDoubleEpisodeCut ? "Doppelfolgen-Schnitt" : "Standard (Original)",
        versionLabel,
        groupId: null,
        seasonEpisodeCount: stdSeasonMeta?.episode_count || seasonData?.episodes?.length || null,
        totalSeasons: seriesData.number_of_seasons,
        totalEpisodes: seriesData.number_of_episodes,
        detectedRuntimeMin: actualDurationMin
      }
    };
  }

  /**
   * 2. TMDb-Kandidaten-Scoring (Verhindert falsche Doppelgänger / Mockbuster im selben Jahr wie "Arielle 2023")
   * Bewertet alle Treffer anhand von Jahr, Titel-Genauigkeit, Beschreibungs-Fingerabdruck (contextOverview vs. overview)
   * und Bekanntheits-Bonus (vote_count).
   */
  function pickBestTMDbMovie(results = [], parsedItem = {}) {
    if (!Array.isArray(results) || !results.length) return null;

    const targetTitle = String(parsedItem.title || parsedItem.cleanTitle || "")
      .replace(/^(?:disney'?s|disneys|marvel'?s|marvels|pixar'?s|pixars)\s+/i, "")
      .toLowerCase()
      .trim();
    const normTargetTitle = normalizeCompareString(targetTitle);
    const contextWords = Array.from(
      new Set(
        String(parsedItem.contextOverview || "")
          .toLowerCase()
          .split(/[^\p{L}\d]+/u)
          .filter(w => w.length >= 5)
      )
    );

    const scored = results.map(movie => {
      let score = 0;
      const tmdbTitle = String(movie.title || movie.name || "").toLowerCase().trim();
      const tmdbOrig  = String(movie.original_title || movie.original_name || "").toLowerCase().trim();
      const normTmdbTitle = normalizeCompareString(tmdbTitle);
      const normTmdbOrig  = normalizeCompareString(tmdbOrig);
      const relStr = String(movie.release_date || movie.first_air_date || "");
      const releaseYear = relStr ? parseInt(relStr.slice(0, 4), 10) : null;
      const yearDiff = (parsedItem.year && releaseYear) ? Math.abs(Number(parsedItem.year) - releaseYear) : 0;

      // 1. Jahres-Check
      if (parsedItem.year && releaseYear) {
        if (yearDiff === 0) score += 40;
        else if (yearDiff === 1) score += 15;
        else score -= yearDiff * 25; // Falsches Jahrzehnt hart abstrafen!
      }

      // 2. Exakter Titel-Vorrang & Artikel-Schutz (MODUL 3.1 - "The Gentlemen"-Fix):
      // Stimmt candidate.title oder candidate.original_title (case-insensitive) exakt mit dem Suchtitel überein und das Release-Jahr passt (±1 Jahr), vergib +150 Punkte Bonus!
      const isExactCaseInsensitive = (tmdbTitle === targetTitle || tmdbOrig === targetTitle);
      const isExactNormalized = Boolean(normTargetTitle && (normTmdbTitle === normTargetTitle || normTmdbOrig === normTargetTitle));
      if (isExactCaseInsensitive || isExactNormalized) {
        if (!parsedItem.year || (releaseYear && yearDiff <= 1)) {
          score += 150;
        } else {
          score += 50;
        }
      } else if (tmdbTitle.startsWith(targetTitle) || (normTargetTitle && normTmdbTitle.startsWith(normTargetTitle))) {
        score += 30;
      } else if (tmdbTitle.includes(targetTitle) || (normTargetTitle && normTmdbTitle.includes(normTargetTitle))) {
        score += 15;
      }

      // 3. Beschreibungs-Fingerabdruck (Telegram-Text vs. TMDb-Overview)
      if (contextWords.length > 0 && movie.overview) {
        const ovLower = String(movie.overview).toLowerCase();
        let matches = 0;
        for (const word of contextWords) {
          if (ovLower.includes(word)) matches++;
        }
        score += Math.min(matches * 20, 100);
      }

      // 4. Bekanntheits-Bonus (Schutz gegen billige Mockbuster im selben Jahr)
      const votes = Number(movie.vote_count || 0);
      if (votes > 1000) score += 35;
      else if (votes > 200) score += 20;
      else if (votes > 50) score += 10;
      else if (votes < 10) score -= 15;

      return { movie, score };
    });

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return Number(b.movie?.popularity || 0) - Number(a.movie?.popularity || 0);
    });
    return scored[0].movie;
  }

  // MODUL 3.2: Entfernt eine eingebettete römische Zahl (I bis XIII) vor einem Untertitel (z.B. "Star Trek IX Nemesis" -> "Star Trek Nemesis")
  function stripRomanNumeralBeforeSubtitle(titleStr) {
    if (!titleStr) return "";
    const s = String(titleStr).trim();
    const m = s.match(/^(.+?)\s+\b(X?I{1,3}|I?V|VI{0,3}|I?X|XI{1,3})\b(?:\s*[:\-–—]\s*|\s+)(.{3,})$/i);
    if (!m) return "";
    return `${m[1].trim()} ${m[3].trim()}`.replace(/\s+/g, " ").trim();
  }

  /**
   * Sucht auf TMDb und prüft das Ergebnis auf Kontext-Konflikte (MODUL 3 inkl. +150 Exact-Bonus,
   * Römische-Zahlen-Retry, Dual-Source-Fallback & Miniserien-/search/tv-Fallback).
   */
  async function findOnTMDbWithValidation(parsedItem, tmdbApiKeyOrEnv, customCachedFetchJson = null) {
    if (!parsedItem) {
      return { status: "?", tmdbMatch: null, contextError: true, reviewReasonCode: "PARSER_AMBIGUITY", errorReason: "Kein Eintrag übergeben" };
    }
    const baseUrl = "https://api.themoviedb.org/3";
    let type = (parsedItem.mediaType === "tv" || parsedItem.isSeries || parsedItem.typeCode === "s") ? "tv" : "movie";
    // MODUL 2.5: Kein 40/50-Zeichen-Abschneider mitten im Wort! Limit auf 120 Zeichen / > 15 Wörter
    if (parsedItem.title && (String(parsedItem.title).length > 120 || String(parsedItem.title).split(/\s+/).length > 15)) {
      if (!parsedItem.contextOverview) parsedItem.contextOverview = String(parsedItem.title);
      parsedItem.title = String(parsedItem.title).split(/[:\n(]/)[0].trim().slice(0, 120);
    }
    if (parsedItem.cleanTitle && (String(parsedItem.cleanTitle).length > 120 || String(parsedItem.cleanTitle).split(/\s+/).length > 15)) {
      if (!parsedItem.contextOverview) parsedItem.contextOverview = String(parsedItem.cleanTitle);
      parsedItem.cleanTitle = String(parsedItem.cleanTitle).split(/[:\n(]/)[0].trim().slice(0, 120);
    }
    const rawQueryTitle = String(parsedItem.title || parsedItem.cleanTitle || "").trim();
    // 1. Doppelpunkt nach Römischen Zahlen erzwingen ("Star Trek II Der Zorn des Khan" -> "Star Trek II: Der Zorn des Khan")
    const queryTitle = rawQueryTitle.replace(/\b(X?I{1,3}|I?V|VI{0,3}|I?X|XI{1,3})\s+([A-ZÄÖÜ])/g, "$1: $2");
    const cleanedMovieQ = type === "movie" ? cleanMovieQuery(queryTitle) : queryTitle;

    const isEnvObj = tmdbApiKeyOrEnv && typeof tmdbApiKeyOrEnv === "object";
    const bearerToken = isEnvObj ? tmdbApiKeyOrEnv.TMDB_BEARER_TOKEN : null;
    const apiKeyStr = typeof tmdbApiKeyOrEnv === "string" ? tmdbApiKeyOrEnv : (isEnvObj ? (tmdbApiKeyOrEnv.TMDB_API_KEY || tmdbApiKeyOrEnv.TMDB_KEY || "") : "");

    const cachedFetchJson = typeof customCachedFetchJson === "function"
      ? customCachedFetchJson
      : async (url) => {
          const cleanUrl = !apiKeyStr ? url.replace(/[?&]api_key=undefined/g, "") : url;
          const headers = { accept: "application/json" };
          if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
          return await cachedExternalFetchJson(cleanUrl, { headers });
        };

    const buildUrl = (pathWithLang) => {
      if (!bearerToken && apiKeyStr) {
        const sep = pathWithLang.includes("?") ? "&" : "?";
        return `${baseUrl}${pathWithLang}${sep}api_key=${encodeURIComponent(apiKeyStr)}`;
      }
      return `${baseUrl}${pathWithLang}`;
    };

    let tmdbHit = null;
    let fallbackWrongYearHit = null;

    const getHitYearDiff = (hit) => {
      if (!hit || !parsedItem.year) return 0;
      const rel = String(hit.release_date || hit.first_air_date || "");
      const y = rel ? parseInt(rel.slice(0, 4), 10) : null;
      return y ? Math.abs(Number(parsedItem.year) - y) : 0;
    };

    const acceptCandidateHit = (candidate) => {
      if (!candidate) return;
      if (getHitYearDiff(candidate) <= 2) {
        if (!tmdbHit) tmdbHit = candidate;
      } else if (!fallbackWrongYearHit) {
        fallbackWrongYearHit = candidate;
      }
    };

    // 1. Direkte ID (nur echte TMDb-IDs < 8.000.000!)
    if (isRealTmdbId(parsedItem.tmdbId)) {
      tmdbHit = await cachedFetchJson(buildUrl(`/${type}/${parsedItem.tmdbId}?language=de-DE`));
    }

    const isCandidateDach = (item) => {
      if (!item || typeof item !== "object") return false;
      if (String(item.original_language || "").toLowerCase() === "de") return true;
      const countries = Array.isArray(item.origin_country) ? item.origin_country : [];
      return countries.some(c => /^(?:DE|AT|CH|XG)$/i.test(String(c || "").trim()));
    };

    const pickBestHitBySmallestYearDiff = (resultsList, overrideTitle = null, searchType = type) => {
      if (!Array.isArray(resultsList) || resultsList.length === 0) return null;
      if (searchType === "movie") {
        return pickBestTMDbMovie(resultsList, overrideTitle ? { ...parsedItem, title: overrideTitle } : parsedItem);
      }
      const targetY = parsedItem.year ? Number(parsedItem.year) : null;
      const normQ = normalizeCompareString(overrideTitle || queryTitle);
      return [...resultsList].sort((a, b) => {
        const aTitle = normalizeCompareString(a.title || a.name || "");
        const bTitle = normalizeCompareString(b.title || b.name || "");
        const aOrig  = normalizeCompareString(a.original_title || a.original_name || "");
        const bOrig  = normalizeCompareString(b.original_title || b.original_name || "");
        const aExact = (aTitle === normQ || aOrig === normQ) ? 1 : 0;
        const bExact = (bTitle === normQ || bOrig === normQ) ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        if (targetY) {
          const aDate = String(a.release_date || a.first_air_date || "");
          const bDate = String(b.release_date || b.first_air_date || "");
          const aYear = aDate ? parseInt(aDate.slice(0, 4), 10) : 9999;
          const bYear = bDate ? parseInt(bDate.slice(0, 4), 10) : 9999;
          const aDiff = Math.abs(aYear - targetY);
          const bDiff = Math.abs(bYear - targetY);
          if (aDiff !== bDiff) return aDiff - bDiff;
        } else if (aExact && bExact) {
          const aDach = isCandidateDach(a);
          const bDach = isCandidateDach(b);
          if (aDach !== bDach) {
            const nonDach = aDach ? b : a;
            const dach = aDach ? a : b;
            const nonDachIsGlobalHit = (Number(nonDach.vote_count || 0) >= 150 || Number(nonDach.popularity || 0) >= 25) && Number(dach.vote_count || 0) < 30;
            if (!nonDachIsGlobalHit) return aDach ? -1 : 1;
          }
        }
        return Number(b.popularity || 0) - Number(a.popularity || 0);
      })[0];
    };

    const queryTmdbWithAndWithoutYear = async (qStr, searchType = type) => {
      if (!qStr || qStr.length < 2 || tmdbHit) return;
      const yp = searchType === "movie" ? "primary_release_year" : "first_air_date_year";
      if (parsedItem.year) {
        const resY = await cachedFetchJson(
          buildUrl(`/search/${searchType}?query=${encodeURIComponent(qStr)}&${yp}=${parsedItem.year}&language=de-DE`)
        );
        if (resY?.results?.length > 0) {
          const bestY = pickBestHitBySmallestYearDiff(resY.results, qStr, searchType);
          if (bestY) acceptCandidateHit({ ...bestY, _resolvedType: searchType });
        }
      }
      if (!tmdbHit) {
        const resNoY = await cachedFetchJson(
          buildUrl(`/search/${searchType}?query=${encodeURIComponent(qStr)}&language=de-DE`)
        );
        if (resNoY?.results?.length > 0) {
          const bestNoY = pickBestHitBySmallestYearDiff(resNoY.results, qStr, searchType);
          if (bestNoY) acceptCandidateHit({ ...bestNoY, _resolvedType: searchType });
        }
      }
    };

    // 2 & 3. Suche MIT Artikel & Original-Titel (MODUL 3.1: Artikel bleibt in den Hauptstufen erhalten!)
    if (!tmdbHit && queryTitle) {
      await queryTmdbWithAndWithoutYear(queryTitle, type);
      if (!tmdbHit && rawQueryTitle !== queryTitle) {
        await queryTmdbWithAndWithoutYear(rawQueryTitle, type);
      }
      if (!tmdbHit && cleanedMovieQ && cleanedMovieQ !== queryTitle.toLowerCase()) {
        await queryTmdbWithAndWithoutYear(cleanedMovieQ, type);
      }
    }

    // 3B. MODUL 3.2: Römische-Zahlen-Retry bei Jahres-Konflikt ("Star Trek IX Nemesis (2002)" -> "Star Trek Nemesis")
    if (!tmdbHit) {
      const romanStripped = stripRomanNumeralBeforeSubtitle(rawQueryTitle) || stripRomanNumeralBeforeSubtitle(queryTitle);
      if (romanStripped && romanStripped.toLowerCase() !== rawQueryTitle.toLowerCase()) {
        await queryTmdbWithAndWithoutYear(romanStripped, type);
      }
    }

    // 3C. MODUL 3.3: Dual-Source-Fallback (titleFromText <-> titleFromFileName, z.B. "Shootaut" vs. "Shootout")
    if (!tmdbHit) {
      const altSources = [parsedItem.titleFromFileName, parsedItem.titleFromText]
        .map(s => String(s || "").trim())
        .filter(s => s.length >= 2 && normalizeCompareString(s) !== normalizeCompareString(rawQueryTitle));
      for (const altSrc of altSources) {
        if (tmdbHit) break;
        await queryTmdbWithAndWithoutYear(altSrc, type);
        if (!tmdbHit) {
          const altRoman = stripRomanNumeralBeforeSubtitle(altSrc);
          if (altRoman) await queryTmdbWithAndWithoutYear(altRoman, type);
        }
      }
    }

    // 3D. Umlaut-Normalisierung (ae, oe, ue -> ä, ö, ü, z.B. "Rotkaeppchen.1954.mp4" -> "Rotkäppchen")
    if (!tmdbHit && /(?:ae|oe|ue)/i.test(queryTitle) && !/[äöüß]/i.test(queryTitle)) {
      const umlautTitle = queryTitle
        .replace(/ae/g, "ä").replace(/oe/g, "ö").replace(/ue/g, "ü")
        .replace(/Ae/g, "Ä").replace(/Oe/g, "Ö").replace(/Ue/g, "Ü");
      await queryTmdbWithAndWithoutYear(umlautTitle, type);
    }

    // 4. Untertitel-Fallback / Bindestrich-Cutter ("Silk Road - Gebieter des Darknets" -> "Silk Road")
    if (!tmdbHit && (queryTitle.includes("-") || queryTitle.includes("–") || queryTitle.includes("—") || queryTitle.includes(":"))) {
      const shortTitle = queryTitle.split(/\s*[-–—:]\s*/)[0].trim();
      if (shortTitle.length >= 2 && shortTitle.toLowerCase() !== queryTitle.toLowerCase()) {
        await queryTmdbWithAndWithoutYear(shortTitle, type);
      }
    }

    // 4B. MODUL 3.1: Artikel-Fallback NUR im letzten Schritt, wenn die Suche MIT Artikel 0 passende Treffer geliefert hat!
    const articleRegex = /^(?:the|a|an|der|die|das|les|le|la)\s+/i;
    if (!tmdbHit && !fallbackWrongYearHit && articleRegex.test(queryTitle)) {
      const titleWithoutArticle = queryTitle.replace(articleRegex, "").trim();
      if (titleWithoutArticle.length >= 3) {
        await queryTmdbWithAndWithoutYear(titleWithoutArticle, type);
      }
    }

    // 4C. MODUL 3.5: Miniserien-Fallback auf /search/tv (z.B. "Halo Nightfall (2014)")
    if (!tmdbHit && type === "movie") {
      await queryTmdbWithAndWithoutYear(queryTitle, "tv");
      if (!tmdbHit && parsedItem.titleFromFileName && normalizeCompareString(parsedItem.titleFromFileName) !== normalizeCompareString(queryTitle)) {
        await queryTmdbWithAndWithoutYear(parsedItem.titleFromFileName, "tv");
      }
      if (tmdbHit && tmdbHit._resolvedType === "tv") {
        type = "tv";
      }
    }

    // Falls nur ein Treffer aus einem falschen Jahrzehnt (> 2 Jahre Abweichung) existierte, diesen für die Konflikt-Meldung heranziehen
    if (!tmdbHit && fallbackWrongYearHit) {
      tmdbHit = fallbackWrongYearHit;
    }

    if (!tmdbHit) {
      return {
        status: "?",
        tmdbMatch: null,
        contextError: true,
        reviewReasonCode: "TMDB_NOT_FOUND",
        errorReason: "Kein Treffer auf TMDb gefunden"
      };
    }

    // 5. Harte Sperre gegen falsche Jahrzehnte (Jahr im Post vs. echtes TMDb-Jahr > 2 Jahre Abweichung blockieren + Teil-Nummer prüfen)
    const releaseDate = tmdbHit.release_date || tmdbHit.first_air_date || "";
    const tmdbYear    = releaseDate ? parseInt(releaseDate.slice(0, 4), 10) : null;
    const yearDiff    = (parsedItem.year && tmdbYear) ? Math.abs(Number(parsedItem.year) - tmdbYear) : 0;

    const trailingNumMatch = queryTitle.match(/\b([2-9])\s*$/);
    const seqNum = trailingNumMatch ? trailingNumMatch[1] : null;
    const tmdbTitlesCombined = `${tmdbHit.title || ""} ${tmdbHit.original_title || ""} ${tmdbHit.name || ""} ${tmdbHit.original_name || ""}`.toLowerCase();
    const sequelMismatch = Boolean(seqNum && !tmdbTitlesCombined.includes(seqNum) && yearDiff >= 1);

    if (yearDiff > 2 || sequelMismatch) {
      const reasonCode = (sequelMismatch && yearDiff <= 2) ? "SEQUEL_CONFLICT" : "YEAR_CONFLICT";
      return {
        status: "?",
        tmdbMatch: tmdbHit,
        contextError: true,
        reviewReasonCode: reasonCode,
        errorReason: `Jahres-/Kontext-Sperre: Post nennt "${queryTitle} (${parsedItem.year || "o.J."})", aber TMDb-Treffer "${tmdbHit.title || tmdbHit.name}" ist von ${tmdbYear || "unbekannt"} (Abweichung: ${yearDiff} Jahre).`
      };
    }

    return {
      status: "OK",
      tmdbMatch: tmdbHit,
      resolvedType: tmdbHit._resolvedType || type,
      contextError: false,
      reviewReasonCode: null,
      errorReason: null
    };
  }

  // Gold-Master Regel 10: Mehrstufige TMDb-Suche mit MODUL 3 (Exakt-Bonus +150, Römische-Zahlen-Retry, Dual-Source & Miniserien-Fallback)
  async function findOnTMDb(env, parsedItem) {
    if (!parsedItem || (!parsedItem.tmdbId && !parsedItem.title && !parsedItem.cleanTitle)) return null;
    const baseUrl = "https://api.themoviedb.org/3";
    const type = (parsedItem.mediaType === "tv" || parsedItem.isSeries || parsedItem.typeCode === "s") ? "tv" : "movie";
    if (parsedItem.title && (String(parsedItem.title).length > 120 || String(parsedItem.title).split(/\s+/).length > 15)) {
      if (!parsedItem.contextOverview) parsedItem.contextOverview = String(parsedItem.title);
      parsedItem.title = String(parsedItem.title).split(/[:\n(]/)[0].trim().slice(0, 120);
    }
    if (parsedItem.cleanTitle && (String(parsedItem.cleanTitle).length > 120 || String(parsedItem.cleanTitle).split(/\s+/).length > 15)) {
      if (!parsedItem.contextOverview) parsedItem.contextOverview = String(parsedItem.cleanTitle);
      parsedItem.cleanTitle = String(parsedItem.cleanTitle).split(/[:\n(]/)[0].trim().slice(0, 120);
    }
    const rawQueryTitle = String(parsedItem.title || parsedItem.cleanTitle || "").trim();
    const queryTitle = rawQueryTitle.replace(/\b(X?I{1,3}|I?V|VI{0,3}|I?X|XI{1,3})\s+([A-ZÄÖÜ])/g, "$1: $2");
    const cleanedMovieQ = type === "movie" ? cleanMovieQuery(queryTitle) : queryTitle;
    const headers = {
      accept: "application/json",
      Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}`
    };

    // STUFE 1: Direkte ID-Abfrage (nur echte TMDb-IDs < 8.000.000!)
    if (isRealTmdbId(parsedItem.tmdbId)) {
      const directHit = await cachedExternalFetchJson(`${baseUrl}/${type}/${parsedItem.tmdbId}?language=de-DE`, { headers });
      if (directHit && directHit.id) return { ...directHit, _resolvedType: type, _stage: "stage1_id" };
    }

    const isDachItem = (item) => {
      if (!item || typeof item !== "object") return false;
      if (String(item.original_language || "").toLowerCase() === "de") return true;
      const countries = Array.isArray(item.origin_country) ? item.origin_country : [];
      return countries.some(c => /^(?:DE|AT|CH|XG)$/i.test(String(c || "").trim()));
    };

    const isYearAcceptable = (hit) => {
      if (!hit || !parsedItem.year) return true;
      const rel = String(hit.release_date || hit.first_air_date || "");
      const y = rel ? parseInt(rel.slice(0, 4), 10) : null;
      return !y || Math.abs(Number(parsedItem.year) - y) <= 2;
    };

    let fallbackWrongDecadeHit = null;
    let totalRawResultsSeen = 0;

    const searchTmdbStage = async (qStr, includeYear = true, searchType = type) => {
      if (!qStr || qStr.length < 1) return null;
      const params = new URLSearchParams({
        query: qStr,
        language: "de-DE",
        page: "1"
      });
      if (includeYear && parsedItem.year) {
        const yp = searchType === "movie" ? "primary_release_year" : "first_air_date_year";
        params.set(yp, String(parsedItem.year));
      }
      const data = await cachedExternalFetchJson(`${baseUrl}/search/${searchType}?${params.toString()}`, { headers });
      if (!Array.isArray(data?.results) || data.results.length === 0) return null;
      totalRawResultsSeen += data.results.length;
      if (searchType === "movie") {
        const bestMovie = pickBestTMDbMovie(data.results, { ...parsedItem, title: qStr });
        const sortedMovies = bestMovie
          ? [bestMovie, ...data.results.filter(r => r && r.id !== bestMovie.id)]
          : data.results;
        const candidate = { ...(bestMovie || data.results[0]), _resolvedType: searchType, _allResults: sortedMovies.slice(0, 6) };
        if (isYearAcceptable(candidate)) return candidate;
        if (!fallbackWrongDecadeHit) fallbackWrongDecadeHit = candidate;
        return null;
      }
      const normQ = normalizeCompareString(qStr);
      const sortedResults = [...data.results].sort((a, b) => {
        const aTitle = normalizeCompareString(a.title || a.name || "");
        const bTitle = normalizeCompareString(b.title || b.name || "");
        const aOrig  = normalizeCompareString(a.original_title || a.original_name || "");
        const bOrig  = normalizeCompareString(b.original_title || b.original_name || "");
        const aExact = (aTitle === normQ || aOrig === normQ) ? 1 : 0;
        const bExact = (bTitle === normQ || bOrig === normQ) ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        if (!parsedItem.year && aExact && bExact) {
          const aDach = isDachItem(a);
          const bDach = isDachItem(b);
          if (aDach !== bDach) {
            const nonDach = aDach ? b : a;
            const dach = aDach ? a : b;
            const nonDachIsGlobalHit = (Number(nonDach.vote_count || 0) >= 150 || Number(nonDach.popularity || 0) >= 25) && Number(dach.vote_count || 0) < 30;
            if (!nonDachIsGlobalHit) return aDach ? -1 : 1;
          }
        }
        return Number(b.popularity || 0) - Number(a.popularity || 0);
      });
      const candidate = { ...sortedResults[0], _resolvedType: searchType, _allResults: sortedResults.slice(0, 6) };
      if (isYearAcceptable(candidate)) return candidate;
      if (!fallbackWrongDecadeHit) fallbackWrongDecadeHit = candidate;
      return null;
    };

    // STUFE 2: Suche mit Titel + Jahr
    if (parsedItem.year && queryTitle) {
      const hitWithYear = await searchTmdbStage(queryTitle, true, type);
      if (hitWithYear) return { ...hitWithYear, _stage: "stage2_title_year" };
      if (rawQueryTitle !== queryTitle) {
        const hitRawYear = await searchTmdbStage(rawQueryTitle, true, type);
        if (hitRawYear) return { ...hitRawYear, _stage: "stage2_raw_year" };
      }
      if (cleanedMovieQ && cleanedMovieQ !== queryTitle.toLowerCase()) {
        const hitCleanWithYear = await searchTmdbStage(cleanedMovieQ, true, type);
        if (hitCleanWithYear) return { ...hitCleanWithYear, _stage: "stage2_clean_movie_year" };
      }
    }

    // STUFE 3A: Suche OHNE Jahr
    if (queryTitle) {
      const hitWithoutYear = await searchTmdbStage(queryTitle, false, type);
      if (hitWithoutYear) return { ...hitWithoutYear, _stage: "stage3a_title" };
      if (cleanedMovieQ && cleanedMovieQ !== queryTitle.toLowerCase()) {
        const hitCleanWithoutYear = await searchTmdbStage(cleanedMovieQ, false, type);
        if (hitCleanWithoutYear) return { ...hitCleanWithoutYear, _stage: "stage3a_clean_movie" };
      }
    }

    // STUFE 3B: MODUL 3.2 Römische-Zahlen-Retry bei Jahres-Konflikt ("Star Trek IX Nemesis (2002)" -> "Star Trek Nemesis")
    const romanStripped = stripRomanNumeralBeforeSubtitle(rawQueryTitle) || stripRomanNumeralBeforeSubtitle(queryTitle);
    if (romanStripped && romanStripped.toLowerCase() !== rawQueryTitle.toLowerCase()) {
      if (parsedItem.year) {
        const hitRomanY = await searchTmdbStage(romanStripped, true, type);
        if (hitRomanY) return { ...hitRomanY, _stage: "stage3b_roman_retry_year" };
      }
      const hitRomanNoY = await searchTmdbStage(romanStripped, false, type);
      if (hitRomanNoY) return { ...hitRomanNoY, _stage: "stage3b_roman_retry" };
    }

    // STUFE 3C: MODUL 3.3 Dual-Source-Fallback (titleFromText <-> titleFromFileName, z.B. "Shootaut" vs. "Shootout")
    const altSources = [parsedItem.titleFromFileName, parsedItem.titleFromText]
      .map(s => String(s || "").trim())
      .filter(s => s.length >= 2 && normalizeCompareString(s) !== normalizeCompareString(rawQueryTitle));
    for (const altSrc of altSources) {
      if (parsedItem.year) {
        const hitAltY = await searchTmdbStage(altSrc, true, type);
        if (hitAltY) return { ...hitAltY, _stage: "stage3c_dualsource_year" };
      }
      const hitAltNoY = await searchTmdbStage(altSrc, false, type);
      if (hitAltNoY) return { ...hitAltNoY, _stage: "stage3c_dualsource" };
      const altRoman = stripRomanNumeralBeforeSubtitle(altSrc);
      if (altRoman) {
        const hitAltRoman = await searchTmdbStage(altRoman, Boolean(parsedItem.year), type);
        if (hitAltRoman) return { ...hitAltRoman, _stage: "stage3c_dualsource_roman" };
      }
    }

    // STUFE 3D: Suche mit Originaltitel
    if (parsedItem.originalTitle && parsedItem.originalTitle !== queryTitle) {
      const hitOriginal = await searchTmdbStage(parsedItem.originalTitle, false, type);
      if (hitOriginal) return { ...hitOriginal, _stage: "stage3d_original" };
    }

    // STUFE 3E: Umlaut-Normalisierung ("Rotkaeppchen.1954.mp4" -> "Rotkäppchen")
    if (/(?:ae|oe|ue)/i.test(queryTitle) && !/[äöüß]/i.test(queryTitle)) {
      const umlautTitle = queryTitle
        .replace(/ae/g, "ä").replace(/oe/g, "ö").replace(/ue/g, "ü")
        .replace(/Ae/g, "Ä").replace(/Oe/g, "Ö").replace(/Ue/g, "Ü");
      if (parsedItem.year) {
        const hitUmlautYear = await searchTmdbStage(umlautTitle, true, type);
        if (hitUmlautYear) return { ...hitUmlautYear, _stage: "stage3e_umlaut_year" };
      }
      const hitUmlaut = await searchTmdbStage(umlautTitle, false, type);
      if (hitUmlaut) return { ...hitUmlaut, _stage: "stage3e_umlaut" };
    }

    // STUFE 4: Untertitel-Fallback / Bindestrich-Split ("Silk Road - Gebieter des Darknets" -> "Silk Road")
    if (queryTitle.includes("-") || queryTitle.includes("–") || queryTitle.includes("—") || queryTitle.includes(":")) {
      const mainTitle = queryTitle.split(/\s*[-–—:]\s*/)[0].trim();
      if (mainTitle.length >= 2 && mainTitle.toLowerCase() !== queryTitle.toLowerCase()) {
        if (parsedItem.year) {
          const hitSplitYear = await searchTmdbStage(mainTitle, true, type);
          if (hitSplitYear) return { ...hitSplitYear, _stage: "stage4_split_year" };
        }
        const hitSplit = await searchTmdbStage(mainTitle, false, type);
        if (hitSplit) return { ...hitSplit, _stage: "stage4_split" };
      }
    }

    // STUFE 4B: MODUL 3.1 Artikel-Fallback NUR wenn die Suche MIT Artikel 0 Treffer geliefert hat!
    const articleRegex = /^(?:the|a|an|der|die|das|les|le|la)\s+/i;
    if (totalRawResultsSeen === 0 && articleRegex.test(queryTitle)) {
      const titleWithoutArticle = queryTitle.replace(articleRegex, "").trim();
      if (titleWithoutArticle.length >= 3) {
        if (parsedItem.year) {
          const hitArtYear = await searchTmdbStage(titleWithoutArticle, true, type);
          if (hitArtYear) return { ...hitArtYear, _stage: "stage4b_article_year" };
        }
        const hitArt = await searchTmdbStage(titleWithoutArticle, false, type);
        if (hitArt) return { ...hitArt, _stage: "stage4b_article" };
      }
    }

    // STUFE 4C: MODUL 3.5 Miniserien-Fallback auf /search/tv (z.B. "Halo Nightfall (2014)")
    if (type === "movie") {
      if (parsedItem.year) {
        const hitTvY = await searchTmdbStage(queryTitle, true, "tv");
        if (hitTvY) return { ...hitTvY, _resolvedType: "tv", _stage: "stage4c_miniseries_tv_year" };
      }
      const hitTvNoY = await searchTmdbStage(queryTitle, false, "tv");
      if (hitTvNoY) return { ...hitTvNoY, _resolvedType: "tv", _stage: "stage4c_miniseries_tv" };
    }

    return fallbackWrongDecadeHit ? { ...fallbackWrongDecadeHit, _stage: "stage_wrong_decade_conflict" } : null;
  }

  // ============================================================================
  // MULTI-API FALLBACK KASKADE: 1. TMDb -> 2. OMDb -> 3. Wikidata -> 4. MediaWiki (Wikipedia DE/EN)
  // ============================================================================
  async function fetchOmdbFallback(env, title, year = null, typeCode = "m", imdbId = null) {
    const cleanQ = String(title || "").replace(/\s*\(\d{4}\)$/, "").trim();
    if (!cleanQ && !imdbId) return null;
    const omdbKey = env?.OMDB_API_KEY || env?.OMDB_KEY || "trilogy";
    const omdbType = typeCode === "s" ? "series" : "movie";
    const queryParams = new URLSearchParams({ apikey: omdbKey, plot: "short" });
    if (imdbId) {
      queryParams.set("i", String(imdbId));
    } else {
      queryParams.set("t", cleanQ);
      queryParams.set("type", omdbType);
      if (year) queryParams.set("y", String(year));
    }

    let data = await cachedExternalFetchJson(`https://www.omdbapi.com/?${queryParams.toString()}`, {}, 3500);
    if ((!data || data.Response === "False") && year && !imdbId) {
      queryParams.delete("y");
      data = await cachedExternalFetchJson(`https://www.omdbapi.com/?${queryParams.toString()}`, {}, 3500);
    }
    if (!data || data.Response === "False" || !data.Title) return null;

    const resolvedTc = data.Type === "series" ? "s" : typeCode;
    // Zuerst versuchen, die gefundene IMDb-ID direkt in eine echte TMDb-ID (1..99.999.999) aufzulösen!
    if (data.imdbID && hasTmdbCredentials(env)) {
      const tmdbBridged = await resolveExternalIdToTmdb(env, data.imdbID, "imdb_id", resolvedTc).catch(() => null);
      if (tmdbBridged && tmdbBridged.id && tmdbBridged.id < 8000000) {
        return tmdbBridged;
      }
    }

    // Disjunkter 100M-Block für OMDb/IMDb (100.000.000 .. 199.999.999) OHNE Modulo-390k-Kürzung!
    // IMDb-IDs sind global über Filme und Serien hinweg eindeutig (tt1234567 -> 101234567).
    const rawImdbDigits = data.imdbID ? parseInt(String(data.imdbID).replace(/\D/g, ""), 10) : 0;
    const omdbId = rawImdbDigits > 0
      ? (100000000 + (rawImdbDigits % 99999999))
      : hashStringToPositiveInt(`omdb_${resolvedTc}_${data.Title}_${data.Year}`, 190000000, 9999999);
    const parsedYear = String(data.Year || "").match(/\d{4}/)?.[0] || (year ? String(year) : "k.A.");
    const rawOmdbPoster = data.Poster && data.Poster !== "N/A" ? String(data.Poster).trim() : "";
    const posterUrl = /^http:\/\//i.test(rawOmdbPoster) ? ("https://" + rawOmdbPoster.slice(7)) : rawOmdbPoster;
    const voteAvg = parseFloat(data.imdbRating) || 0;

    return {
      source: "OMDb",
      id: omdbId,
      imdbId: data.imdbID || null,
      typeCode: resolvedTc,
      title: String(data.Title).trim(),
      originalTitle: String(data.Title).trim(),
      year: parsedYear,
      releaseDate: parsedYear !== "k.A." ? `${parsedYear}-01-01` : "Keine Angabe",
      runtime: data.Runtime && data.Runtime !== "N/A" ? data.Runtime.replace("min", "Min.") : "Keine Angabe",
      genres: data.Genre && data.Genre !== "N/A" ? data.Genre : (resolvedTc === "s" ? "Serie" : "Film"),
      directors: data.Director && data.Director !== "N/A" ? data.Director : "Keine Angabe",
      casts: data.Actors && data.Actors !== "N/A" ? data.Actors : "Keine Angabe",
      country: data.Country && data.Country !== "N/A" ? data.Country : "k.A.",
      overview: data.Plot && data.Plot !== "N/A" ? data.Plot : "Metadaten über OMDb Fallback geladen.",
      poster: posterUrl,
      external_poster_url: posterUrl,
      vote_average: voteAvg,
      confidence: 82
    };
  }

  const PERSON_OR_NON_MEDIA_DESC_REGEX = /\b(?:schauspieler|schauspielerin|filmschauspieler|filmschauspielerin|fernsehschauspieler|theaterschauspieler|actor|actress|regisseur|regisseurin|filmregisseur|director|drehbuchautor|screenwriter|filmproduzent|produzent|producer|synchronsprecher|voice actor|kameramann|komponist|composer|sänger|sängerin|singer|musiker|musician|band|politiker|politician|sportler|fußball|footballer|autor|schriftsteller|writer|journalist|moderator|unternehmer|wissenschaftler|militärperson|person|mensch|human|biografie|biography|unternehmen|company|videospiel|video game|album|lied|song|single)\b/i;
  const WIKIDATA_BLOCKED_INSTANCE_IDS = new Set([
    "Q5",        // Mensch / Human (Schauspieler, Regisseur, etc.)
    "Q215627",   // Person
    "Q95074",    // Fiktive Figur
    "Q15632617", // Fiktiver Mensch
    "Q482994",   // Musikalbum
    "Q7366",     // Lied / Song
    "Q7889",     // Videospiel
    "Q43229",    // Organisation / Unternehmen
    "Q515",      // Stadt
    "Q6256"      // Staat / Land
  ]);

  async function fetchWikidataFallback(env, title, year = null, typeCode = "m") {
    const cleanQ = String(title || "").replace(/\s*\(\d{4}\)$/, "").trim();
    if (!cleanQ || cleanQ.length < 2) return null;

    const searchLangs = ["de", "en"];
    for (const lang of searchLangs) {
      const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(cleanQ)}&language=${lang}&uselang=de&type=item&limit=6&format=json&origin=*`;
      const searchData = await cachedExternalFetchJson(searchUrl, {
        headers: { "User-Agent": "TelePortMediaBot/2.0 (CloudflareWorker)" }
      }, 3500);
      const hits = searchData?.search || [];
      if (!Array.isArray(hits) || hits.length === 0) continue;

      // Strikter Filter: Personen/Schauspieler sofort ausschließen, nur echte Film/Serien-Beschreibungen zulassen
      const mediaHits = hits.filter(h => {
        const desc = String(h.description || "").toLowerCase();
        if (!desc) return false;
        if (PERSON_OR_NON_MEDIA_DESC_REGEX.test(desc)) return false;
        return /\b(?:film|spielfilm|fernsehfilm|kinofilm|kurzfilm|dokumentarfilm|animationsfilm|serie|fernsehserie|miniserie|tv-serie|television series|motion picture|movie|anime|sitcom|telenovela|mehrteiler)\b/i.test(desc);
      });
      if (mediaHits.length === 0) continue;

      for (const candidateItem of mediaHits) {
        if (!candidateItem || !candidateItem.id) continue;
        const entityId = candidateItem.id;
        const entityUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(entityId)}&props=claims|labels|descriptions&languages=de|en&format=json&origin=*`;
        const entityData = await cachedExternalFetchJson(entityUrl, {
          headers: { "User-Agent": "TelePortMediaBot/2.0 (CloudflareWorker)" }
        }, 3500);
        const ent = entityData?.entities?.[entityId];
        if (!ent) continue;

        const claims = ent.claims || {};
        // Prüfe P31 (instance of): Niemals Q5 (Mensch/Schauspieler) oder gesperrte Klassen durchlassen!
        const instanceIds = (claims.P31 || [])
          .map(c => c?.mainsnak?.datavalue?.value?.id)
          .filter(Boolean);
        if (instanceIds.some(id => WIKIDATA_BLOCKED_INSTANCE_IDS.has(id))) {
          continue;
        }

        const labelDe = ent.labels?.de?.value || ent.labels?.en?.value || candidateItem.label || cleanQ;
        const descDe = ent.descriptions?.de?.value || ent.descriptions?.en?.value || candidateItem.description || "Wikidata-Medieneintrag";
        const descEn = ent.descriptions?.en?.value || "";
        if (PERSON_OR_NON_MEDIA_DESC_REGEX.test(`${descDe} ${descEn}`)) {
          continue;
        }

        // Prüfe ob Wikidata direkt eine offizielle TMDb-ID gespeichert hat (P4947 = TMDb Movie ID, P4983 = TMDb TV Series ID)
        const tmdbMovieClaim = claims.P4947?.[0]?.mainsnak?.datavalue?.value;
        const tmdbTvClaim = claims.P4983?.[0]?.mainsnak?.datavalue?.value;
        if (tmdbMovieClaim && /^\d+$/.test(String(tmdbMovieClaim))) {
          const det = await fetchMovieDetails(env, Number(tmdbMovieClaim));
          if (det && det.id) {
            const yr = String(det.releaseDate || "").split("-")[0] || (year ? String(year) : "k.A.");
            return {
              source: "Wikidata->TMDb",
              id: Number(det.id),
              tmdbId: Number(det.id),
              typeCode: "m",
              title: det.title,
              originalTitle: det.title,
              year: yr,
              releaseDate: det.releaseDate || "Keine Angabe",
              runtime: det.runtime || "Keine Angabe",
              genres: det.genres || "Film",
              directors: det.directors || "Keine Angabe",
              casts: det.casts || "Keine Angabe",
              country: det.country || "k.A.",
              overview: det.overview || "",
              poster: resolvePosterUrl(det.poster_path, "w185", det.external_poster_url),
              external_poster_url: det.external_poster_url || "",
              vote_average: det.vote_average || 0,
              confidence: 88
            };
          }
        }
        if (tmdbTvClaim && /^\d+$/.test(String(tmdbTvClaim))) {
          const det = await fetchSeriesDetails(env, Number(tmdbTvClaim));
          if (det && det.id) {
            const yr = String(det.releaseDate || "").split("-")[0] || (year ? String(year) : "k.A.");
            return {
              source: "Wikidata->TMDb",
              id: Number(det.id),
              tmdbId: Number(det.id),
              typeCode: "s",
              title: det.title,
              originalTitle: det.title,
              year: yr,
              releaseDate: det.releaseDate || "Keine Angabe",
              runtime: det.runtime || "Keine Angabe",
              genres: det.genres || "Serie",
              directors: det.directors || "Keine Angabe",
              casts: det.casts || "Keine Angabe",
              country: det.country || "k.A.",
              overview: det.overview || "",
              poster: resolvePosterUrl(det.poster_path, "w185", det.external_poster_url),
              external_poster_url: det.external_poster_url || "",
              vote_average: det.vote_average || 0,
              confidence: 88
            };
          }
        }

        // Prüfe P345 (IMDb-ID in Wikidata) -> Brücke auf echte TMDb-ID!
        const imdbClaim = claims.P345?.[0]?.mainsnak?.datavalue?.value;
        if (imdbClaim && /^tt\d+$/i.test(String(imdbClaim).trim()) && hasTmdbCredentials(env)) {
          const isTvDescPrelim = /(?:serie|fernsehserie|miniserie|staffel|tv series|television series)/i.test(descDe);
          const bridged = await resolveExternalIdToTmdb(env, String(imdbClaim).trim(), "imdb_id", isTvDescPrelim ? "s" : typeCode).catch(() => null);
          if (bridged && bridged.id && bridged.id < 8000000) {
            return bridged;
          }
        }

        // Falls keine TMDb-ID verknüpft ist, nur zulassen wenn P577 (Veröffentlichungsdatum), P57 (Regisseur), P136 (Genre) oder P345 (IMDb) existiert
        const hasMediaClaims = Boolean(claims.P577 || claims.P57 || claims.P136 || claims.P161 || claims.P345);
        if (!hasMediaClaims) continue;

        const pubTime = claims.P577?.[0]?.mainsnak?.datavalue?.value?.time || "";
        const wdYear = pubTime.match(/([12]\d{3})/)?.[1] || String(candidateItem.description || "").match(/\b(19\d{2}|20[0-3]\d)\b/)?.[1] || (year ? String(year) : "k.A.");
        const commonsFile = claims.P18?.[0]?.mainsnak?.datavalue?.value || "";
        const posterUrl = commonsFile
          ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(String(commonsFile))}?width=400`
          : "";
        const isTvDesc = /(?:serie|fernsehserie|miniserie|staffel|tv series|television series)/i.test(descDe);
        // Disjunkter 500M-Block für Wikidata (500.000.000 .. 599.999.999) OHNE Modulo-290k-Kürzung!
        const qDigits = parseInt(String(entityId).replace(/\D/g, ""), 10) || hashStringToPositiveInt(labelDe, 0, 99999999);
        const wikidataIdNum = 500000000 + (qDigits % 99999999);

        return {
          source: "Wikidata",
          id: wikidataIdNum,
          wikidataId: entityId,
          typeCode: isTvDesc ? "s" : typeCode,
          title: String(labelDe).trim(),
          originalTitle: String(ent.labels?.en?.value || labelDe).trim(),
          year: wdYear,
          releaseDate: wdYear !== "k.A." ? `${wdYear}-01-01` : "Keine Angabe",
          runtime: "Keine Angabe",
          genres: isTvDesc ? "Serie (Wikidata)" : "Film (Wikidata)",
          directors: "Keine Angabe",
          casts: "Keine Angabe",
          country: "k.A.",
          overview: `${descDe} [Quelle: Wikidata ${entityId}]`,
          poster: posterUrl,
          external_poster_url: posterUrl,
          vote_average: 0,
          confidence: 76
        };
      }
    }
    return null;
  }

  async function fetchMediaWikiFallback(env, title, year = null, typeCode = "m") {
    const cleanQ = String(title || "").replace(/\s*\(\d{4}\)$/, "").trim();
    if (!cleanQ || cleanQ.length < 2) return null;

    const wikis = [
      { host: "de.wikipedia.org", suffix: typeCode === "s" ? " Fernsehserie" : " Film" },
      { host: "en.wikipedia.org", suffix: typeCode === "s" ? " TV series" : " film" }
    ];

    for (const w of wikis) {
      const searchStr = `${cleanQ}${year ? " " + year : ""}${w.suffix}`.trim();
      const apiUrl = `https://${w.host}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(searchStr)}&gsrlimit=4&prop=pageimages|extracts&exintro=1&explaintext=1&exchars=520&piprop=thumbnail|original&pithumbsize=400&format=json&origin=*`;
      const data = await cachedExternalFetchJson(apiUrl, {
        headers: { "User-Agent": "TelePortMediaBot/2.0 (CloudflareWorker)" }
      }, 3500);
      const pagesObj = data?.query?.pages;
      if (!pagesObj || typeof pagesObj !== "object") continue;

      const pages = Object.values(pagesObj).sort((a, b) => Number(a.index || 99) - Number(b.index || 99));
      for (const p of pages) {
        if (!p || !p.title) continue;
        const extract = String(p.extract || "").trim();
        const rawTitle = String(p.title || "");
        if (!extract || extract.length < 25) continue;

        // Biografien & Schauspieler-Artikel (z. B. "(* 14. Mai ... ist ein US-amerikanischer Schauspieler)") strikt ablehnen!
        const firstSentence = extract.split(/\.\s+/)[0] || extract.slice(0, 220);
        if (
          /\(\*\s*\d{1,2}\.\s*[A-Za-zäöüÄÖÜ]+/i.test(firstSentence) ||
          /\bborn\s+(?:[A-Z][a-z]+\s+\d{1,2}|\d{1,2}\s+[A-Z][a-z]+)/i.test(firstSentence) ||
          PERSON_OR_NON_MEDIA_DESC_REGEX.test(firstSentence) ||
          /\b(?:schauspieler|schauspielerin|actor|actress|regisseur|filmproduzent|drehbuchautor|synchronsprecher|biografie|filmografie)\b/i.test(rawTitle)
        ) {
          continue;
        }

        const isMediaArticle = /\b(?:film|spielfilm|fernsehfilm|kinofilm|dokumentarfilm|animationsfilm|fernsehserie|miniserie|serie|staffel|motion picture|television series|tv series|directed by|regie)\b/i.test(firstSentence)
                            || /\((?:film|fernsehserie|serie|miniserie|\d{4}\s+film|tv\s+series)\)/i.test(rawTitle);
        if (!isMediaArticle) continue;

        const cleanedWikiTitle = rawTitle
          .replace(/\s*\((?:Film|Fernsehserie|Serie|Miniserie|\d{4}.*?)\)$/i, "")
          .trim();
        const yrInExtract = extract.match(/\b(19[2-9]\d|20[0-3]\d)\b/)?.[1] || (year ? String(year) : "k.A.");
        const posterUrl = normalizePosterHttpsUrl(p.thumbnail?.source || p.original?.source || "");
        // Disjunkter 600M-Block für Wikipedia DE (600M..649M) und EN (650M..699M) OHNE Modulo-290k-Kürzung!
        const wikiBase = w.host.startsWith("de.") ? 600000000 : 650000000;
        const pageIdNum = Number(p.pageid) > 0
          ? (Number(p.pageid) % 49999999)
          : hashStringToPositiveInt(cleanedWikiTitle, 0, 49999999);
        const wikiId = wikiBase + pageIdNum;
        const isTv = /(?:fernsehserie|miniserie|staffel|episoden|television series|tv series)/i.test(`${p.title} ${extract}`);

        return {
          source: `MediaWiki (${w.host.split(".")[0].toUpperCase()})`,
          id: wikiId,
          pageId: p.pageid,
          typeCode: isTv ? "s" : typeCode,
          title: cleanedWikiTitle || cleanQ,
          originalTitle: cleanedWikiTitle || cleanQ,
          year: yrInExtract,
          releaseDate: yrInExtract !== "k.A." ? `${yrInExtract}-01-01` : "Keine Angabe",
          runtime: "Keine Angabe",
          genres: isTv ? "Serie (Wikipedia)" : "Film (Wikipedia)",
          directors: "Keine Angabe",
          casts: "Keine Angabe",
          country: "k.A.",
          overview: extract || `Wikipedia-Eintrag zu ${cleanedWikiTitle}.`,
          poster: posterUrl,
          external_poster_url: posterUrl,
          vote_average: 0,
          confidence: 72
        };
      }
    }
    return null;
  }

  // --- 2B. APPLE ITUNES SEARCH API FALLBACK (DEUTSCHE FILME & SERIEN + HIGH-RES ARTWORK) ---
  async function fetchItunesFallback(env, title, year = null, typeCode = "m") {
    const q = String(title || "").trim();
    if (!q || q.length < 2) return null;
    const mediaParam = typeCode === "s" ? "tvShow" : "movie";
    const entityParam = typeCode === "s" ? "tvSeason" : "movie";
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&country=DE&lang=de_de&media=${mediaParam}&entity=${entityParam}&limit=5`;
    const data = await cachedExternalFetchJson(url, {}, 3800);
    const results = Array.isArray(data?.results) ? data.results : [];
    if (results.length === 0) return null;

    const normQ = normalizeCompareString(q);
    for (const item of results) {
      const rawName = String(item.collectionName || item.trackName || "").replace(/\s*[-–]\s*Staffel\s*\d+.*$/i, "").replace(/\s*\(Season\s*\d+.*?\)$/i, "").trim();
      if (!rawName) continue;
      const normName = normalizeCompareString(rawName);
      const isMatch = normName === normQ || normName.includes(normQ) || normQ.includes(normName);
      if (!isMatch && results.indexOf(item) > 0) continue;

      const relDate = String(item.releaseDate || "").split("T")[0] || "";
      const relYear = relDate.split("-")[0] || "";
      if (year && relYear && Math.abs(Number(year) - Number(relYear)) > 3 && normName !== normQ) continue;

      const highResArt = item.artworkUrl100
        ? normalizePosterHttpsUrl(String(item.artworkUrl100).replace(/100x100bb/i, "600x900bb"))
        : "";
      // Disjunkter 700M..899M-Block für Apple iTunes DE (getrennt für Film 700M..799M und Serie 800M..899M)
      const itunesBase = typeCode === "s" ? 800000000 : 700000000;
      const rawItunesId = Number(item.collectionId || item.trackId || 0);
      const itunesId = itunesBase + (rawItunesId > 0 ? (rawItunesId % 99999999) : hashStringToPositiveInt(`itunes_${typeCode}_${rawName}`, 0, 99999999));
      return {
        source: "Apple iTunes DE",
        id: itunesId,
        typeCode: typeCode === "s" ? "s" : "m",
        title: rawName,
        originalTitle: String(item.trackCensoredName || rawName),
        year: relYear || (year ? String(year) : "k.A."),
        releaseDate: relDate || (year ? `${year}-01-01` : "Keine Angabe"),
        fsk: item.contentAdvisoryRating ? `FSK ${item.contentAdvisoryRating}` : "FSK Keine Angabe",
        runtime: item.trackTimeMillis ? `${Math.round(Number(item.trackTimeMillis) / 60000)} Min.` : "Keine Angabe",
        genres: item.primaryGenreName || (typeCode === "s" ? "Serie" : "Film"),
        directors: item.artistName || "Keine Angabe",
        casts: "Keine Angabe",
        country: "DE",
        overview: String(item.longDescription || item.shortDescription || `Apple iTunes DE Eintrag zu ${rawName}.`).trim(),
        poster: highResArt,
        external_poster_url: highResArt,
        vote_average: 7.0,
        confidence: normName === normQ ? 84 : 76
      };
    }
    return null;
  }

  // --- 2C. ANILIST GRAPHQL API FALLBACK (ANIME FILME & SERIEN INKL. HQ COVER) ---
  async function fetchAniListFallback(env, title, year = null, typeCode = "s") {
    const q = String(title || "").trim();
    if (!q || q.length < 2) return null;
    const cacheKey = `anilist_${typeCode}_${q.toLowerCase()}_${year || ""}`;
    try {
      if (typeof externalFallbackCache !== "undefined" && externalFallbackCache.has(cacheKey)) {
        return externalFallbackCache.get(cacheKey).data;
      }
      const gqlQuery = `query ($search: String) {
        Page(page: 1, perPage: 4) {
          media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
            id
            format
            episodes
            duration
            averageScore
            seasonYear
            startDate { year month day }
            title { romaji english native }
            synonyms
            genres
            description(asHtml: false)
            coverImage { extraLarge large }
            bannerImage
          }
        }
      }`;
      const res = await fetchWithTimeout("https://graphql.anilist.co", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query: gqlQuery, variables: { search: q } })
      }, 3800);
      if (!res.ok) {
        cancelResponseBody(res);
        return null;
      }
      const json = await res.json();
      const mediaList = json?.data?.Page?.media;
      if (!Array.isArray(mediaList) || mediaList.length === 0) return null;

      const normQ = normalizeCompareString(q);
      for (const m of mediaList) {
        const titles = [m.title?.english, m.title?.romaji, m.title?.native, ...(Array.isArray(m.synonyms) ? m.synonyms : [])]
          .filter(Boolean)
          .map(t => String(t).trim());
        const matchedTitle = titles.find(t => {
          const nt = normalizeCompareString(t);
          return nt === normQ || nt.includes(normQ) || normQ.includes(nt);
        });
        if (!matchedTitle) continue;

        const isAnimeMovie = m.format === "MOVIE";
        const resolvedTc = typeCode || (isAnimeMovie ? "m" : "s");
        const relYear = String(m.seasonYear || m.startDate?.year || year || "k.A.");
        const cleanDesc = String(m.description || "")
          .replace(/<[^>]*>/g, "")
          .replace(/\s+/g, " ")
          .trim();
        const bestTitle = String(m.title?.english || m.title?.romaji || matchedTitle).trim();
        const posterUrl = normalizePosterHttpsUrl(m.coverImage?.extraLarge || m.coverImage?.large || "");
        // Disjunkter 300M-Block für AniList (300.000.000 .. 399.999.999) mit 1:1 nativer AniList-ID
        const resultObj = {
          source: "AniList Anime",
          id: 300000000 + (Number(m.id || hashStringToPositiveInt(bestTitle, 0, 99999999)) % 99999999),
          typeCode: resolvedTc,
          title: bestTitle,
          originalTitle: String(m.title?.romaji || m.title?.native || bestTitle),
          year: relYear,
          releaseDate: m.startDate?.year ? `${m.startDate.year}-${String(m.startDate.month || 1).padStart(2, "0")}-${String(m.startDate.day || 1).padStart(2, "0")}` : "Keine Angabe",
          fsk: "FSK 12",
          runtime: m.duration ? `${m.duration} Min.` : "24 Min.",
          genres: Array.isArray(m.genres) && m.genres.length > 0 ? ["Anime", ...m.genres].join(", ") : "Anime",
          directors: "Keine Angabe",
          casts: "Keine Angabe",
          country: "JP",
          overview: cleanDesc || `Anime-Eintrag (${bestTitle}) aus AniList.`,
          poster: posterUrl,
          external_poster_url: posterUrl,
          vote_average: m.averageScore ? Math.round((Number(m.averageScore) / 10) * 10) / 10 : 7.5,
          numberOfSeasons: 1,
          numberOfEpisodes: Number(m.episodes || 12),
          confidence: 85
        };
        if (typeof externalFallbackCache !== "undefined") {
          if (externalFallbackCache.size > 300) {
            const firstKey = externalFallbackCache.keys().next().value;
            if (firstKey) externalFallbackCache.delete(firstKey);
          }
          externalFallbackCache.set(cacheKey, { data: resultObj, ts: Date.now() });
        }
        return resultObj;
      }
    } catch (e) {}
    return null;
  }

  // --- 2D. JIKAN API v4 (MYANIMELIST) FALLBACK FÜR ANIME ---
  async function fetchJikanAnimeFallback(env, title, year = null, typeCode = "s") {
    const q = String(title || "").trim();
    if (!q || q.length < 2) return null;
    const url = `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(q)}&limit=4&sfw=true`;
    const data = await cachedExternalFetchJson(url, {}, 3800);
    const list = Array.isArray(data?.data) ? data.data : [];
    if (list.length === 0) return null;

    const normQ = normalizeCompareString(q);
    for (const item of list) {
      const titles = [item.title_german, item.title_english, item.title, ...(Array.isArray(item.titles) ? item.titles.map(t => t?.title) : [])]
        .filter(Boolean)
        .map(t => String(t).trim());
      const matched = titles.find(t => {
        const nt = normalizeCompareString(t);
        return nt === normQ || nt.includes(normQ) || normQ.includes(nt);
      });
      if (!matched) continue;

      const isMovie = String(item.type || "").toUpperCase() === "MOVIE";
      const resolvedTc = typeCode || (isMovie ? "m" : "s");
      const relYear = String(item.year || (item.aired?.from ? String(item.aired.from).split("-")[0] : "") || year || "k.A.");
      const posterUrl = normalizePosterHttpsUrl(item.images?.jpg?.large_image_url || item.images?.jpg?.image_url || "");
      const bestTitle = String(item.title_german || item.title_english || item.title || matched).trim();
      // Disjunkter 400M-Block für MyAnimeList / Jikan (400.000.000 .. 499.999.999) mit 1:1 nativer MAL-ID
      return {
        source: "MyAnimeList (Jikan)",
        id: 400000000 + (Number(item.mal_id || hashStringToPositiveInt(bestTitle, 0, 99999999)) % 99999999),
        typeCode: resolvedTc,
        title: bestTitle,
        originalTitle: String(item.title_japanese || item.title || bestTitle),
        year: relYear,
        releaseDate: item.aired?.from ? String(item.aired.from).split("T")[0] : "Keine Angabe",
        fsk: item.rating ? String(item.rating).split(" - ")[0] : "FSK 12",
        runtime: item.duration || "24 Min.",
        genres: Array.isArray(item.genres) && item.genres.length > 0 ? ["Anime", ...item.genres.map(g => g.name)].join(", ") : "Anime",
        directors: "Keine Angabe",
        casts: "Keine Angabe",
        country: "JP",
        overview: String(item.synopsis || `MyAnimeList Eintrag zu ${bestTitle}.`).trim(),
        poster: posterUrl,
        external_poster_url: posterUrl,
        vote_average: Number(item.score || 7.4),
        numberOfSeasons: 1,
        numberOfEpisodes: Number(item.episodes || 12),
        confidence: 83
      };
    }
    return null;
  }

  // Führt die erweiterte 8-Stufen Multi-API Fallback-Kaskade aus:
  // Im "smart_emergency"-Modus (Cloudflare Free-Tier Turbo) werden nur dann, wenn TMDb 0 brauchbare Treffer hat,
  // die 3 schnellsten Zusatz-APIs (OMDb + TVMaze + iTunes DE) parallel mit hartem 1800ms Zeitlimit abgefragt!
  async function fetchMultiApiFallbackCascade(env, parsed, forceTypeCode = null, options = null) {
    const searchTitle = String(parsed?.cleanTitle || parsed?.title || "").trim();
    if (!searchTitle && !parsed?.imdbId) return null;
    const tc = forceTypeCode || (parsed?.isSeries ? "s" : "m");
    const yr = parsed?.year || null;
    const fallbackMode = String(options?.fallbackMode || "deep");

    if (fallbackMode === "smart_emergency") {
      if (!hasSubrequestBudget(16)) return null;
      const buildTvMazeObj = async () => {
        if (tc !== "s" && forceTypeCode) return null;
        const maze = await fetchTvMazeSeriesFallback(searchTitle, yr || "").catch(() => null);
        if (!maze || !maze.tvmazeId) return null;
        if (hasTmdbCredentials(env) && hasSubrequestBudget(19)) {
          if (maze.imdbId) {
            const bridgedImdb = await resolveExternalIdToTmdb(env, maze.imdbId, "imdb_id", "s").catch(() => null);
            if (bridgedImdb && bridgedImdb.id && bridgedImdb.id < 8000000) return bridgedImdb;
          }
          if (maze.tvdbId) {
            const bridgedTvdb = await resolveExternalIdToTmdb(env, maze.tvdbId, "tvdb_id", "s").catch(() => null);
            if (bridgedTvdb && bridgedTvdb.id && bridgedTvdb.id < 8000000) return bridgedTvdb;
          }
        }
        const mazeYear = String(maze.releaseDate || "").split("-")[0] || (yr ? String(yr) : "k.A.");
        return {
          source: "TVMaze",
          id: 200000000 + (Number(maze.tvmazeId) % 99999999),
          tvmazeId: Number(maze.tvmazeId),
          imdbId: maze.imdbId || null,
          tvdbId: maze.tvdbId || null,
          typeCode: "s",
          title: maze.title,
          originalTitle: maze.title,
          year: mazeYear,
          releaseDate: maze.releaseDate || "Keine Angabe",
          fsk: "FSK Keine Angabe",
          runtime: maze.runtime || "Keine Angabe",
          genres: maze.genres || "Serie",
          directors: "Keine Angabe",
          casts: maze.casts || "Keine Angabe",
          country: "k.A.",
          overview: maze.overview || "Keine Beschreibung verfügbar.",
          poster: maze.imageOriginal || "",
          external_poster_url: maze.imageOriginal || "",
          vote_average: maze.vote_average || 0,
          numberOfSeasons: maze.seasons?.length || 1,
          numberOfEpisodes: maze.episodes?.length || 0,
          seasons: maze.seasons || [],
          confidence: 80
        };
      };

      const fastRace = await Promise.race([
        Promise.allSettled([
          fetchOmdbFallback(env, searchTitle, yr, tc, parsed?.imdbId || null),
          buildTvMazeObj(),
          fetchItunesFallback(env, searchTitle, yr, tc)
        ]),
        new Promise(resolve => setTimeout(() => resolve(null), 1800))
      ]);
      if (!Array.isArray(fastRace)) return null;
      const omdbFast = fastRace[0]?.status === "fulfilled" ? fastRace[0].value : null;
      const mazeFast = fastRace[1]?.status === "fulfilled" ? fastRace[1].value : null;
      const itunesFast = fastRace[2]?.status === "fulfilled" ? fastRace[2].value : null;
      if (omdbFast && omdbFast.id < 8000000) return omdbFast;
      if (mazeFast && mazeFast.id < 8000000) return mazeFast;
      return omdbFast || mazeFast || itunesFast || null;
    }

    // 1. OMDb API Fallback (löst bei vorhandener IMDb-ID automatisch zuerst auf die echte TMDb-ID auf!)
    const omdbHit = await fetchOmdbFallback(env, searchTitle, yr, tc, parsed?.imdbId || null).catch(() => null);
    if (omdbHit && omdbHit.id < 8000000) return omdbHit;

    // 2. TVMaze API Fallback (speziell für Serien & Episodenlisten – löst über IMDb/TheTVDB zuerst auf echte TMDb-ID auf!)
    let tvmazeFallbackObj = null;
    if (tc === "s" || !forceTypeCode) {
      const maze = await fetchTvMazeSeriesFallback(searchTitle, yr || "").catch(() => null);
      if (maze && maze.tvmazeId) {
        if (hasTmdbCredentials(env)) {
          if (maze.imdbId) {
            const bridgedImdb = await resolveExternalIdToTmdb(env, maze.imdbId, "imdb_id", "s").catch(() => null);
            if (bridgedImdb && bridgedImdb.id && bridgedImdb.id < 8000000) return bridgedImdb;
          }
          if (maze.tvdbId) {
            const bridgedTvdb = await resolveExternalIdToTmdb(env, maze.tvdbId, "tvdb_id", "s").catch(() => null);
            if (bridgedTvdb && bridgedTvdb.id && bridgedTvdb.id < 8000000) return bridgedTvdb;
          }
        }
        const mazeYear = String(maze.releaseDate || "").split("-")[0] || (yr ? String(yr) : "k.A.");
        // Disjunkter 200M-Block für TVMaze (200.000.000 .. 299.999.999) mit 1:1 nativer TVMaze-ID
        tvmazeFallbackObj = {
          source: "TVMaze",
          id: 200000000 + (Number(maze.tvmazeId) % 99999999),
          tvmazeId: Number(maze.tvmazeId),
          imdbId: maze.imdbId || null,
          tvdbId: maze.tvdbId || null,
          typeCode: "s",
          title: maze.title,
          originalTitle: maze.title,
          year: mazeYear,
          releaseDate: maze.releaseDate || "Keine Angabe",
          fsk: "FSK Keine Angabe",
          runtime: maze.runtime || "Keine Angabe",
          genres: maze.genres || "Serie",
          directors: "Keine Angabe",
          casts: maze.casts || "Keine Angabe",
          country: "k.A.",
          overview: maze.overview || "Keine Beschreibung verfügbar.",
          poster: maze.imageOriginal || "",
          external_poster_url: maze.imageOriginal || "",
          vote_average: maze.vote_average || 0,
          numberOfSeasons: maze.seasons?.length || 1,
          numberOfEpisodes: maze.episodes?.length || 0,
          seasons: maze.seasons || [],
          confidence: 80
        };
      }
    }

    // 3. Wikidata API Fallback (inkl. P4947/P4983/P345 TMDb-ID Bridge & strikter Q5 Schauspieler-Sperre!)
    const wikidataHit = await fetchWikidataFallback(env, searchTitle, yr, tc).catch(() => null);
    if (wikidataHit && wikidataHit.id < 8000000) return wikidataHit;

    // Falls keine echte TMDb-ID über die Brücken gefunden wurde, liefere den besten Zusatz-API-Treffer mit disjunkter 100M-ID:
    if (omdbHit) return omdbHit;
    if (tvmazeFallbackObj) return tvmazeFallbackObj;

    // 4. Apple iTunes Search API DE (Deutsche Filme & Serien + High-Res Cover)
    const itunesHit = await fetchItunesFallback(env, searchTitle, yr, tc).catch(() => null);
    if (itunesHit) return itunesHit;

    if (fallbackMode === "balanced" && !hasSubrequestBudget(24)) {
      return wikidataHit || null;
    }

    // 5. AniList GraphQL API (Anime Filme & Serien)
    const anilistHit = await fetchAniListFallback(env, searchTitle, yr, tc).catch(() => null);
    if (anilistHit) return anilistHit;

    // 6. Jikan API v4 / MyAnimeList (Anime Fallback)
    const jikanHit = await fetchJikanAnimeFallback(env, searchTitle, yr, tc).catch(() => null);
    if (jikanHit) return jikanHit;

    // 7. Wikidata Fallback (500M-Block)
    if (wikidataHit) return wikidataHit;

    // 8. MediaWiki (Wikipedia DE/EN 600M/650M-Block) API Fallback
    const mediaWikiHit = await fetchMediaWikiFallback(env, searchTitle, yr, tc).catch(() => null);
    if (mediaWikiHit) return mediaWikiHit;

    return null;
  }

  function inferYoutubeTrailerLangFromText(titleStr = "", authorStr = "", explicitIso = "") {
    const iso = String(explicitIso || "").trim().toLowerCase();
    const combined = `${String(titleStr || "")} ${String(authorStr || "")}`.toLowerCase();
    const hasBurnedDeSubs = /\b(ger\s*sub|german\s*sub|dt\.?\s*ut|deut\.?\s*ut|omu|mit\s+untertitel)/i.test(combined);
    if (iso === "de") {
      return "de";
    }
    if (iso === "en") {
      return hasBurnedDeSubs ? "de" : "en";
    }
    if (hasBurnedDeSubs) return "de";
    if (/\b(deutsch|german|offizieller|offizielle|kinocheck|filmstarts|im\s+kino|ab\s+\d|staffel\s*\d|folge\s*\d|synchron|deutsches?|komplett\s+deutsch)\b/i.test(combined)) {
      return "de";
    }
    if (/\b(official\s+trailer|official\s+teaser|teaser\s+trailer|final\s+trailer|official\s+clip|in\s+theaters|coming\s+soon|season\s*\d|netflix\s+official|official\s+hd)\b/i.test(combined)) {
      return "en";
    }
    return "";
  }

  function extractYoutubeTrailerCandidatesMetaFromVideos(videosObj) {
    const results = Array.isArray(videosObj?.results) ? videosObj.results : [];
    if (results.length === 0) return { keys: [], meta: {} };
    const ytList = results.filter(v => v && v.site === "YouTube" && typeof v.key === "string" && v.key.trim());
    if (ytList.length === 0) return { keys: [], meta: {} };
    const scoreVideo = (v) => {
      let s = 0;
      const lang = String(v.iso_639_1 || "").toLowerCase();
      const type = String(v.type || "");
      if (lang === "de") s += 40;
      else if (lang === "en") s += 20;
      if (type === "Trailer") s += 30;
      else if (type === "Teaser") s += 18;
      else if (type === "Clip" || type === "Opening Credits") s += 10;
      if (v.official) s += 8;
      return s;
    };
    const sorted = [...ytList].sort((a, b) => scoreVideo(b) - scoreVideo(a));
    const seen = new Set();
    const keys = [];
    const meta = {};
    for (const v of sorted) {
      const k = v.key.trim();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      keys.push(k);
      const explicitIso = String(v.iso_639_1 || "").trim().toLowerCase();
      meta[k] = {
        lang: inferYoutubeTrailerLangFromText(v.name || "", "", explicitIso) || explicitIso,
        name: String(v.name || "").trim().slice(0, 90),
        type: String(v.type || "Trailer").trim()
      };
      if (keys.length >= 6) break;
    }
    return { keys, meta };
  }

  function extractYoutubeTrailerCandidatesFromVideos(videosObj) {
    return extractYoutubeTrailerCandidatesMetaFromVideos(videosObj).keys;
  }

  function extractYoutubeTrailerFromVideos(videosObj) {
    const candidates = extractYoutubeTrailerCandidatesFromVideos(videosObj);
    return candidates.length > 0 ? candidates[0] : null;
  }

  function resolveYoutubeTrailerCandidatesMeta(candidateKeys, existingMetaMap = null) {
    const out = {};
    const list = Array.isArray(candidateKeys) ? candidateKeys : [];
    const baseMeta = (existingMetaMap && typeof existingMetaMap === "object") ? existingMetaMap : {};
    for (const rawK of list) {
      const k = String(rawK || "").trim();
      if (!k) continue;
      const existing = baseMeta[k] && typeof baseMeta[k] === "object" ? baseMeta[k] : null;
      const oembed = memoryFallback.get(`yt_oembed_meta_${k}`) || null;
      const explicitLang = String(existing?.lang || "").trim().toLowerCase();
      const inferredLang = explicitLang || inferYoutubeTrailerLangFromText(oembed?.title || existing?.name || "", oembed?.author || "", "");
      out[k] = {
        lang: inferredLang,
        name: String(existing?.name || oembed?.title || "").trim().slice(0, 90),
        type: String(existing?.type || "Trailer").trim()
      };
    }
    return out;
  }

  async function verifyEmbeddableYoutubeCandidates(candidatesInput) {
    const rawList = Array.isArray(candidatesInput)
      ? candidatesInput.map(k => String(k || "").trim()).filter(Boolean)
      : (candidatesInput ? [String(candidatesInput).trim()] : []);
    if (rawList.length === 0) return [];
    const uniqueKeys = Array.from(new Set(rawList)).slice(0, 6);
    // Max. 2 parallele oEmbed-Checks (Edge-gecacht für 24h in fetchWithTimeout!) statt 3
    const toVerify = uniqueKeys.slice(0, 2);
    if (hasSubrequestBudget(28)) {
      await Promise.all(toVerify.map(async (key) => {
        const memKey = `yt_oembed_${key}`;
        if (memoryFallback.has(memKey)) return;
        if (!hasSubrequestBudget(32)) return;
        try {
          const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${key}`)}&format=json`;
          const res = await fetchWithTimeout(oembedUrl, { method: "GET" }, 1100);
          if (res.status === 401 || res.status === 403 || res.status === 404) {
            cancelResponseBody(res);
            memoryFallback.set(memKey, false);
          } else if (res.ok) {
            memoryFallback.set(memKey, true);
            try {
              const j = await res.json();
              if (j && (j.title || j.author_name)) {
                memoryFallback.set(`yt_oembed_meta_${key}`, {
                  title: String(j.title || "").trim().slice(0, 120),
                  author: String(j.author_name || "").trim().slice(0, 80)
                });
              }
            } catch (_parseErr) {}
          } else {
            cancelResponseBody(res);
          }
        } catch (_e) {
          // Bei Timeout Kandidaten nicht verwerfen; Client prüft per IFrame-API weiter
        }
      }));
    }
    return uniqueKeys.filter(key => memoryFallback.get(`yt_oembed_${key}`) !== false);
  }

  function extractYoutubeVideoIdFromAny(rawVal) {
    const str = String(rawVal || "").trim();
    if (!str) return "";
    if (/^[a-zA-Z0-9_-]{11}$/.test(str)) return str;
    const match = str.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : "";
  }

  async function fetchKinoCheckTrailerCandidates(env, typeCode, tmdbId) {
    const cleanId = Number(tmdbId);
    if (!cleanId || cleanId >= 8000000) return { keys: [], meta: {} };
    const tc = typeCode === "s" ? "s" : "m";
    const memKey = `kinocheck_tr_${tc}_${cleanId}`;
    if (memoryFallback.has(memKey)) {
      return memoryFallback.get(memKey) || { keys: [], meta: {} };
    }
    return withTmdbRequestInflightDedup(env, memKey, async () => {
      if (typeof getEntityFromD1 === "function") {
        const d1Cached = await getEntityFromD1(env, memKey, 7 * 86400000).catch(() => null);
        if (d1Cached && Array.isArray(d1Cached.keys)) {
          memoryFallback.set(memKey, d1Cached);
          return d1Cached;
        }
      }
      if (!hasSubrequestBudget(28)) {
        return { keys: [], meta: {} };
      }
      const endpoint = tc === "s" ? "shows" : "movies";
      const apiKey = String(env?.KINOCHECK_API_KEY || "").trim();
      const headers = { "Accept": "application/json" };
      if (apiKey) headers["X-Api-Key"] = apiKey;

      const collectFromPayload = (data, fallbackLang) => {
        const keys = [];
        const meta = {};
        if (!data || typeof data !== "object") return { keys, meta };
        const addEntry = (item, defaultType) => {
          if (!item || typeof item !== "object") return;
          const ytId = extractYoutubeVideoIdFromAny(item.youtube_video_id || item.youtube_id || item.video_id || item.url);
          if (!ytId || keys.includes(ytId)) return;
          keys.push(ytId);
          const rawLang = String(item.language || fallbackLang || "").toLowerCase().slice(0, 2);
          meta[ytId] = {
            lang: rawLang === "de" || rawLang === "en" ? rawLang : (fallbackLang || ""),
            name: String(item.title || item.name || "").trim().slice(0, 120),
            type: String(defaultType || item.categories?.[0] || "Trailer").trim(),
            source: "kinocheck"
          };
        };
        if (data.trailer) addEntry(data.trailer, "Trailer");
        if (Array.isArray(data.videos)) {
          const sortedVids = [...data.videos].sort((a, b) => {
            const aCats = Array.isArray(a?.categories) ? a.categories.join(" ").toLowerCase() : "";
            const bCats = Array.isArray(b?.categories) ? b.categories.join(" ").toLowerCase() : "";
            const score = (c) => c.includes("trailer") ? 3 : (c.includes("teaser") ? 2 : 1);
            return score(bCats) - score(aCats);
          });
          for (const v of sortedVids) {
            addEntry(v, "Trailer");
            if (keys.length >= 4) break;
          }
        }
        return { keys, meta };
      };

      const combinedKeys = [];
      const combinedMeta = {};
      let anyUpstreamSuccess = false;
      for (const lang of ["de", "en"]) {
        if (combinedKeys.length > 0 && lang === "en") break;
        if (!hasSubrequestBudget(26)) break;
        try {
          const kcUrl = `https://api.kinocheck.com/${endpoint}?tmdb_id=${cleanId}&language=${lang}`;
          const res = await fetchWithTimeout(kcUrl, { method: "GET", headers }, 2000);
          if (res && (res.ok || res.status === 404)) anyUpstreamSuccess = true;
          if (!res || !res.ok) {
            cancelResponseBody(res);
            continue;
          }
          const payload = await res.json().catch(() => null);
          const extracted = collectFromPayload(payload, lang);
          for (const k of extracted.keys) {
            if (!combinedKeys.includes(k)) {
              combinedKeys.push(k);
              combinedMeta[k] = extracted.meta[k];
            }
          }
        } catch (_e) {}
      }

      const result = { keys: combinedKeys.slice(0, 5), meta: combinedMeta };
      if (anyUpstreamSuccess) {
        memoryFallback.set(memKey, result);
        if (typeof saveEntityToD1 === "function") {
          scheduleBackgroundWork(() => saveEntityToD1(env, memKey, "kinocheck_trailer", result).catch(() => {}));
        }
      }
      return result;
    });
  }

  async function fetchRapidApiTrailerCandidates(env, title, year = "") {
    const rapidKey = String(env?.RAPIDAPI_TRAILERS_KEY || "").trim();
    if (!rapidKey || !title || !hasSubrequestBudget(24)) {
      return { keys: [], meta: {} };
    }
    const cleanTitle = String(title || "").trim();
    const cleanYear = String(year || "").replace(/[^0-9]/g, "").slice(0, 4);
    const memKey = `rapid_tr_${cleanTitle.toLowerCase()}_${cleanYear}`;
    if (memoryFallback.has(memKey)) {
      return memoryFallback.get(memKey) || { keys: [], meta: {} };
    }
    const rapidHost = String(env?.RAPIDAPI_TRAILERS_HOST || "movie-trailers-now.p.rapidapi.com").trim();
    const queryStr = [cleanTitle, cleanYear].filter(Boolean).join(" ");
    const keys = [];
    const meta = {};
    let rapidUpstreamSuccess = false;
    try {
      const apiUrl = `https://${rapidHost}/search?q=${encodeURIComponent(queryStr)}`;
      const res = await fetchWithTimeout(apiUrl, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "X-RapidAPI-Key": rapidKey,
          "X-RapidAPI-Host": rapidHost
        }
      }, 2000);
      if (res && (res.ok || res.status === 404)) {
        rapidUpstreamSuccess = true;
      }
      if (res && res.ok) {
        const data = await res.json().catch(() => null);
        const list = Array.isArray(data)
          ? data
          : (Array.isArray(data?.results) ? data.results : (Array.isArray(data?.trailers) ? data.trailers : (Array.isArray(data?.data) ? data.data : [])));
        for (const item of list) {
          if (!item || typeof item !== "object") continue;
          const ytId = extractYoutubeVideoIdFromAny(item.youtube_video_id || item.youtube_id || item.videoId || item.video_id || item.key || item.trailer_url || item.url || item.link);
          if (!ytId || keys.includes(ytId)) continue;
          keys.push(ytId);
          meta[ytId] = {
            lang: String(item.language || item.lang || "").toLowerCase().slice(0, 2),
            name: String(item.title || item.name || cleanTitle).trim().slice(0, 120),
            type: "Trailer",
            source: "rapidapi"
          };
          if (keys.length >= 3) break;
        }
      } else {
        cancelResponseBody(res);
      }
    } catch (_e) {}
    const result = { keys, meta };
    if (rapidUpstreamSuccess) {
      memoryFallback.set(memKey, result);
    }
    return result;
  }
