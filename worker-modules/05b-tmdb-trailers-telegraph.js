  async function resolveTrailerCandidatesWithFallbacks(env, typeCode, details, rawTmdbKeys, rawTmdbMeta = {}) {
    const mergedMeta = { ...(rawTmdbMeta && typeof rawTmdbMeta === "object" ? rawTmdbMeta : {}) };
    const tmdbVerified = await verifyEmbeddableYoutubeCandidates(rawTmdbKeys).catch(() => []);
    if (tmdbVerified.length > 0) {
      for (const k of tmdbVerified) {
        mergedMeta[k] = {
          ...(mergedMeta[k] || {}),
          source: mergedMeta[k]?.source || "tmdb"
        };
      }
      return { keys: tmdbVerified, meta: mergedMeta, source: "tmdb" };
    }

    // Fallback 1: KinoCheck API (kein API-Key erforderlich; optional KINOCHECK_API_KEY für höheres Limit)
    const kcRes = await fetchKinoCheckTrailerCandidates(env, typeCode, details?.id).catch(() => ({ keys: [], meta: {} }));
    if (kcRes && Array.isArray(kcRes.keys) && kcRes.keys.length > 0) {
      const kcVerified = await verifyEmbeddableYoutubeCandidates(kcRes.keys).catch(() => []);
      if (kcVerified.length > 0) {
        for (const k of kcVerified) {
          mergedMeta[k] = {
            ...(kcRes.meta?.[k] || {}),
            source: "kinocheck"
          };
        }
        return { keys: kcVerified, meta: mergedMeta, source: "kinocheck" };
      }
    }

    // Fallback 2: Movie Trailers Now via RapidAPI (nur aktiv, wenn RAPIDAPI_TRAILERS_KEY gesetzt ist)
    if (String(env?.RAPIDAPI_TRAILERS_KEY || "").trim()) {
      const titleForSearch = details?.title || details?.name || details?.original_title || details?.original_name || "";
      const rawDate = details?.releaseDate || details?.release_date || details?.first_air_date || "";
      const yearForSearch = String(rawDate).split("-")[0] || "";
      const rapidRes = await fetchRapidApiTrailerCandidates(env, titleForSearch, yearForSearch).catch(() => ({ keys: [], meta: {} }));
      if (rapidRes && Array.isArray(rapidRes.keys) && rapidRes.keys.length > 0) {
        const rapidVerified = await verifyEmbeddableYoutubeCandidates(rapidRes.keys).catch(() => []);
        if (rapidVerified.length > 0) {
          for (const k of rapidVerified) {
            mergedMeta[k] = {
              ...(rapidRes.meta?.[k] || {}),
              source: "rapidapi"
            };
          }
          return { keys: rapidVerified, meta: mergedMeta, source: "rapidapi" };
        }
      }
    }

    return { keys: [], meta: mergedMeta, source: "none" };
  }

  function extractBestTmdbClearLogoPath(imagesObj) {
    const logos = Array.isArray(imagesObj?.logos)
      ? imagesObj.logos.filter(l => l && l.file_path && !String(l.file_path).toLowerCase().endsWith(".svg"))
      : [];
    if (logos.length === 0) return "";
    const deLogo = logos.find(l => l.iso_639_1 === "de");
    if (deLogo) return deLogo.file_path;
    const enLogo = logos.find(l => l.iso_639_1 === "en");
    if (enLogo) return enLogo.file_path;
    const nullLogo = logos.find(l => !l.iso_639_1 || l.iso_639_1 === "xx");
    if (nullLogo) return nullLogo.file_path;
    return logos[0].file_path || "";
  }

  async function resolveMediaClearLogoPath(env, typeCode, mediaId, existingLogoPath = "") {
    if (existingLogoPath) return existingLogoPath;
    const cleanId = Number(mediaId);
    if (!cleanId || cleanId >= 8000000) return "";
    const memKey = `logo_${typeCode === "s" ? "s" : "m"}_${cleanId}`;
    if (memoryFallback.has(memKey)) {
      return memoryFallback.get(memKey) || "";
    }
    return withTmdbRequestInflightDedup(env, memKey, async () => {
      const d1Cached = await getEntityFromD1(env, memKey, D1_MOVIE_TTL_MS).catch(() => null);
      if (d1Cached && typeof d1Cached.logo_path === "string") {
        memoryFallback.set(memKey, d1Cached.logo_path);
        return d1Cached.logo_path;
      }
      if (!hasSubrequestBudget(32)) return "";
      const ep = typeCode === "s" ? "tv" : "movie";
      try {
        const res = await fetchWithTimeout(
          `https://api.themoviedb.org/3/${ep}/${cleanId}/images?include_image_language=de,en,null`,
          { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
          2200
        );
        if (!res || !res.ok) {
          cancelResponseBody(res);
          if (res && res.status === 404) {
            memoryFallback.set(memKey, "");
          }
          return "";
        }
        const imgData = await res.json();
        const logoPath = extractBestTmdbClearLogoPath(imgData);
        memoryFallback.set(memKey, logoPath || "");
        scheduleBackgroundWork(() => saveEntityToD1(env, memKey, "tmdb_logo", { logo_path: logoPath || "" }));
        return logoPath || "";
      } catch (_e) {
        return "";
      }
    });
  }

  function hasResolvedOrRecentlyCheckedPoster(obj, mediaId) {
    if (!obj) return false;
    if (obj.poster_path || obj.external_poster_url || Number(mediaId) >= 8000000) return true;
    const checkedAt = Number(obj._posterCheckedAt || 0);
    return checkedAt > 0 && (Date.now() - checkedAt) < 21600000;
  }

  function buildNormalizedCastListFromTmdb(creditsObj, aggregateCreditsObj = null, maxCount = 14) {
    const out = [];
    const byKey = new Map();
    const ingestPool = (arr) => {
      if (!Array.isArray(arr)) return;
      for (const c of arr) {
        if (!c || !c.name) continue;
        const cleanName = String(c.name).trim();
        if (!cleanName) continue;
        const personId = Number(c.id || 0) || null;
        const key = personId ? `id:${personId}` : `name:${cleanName.toLowerCase()}`;
        const charName = String(
          c.character ||
          (Array.isArray(c.roles) && c.roles[0]?.character ? c.roles[0].character : "")
        ).trim();
        const rawProfile = String(c.profile_path || "").trim();
        const existing = byKey.get(key);
        if (existing) {
          if (!existing.profile_path && rawProfile) existing.profile_path = rawProfile;
          if (!existing.character && charName) existing.character = charName;
          if (!existing.id && personId) existing.id = personId;
          continue;
        }
        if (out.length >= maxCount) continue;
        const item = {
          id: personId,
          name: cleanName,
          character: charName,
          profile_path: rawProfile
        };
        byKey.set(key, item);
        out.push(item);
      }
    };
    ingestPool(creditsObj?.cast);
    if (aggregateCreditsObj?.cast) {
      ingestPool(aggregateCreditsObj.cast);
    }
    return out;
  }

  async function enrichMissingMediaCastFromTmdb(env, typeCode, details) {
    if (!details || !isRealTmdbId(details.id)) return details;
    const isSeries = typeCode === "s";
    const curCast = Array.isArray(details.castList) ? details.castList : [];
    const hasAnyCast = curCast.length > 0;
    const hasAnyCastPhoto = curCast.some(c => c && String(c.profile_path || "").trim());
    const needsEnrich = !hasAnyCast || !hasAnyCastPhoto;
    if (!needsEnrich) return details;

    const checkedAt = Number(details._castCheckedAt || 0);
    const CAST_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
    if (checkedAt > 0 && (Date.now() - checkedAt) < CAST_RECHECK_MS) return details;
    if (!hasTmdbCredentials(env) || !hasSubrequestBudget(34)) return details;

    const mediaId = Number(details.id);
    const cacheKey = isSeries ? `tv_${mediaId}` : `movie_${mediaId}`;
    const endpoint = isSeries
      ? `https://api.themoviedb.org/3/tv/${mediaId}/aggregate_credits?language=de-DE`
      : `https://api.themoviedb.org/3/movie/${mediaId}/credits?language=de-DE`;
    try {
      const credData = await cachedExternalFetchJson(
        endpoint,
        { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
        3000,
        21600
      );
      let enrichedCast = buildNormalizedCastListFromTmdb(
        isSeries ? null : credData,
        isSeries ? credData : null,
        14
      );
      if (isSeries && enrichedCast.length === 0 && hasSubrequestBudget(34)) {
        const stdCred = await cachedExternalFetchJson(
          `https://api.themoviedb.org/3/tv/${mediaId}/credits?language=de-DE`,
          { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
          2500,
          21600
        );
        enrichedCast = buildNormalizedCastListFromTmdb(stdCred, null, 14);
      }
      details._castCheckedAt = Date.now();
      let changed = false;
      if (enrichedCast.length > 0 && (!hasAnyCast || enrichedCast.some(c => c.profile_path))) {
        details.castList = enrichedCast;
        details.casts = enrichedCast.map(c => c.name).join(", ") || details.casts || "Keine Angabe";
        changed = true;
      }
      if ((!Array.isArray(details.directorsList) || details.directorsList.length === 0) && Array.isArray(credData?.crew)) {
        const rawDirCrew = credData.crew.filter(c => {
          if (!c || !c.name) return false;
          if (c.job === "Director" || c.job === "Series Director" || c.job === "Executive Producer") return true;
          if (Array.isArray(c.jobs)) {
            return c.jobs.some(j => j && (j.job === "Director" || j.job === "Series Director" || j.job === "Executive Producer"));
          }
          return false;
        });
        const seenD = new Set();
        const dirs = [];
        for (const d of rawDirCrew) {
          const dk = d.id || d.name;
          if (seenD.has(dk)) continue;
          seenD.add(dk);
          dirs.push({ id: d.id || null, name: d.name, profile_path: d.profile_path || "" });
          if (dirs.length >= 3) break;
        }
        if (dirs.length > 0) {
          details.directorsList = dirs;
          if (!details.directors || details.directors === "Keine Angabe") {
            details.directors = dirs.map(d => d.name).join(", ");
          }
          changed = true;
        }
      }
      setCachedTmdb(cacheKey, details);
      if (changed || details._persistedInD1) {
        scheduleBackgroundWork(() => (
          details._persistedInD1
            ? (isSeries ? saveSeriesToD1(env, details, { forcePersist: true }) : saveMovieToD1(env, details, { forcePersist: true }))
            : saveEntityToD1(env, cacheKey, isSeries ? "tmdb_tv" : "tmdb_movie", details)
        ));
      }
    } catch (_e) {}
    return details;
  }

  async function fetchMovieDetails(env, movieId) {
    const cacheKey = `movie_${movieId}`;
    // 1. L1 In-Memory Cache prüfen (Poster vorhanden, Fallback-ID >= 8M oder erst kürzlich geprüft)
    const cached = getCachedTmdb(cacheKey);
    if (hasResolvedOrRecentlyCheckedPoster(cached, movieId)) return cached;
    return withTmdbRequestInflightDedup(env, cacheKey, () => fetchMovieDetailsInner(env, movieId, cacheKey));
  }

  async function fetchMovieDetailsInner(env, movieId, cacheKey) {

    // 2. L2 Cloudflare D1 SQLite Datenbank prüfen (wenn Poster fehlt und echte TMDb-ID < 8000000, lade Poster einmalig nach!)
    const d1Movie = await getMovieFromD1(env, movieId);
    if (hasResolvedOrRecentlyCheckedPoster(d1Movie, movieId)) {
      return setCachedTmdb(cacheKey, d1Movie);
    }
    const d1EntityMovie = !d1Movie ? await getEntityFromD1(env, cacheKey, D1_MOVIE_TTL_MS) : null;
    if (hasResolvedOrRecentlyCheckedPoster(d1EntityMovie, movieId)) {
      return setCachedTmdb(cacheKey, d1EntityMovie);
    }

    const d1FallbackMovie = d1Movie || d1EntityMovie || null;
    // 3. Bei Cache-Miss: Synthetische Fallback-IDs (>= 8.000.000) niemals an TMDb senden (immer 404!)
    if (!isRealTmdbId(movieId)) return d1FallbackMovie;
    if (!hasSubrequestBudget(42)) {
      setSubrequestBudgetExhausted(true);
      return d1FallbackMovie;
    }
    const urlDe = `https://api.themoviedb.org/3/movie/${movieId}?append_to_response=credits,release_dates,images,watch/providers,videos&include_image_language=de,en,null&include_video_language=de,en,null&language=de-DE`;
    try {
      const data = await cachedExternalFetchJson(urlDe, {
        headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
      }, 4500, 21600);
      if (!data) return d1FallbackMovie;

      let posterPath = data.poster_path;
      if (!posterPath && Array.isArray(data.images?.posters) && data.images.posters.length > 0) {
        posterPath = data.images.posters[0].file_path;
      }

      let backdropPath = data.backdrop_path;
      if (!backdropPath && Array.isArray(data.images?.backdrops) && data.images.backdrops.length > 0) {
        backdropPath = data.images.backdrops[0].file_path;
      }

      let fallbackExternalPoster = String(d1FallbackMovie?.external_poster_url || "").trim();
      if (!posterPath && !fallbackExternalPoster && hasSubrequestBudget(20)) {
        const movieLookupTitle = String(data.title || data.original_title || d1FallbackMovie?.title || "").trim();
        const movieLookupYear = String(data.release_date || d1FallbackMovie?.releaseDate || "").slice(0, 4);
        if (movieLookupTitle) {
          const itunesHit = await fetchItunesFallback(env, movieLookupTitle, movieLookupYear, "m").catch(() => null);
          if (itunesHit?.external_poster_url) fallbackExternalPoster = itunesHit.external_poster_url;
          if (!fallbackExternalPoster && hasSubrequestBudget(16)) {
            const omdbHit = await fetchOmdbFallback(env, movieLookupTitle, movieLookupYear, "m", data.imdb_id || null).catch(() => null);
            if (omdbHit?.external_poster_url) fallbackExternalPoster = omdbHit.external_poster_url;
          }
        }
      }
      if (!posterPath && !fallbackExternalPoster && backdropPath) {
        posterPath = backdropPath;
      }

      let overview = (data.overview || "").trim();
      let isEnglishFallback = false;
      if (!overview && hasSubrequestBudget(34)) {
        try {
          const dataEn = await cachedExternalFetchJson(
            `https://api.themoviedb.org/3/movie/${movieId}?language=en-US`,
            { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
            3000,
            86400
          );
          if (dataEn && dataEn.overview && dataEn.overview.trim()) {
            overview = dataEn.overview.trim();
            isEnglishFallback = true;
          }
        } catch (e) {}
      }

      const deWatch = data["watch/providers"]?.results?.DE;
      const deFlatList = Array.isArray(deWatch?.flatrate) ? deWatch.flatrate : [];
      const deFreeList = Array.isArray(deWatch?.free) ? deWatch.free : [];
      const deAdsList = Array.isArray(deWatch?.ads) ? deWatch.ads : [];
      const deRentList = Array.isArray(deWatch?.rent) ? deWatch.rent : [];
      const deBuyList = Array.isArray(deWatch?.buy) ? deWatch.buy : [];
      const deIncludedList = [...deFlatList, ...deFreeList, ...deAdsList];
      const flatrate = Array.from(new Set(deIncludedList.map(p => p?.provider_name).filter(Boolean))).slice(0, 5).join(", ") || null;
      const includedProviderIdSet = new Set(deIncludedList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0));
      const paidOnlyProviders = Array.from(new Set(
        [...deRentList, ...deBuyList]
          .filter(p => p && !includedProviderIdSet.has(Number(p.provider_id)))
          .map(p => p.provider_name)
          .filter(Boolean)
      )).slice(0, 6).join(", ");
      const providerMonetization = {
        flatrate: Array.from(new Set(deFlatList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
        free: Array.from(new Set(deFreeList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
        ads: Array.from(new Set(deAdsList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
        rent: Array.from(new Set(deRentList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
        buy: Array.from(new Set(deBuyList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0)))
      };
      const deWatchAll = [...deIncludedList, ...deRentList, ...deBuyList];
      const providerIds = Array.from(new Set(deIncludedList.map(p => p?.provider_id).filter(Boolean)));
      const allProviders = Array.from(new Set(deWatchAll.map(p => p?.provider_name).filter(Boolean))).join(", ") || flatrate || "";
      const studiosList = (data.production_companies || [])
        .filter(c => c && c.name)
        .slice(0, 6)
        .map(c => ({ id: c.id, name: c.name }));

      const directorsList = (data.credits?.crew || [])
        .filter((c) => c && c.job === "Director" && c.name)
        .slice(0, 3)
        .map((d) => ({ id: d.id, name: d.name, profile_path: d.profile_path || "" }));
      const castList = buildNormalizedCastListFromTmdb(data.credits, null, 14);
      const genresList = (data.genres || []).map(g => ({ id: g.id, name: g.name }));
      // YouTube oEmbed NICHT bei jedem Metadaten-Fetch ausführen (spart 3 Subrequests pro Film bei Suche/Filter/Discover!)
      // Die Trailer-Prüfung erfolgt gecacht erst beim Öffnen von /api/tma/details.
      const extractedTrailers = extractYoutubeTrailerCandidatesMetaFromVideos(data.videos);
      const trailerCandidates = extractedTrailers.keys || [];
      const trailerCandidatesMeta = resolveYoutubeTrailerCandidatesMeta(trailerCandidates, extractedTrailers.meta);
      const trailerKey = trailerCandidates[0] || null;

      const result = {
        id: data.id || movieId,
        directors: directorsList.map((d) => d.name).join(", ") || "Keine Angabe",
        directorsList,
        casts: castList.map((c) => c.name).join(", ") || "Keine Angabe",
        castList,
        genres: genresList.map((g) => g.name).join(", ") || "Keine Angabe",
        genresList,
        studios: studiosList.map((s) => s.name).join(", ") || "Keine Angabe",
        studiosList,
        runtime: data.runtime ? `${data.runtime} Min.` : "Keine Angabe",
        country: shortenCountry(data.production_countries?.[0]?.name || "Keine Angabe"),
        countryCode: String(data.production_countries?.[0]?.iso_3166_1 || "").toUpperCase(),
        releaseDate: data.release_date || "Keine Angabe",
        fsk: getFskRating(data.release_dates),
        collection: data.belongs_to_collection ? { id: data.belongs_to_collection.id, name: data.belongs_to_collection.name } : null,
        overview: overview || "Keine Beschreibung verfügbar.",
        tagline: String(data.tagline || "").trim(),
        isEnglishFallback,
        providers: flatrate,
        paidOnlyProviders,
        providerMonetization,
        allProviders,
        providerIds,
        poster_path: posterPath,
        external_poster_url: !posterPath ? fallbackExternalPoster : "",
        backdrop_path: backdropPath,
        logo_path: extractBestTmdbClearLogoPath(data.images),
        vote_average: data.vote_average,
        title: data.title || "Unbekannt",
        original_title: data.original_title || data.title || "",
        trailerKey,
        trailerCandidates,
        trailerCandidatesMeta,
        _castCheckedAt: Date.now(),
        ...(!posterPath && !fallbackExternalPoster ? { _posterCheckedAt: Date.now() } : {})
      };
      if (result.logo_path) {
        memoryFallback.set(`logo_m_${result.id}`, result.logo_path);
      }
      setCachedTmdb(cacheKey, result);
      scheduleBackgroundWork(() => (d1Movie ? saveMovieToD1(env, result) : saveEntityToD1(env, cacheKey, "tmdb_movie", result)));
      return result;
    } catch (e) {
      return d1FallbackMovie;
    }
  }

  // TVMaze API Fallback für Serien & Staffeln (wenn TMDB unvollständige Daten oder Ausfall hat)
  function stripHtmlTags(raw) {
    return String(raw || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, "\"")
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .trim();
  }

  async function fetchTvMazeSeriesFallback(title, year = "") {
    const cleanTitle = String(title || "").replace(/\s*\(\d{4}\)$/, "").trim();
    if (!cleanTitle) return null;
    const cacheKey = `tvmaze_show_${cleanTitle.toLowerCase()}_${year}`;
    const cached = getCachedTmdb(cacheKey);
    if (cached) return cached;

    try {
      const url = `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(cleanTitle)}&embed[]=episodes&embed[]=cast&embed[]=seasons`;
      const res = await fetchWithTimeout(url, { headers: { accept: "application/json" } }, 4000);
      if (!res.ok) {
        cancelResponseBody(res);
        return null;
      }
      const show = await res.json();
      if (!show || !show.id) return null;

      const summary = stripHtmlTags(show.summary || "");
      const runtime = show.averageRuntime || show.runtime ? `${show.averageRuntime || show.runtime} Min. pro Folge` : "";
      let statusText = "Unbekannt";
      if (show.status === "Running") statusText = "🟢 Läuft noch";
      else if (show.status === "Ended") statusText = "🔴 Beendet";
      else if (show.status === "To Be Determined" || show.status === "In Development") statusText = "🟡 In Planung";

      const castList = (show._embedded?.cast || [])
        .filter(c => c?.person?.name)
        .slice(0, 14)
        .map(c => {
          const rawPersonImg = String(c?.person?.image?.medium || c?.person?.image?.original || "").trim();
          const safePersonImg = /^http:\/\//i.test(rawPersonImg) ? ("https://" + rawPersonImg.slice(7)) : rawPersonImg;
          return {
            id: null,
            name: String(c.person.name).trim(),
            character: String(c?.character?.name || "").trim(),
            profile_path: safePersonImg
          };
        });
      const castNames = castList.map(c => c.name).slice(0, 8);
      const studioName = show.network?.name || show.webChannel?.name || "";
      const rawSeasons = show._embedded?.seasons || [];
      const rawEpisodes = show._embedded?.episodes || [];
      const seasons = rawSeasons
        .filter(s => s && s.number >= 1)
        .map(s => ({
          season_number: s.number,
          name: s.name || `Staffel ${s.number}`,
          episode_count: s.episodeOrder || rawEpisodes.filter(ep => ep.season === s.number).length || 0,
          air_date: s.premiereDate || ""
        }));

      const out = {
        tvmazeId: show.id,
        imdbId: show.externals?.imdb ? String(show.externals.imdb).trim() : null,
        tvdbId: show.externals?.thetvdb ? Number(show.externals.thetvdb) : null,
        title: show.name || cleanTitle,
        overview: summary,
        runtime,
        statusText,
        releaseDate: show.premiered || "",
        genres: Array.isArray(show.genres) && show.genres.length > 0 ? show.genres.join(", ") : "",
        studios: studioName,
        casts: castNames.join(", "),
        castList,
        vote_average: show.rating?.average || 0,
        imageOriginal: (() => {
          const rawImg = String(show.image?.original || show.image?.medium || "").trim();
          return /^http:\/\//i.test(rawImg) ? ("https://" + rawImg.slice(7)) : rawImg;
        })(),
        seasons,
        episodes: rawEpisodes.map(ep => ({
          id: ep.id,
          season_number: (ep.season !== undefined && ep.season !== null && Number.isFinite(Number(ep.season))) ? Number(ep.season) : 1,
          episode_number: ep.number || 1,
          name: ep.name || `Folge ${ep.number || 1}`,
          air_date: ep.airdate || "",
          runtime: ep.runtime ? `${ep.runtime} Min.` : "",
          vote_average: ep.rating?.average || 0,
          overview: stripHtmlTags(ep.summary || "")
        }))
      };
      return setCachedTmdb(cacheKey, out);
    } catch (e) {
      return null;
    }
  }

  async function fetchSeriesDetails(env, seriesId) {
    const cacheKey = `tv_${seriesId}`;
    // 1. L1 In-Memory Cache prüfen (Poster vorhanden, Fallback-ID >= 8M oder erst kürzlich geprüft)
    const cached = getCachedTmdb(cacheKey);
    if (hasResolvedOrRecentlyCheckedPoster(cached, seriesId)) return cached;
    return withTmdbRequestInflightDedup(env, cacheKey, () => fetchSeriesDetailsInner(env, seriesId, cacheKey));
  }

  async function fetchSeriesDetailsInner(env, seriesId, cacheKey) {

    // 2. L2 Cloudflare D1 SQLite Datenbank prüfen (wenn Poster fehlt und echte TMDb-ID < 8000000, lade Poster einmalig nach!)
    const d1Series = await getSeriesFromD1(env, seriesId);
    if (hasResolvedOrRecentlyCheckedPoster(d1Series, seriesId)) {
      return setCachedTmdb(cacheKey, d1Series);
    }
    const d1EntitySeries = !d1Series ? await getEntityFromD1(env, cacheKey, D1_MOVIE_TTL_MS) : null;
    if (hasResolvedOrRecentlyCheckedPoster(d1EntitySeries, seriesId)) {
      return setCachedTmdb(cacheKey, d1EntitySeries);
    }

    const d1FallbackSeries = d1Series || d1EntitySeries || null;
    // 3. Bei Cache-Miss: Synthetische Fallback-IDs (>= 8.000.000) direkt über TVMaze statt 404-TMDb-Request auflösen
    if (!isRealTmdbId(seriesId)) {
      const knownTitle = memoryFallback.get(`title_cache_s_${seriesId}`) || d1FallbackSeries?.title || "";
      const tvMazeOnly = knownTitle ? await fetchTvMazeSeriesFallback(knownTitle).catch(() => null) : null;
      if (!tvMazeOnly) return d1FallbackSeries;
      return setCachedTmdb(cacheKey, {
        id: seriesId,
        directors: "Keine Angabe",
        directorsList: [],
        casts: tvMazeOnly.casts || "Keine Angabe",
        castList: Array.isArray(tvMazeOnly.castList) ? tvMazeOnly.castList : [],
        genres: tvMazeOnly.genres || "Keine Angabe",
        genresList: [],
        studios: tvMazeOnly.studios || "Keine Angabe",
        studiosList: [],
        runtime: tvMazeOnly.runtime || "Keine Angabe",
        country: "k.A.",
        releaseDate: tvMazeOnly.releaseDate || "Keine Angabe",
        fsk: "FSK Keine Angabe",
        statusText: tvMazeOnly.statusText || "Unbekannt",
        overview: tvMazeOnly.overview || "Keine Beschreibung verfügbar.",
        isEnglishFallback: true,
        providers: null,
        allProviders: "",
        providerIds: [],
        poster_path: null,
        external_poster_url: tvMazeOnly.imageOriginal || "",
        backdrop_path: null,
        vote_average: tvMazeOnly.vote_average || 0,
        title: tvMazeOnly.title || knownTitle || "Unbekannt",
        trailerKey: null,
        numberOfSeasons: tvMazeOnly.seasons.length || 1,
        numberOfEpisodes: tvMazeOnly.episodes.length || 0,
        seasons: tvMazeOnly.seasons.length > 0 ? tvMazeOnly.seasons : [{ season_number: 1, name: "Staffel 1", episode_count: tvMazeOnly.episodes.length, air_date: "" }],
        sourceFallback: "TVMaze"
      });
    }
    if (!hasSubrequestBudget(42)) {
      setSubrequestBudgetExhausted(true);
      return d1FallbackSeries;
    }
    const urlDe = `https://api.themoviedb.org/3/tv/${seriesId}?append_to_response=credits,aggregate_credits,content_ratings,images,watch/providers,videos&include_image_language=de,en,null&include_video_language=de,en,null&language=de-DE`;
    try {
      const data = await cachedExternalFetchJson(urlDe, {
        headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
      }, 4500, 21600);
      if (!data) {
        const isTransientThrottle = (typeof tmdbRateLimitUntilMs === "number" && tmdbRateLimitUntilMs > Date.now()) ||
          (typeof isSubrequestBudgetExhausted === "function" && isSubrequestBudgetExhausted()) ||
          !hasSubrequestBudget(38);
        if (isTransientThrottle) return d1FallbackSeries;
        const knownTitle = memoryFallback.get(`title_cache_s_${seriesId}`) || d1FallbackSeries?.title || "";
        const tvMazeOnly = knownTitle ? await fetchTvMazeSeriesFallback(knownTitle) : null;
        if (!tvMazeOnly) return d1FallbackSeries;
        const fallbackResult = {
          id: seriesId,
          directors: "Keine Angabe",
          directorsList: [],
          casts: tvMazeOnly.casts || "Keine Angabe",
          castList: Array.isArray(tvMazeOnly.castList) ? tvMazeOnly.castList : [],
          genres: tvMazeOnly.genres || "Keine Angabe",
          genresList: [],
          studios: tvMazeOnly.studios || "Keine Angabe",
          studiosList: [],
          runtime: tvMazeOnly.runtime || "Keine Angabe",
          country: "k.A.",
          releaseDate: tvMazeOnly.releaseDate || "Keine Angabe",
          fsk: "FSK Keine Angabe",
          statusText: tvMazeOnly.statusText || "Unbekannt",
          overview: tvMazeOnly.overview || "Keine Beschreibung verfügbar.",
          isEnglishFallback: true,
          providers: null,
          allProviders: "",
          providerIds: [],
          poster_path: null,
          external_poster_url: tvMazeOnly.imageOriginal || "",
          backdrop_path: null,
          vote_average: tvMazeOnly.vote_average || 0,
          title: tvMazeOnly.title || knownTitle || "Unbekannt",
          trailerKey: null,
          numberOfSeasons: tvMazeOnly.seasons.length || 1,
          numberOfEpisodes: tvMazeOnly.episodes.length || 0,
          seasons: tvMazeOnly.seasons.length > 0 ? tvMazeOnly.seasons : [{ season_number: 1, name: "Staffel 1", episode_count: tvMazeOnly.episodes.length, air_date: "" }],
          sourceFallback: "TVMaze"
        };
        return setCachedTmdb(cacheKey, fallbackResult);
      }

      let posterPath = data.poster_path;
      if (!posterPath && Array.isArray(data.images?.posters) && data.images.posters.length > 0) {
        posterPath = data.images.posters[0].file_path;
      }
      if (!posterPath && Array.isArray(data.seasons)) {
        const seasonWithPoster = data.seasons.find(s => s && s.poster_path);
        if (seasonWithPoster) posterPath = seasonWithPoster.poster_path;
      }

      let backdropPath = data.backdrop_path;
      if (!backdropPath && Array.isArray(data.images?.backdrops) && data.images.backdrops.length > 0) {
        backdropPath = data.images.backdrops[0].file_path;
      }
      if (!posterPath && backdropPath) {
        posterPath = backdropPath;
      }

      let fsk = "FSK Keine Angabe";
      const deRating = data.content_ratings?.results?.find(r => r && r.iso_3166_1 === "DE");
      if (deRating && deRating.rating) {
        const r = String(deRating.rating).trim();
        fsk = r.startsWith("FSK") ? r : `FSK ${r}`;
      }

      let statusText = "Unbekannt";
      if (data.status === "Returning Series" || data.status === "In Production") statusText = "🟢 Läuft noch";
      else if (data.status === "Ended") statusText = "🔴 Beendet";
      else if (data.status === "Canceled") statusText = "❌ Abgebrochen";
      else if (data.status) statusText = data.status;

      let overview = (data.overview || "").trim();
      let isEnglishFallback = false;
      if (!overview && hasSubrequestBudget(34)) {
        try {
          const dataEn = await cachedExternalFetchJson(
            `https://api.themoviedb.org/3/tv/${seriesId}?language=en-US`,
            { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
            3000,
            86400
          );
          if (dataEn && dataEn.overview && dataEn.overview.trim()) {
            overview = dataEn.overview.trim();
            isEnglishFallback = true;
          }
        } catch (e) {}
      }

      // TVMaze, iTunes & OMDb API Fallback zuschalten, wenn Poster, Beschreibung, Laufzeit, Status oder Staffelinfos bei TMDB fehlen
      let tvMazeData = null;
      let fallbackExternalPoster = "";
      const lookupTitle = data.original_name || data.name || "";
      const lookupYear = (data.first_air_date || "").slice(0, 4);
      const needsTvMazeFallback = (!posterPath || !overview || !(data.seasons && data.seasons.length > 0)) && hasSubrequestBudget(24);
      if (needsTvMazeFallback) {
        tvMazeData = await fetchTvMazeSeriesFallback(lookupTitle, lookupYear);
        if (!tvMazeData && data.name && data.name !== lookupTitle) {
          tvMazeData = await fetchTvMazeSeriesFallback(data.name, lookupYear);
        }
        if (tvMazeData) {
          if (!overview && tvMazeData.overview) {
            overview = tvMazeData.overview;
            isEnglishFallback = true;
          }
          if (statusText === "Unbekannt" && tvMazeData.statusText) {
            statusText = tvMazeData.statusText;
          }
          if (!posterPath && tvMazeData.imageOriginal) {
            fallbackExternalPoster = tvMazeData.imageOriginal;
          }
        }
      }
      if (!posterPath && !fallbackExternalPoster && hasSubrequestBudget(15)) {
        const itunes = await fetchItunesFallback(env, data.name || lookupTitle, lookupYear, "s").catch(() => null);
        if (itunes?.external_poster_url) fallbackExternalPoster = itunes.external_poster_url;
        if (!fallbackExternalPoster) {
          const omdb = await fetchOmdbFallback(env, data.name || lookupTitle, lookupYear, "s").catch(() => null);
          if (omdb?.external_poster_url) fallbackExternalPoster = omdb.external_poster_url;
        }
      }

      const deWatch = data["watch/providers"]?.results?.DE;
      const deFlatList = Array.isArray(deWatch?.flatrate) ? deWatch.flatrate : [];
      const deFreeList = Array.isArray(deWatch?.free) ? deWatch.free : [];
      const deAdsList = Array.isArray(deWatch?.ads) ? deWatch.ads : [];
      const deRentList = Array.isArray(deWatch?.rent) ? deWatch.rent : [];
      const deBuyList = Array.isArray(deWatch?.buy) ? deWatch.buy : [];
      const deIncludedList = [...deFlatList, ...deFreeList, ...deAdsList];
      const flatrate = Array.from(new Set(deIncludedList.map(p => p?.provider_name).filter(Boolean))).slice(0, 5).join(", ") || null;
      const includedProviderIdSet = new Set(deIncludedList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0));
      const paidOnlyProviders = Array.from(new Set(
        [...deRentList, ...deBuyList]
          .filter(p => p && !includedProviderIdSet.has(Number(p.provider_id)))
          .map(p => p.provider_name)
          .filter(Boolean)
      )).slice(0, 6).join(", ");
      const providerMonetization = {
        flatrate: Array.from(new Set(deFlatList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
        free: Array.from(new Set(deFreeList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
        ads: Array.from(new Set(deAdsList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
        rent: Array.from(new Set(deRentList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
        buy: Array.from(new Set(deBuyList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0)))
      };
      const deWatchAll = [...deIncludedList, ...deRentList, ...deBuyList];
      const providerIds = Array.from(new Set(deIncludedList.map(p => p?.provider_id).filter(Boolean)));
      const allProviders = Array.from(new Set(deWatchAll.map(p => p?.provider_name).filter(Boolean))).join(", ") || flatrate || "";
      const studiosList = [...(data.production_companies || []), ...(data.networks || [])]
        .filter(c => c && c.name)
        .slice(0, 6)
        .map(c => ({ id: c.id, name: c.name }));

      const rawDirectors = [
        ...(data.created_by || []),
        ...(data.credits?.crew || []).filter((c) => c && (c.job === "Director" || c.job === "Series Director" || c.job === "Executive Producer"))
      ];
      const seenDirIds = new Set();
      const directorsList = [];
      for (const d of rawDirectors) {
        if (d && d.name && !seenDirIds.has(d.id || d.name)) {
          seenDirIds.add(d.id || d.name);
          directorsList.push({ id: d.id, name: d.name, profile_path: d.profile_path || "" });
          if (directorsList.length >= 3) break;
        }
      }
      const tmdbCastList = buildNormalizedCastListFromTmdb(data.credits, data.aggregate_credits, 14);
      const castList = tmdbCastList.length > 0
        ? tmdbCastList
        : (Array.isArray(tvMazeData?.castList) ? tvMazeData.castList : []);
      const genresList = (data.genres || []).map(g => ({ id: g.id, name: g.name }));
      // YouTube oEmbed erst gezielt beim Öffnen von /api/tma/details ausführen (spart 3 Subrequests pro Serie!)
      const extractedTrailers = extractYoutubeTrailerCandidatesMetaFromVideos(data.videos);
      const trailerCandidates = extractedTrailers.keys || [];
      const trailerCandidatesMeta = resolveYoutubeTrailerCandidatesMeta(trailerCandidates, extractedTrailers.meta);
      const trailerKey = trailerCandidates[0] || null;

      let seasons = (data.seasons || [])
        .filter(s => s && s.season_number >= 1)
        .map(s => ({
          season_number: s.season_number,
          name: s.name || `Staffel ${s.season_number}`,
          episode_count: s.episode_count || 0,
          air_date: s.air_date || ""
        }));
      if (seasons.length === 0 && tvMazeData?.seasons?.length > 0) {
        seasons = tvMazeData.seasons;
      }

      const result = {
        id: data.id || seriesId,
        directors: directorsList.map((d) => d.name).join(", ") || "Keine Angabe",
        directorsList,
        casts: castList.map((c) => c.name).join(", ") || tvMazeData?.casts || "Keine Angabe",
        castList,
        genres: genresList.map((g) => g.name).join(", ") || tvMazeData?.genres || "Keine Angabe",
        genresList,
        studios: studiosList.map((s) => s.name).join(", ") || tvMazeData?.studios || "Keine Angabe",
        studiosList,
        runtime: data.episode_run_time?.[0] ? `${data.episode_run_time[0]} Min. pro Folge` : (tvMazeData?.runtime || "Keine Angabe"),
        country: shortenCountry(data.production_countries?.[0]?.name || "Keine Angabe"),
        countryCode: String(data.production_countries?.[0]?.iso_3166_1 || data.origin_country?.[0] || "").toUpperCase(),
        releaseDate: data.first_air_date || tvMazeData?.releaseDate || "Keine Angabe",
        fsk,
        statusText,
        overview: overview || "Keine Beschreibung verfügbar.",
        tagline: String(data.tagline || "").trim(),
        isEnglishFallback,
        providers: flatrate,
        paidOnlyProviders,
        providerMonetization,
        allProviders,
        providerIds,
        poster_path: posterPath,
        external_poster_url: !posterPath ? fallbackExternalPoster : "",
        backdrop_path: backdropPath,
        logo_path: extractBestTmdbClearLogoPath(data.images),
        vote_average: data.vote_average || tvMazeData?.vote_average || 0,
        title: data.name || tvMazeData?.title || "Unbekannt",
        original_name: data.original_name || data.name || "",
        trailerKey,
        trailerCandidates,
        trailerCandidatesMeta,
        numberOfSeasons: data.number_of_seasons || seasons.length || 1,
        numberOfEpisodes: data.number_of_episodes || tvMazeData?.episodes?.length || 0,
        seasons,
        _castCheckedAt: Date.now(),
        ...(!posterPath && !fallbackExternalPoster ? { _posterCheckedAt: Date.now() } : {})
      };
      if (result.logo_path) {
        memoryFallback.set(`logo_s_${result.id}`, result.logo_path);
      }
      setCachedTmdb(cacheKey, result);
      scheduleBackgroundWork(() => (d1Series ? saveSeriesToD1(env, result) : saveEntityToD1(env, cacheKey, "tmdb_tv", result)));
      return result;
    } catch (e) {
      return d1FallbackSeries;
    }
  }

  // Lädt alle Episoden einer Serien-Staffel von TMDB (bzw. aktiver Episode-Group) oder aus der D1 SQLite Datenbank (+ TVMaze API Fallback)
  async function fetchSeasonDetails(env, seriesId, seasonNumber = 1) {
    const parsedSeasonNum = parseInt(seasonNumber, 10);
    const sNum = Number.isFinite(parsedSeasonNum) && parsedSeasonNum >= 0 ? parsedSeasonNum : 1;
    const sidNum = Number(seriesId);
    const cacheKey = `tv_season_${seriesId}_${sNum}`;
    const cachedFast = getCachedTmdb(cacheKey);
    if (cachedFast && (!FORCE_EPISODE_GROUP_SERIES.has(sidNum) || cachedFast.isEpisodeGroup)) {
      return cachedFast;
    }
    return withTmdbRequestInflightDedup(env, cacheKey, () => fetchSeasonDetailsInner(env, seriesId, sNum, sidNum, cacheKey, cachedFast));
  }

  async function fetchSeasonDetailsInner(env, seriesId, sNum, sidNum, cacheKey, cachedFast) {
    const existingD1Series = await getSeriesFromD1(env, seriesId);

    // Prüfe zuerst, ob für diese Serie eine Episode-Group (z.B. "Parts (edited version)" mit 13 Folgen bei Haus des Geldes) aktiv ist!
    // Wenn ja, darf NIEMALS der Standard-Endpunkt /tv/{id}/season/{sNum} (mit 15 Folgen) für leere Platzhalter-Slots genutzt werden!
    if (sidNum > 0 && sidNum < 8000000) {
      const sDetailsCached = getCachedTmdb(`tv_${seriesId}`) || existingD1Series;
      const shouldCheckGroup = FORCE_EPISODE_GROUP_SERIES.has(sidNum) || Boolean(sDetailsCached?.versionInfo?.isAlternativeOrder);
      if (shouldCheckGroup) {
        try {
          const resolvedVer = await resolveSeriesVersionOnTMDb(sidNum, { season: sNum, episode: 1 }, env);
          if (resolvedVer?.versionInfo?.isAlternativeOrder && Array.isArray(resolvedVer.series?._normalizedGroupSeasons)) {
            const matchedGroupSeason = resolvedVer.series._normalizedGroupSeasons.find(s => Number(s.season_number) === sNum);
            if (matchedGroupSeason) {
              const groupSeasonResult = {
                id: matchedGroupSeason.id || `${seriesId}_${sNum}`,
                season_number: sNum,
                name: matchedGroupSeason.name || `Staffel ${sNum}`,
                seasonEpisodeCount: matchedGroupSeason.episode_count,
                isEpisodeGroup: true,
                versionLabel: resolvedVer.versionInfo.versionLabel,
                episodes: (matchedGroupSeason.episodes || []).map(ep => ({
                  id: ep.id,
                  episode_number: ep.episode_number,
                  season_number: sNum,
                  name: ep.name || `Folge ${ep.episode_number}`,
                  air_date: ep.air_date || "",
                  runtime: ep.runtime ? `${ep.runtime} Min.` : "",
                  vote_average: ep.vote_average || 0,
                  overview: ep.overview || ""
                }))
              };
              setCachedTmdb(cacheKey, groupSeasonResult);
              scheduleBackgroundWork(() => (existingD1Series
                ? saveSeasonToD1(env, seriesId, sNum, groupSeasonResult)
                : saveEntityToD1(env, cacheKey, "tmdb_season", groupSeasonResult)));
              return groupSeasonResult;
            }
          }
        } catch (e) {}
      }
    }

    if (cachedFast) return cachedFast;

    const d1Season = existingD1Series ? await getSeasonFromD1(env, seriesId, sNum) : await getEntityFromD1(env, cacheKey, D1_MOVIE_TTL_MS);
    if (d1Season) {
      return setCachedTmdb(cacheKey, d1Season);
    }

    const url = `https://api.themoviedb.org/3/tv/${seriesId}/season/${sNum}?language=de-DE`;
    try {
      // Synthetische Fallback-IDs (>= 8.000.000) niemals an TMDb /season senden (immer 404!) -> direkt TVMaze Fallback nutzen
      let data = null;
      if (isRealTmdbId(sidNum)) {
        data = await cachedExternalFetchJson(url, {
          headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
        }, 4500, 21600);
      }

      let episodes = [];
      let seasonName = `Staffel ${sNum}`;
      let seasonId = `${seriesId}_${sNum}`;

      if (data && typeof data === "object") {
        seasonId = data.id || seasonId;
        seasonName = data.name || seasonName;
        episodes = (data.episodes || []).map(ep => ({
          id: ep.id,
          episode_number: ep.episode_number,
          season_number: ep.season_number ?? sNum,
          name: ep.name || `Folge ${ep.episode_number}`,
          air_date: ep.air_date || "",
          runtime: ep.runtime ? `${ep.runtime} Min.` : "",
          vote_average: ep.vote_average || 0,
          still_path: ep.still_path || "",
          overview: ep.overview || ""
        }));
      }

      // TVMaze Episoden-Fallback nur nutzen, wenn TMDB gar keine Episoden für die Staffel liefert
      const hasMissingEpInfo = episodes.length === 0;
      if (hasMissingEpInfo) {
        const sDetails = getCachedTmdb(`tv_${seriesId}`) || await fetchSeriesDetails(env, seriesId);
        const lookupTitle = sDetails?.original_name || sDetails?.title || "";
        const tvMaze = lookupTitle ? await fetchTvMazeSeriesFallback(lookupTitle) : null;
        if (tvMaze && Array.isArray(tvMaze.episodes)) {
          const mazeSeasonEps = tvMaze.episodes.filter(e => Number(e.season_number) === Number(sNum));
          if (episodes.length === 0 && mazeSeasonEps.length > 0) {
            episodes = mazeSeasonEps;
          } else if (mazeSeasonEps.length > 0) {
            episodes = episodes.map(ep => {
              const mEp = mazeSeasonEps.find(m => Number(m.episode_number) === Number(ep.episode_number));
              if (!mEp) return ep;
              return {
                ...ep,
                name: (!ep.name || /^Folge \d+$/i.test(ep.name)) && mEp.name ? mEp.name : ep.name,
                air_date: ep.air_date || mEp.air_date || "",
                runtime: ep.runtime || mEp.runtime || "",
                vote_average: ep.vote_average || mEp.vote_average || 0,
                overview: ep.overview || mEp.overview || ""
              };
            });
          }
        }
      }

      if (episodes.length === 0 && (!data || typeof data !== "object")) return null;

      const result = {
        id: seasonId,
        season_number: sNum,
        name: seasonName,
        episodes
      };
      setCachedTmdb(cacheKey, result);
      scheduleBackgroundWork(() => (existingD1Series
        ? saveSeasonToD1(env, seriesId, sNum, result)
        : saveEntityToD1(env, cacheKey, "tmdb_season", result)));
      return result;
    } catch (e) {
      return null;
    }
  }

  async function fetchCollectionDetails(env, collectionId) {
    if (!isRealTmdbId(collectionId)) return null;
    const cacheKey = `col_${collectionId}`;
    const cached = getCachedTmdb(cacheKey);
    if (cached) return cached;
    return withTmdbRequestInflightDedup(env, cacheKey, () => fetchCollectionDetailsInner(env, collectionId, cacheKey));
  }

  async function fetchCollectionDetailsInner(env, collectionId, cacheKey) {

    const d1Col = await getEntityFromD1(env, cacheKey, D1_MOVIE_TTL_MS);
    if (d1Col) {
      if (d1Col.name) memoryFallback.set(`col_name_${collectionId}`, d1Col.name);
      return setCachedTmdb(cacheKey, d1Col);
    }

    const url = `https://api.themoviedb.org/3/collection/${collectionId}?language=de-DE`;
    try {
      const data = await cachedExternalFetchJson(
        url,
        { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
        4500,
        21600
      );
      if (!data) return null;
      const parts = (data.parts || [])
        .map(p => slimTmdbMediaCardForCache(p, "movie"))
        .filter(Boolean)
        .sort((a, b) => {
          const da = a.release_date || "9999-99-99";
          const db = b.release_date || "9999-99-99";
          return da.localeCompare(db);
        });
      if (data.name) memoryFallback.set(`col_name_${collectionId}`, data.name);
      const result = {
        id: data.id,
        name: data.name || "Filmreihe",
        overview: String(data.overview || "").trim().slice(0, 600),
        poster_path: data.poster_path || null,
        backdrop_path: data.backdrop_path || null,
        posterUrl: resolvePosterUrl(data.poster_path || data.backdrop_path || "", "w780", "") || "",
        parts
      };
      setCachedTmdb(cacheKey, result);
      scheduleBackgroundWork(() => saveEntityToD1(env, cacheKey, "collection", result));
      return result;
    } catch (e) {
      return null;
    }
  }

  // Suche nach Filmreihen (Collections) für "🍿 Filmreihen stöbern"
  async function searchCollectionsTMDB(env, query, page = 1) {
    const cleanQ = String(query || "").trim();
    if (!cleanQ) return null;
    const cacheKey = `colsearch_${cleanQ.toLowerCase()}_${page}`;
    const cached = getCachedTmdb(cacheKey);
    if (cached) return cached;

    return withTmdbRequestInflightDedup(env, cacheKey, async () => {
      const d1ColSearch = await getEntityFromD1(env, cacheKey, D1_SEARCH_TTL_MS);
      if (d1ColSearch) {
        return setCachedTmdb(cacheKey, d1ColSearch);
      }

      const url = `https://api.themoviedb.org/3/search/collection?query=${encodeURIComponent(cleanQ)}&language=de-DE&page=${page}`;
      try {
        const data = await cachedExternalFetchJson(
          url,
          { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
          4500,
          3600
        );
        if (!data) return null;
        const slimCols = (data.results || []).slice(0, 12).map(c => ({
          id: Number(c.id),
          name: String(c.name || ""),
          poster_path: c.poster_path || null
        }));
        const result = {
          results: slimCols,
          total_pages: Math.min(data.total_pages || 1, 10),
          total_results: data.total_results || 0,
          current_page: page
        };
        setCachedTmdb(cacheKey, result);
        // Nur echte Treffer in D1 persistieren – leere Tippfehler-Suchen bleiben rein im Isolate-RAM!
        if (slimCols.length > 0) {
          scheduleBackgroundWork(() => saveEntityToD1(env, cacheKey, "colsearch", result));
        }
        return result;
      } catch (e) {
        return null;
      }
    });
  }

  // Einheitliche Filter- & Sortier-Engine für Filmreihen, Filmuniversen, Personen, Genre- & Jahres-Listen (inkl. Unreleased-, Epochen-, FSK-, Studio- & Plattform-Prüfung!)
  async function filterAndSortMediaList(env, items, userSettings, sortBy = "default", alreadyFilteredByDiscover = false) {
    if (!Array.isArray(items)) return { visibleItems: [], isFiltered: false };
    const isFilterOn = userSettings?.filtersActive !== false;
    const showUnreleased = Boolean(userSettings && userSettings.showUnreleased);

    const hasIncEraFilters = isFilterOn && Array.isArray(userSettings.includedEras) && userSettings.includedEras.length > 0;
    const hasEraFilters = isFilterOn && Array.isArray(userSettings.excludedEras) && userSettings.excludedEras.length > 0;
    const hasIncGenreFilters = isFilterOn && Array.isArray(userSettings.includedGenres) && userSettings.includedGenres.length > 0;
    const hasGenreFilters = isFilterOn && Array.isArray(userSettings.excludedGenres) && userSettings.excludedGenres.length > 0;
    const hasIncFskFilters = isFilterOn && Array.isArray(userSettings.includedFsk) && userSettings.includedFsk.length > 0;
    const hasFskFilters = isFilterOn && Array.isArray(userSettings.excludedFsk) && userSettings.excludedFsk.length > 0;
    const hasFsk18Filter = hasFskFilters && userSettings.excludedFsk.includes("FSK 18");
    const hasStudioFilters = isFilterOn && (
      (Array.isArray(userSettings.includedStudios) && userSettings.includedStudios.length > 0) ||
      (Array.isArray(userSettings.excludedStudios) && userSettings.excludedStudios.length > 0)
    );
    const hasPlatformFilters = isFilterOn && (
      (Array.isArray(userSettings.includedPlatforms) && userSettings.includedPlatforms.length > 0) ||
      (Array.isArray(userSettings.excludedPlatforms) && userSettings.excludedPlatforms.length > 0)
    );

    const incMovieGenreIds = hasIncGenreFilters
      ? resolveGenreIdsFromNames(userSettings.includedGenres, "m", false)
      : new Set();
    const incSeriesGenreIds = hasIncGenreFilters
      ? resolveGenreIdsFromNames(userSettings.includedGenres, "s", false)
      : new Set();

    const excMovieGenreIds = hasGenreFilters
      ? resolveGenreIdsFromNames(userSettings.excludedGenres, "m", true)
      : new Set();
    const excSeriesGenreIds = hasGenreFilters
      ? resolveGenreIdsFromNames(userSettings.excludedGenres, "s", true)
      : new Set();
    for (const id of incMovieGenreIds) excMovieGenreIds.delete(id);
    for (const id of incSeriesGenreIds) excSeriesGenreIds.delete(id);

    // 1. Schnelle Vorfilterung nach Unreleased-Status, Genre-IDs, Erwachsenen-Flag und Erscheinungsjahr/Epoche
    let candidates = items.filter(item => {
      if (!item) return false;
      if (!showUnreleased && !isItemReleased(item)) return false;
      if (!isFilterOn) return true;
      if (hasFsk18Filter && item.adult) return false;
      const isItemTv = item.media_type === "tv" || (!item.title && Boolean(item.name));
      const itemIncGenres = isItemTv ? incSeriesGenreIds : incMovieGenreIds;
      const itemExcGenres = isItemTv ? excSeriesGenreIds : excMovieGenreIds;
      if (itemIncGenres.size > 0 && Array.isArray(item.genre_ids) && item.genre_ids.length > 0) {
        if (!item.genre_ids.some(gid => itemIncGenres.has(Number(gid)))) return false;
      }
      if (itemExcGenres.size > 0 && Array.isArray(item.genre_ids) && item.genre_ids.length > 0) {
        if (item.genre_ids.some(gid => itemExcGenres.has(Number(gid)))) return false;
      }
      if (hasIncEraFilters || hasEraFilters) {
        const rawDate = item.release_date || item.first_air_date || "";
        const itemYear = parseInt(rawDate.split("-")[0], 10);
        if (itemYear) {
          if (hasIncEraFilters) {
            const isEraIncluded = userSettings.includedEras.some(eraId => {
              const era = ERA_OPTIONS.find(e => e.id === eraId);
              if (!era) return false;
              return itemYear >= era.min && itemYear <= era.max;
            });
            if (!isEraIncluded) return false;
          }
          if (hasEraFilters) {
            const isEraExcluded = userSettings.excludedEras.some(eraId => {
              const era = ERA_OPTIONS.find(e => e.id === eraId);
              if (!era) return false;
              return itemYear >= era.min && itemYear <= era.max;
            });
            if (isEraExcluded) return false;
          }
        }
      }
      return true;
    });

    // 2. Detail-Prüfung (FSK, Filmstudios & Streaming-Plattformen) über D1/TMDB-Cache
    // Wenn alreadyFilteredByDiscover = true ist, hat TMDB /discover bereits Studios & Streaming-Plattformen nativ gefiltert!
    const needsStudioOrPlatformDetailCheck = !alreadyFilteredByDiscover && (hasStudioFilters || hasPlatformFilters);
    if ((hasFskFilters || hasIncFskFilters || needsStudioOrPlatformDetailCheck) && candidates.length > 0 && env) {
      const toEnrich = candidates.slice(0, 24);
      const rest = candidates.slice(24);
      // 1. Zuerst ALLE 24 Kandidaten gebündelt aus RAM + 1 einziger D1-Batch-Abfrage anreichern!
      const d1MetaBatch = typeof getMediaMetaBatchFromD1 === "function"
        ? await getMediaMetaBatchFromD1(env, toEnrich, "m").catch(() => new Map())
        : new Map();
      // 2. Nur max. 6 noch fehlende Titel innerhalb des sicheren Free-Plan-Budgets von TMDb nachladen
      let tmdbFallbackCount = 0;
      const enrichedBatch = await Promise.all(
        toEnrich.map(async (item) => {
          const isTv = item.media_type === "tv";
          const batchKey = `${isTv ? "s" : "m"}_${Number(item.id)}`;
          let details = d1MetaBatch.get(batchKey) || null;
          if (!details && tmdbFallbackCount < 6 && hasSubrequestBudget(30)) {
            tmdbFallbackCount++;
            details = isTv
              ? await fetchSeriesDetails(env, item.id)
              : await fetchMovieDetails(env, item.id);
          }
          if (details) {
            return {
              ...item,
              fsk: details.fsk || item.fsk,
              studios: details.studios,
              studiosList: details.studiosList,
              providers: details.providers,
              allProviders: details.allProviders,
              providerIds: details.providerIds
            };
          }
          return item;
        })
      );
      const allChecked = [...enrichedBatch, ...rest];
      candidates = allChecked.filter(item => {
        const normalizedFsk = String(item.fsk || "").trim() || "FSK Keine Angabe";
        if (hasIncFskFilters && !userSettings.includedFsk.includes(normalizedFsk)) {
          return false;
        }
        if (hasFskFilters && userSettings.excludedFsk.includes(normalizedFsk)) {
          return false;
        }
        if (needsStudioOrPlatformDetailCheck) {
          if (!matchesStudioAndPlatformFilter(item, userSettings)) return false;
        }
        return true;
      });
    }

    // 3. Sortierung anwenden (Standard, Hinzugefügt am ▲/▼, Beliebtheit ▲/▼, Bewertung ▲/▼, Erscheinungsjahr/Datum ▲/▼, dir_asc)
    const sorted = candidates.slice();
    if (sortBy === "dir_asc") {
      sorted.reverse();
    } else if (sortBy === "added_desc") {
      sorted.sort((a, b) => {
        const diff = (Number(b.latest_stream_at) || 0) - (Number(a.latest_stream_at) || 0);
        if (diff !== 0) return diff;
        const da = a.release_date || a.first_air_date || "0000-00-00";
        const db = b.release_date || b.first_air_date || "0000-00-00";
        return db.localeCompare(da);
      });
    } else if (sortBy === "added_asc") {
      sorted.sort((a, b) => {
        const diff = (Number(a.latest_stream_at) || 0) - (Number(b.latest_stream_at) || 0);
        if (diff !== 0) return diff;
        const da = a.release_date || a.first_air_date || "9999-99-99";
        const db = b.release_date || b.first_air_date || "9999-99-99";
        return da.localeCompare(db);
      });
    } else if (sortBy === "pop_desc") {
      sorted.sort((a, b) => (b.popularity || b.vote_count || 0) - (a.popularity || a.vote_count || 0));
    } else if (sortBy === "pop_asc") {
      sorted.sort((a, b) => (a.popularity || a.vote_count || 0) - (b.popularity || b.vote_count || 0));
    } else if (sortBy === "rating_desc") {
      sorted.sort((a, b) => {
        const diff = (Number(b.vote_average) || 0) - (Number(a.vote_average) || 0);
        if (diff !== 0) return diff;
        return (Number(b.popularity || b.vote_count || 0)) - (Number(a.popularity || a.vote_count || 0));
      });
    } else if (sortBy === "rating_asc") {
      sorted.sort((a, b) => {
        const diff = (Number(a.vote_average) || 0) - (Number(b.vote_average) || 0);
        if (diff !== 0) return diff;
        return (Number(a.popularity || a.vote_count || 0)) - (Number(b.popularity || b.vote_count || 0));
      });
    } else if (sortBy === "year_desc") {
      sorted.sort((a, b) => {
        const da = a.release_date || a.first_air_date || "0000-00-00";
        const db = b.release_date || b.first_air_date || "0000-00-00";
        const cmp = db.localeCompare(da);
        if (cmp !== 0) return cmp;
        return (Number(b.popularity || b.vote_count || 0)) - (Number(a.popularity || a.vote_count || 0));
      });
    } else if (sortBy === "year_asc") {
      sorted.sort((a, b) => {
        const da = a.release_date || a.first_air_date || "9999-99-99";
        const db = b.release_date || b.first_air_date || "9999-99-99";
        const cmp = da.localeCompare(db);
        if (cmp !== 0) return cmp;
        return (Number(b.popularity || b.vote_count || 0)) - (Number(a.popularity || a.vote_count || 0));
      });
    }

    const isFiltered = isFilterOn && (candidates.length < items.length || hasEraFilters || hasGenreFilters || hasFskFilters || hasStudioFilters || hasPlatformFilters);
    return { visibleItems: sorted, isFiltered };
  }

  // Lädt alle Filme eines Filmuniversums (aus Kollektionen + Einzelfilmen kombiniert, D1-gecacht & Free-Plan-sicher gebündelt)
  async function fetchUniverseDetails(env, universeId) {
    const uni = CINEMATIC_UNIVERSES.find(u => u.id === universeId);
    if (!uni) return null;

    const cacheKey = `uni_v3_${universeId}`;
    const cached = getCachedTmdb(cacheKey);
    if (cached) return cached;

    return withTmdbRequestInflightDedup(env, cacheKey, () => fetchUniverseDetailsInner(env, uni, cacheKey));
  }

  async function fetchUniverseDetailsInner(env, uni, cacheKey) {
    try {
      // 1. D1 entity_cache zuerst prüfen (7 Tage TTL -> 0 TMDb-Subrequests bei Cache-Treffer!)
      if (typeof getEntityFromD1 === "function") {
        const d1Uni = await getEntityFromD1(env, cacheKey, 7 * 86400000).catch(() => null);
        if (d1Uni && Array.isArray(d1Uni.parts) && d1Uni.parts.length > 0) {
          memoryFallback.set(`uni_name_${uni.id}`, uni.name);
          return setCachedTmdb(cacheKey, d1Uni);
        }
      }

      const colIds = Array.isArray(uni.collectionIds) ? uni.collectionIds : [];
      const movIds = Array.isArray(uni.movieIds || uni.extraMovieIds) ? (uni.movieIds || uni.extraMovieIds) : [];

      // 2. D1-Batch für Einzelfilme parallel zum ersten Kollektions-Block starten
      const d1MovBatchPromise = (movIds.length > 0 && typeof getMediaMetaBatchFromD1 === "function")
        ? getMediaMetaBatchFromD1(env, movIds.map(id => ({ id, media_type: "movie" })), "m").catch(() => new Map())
        : Promise.resolve(new Map());

      // 3. Kollektionen in sicheren 4er-Blöcken innerhalb des Subrequest-Budgets laden
      const cols = [];
      for (let i = 0; i < colIds.length; i += 4) {
        if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(34)) break;
        const batch = colIds.slice(i, i + 4);
        const batchRes = await Promise.all(batch.map(cid => fetchCollectionDetails(env, cid).catch(() => null)));
        cols.push(...batchRes);
      }

      // 4. Optionale TMDb-Discover-Seiten VOR Einzelfilmen laden (spart 50–70% Subrequests, da viele Klassiker schon per Discover geliefert werden!)
      const discoverItems = [];
      if (uni.discoverParams && hasTmdbCredentials(env)) {
        const maxPages = Math.max(1, Math.min(4, Number(uni.discoverPages || 2)));
        for (let p = 1; p <= maxPages; p++) {
          if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(34)) break;
          const dUrl = `https://api.themoviedb.org/3/discover/movie?language=de-DE&include_adult=false&${uni.discoverParams}&page=${p}`;
          const dData = await cachedExternalFetchJson(
            dUrl,
            { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
            3600
          ).catch(() => null);
          if (dData && Array.isArray(dData.results)) {
            discoverItems.push(...dData.results);
            if (dData.results.length < 20) break;
          } else {
            break;
          }
        }
      }

      const alreadyCoveredIds = new Set();
      for (const col of cols) {
        if (!col || !Array.isArray(col.parts)) continue;
        for (const p of col.parts) {
          if (p && p.id) alreadyCoveredIds.add(Number(p.id));
        }
      }
      for (const d of discoverItems) {
        if (d && d.id) alreadyCoveredIds.add(Number(d.id));
      }

      // 5. Einzelfilme aus dem D1-Batch auflösen, dann nur wirklich fehlende & noch nicht abgedeckte von TMDb nachladen
      const d1MovBatch = await d1MovBatchPromise;
      const movs = [];
      const missingMovIds = [];
      for (const mid of movIds) {
        const numId = Number(mid);
        if (alreadyCoveredIds.has(numId)) continue;
        const cachedMov = d1MovBatch.get(`m_${numId}`);
        if (cachedMov && cachedMov.id) {
          movs.push(cachedMov);
        } else {
          missingMovIds.push(numId);
        }
      }
      for (let i = 0; i < missingMovIds.length; i += 4) {
        if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(38)) break;
        const batch = missingMovIds.slice(i, i + 4);
        const batchRes = await Promise.all(batch.map(mid => fetchMovieDetails(env, mid).catch(() => null)));
        movs.push(...batchRes);
      }

      const seenIds = new Set(Array.isArray(uni.excludeMovieIds) ? uni.excludeMovieIds.map(Number).filter(Boolean) : []);
      const parts = [];

      for (const col of cols) {
        if (!col || !Array.isArray(col.parts)) continue;
        for (const p of col.parts) {
          const pid = Number(p && p.id);
          if (!pid || seenIds.has(pid)) continue;
          seenIds.add(pid);
          parts.push({ ...p, id: pid, media_type: "movie" });
        }
      }

      for (const m of movs) {
        const mid = Number(m && m.id);
        if (!mid || seenIds.has(mid)) continue;
        seenIds.add(mid);
        parts.push({
          id: mid,
          title: m.title,
          release_date: m.releaseDate && m.releaseDate !== "Keine Angabe" ? m.releaseDate : "",
          vote_average: m.vote_average || 0,
          popularity: m.popularity || 50,
          poster_path: m.poster_path || m.posterPath || null,
          external_poster_url: m.external_poster_url || "",
          backdrop_path: m.backdrop_path || m.backdropPath || null,
          overview: String(m.overview || "").trim().slice(0, 280),
          genre_ids: (m.genresList || []).map(g => Number(g?.id || g)).filter(Boolean),
          fsk: m.fsk,
          media_type: "movie"
        });
      }

      for (const d of discoverItems) {
        const did = Number(d && d.id);
        if (!did || seenIds.has(did)) continue;
        seenIds.add(did);
        parts.push({
          id: did,
          title: d.title || d.original_title || "",
          release_date: d.release_date || "",
          vote_average: d.vote_average || 0,
          vote_count: d.vote_count || 0,
          popularity: d.popularity || 0,
          poster_path: d.poster_path || null,
          backdrop_path: d.backdrop_path || null,
          overview: String(d.overview || "").trim().slice(0, 280),
          genre_ids: Array.isArray(d.genre_ids) ? d.genre_ids : [],
          media_type: "movie"
        });
      }

      if (uni.defaultSort === "pop_desc") {
        parts.sort((a, b) => (Number(b.popularity || 0) - Number(a.popularity || 0)) || (Number(b.vote_average || 0) - Number(a.vote_average || 0)));
      } else if (uni.defaultSort === "rating_desc") {
        parts.sort((a, b) => (Number(b.vote_average || 0) - Number(a.vote_average || 0)) || (Number(b.popularity || 0) - Number(a.popularity || 0)));
      } else {
        parts.sort((a, b) => {
          const da = a.release_date || "9999-99-99";
          const db = b.release_date || "9999-99-99";
          return da.localeCompare(db);
        });
      }

      memoryFallback.set(`uni_name_${uni.id}`, uni.name);
      const result = {
        id: uni.id,
        category: uni.category || "universe",
        defaultSort: uni.defaultSort || "year_asc",
        name: uni.name,
        icon: uni.icon || "🌌",
        desc: uni.description || uni.desc || "",
        parts
      };
      if (parts.length > 0 && typeof saveEntityToD1 === "function") {
        const saveTask = () => saveEntityToD1(env, cacheKey, "universe", result).catch(() => {});
        if (typeof scheduleBackgroundWork === "function") scheduleBackgroundWork(saveTask);
      }
      return setCachedTmdb(cacheKey, result);
    } catch (e) {
      return null;
    }
  }

  // Lädt Entdecker-Listen für Genres oder alle Filme/Serien direkt über TMDb /discover inkl. nativer API-Sortierung & Filterung
  // Facetten-Entdeckung für klickbare Studios, Streaming-Plattformen, Länder & FSK-Stufen (nutzt volle Mini-App-Filterlogik)
  async function fetchDiscoverByFacet(env, spec = {}) {
    const typeCode = spec.typeCode === "s" ? "s" : "m";
    const isMovie = typeCode === "m";
    const mediaPath = isMovie ? "movie" : "tv";
    const pageNum = Math.min(Math.max(1, Number(spec.page) || 1), 20);
    const sortBy = String(spec.sortBy || "pop_desc");
    const userSettings = spec.userSettings || {};

    const effectiveSettings = {
      ...userSettings,
      filtersActive: userSettings.filtersActive !== false
    };
    let facetExtra = "";
    if (spec.kind === "studio" && spec.value) {
      effectiveSettings.explicitCompanyId = String(spec.value);
    } else if (spec.kind === "platform" && spec.value) {
      const pOpt = PLATFORM_OPTIONS.find(p => p.id === spec.value);
      const provIds = pOpt ? pOpt.providerIds : (/^\d+$/.test(String(spec.value)) ? [Number(spec.value)] : []);
      if (provIds.length > 0) {
        facetExtra += `&watch_region=DE&with_watch_providers=${provIds.join("|")}&with_watch_monetization_types=flatrate|free|ads`;
      }
    } else if (spec.kind === "country" && spec.value) {
      const iso = String(spec.value).toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
      if (iso.length === 2) facetExtra += `&with_origin_country=${iso}`;
    } else if (spec.kind === "fsk" && spec.value && isMovie) {
      const certNum = String(spec.value).replace(/[^0-9]/g, "");
      if (certNum) facetExtra += `&certification_country=DE&certification=${certNum}`;
    }

    const baseFilterParams = buildTmdbStudioAndPlatformParams(effectiveSettings, isMovie, "all");
    const tmdbSort = sortBy === "rating_desc"
      ? "vote_average.desc"
      : sortBy === "rating_asc"
        ? "vote_average.asc"
        : sortBy === "year_desc"
          ? (isMovie ? "primary_release_date.desc" : "first_air_date.desc")
          : sortBy === "year_asc"
            ? (isMovie ? "primary_release_date.asc" : "first_air_date.asc")
            : sortBy === "pop_asc"
              ? "popularity.asc"
              : "popularity.desc";
    const minVotes = (tmdbSort === "vote_average.desc" || tmdbSort === "vote_average.asc") ? 50 : 10;
    const adultGuard = baseFilterParams.includes("include_adult=") ? "" : "&include_adult=false";
    const url = `https://api.themoviedb.org/3/discover/${mediaPath}?language=de-DE${adultGuard}${baseFilterParams}${facetExtra}&sort_by=${tmdbSort}&vote_count.gte=${minVotes}&page=${pageNum}`;
    const cacheKey = `facet_${typeCode}_${spec.kind}_${spec.value}_${tmdbSort}_${pageNum}_${baseFilterParams}`;
    const cached = getCachedTmdb(cacheKey);
    if (cached) return cached;

    try {
      const data = await cachedExternalFetchJson(
        url,
        { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
        4500,
        1800
      );
      if (!data) return { results: [], total_pages: 1, total_results: 0 };
      const out = {
        results: (data.results || []).map(item => ({ ...item, media_type: isMovie ? "movie" : "tv" })),
        total_pages: Math.min(Number(data.total_pages) || 1, 20),
        total_results: Number(data.total_results) || 0
      };
      return setCachedTmdb(cacheKey, out);
    } catch {
      return { results: [], total_pages: 1, total_results: 0 };
    }
  }

  async function fetchGenreBrowsePage(env, typeCode, genreId, mode = "trend", page = 1, userSettings = null, sortBy = null) {
    const isMovie = typeCode === "m";
    const mediaPath = isMovie ? "movie" : "tv";
    const pageNum = Math.min(Math.max(1, page), 500);
    const nowDate = new Date();
    const todayStr = nowDate.toISOString().slice(0, 10);
    const minRecentDate = new Date(nowDate.getTime() - 150 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const extraFilterParams = buildTmdbStudioAndPlatformParams(userSettings, isMovie, genreId);

    const resolveTmdbSortParam = (reqSort, curMode) => {
      if (reqSort === "dir_asc") {
        if (curMode === "new") return isMovie ? "primary_release_date.asc" : "first_air_date.asc";
        if (curMode === "pop") return "vote_count.asc";
        if (curMode === "top" || curMode === "gems") return "vote_average.asc";
        return "popularity.asc";
      }
      if (reqSort === "added_asc") return isMovie ? "primary_release_date.asc" : "first_air_date.asc";
      if (reqSort === "added_desc") return isMovie ? "primary_release_date.desc" : "first_air_date.desc";
      if (reqSort === "pop_asc") return curMode === "pop" ? "vote_count.asc" : "popularity.asc";
      if (reqSort === "pop_desc") return curMode === "pop" ? "vote_count.desc" : "popularity.desc";
      if (reqSort === "rating_asc") return "vote_average.asc";
      if (reqSort === "rating_desc") return "vote_average.desc";
      if (reqSort === "year_asc") return isMovie ? "primary_release_date.asc" : "first_air_date.asc";
      if (reqSort === "year_desc") return isMovie ? "primary_release_date.desc" : "first_air_date.desc";
      if (reqSort === "title_asc") return isMovie ? "title.asc" : "name.asc";
      if (reqSort === "title_desc") return isMovie ? "title.desc" : "name.desc";
      if (curMode === "new") return isMovie ? "primary_release_date.desc" : "first_air_date.desc";
      if (curMode === "pop") return "vote_count.desc";
      if (curMode === "top" || curMode === "gems") return "vote_average.desc";
      return "popularity.desc";
    };

    const tmdbSortBy = resolveTmdbSortParam(sortBy, mode);
    const cacheKey = `gbrowse_v4_${typeCode}_${genreId}_${mode}_${tmdbSortBy}_${pageNum}_${extraFilterParams}`;
    const cached = getCachedTmdb(cacheKey);
    if (cached) return cached;

    return withTmdbRequestInflightDedup(env, cacheKey, async () => {
      const cachedInner = getCachedTmdb(cacheKey);
      if (cachedInner) return cachedInner;

      const adultGuardParam = extraFilterParams.includes("include_adult=") ? "" : "&include_adult=false";
      const isRatingSort = tmdbSortBy === "vote_average.desc" || tmdbSortBy === "vote_average.asc";
      let url = "";
      if (mode === "new") {
        const hasMinDateInExtra = extraFilterParams.includes("primary_release_date.gte=") || extraFilterParams.includes("first_air_date.gte=");
        const minDateClause = hasMinDateInExtra
          ? ""
          : (isMovie ? `&primary_release_date.gte=${minRecentDate}` : `&first_air_date.gte=${minRecentDate}`);
        const hasMaxDateInExtra = extraFilterParams.includes("primary_release_date.lte=") || extraFilterParams.includes("first_air_date.lte=");
        const maxDateClause = hasMaxDateInExtra
          ? ""
          : (isMovie ? `&primary_release_date.lte=${todayStr}` : `&first_air_date.lte=${todayStr}`);
        const newMinVotes = isRatingSort ? 10 : 1;
        url = `https://api.themoviedb.org/3/discover/${mediaPath}?language=de-DE${adultGuardParam}${extraFilterParams}${minDateClause}${maxDateClause}&sort_by=${tmdbSortBy}&vote_count.gte=${newMinVotes}&page=${pageNum}`;
      } else if (mode === "pop") {
        url = `https://api.themoviedb.org/3/discover/${mediaPath}?language=de-DE${adultGuardParam}${extraFilterParams}&sort_by=${tmdbSortBy}&vote_count.gte=150&page=${pageNum}`;
      } else if (mode === "top") {
        url = `https://api.themoviedb.org/3/discover/${mediaPath}?language=de-DE${adultGuardParam}${extraFilterParams}&sort_by=${tmdbSortBy}&vote_count.gte=150&page=${pageNum}`;
      } else if (mode === "gems") {
        url = `https://api.themoviedb.org/3/discover/${mediaPath}?language=de-DE${adultGuardParam}${extraFilterParams}&sort_by=${tmdbSortBy}&vote_average.gte=7.2&vote_count.gte=25&vote_count.lte=650&page=${pageNum}`;
      } else {
        const trendMinVotes = isRatingSort ? 100 : 10;
        url = `https://api.themoviedb.org/3/discover/${mediaPath}?language=de-DE${adultGuardParam}${extraFilterParams}&sort_by=${tmdbSortBy}&vote_count.gte=${trendMinVotes}&page=${pageNum}`;
      }

      try {
        const fetchPromises = [
          cachedExternalFetchJson(url, {
            headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
          }, 4500, 1800)
        ];
        const hasRestrictiveUserFilter =
          extraFilterParams.includes("with_watch_providers=") ||
          extraFilterParams.includes("without_watch_providers=") ||
          extraFilterParams.includes("with_companies=") ||
          extraFilterParams.includes("without_companies=") ||
          extraFilterParams.includes("with_genres=") ||
          extraFilterParams.includes("without_genres=") ||
          extraFilterParams.includes("certification=") ||
          extraFilterParams.includes("primary_release_date.gte=") ||
          extraFilterParams.includes("first_air_date.gte=");
        if (mode === "new" && (!genreId || genreId === "all") && !hasRestrictiveUserFilter && (!sortBy || sortBy === "default" || sortBy === "added_desc" || sortBy === "year_desc") && pageNum <= 3) {
          const liveUrl = isMovie
            ? `https://api.themoviedb.org/3/movie/now_playing?language=de-DE&region=DE&page=${pageNum}`
            : `https://api.themoviedb.org/3/tv/on_the_air?language=de-DE&timezone=Europe%2FBerlin&page=${pageNum}`;
          fetchPromises.push(
            cachedExternalFetchJson(liveUrl, {
              headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
            }, 4000, 1800).catch(() => null)
          );
        }

        const [data, liveData] = await Promise.all(fetchPromises);
        let rawResults = [];
        let totalPages = 1;
        let totalResults = 0;

        if (data && typeof data === "object") {
          rawResults = Array.isArray(data.results) ? data.results : [];
          totalPages = Math.min(data.total_pages || 1, 500);
          totalResults = data.total_results || rawResults.length;
        }

        if (liveData && typeof liveData === "object") {
          try {
            const liveItems = Array.isArray(liveData.results) ? liveData.results : [];
            const seenIds = new Set();
            const merged = [];
            for (const it of [...liveItems, ...rawResults]) {
              if (!it || !it.id || seenIds.has(it.id)) continue;
              seenIds.add(it.id);
              merged.push(it);
            }
            rawResults = merged;
            totalPages = Math.max(totalPages, Math.min(liveData.total_pages || 1, 500));
            totalResults = Math.max(totalResults, liveData.total_results || rawResults.length);
          } catch (e) {}
        }

        if (!rawResults.length && !data) return null;

        const mediaTypeLabel = isMovie ? "movie" : "tv";
        const items = rawResults
          .map(item => slimTmdbMediaCardForCache(item, mediaTypeLabel))
          .filter(Boolean);
        const out = {
          results: items,
          total_pages: Math.max(1, totalPages),
          total_results: totalResults || items.length,
          current_page: pageNum
        };
        return setCachedTmdb(cacheKey, out);
      } catch (e) {
        return null;
      }
    });
  }

  // Direkte D1-Datenbankabfrage für VIP-Streams (inkl. „Neu bei VIP“) ohne mehrseitiges TMDb-Scanning
  async function fetchVipStreamsDiscoverFromD1(env, typeCode, genreId, mode = "trend", page = 1, sortBy = "pop_desc", userSettings = null, targetPerPage = 20) {
    const db = await ensureD1Schema(env);
    const isMovie = typeCode === "m";
    try {
      // Free-Plan Schutz: 120s Isolate-RAM-Cache + INNER JOIN + LIMIT 300 + kein Full-details_json JSON.parse pro Zeile + kein synchrones healAndDeduplicateSeriesInD1 im Discover-GET!
      const rowsCacheKey = isMovie ? "d1_vip_discover_rows_m" : "d1_vip_discover_rows_s";
      const cachedRowsEntry = memoryFallback.get(rowsCacheKey);
      let rows = [];
      if (cachedRowsEntry && Array.isArray(cachedRowsEntry.rows) && (Date.now() - Number(cachedRowsEntry.ts || 0)) < 120000) {
        rows = cachedRowsEntry.rows.slice();
      } else if (db) {
        const rowsRes = isMovie
          ? await db.prepare(`
              SELECT m.tmdb_id, m.title, m.release_date, m.release_year, m.fsk, m.vote_average, m.poster_path, m.backdrop_path, m.overview, m.updated_at AS item_updated_at,
                     json_extract(m.details_json, '$.popularity') AS ext_popularity,
                     json_extract(m.details_json, '$.external_poster_url') AS ext_poster,
                     json_extract(m.details_json, '$.genresList') AS ext_genres_json,
                     json_extract(m.details_json, '$.studiosList') AS ext_studios_json,
                     json_extract(m.details_json, '$.studios') AS ext_studios_text,
                     json_extract(m.details_json, '$.providerIds') AS ext_providers_json,
                     json_extract(m.details_json, '$.allProviders') AS ext_all_providers,
                     json_extract(m.details_json, '$.providers') AS ext_providers_text,
                     MAX(mf.updated_at) AS latest_stream_at,
                     COUNT(mf.id) AS stream_count,
                     MAX(mf.quality) AS best_quality
              FROM movies m
              INNER JOIN movie_files mf ON mf.movie_id = m.tmdb_id
              WHERE mf.telegram_file_id IS NOT NULL
                AND mf.telegram_file_id != ''
                AND mf.telegram_file_id NOT LIKE 'vip_playlist_%'
                AND mf.telegram_file_id NOT LIKE 'tmdb_card_%'
              GROUP BY m.tmdb_id
              ORDER BY latest_stream_at DESC
              LIMIT 300
            `).all()
          : await db.prepare(`
              SELECT s.tmdb_id, s.title, s.release_date, s.release_year, s.fsk, s.vote_average, s.poster_path, s.backdrop_path, s.overview, s.updated_at AS item_updated_at,
                     json_extract(s.details_json, '$.popularity') AS ext_popularity,
                     json_extract(s.details_json, '$.external_poster_url') AS ext_poster,
                     json_extract(s.details_json, '$.genresList') AS ext_genres_json,
                     json_extract(s.details_json, '$.studiosList') AS ext_studios_json,
                     json_extract(s.details_json, '$.studios') AS ext_studios_text,
                     json_extract(s.details_json, '$.providerIds') AS ext_providers_json,
                     json_extract(s.details_json, '$.allProviders') AS ext_all_providers,
                     json_extract(s.details_json, '$.providers') AS ext_providers_text,
                     MAX(ef.updated_at) AS latest_stream_at,
                     MAX(printf('%015d|%d|%d', COALESCE(ef.updated_at, 0), COALESCE(ef.season_number, 0), COALESCE(ef.episode_number, 0))) AS latest_ep_meta,
                     COUNT(ef.id) AS stream_count,
                     MAX(ef.quality) AS best_quality
              FROM series s
              INNER JOIN episode_files ef ON ef.series_id = s.tmdb_id
              WHERE ef.telegram_file_id IS NOT NULL
                AND ef.telegram_file_id != ''
                AND ef.telegram_file_id NOT LIKE 'vip_playlist_%'
                AND ef.telegram_file_id NOT LIKE 'tmdb_card_%'
              GROUP BY s.tmdb_id
              ORDER BY latest_stream_at DESC
              LIMIT 300
            `).all();
        rows = Array.isArray(rowsRes?.results) ? rowsRes.results : [];
        memoryFallback.set(rowsCacheKey, { rows, ts: Date.now() });
      }

      // Ergänze Einträge aus Memory-Fallback NUR wenn D1 nicht gebunden ist (spart O(N)-RAM-Scan bei jedem VIP-Discover-Aufruf!)
      if (!db) {
        const seenIds = new Set(rows.map(r => Number(r.tmdb_id)));
        const memPrefix = isMovie ? "d1_catalog_movie_" : "d1_catalog_series_";
        for (const [k, v] of memoryFallback.entries()) {
          if (k.startsWith(memPrefix) && v && v.id && !seenIds.has(Number(v.id))) {
            const tid = Number(v.id);
            const hasMemStream = isMovie
              ? Boolean(Array.isArray(memoryFallback.get(`d1_movie_files_${tid}`)) && memoryFallback.get(`d1_movie_files_${tid}`).length > 0)
              : Boolean(memoryFallback.get(`d1_series_best_quality_${tid}`));
            if (!hasMemStream) continue;
            seenIds.add(tid);
            const memQual = isMovie
              ? (memoryFallback.get(`d1_movie_files_${tid}`)?.[0]?.quality || "1080p")
              : (memoryFallback.get(`d1_series_best_quality_${tid}`) || "1080p");
            rows.push({
              tmdb_id: tid,
              title: v.title || v.name || "Unbekannt",
              release_date: v.releaseDate || v.release_date || v.first_air_date || "Keine Angabe",
              fsk: v.fsk || "FSK Keine Angabe",
              vote_average: Number(v.vote_average || 0),
              poster_path: v.poster_path || null,
              backdrop_path: v.backdrop_path || null,
              overview: v.overview || "",
              ext_popularity: Number(v.popularity || 0),
              ext_poster: v.external_poster_url || "",
              ext_genres_json: Array.isArray(v.genresList) ? JSON.stringify(v.genresList) : null,
              ext_studios_json: Array.isArray(v.studiosList) ? JSON.stringify(v.studiosList) : null,
              ext_studios_text: v.studios || "",
              ext_providers_json: Array.isArray(v.providerIds) ? JSON.stringify(v.providerIds) : null,
              ext_all_providers: v.allProviders || "",
              ext_providers_text: v.providers || "",
              item_updated_at: Date.now(),
              latest_stream_at: Date.now(),
              stream_count: 1,
              best_quality: memQual
            });
          }
        }
      }

      const effectiveRows = rows.filter(r => Number(r.stream_count || 0) > 0);
      if (!effectiveRows.length) return null;

      const parseSmallJsonArr = (raw) => {
        if (!raw) return [];
        if (Array.isArray(raw)) return raw;
        try {
          const p = JSON.parse(String(raw));
          return Array.isArray(p) ? p : [];
        } catch (e) {
          return [];
        }
      };

      const candidates = effectiveRows.map(r => {
        const genresArr = parseSmallJsonArr(r.ext_genres_json);
        const gIds = genresArr.map(g => Number(typeof g === "object" ? g?.id : g)).filter(Boolean);
        const studiosList = parseSmallJsonArr(r.ext_studios_json);
        const companyIds = studiosList.map(s => Number(typeof s === "object" ? s?.id : s)).filter(Boolean);
        const providerIds = parseSmallJsonArr(r.ext_providers_json).map(Number).filter(Boolean);
        const rawRelDate = (r.release_date && r.release_date !== "Keine Angabe") ? r.release_date : "";
        const rawStreamTs = Number(r.latest_stream_at) || Number(r.item_updated_at) || 0;
        const streamTs = rawStreamTs > 0 && rawStreamTs < 1e12 ? rawStreamTs * 1000 : rawStreamTs;
        let latestEpLabel = "";
        if (!isMovie && r.latest_ep_meta) {
          const epParts = String(r.latest_ep_meta).split("|");
          const sNum = Number(epParts[1] || 0);
          const eNum = Number(epParts[2] || 0);
          if (sNum > 0 && eNum > 0) {
            latestEpLabel = `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`;
          }
        }
        const bestQual = String(r.best_quality || memoryFallback.get(`d1_series_best_quality_${Number(r.tmdb_id)}`) || "1080p").trim();
        return {
          id: Number(r.tmdb_id),
          title: isMovie ? r.title : undefined,
          name: !isMovie ? r.title : undefined,
          release_date: isMovie ? rawRelDate : undefined,
          first_air_date: !isMovie ? rawRelDate : undefined,
          vote_average: Number(r.vote_average) || 0,
          popularity: Number(r.ext_popularity) || Number(r.vote_average || 5) * 10,
          poster_path: r.poster_path || r.ext_poster || null,
          external_poster_url: r.ext_poster || "",
          backdrop_path: r.backdrop_path || null,
          overview: r.overview || "",
          fsk: r.fsk || null,
          genre_ids: gIds,
          companyIds,
          studiosList,
          studios: r.ext_studios_text || "",
          providerIds,
          allProviders: r.ext_all_providers || "",
          providers: r.ext_providers_text || "",
          media_type: isMovie ? "movie" : "tv",
          latest_stream_at: streamTs,
          ...(latestEpLabel ? { latest_episode_label: latestEpLabel } : {}),
          hasLocalStream: true,
          vipQuality: bestQual,
          vipStreamCount: Math.max(1, Number(r.stream_count || 1))
        };
      });

      const mappedExplicitGenres = mapExplicitGenreIdForMedia(genreId, isMovie);
      const genreFiltered = mappedExplicitGenres.length > 0
        ? candidates.filter(it => Array.isArray(it.genre_ids) && it.genre_ids.some(gid => mappedExplicitGenres.includes(Number(gid))))
        : candidates;

      // Explizites Header-Genre darf nicht von einem alten Ausschluss-Filter geblockt werden
      let effectiveVipSettings = userSettings;
      if (mappedExplicitGenres.length > 0 && userSettings && Array.isArray(userSettings.excludedGenres) && userSettings.excludedGenres.length > 0) {
        const filteredExc = userSettings.excludedGenres.filter(gName => {
          const ids = resolveGenreIdsFromNames([gName], isMovie ? "m" : "s", true);
          return !mappedExplicitGenres.some(mid => ids.has(mid));
        });
        if (filteredExc.length !== userSettings.excludedGenres.length) {
          effectiveVipSettings = { ...userSettings, excludedGenres: filteredExc };
        }
      }

      // Echte UND-Kombination: VIP-Streams + gewählte Streaming-Anbieter (Netflix/Prime/Disney+ etc.) & Studios sauber aus D1-Metadaten filtern
      const hasVipPlatformOrStudioFilters = Boolean(
        effectiveVipSettings &&
        effectiveVipSettings.filtersActive !== false && (
          (Array.isArray(effectiveVipSettings.includedPlatforms) && effectiveVipSettings.includedPlatforms.length > 0) ||
          (Array.isArray(effectiveVipSettings.excludedPlatforms) && effectiveVipSettings.excludedPlatforms.length > 0) ||
          (Array.isArray(effectiveVipSettings.includedStudios) && effectiveVipSettings.includedStudios.length > 0) ||
          (Array.isArray(effectiveVipSettings.excludedStudios) && effectiveVipSettings.excludedStudios.length > 0)
        )
      );
      const platformAndStudioFiltered = hasVipPlatformOrStudioFilters
        ? genreFiltered.filter(it => matchesStudioAndPlatformFilter(it, effectiveVipSettings))
        : genreFiltered;

      // Bei „Nur VIP-Streams“ immer einheitliche Standard-Sortierung (Zuletzt hinzugefügt ▼) – keine konkurrierende Modus-Doppelsortierung!
      const effectiveD1Sort = (!sortBy || sortBy === "default")
        ? "added_desc"
        : (sortBy === "dir_asc" ? "added_asc" : sortBy);
      const filterOut = await filterAndSortMediaList(env, platformAndStudioFiltered, effectiveVipSettings, effectiveD1Sort, true);
      let visible = filterOut.visibleItems || [];

      const perPage = Math.max(18, Number(targetPerPage) || 20);
      const totalPages = Math.max(1, Math.ceil(visible.length / perPage));
      const reqPage = Math.min(Math.max(1, Number(page) || 1), totalPages);
      const startIdx = (reqPage - 1) * perPage;
      const pageItems = visible.slice(startIdx, startIdx + perPage);

      // Auf Seite 1 die stärksten VIP-Stream-Highlights aus allen gefilterten VIP-Treffern für den Hero-Slider auswählen (0 extra D1/TMDB-Calls)
      let heroHighlights = [];
      if (reqPage === 1 && visible.length >= 2) {
        const nowMs = Date.now();
        const scored = visible
          .filter(it => it && (it.backdrop_path || it.poster_path))
          .map(it => {
            const vote = Math.max(0, Math.min(10, Number(it.vote_average) || 0));
            const pop = Math.max(0, Number(it.popularity) || 0);
            const hasBackdrop = Boolean(it.backdrop_path);
            const hasOverview = Boolean(it.overview && String(it.overview).trim().length >= 30);
            const ageDays = it.latest_stream_at ? Math.max(0, (nowMs - Number(it.latest_stream_at)) / 86400000) : 999;
            const freshBoost = ageDays <= 14 ? 1.4 : (ageDays <= 45 ? 0.7 : 0);
            const yr = parseInt(String(it.release_date || it.first_air_date || "").slice(0, 4), 10) || 0;
            const recentYrBoost = yr >= 2022 ? 0.9 : (yr >= 2018 ? 0.4 : 0);
            const score =
              (hasBackdrop ? 20 : 0) +
              (hasOverview ? 8 : 0) +
              (vote * 3.2) +
              (Math.log10(pop + 1) * 6.5) +
              freshBoost +
              recentYrBoost;
            return { it, score };
          });
        scored.sort((a, b) => b.score - a.score);
        heroHighlights = scored.slice(0, 12).map(x => x.it);
      }

      return {
        items: pageItems,
        ...(heroHighlights.length >= 2 ? { heroHighlights } : {}),
        rawCount: candidates.length,
        filteredOutCount: Math.max(0, candidates.length - visible.length),
        total_pages: totalPages,
        total_results: visible.length,
        current_page: reqPage,
        hasMore: reqPage < totalPages && pageItems.length > 0
      };
    } catch (e) {
      return null;
    }
  }

  // Nutzt direkt TMDb /discover (inkl. nativer API-Filter & Sortierung) oder die lokale D1-Datenbank für VIP-Streams
  async function fetchFilteredDiscoverWithLookahead(env, typeCode, genreId, mode = "trend", page = 1, sortBy = "pop_desc", userSettings = null, targetPerPage = 18, bypassFilters = false, vipIdSets = null) {
    const requestedPage = Math.min(Math.max(1, Number(page) || 1), 500);
    if (!vipIdSets) {
      const settingsSig = bypassFilters ? "bypass" : JSON.stringify(userSettings || null);
      const dedupKey = `discover_lh_${typeCode}_${genreId}_${mode}_${requestedPage}_${sortBy}_${targetPerPage}_${settingsSig}`;
      return withTmdbRequestInflightDedup(env, dedupKey, () =>
        fetchFilteredDiscoverWithLookaheadInner(env, typeCode, genreId, mode, requestedPage, sortBy, userSettings, targetPerPage, bypassFilters, null)
      );
    }
    return fetchFilteredDiscoverWithLookaheadInner(env, typeCode, genreId, mode, requestedPage, sortBy, userSettings, targetPerPage, bypassFilters, vipIdSets);
  }

  async function fetchFilteredDiscoverWithLookaheadInner(env, typeCode, genreId, mode, requestedPage, sortBy, userSettings, targetPerPage, bypassFilters, vipIdSets) {
    if (!bypassFilters && userSettings && userSettings.onlyVipStreams) {
      const d1VipOut = await fetchVipStreamsDiscoverFromD1(env, typeCode, genreId, mode, requestedPage, sortBy, userSettings, Math.max(targetPerPage, 20));
      if (d1VipOut) {
        return d1VipOut;
      }
      return {
        items: [],
        rawCount: 0,
        filteredOutCount: 0,
        total_pages: 1,
        total_results: 0,
        current_page: 1,
        hasMore: false
      };
    }

    const firstPageData = await fetchGenreBrowsePage(env, typeCode, genreId, mode, requestedPage, bypassFilters ? null : userSettings, sortBy);
    if (!firstPageData) {
      return {
        items: [],
        rawCount: 0,
        filteredOutCount: 0,
        total_pages: 1,
        total_results: 0,
        current_page: requestedPage,
        hasMore: false
      };
    }

    const rawTotalPages = Math.min(firstPageData.total_pages || 1, 500);
    const rawFirstResults = firstPageData.results || [];
    const firstFilterOut = await filterAndSortMediaList(env, rawFirstResults, bypassFilters ? null : userSettings, sortBy, true);
    let pageItems = firstFilterOut.visibleItems || [];

    if (!bypassFilters && vipIdSets && userSettings && userSettings.onlyVipStreams) {
      pageItems = pageItems.filter(it => {
        const isTv = it.media_type === "tv" || (typeCode === "s" && it.media_type !== "movie");
        return isTv ? vipIdSets.seriesIds.has(Number(it.id)) : vipIdSets.movieIds.has(Number(it.id));
      });
    }

    const hasMore = requestedPage < rawTotalPages && pageItems.length > 0;
    const effectiveTotalPages = (!hasMore && pageItems.length > 0) ? requestedPage : Math.max(1, rawTotalPages);
    const rawTotalResults = Number(firstPageData.total_results) || rawFirstResults.length;
    const hitRatio = rawFirstResults.length > 0 ? (pageItems.length / rawFirstResults.length) : 1;
    const effectiveTotalResults = (effectiveTotalPages > 1 && pageItems.length < rawFirstResults.length)
      ? Math.max(pageItems.length, Math.round(rawTotalResults * hitRatio))
      : (effectiveTotalPages > 1 ? Math.max(pageItems.length, rawTotalResults) : pageItems.length);

    return {
      items: pageItems,
      rawCount: rawFirstResults.length,
      filteredOutCount: Math.max(0, rawFirstResults.length - pageItems.length),
      total_pages: effectiveTotalPages,
      total_results: effectiveTotalResults,
      current_page: requestedPage,
      hasMore
    };
  }

  // Lädt Filme oder Serien eines bestimmten Erscheinungsjahres (Populär, Neueste, Älteste, Bewertung)
  async function fetchYearBrowsePage(env, typeCode, year, mode = "pop", page = 1) {
    const isMovie = typeCode === "m";
    const mediaPath = isMovie ? "movie" : "tv";
    const cleanYear = parseInt(year, 10) || new Date().getFullYear();
    const pageNum = Math.min(Math.max(1, page), 500);

    const cacheKey = `ybrowse_${typeCode}_${cleanYear}_${mode}_${pageNum}`;
    const cached = getCachedTmdb(cacheKey);
    if (cached) return cached;

    return withTmdbRequestInflightDedup(env, cacheKey, async () => {
      const cachedInner = getCachedTmdb(cacheKey);
      if (cachedInner) return cachedInner;

      const yearFilter = isMovie
        ? `primary_release_year=${cleanYear}`
        : `first_air_date_year=${cleanYear}`;

      let sortParam = "popularity.desc&vote_count.gte=5";
      if (mode === "new") {
        sortParam = isMovie ? "primary_release_date.desc&vote_count.gte=2" : "first_air_date.desc&vote_count.gte=2";
      } else if (mode === "old") {
        sortParam = isMovie ? "primary_release_date.asc&vote_count.gte=2" : "first_air_date.asc&vote_count.gte=2";
      } else if (mode === "rating") {
        sortParam = "vote_average.desc&vote_count.gte=15";
      }

      const url = `https://api.themoviedb.org/3/discover/${mediaPath}?language=de-DE&${yearFilter}&sort_by=${sortParam}&page=${pageNum}`;
      try {
        const data = await cachedExternalFetchJson(url, {
          headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
        }, 4500, 7200);
        if (!data) return null;
        const mediaTypeLabel = isMovie ? "movie" : "tv";
        const items = (data.results || [])
          .map(item => slimTmdbMediaCardForCache(item, mediaTypeLabel))
          .filter(Boolean);
        const out = {
          results: items,
          total_pages: Math.min(data.total_pages || 1, 500),
          total_results: data.total_results || items.length,
          current_page: pageNum
        };
        return setCachedTmdb(cacheKey, out);
      } catch (e) {
        return null;
      }
    });
  }

  async function fetchPersonDetails(env, personId) {
    if (!isRealTmdbId(personId)) return null;
    const cacheKey = `per_v2_${personId}`;
    const cached = getCachedTmdb(cacheKey);
    if (cached) return cached;
    return withTmdbRequestInflightDedup(env, cacheKey, () => fetchPersonDetailsInner(env, personId, cacheKey));
  }

  async function fetchPersonDetailsInner(env, personId, cacheKey) {

    const d1Per = await getEntityFromD1(env, cacheKey, D1_MOVIE_TTL_MS);
    if (d1Per) {
      if (d1Per.name) memoryFallback.set(`person_name_${personId}`, d1Per.name);
      return setCachedTmdb(cacheKey, d1Per);
    }

    const url = `https://api.themoviedb.org/3/person/${personId}?append_to_response=combined_credits&language=de-DE`;
    try {
      const data = await cachedExternalFetchJson(
        url,
        { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
        4500,
        21600
      );
      if (!data) return null;
      const castCredits = Array.isArray(data.combined_credits?.cast) ? data.combined_credits.cast : [];
      const crewCredits = (Array.isArray(data.combined_credits?.crew) ? data.combined_credits.crew : [])
        .filter(c => c.job === "Director" || c.job === "Creator" || c.department === "Directing");

      const creditByKey = new Map();
      const upsertCredit = (item, role) => {
        if (!item || !item.id || (item.media_type !== "movie" && item.media_type !== "tv")) return;
        const key = `${item.media_type}_${item.id}`;
        const existing = creditByKey.get(key);
        if (existing) {
          if (existing.credit_role && existing.credit_role !== role) {
            existing.credit_role = "both";
          }
          return;
        }
        const slim = slimTmdbMediaCardForCache(item, item.media_type);
        if (slim) {
          slim.credit_role = role;
          creditByKey.set(key, slim);
        }
      };

      for (const item of castCredits) upsertCredit(item, "cast");
      for (const item of crewCredits) upsertCredit(item, "crew");

      const credits = Array.from(creditByKey.values());
      credits.sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));
      const trimmedCredits = credits.slice(0, 120);
      if (data.name) memoryFallback.set(`person_name_${personId}`, data.name);
      const result = {
        id: data.id,
        name: data.name || memoryFallback.get(`person_name_${personId}`) || "Unbekannt",
        known_for: data.known_for_department || "",
        profile_path: data.profile_path || "",
        biography: String(data.biography || "").trim().slice(0, 2400),
        birthday: data.birthday || "",
        place_of_birth: data.place_of_birth || "",
        credits: trimmedCredits
      };
      setCachedTmdb(cacheKey, result);
      scheduleBackgroundWork(() => saveEntityToD1(env, cacheKey, "person", result));
      return result;
    } catch (e) {
      return null;
    }
  }

  function formatPersonLinks(personList, fallbackStr, botUsername, typeCode, itemId) {
    if (Array.isArray(personList) && personList.length > 0) {
      return personList.slice(0, 3).map((p) => {
        if (p.id && p.name) {
          memoryFallback.set(`person_name_${p.id}`, p.name);
        }
        const escaped = escapeMd(p.name);
        if (botUsername && p.id) {
          return `[${escaped}](https://t.me/${botUsername}?start=per_${p.id}_${typeCode}_${itemId})`;
        }
        return `[${escaped}](tg://search?query=${safeEncodeParam(p.name)})`;
      }).join(", ");
    }
    return formatClickableList(fallbackStr);
  }

  function formatPersonLinksV2(personList, fallbackStr, botUsername, typeCode, itemId, maxCount = 6) {
    if (Array.isArray(personList) && personList.length > 0) {
      return personList.slice(0, maxCount).map((p) => {
        if (p.id && p.name) {
          memoryFallback.set(`person_name_${p.id}`, p.name);
        }
        const targetUrl = (botUsername && p.id)
          ? `https://t.me/${botUsername}?start=per_${p.id}_${typeCode}_${itemId}`
          : `tg://search?query=${safeEncodeParam(p.name)}`;
        return formatMdV2Link(p.name, targetUrl, false);
      }).join(", ");
    }
    return formatClickableListV2(fallbackStr);
  }

  // Zentraler Parser für Bot-Kurzbefehle (Trends, Populär, Geheimtipps/Secret & Random mit f = Film / s = Serie):
  // - Trends:   /trend f|s, /trending f|s, /trnd f|s, /t f|s
  // - Populär:  /pop f|s, /popular f|s, /populär f|s, /p f|s
  // - Secret:   /SC f|s, /sec f|s, /secret f|s, /geheim f|s
  // - Random:   /r f|s, /rand f|s, /random f|s (optional + Genre)
  function parseBotQuickBrowseCommand(rawText) {
    const cleaned = String(rawText || "").trim();
    if (!cleaned.startsWith("/")) return null;
    const match = cleaned.match(/^\/([a-zA-ZäöüÄÖÜß]+)(?:@\w+)?(?:\s+(.*))?$/i);
    if (!match) return null;

    const cmd = match[1].toLowerCase();
    const argsRaw = String(match[2] || "").trim();

    let mode = null;
    if (["t", "trnd", "trend", "trending", "trends"].includes(cmd)) {
      mode = "trend";
    } else if (["p", "pop", "popular", "populär", "populaer"].includes(cmd)) {
      mode = "pop";
    } else if (["sc", "sec", "secret", "geheim", "geheimtipp", "geheimtipps", "gems"].includes(cmd)) {
      mode = "gems";
    } else if (["r", "rand", "random", "zufall"].includes(cmd)) {
      mode = "random";
    } else {
      return null;
    }

    const tokens = argsRaw ? argsRaw.split(/\s+/).filter(Boolean) : [];
    let explicitType = null;
    const genreTokens = [];

    for (const tok of tokens) {
      const low = tok.toLowerCase();
      if (["f", "film", "filme", "m", "movie", "movies"].includes(low)) {
        explicitType = "m";
      } else if (["s", "serie", "serien", "tv", "series"].includes(low)) {
        explicitType = "s";
      } else {
        genreTokens.push(low);
      }
    }

    const rawGenreInput = genreTokens.join(" ");
    let genreId = "all";
    let genreName = "";
    if (rawGenreInput) {
      const resolved = resolveGenreByTerm(rawGenreInput, explicitType || "m");
      if (resolved) {
        if (!explicitType && resolved.typeCode && resolved.typeCode !== "any") {
          explicitType = resolved.typeCode;
        }
        genreId = resolved.genreId || "all";
        genreName = resolved.genreName || "";
      }
    }

    return {
      mode,
      typeCode: explicitType || (mode === "random" ? "any" : "both"),
      explicitType,
      genreId: mode === "random" && genreId === "all" ? "random_all" : genreId,
      genreName
    };
  }

  // Parser für /random [f|s] [genre], /r [f|s] [genre] oder "random" oder direkte Genre-Suchen wie "Serie Drama"
  function parseRandomOrGenreCommand(rawText) {
    const cleaned = String(rawText || "").trim();
    const isSlashRandom = /^\/(?:random|rand|r|zufall)(?:@\w+)?(?:\s+.*)?$/i.test(cleaned);
    const isPlainRandom = /^random(?:\s+.*)?$/i.test(cleaned);
    const isTypeGenrePattern = /^(?:film|filme|serie|serien)\s+(.+)$/i.test(cleaned);

    if (!isSlashRandom && !isPlainRandom && !isTypeGenrePattern) return null;

    let argsStr = cleaned;
    let explicitType = null;

    if (isSlashRandom || isPlainRandom) {
      argsStr = cleaned.replace(/^\/?(?:random|rand|r|zufall)(?:@\w+)?/i, "").trim();
    } else if (isTypeGenrePattern) {
      const match = cleaned.match(/^(film|filme|serie|serien)\s+(.+)$/i);
      if (match) {
        const firstWord = match[1].toLowerCase();
        explicitType = firstWord.startsWith("s") ? "s" : "m";
        argsStr = match[2].trim();
        const resolvedCheck = resolveGenreByTerm(argsStr, explicitType);
        if (!resolvedCheck) return null;
        return resolvedCheck;
      }
    }

    const tokens = argsStr ? argsStr.split(/\s+/).filter(Boolean) : [];
    const genreTokens = [];

    for (const tok of tokens) {
      const low = tok.toLowerCase();
      if (["f", "film", "filme", "m", "movie"].includes(low)) {
        explicitType = "m";
      } else if (["s", "serie", "serien", "tv", "series"].includes(low)) {
        explicitType = "s";
      } else {
        genreTokens.push(low);
      }
    }

    const rawGenreInput = genreTokens.join(" ");
    if (!rawGenreInput) {
      const finalType = explicitType || "any";
      return {
        typeCode: finalType,
        genreId: "random_all",
        genreName: finalType === "m" ? "Zufälliger Film" : finalType === "s" ? "Zufällige Serie" : "Zufall (Film & Serie)"
      };
    }

    const resolved = resolveGenreByTerm(rawGenreInput, explicitType);
    if (resolved) return resolved;

    const fallbackType = explicitType || "any";
    return {
      typeCode: fallbackType,
      genreId: "random_all",
      genreName: fallbackType === "m" ? "Zufälliger Film" : fallbackType === "s" ? "Zufällige Serie" : "Zufall (Film & Serie)"
    };
  }

  async function fetchYouTubeTrailer(env, itemId, contentType, preloadedDetails = null) {
    if (preloadedDetails && preloadedDetails.trailerKey !== undefined) {
      return preloadedDetails.trailerKey;
    }
    const cached = getCachedTmdb(contentType === "movie" ? `movie_${itemId}` : `tv_${itemId}`);
    if (cached && cached.trailerKey !== undefined) return cached.trailerKey;
    if (!isRealTmdbId(itemId)) return null;

    const typePath = contentType === "movie" ? "movie" : "tv";
    // Ein einziger gebündelter TMDb-Call (de, en & sprachneutral) statt 2 sequentieller Calls!
    const urlAll = `https://api.themoviedb.org/3/${typePath}/${itemId}/videos?language=de-DE&include_video_language=de,en,null`;
    try {
      const data = await cachedExternalFetchJson(urlAll, {
        headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
      }, 3200, 14400);
      if (data) {
        const key = extractYoutubeTrailerFromVideos(data);
        if (key) return key;
      }
    } catch (e) {}
    return null;
  }

  // Hilfsfunktion: Lädt eine einzelne Roh-Suchseite von TMDB (mit Single-Flight-Dedup, verschlanktem Memory- & D1-Cache)
  async function fetchRawSearchMultiPage(env, effectiveQuery, includeAdult, pageNum) {
    const rawCacheKey = `search_v2_${effectiveQuery.toLowerCase()}_${includeAdult}_${pageNum}`;
    const cachedMem = getCachedTmdb(rawCacheKey);
    if (cachedMem) return cachedMem;
    return withTmdbRequestInflightDedup(env, rawCacheKey, async () => {
      let data = getCachedTmdb(rawCacheKey);
      if (!data) {
        data = await getSearchCacheFromD1(env, rawCacheKey);
        if (data) setCachedTmdb(rawCacheKey, data);
      }
      if (!data) {
        const url = `https://api.themoviedb.org/3/search/multi?query=${encodeURIComponent(effectiveQuery)}&language=de-DE&include_adult=${includeAdult}&page=${pageNum}`;
        const rawJson = await cachedExternalFetchJson(url, {
          headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` },
        }, 5500, 1800);
        if (!rawJson) return null;
        const slimResults = (rawJson?.results || [])
          .filter(it => it && (it.media_type === "movie" || it.media_type === "tv"))
          .map(it => slimTmdbMediaCardForCache(it, it.media_type))
          .filter(Boolean);
        const slimPersons = (rawJson?.results || [])
          .filter(it => it && it.media_type === "person" && it.id && it.name)
          .sort((a, b) => ((b.profile_path ? 1 : 0) - (a.profile_path ? 1 : 0)) || ((b.popularity || 0) - (a.popularity || 0)))
          .slice(0, 5)
          .map(p => ({
            id: Number(p.id),
            name: String(p.name || "").trim(),
            profile_path: p.profile_path || "",
            known_for_department: p.known_for_department || "",
            popularity: Number(p.popularity || 0),
            known_for: Array.isArray(p.known_for)
              ? p.known_for
                  .map(k => (k && (k.title || k.name)) ? String(k.title || k.name).trim() : "")
                  .filter(Boolean)
                  .slice(0, 3)
              : []
          }));
        data = {
          page: Number(rawJson?.page || pageNum),
          total_pages: Number(rawJson?.total_pages || 1),
          total_results: Number(rawJson?.total_results || slimResults.length),
          results: slimResults,
          persons: slimPersons
        };
        setCachedTmdb(rawCacheKey, data);
        // Nur echte Medien- oder Personen-Treffer in D1 speichern – leere Tippfehler-Suchen bleiben rein im Isolate-RAM!
        if (slimResults.length > 0 || slimPersons.length > 0) {
          scheduleBackgroundWork(() => saveSearchCacheToD1(env, rawCacheKey, effectiveQuery, pageNum, data));
        }
      }
      return data;
    });
  }

  // Erkennt ein Jahr in Klammern (z.B. "Dune (2021)", "1917 (2019)", "(2024)") als Jahresfilter und trennt es vom Suchtitel.
  // Unterstützt Ausnahmen: Wenn ein Jahr in Klammern tatsächlich Teil des Titels ist (0 Treffer mit Jahresfilter), greift automatisch der Volltext-Fallback.
  function parseSearchQueryYearAndTitle(rawInput) {
    const raw = String(rawInput || "").trim();
    const pureYearMatch = raw.match(/^\(\s*(19\d{2}|20[0-3]\d)\s*\)$/);
    if (pureYearMatch) {
      return {
        cleanTitle: "",
        filterYear: parseInt(pureYearMatch[1], 10),
        rawQuery: raw,
        isYearOnly: true
      };
    }
    const parenYearRegex = /\(\s*(19\d{2}|20[0-3]\d)\s*\)/g;
    let match;
    let lastMatch = null;
    while ((match = parenYearRegex.exec(raw)) !== null) {
      lastMatch = match;
    }
    if (lastMatch) {
      const extractedYear = parseInt(lastMatch[1], 10);
      const stripped = (raw.slice(0, lastMatch.index) + " " + raw.slice(lastMatch.index + lastMatch[0].length))
        .replace(/\s+/g, " ")
        .trim();
      if (stripped.length > 0) {
        return {
          cleanTitle: stripped,
          filterYear: extractedYear,
          rawQuery: raw,
          isYearOnly: false
        };
      }
    }
    return {
      cleanTitle: raw,
      filterYear: null,
      rawQuery: raw,
      isYearOnly: false
    };
  }

  // Suche mit Paginierung, bis zu 5-Seiten Voraus-Bündelung bei aktiven Filtern, dynamischer Seitenzahl-Anpassung,
  // Synonym-Umschreibung, Sortierung (Beliebtheit ▲/▼, Bewertung ▲/▼, Jahr ▲/▼) & Live-Filterung (inkl. temporärem Filter-Bypass)
  async function searchTMDBPage(env, query, userSettings, page = 1, sortBy = "pop_desc", ignoreFilters = false) {
    const isFilterOn = !ignoreFilters && (userSettings.filtersActive !== false);
    const includeAdult = isFilterOn && (userSettings.excludedFsk || []).includes("FSK 18") ? "false" : "true";

    const parsedYearQuery = parseSearchQueryYearAndTitle(query);
    const baseQueryForSynonyms = parsedYearQuery.isYearOnly ? String(parsedYearQuery.filterYear) : (parsedYearQuery.cleanTitle || query);
    const rewritten = rewriteQueryWithSynonyms(baseQueryForSynonyms);
    const effectiveQuery = rewritten.query || baseQueryForSynonyms;
    const explicitFilterYear = parsedYearQuery.filterYear;

    const pageNum = Math.min(Math.max(1, page), 500);

    const hasIncGenres = isFilterOn && Array.isArray(userSettings.includedGenres) && userSettings.includedGenres.length > 0;
    const hasExcGenres = isFilterOn && Array.isArray(userSettings.excludedGenres) && userSettings.excludedGenres.length > 0;
    const hasIncEras = isFilterOn && Array.isArray(userSettings.includedEras) && userSettings.includedEras.length > 0;
    const hasExcEras = isFilterOn && Array.isArray(userSettings.excludedEras) && userSettings.excludedEras.length > 0;
    const hasFskFilters = isFilterOn && (
      (Array.isArray(userSettings.excludedFsk) && userSettings.excludedFsk.length > 0) ||
      (Array.isArray(userSettings.includedFsk) && userSettings.includedFsk.length > 0)
    );
    const hasStudioFilters = isFilterOn && (
      (Array.isArray(userSettings.includedStudios) && userSettings.includedStudios.length > 0) ||
      (Array.isArray(userSettings.excludedStudios) && userSettings.excludedStudios.length > 0)
    );
    const hasPlatformFilters = isFilterOn && (
      (Array.isArray(userSettings.includedPlatforms) && userSettings.includedPlatforms.length > 0) ||
      (Array.isArray(userSettings.excludedPlatforms) && userSettings.excludedPlatforms.length > 0)
    );
    const anyStrictFilterActive = Boolean(explicitFilterYear) || hasIncGenres || hasExcGenres || hasIncEras || hasExcEras || hasFskFilters || hasStudioFilters || hasPlatformFilters;

    const filterSyncPass = (rawList, enforceExplicitYear = true) => {
      const showUnreleased = Boolean(userSettings && userSettings.showUnreleased);
      let list = rawList.slice();

      if (!ignoreFilters && !showUnreleased && (!explicitFilterYear || explicitFilterYear <= new Date().getFullYear())) {
        list = list.filter(item => isItemReleased(item));
      }

      if (enforceExplicitYear && explicitFilterYear) {
        list = list.filter(item => {
          const rawDate = item.release_date || item.first_air_date || "";
          const itemYear = parseInt(rawDate.split("-")[0], 10);
          return itemYear === explicitFilterYear;
        });
      }

      if (hasIncGenres) {
        const incMovieIds = resolveGenreIdsFromNames(userSettings.includedGenres, "m", false);
        const incSeriesIds = resolveGenreIdsFromNames(userSettings.includedGenres, "s", false);
        if (incMovieIds.size > 0 || incSeriesIds.size > 0) {
          list = list.filter(item => {
            const isItemTv = item.media_type === "tv" || (!item.title && Boolean(item.name));
            const targetSet = isItemTv ? incSeriesIds : incMovieIds;
            if (targetSet.size === 0) return false;
            const gIds = item.genre_ids || [];
            return gIds.some(id => targetSet.has(Number(id)));
          });
        }
      }

      if (hasExcGenres) {
        const incMovieIds = hasIncGenres ? resolveGenreIdsFromNames(userSettings.includedGenres, "m", false) : new Set();
        const incSeriesIds = hasIncGenres ? resolveGenreIdsFromNames(userSettings.includedGenres, "s", false) : new Set();
        const excMovieIds = resolveGenreIdsFromNames(userSettings.excludedGenres, "m", true);
        const excSeriesIds = resolveGenreIdsFromNames(userSettings.excludedGenres, "s", true);
        for (const id of incMovieIds) excMovieIds.delete(id);
        for (const id of incSeriesIds) excSeriesIds.delete(id);
        if (excMovieIds.size > 0 || excSeriesIds.size > 0) {
          list = list.filter(item => {
            const isItemTv = item.media_type === "tv" || (!item.title && Boolean(item.name));
            const targetSet = isItemTv ? excSeriesIds : excMovieIds;
            if (targetSet.size === 0) return true;
            const gIds = item.genre_ids || [];
            return !gIds.some(id => targetSet.has(Number(id)));
          });
        }
      }

      if (!explicitFilterYear && (hasIncEras || hasExcEras)) {
        list = list.filter(item => {
          const rawDate = item.release_date || item.first_air_date || "";
          const itemYear = parseInt(rawDate.split("-")[0], 10);
          if (!itemYear) return true;
          if (hasIncEras) {
            const isInc = userSettings.includedEras.some(eraId => {
              const era = ERA_OPTIONS.find(e => e.id === eraId);
              return era ? (itemYear >= era.min && itemYear <= era.max) : false;
            });
            if (!isInc) return false;
          }
          if (hasExcEras) {
            const isEraExcluded = userSettings.excludedEras.some(eraId => {
              const era = ERA_OPTIONS.find(e => e.id === eraId);
              if (!era) return false;
              return itemYear >= era.min && itemYear <= era.max;
            });
            if (isEraExcluded) return false;
          }
          return true;
        });
      }
      return list;
    };

    try {
      // Spezialfall 1: Suche besteht nur aus "(YYYY)" -> Direkt alle Filme & Serien dieses Erscheinungsjahres laden!
      if (parsedYearQuery.isYearOnly && explicitFilterYear) {
        const [yrMovies, yrSeries] = await Promise.all([
          fetchYearBrowsePage(env, "m", explicitFilterYear, "pop", pageNum).catch(() => null),
          fetchYearBrowsePage(env, "s", explicitFilterYear, "pop", pageNum).catch(() => null)
        ]);
        const combinedRaw = [
          ...((yrMovies && yrMovies.results) || []),
          ...((yrSeries && yrSeries.results) || [])
        ];
        const rawTotalPages = Math.min(500, Math.max(yrMovies?.total_pages || 1, yrSeries?.total_pages || 1));
        const rawTotalResults = (yrMovies?.total_results || 0) + (yrSeries?.total_results || 0);
        let results = filterSyncPass(combinedRaw, true);
        results.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
        return {
          results: results.slice(0, 10),
          allFilteredResults: results,
          total_pages: rawTotalPages,
          total_results: Math.max(results.length, rawTotalResults),
          current_page: pageNum,
          movieCount: results.filter(i => i.media_type === "movie").length,
          seriesCount: results.filter(i => i.media_type === "tv").length,
          rewrittenTo: `Erscheinungsjahr ${explicitFilterYear}`,
          filteredOutBySettings: false,
          rawUnfilteredCount: combinedRaw.length
        };
      }

      let data = await fetchRawSearchMultiPage(env, effectiveQuery, includeAdult, pageNum);
      if (!data) return null;

      let rawTotalPages = Math.min(data.total_pages || 1, 500);
      let rawMediaResults = (data.results || []).filter(i => i.media_type === "movie" || i.media_type === "tv");
      const personMatches = Array.isArray(data.persons)
        ? data.persons.filter(p => p && p.id && p.name).slice(0, 4)
        : [];
      for (const pm of personMatches) {
        memoryFallback.set(`person_name_${pm.id}`, pm.name);
      }
      let results = filterSyncPass(rawMediaResults, true);
      let lastScannedPage = pageNum;

      // Free-Plan-sichere Multi-Page-Bündelung (max. 2 Extra-Seiten statt 5, nur wenn < 10 Treffer & Budget vorhanden!)
      const needsDeepParallelScan = (!ignoreFilters || explicitFilterYear) && results.length < 10 && (
        hasPlatformFilters ||
        hasStudioFilters ||
        hasFskFilters ||
        anyStrictFilterActive
      );
      if (needsDeepParallelScan && pageNum < rawTotalPages && hasSubrequestBudget(26)) {
        const extraPages = [];
        for (let p = pageNum + 1; p <= Math.min(rawTotalPages, pageNum + 2); p++) {
          extraPages.push(p);
        }
        if (extraPages.length > 0) {
          const extraDataList = await Promise.all(
            extraPages.map(p => fetchRawSearchMultiPage(env, effectiveQuery, includeAdult, p).catch(() => null))
          );
          const seenKeys = new Set(rawMediaResults.map(i => `${i.media_type}_${i.id}`));
          for (let idx = 0; idx < extraDataList.length; idx++) {
            const exData = extraDataList[idx];
            if (!exData || !Array.isArray(exData.results)) continue;
            lastScannedPage = extraPages[idx];
            const exMedia = exData.results.filter(i => (i.media_type === "movie" || i.media_type === "tv") && !seenKeys.has(`${i.media_type}_${i.id}`));
            exMedia.forEach(i => seenKeys.add(`${i.media_type}_${i.id}`));
            rawMediaResults.push(...exMedia);
            const exFiltered = filterSyncPass(exMedia, true);
            results.push(...exFiltered);
          }
        }
      }

      // Spezialfall 2 (Ausnahme-Lösung): Jahr in Klammern "(YYYY)" ist Teil des echten Filmtitels (0 Treffer mit Jahresfilter)
      // -> Automatischer Fallback auf die wörtliche Suche inkl. Klammern ohne Jahreszwang!
      if (explicitFilterYear && results.length === 0 && pageNum === 1 && hasSubrequestBudget(28)) {
        const literalData = await fetchRawSearchMultiPage(env, parsedYearQuery.rawQuery, includeAdult, 1).catch(() => null);
        const literalMedia = (literalData?.results || []).filter(i => i.media_type === "movie" || i.media_type === "tv");
        const fallbackPool = literalMedia.length > 0 ? literalMedia : rawMediaResults;
        const fallbackFiltered = filterSyncPass(fallbackPool, false);
        if (fallbackFiltered.length > 0) {
          results = fallbackFiltered;
          rawMediaResults = fallbackPool;
          rawTotalPages = Math.min(literalData?.total_pages || 1, 500);
        }
      }

      // Spezialfall 3: Schreibfehler-Korrektur (0 Treffer auf Seite 1, z. B. "vin" -> "von", "harrz poter")
      let typoCorrectedFrom = null;
      let finalEffectiveQuery = effectiveQuery;
      if (
        results.length === 0 &&
        rawMediaResults.length === 0 &&
        personMatches.length === 0 &&
        pageNum === 1 &&
        typeof suggestBotSearchTypoCorrection === "function" &&
        hasSubrequestBudget(28)
      ) {
        const typoCandidate = suggestBotSearchTypoCorrection(effectiveQuery);
        if (typoCandidate && typoCandidate.toLowerCase() !== effectiveQuery.toLowerCase()) {
          const typoData = await fetchRawSearchMultiPage(env, typoCandidate, includeAdult, 1).catch(() => null);
          const typoMedia = (typoData?.results || []).filter(i => i.media_type === "movie" || i.media_type === "tv");
          if (typoMedia.length > 0) {
            const typoFiltered = filterSyncPass(typoMedia, true);
            if (typoFiltered.length > 0 || typoMedia.length > 0) {
              typoCorrectedFrom = rawQuery.trim();
              finalEffectiveQuery = typoCandidate;
              rawMediaResults = typoMedia;
              results = typoFiltered;
              rawTotalPages = Math.min(typoData?.total_pages || 1, 500);
            }
          }
        }
      }

      const rawUnfilteredCount = rawMediaResults.length;

      // D1-Batch-First Detail-Abgleich für FSK, Filmstudios & Streaming-Anbieter (1 D1-Batch + max. 6 uncached TMDb-Calls!)
      if ((hasFskFilters || hasStudioFilters || hasPlatformFilters) && results.length > 0 && env) {
        const candidateSlice = results.slice(0, 24);
        const d1MetaBatch = typeof getMediaMetaBatchFromD1 === "function"
          ? await getMediaMetaBatchFromD1(env, candidateSlice, "m").catch(() => new Map())
          : new Map();
        let tmdbFallbackCount = 0;
        const enriched = await Promise.all(
          candidateSlice.map(async (item) => {
            const isTv = item.media_type === "tv";
            const batchKey = `${isTv ? "s" : "m"}_${Number(item.id)}`;
            let details = d1MetaBatch.get(batchKey) || null;
            if (!details && tmdbFallbackCount < 6 && hasSubrequestBudget(30)) {
              tmdbFallbackCount++;
              details = isTv
                ? await fetchSeriesDetails(env, item.id)
                : await fetchMovieDetails(env, item.id);
            }
            return details
              ? {
                  ...item,
                  fsk: details.fsk || item.fsk,
                  studios: details.studios,
                  studiosList: details.studiosList,
                  providers: details.providers,
                  allProviders: details.allProviders,
                  providerIds: details.providerIds
                }
              : item;
          })
        );
        results = enriched.filter(item => {
          if (hasFskFilters && item.fsk && userSettings.excludedFsk.includes(item.fsk)) return false;
          if ((hasStudioFilters || hasPlatformFilters) && !matchesStudioAndPlatformFilter(item, userSettings)) return false;
          return true;
        });
      }

      const filteredOutBySettings = isFilterOn && rawUnfilteredCount > 0 && results.length === 0;

      // Sortierung anwenden (Beliebtheit ▲/▼, Bewertung ▲/▼, Erscheinungsjahr ▲/▼)
      results = results.slice().sort((a, b) => {
        if (sortBy === "pop_asc") {
          return (a.popularity || 0) - (b.popularity || 0);
        }
        if (sortBy === "rating_desc") {
          return (b.vote_average || 0) - (a.vote_average || 0);
        }
        if (sortBy === "rating_asc") {
          return (a.vote_average || 0) - (b.vote_average || 0);
        }
        if (sortBy === "year_desc") {
          const ya = parseInt((a.release_date || a.first_air_date || "").split("-")[0], 10) || 0;
          const yb = parseInt((b.release_date || b.first_air_date || "").split("-")[0], 10) || 0;
          return yb - ya;
        }
        if (sortBy === "year_asc") {
          const ya = parseInt((a.release_date || a.first_air_date || "").split("-")[0], 10) || 9999;
          const yb = parseInt((b.release_date || b.first_air_date || "").split("-")[0], 10) || 9999;
          return ya - yb;
        }
        return (b.popularity || 0) - (a.popularity || 0);
      });

      const movieCount = results.filter(i => i.media_type === "movie").length;
      const seriesCount = results.filter(i => i.media_type === "tv").length;
      const totalFilteredOnPage = results.length;

      // Dynamische Anpassung der Gesamt-Seitenzahl nach dem Filtern
      const hitRatio = rawUnfilteredCount > 0 ? (totalFilteredOnPage / rawUnfilteredCount) : 1;
      let effectiveTotalPages = rawTotalPages;
      if (anyStrictFilterActive && hitRatio < 0.85) {
        effectiveTotalPages = Math.max(
          totalFilteredOnPage > 0 ? pageNum : Math.max(1, pageNum - 1),
          Math.min(rawTotalPages, Math.ceil(rawTotalPages * Math.max(0.05, hitRatio)))
        );
        if (lastScannedPage >= rawTotalPages && totalFilteredOnPage <= 10) {
          effectiveTotalPages = totalFilteredOnPage > 0 ? pageNum : Math.max(1, pageNum - 1);
        }
      }
      const totalResults = anyStrictFilterActive
        ? Math.max(totalFilteredOnPage, Math.round((data.total_results || totalFilteredOnPage) * hitRatio))
        : (data.total_results && data.total_pages > 1 ? data.total_results : totalFilteredOnPage);

      return {
        results: results.slice(0, 10),
        allFilteredResults: results,
        personMatches,
        total_pages: Math.max(1, effectiveTotalPages),
        current_page: pageNum,
        total_results: totalResults,
        page_total: totalFilteredOnPage,
        movie_count: movieCount,
        series_count: seriesCount,
        rewrittenFrom: typoCorrectedFrom || rewritten.rewrittenFrom,
        effectiveQuery: finalEffectiveQuery,
        filteredOutBySettings,
        rawUnfilteredCount,
        ignoreFilters: Boolean(ignoreFilters)
      };
    } catch (e) {
      return null;
    }
  }
