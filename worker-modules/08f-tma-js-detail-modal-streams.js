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
              tags: "Teleport V1 Direct-Stream",
              versionLabel: "Teleport V1 Direct-Stream",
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
        const vipAllowed = isCurrentUserVip() || Boolean(v1CatalogHit);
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
        const posterW780 = resolveTmdbImageUrl(rawDetailPoster, isTvModeNow ? "w342" : "w500");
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
              } else {
                liveStage.setAttribute("data-has-backdrop", "1");
                liveStage.classList.remove("is-poster-blur-backdrop");
              }
              if (typeof applyDynamicHeroAmbilightClient === "function") applyDynamicHeroAmbilightClient(healedUrl);
            }
          };
          if (!stageBgProbeUrl) {
            requestServerCoverHealClient(type, d.id || id, {
              title: d.title || "",
              year: d.year && d.year !== "K.A." ? String(d.year).slice(0, 4) : "",
              size: "w780",
              brokenUrl: ""
            }).then(applyDetailStageHealedBg);
          } else {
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

        const providerLaunchPillsArr = (d.providerButtons && d.providerButtons.length > 0)
          ? d.providerButtons.map(pb => {
              interactiveCreditsCount++;
              const cleanProviderName = String(pb.shortLabel || pb.label || pb.buttonText || "")
                .replace(/^[^A-Za-z0-9ÄÖÜäöüß]*In\\s+/i, "")
                .replace(/\\s+öffnen$/i, "")
                .trim() || "Anbieter";
              const accentBorder = String(pb.border || "#38bdf8").trim();
              return '<a class="detail-credit-pill detail-provider-launch-btn" data-focus-hint="Extern öffnen ↗" href="' + esc(safeHttpUrl(pb.url)) + '" target="_blank" rel="noopener noreferrer" style="--provider-accent:' + esc(accentBorder) + ';border-color:' + esc(accentBorder) + '" title="In ' + esc(cleanProviderName) + ' öffnen"><span class="detail-provider-accent-bar" aria-hidden="true"></span><span>' + esc(cleanProviderName) + '</span><svg class="ui-ico ui-ico-xs detail-provider-ext-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 14 20 4M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5"/></svg></a>';
            })
          : [];

        const creditsBoxTitle = providerLaunchPillsArr.length > 0
          ? (factCellsArr.length > 0 ? "Infos, Studio & Anbieter" : "Streaming-Anbieter öffnen")
          : "Infos, Regie & Studio";

        const isCreditsBoxInteractive = interactiveCreditsCount > 0;
        const creditsGlassStripHtml = (factCellsArr.length > 0 || providerLaunchPillsArr.length > 0)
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
                  ? ('<div class="detail-credits-row detail-credits-launch-row"><span class="detail-credits-launch-label"><svg class="ui-ico ui-ico-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 14 20 4"/></svg>Öffnen in:</span>' + providerLaunchPillsArr.join("") + '</div>')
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
        const hasVerifiedDetailTrailer = isSeedOnly ? true : Boolean((d.hasTrailer !== false) && detailTrailerCandCount > 0);

        const primaryPlayBtnLabel = hasVipStreams
          ? (type === "s"
              ? (savedProg && savedProg.season !== undefined && savedProg.season !== null && savedProg.episode
                  ? ("Weiter: S" + String(savedProg.season).padStart(2, "0") + " · E" + String(savedProg.episode).padStart(2, "0"))
                  : "Abspielen")
              : "Abspielen")
          : (hasVerifiedDetailTrailer ? "Trailer" : "Trailer suchen");
        const primaryPlayBtnHtml = (!hasVipStreams && !hasVerifiedDetailTrailer)
          ? ('<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' + esc(primaryPlayBtnLabel))
          : ('<svg class="ui-ico ui-ico-fill" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5.5v13l11-6.5z"/></svg>' + esc(primaryPlayBtnLabel));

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
        const showLegacyDeliveryChipOnStage = Boolean(hasVipStreams && !isV1TitleNow);
        const showDeliveryPopoverOnStage = Boolean((hasVipStreams && !isV1TitleNow) || (hasArchiveOrRarDownloadsNow && modalDeliveryConfigExpanded));

        const primaryClickJs = hasVipStreams
          ? 'triggerDetailHeroPrimaryPlayClient()'
          : 'enterDetailForegroundTrailerModeClient(event)';

        const primaryActionButtonsHtml =
          '<button type="button" id="detailPrimaryPlayBtn" class="detail-btn-play-white' + (!hasVipStreams && !isSeedOnly && !hasVerifiedDetailTrailer ? ' is-trailer-unavailable' : '') + '" onclick="' + primaryClickJs + '" title="' + (!hasVipStreams && !isSeedOnly && !hasVerifiedDetailTrailer ? 'Kein direkt abspielbarer Trailer gefunden – YouTube-Suche öffnen' : '') + '">' +
            primaryPlayBtnHtml +
          '</button>' +
          (showLegacyDeliveryChipOnStage ? buildModalDeliveryTargetChipHtml() : '') +
          (hasVipStreams ? (
            '<button type="button" id="detailTrailerBtn" class="detail-btn-glass' + (!isSeedOnly && !hasVerifiedDetailTrailer ? ' is-trailer-unavailable' : '') + '" onclick="enterDetailForegroundTrailerModeClient(event)" title="' + (!isSeedOnly && !hasVerifiedDetailTrailer ? 'Kein direkt abspielbarer Trailer gefunden – YouTube-Suche öffnen' : (detailTrailerCandCount > 1 ? ('Trailer im Vordergrund abspielen (' + detailTrailerCandCount + ' Clips verfügbar)') : 'Alle Elemente ausblenden & Trailer im Vordergrund abspielen (ohne Neuladen)')) + '">' + (!isSeedOnly && !hasVerifiedDetailTrailer ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>Trailer suchen' : '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/></svg>Trailer') + '</button>'
          ) : '') +
          '<button type="button" id="modalWishlistBtn" class="detail-btn-glass ' + (d.isSaved ? "saved" : "") + '" aria-pressed="' + (d.isSaved ? "true" : "false") + '" onclick="toggleWishlistItem(\\'' + type + '\\',' + Number(d.id) + ')">' +
            (d.isSaved
              ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Gespeichert'
              : '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Speichern') +
          '</button>' +
          ((typeof window.canShowCastToTvButtonClient === "function" && window.canShowCastToTvButtonClient()) ? (
            '<button type="button" id="detailCastToTvBtn" class="detail-btn-glass detail-btn-tv-cast" onclick="castItemToTvClient(\\'' + type + '\\',' + Number(d.id) + ',\\'' + escJs(d.title || "") + '\\')" title="Diesen Titel direkt auf deinem verbundenen Fernseher öffnen"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M2 12a9 9 0 0 1 8 8M2 16a5 5 0 0 1 4 4M2 20h.01"/></svg>Auf TV öffnen</button>'
          ) : '<button type="button" id="detailCastToTvBtn" class="detail-btn-glass detail-btn-tv-cast" style="display:none" onclick="castItemToTvClient(\\'' + type + '\\',' + Number(d.id) + ',\\'' + escJs(d.title || "") + '\\')" title="Diesen Titel direkt auf deinem verbundenen Fernseher öffnen"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M2 12a9 9 0 0 1 8 8M2 16a5 5 0 0 1 4 4M2 20h.01"/></svg>Auf TV öffnen</button>') +
          (state.openedFromRandom ? (
            '<button type="button" id="modalNextRandomBtn" class="detail-btn-glass" style="border-color:rgba(167,139,250,0.55);color:#ede9fe" onclick="triggerRandom()" title="Direkt den nächsten Zufalls-Tipp mit deinen aktiven Filtern ziehen"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>Weiterwürfeln</button>'
          ) : '') +
          '<button type="button" id="modalMoreActionsBtn" class="detail-btn-glass" aria-expanded="false" onclick="toggleModalMoreActions()" title="Teilen, Melden, Original-Poster, TMDb & weitere Werkzeuge"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/></svg>Mehr</button>';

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
          (d.telegraphUrl ? '<a class="btn" href="' + esc(safeHttpUrl(d.telegraphUrl)) + '" target="_blank" rel="noopener noreferrer"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>Telegraph-Guide</a>' : '') +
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
                '<span>Lade Besetzung, Streams & Empfehlungen...</span>' +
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
          const kickerEl = document.getElementById("detailKickerEl");
          if (kickerEl) tpMountSafeTemplateClient(kickerEl, kickerRowHtml);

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
            tpMountSafeTemplateClient(metaEl, unboxedMetaHtml);
          }

          const ovTextEl = document.getElementById("modalHeaderOverviewTextEl");
          if (ovTextEl && d.overview && (!ovTextEl.textContent || ovTextEl.textContent.includes("Keine deutsche Beschreibung"))) {
            const ovText = String(d._showTranslatedOverviewDe && d._translatedOverviewDe ? d._translatedOverviewDe : d.overview).trim();
            ovTextEl.textContent = ovText;
            ovTextEl.setAttribute("data-orig-overview", String(d._originalOverviewEn || d.overview || "").trim());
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
          const actionGroupEl = document.getElementById("detailActionPrimaryGroupEl");
          if (actionGroupEl) {
            tpMountSafeTemplateClient(actionGroupEl, primaryActionButtonsHtml);
          }
          const stickyPlayBtn = document.getElementById("detailStickyPrimaryPlayBtn");
          if (stickyPlayBtn) {
            tpMountSafeTemplateClient(stickyPlayBtn, primaryPlayBtnHtml);
            stickyPlayBtn.setAttribute("onclick", primaryClickJs);
            const stickyTrailerMissing = Boolean(!hasVipStreams && !isSeedOnly && !hasVerifiedDetailTrailer);
            stickyPlayBtn.classList.toggle("is-trailer-unavailable", stickyTrailerMissing);
            stickyPlayBtn.setAttribute("title", stickyTrailerMissing ? "Kein direkt abspielbarer Trailer gefunden – YouTube-Suche öffnen" : "");
          }
          const stickyWishBtn = document.getElementById("modalStickyWishlistBtn");
          if (stickyWishBtn) {
            stickyWishBtn.classList.toggle("saved", Boolean(d.isSaved));
            stickyWishBtn.setAttribute("aria-pressed", d.isSaved ? "true" : "false");
            stickyWishBtn.setAttribute("aria-label", d.isSaved ? "Gespeichert" : "Speichern");
            tpMountSafeTemplateClient(stickyWishBtn, d.isSaved
              ? '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span class="sticky-btn-label">Gespeichert</span>'
              : '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span class="sticky-btn-label">Speichern</span>');
          }
          const moreBoxEl = document.getElementById("modalMoreActionsBox");
          if (moreBoxEl) {
            tpMountSafeTemplateClient(moreBoxEl, moreActionsInnerHtml);
          }
          const deliveryPopMount = document.getElementById("detailDeliveryPopoverMount");
          if (deliveryPopMount) {
            tpMountSafeTemplateClient(deliveryPopMount, showDeliveryPopoverOnStage ? buildModalDeliveryPopoverPanelHtml() : "");
          }
          const bodyEl = document.getElementById("detailContentBodyEl");
          if (bodyEl) {
            tpMountSafeTemplateClient(bodyEl, contentBodyInnerHtml);
          }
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
            setTimeout(() => {
              if (m && m.firstElementChild) syncExpandableDescriptionsOverflowClient(m);
            }, 160);
          }
          if (typeof window.refreshModalAndEpisodeMarquees === "function") {
            setTimeout(() => {
              if (m && m.firstElementChild) window.refreshModalAndEpisodeMarquees(m);
            }, 60);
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
              loadSeason(d.id, initialSeason, false);
            }
          }
          const allowDeltaAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
          if (hadFocusInPrimaryGroup && !shouldStayForeground && allowDeltaAutoFocus) {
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
          } else if (hadFocusInReplacedDeltaSubtree) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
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
                '<button type="button" id="detailStickyPrimaryPlayBtn" class="detail-btn-play-white' + (!hasVipStreams && !isSeedOnly && !hasVerifiedDetailTrailer ? ' is-trailer-unavailable' : '') + '" onclick="' + primaryClickJs + '" title="' + (!hasVipStreams && !isSeedOnly && !hasVerifiedDetailTrailer ? 'Kein direkt abspielbarer Trailer gefunden – YouTube-Suche öffnen' : '') + '">' + primaryPlayBtnHtml + '</button>' +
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
                  '<button type="button" id="detailScrollDownHintBtn" tabindex="-1" class="hero-scroll-down-hint" onclick="scrollToDetailBelowFoldClient(event)" title="Nach unten zu Streams, Cast & Empfehlungen wechseln" aria-label="Nach unten zu Streams, Cast & Empfehlungen wechseln">' +
                    '<span class="hero-scroll-down-label">' + (type === "s" ? '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M17 2l-5 5-5-5"/></svg>Staffeln, Cast & Infos' : '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/></svg>Streams, Cast & Infos') + '</span>' +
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
              contentBodyInnerHtml +
            '</div>' +
            '<div id="personSpotlightOverlayRoot"></div>' +
          '</div>' +
        '</div>';

        if (typeof resetDetailCurtainStateClient === "function") {
          resetDetailCurtainStateClient(true);
        }
        tpMountSafeTemplateClient(m, detailStageHtml);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (backdropW1280 || portraitBg) {
          applyDynamicHeroAmbilightClient(backdropW1280 || portraitBg);
        }
        initDetailHorizontalDragScrollClient(m);
        unlockCatalogCoversLoadingClient(false);
        observeLazyCoversInContainerClient(m);

        if (!isSeedOnly) {
          scheduleDetailBelowFoldLazyLoadClient(type, d.id || id, (type === "m" && d.collection && d.collection.id) ? d.collection.id : null);
          scheduleDetailBackgroundVideoTeaserClient(tr, autoOpenTrailer && !detailAutoOpenTrailerCancelled);
          if (type === "s") {
            loadSeason(d.id, initialSeason, false);
          }
        } else if (autoOpenTrailer) {
          syncDetailCinemaDockUiClient();
          wakeDetailCinemaDockClient();
        }

        if (typeof syncExpandableDescriptionsOverflowClient === "function") {
          requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient(m));
          setTimeout(() => {
            if (m && m.firstElementChild) syncExpandableDescriptionsOverflowClient(m);
          }, 160);
          if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === "function") {
            document.fonts.ready.then(() => {
              if (m && m.firstElementChild) syncExpandableDescriptionsOverflowClient(m);
            }).catch(() => {});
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
          }, 60);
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

      function scheduleDetailBelowFoldLazyLoadClient(type, itemId, collectionId) {
        disconnectDetailBelowFoldObserverClient();
        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        const simWrap = document.getElementById("detailSimilarSectionWrap");
        let fired = false;
        const triggerBoth = () => {
          if (fired) return;
          fired = true;
          window._triggerDetailBelowFoldNowClient = null;
          disconnectDetailBelowFoldObserverClient();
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
            tags: "Teleport V1 Direct-Stream",
            versionLabel: "Teleport V1 Direct-Stream",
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
        if (seedItem) {
          addRecentViewedItem(seedItem, type);
        } else if (id && (preTitle || prePoster)) {
          addRecentViewedItem({ id, title: preTitle, poster_path: prePoster }, type);
        }
        if (typeof window.notifyTvSyncDetailOpenedClient === "function") {
          window.notifyTvSyncDetailOpenedClient(type, Number(id), Boolean(autoOpenTrailer), preTitle || (seedItem && seedItem.title) || "");
        }
        if (typeof window.refreshTvSyncDevicesLazyClient === "function") {
          window.refreshTvSyncDevicesLazyClient(false);
        }
        const vipAllowed = isCurrentUserVip() || Boolean(v1ImmediateHit);
        const cacheKey = type + "_" + id + "_" + (vipAllowed ? "vip" : "std");
        const cachedEntry = clientDetailsCache.get(cacheKey);
        const detailsTtlMs = (typeof CLIENT_DETAILS_TTL_MS === "number") ? CLIENT_DETAILS_TTL_MS : CLIENT_CACHE_TTL_MS;
        const hasValidCache = Boolean(cachedEntry && (Date.now() - cachedEntry.ts < detailsTtlMs));

        if (!hasValidCache && seedItem) {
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
          const resolvedOfflineDetailId = (v1ImmediateDetail && v1ImmediateDetail.id) || (seedItem && seedItem.id) || id;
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

          renderOrPatchDetailStageClient(type, id, state.activeDetails, forceSeasonNum, autoOpenTrailer, Boolean(!hasValidCache && seedItem));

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
                if (typeof isLocalSavedKeysHydratedClient === "function" && isLocalSavedKeysHydratedClient() && typeof savedKeysSet !== "undefined") {
                  localFallbackD.isSaved = typeof isMediaSavedInWatchlistClient === "function"
                    ? isMediaSavedInWatchlistClient(type, localFallbackD.id || id)
                    : (savedKeysSet.has((type === "s" ? "tv_" : "m_") + (localFallbackD.id || id)) || (type === "s" && savedKeysSet.has("s_" + (localFallbackD.id || id))));
                }
                state.activeDetails = { ...localFallbackD, typeCode: type, id: localFallbackD.id || id };
                addRecentViewedItem(localFallbackD, type);
                renderOrPatchDetailStageClient(type, id, state.activeDetails, forceSeasonNum, autoOpenTrailer, Boolean(!hasValidCache && seedItem));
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
                state.activeDetails = offlineDetail;
                addRecentViewedItem(offlineDetail, type);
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
        const vipAllowed = isCurrentUserVip() || isTelePortV1TitleObjClient(d, type, d?.id);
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
          return '<div class="panel-box" style="margin:6px 0;text-align:center;color:var(--muted);font-size:12.5px">' +
            '<span class="ui-inline">' + uiIcoClient("lock", "ui-ico-sm") + 'Die detaillierte Versions- &amp; Schnittfassungs-Übersicht ist exklusiv für freigeschaltete <b>VIP-Mitglieder</b> und Administratoren verfügbar.</span>' +
          '</div>';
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
                    '<button type="button" class="btn-stream-clean" ' + (isChosenV1 ? 'data-tpv1-direct-play="1" ' : '') + 'data-fid="' + esc(chosenFile.telegram_file_id) + '" data-title="' + esc(d.title + ' ' + epCode + ' - ' + epTitleStr) + '" data-qual="' + esc(chosenQual) + '" data-sid="' + Number(d.id) + '" data-sn="' + sn + '" data-en="' + en + '" data-epname="' + esc(epTitleStr) + '" data-size="' + esc(chosenSize) + '" data-tags="' + esc(chosenVerLbl) + '" onclick="requestTelegramStreamFromBtn(this)">' + (isChosenV1 ? '▶ Direkt abspielen' : '▶ Stream') + ' · ' + esc(chosenQual) + (chosenSize ? (' · ' + esc(chosenSize)) : '') + (chosenSubs.length > 0 ? ' + UT' : '') + '</button>' +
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
                  return '<div class="ep-row" style="margin-bottom:0;padding:8px 10px">' +
                    '<div class="ep-row-top">' +
                      '<div class="ep-title" ' + (type === 's' ? ('role="button" tabindex="0" onclick="openEpisodeStory(' + Number(d.id) + ',' + sNum + ',' + eNum + ',\\'' + escJs(epTitleStr) + '\\')" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();openEpisodeStory(' + Number(d.id) + ',' + sNum + ',' + eNum + ',\\'' + escJs(epTitleStr) + '\\');}"') : '') + '>' +
                        '<span class="ep-code-badge ui-inline">' + (epCode ? esc(epCode) : (isRar ? (uiIcoClient("box", "ui-ico-xs") + 'RAR') : (uiIcoClient("film", "ui-ico-xs") + 'Film'))) + '</span>' +
                        '<div class="ep-name-wrap"><span class="ep-name-text">' + esc(type === 's' ? epTitleStr : (partStr || cleanVer || d.title)) + '</span></div>' +
                      '</div>' +
                      '<div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;flex-shrink:0">' +
                        formatQualityBadgeHtmlClient(f.quality || '1080p', f.codec) +
                        (sizeStr ? '<span class="stream-meta-pill">' + esc(sizeStr) + '</span>' : '') +
                        (subsList.length > 0 ? '<span class="stream-meta-pill" style="border-color:rgba(16,185,129,0.5);color:#059669">' + uiIcoClient("chat", "ui-ico-xs") + subsList.length + ' UT</span>' : '') +
                      '</div>' +
                    '</div>' +
                    '<div class="ep-row-bottom">' +
                      '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;min-width:0">' +
                        '<button type="button" class="' + (isRar ? 'btn amber' : 'btn-stream-clean') + '" ' + (isRar ? 'data-archive="1" ' : (!isRar && isTelePortV1StreamFileClient(f, d) ? 'data-tpv1-direct-play="1" ' : '')) + 'data-fid="' + esc(f.telegram_file_id) + '" data-title="' + esc(d.title + (epCode ? (' ' + epCode + ' - ' + epTitleStr) : '') + (partStr ? (' (' + partStr + ')') : '')) + '" data-qual="' + esc(f.quality || '1080p') + '" ' + (type === 's' ? ('data-sid="' + Number(d.id) + '" data-sn="' + sNum + '" data-en="' + eNum + '" data-epname="' + esc(epTitleStr) + '"') : ('data-tmdb-id="' + Number(d.id) + '"')) + ' data-size="' + esc(sizeStr) + '" data-tags="' + esc(cleanVer) + '" onclick="requestTelegramStreamFromBtn(this)">' + (isRar ? (uiIcoClient("box", "ui-ico-xs") + 'RAR senden') : ((!isRar && isTelePortV1StreamFileClient(f, d) ? '▶ Direkt abspielen · ' : '▶ Stream · ') + esc(f.quality || '1080p') + (subsList.length > 0 ? ' + UT' : ''))) + '</button>' +
                        (subsList.length > 0 ? '<button type="button" class="btn-tool-quiet ui-inline" style="padding:4px 8px;font-size:11px" data-fid="' + esc(f.telegram_file_id) + '" data-title="' + esc(d.title + (epCode ? (' ' + epCode) : '')) + '" ' + (type === 's' ? ('data-sid="' + Number(d.id) + '" data-sn="' + sNum + '" data-en="' + eNum + '"') : ('data-tmdb-id="' + Number(d.id) + '"')) + ' onclick="requestTelegramSubtitleOnlyFromBtn(this)" title="Nur Untertitel einzeln senden">' + uiIcoClient("chat", "ui-ico-xs") + 'UT (' + subsList.length + ')</button>' : '') +
                        (isAdminUser && f.raw_filename ? '<span class="ui-inline" style="font-size:10.5px;color:var(--muted);font-family:monospace;max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(f.raw_filename) + '">' + uiIcoClient("file", "ui-ico-xs") + esc(f.raw_filename) + '</span>' : '') +
                      '</div>' +
                      '<div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">' +
                        (isAdminUser ? '<button type="button" class="ep-ghost-btn admin-remap-btn" data-type="' + esc(type) + '" data-tmdb-id="' + Number(d.id) + '"' + (type === 's' ? (' data-sn="' + sNum + '" data-en="' + eNum + '" data-epname="' + esc(epTitleStr) + '"') : '') + ' data-fid="' + esc(f.telegram_file_id) + '" data-ver="' + esc(cleanVer) + '" data-qual="' + esc(f.quality || '1080p') + '" data-raw="' + esc(f.raw_filename || '') + '" data-msg="' + esc(f.message_link || '') + '" onclick="openEpisodeCorrectionFromBtn(this)" title="' + esc((epCode || 'Datei') + (epTitleStr ? (' (' + epTitleStr + ')') : '') + ' korrigieren / zuordnen') + '">' + uiIcoClient("edit", "ui-ico-xs") + (epCode ? esc(epCode) + ' ' : '') + 'zuordnen</button>' : '') +
                        (canReportMedia ? '<button type="button" class="ep-ghost-btn" data-type="' + esc(type) + '" data-tmdb-id="' + Number(d.id) + '"' + (type === 's' ? (' data-sn="' + sNum + '" data-en="' + eNum + '" data-epname="' + esc(epTitleStr) + '"') : '') + ' data-fid="' + esc(f.telegram_file_id) + '" data-ver="' + esc(cleanVer) + '" onclick="openMediaReportFromBtn(this)" title="Fehler melden" aria-label="Fehler melden">' + uiIcoClient("alert", "ui-ico-xs") + '</button>' : '') +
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
      let modalDeliveryConfigExpanded = false;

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
        try {
          const raw = localStorage.getItem("tma_delivery_prefs_v1");
          if (raw) local = JSON.parse(raw) || {};
        } catch (e) {}
        const fromServer = (state.settings && state.settings.deliveryConfig && typeof state.settings.deliveryConfig === "object")
          ? state.settings.deliveryConfig
          : {};
        const merged = { ...defaults, ...fromServer, ...local };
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

      let deliveryPrefsSyncTimer = null;

      function saveDeliveryPreferencesClient(partial, syncServer = true, debounceMs = 0) {
        const next = { ...getDeliveryPreferencesClient(), ...partial };
        try {
          localStorage.setItem("tma_delivery_prefs_v1", JSON.stringify(next));
        } catch (e) {}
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
            apiFetchJson(API_BASE + "/settings", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chatId, action: "save_delivery_config", deliveryConfig: latestPrefs })
            }).catch(() => {});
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
        const needsConfig = (mode === "group" && !prefs.targetGroupChatId) || (mode === "custom_bot" && !prefs.customBotToken);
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
        return '<button type="button" id="detailDeliveryChipBtn" class="detail-btn-glass detail-delivery-chip-btn' + (isOpen ? ' is-open' : '') + (needsConfig ? ' needs-config' : '') + '" aria-expanded="' + (isOpen ? 'true' : 'false') + '" onclick="toggleModalDeliveryConfigBoxClient()" title="Versandziel ändern: ' + activeModeSummary + '">' +
          uiIcoClient(modeIcon, "ui-ico-sm") +
          '<span>Ziel: ' + esc(shortLabel) + '</span>' +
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

      function refreshModalDeliveryTargetUiClient() {
        const actD = state.activeDetails;
        const actIsV1 = isTelePortV1TitleObjClient(actD);
        const actHasArch = hasActiveDetailArchiveDownloadsClient(actD);
        const popMountBefore = document.getElementById("detailDeliveryPopoverMount");
        const prevSpatial = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : null;
        const prevFocusId = (prevSpatial && popMountBefore && popMountBefore.contains(prevSpatial))
          ? (prevSpatial.getAttribute("data-deliv-focus-id") || prevSpatial.id || "")
          : "";
        const prevWasChip = Boolean(prevSpatial && prevSpatial.id === "detailDeliveryChipBtn");
        const chipBtn = document.getElementById("detailDeliveryChipBtn");
        if (chipBtn) {
          tpReplaceOuterSafeTemplateClient(chipBtn, actIsV1 ? "" : buildModalDeliveryTargetChipHtml());
        }
        const popMount = document.getElementById("detailDeliveryPopoverMount");
        if (popMount) {
          tpMountSafeTemplateClient(popMount, (!actIsV1 || (actHasArch && modalDeliveryConfigExpanded))
            ? buildModalDeliveryPopoverPanelHtml()
            : "");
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
        if ((nextMode === "group" && !prefs.targetGroupChatId) || (nextMode === "custom_bot" && !prefs.customBotToken)) {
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
        try {
          const toStore = { ...next };
          delete toStore.resetTopicMap;
          localStorage.setItem("tma_delivery_prefs_v1", JSON.stringify(toStore));
        } catch (e) {}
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
        return false;
      }

      function handleAfterTelegramSendClient(streamRes, toastText, extra = {}) {
        const prefs = getDeliveryPreferencesClient();
        const afterSendAction = prefs.afterSendAction || "open_minimize";
        const isInsideTg = Boolean(tg && (tg.initData || (tg.platform && tg.platform !== "unknown")));
        if (typeof triggerTmaHapticClient === "function") {
          triggerTmaHapticClient("success");
        }

        const resolvedBotUser = String(streamRes?.botUsername || (prefs.targetMode === "custom_bot" ? prefs.customBotUsername : "") || "").replace(/^@/, "").trim();
        let openUrl = String(streamRes?.openMessageUrl || "").trim();
        if (!openUrl && resolvedBotUser) {
          openUrl = "https://t.me/" + resolvedBotUser;
        }
        const safeUrl = (typeof safeHttpUrl === "function") ? safeHttpUrl(openUrl) : ( /^https?:\\/\\//i.test(openUrl) ? openUrl : "" );
        const isDirectMessageLink = Boolean(streamRes?.isDirectMessageLink);
        const actionLabel = isDirectMessageLink ? "💬 Nachricht öffnen" : "💬 Chat öffnen";
        const canJumpToChat = Boolean(safeUrl || isInsideTg);
        const willAutoTrigger = Boolean(
          !extra.skipAutoAction &&
          !streamRes?.queued &&
          isInsideTg &&
          (afterSendAction === "open_minimize" || afterSendAction === "open_close")
        );

        const finalToastMsg = willAutoTrigger
          ? (toastText + (afterSendAction === "open_close" ? " — schließe Mini-App..." : " — öffne Chat..."))
          : toastText;

        showHudToast(
          finalToastMsg,
          canJumpToChat
            ? {
                actionLabel,
                durationMs: willAutoTrigger ? 3000 : 6000,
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
          }, 450);
        }
      }

      function onModalDeliveryFieldInputClient() {
        const gVal = document.getElementById("modalDelivGroupIdInp")?.value.trim() || "";
        const tVal = document.getElementById("modalDelivTopicIdInp")?.value.trim() || "";
        const sVal = document.getElementById("modalDelivSourceGroupInp")?.value.trim() || "";
        const bVal = document.getElementById("modalDelivBotTokenInp")?.value.trim() || "";
        const nextPrefs = saveDeliveryPreferencesClient({
          targetGroupChatId: gVal,
          targetTopicId: tVal,
          sourceBridgeChatId: sVal,
          customBotToken: bVal
        }, true, 650);
        const chipBtn = document.getElementById("detailDeliveryChipBtn");
        if (chipBtn) {
          const mode = nextPrefs.targetMode || "dm";
          const needsConfig = (mode === "group" && !nextPrefs.targetGroupChatId) || (mode === "custom_bot" && !nextPrefs.customBotToken);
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
        saveDeliveryPreferencesClient({
          targetGroupChatId: groupInp ? groupInp.value.trim() : "",
          targetTopicId: topicInp ? topicInp.value.trim() : "",
          sourceBridgeChatId: sourceInp ? sourceInp.value.trim() : "",
          customBotToken: token
        }, true);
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
          if (isZeroWorkerAntiSpam || !state.isAuthenticated || (!state.authUser?.isVip && !state.authUser?.isAdmin)) {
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
          const hasActiveWork = Number(r.snapshot.queueCount || 0) > 0 || flood429Active || chatCooldownMs > 0;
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

      function renderAntiSpamLiveHudBannerClient(snap) {
        const hud = document.getElementById("antiSpamHudMount");
        if (!hud) return;
        if (!snap) {
          hud.style.display = "none";
          return;
        }
        const qCount = Number(snap.queueCount || 0);
        const flood429 = snap.gauges?.floodWait429 || {};
        const chatPacingMs = Number(snap.gauges?.singleChatPacing?.cooldownMs || 0);
        if (qCount === 0 && !flood429.active && chatPacingMs <= 0) {
          hud.style.display = "none";
          tpClearElClient(hud);
          return;
        }

        const firstJob = (snap.queue && snap.queue[0]) ? snap.queue[0] : null;
        const etaSec = flood429.active
          ? flood429.remainingSec
          : (firstJob ? firstJob.etaSec : Math.ceil(chatPacingMs / 1000));
        const borderColor = flood429.active
          ? "rgba(244,63,94,0.75)"
          : qCount > 0
            ? "rgba(245,158,11,0.75)"
            : "rgba(16,185,129,0.65)";
        const accentColor = flood429.active ? "#e11d48" : qCount > 0 ? "#d97706" : "#059669";
        const statusTitle = flood429.active
          ? ("🚨 Telegram 429 Flood-Wait aktiv (" + flood429.remainingSec + "s Cooldown)")
          : qCount > 0
            ? ("⏳ Automatisierte Anti-Spam Warteschleife (" + qCount + (qCount === 1 ? " Job" : " Jobs") + " eingereiht)")
            : "🛡️ Anti-Spam Pacing-Fenster aktiv (1.15s Schutz)";

        const progressPct = flood429.active
          ? Math.min(100, Math.max(10, Math.round((flood429.remainingSec / Math.max(1, flood429.lastRetryAfterSec || 5)) * 100)))
          : qCount > 0
            ? Math.min(100, Math.max(12, 100 - Math.min(90, etaSec * 12)))
            : Math.min(100, Math.max(15, Number(snap.gauges?.singleChatPacing?.pct || 35)));

        hud.style.display = "block";
        tpMountSafeTemplateClient(hud, '<div class="tp-antispam-hud-card" style="border-color:' + borderColor + '">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">' +
              '<div style="font-size:12px;font-weight:800;color:' + accentColor + ';display:flex;align-items:center;gap:6px">' +
                '<span>' + statusTitle + '</span>' +
              '</div>' +
              '<div style="display:flex;align-items:center;gap:6px">' +
                '<span class="tp-overlay-badge" style="padding:2px 7px;font-size:11px">ETA ' + etaSec + 's</span>' +
                (qCount > 0 ? '<button type="button" class="btn green" style="padding:2px 7px;font-size:10.5px" onclick="triggerAntiSpamQueueDrainClient(true)" title="Fällige Jobs sofort zustellen">▶️ Drain</button>' : '') +
              '</div>' +
            '</div>' +
            '<div style="height:5px;border-radius:999px;background:var(--border-subtle,rgba(148,163,184,0.2));overflow:hidden;margin-bottom:6px">' +
              '<div style="height:100%;width:' + progressPct + '%;background:' + accentColor + '"></div>' +
            '</div>' +
            (firstJob ? (
              '<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:var(--muted);gap:8px">' +
                '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">🎬 Pos. #1: <b style="color:var(--text)">' + esc(firstJob.title) + '</b> (' + esc(firstJob.quality) + ') ➔ <code>' + esc(firstJob.chatId) + '</code></span>' +
                '<span style="color:var(--muted);font-size:10.5px;white-space:nowrap">' + esc(firstJob.reason) + '</span>' +
              '</div>'
            ) : (
              '<div style="font-size:10.5px;color:var(--muted)">Global: ' + (snap.gauges?.globalPerSec?.used || 0) + '/25 Sek. • Gruppe: ' + (snap.gauges?.groupPerMin?.used || 0) + '/18 Min. • Abgearbeitet: ' + (snap.stats?.totalDrained || 0) + '</div>'
            )) +
          '</div>');
      }

      function buildAntiSpamCockpitBoxHtmlClient() {
        return '<div class="panel-box" style="border-color:rgba(245,158,11,0.5)">' +
          '<div class="section-title" style="margin-bottom:6px">' +
            '<span>🛡️ Telegram Anti-Spam Engine & Automatisierte Warteschleife (Live-Cockpit)</span>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn green" style="padding:4px 9px;font-size:11px" onclick="triggerAntiSpamQueueDrainClient(true)">▶️ Queue jetzt abarbeiten</button>' +
              '<button type="button" class="btn amber" style="padding:4px 9px;font-size:11px" onclick="simulateAntiSpamBurstClient(5)">⚡ Burst-Test (5 Sendungen)</button>' +
              '<button type="button" class="btn danger" style="padding:4px 9px;font-size:11px" onclick="clearAntiSpamQueueClient()">🗑️ Queue leeren</button>' +
            '</div>' +
          '</div>' +
          '<p style="font-size:11.5px;color:var(--muted);margin-bottom:10px">' +
            'Erzwingt strikt die offiziellen Telegram-Grenzwerte mit Sicherheitspuffer (<b>max. 1 Msg / 1,15s pro Chat</b> • <b>max. 18 Msg / 60s pro Gruppe</b> • <b>max. 25 Msg / Sek. global</b> + <b>HTTP 429 retry_after Automatik</b>). Bei Überschreitung greift nahtlos die D1/KV-Warteschleife.' +
          '</p>' +
          '<div id="tmaAntiSpamCockpitMount"><div style="font-size:11.5px;color:var(--muted)">Lade Echtzeit-Telemetrie & Warteschleife...</div></div>' +
        '</div>';
      }

      function renderAntiSpamCockpitDomClient(snap) {
        const mount = document.getElementById("tmaAntiSpamCockpitMount");
        if (!mount || !snap) return;
        const gGlobal = snap.gauges?.globalPerSec || { used: 0, max: 25, pct: 0 };
        const gGroup = snap.gauges?.groupPerMin || { used: 0, max: 18, pct: 0, chatId: "Alle Gruppen" };
        const gChat = snap.gauges?.singleChatPacing || { cooldownMs: 0, intervalMs: 1150, pct: 0, chatId: "Bereit" };
        const g429 = snap.gauges?.floodWait429 || { active: false, remainingSec: 0, total429Hits: 0 };
        const qList = Array.isArray(snap.queue) ? snap.queue : [];
        const recentList = Array.isArray(snap.recentProcessed) ? snap.recentProcessed : [];

        const gaugeColor = (pct) => pct >= 85 ? "#e11d48" : pct >= 50 ? "#d97706" : "#059669";

        tpMountSafeTemplateClient(mount, '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:12px;font-variant-numeric:tabular-nums">' +
            // Gauge 1: Global / Sek
            '<div class="admin-sub-box" style="padding:10px;border-radius:10px">' +
              '<div style="display:flex;justify-content:space-between;font-size:11.5px;font-weight:800;margin-bottom:5px">' +
                '<span style="color:var(--text)">🌐 Global / Sekunde</span>' +
                '<span style="color:' + gaugeColor(gGlobal.pct) + '">' + gGlobal.used + ' / ' + gGlobal.max + ' Msg/s (' + gGlobal.pct + '%)</span>' +
              '</div>' +
              '<div class="tp-meter-track" style="height:7px;border-radius:999px;background:rgba(148,163,184,0.22);overflow:hidden">' +
                '<div style="height:100%;width:' + Math.max(4, gGlobal.pct) + '%;background:' + gaugeColor(gGlobal.pct) + ';transition:width 0.3s ease"></div>' +
              '</div>' +
              '<div style="font-size:10.5px;color:var(--muted);margin-top:5px">Telegram Hard-Limit: 30/Sek. (Puffer: 25/Sek.)</div>' +
            '</div>' +
            // Gauge 2: Gruppe / Min
            '<div class="admin-sub-box" style="padding:10px;border-radius:10px">' +
              '<div style="display:flex;justify-content:space-between;font-size:11.5px;font-weight:800;margin-bottom:5px">' +
                '<span style="color:var(--text)">👥 Gruppe / Minute</span>' +
                '<span style="color:' + gaugeColor(gGroup.pct) + '">' + gGroup.used + ' / ' + gGroup.max + ' Msg/m (' + gGroup.pct + '%)</span>' +
              '</div>' +
              '<div class="tp-meter-track" style="height:7px;border-radius:999px;background:rgba(148,163,184,0.22);overflow:hidden">' +
                '<div style="height:100%;width:' + Math.max(4, gGroup.pct) + '%;background:' + gaugeColor(gGroup.pct) + ';transition:width 0.3s ease"></div>' +
              '</div>' +
              '<div style="font-size:10.5px;color:var(--muted);margin-top:5px">Telegram Hard-Limit: 20/Min. • Ziel: <code>' + esc(gGroup.chatId) + '</code></div>' +
            '</div>' +
            // Gauge 3: Single-Chat Pacing & 429 Status
            '<div class="admin-sub-box" style="padding:10px;border-radius:10px;' + (g429.active ? 'border-color:rgba(244,63,94,0.6);' : '') + '">' +
              '<div style="display:flex;justify-content:space-between;font-size:11.5px;font-weight:800;margin-bottom:5px">' +
                '<span style="color:var(--text)">⏱️ Single-Chat & 429 Schutz</span>' +
                '<span style="color:' + (g429.active ? '#e11d48' : gaugeColor(gChat.pct)) + '">' +
                  (g429.active ? ('429 WAIT: ' + g429.remainingSec + 's') : (gChat.cooldownMs > 0 ? (gChat.cooldownMs + ' ms') : 'FREI (0 ms)')) +
                '</span>' +
              '</div>' +
              '<div class="tp-meter-track" style="height:7px;border-radius:999px;background:rgba(148,163,184,0.22);overflow:hidden">' +
                '<div style="height:100%;width:' + (g429.active ? 100 : Math.max(4, gChat.pct)) + '%;background:' + (g429.active ? '#e11d48' : gaugeColor(gChat.pct)) + ';transition:width 0.3s ease"></div>' +
              '</div>' +
              '<div style="font-size:10.5px;color:var(--muted);margin-top:5px">Intervall: 1.150ms • Sofort: ' + (snap.stats?.totalSentImmediate || 0) + ' • Gequeued: ' + (snap.stats?.totalQueued || 0) + ' • Drained: ' + (snap.stats?.totalDrained || 0) + '</div>' +
            '</div>' +
          '</div>' +

          // Warteschleifen-Pipeline
          '<div class="admin-sub-box" style="padding:10px;border-radius:10px;font-variant-numeric:tabular-nums">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px">' +
              '<span style="font-size:12px;font-weight:800;color:var(--text)">⏳ Aktive Warteschleife (' + qList.length + ' ausstehend)</span>' +
              '<span style="font-size:11px;color:#0284c7">Auto-Drain via Worker <code>waitUntil</code> + D1/KV Persistenz</span>' +
            '</div>' +
            (qList.length === 0 ? (
              '<div style="font-size:11.5px;color:#059669;padding:6px 0;font-weight:700">✅ Keine Rückstände – alle Telegram-Sendungen wurden innerhalb der Anti-Spam-Limits zugestellt.</div>'
            ) : (
              '<div style="display:flex;flex-direction:column;gap:6px;max-height:210px;overflow-y:auto">' +
                qList.map(item => (
                  '<div class="admin-surface-card" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 9px;border-radius:8px;border-color:rgba(217,119,6,0.45);font-size:11.5px">' +
                    '<div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
                      '<span style="color:#d97706;font-weight:800">#' + item.position + '</span> ' +
                      '<b style="color:var(--text)">' + esc(item.title) + '</b> ' +
                      '<span style="color:#0284c7">[' + esc(item.quality) + ']</span> ' +
                      '<span style="color:var(--muted)">➔ <code>' + esc(item.chatId) + '</code> • ' + esc(item.reason) + '</span>' +
                    '</div>' +
                    '<span style="font-size:11px;font-weight:800;color:#d97706;white-space:nowrap">in ' + item.etaSec + 's</span>' +
                  '</div>'
                )).join("") +
              '</div>'
            )) +
            (recentList.length > 0 ? (
              '<div style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(148,163,184,0.2)">' +
                '<div style="font-size:11px;font-weight:800;color:var(--muted);margin-bottom:5px">✅ Zuletzt automatisch aus der Warteschleife zugestellt:</div>' +
                '<div style="display:flex;flex-direction:column;gap:4px">' +
                  recentList.slice(0, 4).map(r => (
                    '<div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text);padding:3px 6px;background:rgba(16,185,129,0.10);border-radius:5px">' +
                      '<span>✅ <b>' + esc(r.title) + '</b> (' + esc(r.quality || "1080p") + ') ➔ <code>' + esc(r.chatId) + '</code></span>' +
                      '<span style="color:#059669;font-weight:700">nach ' + ((Number(r.waitedMs || 0) / 1000).toFixed(1)) + 's Pacing zugestellt</span>' +
                    '</div>'
                  )).join("") +
                '</div>' +
              '</div>'
            ) : '') +
          '</div>');
      }

      let antiSpamManualActionInFlight = false;

      async function triggerAntiSpamQueueDrainClient(forceImmediate = false) {
        const isZeroWorkerManualDrain = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerManualDrain) {
          showHudToast("ℹ️ Anti-Spam Warteschleife im lokalen 0-Worker-Modus nicht aktiv.");
          return;
        }
        if (antiSpamManualActionInFlight) return;
        antiSpamManualActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/anti-spam-queue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "drain", forceImmediate: Boolean(forceImmediate) })
          });
          if (r && r.ok && r.snapshot) {
            clientAntiSpamSnapshot = r.snapshot;
            renderAntiSpamLiveHudBannerClient(r.snapshot);
            renderAntiSpamCockpitDomClient(r.snapshot);
            showHudToast("▶️ Warteschleife verarbeitet: " + (r.drainedCount || 0) + " Job(s) gesendet.");
            if (typeof loadTmaActivityLogPreviewClient === "function" && state.currentView === "settings") {
              loadTmaActivityLogPreviewClient();
            }
          } else if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r.ok === false)) {
            showHudToast("⚠️ " + (r.error || "Warteschleife konnte nicht verarbeitet werden."));
          }
        } catch (e) {
          showHudToast("⚠️ " + (e?.message || "Warteschleife konnte nicht verarbeitet werden."));
        } finally {
          antiSpamManualActionInFlight = false;
        }
      }

      async function simulateAntiSpamBurstClient(count = 5) {
        const isZeroWorkerBurst = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerBurst) {
          showHudToast("ℹ️ Anti-Spam Burst-Test im lokalen 0-Worker-Modus nicht verfügbar.");
          return;
        }
        if (antiSpamManualActionInFlight) return;
        antiSpamManualActionInFlight = true;
        try {
          const prefs = getDeliveryPreferencesClient();
          const targetChat = (prefs.targetMode === "group" && prefs.targetGroupChatId)
            ? prefs.targetGroupChatId
            : (chatId && chatId !== "guest" ? chatId : "-1001987654321");
          const r = await apiFetchJson(API_BASE + "/anti-spam-queue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "simulate_burst",
              count: Number(count) || 5,
              chatId: targetChat,
              targetMode: prefs.targetMode || "dm"
            })
          });
          if (r && r.ok && r.snapshot) {
            clientAntiSpamSnapshot = r.snapshot;
            renderAntiSpamLiveHudBannerClient(r.snapshot);
            renderAntiSpamCockpitDomClient(r.snapshot);
            showHudToast("⚡ Burst-Test: 1 sofort gesendet, " + (r.queuedCount || 0) + " in Anti-Spam Warteschleife eingereiht!");
            scheduleAntiSpamPollClient(950);
          } else if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r.ok === false)) {
            showHudToast("⚠️ " + (r.error || "Burst-Test konnte nicht gestartet werden."));
          }
        } catch (e) {
          showHudToast("⚠️ " + (e?.message || "Burst-Test konnte nicht gestartet werden."));
        } finally {
          antiSpamManualActionInFlight = false;
        }
      }

      async function clearAntiSpamQueueClient() {
        const isZeroWorkerClearQueue = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerClearQueue) {
          showHudToast("ℹ️ Anti-Spam Warteschleife im lokalen 0-Worker-Modus nicht aktiv.");
          return;
        }
        if (antiSpamManualActionInFlight) return;
        antiSpamManualActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/anti-spam-queue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "clear" })
          });
          if (r && r.ok && r.snapshot) {
            clientAntiSpamSnapshot = r.snapshot;
            renderAntiSpamLiveHudBannerClient(r.snapshot);
            renderAntiSpamCockpitDomClient(r.snapshot);
            showHudToast("🗑️ Anti-Spam Warteschleife geleert.");
          } else if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r.ok === false)) {
            showHudToast("⚠️ " + (r.error || "Warteschleife konnte nicht geleert werden."));
          }
        } catch (e) {
          showHudToast("⚠️ " + (e?.message || "Warteschleife konnte nicht geleert werden."));
        } finally {
          antiSpamManualActionInFlight = false;
        }
      }

      function requestTelegramStreamFromBtn(btn) {
        if (!btn) return;
        const fid = String(btn.getAttribute("data-fid") || "").trim();
        const title = String(btn.getAttribute("data-title") || state.activeDetails?.title || "Stream").trim();
        const qual = String(btn.getAttribute("data-qual") || "1080p").trim();
        const rawSidAttr = btn.getAttribute("data-sid");
        const explicitSid = rawSidAttr ? Number(rawSidAttr) : undefined;
        const season = btn.getAttribute("data-sn") !== null && btn.getAttribute("data-sn") !== "" ? Number(btn.getAttribute("data-sn")) : undefined;
        const episode = btn.getAttribute("data-en") !== null && btn.getAttribute("data-en") !== "" ? Number(btn.getAttribute("data-en")) : undefined;
        const epName = String(btn.getAttribute("data-epname") || "").trim();
        const fileSize = String(btn.getAttribute("data-size") || "").trim();
        const tags = String(btn.getAttribute("data-tags") || "").trim();
        const isArchive = btn.getAttribute("data-archive") === "1";
        const isTpV1 = !isArchive && fid.startsWith("tpv1:");
        const fidMatch = fid.match(/^tpv1:(m|tv|s)_(\\d+)$/i);
        const rawBtnType = String(btn.getAttribute("data-type") || "").trim();
        const btnTypeCode = fidMatch
          ? (fidMatch[1].toLowerCase() === "m" ? "m" : "s")
          : (rawBtnType === "s" || rawBtnType === "m")
            ? rawBtnType
            : (explicitSid || season !== undefined || episode !== undefined)
              ? "s"
              : (state.activeDetails?.typeCode === "s" ? "s" : "m");
        const btnTmdbId = Number(
          (fidMatch ? fidMatch[2] : 0) ||
          btn.getAttribute("data-tmdb-id") ||
          explicitSid ||
          state.activeDetails?.id ||
          0
        ) || undefined;
        requestTelegramStream(fid, title, isTpV1 ? (qual || "auto") : qual, {
          ...(isTpV1 ? { useTelePortV1Sources: true } : {}),
          ...(isArchive ? { isArchive: true } : {}),
          typeCode: btnTypeCode,
          tmdbId: btnTmdbId,
          ...(btnTypeCode === "s" ? { seriesId: explicitSid || btnTmdbId } : {}),
          season,
          episode,
          epName,
          fileSize,
          tags
        });
      }

      function requestTelegramSubtitleOnlyFromBtn(btn) {
        if (!btn) return;
        const fid = String(btn.getAttribute("data-fid") || "").trim();
        const title = String(btn.getAttribute("data-title") || state.activeDetails?.title || "Untertitel").trim();
        const rawSidAttr = btn.getAttribute("data-sid");
        const explicitSid = rawSidAttr ? Number(rawSidAttr) : undefined;
        const season = btn.getAttribute("data-sn") !== null && btn.getAttribute("data-sn") !== "" ? Number(btn.getAttribute("data-sn")) : undefined;
        const episode = btn.getAttribute("data-en") !== null && btn.getAttribute("data-en") !== "" ? Number(btn.getAttribute("data-en")) : undefined;
        const isSeriesSub = Boolean(explicitSid || season !== undefined || episode !== undefined || state.activeDetails?.typeCode === "s");
        const tmdbId = explicitSid || Number(btn.getAttribute("data-tmdb-id") || state.activeDetails?.id || 0) || undefined;
        requestTelegramSubtitleOnly(fid, title, {
          typeCode: isSeriesSub ? "s" : "m",
          tmdbId,
          ...(isSeriesSub ? { seriesId: explicitSid || tmdbId } : {}),
          season,
          episode
        });
      }

      function openEpisodeCorrectionFromBtn(btn) {
        if (!btn) return;
        openEpisodeCorrectionModal({
          typeCode: btn.getAttribute("data-type") || (state.activeDetails?.typeCode || "m"),
          tmdbId: Number(btn.getAttribute("data-tmdb-id") || state.activeDetails?.id || 0),
          title: state.activeDetails?.title || "",
          season: btn.getAttribute("data-sn") !== null && btn.getAttribute("data-sn") !== "" ? Number(btn.getAttribute("data-sn")) : undefined,
          episode: btn.getAttribute("data-en") !== null && btn.getAttribute("data-en") !== "" ? Number(btn.getAttribute("data-en")) : undefined,
          episodeTitle: btn.getAttribute("data-epname") || "",
          telegramFileId: btn.getAttribute("data-fid") || "",
          versionLabel: btn.getAttribute("data-ver") || "Originalfassung",
          quality: btn.getAttribute("data-qual") || "1080p",
          rawFilename: btn.getAttribute("data-raw") || "",
          messageLink: btn.getAttribute("data-msg") || ""
        });
      }

      function openMediaReportFromBtn(btn) {
        if (!btn) return;
        openMediaReportModal({
          typeCode: btn.getAttribute("data-type") || (state.activeDetails?.typeCode || "m"),
          tmdbId: Number(btn.getAttribute("data-tmdb-id") || state.activeDetails?.id || 0),
          title: state.activeDetails?.title || "",
          season: btn.getAttribute("data-sn") !== null && btn.getAttribute("data-sn") !== "" ? Number(btn.getAttribute("data-sn")) : null,
          episode: btn.getAttribute("data-en") !== null && btn.getAttribute("data-en") !== "" ? Number(btn.getAttribute("data-en")) : null,
          episodeTitle: btn.getAttribute("data-epname") || "",
          telegramFileId: btn.getAttribute("data-fid") || "",
          versionLabel: btn.getAttribute("data-ver") || ""
        });
      }

      async function requestTelegramSubtitleOnly(fileId, cleanTitle, extraMeta = null) {
        return requestTelegramStream(fileId, cleanTitle, "Untertitel", { ...(extraMeta || {}), subtitleOnly: true });
      }

      function validateDeliveryTargetBeforeSendClient(prefs) {
        if (!prefs || typeof prefs !== "object") return true;
        if (prefs.targetMode === "group" && !prefs.targetGroupChatId) {
          modalDeliveryConfigExpanded = true;
          refreshModalDeliveryTargetUiClient();
          showHudToast("Bitte gib unter Ziel: Gruppe deine Ziel-Gruppen Chat-ID ein (/id in deiner Gruppe senden).");
          return false;
        }
        if (prefs.targetMode === "custom_bot" && !prefs.customBotToken) {
          modalDeliveryConfigExpanded = true;
          refreshModalDeliveryTargetUiClient();
          showHudToast("Bitte trage unter Ziel: Eigener Bot dein Bot-Token ein (oder wechsle auf Bot-Chat).");
          return false;
        }
        return true;
      }

      const inFlightTelegramStreamKeys = new Set();

      let __tpLastFocusBeforeStreamEl = null;
      window.__saveFocusBeforeStreamClient = function __saveFocusBeforeStreamClient(explicitEl) {
        __tpLastFocusBeforeStreamEl =
          explicitEl ||
          (typeof currentSpatialEl !== "undefined" && currentSpatialEl ? currentSpatialEl : null) ||
          (typeof document !== "undefined" ? document.activeElement : null);
      };
      window.__restoreLastFocus = function __restoreLastFocus() {
        const target =
          (__tpLastFocusBeforeStreamEl && typeof document !== "undefined" && document.contains(__tpLastFocusBeforeStreamEl))
            ? __tpLastFocusBeforeStreamEl
            : (typeof document !== "undefined"
                ? (document.getElementById("detailPrimaryPlayBtn") || document.getElementById("topBarBackBtn"))
                : null);
        if (!target) return false;
        if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(target, false);
        } else if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof target.focus === "function") {
          try { target.focus({ preventScroll: true }); } catch (_e) {}
        }
        return true;
      };

      function scoreTelePortBrowserCodecClient(source) {
        if (!source || typeof source !== "object") return -999;
        const rawMime = String(source.orig_mime_type || "").trim().toLowerCase();
        const rawCodec = String(source.codec || "").trim().toLowerCase();
        const rawHint = (rawMime + " " + rawCodec + " " + String(source.label || source.filename || "")).toLowerCase();
        let score = 0;
        if (rawMime.includes("video/mp4") || /\\bmp4\\b/.test(rawHint)) score += 30;
        if (/\\b(?:h\\.?264|x264|avc1?|h264)\\b/.test(rawHint)) score += 25;
        if (/\\baac\\b|mp4a\\.40/.test(rawHint)) score += 15;
        if (rawMime.includes("matroska") || /\\bmkv\\b/.test(rawHint)) score -= 50;
        if (/\\b(?:hevc|h\\.?265|x265|hev1|hvc1)\\b/.test(rawHint)) score -= 25;
        if (/\\b(?:ac-?3|eac-?3|ec-?3|dts(?:c|e|h|l|-hd|-ma)?|truehd|atmos)\\b/.test(rawHint)) score -= 35;
        return score;
      }

      function isIosSafariOrTmaBrowserClient() {
        try {
          const tgPlat = String((window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.platform) || "").toLowerCase();
          if (tgPlat === "ios") return true;
          const ua = String((typeof navigator !== "undefined" && navigator.userAgent) || "");
          if (/iP(?:hone|ad|od)/i.test(ua)) return true;
          if (typeof navigator !== "undefined" && navigator.platform === "MacIntel" && Number(navigator.maxTouchPoints || 0) > 1) return true;
        } catch (_e) {}
        return false;
      }

      function checkTelePortBrowserCanPlaySourceClient(source) {
        const mkvDtsNotice = "Dieses MKV-/DTS-Video kann im iOS-/Web-Browser nicht nativ dekodiert werden. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.";
        const apkNotice = "Dieses Video-/Audio-Format (z. B. MKV, HEVC/H.265 oder Dolby AC3/DTS) kann im Browser nicht nativ dekodiert werden. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.";
        if (!source) return { playable: true };
        if (window.TelePortVault && typeof window.TelePortVault.checkBrowserCanPlaySource === "function") {
          return window.TelePortVault.checkBrowserCanPlaySource(source);
        }
        const rawMime = String(source.orig_mime_type || "").trim();
        const rawCodec = String(source.codec || "").trim().toLowerCase();
        const rawHint = (rawMime + " " + rawCodec + " " + String(source.label || source.filename || "")).toLowerCase();
        const lowerMime = rawMime.toLowerCase();
        const techMaskLo = Number(source.tech_mask_lo || 0);
        const hasDtsBit = Number.isFinite(techMaskLo) && (techMaskLo & 32) !== 0;
        const hasMkv = lowerMime.includes("matroska") || /\\bmkv\\b|\\.mkv\\b/.test(rawHint);
        const hasDts = hasDtsBit || /\\bdts(?:c|e|h|l|-hd|-ma)?\\b/i.test(rawHint);
        if (isIosSafariOrTmaBrowserClient() && (hasMkv || hasDts)) {
          return { playable: false, reason: hasMkv ? "mkv" : "dts", notice: mkvDtsNotice };
        }
        if (typeof document === "undefined") return { playable: true };
        const probeEl = document.createElement("video");
        const canPlay = (m) => {
          try { return HTMLVideoElement.prototype.canPlayType.call(probeEl, m) || ""; } catch (_e) { return ""; }
        };
        if (hasMkv) {
          if (!canPlay(rawMime || 'video/x-matroska; codecs="avc1.42E01E, mp4a.40.2"')) {
            return { playable: false, reason: "mkv", notice: mkvDtsNotice };
          }
        }
        if (hasDts) {
          if (!canPlay('video/mp4; codecs="dts"') && !canPlay('video/mp4; codecs="mp4a.a9"')) {
            return { playable: false, reason: "dts", notice: mkvDtsNotice };
          }
        }
        if (/\\bec-3\\b|\\beac3\\b|\\bdolby\\s*digital\\s*plus\\b/i.test(rawHint)) {
          if (!canPlay('video/mp4; codecs="ec-3"')) {
            return { playable: false, reason: "ec-3", notice: apkNotice };
          }
        } else if (/\\bac-3\\b|\\bac3\\b|\\bdolby\\s+digital\\b(?!\\s*plus)|\\bdolby\\s+audio\\b/i.test(rawHint)) {
          if (!canPlay('video/mp4; codecs="ac-3"')) {
            return { playable: false, reason: "ac-3", notice: apkNotice };
          }
        }
        if (/\\b(?:hevc|h\\.?265|x265|hev1|hvc1)\\b/i.test(rawHint)) {
          const hevcMime = (lowerMime.includes("hev1") || lowerMime.includes("hvc1"))
            ? rawMime
            : 'video/mp4; codecs="hev1.1.6.L93.B0, mp4a.40.2"';
          if (!canPlay(hevcMime) && !canPlay('video/mp4; codecs="hvc1.1.6.L93.B0, mp4a.40.2"')) {
            return { playable: false, reason: "hevc", notice: apkNotice };
          }
        }
        if (rawMime && lowerMime !== "application/octet-stream" && !canPlay(rawMime)) {
          return { playable: false, reason: "mime", notice: apkNotice };
        }
        return { playable: true };
      }
      window.checkTelePortBrowserCanPlaySourceClient = checkTelePortBrowserCanPlaySourceClient;

      function showTelePortWebCodecNoticeClient(noticeText, mediaTitle) {
        const cleanMsg = String(noticeText || "Dieses Video-/Audio-Format kann im Browser nicht nativ dekodiert werden. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.");
        showHudToast("⚠️ " + cleanMsg);
        if (typeof document === "undefined") return;
        const existing = document.getElementById("tpWebCodecHintOverlay");
        if (existing) {
          if (typeof existing._tpCloseOverlay === "function") existing._tpCloseOverlay();
          else existing.remove();
        }
        const overlay = document.createElement("div");
        overlay.id = "tpWebCodecHintOverlay";
        overlay.className = "tp-overlay-backdrop";
        overlay.style.zIndex = "10060";
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");
        const headingText = "📺 Hinweis für Web-Player" + (mediaTitle ? (" · " + String(mediaTitle)) : "");
        overlay.setAttribute("aria-label", headingText);
        const card = document.createElement("div");
        card.className = "tp-overlay-card is-warn";
        const header = document.createElement("div");
        header.className = "tp-overlay-header";
        const heading = document.createElement("div");
        heading.className = "tp-overlay-title";
        heading.textContent = headingText;
        const headerCloseBtn = document.createElement("button");
        headerCloseBtn.id = "tpWebCodecHintCloseBtn";
        headerCloseBtn.type = "button";
        headerCloseBtn.className = "btn close-slate tp-close-btn";
        tpMountSafeTemplateClient(headerCloseBtn, uiIcoClient("x", "ui-ico tp-close-ico"));
        headerCloseBtn.title = "Schließen (Esc)";
        headerCloseBtn.setAttribute("aria-label", "Hinweis schließen");
        const onEsc = (ev) => {
          if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            closeOverlay();
          }
        };
        const closeOverlay = () => {
          window.removeEventListener("keydown", onEsc);
          const spatialWasIn = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && overlay.contains(currentSpatialEl));
          overlay.remove();
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            if (typeof window.__restoreLastFocus === "function") window.__restoreLastFocus();
          } else if (spatialWasIn) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
        };
        overlay._tpCloseOverlay = closeOverlay;
        headerCloseBtn.addEventListener("click", closeOverlay);
        window.addEventListener("keydown", onEsc);
        header.appendChild(heading);
        header.appendChild(headerCloseBtn);

        const body = document.createElement("div");
        body.className = "tp-overlay-desc";
        body.textContent = cleanMsg;
        const btnRow = document.createElement("div");
        btnRow.className = "tp-overlay-actions";
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "btn blue";
        closeBtn.style.cssText = "padding:8px 14px;font-size:12.5px;font-weight:700";
        closeBtn.textContent = "Verstanden";
        closeBtn.addEventListener("click", closeOverlay);
        btnRow.appendChild(closeBtn);
        card.appendChild(header);
        card.appendChild(body);
        card.appendChild(btnRow);
        overlay.appendChild(card);
        overlay.addEventListener("click", (ev) => { if (ev.target === overlay) closeOverlay(); });
        document.body.appendChild(overlay);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          jumpSpatialFocus(closeBtn, false);
        } else {
          try { closeBtn.focus({ preventScroll: true }); } catch (_e) {}
        }
      }

      async function startTelePortV1DecryptedStreamClient(v1Res, extraMeta = {}) {
        const preferred = v1Res?.selection?.preferred || v1Res?.source || v1Res;
        if (!preferred || !preferred.source_id) return false;
        const metaObj = extraMeta && typeof extraMeta === "object" ? extraMeta : {};
        const v1MidRaw = String(v1Res?.media_id || "");
        const v1MidTc = (v1MidRaw.startsWith("tv_") || v1MidRaw.startsWith("s_")) ? "s" : (v1MidRaw.startsWith("m_") ? "m" : "");
        const rawMetaTc = metaObj.typeCode ? ((metaObj.typeCode === "s" || metaObj.typeCode === "tv") ? "s" : "m") : "";
        const tc = rawMetaTc || v1MidTc || (metaObj.seriesId ? "s" : "") || state.activeDetails?.typeCode || "m";
        const tid = Number(metaObj.tmdbId || v1Res?.tmdb_id || metaObj.seriesId || state.activeDetails?.id || 0);
        const mediaId = String(v1Res?.media_id || ((tc === "s" ? "tv_" : "m_") + tid));
        const seasonNum = Number(metaObj.season ?? v1Res?.season ?? 0);
        const episodeNum = Number(metaObj.episode ?? v1Res?.episode ?? 0);
        const activeDetailNormTc = state.activeDetails
          ? ((state.activeDetails.typeCode === "s" || state.activeDetails.media_type === "tv" || state.activeDetails.type === "s") ? "s" : "m")
          : "";
        const activeMatchesTid = Boolean(state.activeDetails && tid > 0 && Number(state.activeDetails.id || 0) === tid && activeDetailNormTc === tc);
        const titleStr = String(metaObj.title || (activeMatchesTid ? state.activeDetails?.title : "") || "Stream");
        const epTitleStr = String(metaObj.epName || "");
        let selectedSource = preferred;
        let allSources =
          Array.isArray(v1Res?.selection?.ordered) && v1Res.selection.ordered.length > 0
            ? v1Res.selection.ordered.slice()
            : Array.isArray(v1Res?.manifest?.sources) && v1Res.manifest.sources.length > 0
              ? v1Res.manifest.sources.slice()
              : Array.isArray(v1Res?.sources) && v1Res.sources.length > 0
                ? v1Res.sources.slice()
                : [preferred];

        // 1. Resume-Position aus TelePortCatalog laden, falls nicht explizit übergeben
        let forceStartFromBeginning = Boolean(metaObj.startFromBeginning);
        let resumePositionSec = forceStartFromBeginning ? 0 : Number(metaObj.resumePositionSec || 0);
        if (!forceStartFromBeginning && !(resumePositionSec > 2) && window.TelePortCatalog && typeof window.TelePortCatalog.getWatchProgress === "function") {
          try {
            const savedProg = window.TelePortCatalog.getWatchProgress(mediaId, seasonNum, episodeNum);
            const savedPos = Number(savedProg?.state?.position_sec || 0);
            if (savedProg?.state?.completed) {
              forceStartFromBeginning = true;
              resumePositionSec = 0;
            } else if (savedPos > 2) {
              resumePositionSec = savedPos;
            }
          } catch (_progErr) {}
        }

        window.__saveFocusBeforeStreamClient();

        // 2. Browser Vorab-Format-Check & asynchroner SW-Controller-Auto-Ready-Check:
        //    Bevorzuge automatisch verschlüsselte V1-Quellen (aes-256-ctr) vor Altbestand (stream_enc: null)
        //    sowie MP4/H.264/AAC im Browser/PWA; registriere & warte bis 4s auf /sw.js Controller bevor der Dialog erscheint.
        if (!Boolean(window.TelePortNative)) {
          const swReadyOk = typeof ensureTelePortWebPlayReadyClient === "function"
            ? await ensureTelePortWebPlayReadyClient(4000)
            : (typeof ensureTelePortWebPlaySupportedClient === "function" ? Boolean(await ensureTelePortWebPlaySupportedClient()) : true);
          if (!swReadyOk) {
            return true;
          }
          if (!metaObj.preferredSourceId && allSources.length > 1) {
            allSources.sort((a, b) => {
              const aPlay = checkTelePortBrowserCanPlaySourceClient(a).playable ? 1 : 0;
              const bPlay = checkTelePortBrowserCanPlaySourceClient(b).playable ? 1 : 0;
              if (aPlay !== bPlay) return bPlay - aPlay;
              const aEnc = a && a.stream_enc === "aes-256-ctr" ? 1 : 0;
              const bEnc = b && b.stream_enc === "aes-256-ctr" ? 1 : 0;
              if (aEnc !== bEnc) return bEnc - aEnc;
              return scoreTelePortBrowserCodecClient(b) - scoreTelePortBrowserCodecClient(a);
            });
            selectedSource = allSources[0] || selectedSource;
          }
          let fmtCheck = checkTelePortBrowserCanPlaySourceClient(selectedSource);
          if (!fmtCheck.playable && !metaObj.preferredSourceId && allSources.length > 1) {
            const playableFallback = allSources.find(
              (cand) => cand && cand.source_id && cand.source_id !== selectedSource.source_id && checkTelePortBrowserCanPlaySourceClient(cand).playable
            );
            if (playableFallback) {
              selectedSource = playableFallback;
              fmtCheck = { playable: true };
            }
          }
          if (!fmtCheck.playable) {
            const msg = fmtCheck.notice || "Dieses Video-/Audio-Format kann im Browser nicht nativ dekodiert werden. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.";
            showTelePortWebCodecNoticeClient(msg, titleStr);
            return true;
          }
        }

        const playPayload = {
          media_id: mediaId,
          tmdb_id: tid,
          media_type: tc === "s" ? "tv" : "movie",
          season: seasonNum,
          episode: episodeNum,
          title: titleStr,
          episode_title: epTitleStr,
          poster_url: String(metaObj.posterUrl || (activeMatchesTid ? (state.activeDetails?.poster || state.activeDetails?.poster_path) : "") || ""),
          backdrop_url: String(metaObj.backdropUrl || (activeMatchesTid ? (state.activeDetails?.backdrop || state.activeDetails?.backdrop_path) : "") || ""),
          resume_position_sec: resumePositionSec,
          start_from_beginning: forceStartFromBeginning,
          preferred_source_id: String(metaObj.preferredSourceId || ""),
          source: selectedSource,
          sources: allSources
        };

        // 3. Bedarfsgesteuerter 3-Schritt-Assistent für Telegram Client-API (erst beim echten Stream-Start,
        //    wenn auf dem Server keine API-Daten hinterlegt sind und noch keine lokalen Credentials vorliegen).
        if (typeof getTgApiCredsStatusClient === "function") {
          let tgApiSt = getTgApiCredsStatusClient();
          if (!Boolean(window.TelePortNative) && !tgApiSt.fetched && !tgApiSt.has_custom && typeof refreshServerTgApiConfigStatusClient === "function") {
            try {
              await refreshServerTgApiConfigStatusClient(false);
              tgApiSt = getTgApiCredsStatusClient();
            } catch (_e) {}
          }
          const needsLocalTgApiSetup = Boolean(
            tgApiSt &&
            tgApiSt.source === "none" &&
            !tgApiSt.auth_required &&
            (Boolean(window.TelePortNative) ? tgApiSt.is_native : tgApiSt.fetched)
          );
          if (needsLocalTgApiSetup && typeof openTgApiSetupWizardClient === "function") {
            const wizardSaved = await openTgApiSetupWizardClient({
              reason: "stream_start",
              title: titleStr
            });
            if (!wizardSaved) {
              return true;
            }
          }
        }

        // 4. Android / Fire-TV APK Weiche: Lazy-MTProto-Bundle bleibt komplett deaktiviert!
        // Nur opake Referenzen (media_id/source_id) an die native Bridge übergeben — niemals Klartext-Stream-Keys!
        if (Boolean(window.TelePortNative)) {
          if (typeof window.TelePortNative.playSource === "function") {
            const opaqueNativeRef = {
              media_id: mediaId,
              tmdb_id: tid,
              media_type: tc === "s" ? "tv" : "movie",
              season: seasonNum,
              episode: episodeNum,
              title: titleStr,
              episode_title: epTitleStr,
              resume_position_sec: resumePositionSec,
              start_from_beginning: forceStartFromBeginning,
              preferred_source_id: String(metaObj.preferredSourceId || (selectedSource && selectedSource.source_id) || "")
            };
            window.TelePortNative.playSource(JSON.stringify(opaqueNativeRef));
            return true;
          }
        }

        // 5. Lazy-Loader: Lädt dist/assets/tma-vault.<hash>.js erst beim ersten Web-Stream-Start nach
        if (typeof window.ensureTelePortVaultLoaded === "function") {
          setBusyState(true, "🔐 Initialisiere TelePort Web-Stream...");
          try {
            await window.ensureTelePortVaultLoaded();
          } catch (loadErr) {
            showHudToast("⚠️ " + String(loadErr?.message || "TelePort Web-Stream-Modul konnte nicht geladen werden."));
            return true;
          } finally {
            setBusyState(false);
          }
        }

        if (window.TelePortVault && typeof window.TelePortVault.playWebStream === "function") {
          try {
            const playRes = await window.TelePortVault.playWebStream(playPayload);
            if (playRes && playRes.ok === false && playRes.error && !String(playRes.error).includes("ersetzt")) {
              const formattedPlayResErr = typeof window.formatTelePortWorkerErrorClient === "function"
                ? window.formatTelePortWorkerErrorClient(playRes, String(playRes.error))
                : String(playRes.error);
              showHudToast("⚠️ " + formattedPlayResErr);
            }
          } catch (playErr) {
            const errMsg = typeof window.formatTelePortWorkerErrorClient === "function"
              ? window.formatTelePortWorkerErrorClient(playErr, String(playErr?.message || playErr || "Web-Stream konnte nicht gestartet werden."))
              : String(playErr?.message || playErr || "Web-Stream konnte nicht gestartet werden.");
            if (!/abgebrochen/i.test(errMsg)) {
              showHudToast("⚠️ " + errMsg);
            }
          }
          return true;
        }
        return false;
      }
      window.startTelePortV1DecryptedStreamClient = startTelePortV1DecryptedStreamClient;

      async function resolveTelePortV1PlaySourcesClient(typeCode, tmdbId, season, episode, prefs = {}) {
        if (!window.TelePortCatalog || typeof window.TelePortCatalog.fetchMediaSourcesOnPlay !== "function") {
          return null;
        }
        const cleanTid = String(tmdbId || "").trim();
        if (!cleanTid) return null;
        const tc = (typeCode === "s" || typeCode === "tv") ? "s" : "m";
        let mediaId = (tc === "s" ? "tv_" : "m_") + cleanTid;
        if (typeof window.lookupTelePortV1CatalogEntryClient === "function") {
          const hit = window.lookupTelePortV1CatalogEntryClient(tc, cleanTid);
          if (hit && hit.mediaId) mediaId = String(hit.mediaId);
        } else if (typeof window.TelePortCatalog.getCatalogItem === "function") {
          const ent = window.TelePortCatalog.getCatalogItem(mediaId) || (tc === "s" ? window.TelePortCatalog.getCatalogItem("s_" + cleanTid) : null);
          if (ent && ent.media_id) mediaId = String(ent.media_id);
        }
        return window.TelePortCatalog.fetchMediaSourcesOnPlay(
          mediaId,
          Number(season || 0),
          Number(episode || 0),
          prefs || {}
        );
      }
      window.resolveTelePortV1PlaySourcesClient = resolveTelePortV1PlaySourcesClient;

      async function requestTelegramStream(fileId, cleanTitle, quality, extraMeta = null) {
        const metaObj = extraMeta && typeof extraMeta === "object" ? extraMeta : {};
        const isSubtitleOnly = Boolean(metaObj.subtitleOnly);
        const isArchiveDownload = Boolean(
          metaObj.isArchive ||
          /^(?:RAR|ZIP|7Z|ISO|TAR|GZ)$/i.test(String(quality || "").trim()) ||
          /(?:archiv-download|rar-archiv)/i.test(String(metaObj.tags || "")) ||
          /\\.(?:rar|zip|7z|iso|tar|gz|r\\d{2}|z\\d{2})$/i.test(String(cleanTitle || ""))
        );
        const resolvedSeason = (metaObj.season !== undefined && metaObj.season !== null && metaObj.season !== "")
          ? Number(metaObj.season)
          : ((metaObj.seasonNumber !== undefined && metaObj.seasonNumber !== null && metaObj.seasonNumber !== "")
              ? Number(metaObj.seasonNumber)
              : undefined);
        const resolvedEpisode = (metaObj.episode !== undefined && metaObj.episode !== null && metaObj.episode !== "")
          ? Number(metaObj.episode)
          : ((metaObj.episodeNumber !== undefined && metaObj.episodeNumber !== null && metaObj.episodeNumber !== "")
              ? Number(metaObj.episodeNumber)
              : undefined);

        // Anti-Scraping Play-Hook: Bei TelePort V1 E2E-Play, bekanntem lokalem V1-Katalogeintrag oder manuellem Qualitätswechsel
        // wird GET /api/media/:media_id/sources?season=S&episode=E STRIKT erst hier abgerufen
        // (automatische Bevorzugung von stream_enc === "aes-256-ctr" mit Fallback auf null).
        const isExplicitTpV1 = Boolean(!isArchiveDownload && (metaObj.useTelePortV1Sources || String(fileId || "").startsWith("tpv1:")));
        const tpV1FidMatch = String(fileId || "").match(/^tpv1:(m|tv|s)_(\\d+)$/i);
        const fidTc = tpV1FidMatch ? (tpV1FidMatch[1].toLowerCase() === "m" ? "m" : "s") : "";
        const fidTid = tpV1FidMatch ? Number(tpV1FidMatch[2]) : 0;
        const rawMetaTc = metaObj.typeCode ? ((metaObj.typeCode === "s" || metaObj.typeCode === "tv") ? "s" : "m") : "";
        const resolvedTc = rawMetaTc || fidTc || (metaObj.seriesId ? "s" : "") || state.activeDetails?.typeCode || "m";
        const resolvedTid = Number(metaObj.tmdbId || fidTid || metaObj.seriesId || state.activeDetails?.id || 0) || "";
        const hasLocalV1Entry = Boolean(
          !isSubtitleOnly &&
          !isArchiveDownload &&
          resolvedTid &&
          window.TelePortCatalog &&
          typeof window.TelePortCatalog.getLocalCatalogEntryByTmdb === "function" &&
          window.TelePortCatalog.getLocalCatalogEntryByTmdb(resolvedTid, resolvedTc === "s" ? "tv" : "movie")
        );
        if (!isSubtitleOnly && !isArchiveDownload && (isExplicitTpV1 || Boolean(window.TelePortNative) || hasLocalV1Entry)) {
          const tpV1LockKey = "tpv1::" + resolvedTc + "_" + String(resolvedTid || "") + "::" + Number(resolvedSeason || 0) + "_" + Number(resolvedEpisode || 0) + "::" + String(metaObj.preferredSourceId || quality || "");
          if (inFlightTelegramStreamKeys.has(tpV1LockKey)) {
            showHudToast("⏳ Stream wird bereits geladen...");
            return;
          }
          inFlightTelegramStreamKeys.add(tpV1LockKey);
          try {
            setBusyState(true, "🔐 Entschlüssle Stream-Quellen...");
            let v1Res = null;
            try {
              v1Res = await resolveTelePortV1PlaySourcesClient(resolvedTc, resolvedTid, resolvedSeason || 0, resolvedEpisode || 0, {
                preferredResolution: quality || "",
                preferredSourceId: metaObj.preferredSourceId || "",
                preferredLanguage: metaObj.preferredLanguage || ""
              }).catch(function(err) {
                return { ok: false, error: String(err?.message || err || "") };
              });
            } finally {
              setBusyState(false);
            }
            if (v1Res && v1Res.ok && v1Res.selection && v1Res.selection.preferred) {
              window.__lastResolvedTelePortV1Source = v1Res.selection.preferred;
              if (typeof window.onTelePortV1SourceSelected === "function") {
                window.onTelePortV1SourceSelected(v1Res);
                return;
              }
              const handled = await startTelePortV1DecryptedStreamClient(v1Res, {
                ...metaObj,
                season: resolvedSeason !== undefined ? resolvedSeason : metaObj.season,
                episode: resolvedEpisode !== undefined ? resolvedEpisode : metaObj.episode,
                typeCode: resolvedTc,
                tmdbId: Number(resolvedTid || 0),
                title: cleanTitle
              });
              if (handled) return;
            }
            if (isExplicitTpV1) {
              const v1ErrMsg = (v1Res && v1Res.error)
                ? (typeof window.formatTelePortWorkerErrorClient === "function"
                    ? window.formatTelePortWorkerErrorClient(v1Res, String(v1Res.error))
                    : String(v1Res.error))
                : "TelePort-Stream-Quelle konnte nicht geladen werden (Katalog-Schlüssel fehlt oder Server nicht erreichbar).";
              showHudToast("⚠️ " + v1ErrMsg);
              return;
            }
          } finally {
            inFlightTelegramStreamKeys.delete(tpV1LockKey);
          }
        }

        const v1StreamHit = Boolean(
          isExplicitTpV1 ||
          hasLocalV1Entry ||
          isTelePortV1TitleObjClient(state.activeDetails, resolvedTc, resolvedTid)
        );
        if (!isCurrentUserVip() && !v1StreamHit) {
          showHudToast("🔒 Streams & Qualitäten sind exklusiv für VIP-Mitglieder verfügbar.");
          return;
        }
        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        ) {
          showHudToast("ℹ️ Telegram-Bot-Versand erfordert eine aktive Server-Verbindung (offline / 0-Worker-Modus nicht verfügbar).");
          return;
        }
        const prefs = getDeliveryPreferencesClient();
        if (!validateDeliveryTargetBeforeSendClient(prefs)) return;
        const sendLockKey = String(fileId || "") + "::" + (isSubtitleOnly ? "sub" : "vid");
        if (inFlightTelegramStreamKeys.has(sendLockKey)) {
          showHudToast("⏳ Datei wird bereits an Telegram gesendet...");
          return;
        }
        inFlightTelegramStreamKeys.add(sendLockKey);
        if (!isSubtitleOnly && metaObj.seriesId && resolvedSeason !== undefined && resolvedEpisode) {
          setSeriesProgress(metaObj.seriesId, resolvedSeason, resolvedEpisode, metaObj.epName || "");
          if (window.TelePortCatalog && typeof window.TelePortCatalog.onEpisodeSwitch === "function") {
            let epMediaId = "tv_" + String(metaObj.seriesId);
            if (typeof window.lookupTelePortV1CatalogEntryClient === "function") {
              const epHit = window.lookupTelePortV1CatalogEntryClient("s", metaObj.seriesId);
              if (epHit && epHit.mediaId) epMediaId = String(epHit.mediaId);
            } else if (typeof window.TelePortCatalog.getCatalogItem === "function") {
              const epEnt = window.TelePortCatalog.getCatalogItem(epMediaId) || window.TelePortCatalog.getCatalogItem("s_" + String(metaObj.seriesId));
              if (epEnt && epEnt.media_id) epMediaId = String(epEnt.media_id);
            }
            const epSeason = Number(resolvedSeason || 0);
            const epNumber = Number(resolvedEpisode || 0);
            const existingEpProg =
              typeof window.TelePortCatalog.getWatchProgress === "function"
                ? window.TelePortCatalog.getWatchProgress(epMediaId, epSeason, epNumber)
                : null;
            window.TelePortCatalog.onEpisodeSwitch({
              media_id: epMediaId,
              media_type: "tv",
              tmdb_id: Number(metaObj.seriesId || 0),
              season: epSeason,
              episode: epNumber,
              position_sec: Number(existingEpProg?.state?.position_sec || 0),
              duration_sec: Number(existingEpProg?.state?.duration_sec || 0),
              completed: Boolean(existingEpProg?.state?.completed),
              title: String(state.activeDetails?.title || cleanTitle || ""),
              episode_title: String(metaObj.epName || "")
            }).catch(function() {});
          }
        }
        const sizeSuffix = metaObj.fileSize ? (" • " + metaObj.fileSize) : "";
        const destLabel = prefs.targetMode === "group"
          ? ("Gruppe " + prefs.targetGroupChatId)
          : prefs.targetMode === "custom_bot"
            ? ("eigenen Bot" + (prefs.customBotUsername ? " @" + prefs.customBotUsername : ""))
            : "deinen Telegram-Chat";
        setBusyState(true, (isSubtitleOnly ? "💬 Sende Untertitel für " : "📥 Sende ") + cleanTitle + (isSubtitleOnly ? "" : (" (" + quality + sizeSuffix + ")")) + " an " + destLabel + "...");
        const activeSeriesTitleMatches = Boolean(
          state.activeDetails &&
          state.activeDetails.typeCode === "s" &&
          (!metaObj.seriesId || Number(state.activeDetails.id) === Number(metaObj.seriesId))
        );
        try {
          const r = await apiFetchJson(API_BASE + "/stream", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chatId,
              fileId,
              title: cleanTitle,
              quality,
              fileSize: metaObj.fileSize || "",
              tags: metaObj.tags || "",
              subtitleOnly: isSubtitleOnly,
              targetMode: prefs.targetMode || "dm",
              targetGroupChatId: prefs.targetGroupChatId || "",
              targetTopicId: prefs.targetTopicId || "",
              topicRoutingMode: prefs.topicRoutingMode || "off",
              seriesTitle: activeSeriesTitleMatches ? String(state.activeDetails?.title || "").trim() : "",
              sourceBridgeChatId: prefs.sourceBridgeChatId || "",
              customBotToken: prefs.customBotToken || "",
              customBotUsername: prefs.customBotUsername || "",
              typeCode: resolvedTc,
              tmdbId: resolvedTid || null,
              posterUrl: metaObj.posterUrl || state.activeDetails?.poster || state.activeDetails?.poster_path || "",
              backdropUrl: metaObj.backdropUrl || state.activeDetails?.backdrop || state.activeDetails?.backdrop_path || "",
              season: resolvedSeason !== undefined ? resolvedSeason : null,
              episode: resolvedEpisode || null
            })
          });
          if (r && r.antiSpam) {
            clientAntiSpamSnapshot = r.antiSpam;
            renderAntiSpamLiveHudBannerClient(r.antiSpam);
            renderAntiSpamCockpitDomClient(r.antiSpam);
            scheduleAntiSpamPollClient(1000);
          }
          if (r && r.ok) {
            const topicNote = formatResolvedTopicToastSuffixClient(r);
            if (r.queued && r.job) {
              const etaSec = Math.max(1, Math.ceil((Number(r.job.waitMs) || 1150) / 1000));
              handleAfterTelegramSendClient(
                r,
                "⏳ Anti-Spam Schutz: „" + cleanTitle + "“ auf Warteschleifen-Pos. #" + (r.job.position || 1) + " (Zustellung in ~" + etaSec + "s)" + topicNote,
                { skipAutoAction: true }
              );
            } else if (isSubtitleOnly) {
              handleAfterTelegramSendClient(
                r,
                "💬 " + Number(r.subtitlesSentCount || 1) + " Untertitel-Datei(en) für „" + cleanTitle + "“ an " + destLabel + " gesendet" + topicNote + "!"
              );
            } else {
              const copyNote = r.copiedFromSourceGroup ? " (Auto-Copy)" : "";
              const coverNote = r.coverEmbedded ? " + 🖼️ Cover" : "";
              const subNote = Number(r.subtitlesSentCount || 0) > 0 ? (" + 💬 " + r.subtitlesSentCount + " UT") : "";
              handleAfterTelegramSendClient(
                r,
                "✅ „" + cleanTitle + "“ (" + quality + sizeSuffix + ") an " + destLabel + " gesendet" + copyNote + coverNote + subNote + topicNote + "!"
              );
            }
            if (
              !isSubtitleOnly &&
              metaObj.seriesId &&
              resolvedSeason !== undefined &&
              state.activeDetails &&
              state.activeDetails.typeCode === "s" &&
              String(state.activeDetails.id) === String(metaObj.seriesId) &&
              document.getElementById("seasonBox")
            ) {
              loadSeason(metaObj.seriesId, resolvedSeason, false, false);
            }
          } else {
            const formattedSendErr = typeof window.formatTelePortWorkerErrorClient === "function"
              ? window.formatTelePortWorkerErrorClient(r, r?.error || "Datei konnte nicht gesendet werden.")
              : (r?.error || "Datei konnte nicht gesendet werden.");
            showHudToast("⚠️ " + formattedSendErr);
          }
        } catch (err) {
          const st = Number(err?.httpStatus || 0);
          const waitSec = err?.retryAfterMs ? Math.max(1, Math.ceil(Number(err.retryAfterMs) / 1000)) : 0;
          const knownErrCode = typeof window.extractKnownWorkerErrorCodeClient === "function"
            ? window.extractKnownWorkerErrorCodeClient(err)
            : "";
          if (knownErrCode) {
            showHudToast("⚠️ " + window.formatTelePortWorkerErrorClient(err));
          } else if (st === 429 || st === 503 || err?.isRateLimitOrHtml) {
            showHudToast("⏳ Server kurzzeitig überlastet" + (waitSec ? (" – bitte in ~" + waitSec + "s erneut versuchen.") : " – bitte kurz warten und erneut versuchen."));
          } else {
            showHudToast("⚠️ Versand fehlgeschlagen: " + String(err?.message || "Verbindungsfehler zum Server."));
          }
        } finally {
          inFlightTelegramStreamKeys.delete(sendLockKey);
          setBusyState(false);
        }
      }

      function normalizeClientPartLabel(rawPart, rawFilename = "") {
        const pStr = String(rawPart || "").trim();
        if (!pStr && !rawFilename) return "";
        if (/^(?:RAR|ZIP|7Z|ISO|TAR|GZ)/i.test(pStr)) return pStr.toUpperCase();
        const m = pStr.match(/^(?:SPLIT|PART|TEIL|CD|DISC|DISK|DVD)[\\s._-]*0*([1-9]\\d?)$/i);
        if (m) return "CD " + parseInt(m[1], 10);
        if (!pStr && rawFilename) {
          const fnStr = String(rawFilename).trim();
          const fnArchPart = fnStr.match(/\\.part0*([1-9]\\d?)\\.rar$/i);
          if (fnArchPart) return "RAR-PART" + parseInt(fnArchPart[1], 10);
          const fn7zSplit = fnStr.match(/\\.(7z|zip|rar)\\.0*([1-9]\\d{0,2})$/i);
          if (fn7zSplit) return fn7zSplit[1].toUpperCase() + "-PART" + parseInt(fn7zSplit[2], 10);
          const fnR00 = fnStr.match(/\\.r0*(\\d{1,2})$/i);
          if (fnR00) return "RAR-PART" + (parseInt(fnR00[1], 10) + 2);
          const fnZ01 = fnStr.match(/\\.z0*([1-9]\\d?)$/i);
          if (fnZ01) return "ZIP-PART" + parseInt(fnZ01[1], 10);
          const fnSplit = fnStr.match(/-00([1-9])(?:\\.(?:mp4|mkv|avi|m4v|mk3d|flv|ts|mov|wmv))+$/i);
          if (fnSplit) return "CD " + parseInt(fnSplit[1], 10);
        }
        return pStr;
      }

      function extractClientPartNumber(partStr) {
        if (!partStr) return 0;
        const m = String(partStr).match(/(\\d+)/);
        return m ? parseInt(m[1], 10) : 0;
      }

      function cleanUserVisibleStreamTagsClient(rawTags = "") {
        if (!rawTags) return "";
        return String(rawTags)
          .split(/\\s*[·•|]\\s*/)
          .map(t => t.trim())
          .filter(t => t && !/^(?:SPLIT|PART|TEIL|CD|DISC|DISK|DVD)[\\s._-]*0*\\d+$/i.test(t) && !/^Originalfassung$/i.test(t))
          .filter((v, i, a) => a.indexOf(v) === i)
          .join(" · ");
      }

      function buildArchiveDownloadsSectionHtml(d, isAdminUser) {
        const rawList = Array.isArray(d?.downloads) ? d.downloads.filter(dl => dl && (dl.telegram_file_id || dl.file_id)) : [];
        const deduped = rawList.filter((dl, idx, arr) => {
          const fid = String(dl.telegram_file_id || dl.file_id || "");
          return fid && arr.findIndex(x => String(x.telegram_file_id || x.file_id || "") === fid) === idx;
        });
        if (deduped.length === 0) {
          window._activeModalArchiveDownloads = [];
          return "";
        }
        const rawDownloads = deduped.slice().sort((a, b) => {
          const sDiff = Number(a.season_number || 0) - Number(b.season_number || 0);
          if (sDiff !== 0) return sDiff;
          const eDiff = Number(a.episode_number || 0) - Number(b.episode_number || 0);
          if (eDiff !== 0) return eDiff;
          const pA = Number(a.part_number || extractClientPartNumber(normalizeClientPartLabel(a.part, a.file_name || a.raw_filename || "")) || 1);
          const pB = Number(b.part_number || extractClientPartNumber(normalizeClientPartLabel(b.part, b.file_name || b.raw_filename || "")) || 1);
          return pA - pB;
        });
        window._activeModalArchiveDownloads = rawDownloads;
        const totalBytes = rawDownloads.reduce((acc, dl) => acc + (Number(dl.file_size) || 0), 0);
        const totalSizeStr = formatFileSizeClient(totalBytes);
        const batchBtnHtml = rawDownloads.length >= 2
          ? ('<button type="button" class="btn-action-glass ui-inline" style="padding:4px 10px;font-size:11.5px;border-color:rgba(245,158,11,0.45);color:var(--text)" onclick="sendAllArchiveDownloadsToTelegram()" title="Alle ' + rawDownloads.length + ' Archiv-Teile geordnet nacheinander an dein gewähltes Ziel senden">' +
              uiIcoClient("box", "ui-ico-xs") + '<span>Alle ' + rawDownloads.length + ' Archiv-Teile senden</span>' +
            '</button>')
          : '';
        const archiveDeliveryBtnHtml = isTelePortV1TitleObjClient(d)
          ? ('<button type="button" class="ep-ghost-btn" onclick="toggleModalDeliveryConfigBoxClient(true)" title="Telegram-Versandziel für RAR-/Archiv-Downloads wählen">' + uiIcoClient("send", "ui-ico-xs") + '<span>Versandziel</span></button>')
          : '';
        return '<div style="margin-top:10px;font-variant-numeric:tabular-nums">' +
          '<div class="season-toolbar-row" style="margin-bottom:4px">' +
            '<div class="ui-inline" style="font-size:12px;font-weight:700;color:var(--muted)">' + uiIcoClient("box", "ui-ico-xs") + '<span>Archive &amp; Zusatz-Dateien (' + rawDownloads.length + (totalSizeStr ? ' · ' + esc(totalSizeStr) : '') + ')</span></div>' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' + archiveDeliveryBtnHtml + batchBtnHtml + '</div>' +
          '</div>' +
          '<div class="stream-flat-list">' +
            rawDownloads.map((dl, idx) => {
              const fid = dl.telegram_file_id || dl.file_id || "";
              const sizeLabel = formatFileSizeClient(dl.file_size);
              const fnLabel = dl.file_name || dl.raw_filename || "Archiv-Download";
              const codecLabel = dl.codec || (/\\.(?:zip|z\\d{2}|zip\\.\\d{3})$/i.test(fnLabel) ? "ZIP" : /\\.7z(?:\\.\\d{3})?$/i.test(fnLabel) ? "7Z" : /\\.iso$/i.test(fnLabel) ? "ISO" : /\\.(?:tar|gz)$/i.test(fnLabel) ? "TAR" : "RAR");
              const partLabel = normalizeClientPartLabel(dl.part, fnLabel);
              const partNum = Number(dl.part_number || extractClientPartNumber(partLabel) || 0);
              const hasSeEp = Number.isFinite(Number(dl.season_number)) && Number.isFinite(Number(dl.episode_number)) && Number(dl.episode_number) > 0;
              const seEpCode = hasSeEp ? ('S' + String(dl.season_number).padStart(2, '0') + 'E' + String(dl.episode_number).padStart(2, '0')) : '';
              const btnCaption = (rawDownloads.length > 1 && partNum > 0)
                ? ('▶ Teil ' + partNum)
                : (rawDownloads.length > 1 ? ('▶ Teil ' + (idx + 1)) : '▶ Archiv');
              const streamTitle = (d?.title || 'Download') + (seEpCode ? (' ' + seEpCode) : '') + (partLabel ? (' (' + partLabel + ')') : '');
              const metaItems = [
                '<span class="stream-flat-lead">' + esc(codecLabel) + '</span>',
                seEpCode ? ('<span>' + esc(seEpCode) + '</span>') : '',
                partLabel ? ('<span>' + esc(partLabel) + '</span>') : '',
                sizeLabel ? ('<span>' + esc(sizeLabel) + '</span>') : ''
              ].filter(Boolean).join('<span class="stream-flat-sep" aria-hidden="true">·</span>');
              return '<div class="ep-row stream-flat-row">' +
                '<div class="ep-row-top">' +
                  '<div class="stream-row-main-col">' +
                    '<div class="stream-flat-meta-line">' + metaItems + '</div>' +
                    '<div class="stream-raw-filename" title="' + esc(fnLabel) + '">' + esc(fnLabel) + '</div>' +
                  '</div>' +
                  '<div class="stream-row-actions">' +
                    '<button type="button" class="btn-stream-clean prerelease ui-inline" data-archive="1" data-type="' + (d?.typeCode === "s" || (Array.isArray(d?.seasons) && d.seasons.length > 0) ? "s" : "m") + '" data-tmdb-id="' + Number(d?.id || 0) + '"' + (hasSeEp ? (' data-sid="' + Number(d?.id || 0) + '" data-sn="' + Number(dl.season_number) + '" data-en="' + Number(dl.episode_number) + '"') : '') + ' data-fid="' + esc(fid) + '" data-title="' + esc(streamTitle) + '" data-qual="' + esc(codecLabel) + '" data-size="' + esc(sizeLabel) + '" data-tags="Archiv-Download" onclick="requestTelegramStreamFromBtn(this)">' + esc(btnCaption) + '</button>' +
                  '</div>' +
                '</div>' +
              '</div>';
            }).join("") +
          '</div>' +
        '</div>';
      }

      let telegramBatchSendInFlight = false;

      async function sendStreamBatchClient(itemsPayload, prefs, batchLabel = "Batch-Versand") {
        if (!Array.isArray(itemsPayload) || itemsPayload.length === 0) {
          return { ok: false, sentCount: 0, queuedCount: 0, failedCount: 0, batchApiCalls: 0, lastSentRes: null, deliveredIndices: [] };
        }
        if (telegramBatchSendInFlight) {
          showHudToast("⏳ Ein Batch-Versand läuft bereits...");
          return { ok: false, alreadyInFlight: true, error: "Batch-Versand läuft bereits.", sentCount: 0, queuedCount: 0, failedCount: 0, batchApiCalls: 0, lastSentRes: null, deliveredIndices: [] };
        }
        telegramBatchSendInFlight = true;
        let sentCount = 0;
        let queuedCount = 0;
        let failedCount = 0;
        let batchApiCalls = 0;
        let lastSentRes = null;
        let methodUsed = "";
        const deliveredIndices = [];
        try {
          const CHUNK_SIZE = 100;
          for (let offset = 0; offset < itemsPayload.length; offset += CHUNK_SIZE) {
            const chunk = itemsPayload.slice(offset, offset + CHUNK_SIZE);
            const totalChunks = Math.ceil(itemsPayload.length / CHUNK_SIZE);
            const chunkNum = Math.floor(offset / CHUNK_SIZE) + 1;
            setBusyState(true, "⚡ Batch-Versand (" + chunk.length + " Dateien" + (totalChunks > 1 ? (" · Paket " + chunkNum + "/" + totalChunks) : "") + "): " + batchLabel + "...");
            const r = await apiFetchJson(API_BASE + "/stream-batch", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chatId,
                batchLabel,
                items: chunk,
                typeCode: state.activeDetails?.typeCode || chunk[0]?.typeCode || "",
                tmdbId: state.activeDetails?.id || chunk[0]?.tmdbId || null,
                seriesTitle: (state.activeDetails?.typeCode === "s" || chunk[0]?.typeCode === "s") ? String(state.activeDetails?.title || "").trim() : "",
                targetMode: prefs.targetMode || "dm",
                targetGroupChatId: prefs.targetGroupChatId || "",
                targetTopicId: prefs.targetTopicId || "",
                topicRoutingMode: prefs.topicRoutingMode || "off",
                sourceBridgeChatId: prefs.sourceBridgeChatId || "",
                customBotToken: prefs.customBotToken || "",
                customBotUsername: prefs.customBotUsername || ""
              })
            });
            if (r && r.antiSpam) {
              clientAntiSpamSnapshot = r.antiSpam;
              renderAntiSpamLiveHudBannerClient(r.antiSpam);
            }
            if (r && r.ok) {
              sentCount += Number(r.sentCount || 0);
              queuedCount += Number(r.queuedCount || 0);
              failedCount += Number(r.failedCount || 0);
              batchApiCalls += Number(r.batchApiCalls || 0);
              if (r.method) methodUsed = String(r.method);
              if (!lastSentRes || r.openMessageUrl) lastSentRes = r;
              if (Array.isArray(r.deliveredIndices)) {
                for (const localIdx of r.deliveredIndices) {
                  deliveredIndices.push(offset + Number(localIdx));
                }
              }
            } else {
              return { ok: false, fallbackNeeded: Boolean(r && r._httpStatus === 404), httpStatus: Number(r?._httpStatus || 0), error: r?.error || "Batch-Versand fehlgeschlagen", sentCount, queuedCount, failedCount, batchApiCalls, lastSentRes, deliveredIndices, methodUsed };
            }
          }
          return { ok: sentCount + queuedCount > 0, sentCount, queuedCount, failedCount, batchApiCalls, lastSentRes, deliveredIndices, methodUsed };
        } catch (err) {
          const st = Number(err?.httpStatus || 0);
          const waitSec = err?.retryAfterMs ? Math.max(1, Math.ceil(Number(err.retryAfterMs) / 1000)) : 0;
          const errText = (st === 429 || st === 503 || err?.isRateLimitOrHtml)
            ? ("Server kurzzeitig überlastet" + (waitSec ? (" – bitte in ~" + waitSec + "s erneut versuchen.") : " – bitte kurz warten."))
            : String(err?.message || "Verbindungsfehler beim Batch-Versand.");
          return {
            ok: false,
            fallbackNeeded: false,
            httpStatus: st,
            retryAfterMs: Number(err?.retryAfterMs || 0),
            error: errText,
            sentCount,
            queuedCount,
            failedCount,
            batchApiCalls,
            lastSentRes,
            deliveredIndices,
            methodUsed
          };
        } finally {
          telegramBatchSendInFlight = false;
        }
      }

      let bulkTelegramDeliveryInFlight = false;

      async function sendAllArchiveDownloadsToTelegram() {
        const v1ArchiveHit = isTelePortV1TitleObjClient(state.activeDetails);
        if (!isCurrentUserVip() && !v1ArchiveHit) {
          showHudToast("🔒 Exklusiv für VIP-Mitglieder verfügbar.");
          return;
        }
        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        ) {
          showHudToast("ℹ️ Archiv-Sammelversand erfordert eine aktive Server-Verbindung (offline / 0-Worker-Modus nicht verfügbar).");
          return;
        }
        if (bulkTelegramDeliveryInFlight || telegramBatchSendInFlight) {
          showHudToast("⏳ Ein Sammel-Versand läuft bereits...");
          return;
        }
        const d = state.activeDetails || {};
        const rawList = (Array.isArray(window._activeModalArchiveDownloads) && window._activeModalArchiveDownloads.length > 0)
          ? window._activeModalArchiveDownloads
          : (Array.isArray(d.downloads) ? d.downloads : []);
        const targetList = rawList.filter(dl => dl && (dl.telegram_file_id || dl.file_id));
        if (targetList.length === 0) {
          showHudToast("⚠️ Keine Archiv-Downloads zum Senden gefunden.");
          return;
        }
        const prefs = getDeliveryPreferencesClient();
        if (!validateDeliveryTargetBeforeSendClient(prefs)) return;
        bulkTelegramDeliveryInFlight = true;
        try {
          const isSeriesModal = d.typeCode === "s" || (Array.isArray(d.seasons) && d.seasons.length > 0);
          const batchItems = targetList.map((dl, i) => {
            const fid = dl.telegram_file_id || dl.file_id || "";
            const fnLabel = dl.file_name || dl.raw_filename || "Archiv-Download";
            const codecLabel = dl.codec || (/\\.(?:zip|z\\d{2}|zip\\.\\d{3})$/i.test(fnLabel) ? "ZIP" : /\\.7z(?:\\.\\d{3})?$/i.test(fnLabel) ? "7Z" : "RAR");
            const partLabel = normalizeClientPartLabel(dl.part, fnLabel) || ("Teil " + (i + 1));
            const hasSeEp = Number.isFinite(Number(dl.season_number)) && Number.isFinite(Number(dl.episode_number)) && Number(dl.episode_number) > 0;
            const seEpCode = hasSeEp ? (' S' + String(dl.season_number).padStart(2, '0') + 'E' + String(dl.episode_number).padStart(2, '0')) : '';
            return {
              fileId: fid,
              title: (d.title || "Archiv") + seEpCode + " (" + partLabel + ")",
              quality: codecLabel,
              fileSize: formatFileSizeClient(dl.file_size),
              tags: "📦 Archiv-Download",
              typeCode: isSeriesModal ? "s" : "m",
              tmdbId: d.id || null,
              posterUrl: d.poster || d.poster_path || "",
              backdropUrl: d.backdrop || d.backdrop_path || "",
              season: (dl.season_number !== undefined && dl.season_number !== null && dl.season_number !== "") ? Number(dl.season_number) : null,
              episode: (dl.episode_number !== undefined && dl.episode_number !== null && Number(dl.episode_number) > 0) ? Number(dl.episode_number) : null
            };
          });
          let sentCount = 0;
          let queuedCount = 0;
          let lastSentRes = null;
          let usedCopyMessages = false;
          let batchFatalError = "";
          const deliveredIndexSet = new Set();
          let needsSingleFallback = batchItems.length < 2;
          if (batchItems.length >= 2) {
            try {
              const bRes = await sendStreamBatchClient(batchItems, prefs, (d.title || "Archiv") + " (" + batchItems.length + " Teile)");
              if (bRes && bRes.alreadyInFlight) return;
              if (bRes) {
                sentCount += Number(bRes.sentCount || 0);
                queuedCount += Number(bRes.queuedCount || 0);
                if (bRes.lastSentRes) lastSentRes = bRes.lastSentRes;
                usedCopyMessages = Boolean(bRes.batchApiCalls > 0);
                for (const idx of (bRes.deliveredIndices || [])) deliveredIndexSet.add(Number(idx));
              }
              const bSt = Number(bRes?.httpStatus || 0);
              if (bRes && (bSt === 401 || bSt === 403)) {
                batchFatalError = bRes.error || "Sitzung abgelaufen oder keine Berechtigung.";
              } else if (bRes && bRes.fallbackNeeded) {
                needsSingleFallback = true;
              } else if (bRes && !bRes.ok && (bSt === 0 || bSt === 429 || bSt === 502 || bSt === 503 || bSt === 504)) {
                batchFatalError = bRes.error || "Server kurzzeitig überlastet oder nicht erreichbar.";
              } else if (!bRes || (!bRes.ok && sentCount + queuedCount === 0)) {
                batchFatalError = bRes?.error || "Archiv-Teile konnten nicht gesendet werden.";
              }
            } catch (e) {
              batchFatalError = String(e?.message || "Verbindungsfehler beim Batch-Versand.");
            }
          }
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (needsSingleFallback && !batchFatalError) {
            telegramBatchSendInFlight = true;
            try {
              for (let i = 0; i < batchItems.length; i++) {
                if (deliveredIndexSet.has(i)) continue;
                const item = batchItems[i];
                setBusyState(true, "📦 Sende Archiv " + (i + 1) + "/" + batchItems.length + ": " + item.title + "...");
                try {
                  const r = await apiFetchJson(API_BASE + "/stream", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      chatId,
                      ...item,
                      targetMode: prefs.targetMode || "dm",
                      targetGroupChatId: prefs.targetGroupChatId || "",
                      targetTopicId: prefs.targetTopicId || "",
                      topicRoutingMode: prefs.topicRoutingMode || "off",
                      sourceBridgeChatId: prefs.sourceBridgeChatId || "",
                      customBotToken: prefs.customBotToken || "",
                      customBotUsername: prefs.customBotUsername || ""
                    })
                  });
                  if (r && r.antiSpam) {
                    clientAntiSpamSnapshot = r.antiSpam;
                    renderAntiSpamLiveHudBannerClient(r.antiSpam);
                  }
                  if (r && (r._httpStatus === 401 || r._httpStatus === 403)) {
                    batchFatalError = r.error || "Sitzung abgelaufen oder keine Berechtigung.";
                    break;
                  }
                  if (r && r.ok) {
                    if (!lastSentRes || (!r.queued && r.openMessageUrl)) lastSentRes = r;
                    if (r.queued) queuedCount++;
                    else sentCount++;
                  }
                } catch (e) {}
              }
            } finally {
              telegramBatchSendInFlight = false;
            }
          }
          scheduleAntiSpamPollClient(950);
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (sentCount + queuedCount > 0) {
            const batchBadge = usedCopyMessages ? " ⚡ Batch-API" : "";
            const msg = queuedCount > 0
              ? ("⏳ " + sentCount + " sofort gesendet, " + queuedCount + " Archiv-Teil(e) in Warteschleife!" + batchBadge)
              : ("✅ Alle " + sentCount + "/" + targetList.length + " Archiv-Teile gesendet!" + batchBadge);
            handleAfterTelegramSendClient(lastSentRes, msg, { skipAutoAction: sentCount === 0 });
          } else {
            showHudToast("⚠️ Archiv-Teile konnten nicht gesendet werden.");
          }
        } finally {
          bulkTelegramDeliveryInFlight = false;
          setBusyState(false);
        }
      }

      function buildMovieStreamsReleaseSectionHtml(d, isAdminUser, canReportMedia) {
        const allRawFiles = Array.isArray(d.files) ? d.files.filter(f => f && f.telegram_file_id) : [];
        const isClientArchRow = (f) => Boolean(f.is_download_only || f.isArchive || f.type === "archive" || /\\.(?:rar|zip|7z|iso|tar|gz|r\\d{2}|z\\d{2})$|\\.(?:7z|zip|rar)\\.\\d{3}$/i.test(String(f.raw_filename || f.file_name || "")));
        const rawFiles = allRawFiles.filter(f => !isClientArchRow(f));
        const inlineArchiveFiles = allRawFiles.filter(f => isClientArchRow(f));
        const combinedDownloads = [
          ...(Array.isArray(d.downloads) ? d.downloads : []),
          ...inlineArchiveFiles
        ].filter((dl, idx, arr) => {
          const fid = String(dl?.telegram_file_id || dl?.file_id || "");
          if (!fid) return false;
          return arr.findIndex(x => String(x?.telegram_file_id || x?.file_id || "") === fid) === idx;
        });

        const normalizedFiles = rawFiles.map(f => {
          const isRarFile = String(f.codec || "").toUpperCase() === "RAR" || /^RAR/i.test(String(f.part || "")) || /\\.rar$/i.test(String(f.raw_filename || ""));
          const normPart = normalizeClientPartLabel(f.part, f.raw_filename || "");
          const partNum = extractClientPartNumber(normPart);
          const cleanTags = isRarFile ? "RAR-Archiv" : cleanUserVisibleStreamTagsClient(f.tags || f.versionLabel || f.version_label || "");
          return {
            ...f,
            _isRar: isRarFile,
            _normPart: normPart,
            _partNum: partNum,
            _cleanTags: cleanTags
          };
        });

        // Gruppiere mehrteilige Dateien desselben Releases (Qualität + Codec) in eine gemeinsame Release-Box
        const releaseBuckets = new Map();
        const orderedBlocks = [];

        for (const f of normalizedFiles) {
          if (f._normPart && f._partNum > 0) {
            const gKey = (f._isRar ? "RAR" : String(f.quality || "1080p").toUpperCase()) + "|" + String(f.codec || "x264").toUpperCase();
            if (!releaseBuckets.has(gKey)) {
              const bucket = { type: "multipart", key: gKey, files: [] };
              releaseBuckets.set(gKey, bucket);
              orderedBlocks.push(bucket);
            }
            releaseBuckets.get(gKey).files.push(f);
          } else {
            orderedBlocks.push({ type: "single", file: f });
          }
        }

        // Falls ein "multipart"-Bucket nur 1 einzige Datei hat, als normale Einzel-Zeile behandeln
        const finalBlocks = [];
        for (const blk of orderedBlocks) {
          if (blk.type === "multipart") {
            blk.files.sort((a, b) => (a._partNum - b._partNum) || String(a._normPart).localeCompare(String(b._normPart), "de", { numeric: true }));
            if (blk.files.length === 1) {
              finalBlocks.push({ type: "single", file: blk.files[0] });
            } else {
              finalBlocks.push(blk);
            }
          } else {
            finalBlocks.push(blk);
          }
        }

        const totalReleaseCount = finalBlocks.length;
        const archiveSectionHtml = combinedDownloads.length > 0
          ? buildArchiveDownloadsSectionHtml({ ...d, downloads: combinedDownloads }, isAdminUser)
          : "";

        if (totalReleaseCount === 0) {
          return '<div>' +
            archiveSectionHtml +
          '</div>';
        }

        const isV1MovieTitle = isTelePortV1TitleObjClient(d, "m", d?.id);
        const isSingleCleanRelease = totalReleaseCount === 1 && finalBlocks[0].type === "single" && combinedDownloads.length === 0;
        const v1QualityLoaderBtnHtml = isV1MovieTitle
          ? ('<button type="button" id="tpV1MovieLoadQualitiesBtn" class="ep-ghost-btn" aria-expanded="false" onclick="loadTelePortV1MovieQualitiesClient(' + Number(d.id || 0) + ',this)" title="Alle verfügbaren Auflösungen &amp; Verschlüsselungen (E2E vs. Passthrough) direkt abrufen">' + uiIcoClient("sliders", "ui-ico-xs") + '<span>Qualitäten laden / wechseln</span></button>')
          : '';
        const headerBarHtml = (isSingleCleanRelease && !isV1MovieTitle)
          ? ''
          : ('<div class="season-toolbar-row" style="margin-bottom:4px">' +
               '<div class="ui-inline" style="font-size:12px;font-weight:700;color:var(--muted)">' + uiIcoClient("film", "ui-ico-xs") + '<span>' + (isV1MovieTitle ? 'TelePort V1 Direkt-Stream' : (totalReleaseCount + ' ' + (totalReleaseCount === 1 ? 'Release' : 'Releases') + (rawFiles.length > totalReleaseCount ? (' · ' + rawFiles.length + ' Dateien') : ''))) + '</span></div>' +
               v1QualityLoaderBtnHtml +
             '</div>');

        return '<div>' +
          headerBarHtml +
          '<div class="stream-flat-list' + (isSingleCleanRelease ? ' is-single' : '') + '">' +
            finalBlocks.map((blk, blkIdx) => {
              const rowKey = "m_" + Number(d.id || 0) + "_" + blkIdx;
              const isDrawerOpen = typeof expandedStreamRowKey !== "undefined" && expandedStreamRowKey === rowKey;
              if (blk.type === "multipart") {
                const parts = blk.files;
                const first = parts[0];
                const isRar = first._isRar;
                const qual = isRar ? "RAR" : (first.quality || "1080p");
                const codec = first.codec || "x264";
                const tagsLabel = first._cleanTags || "";
                const totalBytes = parts.reduce((acc, item) => acc + (Number(item.file_size) || 0), 0);
                const totalSizeStr = formatFileSizeClient(totalBytes);
                const partWord = isRar ? "RAR-Teile" : "CDs";
                const rawFn = String(first.raw_filename || "").trim();
                const metaParts = [
                  '<span class="stream-flat-lead">' + esc(qual) + '</span>',
                  codec ? ('<span>' + esc(codec) + '</span>') : '',
                  '<span>' + parts.length + ' ' + partWord + '</span>',
                  totalSizeStr ? ('<span>' + esc(totalSizeStr) + '</span>') : '',
                  tagsLabel ? ('<span>' + esc(tagsLabel) + '</span>') : ''
                ].filter(Boolean).join('<span class="stream-flat-sep" aria-hidden="true">·</span>');

                return '<div class="ep-row stream-flat-row' + (isDrawerOpen ? ' is-drawer-open' : '') + '" data-stream-row-key="' + esc(rowKey) + '">' +
                  '<div class="ep-row-top">' +
                    '<div class="stream-row-main-col">' +
                      '<div class="stream-flat-meta-line">' + metaParts + '</div>' +
                      (rawFn ? ('<div class="stream-raw-filename" title="' + esc(rawFn) + '">' + esc(rawFn) + '</div>') : '') +
                    '</div>' +
                    '<div class="stream-row-actions">' +
                      '<button type="button" class="btn-stream-clean ui-inline' + (isRar ? ' prerelease' : '') + '" onclick="sendAllMoviePartsToTelegram(\\'' + escJs(blk.key) + '\\')" title="Alle ' + parts.length + ' ' + partWord + ' geordnet von 1 bis ' + parts.length + ' senden">▶ Alle ' + parts.length + '</button>' +
                      '<button type="button" class="stream-more-btn' + (isDrawerOpen ? ' is-open' : '') + '" onclick="toggleStreamRowDrawerClient(\\'' + escJs(rowKey) + '\\',this)" title="Einzelteile &amp; Datei-Optionen anzeigen" aria-label="Einzelteile und Datei-Optionen anzeigen" aria-expanded="' + (isDrawerOpen ? 'true' : 'false') + '">⋯ ' + parts.length + '</button>' +
                    '</div>' +
                  '</div>' +
                  '<div class="stream-row-drawer">' +
                    (rawFn ? ('<div class="stream-raw-filename-full">' + esc(rawFn) + '</div>') : '') +
                    '<div class="release-cd-grid">' +
                      parts.map(p => {
                        const pSize = formatFileSizeClient(p.file_size);
                        const pLabel = p._normPart || ("CD " + p._partNum);
                        const pSubs = Array.isArray(p.subtitles) ? p.subtitles : [];
                        const pRawFn = String(p.raw_filename || "").trim();
                        return '<div class="cd-part-chip-wrap">' +
                          '<button type="button" class="btn-cd-part" ' + (isRar ? 'data-archive="1" ' : '') + 'data-fid="' + esc(p.telegram_file_id) + '" data-title="' + esc(d.title + ' (' + pLabel + ')') + '" data-qual="' + esc(p.quality || '1080p') + '" data-size="' + esc(pSize) + '" data-tags="' + esc(tagsLabel) + '" onclick="requestTelegramStreamFromBtn(this)" title="' + esc(d.title + ' – ' + pLabel + (pSize ? ' (' + pSize + ')' : '') + (pRawFn ? (' · ' + pRawFn) : '')) + '">' +
                            '<span>▶ ' + esc(pLabel) + '</span>' +
                            (pSize ? '<span class="cd-size-sub">· ' + esc(pSize) + '</span>' : '') +
                            (pSubs.length > 0 ? '<span class="cd-size-sub">+UT</span>' : '') +
                          '</button>' +
                          (isAdminUser ? '<button type="button" class="ep-ghost-btn" data-type="m" data-tmdb-id="' + Number(d.id) + '" data-epname="' + esc(pLabel) + '" data-fid="' + esc(p.telegram_file_id) + '" data-ver="' + esc(tagsLabel || 'Originalfassung') + '" data-qual="' + esc(p.quality || '1080p') + '" data-raw="' + esc(pRawFn) + '" data-msg="' + esc(p.message_link || '') + '" onclick="openEpisodeCorrectionFromBtn(this)" title="' + esc(pLabel) + ' bearbeiten" aria-label="' + esc(pLabel) + ' bearbeiten">' + uiIcoClient("edit", "ui-ico-xs") + '</button>' : '') +
                        '</div>';
                      }).join("") +
                    '</div>' +
                    (canReportMedia ? (
                      '<div class="stream-drawer-actions-row">' +
                        '<button type="button" class="ep-ghost-btn" data-type="m" data-tmdb-id="' + Number(d.id) + '" data-fid="' + esc(first.telegram_file_id) + '" data-ver="' + esc(tagsLabel || 'Originalfassung') + '" onclick="openMediaReportFromBtn(this)" title="Fehler zu diesem Release melden">' + uiIcoClient("alert", "ui-ico-xs") + '<span>Problem melden</span></button>' +
                      '</div>'
                    ) : '') +
                  '</div>' +
                '</div>';
              }

              const f = blk.file;
              const sizeLabel = formatFileSizeClient(f.file_size);
              const isRarFile = f._isRar;
              const tagsLabel = f._cleanTags;
              const isPrereleaseTag = tagsLabel.includes("Vorabversion") || /\\b(?:HDTS|TeleSync|HDCAM|MicDub|LineDub|Screener|DVDScr)\\b/i.test(tagsLabel);
              const partLabel = f._normPart;
              const subsList = Array.isArray(f.subtitles) ? f.subtitles : [];
              const rawFn = String(f.raw_filename || "").trim();
              const isV1StreamBtn = Boolean(!isRarFile && isTelePortV1StreamFileClient(f, d));
              const deliveryTitle = isRarFile
                ? "RAR-Archiv an Telegram senden"
                : isV1StreamBtn
                  ? ("Direkt im integrierten TelePort-Player abspielen" + (subsList.length > 0 ? " + UT" : ""))
                  : (getActiveDeliveryButtonLabelClient() + (subsList.length > 0 ? " + UT" : ""));
              const streamBtnAttrs = isV1StreamBtn
                ? 'data-tpv1-direct-play="1"'
                : (isRarFile ? '' : ('data-dynamic-delivery-btn="1" data-compact-play="1" data-has-ut="' + (subsList.length > 0 ? '1' : '0') + '"'));
              const streamBtnLabel = isRarFile ? '▶ RAR' : (isV1StreamBtn ? '▶ Direkt abspielen' : '▶ Senden');
              const metaItems = [
                '<span class="stream-flat-lead">' + esc(isRarFile ? 'RAR' : (f.quality || '1080p')) + '</span>',
                f.codec ? ('<span>' + esc(f.codec) + (partLabel ? (' · ' + esc(partLabel)) : '') + '</span>') : '',
                sizeLabel ? ('<span>' + esc(sizeLabel) + '</span>') : '',
                tagsLabel ? ('<span>' + esc(tagsLabel) + '</span>') : '',
                subsList.length > 0 ? ('<span>+' + subsList.length + ' UT</span>') : ''
              ].filter(Boolean).join('<span class="stream-flat-sep" aria-hidden="true">·</span>');

              const hasSecondaryTools = Boolean(rawFn || subsList.length > 0 || isAdminUser || canReportMedia);
              return '<div class="ep-row stream-flat-row' + (isDrawerOpen ? ' is-drawer-open' : '') + '" data-stream-row-key="' + esc(rowKey) + '">' +
                '<div class="ep-row-top">' +
                  '<div class="stream-row-main-col">' +
                    '<div class="stream-flat-meta-line">' + metaItems + '</div>' +
                    (rawFn ? ('<div class="stream-raw-filename" title="' + esc(rawFn) + '">' + esc(rawFn) + '</div>') : '') +
                  '</div>' +
                  '<div class="stream-row-actions">' +
                    '<button type="button" class="btn-stream-clean ui-inline ' + (isRarFile || isPrereleaseTag ? 'prerelease' : '') + '" ' + (isRarFile ? 'data-archive="1" ' : '') + streamBtnAttrs + ' data-fid="' + esc(f.telegram_file_id) + '" data-title="' + esc(d.title + (partLabel ? ' (' + partLabel + ')' : '')) + '" data-qual="' + esc(f.quality || '1080p') + '" data-size="' + esc(sizeLabel) + '" data-tags="' + esc(tagsLabel) + '" onclick="requestTelegramStreamFromBtn(this)" title="' + esc(deliveryTitle) + '">' + streamBtnLabel + '</button>' +
                    (hasSecondaryTools ? ('<button type="button" class="stream-more-btn' + (isDrawerOpen ? ' is-open' : '') + '" onclick="toggleStreamRowDrawerClient(\\'' + escJs(rowKey) + '\\',this)" title="Datei-Details &amp; weitere Aktionen" aria-label="Datei-Details und weitere Aktionen" aria-expanded="' + (isDrawerOpen ? 'true' : 'false') + '">⋯</button>') : '') +
                  '</div>' +
                '</div>' +
                (hasSecondaryTools ? (
                  '<div class="stream-row-drawer">' +
                    (rawFn ? ('<div class="stream-raw-filename-full">' + esc(rawFn) + '</div>') : '') +
                    '<div class="stream-drawer-actions-row">' +
                      (subsList.length > 0 ? '<button type="button" class="ep-ghost-btn" data-fid="' + esc(f.telegram_file_id) + '" data-title="' + esc(d.title) + '" onclick="requestTelegramSubtitleOnlyFromBtn(this)" title="Nur die verknüpfte(n) Untertitel-Datei(en) einzeln senden">' + uiIcoClient("chat", "ui-ico-xs") + '<span>Nur Untertitel (' + subsList.length + ')</span></button>' : '') +
                      (isAdminUser ? '<button type="button" class="ep-ghost-btn admin-remap-btn" data-type="m" data-tmdb-id="' + Number(d.id) + '" data-fid="' + esc(f.telegram_file_id) + '" data-ver="' + esc(tagsLabel || 'Originalfassung') + '" data-qual="' + esc(f.quality || '1080p') + '" data-raw="' + esc(rawFn) + '" data-msg="' + esc(f.message_link || '') + '" onclick="openEpisodeCorrectionFromBtn(this)" title="Datei-Version ändern oder neu zuordnen">' + uiIcoClient("edit", "ui-ico-xs") + '<span>Datei zuordnen</span></button>' : '') +
                      (canReportMedia ? '<button type="button" class="ep-ghost-btn" data-type="m" data-tmdb-id="' + Number(d.id) + '" data-fid="' + esc(f.telegram_file_id) + '" data-ver="' + esc(tagsLabel || 'Originalfassung') + '" onclick="openMediaReportFromBtn(this)" title="Fehler zu dieser Datei melden">' + uiIcoClient("alert", "ui-ico-xs") + '<span>Problem melden</span></button>' : '') +
                    '</div>' +
                  '</div>'
                ) : '') +
              '</div>';
            }).join("") +
          '</div>' +
          (isV1MovieTitle ? '<div id="tpV1MovieQualitiesMount" style="margin-top:8px"></div>' : '') +
          archiveSectionHtml +
        '</div>';
      }

      window._tpV1MovieSourcesCache = window._tpV1MovieSourcesCache || null;
      let tpV1MovieQualitiesReqSeq = 0;

      function closeTelePortV1MovieQualitiesClient(restoreFocus = true) {
        tpV1MovieQualitiesReqSeq++;
        const mount = document.getElementById("tpV1MovieQualitiesMount");
        const focusWasInMount = Boolean(
          mount &&
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          mount.contains(currentSpatialEl)
        );
        if (mount) {
          tpClearElClient(mount);
          mount.dataset.loadedTmdbId = "";
        }
        const loadBtn = document.getElementById("tpV1MovieLoadQualitiesBtn");
        if (loadBtn) loadBtn.setAttribute("aria-expanded", "false");
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (restoreFocus && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          if (loadBtn) jumpSpatialFocus(loadBtn, false, "up");
        } else if (focusWasInMount) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }
      window.closeTelePortV1MovieQualitiesClient = closeTelePortV1MovieQualitiesClient;

      async function loadTelePortV1MovieQualitiesClient(tmdbId, btnEl) {
        const mount = document.getElementById("tpV1MovieQualitiesMount");
        if (!mount || !tmdbId) return;
        const numId = Number(tmdbId);
        if (mount.dataset.loadedTmdbId === String(numId) && mount.firstElementChild) {
          closeTelePortV1MovieQualitiesClient(true);
          return;
        }
        const reqSeq = ++tpV1MovieQualitiesReqSeq;
        const renderV1MovieQualitiesList = (sourcesList) => {
          const rowsHtml = sourcesList.map((src, idx) => {
            const resLbl = String(src.resolution || "1080p").trim() || "1080p";
            const isEnc = src.stream_enc === "aes-256-ctr";
            const encBadgeHtml = isEnc
              ? '<span class="tp-overlay-badge is-ok" style="padding:1px 7px;font-size:10.5px">E2E (aes-256-ctr)</span>'
              : '<span class="stream-meta-pill" style="font-size:10.5px">Passthrough</span>';
            const codecLbl = String(src.codec || "").trim();
            const hdrLbl = String(src.hdr || "").trim();
            const langLbl = Array.isArray(src.languages) && src.languages.length > 0 ? src.languages.join(", ").toUpperCase() : "";
            const sizeLbl = formatFileSizeClient(src.total_size || 0);
            const chunkCnt = Array.isArray(src.chunks) ? src.chunks.length : 0;
            const metaParts = [
              '<span class="stream-flat-lead">' + esc(resLbl) + '</span>',
              encBadgeHtml,
              codecLbl ? ('<span>' + esc(codecLbl) + '</span>') : '',
              hdrLbl ? ('<span>' + esc(hdrLbl) + '</span>') : '',
              langLbl ? ('<span>' + esc(langLbl) + '</span>') : '',
              sizeLbl ? ('<span>' + esc(sizeLbl) + '</span>') : '',
              chunkCnt > 1 ? ('<span>' + chunkCnt + ' Chunks</span>') : ''
            ].filter(Boolean).join('<span class="stream-flat-sep" aria-hidden="true">·</span>');
            return '<div class="ep-row stream-flat-row">' +
              '<div class="ep-row-top">' +
                '<div class="stream-row-main-col">' +
                  '<div class="stream-flat-meta-line">' + metaParts + '</div>' +
                '</div>' +
                '<div class="stream-row-actions">' +
                  '<button type="button" class="btn-stream-clean ui-inline" data-tpv1-direct-play="1" onclick="playTelePortV1MovieQualityClient(' + numId + ',' + idx + ')" title="Diese Auflösung direkt im integrierten TelePort-Player abspielen">▶ Direkt abspielen</button>' +
                '</div>' +
              '</div>' +
            '</div>';
          }).join("");
          mount.dataset.loadedTmdbId = String(numId);
          tpMountSafeTemplateClient(mount, '<div class="tp-v1-inline-card is-accent">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:7px">' +
                '<span class="ui-inline" style="font-size:12px;font-weight:800;color:var(--accent-primary,#38bdf8)">' + uiIcoClient("sliders", "ui-ico-xs") + '<span>Verfügbare TelePort V1-Qualitäten (' + sourcesList.length + ')</span></span>' +
                '<button type="button" class="ep-ghost-btn" onclick="closeTelePortV1MovieQualitiesClient(true)" title="Qualitätsliste ausblenden" aria-label="Qualitätsliste ausblenden">✕ Ausblenden</button>' +
              '</div>' +
              '<div class="stream-flat-list">' + rowsHtml + '</div>' +
            '</div>');
          const loadBtn = document.getElementById("tpV1MovieLoadQualitiesBtn");
          if (loadBtn) loadBtn.setAttribute("aria-expanded", "true");
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
            const firstPlayBtn = mount.querySelector(".btn-stream-clean, button:not(:disabled)");
            if (firstPlayBtn) jumpSpatialFocus(firstPlayBtn, true, "down");
          }
        };

        const cachedV1 = window._tpV1MovieSourcesCache;
        if (cachedV1 && Number(cachedV1.tmdbId) === numId && Array.isArray(cachedV1.sources) && cachedV1.sources.length > 0 && (Date.now() - Number(cachedV1.ts || 0)) < 300000) {
          renderV1MovieQualitiesList(cachedV1.sources);
          return;
        }

        const origBtnNodes = btnEl ? Array.from(btnEl.childNodes, (n) => n.cloneNode(true)) : null;
        if (btnEl) {
          btnEl.disabled = true;
          tpMountSafeTemplateClient(btnEl, '<span>⏳ Lade Qualitäten...</span>');
        }
        mount.dataset.loadedTmdbId = "";
        tpMountSafeTemplateClient(mount, '<div class="tp-v1-inline-card is-accent" style="font-size:12px;color:var(--muted);padding:8px 10px">⏳ Entschlüssele verfügbare TelePort V1-Quellen...</div>');
        try {
          const v1Res = await resolveTelePortV1PlaySourcesClient("m", numId, 0, 0, {});
          if (reqSeq !== tpV1MovieQualitiesReqSeq) return;
          if (!state.activeDetails || Number(state.activeDetails.id) !== numId || state.activeDetails.typeCode === "s") return;
          const liveMount = document.getElementById("tpV1MovieQualitiesMount");
          if (!liveMount || liveMount !== mount) return;
          if (!v1Res || v1Res.ok === false) {
            throw new Error(String(v1Res?.error || "Quellen konnten nicht geladen werden (Katalog-Schlüssel fehlt oder nicht angemeldet)."));
          }
          const sourcesList =
            (Array.isArray(v1Res?.selection?.ordered) && v1Res.selection.ordered.length > 0)
              ? v1Res.selection.ordered.slice()
              : (Array.isArray(v1Res?.manifest?.sources) && v1Res.manifest.sources.length > 0)
                ? v1Res.manifest.sources.slice()
                : (Array.isArray(v1Res?.sources) && v1Res.sources.length > 0)
                  ? v1Res.sources.slice()
                  : [];
          if (sourcesList.length === 0) {
            tpMountSafeTemplateClient(mount, '<div style="font-size:12px;color:var(--text);padding:8px 10px;border-radius:8px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.4)">⚠️ Keine einzelnen V1-Quellen für diesen Film hinterlegt.</div>');
            return;
          }
          window._tpV1MovieSourcesCache = { tmdbId: numId, ts: Date.now(), v1Res, sources: sourcesList };
          renderV1MovieQualitiesList(sourcesList);
        } catch (err) {
          if (reqSeq !== tpV1MovieQualitiesReqSeq) return;
          if (!state.activeDetails || Number(state.activeDetails.id) !== numId || state.activeDetails.typeCode === "s") return;
          tpMountSafeTemplateClient(mount, '<div style="font-size:12px;color:var(--text);padding:8px 10px;border-radius:8px;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.4)">⚠️ ' + esc(String(err?.message || err || "Qualitäten konnten nicht geladen werden.")) + '</div>');
        } finally {
          if (btnEl && btnEl.isConnected) {
            btnEl.disabled = false;
            if (origBtnNodes && origBtnNodes.length > 0) {
              tpClearElClient(btnEl);
              origBtnNodes.forEach((n) => btnEl.appendChild(n));
            } else {
              tpMountSafeTemplateClient(btnEl, uiIcoClient("sliders", "ui-ico-xs") + '<span>Qualitäten laden / wechseln</span>');
            }
          }
        }
      }
      window.loadTelePortV1MovieQualitiesClient = loadTelePortV1MovieQualitiesClient;

      async function playTelePortV1MovieQualityClient(tmdbId, srcIdx) {
        const cache = window._tpV1MovieSourcesCache;
        if (!cache || Number(cache.tmdbId) !== Number(tmdbId) || !Array.isArray(cache.sources) || !cache.sources[srcIdx]) {
          showHudToast("⚠️ Quelle nicht mehr im Cache – bitte Qualitäten erneut laden.");
          return;
        }
        const chosen = cache.sources[srcIdx];
        const qLockKey = "tpv1q::" + Number(tmdbId) + "::" + String(chosen.source_id || srcIdx);
        if (inFlightTelegramStreamKeys.has(qLockKey)) {
          showHudToast("⏳ Stream wird bereits gestartet...");
          return;
        }
        inFlightTelegramStreamKeys.add(qLockKey);
        try {
          const titleStr = String(state.activeDetails?.title || "Stream");
          const v1Payload = {
            ...(cache.v1Res || {}),
            tmdb_id: Number(tmdbId),
            media_id: String(cache.v1Res?.media_id || ("m_" + Number(tmdbId))),
            selection: {
              ...((cache.v1Res && cache.v1Res.selection) || {}),
              preferred: chosen,
              ordered: cache.sources
            }
          };
          window.__lastResolvedTelePortV1Source = chosen;
          if (typeof window.onTelePortV1SourceSelected === "function") {
            window.onTelePortV1SourceSelected(v1Payload);
            return;
          }
          const handled = await startTelePortV1DecryptedStreamClient(v1Payload, {
            title: titleStr,
            typeCode: "m",
            tmdbId: Number(tmdbId),
            season: 0,
            episode: 0,
            preferredSourceId: chosen.source_id
          });
          if (!handled) {
            showHudToast("⚠️ Direkt-Wiedergabe konnte für diese Qualität nicht gestartet werden.");
          }
        } finally {
          inFlightTelegramStreamKeys.delete(qLockKey);
        }
      }
      window.playTelePortV1MovieQualityClient = playTelePortV1MovieQualityClient;

      // Mehrteilige Filme (z.B. CD 1 bis CD 5) strikt aufsteigend (1 -> 2 -> 3 -> 4 -> 5) an das gewählte Ziel senden
      async function sendAllMoviePartsToTelegram(releaseGroupKey = "") {
        const v1PartsHit = isTelePortV1TitleObjClient(state.activeDetails, "m", state.activeDetails?.id);
        if (!isCurrentUserVip() && !v1PartsHit) {
          showHudToast("🔒 Exklusiv für VIP-Mitglieder verfügbar.");
          return;
        }
        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        ) {
          showHudToast("ℹ️ Sammelversand erfordert eine aktive Server-Verbindung (offline / 0-Worker-Modus nicht verfügbar).");
          return;
        }
        if (bulkTelegramDeliveryInFlight || telegramBatchSendInFlight) {
          showHudToast("⏳ Ein Sammel-Versand läuft bereits...");
          return;
        }
        const d = state.activeDetails;
        if (!d || !Array.isArray(d.files)) return;
        const prefs = getDeliveryPreferencesClient();
        if (!validateDeliveryTargetBeforeSendClient(prefs)) return;
        const isSendableMovieFile = (f) => Boolean(
          f &&
          f.telegram_file_id &&
          !f._isTelePortV1Synthetic &&
          !String(f.telegram_file_id).startsWith("tpv1:")
        );
        const partFiles = d.files
          .filter(f => {
            if (!isSendableMovieFile(f)) return false;
            const normP = normalizeClientPartLabel(f.part, f.raw_filename || "");
            if (!normP) return false;
            if (releaseGroupKey) {
              const isRar = String(f.codec || "").toUpperCase() === "RAR" || /^RAR/i.test(normP) || /\\.rar$/i.test(String(f.raw_filename || ""));
              const gKey = (isRar ? "RAR" : String(f.quality || "1080p").toUpperCase()) + "|" + String(f.codec || "x264").toUpperCase();
              return gKey === releaseGroupKey;
            }
            return true;
          })
          .map(f => ({
            ...f,
            _normPart: normalizeClientPartLabel(f.part, f.raw_filename || ""),
            _partNum: extractClientPartNumber(normalizeClientPartLabel(f.part, f.raw_filename || ""))
          }))
          .sort((a, b) => (a._partNum - b._partNum) || String(a._normPart).localeCompare(String(b._normPart), "de", { numeric: true }));
        const targetList = partFiles.length >= 2 ? partFiles : d.files.filter(isSendableMovieFile);
        if (targetList.length === 0) {
          showHudToast("⚠️ Keine per Telegram-Bot versendbaren Film-Dateien gefunden.");
          return;
        }

        bulkTelegramDeliveryInFlight = true;
        try {
          const batchItems = targetList.map((f, i) => {
            const cleanPartStr = f._normPart || normalizeClientPartLabel(f.part, f.raw_filename || "") || ("CD " + (i + 1));
            return {
              fileId: f.telegram_file_id,
              title: d.title + " (" + cleanPartStr + ")",
              quality: f.quality || "1080p",
              fileSize: formatFileSizeClient(f.file_size),
              tags: cleanUserVisibleStreamTagsClient(f.tags || ""),
              typeCode: "m",
              tmdbId: d.id || null,
              posterUrl: d.poster || d.poster_path || "",
              backdropUrl: d.backdrop || d.backdrop_path || ""
            };
          });

          let sentCount = 0;
          let queuedCount = 0;
          let lastSentRes = null;
          let usedCopyMessages = false;
          let batchFatalError = "";
          const deliveredIndexSet = new Set();
          let needsSingleFallback = batchItems.length < 2;
          if (batchItems.length >= 2) {
            try {
              const bRes = await sendStreamBatchClient(batchItems, prefs, d.title + " (" + batchItems.length + " Teile)");
              if (bRes && bRes.alreadyInFlight) return;
              if (bRes) {
                sentCount += Number(bRes.sentCount || 0);
                queuedCount += Number(bRes.queuedCount || 0);
                if (bRes.lastSentRes) lastSentRes = bRes.lastSentRes;
                usedCopyMessages = Boolean(bRes.batchApiCalls > 0);
                for (const idx of (bRes.deliveredIndices || [])) deliveredIndexSet.add(Number(idx));
              }
              const bSt = Number(bRes?.httpStatus || 0);
              if (bRes && (bSt === 401 || bSt === 403)) {
                batchFatalError = bRes.error || "Sitzung abgelaufen oder keine Berechtigung.";
              } else if (bRes && bRes.fallbackNeeded) {
                needsSingleFallback = true;
              } else if (bRes && !bRes.ok && (bSt === 0 || bSt === 429 || bSt === 502 || bSt === 503 || bSt === 504)) {
                batchFatalError = bRes.error || "Server kurzzeitig überlastet oder nicht erreichbar.";
              } else if (!bRes || (!bRes.ok && sentCount + queuedCount === 0)) {
                batchFatalError = bRes?.error || "Teile konnten nicht gesendet werden.";
              }
            } catch (e) {
              batchFatalError = String(e?.message || "Verbindungsfehler beim Batch-Versand.");
            }
          }
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (needsSingleFallback && !batchFatalError) {
            telegramBatchSendInFlight = true;
            try {
              for (let i = 0; i < batchItems.length; i++) {
                if (deliveredIndexSet.has(i)) continue;
                const item = batchItems[i];
                setBusyState(true, "📦 Sende Teil " + (i + 1) + "/" + batchItems.length + ": " + item.title + "...");
                try {
                  const r = await apiFetchJson(API_BASE + "/stream", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      chatId,
                      ...item,
                      targetMode: prefs.targetMode || "dm",
                      targetGroupChatId: prefs.targetGroupChatId || "",
                      targetTopicId: prefs.targetTopicId || "",
                      topicRoutingMode: prefs.topicRoutingMode || "off",
                      sourceBridgeChatId: prefs.sourceBridgeChatId || "",
                      customBotToken: prefs.customBotToken || "",
                      customBotUsername: prefs.customBotUsername || ""
                    })
                  });
                  if (r && r.antiSpam) {
                    clientAntiSpamSnapshot = r.antiSpam;
                    renderAntiSpamLiveHudBannerClient(r.antiSpam);
                  }
                  if (r && (r._httpStatus === 401 || r._httpStatus === 403)) {
                    batchFatalError = r.error || "Sitzung abgelaufen oder keine Berechtigung.";
                    break;
                  }
                  if (r && r.ok) {
                    if (!lastSentRes || (!r.queued && r.openMessageUrl)) lastSentRes = r;
                    if (r.queued) queuedCount++;
                    else sentCount++;
                  }
                } catch (e) {}
              }
            } finally {
              telegramBatchSendInFlight = false;
            }
          }
          scheduleAntiSpamPollClient(950);
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (sentCount + queuedCount > 0) {
            const batchBadge = usedCopyMessages ? " ⚡ Batch-API" : "";
            const msg = queuedCount > 0
              ? ("⏳ " + sentCount + " sofort gesendet, " + queuedCount + " CD(s) in Warteschleife!" + batchBadge)
              : ("✅ Alle " + sentCount + "/" + targetList.length + " CDs gesendet!" + batchBadge);
            handleAfterTelegramSendClient(lastSentRes, msg, { skipAutoAction: sentCount === 0 });
          } else {
            showHudToast("⚠️ Teile konnten nicht gesendet werden.");
          }
        } finally {
          bulkTelegramDeliveryInFlight = false;
          setBusyState(false);
        }
      }

      // Optimierung #14: Ganze Staffel für VIPs nacheinander an das gewählte Ziel senden
      let activeSeasonCacheEpisodes = [];
      let activeSeasonCacheSeriesId = null;
      let activeSeasonCacheSeason = null;
      const selectedEpisodeVersionMap = {};
      const selectedSeasonPreferredProfileMap = {}; // pro seriesId_seasonNum: 'auto' oder spezifisches Profil
      const seasonOptionsOpenMap = {};
      let expandedStreamRowKey = "";

      function resetDetailStreamDrawersStateClient() {
        expandedStreamRowKey = "";
      }

      function toggleStreamRowDrawerClient(rowKey, btnEl) {
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
        const cleanKey = String(rowKey || "").trim();
        if (!cleanKey) return;
        const nextOpen = expandedStreamRowKey !== cleanKey;
        expandedStreamRowKey = nextOpen ? cleanKey : "";
        let openedRowEl = null;
        document.querySelectorAll(".ep-row[data-stream-row-key]").forEach(row => {
          const isMatch = nextOpen && row.getAttribute("data-stream-row-key") === cleanKey;
          row.classList.toggle("is-drawer-open", isMatch);
          if (isMatch) openedRowEl = row;
          const mBtn = row.querySelector(".stream-more-btn");
          if (mBtn) {
            mBtn.classList.toggle("is-open", isMatch);
            mBtn.setAttribute("aria-expanded", isMatch ? "true" : "false");
          }
        });
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const spatialWasInAnyDrawer = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          currentSpatialEl.closest &&
          currentSpatialEl.closest(".stream-row-drawer")
        );
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          if (nextOpen && openedRowEl) {
            const drawerTarget =
              openedRowEl.querySelector(".stream-row-drawer .delivery-pill-btn.active, .stream-row-drawer .season-tab-btn.active, .stream-row-drawer .btn-cd-part, .stream-row-drawer .btn.blue") ||
              openedRowEl.querySelector(".stream-row-drawer button:not(:disabled), .stream-row-drawer a.btn");
            if (drawerTarget) jumpSpatialFocus(drawerTarget, true, "down");
          } else if (!nextOpen && btnEl) {
            jumpSpatialFocus(btnEl, false, "up");
          }
        } else if (!nextOpen && spatialWasInAnyDrawer) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      function toggleSeasonOptionsDrawerClient(seriesId, seasonNum) {
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
        const sKey = seriesId + "_" + seasonNum;
        const nextOpen = !seasonOptionsOpenMap[sKey];
        seasonOptionsOpenMap[sKey] = nextOpen;
        const drawerEl = document.getElementById("seasonOptionsDrawerEl");
        const btnEl = document.getElementById("seasonOptionsToggleBtn");
        const spatialWasInDrawer = Boolean(
          drawerEl &&
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          drawerEl.contains(currentSpatialEl)
        );
        if (drawerEl) drawerEl.classList.toggle("is-open", nextOpen);
        if (btnEl) {
          btnEl.classList.toggle("is-open", nextOpen);
          btnEl.setAttribute("aria-expanded", nextOpen ? "true" : "false");
          const caretEl = btnEl.querySelector(".season-options-caret");
          if (caretEl) caretEl.textContent = nextOpen ? "▴" : "▾";
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          if (nextOpen && drawerEl) {
            const firstOpt =
              drawerEl.querySelector(".delivery-pill-btn.active, .btn-stream-clean.active, .btn.active, .btn.blue") ||
              drawerEl.querySelector("button:not(:disabled), input:not(:disabled), select:not(:disabled)");
            if (firstOpt) jumpSpatialFocus(firstOpt, true, "down");
          } else if (!nextOpen && btnEl) {
            jumpSpatialFocus(btnEl, false, "up");
          }
        } else if (!nextOpen && spatialWasInDrawer) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      function selectEpisodeVersion(seriesId, seasonNum, epNumber, versionIdx) {
        const key = seriesId + "_" + seasonNum + "_" + epNumber;
        selectedEpisodeVersionMap[key] = Number(versionIdx) || 0;
        expandedStreamRowKey = "s_" + key;
        loadSeason(seriesId, seasonNum, false, false);
      }

      function selectSeasonPreferredProfileClient(seriesId, seasonNum, profileKey) {
        const sKey = seriesId + "_" + seasonNum;
        selectedSeasonPreferredProfileMap[sKey] = String(profileKey || "auto");
        seasonOptionsOpenMap[sKey] = true;
        Object.keys(selectedEpisodeVersionMap).forEach(k => {
          if (k.startsWith(sKey + "_")) delete selectedEpisodeVersionMap[k];
        });
        loadSeason(seriesId, seasonNum, false, false);
      }

      async function sendWholeSeasonToTelegram(seriesId, seasonNum) {
        const v1SeasonActionHit = isTelePortV1TitleObjClient(state.activeDetails, "s", seriesId || state.activeDetails?.id);
        if (!isCurrentUserVip() && !v1SeasonActionHit) {
          showHudToast("🔒 Exklusiv für VIP-Mitglieder verfügbar.");
          return;
        }
        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        ) {
          showHudToast("ℹ️ Staffel-Sammelversand erfordert eine aktive Server-Verbindung (offline / 0-Worker-Modus nicht verfügbar).");
          return;
        }
        if (bulkTelegramDeliveryInFlight || telegramBatchSendInFlight) {
          showHudToast("⏳ Ein Sammel-Versand läuft bereits...");
          return;
        }
        const prefs = getDeliveryPreferencesClient();
        if (!validateDeliveryTargetBeforeSendClient(prefs)) return;
        const isSeasonCacheMatching = Number(activeSeasonCacheSeriesId) === Number(seriesId) && (activeSeasonCacheSeason === null || Number(activeSeasonCacheSeason) === Number(seasonNum));
        const episodesWithStreams = isSeasonCacheMatching
          ? (activeSeasonCacheEpisodes || []).filter(ep => Array.isArray(ep.files) && ep.files.length > 0)
          : [];
        if (episodesWithStreams.length === 0) {
          showHudToast("⚠️ Keine Episoden-Streams in dieser Staffel hinterlegt.");
          return;
        }
        bulkTelegramDeliveryInFlight = true;
        let shouldReloadSeason = false;
        try {
          const seriesTitle = state.activeDetails?.title || "Serie";
          const sSummaryPrefix = Number(seasonNum) === 0 ? "Specials" : ("Staffel " + seasonNum);
          const batchEntries = [];
          for (let i = 0; i < episodesWithStreams.length; i++) {
            const ep = episodesWithStreams[i];
            const bestFile = ep._resolvedActiveFile || (Array.isArray(ep.versions) && ep.versions[0]) || (Array.isArray(ep.files) && ep.files[0]);
            const targetFileId = bestFile?.telegram_file_id || bestFile?.file_id;
            const isSyntheticOrArchive = Boolean(
              !bestFile ||
              !targetFileId ||
              bestFile._isTelePortV1Synthetic ||
              String(targetFileId).startsWith("tpv1:") ||
              String(bestFile.codec || "").toUpperCase() === "RAR" ||
              /\\.rar$/i.test(String(bestFile.raw_filename || ""))
            );
            if (isSyntheticOrArchive) continue;
            const epCode = "S" + String(seasonNum).padStart(2, "0") + "E" + String(ep.episode_number).padStart(2, "0");
            batchEntries.push({
              ep,
              payload: {
                fileId: targetFileId,
                title: seriesTitle + " " + epCode + " - " + (ep.name || ("Folge " + ep.episode_number)),
                quality: bestFile.quality || "1080p",
                fileSize: formatFileSizeClient(bestFile.file_size),
                tags: bestFile.versionLabel || bestFile.tags || "",
                typeCode: "s",
                tmdbId: seriesId || state.activeDetails?.id || null,
                posterUrl: state.activeDetails?.poster || state.activeDetails?.poster_path || "",
                backdropUrl: ep.still || ep.still_path || state.activeDetails?.backdrop || state.activeDetails?.backdrop_path || "",
                season: (seasonNum !== undefined && seasonNum !== null && seasonNum !== "") ? Number(seasonNum) : null,
                episode: ep.episode_number || null
              }
            });
          }
          if (batchEntries.length === 0) {
            showHudToast("⚠️ Keine per Telegram-Bot versendbaren Episoden-Dateien in dieser Staffel gefunden.");
            return;
          }
          let sentCount = 0;
          let queuedCount = 0;
          let lastSentRes = null;
          let usedCopyMessages = false;
          let batchFatalError = "";
          const deliveredIndexSet = new Set();
          let needsSingleFallback = batchEntries.length < 2;
          if (batchEntries.length >= 2) {
            try {
              const bRes = await sendStreamBatchClient(
                batchEntries.map(x => x.payload),
                prefs,
                seriesTitle + " · " + sSummaryPrefix + " (" + batchEntries.length + " Folgen)"
              );
              if (bRes && bRes.alreadyInFlight) return;
              if (bRes) {
                sentCount += Number(bRes.sentCount || 0);
                queuedCount += Number(bRes.queuedCount || 0);
                if (bRes.lastSentRes) lastSentRes = bRes.lastSentRes;
                usedCopyMessages = Boolean(bRes.batchApiCalls > 0);
                for (const idx of (bRes.deliveredIndices || [])) {
                  deliveredIndexSet.add(Number(idx));
                  const deliveredEp = batchEntries[idx]?.ep;
                  if (deliveredEp) setSeriesProgress(seriesId, seasonNum, deliveredEp.episode_number, deliveredEp.name || "");
                }
              }
              const bSt = Number(bRes?.httpStatus || 0);
              if (bRes && (bSt === 401 || bSt === 403)) {
                batchFatalError = bRes.error || "Sitzung abgelaufen oder keine Berechtigung.";
              } else if (bRes && bRes.fallbackNeeded) {
                needsSingleFallback = true;
              } else if (bRes && !bRes.ok && (bSt === 0 || bSt === 429 || bSt === 502 || bSt === 503 || bSt === 504)) {
                batchFatalError = bRes.error || "Server kurzzeitig überlastet oder nicht erreichbar.";
              } else if (!bRes || (!bRes.ok && sentCount + queuedCount === 0)) {
                batchFatalError = bRes?.error || "Folgen konnten nicht gesendet werden.";
              }
            } catch (e) {
              batchFatalError = String(e?.message || "Verbindungsfehler beim Batch-Versand.");
            }
          }
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (needsSingleFallback && !batchFatalError) {
            telegramBatchSendInFlight = true;
            try {
              for (let i = 0; i < batchEntries.length; i++) {
                if (deliveredIndexSet.has(i)) continue;
                const { ep, payload } = batchEntries[i];
                const epCode = "S" + String(seasonNum).padStart(2, "0") + "E" + String(ep.episode_number).padStart(2, "0");
                setBusyState(true, "📦 " + sSummaryPrefix + " (" + (i + 1) + "/" + batchEntries.length + "): " + epCode + "...");
                try {
                  const r = await apiFetchJson(API_BASE + "/stream", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      chatId,
                      ...payload,
                      targetMode: prefs.targetMode || "dm",
                      targetGroupChatId: prefs.targetGroupChatId || "",
                      targetTopicId: prefs.targetTopicId || "",
                      topicRoutingMode: prefs.topicRoutingMode || "off",
                      seriesTitle: seriesTitle || "",
                      sourceBridgeChatId: prefs.sourceBridgeChatId || "",
                      customBotToken: prefs.customBotToken || "",
                      customBotUsername: prefs.customBotUsername || ""
                    })
                  });
                  if (r && r.antiSpam) {
                    clientAntiSpamSnapshot = r.antiSpam;
                    renderAntiSpamLiveHudBannerClient(r.antiSpam);
                  }
                  if (r && (r._httpStatus === 401 || r._httpStatus === 403)) {
                    batchFatalError = r.error || "Sitzung abgelaufen oder keine Berechtigung.";
                    break;
                  }
                  if (r && r.ok) {
                    if (!lastSentRes || (!r.queued && r.openMessageUrl)) lastSentRes = r;
                    if (r.queued) queuedCount++;
                    else sentCount++;
                    setSeriesProgress(seriesId, seasonNum, ep.episode_number, ep.name || "");
                  }
                } catch (e) {}
              }
            } finally {
              telegramBatchSendInFlight = false;
            }
          }
          scheduleAntiSpamPollClient(950);
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (sentCount + queuedCount > 0) {
            const batchBadge = usedCopyMessages ? " ⚡ Batch-API" : "";
            const topicBadge = formatResolvedTopicToastSuffixClient(lastSentRes);
            const msg = queuedCount > 0
              ? ("⏳ " + sSummaryPrefix + ": " + sentCount + " sofort, " + queuedCount + " Folge(n) in Warteschleife!" + batchBadge + topicBadge)
              : ("✅ " + sSummaryPrefix + ": " + sentCount + "/" + batchEntries.length + " Folgen gesendet!" + batchBadge + topicBadge);
            handleAfterTelegramSendClient(lastSentRes, msg, { skipAutoAction: sentCount === 0 });
          } else {
            showHudToast("⚠️ Folgen konnten nicht gesendet werden.");
          }
          shouldReloadSeason = true;
        } finally {
          bulkTelegramDeliveryInFlight = false;
          setBusyState(false);
        }
        if (
          shouldReloadSeason &&
          state.activeDetails &&
          state.activeDetails.typeCode === "s" &&
          String(state.activeDetails.id) === String(seriesId) &&
          document.getElementById("seasonBox")
        ) {
          loadSeason(seriesId, seasonNum, false, false);
        }
      }

      function onSeasonTabClickClient(seriesId, seasonNum) {
        const parsedS = (seasonNum !== undefined && seasonNum !== null && String(seasonNum).trim() !== "" && !isNaN(Number(seasonNum))) ? Number(seasonNum) : 1;
        const box = document.getElementById("seasonBox");
        const targetKey = String(seriesId) + "_" + String(parsedS);
        if (box && box.dataset.renderedSeasonKey === targetKey && box.querySelector("#seasonEpisodesListWrap")) {
          if (typeof window.notifyTvSyncSeasonSelectedClient === "function") {
            window.notifyTvSyncSeasonSelectedClient(seriesId, parsedS);
          }
          const nextOrFirstEpEl = box.querySelector(".ep-row.ep-next-up .ep-title, .ep-row.ep-watched .ep-title, .ep-title");
          if (nextOrFirstEpEl) {
            if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              jumpSpatialFocus(nextOrFirstEpEl, true);
            } else {
              try { nextOrFirstEpEl.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth", block: "nearest" }); } catch (_se) {}
            }
          }
          return;
        }
        loadSeason(seriesId, parsedS, true, false);
      }

      async function loadSeason(seriesId, seasonNum, jumpToFirstEpisode = false, forceRefresh = false) {
        const parsedSeasonNum = (seasonNum !== undefined && seasonNum !== null && String(seasonNum).trim() !== "" && !isNaN(Number(seasonNum))) ? Number(seasonNum) : 1;
        seasonNum = parsedSeasonNum;
        const seasonReqSeq = ++activeSeasonReqSeq;
        if (state.activeDetails && String(state.activeDetails.id) === String(seriesId)) {
          state.activeDetails._activeLoadedSeason = parsedSeasonNum;
        }
        if (jumpToFirstEpisode && typeof window.notifyTvSyncSeasonSelectedClient === "function") {
          window.notifyTvSyncSeasonSelectedClient(seriesId, parsedSeasonNum);
        }
        // 0ms Optimistisches UI-Feedback beim Staffel-Tab-Wechsel
        const existingBox = document.getElementById("seasonBox");
        if (existingBox) {
          existingBox.querySelectorAll(".season-tab-btn").forEach(btn => {
            const dataS = btn.getAttribute("data-season-num");
            if (dataS !== null) {
              const isActTab = Number(dataS) === parsedSeasonNum;
              btn.classList.toggle("active", isActTab);
              btn.setAttribute("aria-pressed", isActTab ? "true" : "false");
            } else {
              const m = String(btn.textContent || "").match(/(?:Staffel\\s+(\\d+)|Specials)/i);
              if (m) {
                const sVal = m[1] !== undefined ? Number(m[1]) : 0;
                const isActTab = sVal === parsedSeasonNum;
                btn.classList.toggle("active", isActTab);
                btn.setAttribute("aria-pressed", isActTab ? "true" : "false");
              }
            }
          });
        }
        const v1SeasonHit = typeof window.lookupTelePortV1CatalogEntryClient === "function"
          ? window.lookupTelePortV1CatalogEntryClient("s", seriesId)
          : (window.TelePortCatalog && typeof window.TelePortCatalog.getCatalogItem === "function"
              ? (() => {
                  const mid = "tv_" + seriesId;
                  const ent = window.TelePortCatalog.getCatalogItem(mid) || window.TelePortCatalog.getCatalogItem("s_" + seriesId);
                  return ent ? { entry: ent, mediaId: String(ent.media_id || mid) } : null;
                })()
              : null);
        const vipAllowed = isCurrentUserVip() || Boolean(v1SeasonHit);
        const v1EpIdx = v1SeasonHit?.entry?.meta?.episodes_index || state.activeDetails?.episodes_index || null;
        const buildV1IndexedSeasonFallbackClient = () => {
          const epIdx = v1EpIdx;
          const seasonEps = (epIdx && Array.isArray(epIdx[String(parsedSeasonNum)]))
            ? epIdx[String(parsedSeasonNum)].map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
            : [];
          const allIndexedSeasons = extractSeasonsFromEpisodesIndexClient(epIdx);
          const v1SeasonCounts = {};
          if (epIdx && typeof epIdx === "object") {
            for (const sk of Object.keys(epIdx)) {
              if (Array.isArray(epIdx[sk]) && epIdx[sk].length > 0) {
                v1SeasonCounts[sk] = epIdx[sk].length;
              }
            }
          }
          const epNumbers = seasonEps.length > 0
            ? seasonEps
            : Array.from({ length: Math.max(1, Number(v1SeasonHit?.entry?.meta?.number_of_episodes || 8) || 8) }, (_, idx) => idx + 1);
          return {
            ok: true,
            season_number: parsedSeasonNum,
            seasons: allIndexedSeasons.length > 0 ? allIndexedSeasons : [parsedSeasonNum],
            seasonCounts: v1SeasonCounts,
            episodes: epNumbers.map((epNum) => ({
              episode_number: epNum,
              season_number: parsedSeasonNum,
              name: "Folge " + epNum,
              overview: "",
              vote_average: 0,
              files: [],
              versions: []
            }))
          };
        };

        const hasV1IndexedEpisodesForSeason = Boolean(
          v1SeasonHit && v1EpIdx && Array.isArray(v1EpIdx[String(parsedSeasonNum)]) && v1EpIdx[String(parsedSeasonNum)].length > 0
        );
        const isZeroWorkerSeason = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        const shouldFastPathPureV1Season = Boolean(
          v1SeasonHit && (
            isZeroWorkerSeason || (
              !forceRefresh &&
              (state.activeDetails?._isPureV1Detail || window._tpServerDetailsUnavailable || state._v1OnlyDiscoverMode || state._v1OnlySearchMode) &&
              (hasV1IndexedEpisodesForSeason || Boolean(v1EpIdx))
            )
          )
        );

        let s = null;
        const hasLocalTmdbSeason = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
        const useDirectLocalSeason = Boolean(
          hasLocalTmdbSeason &&
          typeof fetchLocalTmdbSeasonFallbackClient === "function" &&
          typeof shouldUseDirectLocalTmdbFastPathClient === "function" &&
          shouldUseDirectLocalTmdbFastPathClient({ respectOnlyVip: true }) &&
          (!isCurrentUserVip() || Boolean(v1SeasonHit))
        );
        if (shouldFastPathPureV1Season) {
          if (hasLocalTmdbSeason && typeof fetchLocalTmdbSeasonFallbackClient === "function") {
            try {
              const localS = await fetchLocalTmdbSeasonFallbackClient(seriesId, parsedSeasonNum);
              if (localS && localS.ok !== false && Array.isArray(localS.episodes)) {
                s = localS;
              }
            } catch (_localSeasonErr) {}
          }
          if (!s) {
            s = buildV1IndexedSeasonFallbackClient();
          }
        } else if (isZeroWorkerSeason) {
          const cachedOfflineSeason = (typeof clientSeasonCache !== "undefined" && clientSeasonCache instanceof Map)
            ? (clientSeasonCache.get(seriesId + "_" + parsedSeasonNum + "_vip")?.data || clientSeasonCache.get(seriesId + "_" + parsedSeasonNum + "_std")?.data || null)
            : null;
          if (cachedOfflineSeason) {
            s = cachedOfflineSeason;
          } else if (hasLocalTmdbSeason && typeof fetchLocalTmdbSeasonFallbackClient === "function") {
            try {
              const localS = await fetchLocalTmdbSeasonFallbackClient(seriesId, parsedSeasonNum);
              if (localS && localS.ok !== false && Array.isArray(localS.episodes)) {
                s = localS;
              }
            } catch (_localSeasonErr) {}
          }
          if (!s) {
            const offBox = document.getElementById("seasonBox");
            if (offBox) {
              offBox.dataset.renderedSeasonKey = "";
              offBox.dataset.renderedSeasonSource = "";
              tpMountSafeTemplateClient(offBox, '<div class="panel-box" style="margin-top:8px"><div class="section-title">📴 Offline-Modus aktiv</div><p style="font-size:12px;color:var(--muted);margin:4px 0 8px">Für diese Staffel sind im lokalen 0-Worker-Katalog noch keine Episodendaten hinterlegt.</p><button type="button" class="btn green" onclick="openLocalTmdbFallbackModalClient({reason:\\'offline\\',onSaved:function(){loadSeason(' + Number(seriesId) + ',' + Number(parsedSeasonNum) + ',false,true);}})">🔑 Lokalen TMDB-Fallback einrichten</button></div>');
            }
            return;
          }
        } else if (useDirectLocalSeason) {
          try {
            const localS = await fetchLocalTmdbSeasonFallbackClient(seriesId, parsedSeasonNum);
            if (localS && localS.ok !== false && Array.isArray(localS.episodes)) {
              s = localS;
            }
          } catch (_directSeasonErr) {}
          if (!s) {
            try {
              s = typeof fetchSeasonDedupClient === "function"
                ? await fetchSeasonDedupClient(seriesId, parsedSeasonNum, forceRefresh)
                : await apiFetchJson(API_BASE + "/season?seriesId=" + encodeURIComponent(seriesId) + "&season=" + encodeURIComponent(parsedSeasonNum));
            } catch (_srvSeasonErr) {
              if (v1SeasonHit && v1SeasonHit.entry) s = buildV1IndexedSeasonFallbackClient();
            }
          }
        } else {
          try {
            s = typeof fetchSeasonDedupClient === "function"
              ? await fetchSeasonDedupClient(seriesId, parsedSeasonNum, forceRefresh)
              : await apiFetchJson(API_BASE + "/season?seriesId=" + encodeURIComponent(seriesId) + "&season=" + encodeURIComponent(parsedSeasonNum));
          } catch (err) {
            if (seasonReqSeq !== activeSeasonReqSeq) return;
            if (state.activeDetails && (String(state.activeDetails.id) !== String(seriesId) || (state.activeDetails.typeCode !== "s" && state.activeDetails.media_type !== "tv" && state.activeDetails.type !== "s"))) return;
            if (hasLocalTmdbSeason && typeof fetchLocalTmdbSeasonFallbackClient === "function") {
              try {
                const localS = await fetchLocalTmdbSeasonFallbackClient(seriesId, parsedSeasonNum);
                if (localS && localS.ok !== false && Array.isArray(localS.episodes)) {
                  s = localS;
                }
              } catch (_localSeasonErr) {}
            }
            if (!s && v1SeasonHit && v1SeasonHit.entry) {
              const errStatus = Number(err?.httpStatus || 0);
              const errMsgStr = String(err?.message || "");
              if ((errStatus === 404 || errStatus === 501) && (state._v1OnlyDiscoverMode || state._v1OnlySearchMode || /tmdb_api_key|kein tmdb|no tmdb/i.test(errMsgStr))) {
                window._tpServerDetailsUnavailable = true;
              }
              s = buildV1IndexedSeasonFallbackClient();
            } else if (!s) {
              const errBox = document.getElementById("seasonBox");
              if (errBox) {
                errBox.dataset.renderedSeasonKey = "";
                errBox.dataset.renderedSeasonSource = "";
                tpMountSafeTemplateClient(errBox, '<div class="panel-box" style="margin-top:8px"><div class="section-title">⚠️ Staffel konnte nicht geladen werden</div><p style="font-size:12px;color:var(--muted);margin:4px 0 8px">' + esc(err?.message || "Netzwerk- oder Serverfehler") + '</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn red" onclick="loadSeason(' + Number(seriesId) + ',' + Number(parsedSeasonNum) + ',false,true)">🔄 Erneut laden</button>' + (!hasLocalTmdbSeason ? '<button type="button" class="btn green" onclick="openLocalTmdbFallbackModalClient({reason:\\'offline\\',onSaved:function(){loadSeason(' + Number(seriesId) + ',' + Number(parsedSeasonNum) + ',false,true);}})">🔑 Lokalen TMDB-Fallback einrichten</button>' : '') + '</div></div>');
              }
              return;
            }
          }
        }
        // Race-Condition-Schutz: Veraltete Staffel-Antwort verwerfen, falls inzwischen eine andere Staffel oder Serie geöffnet wurde
        if (seasonReqSeq !== activeSeasonReqSeq) return;
        if (state.activeDetails && (String(state.activeDetails.id) !== String(seriesId) || (state.activeDetails.typeCode !== "s" && state.activeDetails.media_type !== "tv" && state.activeDetails.type !== "s"))) return;
        // Free-Plan Schutz: Folge-Staffel erst bei explizitem Staffel-Klick laden (kein automatischer Hintergrund-Prefetch)
        const box = document.getElementById("seasonBox");
        if (!box) return;
        if (!s || s.ok === false) {
          if (v1SeasonHit && v1SeasonHit.entry) {
            s = buildV1IndexedSeasonFallbackClient();
          } else {
            box.dataset.renderedSeasonKey = "";
            box.dataset.renderedSeasonSource = "";
            tpMountSafeTemplateClient(box, '<div class="panel-box" style="margin-top:8px"><div class="section-title">⚠️ Staffel konnte nicht geladen werden</div><p style="font-size:12px;color:var(--muted);margin:4px 0 8px">' + esc(s?.error || "Keine Episoden-Daten empfangen.") + '</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn red" onclick="loadSeason(' + Number(seriesId) + ',' + Number(parsedSeasonNum) + ',false,true)">🔄 Erneut laden</button>' + (!hasLocalTmdbSeason ? '<button type="button" class="btn green" onclick="openLocalTmdbFallbackModalClient({reason:\\'offline\\',onSaved:function(){loadSeason(' + Number(seriesId) + ',' + Number(parsedSeasonNum) + ',false,true);}})">🔑 Lokalen TMDB-Fallback einrichten</button>' : '') + '</div></div>');
            return;
          }
        }
        const maxAllowedEpisodes = Number(s.seasonEpisodeCount || 0);
        const rawEpisodesArray = Array.isArray(s.episodes)
          ? s.episodes.map(ep => {
              const copy = { ...ep };
              if ((s.savedSkipped || (typeof isLocalSavedKeysHydratedClient === "function" && isLocalSavedKeysHydratedClient())) && typeof savedKeysSet !== "undefined") {
                copy.isSaved = savedKeysSet.has("ep_" + seriesId + "_" + parsedSeasonNum + "_" + Number(ep.episode_number));
              }
              return copy;
            })
          : [];

        // Smart Auto-Fill Ergänzung: Falls in allStreamFiles der Serie für diese Staffel Folgen vorliegen, die in ep.files fehlen, automatisch zusammenführen
        if (vipAllowed && Array.isArray(state.activeDetails?.allStreamFiles)) {
          const extraSeasonFiles = state.activeDetails.allStreamFiles.filter(f =>
            f && Number(f.season_number ?? 1) === parsedSeasonNum &&
            !f.is_download_only && !f.isDownloadOnly &&
            String(f.codec || "").toUpperCase() !== "RAR" &&
            !/\\.rar$/i.test(String(f.raw_filename || ""))
          );
          const epByNum = new Map(rawEpisodesArray.map(e => [Number(e.episode_number), e]));
          for (const ef of extraSeasonFiles) {
            const en = Number(ef.episode_number || 1);
            if (maxAllowedEpisodes > 0 && en > maxAllowedEpisodes) continue;
            let epObj = epByNum.get(en);
            if (!epObj) {
              epObj = {
                episode_number: en,
                season_number: seasonNum,
                name: resolveClientEpisodeTitle(seriesId, seasonNum, en, ef),
                overview: "",
                vote_average: 0,
                isSaved: Boolean(typeof savedKeysSet !== "undefined" && savedKeysSet.has("ep_" + seriesId + "_" + parsedSeasonNum + "_" + en)),
                files: [],
                versions: []
              };
              rawEpisodesArray.push(epObj);
              epByNum.set(en, epObj);
            }
            if (!Array.isArray(epObj.files)) epObj.files = [];
            const alreadyIn = epObj.files.some(x => String(x.telegram_file_id) === String(ef.telegram_file_id));
            if (!alreadyIn) {
              epObj.files.push(ef);
            }
          }
          rawEpisodesArray.sort((a, b) => Number(a.episode_number) - Number(b.episode_number));
        }

        if (v1SeasonHit && vipAllowed) {
          const v1Qual = (Array.isArray(v1SeasonHit.entry?.quality_badges) && v1SeasonHit.entry.quality_badges[0]) || state.activeDetails?.vipQuality || "1080p";
          const epIdx = v1SeasonHit.entry?.meta?.episodes_index || state.activeDetails?.episodes_index || null;
          const indexedEpNums = (epIdx && Array.isArray(epIdx[String(parsedSeasonNum)]))
            ? epIdx[String(parsedSeasonNum)].map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
            : [];
          const existingNums = new Set(rawEpisodesArray.map(e => Number(e.episode_number)));
          for (const epNum of indexedEpNums) {
            if (!existingNums.has(epNum)) {
              rawEpisodesArray.push({
                episode_number: epNum,
                season_number: parsedSeasonNum,
                name: "Folge " + epNum,
                overview: "",
                vote_average: 0,
                isSaved: Boolean(typeof savedKeysSet !== "undefined" && savedKeysSet.has("ep_" + seriesId + "_" + parsedSeasonNum + "_" + epNum)),
                files: [],
                versions: []
              });
              existingNums.add(epNum);
            }
          }
          rawEpisodesArray.sort((a, b) => Number(a.episode_number) - Number(b.episode_number));
          if (rawEpisodesArray.length === 0) {
            rawEpisodesArray.push({
              episode_number: 1,
              season_number: parsedSeasonNum,
              name: "Folge 1",
              overview: "",
              vote_average: 0,
              isSaved: Boolean(typeof savedKeysSet !== "undefined" && savedKeysSet.has("ep_" + seriesId + "_" + parsedSeasonNum + "_1")),
              files: [],
              versions: []
            });
          }
          const indexedEpSet = indexedEpNums.length > 0 ? new Set(indexedEpNums) : null;
          for (const epObj of rawEpisodesArray) {
            const epN = Number(epObj.episode_number || 1);
            const hasV1Stream = indexedEpSet ? indexedEpSet.has(epN) : true;
            if (hasV1Stream && (!Array.isArray(epObj.files) || epObj.files.length === 0)) {
              epObj.files = [{
                telegram_file_id: "tpv1:" + v1SeasonHit.mediaId,
                quality: v1Qual,
                codec: "E2E",
                tags: "Teleport V1 Direct-Stream",
                versionLabel: "Teleport V1 Direct-Stream",
                season_number: parsedSeasonNum,
                episode_number: epN,
                _isTelePortV1Synthetic: true,
                _tpV1MediaId: v1SeasonHit.mediaId
              }];
            }
          }
        }

        const finalEpisodesList = maxAllowedEpisodes > 0
          ? rawEpisodesArray.filter(ep => Number(ep.episode_number) <= maxAllowedEpisodes).slice(0, maxAllowedEpisodes)
          : rawEpisodesArray;
        const episodes = finalEpisodesList;
        activeSeasonCacheEpisodes = episodes;
        activeSeasonCacheSeriesId = Number(seriesId);
        activeSeasonCacheSeason = Number(parsedSeasonNum);

        const prog = getSeriesProgress(seriesId);
        const seasonStreamableCount = vipAllowed
          ? episodes.filter(ep => Array.isArray(ep.files) && ep.files.length > 0).length
          : 0;

        // Analysiere alle vorhandenen Qualitäts-/Schnittfassungs-Profile in dieser Staffel für die automatische Auffüll-Logik (Smart Auto-Fill)
        const seasonProfileCountMap = new Map();
        if (vipAllowed) {
          for (const ep of episodes) {
            const fl = Array.isArray(ep.files) ? ep.files : [];
            const seenInEp = new Set();
            for (const f of fl) {
              if (!f) continue;
              const vLbl = String(f.versionLabel || f.version_label || f.tags || "Originalfassung").trim() || "Originalfassung";
              const qLbl = String(f.quality || "1080p").trim() || "1080p";
              const pKey = qLbl + " · " + vLbl;
              if (!seenInEp.has(pKey)) {
                seenInEp.add(pKey);
                seasonProfileCountMap.set(pKey, (seasonProfileCountMap.get(pKey) || 0) + 1);
              }
            }
          }
        }
        const sortedSeasonProfiles = Array.from(seasonProfileCountMap.entries())
          .sort((a, b) => {
            if (b[1] !== a[1]) return b[1] - a[1];
            return getQualityRankScoreClient(b[0]) - getQualityRankScoreClient(a[0]);
          })
          .map(entry => ({ key: entry[0], count: entry[1] }));

        const sProfKey = seriesId + "_" + seasonNum;
        const userPrefProfile = selectedSeasonPreferredProfileMap[sProfKey] || "auto";
        const targetPrimaryProfile = (userPrefProfile !== "auto" && sortedSeasonProfiles.some(p => p.key === userPrefProfile))
          ? userPrefProfile
          : (sortedSeasonProfiles[0]?.key || "");

        const baseCounts = (s.seasonCounts && typeof s.seasonCounts === "object") ? s.seasonCounts : (state.activeDetails?.seasonCounts || {});
        const sCounts = { ...baseCounts };
        if (v1EpIdx && typeof v1EpIdx === "object") {
          for (const sk of Object.keys(v1EpIdx)) {
            const epArr = v1EpIdx[sk];
            if (Array.isArray(epArr) && epArr.length > 0) {
              const curCnt = Number(sCounts[sk] || sCounts[Number(sk)] || 0);
              if (curCnt <= 0) {
                sCounts[sk] = epArr.length;
              }
            }
          }
        }
        const mergedSeasonNumsSet = new Set(Array.isArray(s.seasons) && s.seasons.length > 0 ? s.seasons.map(Number) : [1]);
        if (v1EpIdx && typeof v1EpIdx === "object") {
          for (const indexedS of extractSeasonsFromEpisodesIndexClient(v1EpIdx)) {
            mergedSeasonNumsSet.add(indexedS);
          }
        }
        const allSeasonTabNums = Array.from(mergedSeasonNumsSet).filter(n => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
        const sBtns = (allSeasonTabNums.length > 0 ? allSeasonTabNums : [1]).map(n => {
          const isProgSeason = prog && Number(prog.season) === Number(n);
          const indexedEpFallbackCnt = (v1EpIdx && Array.isArray(v1EpIdx[String(n)])) ? v1EpIdx[String(n)].length : 0;
          const rawCnt = vipAllowed ? Number(sCounts[n] || sCounts[String(n)] || indexedEpFallbackCnt || 0) : 0;
          const vipEpCnt = (n === seasonNum && maxAllowedEpisodes > 0) ? Math.min(rawCnt, maxAllowedEpisodes) : rawCnt;
          const vipBadgeTxt = vipEpCnt > 0 ? (' · ' + vipEpCnt) : '';
          const sLabel = n === 0 ? 'Specials' : ('Staffel ' + n);
          return '<button type="button" class="season-tab-btn ' + (n === seasonNum ? 'active' : '') + '" data-season-num="' + n + '" aria-pressed="' + (n === seasonNum ? 'true' : 'false') + '" onclick="onSeasonTabClickClient(' + seriesId + ',' + n + ')"><span>' + esc(sLabel) + vipBadgeTxt + '</span>' + (isProgSeason ? uiIcoClient("eye", "ui-ico-xs") : '') + '</button>';
        }).join("");

        let autoFilledSeasonCount = 0;
        const episodeCardsHtml = episodes.map(ep => {
          const epCode = 'S'+String(seasonNum).padStart(2,'0')+'E'+String(ep.episode_number).padStart(2,'0');
          const epNameClean = (ep.name && !/^Folge\\s+\\d+$/i.test(ep.name))
            ? ep.name
            : resolveClientEpisodeTitle(seriesId, seasonNum, ep.episode_number, (ep.files && ep.files[0]) || null);
          ep.name = epNameClean;
          const isLastWatched = Boolean(prog && Number(prog.season) === Number(seasonNum) && Number(prog.episode) === Number(ep.episode_number));
          const isAlreadyWatched = Boolean(prog && (Number(seasonNum) < Number(prog.season) || (Number(seasonNum) === Number(prog.season) && Number(ep.episode_number) <= Number(prog.episode))));
          const isNextEpisode = Boolean(prog && Number(prog.season) === Number(seasonNum) && Number(ep.episode_number) === Number(prog.episode) + 1);
          const statusMetaHtml = isNextEpisode
            ? '<span class="stream-flat-status next">▶ Nächste</span>'
            : isLastWatched
              ? '<span class="stream-flat-status">✓ Zuletzt</span>'
              : isAlreadyWatched
                ? '<span class="stream-flat-status">✓</span>'
                : '';

          let activeFileForActions = (Array.isArray(ep.files) && ep.files[0]) ? ep.files[0] : null;
          let isEpAutoFilled = false;
          let rawVersions = [];
          let activeIdx = 0;
          let playBtnHtml = "";
          let drawerVersionsHtml = "";
          let drawerSubtitlesBtnHtml = "";
          let epMetaLineHtml = "";

          if (vipAllowed) {
            rawVersions = Array.isArray(ep.files) && ep.files.length > 0
              ? ep.files.map(f => ({
                  ...f,
                  versionLabel: String(f.versionLabel || f.version_label || f.tags || "Originalfassung").trim() || "Originalfassung",
                  file_id: f.telegram_file_id,
                  telegram_file_id: f.telegram_file_id,
                  quality: String(f.quality || "1080p").trim() || "1080p",
                  codec: f.codec || "x264",
                  file_size: f.file_size || 0,
                  tags: f.tags || "",
                  subtitles: Array.isArray(f.subtitles) ? f.subtitles : [],
                  _normPart: normalizeClientPartLabel(f.part, f.raw_filename || ""),
                  _partNum: extractClientPartNumber(normalizeClientPartLabel(f.part, f.raw_filename || ""))
                }))
              : (Array.isArray(ep.versions) ? ep.versions.map(v => ({
                  ...v,
                  versionLabel: String(v.versionLabel || "Originalfassung").trim() || "Originalfassung",
                  quality: String(v.quality || "1080p").trim() || "1080p"
                })) : []);

            rawVersions.sort((a, b) => {
              if (a._partNum > 0 && b._partNum > 0 && a._partNum !== b._partNum) return a._partNum - b._partNum;
              return getQualityRankScoreClient(b.quality) - getQualityRankScoreClient(a.quality);
            });

            if (rawVersions.length > 0) {
              const vKey = seriesId + "_" + seasonNum + "_" + ep.episode_number;
              const hasManualEpChoice = Object.prototype.hasOwnProperty.call(selectedEpisodeVersionMap, vKey);

              if (hasManualEpChoice) {
                activeIdx = Math.min(Number(selectedEpisodeVersionMap[vKey] || 0), rawVersions.length - 1);
              } else if (targetPrimaryProfile) {
                const matchIdx = rawVersions.findIndex(v => (v.quality + " · " + v.versionLabel) === targetPrimaryProfile);
                if (matchIdx >= 0) {
                  activeIdx = matchIdx;
                } else {
                  activeIdx = 0;
                  if (sortedSeasonProfiles.length > 1) {
                    isEpAutoFilled = true;
                    autoFilledSeasonCount++;
                  }
                }
              }

              const activeVer = rawVersions[activeIdx] || rawVersions[0];
              activeFileForActions = activeVer;
              ep._resolvedActiveFile = activeVer;

              const activeFid = activeVer.file_id || activeVer.telegram_file_id;
              const activeSizeStr = formatFileSizeClient(activeVer.file_size);
              const activeLabel = cleanUserVisibleStreamTagsClient(activeVer.versionLabel || activeVer.tags || "Originalfassung") || "";
              const activeSubs = Array.isArray(activeVer.subtitles) ? activeVer.subtitles : [];
              const isPrereleaseEp = activeLabel.includes("Vorabversion") || /\\b(?:HDTS|TeleSync|HDCAM|MicDub|LineDub|Screener|DVDScr)\\b/i.test(activeLabel);
              const hasMultiplePartsInEp = rawVersions.length > 1 && rawVersions.every(v => v._partNum > 0);

              const metaParts = [
                '<span class="stream-flat-lead">' + esc(activeVer.quality || "1080p") + '</span>',
                activeVer.codec ? ('<span>' + esc(activeVer.codec) + '</span>') : '',
                activeSizeStr ? ('<span>' + esc(activeSizeStr) + '</span>') : '',
                activeLabel ? ('<span>' + esc(activeLabel) + '</span>') : '',
                activeSubs.length > 0 ? ('<span>+UT</span>') : '',
                isEpAutoFilled ? ('<span class="stream-flat-status autofill" title="Automatisch ergänzt">Ergänzt</span>') : '',
                statusMetaHtml
              ].filter(Boolean);
              epMetaLineHtml = metaParts.join('<span class="stream-flat-sep" aria-hidden="true">·</span>');

              const isV1EpBtn = isTelePortV1StreamFileClient(activeVer, state.activeDetails);
              const epPlayTitle = isV1EpBtn
                ? ("Direkt im integrierten TelePort-Player abspielen" + (activeSubs.length > 0 ? " + UT" : ""))
                : (getActiveDeliveryButtonLabelClient() + (activeSubs.length > 0 ? " + UT" : ""));
              const epPlayCaption = isV1EpBtn ? "▶ Direkt abspielen" : "▶";
              const epPlayAriaLabel = epCode + " " + ep.name + " – " + epPlayTitle;
              playBtnHtml = '<button type="button" class="btn-stream-clean ' + (isPrereleaseEp ? 'prerelease' : '') + '" ' + (isV1EpBtn ? 'data-tpv1-direct-play="1" ' : '') + 'data-fid="' + esc(activeFid) + '" data-title="' + esc((state.activeDetails?.title || 'Serie') + ' ' + epCode + ' - ' + ep.name + (hasMultiplePartsInEp && activeVer._normPart ? (' (' + activeVer._normPart + ')') : '')) + '" data-qual="' + esc(activeVer.quality || '1080p') + '" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" data-size="' + esc(activeSizeStr) + '" data-tags="' + esc(activeLabel || 'Originalfassung') + '" onclick="requestTelegramStreamFromBtn(this)" title="' + esc(epPlayTitle) + '" aria-label="' + esc(epPlayAriaLabel) + '">' + epPlayCaption + '</button>';

              if (activeSubs.length > 0) {
                drawerSubtitlesBtnHtml = '<button type="button" class="ep-ghost-btn" data-fid="' + esc(activeFid) + '" data-title="' + esc((state.activeDetails?.title || 'Serie') + ' ' + epCode) + '" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" onclick="requestTelegramSubtitleOnlyFromBtn(this)" title="Nur Untertitel einzeln senden">' + uiIcoClient("chat", "ui-ico-xs") + '<span>Nur Untertitel (' + activeSubs.length + ')</span></button>';
              }

              if (hasMultiplePartsInEp) {
                drawerVersionsHtml = '<div class="release-cd-grid">' +
                  rawVersions.map(f => {
                    const sz = formatFileSizeClient(f.file_size);
                    const fSubs = Array.isArray(f.subtitles) ? f.subtitles : [];
                    const partPrefix = f._normPart ? f._normPart : (f.quality || '1080p');
                    const btnMeta = [partPrefix, sz ? ('· ' + sz) : ''].filter(Boolean).join(' ');
                    return '<button type="button" class="btn-cd-part" data-fid="' + esc(f.telegram_file_id) + '" data-title="' + esc((state.activeDetails?.title || 'Serie') + ' ' + epCode + ' - ' + ep.name + (f._normPart ? ' (' + f._normPart + ')' : '')) + '" data-qual="' + esc(f.quality || '1080p') + '" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" data-size="' + esc(sz) + '" data-tags="' + esc(activeLabel || 'Originalfassung') + '" onclick="requestTelegramStreamFromBtn(this)">▶ ' + esc(btnMeta) + (fSubs.length > 0 ? ' +UT' : '') + '</button>';
                  }).join("") +
                '</div>';
              } else if (rawVersions.length > 1) {
                drawerVersionsHtml = '<div class="stream-drawer-actions-row">' +
                  '<span style="font-size:11px;font-weight:700;color:var(--muted)">Version:</span>' +
                  rawVersions.map((v, vIdx) => {
                    const isSel = vIdx === activeIdx;
                    const vSz = formatFileSizeClient(v.file_size);
                    const pillTxt = (v.quality || "1080p") + " · " + (v.versionLabel || "Originalfassung") + (vSz ? (" (" + vSz + ")") : "");
                    return '<button type="button" class="delivery-pill-btn ' + (isSel ? 'active' : '') + '" aria-pressed="' + (isSel ? 'true' : 'false') + '" style="padding:3px 8px;font-size:11px" onclick="selectEpisodeVersion(' + seriesId + ',' + seasonNum + ',' + ep.episode_number + ',' + vIdx + ')">' + esc(pillTxt) + '</button>';
                  }).join("") +
                '</div>';
              }
            }
          }

          if (!epMetaLineHtml && statusMetaHtml) {
            epMetaLineHtml = statusMetaHtml;
          }

          const isAdminUser = Boolean(state.authUser?.isAdmin);
          const canReportMedia = Boolean(!isZeroWorkerSeason && (isCurrentUserVip() || isAdminUser));
          const activeFidStr = String(activeFileForActions?.telegram_file_id || activeFileForActions?.file_id || "");
          const activeVerLblStr = String(activeFileForActions?.versionLabel || activeFileForActions?.version_label || activeFileForActions?.tags || "Originalfassung");
          const activeQualStr = String(activeFileForActions?.quality || "1080p");
          const activeRawFnStr = String(activeFileForActions?.raw_filename || "").trim();
          const activeMsgLinkStr = String(activeFileForActions?.message_link || "");
          const hasStreamFile = Boolean(Array.isArray(ep.files) && ep.files.length > 0);

          const adminEditBtnHtml = (isAdminUser && hasStreamFile)
            ? ('<button type="button" class="ep-ghost-btn admin-remap-btn" data-type="s" data-tmdb-id="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" data-fid="' + esc(activeFidStr) + '" data-ver="' + esc(activeVerLblStr) + '" data-qual="' + esc(activeQualStr) + '" data-raw="' + esc(activeRawFnStr) + '" data-msg="' + esc(activeMsgLinkStr) + '" onclick="openEpisodeCorrectionFromBtn(this)" title="Folge ' + esc(epCode) + ' (' + esc(ep.name) + ') neu zuordnen oder Schnittfassung ändern">' + uiIcoClient("edit", "ui-ico-xs") + '<span>' + esc(epCode) + ' zuordnen</span></button>')
            : '';

          const reportBtnHtml = (canReportMedia && hasStreamFile)
            ? ('<button type="button" class="ep-ghost-btn" data-type="s" data-tmdb-id="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" data-fid="' + esc(activeFidStr) + '" data-ver="' + esc(activeVerLblStr) + '" onclick="openMediaReportFromBtn(this)" title="Fehler für ' + esc(epCode) + ' melden">' + uiIcoClient("alert", "ui-ico-xs") + '<span>Melden</span></button>')
            : '';

          const epRowKey = "s_" + seriesId + "_" + seasonNum + "_" + ep.episode_number;
          const isDrawerOpen = typeof expandedStreamRowKey !== "undefined" && expandedStreamRowKey === epRowKey;
          const extraVersionsCount = Math.max(0, rawVersions.length - 1);
          const moreBtnLabel = extraVersionsCount > 0 ? ("⋯ +" + extraVersionsCount) : "⋯";

          const rowCls = [
            "ep-row",
            "stream-flat-row",
            isLastWatched ? "ep-watched" : (isNextEpisode ? "ep-next-up" : ""),
            isEpAutoFilled ? "ep-autofilled" : "",
            isDrawerOpen ? "is-drawer-open" : ""
          ].filter(Boolean).join(" ");

          return '<div class="' + rowCls + '" data-stream-row-key="' + esc(epRowKey) + '" data-ep-num="' + Number(ep.episode_number) + '" data-ep-search="' + esc((epCode + ' ' + ep.name + ' ' + ep.episode_number + ' ' + activeRawFnStr).toLowerCase()) + '">' +
            '<div class="ep-row-top">' +
              '<div class="stream-row-main-col">' +
                '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0">' +
                  '<div class="ep-title" role="button" tabindex="0" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" onclick="openEpisodeStoryFromEl(this)" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();openEpisodeStoryFromEl(this);}" title="' + esc(epCode + ' – ' + ep.name) + ' (Antippen für Beschreibung)">' +
                    '<span class="ep-code-badge">' + epCode + '</span>' +
                    '<div class="ep-name-wrap"><span class="ep-name-text">' + esc(ep.name) + '</span></div>' +
                  '</div>' +
                  (epMetaLineHtml ? ('<div class="stream-flat-meta-line">' + epMetaLineHtml + '</div>') : '') +
                '</div>' +
                (activeRawFnStr ? ('<div class="stream-raw-filename" title="' + esc(activeRawFnStr) + '">' + esc(activeRawFnStr) + '</div>') : '') +
              '</div>' +
              '<div class="stream-row-actions">' +
                (playBtnHtml || '<span style="font-size:11px;color:var(--muted)">Kein Stream</span>') +
                '<button type="button" class="stream-more-btn' + (isDrawerOpen ? ' is-open' : '') + '" onclick="toggleStreamRowDrawerClient(\\'' + escJs(epRowKey) + '\\',this)" title="Optionen, Versionen &amp; Details für ' + esc(epCode) + '" aria-label="Optionen, Versionen und Details für ' + esc(epCode) + '" aria-expanded="' + (isDrawerOpen ? 'true' : 'false') + '">' + moreBtnLabel + '</button>' +
              '</div>' +
            '</div>' +
            '<div class="stream-row-drawer">' +
              (activeRawFnStr ? ('<div class="stream-raw-filename-full">' + esc(activeRawFnStr) + '</div>') : '') +
              drawerVersionsHtml +
              '<div class="stream-drawer-actions-row">' +
                '<button type="button" class="ep-ghost-btn '+(ep.isSaved?'saved':'')+'" aria-pressed="'+(ep.isSaved?'true':'false')+'" data-ep-save-key="ep_'+seriesId+'_'+seasonNum+'_'+ep.episode_number+'" onclick="toggleEpisodeSave('+seriesId+','+seasonNum+','+ep.episode_number+')" title="'+(ep.isSaved?'Folge aus Merkliste entfernen':'Folge auf Merkliste speichern')+'">'+(ep.isSaved?(uiIcoClient("check","ui-ico-xs")+'<span>Gemerkt</span>'):(uiIcoClient("bookmark","ui-ico-xs")+'<span>Merken</span>'))+'</button>' +
                '<button type="button" class="ep-ghost-btn" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" onclick="openEpisodeStoryFromEl(this)" title="Episoden-Beschreibung öffnen">' + uiIcoClient("info", "ui-ico-xs") + '<span>Beschreibung</span></button>' +
                drawerSubtitlesBtnHtml +
                reportBtnHtml +
                adminEditBtnHtml +
              '</div>' +
            '</div>' +
          '</div>';
        }).join("");

        const seasonVersionFilterRowHtml = (vipAllowed && sortedSeasonProfiles.length > 1) ? (
          '<div class="season-options-row">' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
              '<span class="ui-inline" style="font-size:11.5px;font-weight:700;color:var(--muted)">' + uiIcoClient("film", "ui-ico-xs") + '<span>Staffel-Qualität:</span></span>' +
              '<button type="button" class="delivery-pill-btn ' + (userPrefProfile === 'auto' ? 'active' : '') + '" aria-pressed="' + (userPrefProfile === 'auto' ? 'true' : 'false') + '" style="padding:3px 9px;font-size:11px" onclick="selectSeasonPreferredProfileClient(' + seriesId + ',' + seasonNum + ',\\'auto\\')">' + uiIcoClient("sparkles", "ui-ico-xs") + '<span>Auto (' + esc(sortedSeasonProfiles[0].key) + ')</span></button>' +
              sortedSeasonProfiles.map(prof => {
                const isAct = userPrefProfile === prof.key;
                const missingCnt = Math.max(0, seasonStreamableCount - prof.count);
                return '<button type="button" class="delivery-pill-btn ' + (isAct ? 'active' : '') + '" aria-pressed="' + (isAct ? 'true' : 'false') + '" style="padding:3px 9px;font-size:11px" onclick="selectSeasonPreferredProfileClient(' + seriesId + ',' + seasonNum + ',\\'' + escJs(prof.key) + '\\')">' +
                  esc(prof.key) + ' (' + prof.count + '/' + seasonStreamableCount + (missingCnt > 0 ? (' +' + missingCnt) : '') + ')' +
                '</button>';
              }).join("") +
            '</div>' +
            (autoFilledSeasonCount > 0
              ? '<span class="stream-flat-status autofill" style="font-size:11px">' + autoFilledSeasonCount + ' fehlende Folge' + (autoFilledSeasonCount === 1 ? '' : 'n') + ' ergänzt</span>'
              : '') +
          '</div>'
        ) : '';

        const episodeQuickFilterHtml = episodes.length >= 6 ? (
          '<div class="ep-quick-search-wrap">' +
            '<span class="ui-inline" style="opacity:0.75">' + uiIcoClient("search", "ui-ico-xs") + '</span>' +
            '<input id="seasonEpQuickSearchInp" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" maxlength="80" aria-label="Folgen nach Nummer oder Titel filtern" placeholder="Folge / Titel (' + episodes.length + ')..." oninput="filterSeasonEpisodesInlineClient(this.value)" onkeydown="if(event.isComposing||event.keyCode===229)return;if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();this.value=\\'\\';filterSeasonEpisodesInlineClient(\\'\\');}" style="background:transparent;border:none;outline:none;color:var(--text);font-size:11.5px;width:145px;padding:3px 2px" />' +
            '<button type="button" id="seasonEpQuickSearchClearBtn" style="display:none;background:transparent;border:none;color:var(--muted);cursor:pointer;font-size:11px;padding:0 3px" onclick="const inp=document.getElementById(\\'seasonEpQuickSearchInp\\');if(inp){inp.value=\\'\\';filterSeasonEpisodesInlineClient(\\'\\');if(typeof invalidateSpatialVisibleFocusablesCache===\\'function\\')invalidateSpatialVisibleFocusablesCache();if(typeof jumpSpatialFocus===\\'function\\'&&typeof shouldUseAutoSpatialFocusClient===\\'function\\'&&shouldUseAutoSpatialFocusClient())jumpSpatialFocus(inp,false,\\'left\\');else inp.focus();}" title="Episoden-Filter zurücksetzen" aria-label="Episoden-Filter zurücksetzen">✕</button>' +
          '</div>'
        ) : '';

        const progressJumpItemHtml = prog ? (
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;color:var(--muted)">' +
            '<span class="ui-inline">' + uiIcoClient("eye", "ui-ico-xs") + '<span>Zuletzt: <b style="color:var(--text)">S' + String(prog.season).padStart(2,'0') + 'E' + String(prog.episode).padStart(2,'0') + '</b></span></span>' +
            (Number(prog.season) !== Number(seasonNum)
              ? '<button type="button" class="ep-ghost-btn" onclick="loadSeason(' + seriesId + ',' + Number(prog.season) + ',true)">' + uiIcoClient("play", "ui-ico-xs") + '<span>Zu ' + (Number(prog.season) === 0 ? 'Specials' : ('Staffel ' + Number(prog.season))) + '</span></button>'
              : '<button type="button" class="ep-ghost-btn" onclick="scrollToActiveProgressEpisodeClient()">' + uiIcoClient("target", "ui-ico-xs") + '<span>Zur Folge springen</span></button>') +
          '</div>'
        ) : '';

        const hasLegacyBulkSendableSeasonFiles = Boolean(
          vipAllowed &&
          seasonStreamableCount > 0 &&
          !isTelePortV1TitleObjClient(state.activeDetails) &&
          episodes.some(ep => Array.isArray(ep.files) && ep.files.some(f => f && f.telegram_file_id && !String(f.telegram_file_id).startsWith("tpv1:") && !f._isTelePortV1Synthetic))
        );
        const hasSeasonTools = Boolean(
          hasLegacyBulkSendableSeasonFiles ||
          seasonVersionFilterRowHtml ||
          episodeQuickFilterHtml ||
          progressJumpItemHtml
        );
        const isSeasonOptsOpen = Boolean(seasonOptionsOpenMap[sProfKey]);
        const hasCustomProfileActive = Boolean(userPrefProfile && userPrefProfile !== "auto");

        const prevFocusedInSeasonBox = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          box.contains(currentSpatialEl)
        );
        const prevFocusedWasProfilePill = Boolean(
          prevFocusedInSeasonBox &&
          currentSpatialEl.classList &&
          currentSpatialEl.classList.contains("delivery-pill-btn")
        );
        const prevFocusedElIdInSeason = prevFocusedInSeasonBox ? (currentSpatialEl.id || "") : "";
        const prevFocusedEpRowKey = prevFocusedInSeasonBox
          ? (currentSpatialEl.closest?.(".ep-row[data-stream-row-key]")?.getAttribute("data-stream-row-key") || "")
          : "";
        const prevFocusedWasInDrawer = Boolean(
          prevFocusedInSeasonBox &&
          currentSpatialEl.closest &&
          currentSpatialEl.closest(".stream-row-drawer, .stream-drawer-box")
        );

        box.dataset.renderedSeasonKey = String(seriesId) + "_" + String(parsedSeasonNum);
        box.dataset.renderedSeasonSource = shouldFastPathPureV1Season ? "v1_stub" : "full";
        tpMountSafeTemplateClient(box, '<div class="season-toolbar-row">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' + sBtns + '</div>' +
            (hasSeasonTools ? (
              '<button type="button" id="seasonOptionsToggleBtn" class="season-options-toggle-btn' + (isSeasonOptsOpen ? ' is-open' : '') + (hasCustomProfileActive ? ' has-active-state' : '') + '" onclick="toggleSeasonOptionsDrawerClient(' + seriesId + ',' + seasonNum + ')" aria-expanded="' + (isSeasonOptsOpen ? 'true' : 'false') + '" title="Qualitäts-Profil &amp; Episoden-Suche">' +
                uiIcoClient("sliders", "ui-ico-xs") +
                '<span>Optionen' + (hasCustomProfileActive ? (' · ' + esc(userPrefProfile.split(" · ")[0])) : '') + '</span>' +
                '<span class="season-options-caret" aria-hidden="true" style="font-size:10px;opacity:0.75">' + (isSeasonOptsOpen ? '▴' : '▾') + '</span>' +
              '</button>'
            ) : '') +
          '</div>' +
          (hasSeasonTools ? (
            '<div id="seasonOptionsDrawerEl" class="season-options-drawer' + (isSeasonOptsOpen ? ' is-open' : '') + '">' +
              '<div class="season-options-row">' +
                '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                  (hasLegacyBulkSendableSeasonFiles ? (
                    '<button type="button" class="btn-stream-clean ui-inline" onclick="sendWholeSeasonToTelegram(' + seriesId + ',' + seasonNum + ')" title="Alle ' + seasonStreamableCount + ' verfügbaren Folgen von ' + (Number(seasonNum) === 0 ? 'Specials' : ('Staffel ' + seasonNum)) + ' nacheinander senden">' +
                      uiIcoClient("box", "ui-ico-xs") + '<span>' + (Number(seasonNum) === 0 ? 'Specials' : ('Staffel ' + seasonNum)) + ' komplett senden (' + seasonStreamableCount + ')</span>' +
                    '</button>'
                  ) : '') +
                  episodeQuickFilterHtml +
                '</div>' +
                progressJumpItemHtml +
              '</div>' +
              seasonVersionFilterRowHtml +
            '</div>'
          ) : '') +
          '<div id="seasonEpisodesListWrap" class="stream-flat-list">' + episodeCardsHtml + '<div id="seasonEpQuickSearchEmptyEl" style="display:none;padding:12px;text-align:center;font-size:12px;color:var(--muted)">Keine passenden Folgen in dieser Staffel gefunden.</div></div>');

        const seriesArchMount = document.getElementById("seriesArchiveDownloadsMount");
        if (seriesArchMount) {
          if (vipAllowed) {
            const seenArchIds = new Set();
            const mergedSeriesDownloads = [
              ...(Array.isArray(state.activeDetails?.downloads) ? state.activeDetails.downloads : []),
              ...(Array.isArray(s.downloads) ? s.downloads : [])
            ].filter(dl => {
              if (!dl) return false;
              const dk = String(dl.telegram_file_id || dl.file_id || dl.raw_filename || "");
              if (!dk) return true;
              if (seenArchIds.has(dk)) return false;
              seenArchIds.add(dk);
              return true;
            });
            tpMountSafeTemplateClient(seriesArchMount, mergedSeriesDownloads.length > 0
              ? buildArchiveDownloadsSectionHtml(
                  { ...(state.activeDetails || {}), downloads: mergedSeriesDownloads },
                  Boolean(state.authUser?.isAdmin)
                )
              : "");
          } else {
            tpClearElClient(seriesArchMount);
          }
        }
        if (typeof refreshDetailModalVersionsTabDomClient === "function") {
          refreshDetailModalVersionsTabDomClient();
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof window.refreshModalAndEpisodeMarquees === "function") {
          setTimeout(() => {
            if (box && box.isConnected) window.refreshModalAndEpisodeMarquees(box);
          }, 50);
        }
        const allowSeasonAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (jumpToFirstEpisode) {
          const nextOrFirstEpEl = box.querySelector(".ep-row.ep-next-up .ep-title, .ep-row.ep-watched .ep-title, .ep-title");
          const fallbackTabEl = box.querySelector('.season-tab-btn[data-season-num="' + seasonNum + '"], .season-tab-btn.active, .season-tab-btn');
          const focusTarget = nextOrFirstEpEl || fallbackTabEl;
          if (focusTarget) {
            if (allowSeasonAutoFocus && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(focusTarget, true);
            } else {
              if (prevFocusedInSeasonBox) {
                if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
              }
              if (nextOrFirstEpEl) {
                try { nextOrFirstEpEl.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth", block: "nearest" }); } catch (_se2) {}
              }
            }
          } else if (prevFocusedInSeasonBox && !allowSeasonAutoFocus) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
        } else if (prevFocusedInSeasonBox && allowSeasonAutoFocus && typeof jumpSpatialFocus === "function") {
          let restoreTarget = null;
          if (prevFocusedEpRowKey && typeof CSS !== "undefined" && CSS.escape) {
            const matchedEpRow = box.querySelector('.ep-row[data-stream-row-key="' + CSS.escape(prevFocusedEpRowKey) + '"]');
            if (matchedEpRow) {
              restoreTarget = prevFocusedWasInDrawer
                ? (matchedEpRow.querySelector(".stream-row-drawer .delivery-pill-btn.active, .stream-row-drawer .season-tab-btn.active, .stream-row-drawer .btn-cd-part, .stream-row-drawer .btn.blue, .stream-row-drawer button:not(:disabled)") || matchedEpRow.querySelector(".stream-more-btn, .ep-title"))
                : (matchedEpRow.querySelector(".ep-title, .btn-stream-clean, button:not(:disabled)"));
            }
          }
          if (!restoreTarget && prevFocusedElIdInSeason) {
            const byId = document.getElementById(prevFocusedElIdInSeason);
            if (byId && box.contains(byId)) restoreTarget = byId;
          }
          if (!restoreTarget) {
            restoreTarget = prevFocusedWasProfilePill
              ? (box.querySelector(".season-options-drawer .delivery-pill-btn.active, .season-options-row .delivery-pill-btn.active, .delivery-pill-btn.active") || box.querySelector('.season-tab-btn[data-season-num="' + seasonNum + '"], .season-tab-btn.active'))
              : (box.querySelector('.season-tab-btn[data-season-num="' + seasonNum + '"], .season-tab-btn.active') || box.querySelector(".ep-title"));
          }
          if (restoreTarget) {
            jumpSpatialFocus(restoreTarget, false);
          }
        } else if (prevFocusedInSeasonBox && !allowSeasonAutoFocus) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }
