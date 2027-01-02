      function renderOrPatchDetailStageClient(type, id, d, forceSeasonNum = null, autoOpenTrailer = false, isDeltaHydration = false) {
        const v1CatalogHit = typeof window.lookupTelePortV1CatalogEntryClient === "function"
          ? window.lookupTelePortV1CatalogEntryClient(type, d?.id || id)
          : (window.TelePortCatalog && typeof window.TelePortCatalog.getCatalogItem === "function"
              ? (() => {
                  const mid = (type === "s" ? "tv_" : "m_") + (d?.id || id);
                  const ent = window.TelePortCatalog.getCatalogItem(mid) || (type === "s" ? window.TelePortCatalog.getCatalogItem("s_" + (d?.id || id)) : null);
                  return ent ? { entry: ent, mediaId: String(ent.media_id || mid) } : null;
                })()
              : null);
        if (v1CatalogHit && d) {
          d._tpV1MediaId = v1CatalogHit.mediaId;
          const v1Meta = (v1CatalogHit.entry && v1CatalogHit.entry.meta && typeof v1CatalogHit.entry.meta === "object")
            ? v1CatalogHit.entry.meta
            : {};
          // Sofort Poster & Backcover aus TelePortCatalog.getCatalogItem(...) übernehmen (inkl. Feld-Fallbacks)
          const v1PosterRaw = typeof pickTmdbPosterRawClient === "function"
            ? (pickTmdbPosterRawClient(v1Meta) || pickTmdbPosterRawClient(v1CatalogHit.entry))
            : (v1Meta.poster_path || v1Meta.poster || v1Meta.poster_url || v1CatalogHit.entry?.poster_path || "");
          const v1BackdropRaw = typeof pickTmdbBackdropRawClient === "function"
            ? (pickTmdbBackdropRawClient(v1Meta) || pickTmdbBackdropRawClient(v1CatalogHit.entry))
            : (v1Meta.backdrop_path || v1Meta.backdrop || v1Meta.backdrop_url || v1CatalogHit.entry?.backdrop_path || "");
          if (!resolveTmdbImageUrl(typeof pickTmdbPosterRawClient === "function" ? pickTmdbPosterRawClient(d) : d.poster_path, "w500") && v1PosterRaw) {
            d.poster_path = v1PosterRaw;
          }
          if (!resolveTmdbImageUrl(typeof pickTmdbBackdropRawClient === "function" ? pickTmdbBackdropRawClient(d) : d.backdrop_path, "w780") && v1BackdropRaw) {
            d.backdrop_path = v1BackdropRaw;
          }
          if (v1Meta.episodes_index && typeof v1Meta.episodes_index === "object") {
            d.episodes_index = v1Meta.episodes_index;
          }
          if (type === "m" && (!Array.isArray(d.files) || d.files.length === 0)) {
            const v1Qual = d.vipQuality || (Array.isArray(v1CatalogHit.entry?.quality_badges) && v1CatalogHit.entry.quality_badges[0]) || "1080p";
            d.files = [{
              telegram_file_id: "tpv1:" + v1CatalogHit.mediaId,
              quality: v1Qual,
              codec: "E2E",
              tags: "TelePort V1 Direkt-Stream",
              versionLabel: "TelePort V1 Direkt-Stream",
              _isTelePortV1Synthetic: true,
              _tpV1MediaId: v1CatalogHit.mediaId
            }];
          } else if (type === "s") {
            const indexedSeasons = extractSeasonsFromEpisodesIndexClient(v1Meta.episodes_index || d.episodes_index);
            if (indexedSeasons.length > 0) {
              const mergedSeasonSet = new Set([...(Array.isArray(d.seasons) ? d.seasons.map(Number) : []), ...indexedSeasons]);
              d.seasons = Array.from(mergedSeasonSet).filter(n => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
              if (!d.firstVipSeason || !mergedSeasonSet.has(Number(d.firstVipSeason))) {
                d.firstVipSeason = indexedSeasons[0];
              }
            } else {
              if (!Array.isArray(d.seasons) || d.seasons.length === 0) {
                d.seasons = [1];
              }
              if (!d.firstVipSeason) {
                d.firstVipSeason = d.seasons[0] || 1;
              }
            }
          }
        }
        const vipAllowed = (typeof canCurrentUserRequestBotStreamClient === "function" ? canCurrentUserRequestBotStreamClient() : isCurrentUserVip()) || Boolean(v1CatalogHit);
        const isSeedOnly = Boolean(d._isSeedStageOnly);
        const detailKey = type + "_" + (d.id || id);

        if (document.body) {
          document.body.classList.add("modal-open-pause-hero");
          if (!isDeltaHydration) {
            document.body.classList.remove("detail-scrolled");
          }
        }
        const topSearchInp = document.getElementById("searchInput");
        if (topSearchInp && state.searchQuery && !topSearchInp.value) {
          topSearchInp.value = state.searchQuery;
          updateSearchClearBtnVisibility();
        }

        const m = document.getElementById("modalRoot");
        if (!m) return;
        const tr = d.trailers || null;
        const isTvModeNow = typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient();
        const isLitePerfNow = Boolean(isTvModeNow || (document.body && document.body.getAttribute("data-perf") === "lite"));
        const isCompactDetailNow = isLitePerfNow || ((typeof window !== "undefined" ? (window.innerWidth || 1024) : 1024) <= 640);
        const rawDetailPoster = typeof pickTmdbPosterRawClient === "function" ? pickTmdbPosterRawClient(d) : (d.poster_path || d.poster || d.poster_url || d.external_poster_url || "");
        const rawDetailBackdrop = typeof pickTmdbBackdropRawClient === "function" ? pickTmdbBackdropRawClient(d) : (d.backdrop_path || d.backdrop || d.backdrop_url || "");
        const posterOrig = resolveTmdbImageUrl(rawDetailPoster, "original");
        const posterW780 = resolveTmdbImageUrl(rawDetailPoster, isLitePerfNow ? "w342" : "w500");
        const useTvGridPosterSz = Boolean(isTvModeNow && typeof uiScale !== "undefined" && uiScale && Number(uiScale.cover || 100) <= 135);
        const posterThumb = resolveTmdbImageUrl(rawDetailPoster, useTvGridPosterSz ? "w185" : "w342");
        if (posterThumb && !isSeedOnly) {
          syncCardPosterInDom(type, d.id || id, posterThumb, false);
        }
        const backdropOrig = resolveTmdbImageUrl(rawDetailBackdrop, "original");
        const realBackdropUrl = resolveTmdbImageUrl(rawDetailBackdrop, isCompactDetailNow ? "w780" : "w1280");
        const hasRealBackdrop = Boolean(realBackdropUrl);
        const backdropW1280 = realBackdropUrl || posterW780 || posterOrig;
        const portraitBg = posterW780 || realBackdropUrl || posterOrig;
        const isZeroWorkerNow = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (!isSeedOnly && !isZeroWorkerNow && typeof requestServerCoverHealClient === "function") {
          const stageBgProbeUrl = backdropW1280 || portraitBg;
          const applyDetailStageHealedBg = (healedUrl, isConfirmedBackdrop = false) => {
            if (!healedUrl) return;
            const safeCss = typeof toSafeCssUrlTokenClient === "function" ? toSafeCssUrlTokenClient(healedUrl) : healedUrl;
            if (!safeCss) return;
            const liveStage = document.getElementById("detailHeroStageEl");
            if (liveStage && liveStage.isConnected && liveStage.getAttribute("data-detail-key") === detailKey) {
              liveStage.style.setProperty("--hero-bg-landscape", "url('" + safeCss + "')");
              if (!isConfirmedBackdrop) {
                liveStage.style.setProperty("--hero-bg-portrait", "url('" + safeCss + "')");
                liveStage.setAttribute("data-has-backdrop", "");
                liveStage.classList.add("is-poster-blur-backdrop");
              } else {
                liveStage.setAttribute("data-has-backdrop", "1");
                liveStage.classList.remove("is-poster-blur-backdrop");
              }
              if (!isLitePerfNow && typeof applyDynamicHeroAmbilightClient === "function") applyDynamicHeroAmbilightClient(healedUrl);
            }
          };
          if (!stageBgProbeUrl) {
            requestServerCoverHealClient(type, d.id || id, {
              title: d.title || "",
              year: d.year && d.year !== "K.A." ? String(d.year).slice(0, 4) : "",
              size: "w780",
              brokenUrl: ""
            }).then(applyDetailStageHealedBg);
          } else if (!(isLitePerfNow && hasRealBackdrop && String(stageBgProbeUrl).startsWith("https://image.tmdb.org/"))) {
            const detailBgProbe = new Image();
            detailBgProbe.decoding = "async";
            detailBgProbe.referrerPolicy = "no-referrer";
            detailBgProbe.onerror = () => {
              const runServerDetailHeal = () => {
                requestServerCoverHealClient(type, d.id || id, {
                  title: d.title || "",
                  year: d.year && d.year !== "K.A." ? String(d.year).slice(0, 4) : "",
                  size: "w780",
                  brokenUrl: stageBgProbeUrl
                }).then(applyDetailStageHealedBg);
              };
              if (portraitBg && portraitBg !== stageBgProbeUrl) {
                const localPosterProbe = new Image();
                localPosterProbe.decoding = "async";
                localPosterProbe.referrerPolicy = "no-referrer";
                localPosterProbe.onload = () => applyDetailStageHealedBg(portraitBg);
                localPosterProbe.onerror = runServerDetailHeal;
                localPosterProbe.src = portraitBg;
                return;
              }
              runServerDetailHeal();
            };
            detailBgProbe.src = stageBgProbeUrl;
          }
        }
        const ytSearchQuery = encodeURIComponent((d.title || "") + " " + (d.year && d.year !== "K.A." ? d.year : "") + " Trailer Deutsch");
        const ytSearchUrl = "https://www.youtube.com/results?search_query=" + ytSearchQuery;

        const genresListClean = (d.genres && d.genres !== "Keine Angabe")
          ? d.genres.split(",").map(g => g.trim()).filter(Boolean)
          : [];
        const directorsArr = Array.isArray(d.directorsList) && d.directorsList.length > 0
          ? d.directorsList
          : (d.directors && d.directors !== "Keine Angabe" ? d.directors.split(",").map(n => ({ name: n.trim(), id: null })).filter(x => x.name) : []);
        const castArr = Array.isArray(d.castList) && d.castList.length > 0
          ? d.castList
          : (d.casts && d.casts !== "Keine Angabe" ? d.casts.split(",").map(n => ({ name: n.trim(), id: null, character: "", profile_path: "" })).filter(x => x.name) : []);
        const studiosArr = Array.isArray(d.studiosList) && d.studiosList.length > 0
          ? d.studiosList
          : (d.studios && d.studios !== "Keine Angabe" ? d.studios.split(",").map(s => ({ name: s.trim(), id: null })).filter(x => x.name) : []);
        const dedupedProvidersList = cleanAndDedupeProvidersClient(d.providers);

        const hasValidYear = Boolean(d.year && d.year !== "K.A.");
        const fskClean = String(d.fsk || "").trim();
        const fskFilterTarget = FSK_OPTIONS_CLIENT.find(fo => fskClean.includes(fo)) || "FSK Keine Angabe";
        const fskDisplayLabel = typeof formatFskDisplayLabelClient === "function"
          ? formatFskDisplayLabelClient(fskFilterTarget)
          : (fskFilterTarget === "FSK Keine Angabe" ? "FSK ?" : fskFilterTarget);
        const hasValidFsk = Boolean(fskFilterTarget);
        const prevAdj = getAdjacentDetailItem(-1);
        const nextAdj = getAdjacentDetailItem(1);
        const backBtnLabel = getDetailBackButtonLabelClient(type);

        const topBackBtn = document.getElementById("topBarBackBtn");
        const topBackLbl = document.getElementById("topBarBackBtnLabel");
        if (topBackLbl) topBackLbl.textContent = backBtnLabel.replace(/^←\\s*/, "");
        if (topBackBtn) topBackBtn.title = backBtnLabel + " (Esc / B / ○)";
        const topPrevBtn = document.getElementById("modalAdjPrevBtn");
        const topNextBtn = document.getElementById("modalAdjNextBtn");
        if (topPrevBtn) {
          topPrevBtn.disabled = !prevAdj;
          topPrevBtn.style.opacity = prevAdj ? "1" : "0.35";
          topPrevBtn.title = prevAdj ? ("Vorheriger Titel: " + prevAdj.title + " (L1 / LB)") : "Kein vorheriger Titel";
        }
        if (topNextBtn) {
          topNextBtn.disabled = !nextAdj;
          topNextBtn.style.opacity = nextAdj ? "1" : "0.35";
          topNextBtn.title = nextAdj ? ("Nächster Titel: " + nextAdj.title + " (R1 / RB)") : "Kein nächster Titel";
        }

        if (d.logo_path && typeof clientClearLogoCache !== "undefined") {
          clientClearLogoCache.set(detailKey, d.logo_path);
        }
        const activeLogoPath = d.logo_path || (typeof clientClearLogoCache !== "undefined" ? (clientClearLogoCache.get(detailKey) || "") : "");

        const returnChipHtml = (state.lastClosedDetailItem && String(state.lastClosedDetailItem.id) !== String(d.id || id))
          ? ('<button type="button" class="return-last-detail-chip" onclick="reopenLastClosedDetailItemClient()" title="Zurück zum vorherigen Titel: ' + esc(state.lastClosedDetailItem.title || "Titel") + '">↩ ' + esc(String(state.lastClosedDetailItem.title || "Zurück").slice(0, 26)) + '</button>')
          : "";
        const mutedActiveFiltersHtml = buildMutedActiveFiltersForDetailHtml();
        const kickerRowHtml = [
          '<span class="hero-badge ' + (type === "s" ? "series" : "movie") + '">' + (type === "s" ? uiIcoClient("tv", "ui-ico-xs") + '<span>SERIE</span>' : uiIcoClient("film", "ui-ico-xs") + '<span>FILM</span>') + '</span>',
          state.openedFromRandom ? '<span class="hero-badge" style="background:rgba(56,189,248,0.18);color:#e0f2fe;border:1px solid rgba(56,189,248,0.45)">' + uiIcoClient("sparkles", "ui-ico-xs") + '<span>ZUFALLS-TIPP</span></span>' : "",
          d.collection ? (
            '<button type="button" class="detail-kicker-link" onclick="scrollToDetailBelowFoldClient(event,\\'detailCollectionSectionWrap\\')" title="Zur Filmreihe springen: ' + esc(d.collection.name) + '">' +
              uiIcoClient("film", "ui-ico-xs") + '<span>' + esc(d.collection.name) + '</span>' +
            '</button>'
          ) : "",
          d.universe ? (
            '<button type="button" class="detail-kicker-link" onclick="saveLastClosedDetailItemClient();closeDetailModalForViewNavigationClient();openUniverseView(\\'' + escJs(d.universe.id) + '\\')" title="Universum öffnen: ' + esc(d.universe.name) + '">' +
              uiIcoClient("globe", "ui-ico-xs") + '<span>' + esc(d.universe.name) + '</span>' +
            '</button>'
          ) : "",
          returnChipHtml
        ].filter(Boolean).join("");

        const cleanStatusLabel = (type === "s" && d.statusText && d.statusText !== "Unbekannt")
          ? String(d.statusText).replace(/^[🔴🟢🟡⚪]\\s*/, "").trim()
          : "";
        const fskTierMatch = String(fskFilterTarget || "").match(/\\b(0|6|12|16|18)\\b/);
        const fskTierClass = fskTierMatch ? ("fsk-tier-" + fskTierMatch[1]) : "fsk-tier-unknown";
        const heroStyleGenresHtml = genresListClean.length > 0
          ? ('<span class="hero-meta-sep">·</span><span class="hero-meta-genres">' +
              genresListClean.slice(0, 3).map((gName, idx, arr) =>
                '<span class="hero-meta-genre" tabindex="0" role="button" onclick="filterByCategoryFromModal(\\'genre\\',\\'' + escJs(gName) + '\\')" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();filterByCategoryFromModal(\\'genre\\',\\'' + escJs(gName) + '\\');}" title="Nach Genre filtern: ' + esc(gName) + '">' + esc(gName) + '</span>' +
                (idx < arr.length - 1 ? '<span>, </span>' : '')
              ).join("") +
            '</span>')
          : "";
        const unboxedMetaHtml = [
          (d.vote && d.vote !== "0.0") ? ('<span><span class="hero-meta-star">★</span> ' + esc(d.vote) + '</span>') : "",
          hasValidYear ? ('<span class="hero-meta-year" tabindex="0" role="button" onclick="searchByYearFromModal(\\'' + escJs(d.year) + '\\')" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();searchByYearFromModal(\\'' + escJs(d.year) + '\\');}" title="Alle Titel aus dem Jahr ' + esc(d.year) + '">' + esc(d.year) + '</span>') : "",
          (d.runtime && d.runtime !== "Keine Angabe") ? ('<span>' + esc(d.runtime) + '</span>') : "",
          (type === "s" && d.numberOfSeasons) ? ('<span>' + Number(d.numberOfSeasons) + (Number(d.numberOfSeasons) === 1 ? " Staffel" : " Staffeln") + '</span>') : "",
          hasValidFsk ? ('<span class="detail-meta-link detail-fsk-badge ' + fskTierClass + '" tabindex="0" role="button" onclick="filterByCategoryFromModal(\\'fsk\\',\\'' + escJs(fskFilterTarget) + '\\')" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();filterByCategoryFromModal(\\'fsk\\',\\'' + escJs(fskFilterTarget) + '\\');}" title="Nach ' + esc(fskDisplayLabel) + ' filtern">' + esc(fskDisplayLabel) + '</span>') : "",
          '<span class="hero-meta-hd" title="Im Katalog in HD verfügbar">HD</span>'
        ].filter(Boolean).join('<span class="hero-meta-sep">·</span>') + heroStyleGenresHtml;

        const buildPersonInitialsClient = (fullName) => {
          const parts = String(fullName || "").trim().split(/\\s+/).filter(Boolean);
          if (!parts.length) return "?";
          if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
          return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
        };
        const statusLower = cleanStatusLabel.toLowerCase();
        const statusToneClass = /(laufend|returning|airing|aktiv)/i.test(statusLower)
          ? "is-status-running"
          : (/(beendet|abgesetzt|ended|canceled|cancelled)/i.test(statusLower)
              ? "is-status-ended"
              : "is-status-planned");

        const factCellsArr = [];
        let interactiveCreditsCount = 0;

        if (directorsArr.length > 0) {
          const dirBtnsHtml = directorsArr.slice(0, 2).map(p => {
            interactiveCreditsCount++;
            const pPhoto = p.profile_path ? resolvePosterUrlClient(p.profile_path, "w185", "") : "";
            const pInitials = buildPersonInitialsClient(p.name);
            const avatarHtml = pPhoto
              ? ('<span class="detail-fact-avatar-wrap"><img class="detail-fact-avatar" src="' + esc(pPhoto) + '" width="22" height="22" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display=\\'none\\';if(this.nextElementSibling)this.nextElementSibling.style.display=\\'inline-flex\\';"><span class="detail-fact-avatar is-initials" style="display:none" aria-hidden="true">' + esc(pInitials) + '</span></span>')
              : ('<span class="detail-fact-avatar-wrap"><span class="detail-fact-avatar is-initials" aria-hidden="true">' + esc(pInitials) + '</span></span>');
            return '<button type="button" class="detail-credit-pill detail-fact-item is-director" data-focus-hint="Filmografie öffnen" onclick="openPersonSpotlightOverlayClient(' + (p.id ? Number(p.id) : 'null') + ',\\'' + escJs(p.name) + '\\',\\'Regie\\',\\'' + escJs(pPhoto) + '\\')" title="Spotlight & Filmografie von ' + esc(p.name) + ' öffnen">' + avatarHtml + '<span class="detail-fact-item-text">' + esc(p.name) + '</span></button>';
          }).join("");
          factCellsArr.push(
            '<div class="detail-fact-cell is-directors-cell">' +
              '<div class="detail-fact-label"><svg class="ui-ico ui-ico-xs" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/></svg><span>Regie</span></div>' +
              '<div class="detail-fact-values">' + dirBtnsHtml + '</div>' +
            '</div>'
          );
        }

        if (studiosArr.length > 0) {
          const studioBtnsHtml = studiosArr.slice(0, 3).map(sObj => {
            interactiveCreditsCount++;
            return '<button type="button" class="detail-credit-pill detail-fact-item" data-focus-hint="Studio filtern" onclick="filterOrSearchStudioFromModal(\\'' + escJs(sObj.name) + '\\',\\'' + escJs(sObj.id || "") + '\\')" title="Alle Titel von ' + esc(sObj.name) + '"><span class="detail-fact-item-text">' + esc(sObj.name) + '</span></button>';
          }).join("");
          factCellsArr.push(
            '<div class="detail-fact-cell">' +
              '<div class="detail-fact-label"><svg class="ui-ico ui-ico-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16M6 20V6l6-2v16M12 10h6v10M9 9h.01M9 13h.01M15 13h.01M15 17h.01"/></svg><span>Studio</span></div>' +
              '<div class="detail-fact-values">' + studioBtnsHtml + '</div>' +
            '</div>'
          );
        }

        if (d.country && d.country !== "k.A." && d.country !== "Keine Angabe") {
          interactiveCreditsCount++;
          factCellsArr.push(
            '<div class="detail-fact-cell">' +
              '<div class="detail-fact-label"><svg class="ui-ico ui-ico-xs" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg><span>Land</span></div>' +
              '<div class="detail-fact-values">' +
                '<button type="button" class="detail-credit-pill detail-fact-item" data-focus-hint="Nach Land suchen" onclick="saveLastClosedDetailItemClient();closeDetailModalForViewNavigationClient();runSearch(false,\\'' + escJs(d.country) + '\\')" title="Alle Titel aus ' + esc(d.country) + '"><span class="detail-fact-item-text">' + esc(d.country) + '</span></button>' +
              '</div>' +
            '</div>'
          );
        }

        if (cleanStatusLabel) {
          factCellsArr.push(
            '<div class="detail-fact-cell is-status-cell">' +
              '<div class="detail-fact-label"><svg class="ui-ico ui-ico-xs" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><span>Status</span></div>' +
              '<div class="detail-fact-values">' +
                '<span class="detail-credit-static detail-fact-status ' + statusToneClass + '">' + esc(cleanStatusLabel) + (d.numberOfEpisodes ? (' <span class="detail-fact-status-ep">· ' + Number(d.numberOfEpisodes) + ' Folgen</span>') : '') + '</span>' +
              '</div>' +
            '</div>'
          );
        }

        if (dedupedProvidersList.length > 0) {
          const provFilterBtnsHtml = dedupedProvidersList.slice(0, 4).map(pName => {
            interactiveCreditsCount++;
            return '<button type="button" class="detail-credit-pill detail-fact-item" data-focus-hint="Anbieter filtern" onclick="filterOrSearchProviderFromModal(\\'' + escJs(pName) + '\\')" title="Nach Streaming-Anbieter filtern: ' + esc(pName) + '"><span class="detail-fact-item-text">' + esc(pName) + '</span></button>';
          }).join("");
          factCellsArr.push(
            '<div class="detail-fact-cell is-streaming-cell">' +
              '<div class="detail-fact-label"><svg class="ui-ico ui-ico-xs" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M17 2l-5 5-5-5"/></svg><span>Streaming</span></div>' +
              '<div class="detail-fact-values">' + provFilterBtnsHtml + '</div>' +
            '</div>'
          );
        }

        const preferredPlatformsSet = new Set(
          (Array.isArray(state?.settings?.includedPlatforms) ? state.settings.includedPlatforms : [])
            .map(x => String(x || "").toLowerCase().trim())
            .filter(Boolean)
        );
        const buildClientSideProviderFallbackLists = (item) => {
          const cleanT = String(item?.title || item?.name || "").replace(/\\s*\\(\\d{4}\\)$/, "").trim();
          if (!cleanT) return { flat: [], paid: [] };
          const catalog = [
            { id: "netflix", shortLabel: "Netflix", border: "#e50914", ids: [8], match: ["netflix"], buildUrl: q => "https://www.netflix.com/search?q=" + encodeURIComponent(q) },
            { id: "disneyplus", shortLabel: "Disney+", border: "#38bdf8", ids: [337], match: ["disney plus", "disney+"], buildUrl: q => "https://www.disneyplus.com/de-de/browse/search?q=" + encodeURIComponent(q) },
            { id: "prime", shortLabel: "Prime Video", border: "#00a8e1", ids: [9, 119], match: ["amazon prime", "prime video", "amazon video"], buildUrl: q => "https://www.amazon.de/s?k=" + encodeURIComponent(q) + "&i=instant-video" },
            { id: "appletv", shortLabel: "Apple TV+", border: "#a1a1aa", ids: [350, 2], match: ["apple tv"], buildUrl: q => "https://tv.apple.com/de/search?term=" + encodeURIComponent(q) },
            { id: "wow", shortLabel: "WOW", border: "#10b981", ids: [30, 170, 130], match: ["wow", "sky"], buildUrl: q => "https://www.wowtv.de/suche?q=" + encodeURIComponent(q) },
            { id: "paramountplus", shortLabel: "Paramount+", border: "#3b82f6", ids: [531], match: ["paramount+"], buildUrl: q => "https://www.paramountplus.com/de/search/?q=" + encodeURIComponent(q) },
            { id: "crunchyroll", shortLabel: "Crunchyroll", border: "#f97316", ids: [283], match: ["crunchyroll"], buildUrl: q => "https://www.crunchyroll.com/de/search?q=" + encodeURIComponent(q) },
            { id: "rtlplus", shortLabel: "RTL+", border: "#ec4899", ids: [298], match: ["rtl+"], buildUrl: q => "https://plus.rtl.de/suche?term=" + encodeURIComponent(q) },
            { id: "joyn", shortLabel: "Joyn", border: "#a855f7", ids: [304, 421], match: ["joyn"], buildUrl: q => "https://www.joyn.de/suche?q=" + encodeURIComponent(q) },
            { id: "magentatv", shortLabel: "MagentaTV", border: "#e20074", ids: [178], match: ["magentatv", "magenta"], buildUrl: q => "https://web.magentatv.de/suche?q=" + encodeURIComponent(q) },
            { id: "ard_zdf", shortLabel: "Mediathek", border: "#60a5fa", ids: [219, 537], match: ["ard", "zdf"], buildUrl: q => "https://www.ardmediathek.de/suche/" + encodeURIComponent(q) },
            { id: "mubi", shortLabel: "MUBI", border: "#6366f1", ids: [11], match: ["mubi"], buildUrl: q => "https://mubi.com/de/search/films?query=" + encodeURIComponent(q) }
          ];
          const mon = item && item.providerMonetization && typeof item.providerMonetization === "object" ? item.providerMonetization : null;
          const flatIds = new Set(mon ? [...(mon.flatrate || []), ...(mon.free || []), ...(mon.ads || [])].map(Number) : []);
          const freeIds = new Set(mon ? [...(mon.free || []), ...(mon.ads || [])].map(Number) : []);
          const rentIds = new Set(mon ? (mon.rent || []).map(Number) : []);
          const buyIds = new Set(mon ? (mon.buy || []).map(Number) : []);
          const flatStr = String(item?.providers || "").toLowerCase();
          const paidStr = String(item?.paidOnlyProviders || "").toLowerCase();
          const flat = [];
          const paid = [];
          catalog.forEach(pl => {
            const hitFlat = (flatIds.size > 0 && pl.ids.some(id => flatIds.has(id))) || (flatStr && flatStr !== "keine angabe" && flatStr !== "derzeit keine flatrate bekannt" && pl.match.some(m => flatStr.includes(m)));
            if (hitFlat) {
              const isFree = freeIds.size > 0 && pl.ids.some(id => freeIds.has(id)) && !(mon && Array.isArray(mon.flatrate) && pl.ids.some(id => mon.flatrate.includes(id)));
              flat.push({ id: pl.id, shortLabel: pl.shortLabel, label: pl.shortLabel, border: pl.border, url: pl.buildUrl(cleanT), isFlatrate: true, isPaidOnly: false, badgeText: isFree ? "Gratis" : "Abo" });
              return;
            }
            const hitRent = rentIds.size > 0 && pl.ids.some(id => rentIds.has(id));
            const hitBuy = buyIds.size > 0 && pl.ids.some(id => buyIds.has(id));
            const hitPaidName = Boolean(paidStr && pl.match.some(m => paidStr.includes(m)));
            if (hitRent || hitBuy || hitPaidName) {
              const badge = hitRent && !hitBuy ? "Nur Leihen" : (!hitRent && hitBuy ? "Nur Kaufen" : "Nur Leihen/Kaufen");
              paid.push({ id: pl.id, shortLabel: pl.shortLabel, label: pl.shortLabel, border: "#f59e0b", url: pl.buildUrl(cleanT), isFlatrate: false, isPaidOnly: true, badgeText: badge });
            }
          });
          return { flat, paid };
        };
        const rawFlatButtons = (Array.isArray(d.providerButtons) && d.providerButtons.length > 0)
          ? d.providerButtons.filter(pb => pb && !pb.isPaidOnly)
          : buildClientSideProviderFallbackLists(d).flat;
        const rawPaidOnlyButtons = (Array.isArray(d.paidOnlyProviderButtons) && d.paidOnlyProviderButtons.length > 0)
          ? d.paidOnlyProviderButtons
          : ((Array.isArray(d.providerButtons) ? d.providerButtons.filter(pb => pb && pb.isPaidOnly) : []).concat(buildClientSideProviderFallbackLists(d).paid));
        const dedupeAndSortProviders = (list) => {
          const seen = new Set();
          return (list || []).filter(pb => {
            const k = String(pb?.id || pb?.shortLabel || pb?.url || "").toLowerCase();
            if (!k || seen.has(k)) return false;
            seen.add(k);
            return true;
          }).sort((a, b) => {
            const aPref = preferredPlatformsSet.has(String(a?.id || "").toLowerCase()) ? 1 : 0;
            const bPref = preferredPlatformsSet.has(String(b?.id || "").toLowerCase()) ? 1 : 0;
            return bPref - aPref;
          });
        };
        const sortedFlatButtons = dedupeAndSortProviders(rawFlatButtons).slice(0, 4);
        const flatButtonIdSet = new Set(sortedFlatButtons.map(pb => String(pb?.id || "").toLowerCase()));
        const sortedPaidOnlyButtons = dedupeAndSortProviders(rawPaidOnlyButtons)
          .filter(pb => !flatButtonIdSet.has(String(pb?.id || "").toLowerCase()))
          .slice(0, 3);

        const renderProviderLaunchPill = (pb, isPaidOnly) => {
          interactiveCreditsCount++;
          const cleanProviderName = String(pb.shortLabel || pb.label || pb.buttonText || "")
            .replace(/^[^A-Za-z0-9ÄÖÜäöüß]*In\\s+/i, "")
            .replace(/\\s+öffnen$/i, "")
            .replace(/\\s*\\([^)]*\\)$/, "")
            .trim() || "Anbieter";
          const accentBorder = String(isPaidOnly ? "#f59e0b" : (pb.border || "#38bdf8")).trim();
          const tierBadge = String(pb.badgeText || (isPaidOnly ? "Nur Leihen/Kaufen" : "Abo")).trim();
          const safeUrlAttr = safeHttpUrl(pb.url);
          const titleHint = isPaidOnly
            ? ("Achtung: Bei " + cleanProviderName + " nur zum Leihen/Kaufen (nicht im Flatrate-Abo)")
            : ("In " + cleanProviderName + " öffnen (" + tierBadge + ")");
          return '<a class="detail-credit-pill detail-provider-launch-btn' + (isPaidOnly ? ' is-paid-only' : '') + '" data-focus-hint="' + (isPaidOnly ? 'Nur Leihen/Kaufen ↗' : 'App/Extern öffnen ↗') + '" href="' + esc(safeUrlAttr) + '" target="_blank" rel="noopener noreferrer" onclick="event.preventDefault();openStreamingProviderUrlClient(\\'' + escJs(safeUrlAttr) + '\\',\\'' + escJs(cleanProviderName) + '\\',' + (isPaidOnly ? 'true' : 'false') + ')" style="--provider-accent:' + esc(accentBorder) + ';border-color:' + esc(accentBorder) + '" title="' + esc(titleHint) + '"><span class="detail-provider-accent-bar" aria-hidden="true"></span><span>' + esc(cleanProviderName) + '</span><span class="detail-provider-tier-badge' + (isPaidOnly ? ' is-paid-only' : '') + '">' + esc(tierBadge) + '</span><svg class="ui-ico ui-ico-xs detail-provider-ext-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 14 20 4M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5"/></svg></a>';
        };

        const providerLaunchPillsArr = sortedFlatButtons.map(pb => renderProviderLaunchPill(pb, false));
        const paidOnlyLaunchPillsArr = sortedPaidOnlyButtons.map(pb => renderProviderLaunchPill(pb, true));

        const creditsBoxTitle = (providerLaunchPillsArr.length > 0 || paidOnlyLaunchPillsArr.length > 0)
          ? (factCellsArr.length > 0 ? "Infos, Studio & Anbieter" : "Streaming-Anbieter öffnen")
          : "Infos, Regie & Studio";

        const isCreditsBoxInteractive = interactiveCreditsCount > 0;
        const creditsGlassStripHtml = (factCellsArr.length > 0 || providerLaunchPillsArr.length > 0 || paidOnlyLaunchPillsArr.length > 0)
          ? (
            '<div id="detailCreditsDrawerEl" class="detail-credits-drawer is-open is-always-open' + (isCreditsBoxInteractive ? ' detail-info-focus-box' : ' is-static-only') + '"' +
              (isCreditsBoxInteractive ? ' tabindex="0" onclick="onDetailInfoFocusBoxClickClient(event)"' : '') +
              ' role="group" aria-label="' + esc(creditsBoxTitle) + '">' +
              '<div class="detail-facts-head">' +
                '<span class="detail-facts-title">' + esc(creditsBoxTitle) + '</span>' +
                (isCreditsBoxInteractive ? '<span id="detailFocusBoxHintEl" class="detail-focus-box-hint" aria-live="polite">Enter · Einträge wählen</span>' : '') +
              '</div>' +
              '<div id="detailCreditsDrawerPanelEl" class="detail-credits-drawer-panel">' +
                (factCellsArr.length > 0
                  ? ('<div class="detail-facts-grid">' + factCellsArr.join("") + '</div>')
                  : '') +
                (providerLaunchPillsArr.length > 0
                  ? ('<div class="detail-credits-row detail-credits-launch-row"><span class="detail-credits-launch-label"><svg class="ui-ico ui-ico-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 14 20 4"/></svg>Im Abo öffnen:</span>' + providerLaunchPillsArr.join("") + '</div>')
                  : '') +
                (paidOnlyLaunchPillsArr.length > 0
                  ? ('<div class="detail-credits-row detail-credits-launch-row is-paid-only-row"><span class="detail-credits-launch-label" title="Anti-Troll-Schutz: Diese Anbieter bieten den Titel aktuell nicht im Flatrate-Abo, sondern nur gegen Einzelzahlung (Leihen/Kaufen) an."><svg class="ui-ico ui-ico-xs" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4m0 4h.01"/></svg>Nur Leihen/Kaufen (nicht im Abo):</span>' + paidOnlyLaunchPillsArr.join("") + '</div>')
                  : '') +
              '</div>' +
            '</div>'
          )
          : "";

        const playableMovieFiles = type === "m" ? getPlayableMovieFilesForHeroClient(d) : [];
        const seriesVersionProfiles = type === "s" ? getSeriesVersionProfilesForHeroClient(d) : [];
        const hasVipStreams = Boolean(
          vipAllowed && (
            Boolean(v1CatalogHit) ||
            (type === "m" && playableMovieFiles.length > 0) ||
            (type === "s" && (seriesVersionProfiles.length > 0 || (Array.isArray(d.allStreamFiles) && d.allStreamFiles.length > 0) || Number(d.firstVipSeason || 0) > 0))
          )
        );

        // Kein doppeltes Versions-Dropdown mehr auf der Hero-Bühne: Auswahl & Dateinamen leben sauber in der einheitlichen Stream-Liste darunter.

        const savedProg = type === "s" ? getSeriesProgress(d.id) : null;
        const hasForcedSeason = forceSeasonNum !== undefined && forceSeasonNum !== null && !isNaN(Number(forceSeasonNum));
        const initialSeason = hasForcedSeason
          ? Number(forceSeasonNum)
          : (savedProg && savedProg.season !== undefined && savedProg.season !== null && !isNaN(Number(savedProg.season)))
            ? Number(savedProg.season)
            : (d.firstVipSeason !== undefined && d.firstVipSeason !== null && !isNaN(Number(d.firstVipSeason)) ? Number(d.firstVipSeason) : 1);
        if (state.activeDetails) {
          state.activeDetails._activeLoadedSeason = initialSeason;
        }

        const detailTrailerCandCount = tr
          ? (Array.isArray(tr.candidates) && tr.candidates.length ? tr.candidates.length : (tr.key ? 1 : 0))
          : 0;
        const isTrailerExplicitlyMissing = Boolean(
          d.hasTrailer === false ||
          (tr && typeof tr === "object" && detailTrailerCandCount === 0)
        );
        const hasVerifiedDetailTrailer = isSeedOnly ? true : !isTrailerExplicitlyMissing;

        const resumeShortCode = (hasVipStreams && type === "s" && savedProg && savedProg.season !== undefined && savedProg.season !== null && savedProg.episode)
          ? ("S" + String(savedProg.season).padStart(2, "0") + "·E" + String(savedProg.episode).padStart(2, "0"))
          : "";
        const primaryPlayBtnLabel = hasVipStreams
          ? (resumeShortCode
              ? ("Weiter: S" + String(savedProg.season).padStart(2, "0") + " · E" + String(savedProg.episode).padStart(2, "0"))
              : "Abspielen")
          : "Trailer";
        const primaryPlayBtnShortLabel = resumeShortCode || (hasVipStreams ? "Abspielen" : "Trailer");
        const primaryPlayBtnHtml = '<svg class="ui-ico ui-ico-fill" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5.5v13l11-6.5z"/></svg><span class="act-btn-label">' + esc(primaryPlayBtnLabel) + '</span>';

        const primaryVersionBadgeText = String(d.primaryVersionLabel || (Array.isArray(d.availableVersions) && d.availableVersions[0]) || "").trim();
        const canReportMedia = Boolean(!isZeroWorkerNow && !window._tpLastWorkerOffline && (isCurrentUserVip() || state.authUser?.isAdmin));
        const isAdminUser = Boolean(state.authUser?.isAdmin);

        const hasAnyMovieStreamsOrArchives = Boolean(
          vipAllowed && type === "m" && (
            playableMovieFiles.length > 0 ||
            (Array.isArray(d.downloads) && d.downloads.length > 0)
          )
        );

        const castSectionHtml = castArr.length > 0 ? (
          '<section class="detail-section-block">' +
            '<div class="detail-section-header">' +
              '<h3 class="detail-section-heading">Cast</h3>' +
            '</div>' +
            '<div class="detail-carousel-wrap">' +
              '<button type="button" tabindex="-1" class="detail-carousel-side-btn prev" onclick="scrollDetailHorizontalTrackClient(\\'detailCastTrackEl\\',-1,event)" title="Cast nach links scrollen" aria-label="Cast nach links scrollen"><svg class="ui-ico" style="width:16px;height:16px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button>' +
              '<div id="detailCastTrackEl" class="detail-cast-track">' +
                castArr.map(c => {
                  const cName = String(c.name || "").trim();
                  const cRole = String(c.character || "Darsteller").trim();
                  const fbAvatar = buildActorAvatarFallbackSvgClient(cName);
                  const realPhotoUrl = c.profile_path ? resolvePosterUrlClient(c.profile_path, "w185", "") : "";
                  const spotlightCall = 'openPersonSpotlightOverlayClient(' + (c.id ? Number(c.id) : 'null') + ',\\'' + escJs(cName) + '\\',\\'' + escJs(cRole) + '\\',\\'' + escJs(realPhotoUrl) + '\\')';
                  const imgHtml = realPhotoUrl
                    ? ('<img class="detail-cast-photo lazy-cover-img is-loaded" width="124" height="165" loading="lazy" decoding="async" referrerpolicy="no-referrer" src="' + esc(realPhotoUrl) + '" onerror="healBrokenCoverImageClient(this,\\'error\\')" data-fallback-avatar="' + esc(fbAvatar) + '" data-cast-person-id="' + Number(c.id || 0) + '" alt="' + esc(cName) + '" draggable="false" />')
                    : ('<img class="detail-cast-photo is-loaded" width="124" height="165" loading="lazy" decoding="async" referrerpolicy="no-referrer" src="' + esc(fbAvatar) + '" data-fallback-avatar="' + esc(fbAvatar) + '" data-cast-person-id="' + Number(c.id || 0) + '" alt="' + esc(cName) + '" draggable="false" />');
                  return '<div class="detail-cast-card" role="button" tabindex="0" onclick="' + spotlightCall + '" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();' + spotlightCall + ';}" title="Spotlight & Filme mit ' + esc(cName) + ' anzeigen">' +
                    '<div class="detail-cast-photo-wrap">' +
                      imgHtml +
                    '</div>' +
                    '<div class="detail-cast-info">' +
                      '<div class="detail-cast-name">' + esc(cName) + '</div>' +
                      '<div class="detail-cast-role">' + esc(cRole) + '</div>' +
                    '</div>' +
                  '</div>';
                }).join("") +
              '</div>' +
              '<button type="button" tabindex="-1" class="detail-carousel-side-btn next" onclick="scrollDetailHorizontalTrackClient(\\'detailCastTrackEl\\',1,event)" title="Cast nach rechts scrollen" aria-label="Cast nach rechts scrollen"><svg class="ui-ico" style="width:16px;height:16px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>' +
            '</div>' +
          '</section>'
        ) : "";

        const skipDetailPortraitBg = isTvModeNow || (hasRealBackdrop && (typeof window !== "undefined" ? (window.innerWidth || 1024) : 1024) >= 1024);
        const safeDetailLandCss = typeof toSafeCssUrlTokenClient === "function" ? toSafeCssUrlTokenClient(backdropW1280 || portraitBg) : "";
        const safeDetailPortCss = typeof toSafeCssUrlTokenClient === "function" ? toSafeCssUrlTokenClient(portraitBg || backdropW1280) : "";
        const bgVarsStyle =
          (safeDetailLandCss ? ("--hero-bg-landscape:url('" + esc(safeDetailLandCss) + "');") : "--hero-bg-landscape:none;") +
          (skipDetailPortraitBg ? "" : (safeDetailPortCss ? ("--hero-bg-portrait:url('" + esc(safeDetailPortCss) + "');") : "--hero-bg-portrait:none;"));

        const collectionSectionHtml = (type === "m" && d.collection && d.collection.id) ? (
          '<section id="detailCollectionSectionWrap" class="detail-section-block" style="display:none">' +
            '<div class="detail-section-header">' +
              '<h3 class="detail-section-heading">Alle Teile der Filmreihe: ' + esc(d.collection.name || "Filmreihe") + '</h3>' +
              '<div class="detail-section-header-right">' +
                '<button type="button" class="btn-tool-quiet" onclick="saveLastClosedDetailItemClient();closeDetailModalForViewNavigationClient();openCollectionView(' + Number(d.collection.id) + ')">Komplette Reihe öffnen →</button>' +
              '</div>' +
            '</div>' +
            '<div class="detail-carousel-wrap">' +
              '<button type="button" tabindex="-1" class="detail-carousel-side-btn prev" onclick="scrollDetailHorizontalTrackClient(\\'detailCollectionTrackEl\\',-1,event)" title="Nach links scrollen" aria-label="Nach links scrollen"><svg class="ui-ico" style="width:16px;height:16px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button>' +
              '<div id="detailCollectionTrackEl" class="detail-similar-track">' +
                '<div style="font-size:12.5px;color:var(--muted);padding:12px 4px">Lade alle Teile der Filmreihe...</div>' +
              '</div>' +
              '<button type="button" tabindex="-1" class="detail-carousel-side-btn next" onclick="scrollDetailHorizontalTrackClient(\\'detailCollectionTrackEl\\',1,event)" title="Nach rechts scrollen" aria-label="Nach rechts scrollen"><svg class="ui-ico" style="width:16px;height:16px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>' +
            '</div>' +
          '</section>'
        ) : "";

        const isV1TitleNow = isTelePortV1TitleObjClient(d, type, d?.id || id, v1CatalogHit);
        const hasArchiveOrRarDownloadsNow = hasActiveDetailArchiveDownloadsClient(d);
        const hasBotSendableFilesNow = typeof hasBotSendableFilesOnDetailClient === "function"
          ? hasBotSendableFilesOnDetailClient(d)
          : Boolean(!isV1TitleNow);
        const showLegacyDeliveryChipOnStage = Boolean(hasVipStreams && (!isV1TitleNow || hasBotSendableFilesNow));
        const showDeliveryPopoverOnStage = Boolean((showLegacyDeliveryChipOnStage && modalDeliveryConfigExpanded) || (hasArchiveOrRarDownloadsNow && modalDeliveryConfigExpanded));

        const primaryClickJs = hasVipStreams
          ? 'triggerDetailHeroPrimaryPlayClient()'
          : 'enterDetailForegroundTrailerModeClient(event)';

        const detailTrailerStatusAttr = isSeedOnly
          ? "checking"
          : (hasVerifiedDetailTrailer ? "available" : "youtube-fallback");
        const primaryTrailerTitleAttr = hasVipStreams
          ? ""
          : (detailTrailerStatusAttr === "youtube-fallback" ? "Trailer auf YouTube / SmartTube suchen" : "Trailer direkt im Vordergrund abspielen");
        const secondaryTrailerTitleAttr = detailTrailerStatusAttr === "youtube-fallback"
          ? "Trailer auf YouTube / SmartTube suchen"
          : (detailTrailerCandCount > 1 ? ("Trailer im Vordergrund abspielen (" + detailTrailerCandCount + " Clips verfügbar)") : "Alle Elemente ausblenden & Trailer im Vordergrund abspielen (ohne Neuladen)");
        const canShowVipAlertBtnNow = Boolean(
          !hasVipStreams &&
          !isSeedOnly &&
          typeof canCurrentUserUseVipAlertsClient === "function" &&
          canCurrentUserUseVipAlertsClient() &&
          typeof isVipWatchAlertActiveClient === "function"
        );
        const isVipAlertActiveNow = canShowVipAlertBtnNow && isVipWatchAlertActiveClient(type, d.id || id);
        const vipAlertBellIconSvg = isVipAlertActiveNow
          ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="m9.5 11.5 1.8 1.8 3.5-3.8"/></svg>'
          : '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
        const primaryActionButtonsHtml =
          '<button type="button" id="detailPrimaryPlayBtn" class="detail-btn-play-white act-btn-primary-pair" data-act-order="0" data-full-label="' + esc(primaryPlayBtnLabel) + '" data-short-label="' + esc(primaryPlayBtnShortLabel) + '"' + (hasVipStreams ? '' : (' data-trailer-status="' + detailTrailerStatusAttr + '"')) + ' onclick="' + primaryClickJs + '" title="' + primaryTrailerTitleAttr + '" aria-label="' + esc(primaryPlayBtnLabel) + '">' +
            primaryPlayBtnHtml +
          '</button>' +
          (hasVipStreams ? (
            '<button type="button" id="detailTrailerBtn" class="detail-btn-glass act-btn-primary-pair" data-act-order="1" data-trailer-status="' + detailTrailerStatusAttr + '" onclick="enterDetailForegroundTrailerModeClient(event)" title="' + secondaryTrailerTitleAttr + '" aria-label="Trailer"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/></svg><span class="act-btn-label">Trailer</span></button>'
          ) : (canShowVipAlertBtnNow ? (
            '<button type="button" id="detailVipAlertBtn" class="detail-btn-glass tp-vip-alert-btn act-btn-secondary' + (isVipAlertActiveNow ? ' is-alert-active' : '') + '" data-act-order="1" data-alert-state="' + (isVipAlertActiveNow ? 'active' : 'idle') + '" aria-pressed="' + (isVipAlertActiveNow ? 'true' : 'false') + '" aria-label="' + (isVipAlertActiveNow ? 'Benachrichtigung aktiv — tippen zum Ausschalten' : 'Benachrichtigen, sobald im VIP-Katalog verfügbar') + '" title="' + (isVipAlertActiveNow ? 'Benachrichtigung aktiv — tippen zum Ausschalten' : 'Benachrichtigen, sobald dieser Titel im VIP-Katalog verfügbar ist') + '" onclick="toggleVipWatchAlertClient(\\'' + type + '\\',' + Number(d.id || id) + ',\\'' + escJs(d.title || '') + '\\',\\'' + escJs(d.year || '') + '\\')">' + vipAlertBellIconSvg + '<span class="act-btn-label">' + (isVipAlertActiveNow ? 'Erinnerung aktiv' : 'Benachrichtigen') + '</span></button>'
          ) : '')) +
          '<button type="button" id="modalWishlistBtn" class="detail-btn-glass act-btn-secondary ' + (d.isSaved ? "saved" : "") + '" data-act-order="2" aria-pressed="' + (d.isSaved ? "true" : "false") + '" aria-label="' + (d.isSaved ? "Gespeichert" : "Speichern") + '" title="' + (d.isSaved ? "Aus Merkliste entfernen" : "In Merkliste speichern") + '" onclick="toggleWishlistItem(\\'' + type + '\\',' + Number(d.id) + ')">' +
            (d.isSaved
              ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span class="act-btn-label">Gespeichert</span>'
              : '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span class="act-btn-label">Speichern</span>') +
          '</button>' +
          (showLegacyDeliveryChipOnStage ? buildModalDeliveryTargetChipHtml() : '') +
          '<button type="button" id="modalDetailPlaylistBtn" class="detail-btn-glass act-btn-secondary" data-act-order="4" onclick="openDetailPlaylistAssignClient(\\'' + type + '\\',' + Number(d.id) + ')" title="Zu einer Playlist hinzufügen oder neue Playlist erstellen" aria-label="Playlist"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h14M3 12h10M3 18h7M17 14v6M14 17h6"/></svg><span class="act-btn-label">Playlist</span></button>' +
          ((typeof window.canShowCastToTvButtonClient === "function" && window.canShowCastToTvButtonClient()) ? (
            '<button type="button" id="detailCastToTvBtn" class="detail-btn-glass detail-btn-tv-cast act-btn-secondary" data-act-order="5" onclick="castItemToTvClient(\\'' + type + '\\',' + Number(d.id) + ',\\'' + escJs(d.title || "") + '\\')" title="Diesen Titel direkt auf deinem verbundenen Fernseher öffnen" aria-label="Auf TV öffnen"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M2 12a9 9 0 0 1 8 8M2 16a5 5 0 0 1 4 4M2 20h.01"/></svg><span class="act-btn-label">Auf TV öffnen</span></button>'
          ) : '<button type="button" id="detailCastToTvBtn" class="detail-btn-glass detail-btn-tv-cast act-btn-secondary" data-act-order="5" style="display:none" onclick="castItemToTvClient(\\'' + type + '\\',' + Number(d.id) + ',\\'' + escJs(d.title || "") + '\\')" title="Diesen Titel direkt auf deinem verbundenen Fernseher öffnen" aria-label="Auf TV öffnen"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M2 12a9 9 0 0 1 8 8M2 16a5 5 0 0 1 4 4M2 20h.01"/></svg><span class="act-btn-label">Auf TV öffnen</span></button>') +
          (state.openedFromRandom ? (
            '<button type="button" id="modalNextRandomBtn" class="detail-btn-glass act-btn-secondary" data-act-order="6" style="border-color:rgba(167,139,250,0.55);color:#ede9fe" onclick="triggerRandom()" title="Direkt den nächsten Zufalls-Tipp mit deinen aktiven Filtern ziehen" aria-label="Weiterwürfeln"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg><span class="act-btn-label">Weiterwürfeln</span></button>'
          ) : '') +
          '<button type="button" id="modalMoreActionsBtn" class="detail-btn-glass act-btn-secondary" data-act-order="7" aria-expanded="false" aria-label="Mehr Aktionen" onclick="toggleModalMoreActions()" title="Teilen, Melden, Original-Poster, TMDb & weitere Werkzeuge"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/></svg><span class="act-btn-label">Mehr</span></button>';

        const isInTelegramNow = typeof isRealTelegramMiniAppClient === "function" && isRealTelegramMiniAppClient();
        const canShareToStoryNow = Boolean(
          isInTelegramNow &&
          window.Telegram && window.Telegram.WebApp && typeof window.Telegram.WebApp.shareToStory === "function" &&
          (posterOrig || d.poster_path || d.external_poster_url)
        );
        const moreActionsInnerHtml =
          (!isTvModeNow ? (
            '<button type="button" class="btn purple" onclick="shareItemFromTma(\\'' + type + '\\',' + Number(d.id) + ')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13"/></svg>An Chat teilen</button>' +
            (canShareToStoryNow ? '<button type="button" class="btn" onclick="shareItemToStoryFromTma(\\'' + type + '\\',' + Number(d.id) + ')" title="Filmposter direkt in deine Telegram-Story teilen"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>In Story teilen</button>' : '') +
            '<button type="button" class="btn" onclick="sendSharePostToBotChat(\\'' + type + '\\',' + Number(d.id) + ')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>Teilen-Post im Bot</button>' +
            '<button type="button" class="btn blue" onclick="openInBot(\\'' + type + "_" + Number(d.id) + '\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>Im Bot öffnen</button>'
          ) : '') +
          ((isV1TitleNow && hasArchiveOrRarDownloadsNow) ? '<button type="button" class="btn" onclick="toggleModalDeliveryConfigBoxClient()" title="Telegram-Versandziel für RAR-/Archiv-Downloads einstellen">' + uiIcoClient("send", "ui-ico-sm") + 'Versandziel (Archiv)</button>' : '') +
          (canReportMedia ? '<button type="button" class="btn" onclick="openMediaReportModal({typeCode:\\'' + type + '\\',tmdbId:' + Number(d.id) + ',title:\\'' + escJs(d.title) + '\\',versionLabel:\\'' + escJs(primaryVersionBadgeText || "Originalfassung") + '\\'})" title="Defekten Stream oder falsche Zuordnung melden"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01"/></svg>Fehler melden</button>' : '') +
          (isAdminUser ? '<button type="button" class="btn" onclick="toggleModalPosterPicker(\\'' + type + '\\',' + Number(d.id) + ')" title="Cover ändern (Admin)"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>Cover ändern</button>' : '') +
          (isAdminUser ? '<button type="button" class="btn" onclick="toggleModalRemapBox(\\'' + type + '\\',' + Number(d.id) + ')" title="Neu zuordnen (Admin)"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>Neu zuordnen</button>' : '') +
          (posterOrig ? '<button type="button" class="btn" onclick="openLightbox(\\'' + escJs(posterOrig) + '\\',\\'' + escJs(d.title) + ' – Original-Poster\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>Original-Poster</button>' : '') +
          (backdropOrig ? '<button type="button" class="btn" onclick="openLightbox(\\'' + escJs(backdropOrig) + '\\',\\'' + escJs(d.title) + ' – Szenenbild\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="8" cy="10" r="1.5"/><path d="m22 15-5-5L5 19"/></svg>Szenenbild</button>' : '') +
          (d.tmdbDeUrl ? '<a class="btn" href="' + esc(safeHttpUrl(d.tmdbDeUrl)) + '" target="_blank" rel="noopener noreferrer"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>Auf TMDb ansehen</a>' : '');

        const similarSectionHtml =
          '<section id="detailSimilarSectionWrap" class="detail-section-block" style="display:flex">' +
            '<div class="detail-section-header">' +
              '<h3 class="detail-section-heading">Das könnte dir auch gefallen</h3>' +
            '</div>' +
            '<div class="detail-carousel-wrap">' +
              '<button type="button" tabindex="-1" class="detail-carousel-side-btn prev" onclick="scrollDetailHorizontalTrackClient(\\'detailSimilarTrackEl\\',-1,event)" title="Nach links scrollen" aria-label="Nach links scrollen"><svg class="ui-ico" style="width:16px;height:16px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button>' +
              '<div id="detailSimilarTrackEl" class="detail-similar-track">' +
                '<div style="font-size:12.5px;color:var(--muted);padding:12px 4px">Lade passende Empfehlungen...</div>' +
              '</div>' +
              '<button type="button" tabindex="-1" class="detail-carousel-side-btn next" onclick="scrollDetailHorizontalTrackClient(\\'detailSimilarTrackEl\\',1,event)" title="Nach rechts scrollen" aria-label="Nach rechts scrollen"><svg class="ui-ico" style="width:16px;height:16px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>' +
            '</div>' +
          '</section>';

        const contentBodyInnerHtml = isSeedOnly
          ? (
              '<div style="padding:18px 4px;font-size:13px;color:var(--muted);display:flex;align-items:center;gap:8px">' +
                '<span>' + (vipAllowed ? 'Lade Besetzung, Streams &amp; Empfehlungen...' : 'Lade Besetzung &amp; Empfehlungen...') + '</span>' +
              '</div>' +
              similarSectionHtml
            )
          : (
              creditsGlassStripHtml +
              (type === "s" ? (
                '<section id="detailStreamsSection" class="detail-section-block">' +
                  '<div class="detail-section-header">' +
                    '<h3 class="detail-section-heading">Staffeln & Episoden</h3>' +
                  '</div>' +
                  '<div id="tpBotDeliveryConfirmMount" class="tp-delivery-confirm-mount"></div>' +
                  '<div id="seasonBox">Lade Episoden...</div>' +
                  '<div id="seriesArchiveDownloadsMount">' +
                    (vipAllowed && Array.isArray(d.downloads) && d.downloads.length > 0 ? buildArchiveDownloadsSectionHtml(d, isAdminUser) : '') +
                  '</div>' +
                '</section>'
              ) : (hasAnyMovieStreamsOrArchives ? (
                '<section id="detailStreamsSection" class="detail-section-block">' +
                  '<div class="detail-section-header">' +
                    '<h3 class="detail-section-heading">Streams & Dateien</h3>' +
                  '</div>' +
                  '<div id="tpBotDeliveryConfirmMount" class="tp-delivery-confirm-mount"></div>' +
                  buildMovieStreamsReleaseSectionHtml(d, isAdminUser, canReportMedia) +
                '</section>'
              ) : '')) +
              castSectionHtml +
              collectionSectionHtml +
              similarSectionHtml
            );

        const existingStageEl = document.getElementById("detailHeroStageEl");
        if (isDeltaHydration && existingStageEl && existingStageEl.getAttribute("data-detail-key") === detailKey) {
          // DELTA-HYDRATION: Obere Bühne steht bereits aus dem Slider/Katalog! Nur noch fehlende Felder & unteren Bereich nachziehen (0ms Flackern)
          if ((!existingStageEl.getAttribute("data-has-backdrop") || hasRealBackdrop) && (backdropW1280 || portraitBg)) {
            const safeLandCss = typeof toSafeCssUrlTokenClient === "function" ? toSafeCssUrlTokenClient(backdropW1280 || portraitBg) : (backdropW1280 || portraitBg);
            const safePortCss = typeof toSafeCssUrlTokenClient === "function" ? toSafeCssUrlTokenClient(portraitBg || backdropW1280) : (portraitBg || backdropW1280);
            if (safeLandCss) existingStageEl.style.setProperty("--hero-bg-landscape", "url('" + safeLandCss + "')");
            if (!skipDetailPortraitBg && safePortCss) existingStageEl.style.setProperty("--hero-bg-portrait", "url('" + safePortCss + "')");
            existingStageEl.setAttribute("data-has-backdrop", hasRealBackdrop ? "1" : "");
            existingStageEl.classList.toggle("is-poster-blur-backdrop", !hasRealBackdrop && Boolean(portraitBg));
            applyDynamicHeroAmbilightClient(backdropW1280 || portraitBg);
          }
          const mountIfChangedClient = (el, htmlStr) => {
            if (!el) return false;
            const prevSig = el.dataset ? String(el.dataset.tpDeltaSig || "") : "";
            if (prevSig && prevSig === htmlStr) return false;
            tpMountSafeTemplateClient(el, htmlStr);
            if (el.dataset) el.dataset.tpDeltaSig = htmlStr;
            return true;
          };
          const kickerEl = document.getElementById("detailKickerEl");
          mountIfChangedClient(kickerEl, kickerRowHtml);

          const titleBoxEl = document.getElementById("detailTitleBoxEl");
          if (titleBoxEl && activeLogoPath && !titleBoxEl.querySelector("img")) {
            if (typeof clientClearLogoCache !== "undefined" && d.id) {
              clientClearLogoCache.set(type + "_" + Number(d.id), activeLogoPath);
              if (typeof schedulePersistClearLogoCacheClient === "function") {
                schedulePersistClearLogoCacheClient();
              }
            }
            if (typeof preloadClearLogoBitmapClient === "function") {
              preloadClearLogoBitmapClient(activeLogoPath).then((ready) => {
                if (!ready) return;
                const liveTitleBox = document.getElementById("detailTitleBoxEl");
                if (liveTitleBox && state.activeDetails && String(state.activeDetails.id) === String(d.id)) {
                  tpMountSafeTemplateClient(liveTitleBox, buildHeroTitleOrLogoInnerHtmlClient(d.title, activeLogoPath));
                }
              });
            } else {
              tpMountSafeTemplateClient(titleBoxEl, buildHeroTitleOrLogoInnerHtmlClient(d.title, activeLogoPath));
            }
          }

          const metaEl = document.getElementById("detailMetaCleanEl");
          if (metaEl && unboxedMetaHtml) {
            mountIfChangedClient(metaEl, unboxedMetaHtml);
          }

          const ovTextEl = document.getElementById("modalHeaderOverviewTextEl");
          if (ovTextEl && d.overview && (!ovTextEl.textContent || ovTextEl.textContent.includes("Keine deutsche Beschreibung"))) {
            const ovText = String(d._showTranslatedOverviewDe && d._translatedOverviewDe ? d._translatedOverviewDe : d.overview).trim();
            ovTextEl.textContent = ovText;
            ovTextEl.setAttribute("data-orig-overview", String(d._originalOverviewEn || d.overview || "").trim());
            const ovBoxEl = document.getElementById("modalHeaderOverviewEl");
            if (ovBoxEl && ovBoxEl.dataset) delete ovBoxEl.dataset.tpOverflowMeasured;
          }

          const hadFocusInPrimaryGroup = Boolean(
            typeof currentSpatialEl !== "undefined" &&
            currentSpatialEl &&
            currentSpatialEl.closest &&
            currentSpatialEl.closest("#detailActionPrimaryGroupEl")
          );
          const hadFocusInReplacedDeltaSubtree = Boolean(
            typeof currentSpatialEl !== "undefined" &&
            currentSpatialEl &&
            currentSpatialEl.closest &&
            currentSpatialEl.closest("#detailActionPrimaryGroupEl, #modalMoreActionsBox, #detailDeliveryPopoverMount, #detailContentBodyEl")
          );
          const prevPrimaryFocusId = hadFocusInPrimaryGroup ? String(currentSpatialEl.id || "") : "";
          const prevAnyFocusId = (hadFocusInReplacedDeltaSubtree && currentSpatialEl && currentSpatialEl.id) ? String(currentSpatialEl.id) : "";
          const actionGroupEl = document.getElementById("detailActionPrimaryGroupEl");
          const didReplaceActionGroup = mountIfChangedClient(actionGroupEl, primaryActionButtonsHtml);
          const stickyPlayBtn = document.getElementById("detailStickyPrimaryPlayBtn");
          if (stickyPlayBtn) {
            mountIfChangedClient(stickyPlayBtn, primaryPlayBtnHtml);
            stickyPlayBtn.setAttribute("onclick", primaryClickJs);
            stickyPlayBtn.classList.remove("is-trailer-unavailable");
            stickyPlayBtn.hidden = false;
            stickyPlayBtn.style.display = "";
            stickyPlayBtn.removeAttribute("aria-hidden");
            if (!hasVipStreams) {
              stickyPlayBtn.setAttribute("data-trailer-status", detailTrailerStatusAttr);
            }
            stickyPlayBtn.setAttribute("title", primaryTrailerTitleAttr);
          }
          const stickyWishBtn = document.getElementById("modalStickyWishlistBtn");
          if (stickyWishBtn) {
            stickyWishBtn.classList.toggle("saved", Boolean(d.isSaved));
            stickyWishBtn.setAttribute("aria-pressed", d.isSaved ? "true" : "false");
            stickyWishBtn.setAttribute("aria-label", d.isSaved ? "Gespeichert" : "Speichern");
            mountIfChangedClient(stickyWishBtn, d.isSaved
              ? '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span class="sticky-btn-label">Gespeichert</span>'
              : '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span class="sticky-btn-label">Speichern</span>');
          }
          const moreBoxEl = document.getElementById("modalMoreActionsBox");
          mountIfChangedClient(moreBoxEl, moreActionsInnerHtml);
          if (typeof window.scheduleSmartActionBarSyncClient === "function") {
            window.scheduleSmartActionBarSyncClient(actionGroupEl);
          }
          const deliveryPopMount = document.getElementById("detailDeliveryPopoverMount");
          mountIfChangedClient(deliveryPopMount, showDeliveryPopoverOnStage ? buildModalDeliveryPopoverPanelHtml() : "");
          if (typeof window.cancelPendingDetailBodyMountClient === "function") {
            window.cancelPendingDetailBodyMountClient();
          }
          const bodyEl = document.getElementById("detailContentBodyEl");
          const didReplaceBody = mountIfChangedClient(bodyEl, contentBodyInnerHtml);
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }

          initDetailHorizontalDragScrollClient(m);
          unlockCatalogCoversLoadingClient(false);
          observeLazyCoversInContainerClient(m);
          if (typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient()) {
            const liveCastTrackDelta = document.getElementById("detailCastTrackEl");
            if (liveCastTrackDelta && typeof hydrateAllLazyCoversInContainerClient === "function") {
              hydrateAllLazyCoversInContainerClient(liveCastTrackDelta, 24);
            }
          }
          scheduleDetailBelowFoldLazyLoadClient(type, d.id || id, (type === "m" && d.collection && d.collection.id) ? d.collection.id : null);
          const pauseStreamBtn = document.getElementById("detailCinemaPauseStreamBtn");
          const endPrimaryBtn = document.getElementById("detailCinemaEndPrimaryBtn");
          const cinemaPrimaryHtml = (hasVipStreams ? CINEMA_ICONS_CLIENT.stream : CINEMA_ICONS_CLIENT.info) +
            '<span>' + (hasVipStreams ? 'Stream starten' : 'Filminfos ansehen') + '</span>';
          if (pauseStreamBtn) tpMountSafeTemplateClient(pauseStreamBtn, cinemaPrimaryHtml);
          if (endPrimaryBtn) tpMountSafeTemplateClient(endPrimaryBtn, cinemaPrimaryHtml);

          const shouldStayForeground = Boolean(
            (autoOpenTrailer && !detailAutoOpenTrailerCancelled) ||
            existingStageEl.classList.contains("is-trailer-foreground-mode")
          );
          if (!detailBgTeaserActiveKey) {
            scheduleDetailBackgroundVideoTeaserClient(tr, shouldStayForeground);
          } else if (shouldStayForeground) {
            existingStageEl.classList.add("is-trailer-foreground-mode");
            enforceDetailForegroundUnmuteClient();
            applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
            syncDetailCinemaDockUiClient();
          }

          if (typeof syncExpandableDescriptionsOverflowClient === "function") {
            requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient(m));
            if (!isTvModeNow) {
              setTimeout(() => {
                if (m && m.firstElementChild) syncExpandableDescriptionsOverflowClient(m);
              }, 160);
            }
          }
          if (typeof window.refreshModalAndEpisodeMarquees === "function") {
            setTimeout(() => {
              if (m && m.firstElementChild) window.refreshModalAndEpisodeMarquees(m);
            }, isTvModeNow ? 220 : 60);
          }
          if (type === "s") {
            const curSeasonBox = document.getElementById("seasonBox");
            const targetSeasonKey = String(d.id) + "_" + String(initialSeason);
            const alreadyFullRendered = Boolean(
              curSeasonBox &&
              curSeasonBox.dataset.renderedSeasonKey === targetSeasonKey &&
              curSeasonBox.dataset.renderedSeasonSource === "full" &&
              curSeasonBox.querySelector("#seasonEpisodesListWrap")
            );
            if (!alreadyFullRendered) {
              scheduleOrLoadDetailSeasonClient(d.id, initialSeason, forceSeasonNum !== null, d);
            }
          }
          const allowDeltaAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
          const focusDetachedByDelta = Boolean(
            hadFocusInReplacedDeltaSubtree &&
            (typeof currentSpatialEl === "undefined" || !currentSpatialEl || !currentSpatialEl.isConnected)
          );
          if (hadFocusInPrimaryGroup && (didReplaceActionGroup || focusDetachedByDelta) && !shouldStayForeground && allowDeltaAutoFocus) {
            const isVisCand = (el) => typeof window.isSpatialElTrulyVisibleClient === "function"
              ? window.isSpatialElTrulyVisibleClient(el)
              : Boolean(el && !el.disabled && !el.hidden && el.style.display !== "none" && el.offsetParent !== null);
            const sameFocusedBtn = prevPrimaryFocusId ? document.getElementById(prevPrimaryFocusId) : null;
            const firstModalBtn = [
              sameFocusedBtn,
              m.querySelector("#detailPrimaryPlayBtn"),
              m.querySelector("#detailTrailerBtn"),
              m.querySelector("#modalWishlistBtn"),
              m.querySelector(".detail-btn-play-white"),
              m.querySelector(".detail-btn-glass")
            ].find(isVisCand);
            if (firstModalBtn && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(firstModalBtn, false);
            }
          } else if (focusDetachedByDelta) {
            if (allowDeltaAutoFocus && !shouldStayForeground && typeof jumpSpatialFocus === "function") {
              const isVisRestore = (el) => typeof window.isSpatialElTrulyVisibleClient === "function"
                ? window.isSpatialElTrulyVisibleClient(el)
                : Boolean(el && !el.disabled && !el.hidden && el.style.display !== "none" && el.offsetParent !== null);
              const restoreEl = [
                prevAnyFocusId ? document.getElementById(prevAnyFocusId) : null,
                (didReplaceBody && typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient())
                  ? (m.querySelector("#detailStreamsSection .season-tab-btn.active") || m.querySelector("#detailStreamsSection .btn-stream-clean") || m.querySelector("#detailContentBodyEl button:not(:disabled)"))
                  : null,
                m.querySelector("#detailPrimaryPlayBtn"),
                m.querySelector("#detailTrailerBtn"),
                m.querySelector("#modalWishlistBtn")
              ].find(isVisRestore);
              if (restoreEl) {
                jumpSpatialFocus(restoreEl, false);
              } else {
                if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
              }
            } else {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
            }
          }
          if (typeof renderBotDeliveryConfirmBannerClient === "function") {
            renderBotDeliveryConfirmBannerClient();
          }
          if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
            paintBotDeliveryCooldownButtonsClient();
          }
          if (typeof refreshDirectPlayButtonsApiKeyStateClient === "function") {
            refreshDirectPlayButtonsApiKeyStateClient();
          }
          return;
        }

        const isTvDetailTurbo = Boolean(isLitePerfNow);
        const detailStageHtml = '<div class="modal-backdrop" onscroll="onDetailModalScrollClient(this)">' +
          '<div class="modal' + (isTvDetailTurbo ? '' : ' detail-morph-enter') + '">' +
            /* STICKY MINI-HEADER BEIM RUNTERSCROLLEN */
            '<div id="detailStickyMiniHeader" class="detail-sticky-mini-header">' +
              '<div class="detail-sticky-mini-left">' +
                '<span class="hero-badge ' + (type === "s" ? "series" : "movie") + '">' + (type === "s" ? "SERIE" : "FILM") + '</span>' +
                '<span class="detail-sticky-mini-title">' + esc(d.title) + '</span>' +
                ((d.vote && d.vote !== "0.0") ? ('<span class="hero-meta-star" style="font-size:13px">★ ' + esc(d.vote) + '</span>') : '') +
              '</div>' +
              '<div class="detail-sticky-mini-actions">' +
                '<button type="button" id="detailStickyPrimaryPlayBtn" class="detail-btn-play-white"' + (hasVipStreams ? '' : (' data-trailer-status="' + detailTrailerStatusAttr + '"')) + ' onclick="' + primaryClickJs + '" title="' + primaryTrailerTitleAttr + '">' + primaryPlayBtnHtml + '</button>' +
                '<button type="button" id="modalStickyWishlistBtn" class="detail-btn-glass ' + (d.isSaved ? "saved" : "") + '" aria-pressed="' + (d.isSaved ? "true" : "false") + '" onclick="toggleWishlistItem(\\'' + type + '\\',' + Number(d.id) + ')" title="Auf die Merkliste setzen / entfernen" aria-label="' + (d.isSaved ? 'Gespeichert' : 'Speichern') + '">' + (d.isSaved ? '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span class="sticky-btn-label">Gespeichert</span>' : '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span class="sticky-btn-label">Speichern</span>') + '</button>' +
                '<button type="button" class="detail-btn-glass" onclick="scrollDetailModalToHeroStageTopClient()" title="Nach oben zur Übersicht" aria-label="Nach oben zur Übersicht"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg><span class="sticky-btn-label">Übersicht</span></button>' +
                '<button type="button" class="btn close-slate tp-close-btn is-glass" onclick="closeDetailModal()" title="Detailansicht schließen (Esc)" aria-label="Detailansicht schließen"><svg class="ui-ico tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>' +
              '</div>' +
            '</div>' +

            /* 1:1 FULLSCREEN KINO-HERO-STAGE IN VORHANG-HÜLLE (EXAKT WIE IM HAUPT-SLIDER) */
            '<div id="detailCurtainShell" class="detail-curtain-shell"><div class="detail-curtain-inner">' +
            '<section id="detailHeroStageEl" class="detail-hero-stage' + (autoOpenTrailer ? ' is-trailer-foreground-mode is-cinema-starting' : '') + (!hasRealBackdrop && portraitBg ? ' is-poster-blur-backdrop' : '') + '" data-detail-key="' + esc(detailKey) + '" data-has-backdrop="' + (hasRealBackdrop ? '1' : '') + '" style="' + bgVarsStyle + '" ontouchstart="onModalHeroTouchStart(event)" ontouchend="onModalHeroTouchEnd(event)" onmousedown="onModalHeroMouseDown(event)" onmouseup="onModalHeroMouseUp(event)">' +
              '<div class="detail-backdrop-layer"></div>' +
              '<div id="detailBgVideoLayer" class="detail-bg-video-layer"></div>' +
              (isTvDetailTurbo ? '' : '<div class="detail-ambilight-glow"></div>') +
              '<div class="detail-scrim-layer"></div>' +
              (isTvDetailTurbo ? '' : '<div class="detail-scroll-dim-overlay"></div>') +
              '<div class="hero-inner">' +
                '<div class="hero-widescreen-body">' +
                  '<div class="detail-hero-content">' +
                    /* 1. EDLE KICKER-ZEILE DIREKT ÜBER DEM TITEL */
                    '<div id="detailKickerEl" class="detail-kicker-row">' + kickerRowHtml + '</div>' +

                    /* 2. FILMTITEL / OFFIZIELLES TMDB CLEARLOGO (OHNE KLICK-SUCHE AUF DER DETAILSEITE) */
                    '<div id="detailTitleBoxEl" class="hero-title">' +
                      buildHeroTitleOrLogoInnerHtmlClient(d.title, activeLogoPath) +
                    '</div>' +

                    /* 3. KOMPAKTE 1-ZEILIGE META-ZEILE (1:1 MIT SLIDER) */
                    '<div id="detailMetaCleanEl" class="hero-meta-clean">' + unboxedMetaHtml + '</div>' +

                    /* 4. BESCHREIBUNG ÜBER DEN AKTIONS-BUTTONS (EINHEITLICHE STAGE-KOMPONENTE 1:1 WIE IM SLIDER) */
                    buildUnifiedStageDescriptionBoxHtmlClient({
                      boxId: "modalHeaderOverviewEl",
                      textId: "modalHeaderOverviewTextEl",
                      translateBtnId: "modalHeaderTranslateBtn",
                      translateTargetKey: "activeDetails",
                      overviewText: String(d._showTranslatedOverviewDe && d._translatedOverviewDe ? d._translatedOverviewDe : (d.overview || "Keine deutsche Beschreibung hinterlegt.")).trim(),
                      rawOrigOverview: String(d._originalOverviewEn || d.overview || "").trim(),
                      isTranslated: Boolean(d._showTranslatedOverviewDe && d._translatedOverviewDe),
                      alwaysRenderTranslateBtn: false
                    }) +

                    /* 5. AKTIONS-BUTTONS UNTER DER BESCHREIBUNG */
                    '<div class="detail-action-bar">' +
                      '<div id="detailActionPrimaryGroupEl" class="detail-action-primary-group">' +
                        primaryActionButtonsHtml +
                      '</div>' +
                    '</div>' +

                    '<div id="detailDeliveryPopoverMount">' +
                      (showDeliveryPopoverOnStage ? buildModalDeliveryPopoverPanelHtml() : '') +
                    '</div>' +
                    '<div id="modalPosterPickerBox" style="display:none;margin:8px 0;padding:12px;border-radius:10px;background:var(--panel);border:1px solid rgba(56,189,248,0.4)"></div>' +
                    '<div id="modalRemapMediaBox" style="display:none;margin:8px 0;padding:12px;border-radius:10px;background:var(--panel);border:1px solid rgba(56,189,248,0.45)"></div>' +
                    '<div id="modalMoreActionsBox" style="display:none;gap:6px;flex-wrap:wrap;padding:10px 12px;border-radius:10px;background:var(--panel);border:1px solid var(--border)">' +
                      moreActionsInnerHtml +
                    '</div>' +
                  '</div>' +
                '</div>' +
                '<div class="hero-bottom-bar">' +
                  '<button type="button" id="detailScrollDownHintBtn" tabindex="-1" class="hero-scroll-down-hint" onclick="scrollToDetailBelowFoldClient(event)" title="' + (vipAllowed ? 'Nach unten zu Streams, Cast &amp; Empfehlungen wechseln' : 'Nach unten zu Cast &amp; Empfehlungen wechseln') + '" aria-label="' + (vipAllowed ? 'Nach unten zu Streams, Cast &amp; Empfehlungen wechseln' : 'Nach unten zu Cast &amp; Empfehlungen wechseln') + '">' +
                    '<span class="hero-scroll-down-label">' + (type === "s" ? '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M17 2l-5 5-5-5"/></svg>Staffeln, Cast &amp; Infos' : (vipAllowed ? '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/></svg>Streams, Cast &amp; Infos' : '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>Cast &amp; Infos')) + '</span>' +
                    '<svg class="hero-scroll-down-chevron" viewBox="0 0 24 13" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                      '<path d="M2.5 2.25L12 10.75L21.5 2.25" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
                    '</svg>' +
                  '</button>' +
                '</div>' +
              '</div>' +
              /* EINHEITLICHER KINO-PLAYER (100% IDENTISCH ZUM HERO-SLIDER) */
              buildCinemaPlayerOverlayHtmlClient({
                mode: "detail",
                title: d.title,
                year: (d.year && d.year !== "K.A.") ? d.year : "",
                hasVipStreams: hasVipStreams,
                autoOpenTrailer: autoOpenTrailer
              }) +
            '</section></div></div>' +

            /* 6. UNTERER CONTENT-BEREICH BEIM VORHANG-WECHSEL (ZONE 1) */
            '<div id="detailContentBodyEl" class="detail-content-body">' +
              (isTvDetailTurbo ? '' : contentBodyInnerHtml) +
            '</div>' +
            '<div id="personSpotlightOverlayRoot"></div>' +
          '</div>' +
        '</div>';

        if (typeof window.cancelPendingDetailBodyMountClient === "function") {
          window.cancelPendingDetailBodyMountClient();
        }
        if (typeof resetDetailCurtainStateClient === "function") {
          resetDetailCurtainStateClient(true);
        }
        tpMountSafeTemplateClient(m, detailStageHtml);
        // Delta-Signaturen für 0-Flicker-Hydration setzen, damit unveränderte Buttons bei Netzwerk-Antwort nicht neu gemountet werden
        const initKickerEl = document.getElementById("detailKickerEl");
        if (initKickerEl && initKickerEl.dataset) initKickerEl.dataset.tpDeltaSig = kickerRowHtml;
        const initMetaEl = document.getElementById("detailMetaCleanEl");
        if (initMetaEl && initMetaEl.dataset) initMetaEl.dataset.tpDeltaSig = unboxedMetaHtml;
        const initActionEl = document.getElementById("detailActionPrimaryGroupEl");
        if (initActionEl && initActionEl.dataset) initActionEl.dataset.tpDeltaSig = primaryActionButtonsHtml;
        const initMoreEl = document.getElementById("modalMoreActionsBox");
        if (initMoreEl && initMoreEl.dataset) initMoreEl.dataset.tpDeltaSig = moreActionsInnerHtml;
        const initDelivEl = document.getElementById("detailDeliveryPopoverMount");
        if (initDelivEl && initDelivEl.dataset) initDelivEl.dataset.tpDeltaSig = showDeliveryPopoverOnStage ? buildModalDeliveryPopoverPanelHtml() : "";
        const initBodyEl = document.getElementById("detailContentBodyEl");
        if (!isTvDetailTurbo && initBodyEl && initBodyEl.dataset) initBodyEl.dataset.tpDeltaSig = contentBodyInnerHtml;
        if (typeof window.scheduleSmartActionBarSyncClient === "function") {
          window.scheduleSmartActionBarSyncClient(initActionEl);
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (backdropW1280 || portraitBg) {
          applyDynamicHeroAmbilightClient(backdropW1280 || portraitBg);
        }
        const finalizeDetailBodyAfterMountClient = () => {
          initDetailHorizontalDragScrollClient(m);
          unlockCatalogCoversLoadingClient(false);
          observeLazyCoversInContainerClient(m);
          if (typeof renderBotDeliveryConfirmBannerClient === "function") {
            renderBotDeliveryConfirmBannerClient();
          }
          if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
            paintBotDeliveryCooldownButtonsClient();
          }
          if (typeof refreshDirectPlayButtonsApiKeyStateClient === "function") {
            refreshDirectPlayButtonsApiKeyStateClient();
          }
          if (!isSeedOnly) {
            scheduleDetailBelowFoldLazyLoadClient(type, d.id || id, (type === "m" && d.collection && d.collection.id) ? d.collection.id : null);
            if (type === "s") {
              scheduleOrLoadDetailSeasonClient(d.id, initialSeason, forceSeasonNum !== null, d);
            }
          }
        };

        if (isTvDetailTurbo) {
          const deferredSeq = typeof activeDetailReqSeq === "number" ? activeDetailReqSeq : 0;
          const deferredKey = detailKey;
          let deferredRafId = 0;
          let deferredTimerId = null;
          let deferredDone = false;
          const cancelDeferredMount = () => {
            deferredDone = true;
            if (deferredRafId && typeof cancelAnimationFrame === "function") {
              try { cancelAnimationFrame(deferredRafId); } catch (_e) {}
            }
            deferredRafId = 0;
            if (deferredTimerId) {
              clearTimeout(deferredTimerId);
              deferredTimerId = null;
            }
            if (window._tpPendingDetailBodyFlush === flushDeferredMount) {
              window._tpPendingDetailBodyFlush = null;
            }
            if (window._tpPendingDetailBodyCancel === cancelDeferredMount) {
              window._tpPendingDetailBodyCancel = null;
            }
          };
          const flushDeferredMount = () => {
            if (deferredDone) return false;
            cancelDeferredMount();
            if (typeof activeDetailReqSeq === "number" && activeDetailReqSeq !== deferredSeq) return false;
            const liveStage = document.getElementById("detailHeroStageEl");
            const liveBody = document.getElementById("detailContentBodyEl");
            if (!liveStage || !liveBody || String(liveStage.getAttribute("data-detail-key") || "") !== deferredKey) return false;
            tpMountSafeTemplateClient(liveBody, contentBodyInnerHtml);
            if (liveBody.dataset) liveBody.dataset.tpDeltaSig = contentBodyInnerHtml;
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
              invalidateSpatialVisibleFocusablesCache();
            }
            finalizeDetailBodyAfterMountClient();
            return true;
          };
          window._tpPendingDetailBodyFlush = flushDeferredMount;
          window._tpPendingDetailBodyCancel = cancelDeferredMount;
          window.flushPendingDetailBodyMountClient = () => {
            const fn = window._tpPendingDetailBodyFlush;
            return typeof fn === "function" ? fn() : false;
          };
          window.cancelPendingDetailBodyMountClient = () => {
            const fn = window._tpPendingDetailBodyCancel;
            if (typeof fn === "function") fn();
          };
          if (!isSeedOnly) {
            scheduleDetailBackgroundVideoTeaserClient(tr, autoOpenTrailer && !detailAutoOpenTrailerCancelled);
          } else if (autoOpenTrailer) {
            syncDetailCinemaDockUiClient();
            wakeDetailCinemaDockClient();
          }
          if (typeof requestAnimationFrame === "function") {
            deferredRafId = requestAnimationFrame(() => {
              deferredRafId = 0;
              if (deferredDone) return;
              deferredTimerId = setTimeout(() => {
                deferredTimerId = null;
                flushDeferredMount();
              }, 0);
            });
          } else {
            deferredTimerId = setTimeout(() => {
              deferredTimerId = null;
              flushDeferredMount();
            }, 16);
          }
        } else {
          finalizeDetailBodyAfterMountClient();
          if (!isSeedOnly) {
            scheduleDetailBackgroundVideoTeaserClient(tr, autoOpenTrailer && !detailAutoOpenTrailerCancelled);
          } else if (autoOpenTrailer) {
            syncDetailCinemaDockUiClient();
            wakeDetailCinemaDockClient();
          }
        }

        if (typeof syncExpandableDescriptionsOverflowClient === "function") {
          requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient(m));
          if (!isTvModeNow) {
            setTimeout(() => {
              if (m && m.firstElementChild) syncExpandableDescriptionsOverflowClient(m);
            }, 160);
            if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === "function") {
              document.fonts.ready.then(() => {
                if (m && m.firstElementChild) syncExpandableDescriptionsOverflowClient(m);
              }).catch(() => {});
            }
          }
        }
        if (window._detailMarqueeRefreshTimer) {
          clearTimeout(window._detailMarqueeRefreshTimer);
          window._detailMarqueeRefreshTimer = null;
        }
        if (typeof window.refreshModalAndEpisodeMarquees === "function") {
          window._detailMarqueeRefreshTimer = setTimeout(() => {
            window._detailMarqueeRefreshTimer = null;
            if (m && m.firstElementChild) {
              window.refreshModalAndEpisodeMarquees(m);
            }
          }, isTvModeNow ? 220 : 60);
        }
        const isInitVisCand = (el) => typeof window.isSpatialElTrulyVisibleClient === "function"
          ? window.isSpatialElTrulyVisibleClient(el)
          : Boolean(el && !el.disabled && !el.hidden && el.style.display !== "none" && el.offsetParent !== null);
        const initialFocusEl = (autoOpenTrailer && !detailAutoOpenTrailerCancelled)
          ? ([
              document.getElementById("detailCinemaPlayBtn"),
              document.getElementById("detailCinemaModeBtn"),
              document.getElementById("detailCinemaTopCloseBtn")
            ].find(isInitVisCand) || null)
          : ([
              m.querySelector("#detailPrimaryPlayBtn"),
              m.querySelector("#detailTrailerBtn"),
              m.querySelector("#modalWishlistBtn"),
              m.querySelector(".detail-btn-play-white"),
              m.querySelector(".detail-btn-glass"),
              document.getElementById("topBarBackBtn")
            ].find(isInitVisCand) || null);
        if (initialFocusEl && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(initialFocusEl, false);
        }
      }

      function syncDetailFocusBoxHintClient(focusedEl) {
        const drawerEl = document.getElementById("detailCreditsDrawerEl");
        const hintEl = document.getElementById("detailFocusBoxHintEl");
        if (!drawerEl || !hintEl) return;
        const isActive = drawerEl.getAttribute("data-focus-group-active") === "1";
        if (!isActive) {
          hintEl.textContent = "Enter · Einträge wählen";
          return;
        }
        const activePill = (focusedEl && focusedEl.closest && drawerEl.contains(focusedEl))
          ? focusedEl.closest(".detail-credit-pill")
          : null;
        const customHint = activePill ? String(activePill.getAttribute("data-focus-hint") || "").trim() : "";
        hintEl.textContent = customHint
          ? ("Enter · " + customHint + " · Esc · Verlassen")
          : "Esc · Box verlassen";
      }
      window.syncDetailFocusBoxHintClient = syncDetailFocusBoxHintClient;

      function setDetailInfoFocusGroupActiveClient(active, restoreBoxFocus = false) {
        const drawerEl = document.getElementById("detailCreditsDrawerEl");
        if (!drawerEl || !drawerEl.classList.contains("detail-info-focus-box")) return false;
        const nextActive = Boolean(active);
        if (nextActive) {
          drawerEl.setAttribute("data-focus-group-active", "1");
          drawerEl.classList.add("is-focus-group-active");
        } else {
          drawerEl.removeAttribute("data-focus-group-active");
          drawerEl.classList.remove("is-focus-group-active");
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof invalidateSpatialTickRectCache === "function") invalidateSpatialTickRectCache();
        if (nextActive) {
          const isPillVis = (p) => typeof window.isSpatialElTrulyVisibleClient === "function"
            ? window.isSpatialElTrulyVisibleClient(p)
            : Boolean(p && !p.disabled && !p.hidden && p.offsetParent !== null);
          const firstNested = Array.from(drawerEl.querySelectorAll(".detail-credit-pill")).find(isPillVis) || null;
          if (firstNested) {
            syncDetailFocusBoxHintClient(firstNested);
            if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              jumpSpatialFocus(firstNested, false, "down");
            }
            return true;
          }
          drawerEl.removeAttribute("data-focus-group-active");
          drawerEl.classList.remove("is-focus-group-active");
          syncDetailFocusBoxHintClient(null);
          return false;
        }
        syncDetailFocusBoxHintClient(null);
        if (restoreBoxFocus && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(drawerEl, false, "up");
          return true;
        }
        return nextActive;
      }
      window.setDetailInfoFocusGroupActiveClient = setDetailInfoFocusGroupActiveClient;

      function onDetailInfoFocusBoxClickClient(ev) {
        if (ev && ev.target && ev.target.closest && ev.target.closest(".detail-credit-pill")) {
          return;
        }
        if (ev && ev.detail > 0 && typeof shouldUseAutoSpatialFocusClient === "function" && !shouldUseAutoSpatialFocusClient()) {
          return;
        }
        const drawerEl = document.getElementById("detailCreditsDrawerEl");
        if (!drawerEl || !drawerEl.classList.contains("detail-info-focus-box")) return;
        const isActive = drawerEl.getAttribute("data-focus-group-active") === "1";
        if (!isActive) {
          if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
          if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
          setDetailInfoFocusGroupActiveClient(true, false);
        }
      }
      window.onDetailInfoFocusBoxClickClient = onDetailInfoFocusBoxClickClient;

      function toggleDetailCreditsDrawerClient(ev, forceOpen) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const drawerEl = document.getElementById("detailCreditsDrawerEl");
        if (!drawerEl) return;
        const isActive = drawerEl.getAttribute("data-focus-group-active") === "1";
        const willActivate = typeof forceOpen === "boolean" ? forceOpen : !isActive;
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
        setDetailInfoFocusGroupActiveClient(willActivate, !willActivate);
      }

      let _detailBelowFoldObserver = null;
      let _detailBelowFoldScrollCleanup = null;

      function disconnectDetailBelowFoldObserverClient() {
        window._triggerDeferredDetailSeasonLoadClient = null;
        if (_detailBelowFoldObserver) {
          try { _detailBelowFoldObserver.disconnect(); } catch (_e) {}
          _detailBelowFoldObserver = null;
        }
        if (_detailBelowFoldScrollCleanup) {
          try { _detailBelowFoldScrollCleanup(); } catch (_e) {}
          _detailBelowFoldScrollCleanup = null;
        }
      }
      window.disconnectDetailBelowFoldObserverClient = disconnectDetailBelowFoldObserverClient;

      function scheduleOrLoadDetailSeasonClient(seriesId, seasonNum, forceImmediate = false, detailObj = null) {
        window._triggerDeferredDetailSeasonLoadClient = null;
        const parsedS = Number(seasonNum ?? 1);
        const alreadyCollapsed = Boolean(typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient());
        const v1HitNow = typeof window.lookupTelePortV1CatalogEntryClient === "function"
          ? window.lookupTelePortV1CatalogEntryClient("s", seriesId)
          : null;
        const vipBit = (typeof canCurrentUserRequestBotStreamClient === "function" ? canCurrentUserRequestBotStreamClient() : (typeof isCurrentUserVip === "function" && isCurrentUserVip())) || Boolean(v1HitNow);
        const sCacheKey = String(seriesId) + "_" + String(parsedS) + "_" + (vipBit ? "vip" : "std");
        const hasWarmSeasonCache = Boolean(
          (typeof clientSeasonCache !== "undefined" && clientSeasonCache instanceof Map && clientSeasonCache.has(sCacheKey)) ||
          (typeof hasFreshBrowserApiCacheClient === "function" && hasFreshBrowserApiCacheClient(API_BASE + "/season?seriesId=" + encodeURIComponent(seriesId) + "&season=" + encodeURIComponent(parsedS)))
        );
        const isZeroWorkerOrPureV1 = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline ||
          (detailObj && detailObj._isPureV1Detail && v1HitNow)
        );
        if (forceImmediate || alreadyCollapsed || hasWarmSeasonCache || isZeroWorkerOrPureV1) {
          loadSeason(seriesId, parsedS, false);
          return;
        }
        // Cloudflare Free Worker schonen: /api/tma/season erst laden, wenn der Nutzer wirklich in Zone 1 (Episoden) wechselt!
        let seasonTriggered = false;
        const triggerSeason = () => {
          if (seasonTriggered) return;
          seasonTriggered = true;
          if (window._triggerDeferredDetailSeasonLoadClient === triggerSeason) {
            window._triggerDeferredDetailSeasonLoadClient = null;
          }
          if (!state.activeDetails || String(state.activeDetails.id) !== String(seriesId)) return;
          loadSeason(seriesId, parsedS, false);
        };
        window._triggerDeferredDetailSeasonLoadClient = triggerSeason;
      }

      function scheduleDetailBelowFoldLazyLoadClient(type, itemId, collectionId) {
        const savedDeferredSeasonTrigger = window._triggerDeferredDetailSeasonLoadClient;
        disconnectDetailBelowFoldObserverClient();
        window._triggerDeferredDetailSeasonLoadClient = savedDeferredSeasonTrigger;
        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        const simWrap = document.getElementById("detailSimilarSectionWrap");
        let fired = false;
        const triggerBoth = () => {
          if (fired) return;
          fired = true;
          window._triggerDetailBelowFoldNowClient = null;
          if (_detailBelowFoldObserver) {
            try { _detailBelowFoldObserver.disconnect(); } catch (_e) {}
            _detailBelowFoldObserver = null;
          }
          const activeNormType = state.activeDetails
            ? ((state.activeDetails.typeCode === "s" || state.activeDetails.media_type === "tv" || state.activeDetails.type === "s") ? "s" : "m")
            : "";
          if (!state.activeDetails || String(state.activeDetails.id) !== String(itemId) || activeNormType !== (type === "s" ? "s" : "m")) return;
          if (collectionId) {
            autoLoadCollectionInDetailClient(collectionId, itemId);
          }
          autoLoadSimilarInDetailClient(type, itemId);
        };
        window._triggerDetailBelowFoldNowClient = triggerBoth;
        if (!modalBackdrop || !simWrap || typeof IntersectionObserver === "undefined") {
          triggerBoth();
          return;
        }
        _detailBelowFoldScrollCleanup = () => {
          if (window._triggerDetailBelowFoldNowClient === triggerBoth) {
            window._triggerDetailBelowFoldNowClient = null;
          }
        };
        try {
          _detailBelowFoldObserver = new IntersectionObserver((entries) => {
            // Niemals /similar & /collections im Worker auslösen, solange der Nutzer noch oben auf der Hero-Bühne (Zone 0) steht!
            const inZone0Only = Boolean(
              typeof isDetailCurtainCollapsedClient === "function" &&
              !isDetailCurtainCollapsedClient() &&
              modalBackdrop.scrollTop < 120
            );
            if (inZone0Only) return;
            for (const entry of entries) {
              if (entry.isIntersecting) {
                triggerBoth();
                break;
              }
            }
          }, { root: modalBackdrop, rootMargin: "120px 0px" });
          _detailBelowFoldObserver.observe(simWrap);
        } catch (_e) {
          triggerBoth();
        }
      }

      let activeDetailReqSeq = 0;
      let activeSeasonReqSeq = 0;

      function buildTelePortV1DetailObjectClient(type, id, v1Hit, seedItem, preTitle, prePoster) {
        if (!v1Hit || !v1Hit.entry) return null;
        const ent = v1Hit.entry;
        const meta = (ent.meta && typeof ent.meta === "object") ? ent.meta : {};
        const v1Qual = (Array.isArray(ent.quality_badges) && ent.quality_badges[0]) || String(meta.quality || "1080p");
        const genresArr = Array.isArray(meta.genres)
          ? meta.genres.map(String).filter(Boolean)
          : typeof meta.genres === "string"
            ? meta.genres.split(",").map(s => s.trim()).filter(Boolean)
            : [];
        const relDate = String(meta.release_date || meta.first_air_date || "");
        const yearStr = meta.year ? String(meta.year) : (relDate.length >= 4 ? relDate.slice(0, 4) : "K.A.");
        const epIdxObj = (meta.episodes_index && typeof meta.episodes_index === "object") ? meta.episodes_index : null;
        const indexedSeasons = extractSeasonsFromEpisodesIndexClient(epIdxObj);
        const v1SeasonCounts = {};
        if (epIdxObj) {
          for (const sk of Object.keys(epIdxObj)) {
            if (Array.isArray(epIdxObj[sk]) && epIdxObj[sk].length > 0) {
              v1SeasonCounts[sk] = epIdxObj[sk].length;
            }
          }
        }
        const resolvedPoster = typeof pickTmdbPosterRawClient === "function"
          ? (pickTmdbPosterRawClient(meta) || pickTmdbPosterRawClient(ent) || seedItem?.poster_path || prePoster || "")
          : String(meta.poster_path || meta.poster || meta.poster_url || seedItem?.poster_path || prePoster || "");
        const resolvedBackdrop = typeof pickTmdbBackdropRawClient === "function"
          ? (pickTmdbBackdropRawClient(meta) || pickTmdbBackdropRawClient(ent) || seedItem?.backdrop_path || "")
          : String(meta.backdrop_path || meta.backdrop || meta.backdrop_url || seedItem?.backdrop_path || "");
        const positiveIndexedSeasons = indexedSeasons.filter(n => n > 0);
        const firstSeasonPick = positiveIndexedSeasons.length > 0
          ? positiveIndexedSeasons[0]
          : (indexedSeasons.length > 0 ? indexedSeasons[0] : 1);
        return {
          ...(seedItem || {}),
          ok: true,
          id: Number(id),
          tmdb_id: Number(id),
          typeCode: type,
          media_id: v1Hit.mediaId,
          _tpV1MediaId: v1Hit.mediaId,
          _isSeedStageOnly: false,
          _isPureV1Detail: true,
          title: String(meta.title || meta.name || seedItem?.title || preTitle || ("Titel #" + id)),
          original_title: String(meta.original_title || ""),
          year: yearStr || "K.A.",
          releaseDate: relDate,
          overview: String(meta.overview || seedItem?.overview || "Keine deutsche Beschreibung hinterlegt."),
          poster_path: resolvedPoster,
          backdrop_path: resolvedBackdrop,
          episodes_index: epIdxObj || undefined,
          seasonCounts: type === "s" ? v1SeasonCounts : undefined,
          vote: Number(meta.vote_average || seedItem?.vote_average || 0) > 0 ? Number(meta.vote_average || seedItem?.vote_average || 0).toFixed(1) : "0.0",
          vote_average: Number(meta.vote_average || seedItem?.vote_average || 0),
          fsk: String(meta.fsk || seedItem?.fsk || "FSK Keine Angabe"),
          genres: genresArr.length > 0 ? genresArr.join(", ") : String(seedItem?.genres || "Keine Angabe"),
          vipQuality: v1Qual,
          vipStreamCount: Math.max(1, Number(meta.source_count || 1)),
          isSaved: typeof isMediaSavedInWatchlistClient === "function"
            ? isMediaSavedInWatchlistClient(type, id)
            : ((typeof savedKeysSet !== "undefined" && (savedKeysSet.has(v1Hit.mediaId) || savedKeysSet.has(type + "_" + id))) ||
                Boolean(window.TelePortCatalog && typeof window.TelePortCatalog.isInWatchlist === "function" && window.TelePortCatalog.isInWatchlist(v1Hit.mediaId))),
          seasons: type === "s" ? (indexedSeasons.length > 0 ? indexedSeasons : [1]) : undefined,
          firstVipSeason: type === "s" ? firstSeasonPick : undefined,
          files: type === "m" ? [{
            telegram_file_id: "tpv1:" + v1Hit.mediaId,
            quality: v1Qual,
            codec: "E2E",
            tags: "TelePort V1 Direkt-Stream",
            versionLabel: "TelePort V1 Direkt-Stream",
            _isTelePortV1Synthetic: true,
            _tpV1MediaId: v1Hit.mediaId
          }] : []
        };
      }

      async function openDetails(type, id, autoOpenTrailer = false, preTitle = "", prePoster = "", forceSeasonNum = null) {
        if (typeof lastCardLongPressAt !== "undefined" && Date.now() - lastCardLongPressAt < 650) {
          return;
        }
        const reqSeq = ++activeDetailReqSeq;
        activeSeasonReqSeq++;
        if (typeof personSpotlightReqSeq === "number") personSpotlightReqSeq++;
        if (typeof modalPosterPickerReqSeq === "number") modalPosterPickerReqSeq++;
        if (typeof modalRemapSearchReqSeq === "number") modalRemapSearchReqSeq++;
        if (typeof tpV1MovieQualitiesReqSeq === "number") tpV1MovieQualitiesReqSeq++;
        if (typeof epCorrSearchReqSeq === "number") epCorrSearchReqSeq++;
        if (typeof stopDetailBackgroundVideoTeaserClient === "function") {
          stopDetailBackgroundVideoTeaserClient();
        }
        if (typeof window.disconnectDetailBelowFoldObserverClient === "function") {
          window.disconnectDetailBelowFoldObserverClient();
        }
        if (typeof resetDetailStreamDrawersStateClient === "function") {
          resetDetailStreamDrawersStateClient();
        }
        if (typeof activeEpisodeCorrectionState !== "undefined") activeEpisodeCorrectionState = null;
        if (typeof activeMediaReportState !== "undefined") activeMediaReportState = null;
        if (typeof activeEpisodeStoryState !== "undefined") activeEpisodeStoryState = null;
        if (typeof lastSubModalTriggerEl !== "undefined") lastSubModalTriggerEl = null;
        const prevSpotRoot = document.getElementById("personSpotlightOverlayRoot");
        if (prevSpotRoot && prevSpotRoot.firstElementChild) tpClearElClient(prevSpotRoot);
        const prevSubRoot = document.getElementById("subModalOverlayRoot");
        if (prevSubRoot && prevSubRoot.firstElementChild) tpClearElClient(prevSubRoot);
        window._activeModalArchiveDownloads = [];
        versionsTabSeasonFilter = -1;
        versionsTabPreferredProfile = "auto";
        activeSeasonCacheEpisodes = [];
        activeSeasonCacheSeriesId = null;
        activeSeasonCacheSeason = null;
        detailAutoOpenTrailerCancelled = false;
        if (typeof modalDeliveryConfigExpanded !== "undefined") {
          modalDeliveryConfigExpanded = false;
        }
        state.openedFromRandom = Boolean(window._openingViaRandomDice);
        window._openingViaRandomDice = false;
        if (typeof closeSearchGenreDropdownOverlay === "function") {
          closeSearchGenreDropdownOverlay(false);
        }
        if (typeof hideTmaMobileKeyboardClient === "function") {
          hideTmaMobileKeyboardClient();
        }
        if (typeof stopHeroBackgroundVideoTeaserClient === "function") {
          stopHeroBackgroundVideoTeaserClient();
        }
        saveModalReturnFocusTarget(type, id);
        const v1ImmediateHit = typeof window.lookupTelePortV1CatalogEntryClient === "function"
          ? window.lookupTelePortV1CatalogEntryClient(type, id)
          : (window.TelePortCatalog && typeof window.TelePortCatalog.getCatalogItem === "function"
              ? (() => {
                  const mid = (type === "s" ? "tv_" : "m_") + id;
                  const ent = window.TelePortCatalog.getCatalogItem(mid) || (type === "s" ? window.TelePortCatalog.getCatalogItem("s_" + id) : null);
                  return ent ? { entry: ent, mediaId: String(ent.media_id || mid) } : null;
                })()
              : null);
        const v1ImmediateMeta = (v1ImmediateHit && v1ImmediateHit.entry && v1ImmediateHit.entry.meta && typeof v1ImmediateHit.entry.meta === "object")
          ? v1ImmediateHit.entry.meta
          : null;
        const v1ImmediatePoster = v1ImmediateMeta
          ? (typeof pickTmdbPosterRawClient === "function" ? (pickTmdbPosterRawClient(v1ImmediateMeta) || pickTmdbPosterRawClient(v1ImmediateHit.entry)) : (v1ImmediateMeta.poster_path || v1ImmediateMeta.poster || v1ImmediateMeta.poster_url || ""))
          : "";
        const v1ImmediateBackdrop = v1ImmediateMeta
          ? (typeof pickTmdbBackdropRawClient === "function" ? (pickTmdbBackdropRawClient(v1ImmediateMeta) || pickTmdbBackdropRawClient(v1ImmediateHit.entry)) : (v1ImmediateMeta.backdrop_path || v1ImmediateMeta.backdrop || v1ImmediateMeta.backdrop_url || ""))
          : "";
        let seedItem = findPreloadedSeedItemClient(type, id, preTitle || v1ImmediateMeta?.title || v1ImmediateMeta?.name || "", prePoster || v1ImmediatePoster);
        const v1ImmediateDetail = (v1ImmediateHit && v1ImmediateHit.entry)
          ? buildTelePortV1DetailObjectClient(type, id, v1ImmediateHit, seedItem, preTitle, prePoster)
          : null;
        if (v1ImmediateDetail) {
          seedItem = v1ImmediateDetail;
        }
        const kidsProfileActiveOpen = typeof window.isKidsProfileActiveClient === "function" && window.isKidsProfileActiveClient();
        const kidsMaxFskOpen = typeof window.getActiveProfileMaxFskClient === "function" ? window.getActiveProfileMaxFskClient() : 12;
        const abortKidsBlockedDetailClient = (reasonText) => {
          setBusyState(false);
          try {
            const modalRootEl = document.getElementById("modalRoot");
            if (modalRootEl && modalRootEl.firstElementChild) {
              if (typeof closeDetailModal === "function") closeDetailModal();
              else tpClearElClient(modalRootEl);
            }
          } catch (_e) {}
          state.activeDetails = null;
          if (typeof window.scrubBlockedDeepLinkUrlParamsClient === "function") {
            window.scrubBlockedDeepLinkUrlParamsClient();
          }
          if (typeof window.notifyKidsProfileBlockedMediaClient === "function") {
            window.notifyKidsProfileBlockedMediaClient(reasonText, () => {
              openDetails(type, id, autoOpenTrailer, preTitle, prePoster, forceSeasonNum);
            });
          }
        };
        const preResolvedFskAge = (kidsProfileActiveOpen && typeof window.resolveFskAgeForMediaClient === "function")
          ? window.resolveFskAgeForMediaClient(type, id, seedItem)
          : null;
        if (kidsProfileActiveOpen && preResolvedFskAge !== null && preResolvedFskAge > kidsMaxFskOpen) {
          abortKidsBlockedDetailClient("FSK " + String(preResolvedFskAge));
          return;
        }
        // Im Kinder-Profil darf ein Titel mit noch unbekannter FSK ("FSK ?") erst nach verifizierter FSK-Prüfung
        // im Verlauf landen oder als 0ms-Sofort-Bühne angezeigt werden (Fail-Closed).
        const canPreviewBeforeVerify = !kidsProfileActiveOpen || (preResolvedFskAge !== null && preResolvedFskAge <= kidsMaxFskOpen);
        let tvSyncDetailNotified = false;
        const emitTvSyncDetailOpenedOnceClient = (resolvedTitle) => {
          if (tvSyncDetailNotified) return;
          tvSyncDetailNotified = true;
          if (typeof window.notifyTvSyncDetailOpenedClient === "function") {
            window.notifyTvSyncDetailOpenedClient(type, Number(id), Boolean(autoOpenTrailer), resolvedTitle || preTitle || (seedItem && seedItem.title) || "");
          }
        };
        if (canPreviewBeforeVerify) {
          if (seedItem) {
            addRecentViewedItem(seedItem, type);
          } else if (id && (preTitle || prePoster)) {
            addRecentViewedItem({ id, title: preTitle, poster_path: prePoster }, type);
          }
          emitTvSyncDetailOpenedOnceClient(preTitle || (seedItem && seedItem.title) || "");
        }
        if (typeof window.refreshTvSyncDevicesLazyClient === "function") {
          window.refreshTvSyncDevicesLazyClient(false);
        }
        const vipAllowed = (typeof canCurrentUserRequestBotStreamClient === "function" ? canCurrentUserRequestBotStreamClient() : isCurrentUserVip()) || Boolean(v1ImmediateHit);
        const cacheKey = type + "_" + id + "_" + (vipAllowed ? "vip" : "std");
        const cachedEntry = clientDetailsCache.get(cacheKey);
        const detailsTtlMs = (typeof CLIENT_DETAILS_TTL_MS === "number") ? CLIENT_DETAILS_TTL_MS : CLIENT_CACHE_TTL_MS;
        const hasValidCache = Boolean(cachedEntry && (Date.now() - cachedEntry.ts < detailsTtlMs));

        if (!hasValidCache && seedItem && canPreviewBeforeVerify) {
          // 0ms SOFORT-BÜHNE: Vorhandene Daten aus dem Hero-Slider / TelePortCatalog sofort rendern!
          state.activeDetails = { ...seedItem, typeCode: type, id: seedItem.id || id };
          renderOrPatchDetailStageClient(type, id, state.activeDetails, forceSeasonNum, autoOpenTrailer, false);
        } else if (!hasValidCache) {
          setBusyState(true, "⏳ Lade Details...");
        }

        // Reine V1-Datenbank oder 0-Worker-Offline-Modus ohne Server-Klartext/TMDB:
        // Falls ein lokaler TMDB-Fallback-Key hinterlegt ist, laden wir die vollständigen TMDB-Details direkt im Browser nach!
        const isZeroWorkerEnvOpen = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        const isOfflineOrServerUnavailableOpen = Boolean(
          isZeroWorkerEnvOpen || window._tpLastWorkerOffline || window._tpServerDetailsUnavailable || state._v1OnlyDiscoverMode || state._v1OnlySearchMode
        );
        const hasLocalTmdbOpen = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
        if (!hasValidCache && !hasLocalTmdbOpen && ((v1ImmediateDetail && isOfflineOrServerUnavailableOpen) || (isZeroWorkerEnvOpen && seedItem))) {
          if (kidsProfileActiveOpen && typeof window.isMediaAllowedByActiveProfileClient === "function") {
            const checkObj = v1ImmediateDetail || seedItem;
            if (!window.isMediaAllowedByActiveProfileClient(checkObj, type, (checkObj && checkObj.id) || id)) {
              const reasonOff = typeof window.getKidsProfileBlockReasonClient === "function"
                ? window.getKidsProfileBlockReasonClient(checkObj, type, (checkObj && checkObj.id) || id)
                : "FSK unbekannt (FSK ?)";
              abortKidsBlockedDetailClient(reasonOff);
              return;
            }
          }
          const resolvedOfflineDetailId = (v1ImmediateDetail && v1ImmediateDetail.id) || (seedItem && seedItem.id) || id;
          emitTvSyncDetailOpenedOnceClient((v1ImmediateDetail && v1ImmediateDetail.title) || (seedItem && seedItem.title) || preTitle || "");
          if (window._pendingModalAdminAction === "poster") {
            window._pendingModalAdminAction = null;
            toggleModalPosterPicker(type, resolvedOfflineDetailId);
          } else if (window._pendingModalAdminAction === "remap") {
            window._pendingModalAdminAction = null;
            toggleModalRemapBox(type, resolvedOfflineDetailId);
          }
          return;
        }

        let triedDirectLocalOpen = false;
        const mergeV1ImmediateIntoDetailClient = (detailObj) => {
          if (!detailObj || typeof detailObj !== "object") return detailObj;
          if (!detailObj.backdrop_path && v1ImmediateBackdrop) detailObj.backdrop_path = v1ImmediateBackdrop;
          if (!detailObj.poster_path && v1ImmediatePoster) detailObj.poster_path = v1ImmediatePoster;
          if (v1ImmediateDetail) {
            if (!detailObj.media_id && v1ImmediateDetail.media_id) detailObj.media_id = v1ImmediateDetail.media_id;
            if (!detailObj._tpV1MediaId && v1ImmediateDetail._tpV1MediaId) detailObj._tpV1MediaId = v1ImmediateDetail._tpV1MediaId;
            if (!detailObj.vipQuality && v1ImmediateDetail.vipQuality) detailObj.vipQuality = v1ImmediateDetail.vipQuality;
            if (!detailObj.vipStreamCount && v1ImmediateDetail.vipStreamCount) detailObj.vipStreamCount = v1ImmediateDetail.vipStreamCount;
            if (type === "s" && v1ImmediateDetail.firstVipSeason && !detailObj.firstVipSeason) detailObj.firstVipSeason = v1ImmediateDetail.firstVipSeason;
            if (type === "m" && (!Array.isArray(detailObj.files) || detailObj.files.length === 0) && Array.isArray(v1ImmediateDetail.files) && v1ImmediateDetail.files.length > 0) {
              detailObj.files = v1ImmediateDetail.files;
            }
            if (v1ImmediateDetail.episodes_index && !detailObj.episodes_index) {
              detailObj.episodes_index = v1ImmediateDetail.episodes_index;
            }
            if (v1ImmediateDetail.seasonCounts) {
              detailObj.seasonCounts = { ...v1ImmediateDetail.seasonCounts, ...(detailObj.seasonCounts || {}) };
            }
          }
          return detailObj;
        };

        try {
          let d = null;
          const useDirectLocalOpen = Boolean(
            isOfflineOrServerUnavailableOpen ||
            (typeof shouldUseDirectLocalTmdbFastPathClient === "function" && shouldUseDirectLocalTmdbFastPathClient())
          );
          if (hasValidCache) {
            d = cachedEntry.data;
          } else if (useDirectLocalOpen && hasLocalTmdbOpen && typeof fetchLocalTmdbDetailsFallbackClient === "function") {
            triedDirectLocalOpen = true;
            d = await fetchLocalTmdbDetailsFallbackClient(type, id);
            if ((!d || d.ok === false) && !isOfflineOrServerUnavailableOpen && window._tpLastWorkerOffline !== true) {
              d = typeof fetchMediaDetailsDedupClient === "function"
                ? await fetchMediaDetailsDedupClient(type, id)
                : await apiFetchJson(API_BASE + "/details?type=" + type + "&id=" + encodeURIComponent(id));
            }
          } else {
            d = typeof fetchMediaDetailsDedupClient === "function"
              ? await fetchMediaDetailsDedupClient(type, id)
              : await apiFetchJson(API_BASE + "/details?type=" + type + "&id=" + encodeURIComponent(id));
          }
          if (!d || d.ok === false) {
            throw new Error(d?.error || "Titeldetails konnten nicht geladen werden.");
          }
          mergeV1ImmediateIntoDetailClient(d);
          if (!hasValidCache) {
            if (typeof setLruMapEntryClient === "function") {
              setLruMapEntryClient(clientDetailsCache, cacheKey, { data: d, ts: Date.now() }, CLIENT_DETAILS_CACHE_MAX);
            } else {
              clientDetailsCache.set(cacheKey, { data: d, ts: Date.now() });
            }
            if (typeof schedulePersistDetailsCacheClient === "function") {
              schedulePersistDetailsCacheClient();
            }
          }
          // Race-Condition-Schutz: Falls inzwischen ein anderer Titel geöffnet oder das Modal geschlossen wurde, veraltete Antwort verwerfen
          if (reqSeq !== activeDetailReqSeq) {
            return;
          }
          // Fail-Closed FSK-Schutz nach Detail-Abruf (blockiert FSK 16, FSK 18 UND FSK ? im Kinder-Profil)
          if (kidsProfileActiveOpen && typeof window.isMediaAllowedByActiveProfileClient === "function") {
            if (!window.isMediaAllowedByActiveProfileClient(d, type, d.id || id)) {
              const reasonDet = typeof window.getKidsProfileBlockReasonClient === "function"
                ? window.getKidsProfileBlockReasonClient(d, type, d.id || id)
                : "FSK unbekannt (FSK ?)";
              abortKidsBlockedDetailClient(reasonDet);
              return;
            }
          }
          if (seedItem && seedItem._showTranslatedOverviewDe && seedItem._translatedOverviewDe) {
            d._translatedOverviewDe = seedItem._translatedOverviewDe;
            d._showTranslatedOverviewDe = true;
            d._originalOverviewEn = seedItem._originalOverviewEn || d.overview || "";
          }
          if ((d.savedSkipped || (typeof isLocalSavedKeysHydratedClient === "function" && isLocalSavedKeysHydratedClient())) && typeof savedKeysSet !== "undefined") {
            d.isSaved = typeof isMediaSavedInWatchlistClient === "function"
              ? isMediaSavedInWatchlistClient(type, d.id || id)
              : (savedKeysSet.has((type === "s" ? "tv_" : "m_") + (d.id || id)) || (type === "s" && savedKeysSet.has("s_" + (d.id || id))));
          }
          state.activeDetails = { ...d, typeCode: type, id: d.id || id };
          if (d.botUsername) state.botUsername = d.botUsername;
          if (d.isSaved) savedKeysSet.add(typeof toCanonicalMediaIdClient === "function" ? toCanonicalMediaIdClient(type, d.id || id) : ((type === "s" ? "tv_" : "m_") + (d.id || id)));
          addRecentViewedItem(d, type);
          emitTvSyncDetailOpenedOnceClient(d.title || d.name || preTitle || "");

          renderOrPatchDetailStageClient(type, id, state.activeDetails, forceSeasonNum, autoOpenTrailer, Boolean(!hasValidCache && seedItem && canPreviewBeforeVerify));

          if (window._pendingModalAdminAction === "poster") {
            window._pendingModalAdminAction = null;
            toggleModalPosterPicker(type, d.id || id);
          } else if (window._pendingModalAdminAction === "remap") {
            window._pendingModalAdminAction = null;
            toggleModalRemapBox(type, d.id || id);
          } else if (window._pendingEpisodeCorrectionArgs) {
            const pendingArgs = window._pendingEpisodeCorrectionArgs;
            window._pendingEpisodeCorrectionArgs = null;
            setTimeout(() => {
              if (reqSeq === activeDetailReqSeq) openEpisodeCorrectionModal(pendingArgs);
            }, 260);
          }
        } catch (err) {
          clientDetailsCache.delete(cacheKey);
          const errStatus = Number(err?.httpStatus || 0);
          const errMsgStr = String(err?.message || "");
          if (errStatus === 0 || errStatus >= 502) {
            window._tpLastWorkerOffline = true;
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
          }
          if (v1ImmediateDetail && (errStatus === 404 || errStatus === 501 || /tmdb_api_key|kein tmdb|no tmdb|not found|nicht gefunden/i.test(errMsgStr))) {
            if (state._v1OnlyDiscoverMode || state._v1OnlySearchMode || /tmdb_api_key|kein tmdb|no tmdb/i.test(errMsgStr)) {
              window._tpServerDetailsUnavailable = true;
            }
          }
          if (reqSeq === activeDetailReqSeq && !triedDirectLocalOpen && hasLocalTmdbOpen && typeof fetchLocalTmdbDetailsFallbackClient === "function") {
            try {
              const localFallbackD = await fetchLocalTmdbDetailsFallbackClient(type, id);
              if (reqSeq !== activeDetailReqSeq) return;
              if (localFallbackD && localFallbackD.ok !== false) {
                mergeV1ImmediateIntoDetailClient(localFallbackD);
                if (typeof setLruMapEntryClient === "function") {
                  setLruMapEntryClient(clientDetailsCache, cacheKey, { data: localFallbackD, ts: Date.now() }, CLIENT_DETAILS_CACHE_MAX);
                } else {
                  clientDetailsCache.set(cacheKey, { data: localFallbackD, ts: Date.now() });
                }
                if (typeof schedulePersistDetailsCacheClient === "function") {
                  schedulePersistDetailsCacheClient();
                }
                if (kidsProfileActiveOpen && typeof window.isMediaAllowedByActiveProfileClient === "function") {
                  if (!window.isMediaAllowedByActiveProfileClient(localFallbackD, type, localFallbackD.id || id)) {
                    const reasonFb = typeof window.getKidsProfileBlockReasonClient === "function"
                      ? window.getKidsProfileBlockReasonClient(localFallbackD, type, localFallbackD.id || id)
                      : "FSK unbekannt (FSK ?)";
                    abortKidsBlockedDetailClient(reasonFb);
                    return;
                  }
                }
                if (typeof isLocalSavedKeysHydratedClient === "function" && isLocalSavedKeysHydratedClient() && typeof savedKeysSet !== "undefined") {
                  localFallbackD.isSaved = typeof isMediaSavedInWatchlistClient === "function"
                    ? isMediaSavedInWatchlistClient(type, localFallbackD.id || id)
                    : (savedKeysSet.has((type === "s" ? "tv_" : "m_") + (localFallbackD.id || id)) || (type === "s" && savedKeysSet.has("s_" + (localFallbackD.id || id))));
                }
                state.activeDetails = { ...localFallbackD, typeCode: type, id: localFallbackD.id || id };
                addRecentViewedItem(localFallbackD, type);
                emitTvSyncDetailOpenedOnceClient(localFallbackD.title || localFallbackD.name || preTitle || "");
                renderOrPatchDetailStageClient(type, id, state.activeDetails, forceSeasonNum, autoOpenTrailer, Boolean(!hasValidCache && seedItem && canPreviewBeforeVerify));
                return;
              }
            } catch (_localDetCatchErr) {}
          }
          const v1OfflineHit = v1ImmediateHit || (typeof window.lookupTelePortV1CatalogEntryClient === "function"
            ? window.lookupTelePortV1CatalogEntryClient(type, id)
            : (window.TelePortCatalog && typeof window.TelePortCatalog.getCatalogItem === "function"
                ? (() => {
                    const mid = (type === "s" ? "tv_" : "m_") + id;
                    const ent = window.TelePortCatalog.getCatalogItem(mid) || (type === "s" ? window.TelePortCatalog.getCatalogItem("s_" + id) : null);
                    return ent ? { entry: ent, mediaId: String(ent.media_id || mid) } : null;
                  })()
                : null));
          if (reqSeq === activeDetailReqSeq && v1OfflineHit && v1OfflineHit.entry) {
            // Falls bereits über v1ImmediateDetail sofort gerendert, kein unnötiges Neu-Rendern
            if (!v1ImmediateDetail) {
              const offlineDetail = buildTelePortV1DetailObjectClient(type, id, v1OfflineHit, seedItem, preTitle, prePoster);
              if (offlineDetail) {
                if (kidsProfileActiveOpen && typeof window.isMediaAllowedByActiveProfileClient === "function") {
                  if (!window.isMediaAllowedByActiveProfileClient(offlineDetail, type, offlineDetail.id || id)) {
                    const reasonV1Off = typeof window.getKidsProfileBlockReasonClient === "function"
                      ? window.getKidsProfileBlockReasonClient(offlineDetail, type, offlineDetail.id || id)
                      : "FSK unbekannt (FSK ?)";
                    abortKidsBlockedDetailClient(reasonV1Off);
                    return;
                  }
                }
                state.activeDetails = offlineDetail;
                addRecentViewedItem(offlineDetail, type);
                emitTvSyncDetailOpenedOnceClient(offlineDetail.title || offlineDetail.name || preTitle || "");
                renderOrPatchDetailStageClient(type, id, state.activeDetails, forceSeasonNum, autoOpenTrailer, false);
              }
            }
          } else if (reqSeq === activeDetailReqSeq && !seedItem) {
            showHudToast("⚠️ Details konnten nicht geladen werden: " + (err?.message || "Server nicht erreichbar."));
          }
        } finally {
          if (reqSeq === activeDetailReqSeq) {
            setBusyState(false);
          }
        }
      }

      function switchDetailModalTab(tabName) {
        state.activeDetailTab = tabName;
      }

      // Hilfsfunktionen für Qualitäts-Ranking, Qualitäts-Badge & Episodentitel-Auflösung
      function getQualityRankScoreClient(qRaw) {
        const q = String(qRaw || "").toUpperCase();
        if (q.includes("2160") || q.includes("4K") || q.includes("UHD")) return 400;
        if (q.includes("1440") || q.includes("2K")) return 300;
        if (q.includes("1080") || q.includes("FHD")) return 200;
        if (q.includes("720") || q.includes("HD")) return 100;
        if (q.includes("576") || q.includes("480") || q.includes("SD")) return 50;
        return 150;
      }

      function formatQualityBadgeHtmlClient(qRaw, extraCodec) {
        const qClean = String(qRaw || "1080p").trim() || "1080p";
        const qUpper = qClean.toUpperCase();
        const cls = (qUpper.includes("2160") || qUpper.includes("4K"))
          ? "ep-quality-badge q-uhd"
          : (qUpper.includes("480") || qUpper.includes("576") || qUpper.includes("SD"))
            ? "ep-quality-badge q-sd"
            : "ep-quality-badge";
        const codecClean = String(extraCodec || "").trim();
        const label = codecClean && !/^(rar|archive)$/i.test(codecClean) ? (qClean + " · " + codecClean) : qClean;
        return '<span class="' + cls + '" title="Video-Qualität: ' + esc(label) + '">📺 ' + esc(label) + '</span>';
      }

      function resolveClientEpisodeTitle(seriesId, seasonNum, epNum, fileObj) {
        const sNum = Number(seasonNum !== undefined && seasonNum !== null ? seasonNum : (fileObj?.season_number ?? 1));
        const eNum = Number(epNum !== undefined && epNum !== null ? epNum : (fileObj?.episode_number ?? 1));
        if (fileObj) {
          const directTitle = String(fileObj.episode_title || fileObj.episodeTitle || fileObj.epName || "").trim();
          if (directTitle && !/^Folge\\s+\\d+$/i.test(directTitle)) return directTitle;
        }
        if (
          Array.isArray(activeSeasonCacheEpisodes) &&
          activeSeasonCacheEpisodes.length > 0 &&
          Number(activeSeasonCacheSeriesId) === Number(seriesId) &&
          (activeSeasonCacheSeason === null || Number(activeSeasonCacheSeason) === sNum)
        ) {
          const hit = activeSeasonCacheEpisodes.find(e => Number(e.season_number !== undefined && e.season_number !== null ? e.season_number : sNum) === sNum && Number(e.episode_number) === eNum);
          if (hit && hit.name && !/^Folge\\s+\\d+$/i.test(hit.name)) return String(hit.name).trim();
        }
        if (typeof clientSeasonCache !== "undefined" && clientSeasonCache instanceof Map) {
          const vipEntry = clientSeasonCache.get(seriesId + "_" + sNum + "_vip") || clientSeasonCache.get(seriesId + "_" + sNum + "_std");
          const eps = vipEntry?.data?.episodes;
          if (Array.isArray(eps)) {
            const hit = eps.find(e => Number(e.episode_number) === eNum);
            if (hit && hit.name && !/^Folge\\s+\\d+$/i.test(hit.name)) return String(hit.name).trim();
          }
        }
        const allFiles = (state.activeDetails && String(state.activeDetails.id) === String(seriesId) && Array.isArray(state.activeDetails.allStreamFiles))
          ? state.activeDetails.allStreamFiles
          : [];
        const fileWithTitle = allFiles.find(f => Number(f.season_number ?? 1) === sNum && Number(f.episode_number ?? 1) === eNum && (f.episode_title || f.episodeTitle));
        if (fileWithTitle) {
          return String(fileWithTitle.episode_title || fileWithTitle.episodeTitle).trim();
        }
        if (fileObj && fileObj.raw_filename) {
          const fn = String(fileObj.raw_filename).replace(/\\.(mp4|mkv|avi|m4v|ts|mov|webm|rar)$/i, "").replace(/[._]+/g, " ").trim();
          const m = fn.match(/S\\d{1,2}\\s*E\\d{1,3}\\s*[-–—:]?\\s*(.+?)(?:\\s+(?:1080p|720p|2160p|480p|4K|GERMAN|DL|WEB|BluRay|HDTV|x264|x265|HEVC|AVC)\\b|$)/i);
          if (m && m[1] && m[1].trim().length >= 2) {
            return m[1].trim();
          }
        }
        return "Folge " + eNum;
      }

      let versionsTabSeasonFilter = -1; // -1 = Alle Staffeln, >=0 = spezifische Staffel (inkl. Staffel 0 Specials)
      let versionsTabPreferredProfile = "auto"; // 'auto' oder spezifisches Profil für Auto-Fill

      function setVersionsTabSeasonFilterClient(seasonNum) {
        versionsTabSeasonFilter = seasonNum !== undefined && seasonNum !== null ? Number(seasonNum) : -1;
        refreshDetailModalVersionsTabDomClient();
      }

      function setVersionsTabPreferredProfileClient(profileKey) {
        versionsTabPreferredProfile = String(profileKey || "auto");
        refreshDetailModalVersionsTabDomClient();
      }

      function refreshDetailModalVersionsTabDomClient() {
        const panel = document.getElementById("flixTabPanel_versions");
        const d = state.activeDetails;
        if (!panel || !d) return;
        const focusedInPanel = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          panel.contains(currentSpatialEl)
        );
        const prevBtnOnclick = focusedInPanel ? (currentSpatialEl.getAttribute("onclick") || "") : "";
        const prevBtnIdx = focusedInPanel
          ? Array.from(panel.querySelectorAll("button, .btn, .season-tab-btn, .delivery-pill-btn")).indexOf(currentSpatialEl)
          : -1;
        const type = d.typeCode === "s" || Array.isArray(d.seasons) ? "s" : "m";
        const vipAllowed = (typeof canCurrentUserRequestBotStreamClient === "function" ? canCurrentUserRequestBotStreamClient() : isCurrentUserVip()) || isTelePortV1TitleObjClient(d, type, d?.id);
        const isZeroWorkerVer = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        const isAdminUser = Boolean(state.authUser?.isAdmin);
        const canReportMedia = Boolean(!isZeroWorkerVer && (isCurrentUserVip() || isAdminUser));
        tpMountSafeTemplateClient(panel, buildDetailModalVersionsTabHtml(d, type, vipAllowed, isAdminUser, canReportMedia));
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (focusedInPanel) {
          if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            const nextBtns = Array.from(panel.querySelectorAll("button, .btn, .season-tab-btn, .delivery-pill-btn"));
            const restored =
              (prevBtnOnclick ? nextBtns.find(el => el.getAttribute("onclick") === prevBtnOnclick) : null) ||
              panel.querySelector(".season-tab-btn.active, .delivery-pill-btn.active") ||
              (prevBtnIdx >= 0 && nextBtns.length ? nextBtns[Math.min(prevBtnIdx, nextBtns.length - 1)] : null) ||
              nextBtns[0] ||
              null;
            if (restored) {
              jumpSpatialFocus(restored, false);
            } else {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
            }
          } else {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
        }
        if (typeof window.refreshModalAndEpisodeMarquees === "function") {
          setTimeout(() => { if (panel.isConnected) window.refreshModalAndEpisodeMarquees(panel); }, 40);
        }
      }

      function buildDetailModalVersionsTabHtml(d, type, vipAllowed, isAdminUser, canReportMedia) {
        const allFiles = Array.isArray(d.allStreamFiles) && d.allStreamFiles.length > 0
          ? d.allStreamFiles
          : (Array.isArray(d.files) ? d.files : []);
        if (!vipAllowed && !isAdminUser) {
          return "";
        }
        if (allFiles.length === 0) {
          return '<div class="panel-box" style="margin:6px 0;text-align:center;color:var(--muted);font-size:12.5px">' +
            '<span class="ui-inline">' + uiIcoClient("info", "ui-ico-sm") + 'Für diesen Titel sind aktuell noch keine separaten Schnittfassungen oder Stream-Dateien in D1 hinterlegt.</span>' +
          '</div>';
        }

        // Staffeln ermitteln (bei Serien inklusive Staffel 0 Specials)
        const seasonSet = new Set();
        for (const f of allFiles) {
          if (!f) continue;
          const sn = Number(f.season_number ?? 1);
          if (sn >= 0) seasonSet.add(sn);
        }
        const availableSeasons = Array.from(seasonSet).sort((a, b) => a - b);
        const activeSeasonFilter = (type === "s" && versionsTabSeasonFilter >= 0 && seasonSet.has(versionsTabSeasonFilter))
          ? versionsTabSeasonFilter
          : -1;

        const filteredFiles = (type === "s" && activeSeasonFilter >= 0)
          ? allFiles.filter(f => f && Number(f.season_number ?? 1) === activeSeasonFilter)
          : allFiles;

        // Gruppiere Dateien nach Schnittfassung / Qualität
        const groupsMap = new Map();
        const profileCounts = new Map();
        for (const f of filteredFiles) {
          if (!f) continue;
          const isRar = String(f.codec || "").toUpperCase() === "RAR" || /^RAR/i.test(String(f.part || "")) || /\\.rar$/i.test(String(f.raw_filename || ""));
          const baseVer = isRar ? "RAR-Archiv" : (String(f.versionLabel || f.version_label || f.tags || "Originalfassung").trim() || "Originalfassung");
          const qualClean = String(f.quality || "1080p").trim() || "1080p";
          const groupKey = isRar ? baseVer : (baseVer + " · " + qualClean);
          if (!groupsMap.has(groupKey)) groupsMap.set(groupKey, []);
          groupsMap.get(groupKey).push(f);
          if (!isRar) {
            profileCounts.set(groupKey, (profileCounts.get(groupKey) || 0) + 1);
          }
        }

        // Staffel-Filterleiste oben im Versionen-Tab
        const seasonFilterBarHtml = (type === "s" && availableSeasons.length > 1) ? (
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:10px">' +
            '<span class="ui-inline" style="font-size:11.5px;font-weight:800;color:var(--muted)">' + uiIcoClient("tv", "ui-ico-xs") + 'Staffel-Filter:</span>' +
            '<button type="button" class="season-tab-btn ' + (activeSeasonFilter === -1 ? 'active' : '') + '" aria-pressed="' + (activeSeasonFilter === -1 ? 'true' : 'false') + '" style="padding:4px 10px;font-size:11.5px" onclick="setVersionsTabSeasonFilterClient(-1)">Alle Staffeln (' + allFiles.length + ')</button>' +
            availableSeasons.map(sn => {
              const cnt = allFiles.filter(f => f && Number(f.season_number ?? 1) === sn).length;
              const sLabel = sn === 0 ? "Staffel 0 (Specials)" : ("Staffel " + sn);
              return '<button type="button" class="season-tab-btn ' + (activeSeasonFilter === sn ? 'active' : '') + '" aria-pressed="' + (activeSeasonFilter === sn ? 'true' : 'false') + '" style="padding:4px 10px;font-size:11.5px" onclick="setVersionsTabSeasonFilterClient(' + sn + ')">' + esc(sLabel) + ' · ' + cnt + '</button>';
            }).join("") +
          '</div>'
        ) : '';

        // KOMPLETTE AUTO-FILL STAFFEL-ANSICHT (Standard bei Serien: Füllt fehlende Folgen einer Qualität/Version automatisch mit einer anderen Version auf!)
        let completeAutoFillHtml = "";
        if (type === "s") {
          const streamOnlyFiles = filteredFiles.filter(f => {
            if (!f) return false;
            const isRar = String(f.codec || "").toUpperCase() === "RAR" || /^RAR/i.test(String(f.part || "")) || /\\.rar$/i.test(String(f.raw_filename || ""));
            return !isRar && !f.is_download_only && !f.isDownloadOnly;
          });
          if (streamOnlyFiles.length > 0) {
            const sortedProfiles = Array.from(profileCounts.entries())
              .sort((a, b) => {
                if (b[1] !== a[1]) return b[1] - a[1];
                return getQualityRankScoreClient(b[0]) - getQualityRankScoreClient(a[0]);
              })
              .map(entry => entry[0]);
            const dominantProfile = (versionsTabPreferredProfile !== "auto" && sortedProfiles.includes(versionsTabPreferredProfile))
              ? versionsTabPreferredProfile
              : (sortedProfiles[0] || "Originalfassung · 1080p");

            // Gruppiere alle vorhandenen Episoden nach (Staffel, Folge)
            const epBuckets = new Map();
            const seasonsInScope = activeSeasonFilter >= 0 ? [activeSeasonFilter] : availableSeasons;
            for (const sn of seasonsInScope) {
              const sFiles = streamOnlyFiles.filter(f => Number(f.season_number ?? 1) === sn);
              for (const f of sFiles) {
                const en = Number(f.episode_number ?? 1);
                const bKey = sn + "_" + en;
                if (!epBuckets.has(bKey)) epBuckets.set(bKey, { season: sn, episode: en, files: [] });
                epBuckets.get(bKey).files.push(f);
              }
            }

            const sortedEpKeys = Array.from(epBuckets.values()).sort((a, b) => {
              if (a.season !== b.season) return a.season - b.season;
              return a.episode - b.episode;
            });

            let autoFilledCount = 0;
            const completeRowsHtml = sortedEpKeys.map(bucket => {
              const sn = bucket.season;
              const en = bucket.episode;
              const epCode = "S" + String(sn).padStart(2, "0") + "E" + String(en).padStart(2, "0");
              const candidateFiles = bucket.files.slice().sort((a, b) => getQualityRankScoreClient(b.quality) - getQualityRankScoreClient(a.quality));
              const exactMatch = candidateFiles.find(f => {
                const bVer = String(f.versionLabel || f.version_label || f.tags || "Originalfassung").trim() || "Originalfassung";
                const qCln = String(f.quality || "1080p").trim() || "1080p";
                return (bVer + " · " + qCln) === dominantProfile;
              });
              const chosenFile = exactMatch || candidateFiles[0];
              const isFilledFromOther = Boolean(!exactMatch && sortedProfiles.length > 1);
              if (isFilledFromOther) autoFilledCount++;

              const chosenVerLbl = String(chosenFile.versionLabel || chosenFile.version_label || chosenFile.tags || "Originalfassung").trim() || "Originalfassung";
              const chosenQual = String(chosenFile.quality || "1080p").trim() || "1080p";
              const chosenSize = formatFileSizeClient(chosenFile.file_size);
              const chosenSubs = Array.isArray(chosenFile.subtitles) ? chosenFile.subtitles : [];
              const epTitleStr = resolveClientEpisodeTitle(d.id, sn, en, chosenFile);
              const isChosenV1 = isTelePortV1StreamFileClient(chosenFile, d);
              const chosenFidStr = String(chosenFile.telegram_file_id || chosenFile.file_id || "");
              const isChosenBotSendable = Boolean(chosenFidStr && !chosenFidStr.startsWith("tpv1:") && !chosenFile._isTelePortV1Synthetic);
              const hasLocalKeyAutoFill = typeof hasLocalLiveAppKeyClient === "function" ? hasLocalLiveAppKeyClient() : Boolean(window.TelePortNative);
              const useAutoFillDirect = Boolean(isChosenV1 && hasLocalKeyAutoFill && (!isChosenBotSendable || Boolean(window.TelePortNative)));

              return '<div class="ep-row ' + (isFilledFromOther ? 'ep-autofilled' : '') + '" style="margin-bottom:5px;padding:8px 10px">' +
                '<div class="ep-row-top">' +
                  '<div class="ep-title" role="button" tabindex="0" onclick="openEpisodeStory(' + Number(d.id) + ',' + sn + ',' + en + ',\\'' + escJs(epTitleStr) + '\\')" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();openEpisodeStory(' + Number(d.id) + ',' + sn + ',' + en + ',\\'' + escJs(epTitleStr) + '\\');}" title="' + esc(epCode + ' – ' + epTitleStr) + '">' +
                    '<span class="ep-code-badge">' + esc(epCode) + '</span>' +
                    '<div class="ep-name-wrap"><span class="ep-name-text">' + esc(epTitleStr) + '</span></div>' +
                  '</div>' +
                  '<div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;flex-shrink:0">' +
                    formatQualityBadgeHtmlClient(chosenQual, chosenFile.codec) +
                    '<span class="stream-meta-pill">' + esc(chosenVerLbl) + (chosenSize ? (' · ' + esc(chosenSize)) : '') + '</span>' +
                    (isFilledFromOther ? '<span class="ep-autofill-badge" title="Fehlte in ' + esc(dominantProfile) + ' – automatisch aufgefüllt aus ' + esc(chosenVerLbl + ' (' + chosenQual + ')') + '">' + uiIcoClient("sync", "ui-ico-xs") + 'Aufgefüllt · ' + esc(chosenQual) + '</span>' : '') +
                  '</div>' +
                '</div>' +
                '<div class="ep-row-bottom">' +
                  '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;min-width:0">' +
                    '<button type="button" class="btn-stream-clean" ' + (useAutoFillDirect ? 'data-tpv1-direct-play="1" data-delivery-mode="direct" ' : (isChosenBotSendable ? 'data-delivery-mode="bot" ' : '')) + 'data-fid="' + esc(chosenFidStr) + '" data-title="' + esc(d.title + ' ' + epCode + ' - ' + epTitleStr) + '" data-qual="' + esc(chosenQual) + '" data-sid="' + Number(d.id) + '" data-sn="' + sn + '" data-en="' + en + '" data-epname="' + esc(epTitleStr) + '" data-size="' + esc(chosenSize) + '" data-tags="' + esc(chosenVerLbl) + '" onclick="requestTelegramStreamFromBtn(this)">' + (useAutoFillDirect ? '▶ Direkt abspielen' : (isChosenBotSendable ? '▶ Senden' : '▶ Stream')) + ' · ' + esc(chosenQual) + (chosenSize ? (' · ' + esc(chosenSize)) : '') + (chosenSubs.length > 0 ? ' + UT' : '') + '</button>' +
                    (chosenSubs.length > 0 ? '<button type="button" class="btn-tool-quiet ui-inline" style="padding:4px 8px;font-size:11px" data-fid="' + esc(chosenFile.telegram_file_id) + '" data-title="' + esc(d.title + ' ' + epCode) + '" data-sid="' + Number(d.id) + '" data-sn="' + sn + '" data-en="' + en + '" onclick="requestTelegramSubtitleOnlyFromBtn(this)">' + uiIcoClient("chat", "ui-ico-xs") + 'UT (' + chosenSubs.length + ')</button>' : '') +
                    (isAdminUser && chosenFile.raw_filename ? '<span class="ui-inline" style="font-size:10.5px;color:var(--muted);font-family:monospace;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(chosenFile.raw_filename) + '">' + uiIcoClient("file", "ui-ico-xs") + esc(chosenFile.raw_filename) + '</span>' : '') +
                  '</div>' +
                  '<div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">' +
                    (isAdminUser ? '<button type="button" class="ep-ghost-btn admin-remap-btn" data-type="s" data-tmdb-id="' + Number(d.id) + '" data-sn="' + sn + '" data-en="' + en + '" data-epname="' + esc(epTitleStr) + '" data-fid="' + esc(chosenFile.telegram_file_id) + '" data-ver="' + esc(chosenVerLbl) + '" data-qual="' + esc(chosenQual) + '" data-raw="' + esc(chosenFile.raw_filename || '') + '" data-msg="' + esc(chosenFile.message_link || '') + '" onclick="openEpisodeCorrectionFromBtn(this)" title="Folge ' + esc(epCode) + ' (' + esc(epTitleStr) + ') neu zuordnen">' + uiIcoClient("edit", "ui-ico-xs") + esc(epCode) + ' zuordnen</button>' : '') +
                    (canReportMedia ? '<button type="button" class="ep-ghost-btn" data-type="s" data-tmdb-id="' + Number(d.id) + '" data-sn="' + sn + '" data-en="' + en + '" data-epname="' + esc(epTitleStr) + '" data-fid="' + esc(chosenFile.telegram_file_id) + '" data-ver="' + esc(chosenVerLbl) + '" onclick="openMediaReportFromBtn(this)" title="Fehler für ' + esc(epCode) + ' melden" aria-label="Fehler für ' + esc(epCode) + ' melden">' + uiIcoClient("alert", "ui-ico-xs") + '</button>' : '') +
                  '</div>' +
                '</div>' +
              '</div>';
            }).join("");

            const profileSwitcherHtml = sortedProfiles.length > 1 ? (
              '<div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;margin-bottom:8px">' +
                '<span style="font-size:11px;color:var(--muted);font-weight:700">Bevorzugte Basis-Qualität (fehlende Folgen werden automatisch ergänzt):</span>' +
                sortedProfiles.map(prof => {
                  const isAct = prof === dominantProfile;
                  return '<button type="button" class="delivery-pill-btn ' + (isAct ? 'active' : '') + '" aria-pressed="' + (isAct ? 'true' : 'false') + '" style="padding:3px 8px;font-size:11px" onclick="setVersionsTabPreferredProfileClient(\\'' + escJs(prof) + '\\')">' + esc(prof) + '</button>';
                }).join("") +
              '</div>'
            ) : '';

            completeAutoFillHtml =
              '<div class="tp-v1-inline-card is-accent" style="margin-bottom:14px">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
                  '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">' +
                    '<span class="flix-version-badge" style="background:linear-gradient(135deg,#0284c7,#4338ca);border-color:#7dd3fc;color:#fff">' + uiIcoClient("sparkles", "ui-ico-xs") + 'Komplette Staffel-Ansicht (Auto-Fill Standard)</span>' +
                    '<span class="stream-meta-pill size">' + sortedEpKeys.length + ' Folgen lückenlos</span>' +
                    (autoFilledCount > 0 ? '<span class="ep-autofill-badge">' + uiIcoClient("sync", "ui-ico-xs") + autoFilledCount + ' Folge' + (autoFilledCount === 1 ? '' : 'n') + ' aus Alternativ-Version ergänzt</span>' : '<span class="stream-meta-pill" style="border-color:rgba(16,185,129,0.45);color:#059669">' + uiIcoClient("check", "ui-ico-xs") + 'Alle Folgen in ' + esc(dominantProfile) + '</span>') +
                  '</div>' +
                '</div>' +
                '<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px">' +
                  'Zeigt dir immer alle verfügbaren Folgen durchgehend an. Falls einzelne Episoden in <b>' + esc(dominantProfile) + '</b> fehlen, werden sie automatisch mit einer anderen vorhandenen Version aufgefüllt und direkt mit ihrer jeweiligen Qualität gekennzeichnet.' +
                '</div>' +
                profileSwitcherHtml +
                '<div style="display:flex;flex-direction:column;gap:4px;max-height:340px;overflow-y:auto;padding-right:2px">' +
                  completeRowsHtml +
                '</div>' +
              '</div>';
          }
        }

        return '<div class="panel-box" style="margin:6px 0">' +
          '<div class="section-title" style="margin-bottom:8px">' +
            '<span class="ui-inline">' + uiIcoClient("film", "ui-ico") + 'Verfügbare Schnittfassungen &amp; Versionen (' + groupsMap.size + ' Fassung' + (groupsMap.size === 1 ? '' : 'en') + ' • ' + filteredFiles.length + ' Datei' + (filteredFiles.length === 1 ? '' : 'en') + ')</span>' +
          '</div>' +
          seasonFilterBarHtml +
          completeAutoFillHtml +
          '<div class="ui-inline" style="font-size:11.5px;color:var(--muted);margin-bottom:8px;font-weight:700">' +
            uiIcoClient("folder", "ui-ico-xs") + 'Einzelne Schnittfassungen &amp; Qualitäts-Gruppen im Detail:' +
          '</div>' +
          Array.from(groupsMap.entries()).map(([vLabel, filesList]) => {
            const sortedGroupFiles = filesList.slice().sort((a, b) => {
              const sa = Number(a.season_number ?? 1);
              const sb = Number(b.season_number ?? 1);
              if (sa !== sb) return sa - sb;
              return Number(a.episode_number ?? 1) - Number(b.episode_number ?? 1);
            });
            return '<div class="tp-v1-inline-card" style="margin-bottom:12px">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
                '<span class="flix-version-badge">' + uiIcoClient(vLabel.includes("RAR") ? "box" : "film", "ui-ico-xs") + esc(vLabel) + '</span>' +
                '<span class="stream-meta-pill">' + sortedGroupFiles.length + (type === 's' ? (' Folge' + (sortedGroupFiles.length === 1 ? '' : 'n')) : (' Datei' + (sortedGroupFiles.length === 1 ? '' : 'en'))) + '</span>' +
              '</div>' +
              '<div style="display:flex;flex-direction:column;gap:5px;max-height:280px;overflow-y:auto;padding-right:2px">' +
                sortedGroupFiles.map(f => {
                  const sNum = Number(f.season_number ?? 1);
                  const eNum = Number(f.episode_number ?? 1);
                  const epCode = type === 's' ? ('S' + String(sNum).padStart(2, '0') + 'E' + String(eNum).padStart(2, '0')) : '';
                  const epTitleStr = type === 's' ? resolveClientEpisodeTitle(d.id, sNum, eNum, f) : (d.title || 'Film');
                  const sizeStr = formatFileSizeClient(f.file_size);
                  const isRar = String(f.codec || "").toUpperCase() === "RAR" || /^RAR/i.test(String(f.part || "")) || /\\.rar$/i.test(String(f.raw_filename || ""));
                  const partStr = String(f.part || "").trim();
                  const subsList = Array.isArray(f.subtitles) ? f.subtitles : [];
                  const cleanVer = String(f.versionLabel || f.version_label || f.tags || "Originalfassung").trim() || "Originalfassung";
                  const fidVal = String(f.telegram_file_id || f.file_id || "");
                  const epRowKeyVer = type === 's' ? ("s_" + Number(d.id) + "_" + sNum + "_" + eNum) : "";
                  const isSentVer = typeof isBotDeliverySentInSessionClient === "function" && isBotDeliverySentInSessionClient(fidVal, epRowKeyVer);
                  const isBotSendableVer = Boolean(fidVal && !fidVal.startsWith("tpv1:") && !f._isTelePortV1Synthetic);
                  const isDirectPlayVer = Boolean(!isRar && isTelePortV1StreamFileClient(f, d));
                  const hasDirectKeysVer = typeof hasTelePortDirectPlayApiKeysClient === "function" ? hasTelePortDirectPlayApiKeysClient() : false;
                  const commonDataAttrsVer = 'data-fid="' + esc(fidVal) + '" data-title="' + esc(d.title + (epCode ? (' ' + epCode + ' - ' + epTitleStr) : '') + (partStr ? (' (' + partStr + ')') : '')) + '" data-qual="' + esc(f.quality || '1080p') + '" ' + (type === 's' ? ('data-sid="' + Number(d.id) + '" data-sn="' + sNum + '" data-en="' + eNum + '" data-epname="' + esc(epTitleStr) + '"') : ('data-tmdb-id="' + Number(d.id) + '"')) + ' data-size="' + esc(sizeStr) + '" data-tags="' + esc(cleanVer) + '" data-has-ut="' + (subsList.length > 0 ? '1' : '0') + '"';
                  const botSendBtnVerHtml = (isRar || isBotSendableVer)
                    ? ('<button type="button" class="' + (isRar ? 'btn amber' : 'btn-stream-clean is-bot-send') + '" ' + (isRar ? 'data-archive="1" ' : 'data-bot-send-btn="1" data-delivery-mode="bot" ') + commonDataAttrsVer + ' onclick="requestTelegramStreamFromBtn(this)" title="' + esc(isRar ? 'RAR-Archiv an Telegram senden' : (getActiveDeliveryButtonLabelClient() + (subsList.length > 0 ? ' + UT' : ''))) + '">' + (isRar ? (uiIcoClient("box", "ui-ico-xs") + 'RAR senden') : ('▶ Senden · ' + esc(f.quality || '1080p') + (subsList.length > 0 ? ' + UT' : ''))) + '</button>')
                    : '';
                  const directPlayBtnVerHtml = isDirectPlayVer
                    ? ('<button type="button" class="btn-stream-clean is-direct-play' + (!hasDirectKeysVer ? ' is-direct-needs-key' : '') + '" data-tpv1-direct-play="1" data-delivery-mode="direct" ' + commonDataAttrsVer + ' onclick="requestTelegramStreamFromBtn(this)" title="' + esc(hasDirectKeysVer ? ('Direkt im integrierten TelePort-Player abspielen' + (subsList.length > 0 ? ' + UT' : '')) : 'Direkt abspielen erfordert Telegram API-Keys (api_id & api_hash) — zum Einrichten antippen') + '">▶ Direkt' + (!isBotSendableVer ? (' abspielen · ' + esc(f.quality || '1080p')) : '') + '</button>')
                    : '';
                  return '<div class="ep-row' + (isSentVer ? ' is-bot-sent' : '') + '" style="margin-bottom:0;padding:8px 10px" data-stream-row-key="' + esc(epRowKeyVer || ('m_' + fidVal)) + '">' +
                    '<div class="ep-row-top">' +
                      '<div class="ep-title" ' + (type === 's' ? ('role="button" tabindex="0" onclick="openEpisodeStory(' + Number(d.id) + ',' + sNum + ',' + eNum + ',\\'' + escJs(epTitleStr) + '\\')" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();openEpisodeStory(' + Number(d.id) + ',' + sNum + ',' + eNum + ',\\'' + escJs(epTitleStr) + '\\');}"') : '') + '>' +
                        '<span class="ep-code-badge ui-inline">' + (epCode ? esc(epCode) : (isRar ? (uiIcoClient("box", "ui-ico-xs") + 'RAR') : (uiIcoClient("film", "ui-ico-xs") + 'Film'))) + '</span>' +
                        '<div class="ep-name-wrap"><span class="ep-name-text">' + esc(type === 's' ? epTitleStr : (partStr || cleanVer || d.title)) + '</span></div>' +
                      '</div>' +
                      '<div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;flex-shrink:0">' +
                        (isSentVer ? '<span class="tp-bot-sent-badge" data-tp-sent-badge="1">✓ Gesendet</span>' : '') +
                        formatQualityBadgeHtmlClient(f.quality || '1080p', f.codec) +
                        (sizeStr ? '<span class="stream-meta-pill">' + esc(sizeStr) + '</span>' : '') +
                        (subsList.length > 0 ? '<span class="stream-meta-pill" style="border-color:rgba(16,185,129,0.5);color:#059669">' + uiIcoClient("chat", "ui-ico-xs") + subsList.length + ' UT</span>' : '') +
                      '</div>' +
                    '</div>' +
                    '<div class="ep-row-bottom">' +
                      '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;min-width:0">' +
                        botSendBtnVerHtml +
                        directPlayBtnVerHtml +
                        (subsList.length > 0 ? '<button type="button" class="btn-tool-quiet ui-inline" style="padding:4px 8px;font-size:11px" data-fid="' + esc(fidVal) + '" data-title="' + esc(d.title + (epCode ? (' ' + epCode) : '')) + '" ' + (type === 's' ? ('data-sid="' + Number(d.id) + '" data-sn="' + sNum + '" data-en="' + eNum + '"') : ('data-tmdb-id="' + Number(d.id) + '"')) + ' onclick="requestTelegramSubtitleOnlyFromBtn(this)" title="Nur Untertitel einzeln senden">' + uiIcoClient("chat", "ui-ico-xs") + 'UT (' + subsList.length + ')</button>' : '') +
                        (isAdminUser && f.raw_filename ? '<span class="ui-inline" style="font-size:10.5px;color:var(--muted);font-family:monospace;max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(f.raw_filename) + '">' + uiIcoClient("file", "ui-ico-xs") + esc(f.raw_filename) + '</span>' : '') +
                      '</div>' +
                      '<div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">' +
                        (isAdminUser ? '<button type="button" class="ep-ghost-btn admin-remap-btn" data-type="' + esc(type) + '" data-tmdb-id="' + Number(d.id) + '"' + (type === 's' ? (' data-sn="' + sNum + '" data-en="' + eNum + '" data-epname="' + esc(epTitleStr) + '"') : '') + ' data-fid="' + esc(fidVal) + '" data-ver="' + esc(cleanVer) + '" data-qual="' + esc(f.quality || '1080p') + '" data-raw="' + esc(f.raw_filename || '') + '" data-msg="' + esc(f.message_link || '') + '" onclick="openEpisodeCorrectionFromBtn(this)" title="' + esc((epCode || 'Datei') + (epTitleStr ? (' (' + epTitleStr + ')') : '') + ' korrigieren / zuordnen') + '">' + uiIcoClient("edit", "ui-ico-xs") + (epCode ? esc(epCode) + ' ' : '') + 'zuordnen</button>' : '') +
                        (canReportMedia ? '<button type="button" class="ep-ghost-btn" data-type="' + esc(type) + '" data-tmdb-id="' + Number(d.id) + '"' + (type === 's' ? (' data-sn="' + sNum + '" data-en="' + eNum + '" data-epname="' + esc(epTitleStr) + '"') : '') + ' data-fid="' + esc(fidVal) + '" data-ver="' + esc(cleanVer) + '" onclick="openMediaReportFromBtn(this)" title="Fehler melden" aria-label="Fehler melden">' + uiIcoClient("alert", "ui-ico-xs") + '</button>' : '') +
                      '</div>' +
                    '</div>' +
                  '</div>';
                }).join("") +
              '</div>' +
            '</div>';
          }).join("") +
        '</div>';
      }

      async function openDetailsWithAdminTool(type, id, toolName) {
        window._pendingModalAdminAction = toolName;
        await openDetails(type, id, false);
      }

      let modalPosterPickerReqSeq = 0;

      async function toggleModalPosterPicker(typeCode, mediaId) {
        const box = document.getElementById("modalPosterPickerBox");
        if (!box) return;
        if (box.style.display === "block") {
          const focusWasInBox = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && box.contains(currentSpatialEl));
          modalPosterPickerReqSeq++;
          box.style.display = "none";
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          const moreBtnClose = document.getElementById("modalMoreActionsBtn");
          if (moreBtnClose && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            jumpSpatialFocus(moreBtnClose, false, "up");
          } else if (focusWasInBox) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
          return;
        }
        if (
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        ) {
          showHudToast("ℹ️ Cover-Galerie erfordert eine aktive Server-Verbindung (offline / im lokalen 0-Worker-Modus nicht verfügbar).");
          return;
        }
        const reqSeq = ++modalPosterPickerReqSeq;
        const remapBox = document.getElementById("modalRemapMediaBox");
        if (remapBox && remapBox.style.display !== "none") {
          remapBox.style.display = "none";
          if (typeof modalRemapSearchReqSeq === "number") modalRemapSearchReqSeq++;
        }
        const moreBox = document.getElementById("modalMoreActionsBox");
        if (moreBox && moreBox.style.display !== "none") {
          moreBox.style.display = "none";
          const moreBtn = document.getElementById("modalMoreActionsBtn");
          if (moreBtn) {
            tpMountSafeTemplateClient(moreBtn, '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/></svg>Mehr');
            moreBtn.setAttribute("aria-expanded", "false");
          }
        }
        box.style.display = "block";
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        setTimeout(() => { if (!box.isConnected) return; try { box.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth", block: "nearest" }); } catch (_e) {} }, 40);
        tpMountSafeTemplateClient(box, '<div class="ui-inline" style="font-size:12px;color:var(--muted)">' + uiIcoClient("clock", "ui-ico-xs") + 'Lade verfügbare Cover von TMDb (Original EN / DE / Textless), Apple iTunes DE &amp; OMDb...</div>');
        try {
          const title = state.activeDetails?.title || "";
          const year = state.activeDetails?.year || "";
          const r = await apiFetchJson(API_BASE + "/admin/posters?type=" + encodeURIComponent(typeCode) + "&id=" + encodeURIComponent(mediaId) + "&title=" + encodeURIComponent(title) + "&year=" + encodeURIComponent(year));
          if (reqSeq !== modalPosterPickerReqSeq) return;
          const activePosterNormType = state.activeDetails
            ? ((state.activeDetails.typeCode === "s" || state.activeDetails.media_type === "tv" || state.activeDetails.type === "s") ? "s" : "m")
            : "";
          if (state.activeDetails && (String(state.activeDetails.id) !== String(mediaId) || activePosterNormType !== (typeCode === "s" ? "s" : "m"))) return;
          const liveBox = document.getElementById("modalPosterPickerBox");
          if (!liveBox || liveBox.style.display !== "block") return;
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            tpMountSafeTemplateClient(liveBox, '<div class="ui-inline" style="font-size:12px;color:#e11d48">' + uiIcoClient("lock", "ui-ico-xs") + 'HTTP ' + Number(r._httpStatus || 403) + ': Keine Admin-Berechtigung oder Sitzung abgelaufen.</div>');
            return;
          }
          if (!r || r.ok === false) {
            tpMountSafeTemplateClient(liveBox, '<div class="ui-inline" style="font-size:12px;color:#e11d48">' + uiIcoClient("alert", "ui-ico-xs") + esc(r?.error || "Cover-Galerie konnte gerade nicht geladen werden.") + '</div>');
            return;
          }
          const posters = Array.isArray(r?.posters) ? r.posters : [];
          tpMountSafeTemplateClient(liveBox, '<div class="tp-subbox-header">' +
              '<div class="ui-inline" style="font-size:13px;font-weight:800;color:var(--text)">' + uiIcoClient("image", "ui-ico-sm") + 'Cover / Poster auswählen (' + posters.length + ' gefunden)</div>' +
              '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="if(typeof closeOpenDetailSubPanelClient===\\'function\\'){closeOpenDetailSubPanelClient();}else{document.getElementById(\\'modalPosterPickerBox\\').style.display=\\'none\\';}" title="Schließen" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
            '</div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">' +
              '<input id="customPosterUrlInp" class="tma-input" aria-label="Eigene Cover-Bild-URL" placeholder="Eigene Bild-URL (https://...jpg/png) oder TMDb /path.jpg" style="flex:1;min-width:210px;padding:6px 9px;border-color:rgba(168,85,247,0.4);font-size:12px" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();applyCustomModalPoster(\\'' + escJs(typeCode) + '\\',' + Number(mediaId) + ');}" />' +
              '<button type="button" class="btn purple" onclick="applyCustomModalPoster(\\'' + escJs(typeCode) + '\\',' + Number(mediaId) + ')">' + uiIcoClient("save", "ui-ico-sm") + 'URL als Cover speichern</button>' +
            '</div>' +
            (posters.length > 0 ? (
              '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(108px,1fr));gap:10px;max-height:360px;overflow-y:auto;padding:4px">' +
                posters.map(p =>
                  '<div class="admin-sub-box" style="display:flex;flex-direction:column;gap:4px;padding:6px;border-radius:8px;cursor:pointer" onclick="selectModalPosterOption(\\'' + escJs(typeCode) + '\\',' + Number(mediaId) + ',\\'' + escJs(p.poster_path || '') + '\\',\\'' + escJs(p.external_poster_url || p.url || '') + '\\')">' +
                    '<img src="' + esc(p.thumb || p.url) + '" alt="' + esc((title || 'Titel') + ' – ' + (p.label || p.source || 'Poster')) + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" style="width:100%;aspect-ratio:2/3;object-fit:cover;border-radius:6px;background:#111" />' +
                    '<div style="font-size:10.5px;font-weight:700;color:var(--text);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(p.label || p.source || 'Poster') + '</div>' +
                    '<button type="button" class="btn green" style="padding:3px 6px;font-size:10px;width:100%">✓ Wählen</button>' +
                  '</div>'
                ).join("") +
              '</div>'
            ) : '<div style="font-size:12px;color:var(--muted)">Keine alternativen Galerie-Poster gefunden – du kannst oben direkt eine eigene Bild-URL einfügen.</div>'));
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            const firstPosterCtrl = liveBox.querySelector("#customPosterUrlInp, .btn.green, .tp-close-btn");
            if (firstPosterCtrl) jumpSpatialFocus(firstPosterCtrl, true, "down");
          }
        } catch (e) {
          if (reqSeq !== modalPosterPickerReqSeq) return;
          const liveBox = document.getElementById("modalPosterPickerBox");
          if (liveBox) tpMountSafeTemplateClient(liveBox, '<div style="font-size:12px;color:#e11d48">⚠️ Fehler beim Laden der Cover-Galerie.</div>');
        }
      }

      async function applyCustomModalPoster(typeCode, mediaId) {
        const val = (document.getElementById("customPosterUrlInp")?.value || "").trim();
        if (!val) {
          showHudToast("⚠️ Bitte zuerst eine Bild-URL eingeben.");
          return;
        }
        const isTmdbPath = val.startsWith("/") && !val.startsWith("//");
        await selectModalPosterOption(typeCode, mediaId, isTmdbPath ? val : "", isTmdbPath ? "" : val);
      }

      let modalPosterSaveInFlight = false;

      async function selectModalPosterOption(typeCode, mediaId, posterPath, externalPosterUrl) {
        if (
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        ) {
          showHudToast("ℹ️ Cover-Änderungen erfordern eine aktive Server-Verbindung.");
          return;
        }
        if (modalPosterSaveInFlight) return;
        modalPosterSaveInFlight = true;
        setBusyState(true, "🖼️ Aktualisiere Cover in D1 & Playlists...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/update-poster", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              typeCode,
              tmdbId: Number(mediaId),
              poster_path: posterPath || null,
              external_poster_url: externalPosterUrl || ""
            })
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Cover konnte nicht gespeichert werden."));
            return;
          }
          clearClientMediaCaches();
          const newThumb = resolvePosterUrlClient(r.poster_path, "w342", r.external_poster_url || "");
          if (newThumb) {
            syncCardPosterInDom(typeCode, mediaId, newThumb, true);
          }
          showHudToast("✅ Neues Cover gespeichert!");
          await openDetails(typeCode, mediaId, false);
        } catch (err) {
          showHudToast("⚠️ " + (err?.message || "Cover konnte nicht gespeichert werden."));
        } finally {
          modalPosterSaveInFlight = false;
          setBusyState(false);
        }
      }

      let modalRemapSelectedFileIndex = -1; // -1 = Alle Dateien des Titels, >= 0 = Einzelne Datei/Folge

      function selectModalRemapSourceFileClient(fileIdx, typeCode, mediaId) {
        const d = state.activeDetails || {};
        const allFiles = (Array.isArray(d.allStreamFiles) && d.allStreamFiles.length > 0
          ? d.allStreamFiles
          : (Array.isArray(d.files) ? d.files : [])).slice().sort((a, b) => {
            const sa = Number(a.season_number ?? 1);
            const sb = Number(b.season_number ?? 1);
            if (sa !== sb) return sa - sb;
            return Number(a.episode_number ?? 1) - Number(b.episode_number ?? 1);
          });
        modalRemapSelectedFileIndex = Number(fileIdx);
        const box = document.getElementById("modalRemapMediaBox");
        if (box) {
          box.style.display = "none";
          toggleModalRemapBox(typeCode, mediaId, true);
        }
        if (fileIdx >= 0 && allFiles[fileIdx]) {
          const f = allFiles[fileIdx];
          const sInp = document.getElementById("modalRemapSeasonInp");
          const eInp = document.getElementById("modalRemapEpisodeInp");
          if (sInp) sInp.value = String(Number(f.season_number ?? 1));
          if (eInp) eInp.value = String(Number(f.episode_number ?? 1));
        }
      }

      async function toggleModalRemapBox(typeCode, mediaId, keepFileSelection = false) {
        const box = document.getElementById("modalRemapMediaBox");
        if (!box) return;
        if (box.style.display === "block") {
          const focusWasInBox = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && box.contains(currentSpatialEl));
          if (typeof modalRemapSearchReqSeq === "number") modalRemapSearchReqSeq++;
          box.style.display = "none";
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          const moreBtnClose = document.getElementById("modalMoreActionsBtn");
          if (moreBtnClose && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            jumpSpatialFocus(moreBtnClose, false, "up");
          } else if (focusWasInBox) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
          return;
        }
        const prevRemapQuery = keepFileSelection ? (document.getElementById("modalRemapSearchInp")?.value ?? null) : null;
        const prevRemapType = keepFileSelection ? (document.getElementById("modalRemapTypeSel")?.value ?? null) : null;
        const prevResultsEl = keepFileSelection ? document.getElementById("modalRemapResultsBox") : null;
        const prevResultsNodes = (prevResultsEl && prevResultsEl.querySelector("button.btn.green")) ? Array.from(prevResultsEl.childNodes, (n) => n.cloneNode(true)) : null;
        const posterBox = document.getElementById("modalPosterPickerBox");
        if (posterBox && posterBox.style.display !== "none") {
          posterBox.style.display = "none";
          if (typeof modalPosterPickerReqSeq === "number") modalPosterPickerReqSeq++;
        }
        const moreBox = document.getElementById("modalMoreActionsBox");
        if (moreBox && moreBox.style.display !== "none") {
          moreBox.style.display = "none";
          const moreBtn = document.getElementById("modalMoreActionsBtn");
          if (moreBtn) {
            tpMountSafeTemplateClient(moreBtn, '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/></svg>Mehr');
            moreBtn.setAttribute("aria-expanded", "false");
          }
        }
        box.style.display = "block";
        setTimeout(() => { if (!box.isConnected) return; try { box.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth", block: "nearest" }); } catch (_e) {} }, 40);
        const d = state.activeDetails || {};
        const allFiles = (Array.isArray(d.allStreamFiles) && d.allStreamFiles.length > 0
          ? d.allStreamFiles
          : (Array.isArray(d.files) ? d.files : [])).slice().sort((a, b) => {
            const sa = Number(a.season_number ?? 1);
            const sb = Number(b.season_number ?? 1);
            if (sa !== sb) return sa - sb;
            return Number(a.episode_number ?? 1) - Number(b.episode_number ?? 1);
          });
        if (!keepFileSelection) {
          modalRemapSelectedFileIndex = (typeCode === "s" && allFiles.length > 1) ? 0 : -1;
        }
        const activeFile = (modalRemapSelectedFileIndex >= 0 && allFiles[modalRemapSelectedFileIndex])
          ? allFiles[modalRemapSelectedFileIndex]
          : (allFiles[0] || {});
        const activeS = Number(activeFile.season_number ?? 1);
        const activeE = Number(activeFile.episode_number ?? 1);
        const activeEpCode = typeCode === "s" ? ("S" + String(activeS).padStart(2, "0") + "E" + String(activeE).padStart(2, "0")) : "Film";
        const activeEpTitle = typeCode === "s" ? resolveClientEpisodeTitle(d.id, activeS, activeE, activeFile) : (d.title || "Spielfilm");
        const origFilename = activeFile.raw_filename || d.rawFilename || d.title || "";
        const origSeedQuery = d.title || (origFilename
          ? origFilename.replace(/\\.(mp4|mkv|avi|m4v|ts|mov|webm)$/i, "").replace(/[._]+/g, " ")
          : "");

        const activeSourceBannerHtml =
          '<div class="ep-remap-compare-grid" style="margin-bottom:10px">' +
            '<div class="ep-remap-card">' +
              '<div class="ui-inline" style="font-size:10px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:0.4px">' + uiIcoClient("pin", "ui-ico-xs") + '<span>Aktuell ausgewählt (Vorher)</span></div>' +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                '<span class="ep-code-badge ui-inline">' + (modalRemapSelectedFileIndex === -1 ? (uiIcoClient("box", "ui-ico-xs") + '<span>Alle ' + allFiles.length + ' Dateien</span>') : (typeCode === "s" ? esc(activeEpCode) : (uiIcoClient("film", "ui-ico-xs") + '<span>Film</span>'))) + '</span>' +
                '<div class="inline-marquee-wrap" data-marquee-always="1"><span class="inline-marquee-text" style="font-size:12.5px">' + esc(modalRemapSelectedFileIndex === -1 ? (d.title + ' (Kompletter Titel)') : activeEpTitle) + '</span></div>' +
                (activeFile.quality ? formatQualityBadgeHtmlClient(activeFile.quality, activeFile.codec) : '') +
              '</div>' +
              (origFilename ? '<div class="ui-inline" style="font-family:monospace;font-size:10.5px;color:var(--muted);word-break:break-all">' + uiIcoClient("file", "ui-ico-xs") + '<span>' + esc(origFilename) + '</span></div>' : '') +
            '</div>' +
            '<div class="ep-remap-compare-arrow">➔</div>' +
            '<div class="ep-remap-card target">' +
              '<div class="ui-inline" style="font-size:10px;font-weight:800;color:#0284c7;text-transform:uppercase;letter-spacing:0.4px">' + uiIcoClient("target", "ui-ico-xs") + '<span>Neues Ziel (Nachher)</span></div>' +
              '<div id="modalRemapTargetPreviewText" style="font-size:12px;font-weight:800;color:var(--text)">' +
                (modalRemapSelectedFileIndex === -1
                  ? 'Kompletten Titel / alle Folgen neu verknüpfen'
                  : ('Nur ' + esc(activeEpCode) + ' (' + esc(activeEpTitle) + ') neu zuordnen')) +
              '</div>' +
              '<div style="font-size:11px;color:var(--muted)">Wähle unten eine Datei/Folge und klicke beim gewünschten TMDb-Treffer auf <b>Jetzt zuordnen</b>.</div>' +
            '</div>' +
          '</div>';

        const filesMetaHtml = allFiles.length > 0 ? (
          '<div class="admin-sub-box" style="margin-bottom:10px;padding:8px 10px;border-radius:8px;font-size:11.5px">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
              '<span class="ui-inline" style="font-weight:800;color:#0284c7">' + uiIcoClient("folder", "ui-ico-xs") + '<span>1. Welche Folge / Datei soll neu zugeordnet werden? (' + allFiles.length + ' vorhanden)</span></span>' +
              (allFiles.length > 1 ? (
                '<button type="button" class="season-tab-btn ' + (modalRemapSelectedFileIndex === -1 ? 'active' : '') + '" aria-pressed="' + (modalRemapSelectedFileIndex === -1 ? 'true' : 'false') + '" style="padding:3px 9px;font-size:11px" onclick="selectModalRemapSourceFileClient(-1,\\'' + escJs(typeCode) + '\\',' + Number(mediaId) + ')">' + uiIcoClient("box", "ui-ico-xs") + '<span>Alle ' + allFiles.length + ' Dateien gemeinsam</span></button>'
              ) : '') +
            '</div>' +
            '<div style="display:flex;flex-direction:column;gap:5px;max-height:165px;overflow-y:auto;padding-right:2px">' +
              allFiles.map((f, fIdx) => {
                const isSelected = modalRemapSelectedFileIndex === fIdx;
                const fn = f.raw_filename || f.telegram_file_id || "Unbekannte Datei";
                const mLink = f.message_link || "";
                const sNum = Number(f.season_number ?? 1);
                const eNum = Number(f.episode_number ?? 1);
                const epCodeStr = typeCode === "s" ? ("S" + String(sNum).padStart(2, "0") + "E" + String(eNum).padStart(2, "0")) : "Film";
                const epNameStr = typeCode === "s" ? resolveClientEpisodeTitle(d.id, sNum, eNum, f) : (d.title || "Film");
                return '<div class="admin-surface-card" style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 8px;border-radius:7px;' + (isSelected ? 'background:rgba(14,165,233,0.14);border-color:rgba(14,165,233,0.65);' : '') + 'cursor:pointer" onclick="selectModalRemapSourceFileClient(' + fIdx + ',\\'' + escJs(typeCode) + '\\',' + Number(mediaId) + ')">' +
                  '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:1;min-width:0">' +
                    '<span class="ep-code-badge ui-inline">' + (typeCode === "s" ? esc(epCodeStr) : (uiIcoClient("film", "ui-ico-xs") + '<span>Film</span>')) + '</span>' +
                    '<b style="color:var(--text);font-size:11.5px">' + esc(epNameStr) + '</b>' +
                    formatQualityBadgeHtmlClient(f.quality || "1080p", f.codec) +
                    '<code class="ui-inline" style="font-size:10.5px;color:var(--muted);word-break:break-all">' + uiIcoClient("file", "ui-ico-xs") + '<span>' + esc(fn) + '</span></code>' +
                  '</div>' +
                  '<div style="display:flex;gap:5px;align-items:center" onclick="event.stopPropagation()">' +
                    '<button type="button" class="season-tab-btn ' + (isSelected ? 'active' : '') + '" aria-pressed="' + (isSelected ? 'true' : 'false') + '" style="padding:2px 8px;font-size:10.5px" onclick="selectModalRemapSourceFileClient(' + fIdx + ',\\'' + escJs(typeCode) + '\\',' + Number(mediaId) + ')">' + (isSelected ? (uiIcoClient("check", "ui-ico-xs") + '<span>Ausgewählt</span>') : 'Auswählen') + '</button>' +
                    '<button type="button" class="btn-tool-quiet ui-inline" style="padding:2px 7px;font-size:10.5px" onclick="openEpisodeCorrectionModal({typeCode:\\'' + escJs(typeCode) + '\\',tmdbId:' + Number(mediaId) + ',title:\\'' + escJs(d.title || '') + '\\',season:' + sNum + ',episode:' + eNum + ',episodeTitle:\\'' + escJs(epNameStr) + '\\',telegramFileId:\\'' + escJs(f.telegram_file_id || '') + '\\',versionLabel:\\'' + escJs(f.versionLabel || f.version_label || 'Originalfassung') + '\\',quality:\\'' + escJs(f.quality || '1080p') + '\\',rawFilename:\\'' + escJs(fn) + '\\',messageLink:\\'' + escJs(mLink) + '\\'})">' + uiIcoClient("edit", "ui-ico-xs") + '<span>Detail-Korrektur</span></button>' +
                    (mLink ? '<a class="btn-tool-quiet ui-inline" style="padding:2px 7px;font-size:10.5px" href="' + esc(safeHttpUrl(mLink)) + '" target="_blank" rel="noopener noreferrer">' + uiIcoClient("link", "ui-ico-xs") + '<span>Post</span></a>' : '') +
                  '</div>' +
                '</div>';
              }).join("") +
            '</div>' +
          '</div>'
        ) : '';

        tpMountSafeTemplateClient(box, '<div class="tp-subbox-header">' +
            '<div class="ui-inline" style="font-size:13px;font-weight:800;color:var(--text)">' + uiIcoClient("sync", "ui-ico-sm") + '<span>Folge oder Titel neu zuordnen</span></div>' +
            '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="if(typeof closeOpenDetailSubPanelClient===\\'function\\'){closeOpenDetailSubPanelClient();}else{document.getElementById(\\'modalRemapMediaBox\\').style.display=\\'none\\';}" title="Schließen" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
          '</div>' +
          activeSourceBannerHtml +
          filesMetaHtml +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">' +
            '<input id="modalRemapSearchInp" class="tma-input" value="' + esc(origSeedQuery) + '" placeholder="Suchbegriff oder TMDb-ID (z.B. Zur See, Pippi Langstrumpf, tmdb:40964)..." style="flex:1;min-width:190px;padding:6px 9px;font-size:12px" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();searchModalRemapCandidates(\\'' + escJs(typeCode) + '\\',' + Number(mediaId) + ');}" />' +
            '<select id="modalRemapTypeSel" class="tma-select" style="padding:6px 8px;font-size:12px">' +
              '<option value="">Alle (Film & Serie)</option>' +
              '<option value="m">Nur Filme</option>' +
              '<option value="s">Nur Serien / Anime</option>' +
            '</select>' +
            '<span style="font-size:11px;color:var(--muted);font-weight:700">Ziel-Staffel / Folge:</span>' +
            '<input id="modalRemapSeasonInp" class="tma-input" type="number" min="0" max="99" value="' + activeS + '" title="Ziel-Staffel" aria-label="Ziel-Staffel" style="width:52px;padding:5px;font-size:12px;font-weight:800;text-align:center" />' +
            '<input id="modalRemapEpisodeInp" class="tma-input" type="number" min="1" max="999" value="' + activeE + '" title="Ziel-Folge" aria-label="Ziel-Folge" style="width:58px;padding:5px;font-size:12px;font-weight:800;text-align:center" />' +
            '<button type="button" class="btn blue ui-inline" onclick="searchModalRemapCandidates(\\'' + escJs(typeCode) + '\\',' + Number(mediaId) + ')">' + uiIcoClient("search", "ui-ico-xs") + '<span>Suchen (8 APIs)</span></button>' +
          '</div>' +
          '<div id="modalRemapResultsBox" style="display:flex;flex-direction:column;gap:6px"></div>');

        if (keepFileSelection && prevRemapQuery !== null) {
          const restoredSearchInp = document.getElementById("modalRemapSearchInp");
          if (restoredSearchInp) restoredSearchInp.value = prevRemapQuery;
        }
        if (keepFileSelection && prevRemapType !== null) {
          const restoredTypeSel = document.getElementById("modalRemapTypeSel");
          if (restoredTypeSel) restoredTypeSel.value = prevRemapType;
        }
        if (prevResultsNodes && prevResultsNodes.length > 0) {
          const nextResBox = document.getElementById("modalRemapResultsBox");
          if (nextResBox) {
            tpClearElClient(nextResBox);
            prevResultsNodes.forEach((n) => nextResBox.appendChild(n));
            const nextSelFile = (modalRemapSelectedFileIndex >= 0 && allFiles[modalRemapSelectedFileIndex]) ? allFiles[modalRemapSelectedFileIndex] : null;
            const nextBtnLabel = "✓ " + (nextSelFile
              ? ("S" + String(nextSelFile.season_number ?? 1).padStart(2, "0") + "E" + String(nextSelFile.episode_number ?? 1).padStart(2, "0") + " zuordnen")
              : "Alle zuordnen");
            nextResBox.querySelectorAll("button.btn.green").forEach(btn => { btn.textContent = nextBtnLabel; });
          }
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          const remapTarget = box.querySelector("#modalRemapSearchInp, .season-tab-btn.active, .tp-close-btn");
          if (remapTarget) jumpSpatialFocus(remapTarget, true, "down");
        }
        if (typeof window.refreshModalAndEpisodeMarquees === "function") {
          setTimeout(() => {
            if (box && box.isConnected && box.style.display === "block") {
              window.refreshModalAndEpisodeMarquees(box);
            }
          }, 40);
        }
        if (!prevResultsNodes || prevResultsNodes.length === 0) {
          searchModalRemapCandidates(typeCode, mediaId);
        }
      }

      let modalRemapSearchReqSeq = 0;
      let modalRemapExecuteInFlight = false;

      async function searchModalRemapCandidates(oldTypeCode, oldMediaId) {
        const q = (document.getElementById("modalRemapSearchInp")?.value || "").trim();
        const forceTc = (document.getElementById("modalRemapTypeSel")?.value || "").trim();
        const resBox = document.getElementById("modalRemapResultsBox");
        if (!resBox || !q) return;
        if (
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        ) {
          tpMountSafeTemplateClient(resBox, '<div class="ui-inline" style="font-size:11.5px;color:var(--muted)">' + uiIcoClient("info", "ui-ico-xs") + '<span>Kandidaten-Suche erfordert eine aktive Server-Verbindung (offline / im lokalen 0-Worker-Modus nicht verfügbar).</span></div>');
          return;
        }
        const reqSeq = ++modalRemapSearchReqSeq;
        tpMountSafeTemplateClient(resBox, '<div class="ui-inline" style="font-size:11.5px;color:var(--muted)">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Durchsuche TMDb, Apple iTunes DE, TVMaze, AniList, MyAnimeList, OMDb & Wikidata...</span></div>');
        try {
          const r = await apiFetchJson(API_BASE + "/admin/tmdb-candidates?q=" + encodeURIComponent(q) + (forceTc ? ("&type=" + encodeURIComponent(forceTc)) : ""));
          if (reqSeq !== modalRemapSearchReqSeq) return;
          const liveResBox = document.getElementById("modalRemapResultsBox");
          if (!liveResBox) return;
          if (!r || r.ok === false || r._httpStatus === 401 || r._httpStatus === 403) {
            tpMountSafeTemplateClient(liveResBox, '<div class="ui-inline" style="font-size:11.5px;color:#f87171">' + uiIcoClient("alert", "ui-ico-xs") + '<span>' + esc(r?.error || "Kandidaten-Suche fehlgeschlagen (fehlende Berechtigung oder Sitzung abgelaufen).") + '</span></div>');
            return;
          }
          const cands = Array.isArray(r?.candidates) ? r.candidates : [];
          if (cands.length === 0) {
            tpMountSafeTemplateClient(liveResBox, '<div style="font-size:11.5px;color:#f87171">Keine Treffer gefunden. Versuche den reinen Serientitel oder <code>tmdb:ID</code>.</div>');
            return;
          }
          const firstInferredEp = cands.find(c => c.inferredEpisode);
          if (firstInferredEp && modalRemapSelectedFileIndex === -1) {
            const sInp = document.getElementById("modalRemapSeasonInp");
            const eInp = document.getElementById("modalRemapEpisodeInp");
            if (sInp && firstInferredEp.inferredSeason) sInp.value = String(firstInferredEp.inferredSeason);
            if (eInp && firstInferredEp.inferredEpisode) eInp.value = String(firstInferredEp.inferredEpisode);
          }
          const d = state.activeDetails || {};
          const allFiles = (Array.isArray(d.allStreamFiles) && d.allStreamFiles.length > 0
            ? d.allStreamFiles
            : (Array.isArray(d.files) ? d.files : [])).slice().sort((a, b) => {
              const sa = Number(a.season_number ?? 1);
              const sb = Number(b.season_number ?? 1);
              if (sa !== sb) return sa - sb;
              return Number(a.episode_number ?? 1) - Number(b.episode_number ?? 1);
            });
          const selFile = (modalRemapSelectedFileIndex >= 0 && allFiles[modalRemapSelectedFileIndex]) ? allFiles[modalRemapSelectedFileIndex] : null;
          const btnTargetBadge = selFile
            ? ('S' + String(selFile.season_number ?? 1).padStart(2, '0') + 'E' + String(selFile.episode_number ?? 1).padStart(2, '0') + ' zuordnen')
            : 'Alle zuordnen';

          tpMountSafeTemplateClient(liveResBox, cands.map(c => {
            const hasInfSeason = c.inferredSeason !== undefined && c.inferredSeason !== null && c.inferredSeason !== "";
            const infSeasonNum = hasInfSeason ? Number(c.inferredSeason) : null;
            const epHint = c.inferredEpisode
              ? (' • <span style="color:#d97706;font-weight:800">Erkannt: S' + String(infSeasonNum !== null ? infSeasonNum : 1).padStart(2, '0') + 'E' + String(c.inferredEpisode).padStart(2, '0') + (c.inferredEpisodeTitle ? (' (' + esc(c.inferredEpisodeTitle) + ')') : '') + '</span>')
              : '';
            const infSeasonArg = infSeasonNum !== null && Number.isFinite(infSeasonNum) ? String(infSeasonNum) : 'null';

            return '<div class="admin-sub-box" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 10px;border-radius:8px">' +
              '<div style="display:flex;gap:8px;align-items:center;min-width:0;flex:1">' +
                (c.poster ? '<img src="' + esc(c.poster) + '" alt="' + esc(c.title || 'Poster') + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" style="width:32px;height:48px;object-fit:cover;border-radius:4px;flex-shrink:0" />' : '') +
                '<div style="font-size:12px;min-width:0;flex:1;color:var(--text)">' +
                  '<b>' + esc(c.title) + '</b> (' + esc(c.year || 'k.A.') + ') ' +
                  '<span class="f-pill neutral" style="font-size:10px;padding:1px 5px">' + (c.typeCode === 's' ? '📺 Serie' : '🎬 Film') + ' • ' + esc(c.source || 'TMDb') + ' #' + c.tmdbId + '</span>' +
                  epHint +
                '</div>' +
              '</div>' +
              '<button type="button" class="btn green" style="padding:5px 10px;font-size:11px;flex-shrink:0" onclick="executeModalRemapMedia(\\'' + escJs(oldTypeCode) + '\\',' + Number(oldMediaId) + ',\\'' + escJs(c.typeCode) + '\\',' + Number(c.tmdbId) + ',' + infSeasonArg + ',' + Number(c.inferredEpisode || 0) + ')">✓ ' + esc(btnTargetBadge) + '</button>' +
            '</div>';
          }).join(""));
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
        } catch (e) {
          if (reqSeq !== modalRemapSearchReqSeq) return;
          const liveResBox = document.getElementById("modalRemapResultsBox");
          if (liveResBox) tpMountSafeTemplateClient(liveResBox, '<div style="font-size:11.5px;color:#f87171">⚠️ Suche fehlgeschlagen.</div>');
        }
      }

      async function executeModalRemapMedia(oldTypeCode, oldTmdbId, newTypeCode, newTmdbId, inferredSeason = null, inferredEpisode = 0) {
        if (
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        ) {
          showHudToast("ℹ️ Neu-Zuordnung erfordert eine aktive Server-Verbindung.");
          return;
        }
        if (modalRemapExecuteInFlight) return;
        modalRemapExecuteInFlight = true;
        const rawSeasonInp = String(document.getElementById("modalRemapSeasonInp")?.value ?? "").trim();
        const sVal = rawSeasonInp !== ""
          ? Number(rawSeasonInp)
          : (inferredSeason !== null && inferredSeason !== undefined && inferredSeason !== "" ? Number(inferredSeason) : 1);
        const eVal = Number(document.getElementById("modalRemapEpisodeInp")?.value || inferredEpisode || 1);
        const d = state.activeDetails || {};
        const allFiles = (Array.isArray(d.allStreamFiles) && d.allStreamFiles.length > 0
          ? d.allStreamFiles
          : (Array.isArray(d.files) ? d.files : [])).slice().sort((a, b) => {
            const sa = Number(a.season_number ?? 1);
            const sb = Number(b.season_number ?? 1);
            if (sa !== sb) return sa - sb;
            return Number(a.episode_number ?? 1) - Number(b.episode_number ?? 1);
          });
        const selFile = (modalRemapSelectedFileIndex >= 0 && allFiles[modalRemapSelectedFileIndex]) ? allFiles[modalRemapSelectedFileIndex] : null;

        setBusyState(true, "🔄 Ordne " + (selFile ? ("S" + String(selFile.season_number ?? 1).padStart(2, "0") + "E" + String(selFile.episode_number ?? 1).padStart(2, "0")) : "Dateien & Streams") + " dem neuen Titel zu...");
        try {
          let r = null;
          if (selFile && allFiles.length > 1) {
            r = await apiFetchJson(API_BASE + "/admin/reassign-episode", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                mode: "relink_tmdb",
                scope: "single_episode",
                oldTypeCode,
                oldTmdbId: Number(oldTmdbId),
                seriesId: Number(oldTmdbId),
                oldSeason: Number(selFile.season_number ?? 1),
                oldEpisode: Number(selFile.episode_number ?? 1),
                telegramFileId: String(selFile.telegram_file_id || ""),
                newTypeCode,
                newTmdbId: Number(newTmdbId),
                newSeason: sVal,
                newEpisode: eVal
              })
            });
          } else {
            r = await apiFetchJson(API_BASE + "/admin/remap-saved-media", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                oldTypeCode,
                oldTmdbId: Number(oldTmdbId),
                newTypeCode,
                newTmdbId: Number(newTmdbId),
                season: sVal,
                episode: eVal
              })
            });
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Neuzuordnung fehlgeschlagen."));
            return;
          }
          clearClientMediaCaches();
          showHudToast("✅ Erfolgreich neu zugeordnet" + (selFile ? (" (S" + String(sVal).padStart(2, "0") + "E" + String(eVal).padStart(2, "0") + ")") : "") + "!");
          await openDetails(newTypeCode, newTmdbId, false);
          if (state.mode === "admin") {
            loadAdminPanelView();
          } else {
            loadDiscover(state.type, state.genreId, state.mode, state.sort, false, false, state.page || 1);
          }
        } catch (err) {
          showHudToast("⚠️ " + (err?.message || "Neuzuordnung fehlgeschlagen."));
        } finally {
          modalRemapExecuteInFlight = false;
          setBusyState(false);
        }
      }

      // =========================================================================
      // VERSAND-ZIEL & CUSTOM-BOT KONFIGURATION (Privat-Chat vs. Eigene Gruppe vs. Eigener Bot)
      // =========================================================================
      const TP_DELIVERY_PREFS_STORAGE_KEY = "tma_delivery_prefs_v1";
      const TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY = "tp_custom_bot_token_enc_v2";
      const TP_CUSTOM_BOT_TOKEN_AAD = "tp-v1-custom-bot-token-v2";
      let modalDeliveryConfigExpanded = false;
      let _tpCachedCustomBotTokenPlain = "";
      let _tpCustomBotTokenMutationGen = 0;
      let _tpCustomBotTokenHydratePromise = null;

      async function encryptCustomBotTokenEnvelopeClient(cleanToken) {
        if (!cleanToken || typeof resolveLocalVaultAesKeyClient !== "function" || typeof crypto === "undefined" || !crypto.subtle) {
          return null;
        }
        const resolved = await resolveLocalVaultAesKeyClient();
        if (!resolved || !resolved.key) return null;
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const plain = new TextEncoder().encode(JSON.stringify({ custom_bot_token: cleanToken }));
        const aad = new TextEncoder().encode(TP_CUSTOM_BOT_TOKEN_AAD);
        const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv, additionalData: aad }, resolved.key, plain);
        const combined = new Uint8Array(12 + cipherBuf.byteLength);
        combined.set(iv, 0);
        combined.set(new Uint8Array(cipherBuf), 12);
        let bin = "";
        for (let i = 0; i < combined.length; i++) bin += String.fromCharCode(combined[i]);
        return {
          cipherB64u: btoa(bin).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""),
          keyMode: resolved.keyMode
        };
      }

      async function decryptCustomBotTokenEnvelopeClient(cipherB64u) {
        if (!cipherB64u || typeof getOrCreateNonExtractableWrapKeyClient !== "function" || typeof crypto === "undefined" || !crypto.subtle) {
          return "";
        }
        try {
          const b64 = String(cipherB64u).replace(/-/g, "+").replace(/_/g, "/");
          const padLen = (4 - (b64.length % 4)) % 4;
          const bin = atob(b64 + "=".repeat(padLen));
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
          if (bytes.length <= 16) return "";
          const iv = bytes.slice(0, 12);
          const cipher = bytes.slice(12);
          const aad = new TextEncoder().encode(TP_CUSTOM_BOT_TOKEN_AAD);
          const idbKey = await getOrCreateNonExtractableWrapKeyClient();
          if (!idbKey) return "";
          const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv, additionalData: aad }, idbKey, cipher);
          const parsed = JSON.parse(new TextDecoder().decode(plainBuf));
          return String(parsed && parsed.custom_bot_token ? parsed.custom_bot_token : "").trim();
        } catch (_e) {
          return "";
        }
      }

      function stripDeliveryPrefsEncMetaClient(obj) {
        const clean = { ...obj };
        delete clean.resetTopicMap;
        delete clean.custom_bot_token_v;
        delete clean.has_custom_bot_token;
        delete clean.custom_bot_token_enc_alg;
        delete clean.custom_bot_token_key_mode;
        delete clean.custom_bot_token_secure_storage;
        delete clean.custom_bot_token_device_storage;
        delete clean.encrypted_custom_bot_token_b64u;
        return clean;
      }

      function persistDeliveryPreferencesLocalClient(prefsObj, options = {}) {
        const opts = (options && typeof options === "object") ? options : {};
        const hasExplicitTokenField = Boolean(opts.explicitToken === true);
        let prevStored = {};
        try {
          const prevRaw = localStorage.getItem(TP_DELIVERY_PREFS_STORAGE_KEY);
          if (prevRaw) prevStored = JSON.parse(prevRaw) || {};
        } catch (_e) {}

        const hadEncryptedBackup = Boolean(prevStored && prevStored.custom_bot_token_v === 2 && prevStored.has_custom_bot_token === true);
        const cleanToken = String(prefsObj && prefsObj.customBotToken ? prefsObj.customBotToken : "").trim();
        const preservePendingEncryptedToken = Boolean(!cleanToken && !hasExplicitTokenField && hadEncryptedBackup && !_tpCachedCustomBotTokenPlain);
        if (!preservePendingEncryptedToken) {
          _tpCachedCustomBotTokenPlain = cleanToken;
        }
        const mutGen = ++_tpCustomBotTokenMutationGen;

        const baseRecord = stripDeliveryPrefsEncMetaClient(prefsObj || {});
        // Niemals Klartext-customBotToken in localStorage schreiben
        delete baseRecord.customBotToken;
        if (preservePendingEncryptedToken) {
          baseRecord.custom_bot_token_v = 2;
          baseRecord.has_custom_bot_token = true;
          if (prevStored.custom_bot_token_enc_alg) baseRecord.custom_bot_token_enc_alg = prevStored.custom_bot_token_enc_alg;
          if (prevStored.custom_bot_token_key_mode) baseRecord.custom_bot_token_key_mode = prevStored.custom_bot_token_key_mode;
          if (prevStored.custom_bot_token_secure_storage) baseRecord.custom_bot_token_secure_storage = true;
          if (prevStored.custom_bot_token_device_storage) baseRecord.custom_bot_token_device_storage = true;
          if (typeof prevStored.encrypted_custom_bot_token_b64u === "string" && prevStored.encrypted_custom_bot_token_b64u) {
            baseRecord.encrypted_custom_bot_token_b64u = prevStored.encrypted_custom_bot_token_b64u;
          }
        }
        try {
          localStorage.setItem(TP_DELIVERY_PREFS_STORAGE_KEY, JSON.stringify(baseRecord));
        } catch (_e) {}

        if (preservePendingEncryptedToken) {
          return;
        }

        if (!cleanToken) {
          if (typeof tgSecureStorageRemoveClient === "function") {
            tgSecureStorageRemoveClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY).catch(() => {});
          }
          if (typeof tgDeviceStorageRemoveClient === "function") {
            tgDeviceStorageRemoveClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY).catch(() => {});
          }
          return;
        }

        (async () => {
          try {
            const enc = await encryptCustomBotTokenEnvelopeClient(cleanToken);
            if (mutGen !== _tpCustomBotTokenMutationGen) return;
            if (!enc || !enc.cipherB64u) {
              // Verschlüsselung fehlgeschlagen: alten Ciphertext niemals still behalten
              if (typeof tgSecureStorageRemoveClient === "function") {
                await tgSecureStorageRemoveClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY).catch(() => {});
              }
              if (typeof tgDeviceStorageRemoveClient === "function") {
                await tgDeviceStorageRemoveClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY).catch(() => {});
              }
              return;
            }
            const storedInSecureStorage = typeof tgSecureStorageSetClient === "function"
              ? await tgSecureStorageSetClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY, enc.cipherB64u)
              : false;
            const storedInDeviceStorage = storedInSecureStorage
              ? false
              : (typeof tgDeviceStorageSetClient === "function"
                  ? await tgDeviceStorageSetClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY, enc.cipherB64u)
                  : false);
            if (mutGen !== _tpCustomBotTokenMutationGen) return;

            let latestStored = {};
            try {
              const latestRaw = localStorage.getItem(TP_DELIVERY_PREFS_STORAGE_KEY);
              if (latestRaw) latestStored = JSON.parse(latestRaw) || {};
            } catch (_e) {}
            const nextStored = stripDeliveryPrefsEncMetaClient({ ...baseRecord, ...latestStored });
            delete nextStored.customBotToken;
            nextStored.custom_bot_token_v = 2;
            nextStored.has_custom_bot_token = true;
            nextStored.custom_bot_token_enc_alg = "AES-256-GCM";
            nextStored.custom_bot_token_key_mode = enc.keyMode;
            if (storedInSecureStorage) {
              nextStored.custom_bot_token_secure_storage = true;
              if (typeof tgDeviceStorageRemoveClient === "function") {
                await tgDeviceStorageRemoveClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY);
              }
            } else if (storedInDeviceStorage) {
              nextStored.custom_bot_token_device_storage = true;
              if (typeof tgSecureStorageRemoveClient === "function") {
                await tgSecureStorageRemoveClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY).catch(() => {});
              }
            } else {
              nextStored.encrypted_custom_bot_token_b64u = enc.cipherB64u;
            }
            if (mutGen !== _tpCustomBotTokenMutationGen) return;
            try {
              localStorage.setItem(TP_DELIVERY_PREFS_STORAGE_KEY, JSON.stringify(nextStored));
            } catch (_e) {}
            if (enc.keyMode === "idb_non_extractable" && typeof cleanupLegacyVaultSeedIfSafeClient === "function") {
              cleanupLegacyVaultSeedIfSafeClient();
            }
          } catch (_e) {
            if (mutGen === _tpCustomBotTokenMutationGen) {
              if (typeof tgSecureStorageRemoveClient === "function") {
                tgSecureStorageRemoveClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY).catch(() => {});
              }
              if (typeof tgDeviceStorageRemoveClient === "function") {
                tgDeviceStorageRemoveClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY).catch(() => {});
              }
            }
          }
        })();
      }

      async function hydrateCustomBotTokenFromStorageClient() {
        if (_tpCachedCustomBotTokenPlain) return _tpCachedCustomBotTokenPlain;
        if (_tpCustomBotTokenHydratePromise) return _tpCustomBotTokenHydratePromise;
        const startGen = _tpCustomBotTokenMutationGen;
        _tpCustomBotTokenHydratePromise = (async () => {
          try {
            let parsed = null;
            try {
              const raw = localStorage.getItem(TP_DELIVERY_PREFS_STORAGE_KEY);
              if (raw) parsed = JSON.parse(raw);
            } catch (_e) {}
            if (!parsed || typeof parsed !== "object") return "";
            if (typeof parsed.customBotToken === "string" && parsed.customBotToken.trim()) {
              const legacyToken = parsed.customBotToken.trim();
              if (startGen !== _tpCustomBotTokenMutationGen) return "";
              persistDeliveryPreferencesLocalClient({ ...parsed, customBotToken: legacyToken });
              return legacyToken;
            }
            if (parsed.custom_bot_token_v !== 2 || parsed.has_custom_bot_token !== true) return "";
            let cipherB64u = typeof parsed.encrypted_custom_bot_token_b64u === "string"
              ? parsed.encrypted_custom_bot_token_b64u.trim()
              : "";
            if (!cipherB64u && parsed.custom_bot_token_secure_storage && typeof tgSecureStorageGetClient === "function") {
              cipherB64u = await tgSecureStorageGetClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY);
            }
            if (!cipherB64u && parsed.custom_bot_token_device_storage && typeof tgDeviceStorageGetClient === "function") {
              cipherB64u = await tgDeviceStorageGetClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY);
            }
            if (!cipherB64u || startGen !== _tpCustomBotTokenMutationGen) return "";
            const decrypted = await decryptCustomBotTokenEnvelopeClient(cipherB64u);
            if (!decrypted || startGen !== _tpCustomBotTokenMutationGen) return "";
            _tpCachedCustomBotTokenPlain = decrypted;
            if (state && state.settings && state.settings.deliveryConfig && typeof state.settings.deliveryConfig === "object") {
              state.settings.deliveryConfig = { ...state.settings.deliveryConfig, customBotToken: decrypted };
            }
            if (typeof refreshModalDeliveryTargetUiClient === "function" && document.getElementById("detailDeliveryChipBtn")) {
              try { refreshModalDeliveryTargetUiClient(); } catch (_e) {}
            }
            return decrypted;
          } catch (_e) {
            return "";
          } finally {
            _tpCustomBotTokenHydratePromise = null;
          }
        })();
        return _tpCustomBotTokenHydratePromise;
      }

      let deliveryPrefsSyncTimer = null;

      function resetDeliveryPreferencesStateOnLogoutClient(clearStorage = true) {
        _tpCustomBotTokenMutationGen += 1;
        _tpCachedCustomBotTokenPlain = "";
        _tpCustomBotTokenHydratePromise = null;
        modalDeliveryConfigExpanded = false;
        if (deliveryPrefsSyncTimer) {
          clearTimeout(deliveryPrefsSyncTimer);
          deliveryPrefsSyncTimer = null;
        }
        if (typeof state !== "undefined" && state && state.settings && typeof state.settings === "object") {
          state.settings.deliveryConfig = null;
        }
        if (clearStorage) {
          try { localStorage.removeItem(TP_DELIVERY_PREFS_STORAGE_KEY); } catch (_e) {}
          if (typeof tgSecureStorageRemoveClient === "function") {
            tgSecureStorageRemoveClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY).catch(() => {});
          }
          if (typeof tgDeviceStorageRemoveClient === "function") {
            tgDeviceStorageRemoveClient(TP_CUSTOM_BOT_TOKEN_SECURE_STORAGE_KEY).catch(() => {});
          }
        }
      }

      function getDeliveryPreferencesClient() {
        const defaults = {
          targetMode: "dm", // 'dm' | 'group' | 'custom_bot'
          targetGroupChatId: "",
          targetTopicId: "",
          topicRoutingMode: "off", // 'off' | 'by_type' | 'per_series'
          topicMap: {},
          sourceBridgeChatId: "",
          customBotToken: "",
          customBotUsername: "",
          afterSendAction: "open_minimize", // 'open_minimize' | 'open_close' | 'stay'
          retentionDays: 30 // 7 | 30 | 90 Tage KV Retention Policy
        };
        let local = {};
        let legacyPlainToken = "";
        let hasEncryptedTokenBacking = false;
        try {
          const raw = localStorage.getItem(TP_DELIVERY_PREFS_STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw) || {};
            if (parsed && typeof parsed === "object") {
              if (typeof parsed.customBotToken === "string" && parsed.customBotToken.trim()) {
                legacyPlainToken = parsed.customBotToken.trim();
                const scrubbed = { ...parsed };
                delete scrubbed.customBotToken;
                try {
                  localStorage.setItem(TP_DELIVERY_PREFS_STORAGE_KEY, JSON.stringify(scrubbed));
                } catch (_scrubErr) {}
              }
              hasEncryptedTokenBacking = Boolean(parsed.custom_bot_token_v === 2 && parsed.has_custom_bot_token === true);
              local = stripDeliveryPrefsEncMetaClient(parsed);
              delete local.customBotToken;
            }
          }
        } catch (e) {}
        if (legacyPlainToken) {
          if (!_tpCachedCustomBotTokenPlain) _tpCachedCustomBotTokenPlain = legacyPlainToken;
          persistDeliveryPreferencesLocalClient({ ...local, customBotToken: _tpCachedCustomBotTokenPlain });
        } else if (hasEncryptedTokenBacking && !_tpCachedCustomBotTokenPlain) {
          hydrateCustomBotTokenFromStorageClient().catch(() => {});
        }
        const fromServer = (state.settings && state.settings.deliveryConfig && typeof state.settings.deliveryConfig === "object")
          ? state.settings.deliveryConfig
          : {};
        const merged = { ...defaults, ...fromServer, ...local };
        const serverToken = typeof fromServer.customBotToken === "string" ? fromServer.customBotToken.trim() : "";
        const serverExplicitlyCleared = Object.prototype.hasOwnProperty.call(fromServer, "hasCustomBotToken") &&
          !fromServer.hasCustomBotToken && !fromServer.customBotId && !serverToken;
        if (serverExplicitlyCleared) {
          _tpCachedCustomBotTokenPlain = "";
          merged.customBotToken = "";
        } else {
          merged.customBotToken = _tpCachedCustomBotTokenPlain || serverToken || "";
        }
        merged.hasCustomBotToken = Boolean(merged.customBotToken || fromServer.hasCustomBotToken || fromServer.customBotId);
        // Server-side topicMap ist autoritativ (wird bei Auto-Erstellung im Worker aktualisiert)
        if (fromServer.topicMap && typeof fromServer.topicMap === "object" && Object.keys(fromServer.topicMap).length > 0) {
          merged.topicMap = fromServer.topicMap;
        } else if (!merged.topicMap || typeof merged.topicMap !== "object") {
          merged.topicMap = {};
        }
        const tMode = String(merged.topicRoutingMode || "off").trim().toLowerCase();
        merged.topicRoutingMode = (tMode === "by_type" || tMode === "per_series" || tMode === "off") ? tMode : "off";
        const act = String(merged.afterSendAction || "open_minimize").trim();
        merged.afterSendAction = (act === "open_minimize" || act === "open_close" || act === "stay") ? act : "open_minimize";
        const rDays = Number(merged.retentionDays);
        merged.retentionDays = (rDays === 7 || rDays === 30 || rDays === 90) ? rDays : 30;
        return merged;
      }

      if (typeof window !== "undefined") {
        try {
          if (localStorage.getItem(TP_DELIVERY_PREFS_STORAGE_KEY)) {
            hydrateCustomBotTokenFromStorageClient().catch(() => {});
          }
        } catch (_e) {}
      }

      let pendingClearCustomBotTokenSync = false;

      function saveDeliveryPreferencesClient(partial, syncServer = true, debounceMs = 0) {
        const hasExplicitToken = Boolean(partial && Object.prototype.hasOwnProperty.call(partial, "customBotToken"));
        const explicitClearRequested = Boolean(
          (partial && partial.clearCustomBotToken === true) ||
          (hasExplicitToken && !String(partial.customBotToken || "").trim())
        );
        const next = { ...getDeliveryPreferencesClient(), ...partial };
        delete next.clearCustomBotToken;
        if (explicitClearRequested) {
          next.customBotToken = "";
          next.hasCustomBotToken = false;
          pendingClearCustomBotTokenSync = true;
        } else if (hasExplicitToken) {
          const trimmedTok = String(partial.customBotToken || "").trim();
          next.hasCustomBotToken = Boolean(trimmedTok);
          if (trimmedTok) {
            pendingClearCustomBotTokenSync = false;
          }
        }
        persistDeliveryPreferencesLocalClient(next, { explicitToken: hasExplicitToken || explicitClearRequested });
        if (!state.settings) state.settings = {};
        state.settings.deliveryConfig = next;
        const isLocalZeroWorker = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (syncServer && !isLocalZeroWorker && state && state.isAuthenticated && chatId && chatId !== "guest") {
          if (deliveryPrefsSyncTimer) {
            clearTimeout(deliveryPrefsSyncTimer);
            deliveryPrefsSyncTimer = null;
          }
          const sendSync = () => {
            deliveryPrefsSyncTimer = null;
            if (window._tpLastWorkerOffline) return;
            const latestPrefs = getDeliveryPreferencesClient();
            const syncPayload = { ...latestPrefs };
            const latestTok = String(syncPayload.customBotToken || "").trim();
            const shouldClearToken = pendingClearCustomBotTokenSync && !latestTok;
            if (shouldClearToken) {
              syncPayload.clearCustomBotToken = true;
              delete syncPayload.customBotToken;
              pendingClearCustomBotTokenSync = false;
            } else if (!latestTok) {
              delete syncPayload.customBotToken;
            } else {
              pendingClearCustomBotTokenSync = false;
            }
            apiFetchJson(API_BASE + "/settings", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chatId, action: "save_delivery_config", deliveryConfig: syncPayload })
            }).catch(() => {
              if (shouldClearToken) {
                pendingClearCustomBotTokenSync = true;
              }
            });
          };
          const delay = Number(debounceMs) || 0;
          if (delay > 0) {
            deliveryPrefsSyncTimer = setTimeout(sendSync, delay);
          } else {
            sendSync();
          }
        }
        return next;
      }

      function getActiveDeliveryButtonLabelClient() {
        const prefs = getDeliveryPreferencesClient();
        if (prefs.targetMode === "group") {
          return prefs.targetGroupChatId ? "In Gruppe senden" : "Gruppe wählen & senden";
        }
        if (prefs.targetMode === "custom_bot") {
          return prefs.customBotUsername ? ("via @" + prefs.customBotUsername + " senden") : "Über eigenen Bot senden";
        }
        return "An Bot-Chat senden";
      }

      function buildModalDeliveryTargetChipHtml() {
        const prefs = getDeliveryPreferencesClient();
        const mode = prefs.targetMode || "dm";
        const needsConfig = (mode === "group" && !prefs.targetGroupChatId) || (mode === "custom_bot" && !prefs.customBotToken && !prefs.hasCustomBotToken);
        const isOpen = Boolean(modalDeliveryConfigExpanded);
        const shortLabel = mode === "group"
          ? "Gruppe"
          : (mode === "custom_bot" ? (prefs.customBotUsername ? ("@" + prefs.customBotUsername) : "Eigener Bot") : "Bot-Chat");
        const modeIcon = mode === "group" ? "users" : (mode === "custom_bot" ? "bot" : "send");
        const activeModeSummary = mode === "group"
          ? ("Eigene Gruppe" + (prefs.targetGroupChatId ? (" (" + esc(prefs.targetGroupChatId) + ")") : " (ID fehlt)"))
          : mode === "custom_bot"
            ? ("Eigener Bot" + (prefs.customBotUsername ? (" (@" + esc(prefs.customBotUsername) + ")") : ""))
            : "Bot-Privatchat (DM)";
        return '<button type="button" id="detailDeliveryChipBtn" class="detail-btn-glass detail-delivery-chip-btn act-btn-secondary' + (isOpen ? ' is-open' : '') + (needsConfig ? ' needs-config' : '') + '" data-act-order="3" aria-expanded="' + (isOpen ? 'true' : 'false') + '" aria-label="Versandziel: ' + esc(shortLabel) + '" onclick="toggleModalDeliveryConfigBoxClient()" title="Versandziel ändern: ' + activeModeSummary + '">' +
          uiIcoClient(modeIcon, "ui-ico-sm") +
          '<span class="act-btn-label">Ziel: ' + esc(shortLabel) + '</span>' +
          '<span class="detail-delivery-chip-caret" aria-hidden="true">' + (isOpen ? '▴' : '▾') + '</span>' +
        '</button>';
      }

      function buildModalDeliveryPopoverPanelHtml() {
        const prefs = getDeliveryPreferencesClient();
        const mode = prefs.targetMode || "dm";
        if (!modalDeliveryConfigExpanded) return '';
        const topicMode = prefs.topicRoutingMode || "off";
        return '<div id="detailDeliveryPopoverEl" class="detail-delivery-popover">' +
          '<div class="detail-delivery-popover-head tp-subbox-header">' +
            '<span class="ui-inline" style="font-size:11.5px;font-weight:800;color:var(--accent-primary,#38bdf8)">' + uiIcoClient("send", "ui-ico-xs") + '<span>Versandziel &amp; Optionen</span></span>' +
            '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="toggleModalDeliveryConfigBoxClient()" title="Schließen" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
          '</div>' +
          '<div class="detail-delivery-popover-row">' +
            '<span class="ui-inline" style="font-size:10.5px;color:var(--muted);font-weight:700"><span>Senden an:</span></span>' +
            '<button type="button" data-deliv-focus-id="mode_dm" class="delivery-pill-btn ' + (mode === 'dm' ? 'active' : '') + '" aria-pressed="' + (mode === 'dm' ? 'true' : 'false') + '" onclick="switchModalDeliveryModeClient(\\'dm\\')" title="An privaten Bot-Chat senden">' + uiIcoClient("chat", "ui-ico-xs") + '<span>Bot-Chat</span></button>' +
            '<button type="button" data-deliv-focus-id="mode_group" class="delivery-pill-btn ' + (mode === 'group' ? 'active' : '') + '" aria-pressed="' + (mode === 'group' ? 'true' : 'false') + '" onclick="switchModalDeliveryModeClient(\\'group\\')" title="In eigene Telegram-Gruppe senden">' + uiIcoClient("users", "ui-ico-xs") + '<span>Gruppe</span></button>' +
            '<button type="button" data-deliv-focus-id="mode_custom_bot" class="delivery-pill-btn ' + (mode === 'custom_bot' ? 'active' : '') + '" aria-pressed="' + (mode === 'custom_bot' ? 'true' : 'false') + '" onclick="switchModalDeliveryModeClient(\\'custom_bot\\')" title="Über eigenen Bot senden">' + uiIcoClient("bot", "ui-ico-xs") + '<span>Eigener Bot</span></button>' +
          '</div>' +
          '<div class="detail-delivery-popover-row">' +
            '<span class="ui-inline" style="font-size:10.5px;color:var(--muted);font-weight:700">' + uiIcoClient("folder", "ui-ico-xs") + '<span>Auto-Themen:</span></span>' +
            '<button type="button" data-deliv-focus-id="topic_off" class="delivery-pill-btn ' + (topicMode === 'off' ? 'active' : '') + '" aria-pressed="' + (topicMode === 'off' ? 'true' : 'false') + '" onclick="switchTopicRoutingModeClient(\\'off\\')" title="Keine automatischen Themen (Hauptchat oder manuelle Topic-ID)">' + uiIcoClient("radio_off", "ui-ico-xs") + '<span>Aus</span></button>' +
            '<button type="button" data-deliv-focus-id="topic_by_type" class="delivery-pill-btn ' + (topicMode === 'by_type' ? 'active' : '') + '" aria-pressed="' + (topicMode === 'by_type' ? 'true' : 'false') + '" onclick="switchTopicRoutingModeClient(\\'by_type\\')" title="Legt automatisch Filme & Serien als Themen an">' + uiIcoClient("film", "ui-ico-xs") + '<span>/</span>' + uiIcoClient("tv", "ui-ico-xs") + '<span>Typ</span></button>' +
            '<button type="button" data-deliv-focus-id="topic_per_series" class="delivery-pill-btn ' + (topicMode === 'per_series' ? 'active' : '') + '" aria-pressed="' + (topicMode === 'per_series' ? 'true' : 'false') + '" onclick="switchTopicRoutingModeClient(\\'per_series\\')" title="Filme in Filme, jede Serie bekommt automatisch ihr eigenes Thema">' + uiIcoClient("tv", "ui-ico-xs") + '<span>Pro Serie</span></button>' +
          '</div>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px">' +
            '<div>' +
              '<div class="ui-inline" style="font-size:10.5px;color:var(--muted);margin-bottom:3px">' + uiIcoClient("users", "ui-ico-xs") + '<span>Ziel-Gruppen Chat-ID (<code>/id</code>):</span></div>' +
              '<input id="modalDelivGroupIdInp" class="tma-input" value="' + esc(prefs.targetGroupChatId || '') + '" oninput="onModalDeliveryFieldInputClient()" placeholder="z.B. -1001987654321" style="width:100%;padding:5px 8px;font-size:11.5px" />' +
            '</div>' +
            '<div>' +
              '<div class="ui-inline" style="font-size:10.5px;color:var(--muted);margin-bottom:3px">' + uiIcoClient("hash", "ui-ico-xs") + '<span>Manuelle Topic-ID (Override):</span></div>' +
              '<input id="modalDelivTopicIdInp" class="tma-input" value="' + esc(prefs.targetTopicId || '') + '" oninput="onModalDeliveryFieldInputClient()" placeholder="Leer = Auto-Themen" style="width:100%;padding:5px 8px;font-size:11.5px" />' +
            '</div>' +
            '<div>' +
              '<div class="ui-inline" style="font-size:10.5px;color:var(--muted);margin-bottom:3px">' + uiIcoClient("box", "ui-ico-xs") + '<span>Quellgruppen-ID (optional):</span></div>' +
              '<input id="modalDelivSourceGroupInp" class="tma-input" value="' + esc(prefs.sourceBridgeChatId || '') + '" oninput="onModalDeliveryFieldInputClient()" placeholder="Auto (-100...) oder leer lassen" style="width:100%;padding:5px 8px;font-size:11.5px" />' +
            '</div>' +
            '<div>' +
              '<div class="ui-inline" style="font-size:10.5px;color:var(--muted);margin-bottom:3px">' + uiIcoClient("bot", "ui-ico-xs") + '<span>Eigenes Bot-Token (optional):</span></div>' +
              '<div style="display:flex;gap:4px;align-items:center">' +
                '<input id="modalDelivBotTokenInp" class="tma-input" type="password" value="' + esc(prefs.customBotToken || '') + '" oninput="onModalDeliveryFieldInputClient()" placeholder="123456:ABC-DEF..." style="width:100%;padding:5px 8px;font-size:11.5px" />' +
                '<button type="button" class="btn ui-inline" style="padding:4px 7px;font-size:11px" onclick="togglePasswordVisibilityClient(\\'modalDelivBotTokenInp\\',this)" title="Bot-Token ein-/ausblenden" aria-label="Bot-Token ein- oder ausblenden">' + uiIcoClient("eye", "ui-ico-xs") + '</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
          ((typeof isRealTelegramMiniAppClient === "function" && isRealTelegramMiniAppClient()) ? (
            '<div style="margin-top:8px;padding-top:7px;border-top:1px solid var(--border);display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
              '<span class="ui-inline" style="font-size:10.5px;color:var(--muted);font-weight:700">' + uiIcoClient("phone", "ui-ico-xs") + '<span>Nach dem Senden:</span></span>' +
              '<button type="button" data-deliv-focus-id="after_open_minimize" class="delivery-pill-btn ' + (prefs.afterSendAction === 'open_minimize' ? 'active' : '') + '" aria-pressed="' + (prefs.afterSendAction === 'open_minimize' ? 'true' : 'false') + '" onclick="switchAfterSendActionClient(\\'open_minimize\\')" title="Öffnet die gesendete Nachricht/den Chat und minimiert die Mini-App">' + uiIcoClient("chat", "ui-ico-xs") + '<span>Öffnen &amp; Minimieren</span></button>' +
              '<button type="button" data-deliv-focus-id="after_open_close" class="delivery-pill-btn ' + (prefs.afterSendAction === 'open_close' ? 'active' : '') + '" aria-pressed="' + (prefs.afterSendAction === 'open_close' ? 'true' : 'false') + '" onclick="switchAfterSendActionClient(\\'open_close\\')" title="Öffnet den Chat und schließt die Mini-App vollständig">' + uiIcoClient("x", "ui-ico-xs") + '<span>Schließen</span></button>' +
              '<button type="button" data-deliv-focus-id="after_stay" class="delivery-pill-btn ' + (prefs.afterSendAction === 'stay' ? 'active' : '') + '" aria-pressed="' + (prefs.afterSendAction === 'stay' ? 'true' : 'false') + '" onclick="switchAfterSendActionClient(\\'stay\\')" title="In der Mini-App bleiben (mit Button zum Öffnen im Hinweis)">' + uiIcoClient("pin", "ui-ico-xs") + '<span>In App bleiben</span></button>' +
            '</div>'
          ) : '') +
        '</div>';
      }

      function buildModalDeliveryTargetSelectorHtml() {
        return buildModalDeliveryTargetChipHtml();
      }

      function isRealBotSendableFileClient(f) {
        if (!f || typeof f !== "object") return false;
        const fid = String(f.telegram_file_id || f.file_id || "").trim();
        return Boolean(fid && !fid.startsWith("tpv1:") && !f._isTelePortV1Synthetic);
      }

      function hasBotSendableFilesOnDetailClient(d) {
        if (!d || typeof d !== "object") return false;
        const isZeroW = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroW) return false;
        if (Array.isArray(d.files) && d.files.some(isRealBotSendableFileClient)) return true;
        if (Array.isArray(d.allStreamFiles) && d.allStreamFiles.some(isRealBotSendableFileClient)) return true;
        if (Array.isArray(d.downloads) && d.downloads.some(isRealBotSendableFileClient)) return true;
        if (
          d.typeCode === "s" &&
          typeof activeSeasonCacheSeriesId !== "undefined" &&
          Number(activeSeasonCacheSeriesId) === Number(d.id) &&
          Array.isArray(activeSeasonCacheEpisodes) &&
          activeSeasonCacheEpisodes.some(ep => Array.isArray(ep?.files) && ep.files.some(isRealBotSendableFileClient))
        ) {
          return true;
        }
        return false;
      }
      window.isRealBotSendableFileClient = isRealBotSendableFileClient;
      window.hasBotSendableFilesOnDetailClient = hasBotSendableFilesOnDetailClient;

      function refreshModalDeliveryTargetUiClient() {
        const actD = state.activeDetails;
        const actIsV1 = isTelePortV1TitleObjClient(actD);
        const actHasBotFiles = hasBotSendableFilesOnDetailClient(actD);
        const actCanShowDeliveryChip = Boolean(!actIsV1 || actHasBotFiles);
        const actHasArch = hasActiveDetailArchiveDownloadsClient(actD);
        const popMountBefore = document.getElementById("detailDeliveryPopoverMount");
        const prevSpatial = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : null;
        const prevFocusId = (prevSpatial && popMountBefore && popMountBefore.contains(prevSpatial))
          ? (prevSpatial.getAttribute("data-deliv-focus-id") || prevSpatial.id || "")
          : "";
        const prevWasChip = Boolean(prevSpatial && prevSpatial.id === "detailDeliveryChipBtn");
        const chipBtn = document.getElementById("detailDeliveryChipBtn");
        if (chipBtn) {
          tpReplaceOuterSafeTemplateClient(chipBtn, actCanShowDeliveryChip ? buildModalDeliveryTargetChipHtml() : "");
        }
        const popMount = document.getElementById("detailDeliveryPopoverMount");
        if (popMount) {
          tpMountSafeTemplateClient(popMount, (actCanShowDeliveryChip || (actHasArch && modalDeliveryConfigExpanded))
            ? buildModalDeliveryPopoverPanelHtml()
            : "");
        }
        if (typeof window.scheduleSmartActionBarSyncClient === "function") {
          window.scheduleSmartActionBarSyncClient(document.getElementById("detailActionPrimaryGroupEl"));
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          if (prevFocusId && popMount && popMount.firstElementChild) {
            const restored = popMount.querySelector('[data-deliv-focus-id="' + prevFocusId + '"]') || document.getElementById(prevFocusId);
            if (restored) jumpSpatialFocus(restored, false);
          } else if (prevWasChip) {
            const nextChip = document.getElementById("detailDeliveryChipBtn");
            if (nextChip) jumpSpatialFocus(nextChip, false);
          }
        } else if ((prevFocusId || prevWasChip) && typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }
      }

      function syncDynamicDeliveryButtonLabelsClient() {
        const lbl = getActiveDeliveryButtonLabelClient();
        document.querySelectorAll('[data-dynamic-delivery-btn="1"]').forEach(btn => {
          if (btn.getAttribute("data-tpv1-direct-play") === "1" || String(btn.getAttribute("data-fid") || "").startsWith("tpv1:")) {
            return;
          }
          if (btn.getAttribute("aria-busy") === "true" || (btn.dataset && btn.dataset.tpCooldownActive === "1")) {
            return;
          }
          const hasUt = btn.getAttribute("data-has-ut") === "1";
          const isCompact = btn.getAttribute("data-compact-play") === "1";
          const fullTxt = lbl + (hasUt ? " + UT" : "");
          btn.setAttribute("title", fullTxt);
          if (isCompact) {
            btn.textContent = "▶ Senden";
          } else {
            btn.textContent = "▶ " + fullTxt;
          }
        });
      }

      function switchModalDeliveryModeClient(nextMode) {
        const prefs = saveDeliveryPreferencesClient({ targetMode: nextMode || "dm" });
        if ((nextMode === "group" && !prefs.targetGroupChatId) || (nextMode === "custom_bot" && !prefs.customBotToken && !prefs.hasCustomBotToken)) {
          modalDeliveryConfigExpanded = true;
        }
        refreshModalDeliveryTargetUiClient();
        syncDynamicDeliveryButtonLabelsClient();
      }

      function toggleModalDeliveryConfigBoxClient(scrollToPopover = false) {
        modalDeliveryConfigExpanded = !modalDeliveryConfigExpanded;
        if (modalDeliveryConfigExpanded) {
          ["modalPosterPickerBox", "modalRemapMediaBox"].forEach(pId => {
            const pEl = document.getElementById(pId);
            if (pEl && pEl.style.display !== "none") {
              pEl.style.display = "none";
              if (pId === "modalPosterPickerBox" && typeof modalPosterPickerReqSeq === "number") modalPosterPickerReqSeq++;
              if (pId === "modalRemapMediaBox" && typeof modalRemapSearchReqSeq === "number") modalRemapSearchReqSeq++;
            }
          });
          const moreBox = document.getElementById("modalMoreActionsBox");
          const moreBtn = document.getElementById("modalMoreActionsBtn");
          if (moreBox && moreBox.style.display !== "none") {
            moreBox.style.display = "none";
            if (moreBtn) {
              tpMountSafeTemplateClient(moreBtn, '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/></svg>Mehr');
              moreBtn.setAttribute("aria-expanded", "false");
            }
          }
        }
        const prevPopMount = document.getElementById("detailDeliveryPopoverMount");
        const focusWasInPopover = Boolean(
          prevPopMount &&
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          prevPopMount.contains(currentSpatialEl)
        );
        refreshModalDeliveryTargetUiClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const popMount = document.getElementById("detailDeliveryPopoverMount");
        if (modalDeliveryConfigExpanded) {
          if (popMount && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            const activeOpt = popMount.querySelector(".delivery-pill-btn.active") || popMount.querySelector(".delivery-pill-btn, input, button");
            if (activeOpt) jumpSpatialFocus(activeOpt, true, "down");
          }
          if (popMount && scrollToPopover) {
            if (typeof scrollDetailModalToHeroStageTopClient === "function") {
              scrollDetailModalToHeroStageTopClient();
            }
            setTimeout(() => {
              if (!popMount.isConnected) return;
              try {
                popMount.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth", block: "nearest" });
              } catch (_e) {}
            }, 60);
          }
        } else {
          const chipBtn = document.getElementById("detailDeliveryChipBtn");
          if (chipBtn && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(chipBtn, false, "up");
          } else if (focusWasInPopover) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
        }
      }

      function switchAfterSendActionClient(nextAction) {
        const clean = (nextAction === "open_minimize" || nextAction === "open_close" || nextAction === "stay")
          ? nextAction
          : "open_minimize";
        saveDeliveryPreferencesClient({ afterSendAction: clean }, true);
        refreshModalDeliveryTargetUiClient();
        const labelMap = {
          open_minimize: "Nach dem Senden: Nachricht öffnen & Mini-App minimieren",
          open_close: "Nach dem Senden: Nachricht öffnen & Mini-App schließen",
          stay: "Nach dem Senden: In Mini-App bleiben (mit Öffnen-Button)"
        };
        showHudToast(labelMap[clean]);
      }

      function switchTopicRoutingModeClient(nextMode, reloadSettings = false) {
        const clean = (nextMode === "by_type" || nextMode === "per_series" || nextMode === "off") ? nextMode : "off";
        saveDeliveryPreferencesClient({ topicRoutingMode: clean }, true);
        refreshModalDeliveryTargetUiClient();
        if (reloadSettings && typeof loadSettingsView === "function") loadSettingsView(true);
        const labelMap = {
          off: "Auto-Themen aus (Hauptchat / manuelle Topic-ID)",
          by_type: "Auto-Themen aktiv: Filme & Serien",
          per_series: "Auto-Themen aktiv: Filme & eigenes Thema pro Serie"
        };
        showHudToast(labelMap[clean]);
      }

      function resetDeliveryTopicMapClient(reloadSettings = false) {
        const next = { ...getDeliveryPreferencesClient(), topicMap: {}, resetTopicMap: true };
        const toStore = { ...next };
        delete toStore.resetTopicMap;
        persistDeliveryPreferencesLocalClient(toStore);
        if (!state.settings) state.settings = {};
        state.settings.deliveryConfig = { ...next, resetTopicMap: undefined };
        const isOfflineZeroWorkerReset = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (!isOfflineZeroWorkerReset && state && state.isAuthenticated && chatId && chatId !== "guest") {
          apiFetchJson(API_BASE + "/settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chatId, action: "save_delivery_config", deliveryConfig: next })
          }).then(() => {
            if (reloadSettings && typeof loadSettingsView === "function") loadSettingsView(true);
          }).catch(() => {});
        } else if (reloadSettings && typeof loadSettingsView === "function") {
          loadSettingsView(true);
        }
        showHudToast("🔄 Themen-Zuordnung zurückgesetzt");
      }

      function formatResolvedTopicToastSuffixClient(resObj) {
        if (!resObj || !resObj.resolvedTopicId) return "";
        const tName = String(resObj.resolvedTopicName || ("Topic #" + resObj.resolvedTopicId)).trim();
        return " · 🗂️ " + tName + (resObj.topicAutoCreated ? " (neu)" : "");
      }

      function openSentTelegramMessageClient(openUrl, opts = {}) {
        let safeUrl = (typeof safeHttpUrl === "function") ? safeHttpUrl(openUrl) : ( /^https?:\\/\\//i.test(String(openUrl || "").trim()) ? String(openUrl).trim() : "" );
        const mode = String(opts.afterSendAction || "open_minimize");
        const targetMode = String(opts.targetMode || "dm");
        let isDirectLink = Boolean(opts.isDirectMessageLink);
        const fallbackBotUser = String(opts.botUsername || "").replace(/^@/, "").trim();
        const isInsideTg = Boolean(tg && (tg.initData || (tg.platform && tg.platform !== "unknown")));
        const launchedChatType = String(tg?.initDataUnsafe?.chat_type || "").toLowerCase();

        // Schutz gegen Versehen (Saved Messages): Im DM-Modus niemals auf den eigenen Telegram-Usernamen springen!
        const ownUsername = String(tg?.initDataUnsafe?.user?.username || "").replace(/^@/, "").trim().toLowerCase();
        if (targetMode !== "group" && safeUrl && ownUsername) {
          const selfMatch = safeUrl.match(/^https?:\\/\\/t\\.me\\/([A-Za-z0-9_]+)(?:\\/.*)?$/i);
          if (selfMatch && selfMatch[1].toLowerCase() === ownUsername) {
            safeUrl = (fallbackBotUser && fallbackBotUser.toLowerCase() !== ownUsername)
              ? ("https://t.me/" + fallbackBotUser)
              : "";
            isDirectLink = false;
          }
        }

        const isOwnBotDmContext = targetMode === "dm" && !isDirectLink && (!launchedChatType || launchedChatType === "sender");

        if (isInsideTg) {
          if (mode === "open_close") {
            if (!isOwnBotDmContext && safeUrl && typeof tg.openTelegramLink === "function") {
              try { tg.openTelegramLink(safeUrl); } catch (_e) {}
              if (typeof tg.close === "function") {
                setTimeout(() => { try { tg.close(); } catch (_e) {} }, 220);
              }
              return true;
            }
            if (typeof tg.close === "function") {
              try { tg.close(); return true; } catch (_e) {}
            }
          }
          // Standard "open_minimize": openTelegramLink springt direkt zur Nachricht/zum Chat und minimiert die Mini-App nativ in Telegram
          if (safeUrl && typeof tg.openTelegramLink === "function") {
            try { tg.openTelegramLink(safeUrl); return true; } catch (_e) {}
          }
          if (typeof tg.close === "function") {
            try { tg.close(); return true; } catch (_e) {}
          }
          return false;
        }
        if (safeUrl) {
          return openExternalUrlSafe(safeUrl);
        }
        if (typeof buildBestTelegramDeepLinkClient === "function") {
          const prefs = typeof getDeliveryPreferencesClient === "function" ? getDeliveryPreferencesClient() : {};
          const resolved = buildBestTelegramDeepLinkClient("", {
            targetMode: opts.targetMode || prefs.targetMode || "dm",
            botUsername: fallbackBotUser || (state && state.botUsername) || "",
            targetGroupChatId: prefs.targetGroupChatId || "",
            targetTopicId: prefs.targetTopicId || ""
          });
          if (resolved && resolved.webUrl) {
            return openExternalUrlSafe(resolved.webUrl);
          }
        }
        return false;
      }

      function findNextBotSendableEpisodeClient(seriesId, seasonNum, currentEpisodeNum) {
        const sid = Number(seriesId || 0);
        const sn = Number(seasonNum);
        const curEp = Number(currentEpisodeNum || 0);
        if (!sid || !Number.isFinite(sn) || !curEp) return null;
        const pickSendableFile = (ep) => {
          if (!ep) return null;
          if (ep._resolvedActiveFile && isRealBotSendableFileClient(ep._resolvedActiveFile)) {
            return ep._resolvedActiveFile;
          }
          if (Array.isArray(ep.files)) {
            const hit = ep.files.find(isRealBotSendableFileClient);
            if (hit) return hit;
          }
          return null;
        };
        if (
          typeof activeSeasonCacheSeriesId !== "undefined" &&
          Number(activeSeasonCacheSeriesId) === sid &&
          Number(activeSeasonCacheSeason) === sn &&
          Array.isArray(activeSeasonCacheEpisodes)
        ) {
          const sortedEps = activeSeasonCacheEpisodes
            .filter(ep => ep && Number(ep.episode_number || 0) > curEp)
            .sort((a, b) => Number(a.episode_number || 0) - Number(b.episode_number || 0));
          for (let i = 0; i < sortedEps.length; i++) {
            const ep = sortedEps[i];
            const sendFile = pickSendableFile(ep);
            if (!sendFile) continue;
            const epNum = Number(ep.episode_number);
            const epCode = "S" + String(sn).padStart(2, "0") + "E" + String(epNum).padStart(2, "0");
            const epTitle = String(ep.name || ("Folge " + epNum)).trim();
            return {
              seriesId: sid,
              season: sn,
              episode: epNum,
              epCode,
              epName: epTitle,
              fileId: String(sendFile.telegram_file_id || sendFile.file_id || ""),
              quality: String(sendFile.quality || "1080p"),
              fileSize: typeof formatFileSizeClient === "function" ? formatFileSizeClient(sendFile.file_size) : "",
              tags: typeof cleanUserVisibleStreamTagsClient === "function"
                ? (cleanUserVisibleStreamTagsClient(sendFile.versionLabel || sendFile.tags || "Originalfassung") || "Originalfassung")
                : String(sendFile.versionLabel || sendFile.tags || "Originalfassung")
            };
          }
        }
        const actD = state.activeDetails;
        if (actD && actD.typeCode === "s" && Number(actD.id) === sid && Array.isArray(actD.allStreamFiles)) {
          const candFiles = actD.allStreamFiles
            .filter(f =>
              isRealBotSendableFileClient(f) &&
              Number(f.season_number ?? sn) === sn &&
              Number(f.episode_number || 0) > curEp &&
              String(f.codec || "").toUpperCase() !== "RAR"
            )
            .sort((a, b) => Number(a.episode_number || 0) - Number(b.episode_number || 0));
          if (candFiles.length > 0) {
            const f0 = candFiles[0];
            const epNum = Number(f0.episode_number);
            const epCode = "S" + String(sn).padStart(2, "0") + "E" + String(epNum).padStart(2, "0");
            const epTitle = typeof resolveClientEpisodeTitle === "function"
              ? resolveClientEpisodeTitle(sid, sn, epNum, f0)
              : ("Folge " + epNum);
            return {
              seriesId: sid,
              season: sn,
              episode: epNum,
              epCode,
              epName: epTitle,
              fileId: String(f0.telegram_file_id || f0.file_id || ""),
              quality: String(f0.quality || "1080p"),
              fileSize: typeof formatFileSizeClient === "function" ? formatFileSizeClient(f0.file_size) : "",
              tags: typeof cleanUserVisibleStreamTagsClient === "function"
                ? (cleanUserVisibleStreamTagsClient(f0.versionLabel || f0.tags || "Originalfassung") || "Originalfassung")
                : String(f0.versionLabel || f0.tags || "Originalfassung")
            };
          }
          // Staffelgrenzen-Fallback: Nach dem Staffelfinale automatisch S(n+1)E01 anbieten (0 extra Worker-Requests)
          const nextSeasonFiles = actD.allStreamFiles
            .filter(f =>
              isRealBotSendableFileClient(f) &&
              Number(f.season_number || 0) > sn &&
              Number(f.episode_number || 0) > 0 &&
              String(f.codec || "").toUpperCase() !== "RAR"
            )
            .sort((a, b) =>
              (Number(a.season_number || 0) - Number(b.season_number || 0)) ||
              (Number(a.episode_number || 0) - Number(b.episode_number || 0))
            );
          if (nextSeasonFiles.length > 0) {
            const nf0 = nextSeasonFiles[0];
            const nextSn = Number(nf0.season_number);
            const nextEpNum = Number(nf0.episode_number);
            const epCode = "S" + String(nextSn).padStart(2, "0") + "E" + String(nextEpNum).padStart(2, "0");
            const epTitle = typeof resolveClientEpisodeTitle === "function"
              ? resolveClientEpisodeTitle(sid, nextSn, nextEpNum, nf0)
              : ("Folge " + nextEpNum);
            return {
              seriesId: sid,
              season: nextSn,
              episode: nextEpNum,
              epCode,
              epName: epTitle,
              fileId: String(nf0.telegram_file_id || nf0.file_id || ""),
              quality: String(nf0.quality || "1080p"),
              fileSize: typeof formatFileSizeClient === "function" ? formatFileSizeClient(nf0.file_size) : "",
              tags: typeof cleanUserVisibleStreamTagsClient === "function"
                ? (cleanUserVisibleStreamTagsClient(nf0.versionLabel || nf0.tags || "Originalfassung") || "Originalfassung")
                : String(nf0.versionLabel || nf0.tags || "Originalfassung")
            };
          }
        }
        return null;
      }
      window.findNextBotSendableEpisodeClient = findNextBotSendableEpisodeClient;

      function triggerBingeNextEpisodeSendClient(btnEl, nextInfo) {
        if (!nextInfo || !nextInfo.fileId) return;
        if (typeof getBotDeliveryCooldownRemainingSecClient === "function" && getBotDeliveryCooldownRemainingSecClient() > 0) {
          if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
            paintBotDeliveryCooldownButtonsClient();
          }
          return;
        }
        const seriesTitle = String(state.activeDetails?.title || "Serie").trim();
        const fullTitle = seriesTitle + " " + nextInfo.epCode + (nextInfo.epName ? (" - " + nextInfo.epName) : "");
        if (typeof requestTelegramStream === "function") {
          requestTelegramStream(nextInfo.fileId, fullTitle, nextInfo.quality || "1080p", {
            deliveryMode: "bot",
            triggerBtnEl: btnEl || null,
            typeCode: "s",
            tmdbId: nextInfo.seriesId,
            seriesId: nextInfo.seriesId,
            season: nextInfo.season,
            episode: nextInfo.episode,
            epName: nextInfo.epName || "",
            fileSize: nextInfo.fileSize || "",
            tags: nextInfo.tags || "Originalfassung",
            rowKey: "s_" + nextInfo.seriesId + "_" + nextInfo.season + "_" + nextInfo.episode
          });
        }
      }
      window.triggerBingeNextEpisodeSendClient = triggerBingeNextEpisodeSendClient;

      function renderBotDeliveryConfirmBannerClient(confirmRec = null) {
        const mount = document.getElementById("tpBotDeliveryConfirmMount");
        if (!mount) return;
        const actD = state.activeDetails;
        const detailKey = actD && actD.id ? ((actD.typeCode || "m") + "_" + String(actD.id)) : "";
        const rec = confirmRec || (detailKey && typeof getLatestBotDeliveryConfirmClient === "function"
          ? getLatestBotDeliveryConfirmClient(detailKey)
          : null);
        if (!rec) {
          delete mount.dataset.tpConfirmSig;
          tpClearElClient(mount);
          return;
        }
        if (detailKey && rec.tmdbId && (rec.typeCode + "_" + String(rec.tmdbId)) !== detailKey) {
          delete mount.dataset.tpConfirmSig;
          tpClearElClient(mount);
          return;
        }
        const isInsideTg = Boolean(tg && (tg.initData || (tg.platform && tg.platform !== "unknown")));
        const isNativeApk = Boolean(window.TelePortNative);
        const canOpenChat = Boolean(!isNativeApk && (rec.openUrl || isInsideTg));
        const nextEp = (rec.seriesId && rec.season !== null && rec.episode !== null)
          ? findNextBotSendableEpisodeClient(rec.seriesId, rec.season, rec.episode)
          : null;
        const renderSig = [
          detailKey,
          rec.fileId || "",
          rec.rowKey || "",
          rec.sentAt || 0,
          rec.queued ? "1" : "0",
          rec.queuePos || 0,
          rec.etaSec || 0,
          canOpenChat ? "1" : "0",
          nextEp ? (nextEp.epCode + ":" + nextEp.fileId) : ""
        ].join("|");
        if (mount.dataset.tpConfirmSig === renderSig && mount.firstElementChild) {
          if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
            paintBotDeliveryCooldownButtonsClient(true);
          }
          return;
        }
        const hadSpatialFocusInBanner = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          mount.contains(currentSpatialEl)
        );
        const statusHeadline = rec.queued
          ? ("In Anti-Spam-Warteschleife (#" + Math.max(1, Number(rec.queuePos || 1)) + (rec.etaSec ? (", ~" + rec.etaSec + " s") : "") + "): " + (rec.title || "Stream"))
          : ("Gesendet" + (rec.destLabel ? (" an " + rec.destLabel) : "") + ": " + (rec.title || "Stream"));

        const leftWrap = tpElClient("div", { "class": "tp-delivery-confirm-main" }, [
          tpElClient("span", { "class": "tp-delivery-confirm-ico", "aria-hidden": "true" }, [
            tpUiIcoNodeClient("check", "ui-ico-sm")
          ]),
          tpElClient("div", { "class": "tp-delivery-confirm-copy" }, [
            tpElClient("div", { "class": "tp-delivery-confirm-title", text: statusHeadline }),
            rec.quality
              ? tpElClient("div", { "class": "tp-delivery-confirm-sub", text: rec.quality + (rec.queued ? " · Automatische Zustellung aktiv" : " · Bereit im Telegram-Chat") })
              : null
          ])
        ]);

        const actionsWrap = tpElClient("div", { "class": "tp-delivery-confirm-actions" });

        if (canOpenChat) {
          const openBtn = tpElClient("button", {
            type: "button",
            "class": "tp-delivery-confirm-open-btn",
            title: rec.isDirectMessageLink ? "Direkt zur gesendeten Nachricht im Telegram-Chat springen" : "Telegram-Chat direkt öffnen"
          }, [
            tpUiIcoNodeClient("send", "ui-ico-xs"),
            tpElClient("span", { text: "Im Telegram-Chat öffnen" })
          ]);
          openBtn.addEventListener("click", () => {
            const prefs = getDeliveryPreferencesClient();
            openSentTelegramMessageClient(rec.openUrl || "", {
              afterSendAction: (prefs.afterSendAction === "stay" || !prefs.afterSendAction) ? "open_minimize" : prefs.afterSendAction,
              targetMode: rec.targetMode || prefs.targetMode || "dm",
              isDirectMessageLink: Boolean(rec.isDirectMessageLink),
              botUsername: rec.botUsername || ""
            });
          });
          actionsWrap.appendChild(openBtn);
        }

        if (nextEp) {
          const bingeBtn = tpElClient("button", {
            type: "button",
            "class": "tp-binge-next-btn",
            "data-bot-send-btn": "1",
            "data-delivery-mode": "bot",
            title: "Nächste Folge senden (" + nextEp.epCode + "): " + nextEp.epName
          }, [
            tpElClient("span", { "class": "tp-binge-next-label", text: "Nächste Folge senden (" + nextEp.epCode + ")" }),
            nextEp.epName ? tpElClient("span", { "class": "tp-binge-next-preview", text: "· " + nextEp.epName }) : null
          ]);
          bingeBtn.addEventListener("click", () => {
            triggerBingeNextEpisodeSendClient(bingeBtn, nextEp);
          });
          actionsWrap.appendChild(bingeBtn);
        }

        const closeBtn = tpElClient("button", {
          type: "button",
          "class": "tp-delivery-confirm-close-btn",
          title: "Bestätigung ausblenden",
          "aria-label": "Bestätigung ausblenden"
        }, [tpUiIcoNodeClient("x", "ui-ico-xs")]);
        closeBtn.addEventListener("click", () => {
          if (typeof dismissBotDeliveryConfirmClient === "function") {
            dismissBotDeliveryConfirmClient(detailKey);
          } else {
            delete mount.dataset.tpConfirmSig;
            tpClearElClient(mount);
          }
        });
        actionsWrap.appendChild(closeBtn);

        const bannerEl = tpElClient("div", {
          "class": "tp-delivery-confirm-banner" + (rec.queued ? " is-queued" : ""),
          role: "status",
          "aria-live": "polite"
        }, [leftWrap, actionsWrap]);

        mount.dataset.tpConfirmSig = renderSig;
        mount.replaceChildren(bannerEl);
        if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
          paintBotDeliveryCooldownButtonsClient(true);
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (
          hadSpatialFocusInBanner &&
          typeof shouldUseAutoSpatialFocusClient === "function" &&
          shouldUseAutoSpatialFocusClient() &&
          typeof jumpSpatialFocus === "function"
        ) {
          const focusFallback = bannerEl.querySelector(".tp-binge-next-btn:not(:disabled), .tp-delivery-confirm-open-btn:not(:disabled), .tp-delivery-confirm-close-btn");
          if (focusFallback) {
            jumpSpatialFocus(focusFallback, false);
          }
        }
      }
      window.renderBotDeliveryConfirmBannerClient = renderBotDeliveryConfirmBannerClient;

      function hasTelegramDirectApiKeyClient() {
        if (typeof getTgApiCredsStatusClient !== "function") return false;
        try {
          const st = getTgApiCredsStatusClient();
          return Boolean(st && st.source && st.source !== "none");
        } catch (_e) {
          return false;
        }
      }

      function handleAfterTelegramSendClient(streamRes, toastText, extra = {}) {
        const prefs = getDeliveryPreferencesClient();
        const afterSendAction = prefs.afterSendAction || "open_minimize";
        const isInsideTg = Boolean(tg && (tg.initData || (tg.platform && tg.platform !== "unknown")));
        if (typeof triggerTmaHapticClient === "function") {
          triggerTmaHapticClient("success");
        }

        const resolvedBotUser = String(
          streamRes?.botUsername ||
          (prefs.targetMode === "custom_bot" ? prefs.customBotUsername : "") ||
          (state && state.botUsername) ||
          ""
        ).replace(/^@/, "").trim();
        const deepLinkInfo = typeof buildBestTelegramDeepLinkClient === "function"
          ? buildBestTelegramDeepLinkClient(streamRes?.openMessageUrl || "", {
              targetMode: prefs.targetMode || "dm",
              botUsername: resolvedBotUser,
              targetGroupChatId: streamRes?.targetChatId || prefs.targetGroupChatId || "",
              targetTopicId: streamRes?.topicId || prefs.targetTopicId || ""
            })
          : {
              webUrl: String(streamRes?.openMessageUrl || (resolvedBotUser ? ("https://t.me/" + resolvedBotUser) : "")).trim(),
              nativeTgUrl: "",
              botUsername: resolvedBotUser
            };
        const safeUrl = (typeof safeHttpUrl === "function")
          ? safeHttpUrl(deepLinkInfo.webUrl || "")
          : (/^https?:\\/\\//i.test(deepLinkInfo.webUrl || "") ? deepLinkInfo.webUrl : "");
        const isDirectMessageLink = Boolean(streamRes?.isDirectMessageLink);
        const actionLabel = isDirectMessageLink ? "💬 Nachricht in Telegram öffnen" : "💬 In Telegram öffnen";
        const hasTgApiKey = hasTelegramDirectApiKeyClient();
        const canJumpToChat = Boolean(safeUrl || isInsideTg);
        const autoOpenInExternalTelegram = Boolean(
          !isInsideTg &&
          !hasTgApiKey &&
          Boolean(safeUrl) &&
          afterSendAction !== "stay"
        );
        const willAutoTrigger = Boolean(
          !extra.skipAutoAction &&
          !streamRes?.queued &&
          (
            (isInsideTg && (afterSendAction === "open_minimize" || afterSendAction === "open_close")) ||
            autoOpenInExternalTelegram
          )
        );

        if (extra && extra.sentMeta && typeof recordBotDeliverySentSessionClient === "function") {
          const sentRec = recordBotDeliverySentSessionClient({
            ...extra.sentMeta,
            openUrl: safeUrl,
            isDirectMessageLink,
            botUsername: resolvedBotUser,
            targetMode: prefs.targetMode || "dm",
            queued: Boolean(streamRes?.queued),
            queuePos: Number(streamRes?.job?.position || 0) || 0,
            etaSec: streamRes?.queued && streamRes?.job
              ? Math.max(1, Math.ceil((Number(streamRes.job.waitMs) || 1150) / 1000))
              : 0
          });
          renderBotDeliveryConfirmBannerClient(sentRec);
        }

        const finalToastMsg = willAutoTrigger
          ? (toastText + (isInsideTg
              ? (afterSendAction === "open_close" ? " — schließe Mini-App..." : " — öffne Chat...")
              : " — öffne Telegram..."))
          : toastText;

        showHudToast(
          finalToastMsg,
          canJumpToChat
            ? {
                actionLabel,
                durationMs: willAutoTrigger ? 3200 : 6200,
                onAction: () => openSentTelegramMessageClient(safeUrl, {
                  afterSendAction: afterSendAction === "stay" ? "open_minimize" : afterSendAction,
                  targetMode: prefs.targetMode || "dm",
                  isDirectMessageLink,
                  botUsername: resolvedBotUser
                })
              }
            : null
        );

        if (willAutoTrigger) {
          setTimeout(() => {
            openSentTelegramMessageClient(safeUrl, {
              afterSendAction,
              targetMode: prefs.targetMode || "dm",
              isDirectMessageLink,
              botUsername: resolvedBotUser
            });
          }, isInsideTg ? 450 : 350);
        }
      }

      function onModalDeliveryFieldInputClient() {
        const gVal = document.getElementById("modalDelivGroupIdInp")?.value.trim() || "";
        const tVal = document.getElementById("modalDelivTopicIdInp")?.value.trim() || "";
        const sVal = document.getElementById("modalDelivSourceGroupInp")?.value.trim() || "";
        const bVal = document.getElementById("modalDelivBotTokenInp")?.value.trim() || "";
        const partial = {
          targetGroupChatId: gVal,
          targetTopicId: tVal,
          sourceBridgeChatId: sVal
        };
        if (bVal) partial.customBotToken = bVal;
        const nextPrefs = saveDeliveryPreferencesClient(partial, true, 650);
        const chipBtn = document.getElementById("detailDeliveryChipBtn");
        if (chipBtn) {
          const mode = nextPrefs.targetMode || "dm";
          const needsConfig = (mode === "group" && !nextPrefs.targetGroupChatId) || (mode === "custom_bot" && !nextPrefs.customBotToken && !nextPrefs.hasCustomBotToken);
          chipBtn.classList.toggle("needs-config", needsConfig);
          const activeModeSummary = mode === "group"
            ? ("Eigene Gruppe" + (nextPrefs.targetGroupChatId ? (" (" + nextPrefs.targetGroupChatId + ")") : " (ID fehlt)"))
            : mode === "custom_bot"
              ? ("Eigener Bot" + (nextPrefs.customBotUsername ? (" (@" + nextPrefs.customBotUsername + ")") : ""))
              : "Bot-Privatchat (DM)";
          chipBtn.setAttribute("title", "Versandziel ändern: " + activeModeSummary);
        }
        syncDynamicDeliveryButtonLabelsClient();
      }

      let settingsDeliveryActionInFlight = false;

      async function verifyAndConnectCustomBotInSettingsClient() {
        if (settingsDeliveryActionInFlight) return;
        const tokenInp = document.getElementById("settingsCustomBotTokenInp");
        const groupInp = document.getElementById("settingsTargetGroupIdInp");
        const topicInp = document.getElementById("settingsTargetTopicIdInp");
        const sourceInp = document.getElementById("settingsSourceBridgeIdInp");
        const statusEl = document.getElementById("customBotVerifyStatus");
        const token = tokenInp ? tokenInp.value.trim() : "";
        const settingsPartial = {
          targetGroupChatId: groupInp ? groupInp.value.trim() : "",
          targetTopicId: topicInp ? topicInp.value.trim() : "",
          sourceBridgeChatId: sourceInp ? sourceInp.value.trim() : ""
        };
        if (token) settingsPartial.customBotToken = token;
        saveDeliveryPreferencesClient(settingsPartial, true);
        if (!token) {
          if (statusEl) statusEl.textContent = "✅ Gruppen- & Versand-Einstellungen gespeichert!";
          showHudToast("✅ Versand-Einstellungen gespeichert");
          return;
        }
        const isZeroWorkerBotVerify = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerBotVerify) {
          if (statusEl) statusEl.textContent = "ℹ️ Lokal gespeichert — Bot-Verifizierung erfordert eine aktive Server-Verbindung.";
          showHudToast("ℹ️ Bot-Verifizierung im lokalen 0-Worker-Modus nicht verfügbar");
          return;
        }
        settingsDeliveryActionInFlight = true;
        if (statusEl) statusEl.textContent = "⏳ Prüfe eigenes Bot-Token & aktiviere Webhook...";
        try {
          const r = await apiFetchJson(API_BASE + "/custom-bot/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chatId,
              botToken: token,
              registerWebhook: true
            })
          });
          if (r && r.ok) {
            saveDeliveryPreferencesClient({
              customBotToken: token,
              customBotUsername: r.botUsername || ""
            }, true);
            if (statusEl) {
              tpMountSafeTemplateClient(statusEl, "✅ Verbunden mit <b>@" + esc(r.botUsername || r.firstName) + "</b>! Webhook aktiv: <code>" + esc(r.webhookUrl || "") + "</code>");
            }
            showHudToast("🤖 Eigener Bot @" + (r.botUsername || "Bot") + " verbunden!");
            if (typeof loadTmaActivityLogPreviewClient === "function") loadTmaActivityLogPreviewClient();
          } else {
            const errMsg = r?.error || "Bot-Token konnte nicht verifiziert werden.";
            if (statusEl) statusEl.textContent = "⚠️ " + errMsg;
            showHudToast("⚠️ " + errMsg);
          }
        } catch (e) {
          const errMsg = e?.message || "Fehler bei der Bot-Verifizierung.";
          if (statusEl) statusEl.textContent = "⚠️ " + errMsg;
          showHudToast("⚠️ " + errMsg);
        } finally {
          settingsDeliveryActionInFlight = false;
        }
      }

      async function setTmaRetentionPolicyClient(days) {
        if (settingsDeliveryActionInFlight) return;
        const cleanDays = (Number(days) === 7 || Number(days) === 90) ? Number(days) : 30;
        saveDeliveryPreferencesClient({ retentionDays: cleanDays }, true);
        const isZeroWorkerRetention = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerRetention) {
          showHudToast("🧹 Retention Policy: " + cleanDays + " Tage lokal gespeichert");
          loadSettingsView(true);
          return;
        }
        settingsDeliveryActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/activity-log", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chatId, action: "set_retention", retentionDays: cleanDays })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r.ok === false)) {
            showHudToast("⚠️ " + (r.error || "Retention Policy konnte nicht synchronisiert werden."));
          } else {
            const prunedInfo = (r && typeof r.prunedCount === "number" && r.prunedCount > 0)
              ? (" (" + r.prunedCount + " abgelaufene Logs bereinigt)")
              : "";
            showHudToast("🧹 KV Retention Policy: " + cleanDays + " Tage aktiv" + prunedInfo);
          }
        } catch (e) {
          showHudToast("🧹 Retention Policy: " + cleanDays + " Tage lokal gespeichert");
        } finally {
          settingsDeliveryActionInFlight = false;
        }
        loadSettingsView(true);
      }

      async function clearTmaActivityLogClient() {
        const isZeroWorkerClearLog = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerClearLog) {
          showHudToast("ℹ️ Server-Aktivitätsprotokoll im lokalen 0-Worker-Modus nicht aktiv.");
          return;
        }
        if (settingsDeliveryActionInFlight) return;
        settingsDeliveryActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/activity-log", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chatId, action: "clear_log" })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r.ok === false)) {
            showHudToast("⚠️ " + (r.error || "Delivery-Logs konnten nicht geleert werden."));
          } else {
            showHudToast("🗑️ Telegram Delivery-Logs in KV geleert");
          }
        } catch (e) {
          showHudToast("⚠️ " + (e?.message || "Delivery-Logs konnten nicht geleert werden."));
        } finally {
          settingsDeliveryActionInFlight = false;
        }
        loadTmaActivityLogPreviewClient();
      }

      async function loadTmaActivityLogPreviewClient() {
        const mount = document.getElementById("tmaActivityLogMount");
        if (!mount) return;
        const isZeroWorkerActivityLog = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerActivityLog) {
          tpMountSafeTemplateClient(mount, '<div style="font-size:11px;color:var(--muted)">Server-Aktivitätsprotokoll im lokalen 0-Worker-Modus deaktiviert.</div>');
          return;
        }
        try {
          const r = await apiFetchJson(API_BASE + "/activity-log");
          if (!mount.isConnected) return;
          if (!r || !r.ok) {
            tpMountSafeTemplateClient(mount, '<div style="font-size:11px;color:var(--muted)">Keine KV-Aktivitätsdaten verfügbar.</div>');
            return;
          }
          const entries = Array.isArray(r.entries) ? r.entries : [];
          if (!entries.length) {
            tpMountSafeTemplateClient(mount, '<div style="font-size:11px;color:var(--muted);padding:6px 0">Noch keine Telegram-Zustellungen im aktuellen Aufbewahrungszeitraum (' + (r.retentionDays || 30) + ' Tage).</div>');
            return;
          }
          tpMountSafeTemplateClient(mount, '<div style="display:flex;flex-direction:column;gap:5px;max-height:170px;overflow-y:auto;padding-right:2px">' +
            entries.slice(0, 8).map(function(item) {
              const okBadge = item.status === "success"
                ? '<span style="color:#059669;font-weight:800">OK</span>'
                : '<span style="color:#e11d48;font-weight:800">ERR</span>';
              const tStr = item.timestamp ? new Date(item.timestamp).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
              return '<div class="admin-sub-box" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;font-size:11px">' +
                '<div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
                  okBadge + ' <b style="color:var(--text)">' + esc(item.title || "Telegram Event") + '</b> ' +
                  '<span style="color:#0284c7">[' + esc(item.method || "API") + ']</span> ' +
                  '<span style="color:var(--muted)">' + esc(item.summary || "") + '</span>' +
                '</div>' +
                '<span style="color:var(--muted);font-size:10px;white-space:nowrap">' + esc(tStr) + '</span>' +
              '</div>';
            }).join("") +
          '</div>');
        } catch (e) {
          if (mount.isConnected) tpMountSafeTemplateClient(mount, '<div style="font-size:11px;color:var(--muted)">Aktivitätsprotokoll bereit.</div>');
        }
      }

      // =========================================================================
      // TELEGRAM ANTI-SPAM ENGINE & AUTOMATISIERTE WARTESCHLEIFE (LIVE-HUD + GRAFIK-COCKPIT)
      // =========================================================================
      let clientAntiSpamSnapshot = null;
      let clientAntiSpamPollTimer = null;
      let clientAntiSpamErrCount = 0;
      let clientAntiSpamPendingResume = false;
      let clientAntiSpamVisBound = false;
      let clientAntiSpamPollInFlight = false;
      let clientAntiSpamPollQueued = false;

      function ensureAntiSpamVisibilityResumeClient() {
        if (clientAntiSpamVisBound || typeof document === "undefined") return;
        clientAntiSpamVisBound = true;
        document.addEventListener("visibilitychange", () => {
          if (!document.hidden && clientAntiSpamPendingResume) {
            clientAntiSpamPendingResume = false;
            if (clientAntiSpamPollTimer) {
              clearTimeout(clientAntiSpamPollTimer);
              clientAntiSpamPollTimer = null;
            }
            pollAntiSpamQueueClient(true);
          }
        });
      }

      function scheduleAntiSpamPollClient(intervalMs = 1100) {
        ensureAntiSpamVisibilityResumeClient();
        if (clientAntiSpamPollTimer) clearTimeout(clientAntiSpamPollTimer);
        clientAntiSpamPollTimer = setTimeout(() => {
          clientAntiSpamPollTimer = null;
          pollAntiSpamQueueClient(true);
        }, Math.max(400, Number(intervalMs) || 1600));
      }

      async function pollAntiSpamQueueClient(autoDrain = true) {
        if (clientAntiSpamPollTimer) {
          clearTimeout(clientAntiSpamPollTimer);
          clientAntiSpamPollTimer = null;
        }
        if (clientAntiSpamPollInFlight) {
          clientAntiSpamPollQueued = true;
          return;
        }
        clientAntiSpamPollInFlight = true;
        clientAntiSpamPollQueued = false;
        let authStopped = false;
        try {
          if (typeof backupImportJob !== "undefined" && backupImportJob && backupImportJob.running) {
            return;
          }
          const isZeroWorkerAntiSpam = Boolean(
            window._tpLastWorkerOffline ||
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog &&
              typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
              window.TelePortCatalog.isLocalZeroWorkerEnvironment())
          );
          if (isZeroWorkerAntiSpam || !state.isAuthenticated || !(typeof isCurrentUserVip === "function" && isCurrentUserVip())) {
            authStopped = true;
            clientAntiSpamErrCount = 0;
            clientAntiSpamPendingResume = false;
            return;
          }
          const prefs = getDeliveryPreferencesClient();
          const targetChat = prefs.targetMode === "group" && prefs.targetGroupChatId ? prefs.targetGroupChatId : chatId;
          const r = await apiFetchJson(
            API_BASE + "/anti-spam-queue?chatId=" + encodeURIComponent(targetChat || "") + "&drain=" + (autoDrain ? "1" : "0")
          );
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            authStopped = true;
            clientAntiSpamErrCount = 0;
            clientAntiSpamPendingResume = false;
            return;
          }
          if (!r || !r.ok || !r.snapshot) {
            const st = Number(r?._httpStatus || 0);
            if ((st === 0 || st === 429 || st >= 500) && clientAntiSpamErrCount < 4) {
              clientAntiSpamErrCount++;
              const backoffMs = Math.min(16000, 2000 * Math.pow(2, clientAntiSpamErrCount - 1));
              scheduleAntiSpamPollClient(backoffMs);
            }
            return;
          }
          clientAntiSpamErrCount = 0;
          const prevCount = clientAntiSpamSnapshot ? Number(clientAntiSpamSnapshot.queueCount || 0) : 0;
          clientAntiSpamSnapshot = r.snapshot;
          renderAntiSpamLiveHudBannerClient(r.snapshot);
          renderAntiSpamCockpitDomClient(r.snapshot);
          if (typeof syncBotDeliveryCooldownFromAntiSpamClient === "function") {
            syncBotDeliveryCooldownFromAntiSpamClient(r.snapshot, prefs.targetMode || "dm");
          }
          if (r.drainedCount > 0) {
            showHudToast("✅ Anti-Spam Warteschleife: " + r.drainedCount + " Sendung(en) automatisch zugestellt!");
            if (typeof loadTmaActivityLogPreviewClient === "function" && state.currentView === "settings") {
              loadTmaActivityLogPreviewClient();
            }
          } else if (prevCount > 0 && Number(r.snapshot.queueCount || 0) === 0) {
            showHudToast("✅ Anti-Spam Warteschleife vollständig abgearbeitet!");
          }
          const flood429Active = Boolean(r.snapshot.gauges?.floodWait429?.active);
          const flood429Sec = flood429Active ? Number(r.snapshot.gauges?.floodWait429?.remainingSec || 0) : 0;
          const chatCooldownMs = Number(r.snapshot.gauges?.singleChatPacing?.cooldownMs || 0);
          // Cloudflare Free Worker sparen: Nur weiterpollen wenn serverseitige Queue oder 429 Flood-Wait aktiv ist.
          // Lokales 1.15s Einzel-Chat-Pacing wird rein clientseitig heruntergezählt (0 Worker-Requests!).
          const hasActiveWork = Number(r.snapshot.queueCount || 0) > 0 || flood429Active;
          try {
            if (hasActiveWork) sessionStorage.setItem("tma_antispam_pending", "1");
            else sessionStorage.removeItem("tma_antispam_pending");
          } catch (_ssErr) {}
          if (hasActiveWork) {
            if (typeof document !== "undefined" && document.hidden) {
              clientAntiSpamPendingResume = true;
              scheduleAntiSpamPollClient(8000);
            } else {
              clientAntiSpamPendingResume = false;
              let nextDelayMs = 1600;
              if (flood429Sec > 0) {
                nextDelayMs = Math.min(8000, Math.max(2000, Math.round(flood429Sec * 1000)));
              } else if (chatCooldownMs > 1600) {
                nextDelayMs = Math.min(5000, chatCooldownMs + 150);
              }
              scheduleAntiSpamPollClient(nextDelayMs);
            }
          } else {
            clientAntiSpamPendingResume = false;
          }
        } catch (e) {
          if (clientAntiSpamErrCount < 4) {
            clientAntiSpamErrCount++;
            const backoffMs = Math.min(16000, 2000 * Math.pow(2, clientAntiSpamErrCount - 1));
            scheduleAntiSpamPollClient(backoffMs);
          }
        } finally {
          clientAntiSpamPollInFlight = false;
          if (clientAntiSpamPollQueued && !authStopped) {
            clientAntiSpamPollQueued = false;
            scheduleAntiSpamPollClient(500);
          } else {
            clientAntiSpamPollQueued = false;
          }
        }
      }
